import type { RenderItem } from "@aura3d/rendering";

/**
 * Monotonic mutation epochs driving retained draw-list reuse across frames.
 *
 * - `topologyEpoch`: nodes added, removed, reordered, reparented, or kind-changed
 * - `transformEpoch`: position, rotation, scale, quaternion, or visibility changed
 * - `materialEpoch`: material parameters, textures, shader, or renderState changed
 * - `lightEpoch`: lights, shadows, environment, sky, or fog changed
 * - `cameraEpoch`: camera pose, fov, near/far, aspect, or projection changed
 */
export interface SceneMutationEpochs {
  topologyEpoch: number;
  transformEpoch: number;
  materialEpoch: number;
  lightEpoch: number;
  cameraEpoch: number;
}

export interface RetainedDrawItem {
  readonly nodeId: string;
  readonly handleId: number;
  readonly renderItem: RenderItem;
  /** Preallocated 4x4 column-major float32 world matrix updated in place. */
  readonly worldMatrix: Float32Array;
  readonly programId: number;
  readonly materialId: number;
  readonly geometryKey: number;
  readonly renderOrder: number;
  readonly transparent: boolean;
  visible: boolean;
  castShadow: boolean;
  receiveShadow: boolean;
  transformVersion: number;
  materialRevision: number;
  worldBoundsDirty: boolean;
  /** Optional opaque owner/handle metadata attached by the compiler caller. */
  readonly meta?: unknown;
}

export interface RetainedDrawItemDescriptor {
  readonly nodeId: string;
  readonly handleId?: number;
  readonly renderItem: RenderItem;
  readonly worldMatrix?: Float32Array;
  readonly programId?: number;
  readonly materialId?: number;
  readonly geometryKey?: number;
  readonly renderOrder?: number;
  readonly transparent?: boolean;
  readonly visible?: boolean;
  readonly castShadow?: boolean;
  readonly receiveShadow?: boolean;
  readonly transformVersion?: number;
  readonly materialRevision?: number;
  readonly meta?: unknown;
}

export interface RetainedSceneDrawList {
  readonly topologyEpoch: number;
  readonly materialEpoch: number;
  readonly lightEpoch: number;
  transformEpoch: number;
  cameraEpoch: number;
  readonly items: readonly RetainedDrawItem[];
  /** Dense array of currently visible RenderItems, mutated in place on visibility changes. */
  readonly renderItems: RenderItem[];
  readonly byNodeId: ReadonlyMap<string, RetainedDrawItem>;
}

export interface RetainedCameraMatrices {
  readonly view: Float32Array;
  readonly projection: Float32Array;
  readonly viewProjection: Float32Array;
  readonly position: Float32Array;
  cameraEpoch: number;
}

export interface DynamicTransformSample {
  readonly version: number;
  readonly visible: boolean;
  readonly position: readonly [number, number, number];
  readonly rotation: readonly [number, number, number];
  readonly scale: readonly [number, number, number];
  /** Optional pre-multiplied base size (e.g. primitive size * fitScale). Defaults to [1, 1, 1]. */
  readonly baseScale?: readonly [number, number, number];
  /** Optional custom matrix writer (e.g. quaternion, pivot, or non-ZYX Euler order). */
  readonly writeMatrix?: (out: Float32Array) => void;
}

export interface DynamicTransformReader {
  /**
   * Read the current transform for `item`.
   * Return `null` when the item's transform is unchanged since `item.transformVersion`,
   * return `"invalidate"` if a non-transform mutation occurred and a full rebuild is required,
   * or return a populated `DynamicTransformSample` (reusing a scratch object is encouraged).
   */
  read(item: RetainedDrawItem): DynamicTransformSample | null | "invalidate";
}

export interface DynamicTransformSyncResult {
  readonly status: "unchanged" | "updated" | "invalidated";
  readonly updatedCount: number;
  readonly visibilityChanged: boolean;
}

