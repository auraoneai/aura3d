/**
 * Aura3D 6.4.1 — Public `animation.*` procedural animation, IK, terrain foot-lock,
 * VRM 1.0 spring-bone, multi-leg creature gait, active ragdoll, and unified
 * multi-mode transform locomotion builders.
 *
 * Pure, side-effect-free lazy leaf module (0 B minimal WebGL2 startup impact).
 * Wired onto `animation.*` in WP-18.
 */

import {
  ActiveRagdollDriver,
  ProceduralGaitController,
  ProceduralIkRig,
  TerrainFootLockController,
  TransformLocomotionController,
  VrmSpringBoneSystem,
  parseVrmSpringBoneExtension,
  type ActiveRagdollHitImpulseOptions,
  type ActiveRagdollLimbConfig,
  type ActiveRagdollMode,
  type ActiveRagdollOptions,
  type ActiveRagdollSnapshot,
  type ProceduralGaitInput,
  type ProceduralGaitLegConfig,
  type ProceduralGaitPattern,
  type ProceduralGaitState,
  type ProceduralIkChainSpec,
  type ProceduralIkJoint,
  type ProceduralIkJointConstraint,
  type ProceduralIkSolveOptions,
  type ProceduralIkSolveResult,
  type ProceduralIkSolverKind,
  type ProceduralPoseBuffer,
  type ProceduralSkeletonBinding,
  type Quat,
  type TerrainFootLockInput,
  type TerrainFootLockState,
  type TerrainFootSpec,
  type TerrainSurfaceSource,
  type TransformLocomotionInput,
  type TransformLocomotionMode,
  type TransformLocomotionState,
  type Vec3,
  type VrmGltfDocumentJson,
  type VrmGltfNodeTransform,
  type VrmSpringChainConfig,
  type VrmSpringCollider,
  type VrmSpringRootPose,
  type VrmSpringSystemSnapshot,
  type VrmWindField,
  type VrmcSpringBoneExtensionJson
} from "@aura3d/animation";
import type { AuraVec3 } from "./types.js";

export type AuraProceduralActorRef =
  | string
  | { readonly name?: string; readonly id?: string; readonly skeleton?: ProceduralSkeletonBinding }
  | object;

function resolveActorLabel(actor: AuraProceduralActorRef, fallback: string): string {
  if (typeof actor === "string") {
    const trimmed = actor.trim();
    if (!trimmed) throw new RangeError(`${fallback}: actor name must be non-empty.`);
    return trimmed;
  }
  if (actor === null || actor === undefined || typeof actor !== "object") {
    throw new RangeError(`${fallback}: actor must be a non-empty string or actor handle.`);
  }
  const named = actor as { readonly name?: unknown; readonly id?: unknown };
  if (typeof named.name === "string" && named.name.length > 0) return named.name;
  if (typeof named.id === "string" && named.id.length > 0) return named.id;
  return fallback;
}

/* ========================================================================= */
/* 1. animation.ik                                                           */
/* ========================================================================= */

export interface AuraAnimationIkOptions {
  readonly solver?: ProceduralIkSolverKind;
  readonly joints?: readonly ProceduralIkJoint[];
  readonly chains: readonly ProceduralIkChainSpec[];
  /** Optional joint-index -> constraint map merged onto `joints`. */
  readonly constraints?: Readonly<Record<number, ProceduralIkJointConstraint>>;
  readonly damping?: number;
  readonly maxIterations?: number;
  readonly tolerance?: number;
  readonly stepScale?: number;
  readonly allowStretch?: boolean;
}

export interface AuraAnimationIkHandle {
  readonly kind: "aura-animation-ik";
  readonly actor: string;
  readonly solver: ProceduralIkSolverKind;
  readonly rig: ProceduralIkRig;
  setTarget(chainId: string, target: AuraVec3, pole?: AuraVec3): void;
  setLoopAnchor(chainId: string, anchor: AuraVec3): void;
  solve(options?: ProceduralIkSolveOptions): ProceduralIkSolveResult;
  applyToPoseBuffer(pose: ProceduralPoseBuffer, skeleton: ProceduralSkeletonBinding, boneNames?: readonly string[]): void;
  reset(): void;
}

