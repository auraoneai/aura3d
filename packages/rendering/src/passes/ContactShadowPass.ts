// PRD-02 §6.5 — `ContactShadowPass`: screen-space visibility mask atlas.
// Reads FRAME_RESOURCES.sceneDepthCopy when the C-01 prepass ran; otherwise it
// renders its own camera-space depth through PRD 02's DepthPass at half
// resolution. For every marched light it ray-marches up to 16 steps from the
// receiver toward that light over `length` against linear depth with a
// `thickness` test and interleaved-gradient-noise jitter: along the fixed
// direction for a directional light, toward the light's world position for a
// spot or point light (never past the light). Each light owns one channel of
// one RGBA layer; layers tile a `columns` x `rows` atlas (one fullscreen draw).
// Forward lighting multiplies a light's channel into that light's
// contribution only (§6.1) — never into total colour.

import { BaseRenderPass, type RenderPassContext } from "../RenderPass";
import { RenderDeviceError, type RenderBuffer, type RenderDevice, type RenderTarget, type RenderShaderProgram, type ShaderSources, type UniformValue } from "../RenderDevice";
import type { Texture } from "../Texture";
import { TextureBinding } from "../TextureBinding";
import { Sampler } from "../Sampler";
import { invertMat4, multiplyMat4, type Mat4 } from "@aura3d/scene";
import type { RenderItem } from "../ForwardPass";
import { DepthPass, type DepthPassOptions } from "../DepthPass";
import { drawRigidCameraDepth } from "./RigidCameraDepth";
import { FULLSCREEN_TRIANGLE_FORMAT } from "../VertexFormat";
import { clearContactShadowMaskTexture, createContactShadowMaskTarget, setContactShadowMask } from "../forward/contactShadowMaskStore";
import type { DepthConvention } from "../DepthConvention";
import { CONTACT_TRACE_SHADER_SOURCES } from "./ContactTraceShader";
import type { SunShadowScene } from "../shadows/RayTracedSunShadows";

export const CONTACT_MASK_BLACKBOARD_KEY = "prd02.contactShadowMask";

export interface ContactShadowOptions {
  readonly lights?: "sun" | "shadowed";
  readonly length?: number;        // metres, default 0.25
  readonly thickness?: number;     // metres, default 0.05
  readonly steps?: number;         // 8 | 12 | 16, default 12
  readonly intensity?: number;     // default 1
}

/**
 * One marched light. `directional`: `direction` is the world-space direction TOWARD the light. `local` (spot or
 * point): `position` is the light's world position; each receiver marches toward it.
 */
export type ContactShadowLightInput =
  | { readonly kind: "directional"; readonly direction: readonly [number, number, number] }
  | { readonly kind: "local"; readonly position: readonly [number, number, number] };

/** The space a spot or point light can reach, as forward lighting attenuates it (zero past `range` and outside the cone). */
export interface ContactLightVolume {
  readonly position: readonly [number, number, number];
  /** Infinity for a light without a range. */
  readonly range: number;
  /** Spot lights: unit travel direction and outer half-angle in radians. */
  readonly cone?: { readonly direction: readonly [number, number, number]; readonly halfAngle: number };
}

/** Upper bound on marched lights per mask: the clustered forward path's per-tile light capacity. */
export const MAX_CONTACT_SHADOW_LIGHTS = 64;

/** Atlas layout of a mask holding `lightCount` lights (four per RGBA layer, layers in a near-square grid). */
export function contactShadowMaskLayout(lightCount: number): { readonly layers: number; readonly columns: number; readonly rows: number } {
  const layers = Math.max(1, Math.ceil(Math.max(1, Math.min(MAX_CONTACT_SHADOW_LIGHTS, lightCount)) / 4));
  const columns = Math.ceil(Math.sqrt(layers));
  return { layers, columns, rows: Math.ceil(layers / columns) };
}

export interface ContactShadowPassInput {
  /**
   * Shadowed-light direction in world space (points toward the light). Used as the only marched light when `lights`
   * is absent (the tier-default path and pre-6.x callers).
   */
  readonly sunDirection: readonly [number, number, number];
  /**
   * Lights to march, in mask-slot order (slot `i` is channel `i % 4` of layer `floor(i / 4)`). At most
   * `MAX_CONTACT_SHADOW_LIGHTS`. Absent: `[{ kind: "directional", direction: sunDirection }]`.
   */
  readonly lights?: readonly ContactShadowLightInput[];
  /**
   * By slot: the space each light reaches. A pixel outside a spot's cone skips that light's march, because forward
   * lighting never reads the channel there. A slot without one is marched everywhere.
   */
  readonly lightVolumes?: readonly (ContactLightVolume | undefined)[];
  /** Steps for local (spot/point) lights; defaults to `options.steps`. The directional march always uses `options.steps`. */
  readonly localSteps?: number;
  readonly camera: {
    readonly viewMatrix: Float32Array;
    readonly projectionMatrix: Float32Array;
    /**
     * The combined matrix the forward pass rasterizes with. The production renderer's frame camera carries only this
     * (its separate view/projection come through as identity), so the pass works from it when present and falls back
     * to `projectionMatrix * viewMatrix` otherwise.
     */
    readonly viewProjectionMatrix?: Float32Array;
    readonly near: number;
    readonly far: number;
    readonly orthographic?: boolean;
    readonly depth?: DepthConvention;
  };
  /** C-07-IN-2: real scene depth when the C-01 prepass is provided. */
  readonly sceneDepth?: {
    readonly texture: Texture | null;
    readonly available: boolean;
    readonly linearize: { readonly near: number; readonly far: number; readonly orthographic: boolean; readonly depth?: DepthConvention };
  };
  /** Fallback casters for the lane's own half-res depth render (C-01 stub). */
  readonly casters?: readonly RenderItem[];
  readonly depthPassOptions?: Omit<DepthPassOptions, "casters" | "viewProjectionMatrix">;
  readonly options?: ContactShadowOptions;
  /**
   * Trace mode (`shadows.rayTraced`): trace rays against this BVH instead of only marching depth (see
   * `ContactTraceShader.ts`). Absent keeps the plain contact march, byte-identical to before.
   */
  readonly trace?: ContactTraceInput;
}

