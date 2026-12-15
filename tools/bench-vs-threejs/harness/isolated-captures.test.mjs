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
  for (const [id, count] of [["B05", 3], ["B06", 2], ["B08", 2], ["B10", 2], ["B01", 2], ["B02", 2], ["B04", 1]]) {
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

test("offline verification derives shadow IDs again and refuses changed control bytes", async t => {
  const { verifyControls } = await import("../visual/validate.mjs");
  const { encodeRadiance } = await import("../visual/capture.mjs");
  const { default: sharp } = await import("sharp");
  const { createHash } = await import("node:crypto");
  const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const root = mkdtempSync(join(tmpdir(), "isolation-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const hash = b => createHash("sha256").update(b).digest("hex");
  const store = (path, bytes) => {
    writeFileSync(join(root, path), bytes);
    return { path, sha256: hash(bytes) };
  };
  const frames = pair();
  const runId = "fixture";
  mkdirSync(join(root, "batch", runId), { recursive: true });
  const base = "batch/" + runId + "/3";
  const png = await sharp({ create: { width: 3, height: 1, channels: 3, background: "#ffffff" } }).png().toBuffer();
  const controls = captureVariants(job).map((variant, i) => {
    const prefix = base + ".pass" + i;
    return { variant, runId, index: 3, camera: frames[i].camera, timeUs: 50000,
      display: store(prefix + ".png", png), ids: store(prefix + ".ids", Buffer.from(frames[i].ids.buffer)),
      radiance: store(prefix + ".exr", encodeRadiance(frames[i].radiance, 3, 1)) };
  });
  const measured = await composeCapture(job, frames, 3, 3, 1);
  const record = { ...job, runId, frame: 3, timeUs: 50000, controls, isolation: measured.isolation,
    cameraSha256: hash(JSON.stringify(frames[0].camera)), display: store(base + ".png", png), radiance: controls[0].radiance };
  const sample = { width: 3, height: 1, ids: measured.ids };
  await verifyControls(root, record, sample);
  await assert.rejects(verifyControls(root, record, { ...sample, ids: frames[0].ids }), /replay mismatch/);
  writeFileSync(join(root, controls[1].radiance.path), "changed");
  await assert.rejects(verifyControls(root, record, sample), /digest mismatch/);
});

test("B03 isolation measures the reflection footprint without replacing direct light", async () => {
  const room = { ...job, id: "B03", recipe: "isolation" };
  const frames = pair().map((frame, i) => ({
    ...frame, ...captureVariants(room)[i], ids: Uint32Array.from([1, i ? 3 : 0, 4])
  }));
  assert.equal(captureVariants({ ...room, recipe: "matched" }).length, 1);
  const result = await composeCapture(room, frames, 3, 3, 1);
  assert.deepEqual([...result.ids], [1, 3, 4]);
  assert.equal(result.radiance, frames[0].radiance);
  assert.equal(result.display, frames[0].display);
  assert.equal(frames[0].ids[1], 0);
  frames[0].ids[1] = 4;
  await assert.rejects(composeCapture(room, frames, 3, 3, 1), /overlaps/);
});
