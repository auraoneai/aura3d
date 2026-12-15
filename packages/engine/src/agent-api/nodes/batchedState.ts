// L5 leaf split (cyclic-init guard) — same pattern as `environmentSourcesState.ts`.
//
// `BatchedMeshState` and its registry must stay OUT of `batched.ts`'s import
// subtree: `instances.ts` → `instancedMesh.ts` sit inside `builder.ts`'s own
// module-eval path (`builder → physics → primitives → instances`), so any
// eval-time dependency they take on `builder.ts` (e.g. `class X extends
// AuraNodeBuilder`) is a `Cannot access 'AuraNodeBuilder' before
// initialization` crash in the packed dist. This module imports only
// `@aura3d/rendering`, `./types.js` types and `../colorUtils.js` — all
// acyclic. The two pieces that need cyclic modules (geometry resolution via
// `compiler/primitives.ts`, node-instance seeding via `sceneMath.ts`) are
// injected by `batched.ts` at module eval; `instancedMesh.ts` registers its
// factory the same way.

import { BatchedGeometryPool, DrawDataTexture, Geometry, PackedLoopProducerState, computeMorphTargetWeightedBounds, registerPackedLoopProducerSnapshot } from "@aura3d/rendering";
import type { Bounds3, MorphTargetDelta, PackedGeometryEntry } from "@aura3d/rendering";
import type { AuraBatchedNode, AuraBuiltinPrimitive, AuraColor, AuraMaterialSpec, AuraPrimitiveNode, AuraPrimitiveParams } from "./types.js";
import type { AuraCustomGeometrySpec } from "../RootGeometry.js";

/**
 * A geometry for `batched.mesh().addGeometry` and `instances.mesh`: a rendering `Geometry`, a builtin primitive
 * name (its default shape), a builtin primitive with generator `params`, or a custom geometry spec.
 *
 * @example
 * ```ts
 * import { batched } from "@aura3d/engine";
 *
 * const mesh = batched.mesh({ maxInstances: 8 });
 * const cone = mesh.addGeometry("cone"); // unit cone: base diameter 1, height 1
 * const wideCone = mesh.addGeometry({ primitive: "cone", params: { radius: 1 } }); // the former double-width cone
 * mesh.addInstance(cone);
 * mesh.addInstance(wideCone);
 * ```
 */
export type AuraBatchedGeometryInput =
  | Geometry
  | AuraBuiltinPrimitive
  | AuraCustomGeometrySpec
  | { readonly primitive: AuraBuiltinPrimitive; readonly params?: AuraPrimitiveParams };

export type AuraBatchedMeshMode = "auto" | "multi-draw" | "loop" | "instanced";

/** Camera/view descriptor passed to `BatchedMeshState.orderedLiveSlots` and custom sort callbacks. */
export interface AuraBatchedSortCamera {
  readonly position?: readonly [number, number, number];
  /** Column-major 4x4 view matrix (world → view). */
  readonly viewMatrix?: ArrayLike<number>;
  /** Column-major 4x4 view-projection matrix (world → clip), used for per-object frustum culling. */
  readonly viewProjectionMatrix?: ArrayLike<number>;
  /** Optional parent node world matrix (column-major 4x4) composed before member local matrices. */
  readonly nodeWorldMatrix?: ArrayLike<number>;
  /** When `true`, default sort orders back-to-front (transparent); otherwise front-to-back (opaque). */
  readonly transparent?: boolean;
}

/** Sortable member record matching three.js `BatchedMesh.setCustomSort` entry shape. */
export interface AuraBatchedSortEntry {
  /** Public instance slot index returned by `addInstance`. */
  readonly id: number;
  /** Never-reused lifetime member identity. */
  readonly memberId: number;
  /** Registered geometry ID for this member. */
  readonly geometryId: number;
  /** View-space depth (positive = farther) or squared camera distance; writable by custom sorters. */
  z: number;
}

/** In-place member sorter matching three.js `BatchedMesh.setCustomSort(fn)`. */
export type AuraBatchedSortFunction = (
  list: AuraBatchedSortEntry[],
  camera: AuraBatchedSortCamera
) => void;

/** Input for `setMorphAt`: a weight array, a three.js-like `{ morphTargetInfluences }` object, or `null` to clear. */
export type AuraInstanceMorphInput =
  | readonly number[]
  | Float32Array
  | { readonly morphTargetInfluences?: readonly number[] | Float32Array | null }
  | null;

/** Output target for `getMorphAt`: a mutable array, a `Float32Array`, or a three.js-like `{ morphTargetInfluences }` object. */
export type AuraInstanceMorphOutput =
  | Float32Array
  | number[]
  | { morphTargetInfluences?: number[] };

/** One per-instance LOD level: geometry and maximum camera distance (inclusive). */
export interface AuraInstanceLodLevel {
  readonly geometry: AuraBatchedGeometryInput;
  readonly maxDistance: number;
}

/** Per-instance LOD configuration with optional hysteresis band (world units) to prevent popping. */
export interface AuraInstanceLodConfig {
  readonly levels: readonly AuraInstanceLodLevel[];
  readonly hysteresis?: number;
}

/** Resolved per-instance LOD level stored inside `BatchedMeshState`. */
export interface AuraResolvedInstanceLodLevel {
  readonly geometryId: number;
  readonly maxDistance: number;
}

/** 5.4: plain-data copy of a `BatchedMeshState` sent to a render worker (see `BatchedMeshState.toWorkerSnapshot`). */
export interface BatchedMeshStateSnapshot {
  readonly kind: "aura-worker-batched-state";
  readonly id: string;
  readonly capacity: number;
  readonly instanced: boolean;
  readonly mode: AuraBatchedMeshMode;
  readonly maxVertices?: number;
  readonly maxIndices?: number;
  /** Indexed by geometry id; `null` marks an id whose geometry was deleted. */
  readonly geometries: readonly (Exclude<AuraBatchedGeometryInput, Geometry> | null)[];
  /** Per geometry id, a counter that changes whenever that id is added, replaced or deleted. Absent in older snapshots. */
  readonly geometryRevisions?: readonly number[];
  readonly matrices: Float32Array;
  readonly colors: Float32Array;
  readonly geometryIds: Int32Array;
  readonly alive: Uint8Array;
  readonly visible: Uint8Array;
  readonly count: number;
  readonly sortObjects?: boolean;
  readonly perObjectFrustumCulled?: boolean;
  readonly morphInfluences?: readonly (Float32Array | null)[];
  readonly lodLevelIndices?: Int32Array;
  readonly lodHysteresis?: number;
  readonly lodLevels?: readonly AuraResolvedInstanceLodLevel[];
}

/**
 * Member identity has two layers (5.0 contract, BatchedMesh parity):
 * - A numeric target is the dense public instance index returned by
 *   `addInstance`. `deleteInstance` frees it and a later `addInstance` may
 *   return the same index for a new member.
 * - The lifetime ID carried by a query hit (`batchMemberId`) or captured loop
 *   member (`batchMemberLifetimeId`) is scoped to this batch state and is
 *   never reused, so a hit or reference object passed back to a mutation is
 *   rejected once the member it named has been deleted, even if its index
 *   was recycled. Object references also carry state identity, so they can be
 *   checked against a replacement state with the same batch ID.
 */
export interface AuraBatchedMemberReference {
  readonly batchId?: string;
  readonly batchMemberId?: string | number;
  /** Query-time slot, or the slot captured by a reference created from one. */
  readonly batchMemberSlot?: number;
  /** Compatibility alias for the member's lifetime identity. */
  readonly batchMemberLifetimeId?: number;
  /** Opaque state identity carried by query hits; identity does not survive serialization. */
  readonly batchStateToken?: object;
  /** Packed-loop members identify their captured lifetime by this owner-specific key. */
  readonly temporalObjectKey?: object;
}

export type AuraBatchedMemberTarget = string | number | AuraBatchedMemberReference;

export type BatchedLoopNodeMetadata = Pick<AuraBatchedNode, "renderOrder" | "frustumCulled" | "layers" | "userData"> & {
  readonly castShadow?: boolean;
};

/** CPU inputs captured for one logical member; this record does not authorize a packed draw. */
export interface BatchedLoopMemberSnapshot {
  readonly batchId: string;
  readonly stateVersion: number;
  readonly nodeId?: string;
  /** Public instance index returned by addInstance (reusable after deleteInstance). */
  readonly batchMemberId: number;
  /** Dense storage slot; equal to the public instance index. */
  readonly batchMemberSlot: number;
  /** Never-reused lifetime identity, matching the query hit `batchMemberId`. */
  readonly batchMemberLifetimeId: number;
  /** Stable for this mount and live slot lifetime; replaced on slot reuse. */
  readonly temporalObjectKey: object;
  readonly geometryId: number;
  /** Dense, frame-local order; distinct from the slot and lifetime ID. */
  readonly drawIndex: number;
  readonly sourceGeometry: Geometry;
  readonly sourceRange: { readonly start: number; readonly count: number };
  /** The authored range is kept separately from its effective clamped range. */
  readonly sourceDrawRange: { readonly start: number; readonly count: number } | undefined;
  readonly sourceBounds: Bounds3;
  readonly worldBounds: Bounds3;
  readonly localMatrix: readonly number[];
  readonly modelMatrix: readonly number[];
  readonly color: readonly [number, number, number, number];
  readonly castShadow: boolean;
  readonly renderOrder?: number;
  readonly frustumCulled?: boolean;
  readonly layerMask?: number;
  /** Retains the authored node's userData identity. */
  readonly userData?: Record<string, unknown>;
  readonly topology: Geometry["topology"];
  readonly streams: readonly { readonly slot: number; readonly buffer: Geometry["vertexBuffer"]; readonly revision: number }[];
  readonly indexBuffer: Geometry["indexBuffer"];
  readonly indexRevision?: number;
}

function copyLoopBounds(bounds: Bounds3): Bounds3 {
  return Object.freeze({
    min: Object.freeze([bounds.min[0], bounds.min[1], bounds.min[2]] as const),
    max: Object.freeze([bounds.max[0], bounds.max[1], bounds.max[2]] as const)
  });
}

function loopWorldBounds(bounds: Bounds3, model: ArrayLike<number>): Bounds3 {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let corner = 0; corner < 8; corner += 1) {
    const x = corner & 1 ? bounds.max[0] : bounds.min[0];
    const y = corner & 2 ? bounds.max[1] : bounds.min[1];
    const z = corner & 4 ? bounds.max[2] : bounds.min[2];
    for (let axis = 0; axis < 3; axis += 1) {
      const value = model[axis]! * x + model[axis + 4]! * y + model[axis + 8]! * z + model[axis + 12]!;
      min[axis] = Math.min(min[axis]!, value);
      max[axis] = Math.max(max[axis]!, value);
    }
  }
  return copyLoopBounds({ min: [min[0]!, min[1]!, min[2]!], max: [max[0]!, max[1]!, max[2]!] });
}

function multiplyMat4(left: ArrayLike<number>, right: ArrayLike<number>): Float32Array {
  const out = new Float32Array(16);
  for (let column = 0; column < 4; column += 1) {
    const c = column * 4;
    for (let row = 0; row < 4; row += 1) {
      out[c + row] = left[row]! * right[c]!
        + left[row + 4]! * right[c + 1]!
        + left[row + 8]! * right[c + 2]!
        + left[row + 12]! * right[c + 3]!;
    }
  }
  return out;
}

type FrustumPlane = readonly [number, number, number, number];

