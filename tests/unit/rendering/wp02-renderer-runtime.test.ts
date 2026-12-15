import { describe, expect, it, vi } from "vitest";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import { RenderGraph } from "../../../packages/rendering/src/RenderGraph";
import { WebGL2Device } from "../../../packages/rendering/src/WebGL2Device";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import { Texture } from "../../../packages/rendering/src/Texture";
import { fakeWebGLCanvas } from "./static-unlit-fake-webgl";

function borrowedCanvas() {
  const fixture = fakeWebGLCanvas();
  const { gl, canvas } = fixture;
  const attributes = gl.getContextAttributes();
  Object.assign(gl, { canvas, getContextAttributes: () => ({ ...attributes, depth: true }) });
  return fixture;
}

describe("renderer integration boundaries", () => {
  it("retires callbacks through clock handoffs, replacement and in-callback disposal", async () => {
    const renderer = await Renderer.create({ backend: "mock" });
    const pending: ((time: number, frame?: unknown) => void)[] = [];
    const clock = {
      requestAnimationFrame: (cb: typeof pending[number]) => pending.push(cb) - 1,
      cancelAnimationFrame: vi.fn()
    };
    const seen: unknown[] = [];
    const first = renderer.startAnimationLoop((time, _, frame) => seen.push(frame ?? time), clock);
    first.setClock("manual");
    expect(clock.cancelAnimationFrame).toHaveBeenCalledWith(0);
    first.step(2);
    first.setClock(clock);
    pending[0](3);
    pending[1](4, "xr");
    const next = renderer.startAnimationLoop((time, owner) => { seen.push(time); owner.dispose(); }, clock);
    first.stop();
    first.stop();
    first.step(5);
    pending[2](6);
    pending[3](7);
    pending[3](8);
    expect(seen).toEqual([2, "xr", 7]);
    expect(next.running).toBe(false);
    expect(pending).toHaveLength(4);
  });

  it("preserves host state, rejects peers and permits sequential borrowing", async () => {
    const { canvas, gl } = borrowedCanvas();
    gl.enable(gl.RASTERIZER_DISCARD);
    gl.viewport(1, 2, 3, 4);
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    const renderer = await Renderer.create({ canvas, context: gl });
    expect(canvas.getContext).not.toHaveBeenCalled();
    await expect(Renderer.create({ canvas })).rejects.toMatchObject({ code: "WEBGL2_CANVAS_IN_USE" });
    expect(() => renderer.withExternalContext(ctx => {
      expect(ctx).toBe(gl);
      ctx.enable(ctx.RASTERIZER_DISCARD);
      ctx.bindTexture(ctx.TEXTURE_2D, null);
      throw new Error("foreign error");
    })).toThrow("foreign error");
    expect(gl.getParameter(gl.TEXTURE_BINDING_2D)).toBe(texture);
    expect(gl.isEnabled(gl.RASTERIZER_DISCARD)).toBe(false);
    gl.enable(gl.RASTERIZER_DISCARD);
    renderer.resetState();
    expect(gl.isEnabled(gl.RASTERIZER_DISCARD)).toBe(false);
    renderer.dispose();
    expect(gl.isEnabled(gl.RASTERIZER_DISCARD)).toBe(true);
    expect([...gl.getParameter(gl.VIEWPORT)]).toEqual([1, 2, 3, 4]);
    expect(gl.getParameter(gl.TEXTURE_BINDING_2D)).toBe(texture);
    const second = await Renderer.create({ canvas, context: gl });
    second.dispose();
  });

  it("rejects incompatible surfaces before acquisition and fences loss", async () => {
    const { canvas, gl, dispatch } = borrowedCanvas();
    await expect(Renderer.create({ context: gl })).rejects.toMatchObject({ code: "MISSING_CANVAS" });
    await expect(Renderer.create({ canvas, context: gl, backend: "webgpu" })).rejects.toMatchObject({ code: "CONTEXT_BACKEND_CONFLICT" });
    await expect(Renderer.create({ canvas, context: borrowedCanvas().gl })).rejects.toMatchObject({ code: "WEBGL2_CONTEXT_MISMATCH" });
    await expect(Renderer.create({ canvas, context: gl, antialias: true })).rejects.toMatchObject({ code: "WEBGL2_CONTEXT_ATTRIBUTES" });
    const device = WebGL2Device.create({ canvas, context: gl });
    expect(() => device.withExternalContext(() => dispatch("webglcontextlost"))).toThrow();
    expect(device.getDiagnostics().deviceCapabilities).toBeUndefined();
    device.dispose();
  });

  it("reuses uploaded textures, rolls back cancelled targets and closes prepared targets", async () => {
    const { canvas, gl } = fakeWebGLCanvas();
    const renderer = await Renderer.create({ canvas });
    const texture = new Texture({ width: 1, height: 1, data: new Uint8Array([0, 1, 2, 255]) });
    const target = { width: 2, height: 2 };
    const controller = new AbortController();
    const cancelled = renderer.prepareResources({ targets: [target, target], signal: controller.signal });
    controller.abort();
    await expect(cancelled).rejects.toMatchObject({ name: "AbortError" });
    expect(renderer.device.getDiagnostics().renderTargets).toBe(0);
    const upload = vi.fn(); Object.assign(gl, { texImage2D: upload });
    const prepared = await renderer.prepareResources({ textures: [texture, texture], targets: [target] });
    const count = upload.mock.calls.length;
    expect(count).toBeGreaterThan(0);
    await renderer.prepareResources({ textures: [texture] });
    expect(upload).toHaveBeenCalledTimes(count);
    prepared.dispose();
    prepared.dispose();
    expect(prepared.targets[0].disposed).toBe(true);
    expect(texture.disposed).toBe(false);
    texture.dispose();
    renderer.dispose();
    await expect(renderer.prepareResources({})).rejects.toMatchObject({ code: "DISPOSED_DEVICE" });
  });

  it("observes direct and multisample HDR targets through the actual render graph", () => {
    const { canvas, gl } = fakeWebGLCanvas();
    const device = WebGL2Device.create({ canvas, antialias: false });
    const graph = new RenderGraph();
    const descriptor = { width: 4, height: 4, format: "rgba16f" as const, label: "hdr" };
    expect(() => device.createRenderTarget({ ...descriptor, sampleCount: 0 })).toThrow();
    const target = device.createRenderTarget({ ...descriptor, sampleCount: 4 });
    graph.addPass({ name: "scene", reads: [], writes: [], execute: () => device.clear([0, 0, 0, 1]) });
    for (const destination of [null, target]) {
      device.setRenderTarget(destination);
      device.beginFrame(4, 4);
      graph.execute({ device, width: 4, height: 4 });
      device.setRenderTarget(null);
      device.endFrame();
      const report = device.getDiagnostics();
      const samples = destination ? 4 : 1;
      expect(report.passSurfaces).toMatchObject([{ pass: "scene", target: destination ? "hdr" : "canvas",
        backend: "webgl2", generation: device.generation, requestedSamples: samples, effectiveSamples: samples, resolvedSamples: 1 }]);
      expect(report.deviceCapabilities?.limits.MAX_TEXTURE_SIZE).toBe(gl.getParameter(gl.MAX_TEXTURE_SIZE));
    }
    device.dispose();
  });

  it("reports only negotiated WebGPU features and formats on a new device generation", async () => {
    const create = async (features: Set<string>) => {
      const native = { features, limits: { maxTextureDimension2D: 4096 }, createBuffer() {}, queue: { submit() {}, writeBuffer() {} } } as unknown as WebGPUDeviceLike;
      return WebGPUDevice.create({ adapter: { features, requestDevice: async () => native }, requiredFeatures: [...features] });
    };
    const first = await create(new Set(["rg11b10ufloat-renderable"]));
    const report = first.getDiagnostics().deviceCapabilities!;
    expect(report.formats.r11f_g11f_b10f.renderable).toBe(true);
    expect(report.enabledFeatures).toEqual(report.requestedFeatures);
    first.dispose();
    const replacement = await create(new Set());
    const updated = replacement.getDiagnostics().deviceCapabilities!;
    expect(updated.generation).not.toBe(report.generation);
    expect(updated.enabledFeatures).toEqual([]);
    expect(updated.formats.r11f_g11f_b10f.renderable).toBe(false);
    expect(updated.limits.maxTextureDimension2D).toBe(4096);
    replacement.dispose();
  });
});
