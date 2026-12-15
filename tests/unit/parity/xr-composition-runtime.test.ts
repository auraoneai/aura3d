import { afterEach, expect, it, vi } from "vitest";
import type { A3DXRFrameLike } from "../../../packages/input/src/WebXRSessionController";
import { createAuraXRRuntime } from "../../../packages/engine/src/agent-api/xr/xrRuntime";

afterEach(() => { vi.unstubAllGlobals(); });

function setup(enabledFeatures = ["webgpu", "layers"]) {
  const space = {};
  const session = {
    enabledFeatures, requestReferenceSpace: async () => space, updateRenderState: vi.fn(),
    requestAnimationFrame: vi.fn((_callback: (time: number, frame: A3DXRFrameLike) => void) => 1),
    end: vi.fn(async () => undefined)
  };
  const requestSession = vi.fn(async () => session);
  const remove = vi.fn();
  const device = {
    setViewport: vi.fn(), resetViewport: vi.fn(), nativeGpuDevice: {}, xrColorFormat: "bgra8unorm",
    onDeviceLost: vi.fn((_callback: () => void) => remove),
    withXRView: vi.fn((_view: unknown, _w: number, _h: number, draw: () => void) => draw())
  };
  const create = vi.fn((options: object) => ({ options, destroy: vi.fn() }));
  const projection = { destroy: vi.fn() };
  const viewport = { x: 0, y: 0, width: 32, height: 32 };
  const getSubImage = vi.fn((layer: object) => ({
    viewport, colorTexture: layer, textureWidth: 32, textureHeight: 32
  }));
  let image = 0;
  const getViewSubImage = vi.fn(() => {
    const id = ++image;
    return {
      viewport, colorTexture: { width: 32, height: 32, createView: (descriptor: unknown) => descriptor },
      getViewDescriptor: () => ({ id })
    };
  });
  vi.stubGlobal("XRGPUBinding", class {
    getViewSubImage = getViewSubImage;
    createProjectionLayer() { return projection; }
    createQuadLayer = create;
    createCylinderLayer = create;
    createEquirectLayer = create;
    getSubImage = getSubImage;
  });
  const resumeLoop = vi.fn();
  const renderFrame = vi.fn();
  const runtime = createAuraXRRuntime({
    resumeLoop, renderFrame,
    key: {}, xr: { requestSession }, getGL: () => undefined, getDevice: () => device
  });
  return { runtime, session, space, renderFrame, getViewSubImage, resumeLoop, requestSession, device, create, projection, remove, getSubImage };
}

it("negotiates GPU presentation and returns to flat output when denied", async () => {
  const { runtime, requestSession, session } = setup([]);
  const result = await runtime.enter("immersive-vr", { presentation: "webgpu" });
  expect(requestSession).toHaveBeenCalledWith("immersive-vr", expect.objectContaining({
    optionalFeatures: expect.arrayContaining(["webgpu", "layers"])
  }));
  expect(result.presentation).toMatchObject({ active: "flat", fallbackReason: expect.stringContaining("did not grant") });
  expect(session.end).toHaveBeenCalledOnce();
  expect(session.updateRenderState).not.toHaveBeenCalled();
});

