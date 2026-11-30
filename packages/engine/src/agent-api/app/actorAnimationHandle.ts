// Lane 06 (PRD-06 T0.1–T0.3) — actor-animation handle plumbing for the Quality
// Rebuild. CONTRACTS.md §3.2: `app/runtimeNodes.ts` is a PRD-15 file, so the
// empty-pose guard and the lane flag read live here; lane 15 wires the
// `setAnimationPose` call site through `setActorRuntimeAnimationPose` and the
// app's resolved flags through `setQrAnimationFlags` (qr-request filed). Until
// those land, `dispatchActorAnimation` in `compiler/animation.ts` enforces the
// same rejection on the render side, and flags resolve from URL/env per §5.2.

import type { AnimationPose } from "@aura3d/animation";
import { composeMat4, decomposeMat4, eulerXYZFromQuat, multiplyMat4, quatFromEulerXYZ, type Mat4 } from "@aura3d/scene";
import {
  addPrd06ActorConstraint,
  addPrd06ActorSpringBones,
  clearPrd06ActorConstraints,
  clearPrd06ActorSpringBones,
  type Prd06ConstraintSpec,
  type Prd06SpringBonesSpec
} from "../../production-runtime/actor/TypedGLBActorAnimationSeams.js";
import { createBoneMask, type AuraHumanoidBoneMap } from "@aura3d/animation/lanes";
import { boneMaskSkeletonFor, toPoseBoneMaskSpec } from "../animationMask.js";
import type { GLTFSceneAnimationApplyResult } from "@aura3d/assets/gltf-runtime";
import type { QrFlags } from "@aura3d/rendering/contracts";
import { resolveQrFlags } from "../../contracts/flags.js";
import { eulerToQuaternion } from "../eulerQuaternion.js";
import { runtimeNodeParentedWorldPose, setRuntimeNodeParentedWorldPose } from "./parentedWorldPose.js";
import type { AuraRuntimeNodeAnimationBindingMetadata, AuraRuntimeNodeAnimationPoseBindingMetadata } from "../RuntimeNodeHandle.js";
import {
  StubActorAnimationApi,
  type AuraActorAnimationApi,
  type AuraActorPoseApi,
  type AuraActorAnimationStateSnapshot,
  type AuraAnimationDiagnostics,
  type AuraBoneAttachSpec,
  type AuraBoneSocket,
  type AuraPlayLayerOptions,
  type AuraResolvedClipInfo
} from "../../contracts/animation.js";
import type { AuraQuat } from "../../contracts/sceneGraph.js";
import type { AuraApp, AuraRuntimeNodeHandle } from "../nodes/types/runtime.js";
import type { TypedGLBActor } from "../../production-runtime/TypedGLBActor.js";

const EMPTY_QR_FLAGS: QrFlags = { values: {}, on: () => false };

/** Mutable animation state belongs to one app, including actors loaded later. */
export interface ActorAnimationContext {
  readonly state: ActorAnimationState;
}

interface ActorAnimationState {
  flags?: QrFlags;
  lazyFlags?: QrFlags;
  disposed: boolean;
  readonly emptyPoseWarned: Set<string>;
  readonly emptyPosePending: Set<string>;
  readonly clipSources: Map<string, ActorClipInfoSource>;
  readonly clipWaiters: Map<string, ActorClipInfoWaiter[]>;
  readonly applySources: Map<string, ActorAnimationApplySource>;
  readonly boneSources: Map<string, ActorBoneMatrixSource>;
  readonly bindSources: Map<string, ActorBindMatrixSource>;
  readonly socketWarned: Set<string>;
  readonly attachments: Map<string, Set<RegisteredBoneAttachment>>;
  readonly actors: Map<string, TypedGLBActor>;
  readonly poseOverrides: Map<string, PoseOverrideState>;
  readonly poseWarned: Set<string>;
}

const contexts = new WeakMap<object, ActorAnimationContext>();

export function createActorAnimationContext(flags?: QrFlags): ActorAnimationContext {
  const context: ActorAnimationContext = { state: {
    flags, disposed: false,
    emptyPoseWarned: new Set(), emptyPosePending: new Set(),
    clipSources: new Map(), clipWaiters: new Map(), applySources: new Map(),
    boneSources: new Map(), bindSources: new Map(), socketWarned: new Set(),
    attachments: new Map(), actors: new Map(), poseOverrides: new Map(), poseWarned: new Set()
  } };
  contexts.set(context, context);
  return context;
}

// Compatibility for standalone calls without an app. Apps must bind their own
// context and pass it through their asynchronous actor and render paths.
const legacyContext = createActorAnimationContext();

/** Bind an app, actor, or other runtime object to the same explicit owner. */
export function bindActorAnimationContext(owner: object, context: ActorAnimationContext): void {
  contexts.set(owner, context);
}

/** Retrieve the context for a runtime owner to pass to asynchronously created actors. */
export function actorAnimationContextFor(owner?: object): ActorAnimationContext {
  if (owner === undefined) return legacyContext;
  let context = contexts.get(owner);
  if (!context) {
    context = createActorAnimationContext();
    contexts.set(owner, context);
  }
  return context;
}

export function isActorAnimationContextDisposed(context: ActorAnimationContext): boolean {
  return context.state.disposed;
}

function animationState(owner?: object): ActorAnimationState {
  return owner === undefined ? legacyContext.state : actorAnimationContextFor(owner).state;
}

/** Settle pending lookups, release all constraints, and return cleanup errors. */
export function disposeActorAnimationContext(context: ActorAnimationContext): readonly unknown[] {
  const state = context.state;
  if (state.disposed) return [];
  state.disposed = true;
  const errors: unknown[] = [];
  for (const waiters of state.clipWaiters.values()) for (const waiter of waiters) waiter.resolve([]);
  for (const override of state.poseOverrides.values()) {
    try { override.dispose?.(); } catch (error) { errors.push(error); }
  }
  state.emptyPoseWarned.clear(); state.emptyPosePending.clear();
  state.clipSources.clear(); state.clipWaiters.clear(); state.applySources.clear();
  state.boneSources.clear(); state.bindSources.clear(); state.socketWarned.clear();
  state.attachments.clear(); state.actors.clear(); state.poseOverrides.clear(); state.poseWarned.clear();
  return errors;
}

