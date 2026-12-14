/**
 * PRD-10 §9.1 step 5 / T4.3 — `SceneCopyFallback`. In `after-opaque` it writes
 * `prd10.scene.color.copy` / `prd10.scene.depth.copy` so the water fragment
 * can refract/depth-test. A shared color copy can be borrowed directly, but
 * the shared native depth copy still needs conversion to packed eye depth.
 *
 * The blit is a fullscreen triangle through the RenderDevice (no canvas
 * copy API exists); each copy is its own rgba8 target — depth copies pack
 * linear depth into RGBA (encode/decode pair in the shader) because the
 * abstract target formats don't include a depth-only texture.
 */
import type { RenderBuffer, RenderDevice, RenderTarget, RenderShaderProgram, UniformValue } from "../../RenderDevice.js";
import type { RenderPass, RenderPassContext } from "../../RenderPass.js";
import { VertexBuffer } from "../../VertexBuffer.js";
import { VertexFormat } from "../../VertexFormat.js";
import { TextureBinding } from "../../TextureBinding.js";
import { Sampler } from "../../Sampler.js";
import type { Texture } from "../../Texture.js";
import { depthModeId } from "../../DepthConvention.js";
import { FRAME_RESOURCES, type FrameContributorContext } from "../../contracts/frameGraph.js";
import { PRD01_FORWARD_TARGET } from "../../renderer/FrameGraph.js";
import { sceneDepthCopyTexture } from "../../vfx/SceneDepthAdapter.js";

export const SCENE_COPY_COLOR_KEY = "prd10.scene.color.copy";
export const SCENE_COPY_DEPTH_KEY = "prd10.scene.depth.copy";

const COPY_FORMAT = new VertexFormat([{ semantic: "position", components: 2, offset: 0, shaderName: "a_pos" }]);
const COPY_SAMPLER = new Sampler({ minFilter: "nearest", magFilter: "nearest", addressU: "clamp-to-edge", addressV: "clamp-to-edge" });

