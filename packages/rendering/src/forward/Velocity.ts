import { defineContractSlot, type ContractSlot, type QrFlags } from "../contracts/core";
import {
  claimScopedTemporalHistory,
  type TemporalCameraMatrices,
  type TemporalFrameId,
  type TemporalHistoryLike,
  type TemporalIdentity,
  type TemporalResetReason
} from "../contracts/velocity.js";
import type { RenderItem } from "../contracts/renderItem.js";
import type { RenderItemInstanceAttribute } from "../ForwardPass.js";
import type { UniformValue } from "../RenderDevice.js";
import { temporalJitter } from "../TemporalMath";

export type VelocityUniformBinder = (item: RenderItem, uniforms: Map<string, UniformValue>) => void;
export let bindVelocityUniforms: VelocityUniformBinder | undefined;
export function setVelocityUniformBinder(binder: VelocityUniformBinder | undefined): void {
  bindVelocityUniforms = binder;
}

export interface VelocityCoverage {
  /** Counts track prior rigid-model transforms, not successful pixel writes. */
  readonly items: number;
  readonly withVelocity: number;
  readonly moving: number;
  readonly movingWithHistory: number;
  /** False means no view context was supplied; counts are not a measurement. */
  readonly available?: boolean;
}

const emptyCoverage = (): VelocityCoverage => ({ items: 0, withVelocity: 0, moving: 0, movingWithHistory: 0 });
const identity = (): Float32Array => Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

type PositionEvaluator = (local: readonly number[]) => readonly number[];
interface MotionPositionPair {
  readonly positionHook?: PositionEvaluator;
  readonly previousPositionHook?: PositionEvaluator;
}

function snapshotPositionHook(item: RenderItem): PositionEvaluator | undefined {
  const material = item.material;
  if (!material) return undefined;
  const base = "baseMaterial" in material ? material.baseMaterial : material;
  const provider = base as { snapshotMotionPosition?: (read: (name: string) => unknown) => PositionEvaluator | undefined };
  return provider.snapshotMotionPosition?.(name => material.getParameter(name));
}

/**
 * Previous-pose inputs of one prepared draw, for a renderer-owned motion pass.
 * Only a draw prepared by a live history for its current frame has them.
 */
export interface VelocityMotionInputs extends MotionPositionPair {
  readonly objectKey: TemporalIdentity;
  readonly matrices: TemporalCameraMatrices;
  readonly model: Float32Array;
  readonly previousModel: Float32Array;
  readonly previousMorphWeights?: Float32Array;
  readonly previousInstanceTransforms?: Float32Array;
  /** The instances have the previous frame's matrices. */
  readonly instancesUnchanged?: boolean;
  readonly previousJointMatrices?: Float32Array;
  readonly poseUnavailable: boolean;
}
/** `model` and `previousModel` are private to the history and never written again; the previous-pose fields are independent of the MRT item's. */
interface VelocityDrawContext extends VelocityMotionInputs {
  readonly reactive: number;
  readonly owner: VelocityHistory;
  readonly mrtWritable: boolean;
}
const velocityContext: unique symbol = Symbol("aura.velocity.draw");

/** Per-instance previous-matrix columns read by the velocity MRT vertex chunk. */
export const VELOCITY_PREVIOUS_INSTANCE_ATTRIBUTES = [
  "a_a3dPrevInstance0", "a_a3dPrevInstance1", "a_a3dPrevInstance2", "a_a3dPrevInstance3"
] as const;

/** Deformation and instance state that the previous-pose shader path needs. */
interface PoseState {
  readonly positionHook?: PositionEvaluator;
  readonly morph?: Float32Array;
  readonly instances?: Float32Array;
  /** The instance copy of the frame before, which nothing reads any more once the next frame is prepared. */
  readonly spareInstances?: Float32Array;
  /** Skinning joint palette (column-major mat4 per joint). */
  readonly joints?: Float32Array;
}

