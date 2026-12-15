import assert from "node:assert/strict";
import test from "node:test";
import { glTimer, gpuTimer, readGL, readGPU } from "./device-gpu.mjs";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { checkInputs, stageDevice } from "./stage-device.mjs";
import { installedArm } from "./installed-arm.mjs";
import { connectDevice } from "./device.mjs";
import { mountArm } from "./matched-arm.mjs";

function fakeGL() {
  let current;
  return {
    disjoint: false, deleted: 0, reads: 0, queries: 0, QUERY_RESULT_AVAILABLE: 5,
    getExtension: () => ({ TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2 }),
    isContextLost: () => false,
    getParameter() { return this.disjoint; },
    createQuery() { return { id: this.queries++ }; },
    beginQuery(_key, query) { current = query; },
    endQuery() { current = null; },
    getQuery: () => current,
    getQueryParameter(query, key) {
      if (key === this.QUERY_RESULT_AVAILABLE) return true;
      this.reads++;
      return 1e6 + query.id * 1000;
    },
    flush() {}, deleteQuery() { this.deleted++; }
  };
}

test("rejects missing, overlapping, disjoint and stalled queries", async () => {
  assert.throws(() => glTimer({ getExtension: () => null }), /unmeasured/);
  const gl = fakeGL();
  const timer = glTimer(gl, 0);
  timer.begin();
  assert.throws(() => timer.begin(), /nested/);
  timer.end();
  gl.disjoint = true;
  await assert.rejects(timer.resolve(), /disjoint/);
  gl.disjoint = false;
  gl.getQueryParameter = () => false;
  await assert.rejects(timer.resolve(), /timeout/);
  timer.dispose();
  assert.equal(gl.deleted, 1);
});

test("staging rejects absent and cross-arm engine modules", () => {
  const paths = ["node_modules/@aura3d/engine/index.js", "node_modules/three/build/control.js"];
  for (const [i, arm] of ["aura", "three"].entries()) {
    checkInputs(arm, [paths[i]]);
    assert.throws(() => checkInputs(arm, paths), /mixed/);
    assert.throws(() => checkInputs(arm, []), /missing/);
  }
});

const job = {
  arm: "aura", id: "B01", mode: "timing", backend: "webgl2", seed: 1, recipe: "matched",
  viewport: "low", cell: "mock", browser: "mock", device: "mock", quality: "mock", loop: "continuous",
  width: 1, height: 2, warmup: 120, measure: 600
};

function session(gl, inspect = {}) {
  const canvas = { width: 1, height: 2, getContext: () => gl, remove() {} };
  const graph = {
    metadata: { arm: job.arm, id: job.id, tokens: 12 }, graphSha256: "observed", runtime: { aura: {} },
    load: () => ({
      frame(index) {
        assert.equal(gl.reads, 0);
        return { index, time: index / 60, width: 1, height: 2, camera: {} };
      }, dispose() {}
    })
  };
  const probe = {
    inspect: () => ({ ...job, renderer: "mock", workload: { actual: 1 }, ...inspect }),
    sample: () => ({ visible: true, inputAcknowledged: true, mapsReady: true, qualityReady: true,
      errors: [], missingDraws: 0, passes: [{ draws: 2 }], fallback: false, gpuBytes: 47 })
  };
  return connectDevice(job, graph, canvas, probe);
}

test("mounted runtime rejects unsupported devices and incorrect cell labels", async () => {
  for (const inspect of [{ renderer: "SwiftShader" }, { browser: "another" }, { workload: {} }]) {
    const device = await session(fakeGL(), inspect);
    await assert.rejects(mountArm(job, device.options), /hardware|mismatch/);
    await device.dispose();
  }
});

