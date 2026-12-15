import { afterEach, expect, it, vi } from "vitest";
import { openXRDevicePresentation } from "../../../packages/engine/src/agent-api/xr/XRDevicePresentation";

afterEach(() => { vi.unstubAllGlobals(); });
const viewport = { x: 0, y: 2, width: 20, height: 15 };
const matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const eyes = [
  { eye: "left", projectionMatrix: matrix, transform: { matrix } },
  { eye: "right", projectionMatrix: matrix, transform: { matrix: [...matrix.slice(0, 12), 0.1, 0, 0, 1] } }
] as const;

it("leases fresh GPU subimages by descriptor, releases on draw errors and honors denial", async () => {
  const layer = { destroy: vi.fn() };
  const createView = vi.fn((descriptor: unknown) => descriptor);
  const updateRenderState = vi.fn();
  let count = 0;
  vi.stubGlobal("XRGPUBinding", class {
    createProjectionLayer() { return layer; }
    getViewSubImage() {
      const id = count++;
      return { viewport, colorTexture: { createView, width: 20, height: 20 }, getViewDescriptor: () => ({ id }) };
    }
  });
  let active: unknown;
  const device = {
    nativeGpuDevice: {}, xrColorFormat: "bgra8unorm", setViewport: vi.fn(), resetViewport: vi.fn(),
    withXRView(view: unknown, _w: number, _h: number, draw: () => void) {
      active = view;
      try { draw(); } finally { active = undefined; }
    }
  };
  expect(await openXRDevicePresentation(device, { enabledFeatures: [], updateRenderState }, "webgpu", {})).toBeNull();
  expect(updateRenderState).not.toHaveBeenCalled();
  const driver = await openXRDevicePresentation(device, { enabledFeatures: ["webgpu"], updateRenderState }, "webgpu", {});
  expect(updateRenderState).toHaveBeenCalledWith({ layers: [layer] });
  const seen: unknown[] = [];
  for (let i = 0; i < 2; i++) expect(driver!.draw(eyes, () => seen.push(active))).toBe(2);
  expect(seen).toEqual([{ id: 0 }, { id: 1 }, { id: 2 }, { id: 3 }]);
  expect(device.setViewport).toHaveBeenCalledWith(0, 3, 20, 15, { persistent: true });
  expect(() => driver!.draw(eyes, () => { throw new Error("lost"); })).toThrow("lost");
  expect(active).toBeUndefined();
  expect(device.resetViewport).toHaveBeenCalledTimes(5);
  driver!.dispose();
  driver!.dispose();
  expect(driver!.draw(eyes, vi.fn())).toBe(0);
  expect(layer.destroy).toHaveBeenCalledTimes(1);
});

it("attaches both array slices for a compatible pair and replays incompatible draws per eye", async () => {
  const ext = { framebufferTextureMultiviewOVR: vi.fn() };
  const gl = {
    getExtension: () => ext, isContextLost: () => false, createFramebuffer: () => ({}), deleteFramebuffer: vi.fn(),
    framebufferTextureLayer: vi.fn(), checkFramebufferStatus: () => 1, FRAMEBUFFER_COMPLETE: 1
  } as unknown as WebGL2RenderingContext;
  const colorTexture = {}, depthStencilTexture = {};
  vi.stubGlobal("XRWebGLBinding", class {
    createProjectionLayer() { return {}; }
    getViewSubImage(_layer: unknown, view: typeof eyes[number]) {
      return { viewport, colorTexture, depthStencilTexture, textureWidth: 20, textureHeight: 20, imageIndex: eyes.indexOf(view) };
    }
  });
  let eligible = true;
  const device = {
    xrGLContext: gl, setViewport: vi.fn(), resetViewport: vi.fn(), setExternalFramebuffer: vi.fn(),
    withXRMultiview(transform: readonly number[], draw: () => void) {
      expect(transform[12]).toBeCloseTo(-0.1);
      if (eligible) draw();
      return eligible;
    }
  };
  const driver = await openXRDevicePresentation(device, { enabledFeatures: ["layers"], updateRenderState: vi.fn() }, "webgl-multiview", {});
  const render = vi.fn();
  expect(driver!.draw(eyes, render)).toBe(2);
  expect(render).toHaveBeenCalledTimes(1);
  expect(ext.framebufferTextureMultiviewOVR).toHaveBeenCalledTimes(2);
  eligible = false;
  expect(driver!.draw(eyes, render)).toBe(2);
  expect(render).toHaveBeenCalledTimes(3);
  expect(gl.framebufferTextureLayer).toHaveBeenCalledTimes(4);
  expect(gl.deleteFramebuffer).toHaveBeenCalledTimes(2);
  expect(device.setExternalFramebuffer).toHaveBeenLastCalledWith(null, 0, 0);
});