function finiteArray(value: Float32Array | readonly number[], name: string): Float32Array {
  const copy = new Float32Array(value);
  if (!allFinite(copy)) throw new RangeError(`Temporal ${name} must be finite`);
  return copy;
}
/** Zero times a finite number is zero, times anything else NaN. A double that overflows single precision is infinite in its copy. */
function allFinite(values: Float32Array): boolean {
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) sum += values[i]! * 0;
  return sum === 0;
}
const STATIC_INSTANCE_TRANSFORMS = Symbol.for("aura3d.staticInstanceTransforms");
const finiteStaticInstances = new WeakSet<Float32Array>();
/** A marked static matrix array never changes: it needs one scan and no copy, and equals itself next frame by reference. */
/**
 * `instanceArray` for a history that only the motion pass reads: a moving group writes into the copy of two frames ago
 * instead of a new one. The copy is not marked as shareable, so readers outside the pass get their own.
 */
function recycledInstances(value: Float32Array | readonly number[], prior: PoseState | undefined): Pick<PoseState, "instances" | "spareInstances"> {
  const before = prior?.instances, spare = prior?.spareInstances;
  if ((value as { readonly [STATIC_INSTANCE_TRANSFORMS]?: boolean })[STATIC_INSTANCE_TRANSFORMS] === true) return { instances: instanceArray(value, before) };
  const count = value.length, copy = spare?.length === count ? spare : new Float32Array(count);
  let same = before?.length === count, sum = 0;
  for (let i = 0; i < count; i += 1) {
    const number = value[i]!;
    copy[i] = number;
    sum += copy[i]! * 0;
    if (same && before![i] !== number) same = false;
  }
  if (sum !== 0) throw new RangeError("Temporal instance transforms must be finite");
  // Shared arrays (marked static, or from a frame other passes read) are never written.
  const reusable = before && !finiteStaticInstances.has(before) ? before : undefined;
  return same ? { instances: before!, spareInstances: copy } : { instances: copy, ...(reusable ? { spareInstances: reusable } : {}) };
}
function instanceArray(value: Float32Array | readonly number[], prior?: Float32Array): Float32Array {
  if (!(value instanceof Float32Array) || (value as Float32Array & { readonly [STATIC_INSTANCE_TRANSFORMS]?: boolean })[STATIC_INSTANCE_TRANSFORMS] !== true) {
    // Most instances stand still: last frame's private copy then serves again instead of a new one.
    if (prior?.length === value.length && sameValues(prior, value)) return prior;
    const copy = finiteArray(value, "instance transforms");
    // A private copy never changes, so the frame's draws and the next frame's history share it.
    finiteStaticInstances.add(copy);
    return copy;
  }
  if (!finiteStaticInstances.has(value)) { finiteArray(value, "instance transforms"); finiteStaticInstances.add(value); }
  return value;
}
/** Retained arrays are private copies; marked static ones are shared. */
const retained = (value: Float32Array): Float32Array => finiteStaticInstances.has(value) ? value : new Float32Array(value);
function sameValues(a: Float32Array, b: ArrayLike<number>): boolean {
  if (a === b) return true;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}
function sameOptional(a: Float32Array | undefined, b: Float32Array | undefined): boolean {
  return a === undefined ? b === undefined : b !== undefined && sameMatrix(a, b);
}
function instanceColumns(transforms: Float32Array): RenderItemInstanceAttribute[] {
  const count = transforms.length / 16;
  return VELOCITY_PREVIOUS_INSTANCE_ATTRIBUTES.map((shaderName, column) => {
    const data = new Float32Array(count * 4);
    for (let instance = 0; instance < count; instance += 1) {
      data.set(transforms.subarray(instance * 16 + column * 4, instance * 16 + column * 4 + 4), instance * 4);
    }
    return { shaderName, components: 4 as const, data, divisor: 1 };
  });
}
type ContextItem = RenderItem & {
  readonly temporalObjectKey?: TemporalIdentity;
  readonly [velocityContext]?: VelocityDrawContext;
};

function sameMatrix(a: Float32Array, b: Float32Array | readonly number[]): boolean {
  return a === b || a.length === b.length && sameValues(a, b);
}
function matrix(value: Float32Array | readonly number[]): Float32Array {
  if (value.length !== 16) throw new RangeError("Temporal transform must be a finite mat4");
  const copy = new Float32Array(value);
  if (!allFinite(copy)) throw new RangeError("Temporal transform must be a finite mat4");
  return copy;
}

/** The pose of a draw without morphs, instances, joints or a position hook. */
const RIGID_POSE: PoseState = Object.freeze({});
const motionCopies = new WeakSet<VelocityHistory>();
/**
 * `VelocityHistory.prepareItem` in `run` returns only what the object-motion pass reads of an item. A full copy of every
 * item was most of what motion blur cost in script, and nothing else sees these.
 */