test("120 warmups, 600 delayed queries and one batch resolve on the mounted context", async t => {
  globalThis.requestAnimationFrame = callback => queueMicrotask(callback);
  t.after(() => delete globalThis.requestAnimationFrame);
  const gl = fakeGL();
  const device = await session(gl);
  const scene = await mountArm(job, device.options);
  assert.equal(device.identity.graphSha256, "observed");
  assert.match(device.identity.workloadSha256, /^[a-f0-9]{64}$/);
  const result = await scene.measure();
  assert.equal(result.samples.length, 600);
  assert.equal(result.samples[599].gpuMs, 1.599);
  assert.equal(result.samples[0].index, 0);
  assert.equal(result.peakBytes, 47);
  assert.equal(gl.deleted, 600);
  await assert.rejects(scene.measure(), /invalid timing/);
  await scene.dispose();
  await device.dispose();
});

test("GL captures top-down RGB32F and Uint32 IDs and restores read state", () => {
  const gl = fakeGL();
  let binding = "prior";
  Object.assign(gl, {
    isFramebuffer: Boolean, bindFramebuffer(_key, next) { binding = next; },
    getParameter: () => binding, bindBuffer() {}, pixelStorei() {}, readBuffer() {},
    checkFramebufferStatus: () => 1, FRAMEBUFFER_COMPLETE: 1, NO_ERROR: 0, getError: () => 0,
    readPixels(_x, _y, _w, _h, _format, _type, plane) {
      plane.set(binding === "normal" ? [0, -1, 0, 1, -1, 0, 0, 1] : binding === "linear" ? [4, 5, 6, 1, 1, 2, 3, 1] : [3, 0, 0, 0, 0xffffffff, 0, 0, 0]);
    }
  });
  const out = readGL(gl, { radiance: { framebuffer: "linear" }, ids: { framebuffer: "ids" }, normals: { framebuffer: "normal" } }, 1, 2);
  assert.deepEqual([...out.normals], [-1, 0, 0, 0, -1, 0]);
  assert.deepEqual([...out.radiance], [1, 2, 3, 4, 5, 6]);
  assert.deepEqual([...out.ids], [0xffffffff, 3]);
  assert.equal(binding, "prior");
  assert.throws(() => readGL(gl, {}, 1, 2), /missing/);
  assert.equal(binding, "prior");
});

test("WebGPU rejects reversed stamps, decodes padded planes and releases all buffers", async t => {
  Object.assign(globalThis, { GPUBufferUsage: {}, GPUTextureUsage: { COPY_SRC: 1 }, GPUMapMode: {} });
  t.after(() => { delete globalThis.GPUBufferUsage; delete globalThis.GPUTextureUsage; delete globalThis.GPUMapMode; });
  const timestamps = new BigUint64Array([100n, 3000100n]);
  let destroyed = 0;
  const device = {
    features: new Set(["timestamp-query"]), queue: { submit() {} }, createQuerySet: () => ({ destroy() {} }),
    createCommandEncoder: () => ({
      beginComputePass: () => ({ end() {} }), finish() {}, resolveQuerySet() {}, copyBufferToBuffer() {},
      copyTextureToBuffer({ texture }, { buffer }) { buffer.data = texture.data; }
    }),
    createBuffer: () => ({ data: timestamps.buffer, getMappedRange() { return this.data; },
      async mapAsync() {}, destroy() { destroyed++; } })
  };
  const timer = gpuTimer(device);
  timer.begin(); timer.end();
  assert.deepEqual(await timer.resolve(), [3]);
  timestamps.reverse();
  timer.begin(); timer.end();
  await assert.rejects(timer.resolve(), /timestamps/);
  timer.dispose();
  const texture = { width: 1, height: 2, usage: 1, sampleCount: 1 };
  const color = new Float32Array(128), ids = new Uint32Array(128);
  color.set([3, 2, 1]); color.set([4, 5, 6], 64); ids[64] = 45;
  const normals = new Float32Array(128);
  normals[0] = -1; normals[65] = -1;
  const result = await readGPU(device, {
    normals: { ...texture, format: "rgba32float", data: normals.buffer },
    radiance: { ...texture, format: "rgba32float", data: color.buffer },
    ids: { ...texture, format: "r32uint", data: ids.buffer }
  }, 1, 2);
  assert.deepEqual([...result.radiance], [3, 2, 1, 4, 5, 6]);
  assert.deepEqual([...result.ids], [0, 45]);
  assert.deepEqual([...result.normals], [-1, 0, 0, 0, -1, 0]);
  assert.equal(destroyed, 7);
});

