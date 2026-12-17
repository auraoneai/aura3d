import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import * as TemporalUpscalerMod from "../../../packages/rendering/src/post/TemporalUpscaler.js";
import * as RealTimeDenoiserMod from "../../../packages/rendering/src/post/RealTimeDenoiser.js";
import {
  DynamicResolutionController,
  FSR1_GLSL,
  FSR1_RCAS_GLSL,
  FSR1_RCAS_WGSL,
  FSR1_WGSL,
  FSR3_WEBGPU_COMPUTE_WGSL,
  FSR3_WEBGPU_GLSL,
  FSR3_WEBGPU_WGSL,
  RESOLVED_UPSCALER_MODES,
  SGSR1_GLSL,
  SGSR1_WGSL,
  SGSR2_CONVERT_GLSL,
  SGSR2_CONVERT_WGSL,
  SGSR2_GLSL,
  SGSR2_UPSCALE_COMPUTE_WGSL,
  SGSR2_WGSL,
  TAAU_FRAGMENT_BODY_GLSL,
  TAAU_GLSL,
  TAAU_TEMPORAL_RESOLVE_GLSL,
  TAAU_TEMPORAL_RESOLVE_WGSL,
  TAAU_WGSL,
  TemporalUpscaler,
  UPSCALER_SHADER_BUNDLES,
  UPSCALER_STANDALONE_GLSL_PRELUDE,
  VALID_UPSCALER_MODES,
  applyJitterToProjectionMatrix,
  buildUpscalerUniforms,
  computeCatmullRom5TapWeights,
  computeHaltonJitter,
  computeHaltonJitterInto,
  getUpscalerShaderBundle,
  halton,
  recommendedJitterPhaseCount,
  resolveUpscalerMode,
  validateUpscalerOptions,
  type ResolvedUpscalerMode,
  type UpscalerMode
} from "../../../packages/rendering/src/post/TemporalUpscaler.js";
import {
  ATROUS_B3_SPLINE_KERNEL,
  DENOISER_SHADER_BUNDLES,
  DENOISER_STANDALONE_GLSL_PRELUDE,
  FFX_COMBINED_DENOISE_GLSL,
  FFX_COMBINED_DENOISE_WGSL,
  FFX_REFLECTION_DENOISE_COMPUTE_WGSL,
  FFX_REFLECTION_DENOISE_GLSL,
  FFX_REFLECTION_DENOISE_WGSL,
  FFX_SHADOW_DENOISE_COMPUTE_WGSL,
  FFX_SHADOW_DENOISE_GLSL,
  FFX_SHADOW_DENOISE_WGSL,
  OIDN_FALLBACK_BEAUTY_GLSL,
  OIDN_FALLBACK_BEAUTY_WGSL,
  OIDN_FP16_BEAUTY_COMPUTE_WGSL,
  OidnProgressiveDenoiser,
  RealTimeDenoiser,
  buildDenoiserUniforms,
  computeAtrousStepSize,
  computeBilateralEdgeWeight,
  getDenoiserShaderBundle,
  validateDenoiserOptions,
  type DenoiserGpuDeviceLike,
  type DenoiserStageId
} from "../../../packages/rendering/src/post/RealTimeDenoiser.js";
import { customPassFragmentSource } from "../../../packages/rendering/src/post/v2Stages.js";

// Bridge WP-01 leaf exports onto `@aura3d/rendering` until WP-18 wires the shared barrel,
// allowing direct verification of `upscalerAndDenoiser.ts` builders without touching shared barrels.
vi.mock("@aura3d/rendering", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    ...TemporalUpscalerMod,
    ...RealTimeDenoiserMod
  };
});

import {
  effectsFfxDenoise,
  rendererUpscaler
} from "../../../packages/engine/src/agent-api/nodes/upscalerAndDenoiser.js";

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
  const dir = mkdtempSync(join(tmpdir(), "aura3d-wp01-glsl-"));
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

function createMockGpuDevice(supportsF16: boolean): {
  readonly device: DenoiserGpuDeviceLike;
  readonly shaderCalls: string[];
  readonly pipelineCalls: string[];
} {
  const shaderCalls: string[] = [];
  const pipelineCalls: string[] = [];
  const device: DenoiserGpuDeviceLike = {
    label: supportsF16 ? "mock-webgpu-f16" : "mock-webgpu-no-f16",
    features: {
      has: (feature: string) => supportsF16 && feature === "shader-f16"
    },
    createShaderModule: (desc) => {
      shaderCalls.push(desc.label ?? "unnamed");
      return { kind: "shader-module", label: desc.label, length: desc.code.length };
    },
    createComputePipeline: (desc) => {
      pipelineCalls.push(desc.label ?? "unnamed");
      return { kind: "compute-pipeline", label: desc.label, entryPoint: desc.compute.entryPoint };
    }
  };
  return { device, shaderCalls, pipelineCalls };
}

/* ========================================================================== */
/* 1. TemporalUpscaler — All 6 Modes, Dual WGSL/GLSL Shaders & 5-Tap CR       */
/* ========================================================================== */

