import { test } from "node:test";
import assert from "node:assert/strict";
import { captureVariants, checkPair, composeCapture } from "./isolated-captures.mjs";

const job = { mode: "visual", arm: "aura", backend: "webgl2", id: "B06" };
function pair() {
  return captureVariants(job).map(({ b06ShadowPass }, index) => ({
    b06ShadowPass, frame: 3, timeUs: 50000, camera: { position: [0, 1, 0] },
    ids: new Uint32Array([6, 6, 1]), display: new Uint8Array([1]),
    radiance: new Float32Array([index, 0, 0, 1, 1, 1, 0, 0, 0])
  }));
}
test("isolation sessions apply only to visual captures and do not mutate the job", () => {
  for (const [id, count] of [["B05", 3], ["B06", 2], ["B08", 2], ["B10", 2], ["B01", 1]]) {
    const visual = Object.freeze({ ...job, id });
    assert.equal(captureVariants(visual).length, count);
    const timing = { ...visual, mode: "timing" };
    assert.deepEqual(captureVariants(timing), [timing]);
  }
});
test("paired shadow evidence preserves raw IDs and selects only affected receivers", async () => {
  const frames = pair();
  const result = await composeCapture(job, frames, 3, 3, 1);
  assert.deepEqual([...result.ids], [6, 0, 1]);
  assert.deepEqual([...frames[0].ids], [6, 6, 1]);
  assert.equal(result.isolation.shadowPixels, 1);
});
test("reject stale, mislabeled, aliased or incomplete companion captures", () => {
  for (const key of ["ids", "radiance", "timeUs", "camera", "frame", "display", "b06ShadowPass"]) {
    const frames = pair();
    frames[1][key] = ["ids", "radiance", "b06ShadowPass"].includes(key) ? frames[0][key] : null;
    assert.throws(() => checkPair(job, frames, 3, 3, 1));
  }
  assert.throws(() => checkPair(job, pair().slice(1), 3, 3, 1));
});
