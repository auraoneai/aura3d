/**
 * Aura3D 6.4.1 — Canonical 52-Channel ARKit Face Rig, Adaptive One-Euro Filter,
 * Neutral Calibration, ARKit <-> VRM 1.0 <-> Oculus 15 Visemes Retargeting,
 * UE5 LiveLinkFace 61-Float Big-Endian Binary Protocol & VMC/OSC Parser.
 *
 * Inspired by MIT `raincrash/likeness`, `met4citizen/TalkingHead`,
 * and `nmfisher/blender_livelinkface`.
 * Pure, deterministic, zero-Three.js, zero-WASM, zero steady-frame GC.
 */

import type { Quat, Vec3 } from "./Keyframe.js";

/* ========================================================================= */
/* 1. Canonical ARKit-52, VRM 1.0 & Oculus 15 Viseme Schemas                 */
/* ========================================================================= */

/** Canonical 52 Apple ARKit blendshapes in exact UE5 LiveLinkFace `EARFaceBlendShape` order. */
export const ARKIT_52_BLENDSHAPES = [
  "eyeBlinkLeft", "eyeLookDownLeft", "eyeLookInLeft", "eyeLookOutLeft", "eyeLookUpLeft", "eyeSquintLeft", "eyeWideLeft",
  "eyeBlinkRight", "eyeLookDownRight", "eyeLookInRight", "eyeLookOutRight", "eyeLookUpRight", "eyeSquintRight", "eyeWideRight",
  "jawForward", "jawLeft", "jawRight", "jawOpen",
  "mouthClose", "mouthFunnel", "mouthPucker", "mouthLeft", "mouthRight",
  "mouthSmileLeft", "mouthSmileRight", "mouthFrownLeft", "mouthFrownRight",
  "mouthDimpleLeft", "mouthDimpleRight", "mouthStretchLeft", "mouthStretchRight",
  "mouthRollLower", "mouthRollUpper", "mouthShrugLower", "mouthShrugUpper",
  "mouthPressLeft", "mouthPressRight", "mouthLowerDownLeft", "mouthLowerDownRight",
  "mouthUpperUpLeft", "mouthUpperUpRight",
  "browDownLeft", "browDownRight", "browInnerUp", "browOuterUpLeft", "browOuterUpRight",
  "cheekPuff", "cheekSquintLeft", "cheekSquintRight",
  "noseSneerLeft", "noseSneerRight", "tongueOut"
] as const;

export type ArkitBlendshapeName = (typeof ARKIT_52_BLENDSHAPES)[number];
export const ARKIT_BLENDSHAPE_COUNT = 52;
/** 52 ARKit blendshapes + 3 head Euler + 3 left-eye Euler + 3 right-eye Euler. */
export const LIVELINK_BLEND_SHAPE_COUNT = 61;
const LIVELINK_UUID_BYTES = 37;
const LIVELINK_DEFAULT_UUID = "$00000000-0000-0000-0000-000000000000";

/** Canonical VRM 1.0 preset expressions (`VRMC_vrm.expressions.preset`). */
export const VRM_1_0_EXPRESSIONS = [
  "happy", "angry", "sad", "relaxed", "surprised", "neutral",
  "aa", "ih", "ou", "ee", "oh",
  "blink", "blinkLeft", "blinkRight",
  "lookUp", "lookDown", "lookLeft", "lookRight"
] as const;

export type Vrm1ExpressionName = (typeof VRM_1_0_EXPRESSIONS)[number];

/** Canonical Oculus OVR LipSync 15 visemes (`TalkingHead` / Ready Player Me standard). */
export const OCULUS_15_VISEMES = [
  "viseme_sil", "viseme_PP", "viseme_FF", "viseme_TH", "viseme_DD",
  "viseme_kk", "viseme_CH", "viseme_SS", "viseme_nn", "viseme_RR",
  "viseme_aa", "viseme_E", "viseme_I", "viseme_O", "viseme_U"
] as const;

export type OculusVisemeName = (typeof OCULUS_15_VISEMES)[number];
export type ArkitWeightRecipe = Readonly<Partial<Record<ArkitBlendshapeName, number>>>;

/** Mapping from ARKit-52 channels into VRM 1.0 preset expressions. */
export const ARKIT_TO_VRM_1_0_MAP: Readonly<Record<Vrm1ExpressionName, ArkitWeightRecipe>> = {
  happy: { mouthSmileLeft: 0.5, mouthSmileRight: 0.5 },
  angry: { browDownLeft: 0.5, browDownRight: 0.5 },
  sad: { browInnerUp: 0.5, mouthFrownLeft: 0.25, mouthFrownRight: 0.25 },
  relaxed: { mouthSmileLeft: 0.35, mouthSmileRight: 0.35, eyeSquintLeft: 0.15, eyeSquintRight: 0.15 },
  surprised: { browInnerUp: 0.4, eyeWideLeft: 0.3, eyeWideRight: 0.3 },
  neutral: {},
  aa: { jawOpen: 1.0 },
  ih: { jawOpen: 0.4, mouthSmileLeft: 0.3, mouthSmileRight: 0.3 },
  ou: { mouthPucker: 1.0 },
  ee: { mouthStretchLeft: 0.5, mouthStretchRight: 0.5 },
  oh: { mouthFunnel: 0.65, jawOpen: 0.35 },
  blink: { eyeBlinkLeft: 0.5, eyeBlinkRight: 0.5 },
  blinkLeft: { eyeBlinkLeft: 1.0 },
  blinkRight: { eyeBlinkRight: 1.0 },
  lookUp: { eyeLookUpLeft: 0.5, eyeLookUpRight: 0.5 },
  lookDown: { eyeLookDownLeft: 0.5, eyeLookDownRight: 0.5 },
  lookLeft: { eyeLookOutLeft: 0.5, eyeLookInRight: 0.5 },
  lookRight: { eyeLookInLeft: 0.5, eyeLookOutRight: 0.5 }
};