export function withMotionCopies<T>(history: VelocityHistory, run: () => T): T {
  motionCopies.add(history);
  try { return run(); } finally { motionCopies.delete(history); }
}
type Writable<T> = { -readonly [K in keyof T]: T[K] };
type MotionCopy = Writable<RenderItem> & { multiDraw?: unknown; temporalObjectKey?: TemporalIdentity; [velocityContext]: Writable<VelocityDrawContext> };
/** Every field is there from the start, so all copies share one shape. */
function emptyMotionCopy(owner: VelocityHistory): MotionCopy {
  return { geometry: undefined, material: undefined, label: undefined, modelMatrix: undefined, geometryMatrix: undefined, instanceTransforms: undefined, instanceCount: undefined,
    instanceAttributes: undefined, instanceColors: undefined, skinning: undefined, morphTargets: undefined, morphWeights: undefined, drawRange: undefined, writesReactive: undefined,
    multiDraw: undefined, temporalObjectKey: undefined,
    [velocityContext]: { matrices: undefined, objectKey: undefined, model: undefined, previousModel: undefined, reactive: 0, owner, mrtWritable: false, poseUnavailable: false,
      positionHook: undefined, previousPositionHook: undefined, previousMorphWeights: undefined, previousInstanceTransforms: undefined, instancesUnchanged: false, previousJointMatrices: undefined }
  } as unknown as MotionCopy;
}

/**
 * A history is owned by one renderer/device/view. Explicit frame IDs retain the
 * previous state until commit(), and repeated prepare calls do not advance it.
 * The omitted-ID form is retained for stand-alone callers and commits the
 * previous preparation when the next begins.
 */
export class VelocityHistory implements TemporalHistoryLike {
  private previousViewProjection?: Float32Array;
  // The physical projection of the committed frame, so a motion producer can
  // recover previous view-space depth exactly (any depth convention).
  private previousProjection?: Float32Array;
  private preparedProjection?: Float32Array;
  private previousModels = new Map<TemporalIdentity, Float32Array>();
  private framePreviousModels = new Map<TemporalIdentity, Float32Array>();
  private pendingModels = new Map<TemporalIdentity, Float32Array>();
  // Previous morph weights and instance transforms, keyed and committed
  // exactly like model transforms (once per authored frame).
  private previousPoses = new Map<TemporalIdentity, PoseState>();
  private framePreviousPoses = new Map<TemporalIdentity, PoseState>();
  private pendingPoses = new Map<TemporalIdentity, PoseState>();
  private pendingPreviousModels = new Map<TemporalIdentity, Float32Array | undefined>();
  private activeFrame?: TemporalFrameId;
  private prepared?: TemporalCameraMatrices;
  private frame = 0;
  private implicit = false;
  private committedFrame?: TemporalFrameId;
  private beforeCommit?: { readonly viewProjection?: Float32Array; readonly projection?: Float32Array; readonly committedFrame?: TemporalFrameId };
  private currentCoverage: { -readonly [K in keyof VelocityCoverage]: VelocityCoverage[K] } = emptyCoverage();
  private preparedJitter: readonly [number, number] = [0, 0];
  /** The copies `withMotionCopies` hands out, written again by the next frame: only that frame's motion pass reads them. */
  private readonly copies: MotionCopy[] = [];
  private copied = 0;

