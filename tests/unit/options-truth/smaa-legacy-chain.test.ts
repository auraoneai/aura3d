/**
 * Audit row 35: SMAA on the legacy/compat post chain (compat.post "3.0", flag-off, readback route), plus the
 * `effects.antiAlias({ intensity })` strength on every FXAA/SMAA stage (request from the options-truth parent).
 *
 *  - compiler: a `smaa` resolution submits the legacy `smaa` pass on the compat chain (not on the v2 route, which runs
 *    S11 from `pipeline.antiAliasing`); intensity < 1 rides the fxaa/smaa/pipeline bags, intensity 1 submits exactly
 *    what it did before the field had a consumer;
 *  - plan: `smaa` is a fusable last-rank LDR pass and the GPU guard keeps it;
 *  - WebGL2 LegacyPost: the fused present runs the three S11 programs (edges/weights/blend) into the output;
 *  - WebGPU: the native present runs executeWebGPUSmaa for a plan `smaa` pass with the pass's edge mode / intensity;
 *  - CPU reference `smaaPixels` smooths a hard diagonal edge and leaves flat regions byte-identical;
 *  - every touched GLSL program compiles (glslangValidator) and WGSL module validates (naga).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effects, primitives, scene } from "@aura3d/engine";
import { createProductionRuntimePostprocess } from "../../../packages/engine/src/agent-api/compiler/postprocess";
import { recordAuthoredPostContext, resetAuthoredPostContext, resetSubmittedPostprocess } from "../../../packages/engine/src/agent-api/postBridge";
import { PRD03_DIAGNOSTIC_ONLY_FIELDS } from "../../../packages/engine/src/agent-api/compiler/diagnosticOnly.prd03";
import { resolveQrFlags } from "@aura3d/engine-runtime/contracts";
import { createRendererPostprocessPasses, createRendererPostprocessPlanDiagnostics } from "../../../packages/rendering/src/RendererPostprocessPlan";
import { guardPostprocessPlan } from "../../../packages/rendering/src/quality/PostprocessGuard";
import { antiAliasStrength, smaaPixels } from "../../../packages/rendering/src/reference/SmaaPixels";
import { fusedLdrPostprocessPixels, fxaaPixels } from "../../../packages/rendering/src/reference/PostProcessPass";
import { createPostProcessCapabilityReport, PostProcessComposer } from "../../../packages/rendering/src/reference/EffectComposer";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { WebGL2Device } from "../../../packages/rendering/src/WebGL2Device";
import { legacySmaaSettled } from "../../../packages/rendering/src/webgl2/LegacyPost";
import { SMAA_BLEND_GLSL, SMAA_EDGES_GLSL, SMAA_WEIGHTS_GLSL } from "../../../packages/rendering/src/post/shaders/smaa.glsl";
import { SMAA_BLEND_WGSL } from "../../../packages/rendering/src/post/shaders/smaa.wgsl";
import { FXAA_185_FRAGMENT_GLSL } from "../../../packages/rendering/src/post/shaders/fxaa.glsl";
import { FXAA_185_FRAGMENT_WGSL, FXAA_NATIVE_INTERMEDIATE_WGSL } from "../../../packages/rendering/src/post/shaders/fxaa.wgsl";
import { FINALIZE_FXAA_FUSED_GLSL } from "../../../packages/rendering/src/post/shaders/finalize.glsl";
import { FINALIZE_FXAA_FUSED_WGSL } from "../../../packages/rendering/src/post/shaders/finalize.wgsl";
import { WEBGPU_SMAA_BLEND_FRAGMENT } from "../../../packages/rendering/src/webgpu/WebGPUPostShaders";
import { recordingWebGpu, validateGlsl, validateWgsl } from "./helpers/recordingWebGpu";

const compat = () => ({ flags: resolveQrFlags({ options: ["post"] }), options: { compat: { post: "3.0" } } });
const flagOn = () => ({ flags: resolveQrFlags({ options: ["post"] }), options: {} });
const flagOff = () => ({ flags: resolveQrFlags({ options: { A3D_QR_POST: false } }), options: {} });
const smaaScene = (opts: Parameters<typeof effects.antiAlias>[0] = { mode: "smaa" }) =>
  scene().add(primitives.box({ name: "subject" })).add(effects.bloom({ intensity: 0.4 })).add(effects.antiAlias(opts)).toJSON();

describe("compiler: smaa reaches the legacy chain", () => {
  beforeEach(() => { resetSubmittedPostprocess(); resetAuthoredPostContext(); });
  afterEach(() => { resetSubmittedPostprocess(); resetAuthoredPostContext(); });

  it("compat.post 3.0 submits the legacy smaa pass with the edge mode", () => {
    recordAuthoredPostContext(compat());
    const options = createProductionRuntimePostprocess(smaaScene({ mode: "smaa", edgeMode: "luma" }), [], 320, 200);
    expect(options.smaa).toEqual({ edgeMode: "luma" });
    expect(options.fxaa).toBeUndefined();
    expect(options.sampleCount).toBe(1);
    expect(createRendererPostprocessPasses(options).map((p) => p.name).at(-1)).toBe("smaa");
  });

  it("flag off submits the legacy smaa pass for an authored smaa node", () => {
    recordAuthoredPostContext(flagOff());
    const options = createProductionRuntimePostprocess(smaaScene(), [], 320, 200);
    expect(options.smaa).toEqual({});
    expect(options.fxaa).toBeUndefined();
  });

  it("the v2 route keeps S11 in the pipeline and submits no duplicate legacy pass", () => {
    recordAuthoredPostContext(flagOn());
    const options = createProductionRuntimePostprocess(smaaScene({ mode: "smaa", edgeMode: "alpha" }), [], 320, 200);
    expect(options.v2).toBe(true);
    expect(options.smaa).toBeUndefined();
    expect((options.pipeline as { antiAliasing: string; smaaEdgeMode?: string }).antiAliasing).toBe("smaa");
    expect((options.pipeline as { smaaEdgeMode?: string }).smaaEdgeMode).toBe("alpha");
  });

  it("antiAlias intensity < 1 rides every AA bag; intensity 1 submits what it did before", () => {
    recordAuthoredPostContext(compat());
    expect(createProductionRuntimePostprocess(smaaScene({ mode: "smaa", intensity: 0.4 }), [], 320, 200).smaa).toEqual({ intensity: 0.4 });
    recordAuthoredPostContext(flagOff());
    const fxaaHalf = createProductionRuntimePostprocess(smaaScene({ mode: "fxaa", intensity: 0.5 }), [], 320, 200);
    expect(fxaaHalf.fxaa).toEqual({ intensity: 0.5 });
    const fxaaFull = createProductionRuntimePostprocess(smaaScene({ mode: "fxaa", intensity: 1 }), [], 320, 200);
    expect(fxaaFull.fxaa).toEqual({});
    const fxaaDefault = createProductionRuntimePostprocess(smaaScene({ mode: "fxaa" }), [], 320, 200);
    expect(fxaaFull).toEqual(fxaaDefault);
    recordAuthoredPostContext(flagOn());
    const v2 = createProductionRuntimePostprocess(smaaScene({ mode: "smaa", intensity: 0.25 }), [], 320, 200);
    expect((v2.pipeline as { antiAliasIntensity?: number }).antiAliasIntensity).toBe(0.25);
    const v2Full = createProductionRuntimePostprocess(smaaScene({ mode: "smaa" }), [], 320, 200);
    expect(v2Full.pipeline).not.toHaveProperty("antiAliasIntensity");
    expect(PRD03_DIAGNOSTIC_ONLY_FIELDS).not.toHaveProperty("effect.antiAlias.intensity");
  });
});

describe("plan + guard + capability catalog", () => {
  it("smaa is a fusable last-rank LDR pass the GPU guard keeps", () => {
    const passes = createRendererPostprocessPasses({ toneMapping: {}, colorGrade: true, smaa: { edgeMode: "color" } });
    expect(passes.map((p) => p.name)).toEqual(["tone-mapping", "color-grade", "smaa"]);
    expect(createRendererPostprocessPlanDiagnostics({ toneMapping: {}, smaa: true }, { nativeLdrPostprocess: true }).executionMode).toBe("renderer-owned-fused-ldr-native");
    expect(guardPostprocessPlan(passes, { mode: "throw", gpuFusable: true, hasDepthTexture: false, cpuDeterministic: false }).dropped).toEqual([]);
    // Regression: a plan without smaa is unchanged.
    expect(createRendererPostprocessPasses({ toneMapping: {}, fxaa: true }).map((p) => p.name)).toEqual(["tone-mapping", "fxaa"]);
    const report = createPostProcessCapabilityReport(new MockRenderDevice());
    expect(report.supportedEffects).toContain("smaa");
    expect(report.unsupportedEffects.map((e) => e.name)).not.toContain("smaa");
  });
});

/** An 8x8 RGBA8 frame split by a hard staircase diagonal (black / white). */
function staircase(): Uint8Array {
  const w = 8, px = new Uint8Array(w * w * 4);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
    const v = x > y ? 255 : 0, o = (y * w + x) * 4;
    px[o] = v; px[o + 1] = v; px[o + 2] = v; px[o + 3] = 255;
  }
  return px;
}

