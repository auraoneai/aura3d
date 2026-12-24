/**
 * Native WebGPU depth-reading post stages: S4 god rays, S7 object and camera motion blur
 * and the legacy `volumetric-light` pass.
 *
 * The WebGL2 v2 chain runs god rays and motion blur in `post/v2Stages.ts`; the
 * legacy volumetric light is the CPU kernel `volumetricLightPixels`. These are
 * WGSL ports that run inside the WebGPU native post chain. They read the
 * forward target's own depth attachment (single-sample or 4x multisampled, in
 * which case sample 0 is read), so they need no public sampleable depth
 * texture. Depth is decoded with the frame's depth convention and inverse
 * projection, the same decode the WebGL2 chain uses (`writeDepthUniforms`).
 *
 * Coordinates: the WebGL2 shaders work in bottom-left uv. These ports keep that
 * convention for every quantity they share with WebGL2 (light uv, NDC, the
 * legacy kernel's pixel rows) and convert only at texture access, so the same
 * options land on the same screen position on both backends.
 *
 * Bind convention (the device's sampled fullscreen pass, auto layout):
 * binding 0 uniform, binding 1 linear sampler, binding 2.. textures. The
 * S7 tile pass loads float velocity directly and omits the sampler.
 */

import type {
  WebGPUDepthDecode,
  WebGPUGodRaysRequest,
  WebGPUMotionBlurRequest,
  WebGPUVolumetricLightUniformInput
} from "./WebGPUDepthEffectRequests";
export {
  type WebGPUDepthDecode,
  type WebGPUGodRaysRequest,
  type WebGPUMotionBlurRequest,
  type WebGPUVolumetricLightUniformInput,
  type WebGPUDepthEffectCamera,
  type WebGPUGodRaysOptions,
  type WebGPUMotionBlurOptions,
  webgpuGodRayColor,
  invertColumnMajor4,
  resolveWebGPUDepthDecode,
  resolveWebGPUGodRays,
  resolveWebGPUMotionBlur
} from "./WebGPUDepthEffectRequests";

/** Validates legacy volumetric-light options with the CPU kernel's ranges and defaults. */
export function resolveWebGPUVolumetricLight(options: Readonly<Record<string, unknown>>): WebGPUVolumetricLightUniformInput {
  const range = (name: string, fallback: number, min: number, max: number): number => {
    const value = options[name] === undefined ? fallback : options[name];
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
      throw new RangeError(`Volumetric light ${name} must be finite and within [${min}, ${max}].`);
    }
    return value;
  };
  const lightPosition = (options.lightPosition ?? [0.5, 0.18]) as readonly number[];
  if (!Array.isArray(lightPosition) || lightPosition.length !== 2 || !lightPosition.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)) {
    throw new RangeError("Volumetric light position must contain two finite normalized coordinates.");
  }
  const color = (options.color ?? [1, 0.88, 0.62]) as readonly number[];
  if (!Array.isArray(color) || color.length !== 3 || !color.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)) {
    throw new RangeError("Volumetric light color must contain three finite values within [0, 1].");
  }
  const samples = range("samples", 32, 4, 128);
  if (!Number.isInteger(samples)) throw new RangeError("Volumetric light samples must be an integer in [4, 128].");
  return {
    lightPosition: [lightPosition[0]!, lightPosition[1]!],
    color: [color[0]!, color[1]!, color[2]!],
    density: range("density", 0.9, 0.01, 2),
    decay: range("decay", 0.96, 0, 1),
    weight: range("weight", 0.18, 0, 2),
    exposure: range("exposure", 0.72, 0, 4),
    samples,
    occlusionThreshold: range("occlusionThreshold", 0.985, 0, 1),
    dither: options.dither === true
  };
}

/* ------------------------------------------------------------------ *
 * Uniform packing. Each layout matches the WGSL struct below.
 * ------------------------------------------------------------------ */

const DEPTH_MODE = { standard: 0, reversed: 1, logarithmic: 2 } as const;
/** Stand-in for an infinite far plane; any linear depth this large reads as sky. */
const FAR_LIMIT = 3.0e38;

function writeDecode(out: Float32Array, offset: number, decode: WebGPUDepthDecode): void {
  out.set(decode.inverseProjection, offset);
  out[offset + 16] = decode.near;
  out[offset + 17] = Math.min(decode.far, FAR_LIMIT);
  out[offset + 18] = DEPTH_MODE[decode.mode];
  out[offset + 19] = decode.clipRange === "zero-to-one" ? 1 : 0;
}