function extractFrustumPlanes(m: ArrayLike<number>): readonly FrustumPlane[] {
  return [
    [m[3]! + m[0]!, m[7]! + m[4]!, m[11]! + m[8]!, m[15]! + m[12]!], // left
    [m[3]! - m[0]!, m[7]! - m[4]!, m[11]! - m[8]!, m[15]! - m[12]!], // right
    [m[3]! + m[1]!, m[7]! + m[5]!, m[11]! + m[9]!, m[15]! + m[13]!], // bottom
    [m[3]! - m[1]!, m[7]! - m[5]!, m[11]! - m[9]!, m[15]! - m[13]!], // top
    [m[3]! + m[2]!, m[7]! + m[6]!, m[11]! + m[10]!, m[15]! + m[14]!], // near
    [m[3]! - m[2]!, m[7]! - m[6]!, m[11]! - m[10]!, m[15]! - m[14]!]  // far
  ];
}

/**
 * `boundsIntersectsFrustum(loopWorldBounds(bounds, model), planes)` without its per-call arrays and frozen bounds: the
 * same corner transform, the same min/max in doubles and the same plane test. `orderedLiveSlots` runs it for every live
 * member of every per-object-culled batch on every frame.
 */
function loopBoundsIntersectsFrustum(bounds: Bounds3, model: ArrayLike<number>, planes: readonly FrustumPlane[]): boolean {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let corner = 0; corner < 8; corner += 1) {
    const x = corner & 1 ? bounds.max[0] : bounds.min[0];
    const y = corner & 2 ? bounds.max[1] : bounds.min[1];
    const z = corner & 4 ? bounds.max[2] : bounds.min[2];
    const wx = model[0]! * x + model[4]! * y + model[8]! * z + model[12]!;
    const wy = model[1]! * x + model[5]! * y + model[9]! * z + model[13]!;
    const wz = model[2]! * x + model[6]! * y + model[10]! * z + model[14]!;
    minX = Math.min(minX, wx); maxX = Math.max(maxX, wx);
    minY = Math.min(minY, wy); maxY = Math.max(maxY, wy);
    minZ = Math.min(minZ, wz); maxZ = Math.max(maxZ, wz);
  }
  for (let i = 0; i < planes.length; i += 1) {
    const [a, b, c, d] = planes[i]!;
    if (a * (a >= 0 ? maxX : minX) + b * (b >= 0 ? maxY : minY) + c * (c >= 0 ? maxZ : minZ) + d < 0) return false;
  }
  return true;
}

/** `multiplyMat4(left, matrices[offset .. offset + 16])` written into `out` (the same float32 results, no allocation). */
function multiplyMat4AtInto(out: Float32Array, left: ArrayLike<number>, right: ArrayLike<number>, offset: number): Float32Array {
  for (let column = 0; column < 4; column += 1) {
    const c = offset + column * 4;
    for (let row = 0; row < 4; row += 1) {
      out[column * 4 + row] = left[row]! * right[c]!
        + left[row + 4]! * right[c + 1]!
        + left[row + 8]! * right[c + 2]!
        + left[row + 12]! * right[c + 3]!;
    }
  }
  return out;
}

function copyMat4AtInto(out: Float32Array, source: ArrayLike<number>, offset: number): Float32Array {
  for (let i = 0; i < 16; i += 1) out[i] = source[offset + i]!;
  return out;
}

const orderedSlotModelScratch = new Float32Array(16);

function boundsIntersectsFrustum(box: Bounds3, planes: readonly FrustumPlane[]): boolean {
  for (const [a, b, c, d] of planes) {
    const px = a >= 0 ? box.max[0] : box.min[0];
    const py = b >= 0 ? box.max[1] : box.min[1];
    const pz = c >= 0 ? box.max[2] : box.min[2];
    if (a * px + b * py + c * pz + d < 0) return false;
  }
  return true;
}

/** Convert packed flat `Geometry.morphTargets` channels into `MorphTargetDelta[]` for rendering/bounds. */
export function geometryMorphTargetsToDeltas(geometry: Geometry): readonly MorphTargetDelta[] {
  const targets = geometry.morphTargets;
  if (!targets || targets.length === 0) return [];
  const toVec3 = (flat: Float32Array | readonly number[] | undefined): readonly (readonly [number, number, number])[] | undefined => {
    if (!flat || flat.length === 0) return undefined;
    const out: [number, number, number][] = [];
    for (let i = 0; i + 2 < flat.length; i += 3) {
      out.push([flat[i]!, flat[i + 1]!, flat[i + 2]!]);
    }
    return out;
  };
  const toColor = (flat: Float32Array | readonly number[] | undefined): readonly (readonly [number, number, number] | readonly [number, number, number, number])[] | undefined => {
    if (!flat || flat.length === 0) return undefined;
    const vertexCount = geometry.vertexBuffer.vertexCount;
    const stride = vertexCount > 0 && flat.length === vertexCount * 4 ? 4 : 3;
    const out: ([number, number, number] | [number, number, number, number])[] = [];
    for (let i = 0; i + stride - 1 < flat.length; i += stride) {
      out.push(stride === 4
        ? [flat[i]!, flat[i + 1]!, flat[i + 2]!, flat[i + 3]!]
        : [flat[i]!, flat[i + 1]!, flat[i + 2]!]);
    }
    return out;
  };
  return targets.map((target) => ({
    ...(target.name !== undefined ? { name: target.name } : {}),
    positions: toVec3(target.positions),
    ...(target.normals ? { normals: toVec3(target.normals) } : {}),
    ...(target.tangents ? { tangents: toVec3(target.tangents) } : {}),
    ...(target.colors ? { colors: toColor(target.colors) } : {})
  }));
}

function loopSourceRange(geometry: Geometry, range: Geometry["drawRange"]): { readonly start: number; readonly count: number } {
  const available = geometry.indexBuffer?.count ?? geometry.vertexBuffer.vertexCount;
  if (range && (!Number.isSafeInteger(range.start) || range.start < 0 ||
      !(range.count === Infinity || (Number.isSafeInteger(range.count) && range.count >= 0)))) {
    throw new RangeError("BATCH_LOOP_DRAW_RANGE_INVALID: source drawRange must contain non-negative integer values.");
  }
  const start = Math.min(available, range?.start ?? 0);
  const end = Math.min(available, start + (range?.count ?? available));
  return Object.freeze({ start, count: end - start });
}

let nextBatchedId = 1;

// A registry ID can be rebound to a different state. Keep its issued ID
// ranges so a stale numeric ID cannot address a successor with the same ID.
const nextMemberIdByBatch = new Map<string, number>();

function reserveMemberIds(batchId: string, count: number): number {
  const start = nextMemberIdByBatch.get(batchId) ?? 0;
  const last = start + count - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(last)) {
    throw new RangeError("BATCH_MEMBER_ID_EXHAUSTED: no safe member identities remain.");
  }
  nextMemberIdByBatch.set(batchId, last + 1);
  return start;
}

/** Allocate a batch ID that has not already belonged to an authored or registered state. */
export function allocBatchedStateId(): string {
  let id: string;
  do {
    id = `batched-${nextBatchedId++}`;
  } while (nextMemberIdByBatch.has(id));
  return id;
}

const IDENTITY_MATRIX = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** Shared identity row — also used by the batched emit path for the node-model slot. */
export const batchedIdentityMatrix = IDENTITY_MATRIX;

/* ------------------------------------------------------------------ */
/* Injected cyclic dependencies                                        */
/* ------------------------------------------------------------------ */

/**
 * `Geometry` inputs pass through untouched; builtin-primitive names and
 * `AuraCustomGeometrySpec`s need `createProductionPrimitiveGeometry` from
 * `compiler/primitives.ts`, which sits inside the import cycle this leaf
 * exists to break — so the resolver is registered by `batched.ts` (and
 * `instancedMesh.ts`) at module eval instead of imported here.
 */
export type BatchedGeometryResolver = (input: AuraBatchedGeometryInput) => Geometry;

let batchedGeometryResolver: BatchedGeometryResolver | undefined;

export function registerBatchedGeometryResolver(fn: BatchedGeometryResolver): void {
  batchedGeometryResolver = fn;
}

function resolveBatchedGeometry(input: AuraBatchedGeometryInput): Geometry {
  if (input instanceof Geometry) return input;
  if (batchedGeometryResolver === undefined) {
    throw new Error("aura3d: batched geometry resolver not registered — import the engine entry before building batched/instanced nodes.");
  }
  return batchedGeometryResolver(input);
}

/**
 * Seeding `node.instances` into a materialized state needs `createModelMatrix`
 * (`sceneMath.ts` → `nodes/scene` → builder subtree — cyclic). `batched.ts`
 * registers the real seeder; authored nodes with no `instances` never need it.
 */
export type BatchedNodeSeeder = (node: AuraBatchedNode, state: BatchedMeshState) => void;

let batchedNodeSeeder: BatchedNodeSeeder | undefined;

export function registerBatchedNodeSeeder(fn: BatchedNodeSeeder): void {
  batchedNodeSeeder = fn;
}

/**
 * `setColorAt` accepts authored `AuraColor`s — `colorToRgba` lives in
 * `colorUtils.ts`, which reaches `GameRuntime`/compiler modules (cyclic).
 * Same injection pattern as the geometry resolver above.
 */
export type BatchedColorConverter = (color: AuraColor) => readonly [number, number, number, number];

let batchedColorConverter: BatchedColorConverter | undefined;

export function registerBatchedColorConverter(fn: BatchedColorConverter): void {
  batchedColorConverter = fn;
}

/**
 * `instances.mesh` delegates to `instancedMesh()` without `instances.ts`
 * statically importing `instancedMesh.ts` (that edge is what closed the
 * builder→physics→primitives→instances→instancedMesh→builder cycle).
 */
export type InstancedMeshFactory = (
  geometry: AuraBatchedGeometryInput,
  material: AuraMaterialSpec | undefined,
  count: number,
  options?: import("./instanceAttributes.js").AuraInstanceAttributeOptions
) => import("./instancedMesh.js").AuraInstancedMeshHandle;

let instancedMeshFactoryImpl: InstancedMeshFactory | undefined;

export function registerInstancedMeshFactory(fn: InstancedMeshFactory): void {
  instancedMeshFactoryImpl = fn;
}

export function instancedMeshFactory(): InstancedMeshFactory {
  if (instancedMeshFactoryImpl === undefined) {
    throw new Error("aura3d: instances.mesh unavailable — the instancedMesh module was not loaded; import the engine entry.");
  }
  return instancedMeshFactoryImpl;
}

/* ------------------------------------------------------------------ */
/* Dense instance state                                                */
/* ------------------------------------------------------------------ */

/**
 * The live record behind a `batched.mesh`/`instances.mesh` handle. Retained
 * per `AuraBatchedNode.batchedId` so builder clones (which spread-copy the
 * node) keep pointing at the same store.
 */
