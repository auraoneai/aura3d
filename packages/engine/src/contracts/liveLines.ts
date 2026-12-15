// Live line data (three.js r187 parity, helpers): the seam between the `helpers.live*` builders
// (nodes/liveHelpers.ts) and the line compiler (compiler/lines.ts). It holds no rendering code, so the
// builders can reach it from the engine entry without pulling the compiler in.
//
// A live line is an ordinary `lines.segments` node carrying one unique runtime tag. Each frame the line
// compiler asks the binding registered under that tag for new segment data and rewrites the node's
// retained vertex buffer; nothing is added to or removed from the scene, so no GPU buffer is created
// after the first frame unless the segment count outgrows the buffer or the stroke switches layouts.

import type { AuraVec3 } from "../agent-api/nodes/types.js";

/** Linear RGBA per line vertex. */
export type LiveLineColor = readonly [number, number, number, number];

/** Segment pairs for one frame: `positions[2n]` to `positions[2n + 1]`, colours aligned with positions. */
export interface LiveLineData {
  readonly positions: readonly AuraVec3[];
  readonly colors?: readonly LiveLineColor[];
  readonly width?: number | undefined;
  readonly worldUnits?: boolean | undefined;
}

/** Where the line compiler mounted a live line (opaque to the builders). */
export interface LiveLineMount {
  readonly node: object;
  readonly ctx: object;
  /** The centerline and stroke style currently applied to the draw. */
  readonly readStroke: () => (LiveLineData & { readonly indices?: readonly number[] }) | undefined;
}

export interface LiveLineBinding {
  /** Segments drawn from the first frame; the node itself is authored empty. */
  initial?: LiveLineData;
  /** Set by the line compiler while the node is mounted. */
  mount?: LiveLineMount;
}

const TAG_PREFIX = "aura-live-line:";
const bindings = new Map<string, LiveLineBinding>();
let nextTag = 0;

/** Reserve a tag for one live line node and register its binding. The disposer forgets it. */
export function bindLiveLine(binding: LiveLineBinding): { readonly tag: string; dispose(): void } {
  const tag = `${TAG_PREFIX}${++nextTag}`;
  bindings.set(tag, binding);
  return { tag, dispose: () => { bindings.delete(tag); } };
}

/** The binding of a line node, found through the tags of its runtime handle. */
export function liveLineBindingFor(handle: { readonly tags?: readonly string[] } | undefined): LiveLineBinding | undefined {
  if (bindings.size === 0 || !handle?.tags) return undefined;
  for (const tag of handle.tags) {
    if (tag.startsWith(TAG_PREFIX)) return bindings.get(tag);
  }
  return undefined;
}

type LiveLineWriter = (mount: LiveLineMount, data: LiveLineData) => void;
let writer: LiveLineWriter | undefined;

/** Installed by the line compiler when it loads. */
export function setLiveLineWriter(next: LiveLineWriter): void {
  writer = next;
}

/**
 * Rewrite a mounted live line. Callers run after the line compiler in a frame and before the frame is
 * drawn, so the write is visible in the same frame. Returns false while the node is not mounted.
 */
export function writeLiveLine(binding: LiveLineBinding, data: LiveLineData): boolean {
  if (!binding.mount || !writer) return false;
  writer(binding.mount, data);
  return true;
}

// ── Actor pose publication ──────────────────────────────────────────────────

/** The part of a loaded model the skeleton helper reads. */
export interface ActorPoseSource {
  readonly id: string;
  readonly pipeline: {
    readonly asset: { readonly skins?: readonly { readonly joints: readonly number[]; readonly jointNames?: readonly string[] }[] };
    readonly resources: {
      readonly scene: {
        traverse(visitor: (node: ActorPoseNode) => void): void;
        updateWorldTransforms(): void;
      };
    };
  };
}

export interface ActorPoseNode {
  readonly name: string;
  readonly parent: ActorPoseNode | null;
  readonly userData: Record<string, unknown>;
  readonly transform: { readonly worldMatrix: ArrayLike<number> };
}

export type ActorPoseListener = (actor: ActorPoseSource, modelMatrix: ArrayLike<number>) => void;

const poseListeners = new WeakMap<object, Map<string, Set<ActorPoseListener>>>();

/** Listen for the pose of model node `actorId` in `registry`, published once per frame after its clips and constraints applied. */
export function subscribeActorPose(registry: object, actorId: string, listener: ActorPoseListener): () => void {
  let byActor = poseListeners.get(registry);
  if (!byActor) poseListeners.set(registry, byActor = new Map());
  let set = byActor.get(actorId);
  if (!set) byActor.set(actorId, set = new Set());
  set.add(listener);
  return () => {
    set!.delete(listener);
    if (set!.size === 0 && byActor!.get(actorId) === set) byActor!.delete(actorId);
  };
}

