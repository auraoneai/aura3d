import { loadObserved } from "./gpu-submissions.mjs";
import { hook } from "../../../harness/device-gl-ledger.mjs";

// Match native per-instance translations against the immutable launch grid.
// A 1 cm spatial key is finer than the minimum 2.3 m separation yet larger
// than a float32 ULP at 10 km. Agent and tile draws are not grid instances.
const key = (x, z) => Math.round(x * 100) + "/" + Math.round(z * 100);

function project(matrix, point) {
  return [0,1,2,3].map(i => {
    let sum = 0;
    for (let j = 0; j < 4; j++) sum = Math.fround(sum + Math.fround(matrix[4*j + i] * point[j]));
    return sum;
  });
}

export function readSubmissions(gl, grid, canvas) {
  const lookup = new Map(), undo = [], pixels = new Map();
  for (const batch of grid.batches) {
    if (batch.start === undefined) continue;
    for (let i = 0; i < batch.count; i++) {
      const at = i * 16 + 12;
      lookup.set(key(batch.matrices[at], batch.matrices[at+2]), batch.start + i + 1);
    }
  }
  if (lookup.size !== 10000) throw new Error("incomplete B09 grid");
  let active = false;
  function draw(count) {
    const program = gl.getParameter(gl.CURRENT_PROGRAM);
    if (!program || !count) return;
    const attribute = gl.getAttribLocation(program, "a_instanceMatrix3");
    const first = attribute < 0 ? gl.getAttribLocation(program, "instanceMatrix") : -1;
    const slot = first < 0 ? attribute : first + 3;
    if (slot < 0 || !gl.getVertexAttrib(slot, gl.VERTEX_ATTRIB_ARRAY_ENABLED) ||
        gl.getVertexAttrib(slot, gl.VERTEX_ATTRIB_ARRAY_DIVISOR) !== 1) return;
    const uniform = name => {
      const location = gl.getUniformLocation(program, name);
      return location === null ? null : gl.getUniform(program, location);
    };
    const mvp = uniform("u_modelViewProjection"), projection = mvp ?? uniform("projectionMatrix");
    const view = mvp ? null : uniform("modelViewMatrix");
    // Directional shadow passes use an orthographic projection.
    if (!projection || (!mvp && !view) || Math.hypot(projection[3],projection[7],projection[11]) < 0.5) return;
    const stride = gl.getVertexAttrib(slot, gl.VERTEX_ATTRIB_ARRAY_STRIDE) || 16;
    const offset = gl.getVertexAttribOffset(slot, gl.VERTEX_ATTRIB_ARRAY_POINTER);
    const buffer = gl.getVertexAttrib(slot, gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING);
    const previous = gl.getParameter(gl.COPY_READ_BUFFER_BINDING);
    const data = new Float32Array((count - 1) * (stride / 4) + 4);
    try {
      gl.bindBuffer(gl.COPY_READ_BUFFER, buffer);
      gl.getBufferSubData(gl.COPY_READ_BUFFER, offset, data);
    } finally { gl.bindBuffer(gl.COPY_READ_BUFFER, previous); }
    const [x,y,width,height] = gl.getParameter(gl.VIEWPORT);
    if (width !== gl.drawingBufferWidth || height !== gl.drawingBufferHeight) return;
    record(data, count, stride, projection, view, [x,y,width,height]);
  }
  function record(data, count, stride, projection, view, [x,y,width,height]) {
    for (let i = 0; i < count; i++) {
      const at = i * stride / 4;
      const id = lookup.get(key(data[at], data[at+2]));
      if (!id || data[at+1] !== 0) continue;
      const center = [data[at], id <= 2000 ? 0.48 : 0.23, data[at+2], 1];
      const clip = project(projection, view ? project(view, center) : center);
      if (clip[3] <= 0) continue;
      pixels.set(id, [x + (1 + clip[0]/clip[3])*width/2, y + (1 - clip[1]/clip[3])*height/2]);
    }
  }
  if (gl) for (const [name,index] of [["drawArraysInstanced",3],["drawElementsInstanced",4]]) {
    hook(gl, name, invoke => (...args) => {
      invoke(...args);
      if (active) draw(args[index]);
    }, undo);
  }
  return {
    gpu(projection, data, count, viewport) {
      if (!active || Math.hypot(projection[3], projection[7], projection[11]) < 0.5) return;
      record(data, count, 64, projection, null, viewport ?? [0,0,canvas.width,canvas.height]);
    },
    begin() { pixels.clear(); active = true; },
    end() { active = false; return pixels; },
    dispose() { while (undo.length) undo.pop()(); }
  };
}

// A second render uses its own context and the same arm, never the other arm's
// buffers or a double-precision CPU approximation of the shifted submission.
export async function pairedOrigins(load, options, buildScene, trace) {
  if (!options.captureMasks) return trace(await load(options), options);
  const undo = [];
  const observe = async (params, primary) => {
    const grid = buildScene(params);
    grid.update(0);
    const gpu = params.backend === "webgpu";
    let reader;
    const handle = gpu
      ? await loadObserved(load, params, (...args) => reader?.gpu(...args), undo)
      : await load(params);
    const scene = primary ? trace(handle, params) : handle;
    undo.push(() => scene.dispose());
    reader = readSubmissions(gpu ? null : params.canvas.getContext("webgl2"), grid, params.canvas);
    undo.push(() => reader.dispose());
    return [scene,reader];
  };
  try {
    const [local,primary] = await observe(options,true);
    const canvas = options.canvas.ownerDocument.createElement("canvas");
    const params = { ...options, canvas, origin: options.origin ? 0 : 10000, requestTargets: undefined };
    const [other,secondary] = await observe(params,false);
    let index;
    return {
      ...local,
      frame(i) {
        index = i;
        primary.begin();
        try { return local.frame(i); } finally { primary.end(); }
      },
      async capture() {
        const result = await local.capture();
        secondary.begin();
        try { other.frame(index); } finally { secondary.end(); }
        const a = primary.end(), b = secondary.end();
        const submittedIds = [], localPixels = [], rebasedPixels = [];
        for (const [id, xy] of a) {
          if (!b.has(id)) continue;
          submittedIds.push(id);
          localPixels.push(options.origin ? b.get(id) : xy);
          rebasedPixels.push(options.origin ? xy : b.get(id));
        }
        Object.assign(result.telemetry, { submittedIds, localPixels, rebasedPixels });
        return result;
      },
      dispose() { while (undo.length) undo.pop()(); }
    };
  } catch (error) { while (undo.length) undo.pop()(); throw error; }
}
