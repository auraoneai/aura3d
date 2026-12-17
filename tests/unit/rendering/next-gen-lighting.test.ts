import { describe, expect, it } from "vitest";
import {
  evaluateLtcAreaLight,
  evaluateLtcDisc,
  evaluateLtcRect,
  evaluateLtcSphere,
  evaluateLtcTube,
  generateLtcLutTables,
  getLtcLutTables,
  LTC_AREA_LIGHTS_SHADER_SOURCES,
  LTC_LUT_SIZE,
  normalizeAreaLightSpec,
  packLtcAreaLightUniforms,
  sampleLtcLut
} from "../../../packages/rendering/src/lighting/LtcAreaLights";
import {
  evaluateRectAreaLightLtc,
  RECT_CELL_SPAN,
  RECT_DEFAULT_INTEGRATION_MODE,
  RECT_MAX_CELLS,
  rectBudgetCapCells,
  rectQuadratureAxis
} from "../../../packages/rendering/src/lighting/RectIntegration";
import {
  computeSsrBlendMask,
  equirectPixelToDirection,
  evaluateVoxelSh9Irradiance,
  extractLightsFromEnvironment,
  LightMapBaker,
  normalizeRadianceCacheOptions,
  normalizeVoxelReflectionsOptions,
  RadianceCacheSystem,
  VOXEL_LIGHTING_SHADER_SOURCES,
  VoxelRadianceGrid
} from "../../../packages/rendering/src/lighting/VoxelConeReflections";
import {
  buildWavefrontContactShadowUniforms,
  computeReceiverPlaneDepthGradient,
  computeUmbraSafeMask,
  evaluateNearFieldHorizonBounce,
  evaluateSlopeCorrectedPcss,
  evaluateWavefrontContactShadowRay,
  interleavedGradientNoise,
  normalizeWavefrontContactShadowOptions,
  WAVEFRONT_CONTACT_SHADOWS_SHADER_SOURCES
} from "../../../packages/rendering/src/lighting/WavefrontContactShadows";
import {
  allocateShadowAtlasSlots,
  blendReflectionProbes,
  CLUSTERED_LIGHT_GRID_SHADER_SOURCES,
  ClusteredLightGrid,
  computeClusterSliceDepth,
  computeClusterSliceIndex,
  computeParallaxCorrectedReflectionDir,
  MAX_CLUSTERED_DYNAMIC_LIGHTS,
  normalizeClusteredLightGridConfig,
  type ClusteredLightEntry
} from "../../../packages/rendering/src/lighting/ClusteredLightGrid";

function assertBalancedBraces(source: string, label: string): void {
  let depth = 0;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
    expect(depth, `${label} unbalanced closing brace at offset ${i}`).toBeGreaterThanOrEqual(0);
  }
  expect(depth, `${label} unclosed braces`).toBe(0);
}