describe("CPU reference", () => {
  it("smooths the staircase, leaves flat frames untouched and scales by intensity", () => {
    const src = staircase();
    const full = smaaPixels(src, 8, 8);
    expect(full.edgeMask.some((v) => v === 255)).toBe(true);
    const greys = [...full.pixels].filter((v, i) => i % 4 === 0 && v > 0 && v < 255);
    expect(greys.length).toBeGreaterThan(0);
    const flat = new Uint8Array(64 * 4).fill(128);
    expect(smaaPixels(flat, 8, 8).pixels).toEqual(flat);
    expect(smaaPixels(src, 8, 8, { intensity: 0 }).pixels).toEqual(src);
    const half = smaaPixels(src, 8, 8, { intensity: 0.5 });
    const dist = (a: Uint8Array) => a.reduce((s, v, i) => s + Math.abs(v - src[i]!), 0);
    expect(dist(half.pixels)).toBeGreaterThan(0);
    expect(dist(half.pixels)).toBeLessThan(dist(full.pixels));
    expect(smaaPixels(src, 8, 8, { intensity: 1 }).pixels).toEqual(full.pixels);
    expect(() => smaaPixels(src, 8, 8, { edgeMode: "nope" as never })).toThrow(/edgeMode/);
  });

  it("FXAA intensity scales the blend; 1 is byte-identical", () => {
    const src = staircase();
    expect(fxaaPixels(src, 8, 8, { intensity: 1 }).pixels).toEqual(fxaaPixels(src, 8, 8).pixels);
    expect(fxaaPixels(src, 8, 8, { intensity: 0 }).pixels).toEqual(src);
    expect(antiAliasStrength(undefined)).toBe(1);
    expect(antiAliasStrength(-2)).toBe(0);
  });

  it("the fused readback route and the public composer run smaa last", () => {
    const src = staircase();
    const fused = fusedLdrPostprocessPixels(new Uint8Array(src), 8, 8, [{ name: "smaa", options: {} }]);
    expect(fused).toEqual(smaaPixels(src, 8, 8).pixels);
    const device = new MockRenderDevice();
    const composer = new PostProcessComposer({ device, width: 8, height: 8 });
    expect(composer).toBeDefined();
    device.dispose();
  });
});

