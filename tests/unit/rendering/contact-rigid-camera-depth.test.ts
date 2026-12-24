import { describe, expect, it } from "vitest";
import { DepthPass } from "../../../packages/rendering/src/DepthPass";
import type { RenderItem } from "../../../packages/rendering/src/ForwardPass";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { drawRigidCameraDepth } from "../../../packages/rendering/src/passes/RigidCameraDepth";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import { RIGID_DRAW_FLOATS, RIGID_DRAW_LAYOUT } from "../../../packages/rendering/src/webgpu/RigidDraws";

const matrix = (x = 0, scaleX = 1): Float32Array => Float32Array.from([scaleX, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1]);

async function fixture() {
  const pipelines: { primitive?: { cullMode?: string }; depthStencil?: { depthCompare?: string } }[] = [], passes: { label?: string; load?: string; draws: [object, number][] }[] = [], blocks: Float32Array[] = [];
  const native = {
    queue: { submit() {}, onSubmittedWorkDone: async () => {}, writeTexture() {},
      writeBuffer(buffer: { label?: string }, _at: number, data: Float32Array, from = 0, size?: number) { if (buffer.label === "aura3d-rigid-draws") blocks.push(data.slice(from, from + size!)); } },
    createBuffer: ({ label, size }: { label?: string; size: number }) => ({ label, size, destroy() {} }), createTexture: () => ({ createView: () => ({}), destroy() {} }),
    createShaderModule: (value: object) => value, createSampler: () => ({}), createBindGroupLayout: (value: object) => value, createPipelineLayout: (value: object) => value,
    createRenderPipeline: (value: object) => { pipelines.push(value); return { ...value, getBindGroupLayout: (index: number) => ({ index }) }; }, createBindGroup: (value: object) => value,
    createCommandEncoder: () => ({ finish: () => ({}), beginRenderPass: (descriptor: { label?: string; depthStencilAttachment?: { depthLoadOp?: string } }) => {
      const pass = { label: descriptor.label, load: descriptor.depthStencilAttachment?.depthLoadOp, draws: [] as [object, number][] };
      passes.push(pass);
      let pipeline: object;
      const draw = (_count: number, instances: number) => { pass.draws.push([pipeline, instances]); };
      return { setPipeline(value: object) { pipeline = value; }, setBindGroup() {}, setVertexBuffer() {}, setIndexBuffer() {}, setViewport() {}, setScissorRect() {}, draw, drawIndexed: draw, end() {} };
    } }), destroy() {}
  };
  const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => native as unknown as WebGPUDeviceLike }, nativeDrawBatching: true });
  return { device, passes, blocks };
}

describe("rigid camera depth of the contact mask", () => {
  it("draws plain opaque casters in one pass with their own faces, and hands back what needs the depth pass", async () => {
    const { device, passes, blocks } = await fixture();
    const geometry = Geometry.box(), plain = new PBRMaterial(), twoSided = new PBRMaterial({ renderState: { cullMode: "none" } }), cut = new PBRMaterial(), glass = new PBRMaterial({ renderState: { blend: true, depthWrite: false } });
    cut.setParameter("u_alphaCutoff", 0.5);
    const target = device.createRenderTarget({ width: 8, height: 8, format: "rgba8", depth: "texture" });
    const item = (material: PBRMaterial, extra: Partial<RenderItem> = {}): RenderItem => ({ geometry, material, modelMatrix: matrix(1), ...extra }) as RenderItem;
    const skinned = item(plain, { skinning: { jointCount: 1, matrices: matrix() } as never }), masked = item(cut), blended = item(glass), watched = item(plain, { onBeforeShadow: () => {} });
    const ranged = item(plain, { drawRange: { start: 0, count: 3 } });
    device.beginFrame(8, 8);
    device.setRenderTarget(target);
    device.clear([0, 0, 0, 0]);
    const view = Array.from(matrix(10, 2)) as never;
    const rest = drawRigidCameraDepth(device, target, [item(plain), skinned, item(plain, { modelMatrix: matrix(1, -1) }), masked, item(twoSided), blended, watched, ranged,
      item(plain, { instanceTransforms: new Float32Array([...matrix(3), ...matrix(4)]) })], view, undefined);
    expect(rest).toEqual([skinned, masked, blended, watched, ranged]);
    expect(passes.map((pass) => [pass.label, pass.load, pass.draws.length])).toEqual([["rigid-camera-depth", "clear", 4]]);
    expect(passes[0]!.draws.map(([pipeline]) => (pipeline as { primitive: { cullMode?: string } }).primitive.cullMode)).toEqual(["back", "front", "none", "back"]);
    expect(passes[0]!.draws.map(([, instances]) => instances)).toEqual([1, 1, 1, 2]);
    // The view-projection times the model matrix; instances place the geometry first.
    expect(Array.from(blocks[0]!.slice(RIGID_DRAW_LAYOUT.raster, RIGID_DRAW_LAYOUT.raster + 16))).toEqual([2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 12, 0, 0, 1]);
    expect(Array.from(blocks[0]!.slice(3 * RIGID_DRAW_FLOATS + RIGID_DRAW_LAYOUT.geometry, 3 * RIGID_DRAW_FLOATS + RIGID_DRAW_LAYOUT.geometry + 16))).toEqual(Array.from(matrix()));
    device.endFrame();
    for (const material of [plain, twoSided, cut, glass]) material.dispose();
    geometry.dispose(); device.dispose();
  });

  it("leaves every caster to the depth pass on WebGL2", () => {
    const device = new MockRenderDevice(), geometry = Geometry.box(), material = new PBRMaterial();
    const target = device.createRenderTarget({ width: 8, height: 8, format: "rgba8", depth: "texture" }), casters = [{ geometry, material }] as RenderItem[];
    device.beginFrame(8, 8);
    device.setRenderTarget(target);
    expect(drawRigidCameraDepth(device, target, casters, Array.from(matrix()) as never, undefined)).toBe(casters);
    device.endFrame();
    material.dispose(); geometry.dispose(); device.dispose();
  });
});

