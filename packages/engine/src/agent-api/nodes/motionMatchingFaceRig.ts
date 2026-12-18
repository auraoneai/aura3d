/**
 * Aura3D 6.4.2 — Public `animation.*` Motion Matching, Bollo/Holden Critically
 * Damped Spring Inertialization, and Canonical ARKit-52 / LiveLinkFace / VMC
 * Facial Retargeting builders.
 *
 * Pure, side-effect-free lazy leaf module (0 B minimal WebGL2 startup impact).
 * Wired onto `animation.*` in WP-18.
 */

import {
  ARKIT_52_BLENDSHAPES,
  ARKIT_BLENDSHAPE_COUNT,
  ARKIT_TO_OCULUS_VISEME_MAP,
  ARKIT_TO_VRM_1_0_MAP,
  ArkitFaceRigController,
  BOUND_LARGE,
  BOUND_SMALL,
  BlendStack,
  InertializationBlender,
  LIVELINK_BLEND_SHAPE_COUNT,
  MOTION_FEATURE_DIM,
  MOTION_FEATURE_STRIDE,
  MotionMatcher,
  MotionMatchingDatabase,
  OCULUS_15_VISEMES,
  OCULUS_VISEME_TO_ARKIT_MAP,
  OneEuroFilter,
  TRAJECTORY_HORIZONS,
  VRM_1_0_EXPRESSIONS,
  VRM_1_0_TO_ARKIT_MAP,
  decodeLiveLinkFacePacket,
  decaySpringDamperExact,
  decaySpringDamperExactQuat,
  encodeLiveLinkFacePacket,
  encodeVmcBlendBundle,
  encodeVmcBlendMessage,
  eulerYawPitchRollToQuat,
  halflifeToDamping,
  mapArkitToOculusVisemes,
  mapArkitToVrm,
  mapOculusVisemesToArkit,
  mapVrmToArkit,
  parseVmcBlendMessage,
  predictCharacterTrajectory,
  resolveArkitChannelIndex,
  springCharacterUpdate,
  type ArkitBlendshapeName,
  type ArkitFaceRigOptions,
  type ArkitMorphTargetBinding,
  type ArkitWeightRecipe,
  type BlendStackLayerState,
  type BlendStackOptions,
  type CharacterCapsuleState,
  type FeatureWeights,
  type InertializationBlenderOptions,
  type InertializationPoseView,
  type InertializationVelocityView,
  type LiveLinkFaceEncodeInput,
  type LiveLinkFacePacket,
  type LiveLinkFaceTimecode,
  type MotionBlendMode,
  type MotionMatcherInput,
  type MotionMatcherOptions,
  type MotionMatcherStepResult,
  type MotionMatchingDatabaseConfig,
  type MotionSearchOptions,
  type MotionSearchResult,
  type OculusVisemeName,
  type OneEuroFilterOptions,
  type Quat,
  type QuatSpringState,
  type ScalarSpringState,
  type SearchFilter,
  type Vec3,
  type VmcBlendParseResult,
  type VmcBlendValue,
  type Vrm1ExpressionName
} from "@aura3d/animation";

export {
  ARKIT_52_BLENDSHAPES,
  ARKIT_BLENDSHAPE_COUNT,
  ARKIT_TO_OCULUS_VISEME_MAP,
  ARKIT_TO_VRM_1_0_MAP,
  ArkitFaceRigController,
  BOUND_LARGE,
  BOUND_SMALL,
  BlendStack,
  InertializationBlender,
  LIVELINK_BLEND_SHAPE_COUNT,
  MOTION_FEATURE_DIM,
  MOTION_FEATURE_STRIDE,
  MotionMatcher,
  MotionMatchingDatabase,
  OCULUS_15_VISEMES,
  OCULUS_VISEME_TO_ARKIT_MAP,
  OneEuroFilter,
  TRAJECTORY_HORIZONS,
  VRM_1_0_EXPRESSIONS,
  VRM_1_0_TO_ARKIT_MAP,
  decodeLiveLinkFacePacket,
  decaySpringDamperExact,
  decaySpringDamperExactQuat,
  encodeLiveLinkFacePacket,
  encodeVmcBlendBundle,
  encodeVmcBlendMessage,
  eulerYawPitchRollToQuat,
  halflifeToDamping,
  mapArkitToOculusVisemes,
  mapArkitToVrm,
  mapOculusVisemesToArkit,
  mapVrmToArkit,
  parseVmcBlendMessage,
  predictCharacterTrajectory,
  resolveArkitChannelIndex,
  springCharacterUpdate
};