describe("TemporalUpscaler — all modes (auto, fsr3-webgpu, taau, fsr1, sgsr1, sgsr2)", () => {
  it("resolves auto mode and hardware fallbacks deterministically across all capability profiles", () => {
    expect(VALID_UPSCALER_MODES).toEqual(["auto", "fsr3-webgpu", "taau", "fsr1", "sgsr1", "sgsr2"]);
    expect(resolveUpscalerMode("auto", { backend: "webgpu", hasCompute: true, hasMotionVectors: true })).toBe("fsr3-webgpu");
    expect(resolveUpscalerMode("auto", { backend: "webgl2", hasMotionVectors: true })).toBe("taau");
    expect(resolveUpscalerMode("auto", { backend: "webgl2", hasMotionVectors: false })).toBe("fsr1");
    expect(resolveUpscalerMode("auto", { mobile: true, hasMotionVectors: true })).toBe("sgsr2");
    expect(resolveUpscalerMode("auto", { mobile: true, hasMotionVectors: false })).toBe("sgsr1");

    // Explicit fsr3-webgpu on WebGL2 degrades honestly to taau/fsr1 (never a silent no-op)
    expect(resolveUpscalerMode("fsr3-webgpu", { backend: "webgl2", hasMotionVectors: true })).toBe("taau");
    expect(resolveUpscalerMode("fsr3-webgpu", { backend: "webgl2", hasMotionVectors: false })).toBe("fsr1");
    expect(resolveUpscalerMode("fsr3-webgpu", { backend: "webgpu", hasCompute: true })).toBe("fsr3-webgpu");

    for (const mode of RESOLVED_UPSCALER_MODES) {
      expect(resolveUpscalerMode(mode, { backend: "webgpu", hasCompute: true })).toBe(mode);
    }
  });

  it("compiles all 5 upscaler dual GLSL ES 3.00 + WGSL shader bundles & multi-pass stages", () => {
    expect(Object.keys(UPSCALER_SHADER_BUNDLES).sort()).toEqual([...RESOLVED_UPSCALER_MODES].sort());
    expect(UPSCALER_STANDALONE_GLSL_PRELUDE).toContain("#version 300 es");

    for (const mode of RESOLVED_UPSCALER_MODES) {
      const bundle = getUpscalerShaderBundle(mode);
      expect(bundle.mode).toBe(mode);
      expect(bundle.glsl).toContain("#version 300 es");
      expect(bundle.glsl).toContain("void main()");
      expect(bundle.fragmentBodyGlsl).not.toContain("#version 300 es");
      expect(bundle.wgsl).toContain("@fragment");
      expect(bundle.wgsl).toContain("fn fs_main(");
      expect(bundle.wgsl).toContain("@group(0) @binding(0)");
      expect(bundle.wgsl).toContain("@group(0) @binding(1)");
      expect(bundle.wgsl).toContain("@group(0) @binding(2)");

      const expectedSlots = countUniformSlots(bundle.defaultUniforms);
      expect(bundle.wgsl, mode).toContain(`array<vec4<f32>, ${expectedSlots}>`);

      if (bundle.inputs.includes("depth")) {
        expect(bundle.wgsl, mode).toContain("@binding(3)");
        expect(bundle.wgsl, mode).toContain("textureLoad(u_depthLinear");
      } else {
        expect(bundle.wgsl, mode).not.toContain("@binding(3)");
      }

      // Real GLSL ES 3.00 validation via glslangValidator (standalone + customPass prelude)
      validateGlslFragment(bundle.glsl, `upscaler-${mode}`);
      validateGlslFragment(customPassFragmentSource(bundle.fragmentBodyGlsl), `upscaler-custom-${mode}`);
    }

    // Verify dedicated compute and multi-pass stage shaders
    expect(FSR3_WEBGPU_COMPUTE_WGSL).toContain("@compute @workgroup_size(8, 8, 1)");
    expect(FSR3_WEBGPU_COMPUTE_WGSL).toContain("fn cs_fsr3_upscale");
    expect(FSR3_WEBGPU_COMPUTE_WGSL).toContain("u_reactive");
    expect(FSR3_WEBGPU_COMPUTE_WGSL).toContain("u_previousDepth");
    expect(FSR3_WEBGPU_COMPUTE_WGSL).toContain("fsr3_lanczos2");
    expect(FSR3_WEBGPU_COMPUTE_WGSL).toContain("fsr3_rcas_sharpen");

    expect(SGSR2_UPSCALE_COMPUTE_WGSL).toContain("@compute @workgroup_size(8, 8, 1)");
    expect(SGSR2_UPSCALE_COMPUTE_WGSL).toContain("fn cs_sgsr2_upscale");
    expect(SGSR2_CONVERT_WGSL).toContain("fn fs_sgsr2_convert");
    expect(FSR1_RCAS_WGSL).toContain("fn fs_rcas");
    expect(FSR1_GLSL).toContain("fsr1AccumDir");
    expect(FSR1_WGSL).toContain("fsr1_accum_dir");
    expect(SGSR1_GLSL).toContain("sgsr1FastLanczos");
    expect(SGSR1_WGSL).toContain("sgsr1_fast_lanczos");
    expect(SGSR2_GLSL).toContain("sgsr2RgbToYCoCg");
    expect(SGSR2_WGSL).toContain("sgsr2_p_rgb_to_ycocg");
    expect(FSR3_WEBGPU_GLSL).toContain("fsr3Lanczos2");
    expect(FSR3_WEBGPU_WGSL).toContain("fsr3_p_lanczos2");

    // Compile all standalone multi-pass GLSL ES 3.00 stage shaders
    validateGlslFragment(TAAU_TEMPORAL_RESOLVE_GLSL, "taau-temporal-resolve");
    validateGlslFragment(FSR1_RCAS_GLSL, "fsr1-rcas");
    validateGlslFragment(SGSR2_CONVERT_GLSL, "sgsr2-convert");
  });

  it("embeds 5-tap optimized Catmull-Rom bicubic reconstruction & YCoCg variance clamping in WGSL + GLSL ES 3.00", () => {
    // GLSL ES 3.00 presence (custom pass + standalone temporal resolve)
    expect(TAAU_FRAGMENT_BODY_GLSL).toContain("sampleCatmullRom5Tap");
    expect(TAAU_GLSL).toContain("sampleCatmullRom5Tap");
    expect(TAAU_TEMPORAL_RESOLVE_GLSL).toContain("sampleCatmullRom5Tap");
    expect(TAAU_TEMPORAL_RESOLVE_GLSL).toContain("taauRgbToYCoCg");
    expect(TAAU_TEMPORAL_RESOLVE_GLSL).toContain("mu - gamma * sigma");

    // WGSL presence (custom pass + standalone temporal resolve + FSR3 compute)
    expect(TAAU_WGSL).toContain("sample_catmull_rom_5tap");
    expect(TAAU_WGSL).toContain("taau_cp_rgb_to_ycocg");
    expect(TAAU_TEMPORAL_RESOLVE_WGSL).toContain("sample_catmull_rom_5tap");
    expect(TAAU_TEMPORAL_RESOLVE_WGSL).toContain("mu - gamma * sigma");
    expect(FSR3_WEBGPU_COMPUTE_WGSL).toContain("fsr3_sample_history_catmull_rom_5tap");

    // Exact 5 bilinear taps inside sampleCatmullRom5Tap / sample_catmull_rom_5tap (dropping 4 corner taps)
    const glslFn = TAAU_TEMPORAL_RESOLVE_GLSL.slice(
      TAAU_TEMPORAL_RESOLVE_GLSL.indexOf("vec3 sampleCatmullRom5Tap"),
      TAAU_TEMPORAL_RESOLVE_GLSL.indexOf("void main()")
    );
    expect(glslFn.match(/texture\(tex,/g)?.length).toBe(5);

    const wgslFn = TAAU_TEMPORAL_RESOLVE_WGSL.slice(
      TAAU_TEMPORAL_RESOLVE_WGSL.indexOf("fn sample_catmull_rom_5tap"),
      TAAU_TEMPORAL_RESOLVE_WGSL.indexOf("@fragment fn fs_taau_resolve")
    );
    expect(wgslFn.match(/textureSampleLevel\(u_history,/g)?.length).toBe(5);

    // Pure CPU reference weight verification
    const scratch = new Float32Array(5);
    const wExact = computeCatmullRom5TapWeights(0, 0, scratch);
    expect(wExact).toBe(scratch); // reused scratch (zero allocation)
    expect(wExact[2]).toBeCloseTo(1.0, 6);
    expect(wExact[0]!).toBeCloseTo(0, 6);
    expect(wExact[1]!).toBeCloseTo(0, 6);
    expect(wExact[3]!).toBeCloseTo(0, 6);
    expect(wExact[4]!).toBeCloseTo(0, 6);

    // At half-texel pan (0.5, 0.5): sum == 1.0, symmetric outer negative sidelobes for crisp foliage
    const wMid = computeCatmullRom5TapWeights(0.5, 0.5, scratch);
    const sum = wMid[0]! + wMid[1]! + wMid[2]! + wMid[3]! + wMid[4]!;
    expect(sum).toBeCloseTo(1.0, 6);
    expect(wMid[2]!).toBeGreaterThan(1.0); // center boosted to compensate negative Catmull-Rom lobes
    expect(wMid[0]!).toBeLessThan(0);      // negative sharpening sidelobe
    expect(wMid[0]!).toBeCloseTo(wMid[4]!, 6);
    expect(wMid[1]!).toBeCloseTo(wMid[3]!, 6);
  });

  it("produces bounded low-discrepancy Halton(2, 3) sub-pixel jitter and zero-alloc projection shift", () => {
    expect(halton(1, 2)).toBeCloseTo(0.5, 6);
    expect(halton(2, 2)).toBeCloseTo(0.25, 6);
    expect(halton(3, 2)).toBeCloseTo(0.75, 6);
    expect(halton(1, 3)).toBeCloseTo(1 / 3, 6);
    expect(halton(2, 3)).toBeCloseTo(2 / 3, 6);

    const seen = new Set<string>();
    const out = new Float32Array(2);
    for (let f = 0; f < 16; f += 1) {
      const [jx, jy] = computeHaltonJitter(f, 16);
      expect(jx).toBeGreaterThanOrEqual(-0.5);
      expect(jx).toBeLessThan(0.5);
      expect(jy).toBeGreaterThanOrEqual(-0.5);
      expect(jy).toBeLessThan(0.5);

      const ret = computeHaltonJitterInto(f, 16, out, 0);
      expect(ret).toBe(out);
      expect(out[0]).toBeCloseTo(jx, 6);
      expect(out[1]).toBeCloseTo(jy, 6);
      seen.add(`${jx.toFixed(6)},${jy.toFixed(6)}`);
    }
    expect(seen.size).toBe(16);
    // Repeats cleanly after jitterLength
    expect(computeHaltonJitter(16, 16)).toEqual(computeHaltonJitter(0, 16));

    // Recommended jitter phase count increases with upscaling ratio
    expect(recommendedJitterPhaseCount(1920, 1920)).toBe(8);
    expect(recommendedJitterPhaseCount(1280, 1920)).toBeGreaterThanOrEqual(18);
    expect(recommendedJitterPhaseCount(960, 1920)).toBe(32);

    // Perspective & orthographic projection jitter into preallocated matrix
    const proj = perspectiveMatrix((50 * Math.PI) / 180, 16 / 9, 0.1, 200);
    const dst = new Float32Array(16);
    const jittered = applyJitterToProjectionMatrix(proj, 0.25, -0.125, 1280, 720, dst);
    expect(jittered).toBe(dst);
    expect(jittered[8]).toBeCloseTo(proj[8]! + 0.5 / 1280, 6);
    expect(jittered[9]).toBeCloseTo(proj[9]! - 0.25 / 720, 6);

    const ortho = new Float32Array([
      0.2, 0, 0, 0,
      0, 0.2, 0, 0,
      0, 0, -0.02, 0,
      0, 0, -1, 1
    ]);
    const jitteredOrtho = applyJitterToProjectionMatrix(ortho, 0.5, -0.5, 1000, 500, dst);
    expect(jitteredOrtho[12]).toBeCloseTo(1 / 1000, 6);
    expect(jitteredOrtho[13]).toBeCloseTo(-1 / 500, 6);
  });
});

/* ========================================================================== */
/* 2. DynamicResolutionController Hysteresis & Zero Steady-Frame Allocations  */
/* ========================================================================== */

describe("DynamicResolutionController & TemporalUpscaler — hysteresis + zero steady allocations", () => {
  it("clamps dynamic scale with asymmetric hysteresis and rolling p95-120 window", () => {
    const ctrl = new DynamicResolutionController(
      {
        targetFps: 60,
        minScale: 0.55,
        maxScale: 0.95,
        hysteresisDownFrames: 10,
        hysteresisUpFrames: 20,
        step: 0.1,
        p95WindowSize: 120
      },
      0.95
    );

    expect(ctrl.currentScale).toBe(0.95);
    expect(ctrl.targetFrameMs).toBeCloseTo(1000 / 60, 4);

    // Single transient frame spike or stall (> 250ms) never drops scale
    for (let i = 0; i < 8; i += 1) ctrl.recordFrame(15.0);
    ctrl.recordFrame(28.0);
    ctrl.recordFrame(400.0); // ignored tab-switch stall
    expect(ctrl.currentScale).toBe(0.95);

    // Sustained over-budget frames step down smoothly until clamped at minScale (0.55)
    for (let i = 0; i < 80; i += 1) {
      ctrl.recordFrame(22.0);
    }
    expect(ctrl.currentScale).toBe(0.55);
    expect(ctrl.p95FrameMs).toBeCloseTo(22.0, 4);

    // gpuMs takes precedence over CPU frameMs
    const prevScale = ctrl.currentScale;
    ctrl.recordFrame(5.0, 24.0);
    expect(ctrl.currentScale).toBe(prevScale);

    // Sustained fast frames recover smoothly after rolling p95 drops below 82% of budget
    for (let i = 0; i < 240; i += 1) {
      ctrl.recordFrame(9.0);
    }
    expect(ctrl.currentScale).toBe(0.95);
    expect(ctrl.p95FrameMs).toBeCloseTo(9.0, 4);

    const dims = new Int32Array(2);
    ctrl.computeRenderDimensionsInto(1920, 1080, dims);
    expect(dims[0]).toBe(Math.round(1920 * 0.95));
    expect(dims[1]).toBe(Math.round(1080 * 0.95));

    ctrl.reset(0.75);
    expect(ctrl.currentScale).toBe(0.75);
    expect(ctrl.sampleCount).toBe(0);
  });

  it("performs zero steady-frame object/TypedArray allocations in TemporalUpscaler", () => {
    const upscaler = new TemporalUpscaler(
      {
        mode: "taau",
        scale: 0.7,
        sharpness: 0.3,
        reactiveMask: true,
        dynamicScale: { targetFps: 60, minScale: 0.5, maxScale: 1.0, hysteresisDownFrames: 15, hysteresisUpFrames: 45 }
      },
      { backend: "webgpu", hasCompute: true, hasMotionVectors: true }
    );

    const proj = perspectiveMatrix((45 * Math.PI) / 180, 16 / 9, 0.1, 100);
    const firstState = upscaler.beginFrame(1920, 1080, 16.0);
    const firstUniformBuf = firstState.uniformBuffer;
    const firstProj = upscaler.applyCameraJitter(proj);

    expect(firstState.historyValid).toBe(false);
    expect(firstState.uniformBuffer[15]).toBe(0);

    for (let frame = 1; frame <= 200; frame += 1) {
      const st = upscaler.beginFrame(1920, 1080, 15.5);
      const jittered = upscaler.applyCameraJitter(proj);
      // Exact same preallocated instances reused every frame (0 allocations)
      expect(st).toBe(firstState);
      expect(st.uniformBuffer).toBe(firstUniformBuf);
      expect(jittered).toBe(firstProj);
      expect(st.historyValid).toBe(true);
      expect(st.uniformBuffer[15]).toBe(1);
      expect(st.jitterPxX).toBeGreaterThanOrEqual(-0.5);
      expect(st.jitterPxX).toBeLessThan(0.5);
    }

    // Spatial mode (`fsr1`) uses zero jitter
    const spatial = new TemporalUpscaler({ mode: "fsr1", scale: 0.75 });
    const spState = spatial.beginFrame(1920, 1080);
    expect(spatial.isTemporal).toBe(false);
    expect(spState.jitterPxX).toBe(0);
    expect(spState.jitterPxY).toBe(0);

    upscaler.resetHistory();
    expect(upscaler.beginFrame(1920, 1080).historyValid).toBe(false);
    upscaler.dispose();
    expect(upscaler.isDisposed).toBe(true);
    expect(() => upscaler.beginFrame(1920, 1080)).toThrow();
  });

  it("throws RangeError on invalid TemporalUpscaler and DynamicResolutionController options", () => {
    expect(() => validateUpscalerOptions({ mode: "dlss" as UpscalerMode })).toThrow(RangeError);
    expect(() => validateUpscalerOptions({ scale: 0.49 })).toThrow(RangeError);
    expect(() => validateUpscalerOptions({ scale: 1.01 })).toThrow(RangeError);
    expect(() => validateUpscalerOptions({ scale: Number.NaN })).toThrow(RangeError);
    expect(() => validateUpscalerOptions({ sharpness: -0.01 })).toThrow(RangeError);
    expect(() => validateUpscalerOptions({ sharpness: 1.1 })).toThrow(RangeError);
    expect(() => validateUpscalerOptions({ dynamicScale: { targetFps: 0 } })).toThrow(RangeError);
    expect(() => validateUpscalerOptions({ dynamicScale: { targetFps: -60 } })).toThrow(RangeError);
    expect(() => validateUpscalerOptions({ dynamicScale: { targetFps: 60, minScale: 0.4 } })).toThrow(RangeError);
    expect(() => validateUpscalerOptions({ dynamicScale: { targetFps: 60, maxScale: 1.2 } })).toThrow(RangeError);
    expect(() => validateUpscalerOptions({ dynamicScale: { targetFps: 60, minScale: 0.85, maxScale: 0.65 } })).toThrow(RangeError);
    expect(() => validateUpscalerOptions({ jitterLength: 3 })).toThrow(RangeError);
    expect(() => validateUpscalerOptions({ feedbackMin: 0.95, feedbackMax: 0.8 })).toThrow(RangeError);
    expect(() => validateUpscalerOptions({ renderSize: [0, 720] })).toThrow(RangeError);
    expect(() => new DynamicResolutionController({ targetFps: Number.POSITIVE_INFINITY })).toThrow(RangeError);
    expect(() => buildUpscalerUniforms({ scale: 0.2 })).toThrow(RangeError);
  });
});

/* ========================================================================== */
/* 3. RealTimeDenoiser — FFX Shadows/Reflections + Lazy OIDN FP16 + Fallback  */
/* ========================================================================== */

describe("RealTimeDenoiser — AMD FFX shadows/reflections + lazy Intel OIDN fp16 & bilateral fallback", () => {
  it("compiles all 4 denoiser dual GLSL ES 3.00 + WGSL fragment/compute shaders & verifies uniform slots", () => {
    const stages: readonly DenoiserStageId[] = ["ffxShadows", "ffxReflections", "oidnBeauty", "ffxCombined"];
    expect(Object.keys(DENOISER_SHADER_BUNDLES).sort()).toEqual([...stages].sort());
    expect(DENOISER_STANDALONE_GLSL_PRELUDE).toContain("#version 300 es");

    for (const stage of stages) {
      const bundle = getDenoiserShaderBundle(stage);
      expect(bundle.id).toBe(stage);
      expect(bundle.glsl).toContain("#version 300 es");
      expect(bundle.fragmentBodyGlsl).not.toContain("#version 300 es");
      expect(bundle.wgsl).toContain("@fragment");
      expect(bundle.wgsl).toContain("fn fs_main(");
      expect(bundle.wgsl).toContain("@binding(3)");
      expect(bundle.wgsl).toContain("textureLoad(u_depthLinear");
      expect(bundle.computeWgsl).toContain("@compute @workgroup_size(8, 8, 1)");

      const expectedSlots = countUniformSlots(bundle.defaultUniforms);
      expect(bundle.wgsl, stage).toContain(`array<vec4<f32>, ${expectedSlots}>`);

      validateGlslFragment(bundle.glsl, `denoiser-${stage}`);
      validateGlslFragment(customPassFragmentSource(bundle.fragmentBodyGlsl), `denoiser-custom-${stage}`);
    }

    expect(FFX_SHADOW_DENOISE_COMPUTE_WGSL).toContain("fn cs_ffx_shadow_denoise");
    expect(FFX_SHADOW_DENOISE_COMPUTE_WGSL).toContain("u_shadowHistory");
    expect(FFX_REFLECTION_DENOISE_COMPUTE_WGSL).toContain("fn cs_ffx_reflection_denoise");
    expect(FFX_REFLECTION_DENOISE_COMPUTE_WGSL).toContain("ffx_ref_rgb_to_ycocg");
    expect(OIDN_FP16_BEAUTY_COMPUTE_WGSL).toContain("enable f16;");
    expect(OIDN_FP16_BEAUTY_COMPUTE_WGSL).toContain("fn cs_oidn_fp16_beauty");
    expect(OIDN_FP16_BEAUTY_COMPUTE_WGSL).toContain("array<f16>");
    expect(FFX_SHADOW_DENOISE_GLSL).toContain("ffxShB3");
    expect(FFX_SHADOW_DENOISE_WGSL).toContain("ffx_sh_b3");
    expect(FFX_REFLECTION_DENOISE_GLSL).toContain("ffxRfB3");
    expect(FFX_REFLECTION_DENOISE_WGSL).toContain("ffx_rf_b3");
    expect(OIDN_FALLBACK_BEAUTY_GLSL).toContain("log2(");
    expect(OIDN_FALLBACK_BEAUTY_WGSL).toContain("log2(");
    expect(FFX_COMBINED_DENOISE_GLSL).toContain("ffxCbB3");
    expect(FFX_COMBINED_DENOISE_WGSL).toContain("ffx_cb_b3");

    // Wavelet kernel & bilateral edge-stopping math checks
    expect(ATROUS_B3_SPLINE_KERNEL.reduce((a, b) => a + b, 0)).toBeCloseTo(1.0, 6);
    expect(computeAtrousStepSize(0)).toBe(1);
    expect(computeAtrousStepSize(1)).toBe(2);
    expect(computeAtrousStepSize(2)).toBe(4);
    const sameSurface = computeBilateralEdgeWeight(5.0, 5.0, 1.0, 0.0, 0.01);
    const acrossDepthEdge = computeBilateralEdgeWeight(5.0, 9.0, 1.0, 0.0, 0.01);
    const acrossNormalEdge = computeBilateralEdgeWeight(5.0, 5.0, 0.2, 0.0, 0.01);
    expect(sameSurface).toBeCloseTo(1.0, 6);
    expect(acrossDepthEdge).toBeLessThan(0.01);
    expect(acrossNormalEdge).toBeLessThan(0.01);
  });

  it("shares the host GPUDevice, caches compute pipelines once, and updates uniforms with 0 steady allocations", () => {
    const { device, shaderCalls, pipelineCalls } = createMockGpuDevice(true);
    const denoiser = new RealTimeDenoiser(
      { shadows: true, reflections: true, oidnBeauty: true, temporalStability: 0.9, atrousIterations: 3 },
      device
    );

    expect(denoiser.gpuDevice).toBe(device);
    expect(denoiser.compiledPipelineCount).toBe(3);
    expect(shaderCalls).toHaveLength(3);
    expect(pipelineCalls).toHaveLength(3);
    expect(denoiser.getCachedPipeline("ffxShadows")).toBeTruthy();
    expect(denoiser.getCachedPipeline("ffxReflections")).toBeTruthy();
    expect(denoiser.getCachedPipeline("oidnBeauty")).toBeTruthy();

    // Re-attaching identical shared device is a zero-cost cache hit
    denoiser.attachGpuDevice(device);
    expect(denoiser.compiledPipelineCount).toBe(3);

    // Zero steady-frame allocations across 60 frames x 3 à-trous passes
    const first = denoiser.preparePass(0);
    const firstBuf = first.uniformBuffer;
    for (let f = 0; f < 60; f += 1) {
      for (let p = 0; p < 3; p += 1) {
        const st = denoiser.preparePass(p);
        expect(st).toBe(first);
        expect(st.uniformBuffer).toBe(firstBuf);
        expect(st.atrousStepSize).toBe(1 << p);
        expect(st.uniformBuffer[8]).toBe(1 << p);
        expect(st.uniformBuffer[3]).toBeCloseTo(0.9, 6);
      }
      denoiser.endFrame();
    }

    denoiser.dispose();
    expect(denoiser.isDisposed).toBe(true);
    expect(() => denoiser.preparePass(0)).toThrow();
  });

  it("loads lazy OIDN fp16 weights when supported and falls back honestly to progressive joint-bilateral denoising otherwise", async () => {
    // 1. WebGPU device with shader-f16 + valid lazy fp16 weight binary -> webgpu-fp16
    const f16Mock = createMockGpuDevice(true);
    const oidnF16 = new OidnProgressiveDenoiser({ oidnBeauty: true, oidnMaxSamples: 16 }, f16Mock.device);
    expect(oidnF16.state).toBe("idle");
    expect(oidnF16.weightsLoaded).toBe(false);

    const fakeWeights = new ArrayBuffer(256);
    const resOk = await oidnF16.loadWeights(async () => fakeWeights);
    expect(resOk.state).toBe("ready-webgpu-fp16");
    expect(resOk.backend).toBe("webgpu-fp16");
    expect(resOk.weightsLoaded).toBe(true);
    expect(resOk.weightBytes).toBe(256);
    expect(resOk.fallbackReason).toBeNull();

    // 2. Device without shader-f16 -> honest bilateral fallback (never silent no-op)
    const noF16Mock = createMockGpuDevice(false);
    const oidnFallback = new OidnProgressiveDenoiser({ oidnBeauty: true, oidnMaxSamples: 8 }, noF16Mock.device);
    const resNoF16 = await oidnFallback.loadWeights(async () => fakeWeights, true);
    expect(resNoF16.state).toBe("fallback-bilateral");
    expect(resNoF16.backend).toBe("webgl2-bilateral");
    expect(resNoF16.fp16Supported).toBe(false);
    expect(resNoF16.fallbackReason).toContain("shader-f16");

    // 3. Failed weight fetch on f16 device -> honest CPU bilateral fallback
    const oidnFetchFail = new OidnProgressiveDenoiser({ oidnBeauty: true, oidnMaxSamples: 8 }, f16Mock.device);
    const resFail = await oidnFetchFail.loadWeights(async () => {
      throw new Error("offline");
    });
    expect(resFail.state).toBe("fallback-bilateral");
    expect(resFail.backend).toBe("cpu-bilateral");
    expect(resFail.fallbackReason).toContain("offline");

    // 4. Verify real progressive sample accumulation + joint-bilateral CPU denoising reduces noise while preserving edges
    const w = 8;
    const h = 8;
    const pixels = w * h;
    const albedo = new Float32Array(pixels * 3);
    const normal = new Float32Array(pixels * 3);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i3 = (y * w + x) * 3;
        const leftHalf = x < 4;
        albedo[i3] = leftHalf ? 0.2 : 0.85;
        albedo[i3 + 1] = leftHalf ? 0.2 : 0.85;
        albedo[i3 + 2] = leftHalf ? 0.2 : 0.85;
        normal[i3] = 0;
        normal[i3 + 1] = 0;
        normal[i3 + 2] = 1;
      }
    }

    const sampleBuf = new Float32Array(pixels * 4);
    const buildNoisySample = (seed: number): Float32Array => {
      let s = seed >>> 0;
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          s = (s * 1664525 + 1013904223) >>> 0;
          const jitter = ((s & 0xffff) / 0xffff - 0.5) * 0.24;
          const base = x < 4 ? 0.25 : 0.80;
          const i4 = (y * w + x) * 4;
          sampleBuf[i4] = Math.max(0, base + jitter);
          sampleBuf[i4 + 1] = Math.max(0, base + jitter);
          sampleBuf[i4 + 2] = Math.max(0, base + jitter);
          sampleBuf[i4 + 3] = 1.0;
        }
      }
      return sampleBuf;
    };

    oidnFetchFail.accumulateSample(w, h, buildNoisySample(1), albedo, normal);
    const rawSample0 = new Float32Array(sampleBuf);
    const firstOut = oidnFetchFail.denoiseCpu();
    expect(oidnFetchFail.sampleCount).toBe(1);
    expect(oidnFetchFail.convergence).toBeCloseTo(1 / 8, 6);

    // Steady-resolution accumulation + denoise reuses internal output buffer (0 steady allocations)
    for (let s = 2; s <= 8; s += 1) {
      oidnFetchFail.accumulateSample(w, h, buildNoisySample(s * 7919), albedo, normal);
    }
    const finalOut = oidnFetchFail.denoiseCpu();
    expect(finalOut).toBe(firstOut);
    expect(oidnFetchFail.sampleCount).toBe(8);
    expect(oidnFetchFail.convergence).toBe(1);

    // Compute MSE against ground truth (0.25 left, 0.80 right): denoised progressive output must dramatically beat 1-spp raw input
    const mse = (buf: Float32Array): number => {
      let err = 0;
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const target = x < 4 ? 0.25 : 0.80;
          const diff = buf[(y * w + x) * 4]! - target;
          err += diff * diff;
        }
      }
      return err / pixels;
    };
    expect(mse(finalOut)).toBeLessThan(mse(rawSample0) * 0.25);
    // Sharp albedo edge between x=3 (dark) and x=4 (bright) must stay preserved
    const leftVal = finalOut[(4 * w + 2) * 4]!;
    const rightVal = finalOut[(4 * w + 5) * 4]!;
    expect(rightVal - leftVal).toBeGreaterThan(0.45);

    oidnF16.dispose();
    oidnFallback.dispose();
    oidnFetchFail.dispose();
  });

  it("throws RangeError on invalid RealTimeDenoiser options", () => {
    expect(() => validateDenoiserOptions({ temporalStability: -0.1 })).toThrow(RangeError);
    expect(() => validateDenoiserOptions({ temporalStability: 1.05 })).toThrow(RangeError);
    expect(() => validateDenoiserOptions({ temporalStability: Number.NaN })).toThrow(RangeError);
    expect(() => validateDenoiserOptions({ atrousIterations: 0 })).toThrow(RangeError);
    expect(() => validateDenoiserOptions({ atrousIterations: 6 })).toThrow(RangeError);
    expect(() => validateDenoiserOptions({ atrousIterations: 2.5 })).toThrow(RangeError);
    expect(() => validateDenoiserOptions({ depthSigma: 0 })).toThrow(RangeError);
    expect(() => validateDenoiserOptions({ normalPower: 0.5 })).toThrow(RangeError);
    expect(() => validateDenoiserOptions({ luminanceSigma: -1 })).toThrow(RangeError);
    expect(() => validateDenoiserOptions({ oidnMaxSamples: 0 })).toThrow(RangeError);
    expect(() => validateDenoiserOptions({ shadows: "yes" as unknown as boolean })).toThrow(RangeError);
    expect(() => buildDenoiserUniforms({ temporalStability: 2 })).toThrow(RangeError);
    expect(() => getDenoiserShaderBundle("bogus" as DenoiserStageId)).toThrow(RangeError);
  });
});

