// All queries refer to the actual renderer context. Never estimate GPU time from
// elapsed CPU or animation frame time. Any invalid query invalidates the load.
function milliseconds(ns) {
  const duration = Number(ns) / 1e6;
  if (!(duration > 0 && Number.isFinite(duration))) throw new Error("invalid GPU timestamps");
  return duration;
}

export function glTimer(gl, timeoutMs = 30000) {
  const timer = "EXT_disjoint_timer_query_webgl2";
  const ext = gl.getExtension(timer);
  if (!ext) throw new Error("GPU time unmeasured: " + timer + " unavailable");
  const pending = [];
  let active = false;
  function check() {
    if (gl.isContextLost() || gl.getParameter(ext.GPU_DISJOINT_EXT)) throw new Error("GPU lost or disjoint");
  }
  return {
    timer,
    begin() {
      check();
      if (active || gl.getQuery(ext.TIME_ELAPSED_EXT, gl.CURRENT_QUERY)) throw new Error("nested GPU query");
      const query = gl.createQuery();
      if (!query) throw new Error("GPU query allocation failed");
      pending.push(query);
      gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
      active = true;
    },
    end() {
      if (!active) throw new Error("unpaired GPU query");
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      active = false;
    },
    async resolve() {
      if (active || !pending.length) throw new Error("incomplete GPU query batch");
      gl.flush();
      const deadline = performance.now() + timeoutMs;
      const values = [];
      for (const query of pending) {
        while (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
          check();
          if (performance.now() >= deadline) throw new Error("GPU query timeout");
          await new Promise(resolve => setTimeout(resolve, 1));
        }
        check();
        values.push(milliseconds(gl.getQueryParameter(query, gl.QUERY_RESULT)));
      }
      check();
      for (const query of pending.splice(0)) gl.deleteQuery(query);
      return values;
    },
    dispose() {
      if (active) gl.endQuery(ext.TIME_ELAPSED_EXT);
      active = false;
      for (const query of pending.splice(0)) gl.deleteQuery(query);
    }
  };
}