export type {
  ArkitBlendshapeName,
  ArkitFaceRigOptions,
  ArkitMorphTargetBinding,
  ArkitWeightRecipe,
  BlendStackLayerState,
  BlendStackOptions,
  CharacterCapsuleState,
  FeatureWeights,
  InertializationBlenderOptions,
  InertializationPoseView,
  InertializationVelocityView,
  LiveLinkFaceEncodeInput,
  LiveLinkFacePacket,
  LiveLinkFaceTimecode,
  MotionBlendMode,
  MotionMatcherInput,
  MotionMatcherOptions,
  MotionMatcherStepResult,
  MotionMatchingDatabaseConfig,
  MotionSearchOptions,
  MotionSearchResult,
  OculusVisemeName,
  OneEuroFilterOptions,
  QuatSpringState,
  ScalarSpringState,
  SearchFilter,
  VmcBlendParseResult,
  VmcBlendValue,
  Vrm1ExpressionName
};

export type AuraMotionActorRef =
  | string
  | { readonly name?: string; readonly id?: string }
  | object;

function resolveActorLabel(actor: AuraMotionActorRef, fallback: string): string {
  if (typeof actor === "string") {
    const trimmed = actor.trim();
    if (!trimmed) throw new RangeError(`${fallback}: actor name must be non-empty.`);
    return trimmed;
  }
  if (actor === null || actor === undefined || typeof actor !== "object") {
    throw new RangeError(`${fallback}: actor must be a non-empty string or actor handle.`);
  }
  const named = actor as { readonly name?: unknown; readonly id?: unknown };
  if (typeof named.name === "string" && named.name.trim().length > 0) return named.name.trim();
  if (typeof named.id === "string" && named.id.trim().length > 0) return named.id.trim();
  return fallback;
}

/* ========================================================================= */
/* 1. animation.motionMatching                                               */
/* ========================================================================= */

export interface AuraAnimationMotionMatchingOptions extends MotionMatcherOptions {
  /** Prebuilt database instance OR inline `MotionMatchingDatabaseConfig`. */
  readonly database: MotionMatchingDatabase | MotionMatchingDatabaseConfig;
}

export interface AuraAnimationMotionMatchingHandle {
  readonly kind: "aura-animation-motion-matching";
  readonly actor: string;
  readonly database: MotionMatchingDatabase;
  readonly matcher: MotionMatcher;
  readonly featureDim: typeof MOTION_FEATURE_DIM;
  readonly featureStride: typeof MOTION_FEATURE_STRIDE;
  update(input: MotionMatcherInput, outPose?: InertializationPoseView): MotionMatcherStepResult;
  search(query: ArrayLike<number>, options?: MotionSearchOptions): MotionSearchResult;
  searchBruteForce(query: ArrayLike<number>, options?: MotionSearchOptions): MotionSearchResult;
  predictTrajectory(
    desiredVelX: number,
    desiredVelZ: number,
    desiredYaw?: number,
    outFeatures?: Float32Array
  ): Float32Array;
  setBlendMode(mode: MotionBlendMode): void;
  getCapsule(): Readonly<CharacterCapsuleState>;
  reset(initialFrame?: number): void;
}

/**
 * Create a pure-TS 27-D Motion Matching locomotion controller backed by a 2-level AABB BVH
 * (`BOUND_SMALL = 16`, `BOUND_LARGE = 64`), Holden capsule trajectory predictor, Bollo/Holden
 * critically damped spring inertialization, and UE5-style `BlendStack` fallback.
 */
export function animationMotionMatching(
  actor: AuraMotionActorRef,
  options: AuraAnimationMotionMatchingOptions
): AuraAnimationMotionMatchingHandle {
  const actorLabel = resolveActorLabel(actor, "animation.motionMatching");
  if (!options || !options.database) {
    throw new RangeError("animation.motionMatching requires options with a database or database config.");
  }
  const database =
    options.database instanceof MotionMatchingDatabase
      ? options.database
      : new MotionMatchingDatabase(options.database);

  const velocityHalflife = options.velocityHalflife ?? 0.25;
  const rotationHalflife = options.rotationHalflife ?? 0.18;
  const matcher = new MotionMatcher(database, {
    boneCount: options.boneCount,
    blendMode: options.blendMode,
    searchInterval: options.searchInterval,
    halfLife: options.halfLife,
    blendTime: options.blendTime,
    maxBlendStackLayers: options.maxBlendStackLayers,
    continuingBias: options.continuingBias,
    ignoreNear: options.ignoreNear,
    velocityHalflife,
    rotationHalflife,
    initialFrame: options.initialFrame
  });

  return {
    kind: "aura-animation-motion-matching",
    actor: actorLabel,
    database,
    matcher,
    featureDim: MOTION_FEATURE_DIM,
    featureStride: MOTION_FEATURE_STRIDE,
    update: (input, outPose) => matcher.update(input, outPose),
    search: (query, searchOpts) => database.search(query, searchOpts),
    searchBruteForce: (query, searchOpts) => database.searchBruteForce(query, searchOpts),
    predictTrajectory: (desiredVelX, desiredVelZ, desiredYaw, outFeatures) => {
      const capsule = matcher.getCapsule();
      const speed = Math.hypot(desiredVelX, desiredVelZ);
      const yaw = desiredYaw ?? (speed > 1e-4 ? Math.atan2(desiredVelX, desiredVelZ) : capsule.facingYaw);
      const target = outFeatures ?? new Float32Array(MOTION_FEATURE_STRIDE);
      return predictCharacterTrajectory(
        capsule,
        desiredVelX,
        desiredVelZ,
        yaw,
        velocityHalflife,
        rotationHalflife,
        target
      );
    },
    setBlendMode: (mode) => {
      if (mode !== "inertialization" && mode !== "blend-stack") {
        throw new RangeError(`animation.motionMatching: unsupported blendMode "${String(mode)}".`);
      }
      matcher.blendMode = mode;
    },
    getCapsule: () => matcher.getCapsule(),
    reset: (initialFrame) => matcher.reset(initialFrame)
  };
}

