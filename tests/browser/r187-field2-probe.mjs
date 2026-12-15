import { ForwardPass } from "../../packages/rendering/src/ForwardPass.ts";
import { Renderer } from "../../packages/rendering/src/Renderer.ts";

// Occlusion queries observe the actual forward draw, with its real depth test.
// An ID-only replay could draw a fighter the original color pass skipped.
// Chromium may report binary visibility, so never interpret the sums as area.
function observe(gpu, canvas, onPresent) {
  const capacity = 512;
  const queries = gpu.createQuerySet({ type: "occlusion", count: capacity });
  const resolve = gpu.createBuffer({ size: capacity * 8, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
  const read = gpu.createBuffer({ size: capacity * 8, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const restore = [];
  const wrap = (prototype, method, create) => {
    const original = prototype[method];
    if (typeof original !== "function") throw new Error("Missing method " + method);
    prototype[method] = create(original);
    restore.push(() => { prototype[method] = original; });
  };
  // stepAsync can cross a browser presentation boundary. Snapshot the canvas
  // immediately after submitting a command buffer that writes its swapchain.
  const surface = canvas.getContext("webgpu");
  const textures = new WeakSet(), views = new WeakSet(), outputs = new WeakSet(), buffers = new WeakSet();
  wrap(GPUCanvasContext.prototype, "getCurrentTexture", original => function() {
    const texture = original.call(this);
    if (this === surface) textures.add(texture);
    return texture;
  });
  wrap(GPUTexture.prototype, "createView", original => function(...args) {
    const view = original.apply(this, args);
    if (textures.has(this)) views.add(view);
    return view;
  });
  wrap(GPUCommandEncoder.prototype, "finish", original => function(...args) {
    const buffer = original.apply(this, args);
    if (outputs.has(this)) buffers.add(buffer);
    return buffer;
  });
  let device, actor, projection;
  wrap(GPUQueue.prototype, "submit", original => function(commands) {
    const list = Array.from(commands);
    const result = original.call(this, list);
    if (this === gpu.queue && list.some(buffer => buffers.has(buffer))) onPresent(projection);
    return result;
  });
  const passes = new WeakSet();
  const pipelines = new WeakMap();
  const draws = [], reports = [];
  wrap(Renderer.prototype, "finishAuthoredFrame", original => function(frame) {
    const result = original.call(this, frame);
    if (this.device.device === gpu) reports.push(frame.pendingProgramDraws ?? null);
    return result;
  });
  wrap(ForwardPass.prototype, "drawItemBody", original => function(target, item, ...args) {
    const previous = actor;
    actor = undefined;
    if (target.device === gpu && !item.sceneGuide && !item.depthOutput &&
        /^(player|rival)(-idol)?$/.test(item.diagnosticNodeId)) {
      device = target;
      if (this.options.cameraViewProjectionMatrix) projection = Array.from(this.options.cameraViewProjectionMatrix);
      actor = item.diagnosticNodeId.split("-")[0];
    }
    try { return original.call(this, target, item, ...args); }
    finally { actor = previous; }
  });
  const encoders = new WeakSet();
  wrap(GPUDevice.prototype, "createCommandEncoder", original => function(...args) {
    const encoder = original.apply(this, args);
    if (this === gpu) encoders.add(encoder);
    return encoder;
  });
  wrap(GPUCommandEncoder.prototype, "beginRenderPass", original => function(desc) {
    if (Array.from(desc.colorAttachments).some(color => views.has(color?.view) || views.has(color?.resolveTarget))) outputs.add(this);
    if (!encoders.has(this) || desc.occlusionQuerySet || !desc.colorAttachments.length) return original.call(this, desc);
    const pass = original.call(this, { ...desc, occlusionQuerySet: queries });
    passes.add(pass);
    return pass;
  });
  wrap(GPURenderPassEncoder.prototype, "setPipeline", original => function(pipeline) {
    pipelines.set(this, pipeline);
    return original.call(this, pipeline);
  });
  for (const method of ["draw", "drawIndexed", "drawIndirect", "drawIndexedIndirect"]) {
    wrap(GPURenderPassEncoder.prototype, method, original => function(...args) {
      if (!actor || !passes.has(this)) return original.apply(this, args);
      if (draws.length >= capacity) throw new Error("Fighter query capacity exhausted");
      this.beginOcclusionQuery(draws.length);
      draws.push({ actor, pipeline: pipelines.get(this) });
      try { return original.apply(this, args); }
      finally { this.endOcclusionQuery(); }
    });
  }
  function cache() {
    const keys = new Map();
    for (const shader of device?.shaders ?? []) {
      if (!shader.disposed) for (const [key, pipeline] of shader.renderPipelines) keys.set(pipeline, key);
    }
    return keys;
  }
  return {
    evict() {
      const keys = [...cache().values()];
      if (!keys.length) throw new Error("No resident WebGPU pipelines before eviction");
      for (const shader of device.shaders) if (!shader.disposed) shader.renderPipelines.clear();
      if (cache().size) throw new Error("WebGPU pipeline eviction failed");
      return keys;
    },
    async sample() {
      const visible = { player: 0, rival: 0 };
      const programs = new Set();
      if (draws.length) {
        const encoder = gpu.createCommandEncoder();
        const bytes = draws.length * 8;
        encoder.resolveQuerySet(queries, 0, draws.length, resolve, 0);
        encoder.copyBufferToBuffer(resolve, 0, read, 0, bytes);
        gpu.queue.submit([encoder.finish()]);
        await read.mapAsync(GPUMapMode.READ, 0, bytes);
        const values = new BigUint64Array(read.getMappedRange(0, bytes));
        const keys = cache();
        draws.forEach(({ actor, pipeline }, i) => {
          if (values[i] > 0n) visible[actor]++;
          programs.add(keys.get(pipeline) ?? pipeline?.label);
        });
        read.unmap();
      }
      return { visible, programs: [...programs], draws: draws.splice(0).length, reports: reports.splice(0) };
    },
    dispose() {
      for (const undo of restore.reverse()) undo();
      queries.destroy();
      resolve.destroy();
      read.destroy();
    }
  };
}

export async function run({ app, special, count, crops }, { evict, capture }) {
  const gpu = app.canvas.getContext("webgpu").getConfiguration().device;
  const errors = [];
  const onError = event => errors.push(event.error.message);
  gpu.addEventListener("uncapturederror", onError);
  // Record both tracked fighter boxes from the actual presented canvas before
  // any asynchronous readback can release the current swapchain texture.
  const sheet = document.createElement("canvas");
  sheet.width = 16 * 64;
  sheet.height = 15 * 48;
  const ctx = sheet.getContext("2d", { willReadFrequently: true });
  const frames = [];
  const evicted = [];
  // Flush any outstanding mount/warm submissions without advancing gameplay.
  // Their work must finish before query indices are allocated to frame zero.
  app.pause();
  await app.stepAsync(0);
  await gpu.queue.onSubmittedWorkDone();
  const image = document.createElement("canvas");
  const snapshot = image.getContext("2d", { willReadFrequently: true });
  let boxes, submissions = 0, png;
  const probe = observe(gpu, app.canvas, projection => {
    if (image.width !== app.canvas.width) image.width = app.canvas.width;
    if (image.height !== app.canvas.height) image.height = app.canvas.height;
    snapshot.globalCompositeOperation = "copy";
    snapshot.drawImage(app.canvas, 0, 0);
    boxes = projection ? crops(projection) : window.__AURA_QA__?.crops;
    submissions++;
    if (capture) png = new Promise(resolve => app.canvas.toBlob(blob => resolve(blob?.size ?? 0)));
  });
  try {
    for (let i = 0; i < 240; i++) {
      if (i === 20) {
        if (count() !== 0) throw new Error("Special fired before the measured transition");
        if (evict) evicted.push(...probe.evict());
        special();
        if (count() !== 1) throw new Error("First special did not fire");
      }
      submissions = 0;
      png = undefined;
      await app.stepAsync(1 / 60);
      const lit = ["fighter-p1", "fighter-p2"].map((name, side) => {
        const crop = boxes?.find(box => box.name === name);
        if (!crop) return 0;
        const x = (i % 16) * 64 + side * 32, y = Math.floor(i / 16) * 48;
        const { width, height } = image;
        ctx.drawImage(image, crop.x * width, crop.y * height, crop.w * width, crop.h * height, x, y, 32, 48);
        const rgba = ctx.getImageData(x + 8, y + 8, 16, 32).data;
        let pixels = 0;
        for (let j = 0; j < rgba.length; j += 4) {
          if (rgba[j + 3] && Math.max(rgba[j], rgba[j + 1], rgba[j + 2]) > 4) pixels++;
        }
        return pixels;
      });
      const result = await probe.sample();
      frames.push({ index: i, specials: count(), submissions, lit, boxes: boxes?.slice(0, 4), bytes: await png, ...result });
    }
    await gpu.queue.onSubmittedWorkDone();
    return { frames, evicted, sheet: sheet.toDataURL().split(",")[1], errors: errors.concat(app.diagnostics().errors.map(String)) };
  } finally {
    gpu.removeEventListener("uncapturederror", onError);
    probe.dispose();
  }
}
