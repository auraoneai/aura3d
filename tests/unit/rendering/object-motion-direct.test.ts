import { describe, expect, it } from "vitest";
import type { RenderItem } from "../../../packages/rendering/src/ForwardPass";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { ShaderLibrary } from "../../../packages/rendering/src/ShaderLibraryCore";
import { VelocityHistory } from "../../../packages/rendering/src/forward/Velocity";
import { OBJECT_MOTION_SHADER, renderObjectMotion } from "../../../packages/rendering/src/renderer/ObjectMotionPass";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import { RIGID_DRAW_FLOATS, RIGID_DRAW_LAYOUT } from "../../../packages/rendering/src/webgpu/RigidDraws";

const id = () => Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const translate = (x: number, y = 0): Float32Array => { const m = id(); m[12] = x; m[13] = y; return m; };

interface Draw { readonly pipeline: { readonly label?: string; readonly depthStencil?: { readonly depthCompare?: string; readonly depthBias?: number }; readonly vertex: { readonly buffers?: readonly unknown[] } }; readonly offset: number | undefined; readonly count: number; readonly instances: number; readonly first: number }
interface Pass { readonly label?: string; readonly color: string | undefined; readonly depth: string | undefined; readonly draws: Draw[] }

async function fixture(nativeDrawBatching = true) {
  const passes: Pass[] = [], writes: { label?: string; data: Float32Array }[] = [];
  let submissions = 0;
  const native = {
    queue: {
      submit() { submissions += 1; }, onSubmittedWorkDone: async () => {}, writeTexture() {},
      writeBuffer(buffer: { label?: string }, _offset: number, data: ArrayBuffer | ArrayBufferView, from = 0, length?: number) {
        if (data instanceof Float32Array) writes.push({ label: buffer.label, data: data.slice(from, length === undefined ? undefined : from + length) });
      }
    },
    createBuffer: ({ label, size }: { readonly label?: string; readonly size: number }) => ({ label, size, destroy() {} }),
    createTexture: () => ({ createView: () => ({}), destroy() {} }),
    createShaderModule: (descriptor: { readonly code: string }) => descriptor,
    createSampler: () => ({}), createBindGroupLayout: (descriptor: object) => descriptor, createPipelineLayout: (descriptor: object) => descriptor,
    createRenderPipeline: (descriptor: object) => ({ ...descriptor, getBindGroupLayout: (index: number) => ({ index }) }),
    createBindGroup: (descriptor: object) => ({ descriptor }),
    createCommandEncoder: () => ({
      beginRenderPass: (descriptor: { readonly label?: string; readonly colorAttachments: readonly { readonly loadOp: string }[]; readonly depthStencilAttachment?: { readonly depthLoadOp?: string } }) => {
        const pass: Pass = { label: descriptor.label, color: descriptor.colorAttachments[0]?.loadOp, depth: descriptor.depthStencilAttachment?.depthLoadOp, draws: [] };
        passes.push(pass);
        let pipeline: Draw["pipeline"], offset: number | undefined;
        const draw = (count: number, instances: number, first: number) => { pass.draws.push({ pipeline, offset, count, instances, first }); };
        return { setPipeline(value: Draw["pipeline"]) { pipeline = value; }, setBindGroup(_index: number, _group: object, offsets?: readonly number[]) { offset = offsets?.[0]; },
          setVertexBuffer() {}, setIndexBuffer() {}, setViewport() {}, setScissorRect() {}, draw, drawIndexed: draw, end() {} };
      },
      finish: () => ({})
    }),
    destroy() {}
  };
  const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => native as unknown as WebGPUDeviceLike }, nativeDrawBatching });
  return { device, passes, writes, submissions: () => submissions };
}

