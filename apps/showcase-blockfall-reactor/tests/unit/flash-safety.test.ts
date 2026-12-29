// Flash safety of the line-clear effects (WCAG 2.3.1 via `aura3d film qa`): the row burn and the plasma ring drawn over
// the stack must light and fade once per clear, not flicker, and back-to-back clears must not restart the ring.
import { describe, expect, it } from "vitest";
import { burnDissolveSpec, plasmaShockwaveSpec } from "../../src/reactor-shaders";
import { SHOCKWAVE_GAP_MS } from "../../src/scene";

/** Every `<clock> * k` factor in a shader: how fast its pattern moves, in radians (or noise cells) per second. */
function clockRates(source: string): number[] {
  return [...source.matchAll(/(?:aura\.u_)?uClock\s*\*\s*([\d.]+)/g)].map((m) => Number(m[1]));
}
/** Largest component of every vec3 colour constant in a shader. */
function colourPeaks(source: string): number[] {
  return [...source.matchAll(/vec3(?:<f32>)?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)\)/g)].map((m) => Math.max(Number(m[1]), Number(m[2]), Number(m[3])));
}

describe("blockfall reactor line-clear flash safety", () => {
  for (const [name, spec] of [["row burn", burnDissolveSpec()], ["plasma ring", plasmaShockwaveSpec()]] as const) {
    it(`${name}: GLSL and WGSL drift slowly and stay near unit brightness`, () => {
      for (const source of [spec.glsl.fragment, spec.wgsl!.fragment]) {
        const rates = clockRates(source);
        expect(rates.length).toBeGreaterThan(0);
        // A pattern moving faster than about 2 per second sweeps bright beads over the same pixels several times a second.
        for (const rate of rates) expect(rate).toBeLessThanOrEqual(2);
        for (const peak of colourPeaks(source)) expect(peak).toBeLessThanOrEqual(1.2);
      }
      expect(clockRates(spec.glsl.fragment)).toEqual(clockRates(spec.wgsl!.fragment));
    });
  }

  it("a new plasma ring waits long enough that rings alone stay at or under 3 flashes a second", () => {
    // One ring is one rise and one fall at any pixel.
    expect(1000 / SHOCKWAVE_GAP_MS).toBeLessThanOrEqual(3);
    expect(SHOCKWAVE_GAP_MS).toBeGreaterThanOrEqual(667);
  });
});
