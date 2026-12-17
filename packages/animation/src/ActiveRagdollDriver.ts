/**
 * ActiveRagdollDriver — PD/PID angular motor pose-tracking active ragdoll driver.
 *
 * Supports:
 * - `"pd-motor"` mode: physically integrated rotational rigid-body joints driven by
 *   quaternion shortest-arc PD/PID motor torques
 * - `"kinematic-blend"` mode: physical impulse & spring response smoothly slerp-blended
 *   with the target animation pose
 * - Per-limb hit-impulse application with proportional stiffness decay on heavy impacts,
 *   optional parent/child stagger propagation, and smooth exponential recovery back to full
 *   pose-tracking strength over `recoverSeconds`.
 *
 * Pure, deterministic, zero Three.js dependencies.
 */

import type { Quat, Vec3 } from "./Keyframe.js";
import type { PoseBuffer } from "./pose/PoseBuffer.js";
import type { SkeletonBinding } from "./pose/SkeletonBinding.js";

export type ActiveRagdollMode = "pd-motor" | "kinematic-blend";

export interface ActiveRagdollLimbConfig {
  readonly id: string;
  readonly parentId?: string;
  /** Rotational moment of inertia (kg·m², > 0, default 0.16). */
  readonly inertia?: number;
  /** Per-limb stiffness gain multiplier (> 0, default 1.0). */
  readonly stiffnessScale?: number;
  /** Per-limb damping gain multiplier (>= 0, default 1.0). */
  readonly dampingScale?: number;
  /** Per-limb PID integral gain (>= 0, default inherits driver integralGain). */
  readonly integralGain?: number;
  /** Maximum motor torque magnitude (N·m, > 0, default 140). */
  readonly maxTorque?: number;
  /** Maximum angular deflection from target pose in radians, in (0, PI] (default PI). */
  readonly maxDeflectionRad?: number;
  /** Initial limb orientation quaternion (default identity). */
  readonly initialRotation?: Quat;
}

export interface ActiveRagdollOptions {
  /** Control architecture (default `"pd-motor"`). */
  readonly mode?: ActiveRagdollMode;
  /** Limb definitions (defaults to a 6-limb humanoid rig: torso, head, left/right arms & legs). */
  readonly limbs?: readonly ActiveRagdollLimbConfig[];
  /** Base proportional angular stiffness Kp (>= 0, default 180). */
  readonly stiffness?: number;
  /** Base derivative angular damping Kd (>= 0, default 24). */
  readonly damping?: number;
  /** Base integral angular gain Ki (>= 0, default 0; > 0 enables full PID tracking). */
  readonly integralGain?: number;
  /** Stiffness decay sensitivity on hit impulses (>= 0, default 0.45). */
  readonly hitReactImpulseDecay?: number;
  /** Minimum retained stiffness ratio on heavy impacts, in [0.02, 1] (default 0.08). */
  readonly minStiffnessRatio?: number;
  /** Time constant in seconds to recover full stiffness and pose tracking (> 0, default 1.2). */
  readonly recoverSeconds?: number;
  /** Base slerp blend factor in `"kinematic-blend"` mode, in [0, 1] (default 0.7). */
  readonly kinematicBlendWeight?: number;
  /** Maximum integration substep size in seconds (default 1 / 120). */
  readonly maxSubstepDt?: number;
}

export interface ActiveRagdollHitImpulseOptions {
  /** Fraction of impulse & stiffness stagger propagated to directly connected limbs, in [0, 1] (default 0.25). */
  readonly propagateToConnected?: number;
  /** Optional override for stiffness decay rate on this specific hit (>= 0). */
  readonly decayOverride?: number;
}

export interface ActiveRagdollLimbState {
  readonly id: string;
  readonly rotation: Quat;
  readonly targetRotation: Quat;
  readonly angularVelocity: Vec3;
  readonly appliedTorque: Vec3;
  /** Current effective stiffness fraction in [minStiffnessRatio, 1]. */
  readonly stiffnessRatio: number;
  /** Current effective Kp = baseStiffness * stiffnessScale * stiffnessRatio. */
  readonly effectiveStiffness: number;
  /** Shortest-arc angular error between `rotation` and `targetRotation` in radians. */
  readonly angularErrorRad: number;
  /** Residual impact stagger intensity in [0, 1]. */
  readonly impactIntensity: number;
}

