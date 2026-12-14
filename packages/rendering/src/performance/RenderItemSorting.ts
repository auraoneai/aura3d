export type RenderQueueBucket = "opaque" | "transmission" | "mask" | "transparent";

export interface RenderQueueSortItem<T = unknown> {
  readonly item: T;
  readonly bucket: RenderQueueBucket;
  readonly depth: number;
  readonly pipelineKey?: string;
  readonly batchKey?: string;
  readonly instanceCount?: number;
  readonly renderOrder?: number;
  /** C-04 (§6.8): sub-order inside the transparent bucket — 0 = sorted back-to-front group (alpha/premultiplied/custom), 1 = unordered group drawn after it (additive/multiply). */
  readonly blendRank?: number;
}

export type RenderQueueComparator<T = unknown> = (
  left: RenderQueueSortItem<T>,
  right: RenderQueueSortItem<T>
) => number;

export interface RenderQueueSortOptions {
  readonly transparentBackToFront?: boolean;
  readonly opaqueFrontToBack?: boolean;
  readonly groupOpaqueByPipeline?: boolean;
  /** When `false`, preserve submission order instead of sorting (three.js `renderer.sortObjects`). Defaults to `true`. */
  readonly sortObjects?: boolean;
  /** Custom comparator for non-transparent buckets (three.js `setOpaqueSort`). Ties fall back to submission order. */
  readonly opaqueSort?: RenderQueueComparator | null;
  /** Custom comparator for the transparent bucket (three.js `setTransparentSort`). Ties fall back to submission order. */
  readonly transparentSort?: RenderQueueComparator | null;
}

export type RenderQueueSortOptionsFor<T> = Omit<RenderQueueSortOptions, "opaqueSort" | "transparentSort"> & {
  readonly opaqueSort?: RenderQueueComparator<T> | null;
  readonly transparentSort?: RenderQueueComparator<T> | null;
};

export interface RenderQueuePlan<T = unknown> {
  readonly items: readonly T[];
  readonly diagnostics: RenderQueueSortDiagnostics;
}

export interface RenderQueueSortDiagnostics {
  readonly total: number;
  readonly objectCount: number;
  readonly estimatedDrawCalls: number;
  readonly totalInstances: number;
  readonly batchableGroups: number;
  readonly largestBatch: number;
  readonly materialSwitches: number;
  readonly opaqueCount: number;
  readonly transmissionCount: number;
  readonly maskedCount: number;
  readonly transparentCount: number;
  readonly pipelineTransitions: number;
  readonly opaqueFrontToBack: boolean;
  readonly transparentBackToFront: boolean;
}

/**
 * Sort one queue with renderOrder first. A renderer that partitions the queue
 * into frame phases cannot honor an order that crosses those phase barriers.
 */
export function sortRenderQueueItems<T>(
  items: readonly RenderQueueSortItem<T>[],
  options: RenderQueueSortOptionsFor<T> = {}
): RenderQueuePlan<T> {
  const sortObjects = options.sortObjects ?? true;
  const opaqueFrontToBack = options.opaqueFrontToBack ?? true;
  const transparentBackToFront = options.transparentBackToFront ?? true;
  const groupOpaqueByPipeline = options.groupOpaqueByPipeline ?? false;
  const opaqueSort = options.opaqueSort ?? null;
  const transparentSort = options.transparentSort ?? null;
  const decorated = items.map((entry, index) => {
    validateRenderQueueItem(entry, index);
    return { ...entry, index };
  });

  if (sortObjects) {
    decorated.sort((left, right) => {
      const orderDelta = (left.renderOrder ?? 0) - (right.renderOrder ?? 0);
      if (orderDelta !== 0) return orderDelta;

      const bucketDelta = bucketRank(left.bucket) - bucketRank(right.bucket);
      if (bucketDelta !== 0) return bucketDelta;

      if (left.bucket === "transparent" || right.bucket === "transparent") {
        if (transparentSort) {
          const customDelta = transparentSort(left, right);
          if (Number.isFinite(customDelta) && customDelta !== 0) return customDelta;
          return left.index - right.index;
        }
        // C-04: additive/multiply draw after the back-to-front alpha group.
        const rankDelta = (left.blendRank ?? 0) - (right.blendRank ?? 0);
        if (rankDelta !== 0) return rankDelta;
        if (transparentBackToFront && (left.blendRank ?? 0) === 0) {
          const depthDelta = right.depth - left.depth;
          if (depthDelta !== 0) return depthDelta;
        }
        return left.index - right.index;
      }

      if (opaqueSort) {
        const customDelta = opaqueSort(left, right);
        if (Number.isFinite(customDelta) && customDelta !== 0) return customDelta;
        return left.index - right.index;
      }

      if (groupOpaqueByPipeline) {
        const pipelineDelta = pipelineKey(left).localeCompare(pipelineKey(right));
        if (pipelineDelta !== 0) return pipelineDelta;
      }

      if (opaqueFrontToBack) {
        const depthDelta = left.depth - right.depth;
        if (depthDelta !== 0) return depthDelta;
      }

      if (!groupOpaqueByPipeline && opaqueFrontToBack) {
        const pipelineDelta = pipelineKey(left).localeCompare(pipelineKey(right));
        if (pipelineDelta !== 0 && left.depth === right.depth) return pipelineDelta;
      }

      return left.index - right.index;
    });
  }

  return {
    items: decorated.map((entry) => entry.item),
    diagnostics: buildDiagnostics(decorated, opaqueFrontToBack, transparentBackToFront)
  };
}

