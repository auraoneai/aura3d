/**
 * batched.mesh geometry management: delete a geometry, replace one, read its packed range, optimize, and how a
 * render worker's copy follows those changes.
 */
import { describe, expect, it } from "vitest";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { batched, raycast } from "../../../packages/engine/src";
import { BatchedMeshState } from "../../../packages/engine/src/agent-api/nodes/batchedState";
import "../../../packages/engine/src/agent-api/nodes/batched";

const at = (x: number, y = 0, z = -5): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const hitsAt = (batch: ReturnType<typeof batched.mesh>, x: number): number =>
  raycast({ origin: [x, 0, 0], direction: [0, 0, -1] }, { nodes: [batch.toJSON()], mode: "mesh", firstHitOnly: true }).length;
const counts = (geometry: Geometry) => ({ vertices: geometry.vertexBuffer.vertexCount, indices: geometry.indexBuffer?.count ?? 0 });

describe("batched.mesh deleteGeometry", () => {
  it("removes the geometry and the instances that use it, and leaves the others alone", () => {
    const batch = batched.mesh({ maxInstances: 8 });
    const box = batch.addGeometry("box");
    const sphere = batch.addGeometry("sphere");
    const a = batch.addInstance(box);
    const b = batch.addInstance(sphere);
    const c = batch.addInstance(box);
    batch.setMatrixAt(a, at(-4)).setMatrixAt(b, at(0)).setMatrixAt(c, at(4));
    expect([batch.count, batch.geometryCount]).toEqual([3, 2]);
    expect([hitsAt(batch, -4), hitsAt(batch, 0), hitsAt(batch, 4)]).toEqual([1, 1, 1]);

    batch.deleteGeometry(box);
    expect([batch.count, batch.geometryCount]).toEqual([1, 1]);
    expect([hitsAt(batch, -4), hitsAt(batch, 0), hitsAt(batch, 4)]).toEqual([0, 1, 0]);
    expect(batch.state.isAlive(a)).toBe(false);
    expect(batch.state.isAlive(b)).toBe(true);
    // The sphere keeps its id and its matrix.
    expect(batch.state.geometryIdAt(b)).toBe(sphere);
    expect(Array.from(batch.getMatrixAt(b)).slice(12, 15)).toEqual([0, 0, -5]);

    // The deleted id is not usable until it is registered again.
    expect(() => batch.addInstance(box)).toThrow(/not a registered batched geometry/);
    expect(() => batch.deleteGeometry(box)).toThrow(/not a registered batched geometry/);
    expect(() => batch.getGeometryRangeAt(box)).toThrow(/not a registered batched geometry/);
    expect(() => batch.setGeometryAt(box, "cone")).toThrow(/not a registered batched geometry/);
    expect(() => batch.deleteGeometry(7)).toThrow(/not a registered/);
    expect(() => batch.deleteGeometry(-1)).toThrow(/not a registered/);
    expect(() => batch.deleteGeometry(0.5)).toThrow(/not a registered/);
  });

  it("reuses the lowest free id, and existing instance ids keep pointing at their geometry", () => {
    const batch = batched.mesh({ maxInstances: 8 });
    const ids = [batch.addGeometry("box"), batch.addGeometry("sphere"), batch.addGeometry("cylinder")];
    expect(ids).toEqual([0, 1, 2]);
    const keep = batch.addInstance(2);
    batch.deleteGeometry(0);
    batch.deleteGeometry(1);
    expect(batch.addGeometry("cone")).toBe(0);
    expect(batch.addGeometry("torus")).toBe(1);
    expect(batch.addGeometry("capsule")).toBe(3);
    expect(batch.geometryCount).toBe(4);
    expect(batch.state.geometryIdAt(keep)).toBe(2);
    expect(batch.state.geometries[2]).toBeDefined();
  });

  it("disposes a geometry the batch generated and leaves a caller's geometry alone", () => {
    const mine = Geometry.box();
    const batch = batched.mesh({ maxInstances: 4 });
    const generated = batch.addGeometry("sphere");
    const borrowed = batch.addGeometry(mine);
    const generatedGeometry = batch.state.geometries[generated]!;
    batch.deleteGeometry(generated);
    batch.deleteGeometry(borrowed);
    expect(generatedGeometry.disposed).toBe(true);
    expect(mine.disposed).toBe(false);
    expect(batch.geometryCount).toBe(0);
    // An empty batch still disposes cleanly and reports default bounds.
    expect(batch.computeBoundingSphere().radius).toBeGreaterThan(0);
    batch.dispose();
    mine.dispose();
  });

  it("is refused on instances.mesh, which has one fixed geometry", () => {
    const state = new BatchedMeshState({ id: "fixed-geometry-test", capacity: 2, instanced: true });
    state.addGeometry("box");
    expect(() => state.deleteGeometry(0)).toThrow(/one fixed geometry/);
    state.dispose();
  });
});