/** A box moved by (1, 0), a pair of instances that moved by (0, 1), and one that stood still in a moved group. */
function frame(device: WebGPUDevice, jitter: readonly [number, number]) {
  device.beginFrame(8, 8);
  const history = new VelocityHistory(), library = new ShaderLibrary(), geometry = Geometry.triangle();
  library.register(OBJECT_MOTION_SHADER);
  const keys = [{}, {}, {}];
  const items = (t: number): RenderItem[] => [
    { geometry, label: "single", temporalObjectKey: keys[0], modelMatrix: translate(t), geometryMatrix: translate(0, 2) },
    { geometry, label: "pair", temporalObjectKey: keys[1], instanceTransforms: new Float32Array([...translate(0, t), ...translate(4, t)]) },
    { geometry, label: "still", temporalObjectKey: keys[2], modelMatrix: translate(t), instanceTransforms: new Float32Array(translate(5)) }
  ] as unknown as RenderItem[];
  const velocity = device.createRenderTarget({ width: 8, height: 8, format: "rgba32f", depth: "texture" });
  const reactive = device.createRenderTarget({ width: 8, height: 8, format: "rgba8", depth: false });
  history.prepare(id(), [0, 0], 1, id());
  for (const item of items(0)) history.prepareItem(item);
  history.commit(1);
  const matrices = history.prepare(id(), [jitter[0], jitter[1]], 2, id());
  const result = renderObjectMotion(device, library, velocity, reactive, items(1).map((item) => history.prepareItem(item)), { matrices, jitterClip: jitter }, 8, 8);
  for (const material of result.materials) material.dispose();
  return result;
}

describe("rigid object motion on WebGPU", () => {
  it("draws every moving rigid surface in one render pass with one uniform upload", async () => {
    const { device, passes, writes } = await fixture();
    const before = device.getDiagnostics().drawCalls;
    const result = frame(device, [0.25, -0.5]);
    expect(result.velocityDraws).toBe(3);
    const motion = passes.filter((pass) => pass.label === "object-motion-velocity");
    expect(motion).toHaveLength(1);
    // The camera-only background is already in the target.
    expect([motion[0]!.color, motion[0]!.depth]).toEqual(["load", "load"]);
    expect(motion[0]!.draws.map(({ offset, count, instances }) => [offset, count, instances])).toEqual([[0, 3, 1], [256, 3, 2], [512, 3, 1]]);
    // None, current plus previous, and current instance matrices.
    expect(motion[0]!.draws.map(({ pipeline }) => pipeline.vertex.buffers!.length)).toEqual([1, 3, 2]);
    // Every moving instance's matrices, this frame's then the previous frame's, go up in one write.
    const matrices = writes.filter((write) => write.label === "aura3d-rigid-draws-instances");
    expect(matrices).toHaveLength(1);
    expect(Array.from(matrices[0]!.data)).toEqual([translate(0, 1), translate(4, 1), translate(0, 0), translate(4, 0)].flatMap((matrix) => Array.from(matrix)));
    const uploads = writes.filter((write) => write.label === "aura3d-rigid-draws");
    expect(uploads).toHaveLength(1);
    const block = (draw: number, at: number, size: number) => Array.from(uploads[0]!.data.slice(draw * RIGID_DRAW_FLOATS + at, draw * RIGID_DRAW_FLOATS + at + size));
    expect(uploads[0]!.data).toHaveLength(3 * RIGID_DRAW_FLOATS);
    expect(block(0, RIGID_DRAW_LAYOUT.raster + 12, 2)).toEqual([1.25, 1.5]);
    expect(block(0, RIGID_DRAW_LAYOUT.previous + 12, 2)).toEqual([0, 2]);
    expect(block(0, RIGID_DRAW_LAYOUT.jitter, 3)).toEqual([0.25, -0.5, 1]);
    expect(block(1, RIGID_DRAW_LAYOUT.geometry, 16)).toEqual(Array.from(id()));
    expect(device.getDiagnostics().drawCalls - before).toBe(4);
    device.endFrame();
    device.dispose();
  });

  it("keeps the ordinary draws without native batching, with the same transforms", async () => {
    const { device, passes, writes } = await fixture(false);
    expect(frame(device, [0.25, -0.5]).velocityDraws).toBe(3);
    expect(passes.some((pass) => pass.label === "object-motion-velocity")).toBe(false);
    expect(writes.some((write) => write.label === "aura3d-rigid-draws")).toBe(false);
    expect(passes.flatMap((pass) => pass.draws)).toHaveLength(4);
    device.endFrame();
    device.dispose();
  });
});
