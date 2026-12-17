/**
 * TerrainFootLock — Predictive slope & stair footstep planner with pelvis drop
 * compensation and ground-normal foot alignment quaternions.
 *
 * Integrates cleanly with Aura3D's `solveTwoBoneIk` (`./IK.js`) and
 * `GroundRaycaster` (`./FootIk.js`), while also accepting lightweight height/normal
 * callbacks directly. Pure, deterministic, zero Three.js dependencies.
 */

import type { GroundRaycaster } from "./FootIk.js";
import { kneePoleHint, solveTwoBoneIk } from "./IK.js";
import type { Quat, Vec3 } from "./Keyframe.js";

export interface TerrainHeightSample {
  readonly height: number;
  readonly normal: Vec3;
}

export type TerrainQueryFn = (
  x: number,
  z: number
) => number | { readonly height: number; readonly normal?: Vec3 };

export type TerrainSurfaceSource = TerrainQueryFn | GroundRaycaster;

export interface TerrainFootSpec {
  readonly id: string;
  /** Local hip offset [lateralX, verticalY, foreAftZ] from pelvis root. */
  readonly hipOffset: Vec3;
  /** Optional resting foot XZ offset relative to hip (default [0, 0, 0]). */
  readonly footRestOffset?: Vec3;
  /** Upper leg length (hip → knee) in meters (default 0.45). */
  readonly upperLegLength?: number;
  /** Lower leg length (knee → ankle) in meters (default 0.45). */
  readonly lowerLegLength?: number;
  /** Ankle height above ground contact sole in meters (default 0.08). */
  readonly ankleHeight?: number;
  /** Gait cycle phase offset in [0, 1) (default 0 for even index, 0.5 for odd index). */
  readonly phaseOffset?: number;
}

export interface TerrainFootLockOptions {
  /** Terrain surface callback or `GroundRaycaster` adapter. */
  readonly terrain: TerrainSurfaceSource;
  /** Foot definitions (defaults to a standard left/right humanoid pair). */
  readonly feet?: readonly TerrainFootSpec[];
  /** Maximum climbable step height in meters (default 0.45). */
  readonly maxStepHeight?: number;
  /** Enable pelvis drop compensation so stance feet never float on slopes/stairs (default true). */
  readonly pelvisDrop?: boolean;
  /** Maximum downward pelvis drop in meters (default 0.5). */
  readonly maxPelvisDrop?: number;
  /** Pelvis vertical smoothing rate in Hz (default 16). */
  readonly pelvisSmoothRate?: number;
  /** Align foot orientation quaternions to terrain surface normal (default true). */
  readonly alignFootNormal?: boolean;
  /** Maximum foot tilt angle in radians when aligning to terrain normal (default 0.9 ≈ 51.5°). */
  readonly maxFootTiltRad?: number;
  /** Nominal pelvis height above flat ground in meters (default 0.92). */
  readonly nominalPelvisHeight?: number;
  /** Base stride length at 1 m/s in meters (default 0.7). */
  readonly baseStrideLength?: number;
  /** Base gait cadence at 1 m/s in Hz (default 0.9). */
  readonly baseCadenceHz?: number;
  /** Peak vertical swing clearance above terrain / stair edge in meters (default 0.14). */
  readonly swingClearance?: number;
  /** Fraction of gait cycle spent in stance, in (0.3, 0.95) (default 0.62). */
  readonly dutyFactor?: number;
}

export interface TerrainFootLockInput {
  /** Character world root position [x, y, z]. */
  readonly rootPosition: Vec3;
  /** Character facing yaw in radians (0 = +Z forward, +PI/2 = +X). */
  readonly headingRad: number;
  /** Planar locomotion speed in m/s (>= 0). */
  readonly speed: number;
  /** Optional world-space planar velocity override (enables strafing/backing up). */
  readonly velocity?: Vec3;
  /** Frame delta time in seconds (> 0). */
  readonly dt: number;
}

