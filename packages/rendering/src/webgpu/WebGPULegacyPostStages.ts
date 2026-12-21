/**
 * Native WebGPU twins of the legacy renderer post passes that used to keep a WebGPU frame off the native chain:
 * `depth-of-field` (the WebGL2 `ensureDepthOfFieldProgram` kernel), `chromatic-aberration`, `film-grain` and
 * `contact-shadow` (ports of the CPU reference kernels in `reference/PostProcessPass.ts`).
 *
 * Before these existed, a frame that carried any of them could not use `presentLdrPostprocess`; the renderer then
 * skipped the native-only v2 stages (S2 ambient occlusion, SSGI, S6 depth of field) with
 * `WEBGPU_*_NATIVE_CHAIN_UNAVAILABLE`. Every depth reader has a single-sample variant (`texture_2d<f32>` over a
 * depth-only view) and a 4x variant (`texture_depth_multisampled_2d`, the nearest of the four samples, the same
 * resolve `SceneDepthCopyPass` uses), so a multisampled forward target needs no resolved depth texture.
 *
 * All passes read with `textureLoad` through the explicit texture-load layout: uniforms at binding 0, textures from
 * binding 2. Frame coordinates are y-down; the kernels below are written in that convention.
 */

/** WGSL that declares `u_depth` and `load_depth(pixel)` returning standard-encoded window depth (near 0, far 1). */
function depthReader(binding: number, multisampled: boolean): string {
  if (!multisampled) {
    return `@group(0) @binding(${binding}) var u_depth: texture_2d<f32>;
fn load_depth(pixel: vec2<i32>, reversed: bool) -> f32 {
  let last = vec2<i32>(textureDimensions(u_depth)) - vec2<i32>(1);
  let d = textureLoad(u_depth, clamp(pixel, vec2<i32>(0), last), 0).r;
  return select(d, 1.0 - d, reversed);
}`;
  }
  return `@group(0) @binding(${binding}) var u_depth: texture_depth_multisampled_2d;
fn load_depth(pixel: vec2<i32>, reversed: bool) -> f32 {
  let last = vec2<i32>(textureDimensions(u_depth)) - vec2<i32>(1);
  let p = clamp(pixel, vec2<i32>(0), last);
  var d = textureLoad(u_depth, p, 0);
  for (var s: i32 = 1; s < 4; s += 1) {
    let v = textureLoad(u_depth, p, s);
    d = select(min(d, v), max(d, v), reversed);
  }
  return select(d, 1.0 - d, reversed);
}`;
}

/** Legacy depth of field: focus is a linear-distance fraction of [near, far], disc gather up to 8 px. */
export function webgpuLegacyDofFragment(multisampled: boolean): string {
  return /* wgsl */ `struct LegacyDofParams {
  focus_depth: f32,
  focus_range: f32,
  max_radius: f32,
  reversed: f32,
  near: f32,
  far: f32,
  linear_input: f32,
  _pad1: f32,
};
@group(0) @binding(0) var<uniform> u_dof: LegacyDofParams;
@group(0) @binding(2) var u_source: texture_2d<f32>;
${depthReader(3, multisampled)}

fn dof_linear(depth: f32) -> f32 {
  let n = u_dof.near;
  let f = u_dof.far;
  let view_z = n * f / max(f - depth * (f - n), 0.0001);
  return clamp((view_z - n) / max(f - n, 0.0001), 0.0, 1.0);
}

@fragment
fn fs_legacy_dof(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let pixel = vec2<i32>(position.xy);
  let size = vec2<i32>(textureDimensions(u_source));
  let source = textureLoad(u_source, pixel, 0);
  // A caller depth array holds linear-distance fractions already (the CPU kernel's contract).
  let raw = load_depth(pixel, u_dof.reversed > 0.5);
  let linear_depth = select(dof_linear(raw), raw, u_dof.linear_input > 0.5);
  let blur = max(0.0, abs(linear_depth - u_dof.focus_depth) - u_dof.focus_range) / max(u_dof.focus_range, 0.001) * u_dof.max_radius;
  let radius = min(i32(u_dof.max_radius), i32(round(blur)));
  if (radius == 0) { return source; }
  var sum = vec3<f32>(0.0);
  var samples = 0.0;
  for (var oy: i32 = -8; oy <= 8; oy += 1) {
    for (var ox: i32 = -8; ox <= 8; ox += 1) {
      if (abs(ox) > radius || abs(oy) > radius || ox * ox + oy * oy > radius * radius) { continue; }
      let p = clamp(pixel + vec2<i32>(ox, oy), vec2<i32>(0), size - vec2<i32>(1));
      sum += textureLoad(u_source, p, 0).rgb;
      samples += 1.0;
    }
  }
  return vec4<f32>(sum / max(1.0, samples), source.a);
}
`;
}

