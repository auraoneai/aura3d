/**
 * Leftovers item 3: every `effects.colorGrade` field renders on the legacy post chains (`compat.post: "3.0"`,
 * A3D_QR_POST off), replacing the old COLOR_GRADE_LEGACY_CHAIN warning.
 *
 *  - compiler: the legacy `color-grade` pass carries vibrance, the resolved S10 `linearGrade` and the parsed `.cube`
 *    `lut`; flag-off exposure reaches tone mapping; the v2 chain and grade-free scenes submit what they did before;
 *  - CPU reference: tone mapping applies the linear grade pre-operator, the grade applies vibrance and the LUT;
 *  - WebGL2 legacy present: the fused LDR program compiles the linear grade / LUT variants and binds their uniforms;
 *  - WebGPU native present: S10 hdr grade before tone mapping, vibrance in the grade uniforms, the LUT after the grade;
 *  - shaders: every new GLSL variant compiles (glslangValidator), the WGSL grade validates (naga);
 *  - diagnostics: no grade field is reported as dropped on any chain.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effects, primitives, scene } from "@aura3d/engine";
import { createProductionRuntimePostprocess } from "../../../packages/engine/src/agent-api/compiler/postprocess";
import { legacyChainGradeFields, preloadPostLut, recordAuthoredPostContext, resetAuthoredPostContext, resetPostLuts, resetSubmittedPostprocess } from "../../../packages/engine/src/agent-api/postBridge";
import { createRendererDiagnosticReport } from "../../../packages/engine/src/agent-api/rendererDiagnostics";
import type { AuraEffectNode } from "../../../packages/engine/src/agent-api/nodes/types";
import { resolveQrFlags } from "@aura3d/engine-runtime/contracts";
import { createRendererPostprocessPasses } from "../../../packages/rendering/src/RendererPostprocessPlan";
import { cpuLinearGradePasses } from "../../../packages/rendering/src/renderer/PostprocessExecution";
import { applyHdrGrade, resolveHdrGradeUniforms } from "../../../packages/rendering/src/renderer/hdrGradeUniforms";
import { colorGradePixels, fusedLdrPostprocessPixels, sampleColorGradeLut, toneMapPixels } from "../../../packages/rendering/src/reference/PostProcessPass";
import { ldrFragmentSource, ldrVariantKey } from "../../../packages/rendering/src/webgl2/LdrPostprocessShader";
import { webgpuColorGradeFragment } from "../../../packages/rendering/src/webgpu/WebGPUPostShaders";
import { recordingWebGpu, validateGlsl, validateWgsl } from "./helpers/recordingWebGpu";
import { webgl2Fixture } from "./helpers/webgl2Fixture";

const compat = () => ({ flags: resolveQrFlags({ options: ["post"] }), options: { compat: { post: "3.0" } } });
const flagOn = () => ({ flags: resolveQrFlags({ options: ["post"] }), options: {} });
const flagOff = () => ({ flags: resolveQrFlags({ options: { A3D_QR_POST: false } }), options: {} });

/** A 2³ `.cube` that inverts every channel. */
const INVERT_CUBE = ["LUT_3D_SIZE 2", ...[0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].map((r) => `${1 - r} ${1 - g} ${1 - b}`)))].join("\n");
const fullGrade = { exposure: 1.3, contrast: 1.1, saturation: 0.9, vibrance: 0.4, temperature: 0.3, tint: -0.2, lift: 0.02, gamma: 1.1, gain: 1.05,
  shadows: 0.8, midtones: 1.1, highlights: 1.2, lut: "/invert.cube", lutIntensity: 0.75 } as const;
const gradeScene = (grade: Parameters<typeof effects.colorGrade>[0]) =>
  scene().add(primitives.box({ name: "subject" })).add(effects.colorGrade(grade)).toJSON();