export class BatchedMeshState {
  readonly id: string;
  /** Distinguishes replacement states that happen to share the same registry ID. */
  readonly memberReferenceToken: object = Object.freeze({});
  readonly capacity: number;
  /** `instanced` (instances.mesh): all `capacity` slots live at creation; `count` is a draw bound. */
  readonly instanced: boolean;
  readonly mode: AuraBatchedMeshMode;
  readonly maxVertices?: number;
  readonly maxIndices?: number;
  instanceAttributes?: readonly import("./instanceAttributes.js").InstanceField[];
  /** Flat mat4s, column-major — exactly the `InstanceBufferLike.setMatrices` layout. */
  readonly matrices: Float32Array;
  /** Flat rgba quads — exactly the `InstanceBufferLike.setColors` layout. */
  readonly colors: Float32Array;
  private readonly geometryIds: Int32Array;
  private readonly alive: Uint8Array;
  private readonly visible: Uint8Array;
  private readonly slotLifetimes: Array<object | undefined>;
  // A state's first lifetime IDs occupy a reserved range; the first state
  // for an ID remains compatible with its initial slot numbers.
  private readonly slotEverAllocated: Uint8Array;
  private readonly queryMemberIds: Array<number | undefined>;
  private readonly queryMemberSlots = new Map<number, number>();
  private readonly loopMemberIds = new WeakMap<object, number>();
  private readonly morphInfluences: Array<Float32Array | undefined>;
  private readonly lodLevelIndices: Int32Array;
  private readonly baseGeometryIds: Int32Array;
  private lodTable: AuraResolvedInstanceLodLevel[] = [];
  private lodHysteresisValue = 0;
  private readonly firstQueryMemberId: number;
  private readonly defaultLoopOwner = {};
  private readonly loopProducer: PackedLoopProducerState;
  private readonly geometryInputs: (AuraBatchedGeometryInput | undefined)[] = [];
  /**
   * Resolved geometries, indexed by geometry id (parallel to `geometryInputs`). An id whose geometry was
   * deleted holds `undefined` until `addGeometry` reuses it. This is the working storage; read it through
   * `geometryAt` so a deleted id is typed as possibly missing.
   */
  private readonly geometrySlots: (Geometry | undefined)[] = [];
  /**
   * The same array as in 5.7, indexed by geometry id, with its 5.7 declared type `Geometry[]` so the published
   * declaration does not change. It is only ever sparse after `deleteGeometry` (new in 5.8): the entry of a deleted
   * id is `undefined` at run time, so code that deletes geometries should use `geometryAt`.
   */
  readonly geometries: Geometry[] = this.geometrySlots as Geometry[];
  /** The geometry registered under `geometryId`, or `undefined` when the id is out of range or was deleted. */
  geometryAt(geometryId: number): Geometry | undefined { return this.geometrySlots[geometryId]; }
  /** Per geometry id: bumped whenever the id is added, replaced or deleted. */
  private readonly geometryRevisions: number[] = [];
  private liveCount = 0;
  /** Instanced-mesh draw bound (three.js `InstancedMesh.count`); ignored for batched. */
  private instancedCount: number;
  /** Bumped by every write, including asynchronous material changes. */
  get version(): number { return this.loopProducer.version; }
  set version(version: number) { this.loopProducer.setVersion(version); }
  private structureVersion = 0;
  private pool: BatchedGeometryPool | null = null;
  private pooledStructure = -1;
  private pooledGeometry: Geometry | null = null;
  private drawData: DrawDataTexture | null = null;
  private boundsCache: { box: Bounds3; sources: ReadonlyMap<Geometry, Bounds3> } | null = null;
  private materialCache = new WeakMap<object, unknown>();
  private isDisposed = false;
  /** Whether live members are sorted before submission (three.js `BatchedMesh.sortObjects`). */
  sortObjects = true;
  /** Whether each member is frustum-culled individually (three.js `BatchedMesh.perObjectFrustumCulled`). */
  perObjectFrustumCulled = true;
  private customSortFn: AuraBatchedSortFunction | null = null;
  /** Textured-material upgrade owned by this state (see batched.ts `batchedTexturedMaterial`). */
  textureUpgrade: unknown = undefined;
  private readonly disposers: Array<() => void> = [];

  constructor(options: {
    readonly id: string;
    readonly capacity: number;
    readonly instanced?: boolean;
    readonly mode?: AuraBatchedMeshMode;
    readonly maxVertices?: number;
    readonly maxIndices?: number;
    readonly sortObjects?: boolean;
    readonly perObjectFrustumCulled?: boolean;
  }) {
    if (!Number.isInteger(options.capacity) || options.capacity <= 0) {
      throw new RangeError(`batched capacity must be a positive integer, got ${options.capacity}.`);
    }
    this.id = options.id;
    this.capacity = options.capacity;
    this.instanced = options.instanced ?? false;
    this.mode = options.mode ?? "auto";
    this.maxVertices = options.maxVertices;
    this.maxIndices = options.maxIndices;
    this.sortObjects = options.sortObjects ?? true;
    this.perObjectFrustumCulled = options.perObjectFrustumCulled ?? true;
    this.loopProducer = new PackedLoopProducerState(this.id, options.capacity, this.geometrySlots as Geometry[], options.capacity);
    this.matrices = this.loopProducer.matrices;
    this.colors = this.loopProducer.colors;
    this.geometryIds = this.loopProducer.geometryIds;
    this.alive = this.loopProducer.alive;
    this.visible = this.loopProducer.visible;
    this.slotLifetimes = this.loopProducer.slotLifetimes;
    this.slotEverAllocated = new Uint8Array(options.capacity);
    this.queryMemberIds = new Array(options.capacity);
    this.morphInfluences = new Array(options.capacity);
    this.lodLevelIndices = new Int32Array(options.capacity);
    this.baseGeometryIds = new Int32Array(options.capacity);
    this.firstQueryMemberId = reserveMemberIds(this.id, options.capacity);
    this.instancedCount = this.instanced ? options.capacity : 0;
    for (let i = 0; i < options.capacity; i += 1) {
      this.matrices.set(IDENTITY_MATRIX, i * 16);
      this.colors.set([1, 1, 1, 1], i * 4);
      if (this.instanced) {
        this.alive[i] = 1;
        this.visible[i] = 1;
        this.slotLifetimes[i] = Object.freeze({});
        this.allocateQueryMemberId(i);
      }
    }
    if (this.instanced) this.liveCount = options.capacity;
  }

  /**
   * 5.4 worker transfer: a plain-data copy of this state (geometry inputs, slot liveness, matrices, colours, visibility),
   * so a render worker can rebuild the same instances. `undefined` when a geometry input is a live `Geometry` (GPU-side
   * buffers do not cross realms) or the state is disposed.
   */
  toWorkerSnapshot(): BatchedMeshStateSnapshot | undefined {
    if (this.isDisposed || this.geometryInputs.some((input) => input instanceof Geometry)) return undefined;
    return {
      kind: "aura-worker-batched-state", id: this.id, capacity: this.capacity, instanced: this.instanced, mode: this.mode,
      ...(this.maxVertices !== undefined ? { maxVertices: this.maxVertices } : {}),
      ...(this.maxIndices !== undefined ? { maxIndices: this.maxIndices } : {}),
      geometries: this.geometryInputs.map((input) => (input === undefined ? null : typeof input === "string" ? input : structuredClone(input))) as (Exclude<AuraBatchedGeometryInput, Geometry> | null)[],
      geometryRevisions: this.geometryRevisions.slice(),
      matrices: this.matrices.slice(), colors: this.colors.slice(), geometryIds: this.geometryIds.slice(),
      alive: this.alive.slice(), visible: this.visible.slice(), count: this.count,
      sortObjects: this.sortObjects, perObjectFrustumCulled: this.perObjectFrustumCulled,
      ...(this.hasAnyMorphInfluences() ? { morphInfluences: this.morphInfluences.map((w) => (w ? w.slice() : null)) } : {}),
      ...(this.lodTable.length > 0 ? {
        lodLevels: this.lodTable.map((level) => ({ ...level })),
        lodLevelIndices: this.lodLevelIndices.slice(),
        lodHysteresis: this.lodHysteresisValue
      } : {})
    };
  }

  /** Rebuilds a state from {@link toWorkerSnapshot} (same id, slots, matrices, colours and visibility). */
  static fromWorkerSnapshot(snapshot: BatchedMeshStateSnapshot): BatchedMeshState {
    const state = new BatchedMeshState({
      id: snapshot.id, capacity: snapshot.capacity, instanced: snapshot.instanced, mode: snapshot.mode,
      ...(snapshot.maxVertices !== undefined ? { maxVertices: snapshot.maxVertices } : {}),
      ...(snapshot.maxIndices !== undefined ? { maxIndices: snapshot.maxIndices } : {}),
      ...(snapshot.sortObjects !== undefined ? { sortObjects: snapshot.sortObjects } : {}),
      ...(snapshot.perObjectFrustumCulled !== undefined ? { perObjectFrustumCulled: snapshot.perObjectFrustumCulled } : {})
    });
    try {
      snapshot.geometries.forEach((input, index) => state.restoreGeometry(index, input, snapshot.geometryRevisions?.[index]));
      if (!snapshot.instanced) {
        // Slots are allocated lowest-free first: fill up to the last live slot, then free the gaps.
        let last = -1;
        for (let slot = 0; slot < snapshot.capacity; slot += 1) if (snapshot.alive[slot] === 1) last = slot;
        // A gap is filled with any registered geometry, then freed again.
        const filler = state.geometrySlots.findIndex((geometry) => geometry !== undefined);
        for (let slot = 0; slot <= last; slot += 1) state.addInstance(snapshot.alive[slot] === 1 ? snapshot.geometryIds[slot]! : filler);
        for (let slot = 0; slot <= last; slot += 1) if (snapshot.alive[slot] !== 1) state.deleteInstance(slot);
      } else {
        state.setCount(snapshot.count);
      }
      state.matrices.set(snapshot.matrices.subarray(0, state.matrices.length));
      state.colors.set(snapshot.colors.subarray(0, state.colors.length));
      if (snapshot.lodLevels?.length) {
        state.lodTable = snapshot.lodLevels.map((level) => ({ ...level }));
        state.lodHysteresisValue = snapshot.lodHysteresis ?? 0;
        if (snapshot.lodLevelIndices) {
          state.lodLevelIndices.set(snapshot.lodLevelIndices.subarray(0, state.capacity));
        }
        for (let slot = 0; slot < snapshot.capacity; slot += 1) {
          if (state.alive[slot] === 1) state.geometryIds[slot] = snapshot.geometryIds[slot] ?? 0;
        }
      }
      if (snapshot.morphInfluences) {
        for (let slot = 0; slot < Math.min(snapshot.capacity, snapshot.morphInfluences.length); slot += 1) {
          const weights = snapshot.morphInfluences[slot];
          if (weights && state.alive[slot] === 1) state.morphInfluences[slot] = weights.slice();
        }
      }
      for (let slot = 0; slot < snapshot.capacity; slot += 1) {
        if (state.alive[slot] === 1 && snapshot.visible[slot] !== 1) state.setVisibleAt(slot, false);
      }
      state.version += 1;
      state.boundsCache = null;
    } catch (error) {
      state.dispose();
      throw error;
    }
    return state;
  }

