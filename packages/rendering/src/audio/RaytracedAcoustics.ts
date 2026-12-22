/**
 * Aura3D 6.4.0 — UE5 Pillar 7: Hybrid Raytraced Acoustic Spatial Audio,
 * Kurze–Anderson Knife-Edge Diffraction, Exact Retarded-Time Doppler,
 * 4th-Order Butterworth Wall Occlusion, Eyring RT60, 0 KB Native HRTF Probe,
 * FOA Ambisonic Rotation & Volumetric Reverb Zones.
 *
 * Inspired by Apache-2.0 omg-audio / Steam Audio / Omnitone, Public Domain
 * DattorroReverbNode, and exponential.scottsun.io 0 KB native HRTF extraction.
 * Pure, zero top-level side effects, zero Three.js.
 */

export type AcousticVec3 = readonly [number, number, number];
export type AcousticBandTriplet = readonly [number, number, number];
export type FoaAmbisonicSample = readonly [number, number, number, number];

const band3 = (a: number, b: number, c: number): AcousticBandTriplet => Object.freeze([a, b, c] as const);

export const ACOUSTICS_SPEED_OF_SOUND_MPS = 343.2;
export const ACOUSTICS_BAND_FREQUENCIES_HZ: AcousticBandTriplet = band3(125, 790, 5600);
export const ACOUSTICS_AIR_ABSORPTION_PER_M: AcousticBandTriplet = band3(0.0001, 0.0009, 0.011);
export const BUTTERWORTH_4TH_ORDER_Q: readonly [number, number] = Object.freeze([0.541196100146197, 1.3065629648763766] as const);
export const ACOUSTICS_MAX_VELOCITY_MPS = 200;
export const ACOUSTICS_MIN_DISTANCE_M = 1;
export const ACOUSTICS_WGSL_WORKGROUP_SIZE = 64;

export type AcousticMaterialPresetName =
  | "concrete" | "brick" | "wood" | "glass" | "drywall"
  | "acousticFoam" | "carpet" | "curtain" | "stone" | "metal" | "openAir";

export interface AcousticMaterial {
  readonly name: string;
  readonly absorption: AcousticBandTriplet;
  readonly transmission: AcousticBandTriplet;
  readonly scattering: number;
}

const matPreset = (
  name: AcousticMaterialPresetName,
  abs: readonly [number, number, number],
  trn: readonly [number, number, number],
  scattering: number
): AcousticMaterial => Object.freeze({ name, absorption: band3(abs[0], abs[1], abs[2]), transmission: band3(trn[0], trn[1], trn[2]), scattering });

export const ACOUSTIC_MATERIAL_PRESETS: Readonly<Record<AcousticMaterialPresetName, AcousticMaterial>> = Object.freeze({
  concrete: matPreset("concrete", [0.01, 0.02, 0.04], [0.045, 0.012, 0.002], 0.15),
  brick: matPreset("brick", [0.03, 0.04, 0.07], [0.06, 0.018, 0.004], 0.25),
  wood: matPreset("wood", [0.15, 0.1, 0.08], [0.18, 0.09, 0.03], 0.2),
  glass: matPreset("glass", [0.18, 0.05, 0.03], [0.12, 0.04, 0.015], 0.05),
  drywall: matPreset("drywall", [0.28, 0.08, 0.05], [0.22, 0.11, 0.035], 0.12),
  acousticFoam: matPreset("acousticFoam", [0.24, 0.85, 0.96], [0.35, 0.15, 0.04], 0.65),
  carpet: matPreset("carpet", [0.08, 0.37, 0.65], [0.3, 0.18, 0.08], 0.55),
  curtain: matPreset("curtain", [0.07, 0.49, 0.72], [0.65, 0.45, 0.22], 0.6),
  stone: matPreset("stone", [0.01, 0.02, 0.03], [0.035, 0.009, 0.0015], 0.2),
  metal: matPreset("metal", [0.02, 0.03, 0.04], [0.05, 0.015, 0.003], 0.08),
  openAir: matPreset("openAir", [1.0, 1.0, 1.0], [1.0, 1.0, 1.0], 0.0)
});

/** Native WebGPU WGSL ray-walk shader with 64-bit `(lo, hi)` `u32` carry accumulation, 3 bands (125/790/5600 Hz) & early/late splits. */
export const ACOUSTICS_RAY_WALK_WGSL = /* wgsl */ `
struct AcousticsUniforms {
  sourcePos: vec4<f32>, listenerPos: vec4<f32>,
  bandFreqHz: vec4<f32>, params0: vec4<f32>,
  counts: vec4<u32>, lateCounts: vec4<u32>,
};
struct AcousticTriGpu { v0: vec4<f32>, v1: vec4<f32>, v2: vec4<f32>, absorption: vec4<f32>, };
struct Fixed64BandAccum { lo: array<atomic<u32>, 3>, hi: array<atomic<u32>, 3>, };

@group(0) @binding(0) var<uniform> uAcoustics: AcousticsUniforms;
@group(0) @binding(1) var<storage, read> triangles: array<AcousticTriGpu>;
@group(0) @binding(2) var<storage, read_write> earlyBins: array<Fixed64BandAccum>;
@group(0) @binding(3) var<storage, read_write> lateBins: array<Fixed64BandAccum>;

const BAND_FREQ_HZ: vec3<f32> = vec3<f32>(125.0, 790.0, 5600.0);
const FIXED_LO_MAX: u32 = 0xffffffffu;

fn pcgNext(state: ptr<function, u32>) -> f32 {
  let old = *state;
  *state = old * 747796405u + 2891336453u;
  let w = (((old >> ((old >> 28u) + 4u)) ^ old) * 277803737u);
  return f32((w >> 22u) ^ w) * (1.0 / 4294967296.0);
}
fn atomicAddFixed64Early(binIndex: u32, band: u32, energy: f32) {
  let scaled = max(0.0, energy) * uAcoustics.params0.w;
  let hiPart = u32(floor(scaled / 4294967296.0));
  let loPart = u32(scaled - f32(hiPart) * 4294967296.0);
  let prev = atomicAdd(&earlyBins[binIndex].lo[band], loPart);
  let carry = select(0u, 1u, prev > (FIXED_LO_MAX - loPart));
  atomicAdd(&earlyBins[binIndex].hi[band], hiPart + carry);
}
fn atomicAddFixed64Late(binIndex: u32, band: u32, energy: f32) {
  let scaled = max(0.0, energy) * uAcoustics.params0.w;
  let hiPart = u32(floor(scaled / 4294967296.0));
  let loPart = u32(scaled - f32(hiPart) * 4294967296.0);
  let prev = atomicAdd(&lateBins[binIndex].lo[band], loPart);
  let carry = select(0u, 1u, prev > (FIXED_LO_MAX - loPart));
  atomicAdd(&lateBins[binIndex].hi[band], hiPart + carry);
}
fn fibonacciDir(rayIdx: u32, rayCount: u32) -> vec3<f32> {
  let z = 1.0 - 2.0 * (f32(rayIdx) + 0.5) / f32(max(rayCount, 1u));
  let r = sqrt(max(0.0, 1.0 - z * z));
  let phi = 2.3999632297286533 * f32(rayIdx);
  return normalize(vec3<f32>(r * cos(phi), z, r * sin(phi)));
}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let rayIdx = gid.x;
  let rayCount = uAcoustics.counts.x;
  if (rayIdx >= rayCount) { return; }
  let c = max(uAcoustics.bandFreqHz.w, 1.0);
  let earlySplitSec = max(uAcoustics.params0.x, 0.005);
  let maxDist = max(uAcoustics.params0.y, 1.0);
  let listenerRad = max(uAcoustics.params0.z, 0.15);
  let maxBounces = uAcoustics.counts.y;
  let triCount = uAcoustics.counts.z;
  let earlyBinCount = max(uAcoustics.counts.w, 1u);
  let lateBinCount = max(uAcoustics.lateCounts.x, 1u);
  var rng = ((rayIdx + 1u) * 1664525u) ^ (uAcoustics.lateCounts.y * 1013904223u + 1337u);
  var origin = uAcoustics.sourcePos.xyz;
  var dir = fibonacciDir(rayIdx, rayCount);
  var energy = vec3<f32>(1.0 / f32(max(rayCount, 1u)));
  var totalDist = 0.0;
  for (var bounce: u32 = 0u; bounce < maxBounces; bounce = bounce + 1u) {
    var bestT = maxDist - totalDist;
    if (bestT <= 0.001) { break; }
    var hitTri: i32 = -1;
    var hitN = vec3<f32>(0.0, 1.0, 0.0);
    for (var ti: u32 = 0u; ti < triCount; ti = ti + 1u) {
      let tri = triangles[ti];
      let e1 = tri.v1.xyz - tri.v0.xyz;
      let e2 = tri.v2.xyz - tri.v0.xyz;
      let pvec = cross(dir, e2);
      let det = dot(e1, pvec);
      if (abs(det) < 1e-6) { continue; }
      let invDet = 1.0 / det;
      let tvec = origin - tri.v0.xyz;
      let u = dot(tvec, pvec) * invDet;
      if (u < 0.0 || u > 1.0) { continue; }
      let qvec = cross(tvec, e1);
      let v = dot(dir, qvec) * invDet;
      if (v < 0.0 || (u + v) > 1.0) { continue; }
      let t = dot(e2, qvec) * invDet;
      if (t > 0.001 && t < bestT) {
        bestT = t; hitTri = i32(ti);
        hitN = normalize(cross(e1, e2));
        if (dot(hitN, dir) > 0.0) { hitN = -hitN; }
      }
    }
    let toL = uAcoustics.listenerPos.xyz - origin;
    let proj = clamp(dot(toL, dir), 0.0, bestT);
    let diffL = uAcoustics.listenerPos.xyz - (origin + dir * proj);
    if (dot(diffL, diffL) <= listenerRad * listenerRad) {
      let d = totalDist + proj;
      let tSec = d / c;
      let contrib = energy * exp(-vec3<f32>(0.0001, 0.0009, 0.011) * d) / max(1.0, d * d) * (BAND_FREQ_HZ / BAND_FREQ_HZ);
      if (tSec < earlySplitSec) {
        let bin = min(earlyBinCount - 1u, u32((tSec / earlySplitSec) * f32(earlyBinCount)));
        atomicAddFixed64Early(bin, 0u, contrib.x); atomicAddFixed64Early(bin, 1u, contrib.y); atomicAddFixed64Early(bin, 2u, contrib.z);
      } else {
        let span = max(0.05, (maxDist / c) - earlySplitSec);
        let bin = min(lateBinCount - 1u, u32(clamp((tSec - earlySplitSec) / span, 0.0, 0.9999) * f32(lateBinCount)));
        atomicAddFixed64Late(bin, 0u, contrib.x); atomicAddFixed64Late(bin, 1u, contrib.y); atomicAddFixed64Late(bin, 2u, contrib.z);
      }
    }
    if (hitTri < 0) { break; }
    let tri = triangles[u32(hitTri)];
    let hitPos = origin + dir * bestT;
    totalDist = totalDist + bestT;
    energy = energy * clamp(vec3<f32>(1.0) - tri.absorption.xyz, vec3<f32>(0.0), vec3<f32>(1.0));
    if (max(energy.x, max(energy.y, energy.z)) < 1e-5) { break; }
    let spec = reflect(dir, hitN);
    let r1 = pcgNext(&rng); let r2 = pcgNext(&rng);
    let phi = 6.283185307179586 * r1;
    let sinT = sqrt(max(0.0, 1.0 - r2));
    let up = select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(1.0, 0.0, 0.0), abs(hitN.y) > 0.9);
    let tan = normalize(cross(up, hitN));
    let diffDir = normalize(tan * (cos(phi) * sinT) + cross(hitN, tan) * (sin(phi) * sinT) + hitN * sqrt(r2));
    dir = normalize(mix(spec, diffDir, clamp(tri.v0.w, 0.0, 1.0)));
    origin = hitPos + hitN * 0.002;
  }
}
`;