  prepare(viewProjection: Float32Array, jitter: readonly [number, number], frameId?: TemporalFrameId, projection?: Float32Array | readonly number[]): TemporalCameraMatrices {
    const [jitterX, jitterY] = jitter;
    const projectionCopy = projection === undefined ? undefined : matrix(projection);
    if (!Number.isFinite(jitterX) || !Number.isFinite(jitterY)) throw new RangeError("Temporal jitter must be finite");
    if (typeof frameId === "number" && !Number.isFinite(frameId)) throw new RangeError("Temporal frame ID must be finite");
    const vp = matrix(viewProjection);
    const implicit = frameId === undefined;
    const nextFrame = frameId ?? Symbol("aura.velocity.frame");
    if (nextFrame === this.activeFrame && this.prepared) {
      if (!sameMatrix(this.prepared.unjittered, vp) || this.preparedJitter[0] !== jitterX || this.preparedJitter[1] !== jitterY
        || !sameOptional(this.preparedProjection, projectionCopy)) {
        throw new RangeError("A temporal frame cannot use different view-projection matrices, projection or jitter");
      }
      return this.prepared;
    }
    if (nextFrame === this.committedFrame) throw new RangeError("A committed temporal frame cannot be resumed after a newer frame begins");
    const jittered = new Float32Array(vp);
    for (let col = 0; col < 4; col += 1) {
      jittered[col * 4] = jittered[col * 4]! + jitterX * jittered[col * 4 + 3]!;
      jittered[col * 4 + 1] = jittered[col * 4 + 1]! + jitterY * jittered[col * 4 + 3]!;
    }
    if (!jittered.every(Number.isFinite)) throw new RangeError("Temporal jitter must produce a finite mat4");
    // An implicit frame commits when *any* next frame starts, including an
    // explicitly identified one. Reject invalid next frames before committing.
    if (this.implicit && this.activeFrame !== undefined) this.commit(this.activeFrame);
    this.implicit = implicit;
    this.activeFrame = nextFrame;
    // Commit replaces previousModels, so retain the frame-start map for every
    // pass of this frame, including passes prepared after commit.
    this.framePreviousModels = this.previousModels;
    this.framePreviousPoses = this.previousPoses;
    this.pendingModels = new Map();
    this.pendingPoses = new Map();
    this.pendingPreviousModels = new Map();
    this.currentCoverage = emptyCoverage();
    // A scene that shrank lets go of what the unused copies still point at.
    this.copies.length = Math.min(this.copies.length, this.copied);
    this.copied = 0;
    this.preparedJitter = [jitterX, jitterY];
    const previous = new Float32Array(this.previousViewProjection ?? vp);
    this.preparedProjection = projectionCopy;
    // A first frame (or one after a reset) reprojects through itself.
    const previousProjection = this.previousViewProjection ? this.previousProjection : projectionCopy;
    // Retain the same frame handle across passes, but never expose the arrays
    // used for its baseline or the next commit to callers or uniform hooks.
    const prepared: TemporalCameraMatrices = {
      get jittered() { return new Float32Array(jittered); },
      get unjittered() { return new Float32Array(vp); },
      get previous() { return new Float32Array(previous); }
    };
    if (projectionCopy) Object.defineProperty(prepared, "projection", { enumerable: true, get: () => new Float32Array(projectionCopy) });
    if (previousProjection) Object.defineProperty(prepared, "previousProjection", { enumerable: true, get: () => new Float32Array(previousProjection) });
    this.prepared = Object.freeze(prepared);
    return this.prepared;
  }

