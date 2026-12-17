/**
 * ProceduralCreatureGait — Zero-clip procedural multi-leg creature gait synthesizer
 * (`ProceduralGaitController`) AND unified 100 Hz fixed-step multi-mode transform
 * locomotion state machine (`TransformLocomotionController`).
 *
 * Pure, deterministic, side-effect-free, zero Three.js dependencies.
 */

import { solveTwoBoneIk } from "./IK.js";
import type { Quat, Vec3 } from "./Keyframe.js";

/* ========================================================================= */
/* Shared Pure Math Helpers                                                  */
/* ========================================================================= */

const EPS = 1e-9;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function assertFiniteVec3(label: string, v: Vec3): void {
  if (!Array.isArray(v) || v.length !== 3 || !Number.isFinite(v[0]) || !Number.isFinite(v[1]) || !Number.isFinite(v[2])) {
    throw new RangeError(`${label} must be a finite Vec3 tuple.`);
  }
}

function vecAdd(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function vecSub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function vecScale(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}

function vecDot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function vecCross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
}

function vecLen(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

function vecDist(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function vecNormalize(a: Vec3, fallback: Vec3 = [0, 1, 0]): Vec3 {
  const l = vecLen(a);
  return l <= EPS ? fallback : [a[0] / l, a[1] / l, a[2] / l];
}

function vecLerp(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function quatNormalize(q: Quat): Quat {
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  return l <= EPS ? [0, 0, 0, 1] : [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

function quatMul(a: Quat, b: Quat): Quat {
  return [
    a[0] * b[3] + a[3] * b[0] + a[1] * b[2] - a[2] * b[1],
    a[1] * b[3] + a[3] * b[1] + a[2] * b[0] - a[0] * b[2],
    a[2] * b[3] + a[3] * b[2] + a[0] * b[1] - a[1] * b[0],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
  ];
}

function rotateVecByQuat(v: Vec3, q: Quat): Vec3 {
  const [qx, qy, qz, qw] = q;
  const ix = qw * v[0] + qy * v[2] - qz * v[1];
  const iy = qw * v[1] + qz * v[0] - qx * v[2];
  const iz = qw * v[2] + qx * v[1] - qy * v[0];
  const iw = -qx * v[0] - qy * v[1] - qz * v[2];
  return [
    ix * qw + iw * -qx + iy * -qz - iz * -qy,
    iy * qw + iw * -qy + iz * -qx - ix * -qz,
    iz * qw + iw * -qz + ix * -qy - iy * -qx
  ];
}

function quatFromAxisAngle(axis: Vec3, angleRad: number): Quat {
  const u = vecNormalize(axis);
  const half = angleRad * 0.5;
  const s = Math.sin(half);
  return quatNormalize([u[0] * s, u[1] * s, u[2] * s, Math.cos(half)]);
}

function quatFromUnitVectors(from: Vec3, to: Vec3): Quat {
  const d = clamp(vecDot(from, to), -1, 1);
  if (d > 1 - 1e-10) return [0, 0, 0, 1];
  if (d < -1 + 1e-10) {
    const ortho: Vec3 = Math.abs(from[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const axis = vecNormalize(vecCross(from, ortho));
    return [axis[0], axis[1], axis[2], 0];
  }
  const c = vecCross(from, to);
  const w = Math.sqrt((1 + d) * 0.5);
  const s = 0.5 / w;
  return quatNormalize([c[0] * s, c[1] * s, c[2] * s, w]);
}

function slerpVec3Dir(a: Vec3, b: Vec3, t: number): Vec3 {
  const ua = vecNormalize(a);
  const ub = vecNormalize(b);
  const dot = clamp(vecDot(ua, ub), -1, 1);
  if (dot > 0.9999) return ub;
  const angle = Math.acos(dot);
  const q = quatFromUnitVectors(ua, ub);
  let axis: Vec3 = [q[0], q[1], q[2]];
  const axisLen = vecLen(axis);
  if (axisLen <= EPS) return ub;
  axis = vecScale(axis, 1 / axisLen);
  return vecNormalize(rotateVecByQuat(ua, quatFromAxisAngle(axis, angle * clamp(t, 0, 1))));
}

/* ========================================================================= */
/* Part A — ProceduralCreatureGait (`ProceduralGaitController`)              */
/* ========================================================================= */

export type ProceduralGaitPattern =
  | "quadruped"
  | "alternating-tripod"
  | "alternating-tetrapod"
  | "biped-mech";

export interface ProceduralGaitSurfaceHit {
  readonly point: Vec3;
  readonly normal: Vec3;
}

export type ProceduralGaitSurfaceQuery = (
  worldPoint: Vec3,
  rayDirection: Vec3
) => ProceduralGaitSurfaceHit | undefined;

export interface ProceduralGaitObstacle {
  readonly center: Vec3;
  readonly radius: number;
}

export interface ProceduralGaitLegConfig {
  readonly id: string;
  readonly side: "left" | "right";
  readonly pairIndex: number;
  readonly group: number;
  readonly hipOffset: Vec3;
  readonly restFootOffset: Vec3;
  readonly upperLength: number;
  readonly lowerLength: number;
}

export interface ProceduralGaitOptions {
  /** Total leg count (>= 2; e.g., 2 biped-mech, 4 quadruped, 6 spider alternating-tripod, 8 arachnid). */
  readonly legs: number;
  /** Gait coordination pattern. */
  readonly gait: ProceduralGaitPattern;
  /** Enable full 3D surface-normal body alignment for vertical walls & overhangs (default false). */
  readonly climbWalls?: boolean;
  /** Peak parabolic step lift height in meters (default 0.22). */
  readonly stepHeight?: number;
  /** Stride error distance in meters that triggers a step (default 0.35). */
  readonly stepTriggerDistance?: number;
  /** Duration of a single swing phase in seconds (default 0.22). */
  readonly stepDuration?: number;
  /** Dynamic body roll/pitch/heave flex multiplier (>= 0, default 0.35). */
  readonly bodyFlex?: number;
  /** Nominal body clearance above support plane in meters (default 0.55). */
  readonly bodyClearance?: number;
  /** Body length along local Z for auto-generated leg layout (default 1.0). */
  readonly bodyLength?: number;
  /** Body width along local X for auto-generated leg layout (default 0.6). */
  readonly bodyWidth?: number;
  /** Optional explicit leg layouts overriding auto-generation. */
  readonly legConfigs?: readonly ProceduralGaitLegConfig[];
}

export interface ProceduralGaitInput {
  readonly bodyPosition: Vec3;
  readonly bodyVelocity: Vec3;
  readonly headingRad: number;
  readonly dt: number;
  readonly surfaceQuery?: ProceduralGaitSurfaceQuery;
  readonly obstacles?: readonly ProceduralGaitObstacle[];
}

export interface ProceduralGaitLegState {
  readonly id: string;
  readonly side: "left" | "right";
  readonly group: number;
  readonly grounded: boolean;
  readonly swingProgress: number;
  readonly strideError: number;
  readonly stepCount: number;
  readonly hip: Vec3;
  readonly knee: Vec3;
  readonly foot: Vec3;
  readonly surfaceNormal: Vec3;
  readonly kneeSwivelRad: number;
}

export interface ProceduralGaitState {
  readonly time: number;
  readonly gait: ProceduralGaitPattern;
  readonly bodyPosition: Vec3;
  readonly bodyRotation: Quat;
  readonly bodyUp: Vec3;
  readonly rollRad: number;
  readonly pitchRad: number;
  readonly heaveOffset: number;
  readonly groundedLegCount: number;
  readonly activeGroup: number | null;
  readonly totalSteps: number;
  readonly legs: readonly ProceduralGaitLegState[];
}

interface InternalGaitLeg {
  readonly config: ProceduralGaitLegConfig;
  initialized: boolean;
  grounded: boolean;
  swingProgress: number;
  stepStart: Vec3;
  stepTarget: Vec3;
  footPosition: Vec3;
  surfaceNormal: Vec3;
  stepCount: number;
}

const VALID_GAITS: ReadonlySet<ProceduralGaitPattern> = new Set([
  "quadruped",
  "alternating-tripod",
  "alternating-tetrapod",
  "biped-mech"
]);

function minLegsForGait(gait: ProceduralGaitPattern): number {
  switch (gait) {
    case "biped-mech":
      return 2;
    case "quadruped":
      return 4;
    case "alternating-tripod":
      return 6;
    case "alternating-tetrapod":
      return 4;
  }
}

function groupCountForGait(gait: ProceduralGaitPattern, legCount: number): number {
  switch (gait) {
    case "biped-mech":
    case "quadruped":
    case "alternating-tripod":
      return 2;
    case "alternating-tetrapod":
      return legCount >= 6 ? 3 : 4;
  }
}

function generateDefaultLegs(
  legCount: number,
  gait: ProceduralGaitPattern,
  bodyLength: number,
  bodyWidth: number,
  bodyClearance: number
): ProceduralGaitLegConfig[] {
  const pairCount = Math.ceil(legCount / 2);
  const numGroups = groupCountForGait(gait, legCount);
  const lateralStance = gait === "biped-mech" ? bodyWidth * 0.45 : bodyWidth * 1.15;
  const upperLen = Math.max(0.35, bodyClearance * 0.85 + lateralStance * 0.35);
  const lowerLen = Math.max(0.4, bodyClearance * 0.95 + lateralStance * 0.35);
  const legs: ProceduralGaitLegConfig[] = [];

  for (let i = 0; i < legCount; i += 1) {
    const pairIndex = Math.floor(i / 2);
    const side: "left" | "right" = i % 2 === 0 ? "left" : "right";
    const sideSign = side === "left" ? -1 : 1;
    const zFrac = pairCount === 1 ? 0 : 0.5 - pairIndex / (pairCount - 1);
    const zHip = zFrac * bodyLength;
    const zFoot = zFrac * bodyLength * (gait === "biped-mech" ? 1 : 1.35);

    let group: number;
    if (gait === "alternating-tetrapod" && numGroups === 4) {
      group = (pairIndex * 2 + (side === "right" ? 1 : 0)) % 4;
    } else if (gait === "alternating-tetrapod") {
      group = (pairIndex + (side === "right" ? 1 : 0)) % 3;
    } else {
      group = (pairIndex + (side === "right" ? 1 : 0)) % 2;
    }

    legs.push({
      id: `${side === "left" ? "L" : "R"}${pairIndex}`,
      side,
      pairIndex,
      group,
      hipOffset: [sideSign * bodyWidth * 0.5, 0, zHip],
      restFootOffset: [sideSign * lateralStance, -bodyClearance, zFoot],
      upperLength: upperLen,
      lowerLength: lowerLen
    });
  }
  return legs;
}

/**
 * Zero-clip procedural multi-leg creature gait controller with stride-error
 * triggers, tripod/tetrapod/quadruped/mech group interlock, parabolic lift with
 * knee-swivel obstacle avoidance, body roll/pitch flex, and wall-climbing alignment.
 */
export class ProceduralGaitController {
  readonly gait: ProceduralGaitPattern;
  readonly climbWalls: boolean;
  private readonly stepHeight: number;
  private readonly stepTriggerDistance: number;
  private readonly stepDuration: number;
  private readonly bodyFlex: number;
  private readonly bodyClearance: number;
  private readonly numGroups: number;
  private readonly legs: InternalGaitLeg[];

  private elapsedTime = 0;
  private bodyUp: Vec3 = [0, 1, 0];
  private lastSteppedGroup = -1;
  private rollRad = 0;
  private pitchRad = 0;
  private heaveOffset = 0;
  private totalSteps = 0;

  constructor(options: ProceduralGaitOptions) {
    if (!VALID_GAITS.has(options.gait)) {
      throw new RangeError(`ProceduralGaitController: unknown gait "${String(options.gait)}".`);
    }
    const minLegs = minLegsForGait(options.gait);
    if (!Number.isInteger(options.legs) || options.legs < minLegs) {
      throw new RangeError(
        `ProceduralGaitController: gait "${options.gait}" requires an integer leg count >= ${minLegs}.`
      );
    }

    const stepHeight = options.stepHeight ?? 0.22;
    const stepTriggerDistance = options.stepTriggerDistance ?? 0.35;
    const stepDuration = options.stepDuration ?? 0.22;
    const bodyFlex = options.bodyFlex ?? 0.35;
    const bodyClearance = options.bodyClearance ?? 0.55;
    const bodyLength = options.bodyLength ?? 1.0;
    const bodyWidth = options.bodyWidth ?? 0.6;

    if (!Number.isFinite(stepHeight) || stepHeight <= 0) {
      throw new RangeError("ProceduralGaitController: stepHeight must be finite and positive.");
    }
    if (!Number.isFinite(stepTriggerDistance) || stepTriggerDistance <= 0) {
      throw new RangeError("ProceduralGaitController: stepTriggerDistance must be finite and positive.");
    }
    if (!Number.isFinite(stepDuration) || stepDuration <= 0) {
      throw new RangeError("ProceduralGaitController: stepDuration must be finite and positive.");
    }
    if (!Number.isFinite(bodyFlex) || bodyFlex < 0) {
      throw new RangeError("ProceduralGaitController: bodyFlex must be finite and non-negative.");
    }
    if (!Number.isFinite(bodyClearance) || bodyClearance <= 0) {
      throw new RangeError("ProceduralGaitController: bodyClearance must be finite and positive.");
    }
    if (!Number.isFinite(bodyLength) || bodyLength <= 0 || !Number.isFinite(bodyWidth) || bodyWidth <= 0) {
      throw new RangeError("ProceduralGaitController: bodyLength and bodyWidth must be finite and positive.");
    }

    this.gait = options.gait;
    this.climbWalls = options.climbWalls ?? false;
    this.stepHeight = stepHeight;
    this.stepTriggerDistance = stepTriggerDistance;
    this.stepDuration = stepDuration;
    this.bodyFlex = bodyFlex;
    this.bodyClearance = bodyClearance;

    const configs = options.legConfigs
      ? [...options.legConfigs]
      : generateDefaultLegs(options.legs, options.gait, bodyLength, bodyWidth, bodyClearance);

    if (configs.length !== options.legs) {
      throw new RangeError("ProceduralGaitController: legConfigs length must match options.legs.");
    }

    let maxGroup = 0;
    for (const c of configs) {
      if (c.upperLength <= 0 || c.lowerLength <= 0 || !Number.isFinite(c.upperLength) || !Number.isFinite(c.lowerLength)) {
        throw new RangeError(`ProceduralGaitController: leg "${c.id}" segment lengths must be positive.`);
      }
      if (!Number.isInteger(c.group) || c.group < 0) {
        throw new RangeError(`ProceduralGaitController: leg "${c.id}" group must be a non-negative integer.`);
      }
      if (c.group > maxGroup) maxGroup = c.group;
    }
    this.numGroups = Math.max(groupCountForGait(options.gait, options.legs), maxGroup + 1);

    this.legs = configs.map((config) => ({
      config,
      initialized: false,
      grounded: true,
      swingProgress: 0,
      stepStart: [0, 0, 0],
      stepTarget: [0, 0, 0],
      footPosition: [0, 0, 0],
      surfaceNormal: [0, 1, 0],
      stepCount: 0
    }));
  }

  step(input: ProceduralGaitInput): ProceduralGaitState {
    assertFiniteVec3("ProceduralGaitInput.bodyPosition", input.bodyPosition);
    assertFiniteVec3("ProceduralGaitInput.bodyVelocity", input.bodyVelocity);
    if (!Number.isFinite(input.headingRad)) {
      throw new RangeError("ProceduralGaitInput.headingRad must be finite.");
    }
    if (!Number.isFinite(input.dt) || input.dt <= 0) {
      throw new RangeError("ProceduralGaitInput.dt must be finite and positive.");
    }

    this.elapsedTime += input.dt;

    // 1. Update body surface normal (wall-climbing alignment when enabled).
    const downDir = vecScale(this.bodyUp, -1);
    if (this.climbWalls && input.surfaceQuery) {
      const centerHit = input.surfaceQuery(input.bodyPosition, downDir);
      if (centerHit) {
        const alignAlpha = 1 - Math.exp(-14 * input.dt);
        this.bodyUp = slerpVec3Dir(this.bodyUp, vecNormalize(centerHit.normal), alignAlpha);
      }
    } else if (!this.climbWalls) {
      this.bodyUp = [0, 1, 0];
    }

    // Build orthonormal body basis from bodyUp and headingRad.
    const upTilt = quatFromUnitVectors([0, 1, 0], this.bodyUp);
    const headingQ = quatFromAxisAngle([0, 1, 0], input.headingRad);
    const baseBodyRot = quatNormalize(quatMul(upTilt, headingQ));

    const worldFromLocalOffset = (offset: Vec3): Vec3 =>
      vecAdd(input.bodyPosition, rotateVecByQuat(offset, baseBodyRot));

    const projectToSurface = (candidate: Vec3): ProceduralGaitSurfaceHit => {
      if (input.surfaceQuery) {
        const probeOrigin = vecAdd(candidate, vecScale(this.bodyUp, this.bodyClearance * 1.2));
        const hit = input.surfaceQuery(probeOrigin, vecScale(this.bodyUp, -1));
        if (hit) {
          return { point: hit.point, normal: vecNormalize(hit.normal) };
        }
      }
      // Default horizontal ground plane at y = 0.
      return { point: [candidate[0], 0, candidate[2]], normal: [0, 1, 0] };
    };

    // 2. Compute ideal foot targets with velocity lead prediction & stride errors.
    const leadVec = vecScale(input.bodyVelocity, this.stepDuration * 0.55);
    const idealHits: ProceduralGaitSurfaceHit[] = [];
    const strideErrors: number[] = [];

    for (let i = 0; i < this.legs.length; i += 1) {
      const leg = this.legs[i]!;
      const restWorld = worldFromLocalOffset(leg.config.restFootOffset);
      if (!leg.initialized) {
        const initHit = projectToSurface(restWorld);
        leg.footPosition = initHit.point;
        leg.stepStart = initHit.point;
        leg.stepTarget = initHit.point;
        leg.surfaceNormal = initHit.normal;
        leg.grounded = true;
        leg.swingProgress = 0;
        leg.initialized = true;
      }

      const leadTarget = vecAdd(restWorld, leadVec);
      const hit = projectToSurface(leadTarget);
      idealHits.push(hit);
      strideErrors.push(vecDist(leg.footPosition, hit.point));
    }

    // 3. Advance currently swinging legs.
    let activeGroup: number | null = null;
    for (let i = 0; i < this.legs.length; i += 1) {
      const leg = this.legs[i]!;
      if (!leg.grounded) {
        leg.swingProgress += input.dt / this.stepDuration;
        leg.stepTarget = idealHits[i]!.point;
        leg.surfaceNormal = idealHits[i]!.normal;
        if (leg.swingProgress >= 1) {
          leg.swingProgress = 0;
          leg.grounded = true;
          leg.footPosition = leg.stepTarget;
        } else {
          activeGroup = leg.config.group;
        }
      }
    }

    // 4. Deterministic group-interlocked stride-error step triggers.
    if (activeGroup === null) {
      let chosenGroup: number | null = null;
      // Round-robin search starting strictly after `lastSteppedGroup` guarantees deterministic alternation.
      for (let offset = 1; offset <= this.numGroups; offset += 1) {
        const candidateGroup = (this.lastSteppedGroup + offset) % this.numGroups;
        let maxErrInGroup = 0;
        for (let i = 0; i < this.legs.length; i += 1) {
          if (this.legs[i]!.config.group !== candidateGroup) continue;
          if (strideErrors[i]! > maxErrInGroup) maxErrInGroup = strideErrors[i]!;
        }
        if (maxErrInGroup >= this.stepTriggerDistance) {
          chosenGroup = candidateGroup;
          break;
        }
      }

      if (chosenGroup !== null) {
        this.lastSteppedGroup = chosenGroup;
        activeGroup = chosenGroup;
        for (let i = 0; i < this.legs.length; i += 1) {
          const leg = this.legs[i]!;
          if (leg.config.group !== chosenGroup) continue;
          if (strideErrors[i]! >= this.stepTriggerDistance * 0.45) {
            leg.grounded = false;
            leg.swingProgress = 0;
            leg.stepStart = leg.footPosition;
            leg.stepTarget = idealHits[i]!.point;
            leg.surfaceNormal = idealHits[i]!.normal;
            leg.stepCount += 1;
            this.totalSteps += 1;
          }
        }
      }
    }

    // 5. Refine wall-climbing normal from grounded contact normals + compute body roll/pitch flex.
    let normalAccum: Vec3 = [0, 0, 0];
    let groundedCount = 0;
    let leftHeightSum = 0, leftCount = 0;
    let rightHeightSum = 0, rightCount = 0;
    let frontHeightSum = 0, frontCount = 0;
    let rearHeightSum = 0, rearCount = 0;

    for (let i = 0; i < this.legs.length; i += 1) {
      const leg = this.legs[i]!;
      const rel = vecSub(leg.footPosition, input.bodyPosition);
      const localHeight = vecDot(rel, this.bodyUp);
      if (leg.config.side === "left") {
        leftHeightSum += localHeight;
        leftCount += 1;
      } else {
        rightHeightSum += localHeight;
        rightCount += 1;
      }
      if (leg.config.hipOffset[2] >= 0) {
        frontHeightSum += localHeight;
        frontCount += 1;
      } else {
        rearHeightSum += localHeight;
        rearCount += 1;
      }
      if (leg.grounded) {
        groundedCount += 1;
        normalAccum = vecAdd(normalAccum, leg.surfaceNormal);
      }
    }

    if (this.climbWalls && groundedCount > 0 && vecLen(normalAccum) > EPS) {
      const targetNormal = vecNormalize(normalAccum);
      const alignAlpha = 1 - Math.exp(-10 * input.dt);
      this.bodyUp = slerpVec3Dir(this.bodyUp, targetNormal, alignAlpha);
    }

    const leftAvg = leftCount > 0 ? leftHeightSum / leftCount : 0;
    const rightAvg = rightCount > 0 ? rightHeightSum / rightCount : 0;
    const frontAvg = frontCount > 0 ? frontHeightSum / frontCount : 0;
    const rearAvg = rearCount > 0 ? rearHeightSum / rearCount : 0;

    const airborneFrac = 1 - groundedCount / this.legs.length;
    const targetRoll = clamp((leftAvg - rightAvg) * this.bodyFlex * 0.65, -0.35, 0.35);
    const targetPitch = clamp((rearAvg - frontAvg) * this.bodyFlex * 0.65, -0.35, 0.35);
    const targetHeave = airborneFrac * this.stepHeight * 0.25 * this.bodyFlex;

    const flexAlpha = 1 - Math.exp(-12 * input.dt);
    this.rollRad += (targetRoll - this.rollRad) * flexAlpha;
    this.pitchRad += (targetPitch - this.pitchRad) * flexAlpha;
    this.heaveOffset += (targetHeave - this.heaveOffset) * flexAlpha;

    const finalUpTilt = quatFromUnitVectors([0, 1, 0], this.bodyUp);
    const flexQ = quatMul(quatFromAxisAngle([1, 0, 0], this.pitchRad), quatFromAxisAngle([0, 0, 1], this.rollRad));
    const bodyRotation = quatNormalize(quatMul(quatMul(finalUpTilt, headingQ), flexQ));
    const flexedBodyPos = vecAdd(input.bodyPosition, vecScale(this.bodyUp, this.heaveOffset));

    // 6. Evaluate parabolic swing arcs, knee-swivel obstacle avoidance, and two-bone IK per leg.
    const obstacles = input.obstacles ?? [];
    const legStates: ProceduralGaitLegState[] = this.legs.map((leg, i) => {
      const hip = vecAdd(flexedBodyPos, rotateVecByQuat(leg.config.hipOffset, bodyRotation));

      let footPos = leg.footPosition;
      let obstacleLiftBoost = 0;
      let kneeSwivelRad = 0;

      if (!leg.grounded) {
        const s = clamp(leg.swingProgress, 0, 1);
        const smoothS = s * s * (3 - 2 * s);
        const chord = vecLerp(leg.stepStart, leg.stepTarget, smoothS);
        let lift = 4 * s * (1 - s) * this.stepHeight;

        // Check obstacle clearance along swing arc.
        for (const obs of obstacles) {
          const toChord = vecSub(chord, obs.center);
          const dist = vecLen(toChord);
          const clearance = obs.radius + 0.12;
          if (dist < clearance) {
            obstacleLiftBoost = Math.max(obstacleLiftBoost, (clearance - dist) * 1.15);
          }
        }
        footPos = vecAdd(chord, vecScale(leg.surfaceNormal, lift + obstacleLiftBoost));
        leg.footPosition = footPos;
      }

      // Compute natural knee pole (upward + outward for crawlers; forward for biped-mech).
      const sideLocal: Vec3 = leg.config.side === "left" ? [-1, 0, 0] : [1, 0, 0];
      const basePoleLocal: Vec3 =
        this.gait === "biped-mech"
          ? [sideLocal[0] * 0.15, 0.35, 1.0]
          : [sideLocal[0] * 0.75, 1.0, 0.15];
      let poleDir = vecNormalize(rotateVecByQuat(basePoleLocal, bodyRotation));

      // Knee-swivel obstacle avoidance: swivel knee away from any nearby obstacle sphere.
      const chordAxis = vecNormalize(vecSub(footPos, hip), vecScale(this.bodyUp, -1));
      const midApprox = vecAdd(vecLerp(hip, footPos, 0.5), vecScale(poleDir, leg.config.upperLength * 0.45));
      for (const obs of obstacles) {
        const delta = vecSub(midApprox, obs.center);
        const dist = vecLen(delta);
        const safeDist = obs.radius + 0.25;
        if (dist < safeDist) {
          const away = vecNormalize(delta, this.bodyUp);
          const cross = vecCross(poleDir, away);
          const sign = vecDot(cross, chordAxis) >= 0 ? 1 : -1;
          const swivel = sign * clamp((safeDist - dist) / safeDist, 0, 1) * 1.15;
          kneeSwivelRad += swivel;
        }
      }
      if (Math.abs(kneeSwivelRad) > EPS) {
        poleDir = vecNormalize(rotateVecByQuat(poleDir, quatFromAxisAngle(chordAxis, kneeSwivelRad)));
      }

      const midGuess = vecAdd(hip, vecScale(vecNormalize(vecAdd(vecSub(footPos, hip), poleDir)), leg.config.upperLength));
      const endGuess = vecAdd(midGuess, vecScale(vecNormalize(vecSub(footPos, midGuess)), leg.config.lowerLength));
      const polePoint = vecAdd(vecLerp(hip, footPos, 0.5), vecScale(poleDir, 1.2));

      const ik = solveTwoBoneIk({
        root: hip,
        mid: midGuess,
        end: endGuess,
        target: footPos,
        pole: polePoint,
        weight: 1,
        allowStretch: false
      });

      return {
        id: leg.config.id,
        side: leg.config.side,
        group: leg.config.group,
        grounded: leg.grounded,
        swingProgress: leg.swingProgress,
        strideError: strideErrors[i]!,
        stepCount: leg.stepCount,
        hip,
        knee: ik.mid,
        foot: ik.end,
        surfaceNormal: leg.surfaceNormal,
        kneeSwivelRad
      };
    });

    return {
      time: this.elapsedTime,
      gait: this.gait,
      bodyPosition: flexedBodyPos,
      bodyRotation,
      bodyUp: this.bodyUp,
      rollRad: this.rollRad,
      pitchRad: this.pitchRad,
      heaveOffset: this.heaveOffset,
      groundedLegCount: groundedCount,
      activeGroup,
      totalSteps: this.totalSteps,
      legs: legStates
    };
  }

  reset(): void {
    this.elapsedTime = 0;
    this.bodyUp = [0, 1, 0];
    this.lastSteppedGroup = -1;
    this.rollRad = 0;
    this.pitchRad = 0;
    this.heaveOffset = 0;
    this.totalSteps = 0;
    for (const leg of this.legs) {
      leg.initialized = false;
      leg.grounded = true;
      leg.swingProgress = 0;
      leg.stepCount = 0;
      leg.surfaceNormal = [0, 1, 0];
    }
  }
}

export function createProceduralGaitController(options: ProceduralGaitOptions): ProceduralGaitController {
  return new ProceduralGaitController(options);
}

/* ========================================================================= */
/* Part B — Unified Transform Locomotion (`TransformLocomotionController`)   */
/* ========================================================================= */

export type TransformLocomotionMode = "run" | "drift" | "climb" | "glide" | "fly";

export type TransformLocomotionStateId =
  | "run"
  | "drift"
  | "climb"
  | "crestVault"
  | "glide"
  | "fly";

export interface TransformLocomotionOptions {
  /** Enabled locomotion modes (default all 5: run, drift, climb, glide, fly). */
  readonly modes?: readonly TransformLocomotionMode[];
  /** Fixed simulation frequency in Hz (default 100). */
  readonly fixedHz?: number;
  /** Minimum wall slope angle from vertical up (degrees, in [15, 89]) to magnetically latch climb (default 45). */
  readonly wallLatchAngleDeg?: number;
  /** Enable automatic rim crest-over vault when climbing clears a ledge lip (default true). */
  readonly crestVault?: boolean;
  /** Named wing-fold rig/bone group controlled by `wingFoldWeight` (default `"wingFoldRig"`). */
  readonly wingFoldRig?: string;
  readonly runSpeed?: number;
  readonly driftSlipFactor?: number;
  readonly climbSpeed?: number;
  readonly crestVaultDuration?: number;
  readonly glideSpeed?: number;
  readonly flySpeed?: number;
  readonly boostMultiplier?: number;
  readonly blendRateHz?: number;
  readonly gravity?: number;
  readonly initialPosition?: Vec3;
  readonly initialHeadingRad?: number;
}

export interface TransformLocomotionSurfaceProbe {
  readonly grounded?: boolean;
  readonly groundHeight?: number;
  readonly groundNormal?: Vec3;
  /** True when the forward wall sensor detects a climbable wall. */
  readonly wallContact?: boolean;
  /** Outward surface normal of the contacted wall. */
  readonly wallNormal?: Vec3;
  /** Contact point on the wall. */
  readonly wallPoint?: Vec3;
  /** True when climbing and the upper clearance probe detects the top rim of the wall. */
  readonly rimDetected?: boolean;
  /** World-space landing point atop the rim for `crestVault`. */
  readonly rimTopPoint?: Vec3;
}

export interface TransformLocomotionInput {
  readonly dt: number;
  /** Stick forward/backward input in [-1, 1]. */
  readonly moveForward?: number;
  /** Stick right/left turn/strafe input in [-1, 1]. */
  readonly moveRight?: number;
  /** Engage drift slide while running. */
  readonly drift?: boolean;
  /** Jump / launch impulse. */
  readonly jump?: boolean;
  /** Deploy wings into glide/fly mode (or maintain airborne wing deployment). */
  readonly deployWings?: boolean;
  /** Engage boost thrust (accelerates run or transitions glide -> powered fly). */
  readonly boost?: boolean;
  /** Flight pitch input in [-1, 1] (negative = dive, positive = climb). */
  readonly pitchInput?: number;
  /** Flight roll input in [-1, 1]. */
  readonly rollInput?: number;
  readonly surface?: TransformLocomotionSurfaceProbe;
}

export interface TransformLocomotionState {
  readonly time: number;
  readonly fixedHz: number;
  readonly fixedStepsExecuted: number;
  readonly mode: TransformLocomotionStateId;
  readonly previousMode: TransformLocomotionStateId;
  readonly wingFoldRig: string;
  /** Smooth wing deployment weight in [0, 1]: 0 = folded flush, 1 = fully deployed. */
  readonly wingFoldWeight: number;
  /** Smooth normalized pose blend weights across all locomotion states (sum === 1). */
  readonly poseWeights: Readonly<Record<TransformLocomotionStateId, number>>;
  readonly position: Vec3;
  readonly velocity: Vec3;
  readonly speed: number;
  readonly rotation: Quat;
  readonly headingRad: number;
  readonly magneticSurfaceNormal: Vec3;
  readonly vaultProgress: number;
  readonly bankAngleRad: number;
  readonly pitchAngleRad: number;
  readonly rollAngleRad: number;
  readonly driftSlipAngleRad: number;
  readonly diveFactor: number;
  readonly boostFactor: number;
  readonly transitionHistory: readonly TransformLocomotionStateId[];
}

const VALID_TRANSFORM_MODES: ReadonlySet<TransformLocomotionMode> = new Set([
  "run",
  "drift",
  "climb",
  "glide",
  "fly"
]);

const ALL_STATE_IDS: readonly TransformLocomotionStateId[] = [
  "run",
  "drift",
  "climb",
  "crestVault",
  "glide",
  "fly"
];

/**
 * Unified 100 Hz fixed-step transform locomotion controller seamlessly blending
 * a single articulated rig across `run` / `drift` -> magnetic surface-normal
 * `climb` + rim `crestVault` -> deployable wing `glide` / `fly` (bank, dive,
 * boost, roll) with smooth pose and wing-fold blend weights.
 */
export class TransformLocomotionController {
  readonly enabledModes: ReadonlySet<TransformLocomotionMode>;
  readonly fixedHz: number;
  readonly wallLatchAngleDeg: number;
  readonly crestVaultEnabled: boolean;
  readonly wingFoldRig: string;

  private readonly fixedDt: number;
  private readonly runSpeed: number;
  private readonly driftSlipFactor: number;
  private readonly climbSpeed: number;
  private readonly crestVaultDuration: number;
  private readonly glideSpeed: number;
  private readonly flySpeed: number;
  private readonly boostMultiplier: number;
  private readonly blendRateHz: number;
  private readonly gravity: number;
  private readonly initialPosition: Vec3;
  private readonly initialHeadingRad: number;

  private accumulator = 0;
  private elapsedTime = 0;
  private fixedStepsExecuted = 0;
  private mode: TransformLocomotionStateId = "run";
  private previousMode: TransformLocomotionStateId = "run";
  private position: Vec3 = [0, 0, 0];
  private velocity: Vec3 = [0, 0, 0];
  private headingRad = 0;
  private surfaceNormal: Vec3 = [0, 1, 0];
  private vaultProgress = 0;
  private vaultStart: Vec3 = [0, 0, 0];
  private vaultEnd: Vec3 = [0, 0, 0];
  private bankAngleRad = 0;
  private pitchAngleRad = 0;
  private rollAngleRad = 0;
  private driftSlipAngleRad = 0;
  private diveFactor = 0;
  private boostFactor = 0;
  private wingFoldWeight = 0;
  private readonly poseWeights: Record<TransformLocomotionStateId, number> = {
    run: 1,
    drift: 0,
    climb: 0,
    crestVault: 0,
    glide: 0,
    fly: 0
  };
  private readonly history: TransformLocomotionStateId[] = ["run"];

  constructor(options: TransformLocomotionOptions = {}) {
    const modes = options.modes ?? (["run", "drift", "climb", "glide", "fly"] as const);
    if (!Array.isArray(modes) || modes.length === 0) {
      throw new RangeError("TransformLocomotionController requires at least one mode.");
    }
    for (const m of modes) {
      if (!VALID_TRANSFORM_MODES.has(m)) {
        throw new RangeError(`TransformLocomotionController: unknown mode "${String(m)}".`);
      }
    }
    this.enabledModes = new Set(modes);

    const fixedHz = options.fixedHz ?? 100;
    const wallLatchAngleDeg = options.wallLatchAngleDeg ?? 45;
    const runSpeed = options.runSpeed ?? 9;
    const driftSlipFactor = options.driftSlipFactor ?? 0.35;
    const climbSpeed = options.climbSpeed ?? 6;
    const crestVaultDuration = options.crestVaultDuration ?? 0.4;
    const glideSpeed = options.glideSpeed ?? 14;
    const flySpeed = options.flySpeed ?? 24;
    const boostMultiplier = options.boostMultiplier ?? 1.65;
    const blendRateHz = options.blendRateHz ?? 10;
    const gravity = options.gravity ?? 9.81;

    if (!Number.isFinite(fixedHz) || fixedHz < 10 || fixedHz > 1000) {
      throw new RangeError("TransformLocomotionController: fixedHz must be within [10, 1000].");
    }
    if (!Number.isFinite(wallLatchAngleDeg) || wallLatchAngleDeg < 15 || wallLatchAngleDeg > 89) {
      throw new RangeError("TransformLocomotionController: wallLatchAngleDeg must be within [15, 89].");
    }
    if (!Number.isFinite(runSpeed) || runSpeed <= 0 || !Number.isFinite(climbSpeed) || climbSpeed <= 0) {
      throw new RangeError("TransformLocomotionController: runSpeed and climbSpeed must be positive.");
    }
    if (!Number.isFinite(driftSlipFactor) || driftSlipFactor < 0 || driftSlipFactor > 1) {
      throw new RangeError("TransformLocomotionController: driftSlipFactor must be in [0, 1].");
    }
    if (!Number.isFinite(crestVaultDuration) || crestVaultDuration <= 0) {
      throw new RangeError("TransformLocomotionController: crestVaultDuration must be positive.");
    }
    if (!Number.isFinite(glideSpeed) || glideSpeed <= 0 || !Number.isFinite(flySpeed) || flySpeed <= 0) {
      throw new RangeError("TransformLocomotionController: glideSpeed and flySpeed must be positive.");
    }
    if (!Number.isFinite(boostMultiplier) || boostMultiplier < 1) {
      throw new RangeError("TransformLocomotionController: boostMultiplier must be >= 1.");
    }
    if (!Number.isFinite(blendRateHz) || blendRateHz <= 0) {
      throw new RangeError("TransformLocomotionController: blendRateHz must be positive.");
    }
    if (!Number.isFinite(gravity) || gravity < 0) {
      throw new RangeError("TransformLocomotionController: gravity must be non-negative.");
    }

    const initPos = options.initialPosition ?? ([0, 0, 0] as Vec3);
    assertFiniteVec3("TransformLocomotionOptions.initialPosition", initPos);
    const initHeading = options.initialHeadingRad ?? 0;
    if (!Number.isFinite(initHeading)) {
      throw new RangeError("TransformLocomotionOptions.initialHeadingRad must be finite.");
    }

    this.fixedHz = fixedHz;
    this.fixedDt = 1 / fixedHz;
    this.wallLatchAngleDeg = wallLatchAngleDeg;
    this.crestVaultEnabled = options.crestVault ?? true;
    this.wingFoldRig = options.wingFoldRig ?? "wingFoldRig";
    this.runSpeed = runSpeed;
    this.driftSlipFactor = driftSlipFactor;
    this.climbSpeed = climbSpeed;
    this.crestVaultDuration = crestVaultDuration;
    this.glideSpeed = glideSpeed;
    this.flySpeed = flySpeed;
    this.boostMultiplier = boostMultiplier;
    this.blendRateHz = blendRateHz;
    this.gravity = gravity;
    this.initialPosition = [initPos[0], initPos[1], initPos[2]];
    this.initialHeadingRad = initHeading;

    this.reset();
  }

  private transitionTo(next: TransformLocomotionStateId): void {
    if (next === this.mode) return;
    this.previousMode = this.mode;
    this.mode = next;
    this.history.push(next);
  }

  step(input: TransformLocomotionInput): TransformLocomotionState {
    if (!Number.isFinite(input.dt) || input.dt <= 0) {
      throw new RangeError("TransformLocomotionController.step: dt must be finite and positive.");
    }
    const moveForward = clamp(input.moveForward ?? 0, -1, 1);
    const moveRight = clamp(input.moveRight ?? 0, -1, 1);
    const pitchInput = clamp(input.pitchInput ?? 0, -1, 1);
    const rollInput = clamp(input.rollInput ?? 0, -1, 1);
    if (
      !Number.isFinite(moveForward) ||
      !Number.isFinite(moveRight) ||
      !Number.isFinite(pitchInput) ||
      !Number.isFinite(rollInput)
    ) {
      throw new RangeError("TransformLocomotionController.step: control axes must be finite.");
    }

    this.accumulator = Math.min(this.accumulator + input.dt, 0.5);
    const maxSubsteps = 50;
    let steps = 0;
    while (this.accumulator + 1e-12 >= this.fixedDt && steps < maxSubsteps) {
      this.stepFixed(this.fixedDt, moveForward, moveRight, pitchInput, rollInput, input);
      this.accumulator = Math.max(0, this.accumulator - this.fixedDt);
      steps += 1;
    }

    return this.getState();
  }

  private stepFixed(
    h: number,
    moveForward: number,
    moveRight: number,
    pitchInput: number,
    rollInput: number,
    input: TransformLocomotionInput
  ): void {
    this.elapsedTime += h;
    this.fixedStepsExecuted += 1;

    const surface = input.surface ?? {};
    const grounded = surface.grounded ?? (this.position[1] <= (surface.groundHeight ?? 0) + 0.05);
    const groundHeight = surface.groundHeight ?? 0;
    const groundNormal = surface.groundNormal ? vecNormalize(surface.groundNormal) : ([0, 1, 0] as Vec3);
    const wallNormal = surface.wallNormal ? vecNormalize(surface.wallNormal) : ([0, 0, -1] as Vec3);
    const wallAngleDeg = (Math.acos(clamp(vecDot([0, 1, 0], wallNormal), -1, 1)) * 180) / Math.PI;
    const canLatchWall =
      this.enabledModes.has("climb") &&
      surface.wallContact === true &&
      wallAngleDeg >= this.wallLatchAngleDeg;

    const wantDrift = this.enabledModes.has("drift") && input.drift === true;
    const wantBoost = input.boost === true;
    const wantWings = input.deployWings === true;
    const canFly = this.enabledModes.has("fly");
    const canGlide = this.enabledModes.has("glide");

    // 1. Evaluate state machine transitions.
    if (this.mode === "run" || this.mode === "drift") {
      if (canLatchWall && moveForward > 0.1) {
        this.transitionTo("climb");
      } else if (wantWings && (canFly || canGlide)) {
        this.transitionTo(canFly && (wantBoost || !canGlide || pitchInput >= 0) ? "fly" : "glide");
      } else if (!grounded && input.jump && (canGlide || canFly)) {
        this.transitionTo(canGlide ? "glide" : "fly");
      } else if (this.mode === "run" && wantDrift && vecLen(this.velocity) > 2.0 && Math.abs(moveRight) > 0.15) {
        this.transitionTo("drift");
      } else if (this.mode === "drift" && (!wantDrift || vecLen(this.velocity) < 1.2)) {
        this.transitionTo("run");
      }
    } else if (this.mode === "climb") {
      if (this.crestVaultEnabled && surface.rimDetected === true) {
        const fwd: Vec3 = [Math.sin(this.headingRad), 0, Math.cos(this.headingRad)];
        this.vaultStart = [this.position[0], this.position[1], this.position[2]];
        this.vaultEnd = surface.rimTopPoint
          ? [surface.rimTopPoint[0], surface.rimTopPoint[1], surface.rimTopPoint[2]]
          : vecAdd(vecAdd(this.position, vecScale(fwd, 0.9)), [0, 1.0, 0]);
        this.vaultProgress = 0;
        this.transitionTo("crestVault");
      } else if (wantWings && (canFly || canGlide)) {
        this.transitionTo(canFly && (wantBoost || !canGlide) ? "fly" : "glide");
      } else if (surface.wallContact === false) {
        if (grounded && this.enabledModes.has("run")) this.transitionTo("run");
        else if (canGlide) this.transitionTo("glide");
        else if (canFly) this.transitionTo("fly");
        else this.transitionTo("run");
      }
    } else if (this.mode === "crestVault") {
      this.vaultProgress = clamp(this.vaultProgress + h / this.crestVaultDuration, 0, 1);
      if (this.vaultProgress >= 0.65 && wantWings && (canFly || canGlide)) {
        this.transitionTo(canFly ? "fly" : "glide");
      } else if (this.vaultProgress >= 1) {
        if (wantWings && (canFly || canGlide)) {
          this.transitionTo(canFly ? "fly" : "glide");
        } else if (surface.grounded === false && (canGlide || canFly)) {
          this.transitionTo(canGlide ? "glide" : "fly");
        } else {
          this.transitionTo(this.enabledModes.has("run") ? "run" : Array.from(this.enabledModes)[0]!);
        }
      }
    } else if (this.mode === "glide") {
      if (wantBoost && canFly) {
        this.transitionTo("fly");
      } else if (canLatchWall && !wantWings) {
        this.transitionTo("climb");
      } else if (grounded && !wantWings && this.enabledModes.has("run")) {
        this.transitionTo("run");
      }
    } else if (this.mode === "fly") {
      if (!wantWings && canGlide && !wantBoost && pitchInput <= 0 && !grounded) {
        this.transitionTo("glide");
      } else if (canLatchWall && !wantWings) {
        this.transitionTo("climb");
      } else if (grounded && !wantWings && this.enabledModes.has("run")) {
        this.transitionTo("run");
      }
    }

    // 2. Integrate mode kinematics & smooth auxiliary telemetry.
    const smoothAlpha = 1 - Math.exp(-this.blendRateHz * h);
    let targetNormal: Vec3 = groundNormal;
    let targetWingFold = 0;
    let targetBank = 0;
    let targetPitch = 0;
    let targetRoll = 0;
    let targetDriftSlip = 0;
    let targetDive = 0;
    let targetBoost = wantBoost ? 1 : 0;

    if (this.mode === "run" || this.mode === "drift") {
      const turnRate = this.mode === "drift" ? 2.6 : 2.1;
      this.headingRad += moveRight * turnRate * h;
      const fwd: Vec3 = [Math.sin(this.headingRad), 0, Math.cos(this.headingRad)];
      const right: Vec3 = [Math.cos(this.headingRad), 0, -Math.sin(this.headingRad)];
      const topSpeed = this.runSpeed * (wantBoost ? this.boostMultiplier * 0.85 : 1);
      const desiredSpeed = moveForward * topSpeed;

      let targetVel: Vec3 = vecScale(fwd, desiredSpeed);
      if (this.mode === "drift") {
        targetDriftSlip = clamp(-moveRight * this.driftSlipFactor * 0.85, -0.7, 0.7);
        targetVel = vecAdd(targetVel, vecScale(right, -moveRight * Math.abs(desiredSpeed) * this.driftSlipFactor));
        targetBank = clamp(-moveRight * 0.35, -0.45, 0.45);
      }

      const accelAlpha = 1 - Math.exp(-8 * h);
      this.velocity = vecLerp(this.velocity, targetVel, accelAlpha);
      if (input.jump && grounded) {
        this.velocity = [this.velocity[0], 5.5, this.velocity[2]];
      } else if (!grounded) {
        this.velocity = [this.velocity[0], this.velocity[1] - this.gravity * h, this.velocity[2]];
      } else {
        this.velocity = [this.velocity[0], 0, this.velocity[2]];
      }
      this.position = vecAdd(this.position, vecScale(this.velocity, h));
      if (this.position[1] < groundHeight) {
        this.position = [this.position[0], groundHeight, this.position[2]];
        if (this.velocity[1] < 0) this.velocity = [this.velocity[0], 0, this.velocity[2]];
      }
      targetNormal = groundNormal;
      targetWingFold = 0;
    } else if (this.mode === "climb") {
      // Magnetic surface-normal climbing along wall tangent plane.
      targetNormal = wallNormal;
      const worldUp: Vec3 = [0, 1, 0];
      const climbUp = vecNormalize(vecSub(worldUp, vecScale(wallNormal, vecDot(worldUp, wallNormal))), [0, 1, 0]);
      const climbRight = vecNormalize(vecCross(climbUp, wallNormal), [1, 0, 0]);
      const climbVel = vecAdd(
        vecScale(climbUp, moveForward * this.climbSpeed),
        vecScale(climbRight, moveRight * this.climbSpeed * 0.7)
      );
      this.velocity = vecLerp(this.velocity, climbVel, 1 - Math.exp(-14 * h));
      this.position = vecAdd(this.position, vecScale(this.velocity, h));
      targetWingFold = 0;
    } else if (this.mode === "crestVault") {
      const s = this.vaultProgress;
      const smoothS = s * s * (3 - 2 * s);
      const basePos = vecLerp(this.vaultStart, this.vaultEnd, smoothS);
      const vaultArc = 4 * s * (1 - s) * 0.35;
      const nextPos: Vec3 = [basePos[0], basePos[1] + vaultArc, basePos[2]];
      this.velocity = vecScale(vecSub(nextPos, this.position), 1 / h);
      this.position = nextPos;
      targetNormal = [0, 1, 0];
      targetPitch = -0.35 * Math.sin(Math.PI * s);
      // Pre-deploy wings smoothly if player is launching into flight off the rim.
      targetWingFold = wantWings ? smoothS : 0;
    } else if (this.mode === "glide" || this.mode === "fly") {
      targetNormal = [0, 1, 0];
      targetWingFold = 1;
      const steer = clamp(moveRight + rollInput * 0.65, -1, 1);
      targetBank = clamp(-steer * 0.85, -1.1, 1.1);
      targetRoll = clamp(this.rollAngleRad + rollInput * 3.2 * h, -Math.PI, Math.PI);
      if (Math.abs(rollInput) < 0.05) {
        targetRoll = targetBank;
      }
      targetPitch = clamp(pitchInput * 0.75, -0.95, 0.85);
      targetDive = clamp(-pitchInput, 0, 1);

      this.headingRad += steer * (this.mode === "fly" ? 1.85 : 1.35) * h;
      const baseAirSpeed = this.mode === "fly" ? this.flySpeed : this.glideSpeed;
      const diveBoost = 1 + targetDive * 0.55;
      const throttle = this.mode === "fly" && wantBoost ? this.boostMultiplier : 1;
      const targetSpeed = baseAirSpeed * diveBoost * throttle;

      const cosP = Math.cos(targetPitch);
      const sinP = Math.sin(targetPitch);
      const airDir: Vec3 = [
        Math.sin(this.headingRad) * cosP,
        sinP - (this.mode === "glide" ? 0.14 : 0),
        Math.cos(this.headingRad) * cosP
      ];
      const desiredVel = vecScale(vecNormalize(airDir), targetSpeed);
      this.velocity = vecLerp(this.velocity, desiredVel, 1 - Math.exp(-6 * h));
      this.position = vecAdd(this.position, vecScale(this.velocity, h));
      if (this.position[1] < groundHeight) {
        this.position = [this.position[0], groundHeight, this.position[2]];
      }
    }

    // 3. Smooth magnetic normal, wing fold, attitude, and pose blend weights.
    this.surfaceNormal = slerpVec3Dir(this.surfaceNormal, targetNormal, 1 - Math.exp(-12 * h));
    this.wingFoldWeight = clamp(this.wingFoldWeight + (targetWingFold - this.wingFoldWeight) * smoothAlpha, 0, 1);
    this.bankAngleRad += (targetBank - this.bankAngleRad) * smoothAlpha;
    this.pitchAngleRad += (targetPitch - this.pitchAngleRad) * smoothAlpha;
    this.rollAngleRad += (targetRoll - this.rollAngleRad) * smoothAlpha;
    this.driftSlipAngleRad += (targetDriftSlip - this.driftSlipAngleRad) * smoothAlpha;
    this.diveFactor += (targetDive - this.diveFactor) * smoothAlpha;
    this.boostFactor += (targetBoost - this.boostFactor) * smoothAlpha;

    let weightSum = 0;
    for (const id of ALL_STATE_IDS) {
      const target = id === this.mode ? 1 : 0;
      const next = Math.max(0, this.poseWeights[id] + (target - this.poseWeights[id]) * smoothAlpha);
      this.poseWeights[id] = next;
      weightSum += next;
    }
    if (weightSum > EPS) {
      for (const id of ALL_STATE_IDS) {
        this.poseWeights[id] /= weightSum;
      }
    }
  }

  getState(): TransformLocomotionState {
    const upTilt = quatFromUnitVectors([0, 1, 0], this.surfaceNormal);
    const yawQ = quatFromAxisAngle([0, 1, 0], this.headingRad + this.driftSlipAngleRad);
    const pitchQ = quatFromAxisAngle([1, 0, 0], -this.pitchAngleRad);
    const rollQ = quatFromAxisAngle([0, 0, 1], this.rollAngleRad);
    const rotation = quatNormalize(quatMul(quatMul(upTilt, yawQ), quatMul(pitchQ, rollQ)));

    return {
      time: this.elapsedTime,
      fixedHz: this.fixedHz,
      fixedStepsExecuted: this.fixedStepsExecuted,
      mode: this.mode,
      previousMode: this.previousMode,
      wingFoldRig: this.wingFoldRig,
      wingFoldWeight: this.wingFoldWeight,
      poseWeights: { ...this.poseWeights },
      position: [this.position[0], this.position[1], this.position[2]],
      velocity: [this.velocity[0], this.velocity[1], this.velocity[2]],
      speed: vecLen(this.velocity),
      rotation,
      headingRad: this.headingRad,
      magneticSurfaceNormal: [this.surfaceNormal[0], this.surfaceNormal[1], this.surfaceNormal[2]],
      vaultProgress: this.vaultProgress,
      bankAngleRad: this.bankAngleRad,
      pitchAngleRad: this.pitchAngleRad,
      rollAngleRad: this.rollAngleRad,
      driftSlipAngleRad: this.driftSlipAngleRad,
      diveFactor: this.diveFactor,
      boostFactor: this.boostFactor,
      transitionHistory: [...this.history]
    };
  }

  reset(): void {
    const defaultMode: TransformLocomotionStateId = this.enabledModes.has("run")
      ? "run"
      : Array.from(this.enabledModes)[0]!;
    this.accumulator = 0;
    this.elapsedTime = 0;
    this.fixedStepsExecuted = 0;
    this.mode = defaultMode;
    this.previousMode = defaultMode;
    this.position = [this.initialPosition[0], this.initialPosition[1], this.initialPosition[2]];
    this.velocity = [0, 0, 0];
    this.headingRad = this.initialHeadingRad;
    this.surfaceNormal = [0, 1, 0];
    this.vaultProgress = 0;
    this.vaultStart = [this.initialPosition[0], this.initialPosition[1], this.initialPosition[2]];
    this.vaultEnd = [this.initialPosition[0], this.initialPosition[1], this.initialPosition[2]];
    this.bankAngleRad = 0;
    this.pitchAngleRad = 0;
    this.rollAngleRad = 0;
    this.driftSlipAngleRad = 0;
    this.diveFactor = 0;
    this.boostFactor = 0;
    this.wingFoldWeight = defaultMode === "glide" || defaultMode === "fly" ? 1 : 0;
    for (const id of ALL_STATE_IDS) {
      this.poseWeights[id] = id === defaultMode ? 1 : 0;
    }
    this.history.length = 0;
    this.history.push(defaultMode);
  }
}

export function createTransformLocomotionController(
  options?: TransformLocomotionOptions
): TransformLocomotionController {
  return new TransformLocomotionController(options);
}
