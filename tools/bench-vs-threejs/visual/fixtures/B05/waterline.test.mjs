import { strict as assert } from "node:assert";
import { test } from "node:test";
import { buildScene, heightAt, measureWaterline, measureWaterlineSequence, sampleFrame } from "./fixture.mjs";
import { staffColumns } from "./waterline.mjs";
import { projectedIds } from "../B03/mount.mjs";

test("B05 physical receiver is stable across recipes, cuts, rotation and submersion", () => {
  for (const recipe of ["default","matched","isolation"]) {
    const scene = buildScene({ recipe });
    assert.equal(projectedIds(scene).get("waterline-staff"), 3);
    assert.equal(scene.maskGaps.waterline, undefined);
  }
  for (const loop of ["continuous","reset"]) for (let index=0; index<240; index++) {
    const state = sampleFrame(index, { loop });
    for (const { col, at, rowAt } of staffColumns(state)) {
      assert.ok(col >= 0 && col < state.width);
      for (const y of [-0.31,0,0.31]) {
        const row = rowAt(y);
        assert.ok(row > 0 && row < state.height);
        const [x,py,z] = at(row);
        assert.ok(Math.abs(x+0.31) < 0.12 && Math.abs(py-y) < 1e-10 && z === -0.5);
      }
    }
  }
});

function probe(state, displacement, origin) {
  const { index, width, height } = state;
  const ids = new Uint32Array(width*height), radiance = new Float32Array(4*width*height);
  for (const { col, at } of staffColumns(state)) {
    for (let row=0; row<height; row++) {
      const [x,y,z] = at(row+0.5);
      const p = (origin === "top-left" ? row : height-row-1)*width + col;
      if (Math.abs(y) > 0.55) continue;
      const dry = y >= heightAt(x,z,state.time) + displacement;
      if (dry || origin === "top-left") ids[p] = 3;
      radiance[4*p] = dry ? 2 : 0.2;
    }
  }
  return { index, width, height, ids, radiance, origin };
}

test("B05 observed RGB edge measures a displaced waterline on visible and partly occluded receivers", () => {
  for (const [index,origin] of [[0,"bottom-left"],[160,"top-left"],[239,"bottom-left"]]) {
    const state = sampleFrame(index, { loop: "reset" });
    const clean = measureWaterline(state, probe(state, 0, origin));
    assert.equal(clean.samples.length,3);
    assert.ok(clean.heightErrorCm < 1);
    const shifted = measureWaterline(state, probe(state, 0.04, origin));
    assert.ok(shifted.heightErrorCm > 3 && shifted.heightErrorCm < 5);
  }
});

test("B05 refuses stale, blank, nonfinite, absent and ambiguous readbacks", () => {
  const state = sampleFrame(73,{ width: 640, height: 360 });
  const raw = probe(state,0,"top-left");
  for (const replacement of [{ index: 74 }, { width: 90 }, { origin: null }, { ids: null }]) {
    assert.throws(() => measureWaterline(state,{ ...raw, ...replacement }),/Invalid/);
  }
  raw.radiance.fill(NaN);
  assert.throws(() => measureWaterline(state,raw), /Nonfinite/);
  raw.radiance.fill(4);
  assert.throws(() => measureWaterline(state,raw), /Missing/);
  raw.ids.fill(0);
  assert.throws(() => measureWaterline(state,raw), /Missing/);
});

test("B05 streamed sequence includes every frame and rejects substituted captures", async () => {
  const options = { width: 320, height: 180, loop: "reset" };
  const sequence = await measureWaterlineSequence(state =>
    probe(state, state.index === 123 ? 0.09 : 0, "top-left"), options);
  assert.equal(sequence.frames.length, 240);
  assert.equal(sequence.heightErrorCm, sequence.frames[123].heightErrorCm);
  assert.ok(sequence.heightErrorCm > 7);
  await assert.rejects(measureWaterlineSequence(state =>
    probe(sampleFrame(0, options), 0, "top-left"), options), /Invalid/);
});

test("B05 matched RGB captures and native RGBA captures have identical edges", () => {
  const state = sampleFrame(94, { width: 640, height: 360 });
  const raw = probe(state, 0.04, "top-left");
  const rgb = raw.radiance.filter((_, index) => index % 4 !== 3);
  const read = radiance => measureWaterline(state, { ...raw, radiance });
  assert.deepEqual(read(rgb), read(raw.radiance));
  assert.throws(() => read(rgb.subarray(1)), /Invalid/);
});