/** Per-frame inputs of the trace mode. */
export interface ContactTraceInput {
  readonly scene: SunShadowScene;
  /** Sun cone half-angle, radians. */
  readonly sunAngularRadius: number;
  /** Ray origin offset along the reconstructed normal, metres. */
  readonly normalBias: number;
  readonly maxRayDistance: number;
  /** Rays per mask pixel, 1..8. */
  readonly samples: number;
  /** Rotates the ray jitter from frame to frame. */
  readonly frameIndex: number;
  /** Weight of the new frame when the history is valid, (0, 1]. */
  readonly temporalAlpha: number;
}

export interface ContactShadowProbe {
  readonly mask: { readonly width: number; readonly height: number; readonly min: number; readonly mean: number; readonly fractionBelow098: number } | null;
  readonly depth: { readonly width: number; readonly height: number; readonly coveredFraction: number; readonly min: number | null; readonly max: number | null } | null;
  readonly error?: string;
}

const MASK_LABEL = "a3d.prd02.contactShadowMask";
const OWN_DEPTH_LABEL = "a3d.prd02.contactDepth";

// GLSL ES 3.00: WebGL2Device.compileShader passes sources through verbatim,
// so without `#version 300 es` the `in`/`out`/`layout` declarations fail to
// compile and `lighting.contact` scenes never draw (02-S11, azure-gpu run
// 38184694289: "WebGL shader compile failed" on prd02-contact-cube).
const FULLSCREEN_VERT = /* glsl */ `#version 300 es
// @aura3d-shader:prd02_contact_mask
in vec2 a_position;
out vec2 v_uv;
void main() { v_uv = a_position * 0.5 + 0.5; gl_Position = vec4(a_position, 0.0, 1.0); }
`;

const MASK_FRAGMENT = /* glsl */ `#version 300 es
// @aura3d-shader:prd02_contact_mask
precision highp float;
in vec2 v_uv;
layout(location = 0) out vec4 o_vis;
uniform highp sampler2D u_prd02ContactDepth;     // scene depth buffer ([0,1])
uniform mat4 u_prd02ContactInvViewProj;          // clip -> world
uniform mat4 u_prd02ContactViewProj;             // world -> clip
uniform vec3 u_prd02ContactSun;                  // slot 0 direction toward the light when it is directional (diagnostics)
uniform vec4 u_prd02ContactParams;               // (length_m, thickness_m, steps, jitter)
uniform vec3 u_prd02ContactNearFar;              // (near, far, orthographic 0|1); only the orthographic flag is read
uniform vec2 u_prd02ContactDepthMode;            // (reversed 0|1, zero-to-one projection 0|1)
uniform vec4 u_prd02ContactLayout;               // (columns, rows, light count, local steps)
uniform vec4 u_prd02ContactLights[${MAX_CONTACT_SHADOW_LIGHTS}];         // xyz: direction toward (w 0) or position (w 1)
uniform vec4 u_prd02ContactVolumes[${MAX_CONTACT_SHADOW_LIGHTS}];        // spot cones: xyz unit direction, w cosine of the outer angle; (0, 0, 0, -1) without one

float a3d_prd02ContactNoise(vec2 px) {
  return fract(52.9829189 * fract(0.06711056 * px.x + 0.00583715 * px.y));
}
float a3d_prd02ContactClipZ(float z) {
  return u_prd02ContactDepthMode.y > 0.5 ? z : z * 2.0 - 1.0;
}
float a3d_prd02ContactFarZ() {
  return u_prd02ContactDepthMode.x > 0.5 ? 0.0 : 1.0;
}
// Cleared (sky) depth: the far plane is 1 under standard depth and 0 under reversed depth.
bool a3d_prd02ContactIsSky(float z) {
  return u_prd02ContactDepthMode.x > 0.5 ? z <= 0.000001 : z >= 0.999999;
}
vec3 a3d_prd02ContactWorld(vec2 uv, float z) {
  vec4 w = u_prd02ContactInvViewProj * vec4(uv * 2.0 - 1.0, a3d_prd02ContactClipZ(z), 1.0);
  return w.xyz / w.w;
}
// How far the march point sits behind the visible surface at the same screen position (perspective: clip w gap;
// orthographic: world distance along the view direction recovered from the inverse view-projection).
float a3d_prd02ContactBehind(vec4 clip, vec3 p, vec3 blockerPos, vec2 suv) {
  if (u_prd02ContactNearFar.z > 0.5) {
    float farZ = a3d_prd02ContactFarZ();
    vec3 viewDir = normalize(a3d_prd02ContactWorld(suv, farZ) - a3d_prd02ContactWorld(suv, 1.0 - farZ));
    return dot(p - blockerPos, viewDir);
  }
  return clip.w - (u_prd02ContactViewProj * vec4(blockerPos, 1.0)).w;
}
// One light's visibility at receiver \`pos\`: march toward the light (fixed direction, or toward a local light's
// position and never past it). A blocker must sit more than \`thickness\` and less than twice the march length in
// front of the ray point (the upper bound avoids ghost shadows from foreground props).
float a3d_prd02ContactMarch(vec3 pos, vec4 light, vec4 volume, float steps, float jitter) {
  float len = u_prd02ContactParams.x;
  float thickness = u_prd02ContactParams.y;
  vec3 dir = light.xyz;
  if (light.w > 0.5) {
    vec3 toLight = light.xyz - pos;
    float distanceToLight = length(toLight);
    if (distanceToLight <= thickness) return 1.0;
    // Outside the light's cone it adds nothing to this surface.
    if (dot(volume.xyz, toLight) > -volume.w * distanceToLight) return 1.0;
    dir = toLight / distanceToLight;
    len = min(len, distanceToLight - thickness);
  }
  float occluded = 0.0;
  for (int i = 1; i <= 16; i++) {
    if (float(i) > steps) break;
    float t = (float(i) - jitter) / steps;
    vec3 p = pos + dir * (t * len);
    vec4 clip = u_prd02ContactViewProj * vec4(p, 1.0);
    if (clip.w <= 0.0) continue;
    vec2 suv = clip.xy / clip.w * 0.5 + 0.5;
    if (suv.x < 0.0 || suv.x > 1.0 || suv.y < 0.0 || suv.y > 1.0) continue;
    float blockerZ = texture(u_prd02ContactDepth, suv).r;
    if (a3d_prd02ContactIsSky(blockerZ)) continue;
    vec3 blockerPos = a3d_prd02ContactWorld(suv, blockerZ);
    float behind = a3d_prd02ContactBehind(clip, p, blockerPos, suv);
    if (behind > thickness && behind < len * 2.0) occluded = max(occluded, 1.0 - t);
  }
  return 1.0 - occluded;
}
void main() {
  vec2 grid = max(u_prd02ContactLayout.xy, vec2(1.0));
  vec2 cell = min(floor(v_uv * grid), grid - 1.0);
  vec2 uv = v_uv * grid - cell;
  int firstSlot = int(cell.y * grid.x + cell.x) * 4;
  float sceneZ = texture(u_prd02ContactDepth, uv).r;
  if (a3d_prd02ContactIsSky(sceneZ)) { o_vis = vec4(1.0); return; }
  vec3 pos = a3d_prd02ContactWorld(uv, sceneZ);
  float jitter = a3d_prd02ContactNoise(gl_FragCoord.xy) * u_prd02ContactParams.w;
  vec4 vis = vec4(1.0);
  for (int c = 0; c < 4; c++) {
    int slot = firstSlot + c;
    if (slot >= int(u_prd02ContactLayout.z) || slot >= ${MAX_CONTACT_SHADOW_LIGHTS}) break;
    vec4 light = u_prd02ContactLights[slot];
    if (light.w < -0.5) continue;
    float steps = max(light.w > 0.5 ? u_prd02ContactLayout.w : u_prd02ContactParams.z, 1.0);
    vis[c] = a3d_prd02ContactMarch(pos, light, u_prd02ContactVolumes[slot], steps, jitter);
  }
  o_vis = vis;
}
`;

