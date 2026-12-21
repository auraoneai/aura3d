/**
 * Ray-traced sun shadows (`shadows.rayTraced`): the alpha atlas, filled on the GPU.
 *
 * Every map an alpha-tested caster reads gets one square cell of an rgba8 render target (`atlasLayout`). A cell is
 * filled by drawing a quad over it whose fragment averages 4 x 4 `texelFetch` / `textureLoad` taps of the map's level
 * 0 per cell texel and writes the chosen channel (alpha for base-colour maps, green for billboard masks) to all four
 * channels. Reading the map on the GPU means every texture the forward pass can sample (data, image, video, canvas,
 * compressed, render-target textures) fills its cell; nothing needs CPU pixels. The trace reads the target's colour
 * texture with `texelFetch` / `textureLoad`, so row order is the same on both backends: the quad's clip-space y is
 * built per backend so that cell row `r` is the attachment row `r` the trace fetches.
 *
 * Cells are redrawn when the set of maps changes or a map's revision changes (video and canvas maps change every
 * frame they are updated).
 */

import type { RenderDevice, RenderShaderProgram, RenderTarget, ShaderSources } from "../RenderDevice";
import type { Texture } from "../Texture";
import { TextureBinding } from "../TextureBinding";
import { Sampler } from "../Sampler";
import { VertexBuffer } from "../VertexBuffer";
import { VertexFormat } from "../VertexFormat";
import { DEFAULT_RENDER_STATE } from "../Material";
import { RT_ALPHA_ATLAS_WIDTH, atlasLayout, textureId, type TraceAlphaMap } from "./RayTracedAlpha";

const ATLAS_VERT = /* glsl */ `#version 300 es
// @aura3d-shader:prd02_rt_alpha_atlas
layout(location = 0) in vec3 a_position;
uniform vec4 u_rtCell;       // origin x, origin y, edge, channel
uniform vec2 u_rtAtlasSize;
void main() {
  vec2 texel = u_rtCell.xy + a_position.xy * u_rtCell.z;
  gl_Position = vec4(texel / u_rtAtlasSize * 2.0 - 1.0, 0.0, 1.0);
}
`;

const ATLAS_FRAG = /* glsl */ `#version 300 es
// @aura3d-shader:prd02_rt_alpha_atlas
precision highp float;
precision highp int;
uniform highp sampler2D u_rtSource;
uniform vec4 u_rtCell;
out vec4 o_alpha;
void main() {
  ivec2 size = textureSize(u_rtSource, 0);
  vec2 local = floor(gl_FragCoord.xy - u_rtCell.xy);
  int channel = int(u_rtCell.w + 0.5);
  float sum = 0.0;
  for (int i = 0; i < 16; ++i) {
    vec2 uv = (local + (vec2(float(i % 4), float(i / 4)) + 0.5) / 4.0) / u_rtCell.z;
    ivec2 p = clamp(ivec2(floor(uv * vec2(size))), ivec2(0), size - 1);
    vec4 c = texelFetch(u_rtSource, p, 0);
    sum += channel == 1 ? c.g : c.a;
  }
  o_alpha = vec4(sum / 16.0);
}
`;

const ATLAS_VERT_WGSL = /* wgsl */ `
// @aura3d-shader:prd02_rt_alpha_atlas
/* @aura3d-bindings */
@vertex fn vs_main(@location(0) position: vec3<f32>) -> @builtin(position) vec4<f32> {
  let texel = aura.u_rtCell.xy + position.xy * aura.u_rtCell.z;
  let ndc = texel / aura.u_rtAtlasSize * 2.0 - vec2<f32>(1.0);
  // Attachment row 0 is the top row (clip y = +1) on WebGPU.
  return vec4<f32>(ndc.x, -ndc.y, 0.0, 1.0);
}
`;

const ATLAS_FRAG_WGSL = /* wgsl */ `
// @aura3d-shader:prd02_rt_alpha_atlas
/* @aura3d-bindings */
@fragment fn fs_main(@builtin(position) fragment: vec4<f32>) -> @location(0) vec4<f32> {
  let size = vec2<i32>(textureDimensions(u_rtSourceTexture, 0));
  let local = floor(fragment.xy - aura.u_rtCell.xy);
  let channel = i32(aura.u_rtCell.w + 0.5);
  var sum = 0.0;
  for (var i = 0; i < 16; i++) {
    let uv = (local + (vec2<f32>(f32(i % 4), f32(i / 4)) + vec2<f32>(0.5)) / 4.0) / aura.u_rtCell.z;
    let p = clamp(vec2<i32>(floor(uv * vec2<f32>(size))), vec2<i32>(0), size - vec2<i32>(1));
    let c = textureLoad(u_rtSourceTexture, p, 0);
    sum += select(c.a, c.g, channel == 1);
  }
  return vec4<f32>(sum / 16.0);
}
`;

