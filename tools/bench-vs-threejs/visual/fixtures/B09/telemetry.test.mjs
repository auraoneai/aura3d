import assert from "node:assert/strict";
import test from "node:test";
import { buildScene } from "./fixture.mjs";
import { traceScaleFrame } from "./telemetry.mjs";

for (const origin of [0, 10_000]) test("only interior edges are marked at origin " + origin, () => {
  const timed = buildScene({ origin }), visual = buildScene({ origin, captureMasks: true });
  assert.equal(timed.batches.length, 5);
  assert.equal(timed.batches.at(-1).count, 64);
  assert.equal(timed.objectIds.has("tileSeams"), false);
  assert.deepEqual([...new Set(visual.objectIds.values())].sort(), [1,2,3]);
  // Every quarter-metre cell must belong to one and only one batch.
  const side = 256 * 4, cover = new Uint8Array(side * side);
  for (const b of visual.batches.filter(b => b.fixed)) {
    const id = visual.objectIds.get(b.name) ?? 0;
    for (let i = 0; i < b.count; i++) {
      const m = b.matrices.subarray(i * 16, i * 16 + 16);
      assert.equal(m[13] + m[5] / 2, 0);
      const x = (m[12] - origin + 128 - m[0] / 2) * 4;
      const z = (m[14] - origin + 192 - m[10] / 2) * 4;
      for (let v = z; v < z + m[10] * 4; v++) for (let u = x; u < x + m[0] * 4; u++) {
        const edge = k => k > 0 && k < side - 1 && (k % 128 === 0 || k % 128 === 127);
        if (cover[v * side + u] || id !== (edge(v) || edge(u) ? 3 : 0)) assert.fail("overlap or wrong edge");
        cover[v * side + u] = 1;
      }
    }
  }
  assert.ok(cover.every(pixel => pixel === 1));
});

test("timed run does not install telemetry", () => {
  const handle = {};
  assert.equal(traceScaleFrame(handle, {}), handle);
});

test("GL reads submitted subranges and counts only targets bound as directional shadow textures", async () => {
  const buffer = {}, shadow = {}, other = {};
  let target, receiver, active = 77;
  const gl = {
    ARRAY_BUFFER: 1, ARRAY_BUFFER_BINDING: 2, DRAW_FRAMEBUFFER_BINDING: 3,
    CURRENT_PROGRAM: 4, ACTIVE_TEXTURE: 5, TEXTURE0: 10, TEXTURE_BINDING_2D: 6,
    DRAW_FRAMEBUFFER: 7, DEPTH_ATTACHMENT: 8, COLOR_ATTACHMENT0: 9,
    bufferData() {}, bufferSubData() {}, drawElementsInstanced() {}, drawArrays() {},
    getParameter: key => ({ 2: buffer, 3: target, 4: receiver, 5: active, 6: active === 11 ? shadow : other })[key],
    getFramebufferAttachmentParameter: (_, point) => point === 8 ? target : null,
    getUniformLocation: (_, name) => name === "u_prd02CascadeCompare0" ? {} : null,
    getUniform: () => 1, activeTexture: unit => { active = unit; }
  };
  const original = gl.bufferSubData;
  const source = new Uint16Array([90, 91, 92, 93, 94]);
  const handle = traceScaleFrame({
    frame(index) {
      if (index === 0) gl.bufferData(1, 8);
      gl.bufferSubData(1, 2, source.subarray(1), 1, 2);
      receiver = null;
      target = other;
      gl.drawArrays();
      target = shadow;
      gl.drawElementsInstanced();
      gl.drawElementsInstanced();
      target = null; receiver = {};
      gl.drawArrays();
      return { index };
    }, capture: () => ({ test: true }), dispose() {}
  }, { canvas: { getContext: () => gl }, collectTelemetry: true });
  assert.throws(() => handle.telemetry(), /render before/);
  handle.frame(0);
  assert.deepEqual(handle.telemetry(), { index: 0, shadowDraws: 2, unknownWrites: 0,
    uploads: [{ bufferId: 1, bytes: 4, offset: 2, changedBytes: 4 }] });
  assert.equal(active, 77);
  handle.frame(1);
  assert.equal((await handle.capture()).telemetry.uploads[0].changedBytes, 0);
  source[2] = 2;
  handle.frame(2);
  assert.equal(handle.telemetry().uploads[0].changedBytes, 1);
  handle.dispose();
  assert.equal(gl.bufferSubData, original);
  assert.throws(() => handle.telemetry(), /render before/);
});