export interface ActiveRagdollSnapshot {
  readonly mode: ActiveRagdollMode;
  readonly time: number;
  readonly overallStiffnessRatio: number;
  readonly maxAngularErrorRad: number;
  readonly totalKineticEnergy: number;
  readonly limbs: readonly ActiveRagdollLimbState[];
}

interface InternalLimb {
  readonly id: string;
  readonly parentId?: string;
  readonly inertia: number;
  readonly stiffnessScale: number;
  readonly dampingScale: number;
  readonly integralGain: number;
  readonly maxTorque: number;
  readonly maxDeflectionRad: number;
  readonly initialRotation: Quat;
  rotation: Quat;
  targetRotation: Quat;
  angularVelocity: Vec3;
  integralError: Vec3;
  appliedTorque: Vec3;
  stiffnessRatio: number;
  impactIntensity: number;
}

const DEFAULT_HUMANOID_LIMBS: readonly ActiveRagdollLimbConfig[] = [
  { id: "torso", inertia: 0.4, stiffnessScale: 1.2, maxTorque: 220 },
  { id: "head", parentId: "torso", inertia: 0.08, stiffnessScale: 0.9, maxTorque: 70 },
  { id: "leftArm", parentId: "torso", inertia: 0.12, stiffnessScale: 1.0, maxTorque: 110 },
  { id: "rightArm", parentId: "torso", inertia: 0.12, stiffnessScale: 1.0, maxTorque: 110 },
  { id: "leftLeg", parentId: "torso", inertia: 0.2, stiffnessScale: 1.15, maxTorque: 180 },
  { id: "rightLeg", parentId: "torso", inertia: 0.2, stiffnessScale: 1.15, maxTorque: 180 }
];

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

function vecLen(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2]);
}

function vecClampMagnitude(v: Vec3, maxMag: number): Vec3 {
  const l = vecLen(v);
  if (l <= maxMag || l <= EPS) return v;
  const s = maxMag / l;
  return [v[0] * s, v[1] * s, v[2] * s];
}