describe("compiler: the legacy color-grade pass carries every field", () => {
  beforeEach(() => { resetSubmittedPostprocess(); resetAuthoredPostContext(); resetPostLuts(); preloadPostLut("/invert.cube", INVERT_CUBE); });
  afterEach(() => { resetSubmittedPostprocess(); resetAuthoredPostContext(); resetPostLuts(); });

  for (const [label, context] of [["compat.post 3.0", compat], ["A3D_QR_POST off", flagOff]] as const) {
    it(`${label}: vibrance, linearGrade and lut ride the pass; exposure reaches tone mapping`, () => {
      recordAuthoredPostContext(context());
      const options = createProductionRuntimePostprocess(gradeScene(fullGrade), [], 320, 200);
      const grade = options.colorGrade as Record<string, unknown>;
      expect(grade.contrast).toBe(1.1);
      expect(grade.saturation).toBe(0.9);
      expect(grade.vibrance).toBe(0.4);
      const expected = resolveHdrGradeUniforms({ temperature: 0.3, tint: -0.2, lift: { r: 0.02, g: 0.02, b: 0.02 }, gamma: { r: 1.1, g: 1.1, b: 1.1 },
        gain: { r: 1.05, g: 1.05, b: 1.05 }, shadows: { r: 0.8, g: 0.8, b: 0.8 }, midtones: { r: 1.1, g: 1.1, b: 1.1 }, highlights: { r: 1.2, g: 1.2, b: 1.2 } });
      expect(grade.linearGrade).toEqual(expected);
      const lut = grade.lut as { source: string; intensity: number; data: { size: number; data: Float32Array } };
      expect(lut.source).toBe("/invert.cube");
      expect(lut.intensity).toBe(0.75);
      expect(lut.data.size).toBe(2);
      expect((options.toneMapping as { exposure: number }).exposure).toBeCloseTo(1.3, 6);
      expect(options.v2).not.toBe(true);
    });
  }

  it("the v2 chain keeps contrast/saturation on the pass (S10/S10b run from the pipeline)", () => {
    recordAuthoredPostContext(flagOn());
    const options = createProductionRuntimePostprocess(gradeScene(fullGrade), [], 320, 200);
    expect(options.v2).toBe(true);
    expect(options.colorGrade).toEqual({ contrast: 1.1, saturation: 0.9 });
    expect((options.pipeline as { grade?: unknown }).grade).toBeDefined();
  });

  it("regression: a contrast-only grade on the legacy chain submits exactly contrast/saturation", () => {
    recordAuthoredPostContext(compat());
    const options = createProductionRuntimePostprocess(gradeScene({ contrast: 1.2 }), [], 320, 200);
    expect(options.colorGrade).toEqual({ contrast: 1.2, saturation: 1 });
    recordAuthoredPostContext(flagOff());
    const plain = createProductionRuntimePostprocess(scene().add(primitives.box({ name: "subject" })).toJSON(), [], 320, 200);
    expect(plain.colorGrade).toBeUndefined();
    expect((plain.toneMapping as { exposure: number }).exposure).toBe(1);
  });

  it("a loading LUT reports POST_LUT_PENDING and renders without it", () => {
    resetPostLuts();
    const node = effects.colorGrade({ lut: "data:text/plain,never-resolves", vibrance: 0.2 }).toJSON() as AuraEffectNode;
    const diagnostics: { code: string }[] = [];
    const fields = legacyChainGradeFields(node, diagnostics as never);
    expect(fields.lut).toBeUndefined();
    expect(fields.vibrance).toBe(0.2);
    expect(fields.linearGrade).toBeUndefined();
    expect(diagnostics.map((d) => d.code)).toContain("POST_LUT_PENDING");
  });
});

/** A 4×1 linear frame: dark, mid, bright, saturated red. */
const frame = () => new Uint8Array([20, 20, 20, 255, 128, 128, 128, 255, 230, 230, 230, 255, 200, 40, 40, 255]);
const grade = resolveHdrGradeUniforms({ temperature: 0.4, shadows: { r: 0.5, g: 0.5, b: 0.5 }, highlights: { r: 1.5, g: 1.5, b: 1.5 } })!;