function synthesizeDefaultJointsFromChains(
  chains: readonly ProceduralIkChainSpec[],
  constraints?: Readonly<Record<number, ProceduralIkJointConstraint>>
): ProceduralIkJoint[] {
  let maxIndex = -1;
  const parentMap = new Map<number, number>();
  for (const chain of chains) {
    for (let k = 0; k < chain.jointIndices.length; k += 1) {
      const idx = chain.jointIndices[k]!;
      if (idx > maxIndex) maxIndex = idx;
      if (k > 0 && !parentMap.has(idx)) {
        parentMap.set(idx, chain.jointIndices[k - 1]!);
      }
    }
  }
  if (maxIndex < 1) {
    throw new RangeError("animation.ik: chains must reference at least 2 joints.");
  }
  const joints: ProceduralIkJoint[] = [];
  for (let i = 0; i <= maxIndex; i += 1) {
    const parentIndex = parentMap.get(i) ?? (i === 0 ? -1 : i - 1);
    joints.push({
      name: `joint_${i}`,
      parentIndex,
      localPosition: parentIndex < 0 ? [0, 0, 0] : [0, 0.5, 0],
      constraint: constraints?.[i]
    });
  }
  return joints;
}

/**
 * Create a procedural IK rig (`two-bone`, `fabrik`, `ccd`, `hybrid-ccd-fabrik`,
 * or `closed-chain-dls`) bound to an actor.
 */
export function animationIk(
  actor: AuraProceduralActorRef,
  options: AuraAnimationIkOptions
): AuraAnimationIkHandle {
  const actorLabel = resolveActorLabel(actor, "animation.ik");
  if (!options || !Array.isArray(options.chains) || options.chains.length === 0) {
    throw new RangeError("animation.ik requires a non-empty chains array.");
  }
  const solver: ProceduralIkSolverKind = options.solver ?? "hybrid-ccd-fabrik";
  const baseJoints: ProceduralIkJoint[] = options.joints
    ? options.joints.map((j, idx) => ({
        ...j,
        constraint: options.constraints?.[idx] ?? j.constraint
      }))
    : synthesizeDefaultJointsFromChains(options.chains, options.constraints);

  const rig = new ProceduralIkRig(baseJoints, options.chains, {
    solver,
    damping: options.damping,
    maxIterations: options.maxIterations,
    tolerance: options.tolerance,
    stepScale: options.stepScale,
    allowStretch: options.allowStretch
  });

  return {
    kind: "aura-animation-ik",
    actor: actorLabel,
    solver,
    rig,
    setTarget: (chainId, target, pole) => rig.setTarget(chainId, target, pole),
    setLoopAnchor: (chainId, anchor) => rig.setLoopAnchor(chainId, anchor),
    solve: (override) => rig.solve(override),
    applyToPoseBuffer: (pose, skeleton, boneNames) => rig.applyToPoseBuffer(pose, skeleton, boneNames),
    reset: () => rig.resetToRestPose()
  };
}

/* ========================================================================= */
/* 2. animation.footLock                                                     */
/* ========================================================================= */

export interface AuraAnimationFootLockOptions {
  readonly terrain: TerrainSurfaceSource;
  readonly feet?: readonly TerrainFootSpec[];
  readonly maxStepHeight?: number;
  readonly pelvisDrop?: boolean;
  readonly maxPelvisDrop?: number;
  readonly pelvisSmoothRate?: number;
  readonly alignFootNormal?: boolean;
  readonly maxFootTiltRad?: number;
  readonly nominalPelvisHeight?: number;
  readonly baseStrideLength?: number;
  readonly baseCadenceHz?: number;
  readonly swingClearance?: number;
  readonly dutyFactor?: number;
}

export interface AuraAnimationFootLockHandle {
  readonly kind: "aura-animation-foot-lock";
  readonly actor: string;
  readonly controller: TerrainFootLockController;
  update(input: TerrainFootLockInput): TerrainFootLockState;
  reset(): void;
}

