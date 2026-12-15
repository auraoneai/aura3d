import { hook } from "../../../harness/device-gl-ledger.mjs";

// Native WebGPUDevice.createNativeDrawUniformBuffer stores MVP at float 0
// and four instance matrices at float 32. Only read this layout for a bound
// nativeInstancedPbrShader pipeline. Other shaders cannot establish a draw.
export function watchGPU(device, undo, submit) {
  const shaders = new WeakSet(), pipelines = new WeakSet(), groups = new WeakMap();
  const memory = new WeakMap(), commands = new WeakMap();
  let active = true;
  undo.push(() => { active = false; });
  function wrap(target, name, body) {
    if (!target[name]) return;
    const original = target[name].bind(target);
    target[name] = (...args) => active ? body(original, ...args) : original(...args);
  }
  hook(device, "createShaderModule", call => desc => {
    const module = call(desc);
    if (desc.code.includes("u_draw.modelViewProjection * model *") &&
        desc.code.includes("instanceMatrix(instanceIndex)") && desc.code.includes("u_draw.instance3"))
      shaders.add(module);
    return module;
  }, undo);
  for (const name of ["createRenderPipeline", "createRenderPipelineAsync"]) hook(device, name, call => desc => {
    const result = call(desc);
    if (!shaders.has(desc.vertex.module)) return result;
    const track = pipeline => { pipelines.add(pipeline); return pipeline; };
    return result.then ? result.then(track) : track(result);
  }, undo);
  hook(device, "createBindGroup", call => desc => {
    const group = call(desc);
    const resource = desc.entries.find(entry => entry.binding === 0)?.resource;
    if (resource?.buffer) groups.set(group, { buffer: resource.buffer, offset: resource.offset ?? 0 });
    return group;
  }, undo);
  hook(device.queue, "writeBuffer", call => (buffer, offset, data, start = 0, size) => {
    call(buffer, offset, data, start, size);
    if (!(buffer.usage & GPUBufferUsage.UNIFORM)) return;
    const element = data.BYTES_PER_ELEMENT ?? 1;
    const source = new Uint8Array(data.buffer ?? data, (data.byteOffset ?? 0) + start * element,
      size === undefined ? data.byteLength - start * element : size * element);
    let storage = memory.get(buffer);
    if (!storage) {
      storage = new Uint8Array(buffer.size);
      memory.set(buffer, storage);
    }
    storage.set(source, offset);
  }, undo);
  hook(device, "createCommandEncoder", call => (...args) => {
    const encoder = call(...args), draws = [];
    wrap(encoder, "beginRenderPass", (begin, desc) => {
      const pass = begin(desc);
      let enabled, group, offset, viewport;
      wrap(pass, "setPipeline", (set, pipeline) => {
        set(pipeline);
        enabled = pipelines.has(pipeline);
      });
      wrap(pass, "setViewport", (set, ...params) => { set(...params); viewport = params; });
      wrap(pass, "setBindGroup", (set, index, binding, ...params) => {
        set(index, binding, ...params);
        if (index !== 0) return;
        group = groups.get(binding);
        offset = params[0]?.[params[1] ?? 0] ?? 0;
      });
      for (const method of ["draw", "drawIndexed"]) wrap(pass, method, (draw, ...params) => {
        draw(...params);
        if (enabled && group && params[0]) draws.push({ group, offset, viewport,
          first: params[method === "draw" ? 3 : 4] ?? 0, count: params[1] ?? 1 });
      });
      return pass;
    });
    wrap(encoder, "finish", (finish, ...args) => {
      const command = finish(...args);
      commands.set(command, draws);
      return command;
    });
    return encoder;
  }, undo);
  hook(device.queue, "submit", call => iterable => {
    const batch = Array.from(iterable);
    call(batch);
    for (const command of batch) for (const { group, offset, viewport, first, count } of commands.get(command) ?? []) {
      const data = memory.get(group.buffer), start = group.offset + offset;
      if (!data || start + 96 * 4 > data.length || first + count > 4)
        throw new Error("unverified B09 native instance uniforms");
      const floats = new Float32Array(data.buffer, start, 96);
      submit(floats.subarray(0,16), floats.subarray(32 + first*16 + 12), count, viewport);
    }
  }, undo);
}

// Install before shaders and bind groups are constructed. A mounted renderer
// may reuse a previously compiled pipeline on every diagnostic frame.
export async function loadObserved(load, options, submit, undo) {
  const proto = options.canvas.ownerDocument.defaultView.GPUAdapter.prototype;
  const request = proto.requestDevice, release = [], devices = new WeakSet();
  hook(proto, "requestDevice", () => async function (...args) {
    const device = await request.apply(this, args);
    devices.add(device);
    watchGPU(device, undo, submit);
    return device;
  }, release);
  try {
    const scene = await load(options);
    if (!devices.has(options.canvas.getContext("webgpu")?.getConfiguration()?.device)) {
      scene.dispose();
      throw new Error("unobserved B09 GPU device");
    }
    return scene;
  } finally { while (release.length) release.pop()(); }
}