/** Called by the render input right after an actor's pose is final for the frame. Free when nobody listens. */
export function publishActorPose(registry: object | undefined, actor: ActorPoseSource, modelMatrix: ArrayLike<number>): void {
  if (!registry) return;
  const set = poseListeners.get(registry)?.get(actor.id);
  if (!set || set.size === 0) return;
  for (const listener of set) listener(actor, modelMatrix);
}

// ── Frame collection ────────────────────────────────────────────────────────

export interface LiveVertexAttribute {
  readonly count: number;
  readonly meshPerAttribute?: number;
  getX(i: number): number;
  getY(i: number): number;
  getZ(i: number): number;
  getComponent?(i: number, component: number): number;
}

/** Data for one draw, sampled after animation and world transforms resolve. */
export interface LiveRenderItem {
  readonly geometry: {
    getAttribute?(name: string): LiveVertexAttribute | undefined;
    readonly indexBuffer?: { readonly data: ArrayLike<number> } | null;
    readonly drawRange?: { readonly start: number; readonly count: number };
    readonly bounds?: { readonly min: ArrayLike<number>; readonly max: ArrayLike<number> } };
  readonly modelMatrix?: ArrayLike<number>;
  /** Present on an instanced draw: the geometry is repeated under each instance matrix. */
  readonly instanceTransforms?: ArrayLike<number>;
  readonly instanceCount?: number;
  readonly skinning?: { readonly matrices: Float32Array; readonly jointCount: number; readonly extraInfluences?: boolean };
  readonly morphWeights?: readonly number[];
  readonly morphTargets?: readonly { readonly positions?: readonly AuraVec3[]; readonly normals?: readonly AuraVec3[] }[];
}

/** Items a runtime handle submitted this frame; undefined for a node that drew nothing or has no runtime id. */
export type LiveItemsReader = (handle: object) => readonly LiveRenderItem[] | undefined;
export type FrameCollectedListener = (itemsFor: LiveItemsReader) => void;

const frameListeners = new WeakMap<object, Set<FrameCollectedListener>>();

/** Listen for the point in each frame where every node transform, pose and light value is final. */
export function subscribeFrameCollected(registry: object, listener: FrameCollectedListener): () => void {
  let set = frameListeners.get(registry);
  if (!set) frameListeners.set(registry, set = new Set());
  set.add(listener);
  return () => { set!.delete(listener); };
}

/** Called by the render input once the frame's items are collected. Free when nobody listens. */
export function publishFrameCollected(registry: object | undefined, itemsFor: LiveItemsReader): void {
  if (!registry) return;
  const set = frameListeners.get(registry);
  if (!set || set.size === 0) return;
  for (const listener of set) listener(itemsFor);
}

// ── Live light state ────────────────────────────────────────────────────────

/** The values a light showed on its last rendered frame (linear colour, world position and direction). */
export interface LiveLightState {
  readonly basis?: { readonly right: AuraVec3; readonly up: AuraVec3 };
  readonly spotAngle?: number;
  readonly groundColor?: readonly [number, number, number];
  readonly color?: readonly [number, number, number];
  readonly intensity?: number;
  readonly range?: number;
  readonly direction?: AuraVec3;
  readonly position?: AuraVec3;
}

/** The authored node behind a runtime handle (its live spec), or undefined while it is hidden. */
type LiveNodeReader = (handle: object) => object | undefined;
let nodeReader: LiveNodeReader | undefined;

/** Installed by the line compiler when it loads. */
export function setLiveNodeReader(next: LiveNodeReader): void {
  nodeReader = next;
}

export function liveNodeSpec(handle: object): object | undefined {
  return nodeReader?.(handle);
}

type LiveLightReader = (handle: object) => LiveLightState | undefined;
let lightReader: LiveLightReader | undefined;

/** Installed by the light compiler when it loads. */
export function setLiveLightReader(next: LiveLightReader): void {
  lightReader = next;
}

/** The light's last shown values, or undefined before its first frame or for a light with no runtime control. */
export function liveLightState(handle: object): LiveLightState | undefined {
  return lightReader?.(handle);
}

/** Renderer-owned helper positions, delivered with the matching worker frame. */
export interface WorkerHelperSample { readonly token: string; readonly positions: readonly AuraVec3[] }
const helperPositions = new WeakMap<object, Map<string, (positions: readonly AuraVec3[]) => void>>();
export function subscribeHelperPositions(registry: object, token: string, receive: (positions: readonly AuraVec3[]) => void): () => void {
  let listeners = helperPositions.get(registry);
  if (!listeners) helperPositions.set(registry, listeners = new Map());
  listeners.set(token, receive);
  return () => { listeners.delete(token); };
}
export function publishHelperPositions(registry: object, samples: readonly WorkerHelperSample[]): void {
  const listeners = helperPositions.get(registry);
  for (const sample of samples) listeners?.get(sample.token)?.(sample.positions);
}
