import assert from "node:assert/strict";
import test from "node:test";
import { sampleFrame } from "./fixture.mjs";
import { createGateReader } from "./gates.mjs";

function car(line, trim = 3) {
  const frame = {
    ids: Uint32Array.from([...line.map(() => 1), trim]),
    width: line.length + 1, height: 1,
    linear: Float32Array.from([...line, 0].flatMap(value => [value, value, value]))
  };
  return { ...frame, controls: { alternate: { ...frame, linear: new Float32Array(frame.linear.length).fill(1) } } };
}

test("B01 retains worst hood moments, counts only excluded trim and respects the trim edit", () => {
  const reader = createGateReader({});
  const reference = car([1, 2, 1, 1, 1]);
  reader.push({ frame: 60, sample: car([1, 1, 1, 3, 1], 4), reference });
  reader.push({ frame: 120, sample: car([1, 2, 1, 2, 1]), reference });
  reader.push({ frame: 180, sample: car([1, 2, 1, 1, 1], 4), reference });
  const gates = reader.finish();
  assert.equal(gates.changedTrimIds, 1);
  assert.equal(gates.centroidErrorPx, 2);
  assert.equal(gates.widthErrorPx, 1);
  assert.ok(Math.abs(gates.coatEnergyError - 1) < 1e-8);
});

test("B01 removes nonuniform coat-off illumination from paired scans", () => {
  const reader = createGateReader({});
  const sample = { ...car([1, 3, 4]), controls: { alternate: car([1, 2, 4]) } };
  const reference = { ...car([2, 2, 1]), controls: { alternate: car([2, 1, 1]) } };
  reader.push({ frame: 0, sample, reference });
  assert.deepEqual(reader.finish(), { centroidErrorPx: 0, widthErrorPx: 0, coatEnergyError: 0, changedTrimIds: 0 });
  assert.throws(() => reader.push({ frame: 1, sample: { ...car([1, 2, 3]), controls: {} }, reference }), /unpaired/);
  assert.throws(() => createGateReader().finish(), /missing/);
});


test("B01 reverses the coat toggle for isolation without moving the camera", () => {
  for (const recipe of ["matched", "default", "isolation"]) {
    const primary = sampleFrame(120, { recipe, coatPass: "primary" });
    const alternate = sampleFrame(120, { recipe, coatPass: "alternate" });
    assert.deepEqual(alternate, { ...primary, coat: !primary.coat });
  }
  const reader = createGateReader({ recipe: "isolation" });
  const sample = { ...car([1, 1, 1]), controls: { alternate: car([1, 3, 1]) } };
  reader.push({ frame: 0, sample, reference: sample });
  assert.equal(reader.finish().coatEnergyError, 0);
});

test("replay requires 240 ordered frames and rejects a substituted scene score", async () => {
  const { openSceneMeasurements } = await import("../../validate.mjs");
  const seq = { id: "B01", viewport: "desktop", recipe: "matched" };
  const reader = await openSceneMeasurements(seq, "aura");
  await assert.rejects(reader.push({ frame: 1 }), /order/);
  await assert.rejects(reader.finish(), /incomplete/);
  for (let frame = 0; frame < 240; frame++) {
    const sample = car([1, 1, 2, 1]), reference = car([1, 2, 1, 1]);
    await reader.push({ frame, sample, reference });
  }
  await assert.rejects(reader.finish({ centroidErrorPx: 0 }), /differ from replay/);
  assert.equal((await reader.finish()).centroidErrorPx, 1);
});