/* ========================================================================= */
/* 2. animation.inertialization                                              */
/* ========================================================================= */

export interface AuraAnimationInertializationOptions extends InertializationBlenderOptions {
  /** Number of skeleton bones in the flat SoA buffers (> 0). */
  readonly boneCount: number;
  /** Optional UE5-style `BlendStack` fallback configuration. */
  readonly blendStack?: boolean | BlendStackOptions;
}

export interface AuraAnimationInertializationHandle {
  readonly kind: "aura-animation-inertialization";
  readonly actor: string;
  readonly boneCount: number;
  readonly blender: InertializationBlender;
  readonly blendStack: BlendStack | null;
  transition(
    srcPose: InertializationPoseView,
    srcVel: InertializationVelocityView | null,
    dstPose: InertializationPoseView,
    dstVel: InertializationVelocityView | null,
    halfLife?: number
  ): void;
  transitionFromCurrent(
    dstPose: InertializationPoseView,
    dstVel?: InertializationVelocityView | null,
    halfLife?: number
  ): void;
  update(
    dstPose: InertializationPoseView,
    dt: number,
    outPose: InertializationPoseView,
    halfLife?: number
  ): InertializationPoseView;
  getOffsetMagnitude(): number;
  isSettled(epsilon?: number): boolean;
  reset(): void;
}

/**
 * Create a zero-allocation Bollo/Holden critically damped spring inertialization blender over
 * flat `Float32Array` SoA pose buffers with $C^1$-continuous chained mid-transition switches.
 */
export function animationInertialization(
  actor: AuraMotionActorRef,
  options: AuraAnimationInertializationOptions
): AuraAnimationInertializationHandle {
  const actorLabel = resolveActorLabel(actor, "animation.inertialization");
  if (!options) {
    throw new RangeError("animation.inertialization requires options with a positive integer boneCount.");
  }
  const blender = new InertializationBlender(options.boneCount, { halfLife: options.halfLife });
  const blendStack = options.blendStack
    ? new BlendStack(options.boneCount, typeof options.blendStack === "object" ? options.blendStack : {})
    : null;

  return {
    kind: "aura-animation-inertialization",
    actor: actorLabel,
    boneCount: blender.boneCount,
    blender,
    blendStack,
    transition: (srcPose, srcVel, dstPose, dstVel, halfLife) =>
      blender.transition(srcPose, srcVel, dstPose, dstVel, halfLife),
    transitionFromCurrent: (dstPose, dstVel, halfLife) =>
      blender.transitionFromCurrent(dstPose, dstVel ?? null, halfLife),
    update: (dstPose, dt, outPose, halfLife) => blender.update(dstPose, dt, outPose, halfLife),
    getOffsetMagnitude: () => blender.getOffsetMagnitude(),
    isSettled: (epsilon) => blender.isSettled(epsilon),
    reset: () => {
      blender.reset();
      blendStack?.reset();
    }
  };
}

/* ========================================================================= */
/* 3. animation.faceRig                                                      */
/* ========================================================================= */

export interface AuraAnimationFaceRigOptions extends ArkitFaceRigOptions {
  /** Optional initial 52-float neutral baseline calibration vector. */
  readonly neutralBaseline?: ArrayLike<number>;
  /** Optional pre-bound ARKit -> mesh morph-target bindings. */
  readonly morphBindings?: readonly ArkitMorphTargetBinding[];
}