describe("batched.mesh setGeometryAt", () => {
  it("swaps the geometry under an id and keeps the instances", () => {
    const batch = batched.mesh({ maxInstances: 4 });
    const shape = batch.addGeometry("box");
    const member = batch.addInstance(shape);
    batch.setMatrixAt(member, at(0)).setColorAt(member, [1, 0, 0, 1]);
    const before = batch.state.geometries[shape]!;
    // A ray 0.45 to the side and 0.45 up hits a unit box near its corner. It misses the unit-diameter sphere
    // that replaces it (0.64 from the centre, radius 0.5), which a ray through the middle still hits.
    const corner = () => raycast({ origin: [0.45, 0.45, 0], direction: [0, 0, -1] }, { nodes: [batch.toJSON()], mode: "mesh" }).length;
    expect(corner()).toBeGreaterThan(0);
    const version = batch.state.version;

    expect(batch.setGeometryAt(shape, "sphere")).toBe(batch);
    expect(batch.state.geometries[shape]).not.toBe(before);
    expect(before.disposed).toBe(true);
    expect(batch.state.version).toBeGreaterThan(version);
    expect([corner(), hitsAt(batch, 0.1)]).toEqual([0, 1]);
    expect([batch.count, batch.geometryCount, batch.state.geometryIdAt(member)]).toEqual([1, 1, shape]);
    expect(batch.getColorAt(member)).toEqual([1, 0, 0, 1]);
    expect(Array.from(batch.getMatrixAt(member)).slice(12, 15)).toEqual([0, 0, -5]);

    // The bounds follow the new geometry: a flat plane has no height.
    batch.setGeometryAt(shape, "plane");
    const box = batch.state.boundingBox();
    expect(box.max[1] - box.min[1]).toBeCloseTo(0, 6);
  });

  it("leaves a caller's geometry alone when it is replaced", () => {
    const mine = Geometry.box();
    const batch = batched.mesh({ maxInstances: 2 });
    const id = batch.addGeometry(mine);
    batch.setGeometryAt(id, "sphere");
    expect(mine.disposed).toBe(false);
    const generated = batch.state.geometries[id]!;
    batch.setGeometryAt(id, mine);
    expect(generated.disposed).toBe(true);
    expect(batch.state.geometries[id]).toBe(mine);
    batch.dispose();
    expect(mine.disposed).toBe(false);
    mine.dispose();
  });

  it("updates cached bounds and picking after editing borrowed geometry", () => {
    const geometry = Geometry.box();
    const batch = batched.mesh({ maxInstances: 1 });
    try {
      const member = batch.addInstance(batch.addGeometry(geometry));
      batch.setMatrixAt(member, at(0));
      expect(batch.boundingSphere.center[0]).toBe(0);
      expect(hitsAt(batch, 0)).toBe(1);
      geometry.translate(4, 0, 0);
      expect(batch.boundingSphere.center[0]).toBe(4);
      expect(hitsAt(batch, 0)).toBe(0);
      expect(hitsAt(batch, 4)).toBe(1);
    } finally {
      batch.dispose();
      geometry.dispose();
    }
  });

  it("checks maxVertices against the other geometries only", () => {
    const probe = batched.mesh({ maxInstances: 1 });
    const box = counts(probe.state.geometries[probe.addGeometry("box")]!);
    const sphere = counts(probe.state.geometries[probe.addGeometry("sphere")]!);
    expect(sphere.vertices).toBeGreaterThan(box.vertices);
    const batch = batched.mesh({ maxInstances: 2, maxVertices: box.vertices * 2 });
    batch.addGeometry("box");
    const second = batch.addGeometry("box");
    // Replacing a box with a box fits (the replaced one is not counted twice); a sphere does not.
    expect(() => batch.setGeometryAt(second, "box")).not.toThrow();
    expect(() => batch.setGeometryAt(second, "sphere")).toThrow(/replacing geometry 1 would exceed maxVertices/);
    expect(batch.geometryCount).toBe(2);
    expect(() => batch.addGeometry("box")).toThrow(/adding geometry would exceed maxVertices/);
    // The same for indices.
    const indexed = batched.mesh({ maxInstances: 2, maxIndices: box.indices });
    const only = indexed.addGeometry("box");
    expect(() => indexed.setGeometryAt(only, "sphere")).toThrow(/replacing geometry 0 would exceed maxIndices/);
    expect(() => indexed.setGeometryAt(only, "box")).not.toThrow();
  });
});