/* ========================================================================== */
/* 4. Public Engine Builders (`rendererUpscaler` & `effectsFfxDenoise`)       */
/* ========================================================================== */

describe("upscalerAndDenoiser — public engine builders", () => {
  it("rendererUpscaler builds scene-graph compatible nodes & validated shader passes across all modes", () => {
    const modes: readonly UpscalerMode[] = ["auto", "fsr3-webgpu", "taau", "fsr1", "sgsr1", "sgsr2"];
    for (const mode of modes) {
      const up = rendererUpscaler({
        mode,
        scale: 0.67,
        sharpness: 0.3,
        reactiveMask: true,
        dynamicScale: { targetFps: 60, minScale: 0.5, maxScale: 1.0 }
      });
      expect(up.mode).toBe(mode);
      expect(up.scale).toBeCloseTo(0.67, 6);
      expect(up.sharpness).toBeCloseTo(0.3, 6);
      expect(up.dynamicScale?.targetFps).toBe(60);
      expect(up.postPass.insertAt).toBe("before-tonemap");
      expect(up.postPass.fragment.glsl).toContain("void main()");
      expect(up.postPass.fragment.wgsl).toContain("@fragment");
      validateGlslFragment(customPassFragmentSource(up.postPass.fragment.glsl), `builder-upscaler-${mode}`);

      const node = up.toJSON();
      expect(node.kind).toBe("group");
      expect((node.userData as { auraUpscaler: { resolvedMode: ResolvedUpscalerMode } }).auraUpscaler.resolvedMode).toBe(
        up.resolvedMode
      );

      const ctrl = up.createController();
      const st = ctrl.beginFrame(1920, 1080, 16.0);
      expect(st.activeMode).toBe(up.resolvedMode);
      ctrl.dispose();

      const dyn = up.createDynamicScaleController();
      expect(dyn).toBeInstanceOf(DynamicResolutionController);
    }

    expect(() => rendererUpscaler({ scale: 0.25 })).toThrow(RangeError);
    expect(() => rendererUpscaler({ sharpness: 2 })).toThrow(RangeError);
  });

  it("effectsFfxDenoise builds dual WGSL/GLSL passes & shared-GPUDevice controller factories", () => {
    const denoise = effectsFfxDenoise({
      shadows: true,
      reflections: true,
      oidnBeauty: true,
      temporalStability: 0.88
    });
    expect(denoise.shadows).toBe(true);
    expect(denoise.reflections).toBe(true);
    expect(denoise.oidnBeauty).toBe(true);
    expect(denoise.temporalStability).toBeCloseTo(0.88, 6);
    expect(denoise.postPass.inputs).toEqual(["color", "depth"]);
    expect(denoise.shadowPass).not.toBeNull();
    expect(denoise.reflectionPass).not.toBeNull();
    expect(denoise.oidnBeautyPass).not.toBeNull();

    validateGlslFragment(customPassFragmentSource(denoise.postPass.fragment.glsl), "builder-ffx-combined");
    validateGlslFragment(customPassFragmentSource(denoise.shadowPass!.fragment.glsl), "builder-ffx-shadows");
    validateGlslFragment(customPassFragmentSource(denoise.reflectionPass!.fragment.glsl), "builder-ffx-reflections");
    validateGlslFragment(customPassFragmentSource(denoise.oidnBeautyPass!.fragment.glsl), "builder-oidn-beauty");

    const { device } = createMockGpuDevice(true);
    const runtime = denoise.createDenoiser(device);
    expect(runtime.gpuDevice).toBe(device);
    expect(runtime.compiledPipelineCount).toBe(3);
    runtime.dispose();

    const shadowsOnly = effectsFfxDenoise({ shadows: true, reflections: false, oidnBeauty: false });
    expect(shadowsOnly.shadowPass).not.toBeNull();
    expect(shadowsOnly.reflectionPass).toBeNull();
    expect(shadowsOnly.oidnBeautyPass).toBeNull();

    expect(() => effectsFfxDenoise({ temporalStability: 1.5 })).toThrow(RangeError);
  });
});