/**
 * Install the app's resolved flags (CONTRACTS.md §5.2 source 1). Called by the
 * app-side wiring (PRD-15 seam) once it exists, and by tests. `undefined`
 * restores the lazy URL/env resolution.
 */
export function setQrAnimationFlags(flags: QrFlags | undefined, owner?: object): void {
  animationState(owner).flags = flags;
}

/** Reset both the installed flags and the lazily resolved cache (tests). */
export function resetQrAnimationFlags(owner?: object): void {
  const state = animationState(owner);
  state.flags = undefined;
  state.lazyFlags = undefined;
}

/**
 * Lane-06 flag read: the app's resolved flags when installed, else URL
 * `?a3d-qr=` then the `A3D_QR`/`A3D_QR_ANIMATION` environment — sources 3–4 of
 * the §5.2 chain, the highest sources reachable without the app seam.
 */
export function qrAnimationFlags(owner?: object): QrFlags {
  const state = animationState(owner);
  if (state.disposed) return EMPTY_QR_FLAGS;
  if (state.flags) return state.flags;
  state.lazyFlags ??= resolveQrFlags({
    url: typeof location !== "undefined" ? location.href : undefined,
    env: typeof process !== "undefined" ? process.env : undefined
  });
  return state.lazyFlags;
}

/** Error code `addClipsFrom` rejects with when a node-handle source has no loaded actor. */
export const ANIMATION_RETARGET_SOURCE_NOT_LOADED = "ANIMATION_RETARGET_SOURCE_NOT_LOADED";

/** Warning code emitted through `runtimeWarnings` for a rejected empty pose (T0.2). */
export const ANIMATION_EMPTY_POSE = "ANIMATION_EMPTY_POSE";

function nonEmptyRecord(value: unknown): boolean {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value as Record<string, unknown>).length > 0;
}

/**
 * T0.2 — a pose with zero bones and zero morph targets can never move a rig,
 * but while stored it suppresses clip playback entirely (E1/E2). Returns the
 * pose unchanged when it carries at least one bone or one morph weight, else
 * `undefined`. A morph-only pose is still a real pose. Pure: no cloning, no
 * side effects, no flag read — callers decide when the guard applies.
 */
export function rejectEmptyAnimationPose(pose: AnimationPose | undefined | null): AnimationPose | undefined {
  if (pose === null || pose === undefined || typeof pose !== "object") return undefined;
  const bones = (pose as { readonly bones?: unknown }).bones;
  const morphTargets = (pose as { readonly morphTargets?: unknown }).morphTargets;
  return nonEmptyRecord(bones) || nonEmptyRecord(morphTargets) ? pose : undefined;
}

// Warn-once-per-node bookkeeping for rejected poses (T0.2). `emptyPoseWarned`
// is the dedup set; `emptyPosePending` holds rejections not yet consumed by a
// render pass, which `dispatchActorAnimation` drains into `runtimeWarnings`.
/**
 * True (once) when {@link setActorRuntimeAnimationPose} rejected an empty pose
 * for this node since the last render pass consumed it. Dispatch checks this so
 * the `ANIMATION_EMPTY_POSE` warning lands in `runtimeWarnings` — the channel
 * callers and the C-36 degradation report read.
 */
export function consumePendingEmptyPoseRejection(nodeId: string | undefined, owner?: object): boolean {
  const pending = animationState(owner).emptyPosePending;
  if (nodeId === undefined || !pending.has(nodeId)) return false;
  pending.delete(nodeId);
  return true;
}

/** Test seam: clears warn-once state between runs. */
export function resetEmptyPoseRejections(owner?: object): void {
  const state = animationState(owner);
  state.emptyPoseWarned.clear();
  state.emptyPosePending.clear();
}

export interface RuntimeAnimationPoseHandleLike {
  setAnimationPose(pose: AnimationPose | undefined, metadata?: AuraRuntimeNodeAnimationPoseBindingMetadata): unknown;
}

export interface SetActorRuntimeAnimationPoseOptions {
  /** The app, node handle, or actor bound to the app's animation context. */
  readonly owner?: object;
  /** Runtime node id — keys the warn-once `ANIMATION_EMPTY_POSE` report. */
  readonly nodeId?: string;
  /** Strict mode (C-19 `animation.strict`, else `A3D_QR_STRICT`): throws instead of clearing. */
  readonly strict?: boolean;
  /**
   * C-36 degradation hook (PRD-15 `ctx.degrade` seam): invoked once per node
   * with `pose-apply-failed` semantics when a pose is rejected non-strictly.
   */
  readonly onRejected?: (nodeId: string | undefined) => void;
}

/**
 * T0.2 interim guard for the runtime-node pose path. With `A3D_QR_ANIMATION`
 * off it stores the pose verbatim — byte-identical to today's `setAnimationPose`.
 * With it on, a zero-bone/zero-morph pose is rejected: stores `undefined`
 * (clearing any previously bound pose so clip playback resumes), records the
 * once-per-node `ANIMATION_EMPTY_POSE` warning for the next render pass, calls
 * `onRejected` (the C-36 `pose-apply-failed` degradation seam), and throws
 * `ANIMATION_EMPTY_POSE` under strict. Returns whether a pose was stored.
 */
