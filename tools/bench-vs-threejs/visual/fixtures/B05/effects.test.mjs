import { test } from "node:test";
import assert from "node:assert/strict";
import { buildScene, sampleFrame, measureWaterEffects, assertWaterSequence } from "./fixture.mjs";
import { applyWaterOptics } from "./optics.mjs";

const modes = ["full", "no-shore", "no-caustics"];
const state = sampleFrame(0, { width: 3, height: 2 });

function frame(waterIsolation) {
  const ids = Uint32Array.of(0,2,3,0,5,0);
  const radiance = new Float32Array(18).fill(4);
  if (waterIsolation === "no-shore") radiance.fill(6,0,3);
  if (waterIsolation === "no-caustics") {
    radiance.fill(3,9,12);
    radiance.fill(1,15,18);
  }
  return { ...state, ids, radiance, waterIsolation };
}

test("B05 isolated controls retain the shot, water bodies, pool condition and receiver geometry", () => {
  for (const recipe of ["matched","isolation","default"]) {
    const raw = buildScene({ recipe });
    assert.deepEqual(Object.keys(raw.maskGaps), ["shore-foam","caustic-centroid"]);
    for (const waterIsolation of modes) {
      const scene = buildScene({ recipe, waterIsolation });
      assert.deepEqual(scene, { ...raw, maskGaps: {}, waterIsolation });
    }
  }
  assert.throws(() => buildScene({ waterIsolation: "disable-water" }), /Unknown/);
});

test("B05 isolated comparator draws use the same programs, disabling exactly one contribution", () => {
  for (const stage of ["surface","receiver"]) {
    const clock = { value: 1.25 };
    const programs = modes.map(waterIsolation => {
      const material = {};
      applyWaterOptics(material,buildScene({waterIsolation}),clock,stage);
      const shader = { uniforms: {}, vertexShader: "#include <project_vertex>", fragmentShader: "#include <opaque_fragment>" };
      material.onBeforeCompile(shader);
      assert.equal(shader.uniforms.b05Clock,clock);
      const control = { fragmentShader: "uniform uint projectedId;" };
      material.onBeforeCompile(control);
      assert.deepEqual(control,{ fragmentShader: "uniform uint projectedId;" });
      assert.throws(() => material.onBeforeCompile({ fragmentShader: "" }), /Missing/);
      return shader;
    });
    assert.deepEqual(programs.map(p => p.uniforms.b05Gain.value),stage === "surface" ? [1,0,1] : [1,1,0]);
    assert.equal(new Set(programs.map(p => p.fragmentShader)).size,1);
    assert.match(programs[0].fragmentShader,stage === "surface" ? /b05Band/ : /determinant\(b05J\)/);
  }
});

test("B05 linear differences retain authored IDs and weight centroid by focused excess light", () => {
  const captures = modes.map(frame);
  const result = measureWaterEffects(state,...captures);
  assert.deepEqual(Array.from(result.ids),[1,2,3,4,5,4]);
  assert.deepEqual(Array.from(captures[0].ids),[0,2,3,0,5,0]);
  assert.equal(result.shorePixels,1);
  assert.equal(result.causticPixels,2);
  assert.ok(Math.abs(result.causticEnergy - 4) < 1e-8);
  assert.ok(Math.abs(result.centroidPx[0]-2) < 1e-8);
  assert.ok(Math.abs(result.centroidPx[1]-1.5) < 1e-8);
  const dark = frame("no-caustics");
  dark.radiance.fill(8);
  const empty = measureWaterEffects(state,captures[0],captures[1],dark);
  assert.equal(empty.centroidPx,null);
  const rows = Array.from({length:240},(_,index)=>({...empty,index}));
  assert.throws(()=>assertWaterSequence(rows), /Missing observed/);
  rows[0]=result;
  assertWaterSequence(rows);
  assert.throws(()=>assertWaterSequence(rows.slice(1)), /240/);
  rows[1]=result;
  assert.throws(()=>assertWaterSequence(rows), /Invalid/);
});

test("B05 mismatched cameras, variant swaps, stale frames, ID drift and invalid colors fail closed", () => {
  for (const mutate of [
    f=>{ f.camera={}; }, f=>{ f.waterIsolation="no-shore"; }, f=>{ f.index=1; }, f=>{ f.ids[4]=3; },
    f=>{ f.width=2; }, f=>{ f.origin="bottom-left"; }, f=>{ f.radiance[12]=NaN; }
  ]) {
    const frames=modes.map(frame);
    mutate(frames[2]);
    assert.throws(()=>measureWaterEffects(state,...frames), /B05/);
  }
});

test("B05 matched harness composes both differential masks and the independent waterline", async () => {
  const { composeCapture, captureVariants } = await import("../../../harness/isolated-captures.mjs");
  const { staffColumns } = await import("./waterline.mjs");
  const { heightAt } = await import("./fixture.mjs");
  const job = { id: "B05", arm: "aura", backend: "webgl2", mode: "visual", width: 640, height: 360 };
  const pose = sampleFrame(90, job);
  const { width, height, camera } = pose;
  const captures = captureVariants(job).map(({ waterIsolation }) => {
    const ids = new Uint32Array(width*height);
    const radiance = new Float32Array(3*width*height);
    for (const { col, at } of staffColumns(pose)) {
      for (let row=0; row<height; row++) {
        const [x,y,z] = at(row+0.5);
        const p = row*width + col;
        ids[p] = 3;
        radiance[3*p] = y >= heightAt(x,z,pose.time) ? 2 : 0.2;
      }
    }
    if (waterIsolation !== "no-shore") radiance[0] = 0.6;
    if (waterIsolation !== "no-caustics") radiance[3] = 0.5;
    return { waterIsolation, ids, radiance, frame: 90, timeUs: 1500000, camera, display: Uint8Array.of(1) };
  });
  const measured = await composeCapture(job,captures,90,width,height);
  assert.deepEqual(Array.from(measured.ids.slice(0,2)),[1,4]);
  assert.deepEqual(measured.isolation.centroidPx,[1.5,0.5]);
  assert.equal(measured.isolation.samples.length,3);
  assert.ok(measured.isolation.heightErrorCm < 1);
});
