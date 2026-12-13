import { describe, expect, it, vi } from "vitest";
import type { A3DXRFrameLike, A3DXRSessionLike } from "../../../packages/input/src/WebXRSessionController";
import { createAuraXRRuntime } from "../../../packages/engine/src/agent-api/xr/xrRuntime";

describe("R187-772/773 XR session options (injected)", () => {
  it.each([false, true])("reports native options and actual layer state (projection=%s)", async (layers) => {
    const requestReferenceSpace = vi.fn(async (type: string) => {
      if (type === "local-floor") throw new Error("No floor reference");
      return {};
    });
    const session: A3DXRSessionLike = {
      enabledFeatures: ["local", "layers"],
      requestReferenceSpace, updateRenderState: vi.fn(), requestAnimationFrame: () => 1, end: vi.fn(async () => undefined)
    };
    const requestSession = vi.fn(async () => session);
    const readBaseInit = vi.fn();
    const readProjectionInit = vi.fn();
    class Base {
      readonly framebufferWidth = 75;
      readonly framebufferHeight = 60;
      get fixedFoveation() { return 0.25; }
      set fixedFoveation(_value: number) { /* Ignores writes. */ }
      constructor(_session: A3DXRSessionLike, _gl: unknown, init: unknown) { readBaseInit(init); }
    }
    class Binding {
      createProjectionLayer(init: unknown) {
        readProjectionInit(init);
        return { textureWidth: 100, textureHeight: 80, fixedFoveation: 0.25 };
      }
      getViewSubImage(): never { throw new Error("No frame requested"); }
    }
    const gl = {
      makeXRCompatible: async () => undefined,
      FRAMEBUFFER: 1, COLOR_ATTACHMENT0: 2, DEPTH_ATTACHMENT: 3, TEXTURE_2D: 4, DEPTH_COMPONENT24: 5,
      createFramebuffer: () => ({}), deleteFramebuffer: vi.fn(), bindFramebuffer: vi.fn(), framebufferTexture2D: vi.fn()
    };
    const runtime = createAuraXRRuntime({
      key: {}, xr: { isSessionSupported: async () => true, requestSession }, getGL: () => gl,
      layerConstructor: Base, bindingConstructor: Binding, renderFrame: vi.fn(),
      getDevice: () => ({ setExternalFramebuffer: vi.fn(), setViewport: vi.fn() })
    });
    const first = await runtime.enter("immersive-vr", { requiredFeatures: ["hand-tracking"], optionalFeatures: ["anchors"], layers,
      framebufferScaleFactor: 0.75, foveation: 0.5 });
    expect(first).toMatchObject({
      started: true, enabledFeatures: ["local", "layers"], referenceSpace: "local",
      presentation: layers ? { width: 100, height: 80, foveation: 0.5 } : { width: 75, height: 60, foveation: 0.25 },
      capabilities: { layers, foveation: layers }
    });
    expect(requestSession).toHaveBeenCalledWith("immersive-vr", {
      requiredFeatures: ["hand-tracking"], optionalFeatures: layers ? ["anchors", "layers", "local-floor"] : ["anchors", "local-floor"]
    });
    expect(requestReferenceSpace.mock.calls).toEqual([["local-floor"], ["local"]]);
    if (!layers) expect(first.warnings).toContain("XR fixed foveation requested 0.5, but the layer reports 0.25.");
    await runtime.exit();
    expect((await runtime.enter("immersive-vr", { layers, framebufferScaleFactor: 1, referenceSpace: "local" })).started).toBe(true);
    if (layers) {
      expect(readProjectionInit.mock.calls.map(([init]) => init.scaleFactor)).toEqual([0.75, 1]);
      expect(readBaseInit).not.toHaveBeenCalled();
    } else {
      expect(readBaseInit.mock.calls.map(([init]) => init.framebufferScaleFactor)).toEqual([0.75, 1]);
      expect(readProjectionInit).not.toHaveBeenCalled();
    }
    await runtime.exit();
  });
});