// Timestamp writes on two empty passes bracket all submissions on the same
// device queue. Batch the resolve/copy into a single deferred map.
export function gpuTimer(device, capacity = 600) {
  if (!device.features.has("timestamp-query")) throw new Error("GPU time unmeasured: timestamp-query unavailable");
  const querySet = device.createQuerySet({ type: "timestamp", count: 2 * capacity });
  let count = 0;
  function mark(key) {
    if (count >= capacity * 2) throw new Error("timestamp batch overflow");
    const encoder = device.createCommandEncoder();
    encoder.beginComputePass({ timestampWrites: { querySet, [key]: count++ } }).end();
    device.queue.submit([encoder.finish()]);
  }
  return {
    timer: "timestamp-query",
    begin: () => mark("endOfPassWriteIndex"),
    end: () => mark("beginningOfPassWriteIndex"),
    async resolve() {
      if (!count || count % 2) throw new Error("incomplete timestamp batch");
      const size = count * 8;
      const buffer = device.createBuffer({ size, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
      let read;
      try {
        read = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        const encoder = device.createCommandEncoder();
        encoder.resolveQuerySet(querySet, 0, count, buffer, 0);
        encoder.copyBufferToBuffer(buffer, 0, read, 0, size);
        device.queue.submit([encoder.finish()]);
        await read.mapAsync(GPUMapMode.READ);
        const stamps = new BigUint64Array(read.getMappedRange());
        const values = [];
        for (let i = 0; i < count; i += 2) {
          if (!stamps[i] || (i && stamps[i] < stamps[i - 1])) throw new Error("invalid GPU timestamps");
          values.push(milliseconds(stamps[i + 1] - stamps[i]));
        }
        count = 0;
        return values;
      } finally {
        buffer.destroy();
        read?.destroy();
      }
    },
    dispose: () => querySet.destroy()
  };
}

function rgb(plane, width, height, stride, flip) {
  const radiance = new Float32Array(width * height * 3);
  let out = 0;
  for (let y = 0; y < height; y++) {
    let pos = (flip ? height - y - 1 : y) * stride;
    for (let x = 0; x < width; x++, pos += 4) {
      radiance[out++] = plane[pos];
      radiance[out++] = plane[pos + 1];
      radiance[out++] = plane[pos + 2];
    }
  }
  return radiance;
}

// The probe exposes two resolved color targets, never a tonemapped proxy.
// GL uses READ_FRAMEBUFFER descriptors {framebuffer, attachment}. Preserve
// renderer state and convert GL's bottom-up origin to PNG scanline order.
export function readGL(gl, targets, width, height) {
  const saved = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
  const pack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING);
  const params = [gl.PACK_ALIGNMENT, gl.PACK_ROW_LENGTH, gl.PACK_SKIP_PIXELS, gl.PACK_SKIP_ROWS];
  const values = params.map(p => gl.getParameter(p));
  function read(target, format, type, data) {
    if (!gl.isFramebuffer(target?.framebuffer)) throw new Error("missing native framebuffer");
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target.framebuffer);
    const previous = gl.getParameter(gl.READ_BUFFER);
    try {
      gl.readBuffer(target.attachment ?? gl.COLOR_ATTACHMENT0);
      if (gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error("incomplete capture framebuffer");
      gl.readPixels(0, 0, width, height, format, type, data);
      if (gl.getError() !== gl.NO_ERROR || gl.isContextLost()) throw new Error("attachment read failed");
    } finally { gl.readBuffer(previous); }
  }
  try {
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    params.forEach(p => gl.pixelStorei(p, p === gl.PACK_ALIGNMENT ? 4 : 0));
    const bytes = new ArrayBuffer(width * height * 16);
    read(targets.radiance, gl.RGBA, gl.FLOAT, new Float32Array(bytes));
    const radiance = rgb(new Float32Array(bytes), width, height, width * 4, true);
    const rgba = new Uint32Array(bytes);
    read(targets.ids, gl.RGBA_INTEGER, gl.UNSIGNED_INT, rgba);
    const ids = new Uint32Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) ids[y * width + x] = rgba[((height - 1 - y) * width + x) * 4];
    }
    if (!targets.normals) return { radiance, ids };
    read(targets.normals, gl.RGBA, gl.FLOAT, new Float32Array(bytes));
    return { radiance, ids, normals: rgb(new Float32Array(bytes), width, height, width * 4, true) };
  } finally {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, saved);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack);
    params.forEach((p, i) => gl.pixelStorei(p, values[i]));
  }
}

export async function readGPU(device, targets, width, height) {
  const buffers = [];
  const encoder = device.createCommandEncoder();
  function copy(texture, format, bytes) {
    if (texture?.format !== format || texture.width !== width || texture.height !== height ||
        texture.sampleCount !== 1 || !(texture.usage & GPUTextureUsage.COPY_SRC)) throw new Error("invalid " + format + " capture target");
    const bytesPerRow = Math.ceil(width * bytes / 256) * 256;
    const buffer = device.createBuffer({ size: bytesPerRow * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    buffers.push(buffer);
    encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow }, [width, height]);
    return bytesPerRow / 4;
  }
  try {
    const colorStride = copy(targets.radiance, "rgba32float", 16);
    const idStride = copy(targets.ids, "r32uint", 4);
    const normalStride = targets.normals && copy(targets.normals, "rgba32float", 16);
    device.queue.submit([encoder.finish()]);
    await Promise.all(buffers.map(buffer => buffer.mapAsync(GPUMapMode.READ)));
    const radiance = rgb(new Float32Array(buffers[0].getMappedRange()), width, height, colorStride, false);
    const raw = new Uint32Array(buffers[1].getMappedRange());
    const ids = new Uint32Array(width * height);
    for (let y = 0; y < height; y++) ids.set(raw.subarray(y * idStride, y * idStride + width), y * width);
    if (!normalStride) return { ids, radiance };
    return { ids, radiance, normals: rgb(new Float32Array(buffers[2].getMappedRange()), width, height, normalStride, false) };
  } finally { for (const buffer of buffers) buffer.destroy(); }
}