export function setActorRuntimeAnimationPose(
  handle: RuntimeAnimationPoseHandleLike,
  pose: AnimationPose | undefined,
  metadata?: AuraRuntimeNodeAnimationPoseBindingMetadata,
  options: SetActorRuntimeAnimationPoseOptions = {}
): boolean {
  if (!qrAnimationFlags(options.owner).on("A3D_QR_ANIMATION")) {
    handle.setAnimationPose(pose, metadata);
    return true;
  }
  const accepted = rejectEmptyAnimationPose(pose);
  if (accepted !== undefined || pose === undefined || pose === null) {
    handle.setAnimationPose(accepted, accepted ? metadata : undefined);
    return accepted !== undefined;
  }
  const strict = options.strict ?? qrAnimationFlags(options.owner).on("A3D_QR_STRICT");
  if (strict) {
    const error = new Error(`ANIMATION_EMPTY_POSE: runtime node "${options.nodeId ?? "unknown"}" rejected an animation pose with 0 bones and 0 morph targets.`);
    error.name = ANIMATION_EMPTY_POSE;
    throw error;
  }
  handle.setAnimationPose(undefined, undefined);
  const state = animationState(options.owner);
  if (options.nodeId !== undefined && !state.emptyPoseWarned.has(options.nodeId)) {
    state.emptyPoseWarned.add(options.nodeId);
    state.emptyPosePending.add(options.nodeId);
    options.onRejected?.(options.nodeId);
  }
  return false;
}

/** Test seam for flag states that never reach the app (empty overrides). */
export const QR_EMPTY_FLAGS: QrFlags = EMPTY_QR_FLAGS;

/* ------------------------------------------------------------------------ */
/* T0.6 (PRD-06) — the `prd06.animation` node-handle extension's               */
/* `resolveAnimationClips()`. The lane's TypedGLBActor extension publishes a   */
/* clip-info source per actor id (== the runtime node id) at load; bindings    */
/* resolve once the source lands, and `[]` for non-model nodes.               */
/* ------------------------------------------------------------------------ */

export type ActorClipInfoSource = () => readonly AuraResolvedClipInfo[];

interface ActorClipInfoWaiter {
  readonly resolve: (infos: readonly AuraResolvedClipInfo[]) => void;
  readonly reject: (error: unknown) => void;
}

/**
 * Called by the `prd06.animation` TypedGLBActor extension's `onLoad`
 * (`packages/engine/src/lanes/prd06.ts`) with the loaded actor's clip source.
 * Returns the disposer invoked from the extension's `dispose`.
 */
export function registerActorClipInfoSource(actorId: string, source: ActorClipInfoSource, owner?: object): () => void {
  const state = animationState(owner);
  if (state.disposed) return () => {};
  const actorClipInfoSources = state.clipSources;
  const actorClipInfoWaiters = state.clipWaiters;
  actorClipInfoSources.set(actorId, source);
  const waiters = actorClipInfoWaiters.get(actorId);
  if (waiters) {
    actorClipInfoWaiters.delete(actorId);
    let infos: readonly AuraResolvedClipInfo[] = [];
    let error: unknown;
    let failed = false;
    try {
      infos = source();
    } catch (caught) {
      error = caught;
      failed = true;
    }
    for (const waiter of waiters) {
      if (failed) waiter.reject(error);
      else waiter.resolve(infos);
    }
  }
  return () => {
    if (actorClipInfoSources.get(actorId) === source) {
      actorClipInfoSources.delete(actorId);
    }
  };
}

/** Resolves the loaded actor's clip infos; stays pending until it loads. */
export function resolveAnimationClipsForNode(nodeId: string, owner?: object): Promise<readonly AuraResolvedClipInfo[]> {
  const state = animationState(owner);
  if (state.disposed) return Promise.resolve([]);
  const actorClipInfoSources = state.clipSources;
  const actorClipInfoWaiters = state.clipWaiters;
  const source = actorClipInfoSources.get(nodeId);
  if (source) {
    try {
      return Promise.resolve(source());
    } catch (error) {
      return Promise.reject(error);
    }
  }
  return new Promise<readonly AuraResolvedClipInfo[]>((resolve, reject) => {
    const list = actorClipInfoWaiters.get(nodeId) ?? [];
    list.push({ resolve, reject });
    actorClipInfoWaiters.set(nodeId, list);
  });
}

/** 06-HANG — drops every queued clip-info waiter for the node after a bounded
 * wait expires; the callers' promises are left unsettled (and unreferenced).
 */
export function dropPendingClipInfoWaiters(nodeId: string, owner?: object): void {
  animationState(owner).clipWaiters.delete(nodeId);
}

/* ------------------------------------------------------------------------ */
/* T0.18 (PRD-06) — C-19 `animationState()` + the `socket()` bone lookup and   */
/* the C-31 `animation` diagnostics rows. The `prd06.animation` TypedGLBActor  */
/* extension publishes, per actor id, the runtime's last apply result and a   */
/* bone→world-matrix lookup; the handle-side api merges those with the        */
/* node's bound-clip samples. `bones?` per-bone samples stay with CCR-06-4 —  */
/* until then callers read bones through `socket(bone)`.                      */
/* ------------------------------------------------------------------------ */

/** Latest `apply*` result from the loaded actor's animation runtime. */
export type ActorAnimationApplySource = () => GLTFSceneAnimationApplyResult | null | undefined;

/** Bone name → the scene node's current world matrix (a fresh copy each call). */
export type ActorBoneMatrixSource = (bone: string) => readonly number[] | Float32Array | null | undefined;

/**
 * Bone name → the scene node's world matrix frozen at actor load (the GLB's
 * bind pose, before any clip/pose has been applied). Rigs whose bind rotations
 * are not identity need this to compute bone-space offsets and bind directions
 * instead of hand-measured constants.
 */
export type ActorBindMatrixSource = ActorBoneMatrixSource;

/** T3.6 — C-19 code, warn-once per (nodeId, bone) when the actor is loaded. */
export const ANIMATION_SOCKET_UNKNOWN_BONE = "ANIMATION_SOCKET_UNKNOWN_BONE";

function registerSource<T>(map: Map<string, T>, actorId: string, source: T): () => void {
  map.set(actorId, source);
  return () => {
    if (map.get(actorId) === source) map.delete(actorId);
  };
}