/** 144 bytes: decode (80), light, color, shape, frame. */
export function webgpuGodRaysUniforms(request: WebGPUGodRaysRequest, fullWidth: number, halfWidth: number, halfHeight: number): Float32Array {
  const out = new Float32Array(36);
  writeDecode(out, 0, request.decode);
  out.set([request.lightUv[0], request.lightUv[1], request.lightClipW, request.intensity], 20);
  out.set([request.color[0], request.color[1], request.color[2], request.decay], 24);
  // Disk feather radii are fixed in the WebGL2 stage (0.08 outer, 0.02 inner).
  out.set([0.08, 0.02, request.density, request.medium], 28);
  // Lane 514: frame-anchored shafts map the half-res pass onto the full frame; otherwise the legacy mapping (scale 1).
  out.set([request.frameAnchored ? fullWidth / halfWidth : 1, request.samples, halfHeight, 0], 32);
  return out;
}

/** 160 bytes: reprojection (64), decode (80), frame. */
export function webgpuMotionVelocityUniforms(request: WebGPUMotionBlurRequest, width: number, height: number): Float32Array {
  const out = new Float32Array(40);
  out.set(request.reprojection, 0);
  writeDecode(out, 16, request.decode);
  out.set([request.jitterClip[0], request.jitterClip[1], width, height], 36);
  return out;
}

/** 16 bytes holding tile size and the UV-to-pixel conversion for object velocity. */
export function webgpuMotionTileUniforms(request: WebGPUMotionBlurRequest, step: 0 | 1 = 0): Float32Array {
  return new Float32Array([request.tileSize, request.velocity ? request.velocity.width : 1, request.velocity ? request.velocity.height : 1, step]);
}

/** 96 bytes: decode (80), blur. */
export function webgpuMotionReconstructUniforms(request: WebGPUMotionBlurRequest): Float32Array {
  const out = new Float32Array(24);
  writeDecode(out, 0, request.decode);
  out.set([request.shutter, request.maxBlurPx, request.samples, request.tileSize], 20);
  return out;
}

/** 64 bytes: light, march, color, depth. `depthDecode` supplies near/far for the logarithmic standardisation. */
export function webgpuVolumetricLightUniforms(input: WebGPUVolumetricLightUniformInput, width: number, height: number,
  depth: { readonly mode: WebGPUDepthDecode["mode"]; readonly near: number; readonly far: number }): Float32Array {
  const out = new Float32Array(16);
  // The CPU kernel walks rows of a bottom-up WebGL readback; keep that convention.
  out.set([input.lightPosition[0] * (width - 1), input.lightPosition[1] * (height - 1), input.density, input.decay], 0);
  out.set([input.weight, input.exposure, input.samples, input.occlusionThreshold], 4);
  out.set([input.color[0], input.color[1], input.color[2], input.dither ? 1 : 0], 8);
  out.set([DEPTH_MODE[depth.mode], depth.near, Math.min(depth.far, FAR_LIMIT), 0], 12);
  return out;
}

/* ------------------------------------------------------------------ *
 * WGSL
 * ------------------------------------------------------------------ */

const fragmentCache = new Map<string, string>();

/** Generated once per variant: the device keys its pipeline cache on the WGSL text. */
function memo(key: string, build: () => string): string {
  let code = fragmentCache.get(key);
  if (code === undefined) { code = build(); fragmentCache.set(key, code); }
  return code;
}

function depthBinding(binding: number, multisampled: boolean): string {
  return `@group(0) @binding(${binding}) var depthTex: ${multisampled ? "texture_depth_multisampled_2d" : "texture_depth_2d"};`;
}

/** Sample 0 of the forward depth attachment at a clamped pixel (top-left origin). */
const LOAD_DEPTH_WGSL = /* wgsl */ `
fn a3dLoadDepth(pixel: vec2<i32>) -> f32 {
  let size = vec2<i32>(textureDimensions(depthTex));
  return textureLoad(depthTex, clamp(pixel, vec2<i32>(0), size - vec2<i32>(1)), 0);
}`;

/** WGSL port of the WebGL2 v2 DEPTH_FUNCTIONS (`auraNdcDepth`, `auraLinearDepth`, `auraLogNdcDepth`). */
const DECODE_STRUCT_WGSL = /* wgsl */ `
struct DepthDecode {
  invProj: mat4x4<f32>,
  params: vec4<f32>, // near, far, mode (0 standard, 1 reversed, 2 logarithmic), clip zero-to-one
};`;