  /** Attach immutable per-draw context. Object keys survive item copies; labels do not identify objects. */
  prepareItem(item: RenderItem, mrtWritable = false): RenderItem {
    if (!this.prepared || this.activeFrame === undefined) throw new Error("VelocityHistory.prepare must precede prepareItem");
    const typed = item as ContextItem;
    const key = typed.temporalObjectKey ?? item;
    if (typeof key === "number" && !Number.isFinite(key)) throw new RangeError("Temporal object ID must be finite");
    const last = this.framePreviousModels.get(key);
    // An object that stands still keeps last frame's private copy instead of a new one.
    const model = item.modelMatrix ? last && item.modelMatrix.length === 16 && sameValues(last, item.modelMatrix) ? last : matrix(item.modelMatrix) : identity();
    const baseline = item.previousModelMatrix ? matrix(item.previousModelMatrix) : last;
    const priorPending = this.pendingModels.get(key);
    if (priorPending && !sameMatrix(priorPending, model)) throw new RangeError("A temporal object key has conflicting transforms within one frame");
    if (!mrtWritable && !priorPending && motionCopies.has(this) && !item.morphTargets?.length && !item.instanceTransforms?.length
      && !item.skinning && !snapshotPositionHook(item)) {
      // A plain rigid draw has no history but its model matrix. A key without a pending pose is one of these.
      this.pendingModels.set(key, model);
      if (item.previousModelMatrix) this.pendingPreviousModels.set(key, baseline);
      this.countItem(model, baseline);
      return this.motionCopy(item, key, model, baseline ?? model, item.writesReactive ? 1 : 0, false);
    }
    const positionHook = snapshotPositionHook(item);
    const pose: PoseState = {
      ...(positionHook ? { positionHook } : {}),
      ...(item.morphTargets?.length && item.morphWeights ? { morph: finiteArray(item.morphWeights, "morph weights") } : {}),
      ...(item.instanceTransforms?.length ? !mrtWritable && !priorPending && motionCopies.has(this)
        ? recycledInstances(item.instanceTransforms, this.framePreviousPoses.get(key))
        : { instances: instanceArray(item.instanceTransforms, this.framePreviousPoses.get(key)?.instances) } : {}),
      ...(item.skinning?.matrices.length ? { joints: finiteArray(item.skinning.matrices, "joint matrices") } : {})
    };
    const priorPose = this.pendingPoses.get(key) ?? (priorPending ? RIGID_POSE : undefined);
    if (priorPose && (!sameOptional(priorPose.morph, pose.morph) || !sameOptional(priorPose.instances, pose.instances)
      || !sameOptional(priorPose.joints, pose.joints))) {
      throw new RangeError("A temporal object key has conflicting deformation or instance state within one frame");
    }
    if (priorPending) {
      const priorBaseline = this.pendingPreviousModels.has(key) ? this.pendingPreviousModels.get(key) : last;
      if ((priorBaseline === undefined) !== (baseline === undefined)
        || (priorBaseline !== undefined && baseline !== undefined && !sameMatrix(priorBaseline, baseline))) {
        throw new RangeError("A temporal object key has conflicting previous transforms within one frame");
      }
    } else {
      this.pendingModels.set(key, model);
      this.pendingPoses.set(key, pose);
      // Preserve history availability separately from the model fallback: it
      // affects coverage even when an explicit previous transform equals it.
      this.pendingPreviousModels.set(key, baseline);
      this.countItem(model, baseline);
    }
    // The MRT program reprojects the previous pose: previous bone palette
    // (palette cache), previous morph weights and previous instance matrices
    // (this history). Without an MRT the separate camera-velocity path cannot
    // represent deformation, so those pixels stay reactive.
    const prior = this.framePreviousPoses.get(key);
    let previousMorph: Float32Array | undefined;
    let previousInstances: Float32Array | undefined;
    let poseUnavailable = false;
    if (pose.morph) {
      const supplied = item.previousMorphWeights ? finiteArray(item.previousMorphWeights, "previous morph weights") : undefined;
      const history = prior?.morph?.length === pose.morph.length ? prior.morph : undefined;
      previousMorph = supplied ?? history ?? pose.morph;
      poseUnavailable ||= supplied === undefined && history === undefined && baseline !== undefined;
    }
    if (pose.instances) {
      const supplied = item.previousInstanceTransforms?.length === pose.instances.length
        ? finiteArray(item.previousInstanceTransforms, "previous instance transforms") : undefined;
      const history = prior?.instances?.length === pose.instances.length ? prior.instances : undefined;
      previousInstances = supplied ?? history ?? pose.instances;
      // A changed instance count has no per-instance correspondence.
      poseUnavailable ||= supplied === undefined && history === undefined && baseline !== undefined;
    }
    // The previous joint palette, for producers that deform on the CPU or in
    // their own program (the MRT program reads the previous palette texture).
    let previousJoints: Float32Array | undefined;
    if (pose.joints) {
      const history = prior?.joints?.length === pose.joints.length ? prior.joints : undefined;
      previousJoints = history ?? pose.joints;
      poseUnavailable ||= history === undefined && item.previousJointTexture === undefined && baseline !== undefined;
    }
    // Eight-influence skinning already uses every portable attribute slot.
    const instanceSlots = Boolean(previousInstances) && !item.skinning?.extraInfluences;
    const deformed = Boolean(item.skinning || item.morphTargets?.length || item.instanceTransforms?.length);
    const reactive = item.writesReactive || poseUnavailable || (deformed && (!mrtWritable || (pose.instances && !instanceSlots))) ? 1 : 0;
    if (!mrtWritable && motionCopies.has(this)) {
      const copy = this.motionCopy(item, key, model, baseline ?? model, reactive, poseUnavailable), context = copy[velocityContext];
      context.positionHook = positionHook;
      context.previousPositionHook = positionHook && (prior?.positionHook ?? positionHook);
      context.previousMorphWeights = previousMorph;
      context.previousInstanceTransforms = previousInstances;
      context.instancesUnchanged = previousInstances !== undefined && previousInstances === pose.instances;
      context.previousJointMatrices = previousJoints;
      return copy;
    }
    return {
      ...item,
      temporalObjectKey: key,
      // Only MRT draws consume previous pose inputs; other passes keep the
      // caller's item fields unchanged.
      ...(mrtWritable && previousMorph ? { previousMorphWeights: new Float32Array(previousMorph) } : {}),
      ...(mrtWritable && previousInstances ? { previousInstanceTransforms: new Float32Array(previousInstances) } : {}),
      ...(mrtWritable && instanceSlots
        ? { instanceAttributes: [...(item.instanceAttributes ?? []).filter(attribute =>
          !(VELOCITY_PREVIOUS_INSTANCE_ATTRIBUTES as readonly string[]).includes(attribute.shaderName)), ...instanceColumns(previousInstances!)] }
        : {}),
      [velocityContext]: {
        matrices: this.prepared, objectKey: key, model, previousModel: baseline ?? model, reactive, owner: this, mrtWritable,
        poseUnavailable,
        ...(positionHook ? { positionHook, previousPositionHook: prior?.positionHook ?? positionHook } : {}),
        ...(previousMorph ? { previousMorphWeights: previousMorph } : {}),
        ...(previousInstances ? { previousInstanceTransforms: previousInstances, instancesUnchanged: previousInstances === pose.instances } : {}),
        ...(previousJoints ? { previousJointMatrices: previousJoints } : {})
      }
    } as ContextItem;
  }