export interface SkinningScratchPool {
  /**
   * Acquire a persistent reusable Float32Array(jointCount * 16) keyed by skeleton/actor/string.
   * Reuses the same buffer across frames without reallocating unless `jointCount` grows.
   */
  acquire(key: object | string, jointCount: number): Float32Array;
  /**
   * Acquire a per-frame scratch Float32Array(jointCount * 16) from an indexed pool.
   * Call `beginFrame()` once per frame to recycle slots with zero allocations.
   */
  acquireFrameScratch(jointCount: number): Float32Array;
  /** Reset per-frame scratch cursors without freeing backing Float32Arrays. */
  beginFrame(): void;
  /** Release all cached buffers on renderer disposal. */
  clear(): void;
  readonly allocationCount: number;
  readonly reuseCount: number;
}

export interface RetainedLabelMetadata<TNode = unknown> {
  readonly labelNodes: readonly TNode[];
  readonly accessibleDom: readonly TNode[];
  readonly sdfTexts: readonly TNode[];
}

export interface RetainedSceneCacheStats {
  flattenBuilds: number;
  flattenHits: number;
  labelBuilds: number;
  labelHits: number;
  drawListRebuilds: number;
  staticFrameHits: number;
  cameraOnlyHits: number;
  transformSyncHits: number;
  fullRebuildHits: number;
}

export interface RetainedSceneCache {
  readonly epochs: SceneMutationEpochs;
  readonly camera: RetainedCameraMatrices;
  readonly skinning: SkinningScratchPool;
  readonly stats: RetainedSceneCacheStats;

  bumpTopology(): number;
  bumpTransform(): number;
  bumpMaterial(): number;
  bumpLight(): number;
  bumpCamera(): number;
  invalidateAll(): void;

  /**
   * Returns cached flattened nodes keyed by `(sourceNodes, topologyEpoch)`.
   * Skips calling `flattenFn` on static, camera-only, and transform-only frames.
   */
  getFlattenedNodes<T>(
    sourceNodes: readonly T[],
    flattenFn: (nodes: readonly T[]) => readonly T[]
  ): readonly T[];

  /**
   * Returns cached label/text metadata keyed by `(sourceNodes, topologyEpoch)`.
   * Eliminates per-frame `groups.flatten(...).filter(...)` scans in `frameLoop.ts`.
   */
  getLabelMetadata<T>(
    sourceNodes: readonly T[],
    flattenFn: (nodes: readonly T[]) => readonly T[],
    isDomLabel: (node: T) => boolean,
    isAccessibleDomLabel: (node: T) => boolean,
    isSdfText: (node: T) => boolean
  ): RetainedLabelMetadata<T>;

  /** Build (or rebuild) the sorted retained draw list for the current epochs. */
  buildDrawList(descriptors: readonly RetainedDrawItemDescriptor[]): RetainedSceneDrawList;
  /** Return the active draw list, or `null` if invalidated / not built yet. */
  getDrawList(): RetainedSceneDrawList | null;
  /** Check whether the active draw list matches the current topology, material, and light epochs. */
  isDrawListValid(): boolean;
  /** Invalidate only the draw list while keeping camera/skinning scratch pools intact. */
  clearDrawList(): void;

  /**
   * Zero-alloc transform & visibility sync on the active retained draw list.
   * Updates preallocated `worldMatrix: Float32Array(16)` buffers in place and
   * rebuilds `drawList.renderItems` in place only if visibility changed.
   */
  syncDynamicTransforms(reader: DynamicTransformReader): DynamicTransformSyncResult;

  /**
   * Copy camera matrices & position into preallocated Float32Array buffers.
   * Returns `true` iff any float value changed (and bumps `cameraEpoch`).
   */
  syncCameraMatrices(
    view: ArrayLike<number>,
    projection: ArrayLike<number>,
    viewProjection: ArrayLike<number>,
    position: ArrayLike<number>
  ): boolean;

  dispose(): void;
}

const IDENTITY_MAT4 = new Float32Array([
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1
]);

let nextStableObjectId = 1;
const stableObjectIds = new WeakMap<object, number>();

/** Assign a stable numeric ID to any object without attaching properties or allocating strings. */
export function stableObjectId(value: object | null | undefined): number {
  if (!value) return 0;
  let id = stableObjectIds.get(value);
  if (id === undefined) {
    id = nextStableObjectId++;
    stableObjectIds.set(value, id);
  }
  return id;
}

