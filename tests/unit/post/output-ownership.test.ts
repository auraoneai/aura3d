import { afterEach, expect, it } from "vitest";
import { postPassLibrary as pass, postChainBuilders } from "../../../packages/engine/src/agent-api/nodes/effects.passes";
import { collectPostSection, createRootPostPipeline, Prd03PostSurface, preloadPostLut, recordSubmittedPostprocess, resetPostLuts } from "../../../packages/engine/src/agent-api/postBridge";
import { shadowsRayTraced, shadowsVsm } from "../../../packages/engine/src/agent-api/packs/virtualShadows";
import type { PostPipelineOptions } from "../../../packages/rendering/src/contracts/post";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts/quality";
import { resolveOutputPasses } from "../../../packages/rendering/src/renderer/resolveOutputPasses";
import { translatePostFragmentToWgsl } from "../../../packages/rendering/src/post/PostGlslToWgsl";

const surface = () => new Prd03PostSurface({ on: () => true } as never);
const preset = () => createRootPostPipeline({ nodes: [] } as never, undefined, { preset: "neon-night" }, QUALITY_TIERS.high).options;
const resolve = (pipeline: PostPipelineOptions) => resolveOutputPasses({ pipeline, v2: true, toneMapping: { operator: "aces", exposure: 3 } });
const identity = () => pass.toneMap({ name: "custom", glsl: "vec3 toneMap(vec3 c) { return c; }" });
afterEach(resetPostLuts);

it("places authored exposure before one custom operator and leaves only the linear transfer pass", () => {
  const post = surface();
  try {
    const pipeline = { ...preset(), exposure: 3 };
    const chain = post.addChain(postChainBuilders.chain({ name: "output", passes: [identity()] }));
    const result = resolve(pipeline);
    expect(result.toneMapping).toMatchObject({ operator: "linear", exposure: 1 });
    const resolved = result.pipeline as PostPipelineOptions;
    expect(resolved).toMatchObject({ toneMapping: "linear", exposure: 1 });
    const tone = resolved.customPasses!.find(p => p.id.endsWith("output.custom"))!;
    expect(tone.uniforms!({} as never)).toMatchObject({ a3dToneExposure: 3 });
    expect(tone.fragment.glsl).toContain("toneMap(a3dColor.rgb * a3dToneExposure)");
    expect(translatePostFragmentToWgsl(tone.fragment.glsl).uniforms.map(u => u.name)).toContain("a3dToneExposure");
    const release = post.addPostPass({ ...identity(), name: "second" });
    expect(() => resolve(pipeline)).toThrow(/one scene-linear/);
    release();
    chain.setEnabled("custom", false);
    expect(resolve(pipeline).pipeline).toBe(pipeline);
    expect(() => post.addPostPass({ ...identity(), insertAt: "after-tonemap" })).toThrow(/scene-linear/);
  } finally { post.dispose(); }
});

it("yields only preset grain to live, noisy film passes including renamed and frozen ones", () => {
  const post = surface();
  try {
    const pipeline = preset();
    const film = pass.film({ name: "print", animate: false, scanlineCount: 72 });
    expect(film.uniforms).toMatchObject({ u_scanlineCount: 72, u_animate: 0 });
    expect(film.fragment.glsl).toContain("v_uv.y * u_scanlineCount * 6.2831853");
    expect(film.fragment.glsl).toContain("fract(u_time * u_animate)");
    expect(pass.film().uniforms?.u_animate).toBe(1);
    const release = post.addPostPass(film);
    expect((resolve(pipeline).pipeline as PostPipelineOptions).filmGrain).toBeUndefined();
    expect(resolve({ ...pipeline, presetFilmGrain: false }).pipeline).toMatchObject({ filmGrain: { intensity: 0.03 } });
    post.setPassUniform("print", "u_noise", 0);
    expect(resolve(pipeline).pipeline).toBe(pipeline);
    post.setPassUniform("print", "u_noise", 0.25);
    expect((resolve(pipeline).pipeline as PostPipelineOptions).filmGrain).toBeUndefined();
    release();
    expect(resolve(pipeline).pipeline).toBe(pipeline);
  } finally { post.dispose(); }
});