const assertFinite = (v: number, name: string): void => {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new RangeError(`${name} must be finite (got ${String(v)}).`);
};
const assertPositive = (v: number, name: string): void => {
  assertFinite(v, name);
  if (v <= 0) throw new RangeError(`${name} must be > 0 (got ${v}).`);
};
const assertVec3 = (v: AcousticVec3, name: string): void => {
  if ((!Array.isArray(v) && !(v instanceof Float32Array)) || v.length !== 3) throw new RangeError(`${name} must be a vec3.`);
  assertFinite(v[0], `${name}[0]`); assertFinite(v[1], `${name}[1]`); assertFinite(v[2], `${name}[2]`);
};
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const vecSub = (a: AcousticVec3, b: AcousticVec3): [number, number, number] => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vecAdd = (a: AcousticVec3, b: AcousticVec3): [number, number, number] => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const vecScale = (a: AcousticVec3, s: number): [number, number, number] => [a[0] * s, a[1] * s, a[2] * s];
const vecDot = (a: AcousticVec3, b: AcousticVec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vecCross = (a: AcousticVec3, b: AcousticVec3): [number, number, number] => [
  a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]
];
const vecLen = (a: AcousticVec3): number => Math.hypot(a[0], a[1], a[2]);
const vecNorm = (a: AcousticVec3): [number, number, number] => {
  const l = vecLen(a);
  return l <= 1e-12 ? [0, 1, 0] : [a[0] / l, a[1] / l, a[2] / l];
};

export function resolveAcousticMaterial(mat?: AcousticMaterialPresetName | AcousticMaterial): AcousticMaterial {
  if (!mat) return ACOUSTIC_MATERIAL_PRESETS.concrete;
  if (typeof mat === "string") {
    const preset = ACOUSTIC_MATERIAL_PRESETS[mat];
    if (!preset) throw new RangeError(`Unknown acoustic material "${mat}".`);
    return preset;
  }
  for (let i = 0; i < 3; i++) {
    assertFinite(mat.absorption[i]!, `absorption[${i}]`); assertFinite(mat.transmission[i]!, `transmission[${i}]`);
    if (mat.absorption[i]! < 0 || mat.absorption[i]! > 1 || mat.transmission[i]! < 0 || mat.transmission[i]! > 1) {
      throw new RangeError("Acoustic material absorption and transmission bands must be in [0, 1].");
    }
  }
  assertFinite(mat.scattering, "scattering");
  if (mat.scattering < 0 || mat.scattering > 1) throw new RangeError("scattering must be in [0, 1].");
  return mat;
}

/* --- 1. Kurze–Anderson Knife-Edge Diffraction --- */

export type KnifeEdgeDiffractionInput =
  | { readonly fresnelNumber: number; readonly frequencyHz?: number; readonly speedOfSound?: number }
  | { readonly detourMeters: number; readonly frequencyHz: number; readonly speedOfSound?: number }
  | { readonly source: AcousticVec3; readonly listener: AcousticVec3; readonly edgePoint: AcousticVec3; readonly frequencyHz: number; readonly speedOfSound?: number };

export interface KnifeEdgeDiffractionResult {
  readonly fresnelNumber: number;
  readonly detourMeters: number;
  readonly wavelengthMeters: number;
  readonly attenuationDb: number;
  readonly linearGain: number;
}

export function evaluateKnifeEdgeDiffraction(input: KnifeEdgeDiffractionInput): KnifeEdgeDiffractionResult {
  const c = input.speedOfSound ?? ACOUSTICS_SPEED_OF_SOUND_MPS;
  assertPositive(c, "speedOfSound");
  let fresnelNumber: number;
  let detourMeters: number;
  let wavelengthMeters: number;

  if ("fresnelNumber" in input) {
    assertFinite(input.fresnelNumber, "fresnelNumber");
    const freqHz = input.frequencyHz ?? ACOUSTICS_BAND_FREQUENCIES_HZ[1];
    assertPositive(freqHz, "frequencyHz");
    wavelengthMeters = c / freqHz;
    fresnelNumber = input.fresnelNumber;
    detourMeters = 0.5 * fresnelNumber * wavelengthMeters;
  } else if ("detourMeters" in input) {
    assertFinite(input.detourMeters, "detourMeters");
    assertPositive(input.frequencyHz, "frequencyHz");
    wavelengthMeters = c / input.frequencyHz;
    detourMeters = input.detourMeters;
    fresnelNumber = (2 * detourMeters) / wavelengthMeters;
  } else {
    assertVec3(input.source, "source"); assertVec3(input.listener, "listener"); assertVec3(input.edgePoint, "edgePoint");
    assertPositive(input.frequencyHz, "frequencyHz");
    wavelengthMeters = c / input.frequencyHz;
    detourMeters = Math.max(0, vecLen(vecSub(input.edgePoint, input.source)) + vecLen(vecSub(input.listener, input.edgePoint)) - vecLen(vecSub(input.listener, input.source)));
    fresnelNumber = (2 * detourMeters) / wavelengthMeters;
  }

  let attenuationDb: number;
  if (fresnelNumber <= -0.1916) {
    attenuationDb = 0;
  } else if (fresnelNumber < 0) {
    const x = Math.sqrt(2 * Math.PI * Math.abs(fresnelNumber));
    attenuationDb = Math.max(0, 5 + 20 * Math.log10(Math.max(1e-6, x < 1e-6 ? 1 : x / Math.tan(x))));
  } else if (fresnelNumber === 0) {
    attenuationDb = 5;
  } else {
    const x = Math.sqrt(2 * Math.PI * fresnelNumber);
    attenuationDb = 5 + 20 * Math.log10(x < 1e-6 ? 1 : x / Math.tanh(x));
  }
  return { fresnelNumber, detourMeters, wavelengthMeters, attenuationDb, linearGain: Math.pow(10, -attenuationDb / 20) };
}

