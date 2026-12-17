/**
 * ProceduralIkRig — Full procedural inverse kinematics solver suite for Aura3D.
 *
 * Supports:
 * - `"two-bone"` (analytic, delegating position solve to `./IK.js` + rotation/constraint solve)
 * - `"fabrik"` (Forward And Backward Reaching IK with cone/hinge directional clamping)
 * - `"ccd"` (Cyclic Coordinate Descent with hinge-plane projection & cone limits)
 * - `"hybrid-ccd-fabrik"` (FABRIK global reach + constrained CCD rotational refinement)
 * - `"closed-chain-dls"` (Adaptive Levenberg-Marquardt Damped Least-Squares Jacobian pseudo-inverse
 *   with multi-tier null-space goal priorities, 6-axis arm kinematics, and closed-loop anchors)
 *
 * Deterministic, side-effect-free, zero Three.js dependencies.
 */

import { solveTwoBoneIk } from "./IK.js";
import type { Quat, Vec3 } from "./Keyframe.js";
import type { PoseBuffer } from "./pose/PoseBuffer.js";
import type { SkeletonBinding } from "./pose/SkeletonBinding.js";

export type ProceduralPoseBuffer = PoseBuffer;
export type ProceduralSkeletonBinding = SkeletonBinding;

export type ProceduralIkSolverKind =
  | "two-bone"
  | "fabrik"
  | "ccd"
  | "hybrid-ccd-fabrik"
  | "closed-chain-dls";

export interface BallSocketConeConstraint {
  readonly kind: "cone";
  /** Reference bone/swing axis in the joint's rest frame (defaults to child direction or [0, 1, 0]). */
  readonly axis?: Vec3;
  /** Maximum cone half-angle in radians, in [0, PI]. */
  readonly maxAngleRad: number;
  /** Optional symmetric twist limit around `axis` in radians, in [0, PI]. */
  readonly maxTwistRad?: number;
}

export interface HingeConstraint {
  readonly kind: "hinge";
  /** Hinge rotation axis in the joint's local frame (must be non-zero). */
  readonly axis: Vec3;
  /** Minimum signed hinge angle in radians. */
  readonly minAngleRad: number;
  /** Maximum signed hinge angle in radians (>= minAngleRad). */
  readonly maxAngleRad: number;
}

export type ProceduralIkJointConstraint = BallSocketConeConstraint | HingeConstraint;

export interface ProceduralIkJoint {
  readonly name: string;
  /** Parent joint index in the rig's joint array (-1 for root). */
  readonly parentIndex: number;
  /** Translation offset from parent in the parent's local frame. */
  readonly localPosition: Vec3;
  /** Initial / rest local rotation quaternion [x, y, z, w]. */
  readonly localRotation?: Quat;
  /** Optional angular constraint (ball-socket cone or hinge). */
  readonly constraint?: ProceduralIkJointConstraint;
  /** Joint rotational mobility weight in (0, 1] (default 1). */
  readonly mobility?: number;
}

export interface ProceduralIkLoopClosure {
  /** Joint index in the rig that must stay pinned to `anchor`. */
  readonly jointIndex: number;
  /** World-space anchor position for loop closure. */
  readonly anchor: Vec3;
  /** Relative priority multiplier for the closure constraint (default 4). */
  readonly weight?: number;
}

export interface ProceduralIkChainSpec {
  readonly id: string;
  /** Ordered joint indices from chain root to end effector (length >= 2). */
  readonly jointIndices: readonly number[];
  /** World-space target position for the chain's end effector. */
  readonly target: Vec3;
  /** Optional world-space pole vector (stabilizes bend plane for two-bone chains). */
  readonly pole?: Vec3;
  /** Goal priority (> 0). Higher priorities dominate in multi-effector / closed-chain DLS. */
  readonly priority?: number;
  /** Blend weight in [0, 1] (default 1). */
  readonly weight?: number;
  /** Optional closed-loop anchor constraint. */
  readonly loopClosure?: ProceduralIkLoopClosure;
  /** Optional per-chain solver override. */
  readonly solver?: ProceduralIkSolverKind;
}

export interface ProceduralIkSolveOptions {
  readonly solver?: ProceduralIkSolverKind;
  /** Maximum solver iterations (default 36; 64 for closed-chain-dls). */
  readonly maxIterations?: number;
  /** World-space convergence distance threshold in meters (default 1e-4). */
  readonly tolerance?: number;
  /** Damping factor lambda for DLS Jacobian pseudo-inverse (default 0.04). */
  readonly damping?: number;
  /** Step scale multiplier in (0, 1] (default 1). */
  readonly stepScale?: number;
  /** Allow limb stretch in two-bone analytic solver (default false). */
  readonly allowStretch?: boolean;
}

export interface ProceduralIkChainMetrics {
  readonly chainId: string;
  readonly solver: ProceduralIkSolverKind;
  readonly iterations: number;
  readonly positionError: number;
  readonly converged: boolean;
  readonly endEffector: Vec3;
  readonly target: Vec3;
  readonly priority: number;
  readonly constraintViolations: number;
}

export interface ProceduralIkSolveResult {
  readonly solver: ProceduralIkSolverKind;
  readonly jointPositions: readonly Vec3[];
  readonly jointRotations: readonly Quat[];
  readonly localRotations: readonly Quat[];
  readonly chains: readonly ProceduralIkChainMetrics[];
  readonly maxError: number;
  readonly totalIterations: number;
  readonly converged: boolean;
}

const VALID_SOLVERS: ReadonlySet<ProceduralIkSolverKind> = new Set([
  "two-bone",
  "fabrik",
  "ccd",
  "hybrid-ccd-fabrik",
  "closed-chain-dls"
]);

const EPS = 1e-9;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function assertFiniteVec3(label: string, v: Vec3): void {
  if (!Array.isArray(v) || v.length !== 3 || !Number.isFinite(v[0]) || !Number.isFinite(v[1]) || !Number.isFinite(v[2])) {
    throw new RangeError(`${label} must be a finite Vec3 tuple.`);
  }
}