/** Radial chromatic aberration (CPU `chromaticAberrationPixels`): red pushed outward, blue inward, whole pixels. */
export const WEBGPU_LEGACY_CA_FRAGMENT = /* wgsl */ `struct LegacyCaParams { strength: f32, _pad0: f32, _pad1: f32, _pad2: f32 };
@group(0) @binding(0) var<uniform> u_ca: LegacyCaParams;
@group(0) @binding(2) var u_source: texture_2d<f32>;

@fragment
fn fs_legacy_ca(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let pixel = vec2<i32>(position.xy);
  let size = vec2<i32>(textureDimensions(u_source));
  let last = size - vec2<i32>(1);
  let center = vec2<f32>(last) * 0.5;
  let max_distance = max(1.0, length(center));
  let offset_from_center = vec2<f32>(pixel) - center;
  let direction = select(offset_from_center / max_distance, vec2<f32>(0.0), center == vec2<f32>(0.0));
  let radial = min(1.0, length(offset_from_center) / max_distance);
  let offset = round(u_ca.strength * radial * 2.0);
  let red_pixel = clamp(vec2<i32>(round(vec2<f32>(pixel) + direction * offset)), vec2<i32>(0), last);
  let blue_pixel = clamp(vec2<i32>(round(vec2<f32>(pixel) - direction * offset)), vec2<i32>(0), last);
  let source = textureLoad(u_source, pixel, 0);
  return vec4<f32>(textureLoad(u_source, red_pixel, 0).r, source.g, textureLoad(u_source, blue_pixel, 0).b, source.a);
}
`;

/** Luma-weighted film grain (CPU `filmGrainPixels`): three octaves of hashed noise, optional chroma noise. */
export const WEBGPU_LEGACY_FILM_GRAIN_FRAGMENT = /* wgsl */ `struct LegacyGrainParams { intensity: f32, seed: f32, monochrome: f32, _pad: f32 };
@group(0) @binding(0) var<uniform> u_grain: LegacyGrainParams;
@group(0) @binding(2) var u_source: texture_2d<f32>;

fn grain_noise(x: i32, y: i32, seed: u32) -> f32 {
  var v = u32(x + 1) * 374761393u + u32(y + 1) * 668265263u + seed * 2147483647u;
  v = (v ^ (v >> 13u)) * 1274126177u;
  return f32(v ^ (v >> 16u)) / 4294967295.0;
}

@fragment
fn fs_legacy_grain(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let p = vec2<i32>(position.xy);
  let seed = u32(u_grain.seed);
  let source = textureLoad(u_source, p, 0);
  let luma = dot(clamp(source.rgb, vec3<f32>(0.0), vec3<f32>(1.0)), vec3<f32>(0.2126, 0.7152, 0.0722));
  let grain = (grain_noise(p.x, p.y, seed) + grain_noise(p.x / 2, p.y / 2, seed + 97u) + grain_noise(p.x + 19, p.y + 31, seed + 193u)) / 3.0 * 2.0 - 1.0;
  let amplitude = u_grain.intensity * (84.0 / 255.0) * (0.35 + 0.65 * (1.0 - luma));
  var g = vec3<f32>(grain);
  if (u_grain.monochrome < 0.5) {
    g.y = grain * 0.72 + (grain_noise(p.x, p.y, seed + 17u) * 2.0 - 1.0) * 0.28;
    g.z = grain * 0.72 + (grain_noise(p.x, p.y, seed + 31u) * 2.0 - 1.0) * 0.28;
  }
  return vec4<f32>(clamp(source.rgb + g * amplitude, vec3<f32>(0.0), vec3<f32>(1.0)), source.a);
}
`;