// WebGPU attachments, fragment positions and texture coordinates have a top-left
// origin. World reconstruction and projection use the same OpenGL-style camera
// matrix as the depth pass; depth samples are the remapped [0,1] raster values.
const FULLSCREEN_VERT_WGSL = /* wgsl */ `
// @aura3d-shader:prd02_contact_mask
/* @aura3d-bindings */
struct ContactVertex { @builtin(position) position: vec4<f32>, @location(0) uv: vec2<f32>, };
@vertex fn vs_main(@location(0) position: vec2<f32>) -> ContactVertex {
  var out: ContactVertex;
  out.position = vec4<f32>(position, 0.0, 1.0);
  out.uv = vec2<f32>(position.x * 0.5 + 0.5, 0.5 - position.y * 0.5);
  return out;
}
`;

const MASK_FRAGMENT_WGSL = /* wgsl */ `
// @aura3d-shader:prd02_contact_mask
/* @aura3d-bindings */
fn contactDepth(uv: vec2<f32>) -> f32 {
  let size = vec2<f32>(textureDimensions(u_prd02ContactDepthTexture));
  let pixel = vec2<i32>(clamp(uv * size, vec2<f32>(0.0), size - vec2<f32>(1.0)));
  return textureLoad(u_prd02ContactDepthTexture, pixel, 0);
}
fn contactClipZ(z: f32) -> f32 {
  if (aura.u_prd02ContactDepthMode.y > 0.5) { return z; }
  return z * 2.0 - 1.0;
}
fn contactFarZ() -> f32 {
  if (aura.u_prd02ContactDepthMode.x > 0.5) { return 0.0; }
  return 1.0;
}
fn contactIsSky(z: f32) -> bool {
  if (aura.u_prd02ContactDepthMode.x > 0.5) { return z <= 0.000001; }
  return z >= 0.999999;
}
fn contactWorld(uv: vec2<f32>, z: f32) -> vec3<f32> {
  let clip = vec4<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, contactClipZ(z), 1.0);
  let world = aura.u_prd02ContactInvViewProj * clip;
  return world.xyz / world.w;
}
fn contactBehind(clip: vec4<f32>, p: vec3<f32>, blocker: vec3<f32>, uv: vec2<f32>) -> f32 {
  if (aura.u_prd02ContactNearFar.z > 0.5) {
    let farZ = contactFarZ();
    let viewDirection = normalize(contactWorld(uv, farZ) - contactWorld(uv, 1.0 - farZ));
    return dot(p - blocker, viewDirection);
  }
  return clip.w - (aura.u_prd02ContactViewProj * vec4<f32>(blocker, 1.0)).w;
}
fn contactMarch(pos: vec3<f32>, light: vec4<f32>, volume: vec4<f32>, steps: f32, jitter: f32) -> f32 {
  var rayLength = aura.u_prd02ContactParams.x;
  let thickness = aura.u_prd02ContactParams.y;
  var dir = light.xyz;
  if (light.w > 0.5) {
    let toLight = light.xyz - pos;
    let distanceToLight = length(toLight);
    if (distanceToLight <= thickness) { return 1.0; }
    // Outside the light's cone it adds nothing to this surface.
    if (dot(volume.xyz, toLight) > -volume.w * distanceToLight) { return 1.0; }
    dir = toLight / distanceToLight;
    rayLength = min(rayLength, distanceToLight - thickness);
  }
  var occluded = 0.0;
  for (var i = 1; i <= 16; i++) {
    if (f32(i) > steps) { break; }
    let t = (f32(i) - jitter) / steps;
    let p = pos + dir * (t * rayLength);
    let clip = aura.u_prd02ContactViewProj * vec4<f32>(p, 1.0);
    if (clip.w <= 0.0) { continue; }
    let ndc = clip.xyz / clip.w;
    let sampleUv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
    if (any(sampleUv < vec2<f32>(0.0)) || any(sampleUv > vec2<f32>(1.0))) { continue; }
    let blockerZ = contactDepth(sampleUv);
    if (contactIsSky(blockerZ)) { continue; }
    let blocker = contactWorld(sampleUv, blockerZ);
    let behind = contactBehind(clip, p, blocker, sampleUv);
    if (behind > thickness && behind < rayLength * 2.0) { occluded = max(occluded, 1.0 - t); }
  }
  return 1.0 - occluded;
}
@fragment fn fs_main(@location(0) atlasUv: vec2<f32>, @builtin(position) pixel: vec4<f32>) -> @location(0) vec4<f32> {
  let grid = max(aura.u_prd02ContactLayout.xy, vec2<f32>(1.0));
  let cell = min(floor(atlasUv * grid), grid - vec2<f32>(1.0));
  let uv = atlasUv * grid - cell;
  let firstSlot = i32(cell.y * grid.x + cell.x) * 4;
  let sceneZ = contactDepth(uv);
  if (contactIsSky(sceneZ)) { return vec4<f32>(1.0); }
  let pos = contactWorld(uv, sceneZ);
  let jitter = fract(52.9829189 * fract(0.06711056 * pixel.x + 0.00583715 * pixel.y)) * aura.u_prd02ContactParams.w;
  var vis = vec4<f32>(1.0);
  for (var c = 0; c < 4; c++) {
    let slot = firstSlot + c;
    if (slot >= i32(aura.u_prd02ContactLayout.z) || slot >= ${MAX_CONTACT_SHADOW_LIGHTS}) { break; }
    let light = aura.u_prd02ContactLights[slot];
    if (light.w < -0.5) { continue; }
    let steps = max(select(aura.u_prd02ContactParams.z, aura.u_prd02ContactLayout.w, light.w > 0.5), 1.0);
    vis[c] = contactMarch(pos, light, aura.u_prd02ContactVolumes[slot], steps, jitter);
  }
  return vis;
}
`;

