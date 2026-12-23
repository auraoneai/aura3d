import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  LENS_RAIN_GLSL,
  LENS_RAIN_MIST_GLSL,
  LENS_RAIN_MIST_WGSL,
  LENS_RAIN_WGSL,
  LensRainPass,
  OCCLUDED_RAIN_COMPUTE_WGSL,
  OCCLUDED_RAIN_FRAGMENT_WGSL,
  OCCLUDED_RAIN_STANDALONE_FRAGMENT_GLSL,
  OCCLUDED_RAIN_STANDALONE_VERTEX_GLSL,
  OCCLUDED_RAIN_VERTEX_WGSL,
  OccludedRainField,
  createLensRainPass,
  createOccludedRainShaderSpec
} from "../../../packages/rendering/src/world/weather/OccludedRainAndLens.js";

import {
  SEASON_PROFILES,
  SNOW_ACCUMULATION_FRAGMENT_WGSL,
  SNOW_ACCUMULATION_STANDALONE_FRAGMENT_GLSL,
  SNOW_ACCUMULATION_STANDALONE_VERTEX_GLSL,
  SNOW_ACCUMULATION_VERTEX_WGSL,
  SNOW_FOOTPRINT_PINGPONG_COMPUTE_WGSL,
  SnowAccumulationSystem,
  WEATHER_SEASONS,
  createSnowAccumulationShaderSpec,
  sampleSeasonMorph,
  seasonToPhase
} from "../../../packages/rendering/src/world/weather/SnowAccumulationField.js";

import {
  HEAT_HAZE_GLSL,
  HEAT_HAZE_WGSL,
  HeatHazePass,
  LIGHTNING_BOLT_FRAGMENT_WGSL,
  LIGHTNING_BOLT_STANDALONE_FRAGMENT_GLSL,
  LIGHTNING_BOLT_STANDALONE_VERTEX_GLSL,
  LIGHTNING_BOLT_VERTEX_WGSL,
  TORNADO_FUNNEL_FRAGMENT_WGSL,
  TORNADO_FUNNEL_STANDALONE_FRAGMENT_GLSL,
  TORNADO_FUNNEL_STANDALONE_VERTEX_GLSL,
  TORNADO_FUNNEL_VERTEX_WGSL,
  VolumetricTornadoSystem,
  buildLightningRibbonMesh,
  createHeatHazePass,
  createLightningShaderSpec,
  createVolumetricTornadoShaderSpec,
  generateLightningBolt
} from "../../../packages/rendering/src/world/weather/BranchingLightning.js";

import {
  AEOLIAN_SURFACE_FRAGMENT_WGSL,
  AEOLIAN_SURFACE_STANDALONE_FRAGMENT_GLSL,
  AEOLIAN_SURFACE_STANDALONE_VERTEX_GLSL,
  AEOLIAN_SURFACE_VERTEX_WGSL,
  AEOLIAN_WIND_EXPOSURE_COMPUTE_WGSL,
  AeolianSurfaceSystem,
  DEFAULT_FLOWER_SPECIES,
  FLOWER_MEADOW_CULL_COMPUTE_WGSL,
  FLOWER_MEADOW_FRAGMENT_WGSL,
  FLOWER_MEADOW_STANDALONE_FRAGMENT_GLSL,
  FLOWER_MEADOW_STANDALONE_VERTEX_GLSL,
  FLOWER_MEADOW_TILE_GRID,
  FLOWER_MEADOW_TOTAL_TILES,
  FLOWER_MEADOW_VERTEX_WGSL,
  FlowerMeadowField,
  createAeolianSurfaceShaderSpec,
  createFlowerMeadowShaderSpec
} from "../../../packages/rendering/src/world/weather/AeolianSandAndFlowers.js";

function findGlslangValidator(): string | null {
  try {
    const bin = execFileSync("which", ["glslangValidator"], { encoding: "utf8" }).trim();
    return bin || null;
  } catch {
    return null;
  }
}

const GLSLANG_BIN = findGlslangValidator();

