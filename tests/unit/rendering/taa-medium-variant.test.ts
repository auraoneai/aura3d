/**
 * Medium TAA resolve variant (gap-closure lane post-chain, row 21 follow-up).
 *
 *  - tier -> `taa.variant` (Low/Medium "medium", High/Ultra "full") and the compiler bag carries it;
 *  - the medium kernels (GLSL, contract WGSL, native WGSL) compile and keep reprojection + disocclusion rejection;
 *  - the full kernels stay byte-identical (pinned sha256) so High/Ultra output cannot change;
 *  - the WebGL2 (mock GL) and WebGPU (mock device) paths are covered in
 *    native-temporal-expected-depth.test.ts and native-webgpu-depth-effects.test.ts.
 */
import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "../../../packages/rendering/src/lanes/prd03";
import { TAA_RESOLVE_GLSL, TAA_RESOLVE_MEDIUM_GLSL, taaResolveGlsl } from "../../../packages/rendering/src/post/shaders/taa.glsl";
import { TAA_RESOLVE_MEDIUM_WGSL, TAA_RESOLVE_WGSL, taaResolveWgsl } from "../../../packages/rendering/src/post/shaders/taa.wgsl";
import { replaceTaaShaderBlock, replaceTaaShaderOnce } from "../../../packages/rendering/src/post/shaders/taaVariant";
import {
  WEBGPU_TAA_V2_RESOLVE_FRAGMENT, WEBGPU_TAA_V2_RESOLVE_MEDIUM_FRAGMENT, webgpuTaaV2ResolveFragment
} from "../../../packages/rendering/src/webgpu/WebGPUTemporal";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts/quality";
import { resolvePostTier } from "../../../packages/rendering/src/post/PostQualityTiers";
import { createProductionRuntimePostprocess } from "../../../packages/engine/src/agent-api/compiler/postprocess";
import { effects, primitives, scene } from "@aura3d/engine";
import { Prd03PostSurface, recordAuthoredPostContext, resetAuthoredPostContext, resetSubmittedPostprocess } from "../../../packages/engine/src/agent-api/postBridge";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core";

const glslang = spawnSync("glslangValidator", ["--version"], { stdio: "ignore" }).error === undefined;
const naga = spawnSync("naga", ["--version"], { stdio: "ignore" }).status === 0;
const sha256 = (source: string) => createHash("sha256").update(source).digest("hex");