  private motionCopy(item: RenderItem & { readonly multiDraw?: unknown }, key: TemporalIdentity, model: Float32Array, previousModel: Float32Array, reactive: number, poseUnavailable: boolean): MotionCopy {
    const copy = this.copies[this.copied] ??= emptyMotionCopy(this), context = copy[velocityContext];
    this.copied += 1;
    copy.geometry = item.geometry; copy.material = item.material; copy.label = item.label; copy.modelMatrix = item.modelMatrix; copy.geometryMatrix = item.geometryMatrix;
    copy.instanceTransforms = item.instanceTransforms; copy.instanceCount = item.instanceCount; copy.instanceAttributes = item.instanceAttributes; copy.instanceColors = item.instanceColors;
    copy.skinning = item.skinning; copy.morphTargets = item.morphTargets; copy.morphWeights = item.morphWeights; copy.drawRange = item.drawRange;
    copy.writesReactive = item.writesReactive; copy.multiDraw = item.multiDraw; copy.temporalObjectKey = key;
    context.matrices = this.prepared!; context.objectKey = key; context.model = model; context.previousModel = previousModel;
    context.reactive = reactive; context.poseUnavailable = poseUnavailable;
    context.positionHook = context.previousPositionHook = context.previousMorphWeights = context.previousInstanceTransforms = context.previousJointMatrices = undefined;
    context.instancesUnchanged = false;
    return copy;
  }

  private countItem(model: Float32Array, baseline: Float32Array | undefined): void {
    const moving = !baseline || !sameMatrix(baseline, model);
    const counts = this.currentCoverage;
    counts.items += 1;
    if (baseline) counts.withVelocity += 1;
    if (moving) counts.moving += 1;
    if (moving && baseline) counts.movingWithHistory += 1;
  }

  get coverage(): VelocityCoverage { return { ...this.currentCoverage }; }
  ownsMatrices(matrices: TemporalCameraMatrices): boolean { return this.prepared === matrices && this.activeFrame !== undefined; }
  jitter(width: number, height: number): readonly [number, number] {
    return temporalJitter(this.frame, this.previousViewProjection !== undefined, width, height);
  }
  commit(frameId: TemporalFrameId | undefined = this.activeFrame): void {
    if (frameId === undefined || frameId !== this.activeFrame || frameId === this.committedFrame || !this.prepared) return;
    this.beforeCommit = { viewProjection: this.previousViewProjection, projection: this.previousProjection, committedFrame: this.committedFrame };
    this.previousViewProjection = new Float32Array(this.prepared.unjittered);
    this.previousProjection = this.preparedProjection ? new Float32Array(this.preparedProjection) : undefined;
    // The same maps, not copies: passes of this frame prepared after the commit still count for the next one, and the next
    // `prepare` starts new ones.
    this.previousModels = this.pendingModels;
    this.previousPoses = this.pendingPoses;
    this.committedFrame = frameId;
    this.frame += 1;
  }

