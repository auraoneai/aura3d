// Native WGSL form of the PRD-07 forward fog chunk (`a3d_prd07_fog`, see
// fog.glsl.ts). The generated WebGPU PBR and unlit programs include it only
// when the stock `prd07.fog` feature is selected. The GLSL chunk's uniforms
// arrive packed in the material struct (fields named below, see
// PRD07_FOG_WGSL_FIELDS); `u_fogColor` is the material's existing `fogColor`.
//
// Forward programs never define FOG_VOLUMETRIC (the froxel volume is
// composited by the volumetric fog pass), so the froxel branch is absent here
// exactly as it is compiled out of the GLSL chunk.

import { A3D_MAX_FOG_VOLUMES } from "../FogVolumes";
import type { UniformValue } from "../../RenderDevice";

/** Material struct fields the chunk reads (appended after existing members). */
export const PRD07_FOG_WGSL_FIELDS: readonly { readonly name: string; readonly length?: number }[] = [
  { name: "prd07FogA" },          // u_fogA
  { name: "prd07FogB" },          // u_fogB
  { name: "prd07FogAbsorption" }, // xyz u_fogAbsorption, w u_fogMode
  { name: "prd07FogRange" },      // x u_fogNear, y u_fogFar, z noise scale, w noise strength
  { name: "prd07FogCamera" },     // xyz u_cameraPosition, w noise offset x
  { name: "prd07FogSunDirection" }, // w noise offset y
  { name: "prd07FogSunColor" },     // w noise offset z
  { name: "prd07FogVolumes", length: 2 * A3D_MAX_FOG_VOLUMES }
];

/** `prd07.fog` values: the tier's fog model, and whether the live fog has density noise (a program of its own). */
export type Prd07FogVariant = "height" | "volumetric" | "height-noise" | "volumetric-noise";
export const PRD07_FOG_VARIANTS: readonly Prd07FogVariant[] = ["height", "volumetric", "height-noise", "volumetric-noise"];

function prd07FogNoiseWgsl(m: string): string { return `// Value noise shared bit-for-bit with the froxel inject pass (a3dVolNoise) and the CPU mirror volumetricValueNoise.
fn a3dPrd07FogNoiseHash(xIn: u32) -> u32 {
  let x = xIn + 0x6d2b79f5u;
  var t = (x ^ (x >> 15u)) * (1u | x);
  t = (t + ((t ^ (t >> 7u)) * (61u | t))) ^ t;
  return t ^ (t >> 14u);
}
fn a3dPrd07FogNoiseLattice(cell: vec3<i32>) -> f32 {
  let c = cell & vec3<i32>(255);
  return f32(a3dPrd07FogNoiseHash(bitcast<u32>((c.x * 3) ^ (c.y * 7) ^ (c.z * 13)))) * (1.0 / 4294967296.0);
}
fn a3dPrd07FogValueNoise(p: vec3f) -> f32 {
  let ip = vec3<i32>(floor(p));
  let fp = fract(p);
  let u = fp * fp * (vec3f(3.0) - 2.0 * fp);
  let x00 = mix(a3dPrd07FogNoiseLattice(ip), a3dPrd07FogNoiseLattice(ip + vec3<i32>(1, 0, 0)), u.x);
  let x10 = mix(a3dPrd07FogNoiseLattice(ip + vec3<i32>(0, 1, 0)), a3dPrd07FogNoiseLattice(ip + vec3<i32>(1, 1, 0)), u.x);
  let x01 = mix(a3dPrd07FogNoiseLattice(ip + vec3<i32>(0, 0, 1)), a3dPrd07FogNoiseLattice(ip + vec3<i32>(1, 0, 1)), u.x);
  let x11 = mix(a3dPrd07FogNoiseLattice(ip + vec3<i32>(0, 1, 1)), a3dPrd07FogNoiseLattice(ip + vec3<i32>(1, 1, 1)), u.x);
  return mix(mix(x00, x10, u.y), mix(x01, x11, u.y), u.z);
}
// Analytic fog density noise (CPU twin analyticFogNoiseFactor): 4 ray midpoints; 1 when strength is 0.
fn a3dPrd07FogNoiseFactor(c: vec3f, v: vec3f, d: f32) -> f32 {
  let strength = ${m}.prd07FogRange.w;
  if (strength <= 0.0 || d <= 0.0) { return 1.0; }
  let offset = vec3f(${m}.prd07FogCamera.w, ${m}.prd07FogSunDirection.w, ${m}.prd07FogSunColor.w);
  var sum = 0.0;
  for (var i = 0u; i < 4u; i += 1u) {
    let p = c + v * (d * (f32(i) + 0.5) * 0.25);
    sum += max(0.0, 1.0 + (a3dPrd07FogValueNoise((p - offset) * ${m}.prd07FogRange.z) * 2.0 - 1.0) * strength);
  }
  return sum * 0.25;
}
`; }

