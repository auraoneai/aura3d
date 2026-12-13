import { describe, expect, it } from "vitest";
import { NativeSceneBake, validateLightmapUVs, type NativeSceneBakeOptions } from "../../../packages/rendering/src/lighting/NativeSceneBake";

// R187-173: a two-chart room. Chart A (floor x 0..2) sees the lamp; chart B (floor x 3..5) sits under a ceiling slab.
const W = 64, H = 32, GUTTER = 2;
const quad = (x0: number, x1: number): number[] => [x0, 0, 0, x1, 0, 0, x1, 0, 2, x0, 0, 2];
const uvRect = (x: number, y: number, w: number, h: number): number[] => [x / W, y / H, (x + w) / W, y / H, (x + w) / W, (y + h) / H, x / W, (y + h) / H];
const slab = { positions: [2.5, 1, -0.5, 5.5, 1, -0.5, 5.5, 1, 2.5, 2.5, 1, 2.5], indices: [0, 1, 2, 0, 2, 3] };

function room(extra: Partial<NativeSceneBakeOptions> = {}): NativeSceneBakeOptions {
  return {
    atlas: { width: W, height: H, uvChannel: 1, gutter: GUTTER, texelDensity: 14, charts: [
      { x: 2, y: 2, width: 28, height: 28, triangles: [0, 1] },
      { x: 34, y: 2, width: 28, height: 28, triangles: [2, 3] }
    ] },
    mesh: {
      positions: [...quad(0, 2), ...quad(3, 5)],
      uvs: [...uvRect(2, 2, 28, 28), ...uvRect(34, 2, 28, 28)],
      indices: [0, 2, 1, 0, 3, 2, 4, 6, 5, 4, 7, 6]
    },
    lights: [{ type: "point", color: [1, 1, 1], intensity: 20, position: [2.5, 4, 1] }],
    occluders: [slab],
    ...extra
  };
}

function run(options: NativeSceneBakeOptions, work: number) {
  const bake = new NativeSceneBake(options);
  let guard = 0;
  while (bake.status !== "complete") {
    bake.step(work);
    if ((guard += 1) > 1e6) throw new Error("bake did not finish");
  }
  return bake.result();
}

function chartMean(result: ReturnType<typeof run>, x0: number, x1: number, coverage: number): number {
  let sum = 0, count = 0;
  for (let y = 0; y < H; y += 1) for (let x = x0; x < x1; x += 1) {
    const i = y * W + x;
    if (result.coverage[i] !== coverage) continue;
    sum += result.irradiance[i * 3]!; count += 1;
  }
  expect(count).toBeGreaterThan(0);
  return sum / count;
}

describe("R187-173 NativeSceneBake (lighting.bakeScene)", () => {
  it("keeps the hidden chart below 5% of the lit chart's direct energy", () => {
    const result = run(room(), 4096);
    const lit = chartMean(result, 0, 32, 1);
    const hidden = chartMean(result, 32, 64, 1);
    expect(lit).toBeGreaterThan(0.1);
    expect(hidden).toBeLessThan(0.05 * lit);
    const open = run(room({ occluders: [] }), 4096);
    expect(chartMean(open, 32, 64, 1), "without the slab the second chart is lit").toBeGreaterThan(0.05 * lit);
  });

  it("dilates each chart's gutter from its own samples only (zero bleed)", () => {
    const result = run(room(), 4096);
    let litPadding = 0;
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      const i = y * W + x;
      if (x >= 32) for (let k = 0; k < 3; k += 1) expect(result.irradiance[i * 3 + k], `texel ${x},${y}`).toBe(0);
      else if (result.coverage[i] === 2) { expect(result.irradiance[i * 3]!).toBeGreaterThan(0); litPadding += 1; }
    }
    expect(litPadding).toBeGreaterThan(0);
  });

  it("is byte-identical after resuming in different step sizes and with or without the grid", () => {
    const reference = run(room(), 4096);
    const bytes = (r: typeof reference) => Buffer.concat([Buffer.from(r.irradiance.buffer), Buffer.from(r.coverage.buffer)]);
    expect(bytes(run(room(), 7)).equals(bytes(reference))).toBe(true);
    expect(bytes(run(room({ accelerate: false }), 13)).equals(bytes(reference))).toBe(true);
  });

  it("cancels through cancel() and the abort signal without publishing a result", () => {
    const bake = new NativeSceneBake(room());
    bake.step(5);
    bake.cancel();
    expect(bake.status).toBe("cancelled");
    expect(() => bake.result()).toThrow();
    const controller = new AbortController();
    const signalled = new NativeSceneBake(room({ signal: controller.signal }));
    signalled.step(5);
    controller.abort();
    expect(signalled.step(5).status).toBe("cancelled");
  });

  it("validates secondary UVs before baking", () => {
    const base = room();
    expect(validateLightmapUVs(base.mesh, base.atlas)).toBeNull();
    const outside = { ...base.mesh, uvs: Array.from(base.mesh.uvs, (v, i) => (i === 0 ? 1.5 : v)) };
    expect(validateLightmapUVs(outside, base.atlas)).toMatch(/outside \[0, 1\]/);
    const swapped = { ...base.atlas, charts: [{ ...base.atlas.charts[0]!, triangles: [2, 1] }, { ...base.atlas.charts[1]!, triangles: [0, 3] }] };
    expect(validateLightmapUVs(base.mesh, swapped)).toMatch(/outside chart/);
    const orphan = { ...base.atlas, charts: [{ ...base.atlas.charts[0]!, triangles: [0] }, base.atlas.charts[1]!] };
    expect(validateLightmapUVs(base.mesh, orphan)).toMatch(/belongs to no chart/);
    expect(() => new NativeSceneBake({ ...base, mesh: outside })).toThrow(/lightmap UVs are invalid/);
  });
});
