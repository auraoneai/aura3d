import { test } from "node:test";
import assert from "node:assert/strict";
import { createGateReader } from "./gates.mjs";

function capture(ids, red = 2) {
  return { width: ids.length, height: 1, ids: Uint32Array.from(ids),
    linear: Float32Array.from(ids.flatMap(() => [red, 1, 1])) };
}

test("B03 scores independent receiver, planar and aperture visibility across the dolly", () => {
  const reader = createGateReader();
  reader.push({ sample: capture([0,5,5,0]), reference: capture([0,5,5,0]) });
  reader.push({ sample: capture([0,0,6,0]), reference: capture([0,6,6,0]) });
  reader.push({ sample: capture([4,4,0],1.5), reference: capture([4,4,3]) });
  reader.push({ sample: capture([4,4,3]), reference: capture([4,4,3]) });
  assert.deepEqual(reader.finish(), { missingChair: 1, depthLeakFraction: 0.25, bounceError: 0.5 });
});

test("B03 rejects reused captures, absent signal and zeroed sample masks", () => {
  const reader = createGateReader();
  const reference = capture([5,3,4]);
  assert.throws(() => reader.push({ sample: reference, reference }), /independent/);
  reader.push({ sample: capture([5,3,4]), reference: capture([5,3,4],1) });
  assert.throws(() => reader.finish(), /Missing B03/);
  reader.push({ sample: capture([0,0,0]), reference });
  assert.deepEqual(reader.finish(), { missingChair: 1, depthLeakFraction: 0.5, bounceError: 1 });
});

test("B03 isolation needs paired reflection controls and still checks direct openings", () => {
  const reader = createGateReader({ recipe: "isolation" });
  const sample = capture([0,0,4],1), reference = capture([5,0,4],1);
  assert.throws(() => reader.push({ sample, reference }), /paired reflection/);
  sample.controls = { reflection: capture([5,3,4]) };
  reference.controls = { reflection: capture([5,3,4]) };
  reader.push({ sample, reference });
  assert.deepEqual(reader.finish(), { bounceError: 0, missingChair: 0, depthLeakFraction: 0.5 });
});
