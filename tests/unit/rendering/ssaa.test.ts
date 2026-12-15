import { describe, expect, it, vi } from "vitest";
import { identityMat4 } from "@aura3d/scene";
import { prepareSsaa, ssaaOffsets, SupersamplingPass } from "../../../packages/rendering/src/renderer/Supersampling";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { resolvePostAntiAlias } from "../../../packages/rendering/src/post/PostAntiAlias";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts/quality";

describe("frozen-time SSAA", () => {
  it("resolves to one hardware sample, even on MSAA tiers", () => {
    expect(resolvePostAntiAlias({ authored: "ssaa", tier: "high", settings: QUALITY_TIERS.high,
      renderPixels: 1024, velocity: { moving: 1, movingWithHistory: 0 } })).toEqual({ mode: "ssaa", sampleCount: 1 });
    for (const level of [-1, 1.5, 6, NaN, Infinity]) expect(() => ssaaOffsets(level)).toThrow(RangeError);
  });

  it.each([0, 1, 2, 3, 4, 5])("level %i uses balanced deterministic samples", level => {
    const offsets = ssaaOffsets(level);
    expect(offsets).toEqual(ssaaOffsets(level));
    expect(offsets.length).toBe(2 ** level);
    for (const axis of [0, 1] as const) {
      const coordinates = offsets.map(point => point[axis]);
      expect(new Set(coordinates).size).toBe(offsets.length);
      expect(coordinates.every(x => Math.abs(x) < .5)).toBe(true);
      expect(coordinates.reduce((a, b) => a + b)).toBe(0);
    }
  });

  it("preserves flat-field energy and reduces edge error using the submitted running weights", () => {
    const device = new MockRenderDevice();
    const pass = new SupersamplingPass(device);
    device.beginFrame(1, 1);
    const scene = device.createRenderTarget({ width: 1, height: 1, format: "rgba16f" });
    device.setRenderTarget(scene);
    const frame = prepareSsaa(5, [], identityMat4());
    let flat = 0, edge = 0, sample = 0;
    const draw = device.draw.bind(device);
    vi.spyOn(device, "draw").mockImplementation(command => {
      draw(command);
      if (device.getRenderTarget() === scene) return;
      const weight = Number(command.uniforms?.get("u_weight"));
      flat = Math.fround(flat * (1 - weight) + 1.7 * weight);
      edge = Math.fround(edge * (1 - weight) + sample * weight);
    });
    const raster = vi.fn(() => { sample = -frame.viewProjection[12]! / 2 < -.15 ? 1 : 0; });
    pass.execute(frame, scene, () => device.clear([0, 0, 0, 0]), () => {}, raster);
    expect(raster).toHaveBeenCalledTimes(32);
    expect(Math.abs(flat - 1.7)).toBeLessThan(1 / 255);
    expect(Math.abs(edge - .35)).toBeLessThan(Math.abs(0 - .35));
    expect(device.getRenderTarget()).toBe(scene);
    expect([...frame.viewProjection]).toEqual([...identityMat4()]);
    device.endFrame();
    pass.dispose();
    scene.dispose();
    device.dispose();
  });

  it("restores matrices and the target on a failed replay and frees the temporary targets", () => {
    const device = new MockRenderDevice();
    const pass = new SupersamplingPass(device);
    device.beginFrame(4, 4);
    const scene = device.createRenderTarget({ width: 4, height: 4, format: "rgba16f" });
    device.setRenderTarget(scene);
    const targets = vi.spyOn(device, "createRenderTarget");
    const frame = prepareSsaa(2, [], identityMat4());
    expect(() => pass.execute(frame, scene, () => {}, () => {}, () => {
      throw new Error("aborted draw");
    })).toThrow("aborted draw");
    expect(device.getRenderTarget()).toBe(scene);
    expect([...frame.viewProjection]).toEqual([...identityMat4()]);
    device.endFrame();
    pass.dispose();
    expect(targets.mock.results.map(result => result.value.disposed)).toEqual([true, true]);
    scene.dispose();
    device.dispose();
  });

  it.each(["render", "renderAsync"] as const)("replays a single prepared frame through %s", async method => {
    const renderer = await Renderer.create({ backend: "mock", width: 8, height: 8 });
    const geometry = Geometry.triangle();
    const vp = identityMat4();
    const onBeforeRender = vi.fn(), onAfterRender = vi.fn();
    const collect = vi.fn(() => [{ geometry, modelViewProjectionMatrix: vp, onBeforeRender, onAfterRender }]);
    const source = { renderItems: { [Symbol.iterator]() { return collect()[Symbol.iterator](); } },
      cameraPolicy: "identity" as const, postprocess: { ssaa: { sampleLevel: 2 }, toneMapping: { operator: "linear" as const } } };
    const samples: string[] = [];
    const draw = renderer.device.draw.bind(renderer.device);
    vi.spyOn(renderer.device, "draw").mockImplementation(command => {
      if (command.label !== "ssaa.mean") samples.push(String(command.uniforms?.get("u_modelViewProjection")));
      draw(command);
    });
    try {
      await renderer[method](source);
      expect(collect).toHaveBeenCalledTimes(1);
      expect(onBeforeRender).toHaveBeenCalledTimes(1);
      expect(onAfterRender).toHaveBeenCalledTimes(1);

      expect(samples).toHaveLength(4);
      expect(new Set(samples).size).toBe(4);
      expect([...vp]).toEqual([...identityMat4()]);
    } finally {
      renderer.dispose();
      geometry.dispose();
    }
  });
});
