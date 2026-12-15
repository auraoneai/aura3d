// invariant: All independently emitted vignette variants must use the same centre-safe exponent to prevent backend-dependent darkening.
import { describe, expect, it } from "vitest";
import { SSR_COMPOSITE_GLSL, SSR_TRACE_GLSL } from "../../../packages/rendering/src/post/shaders/ssr.glsl";
import { SSR_COMPOSITE_WGSL, SSR_TRACE_WGSL, SSR_GUIDED_TRACE_WGSL } from "../../../packages/rendering/src/post/shaders/ssr.wgsl";
import { GTAO_GLSL } from "../../../packages/rendering/src/post/shaders/gtao.glsl";
import { GTAO_WGSL } from "../../../packages/rendering/src/post/shaders/gtao.wgsl";
import { runV2HdrStages } from "../../../packages/rendering/src/post/v2Stages";
import { mapBloomOptionsV2 } from "../../../packages/engine/src/agent-api/postBridge";
import { effects } from "../../../packages/engine/src/agent-api/index";
import { CAMERA, fakeHost, fakeTarget, recordingGl } from "../gu47/ec/recordingGl";
import type { AuraEffectNode } from "../../../packages/engine/src/agent-api/index";

/** The GTAO visibility curve both shaders implement (6.0 engine gap 5). */
function visibility(intensity: number, occlusion: number): number {
  const k = Math.min(3, Math.max(0, intensity));
  const occ = Math.min(1, Math.max(0, occlusion));
  return k <= 1 ? 1 - k * occ : Math.pow(1 - occ, k);
}

