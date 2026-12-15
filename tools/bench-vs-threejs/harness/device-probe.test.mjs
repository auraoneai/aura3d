import test from "node:test";
import assert from "node:assert/strict";
import { createProbe } from "./device-probe.mjs";

function setup() {
  const perf = Object.assign(new EventTarget(), {
    timeOrigin: 1234, now: () => performance.now(), memory: { usedJSHeapSize: 2048 },
    getEntriesByType: type => [{ transferSize: type === "navigation" ? 30 : 120 }],
    setResourceTimingBufferSize() {}
  });
  const view = { innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1, performance: perf,
    navigator: { userAgent: "test browser", platform: "test platform" } };
  const buffer = {}, texture = {};
  const gpu = {
    drawingBufferWidth: 1280, drawingBufferHeight: 720, NO_ERROR: 0, getError: () => 0,
    ARRAY_BUFFER: 1, ARRAY_BUFFER_BINDING: 2, TEXTURE_2D: 3, TEXTURE_BINDING_2D: 4,
    RGBA32F: 16, R32UI: 17, RGBA8: 5, TRIANGLES: 6, isContextLost: () => false, isFramebuffer: Boolean,
    getExtension: key => key === "WEBGL_debug_renderer_info" && { UNMASKED_RENDERER_WEBGL: 7 },
    getParameter: key => ({ 2: buffer, 4: texture, 7: "test renderer" })[key],
    bindFramebuffer() {}, drawElementsInstanced() {}, drawArrays() {}, texStorage2D() {},
    bufferData() {}, deleteBuffer() {}, getBufferParameter: () => 12, compileShader() {}
  };
  const canvas = Object.assign(new EventTarget(), {
    ownerDocument: { defaultView: view, visibilityState: "visible" }, isConnected: true, checkVisibility: () => true,
    width: 1280, height: 720, getContext: () => gpu
  });
  const job = { arm: "aura", backend: "webgl2", id: "B01", mode: "timing", browser: "forged", device: "forged" };
  const original = gpu.drawArrays;
  const probe = createProbe(canvas, job);
  canvas.getContext(job.backend);
  const diagnostics = { backend: job.backend, renderer: {}, assets: [], errors: [], drawCalls: 2,
    renderSize: [1280,720], output: { exposure: { applied: 1 } } };
  const app = { canvas, diagnostics: () => diagnostics, loading: { loading: false },
    camera: { presented: () => ({ position: [1,2,3] }) } };
  const scene = {
    workload: { fixture: { id: job.id }, width: 1280, height: 720, quality: "native",
      backend: job.backend, recipe: "matched", loop: "continuous", seed: 1414 },
    context: () => ({ app }),
    frame(index) {
      gpu.bindFramebuffer(3, buffer);
      gpu.drawElementsInstanced(gpu.TRIANGLES, 12, 1, 0, 2);
      gpu.bindFramebuffer(3, null);
      gpu.drawArrays(gpu.TRIANGLES, 0, 3);
      return { index, width: 1280, height: 720, camera: { position: [1,2,3] } };
    }
  };
  const inspect = () => probe.inspect({ scene, gpu });
  const sample = (frame = scene.frame(0)) => probe.sample({ scene, gpu, index: frame.index, frame });
  return { job, perf, gpu, buffer, original, app, canvas, scene, diagnostics, probe, inspect, sample };
}

test("mounted GL storage, passes and camera input are observed and restored", () => {
  const { gpu, buffer, original, inspect, sample, scene, app, probe } = setup();
  gpu.bufferData(gpu.ARRAY_BUFFER);
  gpu.texStorage2D(gpu.TEXTURE_2D, 3, gpu.RGBA8, 4, 4);
  gpu.deleteBuffer(buffer);
  const info = inspect();
  assert.equal(info.browser, "test browser");
  assert.equal(info.device, "test platform / test renderer");
  assert.equal(info.viewport, "low");
  const frame = scene.frame(0);
  const result = sample(frame);
  assert.equal(result.gpuBytes, 96);
  assert.equal(result.steadyBytes, 84);
  assert.equal(result.inputAcknowledged, true);
  assert.equal(result.transferBytes, 150);
  assert.deepEqual(result.passes, [{ name: "framebuffer-1", draws: 1, triangles: 8 },
    { name: "display", draws: 1, triangles: 1 }]);
  assert.throws(() => sample(frame), /current frame/);
  app.camera.presented = () => ({ position: [1,2,4] });
  const second = sample(scene.frame(1));
  assert.equal(second.inputAcknowledged, false);
  assert.equal(second.gpuBytes, 84);
  probe.dispose();
  assert.equal(gpu.drawArrays, original);
  assert.throws(() => sample(frame), /current frame/);
});

test("hardware identity cannot be supplied by the job", () => {
  const fixture = setup();
  fixture.gpu.getParameter = () => "SwiftShader";
  assert.throws(fixture.inspect, /hardware renderer/);
  const second = setup();
  second.scene.workload.fixture.id = "B02";
  assert.throws(second.inspect, /fixture workload/);
});