  /**
   * Undo the last commit, so the next frame redraws that instant against the same previous poses, camera and jitter.
   * False when a newer frame has begun or the commit was already undone.
   */
  rewind(): boolean {
    const before = this.beforeCommit;
    if (!before || this.committedFrame === undefined || this.committedFrame !== this.activeFrame) return false;
    this.previousViewProjection = before.viewProjection;
    this.previousProjection = before.projection;
    // `prepare` kept the maps that were current before the commit replaced them.
    this.previousModels = this.framePreviousModels;
    this.previousPoses = this.framePreviousPoses;
    this.committedFrame = before.committedFrame;
    this.activeFrame = undefined;
    this.prepared = undefined;
    this.implicit = false;
    this.frame -= 1;
    this.beforeCommit = undefined;
    return true;
  }
  cancel(frameId: TemporalFrameId | undefined = this.activeFrame): boolean {
    if (frameId === undefined || frameId !== this.activeFrame || frameId === this.committedFrame) return false;
    this.framePreviousModels = new Map();
    this.framePreviousPoses = new Map();
    this.pendingModels.clear();
    this.pendingPoses.clear();
    this.pendingPreviousModels.clear();
    this.activeFrame = undefined;
    this.prepared = undefined;
    this.preparedProjection = undefined;
    this.implicit = false;
    this.preparedJitter = [0, 0];
    this.currentCoverage = emptyCoverage();
    return true;
  }
  reset(_reason: TemporalResetReason): void {
    this.previousViewProjection = undefined;
    this.previousProjection = undefined;
    this.preparedProjection = undefined;
    this.previousModels.clear();
    this.framePreviousModels.clear();
    this.pendingModels.clear();
    this.previousPoses.clear();
    this.framePreviousPoses.clear();
    this.pendingPoses.clear();
    this.pendingPreviousModels.clear();
    this.activeFrame = undefined;
    this.committedFrame = undefined;
    this.prepared = undefined;
    this.frame = 0;
    this.implicit = false;
    this.preparedJitter = [0, 0];
    this.currentCoverage = emptyCoverage();
  }
}

function currentVelocityContext(item?: RenderItem): VelocityDrawContext | undefined {
  const typed = item as ContextItem | undefined;
  const context = typed?.[velocityContext];
  return context && typed?.temporalObjectKey === context.objectKey && context.owner.ownsMatrices(context.matrices)
    ? context
    : undefined;
}

/** Unscoped reads are explicitly unknown; zero counts allow the first history seed. */
export function postVelocityCoverage(item?: RenderItem): VelocityCoverage {
  const context = currentVelocityContext(item);
  return context
    ? { ...context.owner.coverage, available: true }
    : { ...emptyCoverage(), available: false };
}
/** Previous-pose inputs of a draw prepared for the current frame, else undefined. */
export function velocityMotionInputs(item: RenderItem): VelocityMotionInputs | undefined {
  const context = currentVelocityContext(item);
  if (!context) return undefined;
  return {
    objectKey: context.objectKey, matrices: context.matrices,
    model: item.modelMatrix ? matrix(item.modelMatrix) : identity(),
    previousModel: new Float32Array(context.previousModel),
    poseUnavailable: context.poseUnavailable,
    ...(context.positionHook ? { positionHook: context.positionHook, previousPositionHook: context.previousPositionHook! } : {}),
    ...(context.previousMorphWeights ? { previousMorphWeights: new Float32Array(context.previousMorphWeights) } : {}),
    ...(context.previousInstanceTransforms ? { previousInstanceTransforms: retained(context.previousInstanceTransforms), instancesUnchanged: context.instancesUnchanged === true } : {}),
    ...(context.previousJointMatrices ? { previousJointMatrices: new Float32Array(context.previousJointMatrices) } : {})
  };
}
/**
 * `velocityMotionInputs` for the engine's own motion pass: the history's arrays themselves, not copies, and the model
 * matrix the item was prepared with. The caller must not write to them.
 * @internal
 */
export function sharedVelocityMotionInputs(item: RenderItem): VelocityMotionInputs | undefined {
  return currentVelocityContext(item);
}
export function velocityFramePrepared(item?: RenderItem): boolean {
  return Boolean(currentVelocityContext(item)?.mrtWritable);
}