/** Copy a 16-element matrix into `out` without allocating. */
export function copyMat4Into(src: ArrayLike<number>, out: Float32Array): Float32Array {
  for (let i = 0; i < 16; i += 1) out[i] = src[i]!;
  return out;
}

/** Compare two 16-element matrices with exact float32 value semantics (handles -0/+0 and NaN). */
export function matricesEqual16(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  for (let i = 0; i < 16; i += 1) {
    if (Math.fround(a[i]!) !== Math.fround(b[i]!)) return false;
  }
  return true;
}

/**
 * Zero-alloc right-handed lookAt view matrix matching `Matrix4.lookAt` in `@aura3d/math`.
 * Writes directly into `out: Float32Array(16)`.
 */
export function lookAtMat4Into(
  eye: ArrayLike<number>,
  target: ArrayLike<number>,
  up: ArrayLike<number>,
  out: Float32Array
): Float32Array {
  const ex = eye[0]!, ey = eye[1]!, ez = eye[2]!;
  const tx = target[0]!, ty = target[1]!, tz = target[2]!;
  const ux = up[0]!, uy = up[1]!, uz = up[2]!;

  if (
    !Number.isFinite(ex) || !Number.isFinite(ey) || !Number.isFinite(ez) ||
    !Number.isFinite(tx) || !Number.isFinite(ty) || !Number.isFinite(tz) ||
    !Number.isFinite(ux) || !Number.isFinite(uy) || !Number.isFinite(uz)
  ) {
    throw new RangeError("Look-at eye, target, and up vectors must be finite.");
  }

  const fx = ex - tx;
  const fy = ey - ty;
  const fz = ez - tz;
  const fLenSq = fx * fx + fy * fy + fz * fz;
  if (!Number.isFinite(fLenSq) || fLenSq < 1e-12) {
    throw new RangeError("Look-at eye and target must not be identical.");
  }
  const invF = 1 / Math.sqrt(fLenSq);
  const zx = fx * invF, zy = fy * invF, zz = fz * invF;

  const uLenSq = ux * ux + uy * uy + uz * uz;
  let rx = 0, ry = 0, rz = 0;
  if (uLenSq >= 1e-12) {
    rx = uy * zz - uz * zy;
    ry = uz * zx - ux * zz;
    rz = ux * zy - uy * zx;
  }
  let rLenSq = rx * rx + ry * ry + rz * rz;
  if (!Number.isFinite(rLenSq) || rLenSq < 1e-12) {
    if (Math.abs(zy) > 0.98) {
      // fallbackUp = [0, 0, 1] => cross([0,0,1], z) = [-zy, zx, 0]
      rx = -zy;
      ry = zx;
      rz = 0;
    } else {
      // fallbackUp = [0, 1, 0] => cross([0,1,0], z) = [zz, 0, -zx]
      rx = zz;
      ry = 0;
      rz = -zx;
    }
    rLenSq = rx * rx + ry * ry + rz * rz;
  }
  const invR = 1 / Math.sqrt(rLenSq);
  const xx = rx * invR, xy = ry * invR, xz = rz * invR;

  let yx = zy * xz - zz * xy;
  let yy = zz * xx - zx * xz;
  let yz = zx * xy - zy * xx;
  const yLenSq = yx * yx + yy * yy + yz * yz;
  if (yLenSq > 0) {
    const invY = 1 / Math.sqrt(yLenSq);
    yx *= invY;
    yy *= invY;
    yz *= invY;
  }

  out[0] = xx;  out[1] = yx;  out[2] = zx;  out[3] = 0;
  out[4] = xy;  out[5] = yy;  out[6] = zy;  out[7] = 0;
  out[8] = xz;  out[9] = yz;  out[10] = zz; out[11] = 0;
  out[12] = -(xx * ex + xy * ey + xz * ez);
  out[13] = -(yx * ex + yy * ey + yz * ez);
  out[14] = -(zx * ex + zy * ey + zz * ez);
  out[15] = 1;
  return out;
}