describe("WP-03: Analytic Heitz LTC Area Lights + RectIntegration", () => {
  it("generates finite, energy-bounded 64×64 ltc_mat and ltc_mag Float32Array LUTs", () => {
    const tables = getLtcLutTables();
    expect(tables.size).toBe(LTC_LUT_SIZE);
    expect(tables.ltcMat).toBeInstanceOf(Float32Array);
    expect(tables.ltcMag).toBeInstanceOf(Float32Array);
    expect(tables.ltcMat.length).toBe(64 * 64 * 4);
    expect(tables.ltcMag.length).toBe(64 * 64 * 4);

    for (let i = 0; i < tables.ltcMat.length; i++) {
      expect(Number.isFinite(tables.ltcMat[i]!)).toBe(true);
      expect(Number.isFinite(tables.ltcMag[i]!)).toBe(true);
    }

    for (const r of [0.05, 0.2, 0.5, 0.9]) {
      for (const nv of [0.15, 0.5, 0.95]) {
        const s = sampleLtcLut(tables, r, nv);
        expect(s.norm).toBeGreaterThan(0);
        expect(s.norm).toBeLessThanOrEqual(1.001);
        expect(s.fresnel).toBeGreaterThanOrEqual(0);
        expect(s.fresnel).toBeLessThanOrEqual(s.norm + 1e-5);
      }
    }
  });

  it("matches adaptive rectQuadratureAxis GGX energy closely on standard rectangular geometry", () => {
    expect(RECT_DEFAULT_INTEGRATION_MODE).toBe("ltc");
    expect(RECT_CELL_SPAN).toBe(0.85);
    expect(RECT_MAX_CELLS).toBe(20);
    expect(rectBudgetCapCells(20, 20, 64)).toEqual([4, 4]);
    expect(rectQuadratureAxis(1, 0, 0.5).length).toBeGreaterThan(0);

    const tables = getLtcLutTables();
    // Standard overhead rectangular softbox facing downward at z = 1.5 onto receiver at origin (N = +Z).
    for (const roughness of [0.18, 0.35, 0.65]) {
      for (const deg of [0, 30, 55]) {
        const rad = (deg * Math.PI) / 180;
        const nv = Math.cos(rad);
        const vx = Math.sin(rad);
        const z = 1.5;
        // Center panel right on the specular reflection axis so both LTC and quadrature integrate the main lobe.
        const cx = -z * (vx / nv);
        const surface = {
          position: [0, 0, 0] as const,
          normal: [0, 0, 1] as const,
          viewDir: [vx, 0, nv] as const,
          roughness,
          diffuseColor: [0.6, 0.6, 0.6] as const,
          specularF0: [1, 1, 1] as const
        };
        const light = {
          position: [cx, 0, z] as const,
          direction: [0, 0, -1] as const,
          up: [0, 1, 0] as const,
          size: [2.0, 1.2] as const,
          color: [1, 1, 1] as const,
          intensity: 1.0
        };

        const ltcRes = evaluateRectAreaLightLtc(surface, light, { mode: "ltc", tables });
        const quadRes = evaluateRectAreaLightLtc(surface, light, { mode: "quadrature", tables });

        // Diffuse Lambertian integral matches exact polygon form factor very closely (< 2%).
        expect(Math.abs(ltcRes.diffuseFormFactor - quadRes.diffuseFormFactor)).toBeLessThan(0.015);
        // Specular LTC closely tracks height-correlated Smith-GGX adaptive quadrature (< 12% relative error).
        const relSpecErr = Math.abs(ltcRes.specularFormFactor - quadRes.specularFormFactor) / Math.max(quadRes.specularFormFactor, 1e-4);
        expect(relSpecErr, `roughness=${roughness}, angle=${deg}°`).toBeLessThan(0.12);
      }
    }
  });

  it("handles rect twoSided back-face culling, textured UV/LOD filtering, and anisotropic highlights", () => {
    const surface = {
      position: [0, 0, 0] as const,
      normal: [0, 1, 0] as const,
      viewDir: [0, 0.8, 0.6] as const,
      roughness: 0.3,
      diffuseColor: [0.5, 0.5, 0.5] as const,
      specularF0: [0.04, 0.04, 0.04] as const,
      sampleTexture: (u: number, v: number) => [u, v, 0.5] as const
    };
    // Back-facing panel pointing UP (+Y) away from floor receiver at y = 0.
    const backOneSided = evaluateLtcRect(surface, {
      shape: "rect",
      position: [0, 2, -1],
      direction: [0, 1, 0],
      size: [2, 1],
      intensity: 3,
      twoSided: false
    });
    expect(backOneSided.total[0]).toBe(0);
    expect(backOneSided.specularFormFactor).toBe(0);

    const backTwoSided = evaluateLtcRect(surface, {
      shape: "rect",
      position: [0, 2, -1],
      direction: [0, 1, 0],
      size: [2, 1],
      intensity: 3,
      twoSided: true
    });
    expect(backTwoSided.total[0]).toBeGreaterThan(0.01);

    const textured = evaluateLtcRect(surface, {
      shape: "rect",
      position: [0, 2, -1],
      direction: [0, -1, 0],
      size: [2, 1.5],
      intensity: 2,
      textured: true
    });
    expect(textured.textureLookup).toBeDefined();
    expect(textured.textureLookup!.u).toBeGreaterThanOrEqual(0);
    expect(textured.textureLookup!.u).toBeLessThanOrEqual(1);
    expect(textured.textureLookup!.v).toBeGreaterThanOrEqual(0);
    expect(textured.textureLookup!.v).toBeLessThanOrEqual(1);
    expect(textured.textureLookup!.lod).toBeGreaterThanOrEqual(0);

    const iso = evaluateLtcRect(surface, {
      shape: "rect",
      position: [0, 2, -1.2],
      direction: [0, -1, 0],
      size: [0.6, 2.2],
      intensity: 2,
      anisotropic: false
    });
    const aniso = evaluateLtcRect({ ...surface, tangent: [1, 0, 0] }, {
      shape: "rect",
      position: [0, 2, -1.2],
      direction: [0, -1, 0],
      size: [0.6, 2.2],
      intensity: 2,
      anisotropic: true,
      anisotropy: 0.75
    });
    expect(Number.isFinite(aniso.specularFormFactor)).toBe(true);
    expect(aniso.specularFormFactor).toBeGreaterThan(0);
    expect(Math.abs(aniso.specularFormFactor - iso.specularFormFactor)).toBeGreaterThan(1e-4);
  });

  it("evaluates Linear Tube, Disc, and Sphere LTC lights with finite, bounded, distance-monotonic energy", () => {
    const surface = {
      position: [0, 0, 0] as const,
      normal: [0, 1, 0] as const,
      viewDir: [0, 0.7071, 0.7071] as const,
      roughness: 0.25,
      diffuseColor: [0.4, 0.4, 0.4] as const,
      specularF0: [0.8, 0.8, 0.8] as const
    };

    const shapes = [
      { shape: "tube" as const, size: [2.4, 0.08] as const, fn: evaluateLtcTube },
      { shape: "disc" as const, size: [0.7, 0.7] as const, fn: evaluateLtcDisc },
      { shape: "sphere" as const, size: [0.5, 0.5] as const, fn: evaluateLtcSphere }
    ];

    for (const { shape, size, fn } of shapes) {
      const near = fn(surface, {
        shape,
        position: [0, 1.5, -1.2],
        direction: [0, -1, 0],
        size,
        color: [1, 0.9, 0.8],
        intensity: 4
      });
      const far = fn(surface, {
        shape,
        position: [0, 4.5, -3.6],
        direction: [0, -1, 0],
        size,
        color: [1, 0.9, 0.8],
        intensity: 4
      });
      const belowHorizon = evaluateLtcAreaLight(surface, {
        shape,
        position: [0, -3.0, 0],
        direction: [0, 1, 0],
        size,
        intensity: 4
      });

      expect(Number.isFinite(near.specularFormFactor), `${shape} near spec finite`).toBe(true);
      expect(Number.isFinite(near.diffuseFormFactor), `${shape} near diff finite`).toBe(true);
      expect(near.specularFormFactor, `${shape} near spec > 0`).toBeGreaterThan(0);
      expect(near.specularFormFactor, `${shape} near spec <= 1`).toBeLessThanOrEqual(1.001);
      expect(near.diffuseFormFactor, `${shape} near diff > 0`).toBeGreaterThan(0);
      expect(near.diffuseFormFactor, `${shape} near diff <= 1`).toBeLessThanOrEqual(1.001);
      expect(near.total[0], `${shape} closer > farther`).toBeGreaterThan(far.total[0]);
      expect(belowHorizon.total[0], `${shape} below horizon == 0`).toBe(0);

      const packed = packLtcAreaLightUniforms({ shape, position: [0, 2, 0], size, intensity: 2 });
      expect(packed.buffer.length).toBe(24);
    }
  });
});

