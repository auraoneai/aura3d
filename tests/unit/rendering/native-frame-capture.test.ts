import { describe, expect, it, vi } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import { generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import { FrameCapture, captureGuideItems } from "../../../packages/rendering/src/renderer/FrameCapture";
import type { RenderItem } from "../../../packages/rendering/src/contracts/renderItem";
import type { RenderDevice, RenderTarget } from "../../../packages/rendering/src/RenderDevice";

const item = { diagnosticNodeId: "crate", diagnosticMaterialName: "Oak", instanceCount: 11 } as RenderItem;
const ids = new Map([["crate", 1], ["crate#material:Oak", 0xfedcba98], ["$background", 3]]);
function fixture() {
  const scene = { width: 91, height: 47, colorTexture: { format: "rgba16f" }, nativeTexture: { createView: () => "scene" } } as unknown as RenderTarget;
  let target = scene;
  const draws: unknown[] = [];
  const pass = { setPipeline() {}, setBindGroup() {}, draw: vi.fn(), end() {} };
  const gpu = {
    createShaderModule: () => ({}), createBindGroupLayout: () => ({}), createPipelineLayout: () => ({}),
    createRenderPipeline: vi.fn(), createBindGroup: vi.fn(),
    createTexture: vi.fn(descriptor => ({ ...descriptor, destroy: vi.fn(), createView: vi.fn() })),
    createCommandEncoder: () => ({ beginRenderPass: () => pass, finish: () => "resolve" }),
    queue: { submit: vi.fn(commands => draws.push(...commands)) }
  };
  const guide = { width: 91, height: 47, nativeTexture: { createView: () => "mask" }, dispose: vi.fn() };
  const device = {
    kind: "webgpu", generation: 1, nativeGpuDevice: gpu, flushDrawBatch: () => draws.push("flush"),
    createRenderTarget: vi.fn(() => guide), getRenderTarget: () => target, setRenderTarget: (value: RenderTarget) => { target = value; },
    clear: vi.fn()
  };
  const capture = new FrameCapture(device as unknown as RenderDevice);
  const resolve = () => capture.resolve(scene, 91, 47, [item], () => draws.push("guide"));
  return { capture, device, guide, scene, gpu, draws, resolve, pass };
}

describe("Native renderer frame capture", () => {
  it("keys authored materials first and preserves every uint32 byte and instanced draw", () => {
    const [draw] = captureGuideItems([item], ids);
    expect(Array.from(draw.sceneGuide!.bytes, value => Math.round(value * 255))).toEqual([0x98, 0xba, 0xdc, 0xfe]);
    expect(draw.instanceCount).toBe(11);
    expect(captureGuideItems([item], new Map([["crate", 0]]))[0].sceneGuide!.bytes).toEqual(new Float32Array(4));
    expect(() => captureGuideItems([item], new Map())).toThrow("UNKNOWN_OBJECT");
    expect(() => captureGuideItems([{ ...item, onBeforeRender() {} }], ids)).toThrow("UNREPLAYABLE");
  });

  it("resolves the current HDR and guide views, then invalidates old ownership on turnover", () => {
    const { capture, device, gpu, draws, resolve, pass, guide, scene } = fixture();
    const token = {};
    capture.request(token, ids);
    expect(() => capture.request({}, ids)).toThrow("BUSY");
    capture.begin();
    resolve();
    expect(() => capture.get(token)).toThrow("UNAVAILABLE");
    capture.finish(true);
    const result = capture.get(token);
    expect(result.gpu).toBe(gpu);
    expect(result.radiance).toMatchObject({ size: [91, 47, 1], format: "rgba32float", usage: 17 });
    expect(result.ids).toMatchObject({ format: "r32uint", usage: 17 });
    expect(device.getRenderTarget()).toBe(scene);
    expect(device.clear).toHaveBeenCalledWith([3 / 255, 0, 0, 0]);
    expect(gpu.createBindGroup).toHaveBeenCalledWith(expect.objectContaining({ entries: [{ binding: 0, resource: "scene" }, { binding: 1, resource: "mask" }] }));
    expect(draws).toEqual(["guide", "flush", "resolve"]);
    expect(pass.draw).toHaveBeenCalledWith(3);
    expect(() => capture.get({})).toThrow("UNAVAILABLE");
    expect(() => capture.request(token, ids)).toThrow("TOKEN");
    const next = {};
    capture.request(next, ids);
    capture.begin();
    expect(() => capture.get(token)).toThrow("UNAVAILABLE");
    resolve();
    capture.finish(true);
    expect(capture.get(next).ids).toBe(result.ids);
    expect(device.createRenderTarget).toHaveBeenCalledTimes(1);
    device.generation++;
    expect(() => capture.get(next)).toThrow("UNAVAILABLE");
    capture.cancel();
    expect(guide.dispose).toHaveBeenCalledOnce();
    for (const texture of gpu.createTexture.mock.results) expect(texture.value.destroy).toHaveBeenCalledOnce();
  });

  it("replays both guides with independent depth and omits the borrowed normals on the next ordinary frame", () => {
    const { capture, device, scene, guide, resolve } = fixture();
    const normals = { ...guide, nativeTexture: { createView: () => "normals" }, dispose: vi.fn() };
    device.createRenderTarget.mockReturnValueOnce(guide).mockReturnValueOnce(normals);
    const token = {};
    const channels: unknown[] = [];
    capture.request(token, ids, { includeNormals: true });
    capture.begin();
    capture.resolve(scene, 91, 47, [item], items => channels.push(items[0]?.sceneGuide?.channel));
    capture.finish(true);
    expect(channels).toEqual(["id", "worldNormal"]);
    expect(device.createRenderTarget).toHaveBeenNthCalledWith(2, expect.objectContaining({
      format: "rgba32f", depth: true, sampleCount: 1
    }));
    expect(device.clear).toHaveBeenLastCalledWith([0, 0, 0, 0]);
    expect(capture.get(token).normals).toBe(normals.nativeTexture);
    const next = {};
    capture.request(next, ids);
    capture.begin();
    resolve();
    capture.finish(true);
    expect(capture.get(next).normals).toBeUndefined();
    capture.cancel();
    expect(normals.dispose).toHaveBeenCalledOnce();
  });

  it.each(["wgsl", "glsl300es"] as const)("outputs pre-map, face-oriented world normals for %s", target => {
    const { fragment } = generateProgramImpl(normalizeProgramFeatures({
      target, lighting: "lit", alphaMode: "mask", doubleSided: true,
      maps: { normal: { uvSet: 0, transform: false } },
      features: { "a3d.sceneGuide": "worldNormal" }
    }), { flags: { values: {}, on: () => true } });
    expect(fragment).toContain(target === "wgsl" ? "select(-interpolatedNormal" : "geometryNormal *= gl_FrontFacing");
    expect(fragment).toContain(target === "wgsl" ? "return vec4f(geometryNormal, 1.0)" : "outColor = vec4(geometryNormal, 1.0)");
  });

  it("omits the ID replay only for explicit all-zero HDR captures and still validates coverage keys", () => {
    const { capture, resolve, draws, device } = fixture();
    const zero = new Map([["crate", 0], ["$background", 0]]);
    capture.request({}, zero);
    capture.begin();
    resolve();
    capture.finish(true);
    expect(draws).toEqual(["flush", "resolve"]);
    expect(device.clear).toHaveBeenCalledWith([0, 0, 0, 0]);
    for (const ids of [new Map([["crate", 0]]), new Map(zero).set("$background", 1), new Map(zero).set("crate", 1)]) {
      draws.length = 0;
      capture.request({}, ids);
      capture.begin();
      resolve();
      capture.finish(true);
      expect(draws).toEqual(["guide", "flush", "resolve"]);
    }
    capture.request({}, new Map([["$background", 0]]));
    capture.begin();
    expect(resolve).toThrow("UNKNOWN_OBJECT");
    capture.finish(false);
    capture.cancel();
  });

  it("reads radiance from frames whose geometry cannot be replayed, but refuses ids or normals for them", () => {
    const { capture, scene } = fixture();
    const attempt = (map: Map<string, number> | undefined, options?: { includeNormals?: boolean }) => {
      const token = {};
      capture.request(token, map, options);
      capture.begin();
      try { capture.resolve(scene, 91, 47, [item], () => {}, false); } catch (error) { capture.finish(false); throw error; }
      capture.finish(true);
      return capture.get(token);
    };
    expect(attempt(undefined).radiance).toBeDefined();
    expect(() => attempt(ids)).toThrow("FRAME_CAPTURE_VIEW");
    expect(() => attempt(undefined, { includeNormals: true })).toThrow("FRAME_CAPTURE_VIEW");
    capture.cancel();
  });

  it("does not take a pending program or a device failure for an unsupported anonymous surface", () => {
    const { capture, scene } = fixture();
    capture.request({}, new Map([["$background", 1]]));
    capture.begin();
    const draw = vi.fn(() => { throw new Error("FRAME_CAPTURE_PROGRAM_PENDING"); });
    expect(() => capture.resolve(scene, 91, 47, [{ label: "rock" } as RenderItem], draw)).toThrow("PROGRAM_PENDING");
    expect(draw).toHaveBeenCalledOnce();
    capture.finish(false);
    capture.cancel();
  });

  it("rejects incomplete or wrong-size frames and restores the scene target after draw failure", () => {
    const { capture, device, scene, gpu } = fixture();
    const token = {};
    expect(() => capture.request(token, new Map([["bad", 2 ** 32]]))).toThrow("CAPTURE_ID");
    capture.request(token, ids);
    capture.begin();
    expect(() => capture.resolve(scene, 45, 47, [item], vi.fn())).toThrow("LINEAR_HDR");
    expect(() => capture.resolve(scene, 91, 47, [item], () => { throw new Error("draw failed"); })).toThrow("draw failed");
    expect(device.getRenderTarget()).toBe(scene);
    expect(gpu.queue.submit).not.toHaveBeenCalled();
    capture.finish(false);
    expect(() => capture.get(token)).toThrow("UNAVAILABLE");
    capture.cancel();
  });
});

it("borrows GL draw state, creates separate integer and float attachments, and restores state on draw failure", async () => {
  const { glFrameCapture } = await import("../../../packages/rendering/src/renderer/FrameCaptureGL");
  const program = {}, framebuffer = {}, original = {};
  const api = {
    DRAW_FRAMEBUFFER: 1, DRAW_FRAMEBUFFER_BINDING: 2, FRAMEBUFFER_COMPLETE: 3, CURRENT_PROGRAM: 4,
    COLOR_ATTACHMENT0: 5, COLOR_ATTACHMENT1: 6, RGBA32F: 7, R32UI: 8, TEXTURE_2D: 9,
    TEXTURE0: 10, ACTIVE_TEXTURE: 11, NO_ERROR: 0, VIEWPORT: 12, COLOR_WRITEMASK: 13,
    createProgram: () => program, createFramebuffer: () => framebuffer, createShader: () => ({}), createTexture: () => ({}),
    getExtension: () => ({}), getProgramParameter: () => true, checkFramebufferStatus: () => 3,
    getParameter: (key: number) => key === 11 ? 15 : key === 12 ? [11, 22, 33, 44] : key === 13 ? [true, false, true, false] : original,
    bindFramebuffer: vi.fn(), useProgram: vi.fn(), activeTexture: vi.fn(), viewport: vi.fn(), colorMask: vi.fn(),
    texStorage2D: vi.fn(), drawBuffers: vi.fn(), isEnabled: () => false, isContextLost: () => false,
    deleteTexture: vi.fn(), deleteFramebuffer: vi.fn(), getError: vi.fn(() => 0)
  };
  const gl = new Proxy(api, { get(target, key) { return Reflect.get(target, key) ?? (() => {}); } }) as unknown as WebGL2RenderingContext;
  const capture = glFrameCapture(gl, 91, 47);
  expect(api.texStorage2D.mock.calls).toEqual([[9, 1, 7, 91, 47], [9, 1, 8, 91, 47]]);
  expect(api.drawBuffers).toHaveBeenCalledWith([5, 6]);
  const source = () => ({ colorHandle: {} } as unknown as RenderTarget);
  const result = capture.resolve(source(), source());
  expect(result.gpu).toBe(gl);
  expect(result.radiance).toEqual({ framebuffer, attachment: 5 });
  expect(result.ids).toEqual({ framebuffer, attachment: 6 });
  api.getError.mockReturnValueOnce(99);
  expect(() => capture.resolve(source(), source())).toThrow("FRAME_CAPTURE_DRAW");
  expect(api.bindFramebuffer).toHaveBeenLastCalledWith(1, original);
  expect(api.useProgram).toHaveBeenLastCalledWith(original);
  expect(api.activeTexture).toHaveBeenLastCalledWith(15);
  expect(api.viewport).toHaveBeenLastCalledWith(11, 22, 33, 44);
  expect(api.colorMask).toHaveBeenLastCalledWith(true, false, true, false);
  capture.dispose();
  expect(api.deleteTexture).toHaveBeenCalledTimes(2);
  expect(api.deleteFramebuffer).toHaveBeenCalledWith(framebuffer);
});
