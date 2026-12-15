import { test } from "node:test";
import assert from "node:assert/strict";
import { attenuation, heightAt, sampleFrame } from "./fixture.mjs";
import { staffColumns } from "./waterline.mjs";
import { createGateReader } from "./gates.mjs";

const seq = { loop: "reset", recipe: "isolation", width: 320, height: 180 };

function capture(state, shift = 0) {
  const { width, height } = state;
  const ids = new Uint32Array(width*height), linear = new Float32Array(width*height*3);
  for (const { col, at } of staffColumns(state)) {
    for (let row = 0; row < height; row++) {
      const [x,y,z] = at(row+0.5);
      const p = row*width+col;
      ids[p] = 3;
      linear[3*p] = y < heightAt(x,z,state.time) + shift ? 0.25 : 1;
    }
  }
  return { width, height, ids, linear };
}

function pair(frame, shift) {
  const state = sampleFrame(frame, seq);
  const [x,,z] = state.camera.position;
  const water = {
    index: frame, buoyPosition: state.transforms.buoy.position.slice(),
    surfaceAtEye: heightAt(x,z,state.time), disabledPool: [1,2,3], poolControl: [1,2,3],
    incident: [2,2,2], transmitted: attenuation(1).map(n => 2*n), distance: 1
  };
  return { frame, record: { frame, water }, sample: capture(state, shift), reference: capture(state) };
}

test("B05 streams measured staff positions through rotation and detects probe defects", () => {
  const reader = createGateReader(seq);
  for (let frame = 0; frame < 240; frame++) {
    const row = pair(frame, frame === 190 ? 0.1 : 0);
    const { water } = row.record;
    if (frame === 17) {
      water.disabledPool[0]++;
      water.transmitted[2] *= 0.5;
      water.buoyPosition[1] = NaN;
    }
    if (frame === 100) water.surfaceAtEye = 1;
    reader.push(row);
    water.poolControl[2]++;
  }
  const result = reader.finish();
  assert.ok(result.heightErrorCm > 8 && result.heightErrorCm < 12);
  assert.ok(result.crossingErrorFrames > 1);
  assert.equal(result.nonfinite, 1);
  assert.equal(result.changedDisabledPool, 1);
  assert.equal(result.attenuationError, 0.5);
});

test("B05 rejects stale, incomplete and unobservable measurements", () => {
  const reader = createGateReader(seq);
  assert.throws(() => reader.push(pair(1)), /Stale/);
  const row = pair(0);
  const { water } = row.record;
  row.record.water = undefined;
  assert.throws(() => reader.push(row), /water probes/);
  row.record.water = { ...water, poolControl: water.disabledPool };
  assert.throws(() => reader.push(row), /pool pair/);
  row.record.water = { ...water, incident: [0,0,0] };
  assert.throws(() => reader.push(row), /radiance pair/);
  row.record.water = water;
  row.sample.linear.fill(1);
  assert.throws(() => reader.push(row), /contrast/);
  assert.throws(() => reader.finish(), /full B05 loop/);
});