/** Multiply column-major 4x4 matrices `out = a * b` without allocating (`out` must not alias `a` or `b`). */
export function multiplyMat4Into(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
  out: Float32Array
): Float32Array {
  const a00 = a[0]!, a10 = a[1]!, a20 = a[2]!, a30 = a[3]!;
  const a01 = a[4]!, a11 = a[5]!, a21 = a[6]!, a31 = a[7]!;
  const a02 = a[8]!, a12 = a[9]!, a22 = a[10]!, a32 = a[11]!;
  const a03 = a[12]!, a13 = a[13]!, a23 = a[14]!, a33 = a[15]!;

  for (let col = 0; col < 4; col += 1) {
    const o = col * 4;
    const b0 = b[o]!, b1 = b[o + 1]!, b2 = b[o + 2]!, b3 = b[o + 3]!;
    out[o]     = a00 * b0 + a01 * b1 + a02 * b2 + a03 * b3;
    out[o + 1] = a10 * b0 + a11 * b1 + a12 * b2 + a13 * b3;
    out[o + 2] = a20 * b0 + a21 * b1 + a22 * b2 + a23 * b3;
    out[o + 3] = a30 * b0 + a31 * b1 + a32 * b2 + a33 * b3;
  }
  return out;
}

/**
 * Zero-alloc TRS matrix composition matching Aura3D's `createModelMatrixV2` default ZYX order
 * (`T(position) * Rz(z) * Ry(y) * Rx(x) * S(scale * baseScale)`).
 * Writes directly into `out: Float32Array(16)`.
 */
export function composeTrsMatrixInto(
  position: readonly [number, number, number],
  rotation: readonly [number, number, number],
  scale: readonly [number, number, number],
  out: Float32Array,
  baseScale?: readonly [number, number, number]
): Float32Array {
  const sx = baseScale ? scale[0] * baseScale[0] : scale[0];
  const sy = baseScale ? scale[1] * baseScale[1] : scale[1];
  const sz = baseScale ? scale[2] * baseScale[2] : scale[2];
  const rx = rotation[0];
  const ry = rotation[1];
  const rz = rotation[2];

  if (rx === 0 && ry === 0 && rz === 0) {
    out[0] = sx;  out[1] = 0;   out[2] = 0;   out[3] = 0;
    out[4] = 0;   out[5] = sy;  out[6] = 0;   out[7] = 0;
    out[8] = 0;   out[9] = 0;   out[10] = sz; out[11] = 0;
    out[12] = position[0];
    out[13] = position[1];
    out[14] = position[2];
    out[15] = 1;
    return out;
  }

  const cx = Math.cos(rx), sinX = Math.sin(rx);
  const cy = Math.cos(ry), sinY = Math.sin(ry);
  const cz = Math.cos(rz), sinZ = Math.sin(rz);

  const czSinY = cz * sinY;
  const szSinY = sinZ * sinY;

  out[0]  = (cz * cy) * sx;
  out[1]  = (sinZ * cy) * sx;
  out[2]  = (-sinY) * sx;
  out[3]  = 0;

  out[4]  = (czSinY * sinX - sinZ * cx) * sy;
  out[5]  = (szSinY * sinX + cz * cx) * sy;
  out[6]  = (cy * sinX) * sy;
  out[7]  = 0;

  out[8]  = (czSinY * cx + sinZ * sinX) * sz;
  out[9]  = (szSinY * cx - cz * sinX) * sz;
  out[10] = (cy * cx) * sz;
  out[11] = 0;

  out[12] = position[0];
  out[13] = position[1];
  out[14] = position[2];
  out[15] = 1;
  return out;
}

/**
 * Sort retained draw items in place to minimize WebGL state transitions:
 * opaque before transparent, then renderOrder, then (programId, materialId, geometryKey).
 */
