import { hook } from "./device-gl-ledger.mjs";

// Logical API storage. Never infer indirect counts or opaque depth24 storage.
// A command buffer only contributes work when submitted on this device.
function textureSize(texture) {
  const match = /^(rgba|bgra|rg|r)(8|16|32)(?:unorm|snorm|uint|sint|float)(?:-srgb)?$/.exec(texture.format);
  const bytes = match ? match[1].length * Number(match[2]) / 8 :
    ({ depth16unorm: 2, depth32float: 4, stencil8: 1, rgb10a2unorm: 4, rgb10a2uint: 4,
      rg11b10ufloat: 4, rgb9e5ufloat: 4 })[texture.format];
  if (!bytes || !texture.mipLevelCount) return NaN;
  let w = texture.width, h = texture.height, d = texture.depthOrArrayLayers, size = 0;
  for (let i = 0; i < texture.mipLevelCount; i++) {
    size += w * h * d * bytes * texture.sampleCount;
    w = Math.max(1, w >> 1);
    h = Math.max(1, h >> 1);
    if (texture.dimension === "3d") d = Math.max(1, d >> 1);
  }
  return size;
}

export function observeGPU(device, undo) {
  const commands = new WeakMap(), topology = new WeakMap();
  let passes = [], live = 0, peak = 0, compileMs = 0, failure, pending = 0;
  let active = true;
  undo.push(() => { active = false; });
  // Short-lived command encoders must not be retained by the undo list.
  function wrap(object, name, fn) {
    const original = object[name].bind(object);
    object[name] = (...args) => active ? fn(original, ...args) : original(...args);
  }
  for (const kind of ["Buffer", "Texture"]) {
    hook(device, "create" + kind, invoke => descriptor => {
      const resource = invoke(descriptor);
      let bytes = kind === "Texture" ? textureSize(resource) : resource.size;
      if (!Number.isSafeInteger(bytes) || bytes < 0) failure = "unknown GPU allocation " + resource.format;
      live += bytes;
      peak = Math.max(peak, live);
      wrap(resource, "destroy", destroy => {
        destroy();
        live -= bytes;
        bytes = 0;
      });
      return resource;
    }, undo);
  }
  for (const kind of ["Render", "Compute"]) for (const suffix of ["", "Async"]) {
    hook(device, "create" + kind + "Pipeline" + suffix, invoke => descriptor => {
      const start = performance.now();
      const primitive = descriptor.primitive?.topology ?? "triangle-list";
      const done = pipeline => {
        compileMs += performance.now() - start;
        if (kind === "Render") topology.set(pipeline, primitive);
        return pipeline;
      };
      const result = invoke(descriptor);
      if (!suffix) return done(result);
      pending++;
      return result.then(done, error => { failure = "GPU pipeline failed"; throw error; }).finally(() => pending--);
    }, undo);
  }
  hook(device, "createCommandEncoder", invoke => (...args) => {
    const encoder = invoke(...args);
    const batch = [];
    wrap(encoder, "beginRenderPass", (begin, descriptor) => {
      const pass = begin(descriptor);
      const record = { name: pass.label || "render-pass-" + batch.length, draws: 0, triangles: 0 };
      batch.push(record);
      let mode;
      wrap(pass, "setPipeline", (set, pipeline) => { set(pipeline); mode = topology.get(pipeline); });
      for (const name of ["draw", "drawIndexed"]) wrap(pass, name, (draw, ...params) => {
        draw(...params);
        if (!mode) failure = "unknown GPU pipeline";
        const [vertices, instances = 1] = params;
        record.draws++;
        if (mode === "triangle-list") record.triangles += Math.floor(vertices / 3) * instances;
        if (mode === "triangle-strip") record.triangles += Math.max(0, vertices - 2) * instances;
      });
      for (const name of ["drawIndirect", "drawIndexedIndirect", "executeBundles"]) {
        wrap(pass, name, (call, ...params) => {
          failure = "unmeasured GPU draw: " + name;
          return call(...params);
        });
      }
      return pass;
    });
    wrap(encoder, "finish", (finish, ...params) => {
      const command = finish(...params);
      commands.set(command, batch);
      return command;
    });
    return encoder;
  }, undo);
  hook(device.queue, "submit", invoke => iterable => {
    const submitted = Array.from(iterable);
    invoke(submitted);
    for (const command of submitted) {
      const batch = commands.get(command);
      if (!batch) failure = "untracked GPU submission";
      else passes.push(...batch);
    }
  }, undo);
  return {
    begin() { passes = []; },
    read() {
      if (failure || pending) throw new Error(failure || "unfinished GPU pipeline compilation");
      const result = { passes, gpuBytes: peak, steadyBytes: live, compileMs };
      peak = live;
      compileMs = 0;
      return result;
    }
  };
}
