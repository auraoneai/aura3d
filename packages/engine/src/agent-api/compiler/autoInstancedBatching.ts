// BATCH-1 compiler auto-instancing: coalesces strictly static, non-addressable
// leaf triangle primitives that share geometry buffers and material into one
// instanced RenderItem per frame (with per-scene instanced-material and batch
// caches). Extracted unchanged from compileScene.ts (max-file-lines gate).

import type { AuraPrimitiveNode, AuraSceneNode } from "../nodes/types.js";
import type { RenderItem, RenderSource } from "@aura3d/rendering";
import { InstancedPBRMaterial, InstancedUnlitMaterial, PBRMaterial, UnlitMaterial, packedLoopMemberFor } from "@aura3d/rendering";
import { mountedRootOf } from "./mountedRoots.js";
import { applyNodeMaterialExtras } from "../../production-runtime/ModelMaterialOverrides.js";
import { applyMaterialShadingFlags } from "./materialShadingFlags.js";
import { applyMaterialStandardSlots } from "./materialStandardSlots.js";
import { withAdvancedLightingOrigin } from "./advancedLightingBridge.js";
import { createProductionPrimitiveMaterial } from "./primitives.js";
import type { CompiledSceneImpl } from "./compileScene.js";

const COMPILER_AUTO_INSTANCED_SYMBOL = Symbol.for("aura3d.compilerAutoInstanced");
const STATIC_INSTANCE_TRANSFORMS_SYMBOL = Symbol.for("aura3d.staticInstanceTransforms");
const STATIC_INSTANCE_BATCH_SYMBOL = Symbol.for("aura3d.staticInstanceBatch");
const STATIC_INSTANCE_REVISION_SYMBOL = Symbol.for("aura3d.staticInstanceRevision");
const AUTO_INSTANCED_IDENTITY_MATRIX = new Float32Array([
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1
]);
const AUTO_INSTANCED_SENTINEL_TRANSFORMS = [{}] as const;

export interface AutoStaticInstanceBatchDescriptor {
  readonly batchId: string;
  readonly instanceCount: number;
  readonly sourceRevision: number;
  readonly matrices: Float32Array;
  readonly colors?: Float32Array;
  readonly hasColors: boolean;
  readonly worldBoundsMin: Float32Array;
  readonly worldBoundsMax: Float32Array;
  readonly matrixBuffer: unknown;
  readonly colorBuffer?: unknown;
  dispose(): void;
}

interface AutoInstancedBatchRecord {
  readonly batchId: string;
  sourceRevision: number;
  transforms: Float32Array;
  descriptor: AutoStaticInstanceBatchDescriptor;
  item: RenderItem;
  geometry: RenderItem["geometry"];
  material: InstancedPBRMaterial | InstancedUnlitMaterial;
}

interface AutoInstancedSceneState {
  readonly materials: Map<PBRMaterial | UnlitMaterial, InstancedPBRMaterial | InstancedUnlitMaterial>;
  readonly batches: Map<string, AutoInstancedBatchRecord>;
  readonly objectIds: WeakMap<object, number>;
  nextId: number;
}

const autoInstancedSceneStates = new WeakMap<object, AutoInstancedSceneState>();
const attachedStaticDescriptors = new WeakMap<Float32Array, AutoStaticInstanceBatchDescriptor>();
let nextAttachedStaticBatchId = 1;