export function sortRetainedDrawItemsInPlace(items: RetainedDrawItem[]): RetainedDrawItem[] {
  if (items.length <= 1) return items;
  items.sort((a, b) => {
    if (a.transparent !== b.transparent) return a.transparent ? 1 : -1;
    if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder;
    if (a.programId !== b.programId) return a.programId - b.programId;
    if (a.materialId !== b.materialId) return a.materialId - b.materialId;
    return a.geometryKey - b.geometryKey;
  });
  return items;
}

function inferMaterialProgramId(renderItem: RenderItem): number {
  const material = renderItem.material as (RenderItem["material"] & {
    readonly baseMaterial?: { readonly shaderKey?: string };
    readonly shaderKey?: string;
  }) | undefined;
  const base = material?.baseMaterial ?? material;
  if (!base) return 0;
  return stableObjectId(base as object);
}

function inferTransparent(renderItem: RenderItem): boolean {
  const material = renderItem.material as (RenderItem["material"] & {
    readonly baseMaterial?: { readonly renderState?: { readonly blend?: boolean } };
    readonly renderState?: { readonly blend?: boolean };
  }) | undefined;
  const base = material?.baseMaterial ?? material;
  return base?.renderState?.blend === true;
}

function normalizeWorldMatrix(renderItem: RenderItem, explicit?: Float32Array): Float32Array {
  if (explicit && explicit.length === 16) return explicit;
  const existing = renderItem.modelMatrix;
  if (existing instanceof Float32Array && existing.length === 16) return existing;
  const buffer = new Float32Array(16);
  if (existing && existing.length >= 16) {
    copyMat4Into(existing, buffer);
  } else {
    buffer.set(IDENTITY_MAT4);
  }
  return buffer;
}

/**
 * Build a sorted `RetainedSceneDrawList` with preallocated `Float32Array(16)` world matrices.
 * Callers can optionally reuse existing `worldMatrix` buffers across topology rebuilds.
 */
export function buildRetainedDrawList(
  descriptors: readonly RetainedDrawItemDescriptor[],
  epochs: Readonly<SceneMutationEpochs>,
  previous?: RetainedSceneDrawList | null
): RetainedSceneDrawList {
  const items: RetainedDrawItem[] = new Array(descriptors.length);
  const byNodeId = new Map<string, RetainedDrawItem>();

  for (let i = 0; i < descriptors.length; i += 1) {
    const desc = descriptors[i]!;
    const prev = previous?.byNodeId.get(desc.nodeId);
    let worldMatrix: Float32Array;
    if (desc.worldMatrix && desc.worldMatrix.length === 16) {
      worldMatrix = desc.worldMatrix;
    } else if (prev && prev.renderItem === desc.renderItem) {
      worldMatrix = prev.worldMatrix;
    } else {
      worldMatrix = normalizeWorldMatrix(desc.renderItem);
    }

    // Ensure the submitted RenderItem references the retained Float32Array directly
    // so in-place worldMatrix updates are observed with zero object reconstruction.
    if (desc.renderItem.modelMatrix !== worldMatrix) {
      (desc.renderItem as { modelMatrix: Float32Array }).modelMatrix = worldMatrix;
    }

    const materialId = desc.materialId ?? stableObjectId(desc.renderItem.material as object | undefined);
    const programId = desc.programId ?? inferMaterialProgramId(desc.renderItem);
    const geometryKey = desc.geometryKey ?? stableObjectId(desc.renderItem.geometry as object | undefined);

    const item: RetainedDrawItem = {
      nodeId: desc.nodeId,
      handleId: desc.handleId ?? i,
      renderItem: desc.renderItem,
      worldMatrix,
      programId,
      materialId,
      geometryKey,
      renderOrder: desc.renderOrder ?? desc.renderItem.renderOrder ?? 0,
      transparent: desc.transparent ?? inferTransparent(desc.renderItem),
      visible: desc.visible ?? true,
      castShadow: desc.castShadow ?? (desc.renderItem.castShadow !== false),
      receiveShadow: desc.receiveShadow ?? (desc.renderItem.receiveShadow !== false),
      transformVersion: desc.transformVersion ?? 0,
      materialRevision: desc.materialRevision ?? 0,
      worldBoundsDirty: false,
      ...(desc.meta !== undefined ? { meta: desc.meta } : {})
    };
    items[i] = item;
    byNodeId.set(item.nodeId, item);
  }

  sortRetainedDrawItemsInPlace(items);

  const renderItems: RenderItem[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]!;
    if (item.visible) renderItems.push(item.renderItem);
  }

  return {
    topologyEpoch: epochs.topologyEpoch,
    materialEpoch: epochs.materialEpoch,
    lightEpoch: epochs.lightEpoch,
    transformEpoch: epochs.transformEpoch,
    cameraEpoch: epochs.cameraEpoch,
    items,
    renderItems,
    byNodeId
  };
}