export interface SortableRenderItem {
  readonly id: string;
  readonly materialBucket: RenderQueueBucket;
  readonly pipelineKey: string;
  readonly depth: number;
}

export function sortRenderItems(items: readonly SortableRenderItem[]): SortableRenderItem[] {
  return [...sortRenderQueueItems(items.map((item) => ({
    item,
    bucket: item.materialBucket,
    pipelineKey: item.pipelineKey,
    depth: item.depth
  })), { groupOpaqueByPipeline: true }).items];
}

function bucketRank(bucket: RenderQueueBucket): number {
  if (bucket === "opaque") return 0;
  // Masked depth/color must be available to the transmission backdrop.
  if (bucket === "mask") return 1;
  if (bucket === "transmission") return 2;
  return 3;
}

function validateRenderQueueItem(item: RenderQueueSortItem, index: number): void {
  if (!Number.isFinite(item.depth)) {
    throw new RangeError(`Render queue item ${index} depth must be finite.`);
  }
  if (item.renderOrder !== undefined && !Number.isFinite(item.renderOrder)) {
    throw new RangeError(`Render queue item ${index} renderOrder must be finite.`);
  }
  if (item.instanceCount !== undefined && (!Number.isInteger(item.instanceCount) || item.instanceCount <= 0)) {
    throw new RangeError(`Render queue item ${index} instanceCount must be a positive integer.`);
  }
}

function pipelineKey(item: RenderQueueSortItem): string {
  return item.pipelineKey ?? "";
}

function buildDiagnostics(
  items: readonly (RenderQueueSortItem & { readonly index: number })[],
  opaqueFrontToBack: boolean,
  transparentBackToFront: boolean
): RenderQueueSortDiagnostics {
  let pipelineTransitions = 0;
  let previousPipeline: string | undefined;
  const batchGroups = new Map<string, number>();
  let totalInstances = 0;
  for (const item of items) {
    const key = pipelineKey(item);
    if (previousPipeline !== undefined && previousPipeline !== key) pipelineTransitions += 1;
    previousPipeline = key;
    const instances = item.instanceCount ?? 1;
    totalInstances += instances;
    const batchKey = item.batchKey ?? key;
    if (batchKey) {
      batchGroups.set(batchKey, (batchGroups.get(batchKey) ?? 0) + 1);
    }
  }
  const batchSizes = [...batchGroups.values()];
  const batchableGroups = batchSizes.filter((size) => size > 1).length;
  const largestBatch = batchSizes.length > 0 ? Math.max(...batchSizes) : 0;
  return {
    total: items.length,
    objectCount: items.length,
    estimatedDrawCalls: items.length,
    totalInstances,
    batchableGroups,
    largestBatch,
    materialSwitches: pipelineTransitions,
    opaqueCount: items.filter((item) => item.bucket === "opaque").length,
    transmissionCount: items.filter((item) => item.bucket === "transmission").length,
    maskedCount: items.filter((item) => item.bucket === "mask").length,
    transparentCount: items.filter((item) => item.bucket === "transparent").length,
    pipelineTransitions,
    opaqueFrontToBack,
    transparentBackToFront
  };
}
