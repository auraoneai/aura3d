/**
 * rig/contact-math.ts — pure math for the rig-integrity and contact gates (PRD Part II LR-WP-6).
 *
 *  - Signed gap from a point to a contact surface: ground plane, axis-aligned box, oriented box,
 *    capsule. Negative = penetration. Units: metres in, metres out.
 *  - Tangential slip of an effector relative to the surface it holds.
 *  - Bone length drift of rigid bones against the frame-0 rest length.
 *  - Effector resolution from rig bone names (`left-hand` → palm + fingertip joints, `left-foot` →
 *    heel/foot + toe tip) and bind-pose skin offsets (joint → skin below it).
 *  - `evaluateBoneDrift` / `evaluateContacts`: the §II.2.2 `BoneDriftReport` / `ContactReport`
 *    computed from a `rig-samples.json` (`aura3d.rig-samples/1.0`).
 *
 * No `@aura3d/*` import, no I/O, no wall clock.
 */
import {
  bonePosition,
  contactTargetId,
  decodeCharacterFrames,
  type BoneDriftReport,
  type ContactReport,
  type ContactTargetSamples,
  type DecodedRigFrame,
  type DeclaredContact,
  type RigCharacterSamples,
  type RigQuat,
  type RigSamplesFile,
  type RigVec3
} from "./samples.js";

// ---------------------------------------------------------------------------
// Thresholds (§II.1 decision 6, LR-WP-6)
// ---------------------------------------------------------------------------
export interface RigIntegrityThresholds {
  /** Fail when any rigid bone's length drifts by more than this percentage of its rest length. */
  readonly failDriftPct: number;
  /** Warn at or above this percentage. */
  readonly warnDriftPct: number;
  /** Segments shorter than this at rest (metres) have no meaningful relative drift and are skipped. */
  readonly minRestLengthM: number;
  /** How many worst bones the report lists. */
  readonly worstCount: number;
}

export interface ContactThresholds {
  readonly minGapMm: number;
  readonly maxGapMm: number;
  readonly maxSlipMm: number;
  /** Ground contacts only: effector vertical travel allowed during the stance window. */
  readonly maxGroundVerticalDriftMm: number;
}

export const DEFAULT_RIG_INTEGRITY_THRESHOLDS: RigIntegrityThresholds = {
  failDriftPct: 1.0,
  warnDriftPct: 0.5,
  minRestLengthM: 1e-4,
  worstCount: 10
};

export const DEFAULT_CONTACT_THRESHOLDS: ContactThresholds = {
  minGapMm: -2,
  maxGapMm: 3,
  maxSlipMm: 5,
  maxGroundVerticalDriftMm: 2
};

