import { expect, it, vi } from "vitest";
import { submitXREye } from "../../../packages/engine/src/agent-api/xr/xrLightFrame";
import { createAuraXRRuntime } from "../../../packages/engine/src/agent-api/xr/xrRuntime";
import { withXRLighting } from "../../../packages/rendering/src/webgl2/XRLighting";
import { evaluateSH9Irradiance } from "../../../packages/rendering/src/contracts/environment";
import type { RenderSource } from "../../../packages/rendering/src/contracts/renderSource";
import type { A3DXRFrameLike } from "../../../packages/input/src/WebXRSessionController";

const matrix = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
const fixture = () => {
  const textureRegistry = {
    prepareStreamedTexture: vi.fn(), unprepareStreamedTexture: vi.fn(), getFallbackCubeTextureHandle: vi.fn(() => ({}))
  };
  const host = { textureRegistry } as unknown as Parameters<typeof withXRLighting>[0];
  return { host, textureRegistry };
};

it("submits both tracked eyes with the current linear probe and returns the original source on loss and exit", async () => {
  const { host, textureRegistry } = fixture();
  const canvas = {};
  const authored: RenderSource = { environmentLighting: { color: [1,1,1], intensity: 0.3 } };
  const device = { setExternalFramebuffer() {}, setViewport() {}, withXRLighting: withXRLighting.bind(null, host) };
  let tick!: (time: number, frame: A3DXRFrameLike) => void;
  const session = {
    requestReferenceSpace: async () => ({}), updateRenderState() {}, end: async () => {},
    requestLightProbe: async () => ({}), requestAnimationFrame(callback: typeof tick) { tick = callback; return 1; }
  };
  let probe = 1;
  let draws = 0;
  const runtime = createAuraXRRuntime({
    key: canvas, getDevice: () => device, getGL: () => ({}), xr: { requestSession: async () => session },
    layerConstructor: class { framebuffer = {}; framebufferWidth = 64; framebufferHeight = 64; },
    bindingConstructor: class {
      createProjectionLayer(): never { throw Error(); }
      getViewSubImage(): never { throw Error(); }
      getReflectionCubeMap() { return { probe }; }
    },
    renderFrame() {
      submitXREye(canvas, device, authored, source => {
        draws++;
        if (!probe) { expect(source).toBe(authored); return; }
        expect(Array.from(source.collectedLights!)[0]).toMatchObject({ direction: [0,-1,0], color: [1,0.5,0], intensity: probe * 2 });
        const env = source.environmentLighting || undefined;
        const cube = env!.environmentCubeMapTexture!.texture;
        expect(textureRegistry.prepareStreamedTexture).toHaveBeenLastCalledWith(cube, { probe });
        const sh = env!.environmentProbe!.sh9;
        expect(evaluateSH9Irradiance(sh, [0,1,0])[0]).toBeCloseTo(probe * (0.886227 + 1.023328 * 0.25));
        expect(evaluateSH9Irradiance(sh, [1,0,0])[0]).toBeCloseTo(probe * (0.886227 - 1.023328 * 0.25));
      });
    }
  });
  const views = (["left", "right"] as const).map(eye => ({ eye, projectionMatrix: matrix, transform: { matrix } }));
  const frame = {
    getViewerPose: () => ({ views }),
    getLightEstimate: () => probe ? {
      primaryLightDirection: [0,2,0], primaryLightIntensity: [probe * 2,probe,0],
      sphericalHarmonicsCoefficients: [probe,0,0,probe/4,0,0,0,0,0,-probe/4,...Array(17).fill(0)]
    } : null
  };
  expect((await runtime.enter("immersive-ar", { lightEstimation: true })).started).toBe(true);
  try {
    tick(10, frame);
    probe = 2;
    tick(20, frame);
    tick(30, { ...frame, getViewerPose: () => null });
    expect(runtime.lastSample?.light).toBeNull();
    probe = 0;
    tick(40, frame);
    expect(draws).toBe(6);
    expect(textureRegistry.unprepareStreamedTexture).toHaveBeenCalledTimes(4);
    for (const [cube] of textureRegistry.unprepareStreamedTexture.mock.calls) expect(cube.disposed).toBe(true);
  } finally { await runtime.exit(); }
  expect(submitXREye(canvas, device, authored, source => source)).toBe(authored);
});

it("retains diffuse SH if reflections are denied and releases the binding even when submission fails", () => {
  const { host, textureRegistry } = fixture();
  expect(() => withXRLighting(host, {}, { direction: null, intensity: null, sphericalHarmonics: Array(27).fill(1) }, source => {
    expect(source.environmentLighting).toMatchObject({ environmentMapSpecularIntensity: 0, environmentMapIntensity: 1 });
    throw Error("lost");
  })).toThrow("lost");
  expect(textureRegistry.unprepareStreamedTexture).toHaveBeenCalledOnce();
});
