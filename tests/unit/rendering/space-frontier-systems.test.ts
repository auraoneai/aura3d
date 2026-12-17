import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene.js";
import {
  applyPerspectiveShiftProjection,
  camera
} from "../../../packages/engine/src/agent-api/nodes/camera.js";
import { createCameraProjection } from "../../../packages/engine/src/agent-api/CameraProjection.js";
import {
  BRUNETON_PLANET_PRESETS,
  bakeBrunetonTransmittanceLut,
  createBrunetonPlanetShaderSpec,
  createSaturnianRingShaderSpec,
  evaluateBrunetonTransmittance,
  evaluatePlanetBiome,
  projectCubeFaceToSphere,
  type BrunetonPlanetPreset
} from "../../../packages/rendering/src/world/space/BrunetonPlanet.js";
import {
  SCHWARZSCHILD_CRITICAL_IMPACT_RS,
  SCHWARZSCHILD_PHOTON_SPHERE_RS,
  bakeSchwarzschildDeflectionLut,
  blackbodyKelvinToRgb,
  computeKerrISCO,
  createBlackHoleShaderSpec,
  createWarpLinesShaderSpec,
  evaluateRelativisticDopplerFactor,
  evaluateSchwarzschildDeflection,
  generateWarpLineInstances
} from "../../../packages/rendering/src/world/space/RelativisticBlackHole.js";
import {
  NEBULA_PALETTES,
  bakeNebulaEquirectangular,
  computeAuroraGroundTint,
  createAuroraShaderSpec,
  createNebulaShaderSpec,
  type NebulaPalette
} from "../../../packages/rendering/src/world/space/AuroraAndNebula.js";
import { FloatingOriginController } from "../../../packages/rendering/src/world/space/FloatingOrigin.js";
import {
  HUSH_DENOISER_GLSL,
  HUSH_DENOISER_WGSL,
  WEBGPU_PATHTRACE_WGSL,
  buildPathTraceBvh,
  createPathTracerConfig,
  intersectPathTraceBvh,
  traceCpuProgressiveSample
} from "../../../packages/rendering/src/pathtracing/WebGpuPathTracer.js";
import {
  CinemachineDirector,
  evaluateDollySpline
} from "../../../packages/engine/src/agent-api/camera/CinemachineDirector.js";
import {
  IsometricCutawayController,
  createIsometricCutawayShaderSpec
} from "../../../packages/engine/src/agent-api/camera/IsometricCutaway.js";
import {
  checkPortalTraversal,
  computeObliqueProjectionMatrix,
  computePortalTeleportTransform,
  computeRecursivePortalViews,
  createPortalSurfaceShaderSpec,
  transformPointThroughPortal,
  type PortalTransformSpec
} from "../../../packages/rendering/src/world/portals/NonEuclideanPortal.js";
import {
  PACEJKA_VEHICLE_PRESETS,
  PacejkaVehicleController,
  VEHICLE_SURFACE_PROFILES,
  evaluateCombinedPacejkaForces,
  evaluateEngineTorque,
  evaluatePacejkaForce,
  type PacejkaVehiclePreset,
  type VehicleSurfaceType
} from "../../../packages/physics/src/vehicle/PacejkaVehicleKit.js";
import {
  EDINBURGH_AFTER_RAIN_PRESET_IDS,
  EDINBURGH_OPTICS_GLSL,
  EDINBURGH_OPTICS_PRESETS,
  EDINBURGH_OPTICS_WGSL,
  SHUTTER_BLUR_GLSL,
  SHUTTER_BLUR_WGSL,
  createChippedPaintShaderSpec,
  createEdinburghOpticsPass,
  createShutterBlurPass,
  evaluateEdinburghPresetGrade,
  evaluateSunfallCinemaGrade
} from "../../../packages/rendering/src/post/EdinburghOpticsExt.js";
import {
  cameraDirector,
  cameraIsometricCutaway,
  effectsWarpLines,
  looksEdinburghOrSunfall,
  materialChippedPaint,
  physicsVehicle,
  rendererPathTrace,
  skyAurora,
  skyNebula,
  worldBlackHole,
  worldFloatingOrigin,
  worldPlanet,
  worldPortal
} from "../../../packages/engine/src/agent-api/nodes/frontierSystems.js";

function findGlslangValidator(): string | null {
  try {
    const bin = execFileSync("which", ["glslangValidator"], { encoding: "utf8" }).trim();
    return bin || null;
  } catch {
    return null;
  }
}

function validateGlslStage(source: string, stage: "vert" | "frag", label: string): void {
  const validator = findGlslangValidator();
  if (!validator) {
    expect(source).toContain("#version 300 es");
    expect(source).toMatch(/void\s+main\s*\(\s*\)/);
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), "aura3d-wp17-"));
  const filePath = join(dir, `${label}.${stage}`);
  try {
    writeFileSync(filePath, source, "utf8");
    execFileSync(validator, ["-S", stage, filePath], { encoding: "utf8", stdio: "pipe" });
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
  for (const ch of source) {
    if (ch === "{") braces += 1;
    else if (ch === "}") braces -= 1;
    else if (ch === "(") parens += 1;
    else if (ch === ")") parens -= 1;
    expect(braces, `${label}: negative brace depth`).toBeGreaterThanOrEqual(0);
    expect(parens, `${label}: negative paren depth`).toBeGreaterThanOrEqual(0);
  }
  expect(braces, `${label}: unbalanced braces`).toBe(0);
  expect(parens, `${label}: unbalanced parens`).toBe(0);
}

