import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial.js";
import type { AuraCustomMaterialSpec, AuraCustomUniformSpec } from "../../../packages/engine/src/agent-api/nodes/types.js";
import {
  blendHexTileSamples,
  createHexTilingShaderSpec,
  createSilhouetteReliefShaderSpec,
  evaluateHexTileWeights,
  evaluateSilhouettePomRay,
  HEX_TILING_GLSL_CHUNK,
  HEX_TILING_WGSL_CHUNK,
  normalizeSilhouetteReliefOptions,
  SILHOUETTE_POM_GLSL_CHUNK,
  SILHOUETTE_POM_WGSL_CHUNK,
  SPOM_MAX_DEPTH,
  SPOM_MAX_REFINEMENT_STEPS,
  SPOM_MAX_STEPS,
  SPOM_MIN_DEPTH,
  SPOM_MIN_STEPS,
  type HexSpomShaderSpec
} from "../../../packages/rendering/src/materials/HexTilingAndSpom.js";
import {
  ANISOTROPIC_NOISE_GLSL_CHUNK,
  ANISOTROPIC_NOISE_WGSL_CHUNK,
  anisotropicNoise,
  createGlslStudyShaderSpec,
  createWearLayerShaderSpec,
  evaluateWearLayerMask,
  GLSL_STUDY_CATALOG,
  GLSL_STUDY_FAMILIES,
  GLSL_STUDY_IDS,
  WAVELET_NOISE_3D_GLSL_CHUNK,
  WAVELET_NOISE_3D_WGSL_CHUNK,
  waveletNoise3D,
  WEAR_LAYER_KINDS,
  WEAR_LAYER_PROFILES,
  type GlslStudyId,
  type Wave2ShaderSpec,
  type WearLayerKind
} from "../../../packages/rendering/src/materials/ProceduralStudiesWave2.js";
import {
  createBioluminescentShaderSpec,
  createGemstoneShaderSpec,
  createIceCrystalShaderSpec,
  createLavaCrustShaderSpec,
  createSlimeGelShaderSpec,
  createSoapBubbleShaderSpec,
  evaluateBelcourBarlaThinFilm,
  evaluateBioluminescentPulse,
  evaluateBlackbodyKelvin,
  evaluateGemstoneDispersion,
  GEMSTONE_PRESET_NAMES,
  GEMSTONE_PRESETS,
  type GemstonePreset,
  type OpticsShaderSpec
} from "../../../packages/rendering/src/materials/RefractiveOpticsShaders.js";

type PortableSpecLike = HexSpomShaderSpec | Wave2ShaderSpec | OpticsShaderSpec;

let cachedValidator: string | null | undefined;
const validatedGlslCache = new Set<string>();

function findGlslangValidator(): string | null {
  if (cachedValidator !== undefined) return cachedValidator;
  try {
    const bin = execFileSync("which", ["glslangValidator"], { encoding: "utf8" }).trim();
    cachedValidator = bin || null;
  } catch {
    cachedValidator = null;
  }
  return cachedValidator;
}

