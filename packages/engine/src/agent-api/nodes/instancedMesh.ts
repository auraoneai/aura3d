/**
 * SG-01 / parity-L5 — `instances.mesh(geometry, material, count)`: three.js
 * `InstancedMesh` parity over the L5 dense-instance store.
 *
 * The node is `kind:"batched"` with `instanced: true`: all `count` slots are
 * alive at creation and `count` acts as the draw bound, matching three.js
 * `InstancedMesh.count`. `setMatrixAt`/`setColorAt` write the same flat
 * `matrices`/`colors` arrays the renderer uploads through the C-07
 * `InstanceBufferLike` contract — writes are the real GPU path (L5-01), not
 * a decompose-to-spec fallback. `computeBoundingSphere` unions the geometry
 * bounds transformed by every live instance matrix.
 */
import { instanceFields, setInstanceField, type AuraInstanceAttributeOptions } from "./instanceAttributes.js";
import { AuraNodeBuilder } from "./builder.js";
import {
  BatchedMeshState,
  registerBatchedState,
  registerBatchedColorConverter,
  registerBatchedGeometryResolver,
  registerInstancedMeshFactory,
  type AuraBatchedGeometryInput,
  type AuraInstanceLodConfig,
  type AuraInstanceMorphInput,
  type AuraInstanceMorphOutput,
  type AuraResolvedInstanceLodLevel
} from "./batchedState.js";
import { createProductionPrimitiveGeometry } from "../compiler/primitives.js";
import { colorToRgba } from "../colorUtils.js";
import type { AuraBatchedNode, AuraColor, AuraMaterialSpec, AuraPrimitiveNode } from "./types.js";

const STATIC_INSTANCE_TRANSFORMS_SYMBOL = Symbol.for("aura3d.staticInstanceTransforms");
const STATIC_INSTANCE_BATCH_SYMBOL = Symbol.for("aura3d.staticInstanceBatch");
const STATIC_INSTANCE_REVISION_SYMBOL = Symbol.for("aura3d.staticInstanceRevision");

/** Cached static-instance batch descriptor emitted by `AuraInstancedMeshHandle` per monotonic `sourceRevision`. */
export interface AuraStaticInstanceBatchDescriptor {
  readonly batchId: string;
  readonly instanceCount: number;
  readonly sourceRevision: number;
  readonly transformRevision: number;
  readonly colorRevision: number;
  readonly matrices: Float32Array;
  readonly colors?: Float32Array;
  readonly hasColors: boolean;
  readonly worldBoundsMin: Float32Array;
  readonly worldBoundsMax: Float32Array;
  readonly matrixBuffer: unknown;
  readonly colorBuffer?: unknown;
  dispose(): void;
}

interface InstancedMeshRevisionRecord {
  sourceRevision: number;
  transformRevision: number;
  colorRevision: number;
  hasAuthoredColors: boolean;
  cachedDescriptor: AuraStaticInstanceBatchDescriptor | null;
  cachedStateVersion: number;
  cachedCount: number;
  cachedDescriptorRevision: number;
}

const instancedMeshRevisions = new WeakMap<BatchedMeshState, InstancedMeshRevisionRecord>();

function revisionRecordFor(state: BatchedMeshState): InstancedMeshRevisionRecord {
  let record = instancedMeshRevisions.get(state);
  if (!record) {
    record = {
      sourceRevision: 1,
      transformRevision: 1,
      colorRevision: 0,
      hasAuthoredColors: false,
      cachedDescriptor: null,
      cachedStateVersion: -1,
      cachedCount: -1,
      cachedDescriptorRevision: -1
    };
    instancedMeshRevisions.set(state, record);
  }
  return record;
}

function bumpTransformRevision(state: BatchedMeshState): void {
  const record = revisionRecordFor(state);
  record.transformRevision += 1;
  record.sourceRevision += 1;
  record.cachedDescriptor = null;
}

function bumpColorRevision(state: BatchedMeshState): void {
  const record = revisionRecordFor(state);
  record.hasAuthoredColors = true;
  record.colorRevision += 1;
  record.sourceRevision += 1;
  record.cachedDescriptor = null;
}

