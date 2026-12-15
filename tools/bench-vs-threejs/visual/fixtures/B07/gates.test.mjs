import assert from "node:assert/strict";
import test from "node:test";
import { createGateReader } from "./gates.mjs";

const image = ids => ({ width: 6, height: 1, ids: Uint32Array.from(ids) });
function replay(edit) {
  const reader = createGateReader({ recipe: "matched", loop: "continuous" });
  const telemetry = { spawnIds: Array.from({length:65536}, (_, i) => i), retainedBytes: Array(101).fill(25) };
  for (let frame = 0; frame < 240; frame++) {
    const ids = frame >= 180 ? [0,0,0,0,4,0] : [1,2,2,frame >= 60 && frame !== 120 ? 3 : 0,4,0];
    const row = { frame, sample: image(ids), reference: image(ids), record: { telemetry, missingDraws: 0, errors: [] } };
    edit?.(row);
    reader.push(row);
  }
  return reader.finish();
}

test("B07 measures exact spawn membership, coverage, occlusion, frame integrity and post-stop growth", () => {
  assert.deepEqual(replay(), { spawnIdErrors: 0, coverageError: 0, clippedWallFlare: 0, partialFrames: 0, unboundedGrowth: 0 });
  assert.deepEqual(replay(({ frame, sample, record }) => {
    if (!frame) record.telemetry.spawnIds[1] = 0;
    if (frame === 4) sample.ids[1] = 0;
    if (frame === 120) sample.ids[3] = 3;
    if (frame === 185) sample.ids[4] = 0;
    if (frame === 190) record.missingDraws++;
    if (frame === 239) record.telemetry.retainedBytes[100] += 32;
  }), { spawnIdErrors: 2, coverageError: 0.5, clippedWallFlare: 1, partialFrames: 2, unboundedGrowth: 32 });
});

test("B07 cannot substitute ROI labels or live heap sizes for spawn and disposal data", () => {
  assert.throws(() => replay(({ record }) => { delete record.telemetry; }), /spawn IDs/);
  assert.throws(() => replay(({ record }) => { record.telemetry.retainedBytes.length = 100; }), /100 stop/);
  assert.throws(() => replay(row => row.frame++), /out-of-order/);
});

import { measureStops } from "./lifecycle.mjs";
import { buildScene } from "./fixture.mjs";
test("B07 records actual launch indices only at frame zero of visual replay", () => {
  const scene = buildScene({ captureMasks: true });
  const state = scene.update(0);
  assert.equal(state.spawnIds.length, 65536);
  assert.equal(state.spawnIds.at(-1), 65535);
  assert.equal(scene.update(1).spawnIds, undefined);
});

test("B07 replay measures resource leaks after disposal on an isolated context", async () => {
  let buffer, cycles = 0;
  const gl = { ARRAY_BUFFER: 1, TRIANGLES: 2, NO_ERROR: 0,
    getParameter: () => buffer, getBufferParameter: () => 4, getExtension: () => null,
    bufferData() {}, drawArrays() {}, deleteBuffer() {}, getError: () => 0, isContextLost: () => false };
  const canvas = { getContext: () => gl };
  const options = { canvas: { ownerDocument: { createElement: () => canvas } } };
  const bytes = await measureStops(async replay => {
    assert.equal(replay.canvas, canvas);
    const context = canvas.getContext("webgl2");
    buffer = {};
    context.bufferData(1, 4);
    return { frame() { context.drawArrays(2, 0, 3); },
      dispose() { if (++cycles !== 50) context.deleteBuffer(buffer); } };
  }, options);
  assert.equal(bytes.length, 101);
  assert.equal(bytes[49], 0);
  assert.equal(bytes[100], 4);
});

test("B07 detects wall leakage even with the flare partly visible", () => {
  const result = replay(row => {
    if (row.frame !== 136) return;
    const ids = new Uint32Array(11*11);
    ids.set([1,2,4]);
    ids[5*11+6] = 3;
    row.reference = { ids, width:11, height:11 };
    row.sample = { ...row.reference, ids:ids.slice() };
    row.sample.ids[5*11+5] = 3;
  });
  assert.equal(result.clippedWallFlare,1);
});