  /**
   * 5.4 worker sync: applies a host state copy in place (new geometries, slot liveness, geometry ids, matrices, colours,
   * visibility, instanced count), so a render worker follows host-side `setMatrixAt` / `addInstance` / `setCount` writes.
   */
  syncFromWorkerSnapshot(snapshot: BatchedMeshStateSnapshot): void {
    this.assertLive();
    const revisions = snapshot.geometryRevisions;
    if (snapshot.capacity !== this.capacity || snapshot.instanced !== this.instanced
      || (revisions === undefined && snapshot.geometries.length < this.geometryInputs.length)) {
      throw new RangeError(`batched state "${this.id}" changed shape; it cannot be synchronized in place.`);
    }
    if (revisions === undefined) {
      // A snapshot without revisions can only have grown.
      for (let index = this.geometryInputs.length; index < snapshot.geometries.length; index += 1) this.restoreGeometry(index, snapshot.geometries[index]!, undefined);
    } else {
      // Follow host-side addGeometry, setGeometryAt, deleteGeometry and optimize: an id whose revision differs is rebuilt.
      const length = Math.max(this.geometryInputs.length, snapshot.geometries.length);
      for (let index = 0; index < length; index += 1) {
        if (index >= snapshot.geometries.length) this.restoreGeometry(index, null, undefined);
        else if (revisions[index] !== this.geometryRevisions[index]) this.restoreGeometry(index, snapshot.geometries[index]!, revisions[index]);
      }
      this.geometrySlots.length = snapshot.geometries.length;
      this.geometryInputs.length = snapshot.geometries.length;
      this.geometryRevisions.length = snapshot.geometries.length;
    }
    if (!this.instanced) {
      for (let slot = 0; slot < this.capacity; slot += 1) {
        const live = snapshot.alive[slot] === 1;
        if (live && this.alive[slot] !== 1) {
          this.allocateQueryMemberId(slot);
          this.alive[slot] = 1;
          this.slotLifetimes[slot] = Object.freeze({});
          this.liveCount += 1;
        } else if (!live && this.alive[slot] === 1) {
          this.deleteInstance(slot);
        }
        if (live) this.geometryIds[slot] = snapshot.geometryIds[slot]!;
      }
    } else if (snapshot.count !== this.instancedCount) {
      this.setCount(snapshot.count);
    }
    this.matrices.set(snapshot.matrices.subarray(0, this.matrices.length));
    this.colors.set(snapshot.colors.subarray(0, this.colors.length));
    this.visible.set(snapshot.visible.subarray(0, this.visible.length));
    this.version += 1;
    this.boundsCache = null;
  }

  /** Slot count the node draws: `liveCount` for batched, `instancedCount` for instances.mesh. */
  get count(): number {
    return this.instanced ? this.instancedCount : this.liveCount;
  }

  get poolRevision(): number {
    return this.structureVersion;
  }

  get disposed(): boolean {
    return this.isDisposed;
  }

  isAlive(index: number): boolean {
    return this.alive[index] === 1;
  }

  isVisible(index: number): boolean {
    return this.alive[index] === 1 && this.visible[index] === 1;
  }

  geometryIdAt(index: number): number {
    return this.geometryIds[index] ?? -1;
  }

  /** Identity of the current member lifetime, independent of packed draw order. */
  queryMemberIdAt(index: number): number | undefined {
    return this.alive[index] === 1 ? this.queryMemberIds[index] : undefined;
  }

  /** Capture a live slot as a state- and lifetime-bound mutation target. */
  getMemberReferenceAt(index: number): {
    readonly batchId: string;
    readonly batchMemberId: number;
    readonly batchStateToken: object;
    readonly batchMemberSlot: number;
  } | undefined {
    if (this.instanced || this.slotLifetimes[index] === undefined) return undefined;
    const batchMemberId = this.queryMemberIdAt(index);
    return batchMemberId === undefined ? undefined : Object.freeze({
      batchId: this.id,
      batchMemberId,
      batchStateToken: this.memberReferenceToken,
      batchMemberSlot: index
    });
  }

  /** Resolve a query lifetime ID to its currently live slot, including hidden members. */
  getSlotForMemberId(memberId: string | number | undefined): number | undefined {
    if (this.isDisposed || typeof memberId !== "number") return undefined;
    const slot = this.queryMemberSlots.get(memberId);
    return slot !== undefined && this.alive[slot] === 1 && this.queryMemberIds[slot] === memberId ? slot : undefined;
  }

  /** Recover the captured query identity from packed-loop temporal metadata. */
  getMemberIdForLoopKey(key: object | undefined): number | undefined {
    return key === undefined ? undefined : this.loopMemberIds.get(key);
  }

  private allocateQueryMemberId(index: number): void {
    let memberId: number;
    if (this.slotEverAllocated[index] === 0) {
      this.slotEverAllocated[index] = 1;
      memberId = this.firstQueryMemberId + index;
    } else {
      memberId = reserveMemberIds(this.id, 1);
    }
    this.queryMemberIds[index] = memberId;
    this.queryMemberSlots.set(memberId, index);
  }

  private releaseQueryMemberId(index: number): void {
    const memberId = this.queryMemberIds[index];
    if (memberId !== undefined) this.queryMemberSlots.delete(memberId);
    this.queryMemberIds[index] = undefined;
  }

  /** Active custom sort callback, or `null` when using the default depth sort. */
  get customSort(): AuraBatchedSortFunction | null {
    return this.customSortFn;
  }

  /** Set or clear a custom in-place member sort function (three.js `BatchedMesh.setCustomSort`). */
  setCustomSort(fn: AuraBatchedSortFunction | null): this {
    this.assertLive();
    if (fn !== null && typeof fn !== "function") {
      throw new TypeError("BatchedMesh customSort must be a function or null.");
    }
    this.customSortFn = fn;
    this.version += 1;
    return this;
  }

  /** Live, visible slot indices in submission order (draw rows in packed mode). */
  liveSlots(): number[] {
    const limit = this.instanced ? this.instancedCount : this.capacity;
    const out: number[] = [];
    for (let i = 0; i < limit; i += 1) {
      if (this.alive[i] === 1 && this.visible[i] === 1) out.push(i);
    }
    return out;
  }

  /**
   * Live, visible slot indices after optional per-object frustum culling and
   * sorting (`sortObjects` / `customSort` / default depth order).
   */
  orderedLiveSlots(camera?: AuraBatchedSortCamera): number[] {
    const rawSlots = this.liveSlots();
    if (rawSlots.length <= 1 && !(this.perObjectFrustumCulled && camera?.viewProjectionMatrix)) {
      return rawSlots;
    }
    const vp = this.perObjectFrustumCulled && camera?.viewProjectionMatrix && camera.viewProjectionMatrix.length >= 16
      ? extractFrustumPlanes(camera.viewProjectionMatrix)
      : undefined;
    const nodeWorld = camera?.nodeWorldMatrix && camera.nodeWorldMatrix.length >= 16 ? camera.nodeWorldMatrix : undefined;
    const view = camera?.viewMatrix && camera.viewMatrix.length >= 16 ? camera.viewMatrix : undefined;
    const camPos = camera?.position;
    const entries: Array<AuraBatchedSortEntry & { readonly order: number }> = [];
    for (let index = 0; index < rawSlots.length; index += 1) {
      const slot = rawSlots[index]!;
      const geometryId = this.geometryIdAt(slot);
      const geometry = this.geometrySlots[geometryId];
      const offset = slot * 16;
      // The member's model matrix in a reused scratch (the node world times the local matrix, or the local matrix).
      const composed = nodeWorld
        ? multiplyMat4AtInto(orderedSlotModelScratch, nodeWorld, this.matrices, offset)
        : copyMat4AtInto(orderedSlotModelScratch, this.matrices, offset);
      const weights = this.morphInfluences[slot];
      const bounds = geometry && weights && geometry.morphTargets?.length
        ? computeMorphTargetWeightedBounds(geometry, geometryMorphTargetsToDeltas(geometry), Array.from(weights))
        : geometry?.bounds;
      if (vp && bounds && !loopBoundsIntersectsFrustum(bounds, composed, vp)) continue;
      const cx = bounds ? (bounds.min[0] + bounds.max[0]) * 0.5 : 0;
      const cy = bounds ? (bounds.min[1] + bounds.max[1]) * 0.5 : 0;
      const cz = bounds ? (bounds.min[2] + bounds.max[2]) * 0.5 : 0;
      const wx = composed[0]! * cx + composed[4]! * cy + composed[8]! * cz + composed[12]!;
      const wy = composed[1]! * cx + composed[5]! * cy + composed[9]! * cz + composed[13]!;
      const wz = composed[2]! * cx + composed[6]! * cy + composed[10]! * cz + composed[14]!;
      let z = index;
      if (view) {
        // Positive depth = farther along the camera's -Z view axis.
        z = -(view[2]! * wx + view[6]! * wy + view[10]! * wz + view[14]!);
      } else if (camPos) {
        const dx = wx - camPos[0];
        const dy = wy - camPos[1];
        const dz = wz - camPos[2];
        z = dx * dx + dy * dy + dz * dz;
      }
      entries.push({
        id: slot,
        memberId: this.queryMemberIdAt(slot) ?? slot,
        geometryId,
        z,
        order: index
      });
    }
    if (!this.sortObjects || entries.length <= 1) {
      return entries.map((entry) => entry.id);
    }
    if (this.customSortFn !== null) {
      const allowed = new Set(entries.map((entry) => entry.id));
      const mutableList: AuraBatchedSortEntry[] = entries.map(({ id, memberId, geometryId, z }) => ({ id, memberId, geometryId, z }));
      this.customSortFn(mutableList, camera ?? {});
      const out: number[] = [];
      const seen = new Set<number>();
      for (const entry of mutableList) {
        if (!entry || !allowed.has(entry.id) || seen.has(entry.id)) continue;
        seen.add(entry.id);
        out.push(entry.id);
      }
      return out;
    }
    if (!view && !camPos) {
      return entries.map((entry) => entry.id);
    }
    const transparent = camera?.transparent === true;
    entries.sort((left, right) => {
      const delta = transparent ? right.z - left.z : left.z - right.z;
      if (delta !== 0 && Number.isFinite(delta)) return delta;
      return left.order - right.order;
    });
    return entries.map((entry) => entry.id);
  }