describe("WP-03: HDRI Importance-Sampled Shadow-Light Extraction", () => {
  it("extracts exact sun peak direction, chromaticity, and non-overlapping residual SH9 from an equirectangular HDRI", () => {
    const width = 64;
    const height = 32;
    const data = new Float32Array(width * height * 4);
    const rawSun = [0.55, 0.72, -0.42] as const;
    const sunLen = Math.hypot(rawSun[0], rawSun[1], rawSun[2]);
    const sunDir = [rawSun[0] / sunLen, rawSun[1] / sunLen, rawSun[2] / sunLen] as const;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const dir = equirectPixelToDirection(x, y, width, height);
        const cosAng = dir[0] * sunDir[0] + dir[1] * sunDir[1] + dir[2] * sunDir[2];
        // Cool ambient sky + sharp intense warm solar disk.
        const sky = Math.max(0.05, dir[1] * 0.5 + 0.5);
        let r = 0.08 * sky;
        let g = 0.14 * sky;
        let b = 0.25 * sky;
        if (cosAng > 0.985) {
          const lobe = Math.pow((cosAng - 0.985) / 0.015, 2) * 180;
          r += lobe * 1.0;
          g += lobe * 0.85;
          b += lobe * 0.62;
        }
        const off = (y * width + x) * 4;
        data[off] = r;
        data[off + 1] = g;
        data[off + 2] = b;
        data[off + 3] = 1;
      }
    }

    const result = extractLightsFromEnvironment({ width, height, data }, { maxLights: 3, castShadows: true, sunThreshold: 4.0 });
    expect(result.lights.length).toBeGreaterThanOrEqual(1);
    expect(result.lights.length).toBeLessThanOrEqual(3);

    const sun = result.lights[0]!;
    expect(sun.kind).toBe("directional");
    expect(sun.castShadow).toBe(true);
    const alignment = sun.direction[0] * sunDir[0] + sun.direction[1] * sunDir[1] + sun.direction[2] * sunDir[2];
    expect(alignment).toBeGreaterThan(0.995);
    expect(sun.color[0]).toBeGreaterThan(sun.color[1]);
    expect(sun.color[1]).toBeGreaterThan(sun.color[2]);
    expect(sun.intensity).toBeGreaterThan(0);

    // Residual SH9 preserves cool ambient sky without exploding.
    expect(result.residualAmbientSh9.length).toBe(9);
    const skyUp = evaluateVoxelSh9Irradiance(result.residualAmbientSh9, [0, 1, 0]);
    expect(skyUp[2]).toBeGreaterThan(skyUp[0]); // Cool blue sky dominates residual ambient

    // Also verifies 3-channel RGB equirectangular buffers + multi-lobe separation.
    const rgbData = new Float32Array(width * height * 3);
    const rimDir = [-0.7, 0.5, 0.5099] as const;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const dir = equirectPixelToDirection(x, y, width, height);
        const cSun = dir[0] * sunDir[0] + dir[1] * sunDir[1] + dir[2] * sunDir[2];
        const cRim = dir[0] * rimDir[0] + dir[1] * rimDir[1] + dir[2] * rimDir[2];
        let r = 0.05, g = 0.05, b = 0.08;
        if (cSun > 0.985) { r += 120; g += 100; b += 70; }
        if (cRim > 0.96) { r += 18; g += 26; b += 42; }
        const off = (y * width + x) * 3;
        rgbData[off] = r; rgbData[off + 1] = g; rgbData[off + 2] = b;
      }
    }
    const multi = extractLightsFromEnvironment({ width, height, data: rgbData, channels: 3 }, { maxLights: 2 });
    expect(multi.lights.length).toBe(2);
    const sepDot =
      multi.lights[0]!.direction[0] * multi.lights[1]!.direction[0] +
      multi.lights[0]!.direction[1] * multi.lights[1]!.direction[1] +
      multi.lights[0]!.direction[2] * multi.lights[1]!.direction[2];
    expect(sepDot).toBeLessThan(0.5);
  });
});