/** Mapping from VRM 1.0 preset expressions into ARKit-52 blendshape targets. */
export const VRM_1_0_TO_ARKIT_MAP: Readonly<Record<Vrm1ExpressionName, ArkitWeightRecipe>> = {
  happy: { mouthSmileLeft: 1.0, mouthSmileRight: 1.0, cheekSquintLeft: 0.4, cheekSquintRight: 0.4 },
  angry: { browDownLeft: 1.0, browDownRight: 1.0, noseSneerLeft: 0.35, noseSneerRight: 0.35 },
  sad: { browInnerUp: 0.8, mouthFrownLeft: 0.7, mouthFrownRight: 0.7 },
  relaxed: { mouthSmileLeft: 0.45, mouthSmileRight: 0.45, eyeSquintLeft: 0.25, eyeSquintRight: 0.25 },
  surprised: { browInnerUp: 0.85, browOuterUpLeft: 0.7, browOuterUpRight: 0.7, eyeWideLeft: 0.8, eyeWideRight: 0.8, jawOpen: 0.35 },
  neutral: {},
  aa: { jawOpen: 0.75, mouthLowerDownLeft: 0.25, mouthLowerDownRight: 0.25 },
  ih: { jawOpen: 0.3, mouthSmileLeft: 0.45, mouthSmileRight: 0.45, mouthStretchLeft: 0.3, mouthStretchRight: 0.3 },
  ou: { mouthPucker: 0.85, mouthFunnel: 0.3, jawOpen: 0.2 },
  ee: { mouthStretchLeft: 0.75, mouthStretchRight: 0.75, mouthUpperUpLeft: 0.25, mouthUpperUpRight: 0.25 },
  oh: { mouthFunnel: 0.75, mouthPucker: 0.3, jawOpen: 0.45 },
  blink: { eyeBlinkLeft: 1.0, eyeBlinkRight: 1.0 },
  blinkLeft: { eyeBlinkLeft: 1.0 },
  blinkRight: { eyeBlinkRight: 1.0 },
  lookUp: { eyeLookUpLeft: 1.0, eyeLookUpRight: 1.0 },
  lookDown: { eyeLookDownLeft: 1.0, eyeLookDownRight: 1.0 },
  lookLeft: { eyeLookOutLeft: 1.0, eyeLookInRight: 1.0 },
  lookRight: { eyeLookInLeft: 1.0, eyeLookOutRight: 1.0 }
};

/** Mapping from ARKit-52 channels into Oculus 15 visemes. */
export const ARKIT_TO_OCULUS_VISEME_MAP: Readonly<Record<OculusVisemeName, ArkitWeightRecipe>> = {
  viseme_sil: {},
  viseme_PP: { mouthClose: 0.5, mouthPressLeft: 0.25, mouthPressRight: 0.25 },
  viseme_FF: { mouthRollLower: 0.6, mouthUpperUpLeft: 0.2, mouthUpperUpRight: 0.2 },
  viseme_TH: { tongueOut: 0.65, jawOpen: 0.35 },
  viseme_DD: { jawOpen: 0.35, mouthUpperUpLeft: 0.3, mouthUpperUpRight: 0.3 },
  viseme_kk: { jawOpen: 0.45, mouthStretchLeft: 0.2, mouthStretchRight: 0.2 },
  viseme_CH: { mouthFunnel: 0.55, mouthShrugUpper: 0.3, jawOpen: 0.15 },
  viseme_SS: { mouthStretchLeft: 0.4, mouthStretchRight: 0.4, mouthLowerDownLeft: 0.15, mouthLowerDownRight: 0.15 },
  viseme_nn: { jawOpen: 0.25, mouthClose: 0.35, mouthSmileLeft: 0.15, mouthSmileRight: 0.15 },
  viseme_RR: { mouthFunnel: 0.45, mouthPucker: 0.35, jawOpen: 0.2 },
  viseme_aa: { jawOpen: 0.85, mouthLowerDownLeft: 0.15, mouthLowerDownRight: 0.15 },
  viseme_E: { jawOpen: 0.35, mouthStretchLeft: 0.35, mouthStretchRight: 0.35 },
  viseme_I: { mouthSmileLeft: 0.45, mouthSmileRight: 0.45, jawOpen: 0.15 },
  viseme_O: { mouthFunnel: 0.65, jawOpen: 0.35 },
  viseme_U: { mouthPucker: 0.85, mouthFunnel: 0.15 }
};

/** Mapping from Oculus 15 visemes into ARKit-52 blendshape targets (TalkingHead standard). */
export const OCULUS_VISEME_TO_ARKIT_MAP: Readonly<Record<OculusVisemeName, ArkitWeightRecipe>> = {
  viseme_sil: {},
  viseme_PP: { mouthClose: 0.85, mouthPressLeft: 0.7, mouthPressRight: 0.7, mouthRollLower: 0.35, mouthRollUpper: 0.35 },
  viseme_FF: { mouthRollLower: 0.7, mouthUpperUpLeft: 0.35, mouthUpperUpRight: 0.35, jawOpen: 0.08 },
  viseme_TH: { tongueOut: 0.45, jawOpen: 0.2, mouthLowerDownLeft: 0.2, mouthLowerDownRight: 0.2 },
  viseme_DD: { jawOpen: 0.28, mouthUpperUpLeft: 0.25, mouthUpperUpRight: 0.25, mouthLowerDownLeft: 0.2, mouthLowerDownRight: 0.2 },
  viseme_kk: { jawOpen: 0.38, mouthStretchLeft: 0.2, mouthStretchRight: 0.2 },
  viseme_CH: { mouthFunnel: 0.55, mouthShrugUpper: 0.35, jawOpen: 0.2 },
  viseme_SS: { mouthStretchLeft: 0.45, mouthStretchRight: 0.45, mouthLowerDownLeft: 0.25, mouthLowerDownRight: 0.25, jawOpen: 0.12 },
  viseme_nn: { jawOpen: 0.2, mouthClose: 0.25, mouthPressLeft: 0.2, mouthPressRight: 0.2 },
  viseme_RR: { mouthFunnel: 0.45, mouthPucker: 0.4, jawOpen: 0.22 },
  viseme_aa: { jawOpen: 0.7, mouthLowerDownLeft: 0.3, mouthLowerDownRight: 0.3 },
  viseme_E: { jawOpen: 0.35, mouthStretchLeft: 0.5, mouthStretchRight: 0.5, mouthSmileLeft: 0.25, mouthSmileRight: 0.25 },
  viseme_I: { jawOpen: 0.18, mouthSmileLeft: 0.55, mouthSmileRight: 0.55, mouthStretchLeft: 0.35, mouthStretchRight: 0.35 },
  viseme_O: { mouthFunnel: 0.75, mouthPucker: 0.35, jawOpen: 0.48 },
  viseme_U: { mouthPucker: 0.85, mouthFunnel: 0.3, jawOpen: 0.18 }
};

let cachedArkitLookup: Map<string, number> | null = null;
let cachedVrmLookup: Map<string, Vrm1ExpressionName> | null = null;
let cachedOculusLookup: Map<string, OculusVisemeName> | null = null;
let cachedUtf8Encoder: TextEncoder | null = null;
let cachedUtf8Decoder: TextDecoder | null = null;

function getArkitLookup(): Map<string, number> {
  if (!cachedArkitLookup) {
    cachedArkitLookup = new Map<string, number>();
    for (let i = 0; i < ARKIT_52_BLENDSHAPES.length; i += 1) cachedArkitLookup.set(ARKIT_52_BLENDSHAPES[i].toLowerCase(), i);
  }
  return cachedArkitLookup;
}

