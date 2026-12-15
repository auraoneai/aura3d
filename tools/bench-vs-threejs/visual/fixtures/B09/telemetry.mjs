// Extra queries, byte comparisons and command hooks are confined to diagnostic
// replays. They never enter the paired 120+600 timing run.
import { hook } from "../../../harness/device-gl-ledger.mjs";

function bytesOf(data, start = 0, length, gl = false) {
  const size = data.BYTES_PER_ELEMENT ?? 1;
  const count = length === undefined || (gl && !length) ? data.byteLength - start * size : length * size;
  return new Uint8Array(data.buffer ?? data, (data.byteOffset ?? 0) + start * size, count);
}

// Track native storage, not the application's requested edits. This catches
// consecutive identical writes, including reuse across different passes.
function vertexHistory() {
  const buffers = new WeakMap();
  let serial = 0;
  function allocate(buffer, size) {
    buffers.set(buffer, { id: ++serial, data: new Uint8Array(size), known: new Uint8Array(size) });
  }
  function write(buffer, offset, bytes, report) {
    if (!bytes.byteLength) return;
    const storage = buffers.get(buffer);
    if (!storage) {
      // A buffer allocated before attachment has no known baseline.
      if (report) report.unknownWrites++;
      return;
    }
    let changedBytes = 0;
    for (let i = 0; i < bytes.length; i++) {
      if (!storage.known[offset + i] || storage.data[offset + i] !== bytes[i]) changedBytes++;
    }
    storage.data.set(bytes, offset);
    storage.known.fill(1, offset, offset + bytes.length);
    report?.uploads.push({ bufferId: storage.id, offset, bytes: bytes.length, changedBytes });
  }
  return { allocate, write };
}

function observeGL(gl, undo, current) {
  const history = vertexHistory();
  const after = (name, fn) => hook(gl, name, invoke => (...args) => {
    const result = invoke(...args);
    fn(...args);
    return result;
  }, undo);
  after("bufferData", (target, data, usage, start, length) => {
    if (target !== gl.ARRAY_BUFFER) return;
    const buffer = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
    const bytes = typeof data === "number" ? null : bytesOf(data, start, length, true);
    history.allocate(buffer, bytes ? bytes.length : data);
    if (bytes) history.write(buffer, 0, bytes, current());
  });
  after("bufferSubData", (target, offset, data, start, length) => {
    if (target === gl.ARRAY_BUFFER) history.write(gl.getParameter(gl.ARRAY_BUFFER_BINDING),
      offset, bytesOf(data, start, length, true), current());
  });

  // Relate actual framebuffer writes to the directional shadow samplers on
  // receiver draws. A square, depth-only target alone does not prove a shadow.
  const names = ["directionalShadowMap[0]", "u_shadowMapTexture"];
  for (let i = 0; i < 4; i++) names.push("u_prd02CascadeCompare" + i, "u_graphCascadeTexture" + i);
  let draws, receivers;
  function draw() {
    if (!current()) return;
    if (gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING)) {
      for (const point of [gl.DEPTH_ATTACHMENT, gl.COLOR_ATTACHMENT0]) {
        const texture = gl.getFramebufferAttachmentParameter(gl.DRAW_FRAMEBUFFER, point, gl.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME);
        if (texture) draws.set(texture, (draws.get(texture) ?? 0) + 1);
      }
    }
    const program = gl.getParameter(gl.CURRENT_PROGRAM);
    if (!program) return;
    const active = gl.getParameter(gl.ACTIVE_TEXTURE);
    try {
      for (const name of names) {
        const location = gl.getUniformLocation(program, name);
        if (location === null) continue;
        gl.activeTexture(gl.TEXTURE0 + gl.getUniform(program, location));
        const texture = gl.getParameter(gl.TEXTURE_BINDING_2D);
        if (texture && draws.has(texture)) receivers.add(texture);
      }
    } finally { gl.activeTexture(active); }
  }
  for (const name of ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced", "drawRangeElements"]) after(name, draw);
  return {
    begin() { draws = new Map(); receivers = new Set(); },
    end() {
      if (receivers.size) current().shadowDraws = [...receivers].reduce((sum, texture) => sum + draws.get(texture), 0);
    }
  };
}

