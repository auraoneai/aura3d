// Rows 20, 22, 36: every renderer post pass has a native WebGPU stage, so S2 AO, SSGI and scene DoF never skip;
// DoF serves every draw kind and 4x targets; targeted outlines run on WebGPU with single-sample or 4x scene depth.
// Host-side checks plus naga validation of every new WGSL variant when naga is installed; no GPU execution.
import { describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockRenderDevice, type LdrPostprocessPresentationOptions, type RenderDevice, type RenderTarget } from "../../../packages/rendering/src/RenderDevice";
import type { RendererPostProcessOptions } from "../../../packages/rendering/src/Renderer";
import { RendererPostprocessPipeline, webgpuNativeDofGap } from "../../../packages/rendering/src/renderer/PostprocessExecution";
import type { RendererHost } from "../../../packages/rendering/src/renderer/RendererHost";
import {
  WEBGPU_LEGACY_CA_FRAGMENT, WEBGPU_LEGACY_FILM_GRAIN_FRAGMENT, packWebGPULegacyCaUniforms, packWebGPULegacyContactShadowUniforms,
  packWebGPULegacyDofUniforms, packWebGPULegacyFilmGrainUniforms, webgpuLegacyContactShadowFragment, webgpuLegacyDofFragment
} from "../../../packages/rendering/src/webgpu/WebGPULegacyPostStages";
import { webgpuSsaoFragment } from "../../../packages/rendering/src/webgpu/WebGPUAmbientOcclusion";
import { OUTLINE_TARGET_WEBGPU_MS_SHADER, OUTLINE_TARGET_WEBGPU_SHADER, OutlineTargetPass } from "../../../packages/rendering/src/renderer/OutlineTargets";
import { DOF_TRANSPARENT_COVERAGE, dofTransparentDepthItems } from "../../../packages/rendering/src/renderer/DofTransparentDepth";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";
import { postDiagnostics } from "../../../packages/rendering/src/renderer/PostDiagnosticsScope";
import { CALLER_DEPTH_UPLOAD_SHADER, callerDepthUploadFor, isCallerDepthTarget } from "../../../packages/rendering/src/renderer/CallerDepthUpload";

const VERTEX = `struct VsOut { @builtin(position) position: vec4<f32>, };
@vertex fn vs_post(@builtin(vertex_index) i: u32) -> VsOut {
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  var o: VsOut; o.position = vec4<f32>(p[i], 0.0, 1.0); return o;
}
`;

function hasNaga(): boolean {
  try { execFileSync("naga", ["--version"], { stdio: "pipe" }); return true; } catch { return false; }
}

describe("row 20: native WGSL twins of the legacy passes", () => {
  const modules: Record<string, string> = {
    "legacy-dof": webgpuLegacyDofFragment(false),
    "legacy-dof-ms": webgpuLegacyDofFragment(true),
    "legacy-contact": webgpuLegacyContactShadowFragment(false),
    "legacy-contact-ms": webgpuLegacyContactShadowFragment(true),
    "legacy-ca": WEBGPU_LEGACY_CA_FRAGMENT,
    "legacy-grain": WEBGPU_LEGACY_FILM_GRAIN_FRAGMENT,
    "ssao-ms": webgpuSsaoFragment(true),
    "ssao": webgpuSsaoFragment(false)
  };

  it("declares the 4x depth binding only in the multisampled variants", () => {
    for (const [name, code] of Object.entries(modules)) {
      expect(code.includes("texture_depth_multisampled_2d"), name).toBe(name.endsWith("-ms"));
      expect(code).toMatch(/@fragment/);
    }
  });

  it.skipIf(!hasNaga())("every variant validates under naga", () => {
    const dir = mkdtempSync(join(tmpdir(), "post-chain-wgsl-"));
    for (const [name, code] of Object.entries(modules)) {
      const file = join(dir, `${name}.wgsl`);
      writeFileSync(file, VERTEX + code);
      expect(() => execFileSync("naga", [file], { encoding: "utf8", stdio: "pipe" }), name).not.toThrow();
    }
  });

  it("packs uniforms with the CPU kernels' defaults and ranges", () => {
    expect(Array.from(packWebGPULegacyDofUniforms({ focusDepth: 0.02, focusRange: 0.1, maxRadius: 4 }, true, { near: 0.5, far: 80 })))
      .toEqual([Math.fround(0.02), Math.fround(0.1), 4, 1, 0.5, 80, 0, 0]);
    expect(Array.from(packWebGPULegacyDofUniforms({}, false, undefined))).toEqual([0.5, Math.fround(0.12), 2, 0, Math.fround(0.1), 1000, 0, 0]);
    expect(() => packWebGPULegacyDofUniforms({ maxRadius: 9 }, false, undefined)).toThrow(/maxRadius/);
    expect(packWebGPULegacyCaUniforms({})[0]).toBeCloseTo(0.35);
    expect(() => packWebGPULegacyCaUniforms({ strength: 3 })).toThrow(/strength/);
    expect(Array.from(packWebGPULegacyFilmGrainUniforms({ intensity: 0.2, seed: 7, monochrome: false }))).toEqual([Math.fround(0.2), 7, 0, 0]);
    expect(() => packWebGPULegacyFilmGrainUniforms({ seed: 1.5 })).toThrow(/seed/);
    const contact = packWebGPULegacyContactShadowUniforms({ direction: [3, 4], radius: 6 }, false);
    expect(contact[0]).toBeCloseTo(0.6); expect(contact[1]).toBeCloseTo(0.8); expect(contact[2]).toBe(6);
    expect(() => packWebGPULegacyContactShadowUniforms({ direction: [0, 0] }, false)).toThrow(/direction/);
  });
});