function getVrmLookup(): Map<string, Vrm1ExpressionName> {
  if (!cachedVrmLookup) {
    cachedVrmLookup = new Map<string, Vrm1ExpressionName>();
    for (const n of VRM_1_0_EXPRESSIONS) cachedVrmLookup.set(n.toLowerCase(), n);
    cachedVrmLookup.set("joy", "happy"); cachedVrmLookup.set("fun", "relaxed"); cachedVrmLookup.set("sorrow", "sad");
    cachedVrmLookup.set("a", "aa"); cachedVrmLookup.set("i", "ih"); cachedVrmLookup.set("u", "ou");
    cachedVrmLookup.set("e", "ee"); cachedVrmLookup.set("o", "oh");
    cachedVrmLookup.set("blink_l", "blinkLeft"); cachedVrmLookup.set("blink_r", "blinkRight");
  }
  return cachedVrmLookup;
}

function getOculusLookup(): Map<string, OculusVisemeName> {
  if (!cachedOculusLookup) {
    cachedOculusLookup = new Map<string, OculusVisemeName>();
    for (const n of OCULUS_15_VISEMES) cachedOculusLookup.set(n.toLowerCase(), n);
  }
  return cachedOculusLookup;
}

function getUtf8Encoder(): TextEncoder { return (cachedUtf8Encoder ??= new TextEncoder()); }
function getUtf8Decoder(): TextDecoder { return (cachedUtf8Decoder ??= new TextDecoder("utf-8", { fatal: false })); }
function clamp01(v: number): number { return v <= 0 ? 0 : v >= 1 ? 1 : v; }

/** Resolve canonical or case/underscore-variant ARKit blendshape name to index `0..51` (or `-1`). */
export function resolveArkitChannelIndex(name: string): number {
  if (typeof name !== "string" || name.length === 0) return -1;
  const trimmed = name.trim();
  const lower = trimmed.toLowerCase().replace(/[^a-z0-9]/g, "");
  const key = /[_-]l$/i.test(trimmed) ? `${lower.slice(0, -1)}left` : /[_-]r$/i.test(trimmed) ? `${lower.slice(0, -1)}right` : lower;
  const idx = getArkitLookup().get(key);
  return idx === undefined ? -1 : idx;
}

function evalRecipe(weights: ArrayLike<number>, recipe: ArkitWeightRecipe): number {
  const lookup = getArkitLookup();
  let acc = 0;
  for (const key in recipe) {
    const w = recipe[key as ArkitBlendshapeName];
    if (w === undefined) continue;
    const idx = lookup.get(key.toLowerCase());
    if (idx !== undefined) acc += weights[idx] * w;
  }
  return clamp01(acc);
}

function accumulateRecipe(out: Float32Array, recipe: ArkitWeightRecipe, strength: number, additive: boolean): void {
  const lookup = getArkitLookup();
  for (const key in recipe) {
    const factor = recipe[key as ArkitBlendshapeName];
    if (factor === undefined) continue;
    const idx = lookup.get(key.toLowerCase());
    if (idx !== undefined) out[idx] = clamp01(additive ? out[idx] + strength * factor : strength * factor);
  }
}

/** Retarget 52 ARKit blendshape weights into VRM 1.0 preset expressions. */
export function mapArkitToVrm(arkitWeights: ArrayLike<number>, out?: Record<Vrm1ExpressionName, number>): Record<Vrm1ExpressionName, number> {
  if (!arkitWeights || arkitWeights.length < ARKIT_BLENDSHAPE_COUNT) {
    throw new RangeError(`mapArkitToVrm: requires >= ${ARKIT_BLENDSHAPE_COUNT} weights.`);
  }
  const dst = (out ?? {}) as Record<Vrm1ExpressionName, number>;
  let maxExpr = 0;
  for (let i = 0; i < VRM_1_0_EXPRESSIONS.length; i += 1) {
    const name = VRM_1_0_EXPRESSIONS[i];
    if (name === "neutral") continue;
    const val = evalRecipe(arkitWeights, ARKIT_TO_VRM_1_0_MAP[name]);
    dst[name] = val;
    if (i < 5 && val > maxExpr) maxExpr = val;
  }
  dst.neutral = clamp01(1 - maxExpr);
  return dst;
}

/** Retarget VRM 1.0 preset expressions into a 52-float ARKit blendshape array. */
export function mapVrmToArkit(
  vrmWeights: Readonly<Partial<Record<Vrm1ExpressionName, number>>>,
  out = new Float32Array(ARKIT_BLENDSHAPE_COUNT)
): Float32Array {
  if (out.length < ARKIT_BLENDSHAPE_COUNT) throw new RangeError(`mapVrmToArkit: out requires length >= ${ARKIT_BLENDSHAPE_COUNT}.`);
  out.fill(0, 0, ARKIT_BLENDSHAPE_COUNT);
  for (const key in vrmWeights) {
    const s = vrmWeights[key as Vrm1ExpressionName];
    const recipe = VRM_1_0_TO_ARKIT_MAP[key as Vrm1ExpressionName];
    if (s !== undefined && s > 0 && recipe) accumulateRecipe(out, recipe, s, true);
  }
  return out;
}

/** Retarget 52 ARKit blendshape weights into Oculus 15 visemes. */
export function mapArkitToOculusVisemes(
  arkitWeights: ArrayLike<number>,
  out?: Record<OculusVisemeName, number>
): Record<OculusVisemeName, number> {
  if (!arkitWeights || arkitWeights.length < ARKIT_BLENDSHAPE_COUNT) {
    throw new RangeError(`mapArkitToOculusVisemes: requires >= ${ARKIT_BLENDSHAPE_COUNT} weights.`);
  }
  const dst = (out ?? {}) as Record<OculusVisemeName, number>;
  let maxActive = 0;
  for (let i = 1; i < OCULUS_15_VISEMES.length; i += 1) {
    const name = OCULUS_15_VISEMES[i];
    const val = evalRecipe(arkitWeights, ARKIT_TO_OCULUS_VISEME_MAP[name]);
    dst[name] = val;
    if (val > maxActive) maxActive = val;
  }
  dst.viseme_sil = clamp01(1 - maxActive);
  return dst;
}