export interface TerrainFootPlacement {
  readonly id: string;
  readonly phase: number;
  readonly inStance: boolean;
  readonly locked: boolean;
  readonly swingProgress: number;
  /** Sole contact or lifted foot position in world space. */
  readonly footPosition: Vec3;
  readonly anklePosition: Vec3;
  readonly kneePosition: Vec3;
  readonly hipPosition: Vec3;
  /** World-space foot orientation quaternion (heading + terrain normal alignment). */
  readonly footRotation: Quat;
  readonly groundHeight: number;
  readonly groundNormal: Vec3;
  readonly slopeAngleRad: number;
  readonly predictedTarget: Vec3;
  readonly reached: boolean;
}

export interface TerrainFootLockState {
  readonly gaitClock: number;
  readonly pelvisHeight: number;
  /** Downward vertical pelvis offset (<= 0) applied to keep stance feet planted on slopes/stairs. */
  readonly pelvisDropOffset: number;
  readonly pelvisPosition: Vec3;
  readonly averageSlopeRad: number;
  readonly groundedCount: number;
  readonly feet: readonly TerrainFootPlacement[];
}

interface InternalFootConfig {
  readonly id: string;
  readonly hipOffset: Vec3;
  readonly footRestOffset: Vec3;
  readonly upperLegLength: number;
  readonly lowerLegLength: number;
  readonly ankleHeight: number;
  readonly phaseOffset: number;
}

interface InternalFootMemory {
  initialized: boolean;
  inStance: boolean;
  lockedPosition: Vec3;
  lockedNormal: Vec3;
  swingStart: Vec3;
  swingTarget: Vec3;
  swingTargetNormal: Vec3;
}

const EPS = 1e-9;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function assertFiniteVec3(label: string, v: Vec3): void {
  if (!Array.isArray(v) || v.length !== 3 || !Number.isFinite(v[0]) || !Number.isFinite(v[1]) || !Number.isFinite(v[2])) {
    throw new RangeError(`${label} must be a finite Vec3 tuple.`);
  }
}

function vecNormalize(v: Vec3, fallback: Vec3 = [0, 1, 0]): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l <= EPS ? fallback : [v[0] / l, v[1] / l, v[2] / l];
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

function quatSlerp(a: Quat, b: Quat, t: number): Quat {
  const u = clamp(t, 0, 1);
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  let dot = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (dot < 0) {
    dot = -dot;
    bx = -bx; by = -by; bz = -bz; bw = -bw;
  }
  if (dot > 0.9995) {
    return quatNormalize([
      a[0] + (bx - a[0]) * u,
      a[1] + (by - a[1]) * u,
      a[2] + (bz - a[2]) * u,
      a[3] + (bw - a[3]) * u
    ]);
  }
  const theta = Math.acos(clamp(dot, -1, 1));
  const sinTheta = Math.sin(theta);
  const wa = Math.sin((1 - u) * theta) / sinTheta;
  const wb = Math.sin(u * theta) / sinTheta;
  return quatNormalize([
    a[0] * wa + bx * wb,
    a[1] * wa + by * wb,
    a[2] * wa + bz * wb,
    a[3] * wa + bw * wb
  ]);
}

function isGroundRaycaster(source: TerrainSurfaceSource): source is GroundRaycaster {
  return typeof source === "object" && source !== null && typeof (source as GroundRaycaster).raycastDown === "function";
}

function rotateLocalOffsetXZ(offset: Vec3, headingRad: number): Vec3 {
  const c = Math.cos(headingRad);
  const s = Math.sin(headingRad);
  // heading 0 => forward +Z, right +X
  return [
    offset[0] * c + offset[2] * s,
    offset[1],
    -offset[0] * s + offset[2] * c
  ];
}

