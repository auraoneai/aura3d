import { describe, expect, it } from "vitest";
import { batched, material } from "../../../packages/engine/src";
import { BatchedMeshState } from "../../../packages/engine/src/agent-api/nodes/batchedState";
import { createBatchedLoopItems } from "../../../packages/engine/src/agent-api/nodes/batched";
import { UnlitMaterial, type RenderQueueSortOptions, type RenderQueueSortOptionsFor } from "../../../packages/rendering/src";
import {
  sortRenderQueueItems,
  type RenderQueueSortItem
} from "../../../packages/rendering/src/performance/RenderItemSorting";

const at = (x: number, y: number, z: number): number[] => [
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  x, y, z, 1
];

/** Standard column-major orthographic projection covering [-10, 10] in X/Y and [-20, 0] in Z. */
const orthoViewProj = (): number[] => [
  0.1, 0, 0, 0,
  0, 0.1, 0, 0,
  0, 0, -0.1, 0,
  0, 0, -1, 1
];

describe("WP11 batch sorting (BatchedMesh sortObjects / perObjectFrustumCulled / setCustomSort)", () => {
  it("sorts opaque members front-to-back and transparent members back-to-front by camera distance", () => {
    const batch = batched.mesh({ maxInstances: 8 });
    const box = batch.addGeometry("box");
    const far = batch.addInstance(box);
    const near = batch.addInstance(box);
    const mid = batch.addInstance(box);
    batch.setMatrixAt(far, at(0, 0, -12));
    batch.setMatrixAt(near, at(0, 0, -2));
    batch.setMatrixAt(mid, at(0, 0, -6));

    expect(batch.sortObjects).toBe(true);
    expect(batch.perObjectFrustumCulled).toBe(true);

    const opaqueOrder = batch.getSortedSlots({ position: [0, 0, 0], transparent: false });
    expect(opaqueOrder).toEqual([near, mid, far]);

    const transparentOrder = batch.getSortedSlots({ position: [0, 0, 0], transparent: true });
    expect(transparentOrder).toEqual([far, mid, near]);
  });

  it("preserves submission order when sortObjects is false", () => {
    const batch = batched.mesh({ maxInstances: 8, sortObjects: false });
    const box = batch.addGeometry("box");
    const a = batch.addInstance(box);
    const b = batch.addInstance(box);
    const c = batch.addInstance(box);
    batch.setMatrixAt(a, at(0, 0, -12)).setMatrixAt(b, at(0, 0, -2)).setMatrixAt(c, at(0, 0, -6));

    expect(batch.sortObjects).toBe(false);
    expect(batch.getSortedSlots({ position: [0, 0, 0], transparent: false })).toEqual([a, b, c]);

    batch.sortObjects = true;
    expect(batch.getSortedSlots({ position: [0, 0, 0], transparent: false })).toEqual([b, c, a]);
  });

  it("applies setCustomSort comparator and lets callers clear it back to default depth order", () => {
    const batch = batched.mesh({ maxInstances: 8 });
    const box = batch.addGeometry("box");
    const a = batch.addInstance(box);
    const b = batch.addInstance(box);
    const c = batch.addInstance(box);
    batch.setMatrixAt(a, at(0, 0, -2)).setMatrixAt(b, at(0, 0, -10)).setMatrixAt(c, at(0, 0, -5));

    const reverseIdSort = (list: { id: number; z: number }[]) => {
      list.sort((left, right) => right.id - left.id);
    };
    batch.setCustomSort(reverseIdSort);
    expect(batch.customSort).toBe(reverseIdSort);
    expect(batch.getSortedSlots({ position: [0, 0, 0] })).toEqual([c, b, a]);

    batch.setCustomSort(null);
    expect(batch.customSort).toBeNull();
    expect(batch.getSortedSlots({ position: [0, 0, 0] })).toEqual([a, c, b]);
  });

  it("culls out-of-frustum members per object when perObjectFrustumCulled is enabled", () => {
    const batch = batched.mesh({ maxInstances: 8 });
    const box = batch.addGeometry("box");
    const inside = batch.addInstance(box);
    const outsideRight = batch.addInstance(box);
    const outsideFar = batch.addInstance(box);
    batch.setMatrixAt(inside, at(0, 0, -5));
    batch.setMatrixAt(outsideRight, at(25, 0, -5));
    batch.setMatrixAt(outsideFar, at(0, 0, -50));

    const camera = { position: [0, 0, 0] as const, viewProjectionMatrix: orthoViewProj() };
    expect(batch.getSortedSlots(camera)).toEqual([inside]);

    batch.perObjectFrustumCulled = false;
    expect(batch.getSortedSlots(camera)).toEqual([inside, outsideRight, outsideFar]);
  });

  it("emits sorted loop RenderItems matching camera sort order and preserves flags in worker snapshots", () => {
    const batch = batched.mesh({
      maxInstances: 8,
      material: material.pbr({ color: "#ffffff", opacity: 0.5 })
    });
    const box = batch.addGeometry("box");
    const near = batch.addInstance(box);
    const far = batch.addInstance(box);
    batch.setMatrixAt(near, at(0, 0, -2));
    batch.setMatrixAt(far, at(0, 0, -12));

    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const loopResult = createBatchedLoopItems(
      batch.state,
      batch.toJSON(),
      identity,
      new UnlitMaterial({ name: "test-mat" }),
      undefined,
      undefined,
      false,
      "loop",
      { position: [0, 0, 0], transparent: true }
    );
    expect(loopResult.items).toHaveLength(2);
    // Transparent material sorts back-to-front: far (-12) before near (-2).
    expect(loopResult.items[0]!.modelMatrix![14]).toBeCloseTo(-12, 4);
    expect(loopResult.items[1]!.modelMatrix![14]).toBeCloseTo(-2, 4);
    loopResult.release();

    batch.sortObjects = false;
    batch.perObjectFrustumCulled = false;
    const snapshot = batch.state.toWorkerSnapshot();
    expect(snapshot).toBeDefined();
    const restored = BatchedMeshState.fromWorkerSnapshot(snapshot!);
    expect(restored.sortObjects).toBe(false);
    expect(restored.perObjectFrustumCulled).toBe(false);
  });
});