/** Paired atlas-fill sources (portable bindings), exposed for offline validation. */
export const RT_ALPHA_ATLAS_SHADER_SOURCES: ShaderSources = {
  label: "a3d_prd02_rt_alpha_atlas", marker: "@aura3d-shader:prd02_rt_alpha_atlas",
  vertex: ATLAS_VERT, fragment: ATLAS_FRAG,
  webgpu: { vertex: ATLAS_VERT_WGSL, fragment: ATLAS_FRAG_WGSL },
  portableBindings: [
    { name: "u_rtCell", kind: "vec4" },
    { name: "u_rtAtlasSize", kind: "vec2" },
    { name: "u_rtSource", kind: "texture2d", required: true }
  ]
};

interface AtlasState {
  target: RenderTarget | null;
  key: string;
  readonly shader: RenderShaderProgram;
  readonly quad: VertexBuffer;
}

const states = new WeakMap<object, AtlasState>();

/** True when `device` can render the atlas (every RenderDevice; plain test objects cannot). */
export function gpuAtlasCapable(device: object): device is RenderDevice {
  const d = device as Partial<RenderDevice>;
  return typeof d.createRenderTarget === "function" && typeof d.createShaderProgram === "function" && typeof d.draw === "function"
    && typeof d.setRenderTarget === "function" && typeof d.getRenderTarget === "function";
}

/**
 * The atlas texture holding `maps` (cell `i` = map `i`), redrawn when the maps or their revisions change. `maxHeight`
 * is the device's 2D texture limit.
 */
export function gpuAlphaAtlas(device: RenderDevice, maps: readonly TraceAlphaMap[], maxHeight: number): { readonly texture: Texture; readonly cell: number; readonly redrawn: boolean } {
  let state = states.get(device);
  if (!state) {
    const quad = new VertexBuffer(VertexFormat.P3, 6);
    [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]].forEach(([x, y], i) => quad.setAttribute(i, "position", [x!, y!, 0]));
    state = { target: null, key: "", shader: device.createShaderProgram(RT_ALPHA_ATLAS_SHADER_SOURCES), quad };
    states.set(device, state);
  }
  const layout = atlasLayout(Math.max(1, maps.length), maxHeight);
  const key = `${layout.cell}x${layout.height}|${maps.map((map) => `${textureId(map.texture)}@${map.texture.revision}.${map.channel}`).join(",")}`;
  if (state.target && !state.target.disposed && state.key === key) return { texture: state.target.colorTexture, cell: maps.length ? layout.cell : 0, redrawn: false };
  if (!state.target || state.target.disposed || state.target.height !== layout.height) {
    state.target?.dispose();
    state.target = device.createRenderTarget({ width: RT_ALPHA_ATLAS_WIDTH, height: layout.height, format: "rgba8", label: "a3d.prd02.rtShadowAlphaAtlas" });
  }
  const previous = device.getRenderTarget!();
  const nearest = new Sampler({ minFilter: "nearest", magFilter: "nearest" });
  try {
    device.setRenderTarget(state.target);
    device.clear([1, 1, 1, 1]);
    maps.forEach((map, index) => {
      const ox = (index % layout.perRow) * layout.cell, oy = Math.floor(index / layout.perRow) * layout.cell;
      (device.drawChecked ?? device.draw).call(device, {
        label: "prd02-rt-alpha-atlas", topology: "triangles", vertexCount: 6,
        vertexBuffer: state!.quad.upload(device), vertexFormat: state!.quad.format, shader: state!.shader,
        renderState: { ...DEFAULT_RENDER_STATE, depthTest: false, depthWrite: false, blend: false, cullMode: "none" },
        uniforms: new Map<string, import("../RenderDevice").UniformValue>([
          ["u_rtCell", [ox, oy, layout.cell, map.channel]],
          ["u_rtAtlasSize", [RT_ALPHA_ATLAS_WIDTH, layout.height]],
          ["u_rtSource", new TextureBinding({ name: "u_rtSource", texture: map.texture, sampler: nearest })]
        ])
      });
    });
  } finally {
    device.setRenderTarget(previous);
  }
  state.key = key;
  return { texture: state.target.colorTexture, cell: maps.length ? layout.cell : 0, redrawn: true };
}

/** Releases the atlas target and program of `device`. */
export function releaseGpuAlphaAtlas(device: object): void {
  const state = states.get(device);
  if (!state) return;
  states.delete(device);
  state.target?.dispose();
  state.shader.dispose();
  state.quad.dispose();
}