describe("batched.mesh getGeometryRangeAt and optimize", () => {
  it("reports each geometry's range in id order and matches the packed pool", () => {
    // Box, sphere and cone share one vertex layout, so they pack into one pool.
    const batch = batched.mesh({ maxInstances: 4 });
    const box = batch.addGeometry("box");
    const sphere = batch.addGeometry("sphere");
    const cylinder = batch.addGeometry("cone");
    const sizes = [box, sphere, cylinder].map((id) => counts(batch.state.geometries[id]!));

    const ranges = [box, sphere, cylinder].map((id) => batch.getGeometryRangeAt(id));
    expect(ranges[0]).toMatchObject({ vertexStart: 0, vertexCount: sizes[0]!.vertices, indexStart: 0, indexCount: sizes[0]!.indices, start: 0, count: sizes[0]!.indices });
    expect(ranges[1]).toMatchObject({ vertexStart: sizes[0]!.vertices, vertexCount: sizes[1]!.vertices, indexStart: sizes[0]!.indices, indexCount: sizes[1]!.indices });
    expect(ranges[2]).toMatchObject({ vertexStart: sizes[0]!.vertices + sizes[1]!.vertices, indexStart: sizes[0]!.indices + sizes[1]!.indices });

    // The same numbers the packed pool uses to draw.
    const { entries } = batch.state.packedGeometry();
    for (const [index, id] of [box, sphere, cylinder].entries()) {
      expect(entries[id]).toMatchObject({ baseVertex: ranges[index]!.vertexStart, vertexCount: ranges[index]!.vertexCount, firstIndex: ranges[index]!.indexStart, indexCount: ranges[index]!.indexCount });
    }

    // Deleting the first geometry moves the others down.
    batch.deleteGeometry(box);
    expect(batch.getGeometryRangeAt(sphere)).toMatchObject({ vertexStart: 0, indexStart: 0 });
    expect(batch.getGeometryRangeAt(cylinder)).toMatchObject({ vertexStart: sizes[1]!.vertices, indexStart: sizes[1]!.indices });
    const repacked = batch.state.packedGeometry().entries;
    expect(repacked[box]).toBeUndefined();
    expect(repacked[cylinder]).toMatchObject({ baseVertex: sizes[1]!.vertices, firstIndex: sizes[1]!.indices });
  });

  it("optimize reports the packed sizes and releases trailing free ids", () => {
    const batch = batched.mesh({ maxInstances: 4 });
    const box = batch.addGeometry("box");
    const sphere = batch.addGeometry("sphere");
    const cylinder = batch.addGeometry("cone");
    const sizes = [box, sphere, cylinder].map((id) => counts(batch.state.geometries[id]!));
    const total = (ids: number[]) => ({ vertices: ids.reduce((n, i) => n + sizes[i]!.vertices, 0), indices: ids.reduce((n, i) => n + sizes[i]!.indices, 0) });

    expect(batch.optimize()).toEqual({ geometries: 3, ...total([0, 1, 2]), packed: true });
    batch.deleteGeometry(sphere);
    batch.deleteGeometry(cylinder);
    expect(batch.state.geometries).toHaveLength(3);
    const result = batch.optimize();
    expect(result).toEqual({ geometries: 1, ...total([0]), packed: true });
    expect(batch.state.geometries).toHaveLength(1);
    // The pool holds exactly what is left.
    expect(batch.state.packedPool().stats()).toMatchObject({ geometries: 1, indexElements: sizes[0]!.indices });
    // New ids continue from the trimmed end.
    expect(batch.addGeometry("cone")).toBe(1);

    const empty = batched.mesh({ maxInstances: 1 });
    expect(empty.optimize()).toEqual({ geometries: 0, vertices: 0, indices: 0, packed: false });

    // A cylinder has a different vertex layout from a box: the two cannot share a pool, and optimize says so
    // instead of throwing. The sizes are still reported, and the ranges are still readable.
    const mixed = batched.mesh({ maxInstances: 2 });
    const a = mixed.addGeometry("box");
    const b = mixed.addGeometry("cylinder");
    const mixedSizes = [a, b].map((id) => counts(mixed.state.geometries[id]!));
    expect(mixed.optimize()).toEqual({ geometries: 2, vertices: mixedSizes[0]!.vertices + mixedSizes[1]!.vertices, indices: mixedSizes[0]!.indices + mixedSizes[1]!.indices, packed: false });
    expect(mixed.getGeometryRangeAt(b)).toMatchObject({ vertexStart: mixedSizes[0]!.vertices, indexStart: mixedSizes[0]!.indices });
  });
});