/** @internal Paired sources are exposed for offline validation and device tests. */
export const CONTACT_MASK_SHADER_SOURCES: ShaderSources = {
  label: "a3d_prd02_contact_mask", marker: "@aura3d-shader:prd02_contact_mask",
  vertex: FULLSCREEN_VERT, fragment: MASK_FRAGMENT,
  webgpu: { vertex: FULLSCREEN_VERT_WGSL, fragment: MASK_FRAGMENT_WGSL },
  portableBindings: [
    { name: "u_prd02ContactInvViewProj", kind: "mat4" },
    { name: "u_prd02ContactViewProj", kind: "mat4" },
    { name: "u_prd02ContactSun", kind: "vec3" },
    { name: "u_prd02ContactParams", kind: "vec4" },
    { name: "u_prd02ContactNearFar", kind: "vec3" },
    { name: "u_prd02ContactDepthMode", kind: "vec2" },
    { name: "u_prd02ContactLayout", kind: "vec4" },
    { name: "u_prd02ContactLights", kind: "vec4", arrayLength: MAX_CONTACT_SHADOW_LIGHTS },
    { name: "u_prd02ContactVolumes", kind: "vec4", arrayLength: MAX_CONTACT_SHADOW_LIGHTS },
    { name: "u_prd02ContactDepth", kind: "depth2d", required: true }
  ]
};

export class ContactShadowPass extends BaseRenderPass {
  private mask: RenderTarget | null = null;
  private ownDepth: RenderTarget | null = null;
  private program: RenderShaderProgram | null = null;
  private traceProgram: RenderShaderProgram | null = null;
  /** Trace mode ping-pong: the mask written last frame, sampled as history this frame. */
  private traceHistory: RenderTarget | null = null;
  private traceHistoryValid = false;
  private lastTraceViewProjection: Float32Array | null = null;
  private lastTraceTemporal = false;
  private triBuffer: RenderBuffer | null = null;
  private rendersDepth = false;
  private lastMask: Texture | null = null;
  private lastDepthSource: "scene" | "self" | "none" = "none";
  private executed = false;
  private layout: ContactShadowMaskAtlasLayout = { layers: 1, columns: 1, rows: 1, layerWidth: 1, layerHeight: 1 };
  private owner: RenderDevice | null = null;
  private ownerGeneration: number | undefined;
  private unsubscribeLoss: (() => void) | undefined;

  constructor(private input: ContactShadowPassInput) {
    super("prd02-contact-shadows", [MASK_LABEL], [MASK_LABEL]);
    this.configure(input);
  }

  /**
   * Re-point the pass at this frame's camera, light and casters while keeping its
   * render targets and program (WP-4: the contributor reuses one pass per device
   * instead of allocating a mask and depth target every frame).
   */
  configure(input: ContactShadowPassInput): void {
    this.input = input;
    this.rendersDepth = !input.sceneDepth?.available && Boolean(input.casters?.length);
  }