test("WebGPU ignores uniform writes and distinguishes an unknown baseline from unchanged bytes", () => {
  const device = { createBuffer: ({ size, usage }) => ({ size, usage }), queue: { writeBuffer() {} } };
  const old = globalThis.GPUBufferUsage;
  globalThis.GPUBufferUsage = { VERTEX: 32 };
  let vertex;
  const handle = traceScaleFrame({
    frame() {
      const data = new Uint32Array([1,2,3,4]);
      vertex ??= device.createBuffer({ size: 16, usage: 32 });
      device.queue.writeBuffer({ usage: 32 }, 0, data);
      device.queue.writeBuffer({ usage: 64 }, 0, data);
      device.queue.writeBuffer(vertex, 4, data, 1, 2);
    }, dispose() {}
  }, { canvas: { getContext: () => ({ getConfiguration: () => ({device}) }) }, backend: "webgpu", collectTelemetry: true });
  try {
    handle.frame(0);
    assert.deepEqual(handle.telemetry(), { index: 0, shadowDraws: null, unknownWrites: 1,
      uploads: [{ bufferId: 1, offset: 4, bytes: 8, changedBytes: 8 }] });
    handle.frame(1);
    assert.equal(handle.telemetry().uploads[0].changedBytes, 0);
  } finally {
    handle.dispose();
    if (old) globalThis.GPUBufferUsage = old;
    else delete globalThis.GPUBufferUsage;
  }
});

test("WebGPU counts only submitted cascade commands, leaving indirect work unresolved", () => {
  const device = {
    queue: { submit() {} },
    createTexture: () => ({ createView: () => ({}) }),
    createCommandEncoder: () => ({
      beginRenderPass: () => ({ draw() {}, drawIndexed() {}, executeBundles() {} }),
      finish: () => ({})
    })
  };
  const handle = traceScaleFrame({
    frame(index) {
      const record = label => {
        const view = device.createTexture({ label }).createView();
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginRenderPass({ depthStencilAttachment: { view } });
        pass.draw(3);
        pass.drawIndexed(6);
        if (index) pass.executeBundles([]);
        return encoder.finish();
      };
      record("prd02-cascade-0-depth");
      device.queue.submit([record("camera-depth"), record("prd02-cascade-1-depth")]);
    }, dispose() {}
  }, { canvas: { getContext: () => ({ getConfiguration: () => ({device}) }) }, backend: "webgpu", collectTelemetry: true });
  handle.frame(0);
  assert.equal(handle.telemetry().shadowDraws, 2);
  handle.frame(1);
  assert.equal(handle.telemetry().shadowDraws, null);
  handle.dispose();
});

test("B09 requires measured uploads and shadow submissions on every captured frame", async () => {
  const { validateScaleTelemetry } = await import("../../validate.mjs");
  const event = { index: 5, unknownWrites: 0, shadowDraws: 2,
    uploads: [{ bufferId: 2, bytes: 128, changedBytes: 4, offset: 0 }] };
  const verify = value => validateScaleTelemetry(value, 5, [{ draws: 1 }, { draws: 2 }]);
  verify(event);
  for (const bad of [undefined, { ...event, index: 4 }, { ...event, unknownWrites: 1 },
    { ...event, uploads: [] }, { ...event, shadowDraws: null }, { ...event, shadowDraws: 4 },
    { ...event, unknownCommands: true }]) assert.throws(() => verify(bad), /B09/);
  for (const changedBytes of [0, -1, 129, NaN]) {
    assert.throws(() => verify({ ...event, uploads: [{ ...event.uploads[0], changedBytes }] }), /B09/);
  }
});