it("orders native composition images, replaces each layer on resize, and removes them on exit or loss", async () => {
  const { runtime, session, space, resumeLoop, device, create, projection, remove, getSubImage } = setup();
  expect((await runtime.enter("immersive-vr", { presentation: "webgpu", layers: true })).presentation?.active).toBe("webgpu");
  const layers = runtime.layers!;
  const transform = {};
  const images: unknown[] = [];
  const shapes = [
    { kind: "quad", width: 1, height: 2 },
    { kind: "cylinder", radius: 2, centralAngle: 1 },
    { kind: "equirect", radius: 0 }
  ] as const;
  const add = (index: number) => layers.set({
    ...shapes[index]!, id: String(index), order: -index, transform, pixelWidth: 16, pixelHeight: 32,
    draw: image => images.push(image.colorTexture)
  });
  for (let i = 0; i < shapes.length; i++) {
    expect(await add(i)).toBe("native");
    await layers.resize(String(i), 32, 32);
    expect(create.mock.results[i * 2]!.value.destroy).toHaveBeenCalledOnce();
    expect(create.mock.calls[i * 2 + 1]![0]).toMatchObject({ space, transform, viewPixelWidth: 32, viewPixelHeight: 32 });
    expect(layers.size).toBe(i + 1);
  }
  const native = [5, 3, 1].map(i => create.mock.results[i]!.value);
  expect(session.updateRenderState).toHaveBeenLastCalledWith({ layers: [projection, ...native] });
  const frame = {};
  session.requestAnimationFrame.mock.calls[0]![0](10, frame);
  expect(images).toEqual(native);
  expect(getSubImage).toHaveBeenCalledWith(native[0], frame, "none");
  for (let i = 0; i < shapes.length; i++) expect(await layers.remove(String(i))).toBe(true);
  expect(session.updateRenderState).toHaveBeenLastCalledWith({ layers: [projection] });
  await add(0);
  device.resetViewport.mockImplementation(() => { throw new Error("CONTEXT_LOST"); });
  device.onDeviceLost.mock.calls[0]![0]();
  await vi.waitFor(() => expect(runtime.isPresenting).toBe(false));
  expect(remove).toHaveBeenCalledOnce();
  expect(resumeLoop).toHaveBeenCalledOnce();
  expect(layers.size).toBe(0);
  expect(runtime.layers).toBeNull();
  expect(projection.destroy).toHaveBeenCalledOnce();
  for (const result of create.mock.results) expect(result.value.destroy).toHaveBeenCalledOnce();
  await expect(add(0)).rejects.toThrow("disposed");
});

it("switches to the scene fallback when the compositor rejects a replacement", async () => {
  const { runtime, session, create } = setup();
  await runtime.enter("immersive-vr", { presentation: "webgpu", layers: true });
  const layers = runtime.layers!;
  const fallback = { setVisible: vi.fn() };
  const quad = { kind: "quad", id: "q", width: 1, height: 1, pixelWidth: 8, pixelHeight: 8, draw: vi.fn(), fallback } as const;
  expect(await layers.set(quad)).toBe("native");
  session.updateRenderState.mockRejectedValueOnce(new Error("quota"));
  expect(await layers.set(quad)).toBe("scene");
  expect(fallback.setVisible).toHaveBeenLastCalledWith(true);
  expect(layers.size).toBe(1);
  for (const result of create.mock.results) expect(result.value.destroy).toHaveBeenCalledOnce();
  await runtime.exit();
  expect(fallback.setVisible).toHaveBeenLastCalledWith(false);
  expect(layers.size).toBe(0);
});

it.each([true, false])("releases the WebGL projection and framebuffer exactly once (accepted=%s)", async accepted => {
  const { session, requestSession } = setup(["layers"]);
  const projection = { destroy: vi.fn() };
  const framebuffer = {};
  const gl = {
    FRAMEBUFFER: 1, COLOR_ATTACHMENT0: 2, DEPTH_ATTACHMENT: 3, DEPTH_COMPONENT24: 4, TEXTURE_2D: 5,
    makeXRCompatible: vi.fn(), bindFramebuffer: vi.fn(), framebufferTexture2D: vi.fn(),
    createFramebuffer: () => framebuffer, deleteFramebuffer: vi.fn()
  };
  if (!accepted) session.updateRenderState.mockRejectedValueOnce(new Error("projection rejected"));
  const runtime = createAuraXRRuntime({
    key: {}, xr: { requestSession }, getGL: () => gl, renderFrame: vi.fn(),
    getDevice: () => ({ setViewport: vi.fn(), setExternalFramebuffer: vi.fn() }),
    bindingConstructor: class {
      createProjectionLayer() { return projection; }
      getViewSubImage(): never { throw new Error("no animation frame requested"); }
    }
  });
  const result = await runtime.enter("immersive-vr", { layers: true });
  expect(result.started).toBe(accepted);
  if (accepted) expect(projection.destroy).not.toHaveBeenCalled();
  await runtime.exit();
  expect(projection.destroy).toHaveBeenCalledOnce();
  expect(gl.deleteFramebuffer).toHaveBeenCalledOnce();
  expect(gl.deleteFramebuffer).toHaveBeenCalledWith(framebuffer);
});