describe("WP-03: Voxel Cone Reflections, Online Multi-Bounce Radiance Cache & LightMapBaker", () => {
  it("supports 32³, 64³, and 128³ camera-independent voxel grids", () => {
    for (const [res, expectedMips] of [[32, 6], [64, 7], [128, 8]] as const) {
      const g = new VoxelRadianceGrid({ resolution: res, bounds: { min: [-8, 0, -8], max: [8, 16, 8] } });
      expect(g.resolution).toBe(res);
      expect(g.mipLevels.length).toBe(expectedMips);
      expect(g.injectVoxel([0, 8, 0], [3, 2, 1], 1)).toBe(true);
    }
  });

  it("conserves energy in mipmaps/cones, traces DDA mirrors for roughness < 0.12, and eliminates off-screen SSR holes", () => {
    const grid = new VoxelRadianceGrid({
      resolution: 32,
      bounds: { min: [-8, 0, -8], max: [8, 8, 8] },
      roughnessCones: true,
      fallbackWithSsr: true
    });

    // Inject a bright orange emissive wall at z = -4.
    grid.injectBox([-4, 0.5, -4.5], [4, 5.5, -3.5], [6.0, 2.5, 0.5], 1.0);
    grid.rebuildMipmaps();

    // Energy conservation across all mip levels: no mip texel exceeds peak injected radiance.
    const peak = grid.peakInjectedRadiance();
    for (const level of grid.mipLevels) {
      for (let i = 0; i < level.rgba.length; i += 4) {
        expect(level.rgba[i]!).toBeLessThanOrEqual(peak + 1e-4);
        expect(level.rgba[i + 1]!).toBeLessThanOrEqual(peak + 1e-4);
        expect(level.rgba[i + 2]!).toBeLessThanOrEqual(peak + 1e-4);
        expect(level.rgba[i + 3]!).toBeLessThanOrEqual(1.0001);
      }
    }

    // Mirror reflection (roughness 0.05 < 0.12) uses exact DDA and hits the orange wall.
    const mirror = grid.evaluateReflections([0, 2.0, 0], [0, 0, 1], [0, 0, 1], 0.05);
    expect(mirror.mode).toBe("dda-mirror");
    // Ray going in +Z misses wall at z=-4; flip normal/view to reflect toward -Z!
    const mirrorHit = grid.evaluateReflections([0, 2.0, 0], [0, 0, -1], [0, 0, -1], 0.05);
    expect(mirrorHit.mode).toBe("dda-mirror");
    expect(mirrorHit.voxelRadiance[0]).toBeGreaterThan(2.0);
    expect(mirrorHit.voxelRadiance[0]).toBeLessThanOrEqual(peak + 1e-4);
    expect(mirrorHit.voxelRadiance[0]).toBeGreaterThan(mirrorHit.voxelRadiance[2]);

    // Rough surface (roughness 0.5 >= 0.12) uses radiance mip cones and conserves energy.
    const rough = grid.evaluateReflections([0, 2.0, 0], [0, 0, -1], [0, 0, -1], 0.5);
    expect(rough.mode).toBe("cone-trace");
    expect(rough.voxelRadiance[0]).toBeGreaterThan(0.2);
    expect(rough.voxelRadiance[0]).toBeLessThanOrEqual(peak + 1e-4);

    // Smooth SSR blend mask removes off-screen holes (off-screen uv -> mask 0 -> pure voxel radiance).
    expect(computeSsrBlendMask([0.5, 0.5], 1.0, 0.12)).toBeCloseTo(1.0, 5);
    expect(computeSsrBlendMask([1.05, 0.5], 1.0, 0.12)).toBe(0);
    expect(computeSsrBlendMask([0.04, 0.5], 1.0, 0.12)).toBeGreaterThan(0);
    expect(computeSsrBlendMask([0.04, 0.5], 1.0, 0.12)).toBeLessThan(1);

    const offscreenFallback = grid.evaluateReflections([0, 2.0, 0], [0, 0, -1], [0, 0, -1], 0.05, {
      color: [0, 0, 0],
      uv: [-0.1, 0.5],
      confidence: 1.0
    });
    expect(offscreenFallback.ssrMask).toBe(0);
    expect(offscreenFallback.radiance[0]).toBeGreaterThan(2.0);
  });

  it("converges online multi-bounce diffuse GI in RadianceCacheSystem and reacts instantaneously to moving lights", () => {
    const cache = new RadianceCacheSystem({
      bounces: 3,
      resolution: 32,
      bounds: { min: [-4, 0, -4], max: [4, 4, 4] },
      dynamicUpdate: true,
      energyConservation: 0.85
    });

    const surfaces = [];
    // Red left wall (x = -3), green right wall (x = +3), white floor (y = 0.25) and white ceiling (y = 3.5).
    for (let z = -3; z <= 3; z += 0.5) {
      for (let y = 0.5; y <= 3.5; y += 0.5) {
        surfaces.push({ position: [-3.0, y, z] as const, normal: [1, 0, 0] as const, albedo: [0.85, 0.08, 0.08] as const });
        surfaces.push({ position: [3.0, y, z] as const, normal: [-1, 0, 0] as const, albedo: [0.08, 0.85, 0.08] as const });
      }
      for (let x = -2.5; x <= 2.5; x += 0.5) {
        surfaces.push({ position: [x, 0.25, z] as const, normal: [0, 1, 0] as const, albedo: [0.75, 0.75, 0.75] as const });
        surfaces.push({ position: [x, 3.5, z] as const, normal: [0, -1, 0] as const, albedo: [0.75, 0.75, 0.75] as const });
      }
    }
    cache.setSurfaces(surfaces);

    // Light near red wall.
    const summaryLeft = cache.update([
      { kind: "point", positionOrDirection: [-1.8, 2.0, 0], color: [1, 1, 1], intensity: 28, range: 10 }
    ]);
    expect(summaryLeft.bouncesExecuted).toBe(3);
    expect(summaryLeft.bounceEnergies.length).toBe(4); // bounce 0..3
    const [e0, e1, e2, e3] = summaryLeft.bounceEnergies;
    expect(e0!).toBeGreaterThan(0);
    // Strict multi-bounce increase with diminishing geometric series increments (convergence!).
    expect(e1!).toBeGreaterThan(e0!);
    expect(e2!).toBeGreaterThan(e1!);
    expect(e3!).toBeGreaterThanOrEqual(e2!);
    expect(e3! - e2!).toBeLessThan(e1! - e0!);

    // White floor near the red wall picks up red color bleeding.
    const nearRedWall = cache.sampleIrradiance([-1.5, 0.4, 0], [0, 1, 0]);
    expect(nearRedWall[0]).toBeGreaterThan(nearRedWall[1]);

    // Move light to green wall -> instantaneous online response (green bounce now dominates near x=+1.5).
    cache.update([
      { kind: "point", positionOrDirection: [1.8, 2.0, 0], color: [1, 1, 1], intensity: 28, range: 10 }
    ]);
    const nearGreenWall = cache.sampleIrradiance([1.5, 0.4, 0], [0, 1, 0]);
    expect(nearGreenWall[1]).toBeGreaterThan(nearGreenWall[0]);
  });

  it("progressively bakes diffuse irradiance, AO, and 9-band SH9 via LightMapBaker", () => {
    const grid = new VoxelRadianceGrid({
      resolution: 32,
      bounds: { min: [-4, 0, -4], max: [4, 4, 4] }
    });
    grid.injectBox([-3.5, 3.0, -3.5], [3.5, 3.8, 3.5], [2.0, 1.5, 1.0], 1.0);
    grid.rebuildMipmaps();

    const baker = new LightMapBaker(grid, { resolution: 8, samples: 16, sh9: true, aoRadius: 2.0 });
    expect(baker.progress()).toBe(0);
    const half = baker.step(32);
    expect(half.completedTexels).toBe(32);
    expect(half.progress).toBeCloseTo(0.5, 5);
    const done = baker.bakeAll();
    expect(done.completedTexels).toBe(64);
    expect(done.progress).toBe(1);
    expect(done.diffuseIrradiance.length).toBe(64 * 4);
    expect(done.ambientOcclusion.length).toBe(64);
    expect(done.sh9Bands).not.toBeNull();
    expect(done.sh9Bands!.length).toBe(64 * 27);

    // Center texel sees ceiling emission and has valid SH9 evaluation.
    const centerIdx = 4 * 8 + 4;
    expect(done.diffuseIrradiance[centerIdx * 4]!).toBeGreaterThan(0.1);
    const shBands = Array.from({ length: 9 }, (_, b) => [
      done.sh9Bands![centerIdx * 27 + b * 3]!,
      done.sh9Bands![centerIdx * 27 + b * 3 + 1]!,
      done.sh9Bands![centerIdx * 27 + b * 3 + 2]!
    ] as const);
    const evalUp = evaluateVoxelSh9Irradiance(shBands, [0, 1, 0]);
    expect(evalUp[0]).toBeGreaterThan(0.05);
  });
});

