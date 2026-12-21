// Tileable 3D cloud noise volume for the volumetric cloud raymarch.
//
// One RGBA volume of CLOUD_NOISE_SIZE^3 texels holds every noise octave the cloud density reads, so a raymarch
// sample costs two filtered texture fetches instead of evaluating ~80 hashes of procedural Worley noise:
//   R  Perlin-Worley base shape (gradient fBm at 4/8/16 cells, dilated by Worley fBm at 4/8/16 cells)
//   G  Worley, 8 cells per period     B  Worley, 16 cells     A  Worley, 32 cells
// The volume tiles seamlessly in all three axes (sampled with repeat addressing).
//
// The GPU bakes it once per device into a 3D render target (`cloudNoiseBakeFragmentGlsl` / `cloudNoiseBakeWgsl`, one
// draw per slice). `bakeCloudNoiseVolumeCpu` evaluates the same integer-hash formulas on the CPU for the CPU twin of
// the raymarch (`evaluateCloudDensity3D`) and for tests; the PCG hash is integer arithmetic, so the CPU and both GPU
// back ends produce the same lattice.

import type { NativeShaderStages } from "../RenderDevice";

/** Edge length of the noise volume in texels. */
export const CLOUD_NOISE_SIZE = 64;

export const CLOUD_NOISE_BAKE_MARKER = "aura3d.volumetric.clouds.noise-bake";

const U32 = 0x1_0000_0000;

/** PCG3D (Jarzynski & Olano 2020) on uint32 lanes; identical to the GLSL/WGSL `a3dCloudPcg3`. */
function pcg3(x: number, y: number, z: number): [number, number, number] {
  x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
  y = (Math.imul(y, 1664525) + 1013904223) >>> 0;
  z = (Math.imul(z, 1664525) + 1013904223) >>> 0;
  x = (x + Math.imul(y, z)) >>> 0;
  y = (y + Math.imul(z, x)) >>> 0;
  z = (z + Math.imul(x, y)) >>> 0;
  x = (x ^ (x >>> 16)) >>> 0;
  y = (y ^ (y >>> 16)) >>> 0;
  z = (z ^ (z >>> 16)) >>> 0;
  x = (x + Math.imul(y, z)) >>> 0;
  y = (y + Math.imul(z, x)) >>> 0;
  z = (z + Math.imul(x, y)) >>> 0;
  return [x / U32, y / U32, z / U32];
}

const wrap = (i: number, period: number): number => ((i % period) + period) % period;

/** Tileable Worley (1 at a feature point, 0 one cell away) with `period` cells over the unit cube. */
function worley(u: number, v: number, w: number, period: number, seed: number): number {
  const px = u * period, py = v * period, pz = w * period;
  const ix = Math.floor(px), iy = Math.floor(py), iz = Math.floor(pz);
  let best = 3;
  for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const cx = ix + dx, cy = iy + dy, cz = iz + dz;
    const h = pcg3(wrap(cx, period) + seed, wrap(cy, period), wrap(cz, period));
    const rx = cx + h[0] - px, ry = cy + h[1] - py, rz = cz + h[2] - pz;
    const d = rx * rx + ry * ry + rz * rz;
    if (d < best) best = d;
  }
  return Math.max(0, 1 - Math.sqrt(best));
}

const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);

/** Tileable gradient (Perlin) noise in about [-1, 1] with `period` cells over the unit cube. */
function gradient(u: number, v: number, w: number, period: number, seed: number): number {
  const px = u * period, py = v * period, pz = w * period;
  const ix = Math.floor(px), iy = Math.floor(py), iz = Math.floor(pz);
  const fx = px - ix, fy = py - iy, fz = pz - iz;
  const corner = (ox: number, oy: number, oz: number): number => {
    const h = pcg3(wrap(ix + ox, period) + seed, wrap(iy + oy, period), wrap(iz + oz, period));
    return (h[0] * 2 - 1) * (fx - ox) + (h[1] * 2 - 1) * (fy - oy) + (h[2] * 2 - 1) * (fz - oz);
  };
  const ux = fade(fx), uy = fade(fy), uz = fade(fz);
  const l = (a: number, b: number, t: number): number => a + (b - a) * t;
  return l(
    l(l(corner(0, 0, 0), corner(1, 0, 0), ux), l(corner(0, 1, 0), corner(1, 1, 0), ux), uy),
    l(l(corner(0, 0, 1), corner(1, 0, 1), ux), l(corner(0, 1, 1), corner(1, 1, 1), ux), uy),
    uz
  );
}

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
const PW_LO = 0.52, PW_HI = 0.81;