function decodeFunctionsWgsl(field: string): string {
  return /* wgsl */ `
const A3D_SKY_DEPTH: f32 = 3e38;
fn a3dNdcDepth(depth: f32) -> f32 {
  return select(depth * 2.0 - 1.0, depth, ${field}.params.w > 0.5);
}
fn a3dLinearDepth(ndcXY: vec2<f32>, depth: f32) -> f32 {
  let mode = i32(${field}.params.z + 0.5);
  if ((mode == 1 && depth <= 0.0) || (mode != 1 && depth >= 1.0)) { return A3D_SKY_DEPTH; }
  let near = ${field}.params.x;
  let far = ${field}.params.y;
  if (mode == 2) {
    if (!(near > 0.0) || !(far > near) || far >= A3D_SKY_DEPTH) { return A3D_SKY_DEPTH; }
    return exp(mix(log(near), log(far), depth));
  }
  let view = ${field}.invProj * vec4<f32>(ndcXY, a3dNdcDepth(depth), 1.0);
  if (abs(view.w) < 1e-20 || view.w != view.w || view.z != view.z) { return A3D_SKY_DEPTH; }
  let viewDepth = -view.z / view.w;
  if (viewDepth != viewDepth || abs(viewDepth) >= A3D_SKY_DEPTH) { return A3D_SKY_DEPTH; }
  return viewDepth;
}
fn a3dLogNdcDepth(ndcXY: vec2<f32>, viewDepth: f32) -> f32 {
  let q = ${field}.invProj * vec4<f32>(ndcXY, 0.0, 1.0);
  let zColumn = ${field}.invProj[2];
  let denominator = zColumn.z + viewDepth * zColumn.w;
  if (abs(denominator) < 1e-20) { return 0.0; }
  return -(q.z + viewDepth * q.w) / denominator;
}
/** Linear view depth at a bottom-left uv. */
fn a3dLinearDepthAtGlUv(uv: vec2<f32>) -> f32 {
  let size = vec2<f32>(textureDimensions(depthTex));
  let pixel = vec2<i32>(floor(vec2<f32>(uv.x, 1.0 - uv.y) * size));
  return a3dLinearDepth(uv * 2.0 - 1.0, a3dLoadDepth(pixel));
}`;
}

/**
 * S4 god rays: half-res radial march, a line-for-line port of GODRAYS_GLSL
 * (emitter falloff, decay-weighted mean, disk, density, medium, uv scale).
 */
export function webgpuGodRaysFragment(multisampled: boolean): string {
  return memo(`webgpuGodRaysFragment:${multisampled}`, () => /* wgsl */ `${DECODE_STRUCT_WGSL}
struct GodRays {
  decode: DepthDecode,
  light: vec4<f32>, // lightUv (bottom-left), lightClipW, intensity
  color: vec4<f32>, // rgb, decay
  shape: vec4<f32>, // diskOuter, diskInner, density, medium
  frame: vec4<f32>, // uvScale, samples, output height, unused
};
@group(0) @binding(0) var<uniform> u: GodRays;
@group(0) @binding(1) var linearSampler: sampler;
@group(0) @binding(2) var hdrTex: texture_2d<f32>;
${depthBinding(3, multisampled)}
${LOAD_DEPTH_WGSL}
${decodeFunctionsWgsl("u.decode")}
const EMIT_RADIUS: f32 = 0.6;

fn sampleHdr(uv: vec2<f32>) -> vec4<f32> {
  return textureSampleLevel(hdrTex, linearSampler, vec2<f32>(uv.x, 1.0 - uv.y), 0.0);
}

@fragment
fn fs_godrays(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let glFrag = vec2<f32>(position.x, u.frame.z - position.y);
  let hdrSize = vec2<f32>(textureDimensions(hdrTex));
  let uvScale = select(1.0, u.frame.x, u.frame.x > 0.0);
  let uv = glFrag * uvScale / hdrSize;
  let lightUv = u.light.xy;
  let dir = lightUv - uv;
  let dist = length(dir);
  let density = select(1.0, u.shape.z, u.shape.z > 0.0);
  let samples = i32(u.frame.y + 0.5);
  let stepUv = select(vec2<f32>(0.0), dir * density / f32(max(samples, 1)), dist > 0.0);
  let offScreen = clamp(1.0 - (max(abs(lightUv.x - 0.5), abs(lightUv.y - 0.5)) - 0.5) * 4.0, 0.0, 1.0)
    * step(0.0, u.light.z);
  let aspect = vec2<f32>(hdrSize.x / max(hdrSize.y, 1.0), 1.0);
  let far = u.decode.params.y;
  var marchWeight = 1.0;
  var weightSum = 0.0;
  var accum = vec3<f32>(0.0);
  var sampleUv = uv;
  for (var i = 0; i < 128; i = i + 1) {
    if (i >= samples) { break; }
    sampleUv = sampleUv + stepUv;
    let hdr = sampleHdr(sampleUv);
    let linZ = a3dLinearDepthAtGlUv(sampleUv);
    let sky = linZ >= far * 0.999;
    let luma = dot(hdr.rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
    let nearLight = 1.0 - smoothstep(0.0, EMIT_RADIUS, length((sampleUv - lightUv) * aspect));
    var src = select(vec3<f32>(0.0), hdr.rgb * nearLight, sky || luma > 4.0);
    if (sky) { src = src + vec3<f32>(smoothstep(u.shape.x, u.shape.y, length(sampleUv - lightUv))); }
    accum = accum + marchWeight * src;
    weightSum = weightSum + marchWeight;
    marchWeight = marchWeight * u.color.w;
  }
  let shaft = accum / max(weightSum, 1e-4);
  let viewZ = min(a3dLinearDepthAtGlUv(uv), far);
  let medium = select(1.0, 1.0 - exp(-u.shape.w * viewZ), u.shape.w > 0.0);
  return vec4<f32>(shaft * u.color.rgb * u.light.w * offScreen * medium, 1.0);
}
`);
}

