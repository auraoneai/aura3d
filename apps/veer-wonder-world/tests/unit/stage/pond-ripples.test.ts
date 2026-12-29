// Pond ripples: tiers, calm (no jump, no flash), reduced motion and near-zero CPU cost.
import { describe, expect, it } from "vitest";
import {
  POND_DROPS,
  POND_RIPPLE_BUDGETS,
  POND_RIPPLE_HEIGHT_M,
  POND_RIPPLE_MAX_ALPHA,
  POND_RIPPLE_PERIOD_SEC,
  buildPondRipples,
  pondRippleHeight,
  pondRippleMaterial,
  pondRippleTier
} from "../../../src/scenes/pond-ripples.js";
import { buildWorldNodes } from "../../../src/scenes/worlds.js";

const PONDS = [
  { world: "peekaboo-barn", id: "barn-duck-pond-ripples" },
  { world: "music-garden", id: "music-garden-lotus-pond-ripples" }
] as const;

const pond = { id: "p", center: [1, 2], radius: 1.2, height: 0.02 } as const;

function triangles(mobile: boolean): number {
  const node = buildPondRipples({ ...pond, reducedMotion: false, mobile }).nodes[0]!.toJSON();
  return node.kind === "primitive" ? (node.geometry?.indices?.length ?? 0) / 3 : 0;
}

describe("pond ripples", () => {
  it("has full, mobile and off tiers, and reduced motion always wins", () => {
    expect(pondRippleTier({ reducedMotion: false })).toBe("full");
    expect(pondRippleTier({ reducedMotion: false, mobile: true })).toBe("mobile");
    expect(pondRippleTier({ reducedMotion: true, mobile: true })).toBe("off");
    for (const tier of ["full", "mobile"] as const) {
      const { rings, segments } = POND_RIPPLE_BUDGETS[tier];
      expect(triangles(tier === "mobile")).toBe((2 * rings - 1) * segments);
    }
    expect(triangles(false)).toBeLessThanOrEqual(3000);
    expect(triangles(true)).toBeLessThanOrEqual(900);
    expect(buildPondRipples({ ...pond, reducedMotion: true }).nodes).toHaveLength(0);
  });

  it("is one node on each pond, absent from a reduced-motion world and hidden if reduced motion comes on later", () => {
    for (const { world, id } of PONDS) {
      const built = buildWorldNodes(world);
      expect(built.animatedIds.filter((entry) => entry === id)).toHaveLength(1);
      const later = built.sampleWorldMotion(3, true).find((pose) => pose.id === id);
      expect(Math.max(...later!.scale!)).toBeLessThan(0.001);
      expect(buildWorldNodes(world, { reducedMotion: true }).animatedIds).not.toContain(id);
    }
  });

  it("stays small and moves slowly: no jump at any moment, including where the cycle repeats", () => {
    let tallest = 0;
    let fastest = 0;
    const step = 1 / 60;
    for (let x = -1; x <= 1; x += 0.1) {
      for (let z = -1; z <= 1; z += 0.1) {
        let last = pondRippleHeight(x, z, 0);
        for (let t = step; t <= POND_RIPPLE_PERIOD_SEC * 1.1; t += step) {
          const now = pondRippleHeight(x, z, t);
          tallest = Math.max(tallest, Math.abs(now));
          fastest = Math.max(fastest, Math.abs(now - last));
          last = now;
        }
      }
    }
    expect(tallest).toBeGreaterThan(0.3);
    expect(tallest).toBeLessThan(1.1);
    expect(fastest).toBeLessThan(0.12);
    expect(POND_RIPPLE_HEIGHT_M).toBeLessThanOrEqual(0.02);
    expect(POND_RIPPLE_MAX_ALPHA).toBeLessThanOrEqual(0.5);
  });

  it("touches only a small part of the pond at once and never the shore", () => {
    for (let t = 0; t < POND_RIPPLE_PERIOD_SEC; t += 0.25) {
      let strong = 0;
      let all = 0;
      for (let x = -1; x <= 1; x += 0.05) {
        for (let z = -1; z <= 1; z += 0.05) {
          const r = Math.hypot(x, z);
          if (r > 1) continue;
          all += 1;
          const h = Math.abs(pondRippleHeight(x, z, t));
          if (h > 0.4) strong += 1;
          if (r > 0.985) expect(h).toBeLessThan(1e-6);
        }
      }
      expect(strong / all).toBeLessThan(0.15);
    }
  });

  it("writes the same drops into the GLSL and WGSL stages", () => {
    const spec = JSON.stringify(pondRippleMaterial());
    for (const drop of POND_DROPS) {
      expect(spec).toContain(`vec2(${drop.x}, ${drop.z})`);
      expect(spec).toContain(`vec2<f32>(${drop.x}, ${drop.z})`);
    }
  });
});