/** The four channels of the noise volume at unit-cube coordinate (u, v, w). */
export function cloudNoiseTexel(u: number, v: number, w: number): [number, number, number, number] {
  const perlin = clamp01((gradient(u, v, w, 4, 11) * 0.5 + gradient(u, v, w, 8, 23) * 0.25 + gradient(u, v, w, 16, 37) * 0.125) * 0.9 + 0.5);
  const wFbm = worley(u, v, w, 4, 101) * 0.625 + worley(u, v, w, 8, 131) * 0.25 + worley(u, v, w, 16, 151) * 0.125;
  // Perlin-Worley: the Worley fBm dilates the gradient noise into billowy cells; stretched from its natural
  // 0.52-0.81 (2nd-98th percentile) span to [0, 1] so the coverage threshold maps linearly onto sky fraction.
  const pw = clamp01(((perlin - (wFbm - 1)) / (1 - (wFbm - 1)) - PW_LO) / (PW_HI - PW_LO));
  return [pw, worley(u, v, w, 8, 211), worley(u, v, w, 16, 223), worley(u, v, w, 32, 227)];
}

let cpuVolume: Float32Array | null = null;

/** CPU bake of the noise volume (RGBA float, x fastest); cached after the first call. */
export function bakeCloudNoiseVolumeCpu(): Float32Array {
  if (cpuVolume) return cpuVolume;
  const n = CLOUD_NOISE_SIZE;
  const out = new Float32Array(n * n * n * 4);
  for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const t = cloudNoiseTexel((x + 0.5) / n, (y + 0.5) / n, (z + 0.5) / n);
    const i = ((z * n + y) * n + x) * 4;
    out[i] = t[0]; out[i + 1] = t[1]; out[i + 2] = t[2]; out[i + 3] = t[3];
  }
  return (cpuVolume = out);
}

/** Trilinear, repeat-addressed sample of the baked volume (the GPU sampler's behaviour) at unit-cube coordinates. */
export function sampleCloudNoiseCpu(u: number, v: number, w: number, out: [number, number, number, number] = [0, 0, 0, 0]): [number, number, number, number] {
  const vol = bakeCloudNoiseVolumeCpu();
  const n = CLOUD_NOISE_SIZE;
  const fx = u * n - 0.5, fy = v * n - 0.5, fz = w * n - 0.5;
  const x0 = Math.floor(fx), y0 = Math.floor(fy), z0 = Math.floor(fz);
  const tx = fx - x0, ty = fy - y0, tz = fz - z0;
  out[0] = out[1] = out[2] = out[3] = 0;
  for (let c = 0; c < 8; c++) {
    const ox = c & 1, oy = (c >> 1) & 1, oz = (c >> 2) & 1;
    const wgt = (ox ? tx : 1 - tx) * (oy ? ty : 1 - ty) * (oz ? tz : 1 - tz);
    if (wgt === 0) continue;
    const i = ((wrap(z0 + oz, n) * n + wrap(y0 + oy, n)) * n + wrap(x0 + ox, n)) * 4;
    out[0] += vol[i]! * wgt; out[1] += vol[i + 1]! * wgt; out[2] += vol[i + 2]! * wgt; out[3] += vol[i + 3]! * wgt;
  }
  return out;
}