  /**
   * Capture the logical inputs of a future synchronous loop before sorting,
   * callbacks or pool selection. Geometries remain borrowed and mutable;
   * consumers must check the recorded buffers, revisions, range and bounds
   * and retain the chosen packed generation before using a packed slice. The
   * state version is only an invalidation hint: the dense arrays are writable,
   * so consumers also need to compare the captured member values.
   */
  captureLoopMembers(nodeWorld: ArrayLike<number>, nodeId?: string, node?: BatchedLoopNodeMetadata, mountOwner: object = this.defaultLoopOwner,
    readLiveNodeWorld?: () => ArrayLike<number> | undefined, sortCamera?: AuraBatchedSortCamera): readonly BatchedLoopMemberSnapshot[] {
    if (nodeWorld.length < 16) throw new RangeError("A batched loop node matrix requires 16 values.");
    const nodeMatrix = Array.from({ length: 16 }, (_, index) => nodeWorld[index]!);
    if (!nodeMatrix.every(Number.isFinite)) throw new RangeError("BATCH_LOOP_TRANSFORM_NONFINITE: node matrix must be finite.");
    const effectiveFrustumCulled = node?.frustumCulled ?? (this.perObjectFrustumCulled ? undefined : false);
    const nodeMetadata = {
      castShadow: node?.castShadow ?? true,
      ...(node?.renderOrder === undefined ? {} : { renderOrder: node.renderOrder }),
      ...(effectiveFrustumCulled === undefined ? {} : { frustumCulled: effectiveFrustumCulled }),
      ...(node?.layers === undefined ? {} : { layerMask: node.layers }),
      ...(node?.userData === undefined ? {} : { userData: node.userData })
    };
    const stateVersion = this.version;
    const rawSlots = this.liveSlots();
    const rawDrawIndexBySlot = new Map<number, number>();
    rawSlots.forEach((slot, idx) => rawDrawIndexBySlot.set(slot, idx));
    const effectiveSortCamera = sortCamera ? { ...sortCamera, nodeWorldMatrix: nodeMatrix } : (this.sortObjects && this.customSortFn ? { nodeWorldMatrix: nodeMatrix } : undefined);
    const orderedSlots = effectiveSortCamera ? this.orderedLiveSlots(effectiveSortCamera) : rawSlots;
    const members: BatchedLoopMemberSnapshot[] = [];
    for (const slot of orderedSlots) {
      const geometryId = this.geometryIdAt(slot);
      const geometry = this.geometrySlots[geometryId];
      if (!geometry) continue;
      const lifetime = this.slotLifetimes[slot];
      const batchMemberLifetimeId = this.queryMemberIdAt(slot);
      if (!lifetime || batchMemberLifetimeId === undefined) throw new Error("BATCH_LOOP_STATE_CHANGED: live member has no lifetime identity.");
      const temporalObjectKey = this.loopProducer.temporalKey(slot, mountOwner);
      const model = new Float32Array(16);
      const offset = slot * 16;
      const localMatrix = Object.freeze(Array.from(this.matrices.subarray(offset, offset + 16)));
      if (!localMatrix.every(Number.isFinite)) throw new RangeError("BATCH_LOOP_TRANSFORM_NONFINITE: member matrix must be finite.");
      for (let column = 0; column < 4; column += 1) {
        for (let row = 0; row < 4; row += 1) {
          model[column * 4 + row] = nodeMatrix[row]! * localMatrix[column * 4]!
            + nodeMatrix[row + 4]! * localMatrix[column * 4 + 1]!
            + nodeMatrix[row + 8]! * localMatrix[column * 4 + 2]!
            + nodeMatrix[row + 12]! * localMatrix[column * 4 + 3]!;
        }
      }
      const modelMatrix = Object.freeze(Array.from(model));
      if (!modelMatrix.every(Number.isFinite)) throw new RangeError("BATCH_LOOP_TRANSFORM_NONFINITE: composed member matrix must be finite in float32.");
      const sourceBounds = copyLoopBounds(geometry.bounds);
      const authoredRange = geometry.drawRange;
      const sourceDrawRange = authoredRange === undefined ? undefined : Object.freeze({ start: authoredRange.start, count: authoredRange.count });
      const sourceRange = loopSourceRange(geometry, sourceDrawRange);
      if (![...sourceBounds.min, ...sourceBounds.max].every(Number.isFinite)) throw new RangeError("BATCH_LOOP_BOUNDS_NONFINITE: source bounds must be finite.");
      const colorOffset = slot * 4;
      const color = Object.freeze([this.colors[colorOffset]!, this.colors[colorOffset + 1]!, this.colors[colorOffset + 2]!, this.colors[colorOffset + 3]!] as const);
      if (!color.every(Number.isFinite)) throw new RangeError("BATCH_LOOP_COLOR_NONFINITE: member color must be finite.");
      const streams = Object.freeze(geometry.vertexBuffer.format.streams.map(({ slot: streamSlot }) => {
        const buffer = geometry.getVertexBuffer(streamSlot);
        return Object.freeze({ slot: streamSlot, buffer, revision: buffer.revision });
      }));
      const indexBuffer = geometry.indexBuffer;
      const worldBounds = loopWorldBounds(sourceBounds, modelMatrix);
      if (![...worldBounds.min, ...worldBounds.max].every(Number.isFinite)) throw new RangeError("BATCH_LOOP_BOUNDS_NONFINITE: world bounds must be finite.");
      members.push(Object.freeze({
        batchId: this.id,
        stateVersion,
        ...(nodeId === undefined ? {} : { nodeId }),
        batchMemberId: slot,
        batchMemberSlot: slot,
        batchMemberLifetimeId,
        temporalObjectKey,
        geometryId,
        drawIndex: rawDrawIndexBySlot.get(slot) ?? members.length,
        sourceGeometry: geometry,
        sourceRange,
        sourceDrawRange,
        sourceBounds,
        worldBounds,
        localMatrix,
        modelMatrix,
        color,
        ...nodeMetadata,
        topology: geometry.topology,
        streams,
        indexBuffer,
        ...(indexBuffer ? { indexRevision: indexBuffer.revision } : {})
      }));
    }
    const stateChanged = (): boolean => {
      const expectedSlots = orderedSlots.filter((slot) => this.alive[slot] === 1 && this.visible[slot] === 1 && this.geometrySlots[this.geometryIdAt(slot)] !== undefined);
      const currentLive = this.liveSlots().filter((slot) => this.geometrySlots[this.geometryIdAt(slot)] !== undefined);
      return this.version !== stateVersion || expectedSlots.length !== members.length || (!effectiveSortCamera && currentLive.length !== members.length) || members.some((member, index) => {
        const slot = member.batchMemberSlot;
        return expectedSlots[index] !== slot || this.geometryIdAt(slot) !== member.geometryId || this.geometrySlots[member.geometryId] !== member.sourceGeometry
          || this.queryMemberIdAt(slot) !== member.batchMemberLifetimeId || this.slotLifetimes[slot] === undefined
          || this.loopProducer.temporalKey(slot, mountOwner) !== member.temporalObjectKey
          || member.localMatrix.some((value, element) => !Object.is(value, this.matrices[slot * 16 + element]))
          || member.color.some((value, element) => !Object.is(value, this.colors[slot * 4 + element]));
      });
    };
    if (stateChanged()) throw new Error("BATCH_LOOP_STATE_CHANGED: batch state changed during member capture.");
    for (const member of members) {
      const geometry = member.sourceGeometry;
      const sourceStreams = [...geometry.vertexBuffer.format.streams];
      const buffers = sourceStreams.map((stream) => geometry.getVertexBuffer(stream.slot));
      const currentDrawRange = geometry.drawRange;
      const range = loopSourceRange(geometry, currentDrawRange);
      if (geometry.topology !== member.topology || geometry.indexBuffer !== member.indexBuffer
        || geometry.indexBuffer?.revision !== member.indexRevision || range.start !== member.sourceRange.start || range.count !== member.sourceRange.count
        || (currentDrawRange === undefined) !== (member.sourceDrawRange === undefined)
        || (currentDrawRange !== undefined && member.sourceDrawRange !== undefined &&
          (!Object.is(currentDrawRange.start, member.sourceDrawRange.start) || !Object.is(currentDrawRange.count, member.sourceDrawRange.count)))
        || geometry.bounds.min.some((value, axis) => !Object.is(value, member.sourceBounds.min[axis]))
        || geometry.bounds.max.some((value, axis) => !Object.is(value, member.sourceBounds.max[axis]))
        || sourceStreams.length !== member.streams.length || geometry.vertexBuffer.format.streams.length !== member.streams.length || sourceStreams.some((stream, index) => {
          const captured = member.streams[index];
          const buffer = buffers[index];
          return !captured || stream.slot !== captured.slot || geometry.vertexBuffer.format.streams[index]?.slot !== captured.slot
            || buffer !== captured.buffer || buffer.revision !== captured.revision;
        })) throw new Error("BATCH_LOOP_SOURCE_CHANGED: source geometry changed during member capture.");
    }
    if (stateChanged()) throw new Error("BATCH_LOOP_STATE_CHANGED: batch state changed during member capture.");
    for (const member of members) {
      registerPackedLoopProducerSnapshot(this.loopProducer, member, mountOwner, nodeWorld, nodeMatrix, readLiveNodeWorld);
      this.loopMemberIds.set(member.temporalObjectKey, member.batchMemberLifetimeId);
    }
    return Object.freeze(members);
  }

  /* ---- geometry pool ---- */

  /** Number of registered geometries (deleted ids are not counted). */
  get geometryCount(): number {
    let count = 0;
    for (const geometry of this.geometrySlots) if (geometry !== undefined) count += 1;
    return count;
  }

  /** The registered geometry with the lowest id, or `undefined` when there is none. */
  get firstGeometry(): Geometry | undefined {
    return this.geometrySlots.find((geometry) => geometry !== undefined);
  }

  /** Vertex and index totals over the registered geometries, optionally leaving one id out. */
  private geometryTotals(except = -1): { geometries: number; vertices: number; indices: number } {
    let geometries = 0, vertices = 0, indices = 0;
    this.geometrySlots.forEach((geometry, id) => {
      if (geometry === undefined || id === except) return;
      geometries += 1;
      vertices += geometry.vertexBuffer.vertexCount;
      indices += geometry.indexBuffer?.count ?? 0;
    });
    return { geometries, vertices, indices };
  }

  /** Resolve an input and check it against `maxVertices` / `maxIndices`; a generated geometry that does not fit is disposed. */
  private admitGeometry(input: AuraBatchedGeometryInput, replacing = -1): Geometry {
    const geometry = resolveBatchedGeometry(input);
    const { vertices, indices } = this.geometryTotals(replacing);
    const what = replacing === -1 ? "adding geometry" : `replacing geometry ${replacing}`;
    if (this.maxVertices !== undefined && vertices + geometry.vertexBuffer.vertexCount > this.maxVertices) {
      if (!(input instanceof Geometry)) geometry.dispose();
      throw new RangeError(`batched.mesh "${this.id}": ${what} would exceed maxVertices ${this.maxVertices}.`);
    }
    if (this.maxIndices !== undefined && indices + (geometry.indexBuffer?.count ?? 0) > this.maxIndices) {
      if (!(input instanceof Geometry)) geometry.dispose();
      throw new RangeError(`batched.mesh "${this.id}": ${what} would exceed maxIndices ${this.maxIndices}.`);
    }
    return geometry;
  }

  private requireGeometry(geometryId: number): Geometry {
    const geometry = Number.isInteger(geometryId) && geometryId >= 0 ? this.geometrySlots[geometryId] : undefined;
    if (geometry === undefined) throw new RangeError(`geometryId ${geometryId} is not a registered batched geometry.`);
    return geometry;
  }

  /** Every change to the geometry list invalidates the packed pool and the cached bounds. */
  private geometriesChanged(geometryId: number): void {
    this.geometryRevisions[geometryId] = (this.geometryRevisions[geometryId] ?? 0) + 1;
    this.structureVersion += 1;
    this.boundsCache = null;
    this.version += 1;
  }

  /** Register a geometry and return its id. The lowest id freed by `deleteGeometry` is reused first. */
  addGeometry(input: AuraBatchedGeometryInput): number {
    this.assertLive();
    const geometry = this.admitGeometry(input);
    const free = this.geometrySlots.findIndex((entry) => entry === undefined);
    const geometryId = free === -1 ? this.geometrySlots.length : free;
    this.geometryInputs[geometryId] = input;
    this.geometrySlots[geometryId] = geometry;
    this.geometriesChanged(geometryId);
    return geometryId;
  }

  /**
   * Replace the geometry registered under an id. Every instance that uses the id draws the new geometry
   * from the next frame; their matrices, colours and visibility are kept.
   */
  setGeometryAt(geometryId: number, input: AuraBatchedGeometryInput): number {
    this.assertLive();
    const previous = this.requireGeometry(geometryId);
    const previousInput = this.geometryInputs[geometryId];
    const geometry = this.admitGeometry(input, geometryId);
    this.geometryInputs[geometryId] = input;
    this.geometrySlots[geometryId] = geometry;
    // Geometry passed in by the caller is borrowed; generated geometry is owned.
    if (previous !== geometry && !(previousInput instanceof Geometry)) previous.dispose();
    this.geometriesChanged(geometryId);
    return geometryId;
  }

  /** Remove a geometry and every instance that uses it. The id becomes free for a later `addGeometry`. */
  deleteGeometry(geometryId: number): void {
    this.assertLive();
    if (this.instanced) throw new RangeError("instances.mesh has one fixed geometry; it cannot be deleted.");
    const geometry = this.requireGeometry(geometryId);
    for (let slot = 0; slot < this.capacity; slot += 1) {
      if (this.alive[slot] === 1 && this.geometryIds[slot] === geometryId) this.deleteInstance(slot);
    }
    const owned = !(this.geometryInputs[geometryId] instanceof Geometry);
    this.geometrySlots[geometryId] = undefined;
    this.geometryInputs[geometryId] = undefined;
    if (owned) geometry.dispose();
    this.geometriesChanged(geometryId);
  }