/** Additive S4 composite: full-res HDR plus the bilinearly upsampled half-res shafts. Keeps the scene alpha. */
export const WEBGPU_GODRAYS_COMPOSITE_FRAGMENT = /* wgsl */ `
@group(0) @binding(0) var<uniform> params: vec4<f32>;
@group(0) @binding(1) var linearSampler: sampler;
@group(0) @binding(2) var hdrTex: texture_2d<f32>;
@group(0) @binding(3) var shaftTex: texture_2d<f32>;
@fragment
fn fs_godrays_composite(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let pixel = vec2<i32>(position.xy);
  let base = textureLoad(hdrTex, pixel, 0);
  let uv = position.xy * params.xy;
  let shaft = textureSampleLevel(shaftTex, linearSampler, uv, 0.0);
  return vec4<f32>(base.rgb + shaft.rgb, base.a);
}`;

/**
 * S1-C camera velocity in pixels (top-left, +y down) from depth reprojection.
 * Port of CAMERA_VELOCITY_GLSL; sky pixels get zero velocity as on WebGL2.
 */
export function webgpuMotionVelocityFragment(multisampled: boolean): string {
  return memo(`webgpuMotionVelocityFragment:${multisampled}`, () => /* wgsl */ `${DECODE_STRUCT_WGSL}
struct MotionVelocity {
  reprojection: mat4x4<f32>,
  decode: DepthDecode,
  frame: vec4<f32>, // jitterClip.xy, width, height
};
@group(0) @binding(0) var<uniform> u: MotionVelocity;
@group(0) @binding(1) var linearSampler: sampler;
${depthBinding(2, multisampled)}
${LOAD_DEPTH_WGSL}
${decodeFunctionsWgsl("u.decode")}

@fragment
fn fs_motion_velocity(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  _ = linearSampler;
  let size = u.frame.zw;
  let uv = vec2<f32>(position.x / size.x, 1.0 - position.y / size.y);
  let ndcCurr = uv * 2.0 - 1.0 - u.frame.xy;
  let d = a3dLoadDepth(vec2<i32>(position.xy));
  let linearDepth = a3dLinearDepth(ndcCurr, d);
  if (linearDepth >= 2.9e38) { return vec4<f32>(0.0, 0.0, 0.0, 1.0); }
  let mode = i32(u.decode.params.z + 0.5);
  let ndcZ = select(a3dNdcDepth(d), a3dLogNdcDepth(ndcCurr, linearDepth), mode == 2);
  let clipPrev = u.reprojection * vec4<f32>(ndcCurr, ndcZ, 1.0);
  if (abs(clipPrev.w) < 1e-20 || clipPrev.w != clipPrev.w) { return vec4<f32>(0.0, 0.0, 0.0, 1.0); }
  let velocity = (ndcCurr - clipPrev.xy / clipPrev.w) * 0.5;
  return vec4<f32>(velocity.x * size.x, -velocity.y * size.y, 0.0, 1.0);
}
`);
}

/**
 * S1 for native TAA. The current per-view rgba32f linear-depth plane doubles
 * as a guide. R survives the history swap, GB are current-minus-previous UV
 * in top-left space and A is the camera-reprojected depth in the prior view.
 * The projection (including depth convention) must be stable across the pair.
 */