function assertFiniteQuat(label: string, q: Quat): void {
  if (
    !Array.isArray(q) ||
    q.length !== 4 ||
    !Number.isFinite(q[0]) ||
    !Number.isFinite(q[1]) ||
    !Number.isFinite(q[2]) ||
    !Number.isFinite(q[3])
  ) {
    throw new RangeError(`${label} must be a finite Quat tuple.`);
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

function quatNormalize(q: Quat): Quat {
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  if (l <= EPS) return [0, 0, 0, 1];
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

function quatConjugate(q: Quat): Quat {
  return [-q[0], -q[1], -q[2], q[3]];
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
  const inv2w = 0.5 / w;
  return quatNormalize([c[0] * inv2w, c[1] * inv2w, c[2] * inv2w, w]);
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

function quatAngleRad(a: Quat, b: Quat): number {
  const d = Math.abs(clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3], -1, 1));
  return 2 * Math.acos(d);
}

function wrapAnglePi(angle: number): number {
  let a = (angle + Math.PI) % (2 * Math.PI);
  if (a < 0) a += 2 * Math.PI;
  return a - Math.PI;
}

/** Validate a joint angular constraint, throwing RangeError for invalid parameters. */
export function validateJointConstraint(constraint: ProceduralIkJointConstraint): void {
  if (constraint.kind === "cone") {
    if (!Number.isFinite(constraint.maxAngleRad) || constraint.maxAngleRad < 0 || constraint.maxAngleRad > Math.PI) {
      throw new RangeError("BallSocketConeConstraint.maxAngleRad must be finite and within [0, PI].");
    }
    if (constraint.maxTwistRad !== undefined) {
      if (!Number.isFinite(constraint.maxTwistRad) || constraint.maxTwistRad < 0 || constraint.maxTwistRad > Math.PI) {
        throw new RangeError("BallSocketConeConstraint.maxTwistRad must be finite and within [0, PI].");
      }
    }
    if (constraint.axis !== undefined) {
      assertFiniteVec3("BallSocketConeConstraint.axis", constraint.axis);
      if (vecLen(constraint.axis) <= 1e-7) {
        throw new RangeError("BallSocketConeConstraint.axis must be non-zero.");
      }
    }
    return;
  }
  if (constraint.kind === "hinge") {
    assertFiniteVec3("HingeConstraint.axis", constraint.axis);
    if (vecLen(constraint.axis) <= 1e-7) {
      throw new RangeError("HingeConstraint.axis must be non-zero.");
    }
    if (
      !Number.isFinite(constraint.minAngleRad) ||
      !Number.isFinite(constraint.maxAngleRad) ||
      constraint.minAngleRad > constraint.maxAngleRad
    ) {
      throw new RangeError("HingeConstraint requires finite minAngleRad <= maxAngleRad.");
    }
    return;
  }
  throw new RangeError(`Unknown joint constraint kind "${String((constraint as { kind?: unknown }).kind)}".`);
}

/**
 * Project a local joint rotation onto a ball-socket cone or hinge constraint.
 * Pure & deterministic.
 */
export function enforceJointConstraint(
  localRotation: Quat,
  constraint: ProceduralIkJointConstraint,
  restAxis: Vec3 = [0, 1, 0]
): Quat {
  const q = quatNormalize(localRotation);

  if (constraint.kind === "hinge") {
    const axis = vecNormalize(constraint.axis);
    const proj = q[0] * axis[0] + q[1] * axis[1] + q[2] * axis[2];
    const twistLen = Math.hypot(proj, q[3]);
    let angle = 0;
    if (twistLen > EPS) {
      const sign = q[3] < 0 ? -1 : 1;
      angle = wrapAnglePi(2 * Math.atan2(proj * sign, q[3] * sign));
    }
    const clamped = clamp(angle, constraint.minAngleRad, constraint.maxAngleRad);
    return quatFromAxisAngle(axis, clamped);
  }

  // Ball-socket cone constraint via swing-twist decomposition around reference axis.
  const refAxis = vecNormalize(constraint.axis ?? restAxis);
  const rotatedAxis = vecNormalize(rotateVecByQuat(refAxis, q), refAxis);
  const dotVal = clamp(vecDot(refAxis, rotatedAxis), -1, 1);
  const swingAngle = Math.acos(dotVal);

  let qSwing = quatFromUnitVectors(refAxis, rotatedAxis);
  let qTwist = quatNormalize(quatMul(quatConjugate(qSwing), q));

  if (swingAngle > constraint.maxAngleRad) {
    if (constraint.maxAngleRad <= EPS) {
      qSwing = [0, 0, 0, 1];
    } else {
      let swingAxis = vecCross(refAxis, rotatedAxis);
      if (vecLen(swingAxis) <= EPS) {
        const ortho: Vec3 = Math.abs(refAxis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
        swingAxis = vecCross(refAxis, ortho);
      }
      qSwing = quatFromAxisAngle(swingAxis, constraint.maxAngleRad);
    }
  }

  if (constraint.maxTwistRad !== undefined) {
    const proj = qTwist[0] * refAxis[0] + qTwist[1] * refAxis[1] + qTwist[2] * refAxis[2];
    const sign = qTwist[3] < 0 ? -1 : 1;
    const twistAngle = wrapAnglePi(2 * Math.atan2(proj * sign, qTwist[3] * sign));
    const clampedTwist = clamp(twistAngle, -constraint.maxTwistRad, constraint.maxTwistRad);
    qTwist = quatFromAxisAngle(refAxis, clampedTwist);
  }

  return quatNormalize(quatMul(qSwing, qTwist));
}

/**
 * Measure angular violation (in radians) of a local rotation relative to its constraint.
 * Returns `0` when the rotation satisfies the constraint.
 */
export function measureJointConstraintViolation(
  localRotation: Quat,
  constraint: ProceduralIkJointConstraint,
  restAxis: Vec3 = [0, 1, 0]
): number {
  const q = quatNormalize(localRotation);
  const projected = enforceJointConstraint(q, constraint, restAxis);
  return quatAngleRad(q, projected);
}

/**
 * Clamp a unit direction vector in local parent space to a cone or hinge reachable region.
 * Used during FABRIK forward passes so positions respect constraints before rotation extraction.
 */
function clampDirectionToConstraint(
  localDir: Vec3,
  restDir: Vec3,
  constraint: ProceduralIkJointConstraint
): Vec3 {
  const dir = vecNormalize(localDir, restDir);
  if (constraint.kind === "cone") {
    const refAxis = vecNormalize(constraint.axis ?? restDir);
    const angle = Math.acos(clamp(vecDot(refAxis, dir), -1, 1));
    if (angle <= constraint.maxAngleRad) return dir;
    if (constraint.maxAngleRad <= EPS) return refAxis;
    let rotAxis = vecCross(refAxis, dir);
    if (vecLen(rotAxis) <= EPS) {
      const ortho: Vec3 = Math.abs(refAxis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      rotAxis = vecCross(refAxis, ortho);
    }
    return vecNormalize(rotateVecByQuat(refAxis, quatFromAxisAngle(rotAxis, constraint.maxAngleRad)));
  }

  // Hinge constraint: rotate restDir around hinge axis to match dir's projection in the hinge plane.
  const axis = vecNormalize(constraint.axis);
  const restProj = vecSub(restDir, vecScale(axis, vecDot(restDir, axis)));
  const dirProj = vecSub(dir, vecScale(axis, vecDot(dir, axis)));
  if (vecLen(restProj) <= EPS || vecLen(dirProj) <= EPS) return restDir;
  const rUnit = vecNormalize(restProj);
  const dUnit = vecNormalize(dirProj);
  const sinA = vecDot(vecCross(rUnit, dUnit), axis);
  const cosA = clamp(vecDot(rUnit, dUnit), -1, 1);
  const angle = clamp(Math.atan2(sinA, cosA), constraint.minAngleRad, constraint.maxAngleRad);
  return vecNormalize(rotateVecByQuat(restDir, quatFromAxisAngle(axis, angle)));
}

/** Solve symmetric positive-definite linear system A x = b via Cholesky factorization (with diagonal fallback). */
function solveSpdLinearSystem(aFlat: Float64Array, b: Float64Array, dim: number): Float64Array {
  const L = new Float64Array(dim * dim);
  for (let i = 0; i < dim; i += 1) {
    for (let j = 0; j <= i; j += 1) {
      let sum = aFlat[i * dim + j]!;
      for (let k = 0; k < j; k += 1) {
        sum -= L[i * dim + k]! * L[j * dim + k]!;
      }
      if (i === j) {
        L[i * dim + j] = Math.sqrt(Math.max(sum, 1e-12));
      } else {
        L[i * dim + j] = sum / L[j * dim + j]!;
      }
    }
  }
  // Forward substitution L y = b
  const y = new Float64Array(dim);
  for (let i = 0; i < dim; i += 1) {
    let sum = b[i]!;
    for (let k = 0; k < i; k += 1) sum -= L[i * dim + k]! * y[k]!;
    y[i] = sum / L[i * dim + i]!;
  }
  // Back substitution L^T x = y
  const x = new Float64Array(dim);
  for (let i = dim - 1; i >= 0; i -= 1) {
    let sum = y[i]!;
    for (let k = i + 1; k < dim; k += 1) sum -= L[k * dim + i]! * x[k]!;
    x[i] = sum / L[i * dim + i]!;
  }
  return x;
}

/** Compute J^# = J^T (J J^T + lambda^2 I)^-1 (or primal equivalent) and multiply by vector e. */
function computeDlsPseudoInverse(
  J: Float64Array,
  rows: number,
  cols: number,
  lambda: number
): Float64Array {
  const lam2 = lambda * lambda;
  // Returns J_pinv as cols x rows row-major matrix.
  const pinv = new Float64Array(cols * rows);
  if (rows <= cols) {
    // Dual form: M = J J^T + lam2 I (rows x rows)
    const M = new Float64Array(rows * rows);
    for (let r = 0; r < rows; r += 1) {
      for (let c = r; c < rows; c += 1) {
        let sum = 0;
        const rOff = r * cols;
        const cOff = c * cols;
        for (let k = 0; k < cols; k += 1) sum += J[rOff + k]! * J[cOff + k]!;
        if (r === c) sum += lam2;
        M[r * rows + c] = sum;
        M[c * rows + r] = sum;
      }
    }
    // Solve M * col_j = e_j for each column j of identity to get M^-1, then J^T * M^-1
    const rhs = new Float64Array(rows);
    const invCols: Float64Array[] = [];
    for (let j = 0; j < rows; j += 1) {
      rhs.fill(0);
      rhs[j] = 1;
      invCols.push(solveSpdLinearSystem(M, rhs, rows));
    }
    for (let i = 0; i < cols; i += 1) {
      for (let j = 0; j < rows; j += 1) {
        const colVec = invCols[j]!;
        let sum = 0;
        for (let k = 0; k < rows; k += 1) sum += J[k * cols + i]! * colVec[k]!;
        pinv[i * rows + j] = sum;
      }
    }
    return pinv;
  }

  // Primal form: M = J^T J + lam2 I (cols x cols)
  const M = new Float64Array(cols * cols);
  for (let r = 0; r < cols; r += 1) {
    for (let c = r; c < cols; c += 1) {
      let sum = 0;
      for (let k = 0; k < rows; k += 1) sum += J[k * cols + r]! * J[k * cols + c]!;
      if (r === c) sum += lam2;
      M[r * cols + c] = sum;
      M[c * cols + r] = sum;
    }
  }
  const rhs = new Float64Array(cols);
  for (let j = 0; j < rows; j += 1) {
    for (let r = 0; r < cols; r += 1) rhs[r] = J[j * cols + r]!;
    const sol = solveSpdLinearSystem(M, rhs, cols);
    for (let r = 0; r < cols; r += 1) pinv[r * rows + j] = sol[r]!;
  }
  return pinv;
}

interface MutableChainState {
  readonly id: string;
  readonly jointIndices: readonly number[];
  target: Vec3;
  pole?: Vec3;
  readonly priority: number;
  readonly weight: number;
  loopClosure?: {
    readonly jointIndex: number;
    anchor: Vec3;
    readonly weight: number;
  };
  readonly solver?: ProceduralIkSolverKind;
}

interface DofMapping {
  readonly jointIndex: number;
  readonly isHinge: boolean;
  readonly axisIndex: 0 | 1 | 2;
  readonly mobility: number;
}

interface DlsTask {
  readonly jointIndex: number;
  readonly target: Vec3;
  readonly priority: number;
  readonly weight: number;
  readonly maxStep: number;
}

/**
 * Multi-chain procedural inverse kinematics rig supporting two-bone analytic,
 * FABRIK, CCD, hybrid CCD-FABRIK, and prioritized closed-chain DLS solvers.
 */
export class ProceduralIkRig {
  readonly joints: readonly ProceduralIkJoint[];
  private readonly defaultSolver: ProceduralIkSolverKind;
  private readonly defaultOptions: Required<Omit<ProceduralIkSolveOptions, "solver">>;
  private readonly chains: MutableChainState[];
  private readonly chainById = new Map<string, MutableChainState>();
  private readonly topoOrder: number[];
  private readonly restLocalRotations: Quat[];
  private readonly localRotations: Quat[];
  private readonly constraints: Array<ProceduralIkJointConstraint | undefined>;
  private readonly defaultRestAxis: Vec3[];
  private readonly worldPositions: Vec3[];
  private readonly worldRotations: Quat[];

  constructor(
    joints: readonly ProceduralIkJoint[],
    chains: readonly ProceduralIkChainSpec[],
    options: ProceduralIkSolveOptions = {}
  ) {
    if (!Array.isArray(joints) || joints.length === 0) {
      throw new RangeError("ProceduralIkRig requires at least one joint.");
    }
    if (!Array.isArray(chains) || chains.length === 0) {
      throw new RangeError("ProceduralIkRig requires at least one IK chain.");
    }

    const solver = options.solver ?? "hybrid-ccd-fabrik";
    if (!VALID_SOLVERS.has(solver)) {
      throw new RangeError(`ProceduralIkRig: unknown solver "${String(solver)}".`);
    }
    this.defaultSolver = solver;

    const maxIterations = options.maxIterations ?? (solver === "closed-chain-dls" ? 64 : 36);
    const tolerance = options.tolerance ?? 1e-4;
    const damping = options.damping ?? 0.04;
    const stepScale = options.stepScale ?? 1.0;
    const allowStretch = options.allowStretch ?? false;

    if (!Number.isInteger(maxIterations) || maxIterations <= 0) {
      throw new RangeError("ProceduralIkRig: maxIterations must be a positive integer.");
    }
    if (!Number.isFinite(tolerance) || tolerance <= 0) {
      throw new RangeError("ProceduralIkRig: tolerance must be finite and positive.");
    }
    if (!Number.isFinite(damping) || damping < 0) {
      throw new RangeError("ProceduralIkRig: damping must be finite and non-negative.");
    }
    if (!Number.isFinite(stepScale) || stepScale <= 0 || stepScale > 1) {
      throw new RangeError("ProceduralIkRig: stepScale must be finite and within (0, 1].");
    }

    this.defaultOptions = { maxIterations, tolerance, damping, stepScale, allowStretch };

    // Validate joints and detect cycles.
    const count = joints.length;
    this.joints = joints.map((joint, idx) => {
      if (!joint.name || typeof joint.name !== "string") {
        throw new RangeError(`ProceduralIkRig: joint[${idx}] requires a non-empty name.`);
      }
      if (!Number.isInteger(joint.parentIndex) || joint.parentIndex < -1 || joint.parentIndex >= count || joint.parentIndex === idx) {
        throw new RangeError(`ProceduralIkRig: joint "${joint.name}" has invalid parentIndex ${joint.parentIndex}.`);
      }
      assertFiniteVec3(`joint[${idx}].localPosition`, joint.localPosition);
      if (joint.localRotation !== undefined) {
        assertFiniteQuat(`joint[${idx}].localRotation`, joint.localRotation);
      }
      if (joint.constraint !== undefined) {
        validateJointConstraint(joint.constraint);
      }
      const mobility = joint.mobility ?? 1;
      if (!Number.isFinite(mobility) || mobility <= 0 || mobility > 1) {
        throw new RangeError(`ProceduralIkRig: joint "${joint.name}" mobility must be in (0, 1].`);
      }
      return {
        ...joint,
        localRotation: joint.localRotation ? quatNormalize(joint.localRotation) : ([0, 0, 0, 1] as Quat),
        mobility
      };
    });

    this.topoOrder = this.buildTopologicalOrder();
    this.restLocalRotations = this.joints.map((j) => j.localRotation ?? ([0, 0, 0, 1] as Quat));
    this.localRotations = this.restLocalRotations.map((q) => [q[0], q[1], q[2], q[3]] as Quat);
    this.constraints = this.joints.map((j) => j.constraint);

    // Derive each joint's default rest direction from its first child's localPosition.
    this.defaultRestAxis = new Array<Vec3>(count).fill([0, 1, 0]);
    for (let i = 0; i < count; i += 1) {
      const p = this.joints[i]!.parentIndex;
      if (p >= 0 && vecLen(this.joints[i]!.localPosition) > 1e-6) {
        this.defaultRestAxis[p] = vecNormalize(this.joints[i]!.localPosition);
      }
    }

    // Validate chains.
    this.chains = chains.map((chain) => {
      if (!chain.id || typeof chain.id !== "string") {
        throw new RangeError("ProceduralIkRig: chain requires a non-empty id.");
      }
      if (this.chainById.has(chain.id)) {
        throw new RangeError(`ProceduralIkRig: duplicate chain id "${chain.id}".`);
      }
      if (!Array.isArray(chain.jointIndices) || chain.jointIndices.length < 2) {
        throw new RangeError(`ProceduralIkRig: chain "${chain.id}" requires at least 2 joints.`);
      }
      for (let k = 0; k < chain.jointIndices.length; k += 1) {
        const jIdx = chain.jointIndices[k]!;
        if (!Number.isInteger(jIdx) || jIdx < 0 || jIdx >= count) {
          throw new RangeError(`ProceduralIkRig: chain "${chain.id}" has out-of-range jointIndex ${jIdx}.`);
        }
        if (k > 0) {
          const prev = chain.jointIndices[k - 1]!;
          if (!this.isAncestor(prev, jIdx)) {
            throw new RangeError(
              `ProceduralIkRig: chain "${chain.id}" joint ${prev} is not an ancestor of joint ${jIdx}.`
            );
          }
        }
      }
      assertFiniteVec3(`chain "${chain.id}".target`, chain.target);
      if (chain.pole !== undefined) {
        assertFiniteVec3(`chain "${chain.id}".pole`, chain.pole);
      }
      const priority = chain.priority ?? 1;
      if (!Number.isFinite(priority) || priority <= 0) {
        throw new RangeError(`ProceduralIkRig: chain "${chain.id}" priority must be finite and positive.`);
      }
      const weight = chain.weight ?? 1;
      if (!Number.isFinite(weight) || weight < 0 || weight > 1) {
        throw new RangeError(`ProceduralIkRig: chain "${chain.id}" weight must be within [0, 1].`);
      }
      if (chain.solver !== undefined && !VALID_SOLVERS.has(chain.solver)) {
        throw new RangeError(`ProceduralIkRig: chain "${chain.id}" unknown solver "${String(chain.solver)}".`);
      }
      const effSolver = chain.solver ?? this.defaultSolver;
      if (effSolver === "two-bone" && chain.jointIndices.length !== 3) {
        throw new RangeError(
          `ProceduralIkRig: two-bone solver on chain "${chain.id}" requires exactly 3 joints (root, mid, end).`
        );
      }
      let loopClosure: MutableChainState["loopClosure"];
      if (chain.loopClosure !== undefined) {
        const lc = chain.loopClosure;
        if (!Number.isInteger(lc.jointIndex) || lc.jointIndex < 0 || lc.jointIndex >= count) {
          throw new RangeError(`ProceduralIkRig: chain "${chain.id}" loopClosure jointIndex out of range.`);
        }
        assertFiniteVec3(`chain "${chain.id}".loopClosure.anchor`, lc.anchor);
        const lcWeight = lc.weight ?? 4;
        if (!Number.isFinite(lcWeight) || lcWeight <= 0) {
          throw new RangeError(`ProceduralIkRig: chain "${chain.id}" loopClosure weight must be positive.`);
        }
        loopClosure = {
          jointIndex: lc.jointIndex,
          anchor: [lc.anchor[0], lc.anchor[1], lc.anchor[2]],
          weight: lcWeight
        };
      }

      const state: MutableChainState = {
        id: chain.id,
        jointIndices: [...chain.jointIndices],
        target: [chain.target[0], chain.target[1], chain.target[2]],
        pole: chain.pole ? [chain.pole[0], chain.pole[1], chain.pole[2]] : undefined,
        priority,
        weight,
        loopClosure,
        solver: chain.solver
      };
      this.chainById.set(chain.id, state);
      return state;
    });

    this.worldPositions = new Array<Vec3>(count).fill([0, 0, 0]);
    this.worldRotations = new Array<Quat>(count).fill([0, 0, 0, 1]);
    this.updateForwardKinematics();
  }

  private buildTopologicalOrder(): number[] {
    const count = this.joints.length;
    const state = new Uint8Array(count); // 0=unvisited, 1=visiting, 2=done
    const order: number[] = [];

    const visit = (idx: number): void => {
      if (state[idx] === 2) return;
      if (state[idx] === 1) {
        throw new RangeError(`ProceduralIkRig: cyclic parent relationship involving joint "${this.joints[idx]!.name}".`);
      }
      state[idx] = 1;
      const parent = this.joints[idx]!.parentIndex;
      if (parent >= 0) visit(parent);
      state[idx] = 2;
      order.push(idx);
    };

    for (let i = 0; i < count; i += 1) visit(i);
    return order;
  }

  private isAncestor(ancestorIdx: number, descendantIdx: number): boolean {
    let cur = this.joints[descendantIdx]!.parentIndex;
    while (cur >= 0) {
      if (cur === ancestorIdx) return true;
      cur = this.joints[cur]!.parentIndex;
    }
    return false;
  }

  private updateForwardKinematics(): void {
    for (let k = 0; k < this.topoOrder.length; k += 1) {
      const idx = this.topoOrder[k]!;
      const joint = this.joints[idx]!;
      const localRot = this.localRotations[idx]!;
      if (joint.parentIndex < 0) {
        this.worldPositions[idx] = joint.localPosition;
        this.worldRotations[idx] = localRot;
      } else {
        const pPos = this.worldPositions[joint.parentIndex]!;
        const pRot = this.worldRotations[joint.parentIndex]!;
        this.worldPositions[idx] = vecAdd(pPos, rotateVecByQuat(joint.localPosition, pRot));
        this.worldRotations[idx] = quatNormalize(quatMul(pRot, localRot));
      }
    }
  }

  private getParentWorldRotation(jointIndex: number): Quat {
    const parent = this.joints[jointIndex]!.parentIndex;
    return parent < 0 ? ([0, 0, 0, 1] as Quat) : this.worldRotations[parent]!;
  }

  setTarget(chainId: string, target: Vec3, pole?: Vec3): void {
    const chain = this.chainById.get(chainId);
    if (!chain) {
      throw new RangeError(`ProceduralIkRig.setTarget: unknown chain "${chainId}".`);
    }
    assertFiniteVec3("target", target);
    chain.target = [target[0], target[1], target[2]];
    if (pole !== undefined) {
      assertFiniteVec3("pole", pole);
      chain.pole = [pole[0], pole[1], pole[2]];
    }
  }

  setLoopAnchor(chainId: string, anchor: Vec3): void {
    const chain = this.chainById.get(chainId);
    if (!chain || !chain.loopClosure) {
      throw new RangeError(`ProceduralIkRig.setLoopAnchor: chain "${chainId}" has no loopClosure.`);
    }
    assertFiniteVec3("anchor", anchor);
    chain.loopClosure.anchor = [anchor[0], anchor[1], anchor[2]];
  }

  setJointConstraint(jointIndex: number, constraint: ProceduralIkJointConstraint | undefined): void {
    if (!Number.isInteger(jointIndex) || jointIndex < 0 || jointIndex >= this.joints.length) {
      throw new RangeError(`ProceduralIkRig.setJointConstraint: jointIndex ${jointIndex} out of range.`);
    }
    if (constraint !== undefined) validateJointConstraint(constraint);
    this.constraints[jointIndex] = constraint;
  }

  resetToRestPose(): void {
    for (let i = 0; i < this.restLocalRotations.length; i += 1) {
      const r = this.restLocalRotations[i]!;
      this.localRotations[i] = [r[0], r[1], r[2], r[3]];
    }
    this.updateForwardKinematics();
  }

  getJointWorldPositions(): readonly Vec3[] {
    return this.worldPositions.map((p) => [p[0], p[1], p[2]] as Vec3);
  }

  getLocalRotations(): readonly Quat[] {
    return this.localRotations.map((q) => [q[0], q[1], q[2], q[3]] as Quat);
  }

  /**
   * Solve all active chains according to the configured solver and constraints,
   * returning updated joint positions, rotations, and deterministic convergence metrics.
   */
  solve(overrideOptions: ProceduralIkSolveOptions = {}): ProceduralIkSolveResult {
    const solver = overrideOptions.solver ?? this.defaultSolver;
    if (!VALID_SOLVERS.has(solver)) {
      throw new RangeError(`ProceduralIkRig.solve: unknown solver "${String(solver)}".`);
    }
    const maxIterations = overrideOptions.maxIterations ?? this.defaultOptions.maxIterations;
    const tolerance = overrideOptions.tolerance ?? this.defaultOptions.tolerance;
    const damping = overrideOptions.damping ?? this.defaultOptions.damping;
    const stepScale = overrideOptions.stepScale ?? this.defaultOptions.stepScale;
    const allowStretch = overrideOptions.allowStretch ?? this.defaultOptions.allowStretch;

    if (!Number.isInteger(maxIterations) || maxIterations <= 0) {
      throw new RangeError("ProceduralIkRig.solve: maxIterations must be a positive integer.");
    }
    if (!Number.isFinite(tolerance) || tolerance <= 0) {
      throw new RangeError("ProceduralIkRig.solve: tolerance must be finite and positive.");
    }
    if (!Number.isFinite(damping) || damping < 0) {
      throw new RangeError("ProceduralIkRig.solve: damping must be finite and non-negative.");
    }
    if (!Number.isFinite(stepScale) || stepScale <= 0 || stepScale > 1) {
      throw new RangeError("ProceduralIkRig.solve: stepScale must be finite and within (0, 1].");
    }

    const savedBefore = this.localRotations.map((q) => [q[0], q[1], q[2], q[3]] as Quat);
    this.updateForwardKinematics();

    const chainIters = new Map<string, number>();

    if (solver === "closed-chain-dls") {
      const iters = this.solveClosedChainDls(maxIterations, tolerance, damping, stepScale);
      for (const ch of this.chains) chainIters.set(ch.id, iters);
    } else {
      const ordered = [...this.chains].sort((a, b) => b.priority - a.priority);
      for (const chain of ordered) {
        const chainSolver = overrideOptions.solver ?? chain.solver ?? solver;
        let iters = 0;
        if (chainSolver === "two-bone") {
          iters = this.solveChainTwoBone(chain, tolerance, allowStretch);
        } else if (chainSolver === "fabrik") {
          iters = this.solveChainFabrik(chain, maxIterations, tolerance);
        } else if (chainSolver === "ccd") {
          iters = this.solveChainCcd(chain, maxIterations, tolerance, stepScale);
        } else if (chainSolver === "hybrid-ccd-fabrik") {
          iters = this.solveChainHybrid(chain, maxIterations, tolerance, stepScale);
        } else {
          iters = this.solveClosedChainDls(maxIterations, tolerance, damping, stepScale);
        }
        if (chain.weight < 1) {
          for (let k = 0; k < chain.jointIndices.length - 1; k += 1) {
            const jIdx = chain.jointIndices[k]!;
            let blended = quatSlerp(savedBefore[jIdx]!, this.localRotations[jIdx]!, chain.weight);
            const c = this.constraints[jIdx];
            if (c) blended = enforceJointConstraint(blended, c, this.defaultRestAxis[jIdx]);
            this.localRotations[jIdx] = blended;
          }
          this.updateForwardKinematics();
        }
        chainIters.set(chain.id, iters);
      }
    }

    // Collect deterministic metrics.
    let maxError = 0;
    let totalIterations = 0;
    let allConverged = true;
    const metrics: ProceduralIkChainMetrics[] = this.chains.map((chain) => {
      const effIdx = chain.jointIndices[chain.jointIndices.length - 1]!;
      const effPos = this.worldPositions[effIdx]!;
      const posErr = vecDist(effPos, chain.target);
      const iters = chainIters.get(chain.id) ?? 0;
      const converged = posErr <= tolerance;
      let violations = 0;
      for (let k = 0; k < chain.jointIndices.length - 1; k += 1) {
        const jIdx = chain.jointIndices[k]!;
        const c = this.constraints[jIdx];
        if (c && measureJointConstraintViolation(this.localRotations[jIdx]!, c, this.defaultRestAxis[jIdx]) > 1e-4) {
          violations += 1;
        }
      }
      if (posErr > maxError) maxError = posErr;
      totalIterations = Math.max(totalIterations, iters);
      if (!converged) allConverged = false;
      return {
        chainId: chain.id,
        solver: overrideOptions.solver ?? chain.solver ?? solver,
        iterations: iters,
        positionError: posErr,
        converged,
        endEffector: [effPos[0], effPos[1], effPos[2]] as Vec3,
        target: [chain.target[0], chain.target[1], chain.target[2]] as Vec3,
        priority: chain.priority,
        constraintViolations: violations
      };
    });

    return {
      solver,
      jointPositions: this.getJointWorldPositions(),
      jointRotations: this.worldRotations.map((q) => [q[0], q[1], q[2], q[3]] as Quat),
      localRotations: this.getLocalRotations(),
      chains: metrics,
      maxError,
      totalIterations,
      converged: allConverged
    };
  }

  private solveChainTwoBone(chain: MutableChainState, tolerance: number, allowStretch: boolean): number {
    if (chain.jointIndices.length !== 3) {
      throw new RangeError(`ProceduralIkRig: two-bone solver requires exactly 3 joints for chain "${chain.id}".`);
    }
    const [rootIdx, midIdx, endIdx] = chain.jointIndices as [number, number, number];
    const rootPos = this.worldPositions[rootIdx]!;
    const midPos = this.worldPositions[midIdx]!;
    const endPos = this.worldPositions[endIdx]!;

    const solved = solveTwoBoneIk({
      root: rootPos,
      mid: midPos,
      end: endPos,
      target: chain.target,
      pole: chain.pole,
      weight: 1,
      allowStretch
    });

    this.alignSegmentToTargetPosition(rootIdx, midIdx, solved.mid);
    this.updateForwardKinematics();
    this.alignSegmentToTargetPosition(midIdx, endIdx, solved.end);
    this.updateForwardKinematics();

    // If constraints clipped the analytic solution, refine with constrained CCD steps.
    let iters = 1;
    if (
      (this.constraints[rootIdx] !== undefined || this.constraints[midIdx] !== undefined) &&
      vecDist(this.worldPositions[endIdx]!, chain.target) > tolerance
    ) {
      iters += this.solveChainCcd(chain, 12, tolerance, 1);
    }
    return iters;
  }

  private alignSegmentToTargetPosition(jointIdx: number, childIdx: number, desiredChildWorld: Vec3): void {
    const jPos = this.worldPositions[jointIdx]!;
    const cPos = this.worldPositions[childIdx]!;
    const curDir = vecNormalize(vecSub(cPos, jPos));
    const desDir = vecNormalize(vecSub(desiredChildWorld, jPos));
    const dq = quatFromUnitVectors(curDir, desDir);
    const newWorldRot = quatNormalize(quatMul(dq, this.worldRotations[jointIdx]!));
    const parentRot = this.getParentWorldRotation(jointIdx);
    let newLocal = quatNormalize(quatMul(quatConjugate(parentRot), newWorldRot));
    const c = this.constraints[jointIdx];
    if (c) newLocal = enforceJointConstraint(newLocal, c, this.defaultRestAxis[jointIdx]);
    this.localRotations[jointIdx] = newLocal;
  }

  private solveChainFabrik(chain: MutableChainState, maxIterations: number, tolerance: number): number {
    const ids = chain.jointIndices;
    const n = ids.length;
    const effIdx = ids[n - 1]!;

    // Compute exact segment lengths from current FK positions.
    const lengths = new Float64Array(n - 1);
    const pts: Vec3[] = new Array(n);
    for (let k = 0; k < n; k += 1) {
      const p = this.worldPositions[ids[k]!]!;
      pts[k] = [p[0], p[1], p[2]];
      if (k > 0) lengths[k - 1] = vecDist(pts[k - 1]!, pts[k]!);
    }
    const rootOrigin: Vec3 = [pts[0]![0], pts[0]![1], pts[0]![2]];

    let iterations = 0;
    for (let iter = 0; iter < maxIterations; iter += 1) {
      iterations = iter + 1;
      if (vecDist(this.worldPositions[effIdx]!, chain.target) <= tolerance) break;

      // Sync pts from latest constrained FK.
      for (let k = 0; k < n; k += 1) {
        const p = this.worldPositions[ids[k]!]!;
        pts[k] = [p[0], p[1], p[2]];
      }

      // Backward reaching pass (end effector -> root).
      pts[n - 1] = [chain.target[0], chain.target[1], chain.target[2]];
      for (let k = n - 2; k >= 0; k -= 1) {
        const dir = vecNormalize(vecSub(pts[k]!, pts[k + 1]!));
        pts[k] = vecAdd(pts[k + 1]!, vecScale(dir, lengths[k]!));
      }

      // Forward reaching pass (root -> end effector) with directional constraint clamping.
      pts[0] = [rootOrigin[0], rootOrigin[1], rootOrigin[2]];
      let parentWorldRot = this.getParentWorldRotation(ids[0]!);
      for (let k = 0; k < n - 1; k += 1) {
        const jIdx = ids[k]!;
        const childIdx = ids[k + 1]!;
        let segDir = vecNormalize(vecSub(pts[k + 1]!, pts[k]!));
        const constraint = this.constraints[jIdx];
        const restDir = this.defaultRestAxis[jIdx]!;
        if (constraint !== undefined) {
          const localDir = rotateVecByQuat(segDir, quatConjugate(parentWorldRot));
          const clampedLocal = clampDirectionToConstraint(localDir, restDir, constraint);
          segDir = vecNormalize(rotateVecByQuat(clampedLocal, parentWorldRot));
        }
        pts[k + 1] = vecAdd(pts[k]!, vecScale(segDir, lengths[k]!));

        // Update joint local rotation to align its child bone direction to segDir.
        const currentChildDirWorld = vecNormalize(
          vecSub(this.worldPositions[childIdx]!, this.worldPositions[jIdx]!)
        );
        const dq = quatFromUnitVectors(currentChildDirWorld, segDir);
        const desiredWorldRot = quatNormalize(quatMul(dq, this.worldRotations[jIdx]!));
        let nextLocal = quatNormalize(quatMul(quatConjugate(parentWorldRot), desiredWorldRot));
        if (constraint !== undefined) {
          nextLocal = enforceJointConstraint(nextLocal, constraint, restDir);
        }
        this.localRotations[jIdx] = nextLocal;
        this.updateForwardKinematics();
        parentWorldRot = this.worldRotations[jIdx]!;
      }
    }
    return iterations;
  }

  private solveChainCcd(
    chain: MutableChainState,
    maxIterations: number,
    tolerance: number,
    stepScale: number
  ): number {
    const ids = chain.jointIndices;
    const n = ids.length;
    const effIdx = ids[n - 1]!;
    let iterations = 0;

    for (let iter = 0; iter < maxIterations; iter += 1) {
      iterations = iter + 1;
      if (vecDist(this.worldPositions[effIdx]!, chain.target) <= tolerance) break;

      for (let k = n - 2; k >= 0; k -= 1) {
        const jIdx = ids[k]!;
        const jPos = this.worldPositions[jIdx]!;
        const effPos = this.worldPositions[effIdx]!;
        const toEff = vecSub(effPos, jPos);
        const toTgt = vecSub(chain.target, jPos);
        const lenEff = vecLen(toEff);
        const lenTgt = vecLen(toTgt);
        if (lenEff <= 1e-7 || lenTgt <= 1e-7) continue;

        const mobility = (this.joints[jIdx]!.mobility ?? 1) * stepScale;
        const constraint = this.constraints[jIdx];
        const parentRot = this.getParentWorldRotation(jIdx);

        if (constraint?.kind === "hinge") {
          // Exact hinge-plane angle update prevents stalling on single-axis joints.
          const localAxis = vecNormalize(constraint.axis);
          const worldAxis = vecNormalize(rotateVecByQuat(localAxis, parentRot));
          const pEff = vecSub(toEff, vecScale(worldAxis, vecDot(toEff, worldAxis)));
          const pTgt = vecSub(toTgt, vecScale(worldAxis, vecDot(toTgt, worldAxis)));
          if (vecLen(pEff) <= 1e-7 || vecLen(pTgt) <= 1e-7) continue;
          const uEff = vecNormalize(pEff);
          const uTgt = vecNormalize(pTgt);
          const deltaAngle = Math.atan2(vecDot(vecCross(uEff, uTgt), worldAxis), clamp(vecDot(uEff, uTgt), -1, 1));
          const dqLocal = quatFromAxisAngle(localAxis, deltaAngle * mobility);
          const nextLocal = enforceJointConstraint(
            quatNormalize(quatMul(this.localRotations[jIdx]!, dqLocal)),
            constraint,
            this.defaultRestAxis[jIdx]
          );
          this.localRotations[jIdx] = nextLocal;
          this.updateForwardKinematics();
          continue;
        }

        const dirEff = vecScale(toEff, 1 / lenEff);
        const dirTgt = vecScale(toTgt, 1 / lenTgt);
        let dq = quatFromUnitVectors(dirEff, dirTgt);
        if (mobility < 1) {
          dq = quatSlerp([0, 0, 0, 1], dq, mobility);
        }
        const newWorldRot = quatNormalize(quatMul(dq, this.worldRotations[jIdx]!));
        let nextLocal = quatNormalize(quatMul(quatConjugate(parentRot), newWorldRot));
        if (constraint !== undefined) {
          nextLocal = enforceJointConstraint(nextLocal, constraint, this.defaultRestAxis[jIdx]);
        }
        this.localRotations[jIdx] = nextLocal;
        this.updateForwardKinematics();
      }
    }
    return iterations;
  }

  private solveChainHybrid(
    chain: MutableChainState,
    maxIterations: number,
    tolerance: number,
    stepScale: number
  ): number {
    const effIdx = chain.jointIndices[chain.jointIndices.length - 1]!;
    let iterations = 0;
    for (let iter = 0; iter < maxIterations; iter += 1) {
      iterations = iter + 1;
      if (vecDist(this.worldPositions[effIdx]!, chain.target) <= tolerance) break;
      this.solveChainFabrik(chain, 1, tolerance);
      if (vecDist(this.worldPositions[effIdx]!, chain.target) <= tolerance) break;
      this.solveChainCcd(chain, 2, tolerance, stepScale);
    }
    return iterations;
  }

  private solveClosedChainDls(
    maxIterations: number,
    tolerance: number,
    initialDamping: number,
    stepScale: number
  ): number {
    // 1. Gather all tasks (end-effectors + closed-loop anchors).
    const tasks: DlsTask[] = [];
    const activeJointSet = new Set<number>();

    for (const chain of this.chains) {
      if (chain.weight <= 0) continue;
      const effIdx = chain.jointIndices[chain.jointIndices.length - 1]!;
      let chainLen = 0;
      for (let k = 1; k < chain.jointIndices.length; k += 1) {
        chainLen += vecDist(
          this.worldPositions[chain.jointIndices[k - 1]!]!,
          this.worldPositions[chain.jointIndices[k]!]!
        );
      }
      tasks.push({
        jointIndex: effIdx,
        target: chain.target,
        priority: chain.priority,
        weight: chain.weight,
        maxStep: Math.max(0.25, chainLen * 0.45)
      });
      for (let k = 0; k < chain.jointIndices.length - 1; k += 1) {
        activeJointSet.add(chain.jointIndices[k]!);
      }
      if (chain.loopClosure) {
        tasks.push({
          jointIndex: chain.loopClosure.jointIndex,
          target: chain.loopClosure.anchor,
          priority: chain.priority * chain.loopClosure.weight,
          weight: 1,
          maxStep: Math.max(0.25, chainLen * 0.45)
        });
        // Add all ancestors of the loop-closure joint.
        let p = this.joints[chain.loopClosure.jointIndex]!.parentIndex;
        while (p >= 0) {
          activeJointSet.add(p);
          p = this.joints[p]!.parentIndex;
        }
      }
    }

    if (tasks.length === 0 || activeJointSet.size === 0) return 0;

    // 2. Build DOF parameterization (1 DOF per hinge joint, 3 DOFs per ball/free joint).
    const activeJoints = Array.from(activeJointSet).sort((a, b) => a - b);
    const dofs: DofMapping[] = [];
    for (const jIdx of activeJoints) {
      const mob = this.joints[jIdx]!.mobility ?? 1;
      const c = this.constraints[jIdx];
      if (c?.kind === "hinge") {
        dofs.push({ jointIndex: jIdx, isHinge: true, axisIndex: 0, mobility: mob });
      } else {
        dofs.push({ jointIndex: jIdx, isHinge: false, axisIndex: 0, mobility: mob });
        dofs.push({ jointIndex: jIdx, isHinge: false, axisIndex: 1, mobility: mob });
        dofs.push({ jointIndex: jIdx, isHinge: false, axisIndex: 2, mobility: mob });
      }
    }
    const numDofs = dofs.length;

    // 3. Group tasks by descending distinct priority tiers for true null-space prioritization.
    const tierValues = Array.from(new Set(tasks.map((t) => t.priority))).sort((a, b) => b - a);
    const tiers: DlsTask[][] = tierValues.map((prio) => tasks.filter((t) => t.priority === prio));

    // Precompute ancestor lookup table.
    const isAnc = new Map<string, boolean>();
    for (const task of tasks) {
      for (const jIdx of activeJoints) {
        isAnc.set(`${jIdx}:${task.jointIndex}`, this.isAncestor(jIdx, task.jointIndex));
      }
    }

    const computeTierErrorsSq = (): number[] =>
      tiers.map((tierTasks) => {
        let sum = 0;
        for (const t of tierTasks) {
          const d = vecDist(this.worldPositions[t.jointIndex]!, t.target);
          sum += t.weight * d * d;
        }
        return sum;
      });

    const isLexicographicallyBetter = (after: readonly number[], before: readonly number[]): boolean => {
      for (let i = 0; i < after.length; i += 1) {
        const diff = after[i]! - before[i]!;
        if (diff < -1e-10) return true;
        if (diff > 1e-6 * Math.max(1, before[i]!)) return false;
      }
      return true;
    };

    const maxTaskError = (): number => {
      let m = 0;
      for (const t of tasks) {
        const d = vecDist(this.worldPositions[t.jointIndex]!, t.target);
        if (d > m) m = d;
      }
      return m;
    };

    let lambda = Math.max(1e-4, initialDamping);
    let iterations = 0;

    for (let iter = 0; iter < maxIterations; iter += 1) {
      iterations = iter + 1;
      if (maxTaskError() <= tolerance) break;

      const errBefore = computeTierErrorsSq();
      const backupRotations = this.localRotations.map((q) => [q[0], q[1], q[2], q[3]] as Quat);

      // Compute DOF world axes for current pose.
      const dofAxes: Vec3[] = dofs.map((dof) => {
        const c = this.constraints[dof.jointIndex];
        if (dof.isHinge && c?.kind === "hinge") {
          return vecNormalize(rotateVecByQuat(vecNormalize(c.axis), this.getParentWorldRotation(dof.jointIndex)));
        }
        const basis: Vec3 = dof.axisIndex === 0 ? [1, 0, 0] : dof.axisIndex === 1 ? [0, 1, 0] : [0, 0, 1];
        return vecNormalize(rotateVecByQuat(basis, this.worldRotations[dof.jointIndex]!));
      });

      let accepted = false;
      for (let retry = 0; retry < 6; retry += 1) {
        const deltaTheta = new Float64Array(numDofs);
        // Null-space projector N (numDofs x numDofs), starts as Identity.
        const N = new Float64Array(numDofs * numDofs);
        for (let i = 0; i < numDofs; i += 1) N[i * numDofs + i] = 1;

        for (let tierIdx = 0; tierIdx < tiers.length; tierIdx += 1) {
          const tierTasks = tiers[tierIdx]!;
          const rows = tierTasks.length * 3;
          const J = new Float64Array(rows * numDofs);
          const e = new Float64Array(rows);
          // Clamp secondary-tier step tighter so first-order null space stays accurate under finite rotations.
          const tierStepCap = tierIdx === 0 ? 1 : 0.35;

          for (let ti = 0; ti < tierTasks.length; ti += 1) {
            const task = tierTasks[ti]!;
            const pEff = this.worldPositions[task.jointIndex]!;
            const rawErr = vecSub(task.target, pEff);
            const rawDist = vecLen(rawErr);
            const stepLim = task.maxStep * tierStepCap;
            const clampedErr =
              rawDist > stepLim ? vecScale(rawErr, stepLim / rawDist) : rawErr;
            const w = Math.sqrt(task.weight);
            e[ti * 3] = clampedErr[0] * w;
            e[ti * 3 + 1] = clampedErr[1] * w;
            e[ti * 3 + 2] = clampedErr[2] * w;

            for (let col = 0; col < numDofs; col += 1) {
              const dof = dofs[col]!;
              if (!isAnc.get(`${dof.jointIndex}:${task.jointIndex}`)) continue;
              const rVec = vecSub(pEff, this.worldPositions[dof.jointIndex]!);
              const colVec = vecCross(dofAxes[col]!, rVec);
              const scale = w * dof.mobility;
              J[(ti * 3) * numDofs + col] = colVec[0] * scale;
              J[(ti * 3 + 1) * numDofs + col] = colVec[1] * scale;
              J[(ti * 3 + 2) * numDofs + col] = colVec[2] * scale;
            }
          }

          // Project Jacobian into current null space: J_eff = J * N.
          const Jeff = new Float64Array(rows * numDofs);
          for (let r = 0; r < rows; r += 1) {
            for (let c = 0; c < numDofs; c += 1) {
              let sum = 0;
              for (let k = 0; k < numDofs; k += 1) {
                sum += J[r * numDofs + k]! * N[k * numDofs + c]!;
              }
              Jeff[r * numDofs + c] = sum;
            }
          }

          // Residual after higher-priority updates: e_rem = e - J * deltaTheta.
          const eRem = new Float64Array(rows);
          for (let r = 0; r < rows; r += 1) {
            let jd = 0;
            for (let k = 0; k < numDofs; k += 1) jd += J[r * numDofs + k]! * deltaTheta[k]!;
            eRem[r] = e[r]! - jd;
          }

          const tierLambda = tierIdx === 0 ? lambda : Math.max(lambda, 0.08);
          const pinv = computeDlsPseudoInverse(Jeff, rows, numDofs, tierLambda);
          for (let c = 0; c < numDofs; c += 1) {
            let d = 0;
            for (let r = 0; r < rows; r += 1) d += pinv[c * rows + r]! * eRem[r]!;
            deltaTheta[c] += d;
          }

          // Update null-space projector with tight damping so lower tiers cannot leak into higher tiers.
          if (tierIdx + 1 < tiers.length) {
            const nullPinv = computeDlsPseudoInverse(Jeff, rows, numDofs, Math.min(lambda, 0.01));
            const nextN = new Float64Array(numDofs * numDofs);
            // P = I - nullPinv * Jeff
            const P = new Float64Array(numDofs * numDofs);
            for (let r = 0; r < numDofs; r += 1) {
              for (let c = 0; c < numDofs; c += 1) {
                let sum = 0;
                for (let k = 0; k < rows; k += 1) sum += nullPinv[r * rows + k]! * Jeff[k * numDofs + c]!;
                P[r * numDofs + c] = (r === c ? 1 : 0) - sum;
              }
            }
            for (let r = 0; r < numDofs; r += 1) {
              for (let c = 0; c < numDofs; c += 1) {
                let sum = 0;
                for (let k = 0; k < numDofs; k += 1) sum += N[r * numDofs + k]! * P[k * numDofs + c]!;
                nextN[r * numDofs + c] = sum;
              }
            }
            N.set(nextN);
          }
        }

        // Apply deltaTheta to joint local rotations (clamped per step for stability).
        for (let i = 0; i < this.localRotations.length; i += 1) {
          const b = backupRotations[i]!;
          this.localRotations[i] = [b[0], b[1], b[2], b[3]];
        }

        const maxAngleStep = 0.45 * stepScale;
        let colIdx = 0;
        while (colIdx < numDofs) {
          const dof = dofs[colIdx]!;
          const jIdx = dof.jointIndex;
          const constraint = this.constraints[jIdx];
          if (dof.isHinge && constraint?.kind === "hinge") {
            const dAngle = clamp(deltaTheta[colIdx]! * stepScale, -maxAngleStep, maxAngleStep);
            const dqLocal = quatFromAxisAngle(vecNormalize(constraint.axis), dAngle);
            this.localRotations[jIdx] = enforceJointConstraint(
              quatNormalize(quatMul(this.localRotations[jIdx]!, dqLocal)),
              constraint,
              this.defaultRestAxis[jIdx]
            );
            colIdx += 1;
          } else {
            const rx = clamp(deltaTheta[colIdx]! * stepScale, -maxAngleStep, maxAngleStep);
            const ry = clamp(deltaTheta[colIdx + 1]! * stepScale, -maxAngleStep, maxAngleStep);
            const rz = clamp(deltaTheta[colIdx + 2]! * stepScale, -maxAngleStep, maxAngleStep);
            const mag = Math.hypot(rx, ry, rz);
            if (mag > EPS) {
              const dqLocal = quatFromAxisAngle([rx / mag, ry / mag, rz / mag], mag);
              let nextLocal = quatNormalize(quatMul(this.localRotations[jIdx]!, dqLocal));
              if (constraint !== undefined) {
                nextLocal = enforceJointConstraint(nextLocal, constraint, this.defaultRestAxis[jIdx]);
              }
              this.localRotations[jIdx] = nextLocal;
            }
            colIdx += 3;
          }
        }

        this.updateForwardKinematics();
        const errAfter = computeTierErrorsSq();
        if (isLexicographicallyBetter(errAfter, errBefore)) {
          lambda = Math.max(1e-4, lambda * 0.65);
          accepted = true;
          break;
        }
        // Reject & increase damping.
        lambda = Math.min(10, lambda * 2.5);
        for (let i = 0; i < this.localRotations.length; i += 1) {
          const b = backupRotations[i]!;
          this.localRotations[i] = [b[0], b[1], b[2], b[3]];
        }
        this.updateForwardKinematics();
      }

      if (!accepted) break;
    }

    return iterations;
  }

  /**
   * Write solved local joint rotations into an Aura3D `PoseBuffer` bound via `SkeletonBinding`.
   * Matching uses `boneNames[i]` when provided, else `joints[i].name`.
   */
  applyToPoseBuffer(
    pose: PoseBuffer,
    skeleton: SkeletonBinding,
    boneNames?: readonly string[]
  ): void {
    for (let i = 0; i < this.joints.length; i += 1) {
      const name = boneNames?.[i] ?? this.joints[i]!.name;
      const slots = skeleton.jointIndicesByName.get(name);
      if (!slots || slots.length === 0) continue;
      const q = this.localRotations[i]!;
      const jointSlot = slots[0]!;
      const base = jointSlot * 4;
      pose.rotations[base] = q[0];
      pose.rotations[base + 1] = q[1];
      pose.rotations[base + 2] = q[2];
      pose.rotations[base + 3] = q[3];
    }
  }
}

export function createProceduralIkRig(
  joints: readonly ProceduralIkJoint[],
  chains: readonly ProceduralIkChainSpec[],
  options?: ProceduralIkSolveOptions
): ProceduralIkRig {
  return new ProceduralIkRig(joints, chains, options);
}