describe("6.0 engine gaps: SSR on flat floors (gap 3) and per-pixel roughness (gap 2)", () => {
  it("both traces offset the march per pixel and mark non-receivers for the composite filter", () => {
    expect(SSR_TRACE_GLSL).toContain("float jitter = fract(52.9829189");
    expect(SSR_TRACE_GLSL).toContain("stepLength * max(0.12, float(i) - jitter)");
    for (const trace of [SSR_TRACE_WGSL, SSR_GUIDED_TRACE_WGSL]) {
      expect(trace).toContain("let jitter = fract(52.9829189");
      expect(trace).toContain("return NOT_RECEIVER;");
    }
    // Sky, depth cliffs, matte (roughness gate) and unguided pixels are non-receivers; a missed ray is vec4(0).
    expect(SSR_TRACE_GLSL.match(/o_color = AURA_SSR_NOT_RECEIVER; return;/g)?.length).toBeGreaterThanOrEqual(5);
    const miss = SSR_TRACE_GLSL.split("if (hitUv.x < 0.0) {")[1]?.split("return;")[0];
    expect(miss).toContain("#ifdef AURA_SSR_ENV");
    expect(miss).toContain("o_color = vec4(envMiss(axis, roughness, pixel) * fresnel, roughnessGate);");
    expect(miss).toMatch(/#else\s+o_color = vec4\(0\.0\);\s+#endif/);
    expect(SSR_TRACE_WGSL).toContain("if (hitUv.x < 0.0) { return vec4<f32>(0.0); }");
  });

  it("the guided trace gates each pixel on its own roughness (full at 0.35, none at 0.5)", () => {
    expect(SSR_GUIDED_TRACE_WGSL).toContain("let roughness = clamp(specular.a, 0.0, 1.0);");
    expect(SSR_GUIDED_TRACE_WGSL).toContain("(1.0 - smoothstep(0.35, 0.5, roughness))");
    expect(SSR_TRACE_GLSL).toContain("roughness = clamp(specular.a, 0.0, 1.0);");
    expect(SSR_TRACE_GLSL).toContain("float roughnessGate = 1.0 - smoothstep(0.35, 0.5, roughness);");
  });

  it("both composites filter the half-res trace with a 3x3 tent over receivers and keep non-receivers unchanged", () => {
    expect(SSR_COMPOSITE_GLSL).toContain("if (texelFetch(u_reflection, c, 0).r < 0.0) { o_color = src; return; }");
    expect(SSR_COMPOSITE_GLSL).toContain("step(0.0, t.r)");
    expect(SSR_COMPOSITE_WGSL).toContain("if (textureLoad(u_reflection, c, 0).r < 0.0) { return src; }");
    expect(SSR_COMPOSITE_WGSL).toContain("step(0.0, t.r)");
    // The masked mirror path stays a sharp full-resolution read.
    expect(SSR_COMPOSITE_WGSL).toContain("let reflection = textureLoad(u_reflection, pixel, 0);");
  });

  it("WebGL2 GTAO reads 32-bit linear depth (fp16 depth steps self-occluded on flat floors)", () => {
    const rec = recordingGl();
    const host = fakeHost(rec.gl);
    const formats: string[] = [];
    const device = (host as unknown as { device: { createRenderTarget: (d: { format?: string }) => unknown } }).device;
    const create = device.createRenderTarget;
    device.createRenderTarget = (d) => { formats.push(String(d.format)); return create(d); };
    runV2HdrStages(host, fakeTarget(), { antiAliasing: "off", ao: { radius: 0.5, intensity: 1, halfRes: true }, toneMapping: "aces" } as never, CAMERA);
    expect(rec.draws.some((d) => d.fragment.includes("u_linearDepthHalf"))).toBe(true);
    // Only 32-bit depth targets (linear depth and the half-res min/max) besides the 8-bit AO and the 16f HDR copies.
    expect(formats).toContain("rgba32f");
  });
});

describe("6.0 engine gaps: AO intensity above 1 (gap 5)", () => {
  it("both GTAO shaders apply intensity <= 1 linearly and 1..3 as an exponent on visibility", () => {
    expect(GTAO_GLSL).toContain("float visibility = k <= 1.0 ? 1.0 - k * occluded : pow(1.0 - occluded, k);");
    expect(GTAO_GLSL).toContain("const float AURA_GTAO_MAX_INTENSITY = 3.0;");
    expect(GTAO_GLSL).not.toContain("clamp(u_intensity, 0.0, 1.0)");
    expect(GTAO_WGSL).toContain("select(pow(1.0 - occluded, k), 1.0 - k * occluded, k <= 1.0)");
    expect(GTAO_WGSL).not.toContain("clamp(u_params.intensity, 0.0, 1.0)");
  });

  it("1.0 keeps the 5.x look; higher values deepen contact far more than open ground", () => {
    for (const occ of [0, 0.1, 0.5, 0.9]) expect(visibility(1, occ)).toBeCloseTo(1 - occ, 9);
    // 5.x: any intensity above 1 rendered as 1.
    const contact = 0.5, open = 0.05;
    expect(visibility(1.7, contact)).toBeLessThan(visibility(1, contact) - 0.1);
    expect(visibility(1, open) - visibility(1.7, open)).toBeLessThan(0.04);
    expect(visibility(3, contact)).toBeCloseTo(0.125, 9);
    expect(visibility(5, contact)).toBeCloseTo(visibility(3, contact), 9);
  });
});

describe("6.0 engine gaps: bloom intensity is the authored value (gap 6)", () => {
  it("effects.bloom keeps the authored intensity instead of capping it at maxIntensity 0.92", () => {
    const node = effects.bloom({ intensity: 1.6 }).toJSON() as AuraEffectNode;
    expect(node.intensity).toBe(1.6);
    expect(node.postIntensity).toBeUndefined();
    expect(mapBloomOptionsV2(node, 5).options.intensity).toBe(1.6);
    expect(mapBloomOptionsV2(node, 5).diagnostics.some((d) => d.code === "BLOOM_INTENSITY_CLAMPED")).toBe(false);
  });

  it("clamps to [0, 4] and reports BLOOM_INTENSITY_CLAMPED", () => {
    const node = effects.bloom({ intensity: 6 }).toJSON() as AuraEffectNode;
    expect(node.intensity).toBe(4);
    expect(node.postIntensity).toBe(6);
    const mapped = mapBloomOptionsV2(node, 5);
    expect(mapped.options.intensity).toBe(4);
    expect(mapped.diagnostics.find((d) => d.code === "BLOOM_INTENSITY_CLAMPED")?.message).toMatch(/bloom intensity 6 is outside \[0, 4\]; rendered at 4/);
  });

  it("a pre-6.0 node carrying the capped value and postIntensity still renders the authored value", () => {
    const legacy = { kind: "effect", effect: "bloom", intensity: 0.92, postIntensity: 1.4, postAuthored: ["intensity"] } as unknown as AuraEffectNode;
    expect(mapBloomOptionsV2(legacy, 5).options.intensity).toBe(1.4);
  });
});

describe("6.0 engine gaps: the default vignette darkens the corners only (gap 12)", () => {
  it("smoothness 2: ~3% half way to the side edge, under 20% in the 16:9 corners", async () => {
    const { DEFAULT_VIGNETTE_NODE } = await import("../../../packages/engine/src/agent-api/app/visualDefaults");
    const node = DEFAULT_VIGNETTE_NODE as unknown as { intensity: number; smoothness: number };
    expect(node.smoothness).toBe(2);
    // displayGrade: disp *= 1 - (|p| * intensity) ^ (1.5 + smoothness / 4), p.x aspect-corrected.
    const darken = (x: number, y: number, s = node.smoothness) => Math.pow(Math.min(1, Math.hypot(x * 16 / 9, y) * node.intensity), 1.5 + 0.25 * s);
    expect(darken(0.5, 0)).toBeLessThan(0.04);
    expect(darken(1, 1)).toBeLessThan(0.2);
    expect(darken(1, 1)).toBeGreaterThan(0.1);
    // Any smoothness keeps the centre untouched (the old `^ smoothness` darkened ~35% half way at 0.6).
    for (const s of [0, 0.3, 0.6, 1]) expect(darken(0.25, 0, s)).toBeLessThan(0.08);
  });

  it("every vignette stage uses the same centre-safe exponent", async () => {
    const sources = await Promise.all([
      "post/shaders/displayGrade.glsl.ts", "post/shaders/displayGrade.wgsl.ts", "post/shaders/finalize.glsl.ts", "post/shaders/finalize.wgsl.ts",
      "webgl2/LdrPostprocessShader.ts", "output/ToneMappingOperators.glsl.ts", "output/ToneMappingOperators.wgsl.ts", "webgpu/NativeDofDisplayStages.ts"
    ].map(async (file) => (await import("node:fs")).readFileSync(new URL(`../../../packages/rendering/src/${file}`, import.meta.url), "utf8")));
    for (const source of sources) {
      expect(source).toMatch(/pow\(clamp\(len, 0\.0, 1\.0\), 1\.5 \+ 0\.25 \* max\(/);
      expect(source).not.toMatch(/pow\(clamp\(len, 0\.0, 1\.0\), (u_vignetteSmoothness|u_params\.vignette_smoothness|u_vignette\.y|aura\.u_vignette\.y|v\.y)\)/);
    }
  });
});

describe("6.0 engine gaps: a bloom luminance cap at or under the threshold no longer starves bloom (gap 6)", () => {
  it("effects.cinematicBloom has no default 0.92 cap: the v2 clamp stays the firefly default", async () => {
    const node = effects.cinematicBloom().toJSON() as AuraEffectNode;
    const mapped = mapBloomOptionsV2(node, 5);
    expect(mapped.options.clampLuminance).toBe(64);
    expect(mapped.diagnostics.some((d) => d.code === "BLOOM_CLAMP_BELOW_THRESHOLD")).toBe(false);
  });

  it("an authored cap at or under the threshold falls back to the default clamp with BLOOM_CLAMP_BELOW_THRESHOLD", () => {
    for (const field of ["maxIntensity", "clampLuminance"] as const) {
      const node = effects.bloom({ threshold: 1, [field]: 0.92 }).toJSON() as AuraEffectNode;
      const mapped = mapBloomOptionsV2(node, 5);
      expect(mapped.options.clampLuminance, field).toBe(64);
      expect(mapped.diagnostics.find((d) => d.code === "BLOOM_CLAMP_BELOW_THRESHOLD")?.field, field).toBe(field);
    }
    // A cap above the threshold is honoured.
    expect(mapBloomOptionsV2(effects.bloom({ threshold: 0.8, clampLuminance: 6 }).toJSON() as AuraEffectNode, 5).options.clampLuminance).toBe(6);
  });
});
