import { describe, it, expect } from "vitest";
import { environmentLookupMatrix, validateEnvironmentRotation } from "../../../packages/scene/src/SceneEnvironment";
import { createEnvironmentTransition, advanceEnvironmentTransition } from "../../../packages/engine/src/agent-api/compiler/environmentTransition";
import { defineAuraAssets } from "../../../packages/engine/src/agent-api/nodes/assets";
import { packA3DEnvironmentUniforms } from "../../../packages/rendering/src/environment/EnvUniforms";
import type { EnvironmentProbe } from "../../../packages/rendering/src/contracts/environment";

const assets = defineAuraAssets({ cool: { type: "texture", format: "hdr", url: "/cool.hdr" } });
const probe = (rgb: number[], mipCount: number) => {
  const sh9 = new Float32Array(27);
  sh9.set(rgb);
  return { sh9, mipCount, specularCube: { dimension: "cube" } } as unknown as EnvironmentProbe;
};

describe("environment transition", () => {
  it("preserves equal-energy probes over 60 steps following a delayed load", () => {
    const swap = createEnvironmentTransition(assets.cool, { crossfadeSeconds: 1 });
    advanceEnvironmentTransition(swap, 0);
    advanceEnvironmentTransition(swap, 22);
    expect([swap.phase, swap.gain, swap.weight]).toEqual(["loading", 1, 0]);
    const warm = probe([1, 0, 0], 5), cool = probe([0, 0, 1], 8);
    for (let i = 0; i <= 60; i++) {
      advanceEnvironmentTransition(swap, 22 + i / 60, "ready");
      const { uniforms } = packA3DEnvironmentUniforms({ probe: warm, blend: { next: cool, weight: swap.weight } });
      const sh = uniforms.get("u_envSH") as Float32Array;
      expect(sh[0]! + sh[2]!).toBeCloseTo(Math.PI, 5);
      expect(sh[2]!).toBeCloseTo(Math.PI * i / 60, 5);
      expect(uniforms.get("u_envBlend")).toBeCloseTo(i / 60, 8);
      expect(uniforms.get("u_envNextMips")).toBe(8);
      expect(swap.gain).toBe(1);
    }
    expect(swap.phase).toBe("complete");
    expect(warm.sh9[0]).toBe(1);
  });

  it("resolves URL and asset forms to the same source and validates the reflection separately", () => {
    const byUrl = createEnvironmentTransition({ url: "/cool.hdr", reflectionUrl: "/mirror.exr" });
    expect(byUrl.url).toBe(createEnvironmentTransition(assets.cool).url);
    expect(byUrl.reflectionTexture).toMatchObject({ url: "/mirror.exr", format: "exr" });
    expect(() => createEnvironmentTransition({ url: "/sky.hdr", texture: assets.cool } as never)).toThrow(/HDRI_SOURCE_INVALID/);
    expect(() => createEnvironmentTransition({ url: "/sky.hdr", reflectionUrl: "" })).toThrow(/HDRI_URL_INVALID/);
  });

  it("rejects mixed forms and malformed reflections before transition", () => {
    expect(() => createEnvironmentTransition(assets.cool, { reflectionUrl: "/other.hdr" } as never)).toThrow(/HDRI_SOURCE_INVALID/);
    expect(() => createEnvironmentTransition(assets.cool, { reflectionTexture: {} as never })).toThrow(/HDRI_TEXTURE_INVALID/);
    const swap = createEnvironmentTransition(assets.cool);
    advanceEnvironmentTransition(swap, 0, "failed");
    expect([swap.phase, swap.gain, swap.weight]).toEqual(["failed", 1, 0]);
  });

  it("maps cardinal axes with inverse pitch, yaw and roll and preserves scalar yaw", () => {
    const a = Math.PI / 2;
    expect(environmentLookupMatrix(a)).toEqual(environmentLookupMatrix([0, a, 0]));
    expect(environmentLookupMatrix(a)[2]).toBeCloseTo(1);
    expect(environmentLookupMatrix([a, 0, 0])[6]).toBeCloseTo(-1);
    expect(environmentLookupMatrix([0, 0, a])[1]).toBeCloseTo(-1);
    expect(() => validateEnvironmentRotation([1, NaN, 2])).toThrow(RangeError);
    const { uniforms } = packA3DEnvironmentUniforms({ probe: null, orientation: [a, a, a] });
    expect(uniforms.get("u_envOrientation")).toEqual(environmentLookupMatrix([a, a, a]));
  });
});
