/** Draws that write no reflection guides stay in the pass of the draws that do (WebGPU). */
import { describe, expect, it } from "vitest";
import type { QrFlags } from "../../../packages/rendering/src/contracts/core";
import type { UniformValue } from "../../../packages/rendering/src/RenderDevice";
import { VertexFormat } from "../../../packages/rendering/src/VertexFormat";
import { WebGPUDevice, type WebGPUDeviceLike, type WebGPURenderPassDescriptorLike, type WebGPURenderPipelineDescriptorLike } from "../../../packages/rendering/src/WebGPUDevice";
import { generateProgramImpl, GENERATED_PROGRAM_MARKER } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import { SSR_GUIDES, clearSsrGuides, registerSsrTarget, submitSsrDraw } from "../../../packages/rendering/src/post/SsrMaterialGuides";

const flags: QrFlags = { values: {}, on: () => true };
const matrix = (seed: number) => Array.from({ length: 16 }, (_, index) => seed + index / 8);

async function fixture() {
  const passes: (WebGPURenderPassDescriptorLike & { draws: number })[] = [], pipelines: WebGPURenderPipelineDescriptorLike[] = [];
  let submits = 0;
  const native = {
    limits: { minUniformBufferOffsetAlignment: 256 },
    queue: { submit() { submits += 1; }, onSubmittedWorkDone: async () => {}, writeTexture() {}, writeBuffer() {} },
    createBuffer: ({ size }: { size: number }) => ({ size, destroy() {} }), createTexture: () => ({ createView: () => ({}), destroy() {} }),
    createShaderModule: () => ({}), createSampler: () => ({}), createBindGroupLayout: () => ({}), createPipelineLayout: () => ({}), createBindGroup: () => ({}),
    createRenderPipeline(descriptor: WebGPURenderPipelineDescriptorLike) { pipelines.push(descriptor); return { getBindGroupLayout: () => ({}) }; },
    createCommandEncoder: () => ({
      beginRenderPass(descriptor: WebGPURenderPassDescriptorLike) {
        const pass = { ...descriptor, draws: 0 };
        passes.push(pass);
        return { setPipeline() {}, setVertexBuffer() {}, setBindGroup() {}, setBlendConstant() {}, setViewport() {}, setScissorRect() {}, setStencilReference() {}, draw() { pass.draws += 1; }, end() {} };
      },
      finish: () => ({})
    }),
    destroy() {}
  } as unknown as WebGPUDeviceLike;
  const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => native }, nativeDrawBatching: true });
  const program = (guided: boolean) => {
    const generated = generateProgramImpl(normalizeProgramFeatures({ lighting: "lit", maps: {}, extensions: [], environment: "none", ...(guided ? { features: { [SSR_GUIDES]: true } } : {}) }), { flags });
    return device.createShaderProgram({ label: guided ? "guided" : "plain", marker: GENERATED_PROGRAM_MARKER, vertex: generated.vertex, fragment: generated.fragment, generatedProgram: generated.descriptor! });
  };
  const target = device.createRenderTarget({ label: "forward", width: 4, height: 4, sampleCount: 4, colorAttachments: [{ format: "rgba16f" }, { format: "rgba16f" }, { format: "rgba16f" }] });
  registerSsrTarget(target);
  const vertices = device.createBuffer("vertex", 72), frame = device.createBuffer("uniform", 304, new Float32Array(76));
  const guided = program(true), plain = program(false);
  const draw = (withGuides: boolean, seed: number) => {
    const command = { label: `d${seed}`, topology: "triangles" as const, vertexBuffer: vertices, vertexFormat: VertexFormat.P3N3, vertexCount: 3, shader: withGuides ? guided : plain,
      renderState: { depthTest: true, depthWrite: withGuides, cullMode: "none" as const, blend: !withGuides, depthCompare: "less-equal" as const },
      uniforms: new Map<string, UniformValue>([["u_modelMatrix", matrix(seed)], ["u_normalMatrix", matrix(2)]]) };
    if (withGuides) submitSsrDraw(device, () => device.draw(command));
    else device.draw(command);
  };
  return { device, passes, pipelines, target, frame, draw, get submits() { return submits; } };
}