describe("CPU reference", () => {
  it("tone mapping applies the linear grade before the operator", () => {
    const graded = toneMapPixels(frame(), 4, 1, { operator: "reinhard", outputColorSpace: "srgb", linearGrade: grade }).pixels;
    const plain = toneMapPixels(frame(), 4, 1, { operator: "reinhard", outputColorSpace: "srgb" }).pixels;
    expect(graded).not.toEqual(plain);
    // Pixel 1 by hand: grade the linear value, then reinhard + sRGB encode.
    const g = applyHdrGrade([128 / 255, 128 / 255, 128 / 255], grade);
    const enc = (v: number) => { const x = v / (1 + v); return Math.round((x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055) * 255); };
    expect(Math.abs(graded[4]! - enc(g[0]))).toBeLessThanOrEqual(1);
    expect(Math.abs(graded[6]! - enc(g[2]))).toBeLessThanOrEqual(1);
    expect(graded[4]).toBeGreaterThan(graded[6]!); // warm temperature: red over blue
  });

  it("the fused readback route matches tone(linearGrade) → grade → LUT", () => {
    const lut = { source: "/invert.cube", data: { size: 2, data: new Float32Array([...[0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].flatMap((r) => [1 - r, 1 - g, 1 - b, 1])))]) }, intensity: 1 };
    const passes = [
      { name: "tone-mapping" as const, options: { operator: "reinhard", outputColorSpace: "srgb" } },
      { name: "color-grade" as const, options: { contrast: 1, saturation: 1, vibrance: 0.5, linearGrade: grade, lut } }
    ];
    const fused = fusedLdrPostprocessPixels(frame(), 4, 1, passes as never);
    const toned = toneMapPixels(frame(), 4, 1, { operator: "reinhard", outputColorSpace: "srgb", linearGrade: grade }).pixels;
    const expected = colorGradePixels(toned, 4, 1, { vibrance: 0.5, lut }).pixels;
    for (let i = 0; i < expected.length; i += 1) expect(Math.abs(fused[i]! - expected[i]!)).toBeLessThanOrEqual(1);
    // The inverting LUT really inverted: a dark input reads bright.
    expect(fused[0]).toBeGreaterThan(150);
    // Regression: no extras → byte-identical to the old fused route.
    const old = fusedLdrPostprocessPixels(frame(), 4, 1, [passes[0]!, { name: "color-grade", options: { contrast: 1.2, saturation: 0.8 } }] as never);
    const oldManual = colorGradePixels(toneMapPixels(frame(), 4, 1, { operator: "reinhard", outputColorSpace: "srgb" }).pixels, 4, 1, { contrast: 1.2, saturation: 0.8 }).pixels;
    for (let i = 0; i < old.length; i += 1) expect(Math.abs(old[i]! - oldManual[i]!)).toBeLessThanOrEqual(1);
  });

  it("sampleColorGradeLut is trilinear on the lattice and blends by intensity", () => {
    const lut = { source: "x", data: { size: 2, data: new Float32Array([...[0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].flatMap((r) => [1 - r, 1 - g, 1 - b, 1])))]) } };
    expect(sampleColorGradeLut(lut, [0.25, 0.5, 1]).map((v) => +v.toFixed(6))).toEqual([0.75, 0.5, 0]);
    expect(sampleColorGradeLut({ ...lut, intensity: 0 }, [0.25, 0.5, 1])).toEqual([0.25, 0.5, 1]);
  });

  it("per-pass CPU chains move linearGrade onto tone mapping (and keep it on the grade without one)", () => {
    const passes = createRendererPostprocessPasses({ toneMapping: { operator: "aces" }, colorGrade: { contrast: 1, linearGrade: grade } as never });
    const moved = cpuLinearGradePasses(passes);
    expect((moved.find((p) => p.name === "tone-mapping")!.options as { linearGrade?: unknown }).linearGrade).toBe(grade);
    expect(moved.find((p) => p.name === "color-grade")!.options).not.toHaveProperty("linearGrade");
    const noTone = createRendererPostprocessPasses({ toneMapping: false, colorGrade: { linearGrade: grade } as never });
    expect(cpuLinearGradePasses(noTone)).toBe(noTone);
    const plain = createRendererPostprocessPasses({ toneMapping: {}, colorGrade: { contrast: 1.1 } });
    expect(cpuLinearGradePasses(plain)).toBe(plain);
  });
});

