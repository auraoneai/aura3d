import { describe, expect, it } from "vitest";
import {
  generateCity, generateCityLots, generateStreetAsset, generateStreetAssets,
  type GeneratedEnvironment, type StreetAssetKind
} from "../../../packages/addons/src/generators/EnvironmentGenerators";

function positions(result: GeneratedEnvironment, slot: string): Float32Array {
  return result.parts.find(part => part.materialSlot === slot)!.geometry.positions as Float32Array;
}

// Read back actual axis-aligned box footprints independently of the lot planner.
function footprints(mesh: Float32Array) {
  const boxes = [];
  for (let base = 0; base < mesh.length; base += 72) {
    const x = [], z = [];
    for (let i = base; i < base + 72; i += 3) {
      x.push(mesh[i]!);
      z.push(mesh[i + 2]!);
    }
    boxes.push({ x0: Math.min(...x), x1: Math.max(...x), z0: Math.min(...z), z1: Math.max(...z) });
  }
  return boxes;
}

describe("R187-246 city blocks", () => {
  const options = { seed: 41, streetSeed: 93, facadeSeed: 17, lotsPerSide: 2 };

  it("keeps 16 blocks and every generated facade clear of road geometry", () => {
    const city = generateCity(options);
    const roads = footprints(positions(city, "road"));
    expect(roads).toHaveLength(25);
    expect(footprints(positions(city, "pavement"))).toHaveLength(16);
    expect(new Set(city.placements.map(lot => lot.id)).size).toBe(64);
    for (const slot of ["building", "glazing"] as const) {
      const boxes = footprints(positions(city, slot));
      expect(boxes).toHaveLength(64);
      for (const [i, box] of boxes.entries()) {
        const lot = city.placements[i]!;
        expect(box.x0 > lot.min[0] && box.x1 < lot.max[0] && box.z0 > lot.min[1] && box.z1 < lot.max[1]).toBe(true);
        expect(roads.some(r => box.x1 > r.x0 && box.x0 < r.x1 && box.z1 > r.z0 && box.z0 < r.z1)).toBe(false);
        const { position, scale } = lot[slot];
        expect(box.x0).toBe(Math.fround(position[0] - scale[0] / 2));
        expect(box.z1).toBe(Math.fround(position[2] + scale[2] / 2));
      }
    }
    city.dispose();
    expect(city.placements).toHaveLength(0);
  });

  it("repeats placement bytes without meshing and isolates each seed", () => {
    const city = generateCity(options);
    const lots = generateCityLots({ ...options, budget: { maxVertices: 0, maxTriangles: 0 } });
    expect(JSON.stringify(lots)).toBe(JSON.stringify(city.placements));
    const facade = generateCity({ ...options, facadeSeed: 18 });
    const street = generateCity({ ...options, streetSeed: 94 });
    expect(positions(facade, "road")).toEqual(positions(city, "road"));
    expect(positions(facade, "building")).toEqual(positions(city, "building"));
    expect(positions(facade, "glazing")).not.toEqual(positions(city, "glazing"));
    expect(positions(street, "road")).not.toEqual(positions(city, "road"));
    expect(street.placements.map(l => l.glazing.scale[1])).toEqual(lots.map(l => l.glazing.scale[1]));
    expect(() => generateCityLots({ ...options, budget: { maxInstances: 63 } })).toThrow(/budget/);
    expect(() => generateCityLots({ facadeSeed: NaN })).toThrow(/seed/);
    expect(() => generateCity({ lotsPerSide: 0 })).toThrow(/lotsPerSide/);
  });
});

describe("R187-300 street objects", () => {
  const kinds: StreetAssetKind[] = ["lamp", "bench", "trashcan", "hydrant", "streetTree", "sidewalk", "trafficLight"];
  // Two orthogonal segments of lengths 15 and 20, ascending 0.2 m per metre.
  const path = [[0, 1, 0], [0, 4, Math.sqrt(216)], [Math.sqrt(384), 8, Math.sqrt(216)]] as const;
  const options = { path, kinds, spacing: 5, seed: 537 };

  it("retains every ID and kind when either side is generated separately", () => {
    const both = generateStreetAssets(options);
    expect(new Set(both.placements.map(p => p.id)).size).toBe(14);
    for (const sides of ["left", "right"] as const) {
      const side = generateStreetAssets({ ...options, sides });
      expect(side.placements).toEqual(both.placements.filter(p => p.id!.startsWith(`street:${sides}:`)));
      expect(new Set(side.placements.map(p => p.kind))).toEqual(new Set(kinds));
      for (const [row, p] of side.placements.entries()) {
        const sign = sides === "left" ? -1 : 1;
        expect(p.position[1]).toBeCloseTo(1.5 + row, 6);
        if (row < 3) expect(p.position[0]).toBe(sign * 3);
        else expect(p.position[2]).toBeCloseTo(Math.sqrt(216) - sign * 3, 6);
      }
    }
  });

  it("matches transformed prototype vertices and seats all 14 bases within 1 cm", () => {
    const both = generateStreetAssets(options);
    const offsets = new Map<string, number>();
    for (const { kind, position, yaw } of both.placements) {
      const prototype = generateStreetAsset(kind as StreetAssetKind);
      const cos = Math.cos(yaw), sin = Math.sin(yaw);
      let bottom = Infinity, error = 0;
      for (const { materialSlot, geometry } of prototype.parts) {
        const actual = positions(both, materialSlot), local = geometry.positions as Float32Array;
        let offset = offsets.get(materialSlot) ?? 0;
        for (let i = 0; i < local.length; i += 3) {
          const x = local[i]!, y = local[i + 1]!, z = local[i + 2]!;
          bottom = Math.min(bottom, actual[offset + 1]!);
          error = Math.max(error,
            Math.abs(actual[offset]! - (position[0] + cos * x + sin * z)),
            Math.abs(actual[offset + 1]! - (position[1] + y)),
            Math.abs(actual[offset + 2]! - (position[2] - sin * x + cos * z)));
          offset += 3;
        }
        offsets.set(materialSlot, offset);
      }
      expect(error).toBeLessThan(0.00001);
      expect(Math.abs(bottom - position[1])).toBeLessThan(0.01);
    }
    for (const part of both.parts) expect(offsets.get(part.materialSlot)).toBe(part.geometry.positions.length);
    expect(() => generateStreetAsset("hydrant", { maxVertices: 20 })).toThrow(/budget/);
  });
});
