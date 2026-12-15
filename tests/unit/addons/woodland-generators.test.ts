import { describe, expect, it } from "vitest";
import { generateForest, generateTerrain, generateTree } from "../../../packages/addons/src/generators/EnvironmentGenerators";

describe("WP11 seeded woodland", () => {
  it("conserves closed-grid height and shares final slopes with normal and material samples", () => {
    const opts = { seed: 37, rows: 13, columns: 21, size: [40, 12] as const };
    const source = generateTerrain(opts), eroded = generateTerrain({ ...opts, erosionIterations: 6 });
    const heights = (t: typeof source) => (t.terrainOptions.height as { heights: Float32Array }).heights;
    const sum = (t: typeof source) => heights(t).reduce((a, b) => a + b, 0);
    expect(Math.abs(sum(eroded) - sum(source))).toBeLessThan(Math.abs(sum(source)) * 0.001);
    expect(Math.max(...heights(eroded))).toBeLessThan(Math.max(...heights(source)));
    expect(source.gridVersion).not.toBe(eroded.gridVersion);
    const { grass, rock } = eroded.materialMasks;
    const normals = eroded.parts[0]!.geometry.normals as Float32Array;
    for (let i = 0; i < grass.length; i++) {
      const slope = eroded.sampleSlope(-20 + 2 * (i % 21), -6 + Math.floor(i / 21));
      expect(slope).toBeCloseTo(Math.hypot(normals[3*i]!, normals[3*i+2]!) / normals[3*i+1]!, 5);
      expect(rock[i]).toBeCloseTo(Math.min(1, slope));
      expect(rock[i]! + grass[i]!).toBeCloseTo(1);
    }
    rock.fill(99);
    expect(eroded.materialMasks.rock[0]).toBeLessThanOrEqual(1);
    expect(generateTerrain({ height: 0, erosionIterations: 2 }).sampleSlope(0, 0)).toBe(0);
    expect(() => generateTerrain({ erosionIterations: 65 })).toThrow(/erosion/);
    eroded.dispose();
    expect(() => eroded.sampleSlope(0, 0)).toThrow(/disposed/);
    expect(() => eroded.materialMasks).toThrow(/disposed/);
  });

  it("keeps recursive branch roots on their parents with predictable taper, length and angles", () => {
    const opts = { seed: 9, radialSegments: 4, trunkRadius: 0.4, branchLevels: 3, branchesPerLevel: 2,
      crown: false, barkRepeatLength: 2, taper: 0.5, lengthFalloff: 0.75, branchAngle: 1, angleFalloff: 0.6 };
    const vertices = (1 + 2 + 4 + 8) * 22;
    const tree = generateTree({ ...opts, budget: { maxVertices: vertices } });
    expect(tree.vertexCount).toBe(vertices);
    expect(tree.parts).toHaveLength(1);
    const bark = tree.parts[0]!.geometry;
    const p = bark.positions as Float32Array, uv = bark.uvs as Float32Array;
    expect(p).toEqual(generateTree(opts).parts[0]!.geometry.positions);
    expect(p).not.toEqual(generateTree({ ...opts, seed: 10 }).parts[0]!.geometry.positions);
    expect(() => generateTree({ ...opts, budget: { maxVertices: vertices - 1 } })).toThrow(/budget/);
    const point = (i: number) => Array.from(p.slice(i * 3, i * 3 + 3));
    const diff = (a: number[], b: number[]) => a.map((v, i) => v - b[i]!);
    let index = 0;
    function check(depth: number, parentTip: number[], parentDirection: number[]) {
      const base = index++ * 22;
      const start = point(base + 10), tip = point(base + 16), direction = diff(tip, start);
      expect(uv[base * 2]).toBe(0);
      expect(uv[base * 2 + 3]).toBeCloseTo(Math.hypot(...direction) / 2, 5);
      expect(uv[(base + 8) * 2]).toBe(1);
      expect(Math.hypot(...diff(point(base), start))).toBeCloseTo(0.4 * 0.5 ** depth, 5);
      expect(Math.hypot(...diff(point(base + 1), tip))).toBeCloseTo(0.4 * 0.5 ** (depth + 1), 5);
      if (depth === 1) {
        expect([start[0], start[2]]).toEqual([0, 0]);
        expect(start[1]).toBeGreaterThan(0);
        expect(start[1]).toBeLessThan(parentTip[1]!);
      } else if (depth > 1) expect(start).toEqual(parentTip);
      if (depth) {
        const length = Math.hypot(...direction);
        expect(length).toBeCloseTo(1.7 * 0.7 * 0.75 ** (depth - 1), 5);
        const dot = direction.reduce((sum, v, i) => sum + v * parentDirection[i]!, 0);
        expect(dot / length / Math.hypot(...parentDirection)).toBeCloseTo(Math.cos(0.6 ** (depth - 1)), 5);
      }
      if (depth < 3) for (let i = 0; i < 2; i++) check(depth + 1, tip, direction);
    }
    check(0, [], []);
    expect(index).toBe(15);
  });

  it("traverses 1000 anchored trees with a persistent opaque batch and bounded foliage draws", () => {
    const terrain = generateTerrain({ seed: 333, erosionIterations: 2, columns: 21, rows: 21 });
    const opts = { terrain, seed: 917, lodDistance: 8, count: 1000, maxSlope: 0.3, placementMask: (x: number) => Math.abs(x) > 2 };
    const forest = generateForest(opts), half = generateForest({ ...opts, count: 500 });
    expect(forest.gridVersion).toBe(terrain.gridVersion);
    expect(forest.placements).toHaveLength(1000);
    expect(forest.placements.slice(0, 500)).toEqual(half.placements);
    expect(forest.instanceBytes).toBe(2 * half.instanceBytes);
    expect(forest.prototypeVertexCount).toBe(half.prototypeVertexCount);
    const positions = terrain.parts[0]!.geometry.positions as Float32Array;
    for (const { position: [x, y, z] } of forest.placements) {
      expect(Math.abs(x)).toBeGreaterThan(2);
      expect(terrain.sampleSlope(x, z)).toBeLessThanOrEqual(0.3);
      const u = (x + 20) / 2, v = (z + 20) / 2;
      const a = Math.floor(v) * 21 + Math.floor(u), fx = u % 1, fz = v % 1;
      const h = (offset: number) => positions[3 * (a + offset) + 1]!;
      expect(y).toBeCloseTo(fx + fz <= 1 ? (1-fx-fz)*h(0) + fx*h(1) + fz*h(21)
        : (fx+fz-1)*h(22) + (1-fx)*h(21) + (1-fz)*h(1), 5);
    }
    const fixed = forest.batchesForCamera([100, 0, 0])[0]!;
    const ids = fixed.transforms.map(t => t.id).sort();
    expect(new Set(ids).size).toBe(1000);
    for (let x = -32; x <= 32; x += 4) {
      const [wood, ...leaves] = forest.batchesForCamera([x, 0, 0]);
      expect(wood).toBe(fixed);
      expect(leaves.length).toBeLessThanOrEqual(2);
      expect(leaves.flatMap(b => b.transforms.map(t => t.id)).sort()).toEqual(ids);
      for (const batch of leaves) {
        expect(batch.transforms.every(({ position: [px, py, pz] }) =>
          (Math.hypot(px - x, py, pz) <= 8) === (batch.lod === "near"))).toBe(true);
        expect(batch.geometry.positions.length > 72).toBe(batch.lod === "near");
      }
    }
    expect(() => generateForest({ ...opts, maxInstanceBytes: forest.instanceBytes - 1 })).toThrow(/budget/);
    forest.dispose();
    expect(forest.instanceBytes).toBe(0);
    expect(() => forest.batchesForCamera([0, 0, 0])).toThrow(/disposed/);
    expect(fixed.transforms).toHaveLength(1000);
  });

  it("handles absent canopies, empty tiles, and legacy world-space output", () => {
    expect(generateForest({ count: 0, lodDistance: 10 }).batchesForCamera([0, 0, 0])).toEqual([]);
    expect(generateForest({ count: 1, lodDistance: 2, crown: false }).batchesForCamera([0, 0, 0])).toHaveLength(1);
    const legacy = generateForest({ count: 1, ground: () => 7 });
    expect(legacy.parts.map(p => p.materialSlot)).toEqual(["wood", "foliage"]);
    expect(legacy.placements[0]!.position[1]).toBe(7);
  });
});