/** Registered from the `prd06.animation` actor extension's `onLoad`. */
export function registerActorAnimationApplySource(actorId: string, source: ActorAnimationApplySource, owner?: object): () => void {
  const state = animationState(owner);
  return state.disposed ? () => {} : registerSource(state.applySources, actorId, source);
}

/** Registered from the `prd06.animation` actor extension's `onLoad`. */
export function registerActorBoneMatrixSource(actorId: string, source: ActorBoneMatrixSource, owner?: object): () => void {
  const state = animationState(owner);
  return state.disposed ? () => {} : registerSource(state.boneSources, actorId, source);
}

/** Registered from the `prd06.animation` actor extension's `onLoad` (bind-pose snapshot). */
export function registerActorBindMatrixSource(actorId: string, source: ActorBindMatrixSource, owner?: object): () => void {
  const state = animationState(owner);
  return state.disposed ? () => {} : registerSource(state.bindSources, actorId, source);
}

/** The bone's frozen bind-pose world matrix for a loaded actor, else null. */
export function actorBindMatrixFor(actorId: string, bone: string, owner?: object): Float32Array | null {
  const value = animationState(owner).bindSources.get(actorId)?.(bone);
  return value ? Float32Array.from(value).subarray(0, 16) : null;
}

/** Test seam: drop every state source between specs. */
export function resetActorAnimationStateSources(owner?: object): void {
  const state = animationState(owner);
  state.applySources.clear();
  state.boneSources.clear();
  state.bindSources.clear();
  state.socketWarned.clear();
}

/* ------------------------------------------------------------------------ */
/* Bone attachments — socket a runtime node to a bone. The render pipeline    */
/* resolves each attachment right after the owning actor's clip/pose apply,   */
/* so the target node's transform is derived from the CURRENT frame's bone    */
/* world matrix (rigid through fast swings, no onFrame lag).                  */
/* ------------------------------------------------------------------------ */

export interface RegisteredBoneAttachment {
  readonly targetId: string;
  readonly bone: string;
  /** Bone-space offset TRS composed once at registration. */
  readonly offset: readonly number[];
  readonly scale: number;
}

/**
 * Register one bone attachment for `actorId`. The render pass composes
 * `modelMatrix × boneWorldMatrix × offset` and writes the decomposed
 * position/rotation onto the target runtime node handle each frame.
 */
export function registerActorBoneAttachment(
  actorId: string,
  attachment: RegisteredBoneAttachment,
  owner?: object
): () => void {
  const state = animationState(owner);
  if (state.disposed) return () => {};
  const actorBoneAttachments = state.attachments;
  let set = actorBoneAttachments.get(actorId);
  if (set === undefined) {
    set = new Set();
    actorBoneAttachments.set(actorId, set);
  }
  set.add(attachment);
  return () => {
    set!.delete(attachment);
    if (set!.size === 0 && actorBoneAttachments.get(actorId) === set) actorBoneAttachments.delete(actorId);
  };
}

/** Drop every bone attachment registered for `actorId`. */
export function clearActorBoneAttachments(actorId: string, owner?: object): void {
  animationState(owner).attachments.delete(actorId);
}

/** Test seam: drop all attachments. */
export function resetActorBoneAttachments(owner?: object): void {
  animationState(owner).attachments.clear();
}

/**
 * Resolve every attachment registered for `actorId` against the actor's
 * current-frame bone matrices and write the composed world transform onto each
 * target runtime node. Called by the render input after the actor's clip/pose
 * pipeline has applied and world transforms are current. Bone matrices live in
 * the actor's own scene space, so the composition is
 * `modelMatrix × boneWorld × offset`. A root-level target takes it through its
 * own setters (world == local); a model or primitive target nested in a group
 * takes it as a world pose solved through its live parent (5.7.0: nested
 * handle setters are parent-local).
 */
export function resolveActorBoneAttachments(
  actorId: string,
  modelMatrix: ArrayLike<number>,
  runtimeNodes: { get(id: string): { setPosition(x: number, y: number, z: number): unknown; setRotation(x: number, y: number, z: number): unknown; setScale(scale: number): unknown } | undefined } | undefined,
  owner?: object
): number {
  const state = animationState(owner);
  const attachments = state.attachments.get(actorId);
  if (attachments === undefined || runtimeNodes === undefined) return 0;
  let resolved = 0;
  const model = Array.from(modelMatrix) as unknown as Mat4;
  for (const attachment of attachments) {
    const boneMatrix = state.boneSources.get(actorId)?.(attachment.bone);
    const target = runtimeNodes.get(attachment.targetId);
    if (boneMatrix === null || boneMatrix === undefined || target === undefined) continue;
    const world = multiplyMat4(model, multiplyMat4(boneMatrix as Mat4, attachment.offset as Mat4));
    const { position, rotation } = decomposeMat4(world);
    const euler = eulerXYZFromQuat(rotation);
    // Same world pose the nested target's setters produced before 5.7.0 (the Euler triple read in "ZYX" order).
    if (!setRuntimeNodeParentedWorldPose(target, { position: [position[0], position[1], position[2]], quaternion: eulerToQuaternion([euler[0], euler[1], euler[2]], "ZYX"), scale: attachment.scale })) {
      target.setPosition(position[0], position[1], position[2]);
      target.setRotation(euler[0], euler[1], euler[2]);
      target.setScale(attachment.scale);
    }
    resolved += 1;
  }
  return resolved;
}

/**
 * C-31 `animation` section collect (T0.18): one row per actor with a published
 * apply source. `phaseTimings` (PRD-06 §9.8) flows from the pose paths —
 * `applyClips`/`applyPoseMixer` instrument mixer, constraint, spring, palette
 * and whole-call cpuMs; legacy applies report 0.
 */