/**
 * Create a predictive slope/stair terrain foot-lock controller with pelvis drop
 * compensation and ground-normal foot alignment.
 */
export function animationFootLock(
  actor: AuraProceduralActorRef,
  options: AuraAnimationFootLockOptions
): AuraAnimationFootLockHandle {
  const actorLabel = resolveActorLabel(actor, "animation.footLock");
  if (!options) {
    throw new RangeError("animation.footLock requires options with a terrain source.");
  }
  const controller = new TerrainFootLockController(options);
  return {
    kind: "aura-animation-foot-lock",
    actor: actorLabel,
    controller,
    update: (input) => controller.update(input),
    reset: () => controller.reset()
  };
}

/* ========================================================================= */
/* 3. animation.springBones                                                  */
/* ========================================================================= */

export interface AuraAnimationSpringBonesOptions {
  readonly chains: readonly string[];
  /** Optional explicit chain joint specifications overriding named defaults. */
  readonly chainConfigs?: readonly VrmSpringChainConfig[];
  readonly stiffness?: number;
  readonly drag?: number;
  readonly gravity?: AuraVec3;
  readonly wind?: VrmWindField;
  readonly colliders?: readonly VrmSpringCollider[];
  /** When true, parses `vrmExtension` (VRM 1.0 `VRMC_springBone` JSON) automatically. */
  readonly vrmAutoImport?: boolean;
  readonly vrmExtension?: VrmcSpringBoneExtensionJson | VrmGltfDocumentJson;
  readonly nodeTransforms?: Readonly<Record<number, VrmGltfNodeTransform>> | readonly VrmGltfNodeTransform[];
  readonly substeps?: number;
  readonly constraintIterations?: number;
}

export interface AuraAnimationSpringBonesHandle {
  readonly kind: "aura-animation-spring-bones";
  readonly actor: string;
  readonly system: VrmSpringBoneSystem;
  step(dt: number, rootPoses?: Readonly<Record<string, VrmSpringRootPose>>): VrmSpringSystemSnapshot;
  setWind(wind: VrmWindField): void;
  setGravity(gravity: AuraVec3): void;
  updateColliders(colliders: readonly VrmSpringCollider[]): void;
  applyToPoseBuffer(pose: ProceduralPoseBuffer, skeleton: ProceduralSkeletonBinding): void;
  getSnapshot(): VrmSpringSystemSnapshot;
  reset(): void;
}

/**
 * Create a VRM 1.0 compatible Verlet spring-bone secondary dynamics system with
 * inside/outside sphere, capsule, and plane colliders and world wind coupling.
 */