function clampNormalTilt(normal: Vec3, maxTiltRad: number): Vec3 {
  const up: Vec3 = [0, 1, 0];
  const n = vecNormalize(normal, up);
  const angle = Math.acos(clamp(vecDot(up, n), -1, 1));
  if (angle <= maxTiltRad) return n;
  let axis = vecCross(up, n);
  if (Math.hypot(axis[0], axis[1], axis[2]) <= EPS) axis = [1, 0, 0];
  const q = quatFromAxisAngle(axis, maxTiltRad);
  // Rotate [0, 1, 0] by q
  const [qx, qy, qz, qw] = q;
  const ix = -qz;
  const iy = qw;
  const iz = qx;
  const iw = -qy;
  return vecNormalize([
    ix * qw + iw * -qx + iy * -qz - iz * -qy,
    iy * qw + iw * -qy + iz * -qx - ix * -qz,
    iz * qw + iw * -qz + ix * -qy - iy * -qx
  ]);
}

const DEFAULT_BIPED_FEET: readonly TerrainFootSpec[] = [
  { id: "left", hipOffset: [-0.14, 0, 0], footRestOffset: [-0.02, 0, 0.08], phaseOffset: 0 },
  { id: "right", hipOffset: [0.14, 0, 0], footRestOffset: [0.02, 0, -0.08], phaseOffset: 0.5 }
];

/**
 * Predictive slope & stair foot-lock controller with pelvis drop compensation
 * and terrain-normal foot alignment quaternions.
 */
export class TerrainFootLockController {
  private readonly terrain: TerrainSurfaceSource;
  private readonly feet: readonly InternalFootConfig[];
  private readonly maxStepHeight: number;
  private readonly pelvisDrop: boolean;
  private readonly maxPelvisDrop: number;
  private readonly pelvisSmoothRate: number;
  private readonly alignFootNormal: boolean;
  private readonly maxFootTiltRad: number;
  private readonly nominalPelvisHeight: number;
  private readonly baseStrideLength: number;
  private readonly baseCadenceHz: number;
  private readonly swingClearance: number;
  private readonly dutyFactor: number;

  private gaitClock = 0;
  private pelvisDropOffset = 0;
  private pelvisInitialized = false;
  private readonly footState: InternalFootMemory[];