// ---------------------------------------------------------------------------
// Vector helpers
// ---------------------------------------------------------------------------
export function sub3(a: RigVec3, b: RigVec3): RigVec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
export function add3(a: RigVec3, b: RigVec3): RigVec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}
export function scale3(a: RigVec3, s: number): RigVec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}
export function dot3(a: RigVec3, b: RigVec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
export function length3(a: RigVec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}
export function distance3(a: RigVec3, b: RigVec3): number {
  return length3(sub3(a, b));
}
export function average3(points: readonly RigVec3[]): RigVec3 {
  if (points.length === 0) throw new Error("average3: no points");
  let x = 0;
  let y = 0;
  let z = 0;
  for (const p of points) {
    x += p[0];
    y += p[1];
    z += p[2];
  }
  return [x / points.length, y / points.length, z / points.length];
}

/** Rotate `v` by unit quaternion `q` (xyzw). */
export function rotateByQuat(q: RigQuat, v: RigVec3): RigVec3 {
  const [qx, qy, qz, qw] = q;
  // t = 2 * cross(q.xyz, v); v' = v + w * t + cross(q.xyz, t)
  const tx = 2 * (qy * v[2] - qz * v[1]);
  const ty = 2 * (qz * v[0] - qx * v[2]);
  const tz = 2 * (qx * v[1] - qy * v[0]);
  return [
    v[0] + qw * tx + (qy * tz - qz * ty),
    v[1] + qw * ty + (qz * tx - qx * tz),
    v[2] + qw * tz + (qx * ty - qy * tx)
  ];
}
export function conjugateQuat(q: RigQuat): RigQuat {
  return [-q[0], -q[1], -q[2], q[3]];
}

// ---------------------------------------------------------------------------
// Signed gap point → surface
// ---------------------------------------------------------------------------
export interface SurfaceGap {
  /** Signed distance in metres; negative inside the surface (penetration). */
  readonly gap: number;
  /** Outward unit normal of the surface at the closest point. */
  readonly normal: RigVec3;
  /** Closest surface point. */
  readonly closest: RigVec3;
}

export function gapToGround(p: RigVec3, height: number): SurfaceGap {
  return { gap: p[1] - height, normal: [0, 1, 0], closest: [p[0], height, p[2]] };
}

/** Signed gap to a box centred at the origin with `half` extents (local frame). */
function gapToCenteredBox(p: RigVec3, half: RigVec3): SurfaceGap {
  const q: RigVec3 = [Math.abs(p[0]) - half[0], Math.abs(p[1]) - half[1], Math.abs(p[2]) - half[2]];
  const sign = (v: number): number => (v < 0 ? -1 : 1);
  if (q[0] > 0 || q[1] > 0 || q[2] > 0) {
    const clamped: RigVec3 = [
      Math.max(-half[0], Math.min(half[0], p[0])),
      Math.max(-half[1], Math.min(half[1], p[1])),
      Math.max(-half[2], Math.min(half[2], p[2]))
    ];
    const d = sub3(p, clamped);
    const len = length3(d);
    return { gap: len, normal: scale3(d, 1 / len), closest: clamped };
  }
  // Inside: the nearest face is the axis with the largest (least negative) q.
  let axis = 0;
  if (q[1] > q[axis]) axis = 1;
  if (q[2] > q[axis]) axis = 2;
  const normal: [number, number, number] = [0, 0, 0];
  normal[axis] = sign(p[axis]);
  const closest: [number, number, number] = [p[0], p[1], p[2]];
  closest[axis] = sign(p[axis]) * half[axis];
  return { gap: q[axis], normal, closest };
}

export function gapToAabb(p: RigVec3, min: RigVec3, max: RigVec3): SurfaceGap {
  const center: RigVec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  const half: RigVec3 = [(max[0] - min[0]) / 2, (max[1] - min[1]) / 2, (max[2] - min[2]) / 2];
  const local = gapToCenteredBox(sub3(p, center), half);
  return { gap: local.gap, normal: local.normal, closest: add3(local.closest, center) };
}

export function gapToObb(p: RigVec3, center: RigVec3, halfExtents: RigVec3, rotation: RigQuat): SurfaceGap {
  const local = gapToCenteredBox(rotateByQuat(conjugateQuat(rotation), sub3(p, center)), halfExtents);
  return {
    gap: local.gap,
    normal: rotateByQuat(rotation, local.normal),
    closest: add3(rotateByQuat(rotation, local.closest), center)
  };
}

export function closestPointOnSegment(p: RigVec3, a: RigVec3, b: RigVec3): RigVec3 {
  const ab = sub3(b, a);
  const denom = dot3(ab, ab);
  const s = denom > 0 ? Math.max(0, Math.min(1, dot3(sub3(p, a), ab) / denom)) : 0;
  return add3(a, scale3(ab, s));
}

export function gapToCapsule(p: RigVec3, a: RigVec3, b: RigVec3, radius: number): SurfaceGap {
  const axisPoint = closestPointOnSegment(p, a, b);
  const d = sub3(p, axisPoint);
  const len = length3(d);
  if (len < 1e-12) {
    // On the axis: pick any direction perpendicular to the segment.
    const ab = sub3(b, a);
    const perp: RigVec3 = Math.abs(ab[1]) < 0.9 * (length3(ab) || 1) ? [0, 1, 0] : [1, 0, 0];
    return { gap: -radius, normal: perp, closest: add3(axisPoint, scale3(perp, radius)) };
  }
  const normal = scale3(d, 1 / len);
  return { gap: len - radius, normal, closest: add3(axisPoint, scale3(normal, radius)) };
}

/** One target sample of any kind, without its time. */
export type TargetSurface =
  | { readonly kind: "ground"; readonly height: number }
  | { readonly kind: "aabb"; readonly min: RigVec3; readonly max: RigVec3 }
  | { readonly kind: "obb"; readonly center: RigVec3; readonly halfExtents: RigVec3; readonly rotation: RigQuat }
  | { readonly kind: "capsule"; readonly a: RigVec3; readonly b: RigVec3; readonly radius: number };

export function gapToSurface(p: RigVec3, surface: TargetSurface): SurfaceGap {
  switch (surface.kind) {
    case "ground":
      return gapToGround(p, surface.height);
    case "aabb":
      return gapToAabb(p, surface.min, surface.max);
    case "obb":
      return gapToObb(p, surface.center, surface.halfExtents, surface.rotation);
    case "capsule":
      return gapToCapsule(p, surface.a, surface.b, surface.radius);
  }
}

/** Sample-and-hold: the latest target sample with `t <= time` (the first sample before it starts). */
export function targetSurfaceAt(target: ContactTargetSamples, time: number): TargetSurface | null {
  const samples: readonly { readonly t: number }[] = target.samples;
  if (samples.length === 0) return null;
  let chosen = samples[0]!;
  for (const s of samples) {
    if (s.t <= time + 1e-6) chosen = s;
    else break;
  }
  return { ...(chosen as object), kind: target.kind } as unknown as TargetSurface;
}

/**
 * Effector position expressed in the target's own frame, so a hand riding along with a moving
 * prop does not count as slip. Ground: world. AABB: relative to the box centre. OBB: box-local.
 * Capsule: relative to endpoint `a`.
 */
export function effectorInTargetFrame(p: RigVec3, surface: TargetSurface): RigVec3 {
  switch (surface.kind) {
    case "ground":
      return p;
    case "aabb":
      return sub3(p, [(surface.min[0] + surface.max[0]) / 2, (surface.min[1] + surface.max[1]) / 2, (surface.min[2] + surface.max[2]) / 2]);
    case "obb":
      return rotateByQuat(conjugateQuat(surface.rotation), sub3(p, surface.center));
    case "capsule":
      return sub3(p, surface.a);
  }
}

/** Normal expressed in the same frame as {@link effectorInTargetFrame}. */
function normalInTargetFrame(normal: RigVec3, surface: TargetSurface): RigVec3 {
  return surface.kind === "obb" ? rotateByQuat(conjugateQuat(surface.rotation), normal) : normal;
}

/**
 * Tangential slip (metres): the largest displacement of the effector, relative to the target and
 * projected onto the surface tangent plane, from its position at the start of the hold.
 */
export function tangentialSlip(
  samples: readonly { readonly point: RigVec3; readonly surface: TargetSurface }[]
): number {
  if (samples.length < 2) return 0;
  const first = samples[0]!;
  const r0 = effectorInTargetFrame(first.point, first.surface);
  let maxSlip = 0;
  for (const s of samples) {
    const r = effectorInTargetFrame(s.point, s.surface);
    const n = normalInTargetFrame(gapToSurface(s.point, s.surface).normal, s.surface);
    const d = sub3(r, r0);
    const tangential = sub3(d, scale3(n, dot3(d, n)));
    maxSlip = Math.max(maxSlip, length3(tangential));
  }
  return maxSlip;
}

// ---------------------------------------------------------------------------
// Bone length drift
// ---------------------------------------------------------------------------
/** Percentage drift of `length` from `restLength`. */
export function boneLengthDriftPct(restLength: number, length: number): number {
  if (!(restLength > 0)) return 0;
  return (Math.abs(length - restLength) / restLength) * 100;
}

/** Is a bone tagged `stretch` (by the rig's metadata list, or by a `stretch`/`squash` name token)? */
export function isStretchBone(character: RigCharacterSamples, boneIndex: number): boolean {
  const name = character.bones[boneIndex] ?? "";
  if (character.stretchBones?.includes(name)) return true;
  return boneNameTokens(name).some((tok) => tok === "stretch" || tok === "squash");
}

export interface BoneDriftEvaluation {
  readonly report: BoneDriftReport;
  readonly characterCount: number;
  readonly segmentsMeasured: number;
  readonly segmentsSkippedStretch: number;
  readonly segmentsSkippedZeroLength: number;
  readonly framesMeasured: number;
  readonly warnings: readonly string[];
  /** Reasons the evidence is unusable; any entry forces `report.passed = false`. */
  readonly errors: readonly string[];
}

/**
 * Per character, per rigid segment (parent joint → joint): rest length from frame 0, drift per frame
 * `|len − rest| / rest`. Fails when any rigid bone exceeds `failDriftPct`.
 */
export function evaluateBoneDrift(
  file: RigSamplesFile,
  thresholds: RigIntegrityThresholds = DEFAULT_RIG_INTEGRITY_THRESHOLDS
): BoneDriftEvaluation {
  const warnings: string[] = [];
  const errors: string[] = [];
  const perBone: { characterId: string; bone: string; t: number; restLen: number; len: number; driftPct: number }[] = [];
  let segmentsMeasured = 0;
  let skippedStretch = 0;
  let skippedZero = 0;
  let framesMeasured = 0;

  for (const character of file.characters) {
    let frames: DecodedRigFrame[];
    try {
      frames = decodeCharacterFrames(character);
    } catch (err) {
      errors.push((err as Error).message);
      continue;
    }
    if (frames.length === 0) {
      errors.push(`${character.characterId}: rig-samples has no frames — bone drift cannot be measured`);
      continue;
    }
    if (character.bones.length === 0) {
      errors.push(`${character.characterId}: rig-samples lists no skeletal bones`);
      continue;
    }
    framesMeasured += frames.length;
    const rest = frames[0]!;
    let characterSegments = 0;
    for (let i = 0; i < character.bones.length; i += 1) {
      const parent = character.parents[i] ?? -1;
      if (parent < 0) continue;
      if (isStretchBone(character, i)) {
        skippedStretch += 1;
        continue;
      }
      const restLen = distance3(bonePosition(rest, i), bonePosition(rest, parent));
      if (restLen < thresholds.minRestLengthM) {
        skippedZero += 1;
        continue;
      }
      segmentsMeasured += 1;
      characterSegments += 1;
      let worst = { t: rest.t, len: restLen, driftPct: 0 };
      for (const frame of frames) {
        const len = distance3(bonePosition(frame, i), bonePosition(frame, parent));
        const driftPct = boneLengthDriftPct(restLen, len);
        if (!Number.isFinite(driftPct)) {
          errors.push(`${character.characterId}/${character.bones[i]}: non-finite bone position at t=${frame.t}`);
          break;
        }
        if (driftPct > worst.driftPct) worst = { t: frame.t, len, driftPct };
      }
      perBone.push({
        characterId: character.characterId,
        bone: character.bones[i]!,
        t: worst.t,
        restLen: round(restLen, 6),
        len: round(worst.len, 6),
        driftPct: round(worst.driftPct, 4)
      });
    }
    if (characterSegments === 0) errors.push(`${character.characterId}: no rigid bone segments to measure`);
  }

  perBone.sort((a, b) => b.driftPct - a.driftPct);
  const maxDriftPct = perBone[0]?.driftPct ?? 0;
  for (const b of perBone) {
    if (b.driftPct > thresholds.failDriftPct) continue;
    if (b.driftPct >= thresholds.warnDriftPct) {
      warnings.push(`${b.characterId}/${b.bone} drifts ${b.driftPct.toFixed(2)} % at t=${b.t}s (warn ≥ ${thresholds.warnDriftPct} %)`);
    }
  }
  const passed = errors.length === 0 && maxDriftPct <= thresholds.failDriftPct;
  return {
    report: {
      schema: "aura3d.bone-drift/1.0",
      passed,
      maxDriftPct: round(maxDriftPct, 4),
      worst: perBone.slice(0, thresholds.worstCount)
    },
    characterCount: file.characters.length,
    segmentsMeasured,
    segmentsSkippedStretch: skippedStretch,
    segmentsSkippedZeroLength: skippedZero,
    framesMeasured,
    warnings,
    errors
  };
}

// ---------------------------------------------------------------------------
// Effector resolution from bone names
// ---------------------------------------------------------------------------
/** Lower-case name tokens: camelCase, digits and any separator split (`mixamorig:LeftHandIndex4` → mixamorig,left,hand,index,4). */
export function boneNameTokens(name: string): string[] {
  return name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Za-z])(\d)/g, "$1 $2")
    .replace(/(\d)([A-Za-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

const FINGER_TOKENS = new Set(["thumb", "index", "middle", "ring", "pinky", "little", "finger", "fingers"]);
const HELPER_TOKENS = new Set(["twist", "roll", "ik", "pole", "target", "ctrl", "control", "helper", "socket"]);

function sideOf(tokens: readonly string[]): "left" | "right" | null {
  if (tokens.includes("left") || tokens.includes("l")) return "left";
  if (tokens.includes("right") || tokens.includes("r")) return "right";
  return null;
}

export interface ResolvedEffector {
  readonly kind: "hand" | "foot" | "bone";
  /** Bone indices whose world positions are averaged into the effector point. */
  readonly boneIndices: readonly number[];
}

function childrenOf(parents: readonly number[]): number[][] {
  const children: number[][] = parents.map(() => []);
  parents.forEach((p, i) => {
    if (p >= 0 && p < children.length) children[p]!.push(i);
  });
  return children;
}

/**
 * Resolve a `ContactSpec.effector` against a rig:
 *  - `left-hand` / `right-hand`: palm (or hand, or wrist) joint plus every fingertip (finger joints
 *    with no finger child) on that side;
 *  - `left-foot` / `right-foot`: heel (or foot, or ankle) joint plus the toe tip on that side;
 *  - anything else: an exact, then case-insensitive, then token-equal bone name.
 * Returns null when the rig has no matching joints.
 */
export function resolveEffector(
  bones: readonly string[],
  parents: readonly number[],
  effector: string
): ResolvedEffector | null {
  const limb = /^(left|right)-(hand|foot)$/.exec(effector);
  const tokens = bones.map(boneNameTokens);
  if (limb) {
    const side = limb[1] as "left" | "right";
    const part = limb[2] as "hand" | "foot";
    const onSide = (i: number): boolean => sideOf(tokens[i]!) === side && !tokens[i]!.some((t) => HELPER_TOKENS.has(t));
    const has = (i: number, set: readonly string[]): boolean => tokens[i]!.some((t) => set.includes(t));
    const first = (pred: (i: number) => boolean): number => bones.findIndex((_, i) => pred(i));
    const children = childrenOf(parents);
    if (part === "hand") {
      const isFinger = (i: number): boolean => onSide(i) && tokens[i]!.some((t) => FINGER_TOKENS.has(t));
      const palmLike = (word: string) => (i: number) => onSide(i) && has(i, [word]) && !isFinger(i);
      let palm = first(palmLike("palm"));
      if (palm < 0) palm = first(palmLike("hand"));
      if (palm < 0) palm = first(palmLike("wrist"));
      const tips = bones
        .map((_, i) => i)
        .filter((i) => isFinger(i) && !children[i]!.some((c) => isFinger(c)));
      const indices = [...(palm >= 0 ? [palm] : []), ...tips];
      return indices.length > 0 ? { kind: "hand", boneIndices: indices } : null;
    }
    const isToe = (i: number): boolean => onSide(i) && has(i, ["toe", "toes", "ball", "toebase"]);
    let heel = first((i) => onSide(i) && has(i, ["heel"]));
    if (heel < 0) heel = first((i) => onSide(i) && has(i, ["foot"]) && !isToe(i));
    if (heel < 0) heel = first((i) => onSide(i) && has(i, ["ankle"]));
    const toeTips = bones.map((_, i) => i).filter((i) => isToe(i) && !children[i]!.some((c) => isToe(c)));
    const toe = toeTips[0];
    const indices = [...(heel >= 0 ? [heel] : []), ...(toe !== undefined ? [toe] : [])];
    return indices.length > 0 ? { kind: "foot", boneIndices: indices } : null;
  }
  let idx = bones.indexOf(effector);
  if (idx < 0) idx = bones.findIndex((b) => b.toLowerCase() === effector.toLowerCase());
  if (idx < 0) {
    const want = boneNameTokens(effector).join(" ");
    idx = tokens.findIndex((t) => t.join(" ") === want);
  }
  return idx >= 0 ? { kind: "bone", boneIndices: [idx] } : null;
}

// ---------------------------------------------------------------------------
// Bind-pose skin offsets (joint → the skin below it)
// ---------------------------------------------------------------------------
/**
 * Translation of the inverse of an affine column-major 4×4 matrix: for an inverse bind matrix this
 * is the joint's bind position in the mesh's bind space.
 */
export function inverseAffineTranslation(m: ArrayLike<number>): RigVec3 {
  // Column-major: R = [m0 m4 m8; m1 m5 m9; m2 m6 m10], t = [m12 m13 m14]. inv = [R⁻¹, −R⁻¹ t].
  const a = m[0]!, b = m[4]!, c = m[8]!;
  const d = m[1]!, e = m[5]!, f = m[9]!;
  const g = m[2]!, h = m[6]!, k = m[10]!;
  const det = a * (e * k - f * h) - b * (d * k - f * g) + c * (d * h - e * g);
  if (Math.abs(det) < 1e-20) throw new Error("inverseAffineTranslation: singular matrix");
  const inv = [
    (e * k - f * h) / det, (c * h - b * k) / det, (b * f - c * e) / det,
    (f * g - d * k) / det, (a * k - c * g) / det, (c * d - a * f) / det,
    (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det
  ];
  const tx = m[12]!, ty = m[13]!, tz = m[14]!;
  return [
    -(inv[0]! * tx + inv[1]! * ty + inv[2]! * tz),
    -(inv[3]! * tx + inv[4]! * ty + inv[5]! * tz),
    -(inv[6]! * tx + inv[7]! * ty + inv[8]! * tz)
  ];
}

/**
 * Per joint: the vertical distance from the joint down to the lowest bind-pose vertex it dominantly
 * skins (`max(joint.y − v.y, 0)`), in bind-space units. For an ankle this is the sole depth, for a
 * palm-down T-pose hand the half thickness of the hand. Joints that dominate no vertex get 0.
 */
export function bindSkinOffsets(
  jointBindPositions: readonly RigVec3[],
  vertexPositions: readonly (readonly [number, number, number])[],
  dominantJoint: readonly number[]
): number[] {
  const lowest = jointBindPositions.map(() => Infinity);
  for (let v = 0; v < vertexPositions.length; v += 1) {
    const j = dominantJoint[v] ?? -1;
    if (j < 0 || j >= lowest.length) continue;
    lowest[j] = Math.min(lowest[j]!, vertexPositions[v]![1]);
  }
  return jointBindPositions.map((p, j) => (Number.isFinite(lowest[j]!) ? Math.max(0, p[1] - lowest[j]!) : 0));
}

/** Median of `current / bind` segment lengths: the bind-space → world scale of a skeleton. */
export function bindToWorldScale(
  parents: readonly number[],
  bindPositions: readonly RigVec3[],
  worldPositions: readonly RigVec3[]
): number {
  const ratios: number[] = [];
  parents.forEach((p, i) => {
    if (p < 0) return;
    const bindLen = distance3(bindPositions[i]!, bindPositions[p]!);
    if (bindLen < 1e-6) return;
    ratios.push(distance3(worldPositions[i]!, worldPositions[p]!) / bindLen);
  });
  if (ratios.length === 0) return 1;
  ratios.sort((x, y) => x - y);
  return ratios[Math.floor(ratios.length / 2)]!;
}

// ---------------------------------------------------------------------------
// Contact evaluation
// ---------------------------------------------------------------------------
export interface ContactEvaluationEntry {
  readonly id: string;
  readonly characterId: string;
  readonly effector: string;
  readonly target: string;
  readonly window: readonly [number, number];
  readonly framesInWindow: number;
  readonly minGapMm: number;
  readonly maxGapMm: number;
  readonly slipMm: number;
  /** Ground contacts: effector vertical travel during the stance window; null otherwise. */
  readonly verticalDriftMm: number | null;
  readonly effectorBones: readonly string[];
  readonly failures: readonly string[];
}

export interface ContactEvaluation {
  readonly report: ContactReport;
  readonly entries: readonly ContactEvaluationEntry[];
  /** Declared contacts with no usable samples (missing character, effector, target or frames). */
  readonly missing: readonly { readonly id: string; readonly characterId: string; readonly reason: string }[];
  /** Declared contacts whose window lies wholly outside the rendered `range` (not evaluated). */
  readonly outOfRange: readonly { readonly id: string; readonly window: readonly [number, number] }[];
  readonly warnings: readonly string[];
}

function round(v: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

/** Targets matching a contact target id: the exact id, or per-placement copies `<id>@<n>`. */
function candidateTargets(targets: readonly ContactTargetSamples[], id: string): ContactTargetSamples[] {
  return targets.filter((t) => t.id === id || t.id.startsWith(`${id}@`));
}

/**
 * Evaluate every declared contact: per frame inside the window, signed gap (mm) from the effector
 * point (minus the effector's bind skin offset, when sampled) to the target surface, tangential slip
 * over the hold, and ground stance vertical drift.
 */
export function evaluateContacts(
  file: RigSamplesFile,
  options: {
    readonly thresholds?: ContactThresholds;
    /** Rendered time range; contacts wholly outside it are reported as `outOfRange`, not evaluated. */
    readonly range?: readonly [number, number];
    /** Contacts to evaluate; defaults to `file.contacts`. */
    readonly contacts?: readonly DeclaredContact[];
  } = {}
): ContactEvaluation {
  const th = options.thresholds ?? DEFAULT_CONTACT_THRESHOLDS;
  const contacts = options.contacts ?? file.contacts;
  const entries: ContactEvaluationEntry[] = [];
  const missing: { id: string; characterId: string; reason: string }[] = [];
  const outOfRange: { id: string; window: readonly [number, number] }[] = [];
  const warnings: string[] = [];
  const decoded = new Map<string, DecodedRigFrame[] | Error>();
  const frameEps = file.fps > 0 ? 0.25 / file.fps : 1e-4;

  for (const declared of contacts) {
    const spec = declared.spec;
    const [w0, w1] = spec.window;
    if (options.range && (w1 < options.range[0] - frameEps || w0 > options.range[1] + frameEps)) {
      outOfRange.push({ id: spec.id, window: spec.window });
      continue;
    }
    const character = file.characters.find((c) => c.characterId === declared.characterId);
    if (!character) {
      missing.push({ id: spec.id, characterId: declared.characterId, reason: `no rig samples for character "${declared.characterId}"` });
      continue;
    }
    let frames = decoded.get(character.characterId);
    if (!frames) {
      try {
        frames = decodeCharacterFrames(character);
      } catch (err) {
        frames = err as Error;
      }
      decoded.set(character.characterId, frames);
    }
    if (frames instanceof Error) {
      missing.push({ id: spec.id, characterId: declared.characterId, reason: frames.message });
      continue;
    }
    const effector = resolveEffector(character.bones, character.parents, spec.effector);
    if (!effector) {
      missing.push({ id: spec.id, characterId: declared.characterId, reason: `effector "${spec.effector}" matches no bone of ${character.characterId}` });
      continue;
    }
    const targetId = contactTargetId(spec.target);
    const candidates = candidateTargets(file.contactTargets, targetId).filter((t) => t.samples.length > 0);
    if (candidates.length === 0) {
      missing.push({ id: spec.id, characterId: declared.characterId, reason: `no samples for contact target "${targetId}"` });
      continue;
    }
    const inWindow = frames.filter((f) => f.t >= w0 - frameEps && f.t <= w1 + frameEps);
    if (inWindow.length === 0) {
      missing.push({ id: spec.id, characterId: declared.characterId, reason: `no rendered frames inside window [${w0}, ${w1}] s` });
      continue;
    }
    if (options.range && (w0 < options.range[0] - frameEps || w1 > options.range[1] + frameEps)) {
      warnings.push(`contact ${spec.id}: window [${w0}, ${w1}] s is only partly inside the rendered range; evaluated on the rendered frames`);
    }
    const offsets = character.skinOffsetsM;
    const offset =
      offsets && offsets.length === character.bones.length
        ? effector.boneIndices.reduce((sum, i) => sum + (offsets[i] ?? 0), 0) / effector.boneIndices.length
        : 0;
    const pointAt = (frame: DecodedRigFrame): RigVec3 => average3(effector.boneIndices.map((i) => bonePosition(frame, i)));

    // Several placements of one prop: hold the placement nearest the effector at the window start.
    const firstPoint = pointAt(inWindow[0]!);
    let target = candidates[0]!;
    let best = Infinity;
    for (const cand of candidates) {
      const surf = targetSurfaceAt(cand, inWindow[0]!.t);
      if (!surf) continue;
      const g = Math.abs(gapToSurface(firstPoint, surf).gap - offset);
      if (g < best) {
        best = g;
        target = cand;
      }
    }

    const series: { point: RigVec3; surface: TargetSurface }[] = [];
    let minGap = Infinity;
    let maxGap = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let nonFinite = false;
    for (const frame of inWindow) {
      const surface = targetSurfaceAt(target, frame.t);
      if (!surface) continue;
      const point = pointAt(frame);
      if (!point.every(Number.isFinite)) {
        nonFinite = true;
        break;
      }
      const gapMm = (gapToSurface(point, surface).gap - offset) * 1000;
      minGap = Math.min(minGap, gapMm);
      maxGap = Math.max(maxGap, gapMm);
      minY = Math.min(minY, point[1]);
      maxY = Math.max(maxY, point[1]);
      series.push({ point, surface });
    }
    if (nonFinite || series.length === 0) {
      missing.push({ id: spec.id, characterId: declared.characterId, reason: nonFinite ? "non-finite effector position" : "target has no sample for the window" });
      continue;
    }
    const slipMm = tangentialSlip(series) * 1000;
    const verticalDriftMm = spec.target.kind === "ground" ? (maxY - minY) * 1000 : null;
    const failures: string[] = [];
    if (minGap < th.minGapMm) failures.push(`penetrates ${minGap.toFixed(2)} mm (min ${th.minGapMm} mm)`);
    if (maxGap > th.maxGapMm) failures.push(`separates ${maxGap.toFixed(2)} mm (max +${th.maxGapMm} mm)`);
    if (slipMm > th.maxSlipMm) failures.push(`slips ${slipMm.toFixed(2)} mm tangentially (max ${th.maxSlipMm} mm)`);
    if (verticalDriftMm !== null && verticalDriftMm > th.maxGroundVerticalDriftMm) {
      failures.push(`stance drifts ${verticalDriftMm.toFixed(2)} mm vertically (max ${th.maxGroundVerticalDriftMm} mm)`);
    }
    entries.push({
      id: spec.id,
      characterId: declared.characterId,
      effector: spec.effector,
      target: target.id,
      window: [w0, w1],
      framesInWindow: series.length,
      minGapMm: round(minGap, 3),
      maxGapMm: round(maxGap, 3),
      slipMm: round(slipMm, 3),
      verticalDriftMm: verticalDriftMm === null ? null : round(verticalDriftMm, 3),
      effectorBones: effector.boneIndices.map((i) => character.bones[i]!),
      failures
    });
  }

  const passed = missing.length === 0 && entries.every((e) => e.failures.length === 0);
  return {
    report: {
      schema: "aura3d.contact/1.0",
      passed,
      contacts: entries.map((e) => ({
        id: e.id,
        characterId: e.characterId,
        effector: e.effector,
        target: e.target,
        window: e.window,
        minGapMm: e.minGapMm,
        maxGapMm: e.maxGapMm,
        slipMm: e.slipMm,
        passed: e.failures.length === 0
      }))
    },
    entries,
    missing,
    outOfRange,
    warnings
  };
}

// ---------------------------------------------------------------------------
// Rig layout helpers (used by the player hook and render-live to build rig-samples.json)
// ---------------------------------------------------------------------------
/** Per vertex: index (into the skin's joint list) of the joint with the largest weight, or -1. */
export function dominantJoints(
  joints: readonly (readonly [number, number, number, number])[],
  weights: readonly (readonly [number, number, number, number])[]
): number[] {
  const out: number[] = new Array(joints.length);
  for (let v = 0; v < joints.length; v += 1) {
    const j = joints[v]!;
    const w = weights[v];
    let best = -1;
    let bestW = 0;
    for (let k = 0; k < 4; k += 1) {
      const wk = w?.[k] ?? 0;
      if (wk > bestW) {
        bestW = wk;
        best = j[k]!;
      }
    }
    out[v] = best;
  }
  return out;
}

/**
 * Per joint, bind-space capsule radius: the median distance of the vertices it dominantly skins to
 * its bone segment (joint → first child joint; the joint point itself for a leaf). 0 when the joint
 * skins no vertex.
 */
export function bindCapsuleRadii(
  bindPositions: readonly RigVec3[],
  parents: readonly number[],
  vertexPositions: readonly (readonly [number, number, number])[],
  dominantJoint: readonly number[]
): number[] {
  const children = childrenOf(parents);
  const dists: number[][] = bindPositions.map(() => []);
  for (let v = 0; v < vertexPositions.length; v += 1) {
    const j = dominantJoint[v] ?? -1;
    if (j < 0 || j >= bindPositions.length) continue;
    const a = bindPositions[j]!;
    const child = children[j]![0];
    const b = child !== undefined ? bindPositions[child]! : a;
    const p = vertexPositions[v]!;
    dists[j]!.push(distance3([p[0], p[1], p[2]], closestPointOnSegment([p[0], p[1], p[2]], a, b)));
  }
  return dists.map((d) => {
    if (d.length === 0) return 0;
    d.sort((x, y) => x - y);
    return d[Math.floor(d.length / 2)]!;
  });
}

/** World AABB of a local box transformed by a column-major affine 4×4 matrix (all 8 corners). */
export function transformAabb(
  min: RigVec3,
  max: RigVec3,
  m: ArrayLike<number>
): { readonly min: RigVec3; readonly max: RigVec3 } {
  const lo: [number, number, number] = [Infinity, Infinity, Infinity];
  const hi: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let c = 0; c < 8; c += 1) {
    const x = c & 1 ? max[0] : min[0];
    const y = c & 2 ? max[1] : min[1];
    const z = c & 4 ? max[2] : min[2];
    const w: RigVec3 = [
      m[0]! * x + m[4]! * y + m[8]! * z + m[12]!,
      m[1]! * x + m[5]! * y + m[9]! * z + m[13]!,
      m[2]! * x + m[6]! * y + m[10]! * z + m[14]!
    ];
    for (let k = 0; k < 3; k += 1) {
      lo[k] = Math.min(lo[k]!, w[k]!);
      hi[k] = Math.max(hi[k]!, w[k]!);
    }
  }
  return { min: lo, max: hi };
}

/** Union of boxes; null for an empty list. */
export function unionAabb(
  boxes: readonly { readonly min: RigVec3; readonly max: RigVec3 }[]
): { readonly min: RigVec3; readonly max: RigVec3 } | null {
  if (boxes.length === 0) return null;
  const lo: [number, number, number] = [Infinity, Infinity, Infinity];
  const hi: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const b of boxes) {
    for (let k = 0; k < 3; k += 1) {
      lo[k] = Math.min(lo[k]!, b.min[k]!);
      hi[k] = Math.max(hi[k]!, b.max[k]!);
    }
  }
  return { min: lo, max: hi };
}

/** Index of the bone a `character` contact target names (exact, case-insensitive, then token-equal). */
export function findBoneIndex(bones: readonly string[], name: string): number {
  const r = resolveEffector(bones, bones.map(() => -1), name);
  return r && r.kind === "bone" ? r.boneIndices[0]! : -1;
}

/** First child joint of each joint, or -1 (used to build bone capsules). */
export function firstChildOf(parents: readonly number[]): number[] {
  return childrenOf(parents).map((c) => c[0] ?? -1);
}