/** Retarget Oculus 15 visemes into a 52-float ARKit blendshape array. */
export function mapOculusVisemesToArkit(
  visemeWeights: Readonly<Partial<Record<OculusVisemeName, number>>>,
  out = new Float32Array(ARKIT_BLENDSHAPE_COUNT)
): Float32Array {
  if (out.length < ARKIT_BLENDSHAPE_COUNT) throw new RangeError(`mapOculusVisemesToArkit: out requires length >= ${ARKIT_BLENDSHAPE_COUNT}.`);
  out.fill(0, 0, ARKIT_BLENDSHAPE_COUNT);
  for (const key in visemeWeights) {
    const s = visemeWeights[key as OculusVisemeName];
    const recipe = OCULUS_VISEME_TO_ARKIT_MAP[key as OculusVisemeName];
    if (s !== undefined && s > 0 && recipe) accumulateRecipe(out, recipe, s, true);
  }
  return out;
}

/* ========================================================================= */
/* 2. Adaptive One-Euro Filter (Casiez, Roussel & Vogel, CHI 2012)           */
/* ========================================================================= */

export interface OneEuroFilterOptions {
  readonly minCutoff?: number;
  readonly beta?: number;
  readonly dCutoff?: number;
}

function oneEuroAlpha(cutoffHz: number, dt: number): number {
  const tau = 1 / (2 * Math.PI * cutoffHz);
  return dt / (dt + tau);
}

function validateOneEuroParams(minCutoff: number, beta: number, dCutoff: number): void {
  if (!Number.isFinite(minCutoff) || minCutoff <= 0) throw new RangeError("OneEuroFilter: minCutoff must be finite and positive.");
  if (!Number.isFinite(beta) || beta < 0) throw new RangeError("OneEuroFilter: beta must be finite and non-negative.");
  if (!Number.isFinite(dCutoff) || dCutoff <= 0) throw new RangeError("OneEuroFilter: dCutoff must be finite and positive.");
}

/** Adaptive One-Euro low-pass filter smoothing stationary jitter while preserving crisp blinks/plosives. */
export class OneEuroFilter {
  minCutoff: number;
  beta: number;
  dCutoff: number;
  private xPrev = 0;
  private dxPrev = 0;
  private initialized = false;

  constructor(options: OneEuroFilterOptions = {}) {
    const mc = options.minCutoff ?? 1.0, b = options.beta ?? 0.45, dc = options.dCutoff ?? 1.0;
    validateOneEuroParams(mc, b, dc);
    this.minCutoff = mc; this.beta = b; this.dCutoff = dc;
  }

  setParams(options: OneEuroFilterOptions): void {
    const mc = options.minCutoff ?? this.minCutoff, b = options.beta ?? this.beta, dc = options.dCutoff ?? this.dCutoff;
    validateOneEuroParams(mc, b, dc);
    this.minCutoff = mc; this.beta = b; this.dCutoff = dc;
  }

  filter(value: number, dt: number): number {
    if (!Number.isFinite(value)) throw new RangeError("OneEuroFilter.filter: value must be finite.");
    if (!Number.isFinite(dt) || dt <= 0) throw new RangeError("OneEuroFilter.filter: dt must be finite and positive.");
    if (!this.initialized) { this.xPrev = value; this.dxPrev = 0; this.initialized = true; return value; }
    const dx = (value - this.xPrev) / dt;
    const dxHat = this.dxPrev + oneEuroAlpha(this.dCutoff, dt) * (dx - this.dxPrev);
    const xHat = this.xPrev + oneEuroAlpha(this.minCutoff + this.beta * Math.abs(dxHat), dt) * (value - this.xPrev);
    this.xPrev = xHat; this.dxPrev = dxHat;
    return xHat;
  }

  reset(): void { this.xPrev = 0; this.dxPrev = 0; this.initialized = false; }
}

/* ========================================================================= */
/* 3. UE5 LiveLinkFace 61-Float Big-Endian Binary Packet Codec               */
/* ========================================================================= */

export interface LiveLinkFaceTimecode {
  readonly frameNumber: number;
  readonly subFrame: number;
  readonly fpsNumerator: number;
  readonly fpsDenominator: number;
}

export interface LiveLinkFacePacket {
  readonly version: number;
  readonly uuid: string;
  readonly subjectName: string;
  readonly timecode: LiveLinkFaceTimecode;
  readonly blendShapes: Float32Array;
  readonly rawValues: Float32Array;
  readonly headEuler: readonly [number, number, number];
  readonly headRotation: Quat;
  readonly leftEyeGaze: readonly [number, number, number];
  readonly rightEyeGaze: readonly [number, number, number];
}

export interface LiveLinkFaceEncodeInput {
  readonly version?: number;
  readonly uuid?: string;
  readonly subjectName?: string;
  readonly timecode?: Partial<LiveLinkFaceTimecode>;
  readonly blendShapes?: ArrayLike<number>;
  readonly rawValues?: ArrayLike<number>;
  readonly headEuler?: Vec3;
  readonly leftEyeGaze?: Vec3;
  readonly rightEyeGaze?: Vec3;
  readonly format?: "framed" | "raw";
}

/** Convert intrinsic YXZ `[yaw, pitch, roll]` radians into unit quaternion `[x, y, z, w]`. */
export function eulerYawPitchRollToQuat(yaw: number, pitch: number, roll: number): Quat {
  const cy = Math.cos(yaw * 0.5), sy = Math.sin(yaw * 0.5);
  const cp = Math.cos(pitch * 0.5), sp = Math.sin(pitch * 0.5);
  const cr = Math.cos(roll * 0.5), sr = Math.sin(roll * 0.5);
  return [
    cy * sp * cr + sy * cp * sr,
    sy * cp * cr - cy * sp * sr,
    cy * cp * sr - sy * sp * cr,
    cy * cp * cr + sy * sp * sr
  ];
}

