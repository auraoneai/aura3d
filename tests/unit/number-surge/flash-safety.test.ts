import { describe, expect, it } from "vitest";
import { GATE_FADE, frostedGateSpec, gateFade, stanchionSpec } from "../../../apps/showcase-number-surge/src/scenery";

describe("number surge flash safety", () => {
  it("gates are readable far off and nearly gone when the ball goes through", () => {
    expect(gateFade(-14)).toBeGreaterThan(0.95);
    expect(gateFade(0)).toBeLessThan(0.25);
    for (let z = -30; z < 5; z += 0.5) expect(gateFade(z + 0.5)).toBeLessThanOrEqual(gateFade(z) + 1e-9);
  });

  it("panels and frames fade over the same distance on both backends", () => {
    const range = `${GATE_FADE.floor.toFixed(2)}, 1.0, smoothstep(${GATE_FADE.from.toFixed(1)}, ${GATE_FADE.full.toFixed(1)}`;
    for (const spec of [frostedGateSpec(), stanchionSpec()]) {
      expect((spec.glsl as { fragment: string }).fragment).toContain(range);
      expect(spec.wgsl?.fragment).toContain(range);
    }
  });
});