function compileGlslFragment(label: string, fragment: string): void {
  const dir = mkdtempSync(join(tmpdir(), "a3d-taa-medium-frag-"));
  try {
    writeFileSync(join(dir, `${label}.frag`), fragment);
    const result = spawnSync("glslangValidator", [`${label}.frag`], { cwd: dir, encoding: "utf8" });
    expect(result.status, `${label}\n${result.stdout}${result.stderr}`).toBe(0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** A complete WGSL module (fullscreen-triangle vertex stage + the fragment), as prd03-post-wgsl-compile does. */
function validateWgsl(label: string, fragment: string): void {
  const dir = mkdtempSync(join(tmpdir(), "a3d-taa-medium-wgsl-"));
  try {
    const file = join(dir, `${label}.wgsl`);
    writeFileSync(file, `@vertex
fn vs_fullscreen(@builtin(vertex_index) vertex_index: u32) -> @builtin(position) vec4<f32> {
  var pos = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  return vec4<f32>(pos[vertex_index], 0.0, 1.0);
}

${fragment}`);
    const result = spawnSync("naga", [file], { encoding: "utf8" });
    expect(result.status, `${label}\n${result.stdout}${result.stderr}`).toBe(0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const MEDIUM = [
  ["glsl", TAA_RESOLVE_MEDIUM_GLSL, TAA_RESOLVE_GLSL],
  ["wgsl", TAA_RESOLVE_MEDIUM_WGSL, TAA_RESOLVE_WGSL],
  ["webgpu-v2", WEBGPU_TAA_V2_RESOLVE_MEDIUM_FRAGMENT, WEBGPU_TAA_V2_RESOLVE_FRAGMENT]
] as const;

describe("medium TAA: tier -> variant", () => {
  it("Low and Medium resolve the medium kernel; High and Ultra keep the full kernel", () => {
    for (const [tier, variant] of [["low", "medium"], ["medium", "medium"], ["high", "full"], ["ultra", "full"]] as const) {
      expect(resolvePostTier(QUALITY_TIERS[tier], tier, { taaResolved: true }).taa).toEqual({ variant });
    }
  });

  describe("the root compile stamps the tier variant on pipeline.taa", () => {
    afterEach(() => { resetAuthoredPostContext(); resetSubmittedPostprocess(); });
    it.each([["medium", "medium"], ["high", "full"], ["ultra", "full"]] as const)("%s -> %s", (tier, variant) => {
      const context = { flags: createTrustedQrFlags({ A3D_QR_POST: true }), options: {} };
      recordAuthoredPostContext(context);
      const surface = new Prd03PostSurface(context.flags);
      try {
        surface.setQualityTier(tier);
        const options = createProductionRuntimePostprocess(scene().add(primitives.box()).add(effects.antiAlias({ mode: "taa" })).toJSON(), [], 1280, 720);
        expect(options.pipeline).toMatchObject({ antiAliasing: "taa", taa: { variant, feedbackMin: 0.88, feedbackMax: 0.97, varianceGamma: 1 } });
        // The MSAA coverage fallback stamps no TAA bag, so no variant either.
        const fallback = createProductionRuntimePostprocess(scene().add(primitives.box()).add(effects.antiAlias({ mode: "taa" })).toJSON(), [], 1280, 720, false);
        expect((fallback.pipeline as { taa?: unknown } | undefined)?.taa).toBeUndefined();
      } finally { surface.dispose(); }
    });
  });
});

describe("medium TAA: kernels", () => {
  it.each(MEDIUM)("%s: 5-tap plus moments, fixed gamma, bilinear history; reprojection and disocclusion kept", (_label, medium, full) => {
    // Fewer neighbourhood taps: the 3x3 colour loop is gone, a 5-entry plus array replaces it.
    expect(medium).toMatch(/taps\s*(\[5\]\s*=\s*vec3\[5\]|=\s*array<vec3<f32>, 5>)/);
    expect(medium).toMatch(/box_?[mM]in/);
    // Fixed gamma: no motion-adaptive mix(0.5, ...) widening; clipped to the variance box ∩ min/max box.
    expect(full).toMatch(/gamma = mix\(0\.5,/);
    expect(medium).not.toMatch(/gamma = mix\(0\.5,/);
    expect(medium).toMatch(/max\(mu - gamma \* sigma, box_?[mM]in\), min\(mu \+ gamma \* sigma, box_?[mM]ax\)/);
    // Bilinear history: no Catmull-Rom weights, no 4x4 loop.
    expect(full).toMatch(/cubic_?[wW]eights/);
    expect(medium).not.toMatch(/cubic_?[wW]eights/);
    expect(medium).not.toMatch(/y < 4/);
    // Quality guards that prevent ghosting are unchanged.
    expect(medium).toMatch(/uv_?[pP]rev = uv - velocity/);
    expect(medium).toMatch(/nearest_?[eE]rror > max\(0\.001, 0\.1 \*/);
    expect(medium).toMatch(/if \(out_?[oO]f_?[bB]ounds \|\| disoccluded\) \{?\s*feedback = 0\.0/);
    expect(medium).toMatch(/coverage_?[cC]hange/);
    // The 3x3 previous-depth search is still there (one 3x3 loop left: the depth one).
    expect((medium.match(/y <= 1/g) ?? []).length).toBe(1);
    expect((full.match(/y <= 1/g) ?? []).length).toBe(2);
  });

  it("keeps the uniform block and bindings of the full kernel (one pipeline layout per backend)", () => {
    const uniforms = (source: string) => source.match(/^uniform .*$/gm);
    expect(uniforms(TAA_RESOLVE_MEDIUM_GLSL)).toEqual(uniforms(TAA_RESOLVE_GLSL));
    const bindings = (source: string) => source.match(/@group\(0\) @binding\(\d\) var[^;]*;/g);
    expect(bindings(TAA_RESOLVE_MEDIUM_WGSL)).toEqual(bindings(TAA_RESOLVE_WGSL));
    expect(bindings(WEBGPU_TAA_V2_RESOLVE_MEDIUM_FRAGMENT)).toEqual(bindings(WEBGPU_TAA_V2_RESOLVE_FRAGMENT));
    expect(WEBGPU_TAA_V2_RESOLVE_MEDIUM_FRAGMENT).toContain("fn fs_taa_v2_resolve(");
  });

  it("selectors return the full sources for High/Ultra (full or omitted) and the medium sources for Medium", () => {
    expect(taaResolveGlsl(undefined)).toBe(TAA_RESOLVE_GLSL);
    expect(taaResolveGlsl("full")).toBe(TAA_RESOLVE_GLSL);
    expect(taaResolveGlsl("medium")).toBe(TAA_RESOLVE_MEDIUM_GLSL);
    expect(taaResolveWgsl("full")).toBe(TAA_RESOLVE_WGSL);
    expect(taaResolveWgsl("medium")).toBe(TAA_RESOLVE_MEDIUM_WGSL);
    expect(webgpuTaaV2ResolveFragment(undefined)).toBe(WEBGPU_TAA_V2_RESOLVE_FRAGMENT);
    expect(webgpuTaaV2ResolveFragment("medium")).toBe(WEBGPU_TAA_V2_RESOLVE_MEDIUM_FRAGMENT);
  });

  it("regression: the High/Ultra full kernels are byte-identical to the row-21 sources", () => {
    expect(sha256(TAA_RESOLVE_GLSL)).toBe("241a02be8f8576dd82618fe20e92f07e618b849b3807e16c8a1b148cd88295a4");
    expect(sha256(TAA_RESOLVE_WGSL)).toBe("7bd3ca245f0b28895c2386acd0a4b32778a466477cf860f562ffc9cf6e0c9787");
    expect(sha256(WEBGPU_TAA_V2_RESOLVE_FRAGMENT)).toBe("31dec1e962654d382b54e827f32fb79ea403aa41c969d6646ddbd5adc33757a8");
  });

  it("variant edits fail loudly when an anchor drifts", () => {
    expect(() => replaceTaaShaderOnce("abc", "x", "y")).toThrow(/exactly once/);
    expect(() => replaceTaaShaderOnce("aa", "a", "y")).toThrow(/exactly once/);
    expect(() => replaceTaaShaderBlock("abc", "a", "z", "y")).toThrow(/anchors/);
    expect(replaceTaaShaderBlock("a1b2c", "1", "c", "X")).toBe("aXc");
  });

  it.runIf(glslang)("compiles both GLSL resolve variants with glslangValidator", () => {
    compileGlslFragment("taa-full", TAA_RESOLVE_GLSL);
    compileGlslFragment("taa-medium", TAA_RESOLVE_MEDIUM_GLSL);
  });

  it.runIf(naga)("validates both WGSL variants (contract and native) with naga", () => {
    validateWgsl("taa-full", TAA_RESOLVE_WGSL);
    validateWgsl("taa-medium", TAA_RESOLVE_MEDIUM_WGSL);
    validateWgsl("taa-v2-full", WEBGPU_TAA_V2_RESOLVE_FRAGMENT);
    validateWgsl("taa-v2-medium", WEBGPU_TAA_V2_RESOLVE_MEDIUM_FRAGMENT);
  });
});