test("visual targets must be current, explicit, distinct and renderer-owned", () => {
  const { inspect, probe, canvas, scene, gpu, app, job } = setup();
  job.mode = "visual";
  inspect();
  const frame = scene.frame(0);
  const context = { canvas, frame, app };
  assert.throws(() => probe.attachments(context), /resolved/);
  const radiance = { framebuffer: {} };
  Object.assign(gpu, {
    // Use the formats present when the context was instrumented.
    READ_FRAMEBUFFER: 21, FRAMEBUFFER_ATTACHMENT_OBJECT_NAME: 22, FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE: 23,
    FRAMEBUFFER_ATTACHMENT_TEXTURE_LEVEL: 24, TEXTURE: 25
  });
  const query = gpu.getParameter;
  let texture, binding;
  gpu.getParameter = key => key === gpu.TEXTURE_BINDING_2D ? texture : query(key);
  gpu.bindFramebuffer = (type, framebuffer) => { binding = framebuffer; };
  gpu.getFramebufferAttachmentParameter = (type, attachment, key) =>
    ({ 22: binding.texture, 23: gpu.TEXTURE, 24: 0 })[key];
  radiance.framebuffer.texture = texture = {};
  gpu.texStorage2D(gpu.TEXTURE_2D, 1, gpu.RGBA32F, 1280, 720);
  context.targets = { gpu, frame, radiance, ids: radiance };
  assert.throws(() => probe.attachments(context), /distinct/);
  texture = {};
  context.targets.ids = { framebuffer: { texture } };
  gpu.texStorage2D(gpu.TEXTURE_2D, 1, gpu.R32UI, 640, 360);
  assert.throws(() => probe.attachments(context), /dimensions/);
  context.targets.ids.framebuffer.texture = texture = {};
  gpu.texStorage2D(gpu.TEXTURE_2D, 1, gpu.R32UI, 1280, 720);
  assert.equal(probe.attachments(context), context.targets);
  probe.sample({ scene, gpu, index: 0, frame });
  assert.equal(probe.attachments(context), context.targets);
  assert.throws(() => probe.sample({ scene, gpu, index: 0, frame }), /current frame/);
  context.targets.frame = { ...frame };
  assert.throws(() => probe.attachments(context), /resolved/);
  assert.throws(() => probe.attachments({ ...context, app: {} }), /owner/);
  context.targets.frame = frame;
  scene.frame(1);
  assert.throws(() => probe.attachments(context), /capture frame/);
});

test("no successful defaults for unavailable or incomplete evidence", () => {
  for (const [mutate, failure] of [
    [f => f.gpu.texStorage2D(f.gpu.TEXTURE_2D, 1, 999, 4, 4), /texture format/],
    [f => delete f.perf.memory, /heap/],
    [f => f.perf.dispatchEvent(new Event("resourcetimingbufferfull")), /resourcetiming/],
    [f => f.canvas.ownerDocument.visibilityState = "hidden", /visible/],
    [f => f.diagnostics.drawCalls++, /missing draws/],
    [f => f.diagnostics.errors.push("draw error"), /renderer errors/],
    [f => f.gpu.drawingBufferWidth--, /render scale/],
    [f => f.gpu.getError = () => 1, /GL context/]
  ]) {
    const fixture = setup();
    fixture.gpu.bufferData(fixture.gpu.ARRAY_BUFFER);
    fixture.inspect();
    mutate(fixture);
    assert.throws(fixture.sample, failure);
    fixture.probe.dispose();
  }
  const fixture = setup();
  fixture.inspect();
  assert.throws(fixture.sample, /device counters/);
});

test("WebGPU follows the configured adapter, actual submissions and destroyed resources", async () => {
  const { canvas, scene, job } = setup();
  const noop = () => {};
  const gpu = Object.assign(new EventTarget(), {
    adapterInfo: { description: "hardware adapter" }, lost: new Promise(noop), queue: { submit: noop },
    createBuffer: ({ size }) => ({ size, destroy: noop }),
    createTexture: () => ({ format: "rgba16float", dimension: "2d", mipLevelCount: 2,
      width: 4, height: 4, depthOrArrayLayers: 1, sampleCount: 1, destroy: noop }),
    createRenderPipeline: () => ({}),
    createCommandEncoder: () => ({
      finish: () => ({}),
      beginRenderPass: () => ({ label: "main", setPipeline: noop, draw: noop, drawIndexed: noop,
        drawIndirect: noop, drawIndexedIndirect: noop, executeBundles: noop })
    })
  });
  class Adapter {
    requestDevice() {
      assert.ok(this instanceof Adapter);
      return Promise.resolve(gpu);
    }
  }
  const original = Adapter.prototype.requestDevice;
  canvas.ownerDocument.defaultView.GPUAdapter = Adapter;
  canvas.getContext = () => ({ getConfiguration: () => ({ device: gpu }) });
  job.backend = scene.workload.backend = "webgpu";
  const probe = createProbe(canvas, job);
  await new Adapter().requestDevice();
  const { app } = scene.context();
  const diagnostics = app.diagnostics();
  diagnostics.backend = "webgpu";
  diagnostics.drawCalls = 1;
  const buffer = gpu.createBuffer({ size: 64 });
  gpu.createTexture();
  buffer.destroy();
  const pipeline = gpu.createRenderPipeline({});
  scene.frame = index => {
    for (const submit of [true, false]) {
      const encoder = gpu.createCommandEncoder();
      const pass = encoder.beginRenderPass({});
      pass.setPipeline(pipeline);
      if (index === 1) pass.drawIndirect(buffer, 0);
      else pass.drawIndexed(12, 3);
      const command = encoder.finish();
      if (submit) gpu.queue.submit([command]);
    }
    return { index, width: 1280, height: 720, camera: { position: [1,2,3] } };
  };
  probe.inspect({ scene, gpu });
  const measured = probe.sample({ scene, gpu, frame: scene.frame(0), index: 0 });
  assert.deepEqual(measured.passes, [{ name: "main", draws: 1, triangles: 12 }]);
  assert.equal(measured.gpuBytes, 224);
  assert.equal(measured.steadyBytes, 160);
  assert.throws(() => probe.sample({ scene, gpu, frame: scene.frame(1), index: 1 }), /unmeasured GPU draw/);
  probe.dispose();
  assert.equal(Adapter.prototype.requestDevice, original);
});
