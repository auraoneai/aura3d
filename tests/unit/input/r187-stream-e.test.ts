import { describe, expect, it, vi } from "vitest";
import type { A3DXRSessionLike } from "../../../packages/input/src/WebXRSessionController";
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