describe("shaders", () => {
  const vertex = `#version 300 es
out vec2 v_uv;
void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); v_uv = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }
`;
  it("every linear-grade / LUT variant of the legacy LDR program compiles", () => {
    for (const toneMapping of [true, false]) for (const outputSrgb of [true, false]) for (const linearGrade of [true, false]) for (const lut of [true, false]) {
      for (const fxaa of [false, true]) {
        const variant = { toneMapping, operator: 2, inputSrgb: false, outputSrgb, grade: true, sharpening: false, fxaa, linearGrade, lut };
        validateGlsl(ldrFragmentSource(variant), `ldr-${ldrVariantKey(variant)}`, vertex);
      }
    }
    const base = { toneMapping: true, operator: 2, inputSrgb: false, outputSrgb: true, grade: true, sharpening: false, fxaa: false };
    expect(ldrVariantKey(base)).toBe("1201100"); // unchanged key for old variants
    expect(ldrVariantKey({ ...base, linearGrade: true, lut: true })).toBe("1201100gl");
    expect(ldrFragmentSource(base)).toContain("#define LDR_LINEAR_GRADE 0");
  });

  it("the WGSL grade with vibrance validates", () => {
    const vs = `struct VsOut { @builtin(position) position: vec4<f32>, @location(0) uv: vec2<f32> };
@vertex fn vs_main(@builtin(vertex_index) i: u32) -> VsOut { var o: VsOut; let p = vec2<f32>(f32((i << 1u) & 2u), f32(i & 2u)); o.position = vec4<f32>(p * 2.0 - 1.0, 0.0, 1.0); o.uv = p; return o; }
`;
    expect(webgpuColorGradeFragment()).toContain("u_grade.vibrance");
    validateWgsl(vs + webgpuColorGradeFragment(), "webgpu-color-grade");
  });
});

describe("WebGL2 legacy present", () => {
  it("binds the linear grade and uploads the LUT; a plain grade keeps its old program", () => {
    const f = webgl2Fixture();
    try {
      const source = f.device.createRenderTarget({ width: 8, height: 8, format: "rgba8", depth: false });
      const lut = { source: "/invert.cube", data: { size: 2, data: new Float32Array(32).fill(0.5) }, intensity: 0.75 };
      f.device.beginFrame(8, 8);
      f.device.presentLdrPostprocess!(source, { passes: [
        { name: "tone-mapping", options: { operator: "aces", outputColorSpace: "srgb" } },
        { name: "color-grade", options: { contrast: 1, saturation: 1, vibrance: 0.4, linearGrade: grade, lut } }
      ] });
      f.device.endFrame();
      const draw = f.state.draws.at(-1)!;
      const fragment = draw.program.find((s) => s.includes("LDR_LINEAR_GRADE"))!;
      expect(fragment).toContain("#define LDR_LINEAR_GRADE 1");
      expect(fragment).toContain("#define LDR_LUT 1");
      expect(draw.vec3s.get("u_lgWhiteBalance")).toEqual([...grade.whiteBalance]);
      expect(draw.vec3s.get("u_lgShadows")).toEqual([...grade.shadows]);
      expect(draw.floats.get("u_vibrance")).toBeCloseTo(0.4, 6);
      expect(draw.floats.get("u_gradeLutBypass")).toBeCloseTo(0.25, 6);
      expect(f.state.texImage3D).toHaveLength(1);
      // Same source next frame: no re-upload.
      f.device.beginFrame(8, 8);
      f.device.presentLdrPostprocess!(source, { passes: [
        { name: "tone-mapping", options: { operator: "aces", outputColorSpace: "srgb" } },
        { name: "color-grade", options: { contrast: 1, saturation: 1, linearGrade: grade, lut } }
      ] });
      f.device.endFrame();
      expect(f.state.texImage3D).toHaveLength(1);
      f.device.beginFrame(8, 8);
      f.device.presentLdrPostprocess!(source, { passes: [
        { name: "tone-mapping", options: { operator: "aces", outputColorSpace: "srgb" } },
        { name: "color-grade", options: { contrast: 1.1, saturation: 1 } }
      ] });
      f.device.endFrame();
      const plain = f.state.draws.at(-1)!.program.find((s) => s.includes("LDR_LINEAR_GRADE"))!;
      expect(plain).toContain("#define LDR_LINEAR_GRADE 0");
      expect(plain).toContain("#define LDR_LUT 0");
    } finally { f.device.dispose(); }
  });
});

