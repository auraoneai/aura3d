/**
 * WebGPU: a legacy post pass with a caller-supplied CPU depth array (`ssao.depth`, `depthOfField.depth`,
 * `contactShadow.depth`, `volumetricLight.depth`, `ssr.depth`) runs on the native chain. WebGPU has no synchronous
 * pixel readback, so the per-pass CPU kernels that consume those arrays on WebGL2 cannot run there. Instead the array
 * is uploaded to an `r32f` texture (only when its contents change) and written into a real single-sample depth
 * attachment by one fullscreen draw (`frag_depth`), in the device's depth convention. The pass then reads that
 * attachment exactly as it reads the frame's own depth: the native kernels, the 4x/1x variants and every layout stay
 * the same.
 *
 * Array semantics match the CPU kernels: `data[y * width + x]` is standard window depth (0 near, 1 far) with row 0 at
 * the bottom of the frame. Legacy depth of field treats the value as a linear-distance fraction (as `depthOfFieldPixels`
 * does), so its target records that and the native DoF kernel skips linearization for it.
 */
import { DEFAULT_RENDER_STATE } from "../Material";
import { RenderDeviceError, type RenderDevice, type RenderShaderProgram, type RenderTarget, type ShaderSources, type UniformValue } from "../RenderDevice";
import type { DepthTextureBinding } from "../reference/PostProcessPass";
import { Sampler } from "../Sampler";
import { Texture } from "../Texture";
import { TextureBinding } from "../TextureBinding";
import { FULLSCREEN_TRIANGLE_FORMAT } from "../VertexFormat";
import type { RenderBuffer } from "../RenderDevice";

const MARKER = "a3d.caller-depth-upload";

const VERTEX_GLSL = /* glsl */ `#version 300 es
// ${MARKER}
layout(location = 0) in vec2 a_position;
void main() { gl_Position = vec4(a_position, 0.0, 1.0); }
`;

const FRAGMENT_GLSL = /* glsl */ `#version 300 es
// ${MARKER}
precision highp float;
uniform sampler2D u_callerDepth;
uniform float u_reversed;
layout(location = 0) out vec4 o_color;
void main() {
  float d = clamp(texelFetch(u_callerDepth, ivec2(gl_FragCoord.xy), 0).r, 0.0, 1.0);
  gl_FragDepth = u_reversed > 0.5 ? 1.0 - d : d;
  o_color = vec4(0.0);
}
`;

const VERTEX_WGSL = /* wgsl */ `
// ${MARKER}
/* @aura3d-bindings */
@vertex fn vs_main(@location(0) position: vec2<f32>) -> @builtin(position) vec4<f32> {
  return vec4<f32>(position, 0.0, 1.0);
}
`;

// The texture holds the array with rows already flipped to WebGPU's top-left origin, so frame pixel = texel.
const FRAGMENT_WGSL = /* wgsl */ `
// ${MARKER}
/* @aura3d-bindings */
struct CallerDepthOutput {
  @location(0) color: vec4<f32>,
  @builtin(frag_depth) depth: f32,
};
@fragment fn fs_main(@builtin(position) position: vec4<f32>) -> CallerDepthOutput {
  let d = clamp(textureLoad(u_callerDepthTexture, vec2<i32>(position.xy), 0).r, 0.0, 1.0);
  var output: CallerDepthOutput;
  output.depth = select(d, 1.0 - d, aura.u_reversed > 0.5);
  output.color = vec4<f32>(0.0);
  return output;
}
`;

/** @internal Upload program sources (validated in unit tests). */
export const CALLER_DEPTH_UPLOAD_SHADER: ShaderSources = {
  label: "a3d-caller-depth-upload",
  marker: MARKER,
  vertex: VERTEX_GLSL,
  fragment: FRAGMENT_GLSL,
  webgpu: { vertex: VERTEX_WGSL, fragment: FRAGMENT_WGSL },
  portableBindings: [
    { name: "u_callerDepth", kind: "texture2d", required: true },
    { name: "u_reversed", kind: "float", required: true }
  ]
};

const NEAREST = new Sampler({ minFilter: "nearest", magFilter: "nearest", addressU: "clamp-to-edge", addressV: "clamp-to-edge" });

const RENDER_STATE = { ...DEFAULT_RENDER_STATE, blend: false, depthTest: true, depthCompare: "always" as const, depthWrite: true, cullMode: "none" as const };

interface Entry {
  readonly width: number;
  readonly height: number;
  readonly generation: number | undefined;
  readonly target: RenderTarget;
  readonly staging: Float32Array;
  texture: Texture;
  /** The caller array as last uploaded (bottom-up rows), compared to skip unchanged frames. */
  readonly last: Float32Array;
  uploads: number;
}

/** Targets built from caller arrays; the DoF kernel reads their values as linear fractions. */
const callerDepthTargets = new WeakSet<RenderTarget>();