function bumpSourceRevision(state: BatchedMeshState): void {
  const record = revisionRecordFor(state);
  record.sourceRevision += 1;
  record.cachedDescriptor = null;
}

function buildStaticBatchDescriptor(state: BatchedMeshState, record: InstancedMeshRevisionRecord): AuraStaticInstanceBatchDescriptor {
  const count = state.count;
  const version = state.version;
  if (
    record.cachedDescriptor !== null &&
    record.cachedDescriptorRevision === record.sourceRevision &&
    record.cachedStateVersion === version &&
    record.cachedCount === count
  ) {
    return record.cachedDescriptor;
  }
  const box = state.boundingBox();
  const worldBoundsMin = new Float32Array([box.min[0], box.min[1], box.min[2]]);
  const worldBoundsMax = new Float32Array([box.max[0], box.max[1], box.max[2]]);
  const matrices = state.matrices.subarray(0, count * 16);
  const colors = record.hasAuthoredColors ? state.colors.subarray(0, count * 4) : undefined;
  const revision = record.sourceRevision;
  const descriptor: AuraStaticInstanceBatchDescriptor = {
    batchId: state.id,
    instanceCount: count,
    sourceRevision: revision,
    transformRevision: record.transformRevision,
    colorRevision: record.colorRevision,
    matrices,
    ...(colors ? { colors } : {}),
    hasColors: record.hasAuthoredColors,
    worldBoundsMin,
    worldBoundsMax,
    matrixBuffer: null,
    dispose(): void {
      if (record.cachedDescriptor === descriptor) {
        record.cachedDescriptor = null;
      }
    }
  };
  Object.defineProperty(matrices, STATIC_INSTANCE_TRANSFORMS_SYMBOL, { value: true, configurable: true });
  Object.defineProperty(matrices, STATIC_INSTANCE_REVISION_SYMBOL, { value: revision, configurable: true });
  Object.defineProperty(matrices, STATIC_INSTANCE_BATCH_SYMBOL, { value: descriptor, configurable: true });
  if (colors) {
    Object.defineProperty(colors, STATIC_INSTANCE_REVISION_SYMBOL, { value: revision, configurable: true });
    Object.defineProperty(colors, STATIC_INSTANCE_BATCH_SYMBOL, { value: descriptor, configurable: true });
  }
  record.cachedDescriptor = descriptor;
  record.cachedStateVersion = version;
  record.cachedCount = count;
  record.cachedDescriptorRevision = revision;
  return descriptor;
}

/** `instances.mesh` geometry input: pooled `Geometry`, builtin name, or custom spec. */
export type AuraInstancedGeometryInput = AuraBatchedGeometryInput;

export interface AuraInstancedMeshBoundingSphere {
  readonly center: readonly [number, number, number];
  readonly radius: number;
}

/** Buffer view matching three.js `mesh.instanceMatrix`/`instanceColor`. */
export interface AuraInstancedBufferView {
  /** Backing dense store — mutate through `setMatrixAt`/`setColorAt` or flip `needsUpdate`. */
  readonly array: Float32Array;
  needsUpdate: boolean;
}

/**
 * `instances.mesh` handle — an `AuraNodeBuilder` (scene-addable) plus the
 * three.js `InstancedMesh` API. The builder's spread-clone keeps the same
 * `batchedId`, so chained handles share one dense state.
 */
export class AuraInstancedMeshHandle extends AuraNodeBuilder<AuraBatchedNode> {
  readonly state: BatchedMeshState;
  readonly instanceMatrix: AuraInstancedBufferView;
  readonly instanceColor: AuraInstancedBufferView;

  constructor(node: AuraBatchedNode, state: BatchedMeshState) {
    super(node);
    this.state = state;
    revisionRecordFor(state);
    const self = this;
    this.instanceMatrix = {
      array: state.matrices,
      set needsUpdate(v: boolean) {
        if (v) {
          self.state.markInstanceMatricesUpdated();
          bumpTransformRevision(self.state);
        }
      },
      get needsUpdate() { return false; }
    };
    this.instanceColor = {
      array: state.colors,
      set needsUpdate(v: boolean) {
        self.state.version += 1;
        if (v) bumpColorRevision(self.state);
      },
      get needsUpdate() { return false; }
    };
  }