function observeGPU(device, undo, current) {
  const history = vertexHistory();
  hook(device, "createBuffer", invoke => descriptor => {
    const buffer = invoke(descriptor);
    if (buffer.usage & GPUBufferUsage.VERTEX) history.allocate(buffer, buffer.size);
    return buffer;
  }, undo);
  hook(device.queue, "writeBuffer", invoke => (buffer, offset, data, start, length) => {
    invoke(buffer, offset, data, start, length);
    if (buffer.usage & GPUBufferUsage.VERTEX) history.write(buffer, offset, bytesOf(data, start, length), current());
  }, undo);
  // Trace the renderer's own prd02 cascade attachments, not any depth
  // pass of matching dimensions. Count commands only upon queue submission.
  const views = new WeakSet(), commands = new WeakMap();
  let active = true;
  undo.push(() => { active = false; });
  // Do not retain transient encoders, passes, or textures in the undo list.
  function wrap(object, name, fn) {
    if (!object[name]) return;
    const invoke = object[name].bind(object);
    object[name] = (...args) => active ? fn(invoke, ...args) : invoke(...args);
  }
  hook(device, "createTexture", invoke => descriptor => {
    const texture = invoke(descriptor);
    if (/^prd02-cascade-\d+(-depth)?$/.test(descriptor.label)) {
      wrap(texture, "createView", (create, ...args) => {
        const view = create(...args);
        views.add(view);
        return view;
      });
    }
    return texture;
  }, undo);
  hook(device, "createCommandEncoder", invoke => (...args) => {
    const encoder = invoke(...args);
    const record = { count: 0, unsupported: false };
    wrap(encoder, "beginRenderPass", (begin, descriptor) => {
      const pass = begin(descriptor);
      if (!views.has(descriptor.depthStencilAttachment?.view)) return pass;
      for (const name of ["draw", "drawIndexed"]) wrap(pass, name, (draw, ...params) => {
        draw(...params);
        record.count++;
      });
      for (const name of ["executeBundles", "drawIndirect", "drawIndexedIndirect"]) wrap(pass, name, (draw, ...params) => {
        draw(...params);
        record.unsupported = true;
      });
      return pass;
    });
    wrap(encoder, "finish", (finish, ...params) => {
      const command = finish(...params);
      commands.set(command, record);
      return command;
    });
    return encoder;
  }, undo);
  hook(device.queue, "submit", invoke => iterable => {
    const submitted = Array.from(iterable);
    invoke(submitted);
    const report = current();
    if (!report) return;
    for (const command of submitted) {
      const record = commands.get(command);
      if (!record || record.unsupported) report.unknownCommands = true;
      if (record?.count) report.shadowDraws = (report.shadowDraws ?? 0) + record.count;
    }
    if (report.unknownCommands) report.shadowDraws = null;
  }, undo);
  return { begin() {}, end() {} };
}

export function traceScaleFrame(handle, options) {
  if (options.collectTelemetry !== true && options.captureMasks !== true) return handle;
  const undo = [];
  let report, last;
  function restore() { while (undo.length) undo.pop()(); }
  try {
    const context = options.canvas.getContext(options.backend ?? "webgl2");
    const trace = options.backend === "webgpu"
      ? observeGPU(context.getConfiguration().device, undo, () => report)
      : observeGL(context, undo, () => report);
    return {
      ...handle,
      frame(index) {
        last = undefined;
        report = { index, uploads: [], unknownWrites: 0, shadowDraws: null };
        try {
          trace.begin();
          const frame = handle.frame(index);
          trace.end();
          last = report;
          return frame;
        } finally { report = undefined; }
      },
      telemetry() {
        if (!last) throw new Error("render before collecting B09 telemetry");
        return last;
      },
      async capture() {
        const telemetry = this.telemetry();
        return { ...await handle.capture(), telemetry };
      },
      dispose() { restore(); last = undefined; handle.dispose(); }
    };
  } catch (error) { restore(); handle.dispose(); throw error; }
}
