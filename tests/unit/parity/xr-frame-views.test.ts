import { expect, it, vi } from "vitest";
import type { A3DXRFrameLike, A3DXRViewLike } from "../../../packages/input/src/WebXRSessionController";
import { createAuraXRRuntime } from "../../../packages/engine/src/agent-api/xr/xrRuntime";
import { applyXRViewOverride } from "../../../packages/engine/src/agent-api/xr/xrViewOverride";

const translation = (x: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1];
const views = (["left", "right"] as const).map((eye, i) => ({
  eye, transform: { matrix: translation(i ? 0.03 : -0.03) },
  projectionMatrix: [1, 0, 0, 0, 0, 1, 0, 0, i ? 0.1 : -0.1, 0, -1, -1, 0, 0, -0.2, 0]
}));

function fixture() {
  const key = {};
  const session = {
    requestReferenceSpace: async () => ({}), updateRenderState: vi.fn(), end: vi.fn(),
    requestAnimationFrame: vi.fn((_callback: (time: number, frame: A3DXRFrameLike) => void) => 1)
  };
  const gl = {
    makeXRCompatible: async () => undefined,
    FRAMEBUFFER: 1, COLOR_ATTACHMENT0: 2, DEPTH_ATTACHMENT: 3, TEXTURE_2D: 4, DEPTH_COMPONENT24: 5,
    createFramebuffer: () => ({}), deleteFramebuffer: vi.fn(), bindFramebuffer: vi.fn(), framebufferTexture2D: vi.fn()
  };
  const device = { setExternalFramebuffer: vi.fn(), setViewport: vi.fn(), resetViewport: vi.fn() };
  const created = vi.fn();
  const renderFrame = vi.fn();
  class Layer {
    constructor(_session: unknown, _gl: unknown, options?: unknown) { created(options); }
    get fixedFoveation() { return 0.25; }
    set fixedFoveation(_ignored: number) {}
    framebuffer = {};
    framebufferWidth = 200;
    framebufferHeight = 100;
    getViewport(view: A3DXRViewLike) { return { x: view.eye === "left" ? 0 : 100, y: 0, width: 100, height: 100 }; }
  }
  class Binding {
    createProjectionLayer(init?: unknown) {
      created(init);
      return {
        get fixedFoveation() { return 0.25; }, set fixedFoveation(_ignored: number) {},
        textureWidth: 180, textureHeight: 90
      };
    }
    getViewSubImage() {
      return { textureWidth: 180, textureHeight: 90, colorTexture: {}, viewport: { x: 0, y: 0, width: 90, height: 90 } };
    }
  }
  const runtime = createAuraXRRuntime({
    key, xr: { requestSession: async () => session }, getGL: () => gl, getDevice: () => device,
    layerConstructor: Layer, bindingConstructor: Binding, renderFrame
  });
  const tick = (i: number) => session.requestAnimationFrame.mock.calls[i]![0](16 * i, { getViewerPose: () => ({ views }) });
  return { runtime, created, renderFrame, tick, session, key };
}

it.each([0.75, 1])("passes scale %s to both layer types and reports ignored foveation", async scale => {
  for (const layers of [false, true]) {
    const { runtime, created } = fixture();
    const result = await runtime.enter("immersive-vr", { layers, framebufferScaleFactor: scale, foveation: 0.5 });
    expect(created).toHaveBeenCalledWith(expect.objectContaining(layers ? { scaleFactor: scale } : { framebufferScaleFactor: scale }));
    expect(result.capabilities).toMatchObject({
      framebufferWidth: layers ? 180 : 200, framebufferHeight: layers ? 90 : 100, requestedFramebufferScaleFactor: scale,
      foveation: false, requestedFoveation: 0.5, effectiveFoveation: 0.25
    });
    expect(result.warnings).toContainEqual(expect.stringContaining("foveation mismatch"));
    await runtime.exit();
  }
});

it("uses the pose origin and asymmetric projection for one eye pair and restores the authored camera", async () => {
  const { runtime, key, tick, session, renderFrame } = fixture();
  const input = { source: {}, camera: { layerMask: 3, viewMatrix: translation(99) } };
  const draws: unknown[] = [];
  expect((await runtime.enter("immersive-vr", { eyeMasks: { left: 5, right: 6 } })).started).toBe(true);
  await runtime.setClipRange!(0.2, 40);
  expect(session.updateRenderState).toHaveBeenLastCalledWith({ depthNear: 0.2, depthFar: 40 });
  expect(() => runtime.setViewOptions!({ eyeMasks: { left: -1 } })).toThrow("unsigned");
  const off = runtime.on("pose", () => runtime.setViewOptions!({ origin: translation(2) }));
  renderFrame.mockImplementation(() => {
    const eye = runtime.currentView!;
    const { source, camera } = applyXRViewOverride(key, input);
    draws.push({ source, camera, pair: runtime.views?.map(view => view.eye), position: eye.eyePosition[0] });
    if (eye.eye === "left") runtime.setViewOptions!({ origin: translation(4) });
  });
  tick(0);
  off();
  tick(1);
  expect(draws).toHaveLength(4);
  draws.forEach((draw, i) => {
    const right = i % 2 === 1;
    expect(draw).toMatchObject({
      pair: ["left", "right"], position: (i < 2 ? 2 : 4) + (right ? 0.03 : -0.03),
      camera: { layerMask: right ? 2 : 1, projectionMatrix: views[i % 2]!.projectionMatrix },
      source: { xrViewport: { x: right ? 100 : 0, width: 100 }, xrViewId: expect.stringContaining(right ? "right" : "left") }
    });
  });
  expect(runtime.views).toEqual([]);
  expect(runtime.currentView).toBeNull();
  await runtime.exit();
  expect(applyXRViewOverride(key, input).camera).toBe(input.camera);
  expect(input.camera).toEqual({ layerMask: 3, viewMatrix: translation(99) });
});