const UNCHANGED_SYNC_RESULT: DynamicTransformSyncResult = Object.freeze({
  status: "unchanged",
  updatedCount: 0,
  visibilityChanged: false
});
const INVALIDATED_SYNC_RESULT: DynamicTransformSyncResult = Object.freeze({
  status: "invalidated",
  updatedCount: 0,
  visibilityChanged: false
});

/**
 * Update only changed items' preallocated `worldMatrix: Float32Array(16)` and visibility in place.
 * Zero heap allocations on steady and transform-only frames.
 */
export function syncDynamicTransforms(
  drawList: RetainedSceneDrawList,
  reader: DynamicTransformReader
): DynamicTransformSyncResult {
  const items = drawList.items;
  let updatedCount = 0;
  let visibilityChanged = false;

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]!;
    const sample = reader.read(item);
    if (sample === null) continue;
    if (sample === "invalidate") {
      return INVALIDATED_SYNC_RESULT;
    }
    if (sample.visible !== item.visible) {
      item.visible = sample.visible;
      visibilityChanged = true;
    }
    if (sample.writeMatrix) {
      sample.writeMatrix(item.worldMatrix);
    } else {
      composeTrsMatrixInto(sample.position, sample.rotation, sample.scale, item.worldMatrix, sample.baseScale);
    }
    item.transformVersion = sample.version;
    item.worldBoundsDirty = true;
    updatedCount += 1;
  }

  if (visibilityChanged) {
    const visibleItems = drawList.renderItems;
    visibleItems.length = 0;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i]!;
      if (item.visible) visibleItems.push(item.renderItem);
    }
  }

  if (updatedCount === 0 && !visibilityChanged) return UNCHANGED_SYNC_RESULT;

  return {
    status: "updated",
    updatedCount,
    visibilityChanged
  };
}

/**
 * Copy camera matrices and eye position into preallocated Float32Arrays.
 * Returns `true` iff any float32 element changed.
 */
export function syncRetainedCameraMatrices(
  target: RetainedCameraMatrices,
  view: ArrayLike<number>,
  projection: ArrayLike<number>,
  viewProjection: ArrayLike<number>,
  position: ArrayLike<number>
): boolean {
  let changed = false;

  for (let i = 0; i < 16; i += 1) {
    const v = Math.fround(view[i]!);
    if (target.view[i] !== v) { target.view[i] = v; changed = true; }
    const p = Math.fround(projection[i]!);
    if (target.projection[i] !== p) { target.projection[i] = p; changed = true; }
    const vp = Math.fround(viewProjection[i]!);
    if (target.viewProjection[i] !== vp) { target.viewProjection[i] = vp; changed = true; }
  }

  for (let i = 0; i < 3; i += 1) {
    const pos = Math.fround(position[i]!);
    if (target.position[i] !== pos) { target.position[i] = pos; changed = true; }
  }

  if (changed) target.cameraEpoch += 1;
  return changed;
}

/**
 * Zero-alloc reusable Float32Array scratch pool for skinning bone matrices
 * (eliminates per-frame `new Float32Array(jointCount * 16)` churn in skinned characters).
 */
