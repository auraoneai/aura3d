import { describe, expect, it, vi } from "vitest";
import { cloudDeck, cloudFrame } from "../../../packages/rendering/src/atmosphere/CloudLayer";
import { scatteringTable } from "../../../packages/rendering/src/atmosphere/ScatteringTable";
import { VolumetricFogPass, type VolumetricFogPassInput } from "../../../packages/rendering/src/atmosphere/VolumetricFogPass";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { registerPrd07Contributors } from "../../../packages/rendering/src/vfx/contributors";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { Texture } from "../../../packages/rendering/src/Texture";
import { FRAME_RESOURCES, frameContributors, type FrameContributorContext } from "../../../packages/rendering/src/contracts/frameGraph";
import { environmentProfile } from "../../../packages/engine/src/agent-api/world/environmentProfile";

const matrix = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const cloud = { coverage: 0.8, volume: {
  baseMeters: 12, thicknessMeters: 8, environment: environmentProfile({ wind: [2, 0, 1], seed: 8 })
} };
const medium: VolumetricFogPassInput = {
  fog: null, fogColor: [1, 1, 1], sunDirection: [0, 1, 0], sunColor: [1, 1, 1],
  ambientColor: [0.1, 0.2, 0.3], sceneDepth: null, depthLinearize: [0.1, 100, 0, 0],
  volumes: [{ shape: "box", center: [0, 0, 0], halfSize: [3, 4, 5], density: 0.1 }]
};

function fixture() {
  const device = new MockRenderDevice();
  device.beginFrame(32, 32);
  const pass = new VolumetricFogPass(device, {
    tileWidth: 4, tileHeight: 4, slices: 16, tilesX: 4, tilesY: 4, atlasWidth: 16, atlasHeight: 16,
    near: 0.5, far: 64, temporal: true, note: null
  });
  function update(index: number, overrides: Partial<FrameContributorContext> = {}, input = medium) {
    const ctx = { device, width: 32, height: 32, frameIndex: index, timeSeconds: index, viewId: "a",
      camera: { viewMatrix: matrix, projectionMatrix: matrix, viewProjectionMatrix: matrix,
        projection: "perspective", previousViewProjectionMatrix: null, position: [0, 0, 0] },
      ...overrides } as unknown as FrameContributorContext;
    return pass.update(input, ctx);
  }
  return { pass, device, update };
}