function webgpuFixture(sampleCount = 1) {
  const device = new MockRenderDevice();
  Object.defineProperty(device, "kind", { value: "webgpu" });
  Object.defineProperty(device, "info", { value: { ...device.info, backend: "webgpu", capabilities: [...device.info.capabilities!, "hdr-render-targets"] } });
  const present = vi.fn((_source: RenderTarget, _options: LdrPostprocessPresentationOptions) => {});
  (device as RenderDevice).presentLdrPostprocess = present;
  (device as RenderDevice).getPresentationAlphaMode = () => "opaque";
  const post = new RendererPostprocessPipeline({ device, width: 4, height: 4 } as unknown as RendererHost);
  const target = device.createRenderTarget({ width: 4, height: 4, format: "rgba16f", depth: "texture", sampleCount: 1 });
  if (sampleCount === 4) Object.defineProperty(target, "sampleCount", { value: 4 });
  const projection = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1.2, -1, 0, 0, -2.2, 0]);
  const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const cameraFrame = { viewMatrix: identity, projectionMatrix: projection, viewProjectionMatrix: projection, previousViewProjectionMatrix: null,
    near: 1, far: 11, projection: "perspective" as const, position: [0, 0, 0] as const };
  const postFrameContext = { source: {}, items: [], scopeId: {}, viewId: "main", frameId: 3, timeSeconds: 1,
    sceneDepth: { texture: target.depthTexture ?? null, available: true, linearize: { near: 1, far: 11, orthographic: false } } };
  return { device, present, post, target, cameraFrame, postFrameContext, dispose: () => { target.dispose(); device.dispose(); } };
}