export interface AuraAnimationFaceRigHandle {
  readonly kind: "aura-animation-face-rig";
  readonly actor: string;
  readonly controller: ArkitFaceRigController;
  readonly weights: Float32Array;
  readonly headRotation: Float32Array;
  readonly leftEyeGaze: Float32Array;
  readonly rightEyeGaze: Float32Array;
  readonly channelNames: typeof ARKIT_52_BLENDSHAPES;
  setWeight(channel: number | ArkitBlendshapeName, value: number): void;
  setWeights(values: ArrayLike<number> | Readonly<Record<string, number>>): void;
  setHeadRotation(quat: Quat): void;
  setHeadEuler(yawRad: number, pitchRad: number, rollRad: number): void;
  setEyeGaze(left: Vec3, right: Vec3): void;
  applyLiveLinkFacePacket(packet: Uint8Array | ArrayBuffer, dt: number): LiveLinkFacePacket;
  applyVmcMessage(message: Uint8Array | ArrayBuffer | string, dt?: number): VmcBlendParseResult;
  applyVrmExpressions(vrmWeights: Readonly<Partial<Record<Vrm1ExpressionName, number>>>, dt?: number): void;
  applyOculusVisemes(visemeWeights: Readonly<Partial<Record<OculusVisemeName, number>>>, dt?: number): void;
  step(dt: number): Float32Array;
  calibrateNeutral(sample?: ArrayLike<number>): void;
  beginCalibration(): void;
  addCalibrationSample(sample?: ArrayLike<number>): void;
  finishCalibration(): void;
  clearCalibration(): void;
  toVrmExpressions(out?: Record<Vrm1ExpressionName, number>): Record<Vrm1ExpressionName, number>;
  toOculusVisemes(out?: Record<OculusVisemeName, number>): Record<OculusVisemeName, number>;
  writeMorphTargets(
    morphWeights: Float32Array | number[],
    bindings?: readonly ArkitMorphTargetBinding[]
  ): void;
  reset(): void;
}

/**
 * Create a canonical 52-channel ARKit face rig controller with per-channel adaptive One-Euro
 * filtering, neutral baseline calibration, VRM 1.0 / Oculus 15 viseme retargeting, UE5
 * LiveLinkFace 61-float big-endian packet decoding, and VMC/OSC `/VMC/Ext/Blend/Val` ingestion.
 */
export function animationFaceRig(
  actor: AuraMotionActorRef,
  options: AuraAnimationFaceRigOptions = {}
): AuraAnimationFaceRigHandle {
  const actorLabel = resolveActorLabel(actor, "animation.faceRig");
  const controller = new ArkitFaceRigController(options);
  if (options.neutralBaseline) {
    controller.calibrateNeutral(options.neutralBaseline);
  }
  const defaultBindings = options.morphBindings ?? [];

  return {
    kind: "aura-animation-face-rig",
    actor: actorLabel,
    controller,
    weights: controller.weights,
    headRotation: controller.headRotation,
    leftEyeGaze: controller.leftEyeGaze,
    rightEyeGaze: controller.rightEyeGaze,
    channelNames: ARKIT_52_BLENDSHAPES,
    setWeight: (channel, value) => controller.setWeight(channel, value),
    setWeights: (values) => controller.setWeights(values),
    setHeadRotation: (quat) => controller.setHeadRotation(quat),
    setHeadEuler: (yaw, pitch, roll) => controller.setHeadEuler(yaw, pitch, roll),
    setEyeGaze: (left, right) => controller.setEyeGaze(left, right),
    applyLiveLinkFacePacket: (packet, dt) => controller.applyLiveLinkFacePacket(packet, dt),
    applyVmcMessage: (message, dt) => controller.applyVmcMessage(message, dt),
    applyVrmExpressions: (vrmWeights, dt) => controller.applyVrmExpressions(vrmWeights, dt),
    applyOculusVisemes: (visemeWeights, dt) => controller.applyOculusVisemes(visemeWeights, dt),
    step: (dt) => controller.step(dt),
    calibrateNeutral: (sample) => controller.calibrateNeutral(sample),
    beginCalibration: () => controller.beginCalibration(),
    addCalibrationSample: (sample) => controller.addCalibrationSample(sample),
    finishCalibration: () => controller.finishCalibration(),
    clearCalibration: () => controller.clearCalibration(),
    toVrmExpressions: (out) => controller.toVrmExpressions(out),
    toOculusVisemes: (out) => controller.toOculusVisemes(out),
    writeMorphTargets: (morphWeights, bindings) =>
      controller.writeMorphTargets(morphWeights, bindings ?? defaultBindings),
    reset: () => controller.reset()
  };
}

/** Grouped Motion Matching, Inertialization & ARKit Face Rig builders for WP-18 wiring into `animation.*`. */
export const motionMatchingFaceRigBuilders = {
  motionMatching: animationMotionMatching,
  inertialization: animationInertialization,
  faceRig: animationFaceRig
} as const;