  constructor(options: TerrainFootLockOptions) {
    if (typeof options.terrain !== "function" && !isGroundRaycaster(options.terrain)) {
      throw new RangeError("TerrainFootLockController requires a terrain callback or GroundRaycaster.");
    }
    this.terrain = options.terrain;

    const maxStepHeight = options.maxStepHeight ?? 0.45;
    const maxPelvisDrop = options.maxPelvisDrop ?? 0.5;
    const pelvisSmoothRate = options.pelvisSmoothRate ?? 16;
    const maxFootTiltRad = options.maxFootTiltRad ?? 0.9;
    const nominalPelvisHeight = options.nominalPelvisHeight ?? 0.92;
    const baseStrideLength = options.baseStrideLength ?? 0.7;
    const baseCadenceHz = options.baseCadenceHz ?? 0.9;
    const swingClearance = options.swingClearance ?? 0.14;
    const dutyFactor = options.dutyFactor ?? 0.62;

    if (!Number.isFinite(maxStepHeight) || maxStepHeight <= 0) {
      throw new RangeError("TerrainFootLockController: maxStepHeight must be finite and positive.");
    }
    if (!Number.isFinite(maxPelvisDrop) || maxPelvisDrop < 0) {
      throw new RangeError("TerrainFootLockController: maxPelvisDrop must be finite and non-negative.");
    }
    if (!Number.isFinite(pelvisSmoothRate) || pelvisSmoothRate <= 0) {
      throw new RangeError("TerrainFootLockController: pelvisSmoothRate must be finite and positive.");
    }
    if (!Number.isFinite(maxFootTiltRad) || maxFootTiltRad < 0 || maxFootTiltRad > Math.PI * 0.5) {
      throw new RangeError("TerrainFootLockController: maxFootTiltRad must be in [0, PI/2].");
    }
    if (!Number.isFinite(nominalPelvisHeight) || nominalPelvisHeight <= 0) {
      throw new RangeError("TerrainFootLockController: nominalPelvisHeight must be finite and positive.");
    }
    if (!Number.isFinite(baseStrideLength) || baseStrideLength <= 0) {
      throw new RangeError("TerrainFootLockController: baseStrideLength must be finite and positive.");
    }
    if (!Number.isFinite(baseCadenceHz) || baseCadenceHz <= 0) {
      throw new RangeError("TerrainFootLockController: baseCadenceHz must be finite and positive.");
    }
    if (!Number.isFinite(swingClearance) || swingClearance < 0) {
      throw new RangeError("TerrainFootLockController: swingClearance must be finite and non-negative.");
    }
    if (!Number.isFinite(dutyFactor) || dutyFactor <= 0.3 || dutyFactor >= 0.95) {
      throw new RangeError("TerrainFootLockController: dutyFactor must be within (0.3, 0.95).");
    }

    this.maxStepHeight = maxStepHeight;
    this.pelvisDrop = options.pelvisDrop ?? true;
    this.maxPelvisDrop = maxPelvisDrop;
    this.pelvisSmoothRate = pelvisSmoothRate;
    this.alignFootNormal = options.alignFootNormal ?? true;
    this.maxFootTiltRad = maxFootTiltRad;
    this.nominalPelvisHeight = nominalPelvisHeight;
    this.baseStrideLength = baseStrideLength;
    this.baseCadenceHz = baseCadenceHz;
    this.swingClearance = swingClearance;
    this.dutyFactor = dutyFactor;

    const rawFeet = options.feet ?? DEFAULT_BIPED_FEET;
    if (!Array.isArray(rawFeet) || rawFeet.length === 0) {
      throw new RangeError("TerrainFootLockController requires at least one foot specification.");
    }
    const seen = new Set<string>();
    this.feet = rawFeet.map((foot, idx) => {
      if (!foot.id || typeof foot.id !== "string") {
        throw new RangeError(`TerrainFootLockController: foot[${idx}] requires a non-empty id.`);
      }
      if (seen.has(foot.id)) {
        throw new RangeError(`TerrainFootLockController: duplicate foot id "${foot.id}".`);
      }
      seen.add(foot.id);
      assertFiniteVec3(`foot "${foot.id}".hipOffset`, foot.hipOffset);
      const footRestOffset = foot.footRestOffset ?? ([0, 0, 0] as Vec3);
      assertFiniteVec3(`foot "${foot.id}".footRestOffset`, footRestOffset);
      const upperLegLength = foot.upperLegLength ?? 0.45;
      const lowerLegLength = foot.lowerLegLength ?? 0.45;
      const ankleHeight = foot.ankleHeight ?? 0.08;
      const phaseOffset = foot.phaseOffset ?? (idx / rawFeet.length);
      if (!Number.isFinite(upperLegLength) || upperLegLength <= 0 || !Number.isFinite(lowerLegLength) || lowerLegLength <= 0) {
        throw new RangeError(`TerrainFootLockController: foot "${foot.id}" leg lengths must be finite and positive.`);
      }
      if (!Number.isFinite(ankleHeight) || ankleHeight < 0) {
        throw new RangeError(`TerrainFootLockController: foot "${foot.id}" ankleHeight must be non-negative.`);
      }
      if (!Number.isFinite(phaseOffset) || phaseOffset < 0 || phaseOffset >= 1) {
        throw new RangeError(`TerrainFootLockController: foot "${foot.id}" phaseOffset must be in [0, 1).`);
      }
      return {
        id: foot.id,
        hipOffset: [foot.hipOffset[0], foot.hipOffset[1], foot.hipOffset[2]],
        footRestOffset: [footRestOffset[0], footRestOffset[1], footRestOffset[2]],
        upperLegLength,
        lowerLegLength,
        ankleHeight,
        phaseOffset
      };
    });

    this.footState = this.feet.map(() => ({
      initialized: false,
      inStance: true,
      lockedPosition: [0, 0, 0],
      lockedNormal: [0, 1, 0],
      swingStart: [0, 0, 0],
      swingTarget: [0, 0, 0],
      swingTargetNormal: [0, 1, 0]
    }));
  }