function quatNormalize(q: Quat): Quat {
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  return l <= EPS ? [0, 0, 0, 1] : [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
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

function quatFromRotationVector(rotVec: Vec3): Quat {
  const angle = vecLen(rotVec);
  if (angle <= EPS) return [0, 0, 0, 1];
  const half = angle * 0.5;
  const s = Math.sin(half) / angle;
  return quatNormalize([rotVec[0] * s, rotVec[1] * s, rotVec[2] * s, Math.cos(half)]);
}

/** Shortest-arc rotation vector `thetaVec` such that `exp(thetaVec) * current = target`. */
function shortestArcErrorVector(current: Quat, target: Quat): { readonly vec: Vec3; readonly angleRad: number } {
  let err = quatNormalize(quatMul(target, quatConjugate(current)));
  if (err[3] < 0) {
    err = [-err[0], -err[1], -err[2], -err[3]];
  }
  const sinHalf = Math.hypot(err[0], err[1], err[2]);
  const angle = 2 * Math.atan2(sinHalf, clamp(err[3], -1, 1));
  if (sinHalf <= EPS || angle <= EPS) {
    return { vec: [0, 0, 0], angleRad: 0 };
  }
  const scale = angle / sinHalf;
  return {
    vec: [err[0] * scale, err[1] * scale, err[2] * scale],
    angleRad: angle
  };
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

/**
 * PD/PID active ragdoll driver with hit-impulse stiffness decay and smooth recovery.
 */
export class ActiveRagdollDriver {
  readonly mode: ActiveRagdollMode;
  private readonly baseStiffness: number;
  private readonly baseDamping: number;
  private readonly baseIntegralGain: number;
  private readonly hitReactImpulseDecay: number;
  private readonly minStiffnessRatio: number;
  private readonly recoverSeconds: number;
  private readonly kinematicBlendWeight: number;
  private readonly maxSubstepDt: number;
  private readonly limbs: InternalLimb[];
  private readonly limbById = new Map<string, InternalLimb>();
  private elapsedTime = 0;

  constructor(options: ActiveRagdollOptions = {}) {
    const mode = options.mode ?? "pd-motor";
    if (mode !== "pd-motor" && mode !== "kinematic-blend") {
      throw new RangeError(`ActiveRagdollDriver: invalid mode "${String(mode)}".`);
    }
    this.mode = mode;

    const stiffness = options.stiffness ?? 180;
    const damping = options.damping ?? 24;
    const integralGain = options.integralGain ?? 0;
    const hitReactImpulseDecay = options.hitReactImpulseDecay ?? 0.45;
    const minStiffnessRatio = options.minStiffnessRatio ?? 0.08;
    const recoverSeconds = options.recoverSeconds ?? 1.2;
    const kinematicBlendWeight = options.kinematicBlendWeight ?? 0.7;
    const maxSubstepDt = options.maxSubstepDt ?? 1 / 120;

    if (!Number.isFinite(stiffness) || stiffness < 0) {
      throw new RangeError("ActiveRagdollDriver: stiffness must be finite and non-negative.");
    }
    if (!Number.isFinite(damping) || damping < 0) {
      throw new RangeError("ActiveRagdollDriver: damping must be finite and non-negative.");
    }
    if (!Number.isFinite(integralGain) || integralGain < 0) {
      throw new RangeError("ActiveRagdollDriver: integralGain must be finite and non-negative.");
    }
    if (!Number.isFinite(hitReactImpulseDecay) || hitReactImpulseDecay < 0) {
      throw new RangeError("ActiveRagdollDriver: hitReactImpulseDecay must be finite and non-negative.");
    }
    if (!Number.isFinite(minStiffnessRatio) || minStiffnessRatio < 0.02 || minStiffnessRatio > 1) {
      throw new RangeError("ActiveRagdollDriver: minStiffnessRatio must be within [0.02, 1].");
    }
    if (!Number.isFinite(recoverSeconds) || recoverSeconds <= 0) {
      throw new RangeError("ActiveRagdollDriver: recoverSeconds must be finite and positive.");
    }
    if (!Number.isFinite(kinematicBlendWeight) || kinematicBlendWeight < 0 || kinematicBlendWeight > 1) {
      throw new RangeError("ActiveRagdollDriver: kinematicBlendWeight must be within [0, 1].");
    }
    if (!Number.isFinite(maxSubstepDt) || maxSubstepDt <= 0) {
      throw new RangeError("ActiveRagdollDriver: maxSubstepDt must be finite and positive.");
    }

    this.baseStiffness = stiffness;
    this.baseDamping = damping;
    this.baseIntegralGain = integralGain;
    this.hitReactImpulseDecay = hitReactImpulseDecay;
    this.minStiffnessRatio = minStiffnessRatio;
    this.recoverSeconds = recoverSeconds;
    this.kinematicBlendWeight = kinematicBlendWeight;
    this.maxSubstepDt = maxSubstepDt;

    const rawLimbs = options.limbs ?? DEFAULT_HUMANOID_LIMBS;
    if (!Array.isArray(rawLimbs) || rawLimbs.length === 0) {
      throw new RangeError("ActiveRagdollDriver requires at least one limb.");
    }

    this.limbs = rawLimbs.map((cfg, idx) => {
      if (!cfg.id || typeof cfg.id !== "string") {
        throw new RangeError(`ActiveRagdollDriver: limb[${idx}] requires a non-empty id.`);
      }
      if (this.limbById.has(cfg.id)) {
        throw new RangeError(`ActiveRagdollDriver: duplicate limb id "${cfg.id}".`);
      }
      const inertia = cfg.inertia ?? 0.16;
      const stiffnessScale = cfg.stiffnessScale ?? 1.0;
      const dampingScale = cfg.dampingScale ?? 1.0;
      const limbKi = cfg.integralGain ?? this.baseIntegralGain;
      const maxTorque = cfg.maxTorque ?? 140;
      const maxDeflectionRad = cfg.maxDeflectionRad ?? Math.PI;
      if (!Number.isFinite(inertia) || inertia <= 0) {
        throw new RangeError(`ActiveRagdollDriver: limb "${cfg.id}" inertia must be positive.`);
      }
      if (!Number.isFinite(stiffnessScale) || stiffnessScale <= 0) {
        throw new RangeError(`ActiveRagdollDriver: limb "${cfg.id}" stiffnessScale must be positive.`);
      }
      if (!Number.isFinite(dampingScale) || dampingScale < 0) {
        throw new RangeError(`ActiveRagdollDriver: limb "${cfg.id}" dampingScale must be non-negative.`);
      }
      if (!Number.isFinite(limbKi) || limbKi < 0) {
        throw new RangeError(`ActiveRagdollDriver: limb "${cfg.id}" integralGain must be non-negative.`);
      }
      if (!Number.isFinite(maxTorque) || maxTorque <= 0) {
        throw new RangeError(`ActiveRagdollDriver: limb "${cfg.id}" maxTorque must be positive.`);
      }
      if (!Number.isFinite(maxDeflectionRad) || maxDeflectionRad <= 0 || maxDeflectionRad > Math.PI) {
        throw new RangeError(`ActiveRagdollDriver: limb "${cfg.id}" maxDeflectionRad must be in (0, PI].`);
      }
      const initRot = cfg.initialRotation ? quatNormalize(cfg.initialRotation) : ([0, 0, 0, 1] as Quat);
      if (cfg.initialRotation !== undefined) assertFiniteQuat(`limb "${cfg.id}".initialRotation`, cfg.initialRotation);

      const limb: InternalLimb = {
        id: cfg.id,
        parentId: cfg.parentId,
        inertia,
        stiffnessScale,
        dampingScale,
        integralGain: limbKi,
        maxTorque,
        maxDeflectionRad,
        initialRotation: initRot,
        rotation: [initRot[0], initRot[1], initRot[2], initRot[3]],
        targetRotation: [initRot[0], initRot[1], initRot[2], initRot[3]],
        angularVelocity: [0, 0, 0],
        integralError: [0, 0, 0],
        appliedTorque: [0, 0, 0],
        stiffnessRatio: 1,
        impactIntensity: 0
      };
      this.limbById.set(cfg.id, limb);
      return limb;
    });
  }

  /** Set target animation rotations for one or more limbs. */
  setTargetPose(targetRotations: Readonly<Record<string, Quat>>): void {
    for (const [id, q] of Object.entries(targetRotations)) {
      const limb = this.limbById.get(id);
      if (!limb) {
        throw new RangeError(`ActiveRagdollDriver.setTargetPose: unknown limb "${id}".`);
      }
      assertFiniteQuat(`targetRotations["${id}"]`, q);
      limb.targetRotation = quatNormalize(q);
    }
  }

  /**
   * Apply a physical angular hit impulse (in N·m·s) to a limb. Heavy impacts reduce
   * the limb's effective stiffness ratio according to `hitReactImpulseDecay` and
   * optionally propagate a fraction of the stagger to connected parent/child limbs.
   */
  applyHitImpulse(
    limbId: string,
    angularImpulse: Vec3,
    options: ActiveRagdollHitImpulseOptions = {}
  ): void {
    const limb = this.limbById.get(limbId);
    if (!limb) {
      throw new RangeError(`ActiveRagdollDriver.applyHitImpulse: unknown limb "${limbId}".`);
    }
    assertFiniteVec3("angularImpulse", angularImpulse);
    const propagate = options.propagateToConnected ?? 0.25;
    if (!Number.isFinite(propagate) || propagate < 0 || propagate > 1) {
      throw new RangeError("ActiveRagdollDriver.applyHitImpulse: propagateToConnected must be in [0, 1].");
    }
    const decayRate = options.decayOverride ?? this.hitReactImpulseDecay;
    if (!Number.isFinite(decayRate) || decayRate < 0) {
      throw new RangeError("ActiveRagdollDriver.applyHitImpulse: decayOverride must be non-negative.");
    }

    const applyTo = (target: InternalLimb, imp: Vec3): void => {
      const mag = vecLen(imp);
      target.angularVelocity = [
        target.angularVelocity[0] + imp[0] / target.inertia,
        target.angularVelocity[1] + imp[1] / target.inertia,
        target.angularVelocity[2] + imp[2] / target.inertia
      ];
      if (mag > EPS && decayRate > 0) {
        const decayFactor = Math.exp(-mag * decayRate);
        target.stiffnessRatio = Math.max(this.minStiffnessRatio, target.stiffnessRatio * decayFactor);
        target.impactIntensity = clamp(target.impactIntensity + (1 - decayFactor), 0, 1);
      }
      // Clear accumulated integral windup on sudden impact.
      target.integralError = [0, 0, 0];
    };

    applyTo(limb, angularImpulse);

    if (propagate > 0) {
      const scaled: Vec3 = [
        angularImpulse[0] * propagate,
        angularImpulse[1] * propagate,
        angularImpulse[2] * propagate
      ];
      if (limb.parentId) {
        const parent = this.limbById.get(limb.parentId);
        if (parent) applyTo(parent, scaled);
      }
      for (const candidate of this.limbs) {
        if (candidate.parentId === limb.id) {
          applyTo(candidate, scaled);
        }
      }
    }
  }

  /** Step active ragdoll dynamics forward by `dt` seconds. */
  step(dt: number, targetRotations?: Readonly<Record<string, Quat>>): ActiveRagdollSnapshot {
    if (!Number.isFinite(dt) || dt <= 0) {
      throw new RangeError("ActiveRagdollDriver.step: dt must be finite and positive.");
    }
    if (targetRotations) {
      this.setTargetPose(targetRotations);
    }

    const substeps = Math.max(1, Math.ceil(dt / this.maxSubstepDt));
    const h = dt / substeps;
    const recoverRate = 3.5 / this.recoverSeconds;

    for (let s = 0; s < substeps; s += 1) {
      this.elapsedTime += h;
      const recoverAlpha = 1 - Math.exp(-recoverRate * h);

      for (const limb of this.limbs) {
        // 1. Smoothly recover stiffness ratio and stagger intensity toward 1 / 0.
        if (limb.stiffnessRatio < 1) {
          limb.stiffnessRatio = Math.min(1, limb.stiffnessRatio + (1 - limb.stiffnessRatio) * recoverAlpha);
          if (1 - limb.stiffnessRatio < 1e-4) limb.stiffnessRatio = 1;
        }
        if (limb.impactIntensity > 0) {
          limb.impactIntensity = Math.max(0, limb.impactIntensity * (1 - recoverAlpha));
          if (limb.impactIntensity < 1e-4) limb.impactIntensity = 0;
        }

        // 2. Compute shortest-arc orientation error toward target animation pose.
        const err = shortestArcErrorVector(limb.rotation, limb.targetRotation);

        // 3. PID angular motor torque.
        const kp = this.baseStiffness * limb.stiffnessScale * limb.stiffnessRatio;
        const kd = this.baseDamping * limb.dampingScale * Math.sqrt(Math.max(0.05, limb.stiffnessRatio));
        const ki = limb.integralGain * limb.stiffnessRatio;

        if (ki > 0) {
          limb.integralError = vecClampMagnitude(
            [
              limb.integralError[0] + err.vec[0] * h,
              limb.integralError[1] + err.vec[1] * h,
              limb.integralError[2] + err.vec[2] * h
            ],
            1.5
          );
        }

        const rawTorque: Vec3 = [
          kp * err.vec[0] + ki * limb.integralError[0] - kd * limb.angularVelocity[0],
          kp * err.vec[1] + ki * limb.integralError[1] - kd * limb.angularVelocity[1],
          kp * err.vec[2] + ki * limb.integralError[2] - kd * limb.angularVelocity[2]
        ];
        const torque = vecClampMagnitude(rawTorque, limb.maxTorque);
        limb.appliedTorque = torque;

        // 4. Semi-implicit rotational integration.
        const nextOmega: Vec3 = [
          limb.angularVelocity[0] + (torque[0] / limb.inertia) * h,
          limb.angularVelocity[1] + (torque[1] / limb.inertia) * h,
          limb.angularVelocity[2] + (torque[2] / limb.inertia) * h
        ];
        const dq = quatFromRotationVector([nextOmega[0] * h, nextOmega[1] * h, nextOmega[2] * h]);
        let nextRot = quatNormalize(quatMul(dq, limb.rotation));

        if (this.mode === "kinematic-blend") {
          // Physically perturbed pose smoothly blended back toward animation target proportional to stiffnessRatio.
          const blendRate = 1 - Math.exp(-this.kinematicBlendWeight * 18 * limb.stiffnessRatio * h);
          nextRot = quatSlerp(nextRot, limb.targetRotation, blendRate);
          // Damp residual angular velocity smoothly in kinematic-blend mode.
          const vKeep = Math.exp(-4 * limb.stiffnessRatio * h);
          limb.angularVelocity = [nextOmega[0] * vKeep, nextOmega[1] * vKeep, nextOmega[2] * vKeep];
        } else {
          limb.angularVelocity = nextOmega;
        }

        // 5. Enforce optional maximum deflection cone relative to target pose.
        if (limb.maxDeflectionRad < Math.PI - 1e-5) {
          const postErr = shortestArcErrorVector(limb.targetRotation, nextRot);
          if (postErr.angleRad > limb.maxDeflectionRad) {
            const ratio = limb.maxDeflectionRad / postErr.angleRad;
            const clampedDq = quatFromRotationVector([
              postErr.vec[0] * ratio,
              postErr.vec[1] * ratio,
              postErr.vec[2] * ratio
            ]);
            nextRot = quatNormalize(quatMul(clampedDq, limb.targetRotation));
          }
        }

        limb.rotation = nextRot;
      }
    }

    return this.getSnapshot();
  }

  getLimbState(limbId: string): ActiveRagdollLimbState {
    const limb = this.limbById.get(limbId);
    if (!limb) {
      throw new RangeError(`ActiveRagdollDriver.getLimbState: unknown limb "${limbId}".`);
    }
    const err = shortestArcErrorVector(limb.rotation, limb.targetRotation);
    return {
      id: limb.id,
      rotation: [limb.rotation[0], limb.rotation[1], limb.rotation[2], limb.rotation[3]],
      targetRotation: [limb.targetRotation[0], limb.targetRotation[1], limb.targetRotation[2], limb.targetRotation[3]],
      angularVelocity: [limb.angularVelocity[0], limb.angularVelocity[1], limb.angularVelocity[2]],
      appliedTorque: [limb.appliedTorque[0], limb.appliedTorque[1], limb.appliedTorque[2]],
      stiffnessRatio: limb.stiffnessRatio,
      effectiveStiffness: this.baseStiffness * limb.stiffnessScale * limb.stiffnessRatio,
      angularErrorRad: err.angleRad,
      impactIntensity: limb.impactIntensity
    };
  }

  getSnapshot(): ActiveRagdollSnapshot {
    let stiffnessSum = 0;
    let maxErr = 0;
    let totalKe = 0;
    const limbs: ActiveRagdollLimbState[] = this.limbs.map((limb) => {
      const state = this.getLimbState(limb.id);
      stiffnessSum += state.stiffnessRatio;
      if (state.angularErrorRad > maxErr) maxErr = state.angularErrorRad;
      const w2 =
        limb.angularVelocity[0] * limb.angularVelocity[0] +
        limb.angularVelocity[1] * limb.angularVelocity[1] +
        limb.angularVelocity[2] * limb.angularVelocity[2];
      totalKe += 0.5 * limb.inertia * w2;
      return state;
    });

    return {
      mode: this.mode,
      time: this.elapsedTime,
      overallStiffnessRatio: limbs.length > 0 ? stiffnessSum / limbs.length : 1,
      maxAngularErrorRad: maxErr,
      totalKineticEnergy: totalKe,
      limbs
    };
  }

  /** Write solved active ragdoll limb rotations into an Aura3D `PoseBuffer`. */
  applyToPoseBuffer(
    pose: PoseBuffer,
    skeleton: SkeletonBinding,
    limbBoneMap?: Readonly<Record<string, string>>
  ): void {
    for (const limb of this.limbs) {
      const boneName = limbBoneMap?.[limb.id] ?? limb.id;
      const slots = skeleton.jointIndicesByName.get(boneName);
      if (!slots || slots.length === 0) continue;
      const base = slots[0]! * 4;
      pose.rotations[base] = limb.rotation[0];
      pose.rotations[base + 1] = limb.rotation[1];
      pose.rotations[base + 2] = limb.rotation[2];
      pose.rotations[base + 3] = limb.rotation[3];
    }
  }

  reset(): void {
    this.elapsedTime = 0;
    for (const limb of this.limbs) {
      limb.rotation = [limb.initialRotation[0], limb.initialRotation[1], limb.initialRotation[2], limb.initialRotation[3]];
      limb.targetRotation = [limb.initialRotation[0], limb.initialRotation[1], limb.initialRotation[2], limb.initialRotation[3]];
      limb.angularVelocity = [0, 0, 0];
      limb.integralError = [0, 0, 0];
      limb.appliedTorque = [0, 0, 0];
      limb.stiffnessRatio = 1;
      limb.impactIntensity = 0;
    }
  }
}

export function createActiveRagdollDriver(options?: ActiveRagdollOptions): ActiveRagdollDriver {
  return new ActiveRagdollDriver(options);
}
