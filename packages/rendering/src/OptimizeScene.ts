import type { RenderItem, RenderMaterial } from "./ForwardPass";
import type { StaticBatchOptions, StaticBatchResult } from "./SceneOptimization";
import { geometryContentKey, materialSnapshotKey } from "./batching/ContentKeys";
import { MaterialInstance } from "./MaterialInstance";

export interface SceneOptimizationInput extends RenderItem {
  readonly sourceId: string | number;
  readonly material: RenderMaterial;
  readonly animated?: boolean;
  readonly transparent?: boolean;
  readonly static?: boolean;
}

export interface OptimizedScene extends StaticBatchResult {
  /** Map draw and instance indices back to application pick IDs. */
  readonly sourceIds: readonly (readonly (string | number)[])[];
  readonly locations: ReadonlyMap<string | number, { readonly draw: number; readonly instance: number }>;
  /** Original draw order and resource identity, including items left unbatched. */
  restore(): readonly SceneOptimizationInput[];
}

const supported = new Set(["sourceId", "geometry", "material", "modelMatrix", "label", "animated", "transparent",
  "static", "castShadow", "receiveShadow", "layerMask", "renderOrder", "frustumCulled"]);

function signature(item: SceneOptimizationInput): string | undefined {
  const { geometry, material } = item;
  const base = material instanceof MaterialInstance ? material.baseMaterial : material;
  if (item.static === false || item.animated || item.transparent || base.renderState.blend ||
      geometry.morphTargets?.length || geometry.groups?.length || geometry.drawRange ||
      Object.keys(item).some(key => !supported.has(key))) return;
  for (const stream of geometry.vertexBuffer.format.streams) {
    const buffer = geometry.getVertexBuffer(stream.slot);
    if (buffer.borrowedBounds || stream.stepMode === "instance" || (buffer.usageHint && buffer.usageHint !== "static")) return;
  }
  // Unlike color-varying batch planners, this path never elides material parameters.
  return JSON.stringify([geometryContentKey(geometry), geometry.bounds, materialSnapshotKey(material),
    item.castShadow, item.receiveShadow, item.layerMask, item.renderOrder, item.frustumCulled]);
}

const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as const;

/**
 * Plan attribute-instanced draws over static resources. Re-run after changing
 * geometry or material contents. Uniform-only shaders can split a logical draw
 * at their hardware limit. Pass maxInstancesPerBatch to bound the plan itself.
 */
export function optimizeScene(inputs: readonly SceneOptimizationInput[], options: StaticBatchOptions = {}): OptimizedScene {
  const limit = options.maxInstancesPerBatch ?? 65535;
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("Invalid maxInstancesPerBatch");
  const originals = inputs.slice();
  const ids = new Set<string | number>();
  const groups: SceneOptimizationInput[][] = [];
  const active = new Map<string, SceneOptimizationInput[]>();
  for (const item of originals) {
    if (ids.has(item.sourceId)) throw new Error("Duplicate scene sourceId");
    ids.add(item.sourceId);
    if (item.modelMatrix && (item.modelMatrix.length !== 16 || !item.modelMatrix.every(Number.isFinite))) {
      throw new RangeError("Expected a finite model matrix");
    }
    const key = signature(item);
    let group = key === undefined ? undefined : active.get(key);
    if (!group || group.length === limit) {
      group = [];
      if (key !== undefined) active.set(key, group);
      groups.push(group);
    }
    group.push(item);
  }
  const locations = new Map<string | number, { draw: number; instance: number }>();
  const sourceIds = groups.map((group, draw) => Object.freeze(group.map(({ sourceId }, instance) => {
    locations.set(sourceId, Object.freeze({ draw, instance }));
    return sourceId;
  })));
  let batches = 0;
  const renderItems = groups.map((group, draw): RenderItem => {
    const first = group[0]!;
    if (group.length === 1) return first;
    batches++;
    const transforms = new Float32Array(group.length * 16);
    group.forEach((item, index) => transforms.set(item.modelMatrix ?? identity, index * 16));
    return {
      geometry: first.geometry, material: first.material, instanceTransforms: transforms,
      label: `${options.labelPrefix ?? "static-batch"}-${draw}`, castShadow: first.castShadow,
      receiveShadow: first.receiveShadow, renderOrder: first.renderOrder,
      frustumCulled: first.frustumCulled, layerMask: first.layerMask
    };
  });
  return {
    renderItems, sourceIds: Object.freeze(sourceIds), locations, restore: () => originals.slice(),
    logicalItems: inputs.length, submittedItems: groups.length, batches,
    unbatchedItems: groups.length - batches, maxInstancesPerBatch: limit,
    drawCallReduction: inputs.length - groups.length
  };
}