describe("row 20: AO, SSGI and scene DoF stay on the native chain next to every legacy pass", () => {
  const legacy = [
    { chromaticAberration: { strength: 0.4 } },
    { filmGrain: { intensity: 0.1 } },
    { contactShadow: { radius: 4 } },
    { depthOfField: { focusDepth: 0.2, focusRange: 0.1, maxRadius: 3 } }
  ];
  it.each(legacy)("presents natively with %o (no WEBGPU_*_NATIVE_CHAIN_UNAVAILABLE)", (extra) => {
    const f = webgpuFixture();
    try {
      const options: RendererPostProcessOptions = {
        v2: true, toneMapping: { operator: "aces" }, cameraFrame: f.cameraFrame, postFrameContext: f.postFrameContext,
        pipeline: { toneMapping: "aces", exposure: 1, ao: { intensity: 1 }, indirectLight: { intensity: 1 } }, ...extra
      } as RendererPostProcessOptions;
      f.post.executePostprocess(options, [f.target]);
      expect(f.present).toHaveBeenCalledOnce();
      const presented = f.present.mock.calls[0]![1];
      expect(presented.nativeAmbientOcclusion).toBeDefined();
      expect(presented.nativeIndirectLight).toBeDefined();
      const name = Object.keys(extra)[0] === "chromaticAberration" ? "chromatic-aberration" : Object.keys(extra)[0] === "filmGrain" ? "film-grain"
        : Object.keys(extra)[0] === "contactShadow" ? "contact-shadow" : "depth-of-field";
      expect(presented.passes.map(pass => pass.name)).toContain(name);
    } finally { f.dispose(); }
  });

  it("presents legacy depth passes from a 4x target (multisampled depth attachment)", () => {
    const f = webgpuFixture(4);
    try {
      Object.defineProperty(f.target, "depthTexture", { value: undefined });
      Object.defineProperty(f.target, "multisampledDepthTexture", { value: { disposed: false } });
      f.post.executePostprocess({ toneMapping: { operator: "aces" }, ssao: {}, contactShadow: {}, cameraFrame: f.cameraFrame, postFrameContext: f.postFrameContext } as RendererPostProcessOptions, [f.target]);
      expect(f.present).toHaveBeenCalledOnce();
      expect(f.present.mock.calls[0]![1].passes.map(pass => pass.name)).toEqual(["tone-mapping", "contact-shadow", "ssao"]);
    } finally { f.dispose(); }
  });

  it.each(["contactShadow", "ssao", "depthOfField", "volumetricLight"] as const)("runs %s with a caller depth array natively next to AO/SSGI (uploaded once, reused while unchanged)", (key) => {
    const f = webgpuFixture();
    try {
      const data = new Float32Array(16).map((_, i) => i / 16);
      const depth = { label: "caller", width: 4, height: 4, format: "depth24" as const, data };
      const options = { v2: true, toneMapping: { operator: "aces" }, cameraFrame: f.cameraFrame, postFrameContext: f.postFrameContext,
        // Native S2 AO supersedes the legacy ssao twin, so the ssao case carries SSGI instead.
        pipeline: { toneMapping: "aces", ...(key === "ssao" ? { indirectLight: { intensity: 1 } } : { ao: { intensity: 1 } }) }, [key]: key === "depthOfField" ? { depth, focusDepth: 0.3 } : { depth } } as unknown as RendererPostProcessOptions;
      f.device.beginFrame(4, 4);
      const uploader = callerDepthUploadFor(f.device);
      const name = { contactShadow: "contact-shadow", ssao: "ssao", depthOfField: "depth-of-field", volumetricLight: "volumetric-light" }[key];
      f.post.executePostprocess(options, [f.target]);
      expect(f.present).toHaveBeenCalledOnce();
      const presented = f.present.mock.calls[0]![1];
      expect(key === "ssao" ? presented.nativeIndirectLight : presented.nativeAmbientOcclusion).toBeDefined();
      const pass = presented.passes.find(candidate => candidate.name === name)!;
      expect(pass.options["depth"]).toBeUndefined();
      expect(isCallerDepthTarget(pass.options["depthSource"] as RenderTarget)).toBe(true);
      expect(pass.options["linearDepthInput"]).toBe(key === "depthOfField" ? true : undefined);
      expect(uploader.uploadsFor(name)).toBe(1);
      // A fresh binding object with the same contents re-uses the target without another upload.
      f.post.executePostprocess({ ...options, [key]: { ...(options as Record<string, object>)[key], depth: { ...depth, data: data.slice() } } } as RendererPostProcessOptions, [f.target]);
      expect(uploader.uploadsFor(name)).toBe(1);
      data[3] = 0.9;
      f.post.executePostprocess(options, [f.target]);
      expect(uploader.uploadsFor(name)).toBe(2);
      f.device.endFrame();
    } finally { callerDepthUploadFor(f.device).dispose(); f.dispose(); }
  });

  it("writes the caller array into a real depth attachment with flipped rows and the device convention", () => {
    const f = webgpuFixture();
    try {
      f.device.beginFrame(4, 4);
      const data = new Float32Array([0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 0, 0.25, 0.5, 0.75, 0.125, 0.375]);
      const target = callerDepthUploadFor(f.device).targetFor("ssao", { label: "c", width: 4, height: 4, format: "depth24" as const, data }, { width: 4, height: 4 });
      expect(target.depthTexture).toBeDefined();
      const draw = f.device.drawCommands.at(-1)!;
      expect(draw.label).toBe("a3d-caller-depth-upload");
      const binding = draw.uniforms!.get("u_callerDepth") as { texture: { format: string; data: Float32Array } };
      expect(binding.texture.format).toBe("r32f");
      expect(Array.from(binding.texture.data.subarray(0, 4))).toEqual(Array.from(data.subarray(12, 16)));
      expect(draw.uniforms!.get("u_reversed")).toBe(0);
      expect(() => callerDepthUploadFor(f.device).targetFor("ssao", { label: "c", width: 2, height: 2, format: "depth24" as const, data: new Float32Array(4) }, { width: 4, height: 4 }))
        .toThrowError(expect.objectContaining({ code: "INVALID_POSTPROCESS_OPTIONS" }));
      f.device.endFrame();
    } finally { callerDepthUploadFor(f.device).dispose(); f.dispose(); }
  });

  it.skipIf(!hasNaga())("the caller-depth upload WGSL validates under naga", () => {
    const dir = mkdtempSync(join(tmpdir(), "caller-depth-wgsl-"));
    const header = `struct Aura { u_reversed: f32 };
@group(0) @binding(0) var<uniform> aura: Aura;
@group(0) @binding(1) var u_callerDepthTexture: texture_2d<f32>;
`;
    const file = join(dir, "upload.wgsl");
    writeFileSync(file, header + CALLER_DEPTH_UPLOAD_SHADER.webgpu!.vertex.replace("/* @aura3d-bindings */", "") + CALLER_DEPTH_UPLOAD_SHADER.webgpu!.fragment.replace("/* @aura3d-bindings */", ""));
    expect(() => execFileSync("naga", [file], { encoding: "utf8", stdio: "pipe" })).not.toThrow();
  });

  it("leaves a frame without these passes on the exact previous pass list (regression)", () => {
    const f = webgpuFixture();
    try {
      f.post.executePostprocess({ toneMapping: { operator: "aces" }, bloom: { intensity: 0.4 }, fxaa: true } as RendererPostProcessOptions, [f.target]);
      expect(f.present.mock.calls[0]![1].passes.map(pass => pass.name)).toEqual(["bloom", "tone-mapping", "fxaa"]);
    } finally { f.dispose(); }
  });
});