it("R187-770 installs, draws, resizes and releases ordered composition layers", async () => {
  let frame: ((time: number, frame: A3DXRFrameLike) => void) | undefined;
  const updateRenderState = vi.fn();
  const session: A3DXRSessionLike = {
    requestReferenceSpace: async () => ({}), updateRenderState, end: async () => undefined,
    requestAnimationFrame: (callback) => { frame = callback; return 1; }
  };
  const projection = { textureWidth: 16, textureHeight: 16 };
  const image = { colorTexture: {}, textureWidth: 16, textureHeight: 16, viewport: { x: 0, y: 0, width: 16, height: 16 } };
  const native: { destroy: ReturnType<typeof vi.fn> }[] = [];
  const allocate = vi.fn((_init: object) => {
    const layer = { destroy: vi.fn() };
    native.push(layer);
    return layer;
  });
  class Binding {
    createProjectionLayer() { return projection; }
    getViewSubImage() { return image; }
    createQuadLayer = allocate;
    createCylinderLayer = allocate;
    createEquirectLayer = allocate;
    getSubImage(layer: object) { return { ...image, colorTexture: layer }; }
  }
  const gl = {
    makeXRCompatible: async () => undefined, viewport: vi.fn(),
    FRAMEBUFFER: 1, COLOR_ATTACHMENT0: 2, DEPTH_ATTACHMENT: 3, TEXTURE_2D: 4, DEPTH_COMPONENT24: 5,
    createFramebuffer: () => ({}), deleteFramebuffer: vi.fn(), bindFramebuffer: vi.fn(), framebufferTexture2D: vi.fn()
  };
  const runtime = createAuraXRRuntime({
    key: {}, getGL: () => gl, bindingConstructor: Binding, renderFrame: vi.fn(),
    getDevice: () => ({ setExternalFramebuffer: vi.fn(), setViewport: vi.fn() })
  });
  expect((await runtime.attach!(session, "immersive-vr", { ownership: "owned", layers: true, referenceSpace: "local" })).started).toBe(true);
  const order: string[] = [];
  const common = { pixelWidth: 16, pixelHeight: 16 };
  const quad = { ...common, kind: "quad", id: "quad", width: 1, height: 2, draw: () => order.push("quad") } as const;
  const cylinder = { ...common, kind: "cylinder", id: "cyl", centralAngle: 1, aspectRatio: 2, radius: 3, draw: () => order.push("cyl") } as const;
  const equirect = { ...common, kind: "equirect", id: "eq", radius: 0, centralHorizontalAngle: 3, upperVerticalAngle: 1, lowerVerticalAngle: -1, draw: () => order.push("eq") } as const;
  await runtime.layers!.set([cylinder, quad, equirect]);
  expect(updateRenderState).toHaveBeenLastCalledWith({ layers: [projection, ...native] });
  const matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  frame!(10, { getViewerPose: () => ({ views: [{ eye: "none", projectionMatrix: matrix, transform: { inverse: { matrix }, position: { x: 0, y: 0, z: 0 } } }] }) });
  expect(order).toEqual(["cyl", "quad", "eq"]);
  for (const layer of native) expect(gl.framebufferTexture2D).toHaveBeenCalledWith(1, 2, 4, layer, 0);
  await runtime.layers!.set([{ ...quad, pixelWidth: 32 }]);
  expect(allocate).toHaveBeenLastCalledWith(expect.objectContaining({ viewPixelWidth: 32, width: 1, height: 2 }));
  expect(updateRenderState).toHaveBeenLastCalledWith({ layers: [projection, native[3]] });
  for (const layer of native.slice(0, 3)) expect(layer.destroy).toHaveBeenCalledTimes(1);
  await runtime.exit();
  expect(native[3]!.destroy).toHaveBeenCalledTimes(1);
  await expect(runtime.layers!.set([quad])).rejects.toThrow("active session");
});
