import assert from "node:assert/strict";
import test from "node:test";
import { createGateReader } from "./gates.mjs";
import { buildScene, sampleFrame } from "./fixture.mjs";
import { readSubmissions } from "./submissions.mjs";

const identity = { candidate: "a".repeat(40), comparator: "0.187.0", lockfileSha256: "b".repeat(64), tarballSetSha256: "c".repeat(64) };
const arm = { triangles: 123, workloadSha256: "d".repeat(64) };
const seq = { seed: 1414, recipe: "matched", loop: "continuous", legacyForest: { ...identity,
  forest: { aura: { ...arm, draws: 9 }, three: { ...arm, draws: 7 }, pixelsMatched: true } } };
const image = { width: 3, height: 2, ids: Uint32Array.of(1,2,3,0,0,0) };
function replay(edit) {
  const reader = createGateReader(seq), grid = buildScene(seq);
  for (let frame = 0; frame < 240; frame++) {
    const { points } = grid.controls(sampleFrame(frame, { ...seq, width: 3, height: 2 }));
    const pixels = points.map(p => p.xy);
    const telemetry = { index: frame, unknownWrites: 0, shadowDraws: 3, uploads: [{bytes:64,changedBytes:1}],
      submittedIds: points.map(p => p.id), localPixels: pixels, rebasedPixels: pixels.slice() };
    const record = { ...identity, arm: "aura", telemetry };
    edit?.(frame, telemetry, record);
    reader.push({frame, sample: image, reference: image, record});
  }
  return reader.finish();
}
test("B09 retains early culls, largest visible drift and unchanged uploads separately from forest draws", () => {
  const metrics = replay((i,t) => {
    if (i === 1 || i === 2) {
      t.submittedIds.pop(); t.localPixels.pop(); t.rebasedPixels.pop();
    }
    if (i === 3) t.rebasedPixels[0] = [t.localPixels[0][0] + 1, t.localPixels[0][1]];
    if (i === 4) t.uploads[0].changedBytes = 0;
  });
  assert.deepEqual(metrics, { falseCulls: 2, rebaseDriftPx: 1, unchangedUploads: 1, legacyForestDraws: 9 });
});
test("B09 rejects partial or unverifiable submissions", () => {
  assert.throws(() => createGateReader(seq).finish(), /incomplete/);
  assert.throws(() => replay((i,t) => { delete t.submittedIds; }), /submitted IDs/);
  assert.throws(() => replay((i,t) => { t.localPixels.pop(); }), /unpaired/);
  assert.throws(() => replay((i,t) => { t.unknownWrites++; }), /unverified/);
  assert.throws(() => replay((i,t,r) => { r.candidate = "e".repeat(40); }), /legacy forest/);
});

test("WebGL2 submission reader measures only perspective instance draws and restores bindings", () => {
  const grid = buildScene(seq);
  grid.update(0);
  const matrices = grid.batches[0].matrices;
  let bound = {}, ortho = false;
  const prior = bound;
  const gl = { drawArraysInstanced() {}, drawingBufferWidth: 30, drawingBufferHeight: 20,
    CURRENT_PROGRAM: 1, VIEWPORT: 2, VERTEX_ATTRIB_ARRAY_STRIDE: 3, COPY_READ_BUFFER_BINDING: 4,
    getParameter: key => key === 2 ? [0,0,30,20] : key === 4 ? bound : {},
    getAttribLocation: () => 11, getVertexAttrib: (slot, key) => key === 3 ? 64 : 1,
    getUniformLocation: (program, name) => name === "u_modelViewProjection" ? 1 : null,
    getUniform: () => [1,0,0,0, 0,1,0,0, 0,0,1,ortho ? 0 : -1, 0,0,0,100],
    getVertexAttribOffset: () => 48, bindBuffer(type, buffer) { bound = buffer; },
    getBufferSubData(type, offset, out) { out.set(matrices.subarray(offset/4, offset/4 + out.length)); } };
  const draw = gl.drawArraysInstanced;
  const capture = readSubmissions(gl,grid);
  capture.begin();
  gl.drawArraysInstanced(4,0,3,1);
  ortho = true;
  gl.drawArraysInstanced(4,0,3,2);
  const points = capture.end();
  assert.deepEqual([...points.keys()], [1]);
  assert.equal(points.get(1)[0], (1 + matrices[12]/Math.fround(100-matrices[14])) * 15);
  assert.equal(bound,prior);
  capture.dispose();
  assert.equal(gl.drawArraysInstanced,draw);
});

import { watchGPU } from "./gpu-submissions.mjs";

test("WebGPU replays only the submitted native instance pipeline and its dynamic uniform offset", () => {
  const old = globalThis.GPUBufferUsage;
  globalThis.GPUBufferUsage = { UNIFORM: 64 };
  const undo = [], found = [];
  const device = {
    queue: { writeBuffer() {}, submit() {} },
    createShaderModule: () => ({}), createRenderPipeline: () => ({}), createBindGroup: () => ({}),
    createCommandEncoder: () => ({
      beginRenderPass: () => ({ setPipeline() {}, setBindGroup() {}, drawIndexed() {} }),
      finish: () => ({})
    })
  };
  const submit = device.queue.submit;
  try {
    watchGPU(device, undo, (proj, data, count) => found.push([proj[11], data[0], data[2], count]));
    const buffer = { usage: 64, size: 1024 };
    const group = device.createBindGroup({ entries: [{ binding: 0, resource: { buffer, offset: 256 } }] });
    const native = "instanceMatrix(instanceIndex) u_draw.modelViewProjection * model * u_draw.instance3";
    function encode(code) {
      const module = device.createShaderModule({code});
      const pipeline = device.createRenderPipeline({ vertex: {module} });
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({});
      pass.setPipeline(pipeline);
      pass.setBindGroup(0,group,[256]);
      pass.drawIndexed(3,1,0,0,1);
      return encoder.finish();
    }
    encode(native);
    const commands = [encode("other"), encode(native)];
    const floats = new Float32Array(96);
    floats[11] = -1;
    floats[60] = 7;
    floats[62] = -50;
    device.queue.writeBuffer(buffer,512,floats);
    assert.deepEqual(found, []);
    device.queue.submit(commands);
    assert.deepEqual(found, [[-1,7,-50,1]]);
  } finally {
    while (undo.length) undo.pop()();
    if (old) globalThis.GPUBufferUsage = old;
    else delete globalThis.GPUBufferUsage;
  }
  assert.equal(device.queue.submit,submit);
});