  /** The camera depth of `casters`: on WebGPU the rigid ones in one direct pass, everything else through `DepthPass`. */
  private drawCameraDepth(device: RenderDevice, target: RenderTarget, casters: readonly RenderItem[], viewProjection: Mat4, width: number, height: number): void {
    const options = this.input.depthPassOptions ?? {};
    device.beginDrawBatch?.();
    try {
      const rest = options.depthVariantFeatures?.length ? casters : drawRigidCameraDepth(device, target, casters, viewProjection, options.depthConvention);
      if (rest.length > 0) new DepthPass({ casters: rest, viewProjectionMatrix: viewProjection, ...options }).execute({ device, width, height });
    } finally { device.endDrawBatch?.(); }
  }

  /**
   * Diagnostics-only readback of the mask and the pass's own depth target (opt-in from the contributor via
   * `globalThis.__A3D_CONTACT_PROBE__`; never on in production). It exists so a remote GPU run can tell "the mask is all
   * ones", "the depth pass drew nothing" and "the consumer never sampled it" apart, which pixel deltas alone cannot.
   */
  probe(device: RenderDevice): ContactShadowProbe {
    const previous = device.getRenderTarget?.() ?? null;
    let mask: ContactShadowProbe["mask"] = null;
    let depth: ContactShadowProbe["depth"] = null;
    try {
      if (this.mask && this.executed) {
        device.setRenderTarget(this.mask);
        const pixels = device.readPixels(0, 0, this.mask.width, this.mask.height);
        let min = 255;
        let sum = 0;
        let below = 0;
        const n = this.mask.width * this.mask.height;
        for (let i = 0; i < n; i += 1) {
          const r = pixels[i * 4]!;
          if (r < min) min = r;
          sum += r;
          if (r < 250) below += 1;
        }
        mask = { width: this.mask.width, height: this.mask.height, min: min / 255, mean: sum / n / 255, fractionBelow098: below / n };
      }
      if (this.ownDepth && device.readDepthPixels) {
        device.setRenderTarget(this.ownDepth);
        const values = device.readDepthPixels(0, 0, this.ownDepth.width, this.ownDepth.height);
        let min = 1;
        let max = 0;
        let covered = 0;
        for (let i = 0; i < values.length; i += 1) {
          const v = values[i]!;
          if (v < 0.9999) {
            covered += 1;
            if (v < min) min = v;
            if (v > max) max = v;
          }
        }
        depth = { width: this.ownDepth.width, height: this.ownDepth.height, coveredFraction: covered / values.length, min: covered ? min : null, max: covered ? max : null };
      }
    } catch (error) {
      return { mask, depth, error: error instanceof Error ? error.message : String(error) };
    } finally {
      device.setRenderTarget(previous);
    }
    return { mask, depth };
  }

  maskTexture(): Texture | null { return this.lastMask; }
  /** Atlas layout of the last executed mask: grid and per-layer pixel size. */
  maskLayout(): ContactShadowMaskAtlasLayout { return this.layout; }
  maskTarget(): RenderTarget | null { return this.executed ? this.mask : null; }
  depthSource(): string { return this.lastDepthSource; }
  /** Whether the last trace-mode frame blended the previous frame's mask (camera view-projection unchanged). */
  traceTemporal(): boolean { return this.lastTraceTemporal; }
  passExecuted(): boolean { return this.executed; }

  private releaseResources(): void {
    this.lastMask = null;
    this.executed = false;
    this.lastDepthSource = "none";
    const resources = [this.mask, this.ownDepth, this.program, this.triBuffer, this.traceProgram, this.traceHistory];
    this.mask = null;
    this.ownDepth = null;
    this.program = null;
    this.traceProgram = null;
    this.traceHistory = null;
    this.traceHistoryValid = false;
    this.lastTraceViewProjection = null;
    this.triBuffer = null;
    const failures: unknown[] = [];
    for (const resource of resources) {
      if (!resource || resource.disposed) continue;
      try { resource.dispose(); } catch (error) { failures.push(error); }
    }
    if (failures.length) throw new AggregateError(failures, "Contact shadow resource disposal failed");
  }

  dispose(): void {
    const owner = this.owner;
    this.unsubscribeLoss?.();
    this.unsubscribeLoss = undefined;
    this.owner = null;
    if (owner) clearContactShadowMaskTexture(owner, this.mask?.colorTexture ?? null);
    this.releaseResources();
  }

  private prepareDevice(device: RenderDevice): void {
    if (device.disposed || device.contextLost) throw new RenderDeviceError("Contact shadow device is unavailable", "CONTACT_SHADOW_DEVICE_UNAVAILABLE");
    if (this.owner !== device || this.ownerGeneration !== device.generation) {
      if (this.owner) clearContactShadowMaskTexture(this.owner, this.mask?.colorTexture ?? null);
      this.unsubscribeLoss?.();
      this.unsubscribeLoss = undefined;
      this.releaseResources();
      this.owner = device;
      this.ownerGeneration = device.generation;
      this.unsubscribeLoss = device.onDeviceLost?.(() => {
        setContactShadowMask(device, undefined);
        this.releaseResources();
      });
    }
  }

  private target(device: RenderDevice, current: RenderTarget | null, width: number, height: number, depth: boolean): RenderTarget {
    if (current && !current.disposed && !current.colorTexture.disposed && current.width === width && current.height === height &&
        (!depth || (current.depthTexture && !current.depthTexture.disposed))) return current;
    const next = depth
      ? device.createRenderTarget({ width, height, format: "rgba8", depth: "texture", label: OWN_DEPTH_LABEL })
      : createContactShadowMaskTarget(device, width, height);
    if (next.disposed || next.colorTexture.disposed || next.width !== width || next.height !== height ||
        next.colorTexture.width !== width || next.colorTexture.height !== height || (next.sampleCount ?? 1) !== 1 ||
        (depth && (!next.depthTexture || next.depthTexture.disposed || next.depthTexture.format !== "depth24" || next.depthTexture.dimension !== "2d"))) {
      next.dispose();
      throw new RenderDeviceError("Contact shadow target has invalid attachments", "CONTACT_SHADOW_TARGET_INVALID");
    }
    try { current?.dispose(); } catch (error) {
      try { next.dispose(); } catch (cleanup) {
        throw new AggregateError([error, cleanup], "Contact shadow target replacement failed");
      }
      throw error;
    }
    return next;
  }