function computeBoundsFromPackedMatrices(
  matrices: Float32Array,
  bounds?: { readonly min: ArrayLike<number>; readonly max: ArrayLike<number> }
): { readonly worldBoundsMin: Float32Array; readonly worldBoundsMax: Float32Array } {
  const minOut = new Float32Array(3);
  const maxOut = new Float32Array(3);
  const len = matrices.length;
  if (len < 16) return { worldBoundsMin: minOut, worldBoundsMax: maxOut };
  const bMinX = bounds ? bounds.min[0]! : -0.5, bMinY = bounds ? bounds.min[1]! : -0.5, bMinZ = bounds ? bounds.min[2]! : -0.5;
  const bMaxX = bounds ? bounds.max[0]! : 0.5, bMaxY = bounds ? bounds.max[1]! : 0.5, bMaxZ = bounds ? bounds.max[2]! : 0.5;
  const cx = (bMinX + bMaxX) * 0.5, cy = (bMinY + bMaxY) * 0.5, cz = (bMinZ + bMaxZ) * 0.5;
  const hx = Math.max(0, (bMaxX - bMinX) * 0.5), hy = Math.max(0, (bMaxY - bMinY) * 0.5), hz = Math.max(0, (bMaxZ - bMinZ) * 0.5);
  let minX = Number.POSITIVE_INFINITY, minY = Number.POSITIVE_INFINITY, minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY, maxY = Number.NEGATIVE_INFINITY, maxZ = Number.NEGATIVE_INFINITY;
  for (let o = 0; o + 16 <= len; o += 16) {
    const a0 = matrices[o]!, a1 = matrices[o + 1]!, a2 = matrices[o + 2]!;
    const a4 = matrices[o + 4]!, a5 = matrices[o + 5]!, a6 = matrices[o + 6]!;
    const a8 = matrices[o + 8]!, a9 = matrices[o + 9]!, a10 = matrices[o + 10]!;
    const wx = a0 * cx + a4 * cy + a8 * cz + matrices[o + 12]!;
    const wy = a1 * cx + a5 * cy + a9 * cz + matrices[o + 13]!;
    const wz = a2 * cx + a6 * cy + a10 * cz + matrices[o + 14]!;
    const ex = Math.abs(a0) * hx + Math.abs(a4) * hy + Math.abs(a8) * hz;
    const ey = Math.abs(a1) * hx + Math.abs(a5) * hy + Math.abs(a9) * hz;
    const ez = Math.abs(a2) * hx + Math.abs(a6) * hy + Math.abs(a10) * hz;
    if (wx - ex < minX) minX = wx - ex;
    if (wx + ex > maxX) maxX = wx + ex;
    if (wy - ey < minY) minY = wy - ey;
    if (wy + ey > maxY) maxY = wy + ey;
    if (wz - ez < minZ) minZ = wz - ez;
    if (wz + ez > maxZ) maxZ = wz + ez;
  }
  minOut[0] = minX; minOut[1] = minY; minOut[2] = minZ;
  maxOut[0] = maxX; maxOut[1] = maxY; maxOut[2] = maxZ;
  return { worldBoundsMin: minOut, worldBoundsMax: maxOut };
}

function createAutoStaticDescriptor(
  batchId: string,
  sourceRevision: number,
  matrices: Float32Array,
  colors: Float32Array | undefined,
  bounds?: { readonly min: ArrayLike<number>; readonly max: ArrayLike<number> }
): AutoStaticInstanceBatchDescriptor {
  const { worldBoundsMin, worldBoundsMax } = computeBoundsFromPackedMatrices(matrices, bounds);
  const descriptor: AutoStaticInstanceBatchDescriptor = {
    batchId,
    instanceCount: Math.floor(matrices.length / 16),
    sourceRevision,
    matrices,
    ...(colors ? { colors } : {}),
    hasColors: colors !== undefined,
    worldBoundsMin,
    worldBoundsMax,
    matrixBuffer: null,
    dispose(): void {
      attachedStaticDescriptors.delete(matrices);
    }
  };
  Object.defineProperty(matrices, STATIC_INSTANCE_TRANSFORMS_SYMBOL, { value: true, configurable: true });
  Object.defineProperty(matrices, STATIC_INSTANCE_REVISION_SYMBOL, { value: sourceRevision, configurable: true });
  Object.defineProperty(matrices, STATIC_INSTANCE_BATCH_SYMBOL, { value: descriptor, configurable: true });
  if (colors) {
    Object.defineProperty(colors, STATIC_INSTANCE_REVISION_SYMBOL, { value: sourceRevision, configurable: true });
    Object.defineProperty(colors, STATIC_INSTANCE_BATCH_SYMBOL, { value: descriptor, configurable: true });
  }
  attachedStaticDescriptors.set(matrices, descriptor);
  return descriptor;
}

/**
 * Ensure an already-instanced static item (such as `forest`'s `instances.cylinder`,
 * `instances.cone`, and `instances.sphere`) carries a cached `StaticInstanceBatch`
 * descriptor in O(1) on repeat frames without re-packing or mutating enumerable keys.
 */