describe("row 22: native DoF for every draw kind", () => {
  it("serves every valid post combination before mount (no WebGL2 fallback)", () => {
    const dof = { focusDistance: 4 };
    for (const extra of [{ taa: {} }, { antiAliasing: "taa" }, { antiAliasing: "msaa" }, { bloom: {} }, { nativeEffects: [{ kind: "afterimage" }] }]) {
      expect(webgpuNativeDofGap({ v2: true, pipeline: { dof, ...extra } } as RendererPostProcessOptions)).toBeUndefined();
    }
    expect(webgpuNativeDofGap({ v2: true, pipeline: { dof }, chromaticAberration: {}, filmGrain: {}, contactShadow: {}, ssao: {} } as RendererPostProcessOptions)).toBeUndefined();
  });

  it("puts dominant transparent surfaces into the lens depth and leaves faint ones out", () => {
    const geometry = Geometry.triangle();
    const glass = new UnlitMaterial({ color: [1, 1, 1, 0.8], renderState: { blend: true, depthWrite: false } });
    const haze = new UnlitMaterial({ color: [1, 1, 1, DOF_TRANSPARENT_COVERAGE - 0.1], renderState: { blend: true, depthWrite: false } });
    const solid = new UnlitMaterial({ color: [1, 1, 1, 1] });
    try {
      const items = [{ geometry, material: glass, label: "glass" }, { geometry, material: haze, label: "haze" }, { geometry, material: solid, label: "solid" }];
      expect(dofTransparentDepthItems(items).map(item => item.label)).toEqual(["glass"]);
    } finally { geometry.dispose(); glass.dispose(); haze.dispose(); solid.dispose(); }
  });
});