describe("WP21 cloud deck", () => {
  it("keeps the projected layer and omits zero-density or invalid volumes", () => {
    expect(cloudFrame(cloud)).toEqual(cloudFrame({ coverage: 0.8 }));
    for (const spec of [undefined, {}, { coverage: 1 }, { ...cloud, coverage: 0 },
      { ...cloud, volume: { ...cloud.volume, extinctionPerMeter: 0 } },
      { ...cloud, volume: { ...cloud.volume, thicknessMeters: NaN } }]) {
      expect(cloudDeck(spec, [0, 0, 0], 0)).toBeNull();
    }
  });

  it("allocates no clear-scene atlas and binds the authored profile through the contributor", () => {
    registerPrd07Contributors();
    const device = new MockRenderDevice();
    device.beginFrame(16, 16);
    const createTarget = vi.spyOn(device, "createRenderTarget");
    const flags = resolveQrFlags({ options: ["vfx", "vfx.sky", "vfx.fog", "vfx.volumetric", "core"] });
    const volume = frameContributors(flags).find(c => c.id === "prd07.volumetric")!;
    const depth = new Texture({ width: 16, height: 16, format: "rgba8", data: new Uint8Array(1024) });
    const blackboard = new Map<string, unknown>([[FRAME_RESOURCES.sceneDepthCopy, depth]]);
    function render(clouds: unknown) {
      const ctx = {
        device, width: 16, height: 16, frameIndex: 0, timeSeconds: 0, blackboard, flags,
        camera: { viewMatrix: matrix, projectionMatrix: matrix, viewProjectionMatrix: matrix, position: [0, 0, 0] },
        sceneDepth: { linearize: { near: 0.1, far: 64, orthographic: false } },
        source: { atmosphere: { sky: { model: "gradient", clouds } } }, tier: { volumetricFog: "froxel-medium" }
      } as unknown as FrameContributorContext;
      volume.passes!("after-opaque", ctx)[0]!.execute(ctx);
    }
    render({ coverage: 0.8 });
    expect(createTarget).not.toHaveBeenCalled();
    expect(blackboard.get("prd07.volumetric.diagnostics")).toMatchObject({ sliceBudget: 0 });
    render(cloud);
    expect(createTarget).toHaveBeenCalledTimes(2);
    expect(device.drawCommands[0]!.uniforms!.get("u_sunDirection")).toEqual(cloud.volume.environment.sunDirection);
    expect(blackboard.get("prd07.volumetric.diagnostics")).toMatchObject({ sliceBudget: 64, cloudDeck: true });
    device.endFrame();
    device.dispose();
    depth.dispose();
  });

  it("uses seeded camera-relative coordinates, shared m/s wind and deterministic time", () => {
    const initial = cloudDeck(cloud, [10000, 5, 10000], 0)!;
    expect(initial.bounds).toEqual([7, 8, 0.15, 0.8]);
    expect(initial.drift).toEqual(cloudDeck(cloud, [10004, 5, 10002], 2)!.drift);
    expect(initial.drift).not.toEqual(cloudDeck(cloud, [10000, 5, 10000], 2)!.drift);
    expect(cloudDeck(cloud, [10000, 5, 10000], 0)).toEqual(initial);
    expect(cloudDeck({ ...cloud, speed: 0 }, [10000, 5, 10000], 200)).toEqual(initial);
  });

  it("interpolates Beer transmission within 3% through optical depth 4 and bounds the second bounce", () => {
    const lut = scatteringTable();
    for (let i = 0; i <= 400; i++) {
      const tau = i / 100;
      const key = Math.sqrt(tau / 16) * 31;
      const a = Math.floor(key) * 4;
      const t = lut[a]! + (lut[a + 4]! - lut[a]!) * (key % 1);
      expect(Math.abs(t / Math.exp(-tau) - 1)).toBeLessThan(0.03);
      expect(lut[a + 1]!).toBeGreaterThanOrEqual(0);
      expect(lut[a + 1]!).toBeLessThan(1 / (4 * Math.PI));
    }
  });

  it("fills every slice before staggering, ping-pongs history and refreshes after discontinuities", () => {
    const { pass, update, device } = fixture();
    expect(update(0)).toMatchObject({ historyValid: false, sliceBudget: 16 });
    const first = pass.debugTargets.integrate;
    expect(update(1)).toMatchObject({ historyValid: true, sliceBudget: 2 });
    expect(pass.debugTargets.integrate).not.toBe(first);
    const u = device.drawCommands.at(-1)!.uniforms!;
    expect(u.get("u_history")).toMatchObject({ texture: first!.colorTexture });
    expect(u.get("u_historyWeight")).toBe(0.75);
    expect(u.get("u_reproject")).toEqual(matrix);
    expect(update(2, { cameraCut: true })).toMatchObject({ historyValid: false, sliceBudget: 16 });
    expect(update(3, { timeSeconds: 0 }).historyValid).toBe(false);
    expect(update(4, { width: 64 }).historyValid).toBe(false);
    expect(update(5, { width: 64, viewId: "b" }).historyValid).toBe(false);
    pass.dispose();
    expect(first!.disposed).toBe(true);
    expect(update(6, { width: 64, viewId: "b" }).historyValid).toBe(false);
    pass.dispose();
    device.endFrame();
    device.dispose();
  });

  it("reprojects a moving view with fresh density and discards a camera jump without TAA", () => {
    const { pass, update, device } = fixture();
    const camera = (x: number) => {
      const viewMatrix = matrix.slice();
      viewMatrix[12] = -x;
      return { viewMatrix, projectionMatrix: matrix, viewProjectionMatrix: viewMatrix,
        projection: "perspective" as const, previousViewProjectionMatrix: null,
        position: [x, 0, 0] as const, near: 0.1, far: 64 };
    };
    update(0);
    expect(update(1, { camera: camera(1) })).toMatchObject({ historyValid: true, sliceBudget: 16 });
    const transform = device.drawCommands.at(-1)!.uniforms!.get("u_reproject") as Float32Array;
    expect(transform[12]).toBe(1);
    expect(update(2, { camera: camera(12) })).toMatchObject({ historyValid: false, sliceBudget: 16 });
    expect(device.drawCommands.at(-2)!.uniforms!.get("u_jitter")).toBe(0.5);
    pass.dispose();
    device.endFrame();
    device.dispose();
  });

  it("binds cloud bounds and lighting tables and updates animated slices every frame", () => {
    const { pass, update, device } = fixture();
    const clouds = cloudDeck(cloud, [0, 1, 0], 0);
    update(0, {}, { ...medium, clouds });
    const u = device.drawCommands[0]!.uniforms!;
    expect(u.get("u_cloud")).toEqual([11, 8, 0.15, 0.8]);
    expect(u.get("u_scattering")).toEqual(scatteringTable());
    expect(update(1, {}, { ...medium, clouds })).toMatchObject({ historyValid: true, sliceBudget: 16 });
    pass.dispose();
    device.endFrame();
    device.dispose();
  });
});