  execute(context: RenderPassContext): void {
    const { device } = context;
    this.lastMask = null;
    this.executed = false;
    this.lastDepthSource = "none";
    this.prepareDevice(device);
    if (!device.getRenderTarget) throw new RenderDeviceError("Contact shadows require target state restoration", "CONTACT_SHADOW_STATE_UNAVAILABLE");
    if (device.kind === "webgpu" && !device.drawChecked) throw new RenderDeviceError("WebGPU contact shadows require checked draw submission", "CONTACT_SHADOW_SUBMISSION_UNAVAILABLE");
    if (![context.width, context.height].every((value) => Number.isSafeInteger(value) && value > 0)) throw new RenderDeviceError("Contact shadow dimensions must be positive integers", "CONTACT_SHADOW_SIZE_INVALID");
    const depthMode = contactShadowDepthMode(this.input.camera.depth);
    const sceneDepthConvention = this.input.sceneDepth?.available ? this.input.sceneDepth.linearize.depth : undefined;
    if (sceneDepthConvention) {
      const sceneMode = contactShadowDepthMode(sceneDepthConvention);
      if (sceneMode[0] !== depthMode[0] || sceneMode[1] !== depthMode[1]) {
        throw new RenderDeviceError("Contact shadow scene depth and camera use different depth conventions", "CONTACT_SHADOW_DEPTH_CONVENTION_UNSUPPORTED");
      }
    }
    const o = this.input.options ?? {};
    if (![o.length ?? 0.25, o.thickness ?? 0.05, o.steps ?? 12, o.intensity ?? 1].every(Number.isFinite) ||
        (o.length ?? 0.25) < 0 || (o.thickness ?? 0.05) < 0 || (o.steps ?? 12) < 1 || (o.intensity ?? 1) < 0 ||
        !this.input.sunDirection.every(Number.isFinite) || Math.hypot(...this.input.sunDirection) === 0) {
      throw new RenderDeviceError("Contact shadow options and light direction must be finite and valid", "CONTACT_SHADOW_INPUT_INVALID");
    }
    const lights = this.input.lights ?? [{ kind: "directional" as const, direction: this.input.sunDirection }];
    if (lights.length === 0 || lights.length > MAX_CONTACT_SHADOW_LIGHTS || lights.some((light) =>
      light.kind === "directional" ? !light.direction.every(Number.isFinite) || Math.hypot(...light.direction) === 0
        : light.kind !== "local" || !light.position.every(Number.isFinite))) {
      throw new RenderDeviceError("Contact shadow lights must be 1..64 finite directional or local lights", "CONTACT_SHADOW_INPUT_INVALID");
    }
    const localSteps = Math.min(16, Math.max(1, this.input.localSteps ?? o.steps ?? 12));
    if (!Number.isFinite(localSteps)) throw new RenderDeviceError("Contact shadow local steps must be finite", "CONTACT_SHADOW_INPUT_INVALID");
    const layout = contactShadowMaskLayout(lights.length);
    const viewProjection = cameraViewProjection(this.input.camera);
    // Resolve the inverse before drawing any caster so a bad camera cannot
    // leave a partly rendered depth frame behind and then publish it.
    const invViewProjection = invertMat4(viewProjection);
    const prevTarget = device.getRenderTarget();
    const w = Math.max(1, Math.floor(context.width / 2));
    const h = Math.max(1, Math.floor(context.height / 2));
    // The atlas keeps every light: when it would exceed the device texture limit, each layer shrinks instead.
    const maxDimension = Math.max(1, Math.floor(device.maxShadowAtlasSize ?? 4096));
    const layerScale = Math.min(1, maxDimension / (w * layout.columns), maxDimension / (h * layout.rows));
    const layerWidth = Math.max(1, Math.floor(w * layerScale));
    const layerHeight = Math.max(1, Math.floor(h * layerScale));
    this.layout = { ...layout, layerWidth, layerHeight };
    try {
      this.mask = this.target(device, this.mask, layerWidth * layout.columns, layerHeight * layout.rows, false);
      let depthTex: Texture | null = null;
      if (this.input.sceneDepth?.available && this.input.sceneDepth.texture) {
        depthTex = this.input.sceneDepth.texture;
        this.lastDepthSource = "scene";
      } else if (this.rendersDepth) {
        this.ownDepth = this.target(device, this.ownDepth, w, h, true);
        device.setRenderTarget(this.ownDepth);
        device.clear([0, 0, 0, 0]);
        this.drawCameraDepth(device, this.ownDepth, this.input.casters!, viewProjection, w, h);
        depthTex = this.ownDepth.depthTexture ?? null;
        this.lastDepthSource = "self";
      }
      if (!depthTex) {
        this.traceHistoryValid = false;
        device.setRenderTarget(this.mask);
        device.clear([1, 1, 1, 1]);
        this.lastMask = this.mask.colorTexture;
        return;
      }
      // WebGL also permits a color texture containing depth in its red channel;
      // WebGPU's depth2d binding specifically requires a depth attachment.
      if (depthTex.disposed || depthTex.dimension !== "2d" || (device.kind === "webgpu" && depthTex.format !== "depth24")) throw new RenderDeviceError("Contact shadows require a live compatible 2D depth texture", "CONTACT_SHADOW_DEPTH_INVALID");
      this.triBuffer ??= device.createBuffer("vertex", 24, new Float32Array([-1, -1, 3, -1, -1, 3]));
      const steps = Math.min(16, Math.max(1, o.steps ?? 12));
      const firstDirectional = lights.find((light) => light.kind === "directional");
      const sunSource = firstDirectional?.kind === "directional" ? firstDirectional.direction : this.input.sunDirection;
      const sun = normalize3([sunSource[0], sunSource[1], sunSource[2]]);
      if (this.input.trace) {
        // Trace mode (`shadows.rayTraced`) traces the one directional light into a single-layer mask (every channel holds
        // the sun's visibility, so slot 0 / channel r is the sun); the contributor marches nothing else in that mode.
        if (lights.length !== 1 || lights[0]!.kind !== "directional") {
          throw new RenderDeviceError("Ray-traced contact shadows trace exactly one directional light", "CONTACT_SHADOW_INPUT_INVALID");
        }
        this.executeTrace(device, this.input.trace, depthTex, viewProjection, invViewProjection, sun, depthMode, steps, layerWidth, layerHeight);
        return;
      }
      this.traceHistoryValid = false;
      this.lastTraceTemporal = false;
      this.program ??= device.createShaderProgram(CONTACT_MASK_SHADER_SOURCES);
      device.setRenderTarget(this.mask);
      const command = {
        label: "prd02-contact-shadow-mask",
        topology: "triangles" as const,
        vertexBuffer: this.triBuffer,
        vertexFormat: FULLSCREEN_TRIANGLE_FORMAT,
        vertexCount: 3,
        renderState: { depthTest: false, depthWrite: false, cullMode: "none" as const, blend: false, depthCompare: "always" as const },
        shader: this.program,
        uniforms: new Map<string, UniformValue>([
          ["u_prd02ContactDepth", new TextureBinding({
            name: "u_prd02ContactDepth",
            texture: depthTex,
            sampler: new Sampler({ minFilter: "nearest", magFilter: "nearest", addressU: "clamp-to-edge", addressV: "clamp-to-edge" }),
          })],
          ["u_prd02ContactInvViewProj", invViewProjection],
          ["u_prd02ContactViewProj", viewProjection],
          ["u_prd02ContactSun", sun],
          ["u_prd02ContactParams", [o.length ?? 0.25, o.thickness ?? 0.05, steps, 0.9]],
          ["u_prd02ContactNearFar", [this.input.camera.near, this.input.camera.far, this.input.camera.orthographic ? 1 : 0]],
          ["u_prd02ContactDepthMode", depthMode],
          ["u_prd02ContactLayout", [layout.columns, layout.rows, lights.length, localSteps]],
          ["u_prd02ContactLights", packContactLights(lights)],
          ["u_prd02ContactVolumes", packContactVolumes(this.input.lightVolumes)],
        ])
      };
      if (device.kind === "webgpu") device.drawChecked!(command);
      else device.draw(command);
      this.lastMask = this.mask.colorTexture;
      this.executed = true;
    } catch (error) {
      this.lastMask = null;
      this.executed = false;
      throw error;
    } finally {
      device.setRenderTarget(prevTarget);
    }
  }

