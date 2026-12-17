import { describe, expect, it } from "vitest";
import {
  DualOwnerExclusionMask,
  PcgBiomeGraph,
  buildInstanceMatrix3x4,
  buildShearedRailMatrix3x4,
  compilePcgFieldToWgsl,
  evaluatePcgField,
  pcgHash2u,
  pcgNoise2D,
  type PcgBounds2D,
  type PcgFieldNode,
  type PcgFieldSampleContext,
  type PcgNodeDefinition,
  type PcgVec3
} from "../../../packages/rendering/src/world/pcg/PcgBiomeGraph.js";

function assertBalancedWgsl(wgsl: string): void {
  let braces = 0, parens = 0, brackets = 0;
  for (const ch of wgsl) {
    if (ch === "{") braces++;
    else if (ch === "}") braces--;
    else if (ch === "(") parens++;
    else if (ch === ")") parens--;
    else if (ch === "[") brackets++;
    else if (ch === "]") brackets--;
    expect(braces).toBeGreaterThanOrEqual(0);
    expect(parens).toBeGreaterThanOrEqual(0);
    expect(brackets).toBeGreaterThanOrEqual(0);
  }
  expect(braces).toBe(0);
  expect(parens).toBe(0);
  expect(brackets).toBe(0);
  expect(wgsl).not.toContain("NaN");
  expect(wgsl).not.toContain("undefined");
}

function pointToSegmentDist2D(px: number, pz: number, a: PcgVec3, b: PcgVec3): number {
  const abx = b[0] - a[0], abz = b[2] - a[2];
  const lenSq = abx * abx + abz * abz;
  const t = lenSq > 1e-10 ? Math.max(0, Math.min(1, ((px - a[0]) * abx + (pz - a[2]) * abz) / lenSq)) : 0;
  return Math.hypot(px - (a[0] + abx * t), pz - (a[2] + abz * t));
}

function createStandardBiomeGraph(seed = 42): PcgBiomeGraph {
  const heightAt = (x: number, z: number): number =>
    8 + Math.sin(x * 0.055) * 6.5 + Math.cos(z * 0.045) * 5.0;
  const moistureAt = (x: number, z: number): number =>
    0.5 + 0.4 * Math.sin((x - z) * 0.03);

  const nodes: PcgNodeDefinition[] = [
    {
      id: "main_road",
      kind: "splineRoadCarve",
      points: [[-64, 0, -10], [0, 0, 4], [64, 0, 12]],
      halfWidth: 5,
      shoulderWidth: 3,
      exclusionPadding: 1.5
    },
    { id: "height", kind: "heightfieldSample", inputs: ["main_road"], gridStep: 4 },
    {
      id: "biomes",
      kind: "biomeBands",
      inputs: ["height"],
      bands: [
        { id: "valley_forest", minElevation: 4.5, maxElevation: 13.0, maxSlopeDeg: 35, priority: 1, exclusionRadius: 2.0 },
        { id: "alpine_pine", minElevation: 12.0, maxElevation: 28.0, maxSlopeDeg: 40, priority: 2, exclusionRadius: 2.0 }
      ]
    },
    {
      id: "trees_valley",
      kind: "poissonScatter",
      inputs: ["biomes"],
      assetId: "oak_tree",
      biomeId: "valley_forest",
      minDistance: 5.0,
      density: 0.03,
      seedOffset: 1
    },
    {
      id: "trees_alpine",
      kind: "poissonScatter",
      inputs: ["biomes"],
      assetId: "pine_tree",
      biomeId: "alpine_pine",
      minDistance: 5.0,
      density: 0.03,
      seedOffset: 2
    },
    { id: "water", kind: "waterExclude", inputs: ["trees_valley", "trees_alpine"], waterLevel: 4.0, shoreMargin: 0.75 },
    { id: "filter", kind: "slopeMoistureFilter", inputs: ["water"], maxSlopeDeg: 38, minMoisture: 0.1 },
    { id: "merge", kind: "mergeInstancedChunks", inputs: ["filter"] }
  ];

  return new PcgBiomeGraph({
    seed,
    bounds: { minX: -64, minZ: -64, maxX: 64, maxZ: 64 },
    chunkSize: 32,
    heightAt,
    moistureAt,
    nodes
  });
}