export function evaluateThreeBandDiffraction(detourMeters: number, speedOfSound = ACOUSTICS_SPEED_OF_SOUND_MPS): AcousticBandTriplet {
  assertFinite(detourMeters, "detourMeters");
  return [
    evaluateKnifeEdgeDiffraction({ detourMeters, frequencyHz: ACOUSTICS_BAND_FREQUENCIES_HZ[0], speedOfSound }).linearGain,
    evaluateKnifeEdgeDiffraction({ detourMeters, frequencyHz: ACOUSTICS_BAND_FREQUENCIES_HZ[1], speedOfSound }).linearGain,
    evaluateKnifeEdgeDiffraction({ detourMeters, frequencyHz: ACOUSTICS_BAND_FREQUENCIES_HZ[2], speedOfSound }).linearGain
  ];
}

/* --- 2. Exact Retarded-Time Doppler + Velocity/Distance Clamp --- */

export interface RetardedTimeDopplerInput {
  readonly sourcePosition: AcousticVec3;
  readonly listenerPosition: AcousticVec3;
  readonly sourceVelocity?: AcousticVec3;
  readonly listenerVelocity?: AcousticVec3;
  readonly nowSeconds?: number;
  readonly pathLengthMeters?: number;
  readonly speedOfSound?: number;
  readonly maxVelocityMps?: number;
  readonly minDistanceMeters?: number;
}

export interface RetardedTimeDopplerResult {
  readonly retardedTimeSeconds: number;
  readonly propagationDelaySeconds: number;
  readonly retardedSourcePosition: AcousticVec3;
  readonly effectiveDistanceMeters: number;
  readonly pitchRatio: number;
  readonly semitoneShift: number;
  readonly sourceVelocityClamped: boolean;
  readonly listenerVelocityClamped: boolean;
  readonly distanceClamped: boolean;
}

function clampVel(v: AcousticVec3, maxSpeed: number): { readonly vec: [number, number, number]; readonly clamped: boolean } {
  const spd = vecLen(v);
  if (spd <= maxSpeed || spd <= 1e-12) return { vec: [v[0], v[1], v[2]], clamped: false };
  const s = maxSpeed / spd;
  return { vec: [v[0] * s, v[1] * s, v[2] * s], clamped: true };
}

export function evaluateRetardedTimeDoppler(input: RetardedTimeDopplerInput): RetardedTimeDopplerResult {
  assertVec3(input.sourcePosition, "sourcePosition"); assertVec3(input.listenerPosition, "listenerPosition");
  const rawSv: AcousticVec3 = input.sourceVelocity ?? [0, 0, 0];
  const rawLv: AcousticVec3 = input.listenerVelocity ?? [0, 0, 0];
  assertVec3(rawSv, "sourceVelocity"); assertVec3(rawLv, "listenerVelocity");

  const now = input.nowSeconds ?? 0;
  const path = input.pathLengthMeters ?? 0;
  const c = input.speedOfSound ?? ACOUSTICS_SPEED_OF_SOUND_MPS;
  const maxV = input.maxVelocityMps ?? ACOUSTICS_MAX_VELOCITY_MPS;
  const minD = input.minDistanceMeters ?? ACOUSTICS_MIN_DISTANCE_M;
  assertFinite(now, "nowSeconds"); assertFinite(path, "pathLengthMeters");
  if (path < 0) throw new RangeError("pathLengthMeters must be >= 0.");
  assertPositive(c, "speedOfSound"); assertPositive(maxV, "maxVelocityMps"); assertPositive(minD, "minDistanceMeters");

  const safeMax = Math.min(maxV, c * 0.95);
  const sv = clampVel(rawSv, safeMax);
  const lv = clampVel(rawLv, safeMax);
  const rawR = vecSub(input.sourcePosition, input.listenerPosition);
  const rawDist = vecLen(rawR);
  const distanceClamped = rawDist < minD;
  const r0: [number, number, number] = distanceClamped
    ? rawDist > 1e-9 ? vecScale(rawR, minD / rawDist) : [minD, 0, 0]
    : rawR;

  // Solve c * tau = path + |r0 - v_s * tau| => (c^2 - |v_s|^2)tau^2 + 2(r0·v_s - c*path)tau + (path^2 - |r0|^2) = 0
  const a = c * c - vecDot(sv.vec, sv.vec);
  const b = 2 * (vecDot(r0, sv.vec) - c * path);
  const disc = Math.max(0, b * b - 4 * a * (path * path - vecDot(r0, r0)));
  const tau = Math.max(path / c, (-b + Math.sqrt(disc)) / (2 * a));
  const retardedOffset = vecSub(r0, vecScale(sv.vec, tau));
  const retardedSourcePosition: AcousticVec3 = vecAdd(input.listenerPosition, retardedOffset);
  const effectiveDistanceMeters = Math.max(minD, vecLen(retardedOffset));
  const toListener = vecScale(retardedOffset, -1 / Math.max(1e-9, vecLen(retardedOffset)));
  const pitchRatio = (c + vecDot(lv.vec, vecScale(toListener, -1))) / (c - vecDot(sv.vec, toListener));

  return {
    retardedTimeSeconds: now - tau,
    propagationDelaySeconds: tau,
    retardedSourcePosition,
    effectiveDistanceMeters,
    pitchRatio,
    semitoneShift: 12 * Math.log2(pitchRatio),
    sourceVelocityClamped: sv.clamped,
    listenerVelocityClamped: lv.clamped,
    distanceClamped
  };
}

/* --- 3. 4th-Order Cascaded Butterworth Wall Occlusion --- */

export interface ButterworthBiquadStage {
  readonly b0: number; readonly b1: number; readonly b2: number;
  readonly a1: number; readonly a2: number;
  readonly q: number; readonly cutoffHz: number; readonly sampleRate: number;
}
export interface ButterworthOcclusionCascade {
  readonly cutoffHz: number;
  readonly sampleRate: number;
  readonly stages: readonly [ButterworthBiquadStage, ButterworthBiquadStage];
}

function lowpassStage(cutoffHz: number, q: number, sampleRate: number): ButterworthBiquadStage {
  const w = (2 * Math.PI * cutoffHz) / sampleRate;
  const cw = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const a0 = 1 + alpha;
  return { b0: ((1 - cw) * 0.5) / a0, b1: (1 - cw) / a0, b2: ((1 - cw) * 0.5) / a0, a1: (-2 * cw) / a0, a2: (1 - alpha) / a0, q, cutoffHz, sampleRate };
}

export function computeButterworthOcclusionCoeffs(cutoffHz: number, sampleRate = 48000): ButterworthOcclusionCascade {
  assertPositive(sampleRate, "sampleRate"); assertPositive(cutoffHz, "cutoffHz");
  if (cutoffHz >= sampleRate * 0.5) throw new RangeError(`cutoffHz (${cutoffHz}) must be < Nyquist (${sampleRate * 0.5}).`);
  return {
    cutoffHz,
    sampleRate,
    stages: [lowpassStage(cutoffHz, BUTTERWORTH_4TH_ORDER_Q[0], sampleRate), lowpassStage(cutoffHz, BUTTERWORTH_4TH_ORDER_Q[1], sampleRate)]
  };
}

export function evaluateButterworthMagnitudeResponse(cascade: ButterworthOcclusionCascade, freqHz: number): number {
  assertFinite(freqHz, "freqHz");
  if (freqHz < 0 || freqHz > cascade.sampleRate * 0.5) throw new RangeError("freqHz out of [0, Nyquist].");
  const w = (2 * Math.PI * freqHz) / cascade.sampleRate;
  const c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
  let mag = 1;
  for (const s of cascade.stages) {
    mag *= Math.hypot(s.b0 + s.b1 * c1 + s.b2 * c2, -(s.b1 * s1 + s.b2 * s2)) / Math.max(1e-12, Math.hypot(1 + s.a1 * c1 + s.a2 * c2, -(s.a1 * s1 + s.a2 * s2)));
  }
  return mag;
}