  /** Monotonic revision incremented on any transform, color, visibility, attribute, or count edit. */
  get sourceRevision(): number {
    return revisionRecordFor(this.state).sourceRevision;
  }

  /** Monotonic revision incremented on transform writes (`setMatrixAt` / `instanceMatrix.needsUpdate`). */
  get transformRevision(): number {
    return revisionRecordFor(this.state).transformRevision;
  }

  /** Monotonic revision incremented on color writes (`setColorAt` / `instanceColor.needsUpdate`). */
  get colorRevision(): number {
    return revisionRecordFor(this.state).colorRevision;
  }

  /** Cached static-instance batch descriptor (rebuilt only when `sourceRevision` or `state.version` advances). */
  get staticBatchDescriptor(): AuraStaticInstanceBatchDescriptor {
    return buildStaticBatchDescriptor(this.state, revisionRecordFor(this.state));
  }

  private rewrap(builder: AuraNodeBuilder<AuraBatchedNode>): this {
    return new AuraInstancedMeshHandle(builder.toJSON(), this.state) as this;
  }

  // Chainables keep the base signatures (a chained call still returns a live
  // handle sharing `state` — the cast only erases the builder's patch type).
  override position(x: number, y: number, z: number): AuraNodeBuilder<AuraBatchedNode & { readonly position: import("./types.js").AuraVec3 }>;
  override position(value: import("./types.js").AuraVec3): AuraNodeBuilder<AuraBatchedNode & { readonly position: import("./types.js").AuraVec3 }>;
  override position(x: number | import("./types.js").AuraVec3, y?: number, z?: number): AuraNodeBuilder<AuraBatchedNode & { readonly position: import("./types.js").AuraVec3 }> {
    const v = typeof x === "number" ? [x, y as number, z as number] : x;
    return this.rewrap(super.position(v[0], v[1], v[2]) as never) as never;
  }
  override rotate(x: number, y: number, z: number, order?: import("../../contracts/sceneGraph").AuraEulerOrder): AuraNodeBuilder<AuraBatchedNode & { readonly rotation: import("./types.js").AuraVec3; readonly rotationOrder?: import("../../contracts/sceneGraph").AuraEulerOrder }>;
  override rotate(value: import("./types.js").AuraVec3, order?: import("../../contracts/sceneGraph").AuraEulerOrder): AuraNodeBuilder<AuraBatchedNode & { readonly rotation: import("./types.js").AuraVec3; readonly rotationOrder?: import("../../contracts/sceneGraph").AuraEulerOrder }>;
  override rotate(x: number | import("./types.js").AuraVec3, y?: number | import("../../contracts/sceneGraph").AuraEulerOrder, z?: number, order?: import("../../contracts/sceneGraph").AuraEulerOrder): AuraNodeBuilder<AuraBatchedNode & { readonly rotation: import("./types.js").AuraVec3; readonly rotationOrder?: import("../../contracts/sceneGraph").AuraEulerOrder }> {
    const v = typeof x === "number" ? [x, y as number, z as number] : x;
    const eulerOrder = typeof x === "number" ? order : (y as import("../../contracts/sceneGraph").AuraEulerOrder | undefined);
    return this.rewrap(super.rotate(v[0], v[1], v[2], eulerOrder) as never) as never;
  }
  override quaternion(x: number, y: number, z: number, w: number): AuraNodeBuilder<AuraBatchedNode & { readonly quaternion: import("../../contracts/sceneGraph").AuraQuat }> {
    return this.rewrap(super.quaternion(x, y, z, w) as never) as never;
  }
  override scale(value: number | import("./types.js").AuraVec3): AuraNodeBuilder<AuraBatchedNode & { readonly scale: number | import("./types.js").AuraVec3 }> {
    return this.rewrap(super.scale(value as never) as never) as never;
  }
  override lookAt(x: number, y: number, z: number): AuraNodeBuilder<AuraBatchedNode & { readonly lookAt: import("./types.js").AuraVec3 }>;
  override lookAt(value: import("./types.js").AuraVec3): AuraNodeBuilder<AuraBatchedNode & { readonly lookAt: import("./types.js").AuraVec3 }>;
  override lookAt(x: number | import("./types.js").AuraVec3, y?: number, z?: number): AuraNodeBuilder<AuraBatchedNode & { readonly lookAt: import("./types.js").AuraVec3 }> {
    const v = typeof x === "number" ? [x, y as number, z as number] : x;
    return this.rewrap(super.lookAt(v[0], v[1], v[2]) as never) as never;
  }
  override material(spec: AuraMaterialSpec): AuraNodeBuilder<AuraBatchedNode & { readonly material: AuraMaterialSpec }> {
    return this.rewrap(super.material(spec) as never) as never;
  }
  override runtime(spec: import("./types.js").AuraRuntimeNodeSpec): AuraNodeBuilder<AuraBatchedNode & { readonly runtime: import("./types.js").AuraRuntimeNodeSpec }> {
    return this.rewrap(super.runtime(spec) as never) as never;
  }