/** Encode a UE5 LiveLinkFace 61-float big-endian binary UDP/WS packet (`framed` or 244B `raw`). */
export function encodeLiveLinkFacePacket(input: LiveLinkFaceEncodeInput): Uint8Array {
  const values = new Float32Array(LIVELINK_BLEND_SHAPE_COUNT);
  if (input.rawValues) {
    if (input.rawValues.length !== LIVELINK_BLEND_SHAPE_COUNT) {
      throw new RangeError(`encodeLiveLinkFacePacket: rawValues requires length ${LIVELINK_BLEND_SHAPE_COUNT}.`);
    }
    for (let i = 0; i < LIVELINK_BLEND_SHAPE_COUNT; i += 1) {
      if (!Number.isFinite(input.rawValues[i])) throw new RangeError(`encodeLiveLinkFacePacket: non-finite rawValues[${i}].`);
      values[i] = input.rawValues[i];
    }
  } else {
    if (input.blendShapes) {
      if (input.blendShapes.length < ARKIT_BLENDSHAPE_COUNT) {
        throw new RangeError(`encodeLiveLinkFacePacket: blendShapes requires >= ${ARKIT_BLENDSHAPE_COUNT} floats.`);
      }
      for (let i = 0; i < ARKIT_BLENDSHAPE_COUNT; i += 1) {
        if (!Number.isFinite(input.blendShapes[i])) throw new RangeError(`encodeLiveLinkFacePacket: non-finite blendShapes[${i}].`);
        values[i] = input.blendShapes[i];
      }
    }
    if (input.headEuler) { values[52] = input.headEuler[0]; values[53] = input.headEuler[1]; values[54] = input.headEuler[2]; }
    if (input.leftEyeGaze) { values[55] = input.leftEyeGaze[0]; values[56] = input.leftEyeGaze[1]; values[57] = input.leftEyeGaze[2]; }
    if (input.rightEyeGaze) { values[58] = input.rightEyeGaze[0]; values[59] = input.rightEyeGaze[1]; values[60] = input.rightEyeGaze[2]; }
  }

  if (input.format === "raw") {
    const rawBuf = new Uint8Array(LIVELINK_BLEND_SHAPE_COUNT * 4);
    const v = new DataView(rawBuf.buffer);
    for (let i = 0; i < LIVELINK_BLEND_SHAPE_COUNT; i += 1) v.setFloat32(i * 4, values[i], false);
    return rawBuf;
  }

  const version = input.version ?? 6;
  if (!Number.isInteger(version) || version < 0 || version > 255) {
    throw new RangeError("encodeLiveLinkFacePacket: version must be in [0, 255].");
  }
  const uuidBytes = getUtf8Encoder().encode(input.uuid ?? LIVELINK_DEFAULT_UUID);
  if (uuidBytes.length > LIVELINK_UUID_BYTES) throw new RangeError(`encodeLiveLinkFacePacket: uuid exceeds ${LIVELINK_UUID_BYTES} bytes.`);
  const nameBytes = getUtf8Encoder().encode(input.subjectName ?? "AuraFace");
  const tc = input.timecode;
  const bytes = new Uint8Array(1 + LIVELINK_UUID_BYTES + 4 + nameBytes.length + 16 + 1 + LIVELINK_BLEND_SHAPE_COUNT * 4);
  const view = new DataView(bytes.buffer);
  let off = 0;
  view.setUint8(off, version); off += 1;
  bytes.set(uuidBytes, off); off += LIVELINK_UUID_BYTES;
  view.setUint32(off, nameBytes.length, false); off += 4;
  bytes.set(nameBytes, off); off += nameBytes.length;
  view.setInt32(off, tc?.frameNumber ?? 0, false);
  view.setFloat32(off + 4, tc?.subFrame ?? 0, false);
  view.setInt32(off + 8, tc?.fpsNumerator ?? 60, false);
  view.setInt32(off + 12, tc?.fpsDenominator ?? 1, false);
  off += 16;
  view.setUint8(off, LIVELINK_BLEND_SHAPE_COUNT); off += 1;
  for (let i = 0; i < LIVELINK_BLEND_SHAPE_COUNT; i += 1) view.setFloat32(off + i * 4, values[i], false);
  return bytes;
}

