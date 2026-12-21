import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BAYER_4X4_MATRIX,
  FILM_STOCK_PRESETS,
  STYLIZED_LOOK_PRESETS,
  STYLIZED_LOOK_SHADERS,
  STYLIZED_STANDALONE_GLSL_PRELUDE,
  buildAfterRainCaltonUniforms,
  buildBodycamUniforms,
  buildFilmStockUniforms,
  buildOilPaintUniforms,
  buildPaintedValleyUniforms,
  buildRetroDitherUniforms,
  buildWatercolourUniforms,
  computeShiftProjectionMatrix,
  evaluateBayer4x4,
  evaluateEquidistantFisheyeRadius,
  evaluateFilmStockCurve,
  getStylizedShaderSources,
  type FilmStockId,
  type StylizedLookMode,
  type StylizedShaderId
} from "../../../packages/rendering/src/post/StylizedLooksShaders";
import {
  GTVBAO_CUSTOM_PASS_GLSL,
  GTVBAO_CUSTOM_PASS_WGSL,
  GTVBAO_DENOISE_GLSL,
  GTVBAO_DENOISE_WGSL,
  GTVBAO_GLSL,
  GTVBAO_SHADER_SOURCES,
  GTVBAO_WGSL,
  buildVisibilityBitmaskAOUniforms,
  computeSectorBitmask,
  countSetBits32,
  evaluateBitmaskVisibility,
  evaluateThinOccluderBitmask,
  normalizeVisibilityBitmaskAOOptions
} from "../../../packages/rendering/src/post/VisibilityBitmaskAO";
import {
  DDGI_COMPOSITE_GLSL,
  DDGI_COMPOSITE_WGSL,
  DDGI_PROBE_UPDATE_WGSL,
  DDGIVolume,
  SSGI_CUSTOM_PASS_GLSL,
  SSGI_CUSTOM_PASS_WGSL,
  SSGI_DENOISE_GLSL,
  SSGI_DENOISE_WGSL,
  SSGI_RAYMARCH_GLSL,
  SSGI_RAYMARCH_WGSL,
  buildSSGIUniforms,
  computeChebyshevWeight,
  createSSGIShaderSources,
  octahedralDecode,
  octahedralDecodeUv,
  octahedralEncode,
  octahedralEncodeUv
} from "../../../packages/rendering/src/lighting/DiffuseGI";
import { customPassFragmentSource } from "../../../packages/rendering/src/post/v2Stages";
import { POST_EFFECT_FIELDS } from "../../../packages/engine/src/agent-api/postBridge";
import {
  effectsAmbientOcclusion,
  effectsBodycam,
  effectsFilmStock,
  effectsGlobalIllumination,
  effectsRetroDither,
  looksStylized
} from "../../../packages/engine/src/agent-api/nodes/stylizedAndLighting";