export const WEBGPU_TAA_GUIDE_FRAGMENT = /* wgsl */ `${DECODE_STRUCT_WGSL}
struct TaaGuide {
  reprojection: mat4x4<f32>,
  decode: DepthDecode,
  frame: vec4<f32>,
};
@group(0) @binding(0) var<uniform> u: TaaGuide;
@group(0) @binding(1) var linearSampler: sampler;
${depthBinding(2, false)}
${LOAD_DEPTH_WGSL}
${decodeFunctionsWgsl("u.decode")}

@fragment
fn fs_taa_guide(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  _ = linearSampler;
  let uv = position.xy / u.frame.zw;
  let ndc = vec2<f32>(uv.x, 1.0 - uv.y) * 2.0 - 1.0 - u.frame.xy;
  let depth = a3dLoadDepth(vec2<i32>(position.xy));
  let z = a3dLinearDepth(ndc, depth);
  let invalid = vec4<f32>(z, 3.0, 3.0, A3D_SKY_DEPTH);
  if (z >= 2.9e38) { return invalid; }
  let ndcZ = select(a3dNdcDepth(depth), a3dLogNdcDepth(ndc, z), u.decode.params.z > 1.5);
  let previous = u.reprojection * vec4<f32>(ndc, ndcZ, 1.0);
  if (!(previous.w > 1e-20)) { return invalid; }
  let previousNdc = previous.xyz / previous.w;
  let previousEye = u.decode.invProj * vec4<f32>(previousNdc, 1.0);
  if (!(abs(previousEye.w) > 1e-20)) { return invalid; }
  return vec4<f32>(z, (ndc - previousNdc.xy) * vec2<f32>(0.5, -0.5), -previousEye.z / previousEye.w);
}
`;

/** Tile max of the per-pixel velocity (largest magnitude, direction kept). */
export const WEBGPU_MOTION_TILE_MAX_FRAGMENT = /* wgsl */ `
@group(0) @binding(0) var<uniform> params: vec4<f32>; // tile size, UV-to-pixel scale.xy, step (0 along x, 1 along y)
@group(0) @binding(2) var velocityTex: texture_2d<f32>;
// The largest velocity of a tile in two steps: of each tile row, then of the tile's rows. One pass read the whole tile in
// one fragment, so few fragments did all the work. The first step keeps the source's own values, so both compare the same.
@fragment
fn fs_motion_tile(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let tileSize = i32(params.x + 0.5);
  let columns = params.w > 0.5;
  let along = select(vec2<i32>(1, 0), vec2<i32>(0, 1), columns);
  let first = vec2<i32>(position.xy) * select(vec2<i32>(tileSize, 1), vec2<i32>(1, tileSize), columns);
  let size = vec2<i32>(textureDimensions(velocityTex));
  var best = vec4<f32>(0.0);
  var mag = 0.0;
  for (var i = 0; i < 32; i = i + 1) {
    let p = first + along * i;
    if (i >= tileSize || p.x >= size.x || p.y >= size.y) { break; }
    let texel = textureLoad(velocityTex, p, 0);
    let v = texel.rg * params.yz;
    let m = dot(v, v);
    if (m > mag) { mag = m; best = select(vec4<f32>(texel.rg, vec2<f32>(p)), vec4<f32>(v, texel.ba), columns); }
  }
  return best;
}`;

/** 3x3 neighbourhood max of the tile velocities. */
export const WEBGPU_MOTION_NEIGHBOR_FRAGMENT = /* wgsl */ `
@group(0) @binding(0) var<uniform> params: vec4<f32>;
@group(0) @binding(1) var linearSampler: sampler;
@group(0) @binding(2) var tileTex: texture_2d<f32>;
@fragment
fn fs_motion_neighbor(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  _ = linearSampler;
  _ = params;
  let tile = vec2<i32>(position.xy);
  let size = vec2<i32>(textureDimensions(tileTex));
  var best = vec4<f32>(0.0);
  var mag = 0.0;
  for (var y = -1; y <= 1; y = y + 1) {
    for (var x = -1; x <= 1; x = x + 1) {
      let v = textureLoad(tileTex, clamp(tile + vec2<i32>(x, y), vec2<i32>(0), size - vec2<i32>(1)), 0);
      let m = dot(v.xy, v.xy);
      if (m > mag) { mag = m; best = v; }
    }
  }
  return best;
}`;