describe("WP-03: Wavefront Contact Shadows, Umbra Masking, Receiver-Plane PCSS & Near-Field Bounce", () => {
  it("supports up to 60 coherent wavefront taps, 12-16 IGN raymarch taps, thickness rejection, and umbra-safe masking", () => {
    // Interleaved gradient noise in [0, 1) and spatially decorrelated.
    const n0 = interleavedGradientNoise(10, 10);
    const n1 = interleavedGradientNoise(11, 10);
    expect(n0).toBeGreaterThanOrEqual(0);
    expect(n0).toBeLessThan(1);
    expect(n0).not.toBeCloseTo(n1, 3);

    // Close contact occluder within thickness (depthDiff = 0.015 < thickness 0.04) -> strong contact shadow.
    const hitWavefront = evaluateWavefrontContactShadowRay(
      {
        pixel: [128, 128],
        uv: [0.5, 0.5],
        linearDepth: 2.0,
        screenRayUv: [0.05, 0.0],
        rayDepthDelta: 0.0,
        shadowMapVisibility: 1.0,
        sampleLinearDepth: (u) => (u > 0.515 && u < 0.525 ? 1.985 : 2.0)
      },
      { mode: "wavefront", samples: 60, thickness: 0.04, intensity: 0.9 }
    );
    expect(hitWavefront.skippedInUmbra).toBe(false);
    expect(hitWavefront.contactOcclusion).toBeGreaterThan(0.5);
    expect(hitWavefront.combinedVisibility).toBeLessThan(0.55);

    // WebGL2 16-tap IGN raymarch also detects the contact occluder cleanly.
    const hitRaymarch = evaluateWavefrontContactShadowRay(
      {
        pixel: [128, 128],
        uv: [0.5, 0.5],
        linearDepth: 2.0,
        screenRayUv: [0.05, 0.0],
        rayDepthDelta: 0.0,
        shadowMapVisibility: 1.0,
        sampleLinearDepth: (u) => (u > 0.51 && u < 0.53 ? 1.985 : 2.0)
      },
      { mode: "raymarch", samples: 16, thickness: 0.04, intensity: 0.9 }
    );
    expect(hitRaymarch.tapsExecuted).toBeLessThanOrEqual(16);
    expect(hitRaymarch.contactOcclusion).toBeGreaterThan(0.4);

    // Foreground depth jump far thicker than slab (depthDiff = 0.8 >> thickness 0.04) -> rejected, zero false halo!
    const rejectedThick = evaluateWavefrontContactShadowRay(
      {
        pixel: [128, 128],
        uv: [0.5, 0.5],
        linearDepth: 2.0,
        screenRayUv: [0.05, 0.0],
        rayDepthDelta: 0.0,
        shadowMapVisibility: 1.0,
        sampleLinearDepth: (u) => (u > 0.51 && u < 0.53 ? 1.2 : 2.0)
      },
      { mode: "wavefront", samples: 40, thickness: 0.04, intensity: 0.9 }
    );
    expect(rejectedThick.contactOcclusion).toBe(0);
    expect(rejectedThick.combinedVisibility).toBe(1);

    // Umbra-safe sub-texel masking: pixel already inside shadow-map umbra (vis 0.03 <= 0.08) skips raymarching!
    expect(computeUmbraSafeMask(0.03, 0.08)).toBe(0);
    const inUmbra = evaluateWavefrontContactShadowRay(
      {
        pixel: [128, 128],
        uv: [0.5, 0.5],
        linearDepth: 2.0,
        screenRayUv: [0.05, 0.0],
        rayDepthDelta: 0.0,
        shadowMapVisibility: 0.03,
        sampleLinearDepth: () => 1.985
      },
      { mode: "wavefront", samples: 60, thickness: 0.04, umbraThreshold: 0.08 }
    );
    expect(inUmbra.skippedInUmbra).toBe(true);
    expect(inUmbra.tapsExecuted).toBe(0);
    expect(inUmbra.umbraMask).toBe(0);
    expect(inUmbra.combinedVisibility).toBe(0.03); // Never double-darkened!
  });

  it("eliminates slope acne on steep cliffs via receiver-plane slope-corrected PCSS (onPlane)", () => {
    // Steep cliff receiver plane in shadow space: z(u, v) = 0.5 + 1.2 * (u - 0.5) - 0.8 * (v - 0.5).
    const grad = computeReceiverPlaneDepthGradient([0.002, 0], [0, 0.002], 0.0024, -0.0016);
    expect(grad.dzDu).toBeCloseTo(1.2, 5);
    expect(grad.dzDv).toBeCloseTo(-0.8, 5);

    const cliffDepth = (u: number, v: number) => 0.5 + 1.2 * (u - 0.5) - 0.8 * (v - 0.5);

    // Without receiver-plane onPlane offset, half the Poisson taps on the steep slope trigger false self-shadow acne!
    const naivePcss = evaluateSlopeCorrectedPcss({
      shadowUv: [0.5, 0.5],
      receiverDepth: 0.5,
      receiverPlaneGradient: grad,
      receiverPlaneBias: false,
      lightSize: 0.04,
      blockerSamples: 16,
      filterSamples: 16,
      sampleShadowDepth: cliffDepth
    });
    expect(naivePcss.blockerCount).toBeGreaterThan(4);
    expect(naivePcss.visibility).toBeLessThan(0.65);

    // With receiver-plane onPlane offset, slope acne is 100% eliminated on the unoccluded cliff!
    const onPlanePcss = evaluateSlopeCorrectedPcss({
      shadowUv: [0.5, 0.5],
      receiverDepth: 0.5,
      receiverPlaneGradient: grad,
      receiverPlaneBias: true,
      lightSize: 0.04,
      blockerSamples: 16,
      filterSamples: 16,
      sampleShadowDepth: cliffDepth
    });
    expect(onPlanePcss.blockerCount).toBe(0);
    expect(onPlanePcss.visibility).toBe(1.0);

    // Genuine occluder standing 0.15 closer to the light still casts a real shadow!
    const occludedPcss = evaluateSlopeCorrectedPcss({
      shadowUv: [0.5, 0.5],
      receiverDepth: 0.5,
      receiverPlaneGradient: grad,
      receiverPlaneBias: true,
      lightSize: 0.04,
      blockerSamples: 16,
      filterSamples: 16,
      sampleShadowDepth: (u, v) => Math.min(cliffDepth(u, v), 0.35)
    });
    expect(occludedPcss.blockerCount).toBe(16);
    expect(occludedPcss.visibility).toBe(0);
  });

  it("computes joint horizon-integrated colored near-field indirect bounce alongside AO", () => {
    const bounce = evaluateNearFieldHorizonBounce({
      uv: [0.5, 0.5],
      linearDepth: 3.0,
      normalView: [0, 0, 1],
      radiusUv: 0.04,
      thickness: 0.5,
      bounceIntensity: 0.6,
      // Neighboring red surface raised 0.15m closer to camera around the pixel.
      sampleLinearDepth: () => 2.85,
      sampleSceneColor: () => [4.0, 0.3, 0.2]
    });
    expect(bounce.aoVisibility).toBeLessThan(0.95);
    expect(bounce.aoVisibility).toBeGreaterThanOrEqual(0);
    expect(bounce.bounceRgb[0]).toBeGreaterThan(bounce.bounceRgb[1] * 5);
    expect(bounce.bounceRgb[0]).toBeGreaterThan(0.1);

    const packed = buildWavefrontContactShadowUniforms({ nearFieldBounce: true, samples: 60 });
    expect(packed.buffer.length).toBe(16);
    expect(packed.options.nearFieldBounce).toBe(true);
  });
});