describe("opaque shadow casters", () => {
  const variantOf = (item: RenderItem) => ({ skinning: 0, skinningTexture: false, morphTargets: false, instanced: Boolean(item.instanceTransforms), batched: false,
    alphaTest: (item.material?.getParameter("u_alphaCutoff") as number | undefined ?? 0) > 0, alphaHash: false, doubleSided: item.material === undefined, features: {} }) as never;
  it("go into one pass with the map's clear, their shadow side and geometry; masked, watched and cut-out-of-a-tile casters keep their own draws", async () => {
    const { device, passes, blocks } = await fixture();
    const geometry = Geometry.box(), plain = new PBRMaterial(), front = new PBRMaterial({ renderState: { shadowCullMode: "front" } }), cut = new PBRMaterial();
    cut.setParameter("u_alphaCutoff", 0.5);
    const target = device.createRenderTarget({ width: 8, height: 8, format: "rgba16f", depth: true });
    const item = (material: PBRMaterial, extra: Partial<RenderItem> = {}): RenderItem => ({ geometry, material, modelMatrix: matrix(1), ...extra }) as RenderItem;
    let watched = 0;
    const casters = [item(plain), item(cut), item(front), item(plain, { modelMatrix: matrix(1, -1) }), item(plain, { onBeforeShadow: () => { watched += 1; } }),
      item(plain, { geometryMatrix: matrix(5), instanceTransforms: new Float32Array([...matrix(3), ...matrix(4)]) })];
    const draw = (extra: object = {}): DepthPass => {
      const pass = new DepthPass({ casters, viewProjectionMatrix: matrix(10, 2), shadowCasterSide: true, checkedSubmission: true, variantResolver: variantOf, ...extra });
      device.setRenderTarget(target);
      device.clearRenderTarget([1, 1, 1, 1]);
      pass.execute({ device, width: 8, height: 8 });
      return pass;
    };
    device.beginFrame(8, 8);
    expect(draw().drawCount).toBe(6);
    expect(watched).toBe(1);
    expect(passes[0]).toMatchObject({ label: "rigid-shadow-casters", load: "clear" });
    expect(passes[0]!.draws.map(([pipeline, instances]) => [(pipeline as { primitive: { cullMode?: string } }).primitive.cullMode, instances])).toEqual([["back", 1], ["front", 1], ["front", 1], ["back", 2]]);
    expect(passes.slice(1).every((pass) => pass.load === "load" && pass.label !== "rigid-shadow-casters")).toBe(true);
    expect(passes.slice(1).flatMap((pass) => pass.draws)).toHaveLength(2);
    expect(Array.from(blocks[0]!.slice(3 * RIGID_DRAW_FLOATS + RIGID_DRAW_LAYOUT.geometry, 3 * RIGID_DRAW_FLOATS + RIGID_DRAW_LAYOUT.geometry + 16))).toEqual(Array.from(matrix(5)));
    expect(Array.from(blocks[0]!.slice(RIGID_DRAW_LAYOUT.raster, RIGID_DRAW_LAYOUT.raster + 16))).toEqual([2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 12, 0, 0, 1]);
    passes.length = 0;
    // One tile of an atlas is scissored: the general path.
    expect(draw({ scissor: { x: 0, y: 0, width: 4, height: 4 } }).drawCount).toBe(6);
    expect(passes.some((pass) => pass.label === "rigid-shadow-casters")).toBe(false);
    device.endFrame();
    for (const material of [plain, front, cut]) material.dispose();
    geometry.dispose(); device.dispose();
  });
});