describe("WP11 RenderItemSorting sortObjects / opaqueSort / transparentSort", () => {
  const makeItem = (id: string, bucket: RenderQueueSortItem<string>["bucket"], depth: number, renderOrder = 0): RenderQueueSortItem<string> => ({
    item: id,
    bucket,
    pipelineKey: "pbr",
    batchKey: "mat",
    depth,
    renderOrder
  });

  it("preserves submission order when sortObjects is false", () => {
    const items = [
      makeItem("far-opaque", "opaque", 20),
      makeItem("near-opaque", "opaque", 2),
      makeItem("near-alpha", "transparent", 1),
      makeItem("far-alpha", "transparent", 15)
    ];
    const plan = sortRenderQueueItems(items, { sortObjects: false });
    expect(plan.items).toEqual(["far-opaque", "near-opaque", "near-alpha", "far-alpha"]);
  });

  it("supports custom opaqueSort and transparentSort comparators with stable tie-breaking", () => {
    const items = [
      makeItem("a", "opaque", 10),
      makeItem("b", "opaque", 2),
      makeItem("c", "opaque", 10),
      makeItem("t1", "transparent", 1),
      makeItem("t2", "transparent", 8)
    ];
    const plan = sortRenderQueueItems(items, {
      opaqueSort: (l, r) => r.depth - l.depth,
      transparentSort: (l, r) => l.depth - r.depth
    });
    // Descending depth for opaque with tie preserving a before c, then ascending depth for transparent.
    expect(plan.items).toEqual(["a", "c", "b", "t1", "t2"]);
  });

  it("keeps legacy untyped sort options valid without the new controls", () => {
    const options: RenderQueueSortOptions = { transparentBackToFront: false };
    const items = [makeItem("near", "transparent", 1), makeItem("far", "transparent", 10)];
    expect(sortRenderQueueItems(items, options).items).toEqual(["near", "far"]);
  });

  it("supports typed custom comparators alongside the legacy options type", () => {
    const options: RenderQueueSortOptionsFor<string> = {
      opaqueSort: (left, right) => left.item.localeCompare(right.item)
    };
    const items = [makeItem("b", "opaque", 1), makeItem("a", "opaque", 10)];
    expect(sortRenderQueueItems(items, options).items).toEqual(["a", "b"]);
  });
});
