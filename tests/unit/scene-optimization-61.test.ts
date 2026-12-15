import { expect, it } from "vitest";
import { Geometry } from "../../packages/rendering/src/Geometry";
import { UnlitMaterial } from "../../packages/rendering/src/UnlitMaterial";
import { optimizeScene } from "../../packages/rendering/src/OptimizeScene";
import { Group, InstancedMesh } from "../../packages/scene/src/Object3D";
import { expandInstances, iterateAncestors, iterateNodes, permuteInstances } from "../../packages/scene/src/SceneInstances";
import { reduceVertices } from "../../packages/scene/src/SceneGeometry";
import { mergeStatic, mergeStaticByKey } from "../../packages/engine/src/agent-api/nodes/mergeStatic";
import { normalizeGeometryAttributes } from "../../packages/engine/src/agent-api/RootGeometry";
import { BatchedMeshState, instanceBuckets } from "../../packages/engine/src/agent-api/nodes/batchedState";

const at = (x = 0, z = 0) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, z, 1];

it("R187-395 plans 100 equivalent resources as one instanced draw and restores original picks", () => {
  const cubes = Array.from({ length: 100 }, (_, sourceId) => ({
    sourceId, geometry: Geometry.cube(), material: new UnlitMaterial(), modelMatrix: at(sourceId)
  }));
  const glass = new UnlitMaterial({ renderState: { blend: true, depthWrite: false } });
  const inputs = [...cubes,
    { ...cubes[0]!, sourceId: "actor", animated: true },
    { ...cubes[1]!, sourceId: "window", material: glass },
    { ...cubes[2]!, sourceId: "door", material: glass }
  ];
  const plan = optimizeScene(inputs);
  expect(plan.submittedItems).toBe(4);
  expect(plan.renderItems[0]!.instanceTransforms).toHaveLength(1600);
  expect(plan.renderItems[0]!.instanceTransforms![99 * 16 + 12]).toBe(99);
  for (const { sourceId } of inputs) {
    const { draw, instance } = plan.locations.get(sourceId)!;
    expect(plan.sourceIds[draw]![instance]).toBe(sourceId);
  }
  expect(plan.restore().every((item, i) => item === inputs[i])).toBe(true);
  cubes[1]!.material.color = [1, 0, 0, 1];
  expect(optimizeScene(cubes).submittedItems).toBe(2);
  expect(() => optimizeScene([cubes[0]!, cubes[0]!])).toThrow(/Duplicate/);
});

it("R187-396 keeps colors and IDs with world transforms and prunes hidden descendants", () => {
  const root = new Group();
  root.transform.setPosition(10, 0, 0);
  const mesh = new InstancedMesh({ renderable: { geometry: "cube", material: "color" } });
  mesh.transform.setPosition(5, 0, 0);
  mesh.setInstanceTransforms([...at(1), ...at(2), ...at(3)]);
  mesh.setInstanceColors([1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1]);
  root.addChild(mesh);
  const hidden = new Group({ visible: false });
  root.addChild(hidden);
  hidden.addChild(new Group());
  expect([...iterateNodes(root, true)]).toEqual([root, mesh]);
  expect([...iterateNodes(root)]).toHaveLength(4);
  expect([...iterateAncestors(mesh)]).toEqual([root]);
  const expanded = expandInstances(mesh, { order: [2, 0, 1], sourceIds: ["red", "green", "blue"] });
  expect(expanded.map(instance => instance.getWorldPosition()[0])).toEqual([18, 16, 17]);
  expect(expanded.map(instance => instance.userData.sourceId)).toEqual(["blue", "red", "green"]);
  expect(Array.from(expanded[0]!.renderable!.instanceColors!)).toEqual([0, 0, 1, 1]);
  expect(reduceVertices(root, () => ({ positions: [0, 0, 0] }), (sum, point) => sum + point.x, 0)).toBe(51);
  expect(() => permuteInstances({ transforms: mesh.instanceTransforms!, sourceIds: [1, 2, 3] }, [1, 1, 0])).toThrow(/permutation/);
  expect(mesh.instanceTransforms![12]).toBe(1);
});

it("R187-413 preserves mirrored signed area, normal, tangent handedness and source ranges", () => {
  const geometry = {
    kind: "aura-custom-geometry" as const, indices: [], positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
    normals: [0, 0, 1, 0, 0, 1, 0, 0, 1], tangents: [1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1]
  };
  const merged = mergeStatic([{ geometry, sourceId: "a" }, { geometry, scale: [-1, 1, 1], sourceId: "b" }])!;
  const { positions: p, indices, normals, tangents } = normalizeGeometryAttributes(merged);
  expect(merged.sourceParts!.map(({ sourceId, start, count }) => [sourceId, start, count])).toEqual([["a", 0, 3], ["b", 3, 3]]);
  for (const part of merged.sourceParts!) {
    const a = indices![part.start]! * 3, b = indices![part.start + 1]! * 3, c = indices![part.start + 2]! * 3;
    const area = (p[b]! - p[a]!) * (p[c+1]! - p[a+1]!) - (p[c]! - p[a]!) * (p[b+1]! - p[a+1]!);
    expect(area * normals![a + 2]!).toBe(1);
  }
  expect(tangents![12]).toBe(-1);
  expect(tangents![15]).toBe(-1);
  const groups = mergeStaticByKey(["a", "b", "a"].map(key => ({ geometry, key })));
  expect(groups.get("a")!.sourceParts!.map(part => part.sourceId)).toEqual([0, 2]);
});

it("R187-409 culls and sorts 1000 members consistently after deletion and repacking", () => {
  const state = new BatchedMeshState({ id: "depth", capacity: 1000 });
  state.addGeometry(Geometry.cube(0.01));
  state.addGeometry(Geometry.cube(0.02));
  const expected: { slot: number; id: number; depth: number }[] = [];
  for (let i = 0; i < 1000; i++) {
    const slot = state.addInstance(i % 2);
    const depth = (i * 17 % 37) / 40;
    state.setMatrixAt(slot, at(i % 5 === 0 ? 4 : 0, -depth));
    if (i % 5 !== 0 && i % 7 !== 0) expected.push({ slot, id: state.queryMemberIdAt(slot)!, depth });
  }
  for (let i = 0; i < 1000; i += 7) state.deleteInstance(i);
  state.optimize();
  const camera = { viewProjectionMatrix: at(), viewMatrix: at(), transparent: true };
  expected.sort((a, b) => b.depth - a.depth);
  expect(state.orderedLiveSlots(camera)).toEqual(expected.map(e => e.slot));
  const fallback = () => Array.from(instanceBuckets(state, state.orderedLiveSlots(camera), camera)).flatMap(bucket => bucket.slots);
  expect(fallback()).toEqual(expected.map(e => e.slot));
  const capture = () => state.captureLoopMembers(at(), undefined, undefined, undefined, undefined, camera);
  expect(capture().map(member => member.batchMemberId)).toEqual(expected.map(e => e.id));
  state.setCustomSort(list => list.sort((a, b) => a.id - b.id));
  expect(capture().map(member => member.batchMemberSlot)).toEqual(expected.map(e => e.slot).sort((a,b) => a-b));
  expect(fallback()).toEqual(capture().map(member => member.batchMemberSlot));
  state.dispose();
});