  /**
   * Where a geometry sits in the shared vertex and index data the batch draws from. Geometries are packed in
   * id order, so the ranges move when a geometry with a lower id is added, replaced or deleted.
   */
  getGeometryRangeAt(geometryId: number): {
    readonly vertexStart: number; readonly vertexCount: number;
    readonly indexStart: number; readonly indexCount: number;
    readonly start: number; readonly count: number;
  } {
    this.assertLive();
    const target = this.requireGeometry(geometryId);
    // The pool stores a geometry object once, however many ids name it.
    const seen = new Set<Geometry>();
    let vertexStart = 0, indexStart = 0;
    for (const geometry of this.geometrySlots) {
      if (geometry === undefined || seen.has(geometry)) continue;
      if (geometry === target) break;
      seen.add(geometry);
      vertexStart += geometry.vertexBuffer.vertexCount;
      indexStart += geometry.indexBuffer?.count ?? 0;
    }
    const vertexCount = target.vertexBuffer.vertexCount;
    const indexCount = target.indexBuffer?.count ?? 0;
    return target.indexBuffer
      ? { vertexStart, vertexCount, indexStart, indexCount, start: indexStart, count: indexCount }
      : { vertexStart, vertexCount, indexStart: -1, indexCount: 0, start: vertexStart, count: vertexCount };
  }

  /**
   * Drop the data of deleted geometries from the shared vertex and index data now, and release trailing free
   * ids. The batch repacks by itself before the next draw after any geometry change, so calling this is only
   * needed to pay that cost at a chosen moment or to read the resulting sizes.
   */
  optimize(): { readonly geometries: number; readonly vertices: number; readonly indices: number; readonly packed: boolean } {
    this.assertLive();
    let length = this.geometrySlots.length;
    while (length > 0 && this.geometrySlots[length - 1] === undefined) length -= 1;
    if (length !== this.geometrySlots.length) {
      this.geometrySlots.length = length;
      this.geometryInputs.length = length;
      this.geometryRevisions.length = length;
      this.structureVersion += 1;
      this.version += 1;
    }
    const totals = this.geometryTotals();
    let packed = false;
    if (totals.geometries > 0) {
      try {
        this.packedPool();
        packed = true;
      } catch (error) {
        // Geometries that cannot share one pool (different layouts, topology or indexing) are drawn unpacked.
        if (!(error instanceof Error) || !/^BatchedGeometryPool /.test(error.message)) throw error;
      }
    }
    return { ...totals, packed };
  }

  /** Worker sync: put a geometry (or a deleted marker) under an id with the host's revision. */
  private restoreGeometry(geometryId: number, input: Exclude<AuraBatchedGeometryInput, Geometry> | null, revision: number | undefined): void {
    const previous = this.geometrySlots[geometryId];
    const previousInput = this.geometryInputs[geometryId];
    if (input === null) {
      if (previous !== undefined && !this.instanced) {
        for (let slot = 0; slot < this.capacity; slot += 1) {
          if (this.alive[slot] === 1 && this.geometryIds[slot] === geometryId) this.deleteInstance(slot);
        }
      }
      this.geometrySlots[geometryId] = undefined;
      this.geometryInputs[geometryId] = undefined;
    } else {
      this.geometrySlots[geometryId] = resolveBatchedGeometry(input);
      this.geometryInputs[geometryId] = input;
    }
    if (previous !== undefined && !(previousInput instanceof Geometry)) previous.dispose();
    this.geometriesChanged(geometryId);
    if (revision !== undefined) this.geometryRevisions[geometryId] = revision;
  }

  /* ---- instance ops ---- */

  private requireSlot(index: AuraBatchedMemberTarget): number {
    this.assertLive();
    if (typeof index === "number" || typeof index === "string") {
      if (this.instanced) {
        if (typeof index === "number" && Number.isInteger(index) && index >= 0 && index < this.capacity) return index;
        throw new RangeError(`instance index ${index} out of capacity ${this.capacity}.`);
      }
      // Numeric targets are the public instance index returned by addInstance.
      if (typeof index === "number" && Number.isInteger(index) && index >= 0 && index < this.capacity &&
          this.alive[index] === 1 && this.slotLifetimes[index] !== undefined) return index;
      throw new RangeError(`BATCH_MEMBER_ID_NOT_LIVE: member index ${String(index)} is not live in this batch.`);
    }
    if (this.instanced || index === null || typeof index !== "object") {
      throw new RangeError("BATCH_MEMBER_ID_INVALID: member reference does not belong to this batch.");
    }
    // Read caller-provided fields before resolving the live slot: accessors can
    // themselves mutate the batch. Neither an unscoped ID nor a recycled slot
    // can establish which state or member lifetime was originally captured.
    const { batchId, batchMemberId, batchMemberSlot, batchMemberLifetimeId, batchStateToken, temporalObjectKey } = index;
    if ((batchId !== undefined && batchId !== this.id) ||
        (batchStateToken !== undefined && batchStateToken !== this.memberReferenceToken) ||
        (batchStateToken === undefined && temporalObjectKey === undefined)) {
      throw new RangeError("BATCH_MEMBER_ID_INVALID: member reference does not belong to this batch.");
    }
    const loopMemberId = temporalObjectKey === undefined ? undefined : this.getMemberIdForLoopKey(temporalObjectKey);
    if (temporalObjectKey !== undefined && loopMemberId === undefined) {
      throw new RangeError("BATCH_MEMBER_ID_INVALID: loop member does not belong to this batch.");
    }
    // Query hits name the lifetime in batchMemberId; loop members carry it in
    // batchMemberLifetimeId (or their temporal key) and use batchMemberId for
    // the public instance index. Either way the lifetime decides liveness.
    const slotKeyed = temporalObjectKey !== undefined || batchMemberLifetimeId !== undefined;
    const memberId = loopMemberId ?? batchMemberLifetimeId ?? batchMemberId;
    if (typeof memberId !== "number" ||
        (batchMemberLifetimeId !== undefined && batchMemberLifetimeId !== memberId) ||
        (!slotKeyed && batchMemberId !== undefined && batchMemberId !== memberId)) {
      throw new RangeError("BATCH_MEMBER_ID_INVALID: inconsistent member reference.");
    }
    const slot = this.getSlotForMemberId(memberId);
    if (slot === undefined || this.slotLifetimes[slot] === undefined) {
      throw new RangeError("BATCH_MEMBER_ID_NOT_LIVE: member reference is no longer live.");
    }
    if ((batchMemberSlot !== undefined && batchMemberSlot !== slot) ||
        (slotKeyed && batchMemberId !== undefined && batchMemberId !== slot)) {
      throw new RangeError("BATCH_MEMBER_ID_INVALID: inconsistent member reference.");
    }
    return slot;
  }

  private assertMemberStillLive(index: number, lifetime: object): void {
    if (this.isDisposed || this.alive[index] !== 1 || this.slotLifetimes[index] !== lifetime) {
      throw new RangeError("BATCH_MEMBER_ID_NOT_LIVE: member reference is no longer live.");
    }
  }

  addInstance(geometryId: number): number {
    this.assertLive();
    if (this.instanced) throw new RangeError("instances.mesh allocates all slots at creation; use setMatrixAt.");
    this.requireGeometry(geometryId);
    let slot = -1;
    for (let i = 0; i < this.capacity; i += 1) {
      if (this.alive[i] === 0) { slot = i; break; }
    }
    if (slot === -1) {
      throw new RangeError(`batched.mesh "${this.id}" is at maxInstances ${this.capacity}.`);
    }
    this.allocateQueryMemberId(slot);
    this.alive[slot] = 1;
    this.visible[slot] = 1;
    this.slotLifetimes[slot] = Object.freeze({});
    this.geometryIds[slot] = geometryId;
    this.baseGeometryIds[slot] = geometryId;
    this.lodLevelIndices[slot] = 0;
    this.morphInfluences[slot] = undefined;
    this.matrices.set(IDENTITY_MATRIX, slot * 16);
    this.colors.set([1, 1, 1, 1], slot * 4);
    this.liveCount += 1;
    this.version += 1;
    this.boundsCache = null;
    return slot;
  }

  deleteInstance(target: AuraBatchedMemberTarget): void {
    const index = this.requireSlot(target);
    // Instanced meshes have fixed index identities; visibility/count can hide
    // them, but deleting and recreating one would recycle its public index.
    if (this.instanced) throw new RangeError("instances.mesh has fixed slots; use setVisibleAt or setCount.");
    if (this.alive[index] === 1) {
      this.alive[index] = 0;
      this.slotLifetimes[index] = undefined;
      this.morphInfluences[index] = undefined;
      this.lodLevelIndices[index] = 0;
      this.releaseQueryMemberId(index);
      this.liveCount -= 1;
      this.version += 1;
      this.boundsCache = null;
    }
  }

  setMatrixAt(target: AuraBatchedMemberTarget, matrix: Float32Array | readonly number[] | { readonly elements: ArrayLike<number> }): void {
    const index = this.requireSlot(target);
    const lifetime = this.instanced ? undefined : this.slotLifetimes[index];
    const src = "elements" in (matrix as { elements?: unknown }) ? (matrix as { elements: ArrayLike<number> }).elements : matrix as ArrayLike<number>;
    if (src.length < 16) throw new RangeError(`setMatrixAt expects 16 floats, got ${src.length}.`);
    if (lifetime === undefined) {
      for (let i = 0; i < 16; i += 1) this.matrices[index * 16 + i] = Number(src[i]);
    } else {
      const values = Array.from({ length: 16 }, (_, i) => Number(src[i]));
      this.assertMemberStillLive(index, lifetime);
      this.matrices.set(values, index * 16);
    }
    if (this.alive[index] === 0) { this.allocateQueryMemberId(index); this.alive[index] = 1; this.visible[index] = 1; this.slotLifetimes[index] = Object.freeze({}); this.liveCount += 1; }
    this.markInstanceMatricesUpdated();
  }

  /** Publish direct edits of the dense matrix buffer. */
  markInstanceMatricesUpdated(): void {
    this.boundsCache = null;
    this.version += 1;
  }

  getMatrixAt(reference: AuraBatchedMemberTarget, out?: Float32Array | number[]): Float32Array | number[] {
    const index = this.requireSlot(reference);
    const lifetime = this.instanced ? undefined : this.slotLifetimes[index];
    const target = out ?? new Float32Array(16);
    if (lifetime === undefined) {
      for (let i = 0; i < 16; i += 1) target[i] = this.matrices[index * 16 + i]!;
      return target;
    }
    const values = this.matrices.slice(index * 16, index * 16 + 16);
    for (let i = 0; i < 16; i += 1) target[i] = values[i]!;
    this.assertMemberStillLive(index, lifetime);
    return target;
  }

  setColorAt(target: AuraBatchedMemberTarget, color: AuraColor | readonly number[]): void {
    const index = this.requireSlot(target);
    const lifetime = this.instanced ? undefined : this.slotLifetimes[index];
    const rgba = Array.isArray(color)
      ? ([color[0] ?? 1, color[1] ?? 1, color[2] ?? 1, color[3] ?? 1] as const)
      : batchedColorConverter === undefined
        ? (() => { throw new Error("aura3d: batched color converter not registered — import the engine entry before setting authored colors."); })()
        : batchedColorConverter(color as AuraColor);
    if (lifetime === undefined) {
      this.colors.set(rgba, index * 4);
    } else {
      const values = new Float32Array(4);
      values.set(rgba);
      this.assertMemberStillLive(index, lifetime);
      this.colors.set(values, index * 4);
    }
    this.version += 1;
  }