export function animationSpringBones(
  actor: AuraProceduralActorRef,
  options: AuraAnimationSpringBonesOptions
): AuraAnimationSpringBonesHandle {
  const actorLabel = resolveActorLabel(actor, "animation.springBones");
  if (!options) {
    throw new RangeError("animation.springBones requires options.");
  }
  const stiffness = options.stiffness ?? 1.0;
  const drag = options.drag ?? 0.4;
  if (!Number.isFinite(stiffness) || stiffness < 0) {
    throw new RangeError("animation.springBones: stiffness must be finite and non-negative.");
  }
  if (!Number.isFinite(drag) || drag < 0 || drag > 1) {
    throw new RangeError("animation.springBones: drag must be within [0, 1].");
  }

  let chains: readonly VrmSpringChainConfig[];
  let colliders: readonly VrmSpringCollider[] = options.colliders ?? [];

  if (options.vrmAutoImport && options.vrmExtension) {
    const parsed = parseVrmSpringBoneExtension(options.vrmExtension, options.nodeTransforms);
    chains = parsed.chains;
    colliders = [...parsed.colliders, ...(options.colliders ?? [])];
  } else if (options.chainConfigs && options.chainConfigs.length > 0) {
    chains = options.chainConfigs;
  } else {
    if (!Array.isArray(options.chains) || options.chains.length === 0) {
      throw new RangeError("animation.springBones requires a non-empty chains list or vrmExtension.");
    }
    chains = options.chains.map((name, idx) => {
      if (!name || typeof name !== "string") {
        throw new RangeError(`animation.springBones: chains[${idx}] must be a non-empty string.`);
      }
      return {
        name,
        joints: [
          { name: `${name}_0`, position: [idx * 0.15, 1.5, 0] as Vec3, stiffness, dragForce: drag },
          { name: `${name}_1`, position: [idx * 0.15, 1.3, 0] as Vec3, stiffness, dragForce: drag },
          { name: `${name}_2`, position: [idx * 0.15, 1.1, 0] as Vec3, stiffness, dragForce: drag },
          { name: `${name}_3`, position: [idx * 0.15, 0.9, 0] as Vec3, stiffness, dragForce: drag }
        ]
      };
    });
  }

  const system = new VrmSpringBoneSystem({
    chains,
    colliders,
    gravity: options.gravity,
    wind: options.wind,
    substeps: options.substeps,
    constraintIterations: options.constraintIterations
  });

  return {
    kind: "aura-animation-spring-bones",
    actor: actorLabel,
    system,
    step: (dt, rootPoses) => system.step(dt, rootPoses),
    setWind: (wind) => system.setWind(wind),
    setGravity: (gravity) => system.setGravity(gravity),
    updateColliders: (next) => system.updateColliders(next),
    applyToPoseBuffer: (pose, skeleton) => system.applyToPoseBuffer(pose, skeleton),
    getSnapshot: () => system.getSnapshot(),
    reset: () => system.reset()
  };
}

/* ========================================================================= */
/* 4. animation.proceduralGait                                               */
/* ========================================================================= */

export interface AuraAnimationProceduralGaitOptions {
  readonly legs: number;
  readonly gait: ProceduralGaitPattern;
  readonly climbWalls?: boolean;
  readonly stepHeight?: number;
  readonly stepTriggerDistance?: number;
  readonly stepDuration?: number;
  readonly bodyFlex?: number;
  readonly bodyClearance?: number;
  readonly bodyLength?: number;
  readonly bodyWidth?: number;
  readonly legConfigs?: readonly ProceduralGaitLegConfig[];
}

export interface AuraAnimationProceduralGaitHandle {
  readonly kind: "aura-animation-procedural-gait";
  readonly creature: string;
  readonly gait: ProceduralGaitPattern;
  readonly controller: ProceduralGaitController;
  step(input: ProceduralGaitInput): ProceduralGaitState;
  reset(): void;
}

/**
 * Create a zero-clip multi-leg procedural creature gait synthesizer
 * (`quadruped`, `alternating-tripod`, `alternating-tetrapod`, `biped-mech`).
 */
export function animationProceduralGait(
  creature: AuraProceduralActorRef,
  options: AuraAnimationProceduralGaitOptions
): AuraAnimationProceduralGaitHandle {
  const creatureLabel = resolveActorLabel(creature, "animation.proceduralGait");
  if (!options) {
    throw new RangeError("animation.proceduralGait requires options.");
  }
  const controller = new ProceduralGaitController(options);
  return {
    kind: "aura-animation-procedural-gait",
    creature: creatureLabel,
    gait: options.gait,
    controller,
    step: (input) => controller.step(input),
    reset: () => controller.reset()
  };
}

/* ========================================================================= */
/* 5. animation.activeRagdoll                                                */
/* ========================================================================= */

export interface AuraAnimationActiveRagdollOptions {
  readonly mode?: ActiveRagdollMode;
  readonly limbs?: readonly ActiveRagdollLimbConfig[];
  readonly stiffness?: number;
  readonly damping?: number;
  readonly integralGain?: number;
  readonly hitReactImpulseDecay?: number;
  readonly minStiffnessRatio?: number;
  readonly recoverSeconds?: number;
  readonly kinematicBlendWeight?: number;
  readonly maxSubstepDt?: number;
}