export function computeOcclusionCutoffHz(combinedBands: AcousticBandTriplet, minCutoffHz = 280, maxCutoffHz = 18000): number {
  assertPositive(minCutoffHz, "minCutoffHz"); assertPositive(maxCutoffHz, "maxCutoffHz");
  if (minCutoffHz >= maxCutoffHz) throw new RangeError("minCutoffHz must be < maxCutoffHz.");
  const low = Math.max(1e-4, clamp(combinedBands[0], 0, 1));
  const high = Math.max(1e-4, clamp(combinedBands[2], 0, 1));
  const clarity = clamp(Math.pow(clamp(high / low, 0, 1), 0.55) * Math.pow(high, 0.25), 0, 1);
  return minCutoffHz * Math.pow(maxCutoffHz / minCutoffHz, clarity);
}

/* --- 4. Norris–Eyring RT60 Estimator --- */

export interface EyringSurfaceSpec { readonly areaM2: number; readonly material: AcousticMaterialPresetName | AcousticMaterial; }
export type EyringRt60Input =
  | { readonly volumeM3: number; readonly surfaceAreaM2: number; readonly meanAbsorption: number | AcousticBandTriplet; readonly airAbsorption?: AcousticBandTriplet }
  | { readonly volumeM3: number; readonly surfaces: readonly EyringSurfaceSpec[]; readonly airAbsorption?: AcousticBandTriplet };
export interface EyringRt60Result {
  readonly rt60Bands: AcousticBandTriplet;
  readonly rt60MidSeconds: number;
  readonly meanAbsorptionBands: AcousticBandTriplet;
  readonly meanFreePathMeters: number;
  readonly criticalDistanceMeters: number;
  readonly volumeM3: number;
  readonly surfaceAreaM2: number;
}

export function computeEyringRt60(input: EyringRt60Input): EyringRt60Result {
  assertPositive(input.volumeM3, "volumeM3");
  const air = input.airAbsorption ?? ACOUSTICS_AIR_ABSORPTION_PER_M;
  let surfaceAreaM2 = 0;
  let alpha: [number, number, number];

  if ("surfaces" in input) {
    if (!input.surfaces || input.surfaces.length === 0) throw new RangeError("surfaces must be non-empty.");
    let s0 = 0, s1 = 0, s2 = 0;
    for (const s of input.surfaces) {
      assertPositive(s.areaM2, "surface.areaM2");
      const m = resolveAcousticMaterial(s.material);
      surfaceAreaM2 += s.areaM2;
      s0 += s.areaM2 * m.absorption[0]; s1 += s.areaM2 * m.absorption[1]; s2 += s.areaM2 * m.absorption[2];
    }
    alpha = [s0 / surfaceAreaM2, s1 / surfaceAreaM2, s2 / surfaceAreaM2];
  } else {
    assertPositive(input.surfaceAreaM2, "surfaceAreaM2");
    surfaceAreaM2 = input.surfaceAreaM2;
    const raw = typeof input.meanAbsorption === "number"
      ? [input.meanAbsorption, input.meanAbsorption, input.meanAbsorption] as const
      : input.meanAbsorption;
    for (let i = 0; i < 3; i++) {
      assertFinite(raw[i]!, `meanAbsorption[${i}]`);
      if (raw[i]! < 0 || raw[i]! > 1) throw new RangeError(`meanAbsorption[${i}] must be in [0, 1].`);
    }
    alpha = [raw[0], raw[1], raw[2]];
  }

  const rt60: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    const a = clamp(alpha[i]!, 1e-4, 0.9999);
    rt60[i] = (0.161 * input.volumeM3) / Math.max(1e-6, -surfaceAreaM2 * Math.log(1 - a) + 4 * Math.max(0, air[i]!) * input.volumeM3);
  }
  return {
    rt60Bands: rt60,
    rt60MidSeconds: rt60[1],
    meanAbsorptionBands: alpha,
    meanFreePathMeters: (4 * input.volumeM3) / surfaceAreaM2,
    criticalDistanceMeters: 0.057 * Math.sqrt(input.volumeM3 / Math.max(1e-4, rt60[1])),
    volumeM3: input.volumeM3,
    surfaceAreaM2
  };
}

/* --- 5. 0 KB Native HRTF Probe Descriptor & FOA 3D Soundfield Rotation --- */

export interface NativeHrtfProbeOptions {
  readonly sampleRate?: number;
  readonly impulseLengthSamples?: number;
  readonly azimuthStepDeg?: number;
  readonly elevationDegrees?: readonly number[];
}
export interface NativeHrtfProbeDirection { readonly azimuthDeg: number; readonly elevationDeg: number; readonly direction: AcousticVec3; }
export interface NativeHrtfProbeConfig {
  readonly sampleRate: number;
  readonly impulseLengthSamples: number;
  readonly azimuthStepDeg: number;
  readonly elevationDegrees: readonly number[];
  readonly probeDirections: readonly NativeHrtfProbeDirection[];
  readonly totalProbeCount: number;
  readonly bundledAssetBytes: 0;
  readonly estimatedRuntimeBytes: number;
  readonly pannerSettings: Readonly<{ panningModel: "HRTF"; distanceModel: "linear"; refDistance: number; maxDistance: number; rolloffFactor: number }>;
}

export function buildNativeHrtfProbeConfig(options: NativeHrtfProbeOptions = {}): NativeHrtfProbeConfig {
  const sampleRate = options.sampleRate ?? 48000;
  const impulseLengthSamples = options.impulseLengthSamples ?? 256;
  const azimuthStepDeg = options.azimuthStepDeg ?? 15;
  const elevationDegrees = options.elevationDegrees ?? [-40, -20, 0, 20, 40, 60];
  assertPositive(sampleRate, "sampleRate");
  if (!Number.isInteger(impulseLengthSamples) || impulseLengthSamples < 32) throw new RangeError("impulseLengthSamples must be an integer >= 32.");
  assertPositive(azimuthStepDeg, "azimuthStepDeg");
  if (azimuthStepDeg > 180 || elevationDegrees.length === 0) throw new RangeError("Invalid azimuthStepDeg or elevationDegrees.");

  const probeDirections: NativeHrtfProbeDirection[] = [];
  for (const elDeg of elevationDegrees) {
    assertFinite(elDeg, "elevationDeg");
    if (elDeg < -90 || elDeg > 90) throw new RangeError(`elevationDeg (${elDeg}) must be in [-90, 90].`);
    const el = (elDeg * Math.PI) / 180;
    const cosEl = Math.cos(el), sinEl = Math.sin(el);
    for (let azDeg = 0; azDeg < 360; azDeg += azimuthStepDeg) {
      const az = (azDeg * Math.PI) / 180;
      probeDirections.push({ azimuthDeg: azDeg, elevationDeg: elDeg, direction: [cosEl * Math.sin(az), sinEl, -cosEl * Math.cos(az)] });
    }
  }
  return {
    sampleRate, impulseLengthSamples, azimuthStepDeg, elevationDegrees: [...elevationDegrees],
    probeDirections, totalProbeCount: probeDirections.length, bundledAssetBytes: 0,
    estimatedRuntimeBytes: probeDirections.length * impulseLengthSamples * 8,
    pannerSettings: Object.freeze({ panningModel: "HRTF", distanceModel: "linear", refDistance: 1, maxDistance: 10000, rolloffFactor: 0 })
  };
}

export function buildFoaRotationMatrix(yawRad: number, pitchRad: number, rollRad: number): Float32Array {
  assertFinite(yawRad, "yawRad"); assertFinite(pitchRad, "pitchRad"); assertFinite(rollRad, "rollRad");
  const cy = Math.cos(yawRad), sy = Math.sin(yawRad);
  const cp = Math.cos(pitchRad), sp = Math.sin(pitchRad);
  const cr = Math.cos(rollRad), sr = Math.sin(rollRad);
  const rxx = cr * cy - sr * sp * sy, rxy = -sr * cp, rxz = cr * sy + sr * sp * cy;
  const ryx = sr * cy + cr * sp * sy, ryy = cr * cp, ryz = sr * sy - cr * sp * cy;
  const rzx = -cp * sy, rzy = sp, rzz = cp * cy;
  return new Float32Array([1, 0, 0, 0, 0, ryy, ryz, ryx, 0, rzy, rzz, rzx, 0, rxy, rxz, rxx]);
}