const BAKE_FUNCTIONS_GLSL = /* glsl */ `
uvec3 a3dCloudPcg3(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
vec3 a3dCloudHashCell(ivec3 c, int period, uint seed) {
  uvec3 w = uvec3(((c % period) + period) % period);
  return vec3(a3dCloudPcg3(uvec3(w.x + seed, w.y, w.z))) * (1.0 / 4294967296.0);
}
float a3dCloudBakeWorley(vec3 uvw, int period, uint seed) {
  vec3 p = uvw * float(period);
  ivec3 i = ivec3(floor(p));
  float best = 3.0;
  for (int dz = -1; dz <= 1; dz++) for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++) {
    ivec3 c = i + ivec3(dx, dy, dz);
    vec3 r = vec3(c) + a3dCloudHashCell(c, period, seed) - p;
    best = min(best, dot(r, r));
  }
  return max(0.0, 1.0 - sqrt(best));
}
float a3dCloudBakeCorner(ivec3 i, ivec3 o, vec3 f, int period, uint seed) {
  vec3 g = a3dCloudHashCell(i + o, period, seed) * 2.0 - 1.0;
  return dot(g, f - vec3(o));
}
float a3dCloudBakeGradient(vec3 uvw, int period, uint seed) {
  vec3 p = uvw * float(period);
  ivec3 i = ivec3(floor(p));
  vec3 f = p - vec3(i);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(
    mix(mix(a3dCloudBakeCorner(i, ivec3(0, 0, 0), f, period, seed), a3dCloudBakeCorner(i, ivec3(1, 0, 0), f, period, seed), u.x),
        mix(a3dCloudBakeCorner(i, ivec3(0, 1, 0), f, period, seed), a3dCloudBakeCorner(i, ivec3(1, 1, 0), f, period, seed), u.x), u.y),
    mix(mix(a3dCloudBakeCorner(i, ivec3(0, 0, 1), f, period, seed), a3dCloudBakeCorner(i, ivec3(1, 0, 1), f, period, seed), u.x),
        mix(a3dCloudBakeCorner(i, ivec3(0, 1, 1), f, period, seed), a3dCloudBakeCorner(i, ivec3(1, 1, 1), f, period, seed), u.x), u.y),
    u.z);
}
vec4 a3dCloudNoiseTexel(vec3 uvw) {
  float perlin = clamp((a3dCloudBakeGradient(uvw, 4, 11u) * 0.5 + a3dCloudBakeGradient(uvw, 8, 23u) * 0.25 + a3dCloudBakeGradient(uvw, 16, 37u) * 0.125) * 0.9 + 0.5, 0.0, 1.0);
  float wFbm = a3dCloudBakeWorley(uvw, 4, 101u) * 0.625 + a3dCloudBakeWorley(uvw, 8, 131u) * 0.25 + a3dCloudBakeWorley(uvw, 16, 151u) * 0.125;
  float pw = clamp(((perlin - (wFbm - 1.0)) / (1.0 - (wFbm - 1.0)) - 0.52) / 0.29, 0.0, 1.0);
  return vec4(pw, a3dCloudBakeWorley(uvw, 8, 211u), a3dCloudBakeWorley(uvw, 16, 223u), a3dCloudBakeWorley(uvw, 32, 227u));
}
`;

/** Fullscreen vertex stage of the bake (GLSL 300 es). */
export function cloudNoiseBakeVertexGlsl(): string {
  return `#version 300 es
// ${CLOUD_NOISE_BAKE_MARKER} vertex
in vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
`;
}

/** One slice of the noise volume per draw: `u_noiseSlice.x` is the slice index (GLSL 300 es). */
export function cloudNoiseBakeFragmentGlsl(): string {
  return `#version 300 es
// ${CLOUD_NOISE_BAKE_MARKER} fragment
precision highp float;
precision highp int;
uniform vec4 u_noiseSlice;
layout(location=0) out vec4 o_color;
${BAKE_FUNCTIONS_GLSL}
void main() {
  // Texel row r is sampled at v = (r + 0.5) / N on both back ends, so the row index is floor(gl_FragCoord.y).
  vec3 uvw = vec3(floor(gl_FragCoord.xy) + 0.5, u_noiseSlice.x + 0.5) / ${CLOUD_NOISE_SIZE.toFixed(1)};
  o_color = a3dCloudNoiseTexel(uvw);
}
`;
}

