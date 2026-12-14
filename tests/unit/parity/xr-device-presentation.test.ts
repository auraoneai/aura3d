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