export function collectPrd06AnimationDiagnostics(owner?: object): AuraAnimationDiagnostics {
  const actors = [...animationState(owner).applySources.entries()].map(([id, source]) => {
    const apply = source() ?? null;
    const timings = apply?.phaseTimings;
    return {
      id,
      activeClip: apply?.clipName ?? null,
      tracksApplied: apply?.tracksApplied ?? 0,
      activeActions: apply?.blendedClipCount ?? (apply ? 1 : 0),
      mixerMs: timings?.mixerMs ?? 0,
      constraintsMs: timings?.constraintsMs ?? 0,
      springsMs: timings?.springsMs ?? 0,
      paletteBytes: timings?.paletteBytes ?? 0,
      morphActive: apply?.morphWeightTracksApplied ?? 0,
      morphDropped: apply?.missingTargets.length ?? 0,
      cpuMs: timings?.cpuMs ?? 0
    };
  });
  return { actors };
}

interface RuntimeNodeHandleAnimationSnapshot {
  readonly animation?: { readonly clip?: string };
  readonly animationBinding?: AuraRuntimeNodeAnimationBindingMetadata & {
    readonly clipSamples?: readonly {
      readonly clipName: string;
      readonly localTime: number;
      readonly weight: number;
      readonly layer?: string;
    }[];
  };
}

/**
 * T1.10 (PRD-06 §10, C-19/C-37) — loaded actors keyed by node/handle id so the
 * `prd06.animation` handle extension can drive the per-actor `PoseMixer`.
 * The `prd06.animation` actor extension (lanes/prd06.ts) publishes on load and
 * unpublishes on dispose. T0.18's apply/bone-matrix source registries (above)
 * feed `animationState()`/`socket()` reads on the same api.
 */
export function registerPrd06AnimationActor(actor: TypedGLBActor, owner?: object): () => void {
  const state = animationState(owner);
  if (state.disposed) return () => {};
  state.actors.set(actor.id, actor);
  // GU47 E-H: overrides set before the actor loaded attach now.
  syncPoseOverrides(actor.id, state);
  return () => {
    // A replacement actor that registered under the same id (scene swap order)
    // keeps its entry and its overrides.
    if (state.actors.get(actor.id) !== actor) return;
    state.actors.delete(actor.id);
    // The runtime (and its constraint list) dies with the actor; overrides
    // last for the loaded actor's lifetime, so a new scene starts clean.
    state.poseOverrides.delete(actor.id);
  };
}

/* ------------------------------------------- GU47 E-H: actor.pose overrides */

/** Warning code for a `pose.setLocalRotation` bone the loaded rig does not have (GU47 E-H). */
export const ANIMATION_POSE_UNKNOWN_BONE = "ANIMATION_POSE_UNKNOWN_BONE";

type PoseQuat = readonly [number, number, number, number];

interface PoseOverrideState {
  /** Authored overrides by bone name (normalised), resolved against the rig on sync. */
  readonly byName: Map<string, PoseQuat>;
  /** Resolved joint index → quaternion, written by the constraint each evaluate. */
  readonly byJoint: Map<number, PoseQuat>;
  /** Bone name → joint index for the registered runtime (the per-frame update fast path). */
  readonly jointByName: Map<string, number>;
  /** The constraint's `bones` (read by the runtime every evaluate, so mutated in place). */
  readonly bones: number[];
  /** The runtime the constraint is registered on, and its disposer. */
  runtime?: object;
  dispose?: () => void;
}

interface PoseOverrideRuntime {
  skeletons(): readonly { readonly jointIndicesByName: ReadonlyMap<string, readonly number[]> }[];
  addPoseConstraint(constraint: {
    readonly bones: readonly number[];
    evaluate(pose: { readonly rotations: Float32Array }): void;
  }): () => void;
}

function poseOverrideRuntime(actor: TypedGLBActor | undefined): PoseOverrideRuntime | undefined {
  const runtime = actor?.animation as Partial<PoseOverrideRuntime> | undefined;
  return runtime !== undefined && typeof runtime.skeletons === "function" && typeof runtime.addPoseConstraint === "function"
    ? (runtime as PoseOverrideRuntime)
    : undefined;
}

/**
 * Resolve the node's authored overrides against the loaded rig and make sure
 * one pose constraint writes them. The constraint is (re)registered last, so it
 * evaluates after the mixer, IK and spring constraints: the final pose-space
 * write before skinning. Unknown bones warn once and are dropped.
 */
function syncPoseOverrides(nodeId: string, context: ActorAnimationState, forceReregister = false): void {
  const state = context.poseOverrides.get(nodeId);
  if (state === undefined) return;
  const runtime = poseOverrideRuntime(context.actors.get(nodeId));
  if (runtime === undefined) return;
  const binding = runtime.skeletons()[0];
  if (binding === undefined) return;
  state.byJoint.clear();
  state.jointByName.clear();
  for (const [bone, quat] of state.byName) {
    const joint = binding.jointIndicesByName.get(bone)?.[0];
    if (joint === undefined) {
      state.byName.delete(bone);
      const key = `${nodeId}:${bone}`;
      if (!context.poseWarned.has(key)) {
        context.poseWarned.add(key);
        if (typeof console !== "undefined") console.warn(`${ANIMATION_POSE_UNKNOWN_BONE}: node "${nodeId}" has no bone "${bone}".`);
      }
      continue;
    }
    state.byJoint.set(joint, quat);
    state.jointByName.set(bone, joint);
  }
  state.bones.length = 0;
  state.bones.push(...state.byJoint.keys());
  if (state.byJoint.size === 0) {
    state.dispose?.();
    state.dispose = undefined;
    state.runtime = undefined;
    return;
  }
  if (!forceReregister && state.runtime === runtime && state.dispose !== undefined) return;
  state.dispose?.();
  state.runtime = runtime;
  state.dispose = runtime.addPoseConstraint({
    bones: state.bones,
    evaluate: (pose) => {
      for (const [joint, quat] of state.byJoint) pose.rotations.set(quat, joint * 4);
    }
  });
}

/** Re-append the node's pose override after another constraint was added or the list was cleared. */
function keepPoseOverridesLast(nodeId: string, context: ActorAnimationState, listCleared = false): void {
  const state = context.poseOverrides.get(nodeId);
  if (state === undefined || state.dispose === undefined) return;
  if (listCleared) {
    // `clearPoseConstraints` already dropped it; the stale disposer would no-op.
    state.dispose = undefined;
    state.runtime = undefined;
  }
  syncPoseOverrides(nodeId, context, true);
}