/** `a3dPrd07ApplyFog(color, worldPos, viewDepth)`; `m` is the material struct variable name. */
export function prd07FogWgsl(m = "material", noise = true): string {
  return `
// a3d_prd07_fog (WGSL)
fn a3dPrd07HeightFogTau(c: vec3f, v: vec3f, d: f32) -> f32 {
  let dd = max(d - ${m}.prd07FogB.x, 0.0);
  var tau = ${m}.prd07FogA.x * dd;
  let k = ${m}.prd07FogA.z * v.y * dd;
  let line = select((1.0 - exp(-k)) / k, 1.0, abs(k) < 1e-4);
  tau += ${m}.prd07FogA.y * exp(-${m}.prd07FogA.z * (c.y - ${m}.prd07FogA.w)) * dd * line;
  return tau;
}

${noise ? prd07FogNoiseWgsl(m) : "fn a3dPrd07FogNoiseFactor(c: vec3f, v: vec3f, d: f32) -> f32 { return 1.0; }\n"}
fn a3dPrd07FogVolumesTau(c: vec3f, v: vec3f, d: f32) -> f32 {
  var tau = 0.0;
  for (var i = 0u; i < ${A3D_MAX_FOG_VOLUMES}u; i += 1u) {
    let a = ${m}.prd07FogVolumes[i * 2u];
    let b = ${m}.prd07FogVolumes[i * 2u + 1u];
    if (b.w <= 0.0) { continue; }
    var t0 = 0.0;
    var t1 = d;
    var hit = true;
    for (var axis = 0u; axis < 3u; axis += 1u) {
      let o = c[axis] - a.xyz[axis];
      let dv = v[axis];
      let half_ = b.xyz[axis];
      if (abs(dv) < 1e-9) {
        if (abs(o) > half_) { hit = false; }
        continue;
      }
      let ta = (-half_ - o) / dv;
      let tb = (half_ - o) / dv;
      t0 = max(t0, min(ta, tb));
      t1 = min(t1, max(ta, tb));
    }
    if (a.w > 0.5) {
      let os = (c - a.xyz) / max(b.xyz, vec3f(1e-9));
      let vs = v / max(b.xyz, vec3f(1e-9));
      let qa = dot(vs, vs);
      if (qa < 1e-12) { hit = false; }
      let qb = dot(os, vs);
      let qc = dot(os, os) - 1.0;
      let qd = qb * qb - qa * qc;
      if (qd < 0.0 || !hit) { hit = false; }
      else {
        let qr = sqrt(qd);
        t0 = max((-qb - qr) / qa, 0.0);
        t1 = min((-qb + qr) / qa, d);
      }
    } else {
      t0 = max(t0, 0.0);
      t1 = min(t1, d);
    }
    if (hit && t1 > t0) { tau += (t1 - t0) * b.w; }
  }
  return tau;
}

fn a3dPrd07LegacyFogFactor(worldPosition: vec3f) -> f32 {
  let distanceToCamera = length(${m}.prd07FogCamera.xyz - worldPosition);
  var factor = 0.0;
  let legacyMode = ${m}.prd07FogA.w;
  if (legacyMode < 1.5) {
    factor = (distanceToCamera - ${m}.prd07FogB.x) / max(${m}.prd07FogB.y - ${m}.prd07FogB.x, 0.000001);
  } else if (legacyMode < 2.5) {
    factor = 1.0 - exp(-max(${m}.prd07FogA.x, 0.0) * distanceToCamera);
  } else {
    let scaledDensity = max(${m}.prd07FogA.x, 0.0) * distanceToCamera;
    factor = 1.0 - exp(-(scaledDensity * scaledDensity));
  }
  let heightMultiplier = select(1.0, exp(-max(0.0, worldPosition.y - ${m}.prd07FogA.z) * ${m}.prd07FogA.y), ${m}.prd07FogA.y > 0.0);
  let noiseRay = worldPosition - ${m}.prd07FogCamera.xyz;
  let fogNoiseK = a3dPrd07FogNoiseFactor(${m}.prd07FogCamera.xyz, noiseRay / max(distanceToCamera, 1e-5), distanceToCamera);
  return clamp(factor * heightMultiplier * fogNoiseK, 0.0, 1.0) * clamp(${m}.prd07FogB.z, 0.0, 1.0);
}

fn a3dPrd07FogAmount(worldPos: vec3f, eyeDepth: f32) -> f32 {
  let mode = ${m}.prd07FogAbsorption.w;
  if (mode == 6.0) { return a3dPrd07LegacyFogFactor(worldPos); }
  let camera = ${m}.prd07FogCamera.xyz;
  let r = worldPos - camera; let d = length(r); let v = r / max(d, 1e-5);
  let viewDepth = select(eyeDepth, d, ${m}.prd07FogAbsorption.x > 0.5);
  var tau = 0.0;
  if (mode == 1.0) { tau = a3dPrd07HeightFogTau(camera, v, d); }
  else if (mode == 2.0) { tau = ${m}.prd07FogA.x * viewDepth; }
  else if (mode == 3.0) { tau = (${m}.prd07FogA.x * viewDepth) * (${m}.prd07FogA.x * viewDepth); }
  tau += a3dPrd07FogVolumesTau(camera, v, d);
  let fogNoiseK = a3dPrd07FogNoiseFactor(camera, v, d);
  let t = clamp((viewDepth - ${m}.prd07FogRange.x) / max(${m}.prd07FogRange.y - ${m}.prd07FogRange.x, 1e-6), 0.0, 1.0);
  let ramp = clamp(select(smoothstep(0.0, 1.0, t), t, ${m}.prd07FogAbsorption.y > 0.5) * fogNoiseK, 0.0, 1.0);
  let f = select(1.0 - exp(-tau * fogNoiseK), ramp, mode == 4.0);
  return min(f, ${m}.prd07FogB.y);
}

fn a3dPrd07FogInscatter(v: vec3f) -> vec3f {
  let g = ${m}.prd07FogB.w; let mu = dot(v, ${m}.prd07FogSunDirection.xyz);
  let hg = (1.0 - g * g) / (12.5663706 * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
  return ${m}.fogColor.rgb + ${m}.prd07FogSunColor.rgb * hg * ${m}.prd07FogB.z;
}

fn a3dPrd07ApplyFog(color: vec3f, worldPos: vec3f, viewDepth: f32) -> vec3f {
  let mode = ${m}.prd07FogAbsorption.w;
  if (mode == 0.0) { return color; }
  let r = worldPos - ${m}.prd07FogCamera.xyz; let v = normalize(r);
  if (mode == 5.0) {
    let len = length(r);
    let T = exp(-${m}.prd07FogAbsorption.xyz * len * a3dPrd07FogNoiseFactor(${m}.prd07FogCamera.xyz, r / max(len, 1e-5), len));
    return color * T + ${m}.fogColor.rgb * (vec3f(1.0) - T);
  }
  let f = a3dPrd07FogAmount(worldPos, viewDepth);
  let fogged = select(a3dPrd07FogInscatter(v), ${m}.fogColor.rgb, mode == 6.0);
  return mix(color, fogged, f);
}
`;
}

