import { describe, expect, it } from "vitest";
import { ProgressiveLightmap, type ProgressiveLightmapOptions } from "../../../packages/rendering/src/lighting/ProgressiveLightmap";

// R187-187/277: a floor chart under a small slab lit by a sphere light, so the penumbra needs many samples.
const W = 40, H = 32, GUTTER = 2;
const options = (lightX = 1): ProgressiveLightmapOptions => ({
  atlas: { width: W, height: H, uvChannel: 1, gutter: GUTTER, texelDensity: 14, charts: [{ x: 2, y: 2, width: 28, height: 28, triangles: [0, 1] }] },
  mesh: {
    positions: [0, 0, 0, 2, 0, 0, 2, 0, 2, 0, 0, 2],
    uvs: [2 / W, 2 / H, 30 / W, 2 / H, 30 / W, 30 / H, 2 / W, 30 / H],
    indices: [0, 2, 1, 0, 3, 2]
  },
  lights: [{ type: "point", color: [1, 1, 1], intensity: 10, position: [lightX, 2, 1], radius: 0.6 }],
  occluders: [{ positions: [0.7, 0.8, 0.7, 1.3, 0.8, 0.7, 1.3, 0.8, 1.3, 0.7, 0.8, 1.3], indices: [0, 1, 2, 0, 2, 3] }],
  selfShadow: false
});

function rmse(a: Float32Array, b: Float32Array, coverage: Uint8Array): number {
  let sum = 0, count = 0;
  for (let texel = 0; texel < coverage.length; texel += 1) {
    if (coverage[texel] !== 1) continue;
    for (let c = 0; c < 3; c += 1) { const d = a[texel * 3 + c]! - b[texel * 3 + c]!; sum += d * d; }
    count += 3;
  }
  return Math.sqrt(sum / count);
}

describe("R187-187/277 progressive lightmap accumulation", () => {
  const reference = (() => { const map = new ProgressiveLightmap(options()); map.addSamples(1024); return map.current(); })();

  it("converges toward the deterministic 1024-sample reference at 1, 16 and 256 samples", () => {
    const map = new ProgressiveLightmap(options());
    const errors: number[] = [];
    for (const target of [1, 16, 256]) {
      map.addSamples(target - map.state.samples);
      expect(map.state.samples).toBe(target);
      errors.push(rmse(map.current().irradiance, reference.irradiance, reference.coverage));
    }
    expect(errors[1]!).toBeLessThan(errors[0]! * 0.5);
    expect(errors[2]!).toBeLessThan(errors[1]! * 0.5);
    const again = new ProgressiveLightmap(options());
    again.addSamples(16);
    expect(again.current().irradiance).toEqual((() => { const m = new ProgressiveLightmap(options()); m.addSamples(16); return m.current().irradiance; })());
  });

  it("dilates chart padding and leaves texels outside the chart empty", () => {
    expect(reference.coverage.some((value) => value === 2)).toBe(true);
    const outside = W - 1;
    expect(reference.coverage[outside]).toBe(0);
    expect(reference.irradiance[outside * 3]).toBe(0);
  });

  it("drops every accumulated sample when the scene changes", () => {
    const map = new ProgressiveLightmap(options());
    map.addSamples(32);
    map.reset({ lights: options(1.8).lights });
    expect(map.state).toMatchObject({ samples: 0, epoch: 1 });
    map.addSamples(4);
    const fresh = new ProgressiveLightmap(options(1.8));
    fresh.addSamples(4);
    expect(map.current().irradiance).toEqual(fresh.current().irradiance);
  });

  it("bounds samples and releases its buffers on dispose", () => {
    const map = new ProgressiveLightmap({ ...options(), maxSamples: 3 });
    expect(map.addSamples(10)).toBe(3);
    map.dispose();
    expect(() => map.current()).toThrow(/disposed/);
    map.dispose();
  });
});
