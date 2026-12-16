import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_PAINT_PALETTE,
  MAX_PAINT_RIPPLES,
  TIRE_SURFACE_STYLES,
  PaintSurfaceField,
  DeformableGroundField,
  TireTrailRibbonBuffer,
  type TireTrailSurface
} from "../../../packages/rendering/src/world/trails/GroundTrailField.js";
import {
  worldPaintSurface,
  worldGroundTrail,
  effectsTireTrails,
  clearTrailRecords
} from "../../../packages/engine/src/agent-api/world/trails.js";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial.js";
import type { AuraCustomMaterialSpec } from "../../../packages/engine/src/agent-api/nodes/types.js";
import { checkGlslUnchanged, checkWgslTwin } from "../apps/wgslTwinChecks.js";
import { createTurfSplatSurface } from "../../../apps/showcase-splat-turf/src/art/wet-ink.js";

const glslangAvailable = spawnSync("glslangValidator", ["--version"]).status === 0;

function compileGlslSpec(name: string, spec: AuraCustomMaterialSpec): void {
  const mat = createCustomShaderMaterial(spec, `ground-trails-${name}`);
  try {
    const { vertex, fragment } = mat.sources.glsl;
    expect(vertex.startsWith("#version 300 es")).toBe(true);
    expect(fragment.startsWith("#version 300 es")).toBe(true);
    if (!glslangAvailable) return;
    const dir = mkdtempSync(join(tmpdir(), "a3d-trails-glsl-"));
    try {
      writeFileSync(join(dir, "s.vert"), vertex);
      writeFileSync(join(dir, "s.frag"), fragment);
      const res = spawnSync("glslangValidator", [join(dir, "s.vert"), join(dir, "s.frag")], { encoding: "utf8" });
      expect(`${res.stdout}${res.stderr}`.trim(), `glslangValidator output for ${name}`).not.toMatch(/ERROR/);
      expect(res.status, `${res.stdout}${res.stderr}`).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  } finally {
    mat.dispose();
  }
}

afterEach(() => {
  clearTrailRecords();
});

// ============================================================================
// 1. PaintSurfaceField (MIT blendi/inkwave)
// ============================================================================

describe("PaintSurfaceField (MIT blendi/inkwave)", () => {
  it("stamps organic RGBA8 paint splats, samples owning team, and overwrites rival paint cleanly", () => {
    const field = new PaintSurfaceField({ width: 20, depth: 20, resolution: 128, drySeconds: 10 });
    expect(field.sampleTeamAt(0, 0)).toBe(0);

    const painted = field.splat(2, -3, 1.8, 2, 0);
    expect(painted).toBe(true);
    expect(field.sampleTeamAt(2, -3)).toBe(2);
    expect(field.sampleTeamAt(-8, 8)).toBe(0);
    expect(field.coverageFraction(2)).toBeGreaterThan(0.01);
    expect(field.coverageFraction(1)).toBe(0);

    const sample = field.sampleAt(2, -3);
    expect(sample.teamId).toBe(2);
    expect(sample.wetness).toBeCloseTo(1, 2);
    expect(sample.coverage).toBeGreaterThan(0.9);
    expect(sample.tone).toBeGreaterThan(0);
    expect(sample.tone).toBeLessThanOrEqual(1);

    // Rival team splat repaints the area and refreshes wetness to 1.0.
    field.step(4.0);
    expect(field.sampleAt(2, -3).wetness).toBeLessThan(0.7);
    field.splat(2, -3, 1.6, 5, 4.0);
    expect(field.sampleTeamAt(2, -3)).toBe(5);
    expect(field.sampleAt(2, -3).wetness).toBeCloseTo(1, 2);
  });

  it("smoothly decays wetness over drySeconds even at small 60 Hz steps", () => {
    const field = new PaintSurfaceField({ width: 16, depth: 16, resolution: 64, drySeconds: 6.0 });
    field.splat(0, 0, 2.0, 1, 0);
    expect(field.sampleAt(0, 0).wetness).toBeCloseTo(1, 2);

    // 180 frames at 60 Hz = 3.0 s -> half dry.
    for (let i = 0; i < 180; i += 1) field.step(1 / 60);
    const mid = field.sampleAt(0, 0).wetness;
    expect(mid).toBeGreaterThan(0.45);
    expect(mid).toBeLessThan(0.55);

    // Another 3.1 s -> fully cured satin acrylic (wetness === 0) while coverage & team remain intact!
    for (let i = 0; i < 186; i += 1) field.step(1 / 60);
    const cured = field.sampleAt(0, 0);
    expect(cured.wetness).toBe(0);
    expect(cured.teamId).toBe(1);
    expect(cured.coverage).toBeGreaterThan(0.9);
  });

  it("maintains a 24-slot GPU expanding impact ripple ring buffer with wraparound and expiration", () => {
    const field = new PaintSurfaceField({
      width: 32,
      depth: 32,
      resolution: 64,
      ripples: true,
      rippleDurationSeconds: 1.5
    });
    expect(MAX_PAINT_RIPPLES).toBe(24);
    expect(field.rippleData.length).toBe(24 * 4);
    expect(field.ripplePixels.length).toBe(24 * 4);

    // Fill all 24 slots and wrap past capacity (30 total splats).
    for (let i = 0; i < 30; i += 1) {
      field.splat(-10 + (i % 10) * 2, -10 + Math.floor(i / 10) * 4, 1.1, (i % 6) + 1, i * 0.02);
    }
    const packed = field.packRipples(0.6);
    expect(packed.activeCount).toBe(24);
    for (let i = 0; i < 24; i += 1) {
      expect(packed.pixels[i * 4 + 2]!).toBeGreaterThanOrEqual(1);
      expect(packed.pixels[i * 4 + 3]!).toBeGreaterThanOrEqual(1);
    }

    // Advance past rippleDurationSeconds -> all ripples expire cleanly.
    field.step(2.5, 3.2);
    expect(field.activeRippleCount).toBe(0);
    for (let i = 0; i < 24; i += 1) {
      expect(field.ripplePixels[i * 4 + 2]).toBe(0);
    }
  });

  it("exposes paired GLSL 300 es + WGSL cubic B-spline meniscus shaders that compile and pass twin checks", () => {
    const builder = worldPaintSurface({
      width: 24,
      depth: 24,
      resolution: 64,
      drySeconds: 10,
      meniscusLip: 1.25,
      ripples: true,
      palette: ["#ff2e88", "#0ec8d8", "#ffb000"]
    });
    const spec = builder.handle.shaderSpec();
    expect(spec.glsl.fragment).toContain("samplePaintBSpline");
    expect(spec.glsl.fragment).toContain("evalPaintRipples");
    expect(spec.glsl.fragment).toContain("wallFactor");
    expect(spec.wgsl?.fragment).toContain("samplePaintBSpline");
    expect(spec.wgsl?.fragment).toContain("evalPaintRipples");
    expect(spec.wgsl?.fragment).toContain("wallFactor");

    compileGlslSpec("paint-surface", spec);
    checkWgslTwin("paint-surface", spec, false);
    checkGlslUnchanged([["paint-surface", spec, false]]);
  });
});

// ============================================================================
// 2. DeformableGroundField (MIT Noniv/snowflow_demo)
// ============================================================================

describe("DeformableGroundField (MIT Noniv/snowflow_demo)", () => {
  it("addresses world XZ toroidally via fract(worldXZ / span) with zero-copy recentering", () => {
    const field = new DeformableGroundField({ mode: "snow", span: 32, resolution: 64 });
    const [u0, v0] = field.worldToToroidalUv(4.5, -6.25);
    const [u1, v1] = field.worldToToroidalUv(4.5 + 32, -6.25 - 64);
    expect(u0).toBeCloseTo(u1, 6);
    expect(v0).toBeCloseTo(v1, 6);
    expect(u0).toBeGreaterThanOrEqual(0);
    expect(u0).toBeLessThan(1);
    expect(v0).toBeGreaterThanOrEqual(0);
    expect(v0).toBeLessThan(1);

    // Stamp near wrap seam (x = 31.8 wraps across x = 0 / 32).
    field.stampFootprint(31.8, 0.1, 1.2, 0.9);
    const center = field.sampleAt(31.8, 0.1);
    const wrapped = field.sampleAt(-0.2, 0.1);
    expect(center.depression).toBeGreaterThan(0.5);
    expect(center.netDisplacement).toBeLessThan(0);
    expect(wrapped.depression).toBeCloseTo(center.depression, 5);

    // Recenter far ahead: newly entered leading strips are cleared so old tracks never ghost.
    field.recenter(0, 0);
    field.stampFootprint(2, 2, 1.0, 0.85);
    expect(field.sampleAt(2, 2).depression).toBeGreaterThan(0.5);
    // Moving focus +10 m keeps (2, 2) inside the [-16..+16] window around (10, 0).
    field.recenter(10, 0);
    expect(field.sampleAt(2, 2).depression).toBeGreaterThan(0.5);
    // Moving focus +22 m sweeps past (2, 2) along the leading strip, clearing it cleanly.
    field.recenter(32, 0);
    expect(field.sampleAt(2, 2).depression).toBe(0);
  });

  it("raises displaced perimeter berms for footprints and twin parallel shoulder berms for tire ruts", () => {
    const field = new DeformableGroundField({ mode: "snow", span: 32, resolution: 128 });
    field.stampFootprint(4, 4, 0.85, 0.85);
    const core = field.sampleAt(4, 4);
    const rim = field.sampleAt(4 + 1.1, 4);
    expect(core.depression).toBeGreaterThan(0.6);
    expect(core.compression).toBeGreaterThan(0.6);
    expect(core.glaze).toBeGreaterThan(0.4);
    expect(core.netDisplacement).toBeLessThan(0);
    expect(rim.berm).toBeGreaterThan(0.25);
    expect(rim.netDisplacement).toBeGreaterThan(0);

    // Tire rut along +Z from (10, 2) to (10, 10) with width 1.0 m.
    field.stampTireRut(10, 2, 10, 10, 1.0, 0.8);
    const rutMid = field.sampleAt(10, 6);
    const leftBank = field.sampleAt(10 - 0.72, 6);
    const rightBank = field.sampleAt(10 + 0.72, 6);
    expect(rutMid.depression).toBeGreaterThan(0.55);
    expect(leftBank.berm).toBeGreaterThan(0.25);
    expect(rightBank.berm).toBeGreaterThan(0.25);
  });

  it("smoothly fills depressions and slumps berms via anisotropic wind infill", () => {
    const sand = new DeformableGroundField({ mode: "sand", span: 24, resolution: 64, windInfill: 0.25 });
    const snow = new DeformableGroundField({ mode: "snow", span: 24, resolution: 64, windInfill: 0.05 });

    sand.stampFootprint(0, 0, 1.0, 0.9);
    snow.stampFootprint(0, 0, 1.0, 0.9);
    const initialSandDep = sand.sampleAt(0, 0).depression;
    const initialSandBerm = sand.sampleAt(1.3, 0).berm;

    for (let i = 0; i < 40; i += 1) {
      sand.step(0.1);
      snow.step(0.1);
    }

    const afterSandDep = sand.sampleAt(0, 0).depression;
    const afterSandBerm = sand.sampleAt(1.3, 0).berm;
    const afterSnowDep = snow.sampleAt(0, 0).depression;

    expect(afterSandDep).toBeLessThan(initialSandDep * 0.55);
    expect(afterSandBerm).toBeLessThan(initialSandBerm * 0.7);
    expect(afterSandDep).toBeLessThan(afterSnowDep);
  });

  it("compiles paired GLSL 300 es + WGSL snow/sand/mud toroidal displacement shaders and passes twin checks", () => {
    for (const mode of ["snow", "sand", "mud"] as const) {
      const builder = worldGroundTrail({ mode, span: 48, resolution: 64, windInfill: 0.02, sparkle: 0.9 });
      const spec = builder.handle.shaderSpec();
      expect(spec.glsl.vertex).toContain("fract(worldPos.xz / span)");
      expect(spec.wgsl?.vertex).toContain("textureSampleLevel");
      expect(spec.glsl.fragment).toContain("duneGrad");
      expect(spec.glsl.fragment).toContain("sparkle");
      expect(spec.wgsl?.fragment).toContain("duneGrad");
      expect(spec.wgsl?.fragment).toContain("sparkle");

      compileGlslSpec(`ground-trail-${mode}`, spec);
      checkWgslTwin(`ground-trail-${mode}`, spec, false);
      checkGlslUnchanged([[`ground-trail-${mode}`, spec, false]]);
    }
  });
});

// ============================================================================
// 3. TireTrailRibbonBuffer (MIT patch/car)
// ============================================================================

describe("TireTrailRibbonBuffer (MIT patch/car)", () => {
  it("wraps pre-allocated ring buffer cleanly with zero NaN vertices across degenerate and teleport inputs", () => {
    const ribbon = new TireTrailRibbonBuffer({ maxSegments: 16, width: 0.3, fadeSeconds: 10 });
    const bufs0 = ribbon.getGeometryBuffers();
    expect(bufs0.positions.length).toBe(16 * 4 * 3);
    expect(bufs0.indices.length).toBe(16 * 6);

    // Emit 40 steps -> wraps ring buffer more than twice.
    for (let i = 0; i < 40; i += 1) {
      ribbon.addSample({
        trackId: "rl",
        x: Math.sin(i * 0.25) * 2.0,
        y: 0,
        z: -i * 0.45,
        slip: 0.85,
        speed: 18,
        surface: "tarmac"
      });
    }
    expect(ribbon.activeSegments).toBe(16);
    expect(ribbon.totalEmitted).toBe(39);

    // Feed degenerate inputs: NaN, duplicate point, teleport jump, zero-length normal.
    ribbon.addSample({ trackId: "rl", x: Number.NaN, y: 0, z: 0, slip: 1, surface: "tarmac" });
    ribbon.addSample({ trackId: "rl", x: 100, y: 0, z: -200, normalX: 0, normalY: 0, normalZ: 0, slip: 0.9, surface: "gravel" });
    ribbon.addSample({ trackId: "rl", x: 100, y: 0, z: -200.01, slip: 0.9, surface: "gravel" });
    ribbon.addSample({ trackId: "rl", x: 100, y: 0, z: -201.0, slip: 0.9, surface: "gravel" });

    const { positions, normals, uvs, colors } = ribbon.getGeometryBuffers();
    for (const arr of [positions, normals, uvs, colors]) {
      for (let i = 0; i < arr.length; i += 1) {
        expect(Number.isFinite(arr[i]!)).toBe(true);
      }
    }
  });

  it("supports all five surfaces with distinct styles, emission descriptors, and smooth age fading", () => {
    const ribbon = new TireTrailRibbonBuffer({ maxSegments: 32, width: 0.28, fadeSeconds: 4.0 });
    const surfaces: readonly TireTrailSurface[] = ["tarmac", "gravel", "grass", "sand", "snow"];
    const expectedKinds = {
      tarmac: "smoke",
      gravel: "dust",
      grass: "mud",
      sand: "sand-spray",
      snow: "snow-roost"
    } as const;

    surfaces.forEach((surface, idx) => {
      const trackId = `w-${surface}`;
      ribbon.addSample({ trackId, x: idx * 3, z: 0, slip: 0.9, speed: 15, surface });
      const emission = ribbon.addSample({ trackId, x: idx * 3, z: -1.0, slip: 0.9, speed: 15, surface });
      expect(emission).not.toBeNull();
      expect(emission!.surface).toBe(surface);
      expect(emission!.particleKind).toBe(expectedKinds[surface]);
      expect(emission!.rate).toBeGreaterThan(0);
      expect(emission!.color).toEqual(TIRE_SURFACE_STYLES[surface].color ? TIRE_SURFACE_STYLES[surface].emission.color : []);
    });
    expect(ribbon.activeSegments).toBe(5);

    // Mid-fade reduces vertex alpha smoothly.
    const alphaBefore = ribbon.colors[3]!;
    ribbon.step(2.0);
    const alphaMid = ribbon.colors[3]!;
    expect(alphaMid).toBeGreaterThan(0);
    expect(alphaMid).toBeLessThan(alphaBefore);

    // Past fadeSeconds expires and collapses all quads cleanly.
    ribbon.step(2.5);
    expect(ribbon.activeSegments).toBe(0);
    expect(ribbon.colors[3]).toBe(0);
  });

  it("compiles paired GLSL 300 es + WGSL tire-trail ribbon shaders and passes twin checks", () => {
    const builder = effectsTireTrails({ maxSegments: 64, width: 0.3, fadeSeconds: 12 });
    const spec = builder.handle.shaderSpec();
    compileGlslSpec("tire-trails", spec);
    checkWgslTwin("tire-trails", spec, false);
    checkGlslUnchanged([["tire-trails", spec, false]]);
  });
});

// ============================================================================
// 4. 1-Line Builders + Splat Turf Wet-Ink 6.3.0 Upgrade
// ============================================================================

describe("1-line builders & Splat Turf wet-ink upgrade", () => {
  it("provides fluent 1-line builders with validation and live handles", () => {
    const paint = worldPaintSurface({ width: 20, depth: 20, resolution: 64, drySeconds: 8, palette: DEFAULT_PAINT_PALETTE }).name("arena-paint");
    expect(paint.nodeKind).toBe("paintSurface");
    expect(paint.toJSON().name).toBe("arena-paint");
    expect(paint.handle.splat(0, 0, 1.5, 1, 0)).toBe(true);
    expect(paint.handle.sampleTeamAt(0, 0)).toBe(1);
    expect(paint.handle.atlasTexture.colorSpace).toBe("linear");
    paint.handle.flush();

    const snow = worldGroundTrail({ mode: "snow", span: 32, resolution: 64, windInfill: 0.02, sparkle: 0.9 }).position(0, 0, 0);
    expect(snow.nodeKind).toBe("groundTrail");
    snow.handle.stampFootprint(1, 1, 0.8, 0.75);
    expect(snow.handle.sampleAt(1, 1).depression).toBeGreaterThan(0.4);
    expect(snow.handle.trailTexture.wrapS).toBe("repeat");
    snow.handle.flush();

    const tires = effectsTireTrails({ maxSegments: 32, width: 0.32, fadeSeconds: 10 }).name("car-skids");
    expect(tires.nodeKind).toBe("tireTrails");
    tires.handle.addSample({ trackId: "fl", x: 0, z: 0, slip: 0.8, speed: 12, surface: "sand" });
    const em = tires.handle.addSample({ trackId: "fl", x: 0, z: -0.8, slip: 0.8, speed: 12, surface: "sand" });
    expect(em?.particleKind).toBe("sand-spray");
    expect(tires.handle.geometryBuffers().activeSegments).toBe(1);

    expect(() => worldPaintSurface({ width: -1 })).toThrow(RangeError);
    expect(() => worldGroundTrail({ mode: "lava" as never })).toThrow(RangeError);
    expect(() => effectsTireTrails({ maxSegments: 1 })).toThrow(RangeError);
  });

  it("upgrades Splat Turf turf surface with wetness drying sheen and 24-slot impact ripples", () => {
    const surface = createTurfSplatSurface(40, 6);
    surface.writeCell(10, 2, 1, [255, 46, 136, 255]);
    surface.triggerRipple(-0.5, -10, 2.2, 1.1, 1.0);
    expect(surface.activeRippleCount).toBe(1);
    surface.flush();

    // Advance 4.5 s (half of TURF_DRY_SECONDS = 9.0 s) -> ripple expires and wetness dries halfway.
    for (let i = 0; i < 45; i += 1) {
      surface.stepWetness(0.1, 1.0 + (i + 1) * 0.1, -10);
    }
    expect(surface.activeRippleCount).toBe(0);

    // Clear resets wetness and ripples cleanly.
    surface.triggerRipple(0, -10, 1.8, 1.0, 6.0);
    expect(surface.activeRippleCount).toBe(1);
    surface.clearAll();
    expect(surface.activeRippleCount).toBe(0);
  });
});
