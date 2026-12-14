import { describe, expect, it } from "vitest";
import { Geometry, UnlitMaterial } from "../../../packages/rendering/src";
import { instances, batched, raycast } from "../../../packages/engine/src";
import { BatchedMeshState } from "../../../packages/engine/src/agent-api/nodes/batchedState";
import { createBatchedLoopItems } from "../../../packages/engine/src/agent-api/nodes/batched";

const at = (x: number, y = 0, z = -5): number[] => [
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  x, y, z, 1
];

function createMorphableBox(): Geometry {
  const geom = Geometry.box({ width: 1, height: 1, depth: 1 });
  const count = geom.vertexBuffer.vertexCount;
  // Target 0 shifts every vertex +3 along +Y.
  const shiftY = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    shiftY[i * 3 + 1] = 3;
  }
  geom.morphTargets = [{ name: "lift", positions: shiftY }];
  return geom;
}

describe("WP11 per-instance morphing (setMorphAt / getMorphAt)", () => {
  it("stores, reads, updates, and clears per-instance morph target influences", () => {
    const geom = createMorphableBox();
    const mesh = instances.mesh(geom, undefined, 3);
    mesh.setMatrixAt(0, at(-4, 0, -5)).setMatrixAt(1, at(0, 0, -5)).setMatrixAt(2, at(4, 0, -5));

    expect(mesh.getMorphAt(0)).toBeUndefined();

    mesh.setMorphAt(0, [0.25]);
    mesh.setMorphAt(1, { morphTargetInfluences: [1.0] });
    mesh.setMorphAt(2, new Float32Array([0.5]));

    expect(Array.from(mesh.getMorphAt(0)!)).toEqual([0.25]);
    const targetObj: { morphTargetInfluences?: number[] } = {};
    mesh.getMorphAt(1, targetObj);
    expect(targetObj.morphTargetInfluences).toEqual([1.0]);
    const outArr = new Float32Array(2);
    mesh.getMorphAt(2, outArr);
    expect(Array.from(outArr)).toEqual([0.5, 0]);

    mesh.setMorphAt(1, null);
    expect(mesh.getMorphAt(1)).toBeUndefined();
  });

  it("reflects per-instance morph weights in boundingBox, raycast picking, and emitted RenderItems", () => {
    const geom = createMorphableBox();
    const mesh = instances.mesh(geom, undefined, 2);
    mesh.setMatrixAt(0, at(-3, 0, -5));
    mesh.setMatrixAt(1, at(3, 0, -5));

    // Instance 1 lifted by +3 along Y via morph weight 1.0; instance 0 stays at Y=0.
    mesh.setMorphAt(1, [1.0]);

    const box = mesh.state.boundingBox();
    expect(box.min[1]).toBeCloseTo(-0.5, 3);
    expect(box.max[1]).toBeCloseTo(3.5, 3);

    // Ray at x=3, y=3 hits lifted instance 1; ray at x=-3, y=3 misses unmorphed instance 0.
    const hitMorphed = raycast(
      { origin: [3, 3, 0], direction: [0, 0, -1] },
      { nodes: [mesh.toJSON()], mode: "mesh", firstHitOnly: true }
    );
    expect(hitMorphed).toHaveLength(1);
    expect(hitMorphed[0]!.instanceId).toBe(1);

    const missUnmorphed = raycast(
      { origin: [-3, 3, 0], direction: [0, 0, -1] },
      { nodes: [mesh.toJSON()], mode: "mesh", firstHitOnly: true }
    );
    expect(missUnmorphed).toHaveLength(0);

    // Loop emission attaches per-instance morphTargets & morphWeights only to morphed slots.
    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const loopResult = createBatchedLoopItems(
      mesh.state,
      mesh.toJSON(),
      identity,
      new UnlitMaterial({ name: "test-mat" })
    );
    expect(loopResult.items).toHaveLength(2);
    const morphedItem = loopResult.items.find((item) => item.morphWeights && item.morphWeights[0] === 1);
    const unmorphedItem = loopResult.items.find((item) => !item.morphWeights);
    expect(morphedItem).toBeDefined();
    expect(morphedItem!.morphTargets).toHaveLength(1);
    expect(unmorphedItem).toBeDefined();
    loopResult.release();

    // Worker snapshot (with serializable geometry inputs) preserves per-instance morph influences.
    const serializableMesh = instances.mesh("box", undefined, 2);
    serializableMesh.setMorphAt(1, [1.0]);
    const restored = BatchedMeshState.fromWorkerSnapshot(serializableMesh.state.toWorkerSnapshot()!);
    expect(Array.from(restored.getMorphAt(1)!)).toEqual([1]);
    expect(restored.getMorphAt(0)).toBeUndefined();
  });
});