  /** Sample terrain height and surface normal at world (x, z). */
  sampleTerrain(x: number, z: number, refY = 0): TerrainHeightSample {
    if (isGroundRaycaster(this.terrain)) {
      const origin: Vec3 = [x, refY + Math.max(2, this.maxStepHeight * 3), z];
      const hit = this.terrain.raycastDown(origin, Math.max(6, this.maxStepHeight * 8));
      if (hit) {
        return { height: hit.point[1], normal: vecNormalize(hit.normal) };
      }
      return { height: refY, normal: [0, 1, 0] };
    }

    const raw = this.terrain(x, z);
    if (typeof raw === "number") {
      if (!Number.isFinite(raw)) {
        throw new RangeError("TerrainFootLockController: terrain height callback returned non-finite height.");
      }
      const eps = 0.05;
      const hxPos = this.readScalarHeight(x + eps, z);
      const hxNeg = this.readScalarHeight(x - eps, z);
      const hzPos = this.readScalarHeight(x, z + eps);
      const hzNeg = this.readScalarHeight(x, z - eps);
      const normal = vecNormalize([hxNeg - hxPos, 2 * eps, hzNeg - hzPos]);
      return { height: raw, normal };
    }

    if (!Number.isFinite(raw.height)) {
      throw new RangeError("TerrainFootLockController: terrain callback returned non-finite height.");
    }
    if (raw.normal !== undefined) {
      assertFiniteVec3("terrain.normal", raw.normal);
      return { height: raw.height, normal: vecNormalize(raw.normal) };
    }
    const eps = 0.05;
    const hxPos = this.readScalarHeight(x + eps, z);
    const hxNeg = this.readScalarHeight(x - eps, z);
    const hzPos = this.readScalarHeight(x, z + eps);
    const hzNeg = this.readScalarHeight(x, z - eps);
    const normal = vecNormalize([hxNeg - hxPos, 2 * eps, hzNeg - hzPos]);
    return { height: raw.height, normal };
  }

  private readScalarHeight(x: number, z: number): number {
    const fn = this.terrain as TerrainQueryFn;
    const res = fn(x, z);
    return typeof res === "number" ? res : res.height;
  }