describe("PcgBiomeGraph — Deterministic PCG DAG, Exclusions, WGSL & Spline Structures", () => {
  it("produces bit-identical deterministic output for the same seed and caches clean chunks", () => {
    const g1 = createStandardBiomeGraph(2026);
    const g2 = createStandardBiomeGraph(2026);
    const g3 = createStandardBiomeGraph(9999);

    const r1 = g1.cook();
    const r2 = g2.cook();
    const r3 = g3.cook();

    expect(r1.complete).toBe(true);
    expect(r1.cookedChunkKeys).toHaveLength(16);
    expect(r1.merged.totalInstances).toBeGreaterThan(40);
    expect(r1.merged.checksum).toBe(r2.merged.checksum);
    expect(r1.merged.totalInstances).toBe(r2.merged.totalInstances);

    for (const assetId of Object.keys(r1.merged.batches)) {
      const m1 = r1.merged.batches[assetId]!.matrices;
      const m2 = r2.merged.batches[assetId]!.matrices;
      expect(m1.length).toBe(m2.length);
      for (let i = 0; i < m1.length; i++) {
        expect(m1[i]).toBe(m2[i]);
      }
    }

    expect(r3.merged.checksum).not.toBe(r1.merged.checksum);

    // Re-cooking an unchanged graph hits the (seed, chunkKey, upstreamHash) cache.
    const cached = g1.cook();
    expect(cached.cookedChunkKeys).toHaveLength(0);
    expect(cached.skippedChunkKeys).toHaveLength(16);
    for (const ch of cached.chunks.values()) {
      expect(ch.cookCount).toBe(1);
    }
  });

  it("spawns ZERO scattered trees inside carved spline road corridors or below water level", () => {
    const roadPts: readonly PcgVec3[] = [[-64, 0, 0], [64, 0, 0]];
    const halfWidth = 6;
    const exclusionPadding = 1.5;
    const waterLevel = 5.0;
    const shoreMargin = 0.75;

    const graph = new PcgBiomeGraph({
      seed: 777,
      bounds: { minX: -64, minZ: -64, maxX: 64, maxZ: 64 },
      chunkSize: 32,
      // Slopes smoothly from y = 0 at z = -64 up to y = 18 at z = +64, with hills across X.
      heightAt: (x, z) => 9 + z * 0.14 + Math.sin(x * 0.08) * 2.5,
      nodes: [
        {
          id: "highway",
          kind: "splineRoadCarve",
          points: roadPts,
          halfWidth,
          shoulderWidth: 3,
          exclusionPadding,
          elevationMode: "splineY"
        },
        { id: "sample", kind: "heightfieldSample", inputs: ["highway"] },
        {
          id: "forest",
          kind: "poissonScatter",
          inputs: ["sample"],
          assetId: "spruce",
          minDistance: 4.0,
          density: 0.05
        },
        { id: "water", kind: "waterExclude", inputs: ["forest"], waterLevel, shoreMargin },
        { id: "merge", kind: "mergeInstancedChunks", inputs: ["water"] }
      ]
    });

    // Verify road carving flattens road centerline to spline Y = 0 and blends outside.
    expect(graph.sampleCarvedHeight(0, 0)).toBeCloseTo(0, 5);
    expect(graph.sampleCarvedHeight(20, 4)).toBeCloseTo(0, 5);
    expect(graph.sampleCarvedHeight(0, 30)).toBeGreaterThan(10);

    const res = graph.cook();
    const allPts = [...res.chunks.values()].flatMap((c) => c.points);
    expect(allPts.length).toBeGreaterThan(60);

    let northOfRoad = 0;
    let southOfRoad = 0;
    for (const p of allPts) {
      const [x, y, z] = p.position;
      const distToRoad = pointToSegmentDist2D(x, z, roadPts[0]!, roadPts[1]!);
      expect(distToRoad).toBeGreaterThan(halfWidth + exclusionPadding - 1e-6);
      expect(y).toBeGreaterThan(waterLevel + shoreMargin);
      if (z > 0) northOfRoad++;
      else southOfRoad++;
    }
    // Multi-seed Bridson populates both sides of the bisecting road where above water.
    expect(northOfRoad).toBeGreaterThan(15);
    expect(southOfRoad).toBeGreaterThan(5);
  });

  it("strictly honors Poisson-disc minimum spacing within and across chunk boundaries", () => {
    const minDistance = 5.5;
    const graph = new PcgBiomeGraph({
      seed: 1337,
      bounds: { minX: -48, minZ: -48, maxX: 48, maxZ: 48 },
      chunkSize: 32,
      heightAt: () => 12,
      nodes: [
        {
          id: "trees",
          kind: "poissonScatter",
          assetId: "birch",
          minDistance,
          density: 0.08
        },
        { id: "merge", kind: "mergeInstancedChunks", inputs: ["trees"] }
      ]
    });

    const res = graph.cook();
    const pts = [...res.chunks.values()].flatMap((c) => c.points);
    expect(pts.length).toBeGreaterThan(80);
    // [-48, 48] spans chunk indices -2, -1, 0, 1 on both axes (4x4 = 16 chunks).
    expect(res.merged.batches["birch"]!.chunkKeys.length).toBe(16);

    let observedMin = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!.position;
      for (let j = i + 1; j < pts.length; j++) {
        const b = pts[j]!.position;
        const d = Math.hypot(a[0] - b[0], a[2] - b[2]);
        if (d < observedMin) observedMin = d;
      }
    }
    expect(observedMin).toBeGreaterThanOrEqual(minDistance - 1e-5);
  });

  it("DualOwnerExclusionMask preserves road/water/building blockers when one biome is edited", () => {
    const mask = new DualOwnerExclusionMask();
    mask.registerSplineBlocker("road_1", "road", [[-40, 0, 0], [40, 0, 0]], 4, 1);
    mask.registerSplineBlocker("river_1", "river", [[0, 0, -40], [0, 0, 40]], 3, 0.5);
    mask.registerBoxBlocker("barn", "building", { minX: 15, minZ: 15, maxX: 25, maxZ: 25 }, 1);
    mask.registerCircleBlocker("well", "custom", -20, -20, 4);
    mask.setWaterLevel(2.0, 0.5);

    mask.claimBiomePoint("forest", -15, 15, 3);
    mask.claimBiomePoint("meadow", 30, -25, 3);

    expect(mask.queryPoint(-15, 15, 10, "meadow").biomeConflict).toBe(true);
    expect(mask.queryPoint(-15, 15, 10, "forest").biomeConflict).toBe(false);
    expect(mask.queryPoint(10, 0, 10, "forest").blockerKind).toBe("road");
    expect(mask.queryPoint(0, 20, 10, "forest").blockerKind).toBe("river");
    expect(mask.queryPoint(20, 20, 10, "forest").blockerKind).toBe("building");
    expect(mask.queryPoint(-20, -20, 10, "forest").blockerKind).toBe("custom");
    expect(mask.queryPoint(30, 30, 2.0, "forest").blockerKind).toBe("water");

    // Editing/clearing one biome clears ONLY its claims — all infrastructure blockers remain active.
    mask.clearBiomeOwner("forest");
    expect(mask.queryPoint(-15, 15, 10, "meadow").biomeConflict).toBe(false);
    expect(mask.queryPoint(30, -25, 10, "forest").biomeConflict).toBe(true);
    expect(mask.isExcluded(10, 0, 10, "forest")).toBe(true);
    expect(mask.isExcluded(0, 20, 10, "forest")).toBe(true);
    expect(mask.isExcluded(20, 20, 10, "forest")).toBe(true);
    expect(mask.isExcluded(30, 30, 1.5, "forest")).toBe(true);

    // End-to-end graph edit: widening a biome band and recooking still spawns ZERO trees on road/water.
    const graph = createStandardBiomeGraph(101);
    graph.cook();
    graph.updateNode("biomes", {
      id: "biomes",
      kind: "biomeBands",
      inputs: ["height"],
      bands: [
        { id: "valley_forest", minElevation: -10, maxElevation: 50, maxSlopeDeg: 85, priority: 2 },
        { id: "alpine_pine", minElevation: 12.0, maxElevation: 28.0, priority: 1 }
      ]
    });
    const recook = graph.cook();
    for (const ch of recook.chunks.values()) {
      for (const p of ch.points) {
        const q = graph.getExclusionMask().queryPoint(p.position[0], p.position[2], p.position[1], p.biomeId);
        expect(q.blockerId).toBeNull();
        expect(q.splineSdf).toBeGreaterThan(0);
        expect(p.position[1]).toBeGreaterThan(4.75);
      }
    }
  });

  it("partialCook recooks ONLY intersecting chunks, honors frame budgets, and applies sparse placementEdits", () => {
    const graph = createStandardBiomeGraph(314);
    const initial = graph.cook();
    expect(initial.cookedChunkKeys).toHaveLength(16);

    // Edit terrain strictly inside chunk "0,0" ([0, 32] x [0, 32]).
    const singleDirty: PcgBounds2D = { minX: 4, minZ: 4, maxX: 24, maxZ: 24 };
    graph.setHeightSampler((x, z) => 10 + Math.sin(x * 0.055) * 4 + Math.cos(z * 0.045) * 4);
    const partial = graph.partialCook(singleDirty);

    expect(partial.complete).toBe(true);
    expect(partial.cookedChunkKeys).toEqual(["0,0"]);
    expect(partial.skippedChunkKeys).toHaveLength(15);
    expect(partial.chunks.get("0,0")!.cookCount).toBe(2);
    for (const key of partial.skippedChunkKeys) {
      expect(partial.chunks.get(key)!.cookCount).toBe(1);
    }

    // Budgeted partialCook across 4 intersecting chunks drains incrementally via maxChunks.
    const quadDirty: PcgBounds2D = { minX: -10, minZ: -10, maxX: 10, maxZ: 10 };
    const step1 = graph.partialCook(quadDirty, { maxChunks: 2 });
    expect(step1.cookedChunkKeys).toHaveLength(2);
    expect(step1.pendingChunkKeys).toHaveLength(2);
    expect(step1.complete).toBe(false);

    const step2 = graph.partialCook(undefined, { maxChunks: 2 });
    expect(step2.cookedChunkKeys).toHaveLength(2);
    expect(step2.pendingChunkKeys).toHaveLength(0);
    expect(step2.complete).toBe(true);

    // Simulated frameBudgetMs stops after exceeding budget and finishes on next frame.
    let fakeMs = 0;
    const budgetStep = graph.partialCook(quadDirty, {
      frameBudgetMs: 12,
      now: () => {
        fakeMs += 7;
        return fakeMs;
      }
    });
    expect(budgetStep.cookedChunkKeys.length).toBeGreaterThanOrEqual(1);
    expect(budgetStep.cookedChunkKeys.length).toBeLessThan(4);
    expect(budgetStep.complete).toBe(false);
    const finished = graph.partialCook(undefined, { frameBudgetMs: 1000 });
    expect(finished.complete).toBe(true);

    // Sparse manual placementEdits: add, remove, and move touch only intersecting chunk.
    graph.addPlacementEdit({
      kind: "add",
      id: "hero_oak",
      assetId: "hero_tree",
      position: [12, 0, 12],
      yawRad: 0.7,
      scale: 1.5,
      snapToTerrain: true
    });
    const afterAdd = graph.partialCook();
    expect(afterAdd.cookedChunkKeys).toEqual(["0,0"]);
    const heroBatch = afterAdd.merged.batches["hero_tree"];
    expect(heroBatch?.instanceCount).toBe(1);
    const heroPoint = afterAdd.chunks.get("0,0")!.points.find((p) => p.id === "manual:hero_oak");
    expect(heroPoint).toBeDefined();
    expect(heroPoint!.position[1]).toBeCloseTo(graph.sampleCarvedHeight(12, 12), 5);

    graph.addPlacementEdit({ kind: "move", x: 12, z: 12, radius: 1, to: [18, 25, 18], assetId: "hero_tree" });
    const afterMove = graph.partialCook();
    const moved = afterMove.chunks.get("0,0")!.points.find((p) => p.id === "manual:hero_oak");
    expect(moved!.position).toEqual([18, 25, 18]);

    graph.addPlacementEdit({ kind: "remove", x: 18, z: 18, radius: 1, assetId: "hero_tree" });
    const afterRemove = graph.partialCook();
    expect(afterRemove.merged.batches["hero_tree"]).toBeUndefined();
  });

  it("compilePcgFieldToWgsl emits valid @compute WGSL matching CPU predicate evaluation", () => {
    const ast: PcgFieldNode = {
      kind: "and",
      children: [
        { kind: "elevation", min: 5, max: 35 },
        { kind: "slope", maxDeg: 32 },
        { kind: "splineSdf", minDistance: 1.5 },
        {
          kind: "or",
          children: [
            { kind: "smoothstep", edge0: 0.25, edge1: 0.75, input: { kind: "moisture" } },
            { kind: "noise", frequency: 0.08, seed: 42, octaves: 3, threshold: 0.55 }
          ]
        }
      ]
    };

    const compiled = compilePcgFieldToWgsl(ast, {
      workgroupSize: 64,
      entryPoint: "pcg_biome_compute",
      threshold: 0.45
    });

    assertBalancedWgsl(compiled.wgsl);
    expect(compiled.entryPoint).toBe("pcg_biome_compute");
    expect(compiled.workgroupSize).toBe(64);
    expect(compiled.bindings).toHaveLength(5);
    expect(compiled.wgsl).toContain("@compute @workgroup_size(64, 1, 1)");
    expect(compiled.wgsl).toContain("fn pcg_biome_compute(@builtin(global_invocation_id) gid: vec3<u32>)");
    expect(compiled.wgsl).toContain("struct PcgInstanceMatrix");
    expect(compiled.wgsl).toContain("atomicAdd(&counter.count, 1u)");
    expect(compiled.wgsl).toContain("fn pcg_eval_field(p: PcgCandidatePoint, splineSdf: f32) -> f32");
    expect(compiled.predicateExpression).toContain("pcg_smoothstep(0.25, 0.75, p.moisture)");
    expect(compiled.predicateExpression).toContain("pcg_noise2d(p.position.x, p.position.z,");
    expect(compiled.predicateExpression).toContain("(splineSdf >= 1.5)");

    // Deterministic hash
    expect(compilePcgFieldToWgsl(ast, { workgroupSize: 64, entryPoint: "pcg_biome_compute", threshold: 0.45 }).astHash)
      .toBe(compiled.astHash);

    // Evaluate WGSL lowered expression via exact f32 mirror and assert bit-identical match with evaluatePcgField.
    const f32 = Math.fround;
    const wgslEvalMirror = (ctx: PcgFieldSampleContext): number => {
      const eOk = f32(ctx.elevation) >= f32(5) && f32(ctx.elevation) <= f32(35) ? f32(1) : f32(0);
      const sOk = f32(ctx.slopeDeg) <= f32(32) ? f32(1) : f32(0);
      const rOk = f32(ctx.splineSdf) >= f32(1.5) ? f32(1) : f32(0);
      const t = Math.max(0, Math.min(1, f32(f32(f32(ctx.moisture) - f32(0.25)) / f32(f32(0.75) - f32(0.25)))));
      const moistSmooth = f32(f32(t * t) * f32(f32(3) - f32(f32(2) * t)));
      const n = pcgNoise2D(ctx.x, ctx.z, 0.08, 42, 3);
      const noiseMask = n >= f32(0.55) ? f32(1) : f32(0);
      return f32(Math.min(Math.min(Math.min(eOk, sOk), rOk), Math.max(moistSmooth, noiseMask)));
    };

    const samples: PcgFieldSampleContext[] = [
      { x: 10, z: 20, elevation: 14, slopeDeg: 12, moisture: 0.5, splineSdf: 8.0 },
      { x: -12, z: 7, elevation: 2, slopeDeg: 5, moisture: 0.9, splineSdf: 12.0 },
      { x: 4, z: -9, elevation: 18, slopeDeg: 48, moisture: 0.8, splineSdf: 9.0 },
      { x: 25, z: 30, elevation: 18, slopeDeg: 10, moisture: 0.8, splineSdf: -1.0 },
      { x: -33, z: -17, elevation: 22, slopeDeg: 15, moisture: 0.1, splineSdf: 4.0 }
    ];
    for (let i = 0; i < 20; i++) {
      samples.push({
        x: (i - 10) * 3.75,
        z: (i * 2 - 15) * 2.5,
        elevation: 6 + (i % 7) * 4,
        slopeDeg: (i * 5) % 40,
        moisture: (i % 10) * 0.1,
        splineSdf: (i % 5) - 1
      });
    }

    for (const ctx of samples) {
      const cpuVal = evaluatePcgField(ast, ctx);
      const gpuMirror = wgslEvalMirror(ctx);
      expect(cpuVal).toBe(gpuMirror);
    }

    // Specific expected semantics for smoothstep and predicate gates
    const smoothAst: PcgFieldNode = { kind: "smoothstep", edge0: 0.25, edge1: 0.75, input: { kind: "moisture" } };
    expect(evaluatePcgField(smoothAst, samples[0]!)).toBe(f32(0.5)); // exact smoothstep midpoint
    expect(evaluatePcgField(smoothAst, { ...samples[0]!, moisture: 0.25 })).toBe(0);
    expect(evaluatePcgField(smoothAst, { ...samples[0]!, moisture: 0.75 })).toBe(1);
    expect(evaluatePcgField(ast, samples[0]!)).toBeGreaterThanOrEqual(f32(0.5));
    expect(evaluatePcgField(ast, samples[1]!)).toBe(0); // below min elevation
    expect(evaluatePcgField(ast, samples[2]!)).toBe(0); // slope too steep
    expect(evaluatePcgField(ast, samples[3]!)).toBe(0); // inside spline corridor
    expect(pcgHash2u(3, -5, 42)).toBe(pcgHash2u(3, -5, 42));
  });

  it("terrain-fitted fences keep posts strictly vertical on sloped hills while shearing rails along terrain grade", () => {
    const slopeX = 0.45;
    const slopeZ = 0.25;
    const hillHeight = (x: number, z: number): number => 10 + slopeX * x + slopeZ * z;
    const railHeights = [0.5, 1.1];
    const railThickness = 0.12;

    const graph = new PcgBiomeGraph({
      seed: 55,
      bounds: { minX: -32, minZ: -32, maxX: 32, maxZ: 32 },
      chunkSize: 32,
      heightAt: hillHeight,
      nodes: [
        {
          id: "hill_fence",
          kind: "terrainFittedFence",
          points: [[-20, 0, -10], [20, 0, 10]],
          structureKind: "fence",
          postSpacing: 4.0,
          postHeight: 1.5,
          railHeights,
          railWidth: 0.08,
          railThickness,
          postAssetId: "wood_post",
          railAssetId: "wood_rail"
        },
        {
          id: "road_lamps",
          kind: "terrainFittedFence",
          points: [[-16, 0, 0], [16, 0, 0]],
          structureKind: "lamps",
          postSpacing: 8.0,
          lateralOffset: 4.0,
          side: "both",
          postAssetId: "street_lamp"
        },
        {
          id: "path_stones",
          kind: "pointScatterOnPath",
          points: [[-12, 0, 12], [12, 0, 12]],
          spacing: 4.0,
          assetId: "mile_marker"
        },
        {
          id: "valley_bridge",
          kind: "terrainFittedFence",
          points: [[-10, 0, -20], [10, 0, -20]],
          structureKind: "bridge",
          postSpacing: 5.0,
          deckElevation: 16.0,
          postAssetId: "bridge_pier",
          railAssetId: "bridge_deck"
        },
        { id: "merge", kind: "mergeInstancedChunks", inputs: ["hill_fence", "road_lamps", "path_stones", "valley_bridge"] }
      ]
    });

    // Confirm hill actually has a steep ~27° slope!
    expect(graph.sampleSlopeDeg(0, 0)).toBeGreaterThan(25);

    const res = graph.cook();
    const allPts = [...res.chunks.values()].flatMap((c) => c.points);
    const posts = allPts.filter((p) => p.assetId === "wood_post");
    const rails = allPts.filter((p) => p.assetId === "wood_rail");
    const lamps = allPts.filter((p) => p.assetId === "street_lamp");
    const markers = allPts.filter((p) => p.assetId === "mile_marker");

    expect(posts.length).toBeGreaterThanOrEqual(10);
    expect(rails.length).toBe((posts.length - 1) * railHeights.length);
    expect(lamps.length).toBe(10); // 5 stations * 2 sides
    expect(markers.length).toBe(7); // 24 m / 4 m + 1

    // Every fence post and lamp post stays strictly vertical (worldUp = [0, 1, 0])!
    for (const post of [...posts, ...lamps]) {
      const m = post.matrix;
      expect(post.normal).toEqual([0, 1, 0]);
      expect(m[1]).toBeCloseTo(0, 6);
      expect(m[5]).toBeCloseTo(1, 6);
      expect(m[9]).toBeCloseTo(0, 6);
      expect(post.position[1]).toBeCloseTo(hillHeight(post.position[0], post.position[2]), 5);
    }

    // Expected terrain grade along direction [40, 20] -> unit [2/sqrt(5), 1/sqrt(5)]
    const expectedGrade = (slopeX * 40 + slopeZ * 20) / Math.hypot(40, 20);
    for (const rail of rails) {
      const m = rail.matrix;
      // Vertical rail cross-section (column 1 = [0, railThickness, 0]) meets vertical posts flush!
      expect(m[1]).toBeCloseTo(0, 6);
      expect(m[5]).toBeCloseTo(railThickness, 6);
      expect(m[9]).toBeCloseTo(0, 6);
      // Forward column 2 = [dx, dy, dz] shears cleanly along terrain grade!
      const hLen = Math.hypot(m[2]!, m[10]!);
      expect(rail.grade).toBeCloseTo(expectedGrade, 5);
      expect(m[6]! / hLen).toBeCloseTo(expectedGrade, 5);
    }

    // Direct matrix sanity check for buildShearedRailMatrix3x4 endpoints & buildInstanceMatrix3x4.
    const p0: PcgVec3 = [0, 10, 0];
    const p1: PcgVec3 = [4, 12, 0];
    const sh = buildShearedRailMatrix3x4(p0, p1, 0.1, 0.15);
    expect(sh.grade).toBeCloseTo(0.5, 6);
    expect(sh.matrix[3]! - 0.5 * sh.matrix[2]!).toBeCloseTo(p0[0], 6);
    expect(sh.matrix[7]! - 0.5 * sh.matrix[6]!).toBeCloseTo(p0[1], 6);
    expect(sh.matrix[3]! + 0.5 * sh.matrix[2]!).toBeCloseTo(p1[0], 6);
    expect(sh.matrix[7]! + 0.5 * sh.matrix[6]!).toBeCloseTo(p1[1], 6);

    const upright = buildInstanceMatrix3x4([1, 2, 3], 0.5, 2, [0.5, 0.866, 0], 0);
    expect([upright[1], upright[5], upright[9]]).toEqual([0, 2, 0]);

    // Bridge piers stay vertical on sloped ground while deck spans stay level at deckElevation.
    const piers = allPts.filter((p) => p.assetId === "bridge_pier");
    const decks = allPts.filter((p) => p.assetId === "bridge_deck");
    expect(piers.length).toBe(5);
    expect(decks.length).toBe(4);
    for (const pier of piers) {
      expect([pier.matrix[1], pier.matrix[5], pier.matrix[9]]).toEqual([0, 1, 0]);
    }
    for (const deck of decks) {
      expect(deck.kind).toBe("deck");
      expect(deck.position[1]).toBeCloseTo(16.0, 5);
      expect(deck.grade).toBeCloseTo(0, 6);
    }
  });

  it("enforces RangeError guards on invalid graph, DAG, AST, exclusion, and cook inputs", () => {
    const validBounds: PcgBounds2D = { minX: 0, minZ: 0, maxX: 64, maxZ: 64 };

    expect(() => new PcgBiomeGraph({ seed: Number.NaN, bounds: validBounds })).toThrow(RangeError);
    expect(() => new PcgBiomeGraph({ bounds: validBounds, chunkSize: 0 })).toThrow(RangeError);
    expect(() => new PcgBiomeGraph({ bounds: { minX: 10, minZ: 0, maxX: 10, maxZ: 20 } })).toThrow(RangeError);

    const g = new PcgBiomeGraph({ bounds: validBounds });
    expect(() => g.addNode({ id: "", kind: "heightfieldSample" })).toThrow(RangeError);
    expect(() => g.addNode({ id: "s", kind: "poissonScatter", assetId: "tree", minDistance: 0 })).toThrow(RangeError);
    expect(() => g.addNode({ id: "r", kind: "splineRoadCarve", points: [[0, 0, 0]], halfWidth: 4 })).toThrow(RangeError);
    expect(() => g.addNode({ id: "r2", kind: "splineRoadCarve", points: [[0, 0, 0], [10, 0, 0]], halfWidth: -1 })).toThrow(RangeError);
    expect(() => g.addNode({ id: "w", kind: "waterExclude", waterLevel: 0, shoreMargin: -2 })).toThrow(RangeError);
    expect(() => g.addNode({ id: "f", kind: "slopeMoistureFilter", minSlopeDeg: 40, maxSlopeDeg: 20 })).toThrow(RangeError);
    expect(() => g.addNode({ id: "f2", kind: "slopeMoistureFilter", maxSlopeDeg: 120 })).toThrow(RangeError);
    expect(() => g.addNode({ id: "b", kind: "biomeBands", bands: [] })).toThrow(RangeError);
    expect(() => g.addNode({ id: "fn", kind: "terrainFittedFence", points: [[0, 0, 0], [5, 0, 0]], postSpacing: 0 })).toThrow(RangeError);

    // Duplicate ID, missing upstream, and cyclic DAG detection.
    g.addNode({ id: "a", kind: "heightfieldSample", inputs: ["b"] });
    expect(() => g.addNode({ id: "a", kind: "heightfieldSample" })).toThrow(RangeError);
    expect(() => g.cook()).toThrow(RangeError); // missing "b"
    g.addNode({ id: "b", kind: "heightfieldSample", inputs: ["a"] });
    expect(() => g.cook()).toThrow(RangeError); // cycle a <-> b

    // Invalid partialCook & budgets
    const cleanGraph = new PcgBiomeGraph({ bounds: validBounds });
    expect(() => cleanGraph.partialCook({ minX: 20, minZ: 0, maxX: 10, maxZ: 10 })).toThrow(RangeError);
    expect(() => cleanGraph.cook({ frameBudgetMs: 0 })).toThrow(RangeError);
    expect(() => cleanGraph.cook({ maxChunks: -1 })).toThrow(RangeError);

    // Invalid Field-AST & WGSL compilation guards
    expect(() => compilePcgFieldToWgsl({ kind: "smoothstep", edge0: 1, edge1: 1, input: { kind: "moisture" } })).toThrow(RangeError);
    expect(() => compilePcgFieldToWgsl({ kind: "noise", frequency: 0 })).toThrow(RangeError);
    expect(() => compilePcgFieldToWgsl({ kind: "noise", frequency: 1, octaves: 12 })).toThrow(RangeError);
    expect(() => compilePcgFieldToWgsl({ kind: "and", children: [] })).toThrow(RangeError);
    expect(() => compilePcgFieldToWgsl({ kind: "or", children: [] })).toThrow(RangeError);
    expect(() => compilePcgFieldToWgsl({ kind: "elevation" }, { workgroupSize: 0 })).toThrow(RangeError);
    expect(() => compilePcgFieldToWgsl({ kind: "elevation" }, { workgroupSize: 512 })).toThrow(RangeError);
    expect(() => compilePcgFieldToWgsl({ kind: "elevation" }, { entryPoint: "123bad" })).toThrow(RangeError);

    // Invalid DualOwnerExclusionMask guards
    const mask = new DualOwnerExclusionMask();
    expect(() => mask.registerSplineBlocker("", "road", [[0, 0, 0], [1, 0, 0]], 2)).toThrow(RangeError);
    expect(() => mask.registerCircleBlocker("c", "building", 0, 0, 0)).toThrow(RangeError);
    expect(() => mask.registerBoxBlocker("b", "building", { minX: 5, minZ: 0, maxX: 2, maxZ: 10 })).toThrow(RangeError);
  });
});