/**
 * McGuire reconstruction along the neighbourhood-max velocity: a tap in front counts as far as its own motion
 * reaches, a tap behind as far as the pixel's motion reaches. Port of MB_RECONSTRUCT_GLSL; linear depth is decoded
 * from the depth attachment per tap instead of a linear-depth target, and tile velocities are already in pixels.
 */
export function webgpuMotionReconstructFragment(multisampled: boolean): string {
  return memo(`webgpuMotionReconstructFragment:${multisampled}`, () => /* wgsl */ `${DECODE_STRUCT_WGSL}
struct MotionBlur {
  decode: DepthDecode,
  blur: vec4<f32>, // shutter, maxBlurPx, samples, tileSize
};
@group(0) @binding(0) var<uniform> u: MotionBlur;
@group(0) @binding(1) var linearSampler: sampler;
@group(0) @binding(2) var colorTex: texture_2d<f32>;
@group(0) @binding(3) var neighborTex: texture_2d<f32>;
${depthBinding(4, multisampled)}
@group(0) @binding(5) var velocityTex: texture_2d<f32>;
${LOAD_DEPTH_WGSL}
${decodeFunctionsWgsl("u.decode")}

fn motionPixels(velocity: vec2<f32>, size: vec2<f32>) -> vec2<f32> {
  let px = clamp(velocity, vec2<f32>(-1e10), vec2<f32>(1e10)) * clamp(u.blur.x, -1e10, 1e10);
  let component = max(abs(px.x), abs(px.y));
  if (component == 0.0) { return vec2<f32>(0.0); }
  let direction = px / component;
  let maxLen = clamp(u.blur.y, 0.0, 2.0 * length(size));
  return direction * min(component, maxLen / length(direction));
}
// Half the length of motionPixels, without its direction. Velocities are at most a quarter of the frame, so nothing overflows here.
fn reachAt(pixel: vec2<i32>, scale: vec2<f32>, maxReach: f32) -> f32 {
  return min(0.5 * length(clamp(textureLoad(velocityTex, pixel, 0).rg * scale, vec2<f32>(-1e10), vec2<f32>(1e10))), maxReach);
}
fn motionCone(d: f32, reach: f32) -> f32 { return clamp(1.0 - d / max(reach, 1e-4), 0.0, 1.0); }
fn motionCylinder(d: f32, reach: f32) -> f32 { return 1.0 - smoothstep(0.95 * reach, 1.05 * reach + 1e-4, d); }

fn linearAtPixel(pixel: vec2<i32>, size: vec2<f32>) -> f32 {
  let uv = vec2<f32>((f32(pixel.x) + 0.5) / size.x, 1.0 - (f32(pixel.y) + 0.5) / size.y);
  return a3dLinearDepth(uv * 2.0 - 1.0, a3dLoadDepth(pixel));
}

@fragment
fn fs_motion_reconstruct(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let sizeI = vec2<i32>(textureDimensions(colorTex));
  let size = vec2<f32>(sizeI);
  let pixel = clamp(vec2<i32>(position.xy), vec2<i32>(0), sizeI - vec2<i32>(1));
  let src = textureLoad(colorTex, pixel, 0);
  let neighborMax = vec2<i32>(textureDimensions(neighborTex)) - vec2<i32>(1);
  let tile = clamp(pixel / max(i32(u.blur.w + 0.5), 1), vec2<i32>(0), neighborMax);
  let neighbor = motionPixels(textureLoad(neighborTex, tile, 0).rg, size);
  let blurLength = length(neighbor);
  // One tap per pixel of the blur is enough: a short blur takes fewer than the authored count.
  let samples = min(clamp(i32(u.blur.z + 0.5), 1, 16), i32(ceil(blurLength)) + 1);
  if (blurLength < 0.5 || samples == 1) { return src; }
  let scale = size * clamp(u.blur.x, -1e10, 1e10);
  let maxReach = 0.5 * clamp(u.blur.y, 0.0, 2.0 * length(size));
  let zSelf = linearAtPixel(pixel, size);
  let reachSelf = reachAt(pixel, scale, maxReach);
  var wsum = 1.0 / max(reachSelf, 0.5);
  var sum = src * wsum;
  for (var i = 0; i < samples; i = i + 1) {
    let t = (f32(i) + 0.5) / f32(samples) - 0.5;
    let d = blurLength * abs(t);
    // The colour is filtered at the tap's own place; its motion and depth are those of the pixel it lies in.
    let pos = clamp(vec2<f32>(pixel) + neighbor * t, vec2<f32>(0.0), size - vec2<f32>(1.0));
    let tapPx = vec2<i32>(pos + vec2<f32>(0.5));
    let reachTap = reachAt(tapPx, scale, maxReach);
    // Neither motion reaches this tap: its weight is zero whatever its depth and colour are.
    if (d >= 1.05 * max(reachTap, reachSelf) + 1e-4) { continue; }
    let ahead = (zSelf - linearAtPixel(tapPx, size)) / 0.05;
    let w = clamp(1.0 + ahead, 0.0, 1.0) * motionCone(d, reachTap) + clamp(1.0 - ahead, 0.0, 1.0) * motionCone(d, reachSelf)
      + 2.0 * motionCylinder(d, reachTap) * motionCylinder(d, reachSelf);
    var sampleColor = textureSampleLevel(colorTex, linearSampler, (pos + vec2<f32>(0.5)) / size, 0.0);
    if (src.a <= 1.0) { sampleColor.a = clamp(sampleColor.a, 0.0, 1.0); }
    sum = sum + sampleColor * w;
    wsum = wsum + w;
  }
  let filtered = sum / wsum;
  return select(filtered, vec4<f32>(filtered.rgb, src.a), src.a > 1.0);
}
`);
}