describe("shader validity", () => {
  it("every touched GLSL program compiles", () => {
    const vertex = `#version 300 es
out vec2 v_uv;
void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); v_uv = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }
`;
    for (const [label, fragment] of [["smaa-edges", SMAA_EDGES_GLSL], ["smaa-weights", SMAA_WEIGHTS_GLSL], ["smaa-blend", SMAA_BLEND_GLSL],
      ["fxaa-185", FXAA_185_FRAGMENT_GLSL], ["fxaa-185-nodither", FXAA_185_FRAGMENT_GLSL.replace("#version 300 es", "#version 300 es\n#define AURA_FXAA_NO_DITHER")],
      ["finalize-fxaa-fused", FINALIZE_FXAA_FUSED_GLSL]] as const) {
      validateGlsl(fragment, label, vertex);
    }
    expect(SMAA_BLEND_GLSL).toContain("uniform float u_aaIntensity");
    expect(FXAA_185_FRAGMENT_GLSL).toContain("#define AURA_FXAA_STRENGTH u_aaIntensity");
  });

  it("every touched WGSL module validates", () => {
    const vs = `struct VsOut { @builtin(position) position: vec4<f32>, @location(0) uv: vec2<f32> };
@vertex fn vs_main(@builtin(vertex_index) i: u32) -> VsOut { var o: VsOut; let p = vec2<f32>(f32((i << 1u) & 2u), f32(i & 2u)); o.position = vec4<f32>(p * 2.0 - 1.0, 0.0, 1.0); o.uv = p; return o; }
`;
    for (const [label, code] of [["smaa-blend", SMAA_BLEND_WGSL], ["webgpu-smaa-blend", WEBGPU_SMAA_BLEND_FRAGMENT], ["fxaa-185", FXAA_185_FRAGMENT_WGSL],
      ["fxaa-native", FXAA_NATIVE_INTERMEDIATE_WGSL], ["finalize-fxaa-fused", FINALIZE_FXAA_FUSED_WGSL]] as const) {
      validateWgsl(vs + code, label);
    }
  });
});