function normalisedQuat(quat: readonly number[]): PoseQuat | undefined {
  const [x = 0, y = 0, z = 0, w = 1] = quat;
  const length = Math.hypot(x, y, z, w);
  if (!Number.isFinite(length) || length < 1e-8) return undefined;
  return [x / length, y / length, z / length, w / length];
}

/** The mixer's synthesized additive key reports back as the authored clip name. */
const authoredClipName = (clipName: string): string => clipName.split("#additive:")[0]!;

/**
 * C-37 `prd06.animation` api: `resolveAnimationClips` (T0.9) plus the T1.10
 * mixer members — `crossFadeTo`/`playLayer`/`stopLayer`/`animationState`. Every
 * member degrades to the PR 0a stub when the lane flag is off, the actor has
 * not loaded, or the runtime predates the PoseMixer path.
 */
class Prd06ActorAnimationApi extends StubActorAnimationApi {
  constructor(
    private readonly nodeId: string,
    private readonly nodeHandle: AuraRuntimeNodeHandle,
    private readonly app: AuraApp | undefined
  ) {
    super(nodeHandle);
  }

  private get context(): ActorAnimationState {
    return animationState(this.app);
  }

  private get actor(): TypedGLBActor | undefined {
    return this.context.actors.get(this.nodeId);
  }

  private mixer() {
    if (!qrAnimationFlags(this.app).on("A3D_QR_ANIMATION")) return undefined;
    const runtime = this.actor?.animation;
    return runtime !== undefined && typeof runtime.mixer === "function" ? runtime.mixer() : undefined;
  }

  override crossFadeTo(clip: string, seconds: number, options?: { transition?: "crossfade" | "inertialize"; warp?: boolean }): this {
    const mixer = this.mixer();
    if (mixer === undefined) return super.crossFadeTo(clip, seconds, options);
    mixer.crossFadeTo(clip, seconds, {
      transition: options?.transition,
      warp: options?.warp === true
    });
    return this;
  }

  override playLayer(layer: string, clip: string, options?: AuraPlayLayerOptions): this {
    const mixer = this.mixer();
    if (mixer === undefined) return super.playLayer(layer, clip, options);
    const runtime = this.actor!.animation;
    const maskSkeleton = options?.mask !== undefined ? boneMaskSkeletonFor(runtime) : undefined;
    const mask = options?.mask !== undefined && maskSkeleton !== undefined
      ? createBoneMask(toPoseBoneMaskSpec(options.mask), maskSkeleton)
      : undefined;
    const additiveWanted = options?.blendMode === "additive";
    const clipName = additiveWanted && typeof runtime.ensureAdditiveClip === "function"
      ? runtime.ensureAdditiveClip(clip)
      : clip;
    const action = mixer.playLayer(layer, clipName, {
      weight: options?.weight,
      blendMode: options?.blendMode,
      additive: additiveWanted,
      mask,
      // GU47 E-H: the layer clip's playback rate (1 = authored, 0 = frozen); a
      // non-finite value would poison the mixer clock, so it reads as 1.
      ...(options?.speed !== undefined ? { timeScale: Number.isFinite(options.speed) ? options.speed : 1 } : {}),
      // A replaced clip on the same layer fades out while the new one fades in (anim-phys-03).
      ...(options?.fadeIn !== undefined && options.fadeIn > 0 ? { fadeOutPrevious: options.fadeIn } : {})
    });
    if (options?.fadeIn !== undefined && options.fadeIn > 0) action.fadeIn(options.fadeIn);
    return this;
  }

  override stopLayer(layer: string, fadeOut?: number): this {
    const mixer = this.mixer();
    if (mixer === undefined) return super.stopLayer(layer, fadeOut);
    mixer.stopLayer(layer, fadeOut ?? 0);
    return this;
  }

  override resolveAnimationClips(): Promise<readonly AuraResolvedClipInfo[]> {
    if (this.nodeHandle.kind !== "model") {
      return Promise.resolve([]);
    }
    return resolveAnimationClipsForNode(this.nodeId, this.app);
  }

  override animationState(): AuraActorAnimationStateSnapshot | undefined {
    const mixer = this.mixer();
    if (mixer === undefined) {
      // T0.18's pre-mixer snapshot: binding clipSamples + the actor's lastApply.
      if (this.nodeHandle.kind !== "model") return undefined;
      if (typeof this.nodeHandle.snapshot !== "function") return super.animationState();
      const snapshot = this.nodeHandle.snapshot() as RuntimeNodeHandleAnimationSnapshot | undefined;
      const binding = snapshot?.animationBinding;
      const lastApply = this.context.applySources.get(this.nodeId)?.() ?? null;
      const activeActions = (binding?.clipSamples ?? []).map((sample) => ({
        clip: sample.clipName,
        layer: sample.layer ?? "base",
        weight: sample.weight,
        time: sample.localTime
      }));
      const activeClip = lastApply?.clipName ?? binding?.activeClipId ?? snapshot?.animation?.clip ?? null;
      if (activeClip === null && activeActions.length === 0 && lastApply === null) return undefined;
      return {
        activeClip,
        tracksApplied: lastApply?.tracksApplied ?? 0,
        activeActions,
        timeScale: binding?.speed ?? 1
      };
    }
    const runtime = this.actor!.animation;
    const lastApply = typeof runtime.snapshot === "function" ? runtime.snapshot().lastApply : undefined;
    const base = mixer.baseAction();
    // T4.2 — `applyClips` bindings (characterAnimation) drive the pose
    // pipeline without registering mixer actions; report the published
    // clipSamples so the snapshot still describes what's playing.
    const mixerActions = mixer.activeActionEntries().map(({ action, layer }) => ({
      clip: authoredClipName(action.clipName),
      layer,
      weight: action.effectiveWeight,
      time: action.time
    }));
    let bindingSamples: { clip: string; layer: string; weight: number; time: number }[] = [];
    if (mixerActions.length === 0 && typeof this.nodeHandle.snapshot === "function") {
      const snapshot = this.nodeHandle.snapshot() as RuntimeNodeHandleAnimationSnapshot | undefined;
      bindingSamples = (snapshot?.animationBinding?.clipSamples ?? []).map((sample) => ({
        clip: sample.clipName,
        layer: sample.layer ?? "base",
        weight: sample.weight,
        time: sample.localTime
      }));
    }
    const activeActions = mixerActions.length > 0 ? mixerActions : bindingSamples;
    return {
      activeClip: base === null ? (lastApply?.clipName ?? null) : authoredClipName(base.clipName),
      tracksApplied: (lastApply?.transformTracksApplied ?? 0) + (lastApply?.morphWeightTracksApplied ?? 0),
      activeActions,
      timeScale: base?.timeScale ?? 1
    };
  }

