import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as room from "./fixture.mjs";
import * as forest from "../B04/fixture.mjs";
import * as ocean from "../B05/fixture.mjs";

const manifest = JSON.parse(readFileSync(new URL("../../manifest.json", import.meta.url), "utf8"));
const root = new URL("../../../../../", import.meta.url);
for (const world of [room, forest, ocean]) {
  test(world.fixture.id + " pins assets, shot order, mask ids and independent reference access", async () => {
    const { id, masks, assets } = world.fixture;
    const spec = manifest.scenes.find(s => s.id === id);
    assert.deepEqual(masks, spec.masks);
    for (const { path, sha256, license, transform } of assets) {
      assert.ok(license && transform);
      assert.equal(createHash("sha256").update(readFileSync(new URL(path, root))).digest("hex"), sha256);
    }
    for (const loop of manifest.loops) {
      const frames = Array.from({length: manifest.frames}, (_, i) => world.sampleFrame(i, { loop }));
      assert.deepEqual(frames.filter(f => f.historyReset).map(f => f.index), loop === "continuous" ? [0] : [0,120,180]);
      assert.equal(frames[239].width, loop === "continuous" ? 1920 : 1080);
      assert.deepEqual(frames[120], world.sampleFrame(120, { loop }));
      assert.equal(frames[60].time, 1);
      assert.ok(frames.every(f => f.camera.position.every(Number.isFinite)));
    }
    assert.throws(() => world.sampleFrame(-1));
    assert.throws(() => world.sampleFrame(240));
    assert.throws(() => world.measureGates([]));
    const handle = await world.loadReference({ loop: "continuous" });
    assert.ok(handle.frame(0).controls);
    await assert.rejects(handle.capture());
    handle.dispose();
    assert.throws(() => handle.frame(0));
  });
}

test("B03 controls exercise portal opening, planar mirroring and convergent wall irradiance", () => {
  assert.deepEqual(room.sampleFrame(0).camera.position, [0,1.6,2]);
  assert.deepEqual(room.sampleFrame(239).camera.position, [2,1.6,-2]);
  assert.ok(Math.abs(room.sampleFrame(90).transforms.door.rotation[1]) < 1e-9);
  assert.equal(room.sampleFrame(120).transforms.door.rotation[1], -Math.PI / 2);
  for (let i = 0; i < 240; i++) {
    const state = room.sampleFrame(i);
    const seat = state.transforms["chair-seat"].position;
    const image = state.transforms["virtual-seat"].position;
    assert.equal((image[2] + seat[2]) / 2, -3);
    assert.ok(seat[2] > state.camera.position[2]);
    assert.equal(image[0], seat[0]);
  }
  const shots = room.fixture.variants.map(variant => room.buildScene({ variant }));
  assert.deepEqual(shots.map(s => s.indirect.length), [1,0,8,8]);
  const lux = room.redBounce(96);
  assert.ok(Math.abs(lux / room.redBounce() - 1) < 0.005);
  const observation = {redBounceLux: lux, edgePixels: 2000, leakedPixels: 1, chairPixels: 100};
  const gates = room.measureGates([observation]);
  assert.ok(gates.bounceError < 0.05);
  assert.equal(gates.depthLeakFraction, 0.0005);
  assert.equal(room.measureGates([{...observation, chairPixels: 0}]).missingChair, 1);
  assert.throws(() => room.measureGates([{...observation, edgePixels: 0}]));
});

test("B04 PCG placements stay grounded and the same seed reproduces both populations", () => {
  const a = forest.buildScene(), b = forest.buildScene({seed: 1414});
  assert.equal(a.nodes[1].transforms.length, 2048);
  assert.equal(a.nodes[2].transforms.length, 100000);
  for (const j of [1,2]) {
    const transforms = a.nodes[j].transforms;
    for (const i of [0,1,transforms.length - 1]) {
      const { position: [,y,z] } = transforms[i];
      assert.equal(y, -z * forest.fixture.slope);
      assert.deepEqual(transforms[i], b.nodes[j].transforms[i]);
    }
  }
  assert.equal(forest.sampleFrame(0).elevation, 35);
  assert.equal(forest.sampleFrame(239).elevation, 8);
  assert.equal(forest.sampleFrame(60).windOffset, 3);
  assert.equal(forest.transmission(80), 0.02);
  const gates = forest.measureGates([{
    roots: [{rest:[0,0,0],observed:[0.002,0,0]}], fog: [{depth:80,observed:0.021}],
    cascadeEdges: [{before:10,after:12}], visibleIds:[1,2], expectedIds:[1,2,3]
  }]);
  assert.equal(gates.rootDriftMm, 2);
  assert.ok(gates.transmittanceError > 0.03);
  assert.equal(gates.shadowDiscontinuityPx, 2);
  assert.equal(gates.lodHoles, 1);
});

test("B05 current reversal is continuous and isolation disables just the raised pool", () => {
  assert.equal(ocean.sampleFrame(119).offset, ocean.sampleFrame(121).offset);
  assert.equal(ocean.sampleFrame(120).current, -0.6);
  assert.deepEqual(ocean.buildScene({recipe:"isolation"}).water.map(b => b.id), ["ocean","river"]);
  assert.equal(ocean.buildScene().water[2].height, 0.6);
  assert.equal(ocean.heightAt(0,0,0), 0);
  for (const loop of manifest.loops) {
    const observations = Array.from({length:240}, (_,index) => {
      const state = ocean.sampleFrame(index, {loop});
      return { index, loop, submerged: state.submerged, buoyHeight: state.transforms.buoy.position[1],
        disabledPool: [12,20], poolControl: [12,20], distance: 1, transmission: ocean.attenuation(1) };
    });
    assert.deepEqual(ocean.measureGates(observations), {
      heightErrorCm:0, crossingErrorFrames:0, nonfinite:0, changedDisabledPool:0, attenuationError:0
    });
    observations[123].transmission[0] = NaN;
    observations[92].disabledPool[0]++;
    observations[150].buoyHeight += 0.03;
    const bad = ocean.measureGates(observations);
    assert.equal(bad.nonfinite, 1);
    assert.equal(bad.changedDisabledPool, 1);
    assert.ok(bad.heightErrorCm > 1);
    assert.throws(() => ocean.measureGates(observations.reverse()));
  }
});
