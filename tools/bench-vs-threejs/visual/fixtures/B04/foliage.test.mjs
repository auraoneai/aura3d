import test from "node:test";
import assert from "node:assert/strict";
import { projectedIds } from "../B03/mount.mjs";
import { buildDrawScene, controls, fixture, loadReference, sampleFrame } from "./fixture.mjs";
import { rootProbes } from "./foliage.mjs";

const scene = buildDrawScene();
const rest = sampleFrame(0);

test("B04 separates near and distant pivots over the whole 20 m track without duplicate trees", () => {
  const ids = projectedIds(scene);
  const trees = scene.nodes.filter(n => n.kind === "forest");
  const indices = new Set();
  assert.equal(trees.length, 2);
  for (const batch of trees) {
    assert.ok(batch.transforms.length > 0);
    batch.transforms.forEach(({ position: [, y, z] }, i) => {
      const d = (0.4 * (y - 2) - 38 * z) / Math.hypot(0.4, 38);
      assert.equal(ids.get(batch.name), d >= 40 ? 4 : 0);
      const index = batch.instanceIds[i];
      assert.ok(Number.isInteger(index) && index >= 0 && index < fixture.trees);
      assert.ok(!indices.has(index));
      indices.add(index);
    });
  }
  assert.equal(indices.size, 2048);
  assert.deepEqual(Object.keys(scene.maskGaps), ["cascade-boundaries"]);
  assert.equal(ids.get("$background"), 5);
});

test("B04 partitions the original triangle, sharing wind inputs and exact seam vertices", () => {
  const grass = scene.nodes.filter(n => n.kind === "grass");
  const ids = projectedIds(scene);
  assert.deepEqual(grass.map(n => ids.get(n.name)), [2, 0, 0, 1]);
  assert.equal(grass[0].transforms.length, 100000);
  let twiceArea = 0;
  for (const n of grass) {
    assert.equal(n.transforms, grass[0].transforms);
    const [a,b,,c,d,,e,f] = n.positions;
    const signed = (c-a)*(f-b)-(d-b)*(e-a);
    assert.ok(signed > 0);
    twiceArea += signed;
  }
  assert.ok(Math.abs(twiceArea - (0.02 * 0.35 + 0.008 * 0.28)) < 1e-12);
  const [base, lower, upper, tip] = grass.map(n => n.positions);
  assert.deepEqual(base.slice(6), lower.slice(0,3));
  assert.deepEqual(base.slice(3,6), lower.slice(3,6));
  assert.deepEqual(lower.slice(0,3), upper.slice(0,3));
  assert.deepEqual(lower.slice(6), upper.slice(3,6));
  assert.deepEqual(upper.slice(6), tip.slice(0,3));
  assert.deepEqual(upper.slice(3,6), tip.slice(3,6));
  assert.deepEqual(base.slice(0,3), [0,0,0]);
  assert.deepEqual(tip.slice(6), [-0.008,0.35,0]);
});

test("B04 projects the target to center and filters off-frustum roots", () => {
  const transforms = [[-10,2,4], [300,2,-3], [-10,2,-510], rest.camera.target].map(position => ({ position }));
  const [sample] = rootProbes(transforms, rest, 1);
  assert.equal(sample.index, 3);
  assert.deepEqual(sample.pixel, [960,540]);
  assert.throws(() => rootProbes(transforms, rest, 2), /Insufficient/);
});

test("B04 analytic controls follow reset, viewport rotation and isolation", async () => {
  const ref = await loadReference({ recipe: "isolation", loop: "reset" });
  try {
    for (const index of [0, 119, 120, 179, 180, 239]) {
      const frame = ref.frame(index);
      const expected = controls(frame, scene);
      assert.equal(frame.controls.windPhaseM, 0);
      assert.equal(expected.windPhaseM, frame.time * 3);
      assert.equal(frame.controls.rootProbes.length, 128);
      assert.deepEqual(frame.controls.rootProbes, expected.rootProbes);
      for (const { pixel: [x, y], index: i, rest } of frame.controls.rootProbes) {
        assert.ok(x >= 0 && y >= 0 && x < frame.width && y < frame.height);
        assert.deepEqual(rest, scene.nodes[2].transforms[i].position);
      }
    }
  } finally { ref.dispose(); }
});