describe("row 36: targeted outlines on WebGPU", () => {
  it("binds a 4x scene depth through the multisampled ink program", () => {
    expect(OUTLINE_TARGET_WEBGPU_MS_SHADER.portableBindings?.find(b => b.name === "u_outlineScene")?.kind).toBe("depth2d-multisampled");
    expect(OUTLINE_TARGET_WEBGPU_SHADER.portableBindings?.find(b => b.name === "u_outlineScene")?.kind).toBe("depth2d");
    expect(OUTLINE_TARGET_WEBGPU_MS_SHADER.webgpu?.fragment).toContain("textureLoad(u_outlineSceneTexture, pixel, s)");
  });

  it.skipIf(!hasNaga())("both WebGPU ink programs validate under naga with their declared bindings", () => {
    const dir = mkdtempSync(join(tmpdir(), "outline-wgsl-"));
    for (const [name, shader, depthType] of [["single", OUTLINE_TARGET_WEBGPU_SHADER, "texture_depth_2d"], ["ms", OUTLINE_TARGET_WEBGPU_MS_SHADER, "texture_depth_multisampled_2d"]] as const) {
      const header = `struct Aura { u_outlineColor: vec4f, u_outlineHiddenColor: vec4f, u_outlineVisibleStyle: vec4f, u_outlineHiddenStyle: vec4f, u_outlineParams: vec4f, u_outlineTexel: vec2f };
@group(0) @binding(0) var<uniform> aura: Aura;
@group(0) @binding(1) var u_outlineMaskTexture: texture_depth_2d;
@group(0) @binding(2) var u_outlineSceneTexture: ${depthType};
`;
      const file = join(dir, `${name}.wgsl`);
      writeFileSync(file, header + shader.webgpu!.vertex.replace("/* @aura3d-bindings */", "") + shader.webgpu!.fragment.replace("/* @aura3d-bindings */", ""));
      expect(() => execFileSync("naga", [file], { encoding: "utf8", stdio: "pipe" }), name).not.toThrow();
    }
  });

  it("draws the ring on a WebGPU device without checked submission instead of recording a skip", () => {
    const device = new MockRenderDevice();
    Object.defineProperty(device, "kind", { value: "webgpu" });
    (device as { drawChecked?: unknown }).drawChecked = undefined;
    const pass = new OutlineTargetPass(device);
    const geometry = Geometry.triangle();
    const material = new UnlitMaterial({ color: [1, 1, 1, 1] });
    const scene = device.createRenderTarget({ width: 8, height: 8, depth: "texture" });
    try {
      device.beginFrame(8, 8);
      const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
      const record = pass.execute({ items: [{ geometry, material, label: "hero:Body" }], targets: ["hero"], viewProjectionMatrix: identity,
        width: 8, height: 8, sceneDepth: scene.depthTexture, output: null });
      expect(record.inked).toBe(true);
      expect(record.occlusion).toBe("scene-depth");
      expect(device.drawCommands.at(-1)!.label).toBe("gu47-outline-targets-ink");
      device.endFrame();
    } finally { pass.dispose(); scene.dispose(); geometry.dispose(); material.dispose(); device.dispose(); }
  });

  it("the renderer no longer records OUTLINE_TARGETS_WEBGL2_ONLY on WebGPU", () => {
    const f = webgpuFixture();
    try {
      (f.device as { drawChecked?: unknown }).drawChecked = undefined;
      const token = postDiagnostics.begin(f.postFrameContext.scopeId, "main", 3);
      postDiagnostics.recordSkipped(token, "SENTINEL");
      f.post.executePostprocess({ toneMapping: { operator: "aces" }, outline: { targets: ["hero"] }, cameraFrame: f.cameraFrame,
        postFrameContext: { ...f.postFrameContext, diagnosticToken: token } } as RendererPostProcessOptions, [f.target]);
      const skipped = [...(postDiagnostics.snapshotToken(token)?.skipped ?? [])];
      expect(skipped).toContain("SENTINEL");
      expect(skipped).not.toContain("OUTLINE_TARGETS_WEBGL2_ONLY");
    } finally { f.dispose(); }
  });
});