export function rotateFoaAmbisonics(foa: FoaAmbisonicSample, yawOrMatrix: number | Float32Array, pitchRad = 0, rollRad = 0): FoaAmbisonicSample {
  if (foa.length !== 4) throw new RangeError("foa sample must have 4 channels [W, Y, Z, X].");
  const m = yawOrMatrix instanceof Float32Array ? yawOrMatrix : buildFoaRotationMatrix(yawOrMatrix, pitchRad, rollRad);
  if (m.length !== 16) throw new RangeError("FOA rotation matrix must have 16 elements.");
  const [w, y, z, x] = foa;
  return [
    m[0]! * w + m[1]! * y + m[2]! * z + m[3]! * x,
    m[4]! * w + m[5]! * y + m[6]! * z + m[7]! * x,
    m[8]! * w + m[9]! * y + m[10]! * z + m[11]! * x,
    m[12]! * w + m[13]! * y + m[14]! * z + m[15]! * x
  ];
}

/* --- 6. Volumetric Reverb Zones, Jot 8-Line FDN, Dattorro Plate & Portals --- */

export type ReverbTopology = "jot-fdn-8" | "dattorro-plate";
export type ReverbZoneShape =
  | { readonly kind: "box"; readonly min: AcousticVec3; readonly max: AcousticVec3 }
  | { readonly kind: "convex"; readonly planes: readonly { readonly normal: AcousticVec3; readonly offset: number }[] };

export interface ReverbZoneSpec {
  readonly id: string; readonly shape: ReverbZoneShape;
  readonly priority?: number; readonly fadeDistanceMeters?: number;
  readonly dimensionsMeters?: AcousticVec3; readonly wallMaterial?: AcousticMaterialPresetName | AcousticMaterial;
  readonly rt60Bands?: AcousticBandTriplet; readonly wetMix?: number;
  readonly preDelayMs?: number; readonly dampingHz?: number; readonly diffusion?: number;
  readonly topology?: ReverbTopology;
}
export interface AcousticPortalSpec {
  readonly id: string; readonly center: AcousticVec3; readonly normal: AcousticVec3;
  readonly widthMeters: number; readonly heightMeters: number;
  readonly fromZoneId: string; readonly toZoneId: string; readonly openness: number;
}
export interface ShoeboxEarlyReflectionTap {
  readonly wall: "+x" | "-x" | "+y" | "-y" | "+z" | "-z";
  readonly delayMs: number; readonly gainBands: AcousticBandTriplet; readonly direction: AcousticVec3;
}
export interface JotFdn8Params {
  readonly delaySamples: readonly [number, number, number, number, number, number, number, number];
  readonly feedbackGains: readonly [number, number, number, number, number, number, number, number];
  readonly dampingCoeff: number; readonly hadamardScale: number;
}
export interface DattorroPlateParams {
  readonly preDelaySamples: number; readonly bandwidth: number;
  readonly inputDiffusion1: number; readonly inputDiffusion2: number;
  readonly decayDiffusion1: number; readonly decayDiffusion2: number;
  readonly decay: number; readonly damping: number; readonly excursionSamples: number;
}
export interface ReverbZoneEvaluation {
  readonly activeZones: readonly { readonly id: string; readonly weight: number }[];
  readonly dominantZoneId: string | null;
  readonly rt60Bands: AcousticBandTriplet;
  readonly wetMix: number; readonly preDelayMs: number; readonly dampingHz: number; readonly diffusion: number;
  readonly earlyReflections: readonly ShoeboxEarlyReflectionTap[];
  readonly jotFdn8: JotFdn8Params; readonly dattorroPlate: DattorroPlateParams;
  readonly portalTransmission: number; readonly routedPortalId: string | null;
}

interface NormalizedReverbZone {
  readonly id: string; readonly shape: ReverbZoneShape; readonly priority: number; readonly fadeDistanceMeters: number;
  readonly dimensionsMeters: AcousticVec3; readonly wallMaterial: AcousticMaterial; readonly rt60Bands: AcousticBandTriplet;
  readonly wetMix: number; readonly preDelayMs: number; readonly dampingHz: number; readonly diffusion: number; readonly topology: ReverbTopology;
}

const JOT_PRIME_BASE_MS = [11.3, 14.9, 19.7, 23.3, 29.1, 34.7, 41.9, 49.3] as const;

function signedDistShape(p: AcousticVec3, shape: ReverbZoneShape): number {
  if (shape.kind === "box") {
    const dx = Math.max(shape.min[0] - p[0], 0, p[0] - shape.max[0]);
    const dy = Math.max(shape.min[1] - p[1], 0, p[1] - shape.max[1]);
    const dz = Math.max(shape.min[2] - p[2], 0, p[2] - shape.max[2]);
    if (dx > 0 || dy > 0 || dz > 0) return Math.hypot(dx, dy, dz);
    return -Math.min(p[0] - shape.min[0], shape.max[0] - p[0], p[1] - shape.min[1], shape.max[1] - p[1], p[2] - shape.min[2], shape.max[2] - p[2]);
  }
  let maxD = -Infinity;
  for (const pl of shape.planes) maxD = Math.max(maxD, vecDot(vecNorm(pl.normal), p) - pl.offset);
  return maxD;
}

function buildShoeboxTaps(dims: AcousticVec3, mat: AcousticMaterial, c: number): ShoeboxEarlyReflectionTap[] {
  const r: AcousticBandTriplet = [
    Math.sqrt(clamp(1 - mat.absorption[0], 0, 1)),
    Math.sqrt(clamp(1 - mat.absorption[1], 0, 1)),
    Math.sqrt(clamp(1 - mat.absorption[2], 0, 1))
  ];
  const walls: readonly [ShoeboxEarlyReflectionTap["wall"], number, AcousticVec3][] = [
    ["+x", Math.max(1, dims[0]), [1, 0, 0]], ["-x", Math.max(1, dims[0]), [-1, 0, 0]],
    ["+y", Math.max(1, dims[1]), [0, 1, 0]], ["-y", Math.max(1, dims[1]), [0, -1, 0]],
    ["+z", Math.max(1, dims[2]), [0, 0, 1]], ["-z", Math.max(1, dims[2]), [0, 0, -1]]
  ];
  return walls.map(([wall, dist, direction]) => ({
    wall, delayMs: (dist / c) * 1000, gainBands: [r[0] / dist, r[1] / dist, r[2] / dist], direction
  }));
}

export class ReverbZoneManager {
  private readonly zones = new Map<string, NormalizedReverbZone>();
  private readonly portals = new Map<string, AcousticPortalSpec>();
  private readonly sampleRate: number;
  private readonly speedOfSound: number;

  constructor(options: { readonly sampleRate?: number; readonly speedOfSound?: number } = {}) {
    this.sampleRate = options.sampleRate ?? 48000;
    this.speedOfSound = options.speedOfSound ?? ACOUSTICS_SPEED_OF_SOUND_MPS;
    assertPositive(this.sampleRate, "sampleRate"); assertPositive(this.speedOfSound, "speedOfSound");
  }

  addZone(spec: ReverbZoneSpec): void {
    if (!spec.id || !spec.id.trim()) throw new RangeError("ReverbZoneSpec.id must be non-empty.");
    if (spec.shape.kind === "box") {
      assertVec3(spec.shape.min, "shape.min"); assertVec3(spec.shape.max, "shape.max");
      if (spec.shape.min[0] >= spec.shape.max[0] || spec.shape.min[1] >= spec.shape.max[1] || spec.shape.min[2] >= spec.shape.max[2]) {
        throw new RangeError("Box ReverbZoneSpec min must be < max on all axes.");
      }
    } else if (spec.shape.planes.length < 4) {
      throw new RangeError("Convex ReverbZoneSpec requires at least 4 planes.");
    }
    const fade = spec.fadeDistanceMeters ?? 2.0;
    assertPositive(fade, "fadeDistanceMeters");
    const mat = resolveAcousticMaterial(spec.wallMaterial ?? "concrete");
    const dims: AcousticVec3 = spec.dimensionsMeters ?? (spec.shape.kind === "box"
      ? [spec.shape.max[0] - spec.shape.min[0], spec.shape.max[1] - spec.shape.min[1], spec.shape.max[2] - spec.shape.min[2]]
      : [12, 5, 12]);
    const vol = Math.max(1, dims[0] * dims[1] * dims[2]);
    const area = Math.max(6, 2 * (dims[0] * dims[1] + dims[1] * dims[2] + dims[2] * dims[0]));
    this.zones.set(spec.id, {
      id: spec.id, shape: spec.shape, priority: spec.priority ?? 0, fadeDistanceMeters: fade,
      dimensionsMeters: dims, wallMaterial: mat,
      rt60Bands: spec.rt60Bands ?? computeEyringRt60({ volumeM3: vol, surfaceAreaM2: area, meanAbsorption: mat.absorption }).rt60Bands,
      wetMix: clamp(spec.wetMix ?? 0.35, 0, 1), preDelayMs: Math.max(0, spec.preDelayMs ?? 12),
      dampingHz: clamp(spec.dampingHz ?? 5200, 300, this.sampleRate * 0.45),
      diffusion: clamp(spec.diffusion ?? 0.85, 0, 1), topology: spec.topology ?? "jot-fdn-8"
    });
  }