/** Decode a UE5 LiveLinkFace 61-float big-endian binary packet (framed or raw 244-byte payload). */
export function decodeLiveLinkFacePacket(data: Uint8Array | ArrayBuffer, outValues?: Float32Array): LiveLinkFacePacket {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const payloadBytes = LIVELINK_BLEND_SHAPE_COUNT * 4;
  if (bytes.byteLength < payloadBytes) {
    throw new RangeError(`decodeLiveLinkFacePacket: packet too short (${bytes.byteLength}B < ${payloadBytes}B).`);
  }
  const rawValues = outValues ?? new Float32Array(LIVELINK_BLEND_SHAPE_COUNT);
  if (rawValues.length < LIVELINK_BLEND_SHAPE_COUNT) {
    throw new RangeError(`decodeLiveLinkFacePacket: outValues requires length >= ${LIVELINK_BLEND_SHAPE_COUNT}.`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (bytes.byteLength === payloadBytes) {
    for (let i = 0; i < LIVELINK_BLEND_SHAPE_COUNT; i += 1) {
      const val = view.getFloat32(i * 4, false);
      if (!Number.isFinite(val)) throw new RangeError(`decodeLiveLinkFacePacket: non-finite float at ${i}.`);
      rawValues[i] = val;
    }
    return buildLiveLinkResult(6, LIVELINK_DEFAULT_UUID, "", { frameNumber: 0, subFrame: 0, fpsNumerator: 60, fpsDenominator: 1 }, rawValues);
  }

  const minFramed = 1 + LIVELINK_UUID_BYTES + 4 + 16 + 1 + payloadBytes;
  if (bytes.byteLength < minFramed) {
    throw new RangeError(`decodeLiveLinkFacePacket: malformed framed packet (${bytes.byteLength}B < ${minFramed}B).`);
  }
  let off = 0;
  const version = view.getUint8(off); off += 1;
  const uuid = getUtf8Decoder().decode(bytes.subarray(off, off + LIVELINK_UUID_BYTES)).replace(/\0+$/, "");
  off += LIVELINK_UUID_BYTES;
  const nameLen = view.getUint32(off, false); off += 4;
  if (off + nameLen + 16 + 1 + payloadBytes > bytes.byteLength) {
    throw new RangeError(`decodeLiveLinkFacePacket: truncated packet for subjectName length ${nameLen}.`);
  }
  const subjectName = getUtf8Decoder().decode(bytes.subarray(off, off + nameLen));
  off += nameLen;
  const timecode: LiveLinkFaceTimecode = {
    frameNumber: view.getInt32(off, false),
    subFrame: view.getFloat32(off + 4, false),
    fpsNumerator: view.getInt32(off + 8, false),
    fpsDenominator: view.getInt32(off + 12, false)
  };
  off += 16;
  const count = view.getUint8(off); off += 1;
  if (count !== LIVELINK_BLEND_SHAPE_COUNT) {
    throw new RangeError(`decodeLiveLinkFacePacket: expected ${LIVELINK_BLEND_SHAPE_COUNT} blendshape floats, got ${count}.`);
  }
  for (let i = 0; i < LIVELINK_BLEND_SHAPE_COUNT; i += 1) {
    const val = view.getFloat32(off + i * 4, false);
    if (!Number.isFinite(val)) throw new RangeError(`decodeLiveLinkFacePacket: non-finite float at ${i}.`);
    rawValues[i] = val;
  }
  return buildLiveLinkResult(version, uuid, subjectName, timecode, rawValues);
}

function buildLiveLinkResult(
  version: number, uuid: string, subjectName: string, timecode: LiveLinkFaceTimecode, rawValues: Float32Array
): LiveLinkFacePacket {
  const headEuler: readonly [number, number, number] = [rawValues[52], rawValues[53], rawValues[54]];
  return {
    version, uuid, subjectName, timecode, rawValues,
    blendShapes: rawValues.subarray(0, ARKIT_BLENDSHAPE_COUNT),
    headEuler,
    headRotation: eulerYawPitchRollToQuat(headEuler[0], headEuler[1], headEuler[2]),
    leftEyeGaze: [rawValues[55], rawValues[56], rawValues[57]],
    rightEyeGaze: [rawValues[58], rawValues[59], rawValues[60]]
  };
}

/* ========================================================================= */
/* 4. VMC / OSC `/VMC/Ext/Blend/Val` Parser & Encoder                        */
/* ========================================================================= */

export interface VmcBlendValue {
  readonly address: "/VMC/Ext/Blend/Val";
  readonly name: string;
  readonly value: number;
  readonly arkitIndex: number;
  readonly vrmExpression: Vrm1ExpressionName | null;
  readonly oculusViseme: OculusVisemeName | null;
}

export interface VmcBlendParseResult {
  readonly values: readonly VmcBlendValue[];
  readonly apply: boolean;
}

function pad4(n: number): number { return (n + 4) & ~3; }

function writeOscString(str: string): Uint8Array {
  const raw = getUtf8Encoder().encode(str);
  const out = new Uint8Array(pad4(raw.length));
  out.set(raw, 0);
  return out;
}

function readOscString(bytes: Uint8Array, offset: number): { value: string; nextOffset: number } {
  let end = offset;
  while (end < bytes.length && bytes[end] !== 0) end += 1;
  if (end >= bytes.length) throw new RangeError("parseVmcBlendMessage: unterminated OSC string.");
  const nextOffset = offset + pad4(end - offset);
  if (nextOffset > bytes.length) throw new RangeError("parseVmcBlendMessage: truncated OSC padding.");
  return { value: getUtf8Decoder().decode(bytes.subarray(offset, end)), nextOffset };
}

/** Encode a binary OSC 1.0 `/VMC/Ext/Blend/Val` message (`(string name, float32 value)`). */
export function encodeVmcBlendMessage(name: string, value: number): Uint8Array {
  if (typeof name !== "string" || name.length === 0) throw new RangeError("encodeVmcBlendMessage: name must be non-empty.");
  if (!Number.isFinite(value)) throw new RangeError("encodeVmcBlendMessage: value must be finite.");
  const addr = writeOscString("/VMC/Ext/Blend/Val"), tags = writeOscString(",sf"), argName = writeOscString(name);
  const out = new Uint8Array(addr.length + tags.length + argName.length + 4);
  out.set(addr, 0); out.set(tags, addr.length); out.set(argName, addr.length + tags.length);
  new DataView(out.buffer).setFloat32(addr.length + tags.length + argName.length, value, false);
  return out;
}

/** Encode an OSC 1.0 `#bundle` of `/VMC/Ext/Blend/Val` messages with optional `/VMC/Ext/Blend/Apply`. */
export function encodeVmcBlendBundle(
  entries: ReadonlyArray<{ readonly name: string; readonly value: number }>,
  includeApply = true
): Uint8Array {
  const packets: Uint8Array[] = entries.map((e) => encodeVmcBlendMessage(e.name, e.value));
  if (includeApply) {
    const addr = writeOscString("/VMC/Ext/Blend/Apply"), tags = writeOscString(",");
    const applyPkt = new Uint8Array(addr.length + tags.length);
    applyPkt.set(addr, 0); applyPkt.set(tags, addr.length);
    packets.push(applyPkt);
  }
  let total = 16;
  for (const p of packets) total += 4 + p.length;
  const out = new Uint8Array(total);
  out.set(getUtf8Encoder().encode("#bundle\0"), 0);
  const view = new DataView(out.buffer);
  let off = 16;
  for (const p of packets) { view.setInt32(off, p.length, false); off += 4; out.set(p, off); off += p.length; }
  return out;
}

function resolveVmcBlendValue(name: string, value: number): VmcBlendValue {
  if (!Number.isFinite(value)) throw new RangeError("parseVmcBlendMessage: value must be finite.");
  const lower = name.trim().toLowerCase();
  return {
    address: "/VMC/Ext/Blend/Val", name, value,
    arkitIndex: resolveArkitChannelIndex(name),
    vrmExpression: getVrmLookup().get(lower) ?? null,
    oculusViseme: getOculusLookup().get(lower) ?? null
  };
}

/** Parse binary OSC 1.0 packets, OSC `#bundle`s, or text lines for `/VMC/Ext/Blend/Val` & `/Apply`. */
export function parseVmcBlendMessage(input: Uint8Array | ArrayBuffer | string): VmcBlendParseResult {
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (trimmed === "/VMC/Ext/Blend/Apply") return { values: [], apply: true };
    const parts = trimmed.split(/\s+/);
    if (parts.length !== 3 || parts[0] !== "/VMC/Ext/Blend/Val") {
      throw new RangeError(`parseVmcBlendMessage: invalid VMC text message "${trimmed}".`);
    }
    const val = Number(parts[2]);
    if (!Number.isFinite(val)) throw new RangeError(`parseVmcBlendMessage: invalid numeric weight "${parts[2]}".`);
    return { values: [resolveVmcBlendValue(parts[1], val)], apply: false };
  }

  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < 8) throw new RangeError("parseVmcBlendMessage: OSC packet too short.");
  const values: VmcBlendValue[] = [];
  let apply = false;

  const parsePacket = (pkt: Uint8Array): void => {
    const addr = readOscString(pkt, 0);
    if (addr.value === "#bundle") {
      if (pkt.byteLength < 16) throw new RangeError("parseVmcBlendMessage: truncated OSC #bundle.");
      const view = new DataView(pkt.buffer, pkt.byteOffset, pkt.byteLength);
      let off = 16;
      while (off < pkt.byteLength) {
        if (off + 4 > pkt.byteLength) throw new RangeError("parseVmcBlendMessage: truncated bundle size.");
        const size = view.getInt32(off, false); off += 4;
        if (size <= 0 || off + size > pkt.byteLength) throw new RangeError(`parseVmcBlendMessage: invalid bundle element size ${size}.`);
        parsePacket(pkt.subarray(off, off + size));
        off += size;
      }
      return;
    }
    if (addr.value === "/VMC/Ext/Blend/Apply") { apply = true; return; }
    if (addr.value !== "/VMC/Ext/Blend/Val") throw new RangeError(`parseVmcBlendMessage: unsupported OSC address "${addr.value}".`);
    const tags = readOscString(pkt, addr.nextOffset);
    if (!tags.value.startsWith(",s") || tags.value.length < 3) {
      throw new RangeError(`parseVmcBlendMessage: expected ",sf" or ",si", got "${tags.value}".`);
    }
    const nameArg = readOscString(pkt, tags.nextOffset);
    if (nameArg.nextOffset + 4 > pkt.byteLength) throw new RangeError("parseVmcBlendMessage: truncated numeric argument.");
    const view = new DataView(pkt.buffer, pkt.byteOffset, pkt.byteLength);
    const tc = tags.value[2];
    const weight = tc === "f" ? view.getFloat32(nameArg.nextOffset, false)
      : tc === "i" ? view.getInt32(nameArg.nextOffset, false)
      : (() => { throw new RangeError(`parseVmcBlendMessage: unsupported type tag "${tc}".`); })();
    values.push(resolveVmcBlendValue(nameArg.value, weight));
  };

  parsePacket(bytes);
  return { values, apply };
}