/**
 * Legacy `volumetric-light`: a port of the CPU kernel `volumetricLightPixels`
 * on the display-space (LDR) frame. The kernel walks the rows of a bottom-up
 * readback and compares standard window depth with the occlusion threshold;
 * reversed and logarithmic depth are converted to standard window depth first.
 */
export function webgpuVolumetricLightFragment(multisampled: boolean): string {
  return memo(`webgpuVolumetricLightFragment:${multisampled}`, () => /* wgsl */ `
struct VolumetricLight {
  light: vec4<f32>,  // lightX, lightY (pixels, bottom-up rows), density, decay
  march: vec4<f32>,  // weight, exposure, samples, occlusionThreshold
  color: vec4<f32>,  // rgb, dither
  depth: vec4<f32>,  // mode, near, far, unused
};
@group(0) @binding(0) var<uniform> u: VolumetricLight;
@group(0) @binding(1) var linearSampler: sampler;
@group(0) @binding(2) var colorTex: texture_2d<f32>;
${depthBinding(3, multisampled)}
${LOAD_DEPTH_WGSL}

fn standardDepth(raw: f32) -> f32 {
  let mode = i32(u.depth.x + 0.5);
  if (mode == 1) { return clamp(1.0 - raw, 0.0, 1.0); }
  if (mode == 2) {
    let near = u.depth.y;
    let far = u.depth.z;
    if (!(near > 0.0) || !(far > near)) { return clamp(raw, 0.0, 1.0); }
    let z = exp(mix(log(near), log(far), raw));
    return clamp(far * (z - near) / (z * (far - near)), 0.0, 1.0);
  }
  return clamp(raw, 0.0, 1.0);
}

fn bayer2(x: i32, y: i32) -> f32 {
  let index = ((y & 1) << 1u) | (x & 1);
  if (index == 0) { return -0.375; }
  if (index == 1) { return 0.375; }
  if (index == 2) { return -0.125; }
  return 0.125;
}

@fragment
fn fs_volumetric_light(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  _ = linearSampler;
  let sizeI = vec2<i32>(textureDimensions(colorTex));
  let x = i32(position.x);
  let rowTop = i32(position.y);
  let y = sizeI.y - 1 - rowTop;
  let samples = i32(u.march.z + 0.5);
  let deltaX = ((u.light.x - f32(x)) / f32(samples)) * u.light.z;
  let deltaY = ((u.light.y - f32(y)) / f32(samples)) * u.light.z;
  var sampleX = f32(x);
  var sampleY = f32(y);
  var illuminationDecay = 1.0;
  var scattering = 0.0;
  for (var i = 0; i < 128; i = i + 1) {
    if (i >= samples) { break; }
    sampleX = sampleX + deltaX;
    sampleY = sampleY + deltaY;
    let sx = clamp(i32(round(sampleX)), 0, sizeI.x - 1);
    let sy = clamp(i32(round(sampleY)), 0, sizeI.y - 1);
    let texel = vec2<i32>(sx, sizeI.y - 1 - sy);
    let c = textureLoad(colorTex, texel, 0);
    let luminance = c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;
    let source = max(0.0, luminance - 0.42) / 0.58;
    let visible = select(0.0, 1.0, standardDepth(a3dLoadDepth(texel)) >= u.march.w || source > 0.05);
    scattering = scattering + source * visible * illuminationDecay * u.march.x;
    illuminationDecay = illuminationDecay * u.light.w;
  }
  let boost = scattering * u.march.y;
  let before = textureLoad(colorTex, vec2<i32>(x, rowTop), 0);
  let dither = select(0.0, bayer2(x, y), u.color.w > 0.5) / 255.0;
  return vec4<f32>(clamp(before.rgb + u.color.rgb * boost + vec3<f32>(dither), vec3<f32>(0.0), vec3<f32>(1.0)), before.a);
}
`);
}

