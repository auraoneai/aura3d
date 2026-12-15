import { unpackFoliage } from "./readback.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { createGateReader } from "./gates.mjs";
import { buildDrawScene, controls, sampleFrame } from "./fixture.mjs";

test("B04 measures raw observations and rejects missing, occluded and stale probes", () => {
  const seq = { seed: 12, reference: { frames: [{ visibleIds: [10, 11] }, { visibleIds: [9, 10] }] } };
  const scene = buildDrawScene(seq);
  const reader = createGateReader(seq);
  const capture = frame => {
    const state = sampleFrame(frame, { width: 8, height: 4 });
    const { rootProbes, viewDepthM, transmittance } = controls(state, scene);
    const plane = () => {
      const ids = new Uint32Array(32);
      ids.set([2, 4, 3, 3, 3, 3]);
      return { width: 8, height: 4, ids };
    };
    return { frame, sample: plane(), reference: plane(), record: {
      frame, shadowSubmission: frame + 1,
      cascadeBands: [{ index: 0, row: 0, left: 2, right: 5 }],
      cascadeEdges: [{ index: 0, row: 0, before: 3, after: 5 }],
      foliage: { visibleIds: [10],
        roots: rootProbes.map(({ index, rest }) => ({ index, position: [...rest] })),
        fog: viewDepthM.map((depth, i) => ({ depth, transmittance: transmittance[i] })) }
    } };
  };
  const first = capture(0), second = capture(1);
  assert.throws(() => reader.finish(), /no exterior/);
  first.record.foliage.roots[0].position[0] += 0.002;
  first.record.foliage.fog[4].transmittance *= 1.05;
  reader.push(first);
  assert.throws(() => reader.push(first), /stale/);
  for (const mutate of [
    c => { c.sample.ids[4] = 0; },
    c => { c.record.foliage.fog.pop(); },
    c => { c.record.foliage.roots.reverse(); },
    c => { c.record.foliage.visibleIds = [99999]; }
  ]) {
    const c = structuredClone(second);
    mutate(c);
    assert.throws(() => reader.push(c), /B04/);
  }
  reader.push(second);
  const result = reader.finish();
  assert.ok(Math.abs(result.rootDriftMm - 2) < 1e-8);
  assert.ok(Math.abs(result.transmittanceError - 0.05) < 1e-8);
  assert.equal(result.shadowDiscontinuityPx, 2);
  assert.equal(result.lodHoles, 2);
});

test("B04 unpacks original tree IDs, root XYZ and transmission only from bound native planes", () => {
  const frame = { width: 4, height: 1 };
  const raw = { frame, submissionFrameId: 10, origin: "top-left",
    rootXYZ: Float32Array.of(1,2,3), treeIds: Uint32Array.of(9,0,1,9), transmission: Float32Array.of(0.5) };
  const read = fields => unpackFoliage({ ...raw, ...fields }, frame, 10, [{ index: 32 }], [40], 10,
    Uint32Array.of(4,2,0,4));
  assert.deepEqual(read({}), { roots: [{ index: 32, position: [1,2,3] }],
    fog: [{ depth: 40, transmittance: 0.5 }], visibleIds: [0,8] });
  assert.throws(() => read({ frame: { ...frame } }), /readback/);
  assert.throws(() => read({ submissionFrameId: 9 }), /readback/);
  assert.throws(() => read({ treeIds: Uint32Array.of(1,1,0,0) }), /masks/);
});