  getColorAt(reference: AuraBatchedMemberTarget, out?: number[]): number[] {
    const index = this.requireSlot(reference);
    const lifetime = this.instanced ? undefined : this.slotLifetimes[index];
    const target = out ?? [0, 0, 0, 0];
    if (lifetime === undefined) {
      for (let i = 0; i < 4; i += 1) target[i] = this.colors[index * 4 + i]!;
      return target;
    }
    const values = this.colors.slice(index * 4, index * 4 + 4);
    for (let i = 0; i < 4; i += 1) target[i] = values[i]!;
    this.assertMemberStillLive(index, lifetime);
    return target;
  }

  setVisibleAt(target: AuraBatchedMemberTarget, visible: boolean): void {
    const index = this.requireSlot(target);
    this.visible[index] = visible ? 1 : 0;
    this.version += 1;
    this.boundsCache = null;
  }

  /* ---- per-instance morphing (R187-411) ---- */

  /** True when at least one live slot has non-empty per-instance morph weights. */
  hasAnyMorphInfluences(): boolean {
    const limit = this.instanced ? this.instancedCount : this.capacity;
    for (let i = 0; i < limit; i += 1) {
      if (this.alive[i] === 1 && this.morphInfluences[i] !== undefined) return true;
    }
    return false;
  }

  /**
   * Set per-instance morph target influences (three.js `InstancedMesh.setMorphAt`).
   * Accepts a weight array, `{ morphTargetInfluences }`, or `null` to clear.
   */
  setMorphAt(target: AuraBatchedMemberTarget, input: AuraInstanceMorphInput): void {
    const index = this.requireSlot(target);
    const lifetime = this.instanced ? undefined : this.slotLifetimes[index];
    const raw = input === null
      ? null
      : (Array.isArray(input) || input instanceof Float32Array)
        ? (input as ArrayLike<number>)
        : "morphTargetInfluences" in input
          ? (input.morphTargetInfluences ?? null)
          : (input as ArrayLike<number>);
    if (raw === null || raw.length === 0) {
      if (lifetime !== undefined) this.assertMemberStillLive(index, lifetime);
      this.morphInfluences[index] = undefined;
      this.boundsCache = null;
      this.version += 1;
      return;
    }
    const weights = new Float32Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) {
      const value = Number(raw[i]);
      if (!Number.isFinite(value)) {
        throw new RangeError(`setMorphAt weight[${i}] must be finite, got ${String(raw[i])}.`);
      }
      weights[i] = value;
    }
    if (lifetime !== undefined) this.assertMemberStillLive(index, lifetime);
    this.morphInfluences[index] = weights;
    this.boundsCache = null;
    this.version += 1;
  }

  /**
   * Read per-instance morph target influences (three.js `InstancedMesh.getMorphAt`).
   * When `out` is `{ morphTargetInfluences }`, writes into `out.morphTargetInfluences`.
   */
  getMorphAt(reference: AuraBatchedMemberTarget, out?: AuraInstanceMorphOutput): Float32Array | number[] | undefined {
    const index = this.requireSlot(reference);
    const lifetime = this.instanced ? undefined : this.slotLifetimes[index];
    const stored = this.morphInfluences[index];
    if (lifetime !== undefined) this.assertMemberStillLive(index, lifetime);
    if (!stored) {
      if (out === undefined) return undefined;
      if (Array.isArray(out)) {
        out.length = 0;
        return out;
      }
      if (out instanceof Float32Array) {
        out.fill(0);
        return out;
      }
      out.morphTargetInfluences = [];
      return out.morphTargetInfluences;
    }
    if (out === undefined) return stored.slice();
    if (out instanceof Float32Array) {
      out.set(stored.subarray(0, Math.min(stored.length, out.length)));
      if (stored.length < out.length) out.fill(0, stored.length);
      return out;
    }
    if (Array.isArray(out)) {
      out.length = stored.length;
      for (let i = 0; i < stored.length; i += 1) out[i] = stored[i]!;
      return out;
    }
    const arr = Array.from(stored);
    out.morphTargetInfluences = arr;
    return arr;
  }

  /** Internal fast-path accessor for per-slot morph weights (read-only view). */
  morphInfluencesAt(slot: number): Float32Array | undefined {
    return this.morphInfluences[slot];
  }

  /* ---- per-instance LOD (R187-411) ---- */

  /** Configured per-instance LOD levels sorted by ascending `maxDistance`. */
  get lodLevels(): readonly AuraResolvedInstanceLodLevel[] {
    return this.lodTable;
  }

  /**
   * Configure per-instance LOD levels. Each level registers its geometry in this
   * batch's pool; `updateLodForCamera` (or explicit `setLodAt`) switches each
   * instance's active `geometryId` independently. Pass `null` to clear LOD.
   */
  setLodLevels(config: AuraInstanceLodConfig | null): this {
    this.assertLive();
    if (config === null || config.levels.length === 0) {
      this.lodTable = [];
      this.lodHysteresisValue = 0;
      for (let slot = 0; slot < this.capacity; slot += 1) {
        this.lodLevelIndices[slot] = 0;
        if (this.alive[slot] === 1) {
          this.geometryIds[slot] = this.baseGeometryIds[slot] ?? 0;
        }
      }
      this.boundsCache = null;
      this.version += 1;
      return this;
    }
    const hysteresis = config.hysteresis ?? 0;
    if (!Number.isFinite(hysteresis) || hysteresis < 0) {
      throw new RangeError(`LOD hysteresis must be a non-negative finite number, got ${String(hysteresis)}.`);
    }
    const sorted = [...config.levels].map((level, index) => {
      if (typeof level.maxDistance !== "number" || Number.isNaN(level.maxDistance) || level.maxDistance < 0) {
        throw new RangeError(`LOD level ${index} maxDistance must be a non-negative number (or Infinity).`);
      }
      return level;
    }).sort((a, b) => a.maxDistance - b.maxDistance);
    const resolved: AuraResolvedInstanceLodLevel[] = [];
    for (let i = 0; i < sorted.length; i += 1) {
      const level = sorted[i]!;
      const geometryId = i === 0 && this.instanced && this.geometrySlots[0] !== undefined
        ? (this.setGeometryAt(0, level.geometry), 0)
        : this.addGeometry(level.geometry);
      resolved.push(Object.freeze({ geometryId, maxDistance: level.maxDistance }));
    }
    this.lodTable = resolved;
    this.lodHysteresisValue = hysteresis;
    for (let slot = 0; slot < this.capacity; slot += 1) {
      if (this.alive[slot] === 1) {
        this.lodLevelIndices[slot] = 0;
        this.geometryIds[slot] = resolved[0]!.geometryId;
      }
    }
    this.boundsCache = null;
    this.version += 1;
    return this;
  }

  /** Explicitly assign a live instance to a configured LOD level index. */
  setLodAt(target: AuraBatchedMemberTarget, levelIndex: number): void {
    const index = this.requireSlot(target);
    if (this.lodTable.length === 0) {
      throw new RangeError("setLodAt requires LOD levels configured via setLodLevels.");
    }
    if (!Number.isInteger(levelIndex) || levelIndex < 0 || levelIndex >= this.lodTable.length) {
      throw new RangeError(`LOD level index ${levelIndex} out of range 0..${this.lodTable.length - 1}.`);
    }
    this.lodLevelIndices[index] = levelIndex;
    this.geometryIds[index] = this.lodTable[levelIndex]!.geometryId;
    this.boundsCache = null;
    this.version += 1;
  }

  /** Current LOD level index for a live instance (0 when no LOD table is configured). */
  getLodAt(reference: AuraBatchedMemberTarget): number {
    const index = this.requireSlot(reference);
    return this.lodLevelIndices[index] ?? 0;
  }

  /**
   * Select each live instance's LOD level based on its world distance to
   * `cameraPosition`, applying the configured hysteresis band. Returns the
   * number of instances whose LOD level changed.
   */
  updateLodForCamera(cameraPosition: readonly [number, number, number], nodeWorldMatrix?: ArrayLike<number>): number {
    this.assertLive();
    if (this.lodTable.length === 0) return 0;
    const nodeWorld = nodeWorldMatrix && nodeWorldMatrix.length >= 16 ? nodeWorldMatrix : undefined;
    const hysteresis = this.lodHysteresisValue;
    const limit = this.instanced ? this.instancedCount : this.capacity;
    let changed = 0;
    for (let slot = 0; slot < limit; slot += 1) {
      if (this.alive[slot] !== 1) continue;
      const offset = slot * 16;
      const local = this.matrices.subarray(offset, offset + 16);
      const composed = nodeWorld ? multiplyMat4(nodeWorld, local) : local;
      const dx = composed[12]! - cameraPosition[0];
      const dy = composed[13]! - cameraPosition[1];
      const dz = composed[14]! - cameraPosition[2];
      const distance = Math.hypot(dx, dy, dz);
      const previous = Math.min(this.lodLevelIndices[slot] ?? 0, this.lodTable.length - 1);
      let next = this.lodTable.length - 1;
      for (let level = 0; level < this.lodTable.length; level += 1) {
        const threshold = this.lodTable[level]!.maxDistance;
        // Hysteresis: stepping down in detail requires exceeding threshold + h;
        // stepping up in detail requires dropping below threshold - h.
        const effectiveThreshold = level >= previous ? threshold + hysteresis : Math.max(0, threshold - hysteresis);
        if (distance <= effectiveThreshold) {
          next = level;
          break;
        }
      }
      if (next !== previous || this.geometryIds[slot] !== this.lodTable[next]!.geometryId) {
        this.lodLevelIndices[slot] = next;
        this.geometryIds[slot] = this.lodTable[next]!.geometryId;
        changed += 1;
      }
    }
    if (changed > 0) {
      this.boundsCache = null;
      this.version += 1;
    }
    return changed;
  }

  /** three.js `InstancedMesh.count` setter — clamps the instanced draw bound. */
  setCount(count: number): void {
    this.assertLive();
    if (!Number.isInteger(count) || count < 0 || count > this.capacity) {
      throw new RangeError(`count ${count} exceeds capacity ${this.capacity}.`);
    }
    this.instancedCount = count;
    if (this.instanced) this.loopProducer.setDrawLimit(count);
    this.version += 1;
    this.boundsCache = null;
  }

  /**
   * L5-01 dense write — the `setInstanceTransforms` C-37 seam for batched /
   * instanced-mesh nodes. Contiguous copy into the same flat arrays the
   * renderer uploads through `InstanceBufferLike.setMatrices/setColors` — no
   * matrix→spec decomposition. `colors` is rgb triples (C-37 contract).
   */
  writeInstanceMatrices(matrices: Float32Array, count: number, colors?: Float32Array): void {
    this.assertLive();
    if (!Number.isInteger(count) || count < 0 || count > this.capacity) {
      throw new RangeError(`INSTANCE_CAPACITY_EXCEEDED: count ${count} exceeds capacity ${this.capacity} (or is not a valid count).`);
    }
    if (matrices.length < 16 * count) {
      throw new RangeError(`setInstanceTransforms expects matrices.length >= ${16 * count}, got ${matrices.length}.`);
    }
    if (colors !== undefined && colors.length < 3 * count) {
      throw new RangeError(`setInstanceTransforms expects colors.length >= ${3 * count}, got ${colors.length}.`);
    }
    this.matrices.set(matrices.subarray(0, count * 16), 0);
    for (let i = 0; i < count; i += 1) {
      if (this.alive[i] === 0) { this.allocateQueryMemberId(i); this.alive[i] = 1; this.visible[i] = 1; this.slotLifetimes[i] = Object.freeze({}); this.liveCount += 1; }
    }
    if (colors !== undefined) {
      for (let i = 0; i < count; i += 1) {
        this.colors[i * 4] = colors[i * 3]!;
        this.colors[i * 4 + 1] = colors[i * 3 + 1]!;
        this.colors[i * 4 + 2] = colors[i * 3 + 2]!;
      }
    }
    // Capacity survives a small count (matches C-37 stub semantics): slots
    // past `count` hide instead of dropping — instanced meshes flag them
    // invisible (slots stay allocated), batched pools free them.
    for (let i = count; i < this.capacity; i += 1) {
      if (this.alive[i] === 1) {
        if (this.instanced) {
          this.visible[i] = 0;
        } else {
          this.alive[i] = 0;
          this.slotLifetimes[i] = undefined;
          this.releaseQueryMemberId(i);
          this.liveCount -= 1;
        }
      }
    }
    this.version += 1;
    this.boundsCache = null;
  }

  /* ---- packed resources (multi-draw route) ---- */

  /** Shared arenas for registered geometries; source byte changes require a new generation. */
  packedPool(): BatchedGeometryPool {
    this.assertLive();
    // Registered geometries in id order; deleted ids are not packed.
    const registered = (): Geometry[] => this.geometrySlots.filter((geometry): geometry is Geometry => geometry !== undefined);
    if (this.pool === null || this.pooledStructure !== this.structureVersion || registered().some((geometry) => !this.pool!.sourceMatchesPacked(geometry))) {
      const next = new BatchedGeometryPool();
      const structure = this.structureVersion;
      const sources = registered();
      try {
        for (const geometry of sources) next.pack(geometry);
        const current = registered();
        if (this.isDisposed || this.structureVersion !== structure || current.length !== sources.length
          || sources.some((geometry, index) => current[index] !== geometry || !next.sourceMatchesPacked(geometry))) {
          throw new Error("BATCH_LOOP_SOURCE_CHANGED: source geometry changed while building the packed pool.");
        }
      } catch (error) {
        try { next.dispose(); } catch { /* preserve the build failure */ }
        throw error;
      }
      const previous = this.pool;
      this.pool = next;
      this.pooledStructure = structure;
      this.pooledGeometry = null;
      // Leases keep an older materialization alive until backend completion.
      previous?.dispose();
    }
    return this.pool;
  }

  /** The single `Geometry` view over the packed arenas (per-instance slices via drawRange). */
  packedGeometry(): { geometry: Geometry; entries: readonly PackedGeometryEntry[] } {
    const pool = this.packedPool();
    if (this.pooledGeometry === null) {
      this.pooledGeometry = pool.asGeometry(this.boundingBox());
    }
    // Indexed by geometry id; a deleted id has no entry (`undefined` at run time, which only `deleteGeometry`, new in 5.8,
    // can cause). The declared type stays the 5.7 `readonly PackedGeometryEntry[]` so the published declaration does not change.
    const entries = this.geometrySlots.map((g) => (g ? pool.entryFor(g) : undefined)) as readonly PackedGeometryEntry[];
    return { geometry: this.pooledGeometry, entries };
  }

  /** Per-node draw-data texture (one row per draw). */
  packedDrawData(): DrawDataTexture {
    this.assertLive();
    if (this.drawData === null) this.drawData = new DrawDataTexture(Math.max(1, this.capacity));
    return this.drawData;
  }

  /** Cache a material per spec object so every update does not reallocate. */
  materialFor<T>(spec: object, build: () => T): T {
    this.assertLive();
    let material = this.materialCache.get(spec) as T | undefined;
    if (material === undefined) {
      material = build();
      this.materialCache.set(spec, material);
    }
    return material;
  }

  /**
   * Union of per-geometry bounds transformed by each live instance matrix —
   * the conservative whole-mesh bound used for pooled-geometry culling and
   * `computeBoundingSphere`.
   */
  boundingBox(): Bounds3 {
    const cached = this.boundsCache;
    if (cached) {
      for (const [geometry, bounds] of cached.sources) {
        if (geometry.bounds !== bounds) {
          this.boundsCache = null;
          break;
        }
      }
      if (this.boundsCache) return cached.box;
    }
    const sources = new Map<Geometry, Bounds3>();
    const min: [number, number, number] = [Infinity, Infinity, Infinity];
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    const slots = this.liveSlots();
    for (const slot of slots) {
      const geometry = this.geometrySlots[this.geometryIds[slot] ?? 0];
      if (!geometry) continue;
      const m = this.matrices;
      const o = slot * 16;
      const slotMorph = this.morphInfluences[slot];
      const bounds = slotMorph && geometry.morphTargets?.length
        ? computeMorphTargetWeightedBounds(geometry, geometryMorphTargetsToDeltas(geometry), Array.from(slotMorph))
        : geometry.bounds;
      sources.set(geometry, geometry.bounds);
      const { min: gMin, max: gMax } = bounds;
      for (let cx = 0; cx < 8; cx += 1) {
        const x = (cx & 1) ? gMax[0] : gMin[0];
        const y = (cx & 2) ? gMax[1] : gMin[1];
        const z = (cx & 4) ? gMax[2] : gMin[2];
        const wx = m[o]! * x + m[o + 4]! * y + m[o + 8]! * z + m[o + 12]!;
        const wy = m[o + 1]! * x + m[o + 5]! * y + m[o + 9]! * z + m[o + 13]!;
        const wz = m[o + 2]! * x + m[o + 6]! * y + m[o + 10]! * z + m[o + 14]!;
        if (wx < min[0]) min[0] = wx; if (wx > max[0]) max[0] = wx;
        if (wy < min[1]) min[1] = wy; if (wy > max[1]) max[1] = wy;
        if (wz < min[2]) min[2] = wz; if (wz > max[2]) max[2] = wz;
      }
    }
    const box: Bounds3 = Number.isFinite(min[0]) ? { min, max } : { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] };
    this.boundsCache = { box, sources };
    return box;
  }

  /** Register cleanup that runs once on `dispose()` (decoded textures, textured materials). */
  addDisposer(fn: () => void): void {
    this.assertLive();
    this.disposers.push(fn);
  }

  dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    this.alive.fill(0);
    this.visible.fill(0);
    this.slotLifetimes.fill(undefined);
    this.morphInfluences.fill(undefined);
    this.lodLevelIndices.fill(0);
    this.lodTable = [];
    this.queryMemberIds.fill(undefined);
    this.queryMemberSlots.clear();
    this.liveCount = 0;
    this.instancedCount = 0;
    this.loopProducer.retire();
    this.boundsCache = null;
    this.version += 1;
    retireBatchedState(this);
    this.pool?.dispose();
    this.pool = null;
    this.pooledGeometry = null;
    this.drawData?.dispose();
    this.drawData = null;
    for (const fn of this.disposers.splice(0)) fn();
    for (let i = 0; i < this.geometryInputs.length; i += 1) {
      // Geometry passed in by the caller is borrowed; generated geometry is owned.
      if (!(this.geometryInputs[i] instanceof Geometry)) this.geometrySlots[i]?.dispose();
    }
    this.geometryInputs.length = 0;
    this.geometrySlots.length = 0;
    this.materialCache = new WeakMap();
    this.textureUpgrade = undefined;
  }

  private assertLive(): void {
    if (this.isDisposed) throw new Error(`batched.mesh "${this.id}" is disposed.`);
  }
}