/* ========================================================================= */
/* 5. Zero-GC 52-Channel ArkitFaceRigController                              */
/* ========================================================================= */

export interface ArkitFaceRigOptions {
  readonly smoothing?: boolean;
  readonly minCutoff?: number;
  readonly beta?: number;
  readonly dCutoff?: number;
  readonly channelFilterOverrides?: Readonly<Partial<Record<ArkitBlendshapeName, OneEuroFilterOptions>>>;
  readonly clampWeights?: boolean;
}

export interface ArkitMorphTargetBinding {
  readonly arkitIndex: number;
  readonly morphIndex: number;
  readonly scale?: number;
}

/** Zero-GC 52-channel ARKit facial rig controller with SoA One-Euro filter, calibration & protocol ingest. */
export class ArkitFaceRigController {
  readonly weights = new Float32Array(ARKIT_BLENDSHAPE_COUNT);
  readonly rawWeights = new Float32Array(ARKIT_BLENDSHAPE_COUNT);
  readonly neutralBaseline = new Float32Array(ARKIT_BLENDSHAPE_COUNT);
  readonly headRotation = new Float32Array([0, 0, 0, 1]);
  readonly leftEyeGaze = new Float32Array(3);
  readonly rightEyeGaze = new Float32Array(3);
  smoothing: boolean;
  readonly clampWeights: boolean;

  private readonly minCutoffs = new Float32Array(ARKIT_BLENDSHAPE_COUNT);
  private readonly betas = new Float32Array(ARKIT_BLENDSHAPE_COUNT);
  private readonly dCutoffs = new Float32Array(ARKIT_BLENDSHAPE_COUNT);
  private readonly prevFiltered = new Float32Array(ARKIT_BLENDSHAPE_COUNT);
  private readonly prevDeriv = new Float32Array(ARKIT_BLENDSHAPE_COUNT);
  private readonly channelInit = new Uint8Array(ARKIT_BLENDSHAPE_COUNT);
  private readonly liveLinkScratch = new Float32Array(LIVELINK_BLEND_SHAPE_COUNT);
  private readonly retargetScratch = new Float32Array(ARKIT_BLENDSHAPE_COUNT);
  private readonly calibAccum = new Float32Array(ARKIT_BLENDSHAPE_COUNT);
  private calibCount = 0;

  constructor(options: ArkitFaceRigOptions = {}) {
    const mc = options.minCutoff ?? 1.0, b = options.beta ?? 0.45, dc = options.dCutoff ?? 1.0;
    validateOneEuroParams(mc, b, dc);
    this.smoothing = options.smoothing ?? true;
    this.clampWeights = options.clampWeights ?? true;
    this.minCutoffs.fill(mc); this.betas.fill(b); this.dCutoffs.fill(dc);
    if (options.channelFilterOverrides) {
      for (const key in options.channelFilterOverrides) {
        const idx = resolveArkitChannelIndex(key);
        const ov = options.channelFilterOverrides[key as ArkitBlendshapeName];
        if (idx >= 0 && ov) {
          const cm = ov.minCutoff ?? mc, cb = ov.beta ?? b, cd = ov.dCutoff ?? dc;
          validateOneEuroParams(cm, cb, cd);
          this.minCutoffs[idx] = cm; this.betas[idx] = cb; this.dCutoffs[idx] = cd;
        }
      }
    }
  }

  setWeight(channel: number | ArkitBlendshapeName, value: number): void {
    if (!Number.isFinite(value)) throw new RangeError("ArkitFaceRigController.setWeight: value must be finite.");
    const idx = typeof channel === "number" ? channel : resolveArkitChannelIndex(channel);
    if (!Number.isInteger(idx) || idx < 0 || idx >= ARKIT_BLENDSHAPE_COUNT) {
      throw new RangeError(`ArkitFaceRigController.setWeight: unknown channel "${String(channel)}".`);
    }
    this.rawWeights[idx] = value;
  }

  setWeights(values: ArrayLike<number> | Readonly<Record<string, number>>): void {
    if (ArrayBuffer.isView(values) || Array.isArray(values)) {
      const arr = values as ArrayLike<number>;
      if (arr.length < ARKIT_BLENDSHAPE_COUNT) throw new RangeError(`ArkitFaceRigController.setWeights: requires >= ${ARKIT_BLENDSHAPE_COUNT} entries.`);
      for (let i = 0; i < ARKIT_BLENDSHAPE_COUNT; i += 1) {
        if (!Number.isFinite(arr[i])) throw new RangeError(`ArkitFaceRigController.setWeights: non-finite weight at ${i}.`);
        this.rawWeights[i] = arr[i];
      }
      return;
    }
    const rec = values as Readonly<Record<string, number>>;
    for (const key in rec) {
      const idx = resolveArkitChannelIndex(key);
      if (idx >= 0) {
        if (!Number.isFinite(rec[key])) throw new RangeError(`ArkitFaceRigController.setWeights: non-finite weight for "${key}".`);
        this.rawWeights[idx] = rec[key];
      }
    }
  }

  setHeadRotation(quat: Quat): void {
    const len = Math.hypot(quat[0], quat[1], quat[2], quat[3]);
    if (!Number.isFinite(len) || len <= 1e-8) throw new RangeError("ArkitFaceRigController.setHeadRotation: invalid quaternion.");
    const inv = 1 / len;
    this.headRotation[0] = quat[0] * inv; this.headRotation[1] = quat[1] * inv;
    this.headRotation[2] = quat[2] * inv; this.headRotation[3] = quat[3] * inv;
  }

  setHeadEuler(yawRad: number, pitchRad: number, rollRad: number): void {
    if (!Number.isFinite(yawRad) || !Number.isFinite(pitchRad) || !Number.isFinite(rollRad)) {
      throw new RangeError("ArkitFaceRigController.setHeadEuler: angles must be finite.");
    }
    const q = eulerYawPitchRollToQuat(yawRad, pitchRad, rollRad);
    this.headRotation[0] = q[0]; this.headRotation[1] = q[1]; this.headRotation[2] = q[2]; this.headRotation[3] = q[3];
  }