describe("WebGPU forward pass with reflection guides", () => {
  it("records alternating draws in one pass, the ones without guides with nothing written to them", async () => {
    const f = await fixture();
    f.device.beginFrame(4, 4); f.device.setRenderTarget(f.target); f.device.bindUniformBuffer(f.frame, 0);
    f.device.clearRenderTarget([0.25, 0.5, 0.75, 1]);
    clearSsrGuides(f.device, f.target);
    // Nothing is submitted for the clears: the first draw's pass does all three.
    expect(f.passes).toHaveLength(0);
    f.device.beginDrawBatch();
    try { for (const [index, guided] of [false, true, false, true, true, false].entries()) f.draw(guided, index); }
    finally { f.device.endDrawBatch(); f.device.endFrame(); }
    expect(f.passes).toHaveLength(1);
    const [pass] = f.passes;
    expect(pass!.draws).toBe(6);
    expect(pass!.colorAttachments.map((attachment) => attachment!.loadOp)).toEqual(["clear", "clear", "clear"]);
    const clears = pass!.colorAttachments.map((attachment) => attachment!.clearValue as { r: number; g: number; b: number; a: number } | readonly number[]);
    expect(clears.map((value) => Array.isArray(value) ? [...value] : [(value as { r: number }).r, (value as { g: number }).g, (value as { b: number }).b, (value as { a: number }).a]))
      .toEqual([[0.25, 0.5, 0.75, 1], [0, 0, 0, 0], [0, 0, 0, 0]]);
    const targets = f.pipelines.map(({ fragment }) => fragment!.targets.map((target) => [target!.format, target!.writeMask ?? 15, Boolean(target!.blend)]));
    expect(targets).toContainEqual([["rgba16float", 15, true], ["rgba16float", 0, false], ["rgba16float", 0, false]]);
    expect(targets).toContainEqual([["rgba16float", 15, false], ["rgba16float", 15, false], ["rgba16float", 15, false]]);
    expect(f.pipelines).toHaveLength(2);
    f.device.dispose();
  });

  it("clears the guides in a pass of their own when the target was drawn into already, and forgets their color at the next clear", async () => {
    const f = await fixture();
    f.device.beginFrame(4, 4); f.device.setRenderTarget(f.target); f.device.bindUniformBuffer(f.frame, 0);
    f.device.clearRenderTarget([0, 0, 0, 1]);
    f.draw(true, 1);
    const before = f.passes.length;
    clearSsrGuides(f.device, f.target);
    expect(f.passes.slice(before).map((pass) => pass.colorAttachments.map((attachment) => attachment!.loadOp))).toEqual([["load", "clear", "load"], ["load", "load", "clear"]]);
    f.device.clearRenderTarget([0.5, 0.5, 0.5, 1]);
    f.draw(true, 2);
    f.device.endFrame();
    const values = f.passes.at(-1)!.colorAttachments.map((attachment) => JSON.stringify(attachment!.clearValue));
    expect(new Set(values).size).toBe(1);
    f.device.dispose();
  });

  it("answers questions about the target's view state and the canvas colours without submitting the recorded draws", async () => {
    const f = await fixture();
    f.device.beginFrame(4, 4); f.device.setRenderTarget(f.target); f.device.bindUniformBuffer(f.frame, 0);
    f.device.beginDrawBatch();
    f.draw(true, 1);
    const recorded = f.device.pendingBatchedDraws, submits = f.submits;
    expect(recorded).toBe(1);
    expect(f.device.hasNativeSurfaceViewOverride(f.target)).toBe(false);
    f.device.negotiateOutputColorSpace("srgb");
    expect(f.device.pendingBatchedDraws).toBe(recorded);
    expect(f.submits).toBe(submits);
    f.device.endDrawBatch(); f.device.endFrame();
    expect(() => f.device.hasNativeSurfaceViewOverride(f.target)).toThrow(/No active frame/);
    f.device.dispose();
  });

  it("leaves the guides out of a pass that a draw without them opens, until a draw with them comes", async () => {
    const f = await fixture();
    f.device.beginFrame(4, 4); f.device.setRenderTarget(f.target); f.device.bindUniformBuffer(f.frame, 0);
    f.device.beginPassGroupBatch();
    f.device.clearRenderTarget([0, 0, 0, 1]);
    clearSsrGuides(f.device, f.target);
    const window = (...draws: boolean[]) => { f.device.beginDrawBatch(); try { for (const [index, guided] of draws.entries()) f.draw(guided, index); } finally { f.device.endDrawBatch(); } };
    window(false, true, false);
    // The transparent draws after the depth copy: a pass of their own, with the scene color alone.
    window(false, false);
    window(false, true, false, true);
    f.device.endPassGroupBatch(); f.device.endFrame();
    expect(f.passes.map((pass) => [pass.draws, pass.colorAttachments.map((attachment) => attachment!.loadOp)])).toEqual([
      [3, ["clear", "clear", "clear"]], [2, ["load"]], [1, ["load"]], [3, ["load", "load", "load"]]
    ]);
    f.device.dispose();
  });

  it("keeps the clear for the first draw when another target is drawn in between, and submits it before a read", async () => {
    const f = await fixture();
    const other = f.device.createRenderTarget({ label: "mask", width: 4, height: 4 });
    const begin = () => {
      f.passes.length = 0;
      f.device.beginFrame(4, 4); f.device.bindUniformBuffer(f.frame, 0); f.device.beginPassGroupBatch();
      f.device.setRenderTarget(f.target); f.device.clearRenderTarget([0.25, 0.5, 0.75, 1]); clearSsrGuides(f.device, f.target);
      f.device.setRenderTarget(other); f.device.clearRenderTarget([0, 0, 0, 0]); f.draw(false, 1);
    };
    const loads = () => f.passes.map((pass) => pass.colorAttachments.map((attachment) => attachment!.loadOp));
    begin();
    f.device.setRenderTarget(f.target); f.draw(true, 2);
    f.device.endPassGroupBatch(); f.device.endFrame();
    expect(loads()).toEqual([["clear"], ["clear", "clear", "clear"]]);
    begin();
    f.device.getNativeSampledTexture(f.target.colorTextures![1]!);
    expect(loads()).toEqual([["clear"], ["clear", "clear", "clear"]]);
    f.device.setRenderTarget(f.target); f.draw(true, 2);
    expect(loads()[2]).toEqual(["load", "load", "load"]);
    f.device.endPassGroupBatch(); f.device.endFrame();
    f.device.dispose();
  });
});