const velocityMrtBinder: VelocityUniformBinder = (item, uniforms) => {
  const context = currentVelocityContext(item);
  if (!context) return;
  uniforms.set("u_previousViewProjection", context.matrices.previous);
  uniforms.set("u_unjitteredViewProjection", context.matrices.unjittered);
  uniforms.set("u_previousModel", new Float32Array(context.previousModel));
  uniforms.set("a3d_u_reactive", context.reactive);
};

/** An application may replace the binder; only the original pure binder may
 * run in both passes of a replayed frame. */
export function isReplaySafeVelocityBinder(): boolean {
  return bindVelocityUniforms === undefined || bindVelocityUniforms === velocityMrtBinder;
}

export interface VelocitySurface {
  readonly kind: "legacy" | "v2";
  /**
   * Return a fresh caller-owned history. 5.0 has no shared compatibility
   * history: every renderer, device and view owner creates its own.
   */
  readonly createHistory: () => TemporalHistoryLike;
}
class LegacyVelocityHistoryStub implements TemporalHistoryLike {
  prepare(viewProjection: Float32Array, _jitter: readonly [number, number]): TemporalCameraMatrices {
    const copy = matrix(viewProjection);
    return { jittered: new Float32Array(copy), unjittered: copy, previous: new Float32Array(copy) };
  }
  reset(_reason: TemporalResetReason): void { /* No resources. */ }
}

// The public provider factory is also callable directly. Mark its products at
// creation, and remember their issuance order so a wrapping custom factory can
// return a fresh built-in product without being mistaken for a reused one.
const builtinScopedIssuance = new WeakMap<object, number>();
const issuedScopedVelocityHistories = new WeakSet<object>();
let builtinScopedSerial = 0;
function issueBuiltinScopedHistory<T extends TemporalHistoryLike>(history: T): T {
  if (!claimScopedTemporalHistory(history)) throw new Error("A scoped velocity history factory must return a fresh history");
  builtinScopedIssuance.set(history, ++builtinScopedSerial);
  return history;
}
function createBuiltinLegacyHistory(): TemporalHistoryLike { return issueBuiltinScopedHistory(new LegacyVelocityHistoryStub()); }
function createBuiltinVelocityHistory(): TemporalHistoryLike { return issueBuiltinScopedHistory(new VelocityHistory()); }

export const velocityHistorySlot: ContractSlot<VelocitySurface> = defineContractSlot<VelocitySurface>(
  "C-14", "prd03", "A3D_QR_POST", { kind: "legacy", createHistory: createBuiltinLegacyHistory }
);

/** Create a caller-owned history from the flag-selected provider. */
export function createScopedVelocityHistory(flags: QrFlags): TemporalHistoryLike {
  const surface = velocityHistorySlot.get(flags);
  const factory = surface.createHistory;
  if (typeof factory !== "function") {
    throw new Error("The selected velocity provider does not support scoped history creation");
  }
  const issuedBefore = builtinScopedSerial;
  const history = factory.call(surface);
  if ((typeof history !== "object" || history === null) && typeof history !== "function") {
    throw new TypeError("A scoped velocity history factory must return a history object");
  }
  if (typeof history.prepare !== "function" || typeof history.reset !== "function"
    || (history.commit !== undefined && typeof history.commit !== "function")
    || (history.cancel !== undefined && typeof history.cancel !== "function")) {
    throw new TypeError("A scoped velocity history must implement prepare and reset");
  }
  const freshBuiltin = (builtinScopedIssuance.get(history) ?? 0) > issuedBefore;
  if (issuedScopedVelocityHistories.has(history)
    || (!freshBuiltin && !claimScopedTemporalHistory(history))) {
    throw new Error("A scoped velocity history factory must return a fresh history");
  }
  issuedScopedVelocityHistories.add(history);
  return history;
}

/** Provides the scoped factory only; no module-global history instance exists. */
export function provideVelocityHistory(): void {
  if (!velocityHistorySlot.provided) {
    velocityHistorySlot.provide({ kind: "v2", createHistory: createBuiltinVelocityHistory });
  }
  setVelocityUniformBinder(velocityMrtBinder);
}

if (!velocityHistorySlot.provided) provideVelocityHistory();