describe("WP-03: Exponential-Z Clustered Light Grid (<= 2048 lights, WebGPU + WebGL2 RGBA8 LUT, Atlas, Probes)", () => {
  it("slices depth exponentially and bins 1,500 dynamic lights with bit-exact WebGL2 RGBA8 LUT parity", () => {
    expect(computeClusterSliceDepth(0, 24, 0.1, 500)).toBeCloseTo(0.1, 6);
    expect(computeClusterSliceDepth(24, 24, 0.1, 500)).toBeCloseTo(500, 3);
    for (let k = 0; k < 24; k++) {
      const midZ = computeClusterSliceDepth(k + 0.5, 24, 0.1, 500);
      expect(computeClusterSliceIndex(midZ, 24, 0.1, 500)).toBe(k);
    }

    const grid = new ClusteredLightGrid({
      maxLights: 2048,
      tileSize: 64,
      depthSlices: 24,
      maxLightsPerCluster: 64,
      shadows: "atlas",
      shadowAtlasSize: 2048,
      near: 0.1,
      far: 200
    });

    // Generate 1,500 deterministic dynamic lights (mix of in-frustum and off-frustum lights).
    const lights: ClusteredLightEntry[] = [];
    for (let i = 0; i < 1500; i++) {
      const seed = (i * 2654435761) >>> 0;
      const u = ((seed & 0xffff) / 0xffff) * 2 - 1;
      const v = (((seed >>> 16) & 0xffff) / 0xffff) * 2 - 1;
      // Put 120 lights behind the camera (+Z) so frustum culling is verified too.
      const z = i < 120 ? 15 + (i % 10) : -(1.5 + ((i * 73) % 160));
      const spread = Math.abs(z) * 0.45;
      lights.push({
        id: `L-${i}`,
        kind: i % 5 === 0 ? "spot" : "point",
        position: [u * spread, v * spread * 0.6, z],
        radius: 2.5 + (i % 4),
        color: [1, 0.9, 0.8],
        intensity: 1 + (i % 8),
        castShadow: i < 20
      });
    }

    const res = grid.binLights(lights, 1280, 720, { fovYRad: Math.PI / 3, near: 0.1, far: 200 });
    expect(res.stats.submittedLights).toBe(1500);
    expect(res.stats.activeLights).toBe(1500);
    expect(res.stats.culledLights).toBeGreaterThanOrEqual(120);
    expect(res.stats.nonEmptyClusters).toBeGreaterThan(100);
    expect(res.stats.totalLightAssignments).toBeGreaterThan(1000);
    expect(res.packedLights.length).toBe(1500 * 12);

    // Verify bit-exact round-trip of the compute-less WebGL2 RGBA8 spatial-grid LUT (wizgrav/cl2)!
    const { gridX, gridY, depthSlices, webgl2LutWidth, webgl2LutRgba8, webgl2IndexTexWidth, webgl2IndexTexRgba8 } = res;
    for (let tz = 0; tz < depthSlices; tz++) {
      for (let ty = 0; ty < gridY; ty++) {
        for (let tx = 0; tx < gridX; tx++) {
          const cid = (tz * gridY + ty) * gridX + tx;
          const lutPix = (ty * webgl2LutWidth + (tz * gridX + tx)) * 4;
          const decodedCount = webgl2LutRgba8[lutPix]!;
          const decodedOffset =
            webgl2LutRgba8[lutPix + 1]! +
            (webgl2LutRgba8[lutPix + 2]! << 8) +
            (webgl2LutRgba8[lutPix + 3]! << 16);
          expect(decodedCount).toBe(res.clusterCounts[cid]!);
          expect(decodedOffset).toBe(res.clusterOffsets[cid]!);

          for (let k = 0; k < decodedCount; k++) {
            const listPos = decodedOffset + k;
            const texelIdx = listPos >> 1;
            const txCoord = texelIdx % webgl2IndexTexWidth;
            const tyCoord = Math.floor(texelIdx / webgl2IndexTexWidth);
            const idxPix = (tyCoord * webgl2IndexTexWidth + txCoord) * 4;
            const lo = (listPos & 1) === 0 ? webgl2IndexTexRgba8[idxPix]! : webgl2IndexTexRgba8[idxPix + 2]!;
            const hi = (listPos & 1) === 0 ? webgl2IndexTexRgba8[idxPix + 1]! : webgl2IndexTexRgba8[idxPix + 3]!;
            expect(lo + (hi << 8)).toBe(res.lightIndexList[listPos]!);
          }
        }
      }
    }

    // Verify shadow atlas slots are non-overlapping and within [0, 1]^2.
    expect(res.shadowAtlasSlots.length).toBe(20);
    for (let i = 0; i < res.shadowAtlasSlots.length; i++) {
      const a = res.shadowAtlasSlots[i]!;
      expect(a.uvRect[0]).toBeGreaterThanOrEqual(0);
      expect(a.uvRect[1]).toBeGreaterThanOrEqual(0);
      expect(a.uvRect[0] + a.uvRect[2]).toBeLessThanOrEqual(1.0001);
      expect(a.uvRect[1] + a.uvRect[3]).toBeLessThanOrEqual(1.0001);
      for (let j = i + 1; j < res.shadowAtlasSlots.length; j++) {
        const b = res.shadowAtlasSlots[j]!;
        const overlapX = a.x < b.x + b.size && a.x + a.size > b.x;
        const overlapY = a.y < b.y + b.size && a.y + a.size > b.y;
        expect(overlapX && overlapY, `shadow atlas slots ${i} and ${j} overlap`).toBe(false);
      }
    }
  });

  it("blends localized parallax-corrected reflection probes smoothly by priority and bounds", () => {
    const probes = [
      { id: "room-outer", position: [0, 2, 0] as const, boxMin: [-10, 0, -10] as const, boxMax: [10, 5, 10] as const, blendDistance: 2.0, priority: 1 },
      { id: "hero-alcove", position: [0, 1.5, 0] as const, boxMin: [-3, 0, -3] as const, boxMax: [3, 4, 3] as const, blendDistance: 1.0, priority: 10 }
    ];

    // Deep inside hero alcove -> hero-alcove dominates with weight 1, global IBL weight 0.
    const inner = blendReflectionProbes([0, 1.5, 0], probes);
    expect(inner.activeProbes[0]?.id).toBe("hero-alcove");
    expect(inner.activeProbes[0]?.weight).toBeCloseTo(1, 5);
    expect(inner.globalIblWeight).toBeCloseTo(0, 5);

    // Near outer room edge -> partial fade into global sky IBL.
    const edge = blendReflectionProbes([9.2, 2.0, 0], probes);
    expect(edge.activeProbes[0]?.id).toBe("room-outer");
    expect(edge.globalIblWeight).toBeGreaterThan(0.1);
    expect(edge.globalIblWeight).toBeLessThan(0.9);

    // Outside all probes -> 100% global IBL.
    const outside = blendReflectionProbes([25, 2, 0], probes);
    expect(outside.activeProbes.length).toBe(0);
    expect(outside.globalIblWeight).toBe(1);

    // Parallax-corrected reflection vector stays unit-length and bends toward hit point relative to probe center.
    const pDir = computeParallaxCorrectedReflectionDir([2, 1, 0], [0, 1, 0], [-4, 0, -4], [4, 4, 4], [0, 2, 0]);
    expect(Math.hypot(pDir[0], pDir[1], pDir[2])).toBeCloseTo(1, 5);
    expect(pDir[0]).toBeGreaterThan(0.5); // Hit at (2, 4, 0) - probe(0, 2, 0) = (+2, +2, 0)
  });
});