/** March in view depth, then jointly upsample against the full-resolution scene depth. */
export function shadowShaftFragment(multisampled: boolean, blend: boolean): string {
  return memo(`shadowShaft:${multisampled}:${blend}`, () => `${DECODE_STRUCT_WGSL}
struct Shaft {
  decode: DepthDecode,
  viewToLight: mat4x4<f32>,
  settings: vec4<f32>, // shadow bias, strength, medium, step count
  color: vec4<f32>,
}
@group(0) @binding(0) var<uniform> u: Shaft;
@group(0) @binding(1) var linearSampler: sampler;
@group(0) @binding(2) var scene: texture_2d<f32>;
${depthBinding(3, multisampled)}
@group(0) @binding(4) var guide: texture_2d<f32>;
${LOAD_DEPTH_WGSL}
${decodeFunctionsWgsl("u.decode")}
@fragment
fn shaft(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let size = vec2<i32>(textureDimensions(scene));
  let halfSize = max(size / 2, vec2<i32>(1));
  let uv = position.xy / vec2<f32>(${blend ? "size" : "halfSize"});
  let glUv = vec2<f32>(uv.x, 1.0 - uv.y);
  let z = min(a3dLinearDepthAtGlUv(glUv), min(u.decode.params.y, 1e8));
  let base = textureSampleLevel(scene, linearSampler, uv, 0.0);
  ${blend ? `
  let center = uv * vec2<f32>(halfSize);
  var sum = vec3<f32>(0.0);
  var total = 0.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let cell = clamp(vec2<i32>(center) + vec2<i32>(x,y), vec2<i32>(0), halfSize - 1);
      let tap = textureLoad(guide, cell, 0);
      let delta = vec2<f32>(cell) + 0.5 - center;
      let factor = exp(-dot(delta, delta) - 24.0 * abs(tap.a - log2(1.0 + z)));
      sum += factor * tap.rgb;
      total += factor;
    }
  }
  return vec4<f32>(base.rgb + sum / max(total, 0.0001), base.a);
  ` : `
  let clip = glUv * 2.0 - 1.0;
  let a = u.decode.invProj * vec4<f32>(clip, 0.25, 1.0);
  let b = u.decode.invProj * vec4<f32>(clip, 0.75, 1.0);
  let diff = b.xyz / b.w - a.xyz / a.w;
  let ray = diff / -diff.z;
  let origin = a.xyz / a.w + ray * (a.z / a.w);
  let medium = u.settings.z;
  let dz = select(z, min(z, 10.0 / max(medium, 1e-10)), medium > 0.0) / u.settings.w;
  let tau = medium * length(ray) * dz;
  let attenuation = exp(-tau);
  var weight = select(1.0 / u.settings.w, 1.0 - attenuation, tau > 0.0);
  var sum = 0.0;
  for (var i = 0; i < i32(u.settings.w); i++) {
    let q = u.viewToLight * vec4<f32>(origin + ray * ((f32(i) + 0.5) * dz), 1.0);
    let p = q.xyz / q.w * 0.5 + 0.5;
    var visibility = 1.0;
    if (all(p >= vec3<f32>(0.0)) && all(p < vec3<f32>(1.0))) {
      let dims = vec2<i32>(textureDimensions(guide));
      let cell = vec2<i32>(p.xy * vec2<f32>(dims));
      let stored = textureLoad(guide, vec2<i32>(cell.x, dims.y - 1 - cell.y), 0).r;
      if (p.z - u.settings.x > stored) { visibility -= u.settings.y; }
    }
    sum += weight * visibility;
    weight *= attenuation;
  }
  return vec4<f32>(u.color.rgb * sum, log2(1.0 + z));
  `}
}`);
}

export function shadowShaftUniforms(request: WebGPUGodRaysRequest): Float32Array {
  const shadow = request.shadow!;
  const out = new Float32Array(44);
  writeDecode(out, 0, request.decode);
  out.set(shadow.viewToLight, 20);
  out.set([shadow.bias, shadow.strength, request.medium, request.samples], 36);
  out.set(request.color.map(v => v * request.intensity), 40);
  return out;
}
