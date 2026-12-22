import { describe, expect, it } from "vitest";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts/quality";
import { resolvePostAntiAlias, webgpuTaaEligible } from "../../../packages/rendering/src/post/PostAntiAlias";
import { translatePostFragmentToWgsl } from "../../../packages/rendering/src/post/PostGlslToWgsl";
import { reproject, upscale } from "../../../packages/engine/src/agent-api/post/reconstruction";

describe("AA selection and temporal chain passes", () => {
  it("keeps the tier default while allowing an exact FXAA comparison", () => {
    const input = { settings: QUALITY_TIERS.high, tier: "high", authored: "fxaa", renderPixels: 640 * 360,
      velocity: { moving: 0, movingWithHistory: 0 } } as const;
    expect(resolvePostAntiAlias(input)).toEqual({ mode: "msaa", sampleCount: 4, reason: "FXAA_OVERRIDDEN_BY_MSAA" });
    expect(resolvePostAntiAlias({ ...input, exact: true })).toEqual({ mode: "fxaa", sampleCount: 1 });
    expect(resolvePostAntiAlias({ ...input, exact: true, authored: "auto" })).toEqual({ mode: "msaa", sampleCount: 4 });
  });

  it("admits only a single-sample native frame with history, motion and a resolve request", () => {
    const post = { temporal: { sceneKey: "view" }, taa: { blend: 0.9 } };
    const pipeline = { antiAliasing: "taa" };
    expect(webgpuTaaEligible(post, pipeline)).toBe(true);
    for (const invalid of [{ temporal: null }, { taa: null }, { execution: "cpu-deterministic" }, { sampleCount: 4 }]) {
      expect(webgpuTaaEligible({ ...post, ...invalid }, pipeline)).toBe(false);
    }
    expect(webgpuTaaEligible(post, { antiAliasing: "smaa" })).toBe(false);
    expect(webgpuTaaEligible(post, { antiAliasing: "smaa", taa: {} })).toBe(true);
  });

  it("preserves the HDR anchor and controls when translating both upscale modes", () => {
    for (const mode of ["spatial", "temporal"] as const) {
      const pass = upscale({ mode, confidence: 0.75, sharpness: 0.35 });
      expect(pass.reconstruction).toEqual({ mode, confidence: 0.75 });
      expect(pass.insertAt).toBe("after-taa");
      expect(pass.uniforms).toEqual({ u_sharpness: 0.35 });
      expect(translatePostFragmentToWgsl(pass.fragment.glsl).textures.map(t => t.name)).toEqual(["u_color"]);
    }
    expect(() => upscale({ sharpness: Number.NaN })).toThrow();
    expect(() => reproject({ confidence: -1 })).toThrow();
  });

  it("preserves the main output and resolves every reprojection guide as a builtin", () => {
    const pass = reproject({ name: "uv" });
    expect(pass).toMatchObject({ insertAt: "before-taa", saveAs: "uv", swap: false });
    const { textures } = translatePostFragmentToWgsl(pass.fragment.glsl);
    expect(textures.every(t => t.builtin)).toBe(true);
    expect(textures.map(t => t.name).sort()).toEqual(["u_color", "u_depthLinear", "u_normal", "u_previousDepth", "u_reactive", "u_velocity"]);
  });
});