it("respects reversed array slices and rejects a broken second subimage before either draw", async () => {
  const createView = vi.fn((descriptor: unknown) => descriptor);
  const texture = { createView, width: 20, height: 20, depthOrArrayLayers: 2, format: "rgba8unorm" };
  const descriptors = [{ baseArrayLayer: 1, arrayLayerCount: 1 }, { baseArrayLayer: 0, arrayLayerCount: 1 }];
  const right = { ...viewport };
  vi.stubGlobal("XRGPUBinding", class {
    createProjectionLayer() { return {}; }
    getViewSubImage(_layer: object, view: typeof eyes[number]) {
      const i = eyes.indexOf(view);
      return { viewport: i ? right : viewport, colorTexture: texture, getViewDescriptor: () => descriptors[i] };
    }
  });
  const device = {
    nativeGpuDevice: {}, xrColorFormat: texture.format, setViewport: vi.fn(), resetViewport: vi.fn(),
    withXRView: vi.fn((_view: unknown, _w: number, _h: number, draw: () => void) => draw())
  };
  const driver = await openXRDevicePresentation(device, { enabledFeatures: ["webgpu"], updateRenderState: vi.fn() }, "webgpu", {});
  const render = vi.fn();
  expect(driver!.draw(eyes, render)).toBe(2);
  expect(device.withXRView.mock.calls.map(([view]) => view)).toEqual(descriptors);
  right.y = 6;
  expect(() => driver!.draw(eyes, render)).toThrow("viewport");
  right.y = 2;
  descriptors[1]!.baseArrayLayer = 2;
  expect(() => driver!.draw(eyes, render)).toThrow("array slice");
  expect(render).toHaveBeenCalledTimes(2);
  descriptors[1]!.baseArrayLayer = 0;
  expect(driver!.draw(eyes, () => { Object.assign(device, { contextLost: true }); })).toBe(1);
  createView.mockClear();
  expect(driver!.draw(eyes, render)).toBe(0);
  expect(createView).not.toHaveBeenCalled();
  driver!.dispose();
});

it("preflights WebGL stereo targets before touching the first eye and stops replay on loss", async () => {
  let lost = false;
  const gl = {
    getExtension: () => ({ framebufferTextureMultiviewOVR: vi.fn() }), isContextLost: () => lost,
    createFramebuffer: vi.fn(() => ({})), deleteFramebuffer: vi.fn(), framebufferTextureLayer: vi.fn(),
    checkFramebufferStatus: () => 1, FRAMEBUFFER_COMPLETE: 1
  };
  const left = { viewport, textureWidth: 20, textureHeight: 20, colorTexture: {}, depthStencilTexture: {}, imageIndex: 0 };
  const right = { ...left, viewport: { ...viewport }, imageIndex: 1, depthStencilTexture: undefined as object | undefined };
  vi.stubGlobal("XRWebGLBinding", class {
    createProjectionLayer() { return {}; }
    getViewSubImage(_layer: object, view: typeof eyes[number]) { return view.eye === "left" ? left : right; }
  });
  const device = {
    xrGLContext: gl as unknown as WebGL2RenderingContext, setViewport: vi.fn(), resetViewport: vi.fn(),
    setExternalFramebuffer: vi.fn(), withXRMultiview: () => false
  };
  const driver = (await openXRDevicePresentation(device, { enabledFeatures: ["layers"], updateRenderState: vi.fn() }, "webgl-multiview", {}))!;
  const render = vi.fn(() => { lost = true; });
  const prepare = vi.fn();
  expect(() => driver.draw(eyes, render, {}, prepare)).toThrow("depth array");
  right.depthStencilTexture = left.depthStencilTexture;
  right.viewport.y = 6;
  expect(() => driver.draw(eyes, render, {}, prepare)).toThrow("viewport");
  right.viewport.y = 2;
  right.imageIndex = -1;
  expect(() => driver.draw(eyes, render, {}, prepare)).toThrow("array slice");
  expect(prepare).not.toHaveBeenCalled();
  expect(gl.createFramebuffer).not.toHaveBeenCalled();
  expect(render).not.toHaveBeenCalled();
  right.imageIndex = 1;
  expect(driver.draw(eyes, render, { eyeMasks: { left: 1, right: 2 } }, prepare)).toBe(1);
  expect(render).toHaveBeenCalledExactlyOnceWith(eyes[0], viewport);
  expect(gl.framebufferTextureLayer).toHaveBeenCalledTimes(2);
  expect(gl.deleteFramebuffer).toHaveBeenCalledOnce();
  expect(device.setExternalFramebuffer).toHaveBeenLastCalledWith(null, 0, 0);
  driver.dispose();
});