/** Native-shaped WebGL2 context recording program sources, float uniforms and draws (no pixels). */
function webgl2Fixture() {
  const constants = new Map<string, number>();
  const value = (name: string): number => {
    if (!constants.has(name)) constants.set(name, constants.size + 1);
    return constants.get(name)!;
  };
  const state = { currentProgram: null as unknown, framebuffer: null as unknown,
    shaders: new Map<unknown, string>(), programs: new Map<unknown, string[]>(),
    draws: [] as { program: string[]; framebuffer: unknown; floats: Map<string, number> }[], floats: new Map<unknown, Map<string, number>>() };
  let nextId = 0;
  const gl = new Proxy({ drawingBufferColorSpace: "srgb" } as Record<string, unknown>, {
    get(target, property) {
      const name = String(property);
      if (name === "drawingBufferColorSpace") return "srgb";
      if (name === "drawingBufferWidth" || name === "drawingBufferHeight") return 8;
      if (name === "getContextAttributes") return () => ({ alpha: false, premultipliedAlpha: false });
      if (name === "NO_ERROR") return 0;
      if (name === "getError") return () => 0;
      if (name === "getParameter") return (parameter: number) => {
        if (parameter === value("CURRENT_PROGRAM")) return state.currentProgram;
        if (parameter === value("FRAMEBUFFER_BINDING") || parameter === value("DRAW_FRAMEBUFFER_BINDING") || parameter === value("READ_FRAMEBUFFER_BINDING")) return state.framebuffer;
        if (parameter === value("READ_BUFFER") || parameter === value("DRAW_BUFFER0")) return value("COLOR_ATTACHMENT0");
        return 8;
      };
      if (name === "shaderSource") return (shader: unknown, source: string) => { state.shaders.set(shader, source); };
      if (name === "attachShader") return (program: unknown, shader: unknown) => {
        state.programs.set(program, [...(state.programs.get(program) ?? []), state.shaders.get(shader) ?? ""]);
      };
      if (name === "useProgram") return (program: unknown) => { state.currentProgram = program; };
      if (name === "bindFramebuffer") return (_t: number, fb: unknown) => { state.framebuffer = fb; };
      if (name === "checkFramebufferStatus") return () => value("FRAMEBUFFER_COMPLETE");
      if (name === "getExtension") return (ext: string) => ext === "EXT_color_buffer_float" ? {} : null;
      if (name === "getShaderParameter") return () => true;
      if (name === "getProgramParameter") return (_p: unknown, parameter: number) => parameter === value("LINK_STATUS") ? true : 0;
      if (name === "getUniformBlockIndex") return () => value("INVALID_INDEX");
      if (name === "getUniformLocation") return (_p: unknown, uniform: string) => uniform;
      if (name === "uniform1f" || name === "uniform1i") return (uniform: string, scalar: number) => {
        const m = state.floats.get(state.currentProgram) ?? new Map<string, number>();
        m.set(uniform, scalar);
        state.floats.set(state.currentProgram, m);
      };
      if (name === "drawArrays") return () => {
        state.draws.push({ program: state.programs.get(state.currentProgram) ?? [], framebuffer: state.framebuffer,
          floats: new Map(state.floats.get(state.currentProgram) ?? []) });
      };
      if (name === "fenceSync") return () => null;
      if (name === "isContextLost") return () => false;
      if (/^[A-Z0-9_]+$/.test(name)) return value(name);
      if (name.startsWith("create")) return () => ({ id: ++nextId });
      return Reflect.get(target, property) ?? (() => undefined);
    }
  }) as unknown as WebGL2RenderingContext;
  const canvas = { getContext: () => gl, addEventListener() {}, removeEventListener() {} } as unknown as HTMLCanvasElement;
  const device = WebGL2Device.create({ canvas });
  return { device, state };
}