/* ---- state registry ---- */

const batchedStates = new Map<string, BatchedMeshState>();
// Authored nodes without an ID still need one stable state across query and
// compile calls, but should not be retained by the string-keyed registry.
const anonymousBatchedStates = new WeakMap<AuraBatchedNode, BatchedMeshState>();
// A disposed builder's node can outlive its state. Retain only its ID so that
// the compiler cannot materialize a new, live batch from that stale node.
const disposedBatchedIds = new Set<string>();
let emptyDisposedState: BatchedMeshState | undefined;

function retireBatchedState(state: BatchedMeshState): void {
  if (batchedStates.get(state.id) !== state) return;
  batchedStates.delete(state.id);
  disposedBatchedIds.add(state.id);
}

function disposedState(): BatchedMeshState {
  if (!emptyDisposedState) {
    emptyDisposedState = new BatchedMeshState({ id: "<disposed>", capacity: 1 });
    emptyDisposedState.dispose();
  }
  return emptyDisposedState;
}

export function batchedStateFor(id: string | undefined): BatchedMeshState | undefined {
  return id === undefined ? undefined : batchedStates.get(id);
}

export function registerBatchedState(state: BatchedMeshState): void {
  if (state.disposed) throw new Error(`batched.mesh "${state.id}" is disposed.`);
  disposedBatchedIds.delete(state.id);
  batchedStates.set(state.id, state);
}

/** Node → state resolution: `batchedId` wins, else `runtime.id`, else materialize from authored fields. */
export function batchedStateForNode(node: AuraBatchedNode): BatchedMeshState {
  const id = node.batchedId ?? node.runtime?.id;
  const existing = id === undefined ? anonymousBatchedStates.get(node) : batchedStateFor(id);
  if (existing) return existing;
  if (id !== undefined && disposedBatchedIds.has(id)) return disposedState();
  // Authored (non-builder) batched node: materialize a state from the node's
  // declarative fields so the kind still renders through the same path.
  const state = new BatchedMeshState({
    id: id ?? allocBatchedStateId(),
    capacity: node.maxInstances,
    ...(node.maxVertices !== undefined ? { maxVertices: node.maxVertices } : {}),
    ...(node.maxIndices !== undefined ? { maxIndices: node.maxIndices } : {}),
    ...(node.multiDraw !== undefined ? { mode: node.multiDraw } : {}),
    ...(node.sortObjects !== undefined ? { sortObjects: node.sortObjects } : {}),
    ...(node.perObjectFrustumCulled !== undefined ? { perObjectFrustumCulled: node.perObjectFrustumCulled } : {})
  });
  for (const input of node.geometries ?? []) state.addGeometry(input);
  if (state.geometryCount === 0) state.addGeometry("box");
  if (node.instances?.length) {
    if (batchedNodeSeeder === undefined) {
      throw new Error("aura3d: batched node seeder not registered — import the engine entry before compiling authored batched nodes.");
    }
    batchedNodeSeeder(node, state);
  }
  if (id === undefined) anonymousBatchedStates.set(node, state);
  else registerBatchedState(state);
  return state;
}

/** Fallback submissions over the same sorted slots consumed by native capture. */
export function instanceBuckets(state: BatchedMeshState, orderedSlots: readonly number[], sortCamera?: AuraBatchedSortCamera) {
  // Keep adjacent runs when order is observable. Global regrouping of A/B/A
  // would otherwise submit A/A/B, changing alpha compositing.
  const preserveOrder = state.sortObjects && (sortCamera?.transparent || state.customSort !== null);
  let previousKey: string | undefined;
  let run = 0;
  const buckets = new Map<string, { readonly gid: number; readonly weights: readonly number[] | undefined; readonly slots: number[] }>();
  for (const slot of orderedSlots) {
    const gid = state.geometryIdAt(slot);
    const geometry = state.geometryAt(gid);
    const rawWeights = state.morphInfluencesAt(slot);
    const targetCount = geometry?.morphTargets?.length ?? 0;
    const activeWeights = targetCount > 0 && rawWeights && rawWeights.some((w) => w !== 0)
      ? Array.from({ length: targetCount }, (_, i) => rawWeights[i] ?? 0)
      : undefined;
    const signature = activeWeights ? `${gid}:${activeWeights.join(",")}` : String(gid);
    if (preserveOrder && previousKey !== signature) run++;
    previousKey = signature;
    const key = preserveOrder ? String(run) : signature;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { gid, weights: activeWeights, slots: [] };
      buckets.set(key, bucket);
    }
    bucket.slots.push(slot);
  }
  return buckets.values();
}