type Read = (name: string, length: number, fallback: readonly number[]) => number[];

/** Pack the uniforms `bindPrd07FogUniforms` wrote into the material fields above. */
export function packPrd07FogWgslFields(uniforms: ReadonlyMap<string, UniformValue>, read: Read): Record<string, number[] | number[][]> {
  const zero3 = [0, 0, 0];
  const volumes = read("u_fogVolumes", 2 * A3D_MAX_FOG_VOLUMES * 4, new Array<number>(2 * A3D_MAX_FOG_VOLUMES * 4).fill(0));
  const noise = read("u_fogNoise", 4, [0, 0, 0, 0]);
  const offset = read("u_fogNoiseOffset", 3, zero3);
  return {
    prd07FogA: read("u_fogA", 4, [0, 0, 0, 0]),
    prd07FogB: read("u_fogB", 4, [0, 0, 0, 0]),
    prd07FogAbsorption: [...read("u_fogAbsorption", 3, zero3), read("u_fogMode", 1, [0])[0]!],
    prd07FogRange: [read("u_fogNear", 1, [0])[0]!, read("u_fogFar", 1, [0])[0]!, noise[0]!, noise[1]!],
    prd07FogCamera: [...read("u_cameraPosition", 3, zero3), offset[0]!],
    prd07FogSunDirection: [...read("u_sunDirection", 3, zero3), offset[1]!],
    prd07FogSunColor: [...read("u_sunColor", 3, zero3), offset[2]!],
    prd07FogVolumes: Array.from({ length: 2 * A3D_MAX_FOG_VOLUMES }, (_, index) => volumes.slice(index * 4, index * 4 + 4))
  };
}