export function createSkinningScratchPool(): SkinningScratchPool {
  const objectBuffers = new WeakMap<object, Float32Array>();
  const stringBuffers = new Map<string, Float32Array>();
  const frameSlots: Float32Array[] = [];
  let frameCursor = 0;
  let allocationCount = 0;
  let reuseCount = 0;

  return {
    get allocationCount() {
      return allocationCount;
    },
    get reuseCount() {
      return reuseCount;
    },
    acquire(key: object | string, jointCount: number): Float32Array {
      const requiredFloats = Math.max(16, (jointCount | 0) * 16);
      if (typeof key === "string") {
        let existing = stringBuffers.get(key);
        if (existing && existing.length === requiredFloats) {
          reuseCount += 1;
          return existing;
        }
        existing = new Float32Array(requiredFloats);
        allocationCount += 1;
        stringBuffers.set(key, existing);
        return existing;
      }
      let existing = objectBuffers.get(key);
      if (existing && existing.length === requiredFloats) {
        reuseCount += 1;
        return existing;
      }
      existing = new Float32Array(requiredFloats);
      allocationCount += 1;
      objectBuffers.set(key, existing);
      return existing;
    },
    acquireFrameScratch(jointCount: number): Float32Array {
      const requiredFloats = Math.max(16, (jointCount | 0) * 16);
      const slot = frameCursor++;
      const existing = frameSlots[slot];
      if (existing && existing.length === requiredFloats) {
        reuseCount += 1;
        return existing;
      }
      const next = new Float32Array(requiredFloats);
      allocationCount += 1;
      frameSlots[slot] = next;
      return next;
    },
    beginFrame(): void {
      frameCursor = 0;
    },
    clear(): void {
      stringBuffers.clear();
      frameSlots.length = 0;
      frameCursor = 0;
    }
  };
}