function ensureStaticInstancedItemDescriptor(item: RenderItem): void {
  const transforms = item.instanceTransforms;
  if (!(transforms instanceof Float32Array) || transforms.length < 16) return;
  if ((transforms as unknown as Record<symbol, unknown>)[STATIC_INSTANCE_TRANSFORMS_SYMBOL] !== true) return;
  let descriptor = attachedStaticDescriptors.get(transforms);
  if (!descriptor) {
    const existingBatch = (transforms as unknown as Record<symbol, unknown>)[STATIC_INSTANCE_BATCH_SYMBOL] as AutoStaticInstanceBatchDescriptor | undefined;
    if (existingBatch) {
      descriptor = existingBatch;
      attachedStaticDescriptors.set(transforms, existingBatch);
    } else {
      const existingRevision = (transforms as unknown as Record<symbol, unknown>)[STATIC_INSTANCE_REVISION_SYMBOL];
      const revision = typeof existingRevision === "number" ? existingRevision : 1;
      const colors = item.instanceColors instanceof Float32Array ? item.instanceColors : undefined;
      descriptor = createAutoStaticDescriptor(
        item.label ?? `static-instanced-${nextAttachedStaticBatchId++}`,
        revision,
        transforms,
        colors,
        item.geometry?.bounds
      );
    }
  }
  if ((item as unknown as Record<symbol, unknown>)[STATIC_INSTANCE_BATCH_SYMBOL] !== descriptor) {
    Object.defineProperty(item, STATIC_INSTANCE_BATCH_SYMBOL, { value: descriptor, configurable: true });
    Object.defineProperty(item, STATIC_INSTANCE_REVISION_SYMBOL, { value: descriptor.sourceRevision, configurable: true });
  }
}

function getAutoInstancedSceneState(owner: object): AutoInstancedSceneState {
  let state = autoInstancedSceneStates.get(owner);
  if (!state) {
    state = {
      materials: new Map(),
      batches: new Map(),
      objectIds: new WeakMap(),
      nextId: 1
    };
    autoInstancedSceneStates.set(owner, state);
  }
  return state;
}

function autoInstancedObjectId(state: AutoInstancedSceneState, target: object | null | undefined): number {
  if (!target) return 0;
  let id = state.objectIds.get(target);
  if (id === undefined) {
    id = state.nextId;
    state.nextId += 1;
    state.objectIds.set(target, id);
  }
  return id;
}

export function clearAutoInstancedBatches(owner: object): void {
  const state = autoInstancedSceneStates.get(owner);
  if (!state) return;
  for (const record of state.batches.values()) {
    record.descriptor.dispose();
  }
  state.batches.clear();
}

export function disposeAutoInstancedSceneState(owner: object): void {
  const state = autoInstancedSceneStates.get(owner);
  if (!state) return;
  autoInstancedSceneStates.delete(owner);
  for (const record of state.batches.values()) {
    record.descriptor.dispose();
  }
  state.batches.clear();
  const failures: unknown[] = [];
  for (const instanced of state.materials.values()) {
    try {
      instanced.dispose();
    } catch (error) {
      failures.push(error);
    }
  }
  state.materials.clear();
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, "Auto-instanced material cleanup failed");
}

function matrix3x3Determinant(m: readonly number[] | Float32Array): number {
  const m00 = m[0] ?? 0, m01 = m[4] ?? 0, m02 = m[8] ?? 0;
  const m10 = m[1] ?? 0, m11 = m[5] ?? 0, m12 = m[9] ?? 0;
  const m20 = m[2] ?? 0, m21 = m[6] ?? 0, m22 = m[10] ?? 0;
  return m00 * (m11 * m22 - m12 * m21) - m01 * (m10 * m22 - m12 * m20) + m02 * (m10 * m21 - m11 * m20);
}

function isFiniteMat4WithPositiveDet(m: readonly number[] | Float32Array | undefined): m is readonly number[] | Float32Array {
  if (!m || m.length !== 16) return false;
  for (let i = 0; i < 16; i += 1) {
    const v = m[i]!;
    if (!Number.isFinite(v)) return false;
  }
  const det = matrix3x3Determinant(m);
  return Number.isFinite(det) && det > 1e-12;
}