  /**
   * T3.5 (PRD-06 §7.1, CCR-06-4) — `node.animation.ik`. `add` registers a
   * pose-space constraint evaluated post-mixer/pre-palette on the actor's
   * runtime and returns a disposer removing exactly that constraint;
   * `clear()` empties the list. Degrades to the no-op stub while the flag is
   * off or the actor is not loaded.
   */
  override readonly ik = {
    add: (spec: unknown): (() => void) => {
      const actor = this.actor;
      if (!qrAnimationFlags(this.app).on("A3D_QR_ANIMATION") || actor === undefined || actor.animation === undefined) {
        return () => { /* stub no-op */ };
      }
      const dispose = addPrd06ActorConstraint(actor, spec as Prd06ConstraintSpec, (ref) =>
        prd06ConstraintTargetPosition(actor, ref, this.app, this.context)
      );
      keepPoseOverridesLast(this.nodeId, this.context);
      return dispose;
    },
    clear: (): void => {
      const actor = this.actor;
      if (actor === undefined) return;
      clearPrd06ActorConstraints(actor);
      keepPoseOverridesLast(this.nodeId, this.context, true);
    }
  };

  /**
   * GU47 E-H — `node.animation.pose`: procedural local-rotation overrides,
   * written by one pose constraint kept last in the actor's list (after the
   * mixer, IK and spring bones; before skinning). Set before load, they attach
   * when the actor loads; they last for the loaded actor's lifetime. Degrades
   * to the no-op stub while the flag is off.
   */
  override readonly pose: AuraActorPoseApi = {
    setLocalRotation: (bone: string, quat: AuraQuat): void => {
      if (!qrAnimationFlags(this.app).on("A3D_QR_ANIMATION")) return;
      const normalised = normalisedQuat(quat);
      if (normalised === undefined) return;
      let state = this.context.poseOverrides.get(this.nodeId);
      if (state === undefined) {
        state = { byName: new Map(), byJoint: new Map(), jointByName: new Map(), bones: [] };
        this.context.poseOverrides.set(this.nodeId, state);
      }
      state.byName.set(bone, normalised);
      const joint = state.jointByName.get(bone);
      if (joint !== undefined && state.dispose !== undefined) {
        // Hot path (a route aiming a head every frame): the joint is resolved
        // and the constraint registered, so only the value changes.
        state.byJoint.set(joint, normalised);
        return;
      }
      syncPoseOverrides(this.nodeId, this.context);
    },
    clear: (bone?: string): void => {
      const state = this.context.poseOverrides.get(this.nodeId);
      if (state === undefined) return;
      if (bone === undefined) state.byName.clear();
      else state.byName.delete(bone);
      if (state.byName.size > 0) {
        syncPoseOverrides(this.nodeId, this.context);
        return;
      }
      state.dispose?.();
      this.context.poseOverrides.delete(this.nodeId);
    }
  };

  /**
   * T4.1 (PRD-06 §7.1, C-19) — `node.animation.springBones`. `add` compiles a
   * chain spec into a pose constraint that integrates at a fixed substep rate
   * after the mixer/IK constraints and aims each bone at its simulated child;
   * `clear()` removes this actor's spring registrations only. Degrades to the
   * no-op stub while the flag is off or the actor is not loaded.
   */
  override readonly springBones = {
    add: (spec: unknown): (() => void) => {
      const actor = this.actor;
      if (!qrAnimationFlags(this.app).on("A3D_QR_ANIMATION") || actor === undefined || actor.animation === undefined) {
        return () => { /* stub no-op */ };
      }
      const dispose = addPrd06ActorSpringBones(actor, spec as Prd06SpringBonesSpec);
      keepPoseOverridesLast(this.nodeId, this.context);
      return dispose;
    },
    clear: (): void => {
      const actor = this.actor;
      if (actor === undefined) return;
      clearPrd06ActorSpringBones(actor);
    }
  };