describe("batched.mesh geometry changes reach a render worker's copy", () => {
  it("replays delete, replace and re-add onto a state built from an earlier snapshot", () => {
    const host = batched.mesh({ maxInstances: 6 });
    const box = host.addGeometry("box");
    const sphere = host.addGeometry("sphere");
    host.setMatrixAt(host.addInstance(box), at(-4));
    host.setMatrixAt(host.addInstance(sphere), at(0));
    const first = host.state.toWorkerSnapshot()!;
    expect(first.geometries).toEqual(["box", "sphere"]);
    const worker = BatchedMeshState.fromWorkerSnapshot({ ...first, id: `${first.id}-worker` });
    expect([worker.count, worker.geometryCount]).toEqual([2, 2]);

    // Host: delete the box (and its instance), turn the sphere into a small sphere, add a cylinder in the free id.
    host.deleteGeometry(box);
    host.setGeometryAt(sphere, "plane");
    const cylinder = host.addGeometry("cylinder");
    expect(cylinder).toBe(box);
    host.setMatrixAt(host.addInstance(cylinder), at(4));
    const second = host.state.toWorkerSnapshot()!;
    worker.syncFromWorkerSnapshot({ ...second, id: worker.id });

    expect([worker.count, worker.geometryCount]).toEqual([host.count, host.geometryCount]);
    for (const id of [0, 1]) {
      expect(counts(worker.geometries[id]!)).toEqual(counts(host.state.geometries[id]!));
      expect(worker.geometries[id]!.bounds).toEqual(host.state.geometries[id]!.bounds);
    }
    expect(worker.liveSlots().map((slot) => worker.geometryIdAt(slot))).toEqual(host.state.liveSlots().map((slot) => host.state.geometryIdAt(slot)));
    expect(worker.boundingBox()).toEqual(host.state.boundingBox());

    // A deleted id with nothing after it: the snapshot marks it, and a fresh copy rebuilds around the gap.
    host.deleteGeometry(sphere);
    const third = host.state.toWorkerSnapshot()!;
    expect(third.geometries).toEqual(["cylinder", null]);
    worker.syncFromWorkerSnapshot({ ...third, id: worker.id });
    expect([worker.count, worker.geometryCount]).toEqual([1, 1]);
    const fresh = BatchedMeshState.fromWorkerSnapshot({ ...third, id: `${third.id}-fresh` });
    expect([fresh.count, fresh.geometryCount, fresh.geometries[1]]).toEqual([1, 1, undefined]);
    expect(fresh.liveSlots()).toEqual(host.state.liveSlots());
    worker.dispose();
    fresh.dispose();
  });
});