it("binds vibrance after saturation in the shared colour correction shader", () => {
  const correction = pass.colorCorrection({ vibrance: 0.8 });
  expect(correction.uniforms?.u_vibrance).toBe(0.8);
  expect(correction.fragment.glsl).toMatch(/mix\(grey, c, u_saturation\)[\s\S]*\(c - grey\) \* \(u_vibrance \* weight \* weight\)/);
  expect(translatePostFragmentToWgsl(correction.fragment.glsl).uniforms.map(u => u.name)).toContain("u_vibrance");
  expect(pass.colorCorrection().uniforms?.u_vibrance).toBe(0);
  expect(() => pass.colorCorrection({ vibrance: 2 })).toThrow();
});

it("keeps intensity in the display LUT only and reports identity on malformed input", () => {
  const grade = (lutIntensity: number) => {
    const node = { kind: "effect", effect: "color-grade", lut: "/probe.cube", lutIntensity };
    const result = createRootPostPipeline({ nodes: [node] } as never, undefined, undefined, QUALITY_TIERS.high);
    const canvas = {} as HTMLCanvasElement;
    recordSubmittedPostprocess({ pipeline: result.options, v2: true }, {
      canvas, renderWidth: 8, renderHeight: 8, temporalRequested: false,
      authored: { v2: true, fieldDiagnostics: result.diagnostics } as never
    });
    const report = collectPostSection({ canvas } as never);
    expect(result.options.grade).not.toHaveProperty("lutIntensity");
    return { ...result, report };
  };
  for (const permute of [false, true]) {
    const rows = ["LUT_3D_SIZE 17"];
    for (let b = 0; b <= 16; ++b) for (let g = 0; g <= 16; ++g) for (let r = 0; r <= 16; ++r) {
      rows.push((permute ? [b, r, g] : [r, g, b]).map(c => c / 16).join(" "));
    }
    preloadPostLut("/probe.cube", rows.join("\n"));
    for (const intensity of [0, 0.5, 1]) {
      const { options, report } = grade(intensity);
      expect(report.lut).toEqual({ status: "ready", colorDomain: "display-srgb", intensity });
      const lut = options.lut as { data: { data: Float32Array }; intensity: number };
      let worst = 0;
      for (let i = 0; i < 17 ** 3; ++i) {
        const rgb = [i % 17, Math.floor(i / 17) % 17, Math.floor(i / 289)].map(c => c / 16);
        rgb.forEach((channel, c) => {
          const expected = permute ? rgb[(c + 2) % 3]! : channel;
          worst = Math.max(worst, Math.abs((lut.data.data[4 * i + c]! - channel) * lut.intensity - (expected - channel) * intensity));
        });
      }
      expect(worst).toBeLessThanOrEqual(2 / 255);
    }
  }
  preloadPostLut("/probe.cube", "LUT_3D_SIZE 17\n0 0 0");
  const failed = grade(1);
  expect(failed.report.lut).toEqual({ status: "failed", colorDomain: "display-srgb", intensity: 0 });
  expect(failed.diagnostics.map(d => d.code)).toEqual(["POST_LUT_UNAVAILABLE"]);
  expect(failed.options.lut).not.toHaveProperty("data");
});

it("still mounts the 6.4.2 postPass of shadows.vsm and shadows.rayTraced, as a disabled pass", () => {
  const post = surface();
  try {
    for (const builder of [shadowsVsm({ intensity: 0.26 }), shadowsRayTraced()]) {
      const release = post.addPostPass(builder.postPass);
      expect(builder.postPass.enabled).toBe(false);
      expect(() => release()).not.toThrow();
    }
  } finally { post.dispose(); }
});