  /** The one registered geometryId (always 0 for instances.mesh). */
  get geometryId(): number {
    return 0;
  }

  /** three.js `InstancedMesh.count` — draw bound ≤ capacity, get/set. */
  get count(): number {
    return this.state.count;
  }
  set count(value: number) {
    const previous = this.state.count;
    this.state.setCount(value);
    if (this.state.count !== previous) bumpSourceRevision(this.state);
  }

  /** Allocated capacity (constructor `count`); `count` may draw fewer. */
  get capacity(): number {
    return this.state.capacity;
  }

  setMatrixAt(index: number, matrix: Float32Array | readonly number[] | { readonly elements: ArrayLike<number> }): this {
    this.state.setMatrixAt(index, matrix);
    bumpTransformRevision(this.state);
    return this;
  }

  getMatrixAt(index: number, out?: Float32Array | number[]): Float32Array | number[] {
    return this.state.getMatrixAt(index, out);
  }

  setInstanceAttributeAt(index: number, name: string, value: ArrayLike<number>): this {
    if (this.state.disposed) throw new Error("Instanced mesh is disposed");
    setInstanceField(this.state.instanceAttributes, this.capacity, index, name, value);
    this.state.version += 1;
    bumpSourceRevision(this.state);
    return this;
  }

  setColorAt(index: number, color: AuraColor | readonly number[]): this {
    this.state.setColorAt(index, color);
    bumpColorRevision(this.state);
    return this;
  }

  getColorAt(index: number, out?: number[]): number[] {
    return this.state.getColorAt(index, out);
  }

  setVisibleAt(index: number, visible: boolean): this {
    this.state.setVisibleAt(index, visible);
    bumpSourceRevision(this.state);
    return this;
  }

  /** Set per-instance morph target influences (three.js `InstancedMesh.setMorphAt`). */
  setMorphAt(index: number, morph: AuraInstanceMorphInput): this {
    this.state.setMorphAt(index, morph);
    bumpSourceRevision(this.state);
    return this;
  }

  /** Read per-instance morph target influences (three.js `InstancedMesh.getMorphAt`). */
  getMorphAt(index: number, out?: AuraInstanceMorphOutput): Float32Array | number[] | undefined {
    return this.state.getMorphAt(index, out);
  }

  /** Configure per-instance LOD geometry levels and optional hysteresis. */
  setLodLevels(config: AuraInstanceLodConfig | null): this {
    this.state.setLodLevels(config);
    bumpSourceRevision(this.state);
    return this;
  }

  /** Configured per-instance LOD levels sorted by ascending `maxDistance`. */
  get lodLevels(): readonly AuraResolvedInstanceLodLevel[] {
    return this.state.lodLevels;
  }

  /** Assign a specific LOD level index to an instance. */
  setLodAt(index: number, levelIndex: number): this {
    this.state.setLodAt(index, levelIndex);
    bumpSourceRevision(this.state);
    return this;
  }