function assertValidWgsl(
  source: string,
  kind: "material-vertex" | "material-fragment" | "post-fragment" | "compute",
  label: string
): void {
  assertBalancedDelimiters(source, label);
  expect(source, `${label}: leaked #version`).not.toContain("#version");
  expect(source, `${label}: leaked sampler2D`).not.toContain("sampler2D");
  expect(source, `${label}: leaked gl_Position`).not.toContain("gl_Position");
  expect(source, `${label}: leaked inversesqrt`).not.toContain("inversesqrt");
  expect(source, `${label}: leaked GLSL atan(`).not.toMatch(/\batan\s*\(/);
  expect(source, `${label}: leaked GLSL mod(`).not.toMatch(/\bmod\s*\(/);

  if (kind === "material-vertex") {
    expect(source).toContain("/* @aura3d-bindings */");
    expect(source).toMatch(/@vertex\s+fn\s+vs_main\s*\(/);
    expect(source).toContain("@builtin(position)");
  } else if (kind === "material-fragment") {
    expect(source).toContain("/* @aura3d-bindings */");
    expect(source).toMatch(/@fragment\s+fn\s+fs_main\s*\(/);
    expect(source).toContain("@location(0) vec4<f32>");
  } else if (kind === "post-fragment") {
    expect(source).toMatch(/@group\(0\)\s+@binding\(0\)\s+var<uniform>/);
    expect(source).toMatch(/@group\(0\)\s+@binding\(1\)\s+var\s+\w+:\s*sampler/);
    expect(source).toMatch(/@group\(0\)\s+@binding\(2\)\s+var\s+\w+:\s*texture_2d<f32>/);
    expect(source).toMatch(/@fragment\s+fn\s+fs_main\s*\(/);
  } else {
    expect(source).toMatch(/@compute\s+@workgroup_size\(/);
    expect(source).toMatch(/fn\s+cs_main\s*\(/);
  }
}

describe("WP-17: Space & Frontier Systems (Packages 16 & 17)", () => {
  /* ------------------------------------------------------------------------ */
  /* 1. Bruneton Planets & Saturnian Rings                                    */
  /* ------------------------------------------------------------------------ */
  describe("BrunetonPlanet", () => {
    it("bakes finite Bruneton transmittance LUTs strictly bounded in [0, 1] for all 5 presets", () => {
      const presets: readonly BrunetonPlanetPreset[] = ["earth", "mars", "saturn", "titan", "exoplanet"];
      for (const preset of presets) {
        const lut = bakeBrunetonTransmittanceLut(preset, { width: 32, height: 16, integrationSteps: 24 });
        expect(lut.data.length).toBe(32 * 16 * 4);
        for (let i = 0; i < lut.data.length; i += 1) {
          const v = lut.data[i]!;
          expect(Number.isFinite(v), `${preset} texel ${i} finite`).toBe(true);
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
        }
        // Zenith transmittance at sea level exceeds grazing horizon transmittance
        const zenith = lut.sample(0, 1.0);
        const horizon = lut.sample(0, 0.05);
        expect(zenith[0]).toBeGreaterThan(horizon[0]);
        expect(zenith[2]).toBeGreaterThan(horizon[2]);

        // Top of atmosphere transmittance approaches 1.0
        const topAlt = lut.params.topRadiusKm - lut.params.bottomRadiusKm;
        const orbit = lut.sample(topAlt, 0.5);
        expect(orbit[0]).toBeGreaterThan(0.95);
        expect(orbit[1]).toBeGreaterThan(0.95);
        expect(orbit[2]).toBeGreaterThan(0.95);
      }

      // Earth Rayleigh scattering attenuates blue more strongly than red at sea-level zenith
      const earthSea = evaluateBrunetonTransmittance(BRUNETON_PLANET_PRESETS.earth.atmosphere, 0, 0.25);
      expect(earthSea[0]).toBeGreaterThan(earthSea[2]);
    });

    it("projects cube-sphere faces onto exact sphere radius and compiles dual GLSL + WGSL planet & ring shaders", () => {
      for (let face = 0 as 0 | 1 | 2 | 3 | 4 | 5; face <= 5; face = (face + 1) as 0 | 1 | 2 | 3 | 4 | 5) {
        const p = projectCubeFaceToSphere(face, 0.35, -0.62, 12.5);
        expect(Math.hypot(p[0], p[1], p[2])).toBeCloseTo(12.5, 5);
      }
      const polar = evaluatePlanetBiome([0, 1, 0], "earth");
      expect(polar.biome).toBe("polar");
      const saturnBand = evaluatePlanetBiome([1, 0.1, 0], "saturn");
      expect(saturnBand.biome).toBe("band");

      const planet = createBrunetonPlanetShaderSpec({ preset: "earth", radius: 10, clouds: 0.6, cityLights: 1.0 });
      validateGlslStage(planet.standaloneGlsl.vertex, "vert", "bruneton-planet");
      validateGlslStage(planet.standaloneGlsl.fragment, "frag", "bruneton-planet");
      assertValidWgsl(planet.wgsl.vertex, "material-vertex", "bruneton-planet-vs");
      assertValidWgsl(planet.wgsl.fragment, "material-fragment", "bruneton-planet-fs");

      const rings = createSaturnianRingShaderSpec({ planetRadius: 10, inner: 1.25, outer: 2.35, divisions: 4 });
      validateGlslStage(rings.standaloneGlsl.vertex, "vert", "saturnian-rings");
      validateGlslStage(rings.standaloneGlsl.fragment, "frag", "saturnian-rings");
      assertValidWgsl(rings.wgsl.vertex, "material-vertex", "saturnian-rings-vs");
      assertValidWgsl(rings.wgsl.fragment, "material-fragment", "saturnian-rings-fs");
    });

    it("enforces RangeError guards on invalid planet parameters", () => {
      expect(() => bakeBrunetonTransmittanceLut("pluto" as BrunetonPlanetPreset)).toThrow(RangeError);
      expect(() => createBrunetonPlanetShaderSpec({ preset: "earth", radius: 0 })).toThrow(RangeError);
      expect(() => createBrunetonPlanetShaderSpec({ preset: "earth", radius: 5, clouds: 1.5 })).toThrow(RangeError);
      expect(() => createSaturnianRingShaderSpec({ planetRadius: 5, inner: 2.0, outer: 1.5 })).toThrow(RangeError);
    });
  });

  /* ------------------------------------------------------------------------ */
  /* 2. Relativistic Black Hole & Warp Starlines                              */
  /* ------------------------------------------------------------------------ */
  describe("RelativisticBlackHole", () => {
    it("bakes monotonically increasing Schwarzschild deflection LUT near photon sphere 1.5 Rs", () => {
      expect(SCHWARZSCHILD_PHOTON_SPHERE_RS).toBe(1.5);
      expect(SCHWARZSCHILD_CRITICAL_IMPACT_RS).toBeCloseTo(1.5 * Math.sqrt(3), 10);

      const lut = bakeSchwarzschildDeflectionLut({ size: 128, maxImpactRs: 30, quadratureSteps: 48 });
      expect(lut.angles.length).toBe(128);

      // Angles array is strictly increasing as index rises toward b_crit+ (closer to photon sphere)
      for (let i = 1; i < lut.angles.length; i += 1) {
        expect(Number.isFinite(lut.angles[i]!)).toBe(true);
        expect(lut.angles[i]!).toBeGreaterThan(lut.angles[i - 1]!);
      }

      // Sampling monotonically increases as impact parameter approaches b_crit from above
      const probeImpacts = [25, 15, 8, 5, 3.5, 2.8, 2.65, 2.61];
      let prev = 0;
      for (const b of probeImpacts) {
        const res = lut.sampleDeflection(b);
        expect(res.captured).toBe(false);
        expect(res.deflectionRad).toBeGreaterThan(prev);
        prev = res.deflectionRad;
      }

      // Inside critical impact parameter -> photon captured by horizon
      const inside = lut.sampleDeflection(2.0);
      expect(inside.captured).toBe(true);
      expect(inside.deflectionRad).toBe(Number.POSITIVE_INFINITY);

      // Post-Newtonian General Relativity check: Δφ(b) = 2 Rs/b + (15π/16)(Rs/b)^2 + O((Rs/b)^3)
      const weak25 = evaluateSchwarzschildDeflection(25);
      const gr25 = 2 / 25 + ((15 * Math.PI) / 16) / (25 * 25);
      expect(weak25.deflectionRad).toBeCloseTo(gr25, 3);
      const weak100 = evaluateSchwarzschildDeflection(100);
      expect(weak100.deflectionRad).toBeCloseTo(2 / 100, 3);
    });

    it("computes Kerr ISCO, Doppler beaming asymmetry, blackbody RGB, warp lines, and dual shaders", () => {
      expect(computeKerrISCO(0)).toBeCloseTo(3.0, 5);
      expect(computeKerrISCO(0.998)).toBeLessThan(0.7);
      expect(computeKerrISCO(-0.998)).toBeGreaterThan(4.4);

      const approaching = evaluateRelativisticDopplerFactor(4.0, 1.0, 0.7);
      const receding = evaluateRelativisticDopplerFactor(4.0, -1.0, 0.7);
      expect(approaching.g).toBeGreaterThan(receding.g);
      expect(approaching.beamingIntensity).toBeGreaterThan(receding.beamingIntensity * 4);

      const hot = blackbodyKelvinToRgb(12000);
      const cool = blackbodyKelvinToRgb(2500);
      expect(hot[2]).toBeGreaterThan(cool[2]);
      expect(cool[0]).toBeGreaterThan(cool[2]);

      const bh = createBlackHoleShaderSpec({ radius: 2.0, spin: 0.85, mode: "kerr", accretionDisk: { tempK: 7200, doppler: true } });
      validateGlslStage(bh.standaloneGlsl.vertex, "vert", "black-hole");
      validateGlslStage(bh.standaloneGlsl.fragment, "frag", "black-hole");
      assertValidWgsl(bh.wgsl.vertex, "material-vertex", "black-hole-vs");
      assertValidWgsl(bh.wgsl.fragment, "material-fragment", "black-hole-fs");

      const warp = createWarpLinesShaderSpec({ speed: 2.4, density: 0.9 });
      validateGlslStage(warp.standaloneGlsl.vertex, "vert", "warp-lines");
      validateGlslStage(warp.standaloneGlsl.fragment, "frag", "warp-lines");
      assertValidWgsl(warp.wgsl.vertex, "material-vertex", "warp-lines-vs");
      assertValidWgsl(warp.wgsl.fragment, "material-fragment", "warp-lines-fs");

      const instances = generateWarpLineInstances(128, 77);
      expect(instances.offsetsAndSpeed.length).toBe(128 * 4);
      expect(instances.traits.length).toBe(128 * 4);

      expect(() => createBlackHoleShaderSpec({ radius: -1 })).toThrow(RangeError);
      expect(() => createBlackHoleShaderSpec({ radius: 1, spin: 1.5 })).toThrow(RangeError);
      expect(() => createBlackHoleShaderSpec({ radius: 1, mode: "warp" as "kerr" })).toThrow(RangeError);
    });
  });

  /* ------------------------------------------------------------------------ */
  /* 3. Aurora Borealis & Milky Way Nebulae                                   */
  /* ------------------------------------------------------------------------ */
  describe("AuroraAndNebula", () => {
    it("compiles dual raymarched + ribbon aurora shaders, ground-reflection tint, and all 4 nebula palettes", () => {
      const raymarched = createAuroraShaderSpec({ intensity: 1.5, altitude: 115, groundTint: 0.6, mode: "raymarched" });
      validateGlslStage(raymarched.standaloneGlsl.vertex, "vert", "aurora-ray");
      validateGlslStage(raymarched.standaloneGlsl.fragment, "frag", "aurora-ray");
      assertValidWgsl(raymarched.wgsl.vertex, "material-vertex", "aurora-ray-vs");
      assertValidWgsl(raymarched.wgsl.fragment, "material-fragment", "aurora-ray-fs");

      const ribbon = createAuroraShaderSpec({ intensity: 1.2, mode: "ribbon" });
      validateGlslStage(ribbon.standaloneGlsl.vertex, "vert", "aurora-ribbon");
      validateGlslStage(ribbon.standaloneGlsl.fragment, "frag", "aurora-ribbon");
      assertValidWgsl(ribbon.wgsl.vertex, "material-vertex", "aurora-ribbon-vs");
      assertValidWgsl(ribbon.wgsl.fragment, "material-fragment", "aurora-ribbon-fs");

      const tint = computeAuroraGroundTint({ intensity: 1.4, groundTint: 0.5 }, 1.2);
      expect(tint[1]).toBeGreaterThan(tint[0]); // emerald oxygen emission dominates green channel

      const palettes: readonly NebulaPalette[] = ["carina", "orion", "crab", "deep-violet"];
      expect(Object.keys(NEBULA_PALETTES).sort()).toEqual([...palettes].sort());
      for (const palette of palettes) {
        const neb = createNebulaShaderSpec({ palette, milkyWay: 1.2, starDensity: 1.0, mode: "raymarched" });
        validateGlslStage(neb.standaloneGlsl.vertex, "vert", `nebula-${palette}`);
        validateGlslStage(neb.standaloneGlsl.fragment, "frag", `nebula-${palette}`);
        assertValidWgsl(neb.wgsl.vertex, "material-vertex", `nebula-${palette}-vs`);
        assertValidWgsl(neb.wgsl.fragment, "material-fragment", `nebula-${palette}-fs`);
      }

      const baked = bakeNebulaEquirectangular({ palette: "orion", width: 16, height: 8, seed: 9 });
      expect(baked.data.length).toBe(16 * 8 * 4);
      for (let i = 0; i < baked.data.length; i += 1) {
        expect(Number.isFinite(baked.data[i]!)).toBe(true);
      }

      expect(() => createNebulaShaderSpec({ palette: "andromeda" as NebulaPalette })).toThrow(RangeError);
      expect(() => createAuroraShaderSpec({ intensity: -1 })).toThrow(RangeError);
    });
  });

  /* ------------------------------------------------------------------------ */
  /* 4. Floating Origin (Float64 -> Float32 Precision)                        */
  /* ------------------------------------------------------------------------ */
  describe("FloatingOriginController", () => {
    it("recenters continuously across 10,000 km with zero float32 jitter and emits temporal invalidation hooks", () => {
      const ctrl = new FloatingOriginController({ recenterDistance: 1000 });
      const recenterSpy = vi.fn();
      const temporalSpy = vi.fn();
      ctrl.subscribeRecenter(recenterSpy);
      ctrl.subscribeTemporalInvalidation(temporalSpy);

      // Travel 10,000 km in 1250 m steps while tracking a local coordinate offset
      let localX = 0;
      const stepMeters = 1250.375;
      const totalSteps = 8000;
      for (let i = 0; i < totalSteps; i += 1) {
        localX += stepMeters;
        const ev = ctrl.update([localX, 0, 0]);
        if (ev) {
          localX += ev.delta[0];
          expect(ev.invalidateTemporalHistory).toBe(true);
          expect(ev.reason).toBe("floating-origin-recenter");
        }
        // Local float32 coordinate stays strictly bounded below recenterDistance
        expect(Math.abs(localX)).toBeLessThan(1000);
      }

      const trueWorld = ctrl.localToWorld([localX, 0, 0]);
      expect(trueWorld[0]).toBeCloseTo(stepMeters * totalSteps, 6);
      expect(recenterSpy).toHaveBeenCalledTimes(totalSteps);
      expect(temporalSpy).toHaveBeenCalledTimes(totalSteps);

      // Buffer shift applies delta cleanly in place
      const verts = new Float32Array([10, 20, 30, 40, 50, 60]);
      ctrl.applyShiftToBuffer(verts, [-10, -20, -30]);
      expect([...verts]).toEqual([0, 0, 0, 30, 30, 30]);

      expect(() => new FloatingOriginController({ recenterDistance: 0 })).toThrow(RangeError);
      expect(() => ctrl.update([Number.NaN, 0, 0])).toThrow(RangeError);
    });
  });

  /* ------------------------------------------------------------------------ */
  /* 5. WebGPU Path Tracer + Hush 1-SPP Temporal Denoiser & SAH-BVH           */
  /* ------------------------------------------------------------------------ */
  describe("WebGpuPathTracer & Hush Denoiser", () => {
    it("builds a valid SAH-BVH, hits geometry accurately, traces CPU progressive samples, and validates WGSL/GLSL", () => {
      // Build 12 triangles (a quad floor + an emissive wall quad + 4 stacked boxes' faces)
      const positions = new Float32Array([
        // Wall quad at z = -3 facing +Z
        -2, -2, -3,  2, -2, -3,  2, 2, -3,
        -2, -2, -3,  2,  2, -3, -2, 2, -3,
        // Side quad at x = -2
        -2, -2, -3, -2,  2, -3, -2, 2,  1,
        -2, -2, -3, -2,  2,  1, -2,-2,  1,
        // Floor quad at y = -2
        -2, -2, -3,  2, -2,  1,  2,-2, -3,
        -2, -2, -3, -2, -2,  1,  2,-2,  1,
        // Small target quad at z = -1.5
        -0.5, -0.5, -1.5,  0.5, -0.5, -1.5,  0.5, 0.5, -1.5,
        -0.5, -0.5, -1.5,  0.5,  0.5, -1.5, -0.5, 0.5, -1.5
      ]);
      const materialIds = new Uint32Array([0, 0, 0, 0, 0, 0, 1, 1]);
      const bvh = buildPathTraceBvh({ positions, materialIds }, 2);
      expect(bvh.triangleCount).toBe(8);
      expect(bvh.nodeCount).toBeGreaterThanOrEqual(3);
      expect(bvh.nodeBuffer.length).toBe(bvh.nodeCount * 8);
      expect(bvh.triangleBuffer.length).toBe(8 * 16);

      // Ray straight along -Z should hit closer small target quad at z = -1.5 (dist = 1.5)
      const hitCenter = intersectPathTraceBvh(bvh, [0, 0, 0], [0, 0, -1]);
      expect(hitCenter.hit).toBe(true);
      expect(hitCenter.distance).toBeCloseTo(1.5, 4);
      expect(hitCenter.materialId).toBe(1);

      // Ray off to (1.2, 0, -1) misses small quad and hits back wall at z = -3
      const hitWall = intersectPathTraceBvh(bvh, [1.2, 0, 0], [0, 0, -1]);
      expect(hitWall.hit).toBe(true);
      expect(hitWall.distance).toBeCloseTo(3.0, 4);
      expect(hitWall.materialId).toBe(0);

      // Ray straight +Z misses all geometry
      const miss = intersectPathTraceBvh(bvh, [0, 0, 2], [0, 0, 1]);
      expect(miss.hit).toBe(false);

      // CPU progressive path tracer fallback produces finite non-zero radiance
      const materials = [
        { albedo: [0.75, 0.72, 0.7] as const },
        { albedo: [0.9, 0.5, 0.2] as const, emission: [2.0, 1.4, 0.8] as const }
      ];
      const cam = { position: [0, 0, 1] as const, target: [0, 0, -3] as const, fovDeg: 50 };
      const buf = traceCpuProgressiveSample(bvh, cam, materials, 8, 8, 0, 3);
      traceCpuProgressiveSample(bvh, cam, materials, 8, 8, 1, 3, buf);
      expect(buf.length).toBe(8 * 8 * 4);
      let energy = 0;
      for (let i = 0; i < buf.length; i += 1) {
        expect(Number.isFinite(buf[i]!)).toBe(true);
        energy += buf[i]!;
      }
      expect(energy).toBeGreaterThan(0);

      // Validate WebGPU compute path tracer, Hush compute denoiser & WebGL2 fallback shaders
      assertValidWgsl(WEBGPU_PATHTRACE_WGSL, "compute", "webgpu-pathtrace");
      assertValidWgsl(HUSH_DENOISER_WGSL, "compute", "hush-denoiser-cs");
      validateGlslStage(HUSH_DENOISER_GLSL, "frag", "hush-denoiser-fallback");
      const pt = createPathTracerConfig({ denoise: "hush", maxBounces: 8, samplesPerFrame: 1 });
      assertValidWgsl(pt.fallbackPass.wgsl, "post-fragment", "hush-fallback-wgsl");

      expect(() => createPathTracerConfig({ denoise: "magic" as "hush" })).toThrow(RangeError);
      expect(() => createPathTracerConfig({ maxBounces: 0 })).toThrow(RangeError);
    });
  });

  /* ------------------------------------------------------------------------ */
  /* 6. Cinemachine Priority Virtual Camera Director                          */
  /* ------------------------------------------------------------------------ */
  describe("CinemachineDirector", () => {
    it("switches by priority, blends smoothly with easing, advances dolly splines, and damps FollowBody", () => {
      const director = new CinemachineDirector({
        defaultBlendSeconds: 1.0,
        ease: "inOutCubic",
        shots: [
          {
            id: "establish",
            priority: 10,
            body: { kind: "fixed", position: [0, 4, 10] },
            aim: { kind: "fixed", target: [0, 1, 0] },
            fov: 40
          },
          {
            id: "hero-follow",
            priority: 5,
            body: { kind: "follow", target: "hero", offset: [0, 2, 5], damping: 0.15 },
            aim: { kind: "hardLookAt", target: "hero", lookAheadTime: 0.2 },
            fov: 55
          },
          {
            id: "dolly-track",
            priority: 1,
            body: {
              kind: "dolly",
              waypoints: [[-6, 2, 6], [0, 3, 4], [6, 2, 6]],
              speed: 0.5,
              damping: 0
            },
            aim: { kind: "fixed", target: [0, 1, 0] }
          }
        ]
      });

      const resolver = (id: string) =>
        id === "hero"
          ? { position: [10, 0, 0] as const, velocity: [5, 0, 0] as const, forward: [1, 0, 0] as const }
          : undefined;

      const s0 = director.update(0.016, resolver);
      expect(s0.activeShotId).toBe("establish");
      expect(s0.pose.position).toEqual([0, 4, 10]);

      // Raise hero-follow priority above establish -> smooth blend begins
      director.setPriority("hero-follow", 20);
      const mid = director.update(0.5, resolver);
      expect(mid.activeShotId).toBe("hero-follow");
      expect(mid.isBlending).toBe(true);
      expect(mid.blendProgress).toBeCloseTo(0.5, 4);
      // Halfway between x=0 and x=10
      expect(mid.pose.position[0]).toBeGreaterThan(2);
      expect(mid.pose.position[0]).toBeLessThan(8);
      // Look-ahead pushes target ahead of x=10 along +X velocity
      expect(mid.pose.target[0]).toBeGreaterThan(4);

      const done = director.update(0.6, resolver);
      expect(done.isBlending).toBe(false);
      expect(done.blendProgress).toBe(1);
      expect(done.pose.fov).toBeCloseTo(55, 4);

      // Cut directly to dolly track and verify spline motion
      director.cutToShot("dolly-track");
      const d0 = director.update(0.0, resolver);
      expect(d0.cutThisFrame).toBe(true);
      expect(d0.activeShotId).toBe("dolly-track");
      const d1 = director.update(1.0, resolver);
      expect(d1.pose.position[0]).toBeGreaterThan(d0.pose.position[0]);

      // Direct dolly spline evaluation
      const midPt = evaluateDollySpline([[0, 0, 0], [0, 4, 0], [0, 0, 0]], 0.5);
      expect(midPt[1]).toBeCloseTo(4, 5);

      expect(() => new CinemachineDirector({ shots: [] })).toThrow(RangeError);
      expect(() => director.update(-0.1)).toThrow(RangeError);
    });
  });

  /* ------------------------------------------------------------------------ */
  /* 7. 360° Isometric Cutaway                                                */
  /* ------------------------------------------------------------------------ */
  describe("IsometricCutawayController", () => {
    it("masks near walls between orbiting camera and target while preserving shadows and compiling dual shaders", () => {
      const cutaway = new IsometricCutawayController({ target: [0, 1, 0], radius: 2.5, feather: 0.25, keepShadows: true });
      const state = cutaway.update([10, 10, 10]);

      // Point directly between camera and target -> clipped in beauty pass, NOT clipped in shadow pass!
      const nearWallBeauty = cutaway.evaluatePoint([5, 5.5, 5], false);
      expect(nearWallBeauty.inNearWallZone).toBe(true);
      expect(nearWallBeauty.clipped).toBe(true);
      expect(nearWallBeauty.alpha).toBeLessThan(0.5);

      const nearWallShadow = cutaway.evaluatePoint([5, 5.5, 5], true);
      expect(nearWallShadow.clipped).toBe(false);
      expect(nearWallShadow.alpha).toBe(1);

      // Back wall behind target -> untouched solid
      const backWall = cutaway.evaluatePoint([-4, 1, -4], false);
      expect(backWall.clipped).toBe(false);
      expect(backWall.alpha).toBe(1);

      // Side wall outside cutaway radius -> untouched solid
      const sideWall = cutaway.evaluatePoint([5, 5.5, -5], false);
      expect(sideWall.clipped).toBe(false);
      expect(state.keepShadows).toBe(true);

      // Orbit 180° to opposite side -> old back wall now becomes clipped near wall!
      cutaway.update([-10, 10, -10]);
      const flipped = cutaway.evaluatePoint([-5, 5.5, -5], false);
      expect(flipped.clipped).toBe(true);

      const shaders = createIsometricCutawayShaderSpec({ radius: 2.5, keepShadows: true });
      validateGlslStage(shaders.wallShader.standaloneGlsl.vertex, "vert", "cutaway-wall");
      validateGlslStage(shaders.wallShader.standaloneGlsl.fragment, "frag", "cutaway-wall");
      assertValidWgsl(shaders.wallShader.wgsl.vertex, "material-vertex", "cutaway-wall-vs");
      assertValidWgsl(shaders.wallShader.wgsl.fragment, "material-fragment", "cutaway-wall-fs");
      validateGlslStage(shaders.capShader.standaloneGlsl.vertex, "vert", "cutaway-cap");
      validateGlslStage(shaders.capShader.standaloneGlsl.fragment, "frag", "cutaway-cap");
      assertValidWgsl(shaders.capShader.wgsl.vertex, "material-vertex", "cutaway-cap-vs");
      assertValidWgsl(shaders.capShader.wgsl.fragment, "material-fragment", "cutaway-cap-fs");

      expect(() => new IsometricCutawayController({ target: [0, 0, 0], radius: 0 })).toThrow(RangeError);
    });
  });

  /* ------------------------------------------------------------------------ */
  /* 8. Recursive Oblique-Frustum Non-Euclidean Portals                       */
  /* ------------------------------------------------------------------------ */
  describe("NonEuclideanPortal", () => {
    it("maps clip-plane points strictly to z_ndc = -1 (OpenGL) / 0 (WebGPU), teleports with scaleRatio, and recurses", () => {
      const baseProj = createCameraProjection(camera.perspective({ fov: 60, near: 0.1, far: 100 }), 16 / 9);
      // View-space plane tilted at z = -5 with normal facing -Z away from camera
      const nLen = Math.hypot(0.25, 0.15, -1);
      const plane: readonly [number, number, number, number] = [0.25 / nLen, 0.15 / nLen, -1 / nLen, -5 / nLen];

      const obliqueGl = computeObliqueProjectionMatrix(baseProj, plane);
      const obliqueWebGpu = computeObliqueProjectionMatrix(baseProj, plane, { zeroToOne: true });

      // Any view-space point (x, y, z) on the clip plane dot(n, p) + d = 0 must project to near plane
      for (const [px, py] of [[0, 0], [1.2, -0.7], [-2.0, 1.5]] as const) {
        const pz = -(plane[0] * px + plane[1] * py + plane[3]) / plane[2];
        const glZ = obliqueGl[2]! * px + obliqueGl[6]! * py + obliqueGl[10]! * pz + obliqueGl[14]!;
        const glW = obliqueGl[3]! * px + obliqueGl[7]! * py + obliqueGl[11]! * pz + obliqueGl[15]!;
        expect(glZ / glW).toBeCloseTo(-1.0, 4);

        const gpuZ = obliqueWebGpu[2]! * px + obliqueWebGpu[6]! * py + obliqueWebGpu[10]! * pz + obliqueWebGpu[14]!;
        const gpuW = obliqueWebGpu[3]! * px + obliqueWebGpu[7]! * py + obliqueWebGpu[11]! * pz + obliqueWebGpu[15]!;
        expect(gpuZ / gpuW).toBeCloseTo(0.0, 4);
      }

      const portalA: PortalTransformSpec = {
        id: "portal-a",
        linkedTo: "portal-b",
        size: [2, 3],
        position: [0, 1.5, 0],
        normal: [0, 0, 1],
        scaleRatio: 0.5,
        maxRecursion: 3
      };
      const portalB: PortalTransformSpec = {
        id: "portal-b",
        linkedTo: "portal-a",
        size: [1, 1.5],
        position: [10, 0.75, 0],
        normal: [0, 0, -1],
        scaleRatio: 2.0,
        maxRecursion: 3
      };

      const teleport = computePortalTeleportTransform(portalA, portalB);
      // Point 2m in front of portalA along +Z -> exits 1m behind portalB (scaled by 0.5 and flipped 180°)
      const mapped = transformPointThroughPortal([0, 1.5, 2], teleport);
      expect(mapped[0]).toBeCloseTo(10, 4);
      expect(mapped[1]).toBeCloseTo(0.75, 4);
      expect(mapped[2]).toBeCloseTo(1, 4);

      // Walk/throw aperture crossing test
      const crossed = checkPortalTraversal([0.2, 1.5, 0.3], [0.2, 1.5, -0.2], [0, 0, -4], portalA, portalB);
      expect(crossed.crossed).toBe(true);
      expect(crossed.scaleRatio).toBe(0.5);
      expect(Math.hypot(crossed.velocity[0], crossed.velocity[1], crossed.velocity[2])).toBeCloseTo(2.0, 4);

      // Outside aperture width does not cross
      const missed = checkPortalTraversal([5, 1.5, 0.3], [5, 1.5, -0.2], [0, 0, -4], portalA, portalB);
      expect(missed.crossed).toBe(false);

      // Recursive portal virtual views
      const camWorld = new Float32Array([
        1, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, 1, 0,
        0, 1.5, 4, 1
      ]);
      const views = computeRecursivePortalViews(camWorld, baseProj, portalA, portalB, 3);
      expect(views.length).toBe(3);
      expect(views[0]!.effectiveScaleRatio).toBeCloseTo(0.5, 5);
      expect(views[2]!.effectiveScaleRatio).toBeCloseTo(0.125, 5);

      const surface = createPortalSurfaceShaderSpec(portalA);
      validateGlslStage(surface.standaloneGlsl.vertex, "vert", "portal-surface");
      validateGlslStage(surface.standaloneGlsl.fragment, "frag", "portal-surface");
      assertValidWgsl(surface.wgsl.vertex, "material-vertex", "portal-surface-vs");
      assertValidWgsl(surface.wgsl.fragment, "material-fragment", "portal-surface-fs");

      expect(() => computeObliqueProjectionMatrix(baseProj, [0, 0, 0, 1])).toThrow(RangeError);
    });
  });

  /* ------------------------------------------------------------------------ */
  /* 9. Pacejka Tire & 4-Wheel Vehicle Kit                                    */
  /* ------------------------------------------------------------------------ */
  describe("PacejkaVehicleKit", () => {
    it("evaluates Magic Formula slip curve peak, odd symmetry, surface grip scaling, and 4-wheel road-crown physics", () => {
      const sportLat = PACEJKA_VEHICLE_PRESETS.sport.lateral;
      expect(evaluatePacejkaForce(0, 4000, sportLat)).toBe(0);
      expect(evaluatePacejkaForce(-0.1, 4000, sportLat)).toBeCloseTo(-evaluatePacejkaForce(0.1, 4000, sportLat), 6);

      // Curve rises to a peak near ~8-15 deg and saturates/falls off at high slip angle (drift regime)
      const fSmall = evaluatePacejkaForce(0.03, 4000, sportLat);
      const fPeak = evaluatePacejkaForce(0.16, 4000, sportLat);
      const fDeepDrift = evaluatePacejkaForce(0.85, 4000, sportLat);
      expect(fPeak).toBeGreaterThan(fSmall);
      expect(fPeak).toBeGreaterThan(fDeepDrift);

      // Surface grip ordering: tarmac > gravel/wet > grass
      const presets: readonly PacejkaVehiclePreset[] = ["street", "sport", "rally", "drift"];
      const surfaces: readonly VehicleSurfaceType[] = ["tarmac", "gravel", "grass", "wet"];
      expect(Object.keys(PACEJKA_VEHICLE_PRESETS).sort()).toEqual([...presets].sort());
      expect(Object.keys(VEHICLE_SURFACE_PROFILES).sort()).toEqual([...surfaces].sort());

      const tarmacF = evaluateCombinedPacejkaForces(0.12, 0, 3500, "sport", "tarmac").fx;
      const wetF = evaluateCombinedPacejkaForces(0.12, 0, 3500, "sport", "wet").fx;
      const grassF = evaluateCombinedPacejkaForces(0.12, 0, 3500, "sport", "grass").fx;
      expect(tarmacF).toBeGreaterThan(wetF);
      expect(wetF).toBeGreaterThan(grassF);
      expect(evaluateEngineTorque(4500, "sport")).toBeGreaterThan(300);

      // Step 4-wheel Pacejka controller under throttle + steering
      const vehicle = new PacejkaVehicleController({ pacejkaPreset: "sport", suspensionTravel: 0.18 });
      let state = vehicle.getState();
      for (let i = 0; i < 60; i += 1) {
        state = vehicle.step(1 / 60, { throttle: 1, brake: 0, steer: 0 });
      }
      expect(state.speedMps).toBeGreaterThan(3.0);
      expect(state.wheels.length).toBe(4);
      expect(state.wheels.every((w) => w.grounded && w.normalLoadN > 0)).toBe(true);

      // Turn under throttle -> yaw rate responds
      for (let i = 0; i < 30; i += 1) {
        state = vehicle.step(1 / 60, { throttle: 0.8, brake: 0, steer: 0.5 });
      }
      expect(Math.abs(state.yawRateRadPerSec)).toBeGreaterThan(0.05);

      expect(() => new PacejkaVehicleController({ pacejkaPreset: "f1" as PacejkaVehiclePreset })).toThrow(RangeError);
      expect(() => evaluatePacejkaForce(0.1, -100, sportLat)).toThrow(RangeError);
    });
  });

  /* ------------------------------------------------------------------------ */
  /* 10. Edinburgh Optics Ext, Sunfall-Cinema, Shutter Blur & Chipped Paint   */
  /* ------------------------------------------------------------------------ */
  describe("EdinburghOpticsExt & sunfall-cinema", () => {
    it("supports all 11 rain-clearing presets + sunfall-cinema polarized daylight grade, shutter blur, and chippedPaint", () => {
      expect(EDINBURGH_AFTER_RAIN_PRESET_IDS.length).toBe(11);
      for (const id of [
        "after-rain-white",
        "after-rain-haar",
        "after-rain-silver",
        "after-rain-firth",
        "after-rain-gilt",
        "after-rain-loch",
        "sunfall-cinema"
      ] as const) {
        expect(EDINBURGH_OPTICS_PRESETS[id]).toBeDefined();
        const pass = createEdinburghOpticsPass(id);
        expect(pass.descriptor.skySplit.cameraSkyExposureEv).toBeLessThan(pass.descriptor.skySplit.iblExposureEv);
      }

      // sunfall-cinema depth-aware separation checks:
      // 1) Zenith sky cobalt polarization deepens blue relative to horizon sky
      const skyHorizon = evaluateSunfallCinemaGrade([0.45, 0.55, 0.72], 5000, 0.15);
      const skyZenith = evaluateSunfallCinemaGrade([0.45, 0.55, 0.72], 5000, 0.95);
      expect(skyZenith[2] - skyZenith[0]).toBeGreaterThan(skyHorizon[2] - skyHorizon[0]);

      // 2) Far-valley cool teal aerial depth shifts distant foliage cooler than near foliage
      const nearFoliage = evaluateSunfallCinemaGrade([0.38, 0.48, 0.16], 15, 0.4);
      const farValley = evaluateSunfallCinemaGrade([0.38, 0.48, 0.16], 280, 0.4);
      expect(farValley[2]).toBeGreaterThan(nearFoliage[2]);
      expect(nearFoliage[0]).toBeGreaterThan(farValley[0]);

      // 3) High-dynamic-range sunlit metals remain strictly bounded in [0, 1] via log2-sigmoid shoulder
      const brightHdr = evaluateSunfallCinemaGrade([6.0, 4.8, 2.2], 10, 0.5);
      for (const ch of brightHdr) {
        expect(ch).toBeGreaterThanOrEqual(0);
        expect(ch).toBeLessThanOrEqual(1);
      }
      expect(brightHdr[0]).toBeGreaterThan(brightHdr[2]); // preserves warm hue without clipping to white

      // Rain-clearing preset evaluation stays finite and bounded
      const haar = evaluateEdinburghPresetGrade([0.4, 0.42, 0.44], "after-rain-haar", 60, 0.5);
      expect(haar.every((c) => Number.isFinite(c) && c >= 0 && c <= 1)).toBe(true);

      // Compile & validate all Edinburgh Optics, 180° shutter blur, and chippedPaint shaders
      validateGlslStage(EDINBURGH_OPTICS_GLSL, "frag", "edinburgh-optics");
      assertValidWgsl(EDINBURGH_OPTICS_WGSL, "post-fragment", "edinburgh-optics-wgsl");

      const sb = createShutterBlurPass({ shutterAngleDeg: 180, samples: 8 });
      expect(sb.shutterAngleDeg).toBe(180);
      validateGlslStage(SHUTTER_BLUR_GLSL, "frag", "shutter-blur-180");
      assertValidWgsl(SHUTTER_BLUR_WGSL, "post-fragment", "shutter-blur-wgsl");

      const chipped = createChippedPaintShaderSpec({ chipAmount: 0.65, wear: 0.4 });
      validateGlslStage(chipped.standaloneGlsl.vertex, "vert", "chipped-paint");
      validateGlslStage(chipped.standaloneGlsl.fragment, "frag", "chipped-paint");
      assertValidWgsl(chipped.wgsl.vertex, "material-vertex", "chipped-paint-vs");
      assertValidWgsl(chipped.wgsl.fragment, "material-fragment", "chipped-paint-fs");

      expect(() => createEdinburghOpticsPass("rain-unknown" as "sunfall-cinema")).toThrow(RangeError);
      expect(() => createShutterBlurPass({ shutterAngleDeg: 0 })).toThrow(RangeError);
      expect(() => createChippedPaintShaderSpec({ chipAmount: 2 })).toThrow(RangeError);
    });
  });

  /* ------------------------------------------------------------------------ */
  /* 11. Architectural Shift-Lens `camera.perspective({ shiftX, shiftY })`    */
  /* ------------------------------------------------------------------------ */
  describe("camera.perspective shift-lens support", () => {
    it("preserves optional shiftX/shiftY without mutating defaults, validates finiteness, and keeps verticals parallel", () => {
      const plain = camera.perspective();
      expect(plain).not.toHaveProperty("shiftX");
      expect(plain).not.toHaveProperty("shiftY");

      const shiftedSpec = camera.perspective({
        position: [0, 1.6, 8],
        target: [0, 1.6, 0],
        fov: 45,
        shiftX: -0.05,
        shiftY: 0.22
      });
      expect(shiftedSpec.shiftX).toBe(-0.05);
      expect(shiftedSpec.shiftY).toBe(0.22);

      const baseProj = createCameraProjection(shiftedSpec, 16 / 9);
      const shiftedProj = applyPerspectiveShiftProjection(baseProj, shiftedSpec.shiftX, shiftedSpec.shiftY);
      expect(shiftedProj[8]).toBeCloseTo(baseProj[8]! - 0.10, 5);
      expect(shiftedProj[9]).toBeCloseTo(baseProj[9]! + 0.44, 5);

      // Architectural parallel verticals invariant: for any vertical line (x0, y, z0) in view space,
      // x_ndc is strictly independent of y!
      const projectX = (x: number, y: number, z: number) => {
        const cx = shiftedProj[0]! * x + shiftedProj[4]! * y + shiftedProj[8]! * z + shiftedProj[12]!;
        const cw = shiftedProj[3]! * x + shiftedProj[7]! * y + shiftedProj[11]! * z + shiftedProj[15]!;
        return cx / cw;
      };
      expect(projectX(2.5, 0, -10)).toBeCloseTo(projectX(2.5, 18, -10), 6);

      expect(() => camera.perspective({ shiftX: Number.NaN })).toThrow(RangeError);
      expect(() => camera.perspective({ shiftY: Number.POSITIVE_INFINITY })).toThrow(RangeError);
    });
  });

  /* ------------------------------------------------------------------------ */
  /* 12. Package 16 & 17 Pure Public Builders (`frontierSystems.ts`)          */
  /* ------------------------------------------------------------------------ */
  describe("frontierSystems pure builders", () => {
    it("mounts all Package 16 & 17 builders cleanly into Aura3D scenes with zero side effects", () => {
      const saturn = worldPlanet({ preset: "saturn", radius: 12 });
      expect(saturn.ringShaderSpec).not.toBeNull();
      expect(saturn.bakeTransmittanceLut({ width: 16, height: 8 }).data.length).toBe(16 * 8 * 4);

      const bh = worldBlackHole({ radius: 3, spin: 0.9, accretionDisk: { tempK: 7500 } });
      expect(bh.iscoRs).toBeLessThan(2.0);
      expect(bh.bakeDeflectionLut({ size: 32 }).angles.length).toBe(32);

      const aurora = skyAurora({ intensity: 1.4, colors: ["#20f578", "#2d84f2", "#c7288f"] });
      expect(aurora.groundTintRgb[1]).toBeGreaterThan(0);

      const nebula = skyNebula({ palette: "carina", mode: "baked" });
      expect(nebula.bakeEquirectangular({ width: 8, height: 4 }).data.length).toBe(8 * 4 * 4);

      const warp = effectsWarpLines({ speed: 2.0, tint: "#99ccff", count: 64 });
      expect(warp.instances.count).toBe(64);

      const fo = worldFloatingOrigin({ recenterDistance: 500 });
      expect(fo.controller.update([600, 0, 0])?.recenterIndex).toBe(1);

      const pt = rendererPathTrace({ denoise: "hush", maxBounces: 4 });
      expect(pt.fallbackPostPass.name).toContain("path-trace-denoise");

      const dir = cameraDirector({
        shots: [{ id: "main", position: [0, 2, 6], target: [0, 1, 0] }]
      });
      expect(dir.update(0.016).activeShotId).toBe("main");

      const cut = cameraIsometricCutaway({ target: [0, 1, 0], radius: 2.0 });
      expect(cut.update([8, 8, 8]).distance).toBeGreaterThan(10);
      expect(cut.wallMaterial.kind).toBe("custom");

      const portal = worldPortal({ id: "p1", linkedTo: "p2", size: [2, 3], scaleRatio: 1.5 });
      expect(portal.surfaceMaterial.kind).toBe("custom");

      const car = physicsVehicle({ pacejkaPreset: "rally", surfaces: ["gravel", "tarmac"] });
      expect(car.step(1 / 60, { throttle: 1, brake: 0, steer: 0 }).wheels.length).toBe(4);

      const sunfall = looksEdinburghOrSunfall("sunfall-cinema");
      expect(sunfall.preset).toBe("sunfall-cinema");
      expect(sunfall.shutterBlurPass).not.toBeNull();

      const paint = materialChippedPaint({ baseColor: "#2d5748", chipAmount: 0.6 });
      expect(paint.kind).toBe("custom");

      // Compose all scene-graph builders into an Aura3D scene snapshot cleanly
      const snap = scene()
        .add(saturn)
        .add(bh)
        .add(aurora)
        .add(nebula)
        .add(warp)
        .add(fo)
        .add(portal)
        .add(car)
        .add(sunfall)
        .camera(camera.perspective({ position: [0, 3, 12], target: [0, 1, 0], shiftY: 0.1 }))
        .toJSON();
      expect(snap.nodes.length).toBe(9);
    });
  });
});