describe("WP11 per-instance LOD (setLodLevels / setLodAt / getLodAt / updateLodForCamera)", () => {
  it("switches each instance's geometry independently by camera distance with hysteresis", () => {
    const high = Geometry.box({ width: 1, height: 1, depth: 1 });
    const medium = Geometry.box({ width: 0.8, height: 0.8, depth: 0.8 });
    const low = Geometry.box({ width: 0.5, height: 0.5, depth: 0.5 });

    const mesh = instances.mesh(high, undefined, 3);
    mesh.setMatrixAt(0, at(0, 0, -4));   // dist 4 -> LOD 0 (<= 10)
    mesh.setMatrixAt(1, at(0, 0, -20));  // dist 20 -> LOD 1 (<= 30)
    mesh.setMatrixAt(2, at(0, 0, -50));  // dist 50 -> LOD 2 (> 30)

    mesh.setLodLevels({
      levels: [
        { geometry: high, maxDistance: 10 },
        { geometry: medium, maxDistance: 30 },
        { geometry: low, maxDistance: Infinity }
      ],
      hysteresis: 2
    });
    expect(mesh.lodLevels).toHaveLength(3);

    const changed = mesh.updateLodForCamera([0, 0, 0]);
    expect(changed).toBeGreaterThanOrEqual(2);
    expect([mesh.getLodAt(0), mesh.getLodAt(1), mesh.getLodAt(2)]).toEqual([0, 1, 2]);
    expect(mesh.state.geometryIdAt(0)).toBe(mesh.lodLevels[0]!.geometryId);
    expect(mesh.state.geometryIdAt(1)).toBe(mesh.lodLevels[1]!.geometryId);
    expect(mesh.state.geometryIdAt(2)).toBe(mesh.lodLevels[2]!.geometryId);

    // Move instance 0 to distance 11 (within hysteresis band [10, 12]): stays at LOD 0.
    mesh.setMatrixAt(0, at(0, 0, -11));
    expect(mesh.updateLodForCamera([0, 0, 0])).toBe(0);
    expect(mesh.getLodAt(0)).toBe(0);

    // Move instance 0 to distance 13 (beyond 10 + 2): promotes to LOD 1.
    mesh.setMatrixAt(0, at(0, 0, -13));
    expect(mesh.updateLodForCamera([0, 0, 0])).toBe(1);
    expect(mesh.getLodAt(0)).toBe(1);

    // Explicit manual override via setLodAt.
    mesh.setLodAt(0, 2);
    expect(mesh.getLodAt(0)).toBe(2);

    // Snapshot (with serializable builtin geometries) preserves LOD table and per-instance level indices.
    const serializableLod = instances.mesh("sphere", undefined, 2);
    serializableLod.setLodLevels({
      levels: [
        { geometry: "sphere", maxDistance: 10 },
        { geometry: "box", maxDistance: Infinity }
      ]
    });
    serializableLod.setLodAt(0, 1);
    const restored = BatchedMeshState.fromWorkerSnapshot(serializableLod.state.toWorkerSnapshot()!);
    expect(restored.lodLevels).toHaveLength(2);
    expect(restored.getLodAt(0)).toBe(1);
    expect(restored.getLodAt(1)).toBe(0);

    // Clearing LOD restores base geometry.
    mesh.setLodLevels(null);
    expect(mesh.lodLevels).toHaveLength(0);
    expect(mesh.getLodAt(0)).toBe(0);
  });

  it("supports per-instance morphing and LOD on batched.mesh handles too", () => {
    const high = createMorphableBox();
    const low = Geometry.box({ width: 0.5, height: 0.5, depth: 0.5 });
    const batch = batched.mesh({ maxInstances: 4 });
    const g0 = batch.addGeometry(high);
    const m0 = batch.addInstance(g0);
    batch.setMatrixAt(m0, at(0, 0, -4));
    batch.setMorphAt(m0, [0.75]);
    expect(Array.from(batch.getMorphAt(m0)!)).toEqual([0.75]);

    batch.setLodLevels({
      levels: [
        { geometry: high, maxDistance: 10 },
        { geometry: low, maxDistance: Infinity }
      ]
    });
    batch.setMatrixAt(m0, at(0, 0, -25));
    expect(batch.updateLodForCamera([0, 0, 0])).toBe(1);
    expect(batch.getLodAt(m0)).toBe(1);
  });
});