function isAutoBatchableMaterial(material: RenderItem["material"]): material is PBRMaterial | UnlitMaterial {
  if (!material) return false;
  const proto = Object.getPrototypeOf(material);
  if (proto !== PBRMaterial.prototype && proto !== UnlitMaterial.prototype) return false;
  const stdMat = material as PBRMaterial | UnlitMaterial;
  if (stdMat.disposed) return false;
  if (stdMat.renderState.blend) return false;
  if (stdMat.renderState.blendMode !== undefined && stdMat.renderState.blendMode !== "opaque") return false;
  if ((stdMat as { readonly clipping?: unknown }).clipping !== undefined) return false;
  if (stdMat instanceof PBRMaterial) {
    if (stdMat.requiredAttributes.includes("a_uv")) return false;
    if (Number(stdMat.getParameter("u_transmissionFactor") ?? 0) > 0) return false;
    if (Number(stdMat.getParameter("u_diffuseTransmissionFactor") ?? 0) > 0) return false;
    if (Number(stdMat.getParameter("u_volumeThicknessFactor") ?? 0) > 0) return false;
  }
  return true;
}

function getOrCreateAutoInstancedMaterial(
  state: AutoInstancedSceneState,
  sourceMaterial: PBRMaterial | UnlitMaterial,
  node: AuraPrimitiveNode
): InstancedPBRMaterial | InstancedUnlitMaterial | undefined {
  const existing = state.materials.get(sourceMaterial);
  if (existing && !existing.disposed) return existing;
  const created = createProductionPrimitiveMaterial({
    ...node,
    name: undefined,
    instances: AUTO_INSTANCED_SENTINEL_TRANSFORMS
  });
  if (!(created instanceof InstancedPBRMaterial || created instanceof InstancedUnlitMaterial)) {
    created.dispose();
    return undefined;
  }
  applyNodeMaterialExtras(created, node.material, node.instanceColorTarget);
  applyMaterialShadingFlags(created, node.material); // r187 parity (s04): flatShading
  applyMaterialStandardSlots(created, node.material); // r187 parity (s08): displacementMap, alphaMap, lightMap
  state.materials.set(sourceMaterial, created);
  return created;
}

/**
 * BATCH-1 Step A2–A3: Coalesce K >= 2 strictly static, non-addressable leaf
 * triangle primitives sharing `(Geometry buffers, Material, castShadow,
 * receiveShadow, layerMask, renderOrder, bloomWeight)` into a single instanced
 * `RenderItem` while keeping every runtime-handle node (`app.nodes`) unbatched.
 * `hasRuntimeHandle` is supplied by the caller (compiler/ may not value-import app/).
 */