describe("WebGPU native present", () => {
  it("runs the S10 grade before tone mapping, vibrance in the grade and the LUT after it", async () => {
    const f = await recordingWebGpu();
    try {
      const source = f.device.createRenderTarget({ width: 8, height: 8, format: "rgba16f", depth: false });
      const outputTarget = f.device.createRenderTarget({ width: 8, height: 8, format: "rgba8", depth: false });
      const order: string[] = [];
      const device = f.device as unknown as Record<string, (...args: unknown[]) => unknown>;
      for (const name of ["executeWebGPUHdrGrade", "executeWebGPUColorGrade", "executeWebGPUDisplayLut"]) {
        const original = device[name]!.bind(f.device);
        vi.spyOn(device, name as never).mockImplementation(((...args: unknown[]) => { order.push(name); return original(...args); }) as never);
      }
      const lut = { source: "/invert.cube", data: { size: 2, data: new Float32Array(32).fill(0.5) }, intensity: 1 };
      f.device.beginFrame(8, 8);
      f.device.presentLdrPostprocess(source, { passes: [
        { name: "tone-mapping", options: { operator: "aces", outputColorSpace: "srgb" } },
        { name: "color-grade", options: { contrast: 1, saturation: 1, vibrance: 0.4, linearGrade: grade, lut } }
      ], outputTarget });
      f.device.endFrame();
      expect(order).toEqual(["executeWebGPUHdrGrade", "executeWebGPUColorGrade", "executeWebGPUDisplayLut"]);
      const labels = f.submissions.map((s) => s.pipeline?.descriptor.label ?? "");
      const hdr = labels.findIndex((l) => l.includes("hdr-grade")), tone = labels.findIndex((l) => l.includes("webgpu-tone"));
      expect(hdr).toBeGreaterThanOrEqual(0);
      expect(hdr).toBeLessThan(tone);
      const gradePass = f.submissions.find((s) => s.pipeline?.descriptor.label?.includes("color-grade"))!;
      expect(new Float32Array(gradePass.uniformBytes!.buffer, gradePass.uniformBytes!.byteOffset, 8)[4]).toBeCloseTo(0.4, 6);
      // Regression: a contrast/saturation grade runs only the color-grade pass.
      order.length = 0;
      f.device.beginFrame(8, 8);
      f.device.presentLdrPostprocess(source, { passes: [
        { name: "tone-mapping", options: { operator: "aces", outputColorSpace: "srgb" } },
        { name: "color-grade", options: { contrast: 1.2, saturation: 1 } }
      ], outputTarget });
      f.device.endFrame();
      expect(order).toEqual(["executeWebGPUColorGrade"]);
    } finally { f.device.dispose(); }
  });
});

describe("diagnostics", () => {
  it("no chain reports a dropped grade field", () => {
    const snapshot = scene().add(primitives.box({ name: "legacy grade subject" })).add(effects.colorGrade({ shadows: 0.2, lut: "/x.cube", exposure: 1.2 })).toJSON();
    for (const postChain of ["v2", "compat-legacy", "flag-off-legacy"] as const) {
      const report = createRendererDiagnosticReport(snapshot, {
        mounted: true, backend: "production-runtime", postChain,
        postprocess: { renderPass: true, outputPass: true, bloomPass: false, ambientOcclusionPass: false, contactOcclusionReceiver: false,
          pixelBacked: true, actualPasses: ["tone-mapping", "color-grade"], fallbackPasses: [], executionMode: "unknown" }
      } as never);
      expect(report.warnings.join(" ")).not.toMatch(/COLOR_GRADE_LEGACY_CHAIN|not read by the/);
    }
  });
});
