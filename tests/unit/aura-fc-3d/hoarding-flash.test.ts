import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { PAN_SOFTEN, createPanCalm } from "../../../apps/showcase-aura-fc-3d/src/game/panCalm";
import { stadiumCrowdShaderSpec } from "../../../apps/showcase-aura-fc-3d/src/game/shaders";

const source = readFileSync("apps/showcase-aura-fc-3d/src/game/shaders.ts", "utf8");

describe("the crowd softens while the camera pans", () => {
  const pan = (degreesPerSecond: number, seconds: number, calm = createPanCalm()) => {
    let level = 0;
    for (let i = 0; i <= seconds * 60; i++) { const a = ((degreesPerSecond * i) / 60) * (Math.PI / 180); level = calm.step([0, 14, 24], [Math.sin(a) * 30, 0, 24 - Math.cos(a) * 30], 1 / 60, false); }
    return level;
  };
  it("leaves a slow camera alone and softens a fast one within a third of a second", () => {
    expect(pan(8, 2)).toBeLessThan(0.01);
    expect(pan(25, 0.33)).toBeGreaterThan(PAN_SOFTEN * 0.85);
    expect(pan(60, 2)).toBeLessThanOrEqual(PAN_SOFTEN);
  });
  it("ignores a cut, and does not pulse when the pan stops and starts", () => {
    const calm = createPanCalm();
    calm.step([0, 14, 24], [0, 0, 0], 1 / 60, false);
    expect(calm.step([0, 14, 24], [30, 0, 24], 1 / 60, true)).toBe(0);
    let low = 1, high = 0, a = 0;
    for (let i = 0; i < 600; i++) { if (i % 20 < 10) a += (30 / 60) * (Math.PI / 180); const v = calm.step([0, 14, 24], [Math.sin(a) * 30, 0, 24 - Math.cos(a) * 30], 1 / 60, false); if (i > 120) { low = Math.min(low, v); high = Math.max(high, v); } }
    expect(high - low).toBeLessThan(0.15);
  });
  it("keeps the supporters' own hues when they soften, in both shader languages", () => {
    const { glsl, wgsl } = stadiumCrowdShaderSpec();
    for (const code of [glsl.fragment, wgsl!.fragment]) expect(code).toMatch(/hue = \(min\(lit \/ light, vec3(?:<f32>)?\(3\.5\)\) - (?:1\.0|vec3<f32>\(1\.0\))\) \* 0\.052;/);
    const shown = (lit: readonly number[]) => { const light = 0.2126 * lit[0]! + 0.7152 * lit[1]! + 0.0722 * lit[2]!; return [0.1, 0.115, 0.15].map((v, i) => v + (Math.min(lit[i]! / light, 3.5) - 1) * 0.052); };
    const luma = (c: readonly number[]) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
    const [red, white] = [shown([0.6, 0.05, 0.04]), shown([0.8, 0.8, 0.8])];
    expect(red[0]! / red[1]!).toBeGreaterThan(2);
    expect(Math.abs(luma(red) - luma(white))).toBeLessThan(0.03);
  });
  it("feeds the same uniform to both shader languages", () => {
    const spec = stadiumCrowdShaderSpec();
    expect(spec.uniforms!.panCalm).toEqual({ type: "f32", value: 0 });
    expect(spec.glsl.fragment).toContain("mix(lit, vec3(0.10, 0.115, 0.15), panCalm)");
    expect(spec.wgsl!.fragment).toContain("mix(lit, vec3<f32>(0.10, 0.115, 0.15), aura.u_panCalm)");
  });
});

describe("goal boards stay under three flashes a second", () => {
  it("never multiplies the running clock by the decaying goal flash", () => {
    expect(source).not.toMatch(/(uTime|u_time) \* \([^)]*goalFlash/i);
    expect(source.match(/along \* 0\.42 - (uTime|aura\.u_time) \* 1\.35;/g)).toHaveLength(2);
  });

  it("runs the goal wave below three cycles a second in both languages", () => {
    const rates = [...source.matchAll(/goalFlash \* \(0\.55 \+ 0\.45 \* sin\(along \* 0\.8 - (?:uTime|aura\.u_time) \* ([\d.]+)\)\)/g)].map((m) => Number(m[1]));
    expect(rates).toHaveLength(2);
    for (const rate of rates) expect(rate / (2 * Math.PI)).toBeLessThan(3);
  });
});
