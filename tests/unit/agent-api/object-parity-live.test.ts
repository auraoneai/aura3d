import { expect, it, vi } from "vitest";
import { Engine } from "../../../packages/core/src/Engine";
import { Mesh } from "../../../packages/scene/src/Object3D";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { uniformCell } from "../../../packages/engine/src/agent-api/nodes/tsl/UniformCell";
import { defineAuraCustomGeometry, defineAuraDynamicGeometry, computeAuraGeometryBounds } from "../../../packages/engine/src/agent-api/RootGeometry";
import { evaluateAuraMorphPositions } from "../../../packages/engine/src/agent-api/geometry/GeometryUtilities";
import { createRuntimeNodeHandle } from "../../../packages/engine/src/agent-api/app/runtimeNodes";
import { raycast } from "../../../packages/engine/src/agent-api/SceneQueries";
import { queryDeformation } from "../../../packages/engine/src/agent-api/SceneQueryBVH";
import { points } from "../../../packages/engine/src/agent-api/nodes/points";
import { sprite } from "../../../packages/engine/src/agent-api/nodes/sprites";

const ray = { origin: [0, 0, 4], direction: [0, 0, -1] } as const;

it("holds the frame delta stable and discards hidden intervals", () => {
  const doc = Object.assign(new EventTarget(), { hidden: false });
  const remove = vi.spyOn(doc, "removeEventListener");
  const timer = Engine.timer().connect(doc).setTimescale(0.5).update(0).update(100);
  expect([timer.getDelta(), timer.getDelta()]).toEqual([0.05, 0.05]);
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  timer.update(9000);
  doc.hidden = false;
  doc.dispatchEvent(new Event("visibilitychange"));
  expect(timer.update(30100).getDelta()).toBe(0);
  expect(timer.update(30200).getElapsed()).toBeCloseTo(0.1);
  timer.dispose();
  expect(remove).toHaveBeenCalledTimes(1);
});

it("propagates independent uniform cells to bound handles and detaches cleanly", () => {
  const cell = uniformCell([0, 1, 0]);
  const copy = cell.clone();
  const left = { setUniform: vi.fn() }, right = { setUniform: vi.fn() };
  cell.bind(left, "color");
  const detach = copy.bind(right, "color");
  copy.value = [1, 0, 0];
  expect(left.setUniform).toHaveBeenCalledExactlyOnceWith("color", [0, 1, 0]);
  expect(right.setUniform).toHaveBeenLastCalledWith("color", [1, 0, 0]);
  detach();
  copy.value = [0, 0, 1];
  expect(right.setUniform).toHaveBeenCalledTimes(2);
  expect(cell.value).toEqual([0, 1, 0]);
});

it.each([1, 12])("canonicalizes all three absolute channels with %i targets", count => {
  const positions = [0,0,0, 1,0,0, 0,1,0];
  const base = { positions, indices: [0,1,2], normals: [0,0,1, 0,0,1, 0,0,1], tangents: [1,0,0,-1, 1,0,0,1, 1,0,0,-1] };
  const zero = positions.map(() => 0);
  const delta = zero.map((_, i) => i % 3 === 2 ? 1 : 0);
  const absolute = { positions: positions.map((x, i) => x + delta[i]!), normals: zero, tangents: zero };
  const relative = { positions: delta, normals: delta.map(v => -v || 0), tangents: [-1,0,0, -1,0,0, -1,0,0] };
  for (const define of [defineAuraCustomGeometry, defineAuraDynamicGeometry]) {
    const a = define({ ...base, morphMode: "absolute", morphTargets: Array(count).fill(absolute) });
    const b = define({ ...base, morphMode: "relative", morphTargets: Array(count).fill(relative) });
    expect(Array.from(a.morphTargets![0]!.normals!)).toEqual(relative.normals);
    expect(Array.from(a.morphTargets![0]!.tangents!)).toEqual(relative.tangents);
    expect(computeAuraGeometryBounds(a)).toEqual(computeAuraGeometryBounds(b));
    for (const weight of [0, 0.25, 1]) {
      const weights = [...Array(count - 1).fill(0), weight];
      expect(evaluateAuraMorphPositions(a, weights)).toEqual(evaluateAuraMorphPositions(b, weights));
    }
    expect(() => define({ ...base, normals: undefined, morphMode: "absolute", morphTargets: [absolute] })).toThrow(/base stream/);
  }
});

it("reuses deformation across rays while detecting direct position and target edits", () => {
  const geometry = Geometry.triangle();
  const positions = new Float32Array(9);
  const evaluate = vi.fn(() => [0, 0, 0] as const);
  const read = () => queryDeformation(geometry, [{ positions }], [1], undefined, evaluate);
  const first = read();
  expect(read()).toBe(first);
  expect(evaluate).toHaveBeenCalledTimes(3);
  positions[0] = 1;
  expect(read()).not.toBe(first);
  geometry.vertexBuffer.floats[0] = 1;
  read();
  expect(evaluate).toHaveBeenCalledTimes(9);
  geometry.dispose();
});

it("queries the current mesh morph and intersection of both draw ranges", () => {
  const mesh = new Mesh({ renderable: { geometry: "face", material: "skin" } }).updateMorphTargets(["blink"]);
  const geometry = Geometry.triangle();
  const delta = [0, 0, 1] as const;
  const item = { geometry, morphTargets: [{ positions: [delta, delta, delta] }], drawRange: { start: 0, count: 3 } };
  const query = raycast.mesh(item);
  expect(mesh.raycast(ray, query)[0]?.point[2]).toBeCloseTo(0);
  mesh.setMorphTargetInfluence("blink", 0.75);
  expect(mesh.raycast(ray, query)[0]?.point[2]).toBeCloseTo(0.75, 5);
  item.drawRange.count = 0;
  expect(mesh.raycast(ray, query)).toEqual([]);
  geometry.dispose();
});

it.each([undefined, 4])("tracks live sprite pivot and rotation with orthographic size %s", orthographicSize => {
  const handle = createRuntimeNodeHandle(sprite({}).toJSON(), { id: "sprite" });
  handle.setCenter(0.25, 0.25).setRotation(1.1);
  const spriteCamera = { position: ray.origin, target: [0,0,0] as const, orthographicSize };
  const read = () => raycast({ ...ray, origin: [0.1, 0, 4] }, { handles: [handle], spriteCamera, mode: "mesh" })[0]?.uv;
  expect(read()?.[0]).toBeCloseTo(0.25 + Math.cos(1.1) * 0.1);
  expect(read()?.[1]).toBeCloseTo(0.25 - Math.sin(1.1) * 0.1);
  handle.setCenter(0.5, 0.5).setRotation(0);
  expect(read()?.[0]).toBeCloseTo(0.6);
  expect(() => handle.setCenter(2, 0)).toThrow();
});

it("keeps point tolerance independent of cap and attenuation", () => {
  for (const sizeAttenuation of [false, true]) {
    const node = points({ positions: [[0.1, 0, 0]], maxScreen: 0.08, sizeAttenuation }).toJSON();
    expect(node.maxScreen).toBe(0.08);
    const options = { mode: "mesh", nodes: [node] } as const;
    expect(raycast(ray, { ...options, pointsThreshold: 0.2 })).toHaveLength(1);
    expect(raycast(ray, { ...options, pointsThreshold: 0.05 })).toHaveLength(0);
  }
  expect(() => points({ positions: [[0,0,0]], maxScreen: -1 })).toThrow();
});
