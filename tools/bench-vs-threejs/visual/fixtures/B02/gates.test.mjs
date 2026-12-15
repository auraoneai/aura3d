import assert from "node:assert/strict";
import test from "node:test";
import { objects, optics, sampleFrame } from "./fixture.mjs";
import { createGateReader } from "./gates.mjs";

const record = { visible: true, fallback: false, errors: [], missingDraws: 0 };
function product(shift = 0, absorption = 1) {
  const ids = new Uint32Array(24).fill(1);
  ids[23] = 2;
  const rgb = new Uint8Array(72);
  for (let x = 7; x < 18; x++) {
    rgb[3 * (x + shift)] = 255;
    rgb[3 * x + 1] = rgb[3 * x + 2] = 255;
  }
  const linear = new Float32Array(72).fill(1);
  linear[71] = absorption;
  const frame = { width: 24, height: 1, ids, rgb, linear };
  return { ...frame, controls: { clear: { ...frame, linear: new Float32Array(72).fill(1) } } };
}

test("B02 measures interior transitions, RGB edge displacement, vessel ratios and mount errors", () => {
  const reader = createGateReader({});
  reader.push({ record, sample: product(2, 0.75), reference: product() });
  reader.push({ record: { ...record, errors: ["mount failed"] }, sample: product(), reference: product() });
  assert.deepEqual(reader.finish(), { stripeTransitions: 2, fringeErrorPx: 2, absorptionError: 0.25, failedMounts: 1 });
});

test("B02 normalizes channel energy by the corresponding unattenuated capture", () => {
  const reader = createGateReader({});
  const sample = { ...product(0, 0.25), controls: { clear: product(0, 0.5) } };
  const reference = { ...product(0, 0.5), controls: { clear: product() } };
  reader.push({ record, sample, reference });
  assert.deepEqual(reader.finish(), { stripeTransitions: 2, fringeErrorPx: 0, absorptionError: 0, failedMounts: 0 });
  assert.throws(() => reader.push({ record, sample: { ...sample, controls: {} }, reference: product() }), /unpaired/);
});

test("B02 refuses missing edges and vessel masks", () => {
  const reader = createGateReader({});
  const blank = product();
  blank.rgb.fill(0);
  assert.throws(() => reader.push({ record, sample: blank, reference: product() }), /missing B02 RGB edge/);
  const sphere = product();
  sphere.ids.fill(1);
  const isolated = createGateReader({});
  isolated.push({ record, sample: sphere, reference: sphere });
  assert.throws(() => isolated.finish(), /invalid optical samples/);
});

test("B02 clear control changes only vessel attenuation and supports the analytic reference", () => {
  const primary = sampleFrame(0, { absorptionPass: "primary" });
  const clear = sampleFrame(0, { absorptionPass: "clear" });
  const pieces = objects(primary);
  pieces.at(-1).props.attenuationColor = "#ffffff";
  assert.deepEqual(objects(clear), pieces);
  assert.deepEqual(optics(clear).transmittance, [1, 1, 1]);
  const sample = product();
  sample.linear.set(optics(primary).transmittance, 69);
  const reader = createGateReader();
  reader.push({ record, sample, reference: { ...product(), controls: undefined } });
  assert.ok(reader.finish().absorptionError < 1e-6);
});
