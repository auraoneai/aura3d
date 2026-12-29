import { describe, expect, it } from "vitest";
import { mapleTint } from "../../../examples/ninja-runner-port/art/idolScenery";
import { SAKURA_PETALS_VERTEX } from "../../../examples/ninja-runner-port/shaders";
import { SAKURA_PETALS_VERTEX_WGSL } from "../../../examples/ninja-runner-port/shaders-wgsl";
import { paintCobble } from "../../../examples/ninja-runner-port/textures";
import { NINJA_PRESETS } from "../../../examples/ninja-runner-port/vfx";

const linear = (code: number): number => { const c = code / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const rgb = (hex: string): number[] => [1, 3, 5].map((i) => linear(parseInt(hex.slice(i, i + 2), 16)));
const luma = ([r, g, b]: readonly number[]): number => 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;

/** Surfaces that pass the camera many times a second at full speed (WCAG 2.3.1). */
describe("shadowstep surfaces at running speed", () => {
  it("cobbles and joints stay within a small step of brightness, and still differ", () => {
    const { rgba, heightField } = paintCobble(256, 1), stone: number[] = [], joint: number[] = [];
    for (let i = 0; i < heightField.length; i++) (heightField[i] === 0 ? joint : stone).push(luma([linear(rgba[i * 4]!), linear(rgba[i * 4 + 1]!), linear(rgba[i * 4 + 2]!)]));
    const at = (list: number[], share: number): number => list.sort((a, b) => a - b)[Math.floor(list.length * share)]!;
    expect(at(stone, 0.95) / at(joint, 0.05)).toBeLessThan(2.4);
    expect(at(stone, 0.5) / at(joint, 0.5)).toBeGreaterThan(1.3);
  });

  it("maple tints hold red back on the orange texture and leave the green trees alone", () => {
    const leaf = rgb("#c84e12");
    for (const tint of ["#d92b24", "#f05c28", "#ff7ea8", "#ffb5cf", undefined]) {
      const calm = rgb(mapleTint(tint)), crown = leaf.map((v, i) => v * calm[i]!);
      expect(crown[0]! / (crown[0]! + crown[1]! + crown[2]!)).toBeLessThan(0.74);
    }
    expect(mapleTint("#2e9e4b")).toBe("#2e9e4b");
  });

  it("petals are gone before they reach the lens, in both shader languages", () => {
    for (const source of [SAKURA_PETALS_VERTEX, SAKURA_PETALS_VERTEX_WGSL]) {
      expect(source).toMatch(/vNear = smoothstep\(5\.0, 10\.0, distance\(/);
      expect(source).toMatch(/step\(0\.001, (out\.)?vNear\)/);
    }
  });

  it("landing dust is darker than the stones", () => {
    expect(luma(rgb(String(NINJA_PRESETS.land.layers[0]!.color)))).toBeLessThan(0.15);
  });
});