function hasGlslang(): boolean {
  try {
    execFileSync("glslangValidator", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function validateGlslFragment(source: string, label: string): void {
  if (!hasGlslang()) return;
  const dir = mkdtempSync(join(tmpdir(), "aura3d-glsl-"));
  try {
    const file = join(dir, `${label.replace(/[^a-z0-9_-]/gi, "_")}.frag`);
    writeFileSync(file, source, "utf8");
    execFileSync("glslangValidator", ["-S", "frag", file], { stdio: "pipe" });
  } catch (err) {
    const detail = err instanceof Error && "stdout" in err
      ? String((err as { stdout?: Buffer }).stdout ?? "") + String((err as { stderr?: Buffer }).stderr ?? "")
      : String(err);
    throw new Error(`glslangValidator failed for ${label}:\n${detail}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function countUniformSlots(uniforms: Readonly<Record<string, number | readonly number[]>>): number {
  let slots = 1; // values[0] = [1/w, 1/h, time, 0]
  for (const val of Object.values(uniforms)) {
    const len = Array.isArray(val) ? val.length : 1;
    slots += Math.ceil(Math.max(1, len) / 4);
  }
  return slots;
}

function perspectiveMatrix(fovYRad: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1 / Math.tan(fovYRad * 0.5);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0
  ]);
}

function projectPoint(proj: ArrayLike<number>, p: readonly [number, number, number]): [number, number, number] {
  const x = proj[0]! * p[0] + proj[4]! * p[1] + proj[8]! * p[2] + proj[12]!;
  const y = proj[1]! * p[0] + proj[5]! * p[1] + proj[9]! * p[2] + proj[13]!;
  const z = proj[2]! * p[0] + proj[6]! * p[1] + proj[10]! * p[2] + proj[14]!;
  const w = proj[3]! * p[0] + proj[7]! * p[1] + proj[11]! * p[2] + proj[15]!;
  return [x / w, y / w, z / w];
}

/* ========================================================================== */
/* 1. Stylized Looks, Bodycam, Retro Dither & Film Stock Shaders              */
/* ========================================================================== */

describe("StylizedLooksShaders — all 7 dual GLSL ES 3.00 + WGSL shaders", () => {
  const allShaderIds: readonly StylizedShaderId[] = [
    "painted-valley",
    "oil-paint",
    "watercolour",
    "after-rain-calton",
    "bodycam",
    "retro-dither",
    "film-stock"
  ];

  it("exports all 7 shader bundles with valid GLSL ES 3.00 & WGSL parity", () => {
    expect(Object.keys(STYLIZED_LOOK_SHADERS).sort()).toEqual([...allShaderIds].sort());

    for (const id of allShaderIds) {
      const bundle = getStylizedShaderSources(id);
      expect(bundle.id).toBe(id);
      expect(bundle.glsl).toContain("#version 300 es");
      expect(bundle.glsl).toContain("void main()");
      expect(bundle.fragmentBodyGlsl).not.toContain("#version 300 es");
      expect(bundle.wgsl).toContain("@fragment");
      expect(bundle.wgsl).toContain("fn fs_main(");
      expect(bundle.wgsl).toContain("@group(0) @binding(0)");
      expect(bundle.wgsl).toContain("@group(0) @binding(1)");
      expect(bundle.wgsl).toContain("@group(0) @binding(2)");

      // Depth-reading passes must bind @binding(3) and use textureLoad (r32float unfilterable on WebGPU)
      if (bundle.inputs.includes("depth")) {
        expect(bundle.wgsl).toContain("@binding(3)");
        expect(bundle.wgsl).toContain("textureLoad(u_depthLinear");
      } else {
        expect(bundle.wgsl).not.toContain("@binding(3)");
      }

      // WGSL uniform array length must exactly match packed uniform vec4 slots
      const expectedSlots = countUniformSlots(bundle.defaultUniforms);
      expect(bundle.wgsl, id).toContain(`array<vec4<f32>, ${expectedSlots}>`);

      // Real GLSL ES 3.00 compiler verification
      validateGlslFragment(bundle.glsl, `stylized-${id}`);
      validateGlslFragment(customPassFragmentSource(bundle.fragmentBodyGlsl), `stylized-custom-${id}`);
    }
  });

  it("maps dither-ps1 alias cleanly to retro-dither and rejects unknown ids", () => {
    expect(getStylizedShaderSources("dither-ps1").id).toBe("retro-dither");
    expect(() => getStylizedShaderSources("nonexistent" as StylizedLookMode)).toThrow(RangeError);
  });

  it("validates 4x4 Bayer bit-interleave math against the canonical 4x4 Bayer matrix", () => {
    for (let y = 0; y < 4; y += 1) {
      for (let x = 0; x < 4; x += 1) {
        const expected = BAYER_4X4_MATRIX[y * 4 + x]! / 16;
        expect(evaluateBayer4x4(x, y)).toBeCloseTo(expected, 10);
        // Periodic wrapping for negative and large coordinates
        expect(evaluateBayer4x4(x + 12, y - 8)).toBeCloseTo(expected, 10);
      }
    }
  });

  it("verifies equidistant fisheye projection tan(r * halfAngle) / tan(halfAngle)", () => {
    expect(evaluateEquidistantFisheyeRadius(0, 72)).toBe(0);
    expect(evaluateEquidistantFisheyeRadius(1, 72)).toBeCloseTo(1, 6);
    const mid = evaluateEquidistantFisheyeRadius(0.5, 72);
    // Tangent curve bows downward (< 0.5 at r=0.5), giving wide-angle center magnification
    expect(mid).toBeGreaterThan(0.15);
    expect(mid).toBeLessThan(0.5);
    expect(evaluateEquidistantFisheyeRadius(0.3, 72)).toBeLessThan(evaluateEquidistantFisheyeRadius(0.7, 72));

    const bc = buildBodycamUniforms({ halfAngleDeg: 75, fringe: 0.6, smear: 0.5, autoExposureHunt: 0.25, noise: 0.15 });
    const optics = bc.u_bcOptics as readonly number[];
    const sensor = bc.u_bcSensor as readonly number[];
    expect(optics[0]).toBeCloseTo((75 * Math.PI) / 180, 6);
    expect(sensor[2]).toBeCloseTo(Math.tan((75 * Math.PI) / 180), 6);
  });

  it("verifies Edinburgh 35mm, Kodak 2383, and Tungsten 500T film stock curves", () => {
    const stocks: readonly FilmStockId[] = ["edinburgh-35mm", "kodak-2383", "tungsten-500t"];
    for (const stock of stocks) {
      const preset = FILM_STOCK_PRESETS[stock];
      const black = evaluateFilmStockCurve([0, 0, 0], stock);
      // Neutral-black toe floor prevents crushed negative values and adds subtle cyan-blue shadow character
      expect(black[1]).toBeGreaterThanOrEqual(preset.toeFloor);
      expect(black[2]).toBeGreaterThan(black[0]);

      // HDR highlight shoulder smoothly rolls off without hard clipping past 1.0
      const hotA = evaluateFilmStockCurve([1.2, 1.2, 1.2], stock);
      const hotB = evaluateFilmStockCurve([2.5, 2.5, 2.5], stock);
      for (let ch = 0; ch < 3; ch += 1) {
        expect(hotA[ch]!).toBeGreaterThan(0.7);
        expect(hotA[ch]!).toBeLessThanOrEqual(1.0);
        expect(hotB[ch]!).toBeGreaterThanOrEqual(hotA[ch]!);
        expect(hotB[ch]!).toBeLessThanOrEqual(1.0);
      }

      const u = buildFilmStockUniforms({ stock, grain: 0.1, shutterDeg: 90, shiftY: 0.15 });
      expect((u.u_fsCamera as readonly number[])[0]).toBe(90);
      expect((u.u_fsCamera as readonly number[])[2]).toBeCloseTo(0.15, 6);
    }
  });

  it("verifies computeShiftProjectionMatrix preserves architectural verticals & supports round-trip", () => {
    const proj = perspectiveMatrix((50 * Math.PI) / 180, 16 / 9, 0.1, 200);
    const snapshot = new Float32Array(proj);

    // Zero shift returns an exact non-aliased copy
    const identityShift = computeShiftProjectionMatrix(proj, 0, 0);
    expect(identityShift).not.toBe(proj);
    expect(Array.from(identityShift)).toEqual(Array.from(proj));

    // Perspective vertical + horizontal shift modifies off-axis entries [8] and [9] only
    const shifted = computeShiftProjectionMatrix(proj, 0.08, 0.18);
    expect(Array.from(proj)).toEqual(Array.from(snapshot)); // input never mutated
    expect(shifted[8]).toBeCloseTo(proj[8]! + 0.16, 6);
    expect(shifted[9]).toBeCloseTo(proj[9]! + 0.36, 6);
    expect(shifted[0]).toBe(proj[0]);
    expect(shifted[5]).toBe(proj[5]);

    // Architectural vertical invariant: a vertical building edge (x = 3, z = -12) stays strictly vertical in NDC
    const baseNdc = projectPoint(shifted, [3, 0, -12]);
    const roofNdc = projectPoint(shifted, [3, 18, -12]);
    expect(roofNdc[0]).toBeCloseTo(baseNdc[0], 6);
    // Vertical shift moves projected y cleanly downward relative to unshifted projection
    const unshiftedRoof = projectPoint(proj, [3, 18, -12]);
    expect(roofNdc[1]).toBeCloseTo(unshiftedRoof[1] - 0.36, 5);

    // Round-trip inverse shift restores original projection
    const restored = computeShiftProjectionMatrix(shifted, -0.08, -0.18);
    for (let i = 0; i < 16; i += 1) {
      expect(restored[i]).toBeCloseTo(proj[i]!, 6);
    }

    // Orthographic matrix shift writes indices [12] and [13]
    const ortho = new Float32Array([
      0.2, 0, 0, 0,
      0, 0.2, 0, 0,
      0, 0, -0.02, 0,
      0, 0, -1, 1
    ]);
    const shiftedOrtho = computeShiftProjectionMatrix(ortho, 0.1, -0.2);
    expect(shiftedOrtho[12]).toBeCloseTo(-0.2, 6);
    expect(shiftedOrtho[13]).toBeCloseTo(0.4, 6);

    // Validation errors
    expect(() => computeShiftProjectionMatrix([1, 2, 3], 0, 0)).toThrow(RangeError);
    expect(() => computeShiftProjectionMatrix(proj, Number.NaN, 0)).toThrow(RangeError);
  });

  it("clamps stylized uniform builders cleanly for extreme inputs", () => {
    const op = buildOilPaintUniforms({ minPx: 4, maxPx: 2 });
    const opDab = op.u_opDab as readonly number[];
    expect(opDab[1]!).toBeGreaterThanOrEqual(opDab[0]!);

    const rd = buildRetroDitherUniforms({ height: 360, levels: 32, bayer: true, softUpscale: false, aspect: 16 / 9 });
    expect((rd.u_rdParams as readonly number[])[0]).toBe(640);
    expect((rd.u_rdParams as readonly number[])[1]).toBe(360);
    expect((rd.u_rdParams as readonly number[])[2]).toBe(32);
    expect((rd.u_rdParams as readonly number[])[3]).toBe(1);
    expect((rd.u_rdFilter as readonly number[])[0]).toBe(0);

    expect(Object.keys(STYLIZED_LOOK_PRESETS)).toHaveLength(5);
    expect(buildPaintedValleyUniforms().u_pvBrush).toHaveLength(4);
    expect(buildWatercolourUniforms().u_wcPaper).toHaveLength(4);
    expect(buildAfterRainCaltonUniforms().u_arcMist).toHaveLength(4);
  });
});

/* ========================================================================== */
/* 2. VisibilityBitmaskAO (GT-VBAO)                                           */
/* ========================================================================== */

describe("VisibilityBitmaskAO — dual GLSL/WGSL GT-VBAO + bilateral denoise & bitmask math", () => {
  it("compiles standalone, denoise, and custom-pass GT-VBAO GLSL ES 3.00 shaders & verifies WGSL parity", () => {
    expect(GTVBAO_GLSL).toContain("#version 300 es");
    expect(GTVBAO_GLSL).toContain("gtvbaoBitCount(");
    expect(GTVBAO_WGSL).toContain("countOneBits(");
    expect(GTVBAO_WGSL).toContain("@fragment");
    expect(GTVBAO_WGSL).toContain("fn fs_gtvbao");
    expect(GTVBAO_DENOISE_GLSL).toContain("#version 300 es");
    expect(GTVBAO_DENOISE_WGSL).toContain("fn fs_gtvbao_denoise");
    expect(GTVBAO_CUSTOM_PASS_WGSL).toContain("array<vec4<f32>, 12>");
    expect(GTVBAO_CUSTOM_PASS_WGSL).toContain("countOneBits(");
    expect(GTVBAO_SHADER_SOURCES.ao.glsl).toBe(GTVBAO_GLSL);

    validateGlslFragment(GTVBAO_GLSL, "gtvbao-ao");
    validateGlslFragment(GTVBAO_DENOISE_GLSL, "gtvbao-denoise");
    validateGlslFragment(customPassFragmentSource(GTVBAO_CUSTOM_PASS_GLSL), "gtvbao-custom");
  });

  it("computes exact 32-bit horizon sector bitmasks without UB shifts or thin-geometry over-occlusion", () => {
    // Empty and inverted intervals produce 0
    expect(computeSectorBitmask(0.5, 0.5, 32)).toBe(0);
    expect(computeSectorBitmask(0.7, 0.3, 32)).toBe(0);

    // Full hemisphere sets all 32 bits (0xffffffff) without shifting by 32
    const full32 = computeSectorBitmask(0, 1, 32);
    expect(full32).toBe(0xffffffff);
    expect(countSetBits32(full32)).toBe(32);

    // Reduced sector count (16 bits) never sets bits >= 16
    const full16 = computeSectorBitmask(0, 1, 16);
    expect(full16).toBe(0x0000ffff);
    expect(countSetBits32(full16)).toBe(16);

    // Thin occluder slab (e.g., railing spanning 10 deg in front of surface) covers only its narrow sector band
    // instead of occluding the entire half-hemisphere down to -PI/2 (classic GTAO halo bug).
    const thinMask = evaluateThinOccluderBitmask(0.35, 0.18, 0.0, 32);
    const thinBits = countSetBits32(thinMask);
    expect(thinBits).toBeGreaterThanOrEqual(1);
    expect(thinBits).toBeLessThanOrEqual(4); // <= 12.5% of slice, not 55%+

    // Two disjoint thin bars sum cleanly; overlapping bars union without double-counting
    const barA = computeSectorBitmask(0.125, 0.25, 32); // bits 4..7 (4 bits)
    const barB = computeSectorBitmask(0.625, 0.75, 32); // bits 20..23 (4 bits)
    const overlapA = computeSectorBitmask(0.1875, 0.3125, 32); // bits 6..9 (4 bits, overlaps 6..7)
    expect(countSetBits32(barA)).toBe(4);
    expect(countSetBits32(barB)).toBe(4);
    expect(countSetBits32((barA | barB) >>> 0)).toBe(8);
    expect(countSetBits32((barA | overlapA) >>> 0)).toBe(6);
  });

  it("evaluates visibility curves with crevice exponent & Jimenez multi-bounce preservation", () => {
    const halfMask = computeSectorBitmask(0, 0.5, 32); // 16/32 = 50% occluded
    expect(evaluateBitmaskVisibility([0], 32, 1.0, false)).toBe(1.0);
    expect(evaluateBitmaskVisibility([0xffffffff], 32, 1.0, false)).toBe(0.0);
    expect(evaluateBitmaskVisibility([halfMask], 32, 1.0, false)).toBeCloseTo(0.5, 6);
    // Intensity > 1 deepens crevices (0.5^2 = 0.25)
    expect(evaluateBitmaskVisibility([halfMask], 32, 2.0, false)).toBeCloseTo(0.25, 6);
    // Multi-bounce always stays >= raw single-bounce visibility and <= 1
    const raw = evaluateBitmaskVisibility([halfMask], 32, 1.0, false);
    const mb = evaluateBitmaskVisibility([halfMask], 32, 1.0, true);
    expect(mb).toBeGreaterThan(raw);
    expect(mb).toBeLessThanOrEqual(1.0);
  });

  it("packs aligned GT-VBAO uniform buffers and validates AO model names", () => {
    const proj = perspectiveMatrix((45 * Math.PI) / 180, 16 / 9, 0.1, 100);
    const pack = buildVisibilityBitmaskAOUniforms(
      { model: "gtvbao", radius: 0.9, intensity: 1.4, bitmaskSectors: 24, halfRes: true },
      proj,
      proj,
      [1920, 1080],
      7
    );
    expect(pack.buffer.length).toBe(44);
    expect(pack.options.bitmaskSectors).toBe(24);
    expect(pack.buffer[32]).toBeCloseTo(0.9, 6);
    expect(pack.buffer[33]).toBeCloseTo(1.4, 6);
    expect(pack.buffer[36]).toBe(24);
    expect(pack.buffer[39]).toBe(7);
    expect(pack.buffer[43]).toBe(0.5);
    expect(normalizeVisibilityBitmaskAOOptions({ model: "n8ao" }).directions).toBe(6);
    expect(() => normalizeVisibilityBitmaskAOOptions({ model: "bad" as "gtvbao" })).toThrow(RangeError);
  });
});

/* ========================================================================== */
/* 3. DiffuseGI — WebGPU DDGIVolume + Universal SSGI Fallback                 */
/* ========================================================================== */

describe("DiffuseGI — DDGIVolume octahedral probes, Chebyshev visibility & SSGI dual shaders", () => {
  it("round-trips octahedral encode/decode to < 1e-6 across all octants and poles", () => {
    const testDirs: readonly [number, number, number][] = [
      [1, 0, 0], [-1, 0, 0],
      [0, 1, 0], [0, -1, 0],
      [0, 0, 1], [0, 0, -1],
      [1, 1, 1], [-1, 1, 1], [1, -1, 1], [-1, -1, 1],
      [1, 1, -1], [-1, 1, -1], [1, -1, -1], [-1, -1, -1],
      [0.37, -0.82, -0.44], [-0.91, 0.12, -0.39]
    ];
    for (const dir of testDirs) {
      const len = Math.hypot(dir[0], dir[1], dir[2]);
      const unit: [number, number, number] = [dir[0] / len, dir[1] / len, dir[2] / len];
      const oct = octahedralEncode(unit);
      expect(oct[0]).toBeGreaterThanOrEqual(-1.000001);
      expect(oct[0]).toBeLessThanOrEqual(1.000001);
      expect(oct[1]).toBeGreaterThanOrEqual(-1.000001);
      expect(oct[1]).toBeLessThanOrEqual(1.000001);

      const decoded = octahedralDecode(oct);
      const dot = decoded[0] * unit[0] + decoded[1] * unit[1] + decoded[2] * unit[2];
      expect(dot).toBeGreaterThan(0.999999);

      const uv = octahedralEncodeUv(unit);
      expect(uv[0]).toBeGreaterThanOrEqual(0);
      expect(uv[0]).toBeLessThanOrEqual(1);
      expect(uv[1]).toBeGreaterThanOrEqual(0);
      expect(uv[1]).toBeLessThanOrEqual(1);
      const decodedUv = octahedralDecodeUv(uv);
      expect(decodedUv[0] * unit[0] + decodedUv[1] * unit[1] + decodedUv[2] * unit[2]).toBeGreaterThan(0.999999);
    }
  });

  it("enforces Chebyshev visibility weight bounds [0, 1] and eliminates thin-wall light leaking", () => {
    // Unoccluded surface closer than mean distance -> weight 1.0
    expect(computeChebyshevWeight(0.8, 1.5, 2.25)).toBe(1.0);
    expect(computeChebyshevWeight(1.5, 1.5, 2.25)).toBe(1.0);

    // Surface behind a thin wall at meanDist = 1.0 with tight variance -> weight crushes near 0
    const behindWall = computeChebyshevWeight(2.0, 1.0, 1.005, 1e-4);
    expect(behindWall).toBeGreaterThanOrEqual(0);
    expect(behindWall).toBeLessThan(0.01);

    // Monotonic decay as distance past mean increases, always bounded in [0, 1]
    const wNear = computeChebyshevWeight(1.2, 1.0, 1.12);
    const wMid = computeChebyshevWeight(1.8, 1.0, 1.12);
    const wFar = computeChebyshevWeight(3.5, 1.0, 1.12);
    expect(wNear).toBeGreaterThan(wMid);
    expect(wMid).toBeGreaterThan(wFar);
    expect(wFar).toBeGreaterThanOrEqual(0);
    expect(wNear).toBeLessThanOrEqual(1);
  });

  it("indexes 3D probe grid bijectively, updates dynamic sun/emissive bounces, and samples irradiance", () => {
    const vol = new DDGIVolume({
      probeCount: [4, 3, 4],
      origin: [-3, 0, -3],
      spacing: [2, 1.5, 2],
      irradianceOctSize: 8,
      visibilityOctSize: 16,
      hysteresis: 0,
      intensity: 1.0,
      maxUpdateMs: 0.4
    });

    expect(vol.totalProbes).toBe(48);
    expect(vol.irradianceTileSize).toBe(10); // 8 + 2 gutter
    expect(vol.visibilityTileSize).toBe(18); // 16 + 2 gutter
    expect(vol.irradianceAtlasWidth).toBe(4 * 4 * 10);
    expect(vol.irradianceAtlasHeight).toBe(3 * 10);

    // Bijective probeIndex <-> probeCoords
    const seen = new Set<number>();
    for (let iy = 0; iy < 3; iy += 1) {
      for (let iz = 0; iz < 4; iz += 1) {
        for (let ix = 0; ix < 4; ix += 1) {
          const idx = vol.probeIndex(ix, iy, iz);
          expect(seen.has(idx)).toBe(false);
          seen.add(idx);
          expect(vol.probeCoords(idx)).toEqual([ix, iy, iz]);
        }
      }
    }
    expect(vol.probeWorldPosition(2, 1, 3)).toEqual([1, 1.5, 3]);
    expect(vol.baseGridCoord([0.2, 1.6, -0.5])).toEqual([1, 1, 1]);
    expect(() => vol.probeIndex(4, 0, 0)).toThrow(RangeError);
    expect(() => vol.probeCoords(48)).toThrow(RangeError);

    // Round-robin partial update respects maxProbesThisFrame
    const partialCount = vol.updateDynamicBounces({
      sun: { direction: [0.3, 0.9, 0.2], color: [1, 0.92, 0.8], intensity: 1.2 },
      emissives: [{ position: [0, 1.5, 0], color: [1.0, 0.3, 0.1], intensity: 4.0, radius: 1.5 }],
      maxProbesThisFrame: 12
    });
    expect(partialCount).toBe(12);
    expect(vol.revision).toBe(1);

    // Full dynamic bounce update with occluder sphere
    vol.updateDynamicBounces({
      sun: { direction: [0.3, 0.9, 0.2], color: [1, 0.92, 0.8], intensity: 1.2 },
      emissives: [{ position: [0, 1.5, 0], color: [1.0, 0.25, 0.05], intensity: 5.0, radius: 1.8 }],
      occluders: [{ center: [2, 1.5, 0], radius: 0.7 }],
      hysteresis: 0
    });

    // Near the warm red emissive light, red bounce strongly exceeds blue bounce
    const warmBounce = vol.sampleIrradiance([0.1, 1.2, 0.1], [0, 1, 0]);
    expect(warmBounce[0]).toBeGreaterThan(0.5);
    expect(warmBounce[0]).toBeGreaterThan(warmBounce[2]);

    // Uniform buffer layout matches DDGI composite shader contract
    const u = vol.buildUniforms();
    expect(u.buffer.length).toBe(24);
    expect(u.buffer[0]).toBe(-3);
    expect(u.buffer[8]).toBe(4);
    expect(u.buffer[12]).toBe(8);
    expect(u.buffer[13]).toBe(16);

    vol.dispose();
    expect(vol.isDisposed).toBe(true);
    expect(() => vol.sampleIrradiance([0, 1, 0], [0, 1, 0])).toThrow();
  });

  it("compiles DDGI composite + SSGI raymarch/denoise/custom-pass GLSL ES 3.00 & verifies WGSL", () => {
    expect(DDGI_COMPOSITE_WGSL).toContain("fn fs_ddgi_composite");
    expect(DDGI_COMPOSITE_WGSL).toContain("ddgi_chebyshev");
    expect(DDGI_PROBE_UPDATE_WGSL).toContain("@compute @workgroup_size(8, 8, 1)");
    expect(DDGI_COMPOSITE_GLSL).toContain("#version 300 es");

    const ssgi = createSSGIShaderSources({ bounces: 3, intensity: 1.1, radius: 5.0 });
    expect(ssgi.raymarch.glsl).toBe(SSGI_RAYMARCH_GLSL);
    expect(ssgi.raymarch.wgsl).toBe(SSGI_RAYMARCH_WGSL);
    expect(ssgi.denoise.glsl).toBe(SSGI_DENOISE_GLSL);
    expect(ssgi.denoise.wgsl).toBe(SSGI_DENOISE_WGSL);
    expect(ssgi.customPass.glsl).toBe(SSGI_CUSTOM_PASS_GLSL);
    expect(ssgi.customPass.wgsl).toBe(SSGI_CUSTOM_PASS_WGSL);
    expect(SSGI_RAYMARCH_WGSL).toContain("fn fs_ssgi_raymarch");
    expect(SSGI_DENOISE_WGSL).toContain("fn fs_ssgi_denoise");
    expect(SSGI_CUSTOM_PASS_WGSL).toContain("array<vec4<f32>, 12>");

    const ssgiPack = buildSSGIUniforms({ bounces: 2, intensity: 0.9 });
    expect(ssgiPack.buffer.length).toBe(44);

    validateGlslFragment(DDGI_COMPOSITE_GLSL, "ddgi-composite");
    validateGlslFragment(SSGI_RAYMARCH_GLSL, "ssgi-raymarch");
    validateGlslFragment(SSGI_DENOISE_GLSL, "ssgi-denoise");
    validateGlslFragment(customPassFragmentSource(SSGI_CUSTOM_PASS_GLSL), "ssgi-custom");
  });
});

/* ========================================================================== */
/* 4. All 6 One-Line Engine Builders (`stylizedAndLighting.ts`)               */
/* ========================================================================== */

describe("stylizedAndLighting — all 6 one-line engine builders", () => {
  it("looksStylized builds all 5 modes with valid scene group nodes and dual-backend post passes", () => {
    const modes: readonly StylizedLookMode[] = [
      "painted-valley",
      "oil-paint",
      "watercolour",
      "dither-ps1",
      "after-rain-calton"
    ];
    for (const mode of modes) {
      const look = looksStylized(mode);
      expect(look.mode).toBe(mode);
      expect(look.preset.mode).toBe(mode);
      const groupNode = look.toJSON();
      expect(groupNode.kind).toBe("group");
      expect(groupNode.children.length).toBeGreaterThanOrEqual(2);
      expect(look.postPass.fragment.glsl).toContain("void main()");
      expect(look.postPass.fragment.wgsl).toContain("@fragment");
      validateGlslFragment(customPassFragmentSource(look.postPass.fragment.glsl), `builder-look-${mode}`);
    }
    expect(() => looksStylized("invalid-mode" as StylizedLookMode)).toThrow(RangeError);
  });

  it("effectsBodycam builds a validated dual GLSL/WGSL optical lens pass", () => {
    const pass = effectsBodycam({
      halfAngleDeg: 76,
      fringe: 0.55,
      smear: 0.4,
      autoExposureHunt: 0.22,
      noise: 0.14
    });
    expect(pass.name).toBe("bodycam");
    expect(pass.insertAt).toBe("after-tonemap");
    expect(pass.fragment.wgsl).toContain("tan(min(r, 0.999) * half_angle)");
    expect((pass.uniforms?.u_bcOptics as readonly number[])[1]).toBeCloseTo(0.55, 6);
    expect((pass.uniforms?.u_bcSensor as readonly number[])[0]).toBeCloseTo(0.22, 6);
    validateGlslFragment(customPassFragmentSource(pass.fragment.glsl), "builder-bodycam");
  });

  it("effectsRetroDither builds a 360p 4x4 Bayer ordered dither pass", () => {
    const pass = effectsRetroDither({ height: 360, levels: 24, bayer: true, softUpscale: true });
    expect(pass.name).toBe("retro-dither");
    expect(pass.insertAt).toBe("after-tonemap");
    expect((pass.uniforms?.u_rdParams as readonly number[])[1]).toBe(360);
    expect((pass.uniforms?.u_rdParams as readonly number[])[2]).toBe(24);
    expect((pass.uniforms?.u_rdParams as readonly number[])[3]).toBe(1);
    expect((pass.uniforms?.u_rdFilter as readonly number[])[0]).toBeGreaterThan(0);
    validateGlslFragment(customPassFragmentSource(pass.fragment.glsl), "builder-retro-dither");
  });

  it("effectsFilmStock builds all 3 stocks with shift-lens matrix helper", () => {
    const stocks: readonly FilmStockId[] = ["edinburgh-35mm", "kodak-2383", "tungsten-500t"];
    const proj = perspectiveMatrix((40 * Math.PI) / 180, 16 / 9, 0.1, 100);
    for (const stock of stocks) {
      const pass = effectsFilmStock({ stock, grain: 0.09, shutterDeg: 180, shiftY: 0.12 });
      expect(pass.stock).toBe(stock);
      expect(pass.shutterDeg).toBe(180);
      expect(pass.shiftY).toBeCloseTo(0.12, 6);
      const shifted = pass.applyShift(proj);
      expect(shifted[9]).toBeCloseTo(proj[9]! + 0.24, 6);
      expect(pass.fragment.wgsl).toContain("@fragment");
      validateGlslFragment(customPassFragmentSource(pass.fragment.glsl), `builder-film-${stock}`);
    }
    expect(() => effectsFilmStock({ stock: "invalid" as FilmStockId })).toThrow(RangeError);
  });

  it("effectsAmbientOcclusion emits allowlisted postBridge node + GT-VBAO dual pass", () => {
    const ao = effectsAmbientOcclusion({
      model: "gtvbao",
      radius: 0.8,
      intensity: 1.35,
      bitmaskSectors: 32,
      halfRes: true
    });
    expect(ao.model).toBe("gtvbao");
    expect(ao.bitmaskSectors).toBe(32);
    expect(ao.halfRes).toBe(true);
    const node = ao.toJSON() as unknown as {
      kind: string;
      effect: string;
      radius: number;
      intensity: number;
      postAuthored: string[];
      userData: { auraAmbientOcclusion: { model: string; bitmaskSectors: number; halfRes: boolean } };
    };
    expect(node.kind).toBe("effect");
    expect(node.effect).toBe("ambient-occlusion");
    expect(node.radius).toBeCloseTo(0.8, 6);
    expect(node.intensity).toBeCloseTo(1.35, 6);
    expect(node.userData.auraAmbientOcclusion.model).toBe("gtvbao");
    // Every key in postAuthored must be accepted by postBridge POST_EFFECT_FIELDS
    const allowed = new Set([...POST_EFFECT_FIELDS["ambient-occlusion"]!, "name"]);
    for (const key of node.postAuthored) {
      expect(allowed.has(key), `unexpected AO postAuthored key ${key}`).toBe(true);
    }
    expect(ao.postPass.insertAt).toBe("before-tonemap");
    expect(ao.postPass.inputs).toEqual(["color", "depth"]);
    expect(ao.denoiseShaders.wgsl).toContain("fs_gtvbao_denoise");
    validateGlslFragment(customPassFragmentSource(ao.postPass.fragment.glsl), "builder-ao");
  });

  it("effectsGlobalIllumination emits allowlisted postBridge node + DDGI volume factory + SSGI pass", () => {
    const gi = effectsGlobalIllumination({
      model: "auto",
      bounces: 2,
      intensity: 0.9,
      probeGrid: { probeCount: [4, 2, 4], origin: [-4, 0.5, -4], spacing: [2, 2, 2] },
      maxUpdateMs: 0.4
    });
    expect(gi.model).toBe("auto");
    expect(gi.bounces).toBe(2);
    expect(gi.intensity).toBeCloseTo(0.9, 6);
    expect(gi.maxUpdateMs).toBeCloseTo(0.4, 6);

    const node = gi.toJSON() as unknown as {
      kind: string;
      effect: string;
      intensity: number;
      postAuthored: string[];
      userData: { auraGlobalIllumination: { model: string; bounces: number; maxUpdateMs: number } };
    };
    expect(node.kind).toBe("effect");
    // "auto" is ray-traced DDGI in the forward lighting; the post bridge serves it with SSGI only on fallback mounts.
    expect(node.effect).toBe("global-illumination");
    expect(node.userData.auraGlobalIllumination.model).toBe("auto");
    expect((effectsGlobalIllumination({ model: "ssgi" }).toJSON() as unknown as { effect: string }).effect).toBe("indirect-light");
    const allowed = new Set([...POST_EFFECT_FIELDS["indirect-light"]!, "name", "intensity"]);
    for (const key of node.postAuthored) {
      expect(allowed.has(key), `unexpected GI postAuthored key ${key}`).toBe(true);
    }

    const vol = gi.createVolume();
    expect(vol.totalProbes).toBe(32);
    expect(vol.maxUpdateMs).toBeCloseTo(0.4, 6);
    vol.dispose();

    expect(gi.ssgiPass.insertAt).toBe("before-tonemap");
    expect(gi.ssgiPass.inputs).toEqual(["color", "depth"]);
    expect(gi.ddgiShaders.composite.wgsl).toContain("fs_ddgi_composite");
    validateGlslFragment(customPassFragmentSource(gi.ssgiPass.fragment.glsl), "builder-gi-ssgi");
    expect(() => effectsGlobalIllumination({ model: "bogus" as "auto" })).toThrow(RangeError);
  });

  it("keeps the standalone GLSL prelude synced with Aura3D post built-ins", () => {
    expect(STYLIZED_STANDALONE_GLSL_PRELUDE).toContain("uniform sampler2D u_color;");
    expect(STYLIZED_STANDALONE_GLSL_PRELUDE).toContain("uniform sampler2D u_depthLinear;");
    expect(STYLIZED_STANDALONE_GLSL_PRELUDE).toContain("out vec4 outColor;");
  });
});