  /** Read the active LOD level index for an instance. */
  getLodAt(index: number): number {
    return this.state.getLodAt(index);
  }

  /** Update every live instance's LOD level based on distance to `cameraPosition`. */
  updateLodForCamera(cameraPosition: readonly [number, number, number], nodeWorldMatrix?: ArrayLike<number>): number {
    const changed = this.state.updateLodForCamera(cameraPosition, nodeWorldMatrix);
    if (changed > 0) bumpSourceRevision(this.state);
    return changed;
  }

  /** three.js-style explicit flush — bumps the monotonic source revision so GPU caches re-upload once. */
  set needsUpdate(v: boolean) {
    if (v) {
      this.state.markInstanceMatricesUpdated();
      bumpTransformRevision(this.state);
    }
  }

  /** Union bounding sphere: geometry bounds transformed by each live instance matrix (cached per revision). */
  computeBoundingSphere(): AuraInstancedMeshBoundingSphere {
    const descriptor = this.staticBatchDescriptor;
    const min = descriptor.worldBoundsMin;
    const max = descriptor.worldBoundsMax;
    const center: [number, number, number] = [
      (min[0]! + max[0]!) / 2,
      (min[1]! + max[1]!) / 2,
      (min[2]! + max[2]!) / 2
    ];
    return {
      center,
      radius: Math.hypot(max[0]! - min[0]!, max[1]! - min[1]!, max[2]! - min[2]!) / 2
    };
  }

  get boundingSphere(): AuraInstancedMeshBoundingSphere {
    return this.computeBoundingSphere();
  }

  dispose(): void {
    const record = instancedMeshRevisions.get(this.state);
    record?.cachedDescriptor?.dispose();
    if (record) record.cachedDescriptor = null;
    this.state.dispose();
  }
}

let nextInstancedId = 1;
let resolversRegistered = false;

/** Lazily register color/geometry resolvers on first `instancedMesh` call to minimize module-load side effects. */
export function ensureInstancedMeshResolvers(): void {
  if (resolversRegistered) return;
  resolversRegistered = true;
  registerBatchedColorConverter(colorToRgba);
  registerBatchedGeometryResolver((input) => {
    if (typeof input === "string") {
      return createProductionPrimitiveGeometry({ kind: "primitive", primitive: input } as AuraPrimitiveNode);
    }
    if ("primitive" in input) {
      return createProductionPrimitiveGeometry({ kind: "primitive", primitive: input.primitive, ...(input.params ? { params: input.params } : {}) } as AuraPrimitiveNode);
    }
    return createProductionPrimitiveGeometry({ kind: "primitive", primitive: "custom", geometry: input } as AuraPrimitiveNode);
  });
}

/**
 * `instances.mesh(geometry, material, count)` — three.js `new InstancedMesh`
 * parity: `count` instances of one geometry under one material.
 */
export function instancedMesh(
  geometry: AuraBatchedGeometryInput,
  material: AuraMaterialSpec | undefined,
  count: number,
  options: AuraInstanceAttributeOptions = {}
): AuraInstancedMeshHandle {
  ensureInstancedMeshResolvers();
  const id = `instanced-${nextInstancedId++}`;
  const state = new BatchedMeshState({ id, capacity: count, instanced: true });
  if (options.instanceAttributes) state.instanceAttributes = instanceFields(options.instanceAttributes, count);
  state.addGeometry(geometry);
  const node: AuraBatchedNode = {
    kind: "batched",
    batchedId: id,
    maxInstances: count,
    multiDraw: "instanced",
    ...(material !== undefined ? { material } : {})
  };
  registerBatchedState(state);
  return new AuraInstancedMeshHandle(node, state);
}

// Registered into the batchedState leaf so `instances.mesh` can reach the
// factory without `instances.ts` statically importing this module — that edge
// closed the builder→physics→primitives→instances→instancedMesh→builder
// eval cycle (see batchedState.ts header).
registerInstancedMeshFactory(instancedMesh);