  removeZone(id: string): boolean { return this.zones.delete(id); }

  addPortal(portal: AcousticPortalSpec): void {
    if (!portal.id || !portal.id.trim()) throw new RangeError("AcousticPortalSpec.id must be non-empty.");
    assertVec3(portal.center, "portal.center"); assertVec3(portal.normal, "portal.normal");
    assertPositive(portal.widthMeters, "portal.widthMeters"); assertPositive(portal.heightMeters, "portal.heightMeters");
    assertFinite(portal.openness, "portal.openness");
    if (portal.openness < 0 || portal.openness > 1) throw new RangeError("portal.openness must be in [0, 1].");
    this.portals.set(portal.id, { ...portal });
  }

  setPortalOpenness(portalId: string, openness: number): void {
    const existing = this.portals.get(portalId);
    if (!existing) throw new RangeError(`Unknown acoustic portal "${portalId}".`);
    assertFinite(openness, "openness");
    if (openness < 0 || openness > 1) throw new RangeError("openness must be in [0, 1].");
    this.portals.set(portalId, { ...existing, openness });
  }

  getZoneIds(): readonly string[] { return [...this.zones.keys()]; }
  getPortalIds(): readonly string[] { return [...this.portals.keys()]; }

  private dominantAt(p: AcousticVec3): string | null {
    let bestId: string | null = null, bestPri = -Infinity, bestSd = Infinity;
    for (const z of this.zones.values()) {
      const sd = signedDistShape(p, z.shape);
      if (sd <= 0 && (z.priority > bestPri || (z.priority === bestPri && sd < bestSd))) {
        bestId = z.id; bestPri = z.priority; bestSd = sd;
      }
    }
    return bestId;
  }

  evaluateAt(listenerPosition: AcousticVec3, sourcePosition?: AcousticVec3): ReverbZoneEvaluation {
    assertVec3(listenerPosition, "listenerPosition");
    if (sourcePosition) assertVec3(sourcePosition, "sourcePosition");
    const weighted: { readonly zone: NormalizedReverbZone; readonly raw: number }[] = [];
    for (const z of this.zones.values()) {
      const sd = signedDistShape(listenerPosition, z.shape);
      if (sd >= z.fadeDistanceMeters) continue;
      const t = sd <= 0 ? 1 : 1 - sd / z.fadeDistanceMeters;
      weighted.push({ zone: z, raw: t * t * (3 - 2 * t) * Math.pow(1.25, z.priority) });
    }

    let rt0 = 0.25, rt1 = 0.2, rt2 = 0.14, wetMix = 0.08, preDelayMs = 6, dampingHz = 6500, diffusion = 0.7;
    let dominant: NormalizedReverbZone | null = null;
    const activeZones: { readonly id: string; readonly weight: number }[] = [];
    if (weighted.length > 0) {
      const sumW = weighted.reduce((a, b) => a + b.raw, 0);
      rt0 = rt1 = rt2 = wetMix = preDelayMs = dampingHz = diffusion = 0;
      let top = -1;
      for (const item of weighted) {
        const w = item.raw / Math.max(1e-9, sumW);
        activeZones.push({ id: item.zone.id, weight: w });
        if (w > top) { top = w; dominant = item.zone; }
        rt0 += item.zone.rt60Bands[0] * w; rt1 += item.zone.rt60Bands[1] * w; rt2 += item.zone.rt60Bands[2] * w;
        wetMix += item.zone.wetMix * w; preDelayMs += item.zone.preDelayMs * w;
        dampingHz += item.zone.dampingHz * w; diffusion += item.zone.diffusion * w;
      }
    }

    let portalTransmission = 1, routedPortalId: string | null = null;
    if (sourcePosition) {
      const lz = this.dominantAt(listenerPosition), sz = this.dominantAt(sourcePosition);
      if (lz && sz && lz !== sz) {
        let best = 0;
        for (const p of this.portals.values()) {
          if (!((p.fromZoneId === sz && p.toZoneId === lz) || (p.fromZoneId === lz && p.toZoneId === sz))) continue;
          const area = p.widthMeters * p.heightMeters;
          const tr = clamp(p.openness * clamp(area / (area + 2), 0.1, 1), 0, 1);
          if (tr >= best) { best = tr; routedPortalId = p.id; }
        }
        portalTransmission = routedPortalId ? best : 0.08;
      }
    }

    const safeRt = Math.max(0.05, rt1);
    const scale = clamp(Math.pow(safeRt / 1.5, 0.25), 0.6, 2.2);
    const delays = JOT_PRIME_BASE_MS.map((ms) => Math.max(16, Math.round((ms * scale * this.sampleRate) / 1000))) as [number, number, number, number, number, number, number, number];
    const gains = delays.map((s) => Math.min(0.999, Math.pow(10, (-3 * s) / (safeRt * this.sampleRate)))) as [number, number, number, number, number, number, number, number];
    const dampCoeff = clamp(Math.exp((-2 * Math.PI * dampingHz) / this.sampleRate), 0.01, 0.99);

    return {
      activeZones, dominantZoneId: dominant ? dominant.id : null,
      rt60Bands: [rt0, rt1, rt2], wetMix, preDelayMs, dampingHz, diffusion,
      earlyReflections: dominant ? buildShoeboxTaps(dominant.dimensionsMeters, dominant.wallMaterial, this.speedOfSound) : [],
      jotFdn8: { delaySamples: delays, feedbackGains: gains, dampingCoeff: dampCoeff, hadamardScale: Math.SQRT1_2 * 0.5 },
      dattorroPlate: {
        preDelaySamples: Math.max(0, Math.round((preDelayMs * this.sampleRate) / 1000)),
        bandwidth: clamp(1 - dampCoeff * 0.7, 0.1, 0.9995),
        inputDiffusion1: clamp(0.75 * diffusion, 0.1, 0.85), inputDiffusion2: clamp(0.625 * diffusion, 0.1, 0.8),
        decayDiffusion1: clamp(0.7 * diffusion, 0.1, 0.85), decayDiffusion2: clamp(0.5 * diffusion, 0.1, 0.75),
        decay: clamp(Math.pow(10, -0.35 / safeRt), 0.2, 0.985), damping: dampCoeff,
        excursionSamples: Math.round(0.0005 * this.sampleRate)
      },
      portalTransmission, routedPortalId
    };
  }
}

/* --- 7. Hybrid Acoustic Raytracer Engine (WebGPU WGSL + Deterministic CPU) --- */

export interface AcousticTriangle {
  readonly v0: AcousticVec3; readonly v1: AcousticVec3; readonly v2: AcousticVec3;
  readonly material?: AcousticMaterialPresetName | AcousticMaterial; readonly id?: string;
}
export interface AcousticPlane {
  readonly point: AcousticVec3; readonly normal: AcousticVec3;
  readonly halfExtents?: readonly [number, number];
  readonly material?: AcousticMaterialPresetName | AcousticMaterial; readonly id?: string;
}
export interface AcousticDiffractionEdge { readonly start: AcousticVec3; readonly end: AcousticVec3; }
export interface AcousticSceneGeometry {
  readonly triangles?: readonly AcousticTriangle[];
  readonly planes?: readonly AcousticPlane[];
  readonly diffractionEdges?: readonly AcousticDiffractionEdge[];
}
export interface RaytracedAcousticsConfig {
  readonly rayCount?: number; readonly maxBounces?: number; readonly maxDistanceMeters?: number;
  readonly earlySplitSeconds?: number; readonly listenerRadiusMeters?: number;
  readonly sampleRate?: number; readonly speedOfSound?: number; readonly backend?: "auto" | "webgpu" | "cpu";
}
export interface AcousticRayHit {
  readonly distanceMeters: number; readonly point: AcousticVec3; readonly normal: AcousticVec3;
  readonly material: AcousticMaterial; readonly surfaceId: string;
}
export interface DirectPathAcousticsResult {
  readonly occluded: boolean; readonly hitCount: number; readonly hits: readonly AcousticRayHit[];
  readonly directDistanceMeters: number; readonly transmissionBands: AcousticBandTriplet;
  readonly diffractionBands: AcousticBandTriplet; readonly combinedBands: AcousticBandTriplet;
  readonly occlusionFactor: number; readonly cutoffHz: number;
  readonly butterworthCascade: ButterworthOcclusionCascade;
}
export interface AcousticEarlyReflection {
  readonly delaySeconds: number; readonly distanceMeters: number;
  readonly energyBands: AcousticBandTriplet; readonly bounces: number;
}
export interface AcousticImpulseResponseResult {
  readonly backend: "cpu" | "webgpu"; readonly rayCount: number; readonly maxBounces: number;
  readonly directPath: DirectPathAcousticsResult; readonly earlyReflections: readonly AcousticEarlyReflection[];
  readonly earlyEnergyBands: AcousticBandTriplet; readonly lateEnergyBands: AcousticBandTriplet;
  readonly totalEnergyBands: AcousticBandTriplet; readonly estimatedRt60Bands: AcousticBandTriplet;
  readonly meanFreePathMeters: number;
}
export interface AcousticsWebGpuDispatchDescriptor {
  readonly shaderSource: string; readonly entryPoint: "main";
  readonly workgroupSize: number; readonly workgroupCountX: number;
  readonly uniformFloat32: Float32Array; readonly uniformUint32: Uint32Array;
  readonly earlyBins: number; readonly lateBins: number;
}