  /**
   * T3.8 (PRD-06 §7.2) — `node.animation.addClipsFrom(source)`: retarget-bake a
   * source skeleton's compiled clips onto this actor's skeleton (worker +
   * IndexedDB cache inside the runtime) and register them by clip name.
   * Resolves `[]` while the flag is off or the actor/runtime is not loaded.
   */
  override addClipsFrom(
    source: unknown,
    options?: { map?: unknown; hipsScale?: "leg-length" | number; fingers?: boolean }
  ): Promise<readonly string[]> {
    const actor = this.actor;
    const runtime = actor?.animation;
    if (!qrAnimationFlags(this.app).on("A3D_QR_ANIMATION") || runtime === undefined || typeof runtime.addClipsFrom !== "function") {
      return Promise.resolve([]);
    }
    // Root reach: a route only holds runtime-node handles, never the loaded actor's
    // animation runtime. A handle (or its id) names a loaded model node; its actor
    // runtime is the retarget source. A node that has not loaded yet is a caller error,
    // never a silent empty bake.
    const sourceNodeId = typeof source === "string"
      ? source
      : source !== null && typeof source === "object" && typeof (source as { id?: unknown }).id === "string"
        && (source as { kind?: unknown }).kind === "model"
        ? (source as { id: string }).id
        : undefined;
    if (sourceNodeId !== undefined) {
      const sourceRuntime = this.context.actors.get(sourceNodeId)?.animation;
      if (sourceRuntime === undefined) {
        return Promise.reject(new Error(
          `${ANIMATION_RETARGET_SOURCE_NOT_LOADED}: model node "${sourceNodeId}" has no loaded actor animation runtime. Await app.ready() (and step once) before addClipsFrom.`
        ));
      }
      source = sourceRuntime;
    }
    return runtime.addClipsFrom(source as Parameters<typeof runtime.addClipsFrom>[0], {
      ...(options?.map !== undefined ? { map: options.map as AuraHumanoidBoneMap } : {}),
      ...(options?.hipsScale !== undefined ? { hipsScale: options.hipsScale } : {}),
      ...(options?.fingers !== undefined ? { fingers: options.fingers } : {})
    });
  }

  override socket(bone: string): AuraBoneSocket {
    // T0.18 — live `transform.worldMatrix` reads through the actor extension's
    // bone-matrix source (lanes/prd06.ts); `valid: false` until it loads.
    const matrix = (): Float32Array | null => {
      const value = this.context.boneSources.get(this.nodeId)?.(bone);
      return value ? Float32Array.from(value).subarray(0, 16) : null;
    };
    const bindMatrix = (): Float32Array | null => {
      const value = this.context.bindSources.get(this.nodeId)?.(bone);
      return value ? Float32Array.from(value).subarray(0, 16) : null;
    };
    // T3.6 — `valid: false` + `ANIMATION_SOCKET_UNKNOWN_BONE` once per
    // (node, bone), and only after the actor is loaded (pre-load calls stay
    // silent — the bone cannot be judged unknown yet).
    const warnUnknownOnce = (): void => {
      if (this.actor === undefined) return;
      const key = `${this.nodeId}:${bone}`;
      if (this.context.socketWarned.has(key)) return;
      this.context.socketWarned.add(key);
      if (typeof console !== "undefined") {
        console.warn(`${ANIMATION_SOCKET_UNKNOWN_BONE}: node "${this.nodeId}" has no bone "${bone}".`);
      }
    };
    const probe = (): Float32Array | null => {
      const current = matrix();
      if (current === null) warnUnknownOnce();
      return current;
    };
    return {
      bone,
      worldMatrix: (out?: Float32Array) => {
        const current = probe();
        if (!current) return out ?? new Float32Array(16);
        if (out) {
          out.set(current);
          return out;
        }
        return current;
      },
      bindWorldMatrix: (out?: Float32Array) => {
        const current = bindMatrix();
        if (!current) return out ?? new Float32Array(16);
        if (out) {
          out.set(current);
          return out;
        }
        return current;
      },
      get valid() {
        return probe() !== null;
      }
    };
  }

  override attach(spec: AuraBoneAttachSpec): () => void {
    // Degrade to a no-op disposer while the flag is off — the attachment
    // registry is only read by the flag-on render path.
    if (!qrAnimationFlags(this.app).on("A3D_QR_ANIMATION")) return () => { /* stub no-op */ };
    const targetId = typeof spec.target === "string" ? spec.target : spec.target.id;
    const rotation = spec.rotation ?? [0, 0, 0];
    const offset = composeMat4(
      spec.position ?? [0, 0, 0],
      quatFromEulerXYZ(rotation[0], rotation[1], rotation[2]),
      [1, 1, 1]
    );
    return registerActorBoneAttachment(this.nodeId, {
      targetId,
      bone: spec.socket,
      offset,
      scale: spec.scale ?? 1
    }, this.app);
  }
}

/**
 * T3.5 — resolve a constraint's non-literal target to a world position:
 * - `{ socket: bone }` → the live bone world matrix's translation column.
 * - `string` → a scene node id-or-name's world translation.
 */
function prd06ConstraintTargetPosition(
  actor: TypedGLBActor,
  ref: string | { readonly socket: string },
  app: AuraApp | undefined,
  context: ActorAnimationState
): readonly [number, number, number] | null {
  if (typeof ref !== "string") {
    const matrix = context.boneSources.get(actor.id)?.(ref.socket) ?? null;
    return matrix === null ? null : [matrix[12]!, matrix[13]!, matrix[14]!];
  }
  // App-level runtime nodes first: constraint targets live outside the
  // actor's GLB scene graph (e.g. a scripted look-target primitive), so the
  // registry — not `scene.traverse` — is where a name/id resolves.
  if (app !== undefined) {
    for (const handle of app.nodes.all()) {
      if (handle.id === ref || handle.name === ref) {
        const position = runtimeNodeParentedWorldPose(handle)?.position ?? handle.position;
        return [position[0], position[1], position[2]];
      }
    }
  }
  // Fallback: node names inside the actor's own glTF scene (target a mesh
  // or empties embedded in the model).
  let found: readonly [number, number, number] | null = null;
  actor.pipeline.resources.scene.traverse((node) => {
    if (found !== null) return;
    if (node.id === ref || node.name === ref) {
      const m = node.transform.worldMatrix;
      found = [m[12]!, m[13]!, m[14]!];
    }
  });
  return found;
}

/**
 * The `prd06.animation` C-37 extension's `create` factory.
 */
export function createPrd06ActorAnimationApi(handle: AuraRuntimeNodeHandle, app?: AuraApp): AuraActorAnimationApi {
  return new Prd06ActorAnimationApi(handle.id, handle, app);
}

/** Test seam: drop every resolver/waiter/actor between specs. */
export function resetActorClipInfoSources(owner?: object): void {
  const state = animationState(owner);
  state.clipSources.clear();
  state.clipWaiters.clear();
  state.actors.clear();
  state.poseOverrides.clear();
  state.poseWarned.clear();
}