/** True when `target` holds an uploaded caller depth array. */
export function isCallerDepthTarget(target: RenderTarget | undefined): boolean {
  return target !== undefined && callerDepthTargets.has(target);
}

function sameContents(a: ArrayLike<number>, b: Float32Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < b.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Per-device uploader. One cached target per pass slot (the pass name), so a caller that passes a fresh binding object
 * each frame reuses the same target; it re-uploads only when the array's contents change.
 */
export class CallerDepthUpload {
  private readonly entries = new Map<string, Entry>();
  private program: RenderShaderProgram | null = null;
  private triangle: RenderBuffer | null = null;

  constructor(private readonly device: RenderDevice) {}

  /** The depth attachment for `binding`, current with its data. Restores the caller's render target. */
  targetFor(slot: string, binding: DepthTextureBinding, expected: { readonly width: number; readonly height: number }): RenderTarget {
    const device = this.device;
    const { width, height, data } = binding;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || !(data instanceof Float32Array) || data.length !== width * height) {
      throw new RenderDeviceError("Caller depth must be a Float32Array of width * height values", "INVALID_POSTPROCESS_OPTIONS", { label: binding.label });
    }
    if (width !== expected.width || height !== expected.height) {
      throw new RenderDeviceError("Caller depth dimensions must match the post source", "INVALID_POSTPROCESS_OPTIONS", { label: binding.label, width, height });
    }
    let entry = this.entries.get(slot);
    if (entry && (entry.width !== width || entry.height !== height || entry.generation !== device.generation || entry.target.disposed)) {
      this.release(slot, entry);
      entry = undefined;
    }
    let changed = false;
    if (!entry) {
      const staging = new Float32Array(width * height);
      const target = device.createRenderTarget({ width, height, format: "rgba8", depth: "texture", sampleCount: 1, label: "a3d-caller-depth" });
      callerDepthTargets.add(target);
      entry = { width, height, generation: device.generation, target, staging, last: new Float32Array(width * height),
        texture: new Texture({ width, height, format: "r32f", data: staging, copyCpuData: false, label: "a3d-caller-depth-values" }), uploads: 0 };
      this.entries.set(slot, entry);
      changed = true;
    }
    if (changed || !sameContents(data, entry.last)) {
      entry.last.set(data);
      // Flip rows: the CPU array is bottom-up, WebGPU frames are top-down.
      for (let y = 0; y < height; y += 1) entry.staging.set(data.subarray((height - 1 - y) * width, (height - y) * width), y * width);
      if (!changed) entry.texture.needsUpdate = true;
      this.draw(entry);
      entry.uploads += 1;
    }
    return entry.target;
  }

  /** How many times the slot's array was written into its target (tests and diagnostics). */
  uploadsFor(slot: string): number {
    return this.entries.get(slot)?.uploads ?? 0;
  }

  private draw(entry: Entry): void {
    const device = this.device;
    const convention = device.getDepthConvention?.();
    const reversed = convention?.mode === "reversed" ? 1 : 0;
    this.program ??= device.createShaderProgram(CALLER_DEPTH_UPLOAD_SHADER);
    this.triangle ??= device.createBuffer("vertex", 24, new Float32Array([-1, -1, 3, -1, -1, 3]));
    const previous = device.getRenderTarget?.() ?? null;
    try {
      device.setRenderTarget(entry.target);
      const command = {
        label: "a3d-caller-depth-upload",
        topology: "triangles" as const,
        vertexBuffer: this.triangle,
        vertexFormat: FULLSCREEN_TRIANGLE_FORMAT,
        vertexCount: 3,
        renderState: RENDER_STATE,
        shader: this.program,
        uniforms: new Map<string, UniformValue>([
          ["u_callerDepth", new TextureBinding({ name: "u_callerDepth", texture: entry.texture, sampler: NEAREST, required: true })],
          ["u_reversed", reversed]
        ])
      };
      if (device.drawChecked) device.drawChecked(command); else device.draw(command);
    } finally {
      device.setRenderTarget(previous);
    }
  }

  private release(slot: string, entry: Entry): void {
    if (this.entries.get(slot) === entry) this.entries.delete(slot);
    entry.target.dispose();
    entry.texture.dispose();
  }

  dispose(): void {
    for (const [slot, entry] of [...this.entries]) this.release(slot, entry);
    this.triangle?.dispose();
    this.triangle = null;
    this.program = null;
  }
}

const uploaders = new WeakMap<RenderDevice, CallerDepthUpload>();

/** The per-device caller-depth uploader. */
export function callerDepthUploadFor(device: RenderDevice): CallerDepthUpload {
  let uploader = uploaders.get(device);
  if (!uploader) { uploader = new CallerDepthUpload(device); uploaders.set(device, uploader); }
  return uploader;
}