function assertValidGlslStage(source: string, stage: "vert" | "frag", label: string): void {
  expect(source).toContain("#version 300 es");
  expect(source).toMatch(/void\s+main\s*\(\s*\)/);
  const cacheKey = `${stage}:${source}`;
  if (validatedGlslCache.has(cacheKey)) return;

  const validator = findGlslangValidator();
  if (validator) {
    const dir = mkdtempSync(join(tmpdir(), "aura3d-wp07-"));
    const filePath = join(dir, `${label.replace(/[^a-zA-Z0-9_-]/g, "_")}.${stage}`);
    try {
      writeFileSync(filePath, source, "utf8");
      execFileSync(validator, ["-S", stage, filePath], { encoding: "utf8", stdio: "pipe" });
    } catch (error) {
      const err = error as { stdout?: string; stderr?: string; message?: string };
      throw new Error(
        `glslangValidator failed for ${label}.${stage}:\n${err.stdout ?? ""}\n${err.stderr ?? err.message ?? ""}`
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  validatedGlslCache.add(cacheKey);
}

function assertValidWgslPair(spec: PortableSpecLike): void {
  expect(spec.wgsl.vertex).toContain("/* @aura3d-bindings */");
  expect(spec.wgsl.vertex).toContain("@vertex fn vs_main");
  expect(spec.wgsl.vertex).toContain("aura.u_modelMatrix");
  expect(spec.wgsl.fragment).toContain("/* @aura3d-bindings */");
  expect(spec.wgsl.fragment).toContain("@fragment fn fs_main");
  expect(spec.wgsl.fragment).toContain("@location(0) vec4<f32>");
  // Balanced braces in both WGSL stages
  for (const src of [spec.wgsl.vertex, spec.wgsl.fragment]) {
    const opens = (src.match(/\{/g) ?? []).length;
    const closes = (src.match(/\}/g) ?? []).length;
    expect(opens).toBeGreaterThan(0);
    expect(opens).toBe(closes);
  }
}

function assertCompilesViaCustomMaterial(spec: PortableSpecLike, label: string): void {
  const uniforms: Record<string, AuraCustomUniformSpec> = {};
  for (const [name, u] of Object.entries(spec.uniforms)) {
    if (u.type === "texture2d") {
      uniforms[name] = { type: "texture2d" } as AuraCustomUniformSpec;
    } else {
      uniforms[name] = {
        type: u.type,
        value: Array.isArray(u.value) ? [...u.value] : u.value
      } as AuraCustomUniformSpec;
    }
  }
  const customSpec: AuraCustomMaterialSpec = {
    glsl: { vertex: spec.glsl.vertex, fragment: spec.glsl.fragment },
    wgsl: { vertex: spec.wgsl.vertex, fragment: spec.wgsl.fragment },
    uniforms,
    ...(spec.transparent !== undefined ? { transparent: spec.transparent } : {}),
    ...(spec.depthWrite !== undefined ? { depthWrite: spec.depthWrite } : {}),
    ...(spec.doubleSided ? { side: "double" as const } : {})
  };
  const compiled = createCustomShaderMaterial(customSpec);
  expect(compiled, `custom material failed for ${label}`).toBeTruthy();
}

function assertDualShaderValid(spec: PortableSpecLike, label: string): void {
  assertValidGlslStage(spec.standaloneGlsl.vertex, "vert", `${label}_v`);
  assertValidGlslStage(spec.standaloneGlsl.fragment, "frag", `${label}_f`);
  assertValidWgslPair(spec);
  assertCompilesViaCustomMaterial(spec, label);
}

describe("WP-07: Stochastic Hex-Tiling & Silhouette POM", () => {
  it("keeps hex-tiling barycentric sum === 1, weight sum === 1, and finite norm-preserving mip gradients across UV space", () => {
    const coords = [-7.35, -1.0, -0.25, 0.0, 0.3333, 0.5, 0.87, 2.41, 13.7];
    const ddx: readonly [number, number] = [0.006, 0.002];
    const ddy: readonly [number, number] = [-0.001, 0.005];
    const expectedDdxNorm = Math.hypot(ddx[0] * 3.5, ddx[1] * 3.5);
    const expectedDdyNorm = Math.hypot(ddy[0] * 3.5, ddy[1] * 3.5);

    for (const u of coords) {
      for (const v of coords) {
        const res = evaluateHexTileWeights(u, v, { scale: 3.5, blend: 0.35, rotation: true, seed: 4, ddx, ddy });
        expect(res.barycentricSum).toBeCloseTo(1.0, 10);
        expect(res.weightSum).toBeCloseTo(1.0, 10);
        expect(res.gradientsFinite).toBe(true);
        expect(res.varianceScale).toBeGreaterThanOrEqual(1.0 - 1e-9);
        expect(res.varianceScale).toBeLessThanOrEqual(Math.sqrt(3) + 1e-9);
        for (const tap of res.taps) {
          expect(tap.barycentricWeight).toBeGreaterThanOrEqual(-1e-9);
          expect(tap.barycentricWeight).toBeLessThanOrEqual(1.0 + 1e-9);
          expect(Math.hypot(tap.ddx[0], tap.ddx[1])).toBeCloseTo(expectedDdxNorm, 8);
          expect(Math.hypot(tap.ddy[0], tap.ddy[1])).toBeCloseTo(expectedDdyNorm, 8);
        }
      }
    }
  });

  it("preserves variance/contrast when histogramPreserve is enabled and validates hex-tiling dual shaders", () => {
    const samples: readonly [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]] = [
      [0.85, 0.75, 0.65],
      [0.70, 0.60, 0.50],
      [0.65, 0.55, 0.45]
    ];
    const equalWeights: readonly [number, number, number] = [1 / 3, 1 / 3, 1 / 3];
    const linear = blendHexTileSamples(samples, equalWeights, { histogramPreserve: false });
    const preserved = blendHexTileSamples(samples, equalWeights, { histogramPreserve: true });
    expect(preserved[0]).toBeGreaterThan(linear[0]);
    for (const ch of preserved) {
      expect(ch).toBeGreaterThanOrEqual(0);
      expect(ch).toBeLessThanOrEqual(1);
    }

    expect(HEX_TILING_GLSL_CHUNK).toContain("mx_hextiledimage");
    expect(HEX_TILING_GLSL_CHUNK).toContain("textureGrad");
    expect(HEX_TILING_WGSL_CHUNK).toContain("mx_hextiledimage");
    expect(HEX_TILING_WGSL_CHUNK).toContain("textureSampleGrad");

    const spec = createHexTilingShaderSpec({ scale: 6, blend: 0.4, rotation: true, histogramPreserve: true });
    assertDualShaderValid(spec, "hex_tiling");
  });

  it("clamps SPOM depth/steps/refinement, performs ray-exit silhouette clipping, and compiles dual shaders", () => {
    const low = normalizeSilhouetteReliefOptions({ depth: 0.00001, steps: 1, refinementSteps: 0 });
    expect(low.depth).toBe(SPOM_MIN_DEPTH);
    expect(low.steps).toBe(SPOM_MIN_STEPS);
    expect(low.refinementSteps).toBe(0);

    const high = normalizeSilhouetteReliefOptions({ depth: 9.5, steps: 400, refinementSteps: 99 });
    expect(high.depth).toBe(SPOM_MAX_DEPTH);
    expect(high.steps).toBe(SPOM_MAX_STEPS);
    expect(high.refinementSteps).toBe(SPOM_MAX_REFINEMENT_STEPS);

    const flatZeroHeight = () => 0.0;
    const clippedRes = evaluateSilhouettePomRay(
      [0.01, 0.5],
      [0.95, 0.0, 0.3],
      flatZeroHeight,
      { depth: 0.25, steps: 16, clipSilhouette: true, uvBounds: [0, 0, 1, 1] }
    );
    expect(clippedRes.clipped).toBe(true);

    const unclippedRes = evaluateSilhouettePomRay(
      [0.01, 0.5],
      [0.95, 0.0, 0.3],
      flatZeroHeight,
      { depth: 0.25, steps: 16, clipSilhouette: false, uvBounds: [0, 0, 1, 1] }
    );
    expect(unclippedRes.clipped).toBe(false);

    expect(SILHOUETTE_POM_GLSL_CHUNK).toContain("spomRaymarch");
    expect(SILHOUETTE_POM_WGSL_CHUNK).toContain("spomRaymarch");

    const spec = createSilhouetteReliefShaderSpec({ depth: 0.08, steps: 24, clipSilhouette: true });
    assertDualShaderValid(spec, "silhouette_relief");
  });

  it("throws RangeError for invalid Hex-Tiling and SPOM inputs", () => {
    expect(() => evaluateHexTileWeights(0.5, 0.5, { scale: 0 })).toThrow(RangeError);
    expect(() => evaluateHexTileWeights(0.5, 0.5, { blend: 0 })).toThrow(RangeError);
    expect(() => evaluateHexTileWeights(0.5, 0.5, { blend: 1.5 })).toThrow(RangeError);
    expect(() => evaluateHexTileWeights(Number.NaN, 0.5)).toThrow(RangeError);
    expect(() => createHexTilingShaderSpec({ roughness: -0.1 })).toThrow(RangeError);
    expect(() => createHexTilingShaderSpec({ metallic: 1.2 })).toThrow(RangeError);
    expect(() => createHexTilingShaderSpec({ baseColor: "not-a-color" })).toThrow(RangeError);

    expect(() => normalizeSilhouetteReliefOptions({ depth: -0.05 })).toThrow(RangeError);
    expect(() => normalizeSilhouetteReliefOptions({ depth: Number.NaN })).toThrow(RangeError);
    expect(() => normalizeSilhouetteReliefOptions({ steps: 0 })).toThrow(RangeError);
    expect(() => normalizeSilhouetteReliefOptions({ uvBounds: [0.5, 0, 0.5, 1] })).toThrow(RangeError);
  });
});

describe("WP-07: Procedural Shader Studies Wave 2 (48 Studies, Noise & 15 Wear Layers)", () => {
  it("registers all 8 families and all 48 study IDs, compiling every study in dual GLSL ES 3.00 + WGSL", () => {
    expect(GLSL_STUDY_FAMILIES).toEqual([
      "electronics",
      "thermal",
      "ceramics",
      "minerals",
      "ice",
      "textiles",
      "urban",
      "solid3D"
    ]);
    expect(GLSL_STUDY_IDS).toHaveLength(48);

    const familyCounts: Record<string, number> = {};
    for (const id of GLSL_STUDY_IDS) {
      const profile = GLSL_STUDY_CATALOG[id];
      expect(profile).toBeDefined();
      familyCounts[profile.family] = (familyCounts[profile.family] ?? 0) + 1;

      const spec = createGlslStudyShaderSpec(id, { scale: 4.5, seed: 3, speed: 0.8 });
      expect(spec.id).toBe(id);
      expect(spec.family).toBe(profile.family);
      assertDualShaderValid(spec, `study_${id}`);
    }

    expect(familyCounts).toEqual({
      electronics: 7,
      thermal: 4,
      ceramics: 6,
      minerals: 7,
      ice: 4,
      textiles: 8,
      urban: 6,
      solid3D: 6
    });
  });

  it("provides strictly periodic tileable waveletNoise3D and directional anisotropicNoise", () => {
    expect(WAVELET_NOISE_3D_GLSL_CHUNK).toContain("waveletNoise3D");
    expect(WAVELET_NOISE_3D_WGSL_CHUNK).toContain("waveletNoise3D");
    expect(ANISOTROPIC_NOISE_GLSL_CHUNK).toContain("anisotropicNoise");
    expect(ANISOTROPIC_NOISE_WGSL_CHUNK).toContain("anisotropicNoise");

    const period = 8;
    const samples: number[] = [];
    for (const [x, y, z] of [[0.35, 1.72, 2.91], [4.11, -2.3, 0.85], [7.6, 3.2, -5.4]] as const) {
      const a = waveletNoise3D(x, y, z, { period, octaves: 3, seed: 5 });
      const b = waveletNoise3D(x + period, y - 2 * period, z + 3 * period, { period, octaves: 3, seed: 5 });
      expect(a).toBeCloseTo(b, 10);
      expect(a).toBeGreaterThanOrEqual(-1);
      expect(a).toBeLessThanOrEqual(1);
      samples.push(a);
    }
    expect(new Set(samples.map((v) => v.toFixed(4))).size).toBeGreaterThan(1);

    // Anisotropic stretch along X varies less along X than along Y
    let deltaAlongX = 0;
    let deltaAlongY = 0;
    for (let i = 0; i < 12; i += 1) {
      const base = anisotropicNoise(i * 0.3, i * 0.2, 0.5, { direction: [1, 0, 0], anisotropy: 10, scale: 1.5, seed: 2 });
      const stepX = anisotropicNoise(i * 0.3 + 0.25, i * 0.2, 0.5, { direction: [1, 0, 0], anisotropy: 10, scale: 1.5, seed: 2 });
      const stepY = anisotropicNoise(i * 0.3, i * 0.2 + 0.25, 0.5, { direction: [1, 0, 0], anisotropy: 10, scale: 1.5, seed: 2 });
      deltaAlongX += Math.abs(stepX - base);
      deltaAlongY += Math.abs(stepY - base);
    }
    expect(deltaAlongX).toBeLessThan(deltaAlongY);
  });

  it("supports all 15 composable wear layer kinds with bounded CPU masks and dual WGSL+GLSL shaders", () => {
    expect(WEAR_LAYER_KINDS).toHaveLength(15);
    const requiredFromPrd: readonly WearLayerKind[] = [
      "scuff",
      "contact-wear",
      "pitting",
      "efflorescence",
      "rust",
      "soot",
      "charring",
      "lichen",
      "water-stain",
      "dust-tracks"
    ];
    for (const req of requiredFromPrd) {
      expect(WEAR_LAYER_KINDS).toContain(req);
    }

    for (const kind of WEAR_LAYER_KINDS) {
      expect(WEAR_LAYER_PROFILES[kind]).toBeDefined();
      const zero = evaluateWearLayerMask({ kind, amount: 0 }, [1.2, 0.4, -0.7], [0, 1, 0]);
      expect(zero.mask).toBe(0);

      const active = evaluateWearLayerMask({ kind, amount: 0.85, scale: 3.0, seed: 7 }, [1.2, 0.4, -0.7], [0, 1, 0]);
      expect(active.mask).toBeGreaterThanOrEqual(0);
      expect(active.mask).toBeLessThanOrEqual(1);
      expect(active.roughness).toBeGreaterThanOrEqual(0.04);
      expect(active.roughness).toBeLessThanOrEqual(1);
      expect(active.metallic).toBeGreaterThanOrEqual(0);
      expect(active.metallic).toBeLessThanOrEqual(1);
      for (const c of active.albedo) {
        expect(c).toBeGreaterThanOrEqual(0);
        expect(c).toBeLessThanOrEqual(1);
      }

      const spec = createWearLayerShaderSpec({ kind, amount: 0.65, scale: 2.5, seed: 2 });
      expect(spec.id).toBe(`wear-${kind}`);
      assertDualShaderValid(spec, `wear_${kind}`);
    }
  });

  it("throws RangeError on unknown study IDs, unknown wear kinds, and invalid noise/study options", () => {
    expect(() => createGlslStudyShaderSpec("nonexistent-study" as GlslStudyId)).toThrow(RangeError);
    expect(() => createGlslStudyShaderSpec("pcb-traces", { scale: 0 })).toThrow(RangeError);
    expect(() => createGlslStudyShaderSpec("pcb-traces", { speed: -1 })).toThrow(RangeError);
    expect(() => createGlslStudyShaderSpec("pcb-traces", { color: "invalid" })).toThrow(RangeError);

    expect(() => waveletNoise3D(0, 0, 0, { period: 1 })).toThrow(RangeError);
    expect(() => waveletNoise3D(0, 0, 0, { period: 4.5 })).toThrow(RangeError);
    expect(() => waveletNoise3D(Number.NaN, 0, 0)).toThrow(RangeError);
    expect(() => anisotropicNoise(0, 0, 0, { direction: [0, 0, 0] })).toThrow(RangeError);
    expect(() => anisotropicNoise(0, 0, 0, { anisotropy: 0.5 })).toThrow(RangeError);

    expect(() => createWearLayerShaderSpec({ kind: "unknown-wear" as WearLayerKind })).toThrow(RangeError);
    expect(() => createWearLayerShaderSpec({ kind: "rust", amount: 1.5 })).toThrow(RangeError);
    expect(() => createWearLayerShaderSpec({ kind: "rust", scale: -2 })).toThrow(RangeError);
  });
});

describe("WP-07: Refractive Optics & Physical Surface Shaders", () => {
  it("supports all 5 gemstone presets across 3-band RGB and 6-band ROYGBIV dispersion with TIR physics", () => {
    expect(GEMSTONE_PRESET_NAMES).toEqual(["diamond", "emerald", "ruby", "sapphire", "amethyst"]);

    for (const preset of GEMSTONE_PRESET_NAMES) {
      expect(GEMSTONE_PRESETS[preset]).toBeDefined();
      for (const spectralBands of [3, 6] as const) {
        const res = evaluateGemstoneDispersion({ preset, spectralBands, bounces: 4 }, 0.72);
        expect(res.bandIors).toHaveLength(spectralBands);
        // Normal Cauchy dispersion: shorter wavelength -> higher refractive index
        for (let i = 1; i < res.bandIors.length; i += 1) {
          expect(res.bandIors[i]!).toBeGreaterThan(res.bandIors[i - 1]!);
        }
        expect(res.criticalAngleDeg).toBeGreaterThan(15);
        expect(res.criticalAngleDeg).toBeLessThan(65);
        for (const c of res.rgb) {
          expect(Number.isFinite(c)).toBe(true);
          expect(c).toBeGreaterThanOrEqual(0);
        }
        const spec = createGemstoneShaderSpec({ preset, spectralBands, bounces: 5 });
        assertDualShaderValid(spec, `gem_${preset}_${spectralBands}`);
      }
    }

    // Grazing internal angle triggers total internal reflection in diamond (critical angle ~24.4 deg)
    const tirDiamond = evaluateGemstoneDispersion({ preset: "diamond" }, 0.25);
    expect(tirDiamond.totalInternalReflection).toBe(true);

    // Emerald transmits green more strongly than red; ruby transmits red more strongly than green
    const emerald = evaluateGemstoneDispersion({ preset: "emerald", spectralBands: 6 }, 0.8);
    const ruby = evaluateGemstoneDispersion({ preset: "ruby", spectralBands: 6 }, 0.8);
    expect(emerald.rgb[1]).toBeGreaterThan(emerald.rgb[0]);
    expect(ruby.rgb[0]).toBeGreaterThan(ruby.rgb[1]);
  });

  it("keeps Belcour-Barla Airy thin-film soap bubble spectrum strictly within [0, 1] with thickness/angle chromatic shift", () => {
    const thicknesses = [50, 180, 320, 480, 650, 920, 1500, 2400];
    const cosines = [0.0, 0.15, 0.4, 0.7, 0.95, 1.0];
    for (const d of thicknesses) {
      for (const c of cosines) {
        const res = evaluateBelcourBarlaThinFilm(d, c, 1.333);
        expect(Number.isFinite(res.opdNm)).toBe(true);
        expect(res.cosThetaT).toBeGreaterThanOrEqual(0);
        expect(res.cosThetaT).toBeLessThanOrEqual(1);
        for (const ch of res.rgb) {
          expect(Number.isFinite(ch)).toBe(true);
          expect(ch).toBeGreaterThanOrEqual(0);
          expect(ch).toBeLessThanOrEqual(1);
        }
      }
    }

    const thinA = evaluateBelcourBarlaThinFilm(240, 0.35, 1.333);
    const thinB = evaluateBelcourBarlaThinFilm(460, 0.35, 1.333);
    const diff =
      Math.abs(thinA.rgb[0] - thinB.rgb[0]) +
      Math.abs(thinA.rgb[1] - thinB.rgb[1]) +
      Math.abs(thinA.rgb[2] - thinB.rgb[2]);
    expect(diff).toBeGreaterThan(0.05);

    const spec = createSoapBubbleShaderSpec({ filmThicknessNm: [200, 880], swirlSpeed: 0.75, filmIor: 1.333 });
    expect(spec.transparent).toBe(true);
    expect(spec.doubleSided).toBe(true);
    assertDualShaderValid(spec, "soap_bubble");
  });

  it("compiles iceCrystal, lavaCrust (blackbody Kelvin), bioluminescent, and slimeGel dual WGSL+GLSL shaders", () => {
    const iceSpec = createIceCrystalShaderSpec({ crackDepth: 0.5, frostAmount: 0.3, subsurfaceColor: "#7ad7f0", bubbles: 0.45 });
    assertDualShaderValid(iceSpec, "ice_crystal");

    // Blackbody Kelvin: warmer lava (1100K) is redder & dimmer than incandescent 3500K
    const coolLava = evaluateBlackbodyKelvin(1100);
    const hotLava = evaluateBlackbodyKelvin(3500);
    expect(coolLava.rgb[0]).toBeGreaterThan(coolLava.rgb[2]);
    expect(hotLava.emissionScale).toBeGreaterThan(coolLava.emissionScale);
    expect(hotLava.rgb[2]).toBeGreaterThan(coolLava.rgb[2]);

    const lavaSpec = createLavaCrustShaderSpec({ flowSpeed: 0.4, crustRatio: 0.6, temperatureK: 1450 });
    assertDualShaderValid(lavaSpec, "lava_crust");

    // Bioluminescent harmonic pulse stays bounded in [0, 1] and oscillates
    const p0 = evaluateBioluminescentPulse(0.0, 1.0, 0);
    const pQuarter = evaluateBioluminescentPulse(0.25, 1.0, 0);
    const pThreeQuarter = evaluateBioluminescentPulse(0.75, 1.0, 0);
    for (const p of [p0, pQuarter, pThreeQuarter]) {
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThanOrEqual(1);
    }
    expect(pQuarter).toBeGreaterThan(pThreeQuarter);

    const bioSpec = createBioluminescentShaderSpec({ pulseHz: 1.4, veinColor: "#2ef2d8", translucency: 0.6 });
    assertDualShaderValid(bioSpec, "bioluminescent");

    const slimeSpec = createSlimeGelShaderSpec({ wobble: 0.4, color: "#5ce64a", transmission: 0.8 });
    expect(slimeSpec.transparent).toBe(true);
    assertDualShaderValid(slimeSpec, "slime_gel");
  });

  it("throws RangeError for invalid optics presets and out-of-range parameters", () => {
    expect(() => createGemstoneShaderSpec({ preset: "kryptonite" as GemstonePreset })).toThrow(RangeError);
    expect(() => createGemstoneShaderSpec({ spectralBands: 4 as 3 })).toThrow(RangeError);
    expect(() => createGemstoneShaderSpec({ bounces: 0 })).toThrow(RangeError);
    expect(() => createGemstoneShaderSpec({ bounces: 9 })).toThrow(RangeError);
    expect(() => createGemstoneShaderSpec({ ior: 0.8 })).toThrow(RangeError);
    expect(() => createGemstoneShaderSpec({ dispersion: -0.01 })).toThrow(RangeError);

    expect(() => createSoapBubbleShaderSpec({ filmThicknessNm: [600, 200] })).toThrow(RangeError);
    expect(() => createSoapBubbleShaderSpec({ filmIor: 0.9 })).toThrow(RangeError);
    expect(() => evaluateBelcourBarlaThinFilm(-10, 0.5)).toThrow(RangeError);
    expect(() => evaluateBelcourBarlaThinFilm(400, 1.5)).toThrow(RangeError);

    expect(() => createIceCrystalShaderSpec({ crackDepth: 1.5 })).toThrow(RangeError);
    expect(() => createLavaCrustShaderSpec({ temperatureK: 200 })).toThrow(RangeError);
    expect(() => evaluateBlackbodyKelvin(0)).toThrow(RangeError);
    expect(() => createBioluminescentShaderSpec({ pulseHz: -1 })).toThrow(RangeError);
    expect(() => createSlimeGelShaderSpec({ wobble: 5 })).toThrow(RangeError);
    expect(() => createSlimeGelShaderSpec({ transmission: -0.2 })).toThrow(RangeError);
  });
});