test("stages installed benchmark graphs with only their own runtime, probe and required addons", async t => {
  const dir = mkdtempSync(join(tmpdir(), "aura-device-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const inputs = { id: "B07", candidate: "1".repeat(40), tokens: 10,
    lockfileSha256: "a".repeat(64), tarballSetSha256: "b".repeat(64) };
  function install(arm, name, version, code) {
    const installRoot = join(dir, "install-" + arm), root = join(dir, "public-" + arm);
    const folder = join(installRoot, "node_modules", name);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "package.json"), JSON.stringify({ name, version, type: "module", main: "index.js" }));
    writeFileSync(join(folder, "index.js"), code);
    return { ...inputs, root, arm, installRoot };
  }
  const aura = install("aura", "@aura3d/engine", "6.1.0", 'export function createAuraApp() {}');
  const three = install("three", "three", "0.187.0", 'export const REVISION = "187";');
  await assert.rejects(stageDevice({ ...aura, installRoot: undefined }), /installation required/);
  const installed = installedArm("aura", "B07", aura.installRoot);
  const engine = join(installed.root, "node_modules/@aura3d/engine/index.js");
  assert.throws(() => installed.verify([engine, join(dir, "outside.js")]), /escaped/);
  for (const id of ["B01", "B04", "B05", "B06", "B09", "B10"]) {
    assert.match(installedArm("three", id, three.installRoot).source, /GLTFLoader/);
  }
  assert.match(installedArm("three", "B04", three.installRoot).source, /csm\/CSM\.js/);
  assert.doesNotMatch(installedArm("three", "B05", three.installRoot).source, /csm\/CSM\.js/);
  const result = await stageDevice(aura);
  const graph = join(aura.root, "B07.mjs");
  assert.equal(result.graphSha256, createHash("sha256").update(readFileSync(graph)).digest("hex"));
  const staged = await import(pathToFileURL(graph).href);
  assert.equal(staged.fixture.id, "B07");
  assert.equal(typeof staged.load, "function");
  assert.equal(typeof staged.createProbe, "function");
  assert.equal(typeof staged.runtime.aura.createAuraApp, "function");
  assert.equal(staged.runtime.three, undefined);
  assert.equal(readFileSync(join(aura.root, "arm.txt"), "utf8"), "aura");
  await assert.rejects(stageDevice({ ...three, root: aura.root }), /isolated arm/);
  const base = join(three.installRoot, "node_modules/three/examples/jsm");
  const addons = ["EffectComposer", "RenderPass", "BokehPass", "OutputPass", "RectAreaLightUniformsLib"];
  for (const name of addons) {
    const folder = join(base, name.startsWith("Rect") ? "lights" : "postprocessing");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, name + ".js"), "export class " + name + " {}");
  }
  await stageDevice({ ...three, id: "B02" });
  const control = await import(pathToFileURL(join(three.root, "B02.mjs")).href);
  assert.deepEqual(Object.keys(control.runtime).sort(), [...addons, "three"].sort());
  assert.equal(control.runtime.three.REVISION, "187");
  assert.equal(control.fixture.id, "B02");
  install("three", "three", "0.187.1", 'export const REVISION = "187";');
  await assert.rejects(stageDevice(three), /unexpected installed benchmark package/);
});