function hitTriangle(origin: AcousticVec3, dir: AcousticVec3, tri: AcousticTriangle, maxT: number): { t: number; normal: [number, number, number] } | null {
  const e1 = vecSub(tri.v1, tri.v0), e2 = vecSub(tri.v2, tri.v0), p = vecCross(dir, e2);
  const det = vecDot(e1, p);
  if (Math.abs(det) < 1e-8) return null;
  const inv = 1 / det, tv = vecSub(origin, tri.v0), u = vecDot(tv, p) * inv;
  if (u < 0 || u > 1) return null;
  const q = vecCross(tv, e1), v = vecDot(dir, q) * inv;
  if (v < 0 || u + v > 1) return null;
  const t = vecDot(e2, q) * inv;
  if (t <= 1e-4 || t >= maxT) return null;
  let n = vecNorm(vecCross(e1, e2));
  if (vecDot(n, dir) > 0) n = vecScale(n, -1);
  return { t, normal: n };
}

function hitPlane(origin: AcousticVec3, dir: AcousticVec3, plane: AcousticPlane, maxT: number): { t: number; normal: [number, number, number] } | null {
  const n = vecNorm(plane.normal), denom = vecDot(n, dir);
  if (Math.abs(denom) < 1e-8) return null;
  const t = vecDot(vecSub(plane.point, origin), n) / denom;
  if (t <= 1e-4 || t >= maxT) return null;
  if (plane.halfExtents) {
    const rel = vecSub(vecAdd(origin, vecScale(dir, t)), plane.point);
    const tan = vecNorm(vecCross(Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], n));
    if (Math.abs(vecDot(rel, tan)) > plane.halfExtents[0] || Math.abs(vecDot(rel, vecCross(n, tan))) > plane.halfExtents[1]) return null;
  }
  return { t, normal: denom > 0 ? vecScale(n, -1) : n };
}

export class RaytracedAcousticsEngine {
  readonly rayCount: number; readonly maxBounces: number; readonly maxDistanceMeters: number;
  readonly earlySplitSeconds: number; readonly listenerRadiusMeters: number;
  readonly sampleRate: number; readonly speedOfSound: number; readonly backend: "auto" | "webgpu" | "cpu";
  private triangles: AcousticTriangle[] = [];
  private planes: AcousticPlane[] = [];
  private diffractionEdges: AcousticDiffractionEdge[] = [];

  constructor(config: RaytracedAcousticsConfig = {}, geometry?: AcousticSceneGeometry) {
    this.rayCount = config.rayCount ?? 128;
    this.maxBounces = config.maxBounces ?? 4;
    this.maxDistanceMeters = config.maxDistanceMeters ?? 120;
    this.earlySplitSeconds = config.earlySplitSeconds ?? 0.08;
    this.listenerRadiusMeters = config.listenerRadiusMeters ?? 0.75;
    this.sampleRate = config.sampleRate ?? 48000;
    this.speedOfSound = config.speedOfSound ?? ACOUSTICS_SPEED_OF_SOUND_MPS;
    this.backend = config.backend ?? "auto";
    if (!Number.isInteger(this.rayCount) || this.rayCount < 1) throw new RangeError("rayCount must be a positive integer.");
    if (!Number.isInteger(this.maxBounces) || this.maxBounces < 1) throw new RangeError("maxBounces must be a positive integer.");
    assertPositive(this.maxDistanceMeters, "maxDistanceMeters"); assertPositive(this.earlySplitSeconds, "earlySplitSeconds");
    assertPositive(this.listenerRadiusMeters, "listenerRadiusMeters"); assertPositive(this.sampleRate, "sampleRate");
    assertPositive(this.speedOfSound, "speedOfSound");
    if (geometry) this.setGeometry(geometry);
  }

  setGeometry(geometry: AcousticSceneGeometry): void {
    this.triangles = [...(geometry.triangles ?? [])];
    this.planes = [...(geometry.planes ?? [])];
    this.diffractionEdges = [...(geometry.diffractionEdges ?? [])];
  }

  getGeometryCounts(): { readonly triangles: number; readonly planes: number; readonly diffractionEdges: number } {
    return { triangles: this.triangles.length, planes: this.planes.length, diffractionEdges: this.diffractionEdges.length };
  }

  getWebGpuComputeShader(): string { return ACOUSTICS_RAY_WALK_WGSL; }

  createWebGpuDispatchDescriptor(
    source: AcousticVec3, listener: AcousticVec3,
    options: { readonly earlyBins?: number; readonly lateBins?: number; readonly frameSeed?: number } = {}
  ): AcousticsWebGpuDispatchDescriptor {
    assertVec3(source, "source"); assertVec3(listener, "listener");
    const earlyBins = options.earlyBins ?? 32, lateBins = options.lateBins ?? 64;
    return {
      shaderSource: ACOUSTICS_RAY_WALK_WGSL, entryPoint: "main",
      workgroupSize: ACOUSTICS_WGSL_WORKGROUP_SIZE,
      workgroupCountX: Math.ceil(this.rayCount / ACOUSTICS_WGSL_WORKGROUP_SIZE),
      uniformFloat32: new Float32Array([
        source[0], source[1], source[2], 0, listener[0], listener[1], listener[2], 0,
        ACOUSTICS_BAND_FREQUENCIES_HZ[0], ACOUSTICS_BAND_FREQUENCIES_HZ[1], ACOUSTICS_BAND_FREQUENCIES_HZ[2], this.speedOfSound,
        this.earlySplitSeconds, this.maxDistanceMeters, this.listenerRadiusMeters, 16777216.0
      ]),
      uniformUint32: new Uint32Array([this.rayCount, this.maxBounces, this.triangles.length, earlyBins, lateBins, options.frameSeed ?? 1, 0, 0]),
      earlyBins, lateBins
    };
  }

  private nearestHit(origin: AcousticVec3, dir: AcousticVec3, maxT: number): AcousticRayHit | null {
    let bestT = maxT, best: AcousticRayHit | null = null;
    for (let i = 0; i < this.triangles.length; i++) {
      const tri = this.triangles[i]!, h = hitTriangle(origin, dir, tri, bestT);
      if (h) { bestT = h.t; best = { distanceMeters: h.t, point: vecAdd(origin, vecScale(dir, h.t)), normal: h.normal, material: resolveAcousticMaterial(tri.material), surfaceId: tri.id ?? `tri:${i}` }; }
    }
    for (let i = 0; i < this.planes.length; i++) {
      const pl = this.planes[i]!, h = hitPlane(origin, dir, pl, bestT);
      if (h) { bestT = h.t; best = { distanceMeters: h.t, point: vecAdd(origin, vecScale(dir, h.t)), normal: h.normal, material: resolveAcousticMaterial(pl.material), surfaceId: pl.id ?? `plane:${i}` }; }
    }
    return best;
  }