  /** Advance gait clock, plan footsteps, compute pelvis drop, and solve leg IK & foot alignment. */
  update(input: TerrainFootLockInput): TerrainFootLockState {
    assertFiniteVec3("TerrainFootLockInput.rootPosition", input.rootPosition);
    if (!Number.isFinite(input.headingRad)) {
      throw new RangeError("TerrainFootLockInput.headingRad must be finite.");
    }
    if (!Number.isFinite(input.speed) || input.speed < 0) {
      throw new RangeError("TerrainFootLockInput.speed must be finite and non-negative.");
    }
    if (!Number.isFinite(input.dt) || input.dt <= 0) {
      throw new RangeError("TerrainFootLockInput.dt must be finite and positive.");
    }
    if (input.velocity !== undefined) {
      assertFiniteVec3("TerrainFootLockInput.velocity", input.velocity);
    }

    const forward: Vec3 = [Math.sin(input.headingRad), 0, Math.cos(input.headingRad)];
    const vel: Vec3 = input.velocity ?? [forward[0] * input.speed, 0, forward[2] * input.speed];
    const moving = input.speed > 1e-3;

    const cadenceHz = moving ? this.baseCadenceHz * Math.sqrt(Math.max(0.25, input.speed)) : 0;
    if (moving) {
      this.gaitClock = (this.gaitClock + input.dt * cadenceHz) % 1;
    }

    const rootGround = this.sampleTerrain(input.rootPosition[0], input.rootPosition[2], input.rootPosition[1]);
    const refGroundY = rootGround.height;

    const swingDuration = cadenceHz > EPS ? (1 - this.dutyFactor) / cadenceHz : 0.25;
    const leadDistance = moving ? Math.min(this.baseStrideLength * 0.65, input.speed * swingDuration * 0.55) : 0;
    const velDir = moving ? vecNormalize([vel[0], 0, vel[2]], forward) : forward;

    // Pass 1: Plan foot target positions and stance/swing lock state.
    const plannedFeet: Array<{
      readonly spec: InternalFootConfig;
      readonly phase: number;
      readonly inStance: boolean;
      readonly locked: boolean;
      readonly swingProgress: number;
      readonly footPosition: Vec3;
      readonly groundHeight: number;
      readonly groundNormal: Vec3;
      readonly predictedTarget: Vec3;
      readonly hipOffsetWorld: Vec3;
    }> = [];

    for (let i = 0; i < this.feet.length; i += 1) {
      const spec = this.feet[i]!;
      const mem = this.footState[i]!;
      const phase = (this.gaitClock + spec.phaseOffset) % 1;
      const hipOffWorld = rotateLocalOffsetXZ(spec.hipOffset, input.headingRad);
      const restOffWorld = rotateLocalOffsetXZ(spec.footRestOffset, input.headingRad);

      const nominalX = input.rootPosition[0] + hipOffWorld[0] + restOffWorld[0];
      const nominalZ = input.rootPosition[2] + hipOffWorld[2] + restOffWorld[2];
      const predX = nominalX + velDir[0] * leadDistance;
      const predZ = nominalZ + velDir[2] * leadDistance;

      const predSample = this.sampleTerrain(predX, predZ, refGroundY);
      const clampedPredY = clamp(predSample.height, refGroundY - this.maxStepHeight, refGroundY + this.maxStepHeight);
      const predictedTarget: Vec3 = [predX, clampedPredY, predZ];

      const inStance = !moving || phase < this.dutyFactor;

      if (!mem.initialized) {
        const initSample = this.sampleTerrain(nominalX, nominalZ, refGroundY);
        const initY = clamp(initSample.height, refGroundY - this.maxStepHeight, refGroundY + this.maxStepHeight);
        mem.lockedPosition = [nominalX, initY, nominalZ];
        mem.lockedNormal = initSample.normal;
        mem.swingStart = mem.lockedPosition;
        mem.swingTarget = predictedTarget;
        mem.swingTargetNormal = predSample.normal;
        mem.inStance = true;
        mem.initialized = true;
      }

      let footPos: Vec3;
      let groundHeight: number;
      let groundNormal: Vec3;
      let swingProgress = 0;
      let locked = false;

      if (inStance) {
        if (!mem.inStance) {
          // Transition swing -> stance: lock at touchdown terrain point.
          const landSample = this.sampleTerrain(mem.swingTarget[0], mem.swingTarget[2], refGroundY);
          const landY = clamp(landSample.height, refGroundY - this.maxStepHeight, refGroundY + this.maxStepHeight);
          mem.lockedPosition = [mem.swingTarget[0], landY, mem.swingTarget[2]];
          mem.lockedNormal = landSample.normal;
        } else if (!moving) {
          // Standing still: track ground directly under resting foot so teleport/slope changes lock accurately.
          const standSample = this.sampleTerrain(nominalX, nominalZ, refGroundY);
          const standY = clamp(standSample.height, refGroundY - this.maxStepHeight, refGroundY + this.maxStepHeight);
          mem.lockedPosition = [nominalX, standY, nominalZ];
          mem.lockedNormal = standSample.normal;
        } else {
          // Re-clamp height to terrain if moving on dynamic/sloped ground while keeping XZ locked.
          const holdSample = this.sampleTerrain(mem.lockedPosition[0], mem.lockedPosition[2], refGroundY);
          const holdY = clamp(holdSample.height, refGroundY - this.maxStepHeight, refGroundY + this.maxStepHeight);
          mem.lockedPosition = [mem.lockedPosition[0], holdY, mem.lockedPosition[2]];
          mem.lockedNormal = holdSample.normal;
        }
        mem.inStance = true;
        footPos = mem.lockedPosition;
        groundHeight = mem.lockedPosition[1];
        groundNormal = mem.lockedNormal;
        locked = true;
      } else {
        if (mem.inStance) {
          // Transition stance -> swing.
          mem.swingStart = mem.lockedPosition;
          mem.inStance = false;
        }
        mem.swingTarget = predictedTarget;
        mem.swingTargetNormal = predSample.normal;
        swingProgress = clamp((phase - this.dutyFactor) / (1 - this.dutyFactor), 0, 1);

        // Smooth horizontal progression + stair-clearing parabolic arc.
        const smoothS = swingProgress * swingProgress * (3 - 2 * swingProgress);
        const fx = mem.swingStart[0] + (mem.swingTarget[0] - mem.swingStart[0]) * smoothS;
        const fz = mem.swingStart[2] + (mem.swingTarget[2] - mem.swingStart[2]) * smoothS;
        const curGround = this.sampleTerrain(fx, fz, refGroundY);
        const midX = (mem.swingStart[0] + mem.swingTarget[0]) * 0.5;
        const midZ = (mem.swingStart[2] + mem.swingTarget[2]) * 0.5;
        const midGround = this.sampleTerrain(midX, midZ, refGroundY);
        const baseY = mem.swingStart[1] + (mem.swingTarget[1] - mem.swingStart[1]) * smoothS;
        const stepApex = Math.max(baseY, curGround.height, midGround.height * 0.9 + baseY * 0.1);
        const arc = 4 * swingProgress * (1 - swingProgress) * this.swingClearance;
        footPos = [fx, stepApex + arc, fz];
        groundHeight = curGround.height;
        groundNormal = mem.swingTargetNormal;
      }

      plannedFeet.push({
        spec,
        phase,
        inStance,
        locked,
        swingProgress,
        footPosition: footPos,
        groundHeight,
        groundNormal,
        predictedTarget,
        hipOffsetWorld: hipOffWorld
      });
    }

    // Pass 2: Pelvis drop compensation so lowest stance foot never floats on slopes/stairs.
    const nominalPelvisY = refGroundY + this.nominalPelvisHeight;
    let desiredDrop = 0;
    if (this.pelvisDrop) {
      let lowestRequiredPelvisY = nominalPelvisY;
      let lowestStanceDelta = 0;

      for (const pf of plannedFeet) {
        if (!pf.inStance) continue;
        const hipX = input.rootPosition[0] + pf.hipOffsetWorld[0];
        const hipZ = input.rootPosition[2] + pf.hipOffsetWorld[2];
        const ankleY = pf.footPosition[1] + pf.spec.ankleHeight;
        const horizDist = Math.hypot(pf.footPosition[0] - hipX, pf.footPosition[2] - hipZ);
        const maxReach = (pf.spec.upperLegLength + pf.spec.lowerLegLength) * 0.985;
        const maxVerticalReach = Math.sqrt(Math.max(0, maxReach * maxReach - horizDist * horizDist));
        const maxHipYForReach = ankleY + maxVerticalReach - pf.hipOffsetWorld[1];
        if (maxHipYForReach < lowestRequiredPelvisY) {
          lowestRequiredPelvisY = maxHipYForReach;
        }
        const stanceDelta = pf.footPosition[1] - refGroundY;
        if (stanceDelta < lowestStanceDelta) {
          lowestStanceDelta = stanceDelta;
        }
      }

      const reachDrop = lowestRequiredPelvisY - nominalPelvisY;
      desiredDrop = clamp(Math.min(reachDrop, lowestStanceDelta), -this.maxPelvisDrop, 0);
    }

    if (!this.pelvisInitialized) {
      this.pelvisDropOffset = desiredDrop;
      this.pelvisInitialized = true;
    } else {
      const alpha = 1 - Math.exp(-this.pelvisSmoothRate * input.dt);
      this.pelvisDropOffset += (desiredDrop - this.pelvisDropOffset) * alpha;
    }

    const pelvisY = nominalPelvisY + this.pelvisDropOffset;
    const pelvisPosition: Vec3 = [input.rootPosition[0], pelvisY, input.rootPosition[2]];

    // Pass 3: Solve two-bone leg IK and ground-normal foot alignment quaternions.
    const headingQuat = quatFromAxisAngle([0, 1, 0], input.headingRad);
    let slopeSum = 0;
    let groundedCount = 0;

    const placements: TerrainFootPlacement[] = plannedFeet.map((pf) => {
      const hipPos: Vec3 = [
        pelvisPosition[0] + pf.hipOffsetWorld[0],
        pelvisPosition[1] + pf.hipOffsetWorld[1],
        pelvisPosition[2] + pf.hipOffsetWorld[2]
      ];
      const ankleTarget: Vec3 = [
        pf.footPosition[0],
        pf.footPosition[1] + pf.spec.ankleHeight,
        pf.footPosition[2]
      ];

      // Construct initial rest mid/end guesses along -Y from hip for solveTwoBoneIk.
      const restMid: Vec3 = [hipPos[0] + forward[0] * 0.05, hipPos[1] - pf.spec.upperLegLength, hipPos[2] + forward[2] * 0.05];
      const restEnd: Vec3 = [hipPos[0], hipPos[1] - (pf.spec.upperLegLength + pf.spec.lowerLegLength), hipPos[2]];
      const pole = kneePoleHint(hipPos, restMid, forward, 1);

      const ik = solveTwoBoneIk({
        root: hipPos,
        mid: restMid,
        end: restEnd,
        target: ankleTarget,
        pole,
        weight: 1,
        allowStretch: false
      });

      const slopeAngleRad = Math.acos(clamp(vecDot([0, 1, 0], pf.groundNormal), -1, 1));
      slopeSum += slopeAngleRad;
      if (pf.inStance) groundedCount += 1;

      let footRotation: Quat = headingQuat;
      if (this.alignFootNormal) {
        const clampedNorm = clampNormalTilt(pf.groundNormal, this.maxFootTiltRad);
        const fullTilt = quatFromUnitVectors([0, 1, 0], clampedNorm);
        const tiltWeight = pf.inStance ? 1 : 1 - Math.sin(Math.PI * pf.swingProgress) * 0.7;
        const blendedTilt = quatSlerp([0, 0, 0, 1], fullTilt, tiltWeight);
        footRotation = quatNormalize(quatMul(blendedTilt, headingQuat));
      }

      return {
        id: pf.spec.id,
        phase: pf.phase,
        inStance: pf.inStance,
        locked: pf.locked,
        swingProgress: pf.swingProgress,
        footPosition: pf.footPosition,
        anklePosition: ik.end,
        kneePosition: ik.mid,
        hipPosition: hipPos,
        footRotation,
        groundHeight: pf.groundHeight,
        groundNormal: pf.groundNormal,
        slopeAngleRad,
        predictedTarget: pf.predictedTarget,
        reached: ik.reached
      };
    });

    return {
      gaitClock: this.gaitClock,
      pelvisHeight: pelvisY,
      pelvisDropOffset: this.pelvisDropOffset,
      pelvisPosition,
      averageSlopeRad: placements.length > 0 ? slopeSum / placements.length : 0,
      groundedCount,
      feet: placements
    };
  }

  reset(): void {
    this.gaitClock = 0;
    this.pelvisDropOffset = 0;
    this.pelvisInitialized = false;
    for (const mem of this.footState) {
      mem.initialized = false;
      mem.inStance = true;
    }
  }
}

export function createTerrainFootLockController(options: TerrainFootLockOptions): TerrainFootLockController {
  return new TerrainFootLockController(options);
}