describe("WP-03: Dual WGSL + GLSL ES 3.00 Shader Validity & RangeError Guards", () => {
  it("provides syntactically balanced, placeholder-free WGSL and GLSL ES 3.00 twins across all 4 modules", () => {
    const shaders: readonly [string, string, "wgsl" | "glsl" | "glsl-body"][] = [
      ["LTC WGSL", LTC_AREA_LIGHTS_SHADER_SOURCES.wgsl, "wgsl"],
      ["LTC GLSL", LTC_AREA_LIGHTS_SHADER_SOURCES.glsl, "glsl"],
      ["Voxel Reflections WGSL", VOXEL_LIGHTING_SHADER_SOURCES.reflections.wgsl, "wgsl"],
      ["Voxel Reflections GLSL", VOXEL_LIGHTING_SHADER_SOURCES.reflections.glsl, "glsl"],
      ["Voxel Reflections CustomPass WGSL", VOXEL_LIGHTING_SHADER_SOURCES.reflections.customPassWgsl, "wgsl"],
      ["Voxel Reflections CustomPass GLSL", VOXEL_LIGHTING_SHADER_SOURCES.reflections.customPassGlsl, "glsl-body"],
      ["Radiance Cache WGSL", VOXEL_LIGHTING_SHADER_SOURCES.radianceCache.wgsl, "wgsl"],
      ["Radiance Cache GLSL", VOXEL_LIGHTING_SHADER_SOURCES.radianceCache.glsl, "glsl"],
      ["Lightmap Baker WGSL", VOXEL_LIGHTING_SHADER_SOURCES.lightmapBaker.wgsl, "wgsl"],
      ["Lightmap Baker GLSL", VOXEL_LIGHTING_SHADER_SOURCES.lightmapBaker.glsl, "glsl"],
      ["Wavefront Contact WGSL", WAVEFRONT_CONTACT_SHADOWS_SHADER_SOURCES.computeWgsl, "wgsl"],
      ["Wavefront Contact GLSL", WAVEFRONT_CONTACT_SHADOWS_SHADER_SOURCES.raymarchGlsl, "glsl"],
      ["Wavefront Contact CustomPass WGSL", WAVEFRONT_CONTACT_SHADOWS_SHADER_SOURCES.customPassWgsl, "wgsl"],
      ["Wavefront Contact CustomPass GLSL", WAVEFRONT_CONTACT_SHADOWS_SHADER_SOURCES.customPassGlsl, "glsl-body"],
      ["Clustered Grid WGSL", CLUSTERED_LIGHT_GRID_SHADER_SOURCES.wgsl, "wgsl"],
      ["Clustered Grid GLSL", CLUSTERED_LIGHT_GRID_SHADER_SOURCES.glsl, "glsl"]
    ];

    for (const [label, src, kind] of shaders) {
      expect(src.length, `${label} non-empty`).toBeGreaterThan(200);
      assertBalancedBraces(src, label);
      expect(src, `${label} zero TODOs`).not.toMatch(/\bTODO\b|\bFIXME\b/i);
      expect(src, `${label} zero three.js`).not.toMatch(/\bTHREE\./);
      if (kind === "glsl") {
        expect(src, `${label} has #version 300 es`).toContain("#version 300 es");
      } else if (kind === "wgsl") {
        expect(src, `${label} has WGSL fn`).toContain("fn ");
      } else {
        expect(src, `${label} has void main()`).toContain("void main()");
      }
    }

    // Verify specific GPU capabilities exist in shaders.
    expect(WAVEFRONT_CONTACT_SHADOWS_SHADER_SOURCES.computeWgsl).toContain("@compute @workgroup_size(64, 1, 1)");
    expect(WAVEFRONT_CONTACT_SHADOWS_SHADER_SOURCES.computeWgsl).toContain("var<workgroup> depth_wave");
    expect(WAVEFRONT_CONTACT_SHADOWS_SHADER_SOURCES.raymarchGlsl).toContain("layout(location = 1) out vec4 outNearFieldBounce");
    expect(CLUSTERED_LIGHT_GRID_SHADER_SOURCES.wgsl).toContain("@compute @workgroup_size(4, 4, 4)");
    expect(CLUSTERED_LIGHT_GRID_SHADER_SOURCES.glsl).toContain("texelFetch(u_cl2ClusterLut");
  });

  it("enforces RangeError guards on invalid options across all WP-03 modules", () => {
    expect(() => generateLtcLutTables(2)).toThrow(RangeError);
    expect(() => normalizeAreaLightSpec({ shape: "cone" as never, position: [0, 0, 0], size: [1, 1] })).toThrow(RangeError);
    expect(() => normalizeAreaLightSpec({ shape: "rect", position: [0, 0, 0], size: [-1, 1] })).toThrow(RangeError);
    expect(() => normalizeAreaLightSpec({ shape: "rect", position: [NaN, 0, 0], size: [1, 1] })).toThrow(RangeError);
    expect(() => evaluateRectAreaLightLtc(
      { position: [0, 0, 0], normal: [0, 1, 0], viewDir: [0, 1, 0], roughness: 0.5 },
      { position: [0, 2, 0], size: [1, 1] },
      { mode: "bogus" as never }
    )).toThrow(RangeError);

    expect(() => normalizeVoxelReflectionsOptions({ resolution: 48 as never })).toThrow(RangeError);
    expect(() => normalizeVoxelReflectionsOptions({ bounds: { min: [2, 0, 0], max: [1, 2, 2] } })).toThrow(RangeError);
    expect(() => normalizeRadianceCacheOptions({ bounces: 4 as never })).toThrow(RangeError);
    expect(() => normalizeRadianceCacheOptions({ resolution: 128 as never })).toThrow(RangeError);
    expect(() => extractLightsFromEnvironment({ width: 4, height: 4, data: new Float32Array(10) })).toThrow(RangeError);
    expect(() => extractLightsFromEnvironment({ width: 4, height: 4, data: new Float32Array(4 * 4 * 4) }, { maxLights: 0 })).toThrow(RangeError);

    expect(() => normalizeWavefrontContactShadowOptions({ maxDistance: -1 })).toThrow(RangeError);
    expect(() => normalizeWavefrontContactShadowOptions({ samples: 100 })).toThrow(RangeError);
    expect(() => normalizeWavefrontContactShadowOptions({ mode: "magic" as never })).toThrow(RangeError);
    expect(() => normalizeWavefrontContactShadowOptions({ intensity: 1.5 })).toThrow(RangeError);

    expect(() => normalizeClusteredLightGridConfig({ maxLights: MAX_CLUSTERED_DYNAMIC_LIGHTS + 1 })).toThrow(RangeError);
    expect(() => normalizeClusteredLightGridConfig({ tileSize: 24 as never })).toThrow(RangeError);
    expect(() => normalizeClusteredLightGridConfig({ depthSlices: 0 })).toThrow(RangeError);
    expect(() => normalizeClusteredLightGridConfig({ near: 10, far: 5 })).toThrow(RangeError);
    expect(() => allocateShadowAtlasSlots([], 300)).toThrow(RangeError);
  });
});