export function coalesceStaticPrimitiveRenderItems(
  impl: Pick<CompiledSceneImpl, "primitiveEntries" | "actorEntries" | "itemCache"> & Partial<Pick<CompiledSceneImpl, "batchSceneClipping" | "mountCtx" | "liveNodes">>,
  source: RenderSource,
  items: readonly RenderItem[],
  hasRuntimeHandle: (node: AuraSceneNode) => boolean,
  isVolatile: (node: AuraSceneNode) => boolean
): RenderItem[] {
  if (items.length < 2 || impl.primitiveEntries.length < 2) {
    if (items.length === 1 && items[0]!.instanceTransforms !== undefined) {
      ensureStaticInstancedItemDescriptor(items[0]!);
    }
    return items as RenderItem[];
  }
  if (source.staticBatching === false || impl.batchSceneClipping) return items as RenderItem[];
  if (impl.mountCtx && !impl.mountCtx.flags.on("A3D_QR_CORE_GENERATOR")) return items as RenderItem[];
  // Motion blur alone reads velocity after the scene is drawn: what stands still, a batch included, takes it from the depth.
  if (impl.liveNodes?.some((n) => n.kind === "effect" && n.effect === "anti-alias" && n.mode === "taa")) {
    return items as RenderItem[];
  }

  const state = getAutoInstancedSceneState(impl);
  interface CandidateMember {
    readonly itemIndex: number;
    readonly item: RenderItem;
    readonly node: AuraPrimitiveNode;
    readonly material: PBRMaterial | UnlitMaterial;
  }
  const groups = new Map<string, CandidateMember[]>();
  let lastGroupKey: string | undefined, lastGroupedIndex = -2, groupStart = 0;

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]!;
    if (item.instanceTransforms !== undefined) {
      ensureStaticInstancedItemDescriptor(item);
      continue;
    }
    const label = item.label ?? "";
    const match = /^primitive-(\d+):/.exec(label);
    if (!match) continue;
    const entry = impl.primitiveEntries[Number(match[1])];
    const node = entry?.node;
    if (!entry || !node || node.kind !== "primitive") continue;
    if (
      node.runtime?.id !== undefined ||
      hasRuntimeHandle(node) ||
      mountedRootOf(node) !== undefined ||
      (node as { readonly visible?: boolean }).visible === false ||
      node.instances !== undefined ||
      node.instanceColors !== undefined ||
      node.lod !== undefined ||
      node.text3D !== undefined ||
      node.animation !== undefined ||
      node.interaction !== undefined ||
      node.physics !== undefined ||
      isVolatile(node) ||
      isVolatileItem(item)
    ) {
      continue;
    }
    const lightingNode = node as {
      readonly lightmap?: unknown;
      readonly reflectionProbe?: unknown;
      readonly irradianceVolume?: unknown;
    };
    if (
      lightingNode.lightmap !== undefined ||
      lightingNode.reflectionProbe !== undefined ||
      lightingNode.irradianceVolume !== undefined
    ) {
      continue;
    }
    if (
      item.instanceTransforms !== undefined ||
      item.instanceColors !== undefined ||
      item.instanceAttributes !== undefined ||
      item.instanceEmissive !== undefined ||
      item.onBeforeRender !== undefined ||
      item.drawRange !== undefined ||
      item.geometryMatrix !== undefined ||
      item.frustumCulled === false ||
      item.onAfterRender !== undefined || item.onBeforeShadow !== undefined || item.onAfterShadow !== undefined ||
      item.inheritedClipping !== undefined ||
      item.globalClipping !== undefined ||
      item.materialClipping !== undefined ||
      item.depthOutput !== undefined ||
      item.cubeCameraEnvMap !== undefined ||
      item.environmentCube !== undefined ||
      item.shadowGeometry !== undefined ||
      packedLoopMemberFor(item) !== undefined
    ) {
      continue;
    }
    const geo = item.geometry;
    if (
      !geo ||
      geo.topology !== "triangles" ||
      (geo.groups?.length ?? 0) > 0 ||
      geo.drawRange !== undefined ||
      (geo.morphTargets?.length ?? 0) > 0 ||
      geo.additionalVertexBuffers.length > 0 ||
      !isFiniteMat4WithPositiveDet(item.modelMatrix) ||
      !isAutoBatchableMaterial(item.material)
    ) {
      continue;
    }

    const vbId = autoInstancedObjectId(state, geo.vertexBuffer);
    const ibId = autoInstancedObjectId(state, geo.indexBuffer);
    const matId = autoInstancedObjectId(state, item.material);
    const baseKey = `${vbId}:${ibId}:${matId}:${item.castShadow !== false ? 1 : 0}:${item.receiveShadow !== false ? 1 : 0}:${item.layerMask ?? 1}:${item.renderOrder ?? 0}:${item.bloomWeight ?? 1}:${item.includeInAutoFrame === true ? 1 : 0}`;
    // Explicit groups preserve submission order. Only merge adjacent opaque
    // members and never fold a sibling across a different group or callback.
    let groupKey = baseKey;
    if (item.bundleGroup) {
      const key = `${baseKey}:group:${autoInstancedObjectId(state, item.bundleGroup)}`;
      if (lastGroupKey !== key || lastGroupedIndex !== i - 1) groupStart = i;
      lastGroupedIndex = i;
      lastGroupKey = key;
      groupKey = `${key}:${groupStart}`;
    }
    let bucket = groups.get(groupKey);
    if (!bucket) {
      bucket = [];
      groups.set(groupKey, bucket);
    }
    bucket.push({ itemIndex: i, item, node, material: item.material });
  }

  let hasMergedGroup = false;
  for (const bucket of groups.values()) {
    if (bucket.length >= 2) {
      hasMergedGroup = true;
      break;
    }
  }
  if (!hasMergedGroup) return items as RenderItem[];

  const skipIndices = new Uint8Array(items.length);
  const replacements = new Map<number, RenderItem>();

  for (const [groupKey, bucket] of groups) {
    if (bucket.length < 2) continue;
    const leader = bucket[0]!;
    const instancedMaterial = getOrCreateAutoInstancedMaterial(state, leader.material, leader.node);
    if (!instancedMaterial) continue;

    const count = bucket.length;
    const prevRecord = state.batches.get(groupKey);
    let transforms: Float32Array;
    let sourceRevision = prevRecord ? prevRecord.sourceRevision : 1;
    let transformsChanged = true;
    if (prevRecord && prevRecord.transforms.length === count * 16) {
      let unchanged = true;
      for (let mIdx = 0; mIdx < count && unchanged; mIdx += 1) {
        const src = bucket[mIdx]!.item.modelMatrix!;
        const base = mIdx * 16;
        for (let k = 0; k < 16; k += 1) {
          if (prevRecord.transforms[base + k] !== Math.fround(src[k]!)) {
            unchanged = false;
            break;
          }
        }
      }
      if (unchanged) {
        transforms = prevRecord.transforms;
        transformsChanged = false;
      } else {
        sourceRevision = prevRecord.sourceRevision + 1;
        transforms = new Float32Array(count * 16);
        for (let mIdx = 0; mIdx < count; mIdx += 1) {
          transforms.set(bucket[mIdx]!.item.modelMatrix!, mIdx * 16);
        }
      }
    } else {
      if (prevRecord) sourceRevision = prevRecord.sourceRevision + 1;
      transforms = new Float32Array(count * 16);
      for (let mIdx = 0; mIdx < count; mIdx += 1) {
        transforms.set(bucket[mIdx]!.item.modelMatrix!, mIdx * 16);
      }
    }

    let batchedItem: RenderItem;
    if (
      prevRecord &&
      !transformsChanged &&
      prevRecord.transforms === transforms &&
      prevRecord.geometry === leader.item.geometry &&
      prevRecord.material === instancedMaterial
    ) {
      batchedItem = prevRecord.item;
    } else {
      const batchId = prevRecord?.batchId ?? `auto-instanced:${groupKey}`;
      if (prevRecord) prevRecord.descriptor.dispose();
      const descriptor = createAutoStaticDescriptor(
        batchId,
        sourceRevision,
        transforms,
        undefined,
        leader.item.geometry?.bounds
      );
      batchedItem = withAdvancedLightingOrigin({
        geometry: leader.item.geometry,
        material: instancedMaterial,
        modelMatrix: AUTO_INSTANCED_IDENTITY_MATRIX,
        instanceTransforms: transforms,
        label: leader.item.label,
        ...(leader.item.bundleGroup ? { bundleGroup: leader.item.bundleGroup } : {}),
        castShadow: leader.item.castShadow,
        receiveShadow: leader.item.receiveShadow,
        includeInAutoFrame: leader.item.includeInAutoFrame,
        ...(leader.item.renderOrder === undefined ? {} : { renderOrder: leader.item.renderOrder }),
        ...(leader.item.layerMask === undefined ? {} : { layerMask: leader.item.layerMask }),
        ...(leader.item.bloomWeight === undefined ? {} : { bloomWeight: leader.item.bloomWeight }),
        ...(leader.item.userData === undefined ? {} : { userData: leader.item.userData }),
        [COMPILER_AUTO_INSTANCED_SYMBOL]: true
      } as RenderItem, leader.node);
      Object.defineProperty(batchedItem, STATIC_INSTANCE_BATCH_SYMBOL, { value: descriptor, configurable: true });
      Object.defineProperty(batchedItem, STATIC_INSTANCE_REVISION_SYMBOL, { value: sourceRevision, configurable: true });
      state.batches.set(groupKey, {
        batchId,
        sourceRevision,
        transforms,
        descriptor,
        item: batchedItem,
        geometry: leader.item.geometry,
        material: instancedMaterial
      });
    }

    replacements.set(leader.itemIndex, batchedItem);
    for (let mIdx = 1; mIdx < count; mIdx += 1) {
      skipIndices[bucket[mIdx]!.itemIndex] = 1;
    }
  }

  if (replacements.size === 0) return items as RenderItem[];
  const output: RenderItem[] = [];
  for (let i = 0; i < items.length; i += 1) {
    if (skipIndices[i]) continue;
    output.push(replacements.get(i) ?? items[i]!);
  }
  return output;
}

/** Items whose content changes every frame without a node version bump. */
export function isVolatileItem(item: RenderItem): boolean {
  return item.skinning !== undefined || (item.morphTargets?.length ?? 0) > 0 || (item.morphWeights?.length ?? 0) > 0;
}
