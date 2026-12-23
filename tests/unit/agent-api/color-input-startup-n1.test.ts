import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseAuraColorSrgb } from "../../../packages/engine/src/agent-api/color.js";

// N1 in a small production bundle: scenes are authored before the full colour parser (color.ts) loads, so the startup
// parser has to accept every CSS colour form too. It asks the browser's own parser for what it does not know.
const channels = (rgba: readonly number[]): number[] => rgba.map((v) => Math.round(v * 255));

/** A 1x1 canvas with the browser's fillStyle rules: an invalid value is ignored, sRGB reads back as #rrggbb. */
class FakeContext {
  #css = "#000000";
  #rgba: readonly number[] = [0, 0, 0, 1];
  get fillStyle(): string { return this.#css; }
  set fillStyle(value: string) {
    if (value === "currentcolor") { this.#css = "#000000"; this.#rgba = [0, 0, 0, 1]; return; }
    try { this.#rgba = parseAuraColorSrgb(value); } catch { return; }
    this.#css = /\(/.test(value) ? value : `#${channels(this.#rgba).slice(0, 3).map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  }
  clearRect(): void { /* one pixel, redrawn by fillRect */ }
  fillRect(): void { /* the pixel is #rgba */ }
  getImageData(): { data: Uint8ClampedArray } { return { data: Uint8ClampedArray.from(channels(this.#rgba)) }; }
}

async function startupParser(): Promise<(color: string | number) => readonly number[]> {
  vi.resetModules();
  return (await import("../../../packages/engine/src/agent-api/sceneMathCore.js")).parseMinimalSrgb;
}

describe("startup colour parser", () => {
  beforeEach(() => vi.stubGlobal("OffscreenCanvas", class { getContext(): FakeContext { return new FakeContext(); } }));
  afterEach(() => vi.unstubAllGlobals());

  it("accepts the CSS names and functions the small table does not hold", async () => {
    const parse = await startupParser();
    for (const color of ["tomato", "LightSteelBlue", "rebeccapurple", "gold", "hwb(200 10% 20%)", "oklch(0.7 0.1 200)"]) {
      expect(channels(parse(color)), color).toEqual(channels(parseAuraColorSrgb(color)));
    }
  });

  it("still throws COLOR_INVALID for a value no CSS form matches", async () => {
    const parse = await startupParser();
    for (const color of ["blurple", "light blue", "currentcolor", "#12345", ""]) expect(() => parse(color), color).toThrow(/COLOR_INVALID/);
  });

  it("throws instead of guessing where there is no canvas", async () => {
    vi.stubGlobal("OffscreenCanvas", undefined);
    const parse = await startupParser();
    expect(() => parse("tomato")).toThrow(/COLOR_INVALID/);
    expect(channels(parse("orange"))).toEqual([255, 165, 0, 255]);
  });

  it("material.basic keeps a Display-P3 colour authored before the full parser loaded, and leaves sRGB colours alone", async () => {
    vi.resetModules();
    const bridges = globalThis as Record<symbol, unknown>, keys = ["aura3d.color.fullParser", "aura3d.material.extensions", "aura3d.material.fullInstalled"].map((name) => Symbol.for(name));
    const saved = keys.map((key) => bridges[key]);
    for (const key of keys) delete bridges[key];
    try {
      const { basic } = await import("../../../packages/engine/src/agent-api/nodes/materialBasic.js");
      const uniform = (color: string): { value: number[]; css?: string } => (structuredClone(basic({ color })) as unknown as { custom: { uniforms: { clColor: { value: number[]; css?: string } } } }).custom.uniforms.clColor;
      const wide = uniform("color(display-p3 1 0 0)"), plain = uniform("tomato"), hex = uniform("#ff0000");
      expect(Math.max(...wide.value)).toBeLessThanOrEqual(1);
      const { parseAuraColorLinear, unclippedUniformColor } = await import("../../../packages/engine/src/agent-api/color.js");
      const drawn = unclippedUniformColor(wide.value, wide.css) as number[];
      expect(drawn).toEqual(parseAuraColorLinear("color(display-p3 1 0 0)").slice(0, 3));
      expect(drawn[0]).toBeGreaterThan(1);
      expect(unclippedUniformColor(plain.value, plain.css)).toBe(plain.value);
      expect(hex.css).toBeUndefined();
      // The app set another colour before the renderer read it: that one is drawn.
      expect(unclippedUniformColor([0, 1, 0], wide.css)).toEqual([0, 1, 0]);
    } finally {
      keys.forEach((key, i) => { if (saved[i] === undefined) delete bridges[key]; else bridges[key] = saved[i]; });
    }
  });
});