// GU47 phase 2: the device requires the marker in BOTH stages; without it here the program threw
// SHADER_MARKER_MISSING and every refracting-water frame drew nothing (aura-diamond-3d, slingshot-siege).
const COPY_VERT = /* glsl */ `#version 300 es
// prd10.sceneCopy — RenderDevice shader marker.
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const COPY_COLOR_FRAG = /* glsl */ `#version 300 es
precision highp float;
// prd10.sceneCopy — RenderDevice shader marker.
in vec2 v_uv;
uniform sampler2D u_src;
out vec4 o_color;
void main() { o_color = texture(u_src, v_uv); }
`;

const COPY_DEPTH_FRAG = /* glsl */ `#version 300 es
precision highp float;
// prd10.sceneCopy — RenderDevice shader marker.
in vec2 v_uv;
uniform highp sampler2D u_src;
uniform vec4 u_depthUnpack; // near, far, orthographic, depth mode
out vec4 o_color;
void main() {
  float z = texture(u_src, v_uv).r;
  if (u_depthUnpack.w == 1.0) z = 1.0 - z;
  // Pack 24-bit normalized linear depth into RGB (sampled with NEAREST to avoid wrap-seam banding).
  float lin = (2.0 * u_depthUnpack.x * u_depthUnpack.y) / max(u_depthUnpack.y + u_depthUnpack.x - (z * 2.0 - 1.0) * (u_depthUnpack.y - u_depthUnpack.x), 1e-6);
  if (u_depthUnpack.z > 0.5) lin = mix(u_depthUnpack.x, u_depthUnpack.y, z);
  if (u_depthUnpack.w == 2.0) lin = u_depthUnpack.x * pow(u_depthUnpack.y / u_depthUnpack.x, z);
  float n = clamp((lin - u_depthUnpack.x) / max(u_depthUnpack.y - u_depthUnpack.x, 1e-4), 0.0, 1.0);
  float v = n * 255.0;
  float r = floor(v);
  float v2 = (v - r) * 255.0;
  float g = floor(v2);
  float b = clamp(v2 - g, 0.0, 1.0);
  o_color = vec4(r / 255.0, g / 255.0, b, 1.0);
}
`;

const COPY_VERT_WGSL = /* wgsl */ `
// prd10.sceneCopy
/* @aura3d-bindings */
@vertex fn vs_main(@location(0) a_pos: vec2<f32>) -> @builtin(position) vec4<f32> {
  return vec4<f32>(a_pos, 0.0, 1.0);
}
`;

const COPY_COLOR_WGSL = /* wgsl */ `
// prd10.sceneCopy
/* @aura3d-bindings */
@fragment fn fs_main(@builtin(position) pixel: vec4<f32>) -> @location(0) vec4<f32> {
  return textureSampleLevel(u_srcTexture, u_srcSampler, pixel.xy / aura.u_copySize, 0.0);
}
`;

const COPY_DEPTH_WGSL = /* wgsl */ `
// prd10.sceneCopy
/* @aura3d-bindings */
@fragment fn fs_main(@builtin(position) pixel: vec4<f32>) -> @location(0) vec4<f32> {
  let params = aura.u_depthUnpack;
  let sourcePixel = vec2<i32>(pixel.xy / aura.u_copySize * vec2<f32>(textureDimensions(u_srcTexture)));
  var z = textureLoad(u_srcTexture, sourcePixel, 0);
  if (params.w == 1.0) { z = 1.0 - z; }
  var lin = (2.0 * params.x * params.y) / max(params.y + params.x - (z * 2.0 - 1.0) * (params.y - params.x), 1e-6);
  if (params.z > 0.5) { lin = mix(params.x, params.y, z); }
  if (params.w == 2.0) { lin = params.x * pow(params.y / params.x, z); }
  let n = clamp((lin - params.x) / max(params.y - params.x, 1e-4), 0.0, 1.0);
  let v = n * 255.0;
  let r = floor(v);
  let v2 = (v - r) * 255.0;
  let g = floor(v2);
  return vec4<f32>(r / 255.0, g / 255.0, clamp(v2 - g, 0.0, 1.0), 1.0);
}
`;

interface DeviceCopyState {
  programColor: RenderShaderProgram | null;
  programDepth: RenderShaderProgram | null;
  vb: RenderBuffer | null;
  colorTarget: RenderTarget | null;
  depthTarget: RenderTarget | null;
}

const states = new WeakMap<RenderDevice, DeviceCopyState>();

function stateFor(device: RenderDevice): DeviceCopyState {
  let s = states.get(device);
  if (!s) {
    s = { programColor: null, programDepth: null, vb: null, colorTarget: null, depthTarget: null };
    states.set(device, s);
  }
  return s;
}

/** Textures the water shader binds; null when this frame had no copy. */
export interface SceneCopyResult {
  readonly color: Texture | null;
  readonly depth: Texture | null;
  /** True when the color copy is borrowed from the shared frame resources. */
  readonly shared: boolean;
}

/** Resolve the scene copies the water pass should bind this frame. */
export function sceneCopyTextures(ctx: FrameContributorContext): SceneCopyResult {
  const color = (ctx.blackboard.get(SCENE_COPY_COLOR_KEY) as Texture | undefined) ?? null;
  return {
    color,
    depth: (ctx.blackboard.get(SCENE_COPY_DEPTH_KEY) as Texture | undefined) ?? null,
    shared: color !== null && color === ctx.blackboard.get(FRAME_RESOURCES.sceneColorCopy)
  };
}

/**
 * The `after-opaque` pass. Reads the live scene color/depth when the device
 * exposes them (`ctx.sceneDepth.texture`, blackboard `aura.scene.color`),
 * draws the fullscreen copies, and publishes them under `prd10.scene.*`.
 */
export function sceneCopyFallbackPass(ctx: FrameContributorContext): RenderPass {
  return {
    name: "prd10.sceneCopy",
    // No declared reads: nothing in the frame graph writes
    // `aura.scene.depth` (and `aura.scene.color` is written by the final
    // transparent pass), so declaring them made `compilePlan` throw "reads
    // aura.scene.depth, but no pass writes it" on every refracting-water
    // frame and killed the frame loop. Emitted in `after-opaque`, the pass
    // orders by insertion after ForwardPass and samples the live depth via
    // `ctx.sceneDepth` / the blackboard colour.
    reads: [],
    writes: [SCENE_COPY_COLOR_KEY, SCENE_COPY_DEPTH_KEY],
    execute(rp: RenderPassContext) {
      const device = rp.device;
      // GU47 phase 2: restore the target bound on entry (the scene HDR target), never the default framebuffer: the
      // render graph rejects a pass that changes the bound target, and without dev asserts the rest of the frame drew
      // to the wrong target (aura-hoops-3d shanghai/venice and slingshot-siege mounted nothing).
      const previousTarget = device.getRenderTarget?.() ?? null;
      ctx.blackboard.delete(SCENE_COPY_COLOR_KEY);
      ctx.blackboard.delete(SCENE_COPY_DEPTH_KEY);
      const w = rp.width | 0;
      const h = rp.height | 0;
      if (w <= 0 || h <= 0) return;
      const depthSrc = sceneDepthCopyTexture(ctx.blackboard.get(FRAME_RESOURCES.sceneDepthCopy))
        ?? (ctx.sceneDepth.available ? ctx.sceneDepth.texture : null);
      const sharedColor = ctx.blackboard.get(FRAME_RESOURCES.sceneColorCopy) as Texture | undefined;
      const borrowedColor = sharedColor && sharedColor !== previousTarget?.colorTexture
        && !sharedColor.disposed && sharedColor.width === w && sharedColor.height === h ? sharedColor : null;
      const forwardTarget = ctx.blackboard.get(PRD01_FORWARD_TARGET) as RenderTarget | undefined;
      const forwardColor = forwardTarget && !forwardTarget.disposed && !forwardTarget.depthOnly
        && forwardTarget.colorTexture && !forwardTarget.colorTexture.disposed
        ? forwardTarget.colorTexture
        : null;
      const colorSrc = (ctx.blackboard.get(FRAME_RESOURCES.sceneColor) as Texture | undefined) ?? forwardColor;
      if (!depthSrc || depthSrc.disposed || (!borrowedColor && (!colorSrc || colorSrc.disposed))) return;
      const s = stateFor(device);
      if (!borrowedColor && (!s.programColor || s.programColor.disposed)) s.programColor = device.createShaderProgram({
        label: "prd10.sceneCopy.color", marker: "prd10.sceneCopy", vertex: COPY_VERT, fragment: COPY_COLOR_FRAG,
        webgpu: { vertex: COPY_VERT_WGSL, fragment: COPY_COLOR_WGSL },
        portableBindings: [{ name: "u_src", kind: "texture2d", required: true }, { name: "u_copySize", kind: "vec2" }]
      });
      if (!s.programDepth || s.programDepth.disposed) s.programDepth = device.createShaderProgram({
        label: "prd10.sceneCopy.depth", marker: "prd10.sceneCopy", vertex: COPY_VERT, fragment: COPY_DEPTH_FRAG,
        webgpu: { vertex: COPY_VERT_WGSL, fragment: COPY_DEPTH_WGSL },
        portableBindings: [
          { name: "u_src", kind: "depth2d", required: true },
          { name: "u_depthUnpack", kind: "vec4" },
          { name: "u_copySize", kind: "vec2" }
        ]
      });
      if (!s.vb || s.vb.disposed) {
        const tri = new VertexBuffer(COPY_FORMAT, 3);
        tri.setAttribute(0, "position", [-1, -1]);
        tri.setAttribute(1, "position", [3, -1]);
        tri.setAttribute(2, "position", [-1, 3]);
        s.vb = device.createBuffer("vertex", tri.byteLength, new Uint8Array(tri.data));
      }
      const rtOk = (t: RenderTarget | null) => t && !t.disposed && t.width === w && t.height === h;
      const colorFormat = colorSrc?.format === "rgba16f" ? "rgba16f" : "rgba8";
      const colorOk = rtOk(s.colorTarget) && s.colorTarget?.colorTexture?.format === colorFormat;
      if (!borrowedColor && !colorOk) {
        s.colorTarget?.dispose();
        s.colorTarget = device.createRenderTarget({ width: w, height: h, label: SCENE_COPY_COLOR_KEY, format: colorFormat, depth: false });
      }
      if (!rtOk(s.depthTarget)) {
        s.depthTarget?.dispose();
        s.depthTarget = device.createRenderTarget({ width: w, height: h, label: SCENE_COPY_DEPTH_KEY, format: "rgba8", depth: false });
      }
      const copySize = new Float32Array([w, h]);
      const drawCopy = (target: RenderTarget, shader: RenderShaderProgram, src: Texture, unpack?: Float32Array): void => {
        const uniforms = new Map<string, UniformValue>([
          ["u_src", new TextureBinding({ name: "u_src", texture: src, sampler: COPY_SAMPLER })],
          ["u_copySize", copySize]
        ]);
        if (unpack) uniforms.set("u_depthUnpack", unpack);
        device.setRenderTarget(target);
        device.draw({
          label: unpack ? "prd10.sceneCopy.depth" : "prd10.sceneCopy.color",
          topology: "triangles",
          renderState: { depthTest: false, depthWrite: false, cullMode: "none", blend: false, depthCompare: "always" },
          vertexBuffer: s.vb!,
          vertexFormat: COPY_FORMAT,
          vertexCount: 3,
          shader,
          uniforms
        });
      };
      try {
        if (!borrowedColor && colorSrc && s.colorTarget && s.programColor) drawCopy(s.colorTarget, s.programColor, colorSrc);
        const { near, far, orthographic, depth } = ctx.sceneDepth.linearize;
        drawCopy(s.depthTarget!, s.programDepth, depthSrc, new Float32Array([near, far, orthographic ? 1 : 0, depthModeId(depth)]));
      } finally {
        device.setRenderTarget(previousTarget);
      }
      ctx.blackboard.set(SCENE_COPY_COLOR_KEY, borrowedColor ?? s.colorTarget?.colorTexture);
      ctx.blackboard.set(SCENE_COPY_DEPTH_KEY, s.depthTarget?.colorTexture);
    }
  };
}