function validateGlslStage(source: string, stage: "vert" | "frag", label: string): void {
  expect(source, `${label}: missing #version 300 es`).toContain("#version 300 es");
  expect(source, `${label}: missing main()`).toMatch(/void\s+main\s*\(\s*\)/);
  if (!GLSLANG_BIN) return;

  const dir = mkdtempSync(join(tmpdir(), "aura3d-wp08-glsl-"));
  const filePath = join(dir, `${label}.${stage}`);
  try {
    writeFileSync(filePath, source, "utf8");
    execFileSync(GLSLANG_BIN, ["-S", stage, filePath], { encoding: "utf8", stdio: "pipe" });
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; message?: string };
    throw new Error(
      `glslangValidator failed for ${label}.${stage}:\n${err.stdout ?? ""}\n${err.stderr ?? ""}\n${err.message ?? ""}`
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function assertBalancedDelimiters(source: string, label: string): void {
  let braces = 0;
  let parens = 0;
  let brackets = 0;
  for (const ch of source) {
    if (ch === "{") braces += 1;
    else if (ch === "}") braces -= 1;
    else if (ch === "(") parens += 1;
    else if (ch === ")") parens -= 1;
    else if (ch === "[") brackets += 1;
    else if (ch === "]") brackets -= 1;
    expect(braces, `${label}: negative brace depth`).toBeGreaterThanOrEqual(0);
    expect(parens, `${label}: negative paren depth`).toBeGreaterThanOrEqual(0);
    expect(brackets, `${label}: negative bracket depth`).toBeGreaterThanOrEqual(0);
  }
  expect(braces, `${label}: unbalanced braces`).toBe(0);
  expect(parens, `${label}: unbalanced parens`).toBe(0);
  expect(brackets, `${label}: unbalanced brackets`).toBe(0);
}

function assertValidWgsl(
  source: string,
  kind: "compute" | "material-vertex" | "material-fragment" | "post-color" | "post-color-depth",
  label: string
): void {
  assertBalancedDelimiters(source, label);
  expect(source, `${label}: leaked GLSL #version`).not.toContain("#version");
  expect(source, `${label}: leaked GLSL sampler2D`).not.toContain("sampler2D");
  expect(source, `${label}: leaked GLSL gl_Position`).not.toContain("gl_Position");
  expect(source, `${label}: leaked GLSL inversesqrt`).not.toContain("inversesqrt");
  expect(source, `${label}: leaked GLSL atan(`).not.toMatch(/\batan\s*\(/);
  expect(source, `${label}: leaked GLSL mod(`).not.toMatch(/\bmod\s*\(/);

  if (kind === "compute") {
    expect(source).toMatch(/@compute\s+@workgroup_size\(/);
    expect(source).toMatch(/fn\s+cs_main\s*\(/);
  } else if (kind === "material-vertex") {
    expect(source).toContain("/* @aura3d-bindings */");
    expect(source).toMatch(/@vertex\s+fn\s+vs_main\s*\(/);
    expect(source).toContain("@builtin(position)");
  } else if (kind === "material-fragment") {
    expect(source).toContain("/* @aura3d-bindings */");
    expect(source).toMatch(/@fragment\s+fn\s+fs_main\s*\(/);
    expect(source).toContain("@location(0) vec4<f32>");
  } else if (kind === "post-color") {
    expect(source).toMatch(/@group\(0\)\s+@binding\(0\)\s+var<uniform>/);
    expect(source).toMatch(/@group\(0\)\s+@binding\(1\)\s+var\s+\w+:\s*sampler/);
    expect(source).toMatch(/@group\(0\)\s+@binding\(2\)\s+var\s+\w+:\s*texture_2d<f32>/);
    expect(source).toMatch(/@fragment\s+fn\s+fs_main\s*\(/);
  } else {
    expect(source).toMatch(/@group\(0\)\s+@binding\(0\)\s+var<uniform>/);
    expect(source).toMatch(/@group\(0\)\s+@binding\(1\)\s+var\s+\w+:\s*sampler/);
    expect(source).toMatch(/@group\(0\)\s+@binding\(2\)\s+var\s+\w+:\s*texture_2d<f32>/);
    expect(source).toMatch(/@group\(0\)\s+@binding\(3\)\s+var\s+\w+:\s*texture_2d<f32>/);
    expect(source).toMatch(/@fragment\s+fn\s+fs_main\s*\(/);
  }
}

// ============================================================================
// 1. Roof-Occluded Rain & Camera-Lens Raindrops
// ============================================================================

describe("WP-08: OccludedRainField & LensRainPass", () => {
  it("blocks rain streaks and ground splash rings underneath roofs/overhangs while permitting open-sky rain", () => {
    const rain = new OccludedRainField({
      occluded: true,
      count: 1024,
      heightMapSize: 128,
      worldExtent: 40,
      ceilingY: 20,
      groundY: 0,
      fallSpeed: 16,
      wind: [0.5, 0, 0.25],
      splashes: true,
      ripples: true,
      seed: 1337
    });

    // Register a wide roof canopy covering [-6..6] x [-6..6] at Y = 5.0 m and a circular umbrella at (12, 12) at Y = 3.2 m.
    rain.registerBoxOccluder({ minX: -6, maxX: 6, minZ: -6, maxZ: 6, roofY: 5.0 });
    rain.registerDiscOccluder({ centerX: 12, centerZ: 12, radius: 2.5, roofY: 3.2 });

    expect(rain.sampleRoofHeight(0, 0)).toBeCloseTo(5.0, 3);
    expect(rain.sampleRoofHeight(12, 12)).toBeCloseTo(3.2, 3);
    expect(rain.sampleRoofHeight(-14, -14)).toBeCloseTo(0.0, 3);

    // Points under the roof are occluded; points above the roof or in open sky are not.
    expect(rain.isOccluded(0, 1.5, 0)).toBe(true);
    expect(rain.isOccluded(0, 4.9, 0)).toBe(true);
    expect(rain.isOccluded(0, 6.0, 0)).toBe(false);
    expect(rain.isOccluded(-14, 0.5, -14)).toBe(false);

    // Step across multiple full fall cycles so both roof-impact and open-sky ground drops trigger splashes.
    let totalSplashes = 0;
    let sawOccludedDrops = false;
    let sawOpenSkyDrops = false;
    for (let step = 0; step < 30; step += 1) {
      const res = rain.step(0.08);
      totalSplashes += res.splashesTriggered;
      if (res.occludedDrops > 0) sawOccludedDrops = true;
      if (res.openSkyDrops > 0) sawOpenSkyDrops = true;

      // Invariant: NO raindrop in an occluded column may EVER penetrate below its roof overhang!
      for (let i = 0; i < rain.count; i += 1) {
        const drop = rain.sampleDrop(i);
        if (drop.occluded) {
          expect(drop.y).toBeGreaterThanOrEqual(drop.roofHeight - 1e-4);
        } else {
          expect(drop.y).toBeGreaterThanOrEqual(rain.groundY - 1e-4);
        }
      }
    }

    expect(sawOccludedDrops).toBe(true);
    expect(sawOpenSkyDrops).toBe(true);
    expect(totalSplashes).toBeGreaterThan(0);

    // Dry ground directly beneath the roof interior must have ZERO ground-level splash rings.
    expect(rain.countGroundSplashesNear(0, 0, 5.2)).toBe(0);
    // Open sky outside the roof has active ground splashes or ripples.
    const ripples = rain.getSplashRipples();
    expect(ripples.length).toBeGreaterThan(0);
    expect(ripples.some((r) => !r.onRoof && Math.abs(r.y - rain.groundY) < 0.05)).toBe(true);
  });

  it("is deterministic for identical seeds and supports callback heightmap baking", () => {
    const a = new OccludedRainField({ count: 256, heightMapSize: 32, seed: 9001 });
    const b = new OccludedRainField({ count: 256, heightMapSize: 32, seed: 9001 });
    const bake = (x: number, z: number): number => (x > 0 && z > 0 ? 6.5 : 0);
    a.bakeHeightMap(bake);
    b.bakeHeightMap(bake);

    a.step(0.1);
    b.step(0.1);
    expect(Array.from(a.dropPositions)).toEqual(Array.from(b.dropPositions));
    expect(a.sampleRoofHeight(4, 4)).toBeCloseTo(6.5, 3);
    expect(a.sampleRoofHeight(-4, -4)).toBeCloseTo(0, 3);
  });

  it("simulates deterministic volume-conserving lens droplet merging and wipeable condensation mist", () => {
    const passA = new LensRainPass({ intensity: 0.8, mist: 0.7, wind: [0.0, -0.25], mergingDrops: true, maxDroplets: 16, seed: 42 });
    const passB = new LensRainPass({ intensity: 0.8, mist: 0.7, wind: [0.0, -0.25], mergingDrops: true, maxDroplets: 16, seed: 42 });

    // Place two overlapping droplets with radii r1 = 0.02 and r2 = 0.03 and verify exact volume conservation.
    passA.clearDroplets();
    passB.clearDroplets();
    passA.addDroplet(0.5, 0.5, 0.02, 0, -0.05);
    passA.addDroplet(0.51, 0.51, 0.03, 0, -0.05);
    passB.addDroplet(0.5, 0.5, 0.02, 0, -0.05);
    passB.addDroplet(0.51, 0.51, 0.03, 0, -0.05);

    const summaryA = passA.step(0.016);
    const summaryB = passB.step(0.016);
    expect(summaryA.mergeEvents).toBe(1);
    expect(summaryA.activeDroplets).toBe(1);
    expect(summaryB.mergeEvents).toBe(1);

    const mergedA = passA.getDroplets()[0]!;
    const mergedB = passB.getDroplets()[0]!;
    const expectedRadius = Math.cbrt(0.02 ** 3 + 0.03 ** 3);
    expect(mergedA.radius).toBeCloseTo(expectedRadius, 5);
    expect(mergedA.mergedCount).toBe(1);
    expect(mergedA.u).toBeCloseTo(mergedB.u, 6);
    expect(mergedA.v).toBeCloseTo(mergedB.v, 6);

    // With mergingDrops disabled, the two droplets stay separate.
    const noMerge = new LensRainPass({ intensity: 0.8, mist: 0.6, mergingDrops: false, maxDroplets: 16, seed: 42 });
    noMerge.clearDroplets();
    noMerge.addDroplet(0.5, 0.5, 0.02, 0, 0);
    noMerge.addDroplet(0.51, 0.51, 0.03, 0, 0);
    const nmSummary = noMerge.step(0.016);
    expect(nmSummary.mergeEvents).toBe(0);
    expect(nmSummary.activeDroplets).toBe(2);

    // Interactive mist wiping clears mist locally while distant corners remain fogged.
    const beforeWipe = passA.sampleMist(0.25, 0.25);
    expect(beforeWipe).toBeGreaterThan(0.5);
    passA.wipeMist(0.25, 0.25, 0.12, 1.0);
    expect(passA.sampleMist(0.25, 0.25)).toBeLessThan(0.15);
    expect(passA.sampleMist(0.88, 0.88)).toBeGreaterThan(0.5);
  });

  it("enforces RangeError guards on invalid OccludedRainField and LensRainPass options", () => {
    expect(() => new OccludedRainField({ count: 10 })).toThrow(RangeError);
    expect(() => new OccludedRainField({ heightMapSize: 8 })).toThrow(RangeError);
    expect(() => new OccludedRainField({ worldExtent: -5 })).toThrow(RangeError);
    expect(() => new OccludedRainField({ ceilingY: 0, groundY: 5 })).toThrow(RangeError);
    expect(() => new OccludedRainField({ fallSpeed: 0 })).toThrow(RangeError);
    expect(() => new OccludedRainField({ wind: [NaN, 0, 0] })).toThrow(RangeError);

    const rain = new OccludedRainField({ count: 64, heightMapSize: 32 });
    expect(() => rain.registerBoxOccluder({ minX: 5, maxX: -5, minZ: 0, maxZ: 2, roofY: 3 })).toThrow(RangeError);
    expect(() => rain.registerDiscOccluder({ centerX: 0, centerZ: 0, radius: -1, roofY: 3 })).toThrow(RangeError);
    expect(() => rain.sampleDrop(999)).toThrow(RangeError);
    expect(() => rain.step(-0.1)).toThrow(RangeError);

    expect(() => new LensRainPass({ intensity: 1.5 })).toThrow(RangeError);
    expect(() => new LensRainPass({ mist: -0.2 })).toThrow(RangeError);
    expect(() => new LensRainPass({ maxDroplets: 2 })).toThrow(RangeError);
    expect(() => new LensRainPass({ wind: [Infinity, 0] })).toThrow(RangeError);
    const lens = new LensRainPass();
    expect(() => lens.addDroplet(2, 0.5, 0.02)).toThrow(RangeError);
    expect(() => lens.wipeMist(0.5, 0.5, 0)).toThrow(RangeError);
  });
});

// ============================================================================
// 2. Snow Accumulation, Ping-Pong Footprint Rim Normals & 4-Season Morph
// ============================================================================

describe("WP-08: SnowAccumulationSystem", () => {
  it("evaluates upward-normal snow cover with windward slope bias and zero cover on undersides", () => {
    const snow = new SnowAccumulationSystem({
      amount: 0.9,
      slopeBias: 0.7,
      windDirection: [1, 0, 0], // wind blows toward +X -> windward face has normal pointing toward -X
      season: "winter",
      resolution: 64,
      span: 32
    });

    const flatTop = snow.evaluateSurfaceCover([0, 1, 0]);
    const windwardSlope = snow.evaluateSurfaceCover([-0.6, 0.8, 0]);
    const leewardSlope = snow.evaluateSurfaceCover([0.6, 0.8, 0]);
    const overhang = snow.evaluateSurfaceCover([0, -1, 0]);

    expect(flatTop).toBeGreaterThan(0.8);
    expect(windwardSlope).toBeGreaterThan(leewardSlope);
    expect(overhang).toBe(0);
  });

  it("stamps persistent ping-pong snow footprints with recessed bowls, raised rims, tilted rim normals, and melt", () => {
    const snow = new SnowAccumulationSystem({
      amount: 0.85,
      trails: true,
      meltRate: 0.4,
      season: "spring",
      resolution: 128,
      span: 16,
      maxDepth: 0.3,
      rimHeight: 0.14
    });

    const initialBuf = snow.activeBufferIndex;
    snow.stampFootprint(0, 0, 1.0, 0.95);
    expect(snow.activeBufferIndex).not.toBe(initialBuf);

    // Center is depressed below ground (netHeight < 0), perimeter shoulder at r ~ 1.32 m is raised rim (netHeight > 0).
    const center = snow.sampleAt(0, 0);
    const rimPoint = snow.sampleAt(1.32, 0);
    const farUndisturbed = snow.sampleAt(6.5, 6.5);

    expect(center.depth).toBeGreaterThan(0.75);
    expect(center.netHeight).toBeLessThan(-0.15);
    expect(rimPoint.rim).toBeGreaterThan(0.45);
    expect(rimPoint.netHeight).toBeGreaterThan(0.03);
    expect(farUndisturbed.depth).toBe(0);
    expect(farUndisturbed.rim).toBe(0);

    // Raised rim inner wall (between cavity at x=0 and peak rim at x=1.32) tilts normal toward -X (into the bowl),
    // while outer rim slope (x ~ 1.55) tilts normal outward toward +X!
    const innerRimNormal = snow.computeFootprintNormal(0.95, 0);
    const outerRimNormal = snow.computeFootprintNormal(1.52, 0);
    expect(innerRimNormal[0]).toBeLessThan(-0.05);
    expect(outerRimNormal[0]).toBeGreaterThan(0.03);
    expect(Math.hypot(innerRimNormal[0], innerRimNormal[1], innerRimNormal[2])).toBeCloseTo(1, 5);

    // Stepping with melt reduces footprint depth over time and swaps ping-pong buffer cleanly.
    const depthBefore = snow.sampleAt(0, 0).depth;
    snow.step(0.4);
    const depthAfter = snow.sampleAt(0, 0).depth;
    expect(depthAfter).toBeLessThan(depthBefore);
  });

  it("performs smooth continuous 4-season weather morphing across spring, summer, autumn, and winter", () => {
    expect(WEATHER_SEASONS).toEqual(["spring", "summer", "autumn", "winter"]);
    expect(seasonToPhase("spring")).toBe(0);
    expect(seasonToPhase("summer")).toBe(1);
    expect(seasonToPhase("autumn")).toBe(2);
    expect(seasonToPhase("winter")).toBe(3);

    const summer = sampleSeasonMorph(1);
    const winter = sampleSeasonMorph(3);
    const autumnToWinter = sampleSeasonMorph(2.5);
    const wrapSpring = sampleSeasonMorph(4.0);
    const negWrapWinter = sampleSeasonMorph(-1.0);

    expect(summer.snowMultiplier).toBe(0);
    expect(winter.snowMultiplier).toBe(1);
    expect(autumnToWinter.snowMultiplier).toBeGreaterThan(SEASON_PROFILES.autumn.snowMultiplier);
    expect(autumnToWinter.snowMultiplier).toBeLessThan(SEASON_PROFILES.winter.snowMultiplier);
    expect(wrapSpring.snowMultiplier).toBeCloseTo(SEASON_PROFILES.spring.snowMultiplier, 6);
    expect(negWrapWinter.snowMultiplier).toBeCloseTo(SEASON_PROFILES.winter.snowMultiplier, 6);

    const sys = new SnowAccumulationSystem({ amount: 1.0, season: "winter" });
    expect(sys.effectiveSnowAmount).toBeCloseTo(1.0, 5);
    sys.setSeason("summer");
    expect(sys.effectiveSnowAmount).toBe(0);
    sys.setSeasonPhase(2.5);
    expect(sys.effectiveSnowAmount).toBeGreaterThan(0.3);
    expect(sys.effectiveSnowAmount).toBeLessThan(0.8);
  });

  it("enforces RangeError guards on invalid SnowAccumulationSystem inputs", () => {
    expect(() => new SnowAccumulationSystem({ amount: 2.0 })).toThrow(RangeError);
    expect(() => new SnowAccumulationSystem({ slopeBias: -0.1 })).toThrow(RangeError);
    expect(() => new SnowAccumulationSystem({ resolution: 8 })).toThrow(RangeError);
    expect(() => new SnowAccumulationSystem({ span: 0 })).toThrow(RangeError);
    expect(() => new SnowAccumulationSystem({ season: "monsoon" as never })).toThrow(RangeError);
    expect(() => sampleSeasonMorph(Number.NaN)).toThrow(RangeError);

    const sys = new SnowAccumulationSystem();
    expect(() => sys.stampFootprint(0, 0, -1, 0.5)).toThrow(RangeError);
    expect(() => sys.stampFootprint(0, 0, 1, 1.5)).toThrow(RangeError);
    expect(() => sys.step(-1)).toThrow(RangeError);
  });
});

// ============================================================================
// 3. 3D Branching Lightning, Volumetric Tornado & Rising Heat Haze
// ============================================================================

describe("WP-08: BranchingLightning, VolumetricTornadoSystem & HeatHazePass", () => {
  it("generates deterministic hierarchical 3D branching lightning bolts, thunder light curves, and scorch decals", () => {
    const boltA = generateLightningBolt({
      from: [0, 32, 0],
      to: [2, 0, -1],
      branches: 8,
      jitter: 0.28,
      subdivisions: 5,
      flashIntensity: 6.0,
      groundDecal: true,
      seed: 2026
    });
    const boltB = generateLightningBolt({
      from: [0, 32, 0],
      to: [2, 0, -1],
      branches: 8,
      jitter: 0.28,
      subdivisions: 5,
      flashIntensity: 6.0,
      groundDecal: true,
      seed: 2026
    });
    const boltDifferent = generateLightningBolt({
      from: [0, 32, 0],
      to: [2, 0, -1],
      branches: 8,
      seed: 7777
    });

    // Exact determinism on same seed, divergence on different seed.
    expect(Array.from(boltA.positions)).toEqual(Array.from(boltB.positions));
    expect(Array.from(boltA.radii)).toEqual(Array.from(boltB.radii));
    expect(Array.from(boltA.branchOrders)).toEqual(Array.from(boltB.branchOrders));
    expect(Array.from(boltA.positions)).not.toEqual(Array.from(boltDifferent.positions));

    // Main trunk starts at `from` and ends cleanly at `to`.
    expect(boltA.segments[0]!.start).toEqual([0, 32, 0]);
    expect(boltA.segments[boltA.mainTrunkCount - 1]!.end).toEqual([2, 0, -1]);

    // Recursive branch hierarchy invariants: valid parents, multi-order forks, tapering radius.
    expect(boltA.branchCount).toBe(8);
    expect(boltA.maxOrder).toBeGreaterThanOrEqual(2);
    for (const seg of boltA.segments) {
      if (seg.parentIndex >= 0) {
        const parent = boltA.segments[seg.parentIndex]!;
        expect(parent).toBeDefined();
        if (seg.branchOrder > parent.branchOrder) {
          expect(seg.radiusStart).toBeLessThan(parent.radiusStart);
        }
      }
      expect(seg.radiusStart).toBeGreaterThan(0);
      expect(seg.radiusEnd).toBeGreaterThan(0);
    }

    // Ribbon mesh builds finite indexed triangles.
    const ribbon = buildLightningRibbonMesh(boltA);
    expect(ribbon.vertexCount).toBe(boltA.segmentCount * 8);
    expect(ribbon.indexCount).toBe(boltA.segmentCount * 12);
    expect(ribbon.positions.every(Number.isFinite)).toBe(true);

    // Multi-stroke thunder flash curve & acoustic speed-of-sound delay (~1 s per 343 m).
    const peak = boltA.sampleFlashCurve(0.025, 343);
    const faded = boltA.sampleFlashCurve(0.95, 343);
    const expired = boltA.sampleFlashCurve(2.0, 343);
    expect(peak.boltAlpha).toBeGreaterThan(0.8);
    expect(peak.sheetFlashIntensity).toBeGreaterThan(2.0);
    expect(peak.directionalLightIntensity).toBeGreaterThan(2.0);
    expect(peak.thunderDelaySeconds).toBeCloseTo(1.0, 3);
    expect(faded.directionalLightIntensity).toBeLessThan(peak.directionalLightIntensity);
    expect(expired.boltAlpha).toBe(0);

    // Optional ground scorch decal spec.
    expect(boltA.groundDecal).not.toBeNull();
    expect(boltA.groundDecal!.position).toEqual([2, 0, -1]);
    const noDecal = generateLightningBolt({ from: [0, 20, 0], to: [0, 0, 0], groundDecal: false });
    expect(noDecal.groundDecal).toBeNull();
  });

  it("computes analytical Rankine vortex tangential swirl, inward radial suction, and updraft lift for VolumetricTornadoSystem", () => {
    const tornado = new VolumetricTornadoSystem({
      position: [10, 0, -5],
      height: 50,
      baseRadius: 4,
      topRadius: 20,
      swirlSpeed: 22,
      updraftSpeed: 14,
      inflowStrength: 10,
      debrisCount: 64,
      dustSkirt: true,
      bendAmplitude: 0 // disable bend for crisp analytical center checks
    });

    const sampleHeight = 10;
    const localR = tornado.sampleFunnelRadius(sampleHeight / 50);
    // Test a particle sitting right on the eyewall at +X from tornado center.
    const atEyewall = tornado.sampleVortexForce([10 + localR, sampleHeight, -5], 0);
    // Test a particle further outside at 3x eyewall radius.
    const farField = tornado.sampleVortexForce([10 + localR * 3, sampleHeight, -5], 0);

    // Azimuthal tangent at +X is strictly +Z (orthogonal to radial vector +X).
    expect(atEyewall.tangential[0]).toBeCloseTo(0, 5);
    expect(atEyewall.tangential[2]).toBeGreaterThan(15);
    // Radial inflow at +X points strictly inward (-X) toward funnel centerline!
    expect(atEyewall.radialInflow[0]).toBeLessThan(-4);
    expect(atEyewall.radialInflow[2]).toBeCloseTo(0, 5);
    // Updraft lifts particles strongly upward (+Y).
    expect(atEyewall.updraft).toBeGreaterThan(5);
    // Rankine 1/r decay: eyewall tangential speed exceeds far-field tangential speed.
    expect(Math.hypot(atEyewall.tangential[0], atEyewall.tangential[2])).toBeGreaterThan(
      Math.hypot(farField.tangential[0], farField.tangential[2])
    );

    // Stepping debris keeps all positions finite and advances particles smoothly.
    const initialSnap = Float32Array.from(tornado.debrisPositions);
    for (let i = 0; i < 15; i += 1) tornado.step(1 / 30);
    expect(tornado.debrisPositions.every(Number.isFinite)).toBe(true);
    expect(Array.from(tornado.debrisPositions)).not.toEqual(Array.from(initialSnap));
  });

  it("masks HeatHazePass strictly past startDistance and distinguishes horizon vs volume modes", () => {
    const horizonHaze = new HeatHazePass({
      strength: 0.018,
      riseSpeed: 1.6,
      startDistance: 20,
      fadeRange: 40,
      mask: "horizon"
    });

    // Near foreground objects receive strictly zero distortion.
    expect(horizonHaze.evaluateDepthMask(5, 0.5, 0.35)).toBe(0);
    expect(horizonHaze.evaluateDepthMask(20, 0.5, 0.35)).toBe(0);
    expect(horizonHaze.sampleRefractionOffset(0.5, 0.35, 10, 1.2)).toEqual([0, 0]);

    // Depth fade grows monotonically beyond startDistance across the horizon band.
    const mid = horizonHaze.evaluateDepthMask(40, 0.5, 0.35);
    const far = horizonHaze.evaluateDepthMask(90, 0.5, 0.35);
    expect(mid).toBeGreaterThan(0);
    expect(far).toBeGreaterThan(mid);

    const [du, dv] = horizonHaze.sampleRefractionOffset(0.42, 0.33, 85, 2.5);
    expect(Math.hypot(du, dv)).toBeGreaterThan(0);

    // Volume mask isolates haze strictly to volumeScreenBounds.
    const volHaze = new HeatHazePass({
      startDistance: 10,
      fadeRange: 20,
      mask: "volume",
      volumeScreenBounds: [0.3, 0.2, 0.7, 0.8]
    });
    expect(volHaze.evaluateDepthMask(50, 0.5, 0.5)).toBeGreaterThan(0.9);
    expect(volHaze.evaluateDepthMask(50, 0.05, 0.5)).toBe(0);
  });

  it("enforces RangeError guards across Lightning, Tornado, and HeatHaze", () => {
    expect(() => generateLightningBolt({ from: [1, 2, 3], to: [1, 2, 3] })).toThrow(RangeError);
    expect(() => generateLightningBolt({ from: [0, 10, 0], to: [0, 0, 0], branches: 99 })).toThrow(RangeError);
    expect(() => generateLightningBolt({ from: [0, 10, 0], to: [0, 0, 0], jitter: -0.2 })).toThrow(RangeError);
    expect(() => generateLightningBolt({ from: [0, 10, 0], to: [0, 0, 0], subdivisions: 1 })).toThrow(RangeError);

    expect(() => new VolumetricTornadoSystem({ height: 1 })).toThrow(RangeError);
    expect(() => new VolumetricTornadoSystem({ baseRadius: 10, topRadius: 2 })).toThrow(RangeError);
    expect(() => new VolumetricTornadoSystem({ swirlSpeed: 0 })).toThrow(RangeError);
    expect(() => new VolumetricTornadoSystem({ debrisCount: -5 })).toThrow(RangeError);

    expect(() => new HeatHazePass({ mask: "radial" as never })).toThrow(RangeError);
    expect(() => new HeatHazePass({ strength: 0.9 })).toThrow(RangeError);
    expect(() => new HeatHazePass({ startDistance: -10 })).toThrow(RangeError);
    expect(() => new HeatHazePass({ volumeScreenBounds: [0.8, 0.2, 0.3, 0.8] })).toThrow(RangeError);
  });
});

// ============================================================================
// 4. Bufferless Aeolian Sand/Snow & 32×32 Flower Meadow
// ============================================================================

describe("WP-08: AeolianSurfaceSystem & FlowerMeadowField", () => {
  it("computes wind-exposure ripple normals, 3-population mineral/quartz glints, and airborne saltation gusts", () => {
    const sand = new AeolianSurfaceSystem({
      biome: "sand",
      glints: true,
      gusts: 0.9,
      wind: [8, 0, 0],
      glintIntensity: 1.5
    });
    const noGlints = new AeolianSurfaceSystem({
      biome: "sand",
      glints: false,
      gusts: 0.9,
      wind: [8, 0, 0]
    });

    // Wind blows toward +X -> windward stoss slope has normal (-0.5, 0.866, 0), leeward slipface has (+0.5, 0.866, 0).
    const stoss = sand.sampleSurface([4.2, 1.0, 2.7], [-0.5, 0.866, 0], [0, 0.8, 0.6], [0.2, 0.95, 0.2], 1.5);
    const lee = sand.sampleSurface([4.2, 1.0, 2.7], [0.5, 0.866, 0], [0, 0.8, 0.6], [0.2, 0.95, 0.2], 1.5);
    expect(stoss.windExposure).toBeGreaterThan(lee.windExposure);
    expect(Math.hypot(stoss.rippleNormal[0], stoss.rippleNormal[1], stoss.rippleNormal[2])).toBeCloseTo(1, 5);
    expect(stoss.saltationMask).toBeGreaterThan(0);

    // Scan across surface cells to verify all 3 mineral glint populations fire stochastically when glints=true
    // and remain strictly 0 when glints=false.
    let pop1Hits = 0;
    let pop2Hits = 0;
    let pop3Hits = 0;
    for (let i = 0; i < 400; i += 1) {
      const x = i * 0.137;
      const z = (i % 19) * 0.291;
      const s = sand.sampleSurface([x, 0, z], [0, 1, 0], [0, 1, 0], [0, 1, 0], 0);
      if (s.glintPopulations[0] > 0.01) pop1Hits += 1;
      if (s.glintPopulations[1] > 0.01) pop2Hits += 1;
      if (s.glintPopulations[2] > 0.01) pop3Hits += 1;

      const ng = noGlints.sampleSurface([x, 0, z], [0, 1, 0], [0, 1, 0], [0, 1, 0], 0);
      expect(ng.totalGlint).toBe(0);
    }
    expect(pop1Hits).toBeGreaterThan(0);
    expect(pop2Hits).toBeGreaterThan(0);
    expect(pop3Hits).toBeGreaterThan(0);

    // Snow biome initializes cleanly with distinct wind-packed parameters.
    const snowSurface = new AeolianSurfaceSystem({ biome: "snow", glints: true, gusts: 0.7 });
    expect(snowSurface.biome).toBe("snow");
    const snowSpec = snowSurface.getShaderSpec();
    expect((snowSpec.uniforms.u_aeolianParams!.value as number[])[0]).toBe(1);
  });

  it("performs hierarchical 32×32 tile frustum/LOD culling, budget capping, multi-species placement, and terrain height sampling", () => {
    const terrainHeight = (x: number, z: number): number => Math.sin(x * 0.05) * 3.0 + Math.cos(z * 0.04) * 2.0 + 4.0;
    const meadow = new FlowerMeadowField({
      budget: 500_000,
      species: 6,
      worldExtent: 256,
      windStrength: 1.1,
      lodDistances: [24, 72, 160],
      heightAt: terrainHeight,
      seed: 555
    });

    expect(meadow.tileGrid).toBe(FLOWER_MEADOW_TILE_GRID);
    expect(meadow.totalTiles).toBe(FLOWER_MEADOW_TOTAL_TILES);
    expect(meadow.getSpeciesPalette().length).toBe(6);
    expect(DEFAULT_FLOWER_SPECIES.length).toBe(8);

    // Camera positioned at south edge looking strictly North (-Z): behind-camera & beyond-far tiles get culled.
    const cull = meadow.cullTiles({
      cameraPos: [0, 6, 40],
      forward: [0, -0.1, -1],
      fovYRad: Math.PI / 3,
      aspect: 16 / 9
    });

    expect(cull.totalTiles).toBe(1024);
    expect(cull.visibleTiles).toBeGreaterThan(0);
    expect(cull.culledTiles).toBeGreaterThan(300);
    expect(cull.visibleTiles + cull.culledTiles).toBe(1024);
    expect(cull.totalVisibleInstances).toBeGreaterThan(0);
    expect(cull.totalVisibleInstances).toBeLessThanOrEqual(meadow.budget);

    // All 3 LOD tiers are populated across near/mid/far tiles, and indirectDrawArgs sums match exact instance counts.
    expect(cull.lodTileCounts[0]).toBeGreaterThan(0);
    expect(cull.lodTileCounts[1]).toBeGreaterThan(0);
    expect(cull.lodTileCounts[2]).toBeGreaterThan(0);
    const indirectTotal = cull.indirectDrawArgs[1]! + cull.indirectDrawArgs[5]! + cull.indirectDrawArgs[9]!;
    expect(indirectTotal).toBe(cull.totalVisibleInstances);
    expect(cull.indirectDrawArgs[0]).toBe(24); // LOD0 verts
    expect(cull.indirectDrawArgs[4]).toBe(12); // LOD1 verts
    expect(cull.indirectDrawArgs[8]).toBe(6);  // LOD2 verts

    // Deterministic flower placement conforms strictly to heightAt(x, z) and species bounds [0..species-1].
    const f1 = meadow.sampleFlower(15, 16, 42, 1.25);
    const f2 = meadow.sampleFlower(15, 16, 42, 1.25);
    expect(f1).toEqual(f2);
    expect(f1.worldY).toBeCloseTo(terrainHeight(f1.worldX, f1.worldZ), 5);
    expect(f1.speciesIndex).toBeGreaterThanOrEqual(0);
    expect(f1.speciesIndex).toBeLessThan(6);
    expect(Math.hypot(f1.windBendX, f1.windBendZ)).toBeGreaterThan(0);
  });

  it("enforces RangeError guards on AeolianSurfaceSystem and FlowerMeadowField", () => {
    expect(() => new AeolianSurfaceSystem({ biome: "mud" as never })).toThrow(RangeError);
    expect(() => new AeolianSurfaceSystem({ gusts: 5 })).toThrow(RangeError);
    expect(() => new AeolianSurfaceSystem({ rippleFrequency: 0 })).toThrow(RangeError);

    expect(() => new FlowerMeadowField({ budget: 100 })).toThrow(RangeError);
    expect(() => new FlowerMeadowField({ species: 0 })).toThrow(RangeError);
    expect(() => new FlowerMeadowField({ species: 12 })).toThrow(RangeError);
    expect(() => new FlowerMeadowField({ lodDistances: [80, 40, 120] })).toThrow(RangeError);
    expect(() => new FlowerMeadowField({ windStrength: -1 })).toThrow(RangeError);
    const meadow = new FlowerMeadowField();
    expect(() => meadow.sampleFlower(32, 0, 0)).toThrow(RangeError);
  });
});

// ============================================================================
// 5. Dual GLSL ES 3.00 (glslangValidator) + WGSL Compute/Render/Post Validation
// ============================================================================

describe("WP-08: Dual GLSL ES 3.00 & WGSL Shader Compilation & Parity Checks", () => {
  it("compiles every WP-08 GLSL ES 3.00 vertex & fragment shader via glslangValidator with zero errors", () => {
    // 1. Occluded Rain + Lens Rain
    validateGlslStage(OCCLUDED_RAIN_STANDALONE_VERTEX_GLSL, "vert", "occluded-rain");
    validateGlslStage(OCCLUDED_RAIN_STANDALONE_FRAGMENT_GLSL, "frag", "occluded-rain");
    validateGlslStage(LENS_RAIN_MIST_GLSL, "frag", "lens-rain-mist");
    validateGlslStage(LENS_RAIN_GLSL, "frag", "lens-rain");

    // 2. Snow Accumulation
    validateGlslStage(SNOW_ACCUMULATION_STANDALONE_VERTEX_GLSL, "vert", "snow-accumulation");
    validateGlslStage(SNOW_ACCUMULATION_STANDALONE_FRAGMENT_GLSL, "frag", "snow-accumulation");

    // 3. Branching Lightning, Volumetric Tornado, Heat Haze
    validateGlslStage(LIGHTNING_BOLT_STANDALONE_VERTEX_GLSL, "vert", "lightning-bolt");
    validateGlslStage(LIGHTNING_BOLT_STANDALONE_FRAGMENT_GLSL, "frag", "lightning-bolt");
    validateGlslStage(TORNADO_FUNNEL_STANDALONE_VERTEX_GLSL, "vert", "tornado-funnel");
    validateGlslStage(TORNADO_FUNNEL_STANDALONE_FRAGMENT_GLSL, "frag", "tornado-funnel");
    validateGlslStage(HEAT_HAZE_GLSL, "frag", "heat-haze");

    // 4. Aeolian Sand/Snow + Flower Meadow
    validateGlslStage(AEOLIAN_SURFACE_STANDALONE_VERTEX_GLSL, "vert", "aeolian-surface");
    validateGlslStage(AEOLIAN_SURFACE_STANDALONE_FRAGMENT_GLSL, "frag", "aeolian-surface");
    validateGlslStage(FLOWER_MEADOW_STANDALONE_VERTEX_GLSL, "vert", "flower-meadow");
    validateGlslStage(FLOWER_MEADOW_STANDALONE_FRAGMENT_GLSL, "frag", "flower-meadow");
  });

  it("validates every paired WGSL compute, vertex, fragment, and post-pass shader cleanly", () => {
    // Compute WGSL stages
    assertValidWgsl(OCCLUDED_RAIN_COMPUTE_WGSL, "compute", "occluded-rain.cs.wgsl");
    assertValidWgsl(SNOW_FOOTPRINT_PINGPONG_COMPUTE_WGSL, "compute", "snow-pingpong.cs.wgsl");
    assertValidWgsl(AEOLIAN_WIND_EXPOSURE_COMPUTE_WGSL, "compute", "aeolian-wind.cs.wgsl");
    assertValidWgsl(FLOWER_MEADOW_CULL_COMPUTE_WGSL, "compute", "flower-meadow-cull.cs.wgsl");

    // Material/mesh vertex + fragment WGSL stages
    assertValidWgsl(OCCLUDED_RAIN_VERTEX_WGSL, "material-vertex", "occluded-rain.vs.wgsl");
    assertValidWgsl(OCCLUDED_RAIN_FRAGMENT_WGSL, "material-fragment", "occluded-rain.fs.wgsl");
    assertValidWgsl(SNOW_ACCUMULATION_VERTEX_WGSL, "material-vertex", "snow-accumulation.vs.wgsl");
    assertValidWgsl(SNOW_ACCUMULATION_FRAGMENT_WGSL, "material-fragment", "snow-accumulation.fs.wgsl");
    assertValidWgsl(LIGHTNING_BOLT_VERTEX_WGSL, "material-vertex", "lightning-bolt.vs.wgsl");
    assertValidWgsl(LIGHTNING_BOLT_FRAGMENT_WGSL, "material-fragment", "lightning-bolt.fs.wgsl");
    assertValidWgsl(TORNADO_FUNNEL_VERTEX_WGSL, "material-vertex", "tornado-funnel.vs.wgsl");
    assertValidWgsl(TORNADO_FUNNEL_FRAGMENT_WGSL, "material-fragment", "tornado-funnel.fs.wgsl");
    assertValidWgsl(AEOLIAN_SURFACE_VERTEX_WGSL, "material-vertex", "aeolian-surface.vs.wgsl");
    assertValidWgsl(AEOLIAN_SURFACE_FRAGMENT_WGSL, "material-fragment", "aeolian-surface.fs.wgsl");
    assertValidWgsl(FLOWER_MEADOW_VERTEX_WGSL, "material-vertex", "flower-meadow.vs.wgsl");
    assertValidWgsl(FLOWER_MEADOW_FRAGMENT_WGSL, "material-fragment", "flower-meadow.fs.wgsl");

    // Fullscreen post-pass WGSL stages
    assertValidWgsl(LENS_RAIN_MIST_WGSL, "post-color", "lens-rain-mist.post.wgsl");
    assertValidWgsl(LENS_RAIN_WGSL, "post-color", "lens-rain.post.wgsl");
    assertValidWgsl(HEAT_HAZE_WGSL, "post-color-depth", "heat-haze.post.wgsl");

    // Spec builders produce non-empty dual specs
    expect(createOccludedRainShaderSpec().wgsl.compute).toContain("cs_main");
    expect(createLensRainPass().wgsl).toContain("lr_drop_layer");
    expect(createSnowAccumulationShaderSpec().wgsl.compute).toContain("textureStore");
    expect(createLightningShaderSpec().wgsl.fragment).toContain("plasmaCore");
    const tornado = createVolumetricTornadoShaderSpec();
    expect(tornado.wgsl.fragment).toContain("tor_sample_density");
    // The raw spec needs no host chunk; only the mounted tornado asks for the scene depth.
    expect(tornado.glsl.fragment + tornado.wgsl.fragment).not.toMatch(/a3dScene|a3d_scene_depth/);
    expect(tornado).not.toHaveProperty("depthTest");
    expect(createVolumetricTornadoShaderSpec({ sceneDepth: true })).toMatchObject({ sceneDepth: true, depthTest: false });
    expect(createHeatHazePass().wgsl).toContain("hh_read_depth");
    expect(createAeolianSurfaceShaderSpec().wgsl.compute).toContain("u_windExposureOut");
    expect(createFlowerMeadowShaderSpec().wgsl.compute).toContain("atomicAdd");
  });
});