/** WGSL twin of the bake (`u_noiseSlice` through the portable `aura` block). */
export function cloudNoiseBakeWgsl(): NativeShaderStages {
  return {
    vertex: /* wgsl */ `
// ${CLOUD_NOISE_BAKE_MARKER} vertex
/* @aura3d-bindings */
@vertex fn vs_main(@location(0) position: vec2<f32>) -> @builtin(position) vec4<f32> {
  return vec4<f32>(position, 0.0, 1.0);
}`,
    fragment: /* wgsl */ `
// ${CLOUD_NOISE_BAKE_MARKER} fragment
/* @aura3d-bindings */
fn a3dCloudPcg3(v0: vec3<u32>) -> vec3<u32> {
  var v = v0 * 1664525u + vec3<u32>(1013904223u);
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> vec3<u32>(16u);
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
fn a3dCloudHashCell(c: vec3<i32>, period: i32, seed: u32) -> vec3<f32> {
  let w = vec3<u32>(((c % vec3<i32>(period)) + vec3<i32>(period)) % vec3<i32>(period));
  return vec3<f32>(a3dCloudPcg3(vec3<u32>(w.x + seed, w.y, w.z))) * (1.0 / 4294967296.0);
}
fn a3dCloudBakeWorley(uvw: vec3<f32>, period: i32, seed: u32) -> f32 {
  let p = uvw * f32(period);
  let i = vec3<i32>(floor(p));
  var best = 3.0;
  for (var dz = -1; dz <= 1; dz += 1) { for (var dy = -1; dy <= 1; dy += 1) { for (var dx = -1; dx <= 1; dx += 1) {
    let c = i + vec3<i32>(dx, dy, dz);
    let r = vec3<f32>(c) + a3dCloudHashCell(c, period, seed) - p;
    best = min(best, dot(r, r));
  } } }
  return max(0.0, 1.0 - sqrt(best));
}
fn a3dCloudBakeCorner(i: vec3<i32>, o: vec3<i32>, f: vec3<f32>, period: i32, seed: u32) -> f32 {
  let g = a3dCloudHashCell(i + o, period, seed) * 2.0 - vec3<f32>(1.0);
  return dot(g, f - vec3<f32>(o));
}
fn a3dCloudBakeGradient(uvw: vec3<f32>, period: i32, seed: u32) -> f32 {
  let p = uvw * f32(period);
  let i = vec3<i32>(floor(p));
  let f = p - vec3<f32>(i);
  let u = f * f * f * (f * (f * 6.0 - vec3<f32>(15.0)) + vec3<f32>(10.0));
  return mix(
    mix(mix(a3dCloudBakeCorner(i, vec3<i32>(0, 0, 0), f, period, seed), a3dCloudBakeCorner(i, vec3<i32>(1, 0, 0), f, period, seed), u.x),
        mix(a3dCloudBakeCorner(i, vec3<i32>(0, 1, 0), f, period, seed), a3dCloudBakeCorner(i, vec3<i32>(1, 1, 0), f, period, seed), u.x), u.y),
    mix(mix(a3dCloudBakeCorner(i, vec3<i32>(0, 0, 1), f, period, seed), a3dCloudBakeCorner(i, vec3<i32>(1, 0, 1), f, period, seed), u.x),
        mix(a3dCloudBakeCorner(i, vec3<i32>(0, 1, 1), f, period, seed), a3dCloudBakeCorner(i, vec3<i32>(1, 1, 1), f, period, seed), u.x), u.y),
    u.z);
}
@fragment fn fs_main(@builtin(position) fragCoord: vec4<f32>) -> @location(0) vec4<f32> {
  let uvw = vec3<f32>(floor(fragCoord.xy) + vec2<f32>(0.5), aura.u_noiseSlice.x + 0.5) / ${CLOUD_NOISE_SIZE.toFixed(1)};
  let perlin = clamp((a3dCloudBakeGradient(uvw, 4, 11u) * 0.5 + a3dCloudBakeGradient(uvw, 8, 23u) * 0.25 + a3dCloudBakeGradient(uvw, 16, 37u) * 0.125) * 0.9 + 0.5, 0.0, 1.0);
  let wFbm = a3dCloudBakeWorley(uvw, 4, 101u) * 0.625 + a3dCloudBakeWorley(uvw, 8, 131u) * 0.25 + a3dCloudBakeWorley(uvw, 16, 151u) * 0.125;
  let pw = clamp(((perlin - (wFbm - 1.0)) / (1.0 - (wFbm - 1.0)) - 0.52) / 0.29, 0.0, 1.0);
  return vec4<f32>(pw, a3dCloudBakeWorley(uvw, 8, 211u), a3dCloudBakeWorley(uvw, 16, 223u), a3dCloudBakeWorley(uvw, 32, 227u));
}`
  };
}