test("probe sees the selected fixture and actual mount parameters", async () => {
  let observed;
  const device = await connectDevice(job, {
    metadata: { arm: job.arm, id: job.id }, runtime: { aura: {} }, fixture: { id: job.id },
    load: () => ({ dispose() {} })
  }, { width: job.width, height: job.height, getContext: fakeGL, remove() {} }, {
    inspect({ scene }) {
      observed = scene.workload;
      return { ...job, renderer: "mock", workload: observed };
    }
  });
  const session = await mountArm(job, device.options);
  assert.equal(observed.fixture.id, job.id);
  assert.equal(Object.isFrozen(observed), true);
  assert.equal(Object.isFrozen(observed.fixture), true);
  for (const key of ["width", "height", "recipe", "seed", "loop", "backend", "quality"]) {
    assert.equal(observed[key], job[key]);
  }
  await session.dispose();
  await device.dispose();
});

test("visual capture snapshots the rendered canvas before resolving its own timer", async t => {
  globalThis.requestAnimationFrame = callback => queueMicrotask(callback);
  t.after(() => delete globalThis.requestAnimationFrame);
  const gl = fakeGL();
  Object.assign(gl, {
    isFramebuffer: Boolean, bindFramebuffer() {}, bindBuffer() {}, pixelStorei() {}, readBuffer() {},
    checkFramebufferStatus: () => 1, FRAMEBUFFER_COMPLETE: 1, NO_ERROR: 0, getError: () => 0,
    readPixels(_x, _y, _w, _h, _format, _type, plane) { plane[0] = 42; }
  });
  const visual = { ...job, mode: "visual" };
  let frame;
  const canvas = {
    width: 1, height: 2, getContext: () => gl, remove() {},
    toBlob(callback, type) {
      assert.equal(gl.reads, 0);
      assert.equal(frame.index, 0);
      callback(new Blob([Uint8Array.of(137, 80, 78, 71)], { type }));
    }
  };
  let requested;
  const app = {
    canvas,
    requestFrameCapture(value, ids) { assert.equal(ids.get("item"), 1); requested = value; },
    getFrameCapture(value) {
      assert.equal(value, requested);
      return { frame: value, gpu: gl, radiance: { framebuffer: {} }, ids: { framebuffer: {} } };
    }
  };
  const graph = {
    metadata: { arm: job.arm, id: job.id }, runtime: { aura: {} }, fixture: { masks: ["item"] },
    load: options => ({
      context: () => ({ app }),
      frame(index) {
        frame = { index, time: index / 60, width: 1, height: 2, camera: {}, historyReset: true };
        assert.equal(options.captureMasks, true);
        options.requestTargets(app, frame, new Map([["item", 1]]));
        return frame;
      },
      capture: () => options.captureAttachments({ canvas, frame, app }),
      dispose() {}
    })
  };
  const device = await connectDevice(visual, graph, canvas, {
    inspect: () => ({ ...job, renderer: "mock", workload: { actual: 1 } }),
    sample: () => ({ gpuBytes: 15 }),
    attachments: context => {
      assert.equal(context.targets.frame, frame);
      assert.equal(context.targets.gpu, gl);
      return context.targets;
    }
  });
  const scene = await mountArm(visual, device.options);
  await assert.rejects(scene.capture(1), /order/);
  const result = await scene.capture(0);
  assert.deepEqual([...result.display], [137, 80, 78, 71]);
  assert.equal(result.ids[1], 42);
  assert.equal(result.timing.gpuMs, 1);
  assert.equal(result.timing.gpuBytes, 15);
  assert.equal(result.historyReset, true);
  await scene.dispose();
  await device.dispose();
});

test("B06 persists the signed XYZ view only and rejects malformed captures", async () => {
  const { storeNormals } = await import("./matched.mjs");
  const values = new Float32Array([99, -1, 0, 0, 99]);
  const store = (suffix, bytes) => {
    assert.equal(suffix, ".normals");
    assert.equal(bytes.length, 12);
    assert.equal(bytes.readFloatLE(0), -1);
    return "stored";
  };
  assert.deepEqual(storeNormals(values.subarray(1, 4), 1, 1, store), { normals: "stored" });
  for (const invalid of [undefined, values, new Float32Array([0, NaN, 0]), new Float32Array([2, 0, 0])]) {
    assert.throws(() => storeNormals(invalid, 1, 1, store), /B06/);
  }
});