  traceDirectPath(source: AcousticVec3, listener: AcousticVec3): DirectPathAcousticsResult {
    assertVec3(source, "source"); assertVec3(listener, "listener");
    const delta = vecSub(listener, source), dist = vecLen(delta);
    const hits: AcousticRayHit[] = [];
    if (dist > 1e-5) {
      const dir = vecScale(delta, 1 / dist);
      for (let i = 0; i < this.triangles.length; i++) {
        const tri = this.triangles[i]!, h = hitTriangle(source, dir, tri, dist - 1e-4);
        if (h) hits.push({ distanceMeters: h.t, point: vecAdd(source, vecScale(dir, h.t)), normal: h.normal, material: resolveAcousticMaterial(tri.material), surfaceId: tri.id ?? `tri:${i}` });
      }
      for (let i = 0; i < this.planes.length; i++) {
        const pl = this.planes[i]!, h = hitPlane(source, dir, pl, dist - 1e-4);
        if (h) hits.push({ distanceMeters: h.t, point: vecAdd(source, vecScale(dir, h.t)), normal: h.normal, material: resolveAcousticMaterial(pl.material), surfaceId: pl.id ?? `plane:${i}` });
      }
      hits.sort((a, b) => a.distanceMeters - b.distanceMeters);
    }

    const occluded = hits.length > 0;
    const trans: [number, number, number] = [1, 1, 1];
    for (const h of hits) { trans[0] *= h.material.transmission[0]; trans[1] *= h.material.transmission[1]; trans[2] *= h.material.transmission[2]; }

    let diffractionBands: AcousticBandTriplet = [0, 0, 0];
    if (occluded && this.diffractionEdges.length > 0) {
      const mid = vecScale(vecAdd(source, listener), 0.5);
      let bestDetour = Infinity;
      for (const edge of this.diffractionEdges) {
        const ab = vecSub(edge.end, edge.start), lSq = vecDot(ab, ab);
        const pt = lSq <= 1e-12 ? edge.start : vecAdd(edge.start, vecScale(ab, clamp(vecDot(vecSub(mid, edge.start), ab) / lSq, 0, 1)));
        bestDetour = Math.min(bestDetour, Math.max(0, vecLen(vecSub(pt, source)) + vecLen(vecSub(listener, pt)) - dist));
      }
      if (Number.isFinite(bestDetour)) diffractionBands = evaluateThreeBandDiffraction(bestDetour, this.speedOfSound);
    }

    const combinedBands: AcousticBandTriplet = occluded
      ? [clamp(Math.hypot(trans[0], diffractionBands[0]), 0, 1), clamp(Math.hypot(trans[1], diffractionBands[1]), 0, 1), clamp(Math.hypot(trans[2], diffractionBands[2]), 0, 1)]
      : [1, 1, 1];
    const cutoffHz = occluded ? computeOcclusionCutoffHz(combinedBands, 280, 18000) : Math.min(18000, this.sampleRate * 0.45);
    return {
      occluded, hitCount: hits.length, hits, directDistanceMeters: dist,
      transmissionBands: trans, diffractionBands, combinedBands,
      occlusionFactor: clamp(1 - (combinedBands[0] + combinedBands[1] + combinedBands[2]) / 3, 0, 1),
      cutoffHz, butterworthCascade: computeButterworthOcclusionCoeffs(cutoffHz, this.sampleRate)
    };
  }

  traceImpulseResponse(
    source: AcousticVec3, listener: AcousticVec3,
    options: { readonly rayCount?: number; readonly maxBounces?: number; readonly seed?: number } = {}
  ): AcousticImpulseResponseResult {
    const rayCount = options.rayCount ?? this.rayCount, maxBounces = options.maxBounces ?? this.maxBounces;
    if (!Number.isInteger(rayCount) || rayCount < 1) throw new RangeError("rayCount must be >= 1.");
    if (!Number.isInteger(maxBounces) || maxBounces < 1) throw new RangeError("maxBounces must be >= 1.");

    const directPath = this.traceDirectPath(source, listener);
    const earlyReflections: AcousticEarlyReflection[] = [];
    const earlyE: [number, number, number] = [0, 0, 0], lateE: [number, number, number] = [0, 0, 0];
    let segSum = 0, hits = 0, a0 = 0, a1 = 0, a2 = 0;
    let rng = ((options.seed ?? 1337) >>> 0) || 1;
    const rand = (): number => { rng ^= rng << 13; rng ^= rng >>> 17; rng ^= rng << 5; return ((rng >>> 0) % 1000000) / 1000000; };
    const radSq = this.listenerRadiusMeters * this.listenerRadiusMeters;

    for (let r = 0; r < rayCount; r++) {
      const z = 1 - (2 * (r + 0.5)) / rayCount, rad = Math.sqrt(Math.max(0, 1 - z * z)), phi = 2.3999632297286533 * r;
      let dir: [number, number, number] = [rad * Math.cos(phi), z, rad * Math.sin(phi)];
      let origin: [number, number, number] = [source[0], source[1], source[2]];
      let energy: [number, number, number] = [1 / rayCount, 1 / rayCount, 1 / rayCount];
      let totalDist = 0;

      for (let b = 0; b < maxBounces; b++) {
        const rem = this.maxDistanceMeters - totalDist;
        if (rem <= 0.01) break;
        const hit = this.nearestHit(origin, dir, rem);
        const segLen = hit ? hit.distanceMeters : rem;
        if (b > 0) {
          const proj = clamp(vecDot(vecSub(listener, origin), dir), 0, segLen);
          const dVec = vecSub(listener, vecAdd(origin, vecScale(dir, proj)));
          if (vecDot(dVec, dVec) <= radSq) {
            const d = totalDist + proj, delay = d / this.speedOfSound, inv = 1 / Math.max(1, d * d);
            const c3: AcousticBandTriplet = [
              energy[0] * Math.exp(-ACOUSTICS_AIR_ABSORPTION_PER_M[0] * d) * inv,
              energy[1] * Math.exp(-ACOUSTICS_AIR_ABSORPTION_PER_M[1] * d) * inv,
              energy[2] * Math.exp(-ACOUSTICS_AIR_ABSORPTION_PER_M[2] * d) * inv
            ];
            if (delay < this.earlySplitSeconds) {
              earlyE[0] += c3[0]; earlyE[1] += c3[1]; earlyE[2] += c3[2];
              earlyReflections.push({ delaySeconds: delay, distanceMeters: d, energyBands: c3, bounces: b });
            } else {
              lateE[0] += c3[0]; lateE[1] += c3[1]; lateE[2] += c3[2];
            }
          }
        }
        if (!hit) break;
        segSum += hit.distanceMeters; hits += 1; totalDist += hit.distanceMeters;
        a0 += hit.material.absorption[0]; a1 += hit.material.absorption[1]; a2 += hit.material.absorption[2];
        energy = [energy[0] * (1 - hit.material.absorption[0]), energy[1] * (1 - hit.material.absorption[1]), energy[2] * (1 - hit.material.absorption[2])];
        if (Math.max(energy[0], energy[1], energy[2]) < 1e-6) break;

        const spec = vecSub(dir, vecScale(hit.normal, 2 * vecDot(dir, hit.normal)));
        const az = 2 * Math.PI * rand(), u2 = rand(), sinT = Math.sqrt(Math.max(0, 1 - u2));
        const tan = vecNorm(vecCross(Math.abs(hit.normal[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], hit.normal));
        const diff = vecAdd(vecAdd(vecScale(tan, Math.cos(az) * sinT), vecScale(vecCross(hit.normal, tan), Math.sin(az) * sinT)), vecScale(hit.normal, Math.sqrt(u2)));
        const sc = hit.material.scattering;
        dir = vecNorm([spec[0] * (1 - sc) + diff[0] * sc, spec[1] * (1 - sc) + diff[1] * sc, spec[2] * (1 - sc) + diff[2] * sc]);
        origin = vecAdd(hit.point, vecScale(hit.normal, 0.002));
      }
    }
    earlyReflections.sort((x, y) => x.delaySeconds - y.delaySeconds);
    const mfp = hits > 0 ? segSum / hits : this.maxDistanceMeters;
    const estRt60: AcousticBandTriplet = hits > 0
      ? [0, 1, 2].map((i) => {
          const avg = clamp((i === 0 ? a0 : i === 1 ? a1 : a2) / hits, 0.01, 0.999);
          return (0.04025 * mfp) / Math.max(1e-5, -Math.log(1 - avg) + ACOUSTICS_AIR_ABSORPTION_PER_M[i]! * mfp);
        }) as [number, number, number]
      : [0.05, 0.05, 0.05];

    return {
      backend: "cpu", rayCount, maxBounces, directPath, earlyReflections,
      earlyEnergyBands: earlyE, lateEnergyBands: lateE,
      totalEnergyBands: [earlyE[0] + lateE[0], earlyE[1] + lateE[1], earlyE[2] + lateE[2]],
      estimatedRt60Bands: estRt60, meanFreePathMeters: mfp
    };
  }
}