/** Create an epoch-keyed retained scene cache for compiler & frame loop reuse. */
export function createRetainedSceneCache(): RetainedSceneCache {
  const epochs: SceneMutationEpochs = {
    topologyEpoch: 0,
    transformEpoch: 0,
    materialEpoch: 0,
    lightEpoch: 0,
    cameraEpoch: 0
  };

  const camera: RetainedCameraMatrices = {
    view: new Float32Array(IDENTITY_MAT4),
    projection: new Float32Array(IDENTITY_MAT4),
    viewProjection: new Float32Array(IDENTITY_MAT4),
    position: new Float32Array(3),
    cameraEpoch: 0
  };

  const skinning = createSkinningScratchPool();

  const stats: RetainedSceneCacheStats = {
    flattenBuilds: 0,
    flattenHits: 0,
    labelBuilds: 0,
    labelHits: 0,
    drawListRebuilds: 0,
    staticFrameHits: 0,
    cameraOnlyHits: 0,
    transformSyncHits: 0,
    fullRebuildHits: 0
  };

  let cachedSourceNodes: readonly unknown[] | null = null;
  let cachedFlattenTopologyEpoch = -1;
  let cachedFlattened: readonly unknown[] | null = null;

  let cachedLabelSourceNodes: readonly unknown[] | null = null;
  let cachedLabelTopologyEpoch = -1;
  let cachedLabelMetadata: RetainedLabelMetadata<unknown> | null = null;

  let drawList: RetainedSceneDrawList | null = null;

  return {
    epochs,
    camera,
    skinning,
    stats,

    bumpTopology(): number {
      epochs.topologyEpoch += 1;
      cachedFlattened = null;
      cachedLabelMetadata = null;
      return epochs.topologyEpoch;
    },
    bumpTransform(): number {
      epochs.transformEpoch += 1;
      return epochs.transformEpoch;
    },
    bumpMaterial(): number {
      epochs.materialEpoch += 1;
      return epochs.materialEpoch;
    },
    bumpLight(): number {
      epochs.lightEpoch += 1;
      return epochs.lightEpoch;
    },
    bumpCamera(): number {
      epochs.cameraEpoch += 1;
      return epochs.cameraEpoch;
    },
    invalidateAll(): void {
      epochs.topologyEpoch += 1;
      epochs.transformEpoch += 1;
      epochs.materialEpoch += 1;
      epochs.lightEpoch += 1;
      epochs.cameraEpoch += 1;
      cachedSourceNodes = null;
      cachedFlattened = null;
      cachedLabelSourceNodes = null;
      cachedLabelMetadata = null;
      drawList = null;
    },

    getFlattenedNodes<T>(
      sourceNodes: readonly T[],
      flattenFn: (nodes: readonly T[]) => readonly T[]
    ): readonly T[] {
      if (
        cachedFlattened !== null &&
        cachedSourceNodes === sourceNodes &&
        cachedFlattenTopologyEpoch === epochs.topologyEpoch
      ) {
        stats.flattenHits += 1;
        return cachedFlattened as readonly T[];
      }
      const next = flattenFn(sourceNodes);
      cachedSourceNodes = sourceNodes;
      cachedFlattenTopologyEpoch = epochs.topologyEpoch;
      cachedFlattened = next;
      stats.flattenBuilds += 1;
      return next;
    },

    getLabelMetadata<T>(
      sourceNodes: readonly T[],
      flattenFn: (nodes: readonly T[]) => readonly T[],
      isDomLabel: (node: T) => boolean,
      isAccessibleDomLabel: (node: T) => boolean,
      isSdfText: (node: T) => boolean
    ): RetainedLabelMetadata<T> {
      if (
        cachedLabelMetadata !== null &&
        cachedLabelSourceNodes === sourceNodes &&
        cachedLabelTopologyEpoch === epochs.topologyEpoch
      ) {
        stats.labelHits += 1;
        return cachedLabelMetadata as RetainedLabelMetadata<T>;
      }
      const flat = this.getFlattenedNodes(sourceNodes, flattenFn);
      const labelNodes: T[] = [];
      const accessibleDom: T[] = [];
      const sdfTexts: T[] = [];
      for (let i = 0; i < flat.length; i += 1) {
        const node = flat[i]!;
        if (isDomLabel(node)) {
          labelNodes.push(node);
          if (isAccessibleDomLabel(node)) accessibleDom.push(node);
        } else if (isSdfText(node)) {
          sdfTexts.push(node);
        }
      }
      const meta: RetainedLabelMetadata<T> = { labelNodes, accessibleDom, sdfTexts };
      cachedLabelSourceNodes = sourceNodes;
      cachedLabelTopologyEpoch = epochs.topologyEpoch;
      cachedLabelMetadata = meta;
      stats.labelBuilds += 1;
      return meta;
    },

    buildDrawList(descriptors: readonly RetainedDrawItemDescriptor[]): RetainedSceneDrawList {
      drawList = buildRetainedDrawList(descriptors, epochs, drawList);
      stats.drawListRebuilds += 1;
      return drawList;
    },

    getDrawList(): RetainedSceneDrawList | null {
      return drawList;
    },

    isDrawListValid(): boolean {
      return (
        drawList !== null &&
        drawList.topologyEpoch === epochs.topologyEpoch &&
        drawList.materialEpoch === epochs.materialEpoch &&
        drawList.lightEpoch === epochs.lightEpoch
      );
    },

    clearDrawList(): void {
      drawList = null;
    },

    syncDynamicTransforms(reader: DynamicTransformReader): DynamicTransformSyncResult {
      if (!drawList || !this.isDrawListValid()) {
        return INVALIDATED_SYNC_RESULT;
      }
      const result = syncDynamicTransforms(drawList, reader);
      if (result.status === "invalidated") {
        drawList = null;
        return result;
      }
      if (result.status === "updated") {
        epochs.transformEpoch += 1;
        drawList.transformEpoch = epochs.transformEpoch;
        stats.transformSyncHits += 1;
      }
      return result;
    },

    syncCameraMatrices(
      view: ArrayLike<number>,
      projection: ArrayLike<number>,
      viewProjection: ArrayLike<number>,
      position: ArrayLike<number>
    ): boolean {
      const changed = syncRetainedCameraMatrices(camera, view, projection, viewProjection, position);
      if (changed) {
        epochs.cameraEpoch = camera.cameraEpoch;
        if (drawList) drawList.cameraEpoch = epochs.cameraEpoch;
      }
      return changed;
    },

    dispose(): void {
      cachedSourceNodes = null;
      cachedFlattened = null;
      cachedLabelSourceNodes = null;
      cachedLabelMetadata = null;
      drawList = null;
      skinning.clear();
    }
  };
}