  setEyeGaze(left: Vec3, right: Vec3): void {
    this.leftEyeGaze[0] = left[0]; this.leftEyeGaze[1] = left[1]; this.leftEyeGaze[2] = left[2];
    this.rightEyeGaze[0] = right[0]; this.rightEyeGaze[1] = right[1]; this.rightEyeGaze[2] = right[2];
  }

  calibrateNeutral(sample?: ArrayLike<number>): void {
    const src = sample ?? this.rawWeights;
    if (src.length < ARKIT_BLENDSHAPE_COUNT) throw new RangeError(`ArkitFaceRigController.calibrateNeutral: requires >= ${ARKIT_BLENDSHAPE_COUNT} values.`);
    for (let i = 0; i < ARKIT_BLENDSHAPE_COUNT; i += 1) {
      if (!Number.isFinite(src[i])) throw new RangeError(`ArkitFaceRigController.calibrateNeutral: non-finite value at ${i}.`);
      this.neutralBaseline[i] = Math.max(0, Math.min(0.95, src[i]));
    }
  }

  beginCalibration(): void { this.calibAccum.fill(0); this.calibCount = 0; }

  addCalibrationSample(sample?: ArrayLike<number>): void {
    const src = sample ?? this.rawWeights;
    for (let i = 0; i < ARKIT_BLENDSHAPE_COUNT; i += 1) this.calibAccum[i] += src[i];
    this.calibCount += 1;
  }

  finishCalibration(): void {
    if (this.calibCount === 0) return;
    const inv = 1 / this.calibCount;
    for (let i = 0; i < ARKIT_BLENDSHAPE_COUNT; i += 1) {
      this.neutralBaseline[i] = Math.max(0, Math.min(0.95, this.calibAccum[i] * inv));
    }
    this.calibCount = 0;
  }

  clearCalibration(): void { this.neutralBaseline.fill(0); this.calibAccum.fill(0); this.calibCount = 0; }

  applyLiveLinkFacePacket(packet: Uint8Array | ArrayBuffer, dt: number): LiveLinkFacePacket {
    const decoded = decodeLiveLinkFacePacket(packet, this.liveLinkScratch);
    this.rawWeights.set(decoded.blendShapes);
    this.headRotation.set(decoded.headRotation);
    this.leftEyeGaze.set(decoded.leftEyeGaze);
    this.rightEyeGaze.set(decoded.rightEyeGaze);
    this.step(dt);
    return decoded;
  }

  applyVmcMessage(message: Uint8Array | ArrayBuffer | string, dt?: number): VmcBlendParseResult {
    const parsed = parseVmcBlendMessage(message);
    for (let i = 0; i < parsed.values.length; i += 1) {
      const e = parsed.values[i];
      if (e.arkitIndex >= 0) this.rawWeights[e.arkitIndex] = e.value;
      else if (e.vrmExpression) accumulateRecipe(this.rawWeights, VRM_1_0_TO_ARKIT_MAP[e.vrmExpression], e.value, false);
      else if (e.oculusViseme) accumulateRecipe(this.rawWeights, OCULUS_VISEME_TO_ARKIT_MAP[e.oculusViseme], e.value, false);
    }
    if (dt !== undefined) this.step(dt);
    return parsed;
  }

  applyVrmExpressions(vrmWeights: Readonly<Partial<Record<Vrm1ExpressionName, number>>>, dt?: number): void {
    mapVrmToArkit(vrmWeights, this.retargetScratch);
    this.rawWeights.set(this.retargetScratch);
    if (dt !== undefined) this.step(dt);
  }

  applyOculusVisemes(visemeWeights: Readonly<Partial<Record<OculusVisemeName, number>>>, dt?: number): void {
    mapOculusVisemesToArkit(visemeWeights, this.retargetScratch);
    this.rawWeights.set(this.retargetScratch);
    if (dt !== undefined) this.step(dt);
  }

  /** Apply neutral baseline calibration and per-channel adaptive One-Euro filter in-place (0 GC). */
  step(dt: number): Float32Array {
    if (!Number.isFinite(dt) || dt < 0) throw new RangeError("ArkitFaceRigController.step: dt must be finite and non-negative.");
    const filterActive = this.smoothing && dt > 0;
    const clamp = this.clampWeights;
    for (let i = 0; i < ARKIT_BLENDSHAPE_COUNT; i += 1) {
      const base = this.neutralBaseline[i];
      const cal = base > 0 ? (this.rawWeights[i] - base) / (1 - base) : this.rawWeights[i];
      const target = clamp ? clamp01(cal) : cal;
      if (!filterActive || this.channelInit[i] === 0) {
        this.weights[i] = target; this.prevFiltered[i] = target; this.prevDeriv[i] = 0; this.channelInit[i] = 1;
        continue;
      }
      const prev = this.prevFiltered[i];
      const dxHat = this.prevDeriv[i] + oneEuroAlpha(this.dCutoffs[i], dt) * ((target - prev) / dt - this.prevDeriv[i]);
      const xHat = prev + oneEuroAlpha(this.minCutoffs[i] + this.betas[i] * Math.abs(dxHat), dt) * (target - prev);
      this.prevFiltered[i] = xHat; this.prevDeriv[i] = dxHat;
      this.weights[i] = clamp ? clamp01(xHat) : xHat;
    }
    return this.weights;
  }

  toVrmExpressions(out?: Record<Vrm1ExpressionName, number>): Record<Vrm1ExpressionName, number> { return mapArkitToVrm(this.weights, out); }
  toOculusVisemes(out?: Record<OculusVisemeName, number>): Record<OculusVisemeName, number> { return mapArkitToOculusVisemes(this.weights, out); }

  writeMorphTargets(morphWeights: Float32Array | number[], bindings: readonly ArkitMorphTargetBinding[]): void {
    for (let i = 0; i < bindings.length; i += 1) {
      const b = bindings[i];
      if (b.arkitIndex >= 0 && b.arkitIndex < ARKIT_BLENDSHAPE_COUNT && b.morphIndex >= 0 && b.morphIndex < morphWeights.length) {
        morphWeights[b.morphIndex] = this.weights[b.arkitIndex] * (b.scale ?? 1);
      }
    }
  }

  reset(): void {
    this.weights.fill(0); this.rawWeights.fill(0); this.prevFiltered.fill(0);
    this.prevDeriv.fill(0); this.channelInit.fill(0);
    this.headRotation[0] = 0; this.headRotation[1] = 0; this.headRotation[2] = 0; this.headRotation[3] = 1;
    this.leftEyeGaze.fill(0); this.rightEyeGaze.fill(0);
  }
}
