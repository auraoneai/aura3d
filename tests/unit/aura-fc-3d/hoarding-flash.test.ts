import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync("apps/showcase-aura-fc-3d/src/game/shaders.ts", "utf8");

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