it("acquires new eye images after tracking resumes and ignores stale animation callbacks", async () => {
  const { runtime, device, session, getViewSubImage, renderFrame } = setup();
  await runtime.enter("immersive-vr", { presentation: "webgpu" });
  const matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const views = (["left", "right"] as const).map(eye => ({ eye, projectionMatrix: matrix, transform: { matrix } }));
  const frame = { getViewerPose: () => ({ views }) };
  session.requestAnimationFrame.mock.calls[0]![0](1, frame);
  session.requestAnimationFrame.mock.calls[1]![0](2, { getViewerPose: () => null });
  expect(getViewSubImage).toHaveBeenCalledTimes(2);
  session.requestAnimationFrame.mock.calls[2]![0](3, frame);
  expect(runtime.currentView).toBeNull();
  await runtime.exit();
  session.requestAnimationFrame.mock.calls[3]![0](4, frame);
  expect(renderFrame).toHaveBeenCalledTimes(4);
  expect(device.withXRView.mock.calls.map(([target]) => target)).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }]);
});

it("unwinds an owned WebGPU session lost while installing its projection layer", async () => {
  const { runtime, device, session, projection } = setup();
  session.updateRenderState.mockImplementationOnce(async () => {
    Object.assign(device, { contextLost: true });
  });
  const result = await runtime.enter("immersive-vr", { presentation: "webgpu" });
  expect(result).toMatchObject({ started: false, reason: "render-path-unavailable", presentation: { active: "flat" } });
  expect(session.requestAnimationFrame).not.toHaveBeenCalled();
  expect(session.end).toHaveBeenCalledOnce();
  expect(projection.destroy).toHaveBeenCalledOnce();
  expect(runtime.isPresenting).toBe(false);
  expect(runtime.canPresent?.({ presentation: "webgpu" })).toBe(false);
});

it("discards a multiview projection lost during setup and refuses a dead stereo fallback", async () => {
  const { session, requestSession, projection } = setup(["layers"]);
  const gl = {
    isContextLost: () => false, getExtension: () => ({ framebufferTextureMultiviewOVR: vi.fn() }),
    makeXRCompatible: vi.fn(async () => undefined)
  };
  const device = {
    xrGLContext: gl, setViewport: vi.fn(), resetViewport: vi.fn(), setExternalFramebuffer: vi.fn(),
    withXRMultiview: () => false, contextLost: false
  };
  vi.stubGlobal("XRWebGLBinding", class { createProjectionLayer() { return projection; } });
  const runtime = createAuraXRRuntime({
    key: {}, xr: { requestSession }, getGL: () => gl, getDevice: () => device, renderFrame: vi.fn(),
    layerConstructor: class { framebuffer = {}; }
  });
  session.updateRenderState.mockImplementationOnce(async () => { device.contextLost = true; });
  const result = await runtime.enter("immersive-vr", { presentation: "webgl-multiview" });
  expect(result).toMatchObject({ started: false, reason: "render-path-unavailable" });
  expect(projection.destroy).toHaveBeenCalledOnce();
  expect(session.requestAnimationFrame).not.toHaveBeenCalled();
  expect(session.end).toHaveBeenCalledOnce();
  expect(runtime.canPresent?.({ presentation: "webgl-stereo" })).toBe(false);
  expect(await runtime.enter()).toMatchObject({ started: false, reason: "render-path-unavailable" });
  expect(requestSession).toHaveBeenCalledOnce();
});