export interface AuraAnimationActiveRagdollHandle {
  readonly kind: "aura-animation-active-ragdoll";
  readonly actor: string;
  readonly mode: ActiveRagdollMode;
  readonly driver: ActiveRagdollDriver;
  setTargetPose(targetRotations: Readonly<Record<string, Quat>>): void;
  applyHitImpulse(limbId: string, angularImpulse: AuraVec3, options?: ActiveRagdollHitImpulseOptions): void;
  step(dt: number, targetRotations?: Readonly<Record<string, Quat>>): ActiveRagdollSnapshot;
  applyToPoseBuffer(pose: ProceduralPoseBuffer, skeleton: ProceduralSkeletonBinding, limbBoneMap?: Readonly<Record<string, string>>): void;
  getSnapshot(): ActiveRagdollSnapshot;
  reset(): void;
}

/**
 * Create a PD/PID angular motor pose-tracking active ragdoll driver with
 * hit-impulse stiffness decay and smooth recovery blending.
 */
export function animationActiveRagdoll(
  actor: AuraProceduralActorRef,
  options: AuraAnimationActiveRagdollOptions = {}
): AuraAnimationActiveRagdollHandle {
  const actorLabel = resolveActorLabel(actor, "animation.activeRagdoll");
  const driver = new ActiveRagdollDriver(options as ActiveRagdollOptions);
  return {
    kind: "aura-animation-active-ragdoll",
    actor: actorLabel,
    mode: driver.mode,
    driver,
    setTargetPose: (targets) => driver.setTargetPose(targets),
    applyHitImpulse: (limbId, impulse, opts) => driver.applyHitImpulse(limbId, impulse, opts),
    step: (dt, targets) => driver.step(dt, targets),
    applyToPoseBuffer: (pose, skeleton, map) => driver.applyToPoseBuffer(pose, skeleton, map),
    getSnapshot: () => driver.getSnapshot(),
    reset: () => driver.reset()
  };
}

/* ========================================================================= */
/* 6. animation.transformLocomotion                                          */
/* ========================================================================= */

export interface AuraAnimationTransformLocomotionOptions {
  readonly modes: readonly TransformLocomotionMode[];
  readonly fixedHz?: number;
  readonly wallLatchAngleDeg?: number;
  readonly crestVault?: boolean;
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
  readonly initialPosition?: AuraVec3;
  readonly initialHeadingRad?: number;
}

export interface AuraAnimationTransformLocomotionHandle {
  readonly kind: "aura-animation-transform-locomotion";
  readonly actor: string;
  readonly wingFoldRig: string;
  readonly controller: TransformLocomotionController;
  step(input: TransformLocomotionInput): TransformLocomotionState;
  getState(): TransformLocomotionState;
  reset(): void;
}

/**
 * Create a unified 100 Hz fixed-step multi-mode locomotion controller seamlessly
 * transitioning a single articulated rig across `run`/`drift` -> magnetic `climb`
 * + rim `crestVault` -> deployable wing `glide`/`fly`.
 */
export function animationTransformLocomotion(
  actor: AuraProceduralActorRef,
  options: AuraAnimationTransformLocomotionOptions
): AuraAnimationTransformLocomotionHandle {
  const actorLabel = resolveActorLabel(actor, "animation.transformLocomotion");
  if (!options) {
    throw new RangeError("animation.transformLocomotion requires options.");
  }
  const controller = new TransformLocomotionController(options);
  return {
    kind: "aura-animation-transform-locomotion",
    actor: actorLabel,
    wingFoldRig: controller.wingFoldRig,
    controller,
    step: (input) => controller.step(input),
    getState: () => controller.getState(),
    reset: () => controller.reset()
  };
}

/** Grouped procedural animation builder exports for WP-18 wiring into `animation.*`. */
export const proceduralAnimationBuilders = {
  ik: animationIk,
  footLock: animationFootLock,
  springBones: animationSpringBones,
  proceduralGait: animationProceduralGait,
  activeRagdoll: animationActiveRagdoll,
  transformLocomotion: animationTransformLocomotion
} as const;