  /**
   * Trace mode: ping-pongs two mask targets. The target written last frame becomes this frame's history; the history
   * is blended in (`mix(previous, current, temporalAlpha)`) only when the camera view-projection is bit-identical to
   * the last traced frame, the traced scene is unchanged and the mask keeps its size. Any camera or caster motion, a
   * late alpha map, a resize or a skipped frame uses the current frame alone, so stale visibility never smears.
   */
  private executeTrace(device: RenderDevice, trace: ContactTraceInput, depthTex: Texture, viewProjection: Mat4, invViewProjection: Mat4,
    sun: [number, number, number], depthMode: [number, number], steps: number, w: number, h: number): void {
    if (![trace.sunAngularRadius, trace.normalBias, trace.maxRayDistance, trace.samples, trace.frameIndex, trace.temporalAlpha].every(Number.isFinite)
      || [trace.scene.nodes, trace.scene.triangles, trace.scene.instances, trace.scene.surfaces, trace.scene.alphaAtlas].some((texture) => texture.disposed)) {
      throw new RenderDeviceError("Ray-traced contact shadow inputs must be finite and live", "CONTACT_SHADOW_INPUT_INVALID");
    }
    const previous = this.mask!;
    const vp = Float32Array.from(viewProjection as ArrayLike<number>);
    const historyUsable = this.traceHistoryValid && !trace.scene.rebuilt && !previous.disposed && previous.width === w && previous.height === h
      && this.lastTraceViewProjection !== null && this.lastTraceViewProjection.every((value, index) => value === vp[index]);
    // The previous output becomes the history; draw into the other target.
    const write = this.target(device, this.traceHistory, w, h, false);
    this.traceHistory = previous;
    this.mask = write;
    this.traceHistoryValid = false;
    this.traceProgram ??= device.createShaderProgram(CONTACT_TRACE_SHADER_SOURCES);
    const nearest = new Sampler({ minFilter: "nearest", magFilter: "nearest", addressU: "clamp-to-edge", addressV: "clamp-to-edge" });
    const o = this.input.options ?? {};
    device.setRenderTarget(write);
    const command = {
      label: "prd02-contact-shadow-trace",
      topology: "triangles" as const,
      vertexBuffer: this.triBuffer!,
      vertexFormat: FULLSCREEN_TRIANGLE_FORMAT,
      vertexCount: 3,
      renderState: { depthTest: false, depthWrite: false, cullMode: "none" as const, blend: false, depthCompare: "always" as const },
      shader: this.traceProgram,
      uniforms: new Map<string, UniformValue>([
        ["u_prd02ContactDepth", new TextureBinding({ name: "u_prd02ContactDepth", texture: depthTex, sampler: nearest })],
        ["u_prd02RtNodes", new TextureBinding({ name: "u_prd02RtNodes", texture: trace.scene.nodes, sampler: nearest })],
        ["u_prd02RtTriangles", new TextureBinding({ name: "u_prd02RtTriangles", texture: trace.scene.triangles, sampler: nearest })],
        ["u_prd02RtHistory", new TextureBinding({ name: "u_prd02RtHistory", texture: previous.colorTexture, sampler: nearest })],
        ["u_prd02RtInstances", new TextureBinding({ name: "u_prd02RtInstances", texture: trace.scene.instances, sampler: nearest })],
        ["u_prd02RtSurfaces", new TextureBinding({ name: "u_prd02RtSurfaces", texture: trace.scene.surfaces, sampler: nearest })],
        ["u_prd02RtAlphaAtlas", new TextureBinding({ name: "u_prd02RtAlphaAtlas", texture: trace.scene.alphaAtlas, sampler: nearest })],
        ["u_prd02ContactInvViewProj", invViewProjection],
        ["u_prd02ContactViewProj", viewProjection],
        ["u_prd02ContactSun", sun],
        ["u_prd02ContactParams", [o.length ?? 0.25, o.thickness ?? 0.05, steps, 0.9]],
        ["u_prd02ContactNearFar", [this.input.camera.near, this.input.camera.far, this.input.camera.orthographic ? 1 : 0]],
        ["u_prd02ContactDepthMode", depthMode],
        ["u_prd02RtParams", [Math.max(0, trace.sunAngularRadius), Math.max(0, trace.normalBias), Math.max(1e-3, trace.maxRayDistance), 0]],
        ["u_prd02RtSampling", [Math.max(1, Math.min(8, Math.round(trace.samples))), trace.frameIndex % 64, trace.scene.excluded.length > 0 ? 1 : 0, trace.scene.tlasRoot + 1]],
        ["u_prd02RtScene", [trace.scene.materialBase, trace.scene.alphaCell, trace.scene.alphaInstances > 0 ? 1 : 0, 0]],
        ["u_prd02RtTemporal", [Math.max(0.01, Math.min(1, trace.temporalAlpha)), historyUsable ? 1 : 0]]
      ])
    };
    if (device.kind === "webgpu") device.drawChecked!(command);
    else device.draw(command);
    this.lastMask = write.colorTexture;
    this.executed = true;
    this.lastTraceTemporal = historyUsable;
    this.lastTraceViewProjection = vp;
    this.traceHistoryValid = true;
  }
}

