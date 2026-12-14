import { describe, it, expect } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "../../../packages/rendering/src/lanes/prd01";
import { generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import { SSR_GUIDES, clearSsrGuides, registerSsrTarget, hasSsrGuides, submitSsrDraw } from "../../../packages/rendering/src/post/SsrMaterialGuides";
import { SSR_GUIDED_TRACE_MSAA_WGSL, SSR_GUIDED_TRACE_WGSL } from "../../../packages/rendering/src/post/shaders/ssr.wgsl";
import { runV2HdrStages } from "../../../packages/rendering/src/post/v2Stages";
import { CAMERA, fakeHost, fakeTarget, recordingGl } from "../gu47/ec/recordingGl";
import type { RenderDevice } from "../../../packages/rendering/src/RenderDevice";

function program(target: "wgsl" | "glsl300es", guided: boolean) {
  return generateProgramImpl(normalizeProgramFeatures({
    target, lighting: "lit", alphaMode: "mask",
    maps: { metallicRoughness: { uvSet: 0, transform: false }, normal: { uvSet: 0, transform: false } },
    features: guided ? { [SSR_GUIDES]: true } : {}
  }), { flags: { values: {}, on: () => true } });
}

describe("forward SSR material guides", () => {
  it("emits matching mapped material attachments only in the requested variants", () => {
    const gl = program("glsl300es", true).fragment;
    const gpu = program("wgsl", true).fragment;
    expect(gl).toContain("layout(location = 1) out vec4 a3dSsrNormalDepth");
    expect(gl).toContain("material.specularColorBlended");
    expect(gl).toContain("material.roughness");
    expect(gpu).toContain("@location(2) specular: vec4f");
    expect(gpu).toContain("let ssrF0 = mix(ssrDielectric");
    expect(gpu).toContain("frame.view * vec4f(n, 0.0)");
    expect(program("glsl300es", false).fragment).not.toContain("a3dSsrNormalDepth");
    expect(program("wgsl", false).fragment).not.toContain("GeneratedSsrOutput");
    for (const shader of [SSR_GUIDED_TRACE_WGSL, SSR_GUIDED_TRACE_MSAA_WGSL]) {
      expect(shader).toContain("textureLoad(u_ssrNormalDepth, vec2i(pixel), 0)");
      expect(shader).toContain("let roughness = clamp(specular.a");
      expect(shader).toContain("let f0 = specular.rgb");
      expect(shader).toContain("abs(surface.w - z)");
    }
    expect(SSR_GUIDED_TRACE_MSAA_WGSL).toContain("texture_depth_multisampled_2d");
  });

  it.runIf(spawnSync("glslangValidator", ["--version"]).status === 0)("compiles a masked, mapped GLSL producer", () => {
    const dir = mkdtempSync(join(tmpdir(), "ssr-guide-"));
    try {
      const path = join(dir, "material.frag");
      writeFileSync(path, program("glsl300es", true).fragment);
      execFileSync("glslangValidator", [path], { stdio: "inherit" });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("does not use another target or a prior frame's guides when a draw fails", () => {
    const scene = fakeTarget();
    const normal = fakeTarget().colorTexture, specular = fakeTarget().colorTexture;
    Object.assign(scene, { colorTextures: [scene.colorTexture, normal, specular] });
    registerSsrTarget(scene);
    const clears: number[] = [];
    const device = { getRenderTarget: () => scene, clearRenderTarget: (_: unknown, i: number) => clears.push(i) } as unknown as RenderDevice;
    submitSsrDraw(device, () => undefined);
    expect(hasSsrGuides(scene)).toBe(true);
    expect(hasSsrGuides(fakeTarget())).toBe(false);
    const rec = recordingGl();
    const host = fakeHost(rec.gl);
    Object.assign(host, { textureRegistry: { textures: new Map([[normal, {}], [specular, {}]]) } });
    runV2HdrStages(host, scene, { antiAliasing: "off", ssr: { intensity: 1 }, toneMapping: "aces" } as never, CAMERA);
    const trace = rec.draws.find(d => d.fragment.includes("#define AURA_SSR_MATERIAL 1"));
    expect(trace?.uniforms.u_ssrNormalDepth).toEqual([3]);
    expect(trace?.uniforms.u_ssrSpecular).toEqual([4]);
    clearSsrGuides(device, scene);
    expect(clears).toEqual([1, 2]);
    expect(() => submitSsrDraw(device, () => { throw new Error("lost"); })).toThrow("lost");
    expect(hasSsrGuides(scene)).toBe(false);
  });
});