describe("WebGL2 legacy present", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("runs edges → weights → blend after the LDR stage and writes the blend to the output", async () => {
    const f = webgl2Fixture();
    try {
      const source = f.device.createRenderTarget({ width: 8, height: 8, format: "rgba8", depth: false });
      const present = () => {
        f.device.beginFrame(8, 8);
        f.device.presentLdrPostprocess!(source, { passes: [
          { name: "tone-mapping", options: { operator: "aces", outputColorSpace: "srgb" } },
          { name: "smaa", options: { edgeMode: "luma", intensity: 0.6 } }
        ] });
        f.device.endFrame();
      };
      // The SMAA programs load lazily (off the flag-off critical path); until then the frame is reported pending.
      present();
      await legacySmaaSettled();
      f.state.draws.length = 0;
      present();
      const isOf = (needle: string) => (d: (typeof f.state.draws)[number]) => d.program.some((s) => s.includes(needle));
      const stages = f.state.draws.map((d) =>
        isOf("SMAAColorEdgeDetectionPS")(d) ? "edges" : isOf("SMAABlendingWeightCalculationPS")(d) ? "weights" : isOf("SMAANeighborhoodBlendingPS")(d) ? "blend" : "ldr");
      expect(stages).toEqual(["ldr", "edges", "weights", "blend"]);
      const edges = f.state.draws[1]!, blend = f.state.draws[3]!;
      expect(edges.floats.get("u_edgeMode")).toBe(1);
      expect(blend.floats.get("u_aaIntensity")).toBeCloseTo(0.6, 6);
      expect(blend.framebuffer).toBeNull(); // canvas output
      expect(f.state.draws[0]!.framebuffer).not.toBeNull(); // LDR stage into the ping-pong slot
      // Regression: without smaa the present is a single fused draw to the canvas.
      f.state.draws.length = 0;
      f.device.beginFrame(8, 8);
      f.device.presentLdrPostprocess!(source, { passes: [{ name: "tone-mapping", options: { operator: "aces", outputColorSpace: "srgb" } }] });
      f.device.endFrame();
      expect(f.state.draws).toHaveLength(1);
      expect(f.state.draws[0]!.framebuffer).toBeNull();
    } finally { f.device.dispose(); }
  });
});

describe("WebGPU native present", () => {
  it("runs executeWebGPUSmaa for a legacy smaa pass with its edge mode and intensity", async () => {
    const f = await recordingWebGpu();
    try {
      const source = f.device.createRenderTarget({ width: 8, height: 8, format: "rgba8", depth: false });
      const outputTarget = f.device.createRenderTarget({ width: 8, height: 8, format: "rgba8", depth: false });
      const spy = vi.spyOn(f.device, "executeWebGPUSmaa");
      const fxaa = vi.spyOn(f.device, "executeWebGPUFxaa");
      f.device.beginFrame(8, 8);
      f.device.presentLdrPostprocess(source, { passes: [{ name: "smaa", options: { edgeMode: "alpha", intensity: 0.3 } }], outputTarget });
      f.device.endFrame();
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0]!.slice(1)).toEqual(["alpha", 0.3]);
      const labels = f.submissions.map((s) => s.pipeline?.descriptor.label ?? "").filter(Boolean);
      expect(labels.some((l) => l.includes("smaa-blend"))).toBe(true);
      f.device.beginFrame(8, 8);
      f.device.presentLdrPostprocess(source, { passes: [{ name: "fxaa", options: { intensity: 0.5 } }], outputTarget });
      f.device.endFrame();
      expect(fxaa.mock.calls[0]![1]).toBe(0.5);
    } finally { f.device.dispose(); }
  });
});