/**
 * Shader depth mode for the mask: [reversed 0|1, zero-to-one projection 0|1].
 * Standard and reversed depth (in either projection clip range) are supported;
 * the camera matrix the mask unprojects with is the one the depth was
 * rasterized with, so only the stored-depth decoding and the cleared (far)
 * value change. Logarithmic depth is not a projective encoding and is refused.
 * @internal
 */
export function contactShadowDepthMode(convention: Pick<DepthConvention, "mode" | "clipRange"> | undefined): [number, number] {
  if (!convention) return [0, 0];
  if (convention.mode === "logarithmic" || (convention.mode !== "standard" && convention.mode !== "reversed")) {
    throw new RenderDeviceError("Contact shadows require standard or reversed depth", "CONTACT_SHADOW_DEPTH_CONVENTION_UNSUPPORTED");
  }
  if (convention.clipRange !== "minus-one-to-one" && convention.clipRange !== "zero-to-one") {
    throw new RenderDeviceError("Contact shadows require a known depth clip range", "CONTACT_SHADOW_DEPTH_CONVENTION_UNSUPPORTED");
  }
  return [convention.mode === "reversed" ? 1 : 0, convention.clipRange === "zero-to-one" ? 1 : 0];
}

function cameraViewProjection(camera: ContactShadowPassInput["camera"]): Mat4 {
  return (camera.viewProjectionMatrix ?? multiplyMat4(
    camera.projectionMatrix as unknown as Mat4,
    camera.viewMatrix as unknown as Mat4)) as unknown as Mat4;
}

/** Atlas layout plus the per-layer pixel size. */
export interface ContactShadowMaskAtlasLayout {
  readonly layers: number;
  readonly columns: number;
  readonly rows: number;
  readonly layerWidth: number;
  readonly layerHeight: number;
}

/** `u_prd02ContactLights`: one vec4 per slot (direction toward with w 0, or position with w 1); unused slots w = -1. */
export function packContactLights(lights: readonly ContactShadowLightInput[]): Float32Array {
  const data = new Float32Array(MAX_CONTACT_SHADOW_LIGHTS * 4);
  for (let slot = 0; slot < MAX_CONTACT_SHADOW_LIGHTS; slot += 1) {
    const light = lights[slot];
    if (!light) { data[slot * 4 + 3] = -1; continue; }
    const v = light.kind === "directional" ? normalize3([light.direction[0], light.direction[1], light.direction[2]]) : light.position;
    data.set([v[0], v[1], v[2], light.kind === "directional" ? 0 : 1], slot * 4);
  }
  return data;
}

/** Widens the cone the march keeps, in radians: covers the bilinear mask lookup at the edge, where the light is almost zero. */
const CONTACT_CONE_SLACK = 0.03;

/** `u_prd02ContactVolumes`: each slot's spot cone, or a vector every receiver passes. */
export function packContactVolumes(volumes: readonly (ContactLightVolume | undefined)[] | undefined): Float32Array {
  const data = new Float32Array(MAX_CONTACT_SHADOW_LIGHTS * 4);
  for (let slot = 0; slot < MAX_CONTACT_SHADOW_LIGHTS; slot += 1) {
    const cone = volumes?.[slot]?.cone;
    data.set(cone ? [...cone.direction, Math.cos(Math.min(Math.PI, cone.halfAngle + CONTACT_CONE_SLACK))] : [0, 0, 0, -1], slot * 4);
  }
  return data;
}

function normalize3(v: [number, number, number]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