/** Screen-space contact shadow (CPU `contactShadowPixels`) along an authored screen direction over raw window depth. */
export function webgpuLegacyContactShadowFragment(multisampled: boolean): string {
  return /* wgsl */ `struct LegacyContactParams {
  direction: vec2<f32>,
  radius: f32,
  intensity: f32,
  bias: f32,
  thickness: f32,
  reversed: f32,
  _pad: f32,
};
@group(0) @binding(0) var<uniform> u_contact: LegacyContactParams;
@group(0) @binding(2) var u_source: texture_2d<f32>;
${depthReader(3, multisampled)}

@fragment
fn fs_legacy_contact(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let pixel = vec2<i32>(position.xy);
  let reversed = u_contact.reversed > 0.5;
  let receiver = load_depth(pixel, reversed);
  let radius = i32(u_contact.radius);
  // The CPU kernel's rows run bottom-up; frame rows run top-down, so the vertical offset flips sign.
  let dir = vec2<f32>(u_contact.direction.x, -u_contact.direction.y);
  var contact = 0.0;
  for (var step: i32 = 1; step <= 16; step += 1) {
    if (step > radius) { break; }
    let longitudinal = f32(step) / f32(radius);
    let lateral = max(1, i32(round(f32(radius) * 0.28 * (1.0 - longitudinal * 0.35))));
    for (var side: i32 = -lateral; side <= lateral; side += 1) {
      let offset = dir * f32(step) + vec2<f32>(-dir.y, dir.x) * f32(side);
      let caster = load_depth(vec2<i32>(round(vec2<f32>(pixel) - offset)), reversed);
      let gap = receiver - caster - u_contact.bias;
      if (gap <= 0.0 || gap > u_contact.thickness) { continue; }
      let spatial = max(0.0, 1.0 - longitudinal);
      let lateral_falloff = max(0.0, 1.0 - f32(abs(side)) / f32(lateral + 1));
      contact = max(contact, spatial * lateral_falloff * (1.0 - gap / u_contact.thickness));
    }
  }
  let source = textureLoad(u_source, pixel, 0);
  let shadow = min(0.82, contact * u_contact.intensity * 0.72);
  return vec4<f32>(source.rgb * (1.0 - shadow), source.a);
}
`;
}

const finite = (options: Readonly<Record<string, unknown>>, key: string, fallback: number): number => {
  const value = options[key];
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new RangeError(`${key} must be finite`);
  return value;
};
const inRange = (value: number, min: number, max: number, name: string): number => {
  if (value < min || value > max) throw new RangeError(`${name} must be in [${min}, ${max}]`);
  return value;
};

/** `LegacyDofParams`, same defaults and ranges as the CPU and WebGL2 kernels. */
export function packWebGPULegacyDofUniforms(options: Readonly<Record<string, unknown>>, reversed: boolean,
  depthRange: { readonly near: number; readonly far: number } | undefined, linearInput = false): Float32Array {
  const focusDepth = inRange(finite(options, "focusDepth", 0.5), 0, 1, "Depth of field focusDepth");
  const focusRange = inRange(finite(options, "focusRange", 0.12), 0.001, 1, "Depth of field focusRange");
  const maxRadius = finite(options, "maxRadius", 2);
  if (!Number.isInteger(maxRadius) || maxRadius < 0 || maxRadius > 8) throw new RangeError("Depth of field maxRadius must be an integer in [0, 8]");
  const near = depthRange && Number.isFinite(depthRange.near) && depthRange.near > 0 ? depthRange.near : 0.1;
  const far = depthRange && Number.isFinite(depthRange.far) && depthRange.far > near ? depthRange.far : 1000;
  return new Float32Array([focusDepth, focusRange, maxRadius, reversed ? 1 : 0, near, far, linearInput ? 1 : 0, 0]);
}

/** `LegacyCaParams`. */
export function packWebGPULegacyCaUniforms(options: Readonly<Record<string, unknown>>): Float32Array {
  return new Float32Array([inRange(finite(options, "strength", 0.35), 0, 2, "Chromatic aberration strength"), 0, 0, 0]);
}

/** `LegacyGrainParams`. */
export function packWebGPULegacyFilmGrainUniforms(options: Readonly<Record<string, unknown>>): Float32Array {
  const intensity = inRange(finite(options, "intensity", 0.08), 0, 1, "Film grain intensity");
  const seed = finite(options, "seed", 1);
  if (!Number.isInteger(seed)) throw new RangeError("Film grain seed must be an integer");
  return new Float32Array([intensity, seed >>> 0, options["monochrome"] === false ? 0 : 1, 0]);
}

/** `LegacyContactParams`. */
export function packWebGPULegacyContactShadowUniforms(options: Readonly<Record<string, unknown>>, reversed: boolean): Float32Array {
  const radius = finite(options, "radius", 4);
  if (!Number.isInteger(radius) || radius < 1 || radius > 16) throw new RangeError("Contact shadow radius must be an integer in [1, 16]");
  const intensity = inRange(finite(options, "intensity", 0.72), 0, 2, "Contact shadow intensity");
  const bias = inRange(finite(options, "bias", 0.008), 0, 0.25, "Contact shadow bias");
  const thickness = inRange(finite(options, "thickness", 0.12), 0.005, 1, "Contact shadow thickness");
  const raw = options["direction"];
  const direction = Array.isArray(raw) ? raw as readonly number[] : [0.35, 0.8];
  const [x, y] = [Number(direction[0]), Number(direction[1])];
  const length = Math.hypot(x, y);
  if (!Number.isFinite(length) || length < 0.0001) throw new RangeError("Contact shadow direction must be a finite non-zero vector");
  return new Float32Array([x / length, y / length, radius, intensity, bias, thickness, reversed ? 1 : 0, 0]);
}
