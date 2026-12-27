import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveQrFlags } from "@aura3d/engine-runtime/contracts";
import { setRendererQrFlags } from "../../../packages/rendering/src/renderer/FrameGraph";
import { resetPostprocessGuardWarnings } from "../../../packages/rendering/src/quality/PostprocessGuard";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import {
  SSR_COMPOSITE_WGSL,
  SSR_GUIDED_TRACE_MSAA_WGSL,
  SSR_GUIDED_TRACE_WGSL,
  SSR_TRACE_MSAA_WGSL,
  SSR_TRACE_UNIFORM_BYTES,
  SSR_TRACE_WGSL,
  ssrEnvironmentTrace,
  ssrHistoryTrace
} from "../../../packages/rendering/src/post/shaders/ssr.wgsl";
import { SSR_COMPOSITE_GLSL, SSR_TRACE_GLSL } from "../../../packages/rendering/src/post/shaders/ssr.glsl";
import { hasSsrGuides, registerSsrTarget, submitSsrDraw } from "../../../packages/rendering/src/post/SsrMaterialGuides";
import { postSkippedReasons } from "../../../packages/rendering/src/renderer/PostprocessExecution";
import {
  resolveWebGPUSsrOptions, validateWebGPUSsrFrame, webgpuNativeDepthPostStages, webgpuSsrTraceUniforms, type WebGPUSsrFrame
} from "../../../packages/rendering/src/post/WebGPUScreenSpaceReflections";
import { guardRendererPostprocessPlan, resetPostSkipped, webgpuMultisampledDepthServesPost, withWebgpuSsrFrame } from "../../../packages/rendering/src/renderer/PostprocessExecution";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import { createProductionRuntimePostprocess } from "../../../packages/engine/src/agent-api/compiler/postprocess";
import { effects, primitives, scene } from "../../../packages/engine/src/agent-api/index";

// Host-side WebGPUDevice path only: the recorder neither compiles WGSL nor
// establishes pixels (the real-GPU capture does that).
type Module = { readonly label: string; readonly code: string };
type RecordedPass = {
  readonly label: string;
  pipeline?: { readonly descriptor: { readonly label: string; readonly fragment: { readonly module: Module; readonly entryPoint: string; readonly targets: readonly { format: string }[] } } };
  group?: { readonly bytes?: Uint8Array; readonly entries: readonly { readonly binding: number; readonly resource: unknown }[] };
  view?: { readonly texture: { readonly label?: string; readonly size?: readonly number[] } };
};

async function nativeFixture() {
  const writes = new Map<object, Uint8Array>();
  const passes: RecordedPass[] = [];
  const native = {
    features: new Set<string>(),
    limits: { maxColorAttachments: 4, maxColorAttachmentBytesPerSample: 32, maxTextureDimension2D: 1024, maxBufferSize: 8_000_000, maxVertexBuffers: 8 },
    queue: {
      writeBuffer(buffer: object, _offset: number, data: ArrayBuffer | ArrayBufferView) {
        const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        writes.set(buffer, bytes.slice());
      },
      writeTexture() {},
      submit() {},
      onSubmittedWorkDone: async () => {}
    },
    createBuffer: () => ({ destroy() {} }),
    createSampler: () => ({ sampler: true }),
    createTexture: (descriptor: { readonly label?: string; readonly size?: readonly number[] }) => {
      const texture = { label: descriptor.label, size: descriptor.size, createView: (viewDescriptor?: object) => ({ texture, viewDescriptor }), destroy() {} };
      return texture;
    },
    createShaderModule: (descriptor: Module) => descriptor,
    createBindGroupLayout: (descriptor: object) => descriptor,
    createPipelineLayout: (descriptor: object) => descriptor,
    createRenderPipeline: (descriptor: object) => ({ descriptor, getBindGroupLayout: () => ({}) }),
    createBindGroup(descriptor: { readonly entries: readonly { readonly binding: number; readonly resource: unknown }[] }) {
      const resource = descriptor.entries.find(entry => entry.binding === 0)?.resource as { readonly buffer?: object } | undefined;
      const bytes = resource?.buffer && writes.get(resource.buffer);
      return { entries: descriptor.entries, ...(bytes ? { bytes: bytes.slice() } : {}) };
    },
    createCommandEncoder() {
      return {
        beginRenderPass(descriptor: { readonly label: string; readonly colorAttachments: readonly { readonly view: RecordedPass["view"] }[] }) {
          const pass: RecordedPass = { label: descriptor.label, view: descriptor.colorAttachments[0]?.view };
          passes.push(pass);
          return {
            setPipeline(pipeline: RecordedPass["pipeline"]) { pass.pipeline = pipeline; },
            setBindGroup(_index: number, group: RecordedPass["group"]) { pass.group = group; },
            setVertexBuffer() {}, setIndexBuffer() {}, setViewport() {}, setScissorRect() {}, setBlendConstant() {}, setStencilReference() {},
            draw() {}, drawIndexed() {}, end() {}
          };
        },
        copyTextureToTexture() {}, clearBuffer() {},
        finish: () => ({})
      };
    },
    destroy() {}
  } as unknown as WebGPUDeviceLike;
  const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => native }, device: native });
  return { device, passes };
}

const PERSPECTIVE = new Float32Array([1.2, 0, 0, 0, 0, 2, 0, 0, 0, 0, -1.002, -1, 0, 0, -0.2002, 0]);
const frame = (overrides: Partial<WebGPUSsrFrame> = {}): WebGPUSsrFrame => ({
  projection: PERSPECTIVE, inverseProjection: new Float32Array(16).fill(0.5), far: 100, orthographic: false,
  clipRange: "zero-to-one", clearDepth: 0, ...overrides
});

describe("W3 native WebGPU SSR: device pass", () => {
  it("traces half-res against the source depth, composites full-res in the source format, then tone maps", async () => {
    const f = await fixtureWithSource();
    try {
      f.device.presentLdrPostprocess(f.source, { passes: [
        { name: "tone-mapping", options: { operator: "aces" } },
        { name: "ssr", options: { intensity: 0.7, roughness: 0.2, maxDistance: 9, thickness: 0.35, steps: 30, webgpuFrame: frame() } }
      ], outputTarget: f.output } as never);
      const post = f.passes.filter(pass => !pass.label.endsWith("-native-clear-pass"));
      expect(post.map(pass => pass.label).slice(0, 3)).toEqual(["webgpu-ssr-trace-32-pass", "webgpu-ssr-composite-pass", "webgpu-tone-pass"]);
      const [trace, composite] = post;
      expect(trace!.pipeline!.descriptor.fragment.module.code).toBe(SSR_TRACE_WGSL);
      expect(trace!.pipeline!.descriptor.fragment.targets).toEqual([{ format: "rgba16float" }]);
      expect(trace!.view!.texture.size).toEqual([5, 3]);
      // Binding 3 is the source's depth attachment, viewed depth-only.
      const depthView = trace!.group!.entries.find(entry => entry.binding === 3)!.resource as { texture: { label: string }; viewDescriptor: object };
      expect(depthView.texture.label).toContain("-depth");
      expect(depthView.viewDescriptor).toEqual({ aspect: "depth-only" });
      const bytes = trace!.group!.bytes!;
      expect(bytes.byteLength).toBe(SSR_TRACE_UNIFORM_BYTES);
      const values = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
      expect(Array.from(values.slice(32, 42))).toEqual([10, 5, 100, 9, Math.fround(0.35), Math.fround(0.2), 32, 0, 1, 0]);
      expect(composite!.pipeline!.descriptor.fragment.module.code).toBe(SSR_COMPOSITE_WGSL);
      expect(composite!.pipeline!.descriptor.fragment.targets).toEqual([{ format: "rgba16float" }]);
      expect(composite!.view!.texture.size).toEqual([10, 5]);
      expect(Array.from(new Float32Array(composite!.group!.bytes!.buffer, composite!.group!.bytes!.byteOffset, 1))).toEqual([Math.fround(0.7)]);
      expect(f.device.getDiagnostics()).toBeDefined();
    } finally { f.device.dispose(); }
  });

  it("reuses the same miss environment until its revision changes", async () => {
    const f = await fixtureWithSource();
    try {
      const webgpuFrame = frame({ view: [1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1] });
      const rgb = [2, 3, 4];
      for (const revision of [0, 0, 1]) {
        f.device.executeWebGPUSsr(f.source, { webgpuFrame, missEnvironment: { width: 1, height: 1, revision, rgb } });
      }
      const traces = f.passes.filter(pass => pass.label.startsWith("webgpu-ssr-trace-24-env"));
      const views = traces.map(trace => trace.group!.entries.find(entry => entry.binding === 4)?.resource);
      expect(views).toHaveLength(3);
      expect(views[0]).toMatchObject({ texture: { label: "a3d-ssr-env", size: [1, 2, 1] } });
      expect(views[0]).toBe(views[1]);
      expect(views[2]).not.toBe(views[0]);
    } finally { f.device.dispose(); }
  });

  it("refuses a source without a sampleable depth attachment or without the frame", async () => {
    const f = await fixtureWithSource();
    try {
      const flat = f.device.createRenderTarget({ width: 10, height: 5, format: "rgba16f", depth: true });
      expect(() => f.device.executeWebGPUSsr(flat, { webgpuFrame: frame() })).toThrow(expect.objectContaining({ code: "WEBGPU_SSR_DEPTH_REQUIRED" }));
      expect(() => f.device.executeWebGPUSsr(f.source, {})).toThrow(expect.objectContaining({ code: "WEBGPU_SSR_FRAME_REQUIRED" }));
    } finally { f.device.dispose(); }
  });

  it("traces the scene depth when an earlier stage (S2 AO) replaced the color with a depthless target", async () => {
    const f = await fixtureWithSource();
    try {
      const aoOut = f.device.createRenderTarget({ width: 10, height: 5, format: "rgba16f", depth: false, label: "a3d-webgpu-ao-apply" });
      expect(() => f.device.executeWebGPUSsr(aoOut, { webgpuFrame: frame() })).toThrow(expect.objectContaining({ code: "WEBGPU_SSR_DEPTH_REQUIRED" }));
      const out = f.device.executeWebGPUSsr(aoOut, { webgpuFrame: frame() }, f.source);
      const trace = f.passes.find(pass => pass.label.startsWith("webgpu-ssr-trace"))!;
      const depthView = trace.group!.entries.find(entry => entry.binding === 3)!.resource as { texture: { label: string } };
      expect(depthView.texture.label).toContain("forward");
      expect(out.width).toBe(10);
      const small = f.device.createRenderTarget({ width: 4, height: 2, format: "rgba16f", depth: false });
      expect(() => f.device.executeWebGPUSsr(small, { webgpuFrame: frame() }, f.source)).toThrow(expect.objectContaining({ code: "WEBGPU_SSR_DEPTH_REQUIRED" }));
    } finally { f.device.dispose(); }
  });
});

async function fixtureWithSource() {
  const f = await nativeFixture();
  const source = f.device.createRenderTarget({ width: 10, height: 5, format: "rgba16f", depth: "texture", label: "forward" });
  const output = f.device.createRenderTarget({ width: 10, height: 5, format: "rgba8", depth: false, label: "out" });
  return { ...f, source, output };
}

describe("W3 native WebGPU SSR: options, frame and uniforms", () => {
  it("resolves the v2 S3 defaults and clamps", () => {
    expect(resolveWebGPUSsrOptions(undefined)).toEqual({ intensity: 0.9, maxDistance: 18, roughness: 0, thickness: 0.25, steps: 24 });
    expect(resolveWebGPUSsrOptions({ intensity: 5, maxDistance: 0, steps: 10, thickness: -1 })).toMatchObject({ intensity: 2, maxDistance: 0.5, steps: 16, thickness: 0.01 });
  });

  it("packs the projection, inverse and scalars in WGSL struct order", () => {
    const values = webgpuSsrTraceUniforms(frame({ orthographic: true, clipRange: "minus-one-to-one", clearDepth: 1 }), resolveWebGPUSsrOptions({}), 64, 32);
    expect(values.byteLength).toBe(SSR_TRACE_UNIFORM_BYTES);
    expect(Array.from(values.slice(0, 16))).toEqual(Array.from(PERSPECTIVE));
    expect(Array.from(values.slice(32, 44))).toEqual([64, 32, 100, 18, 0.25, 0, 24, 1, 0, 1, 0, 0]);
  });

  it("rejects a frame without a finite projection or a depth convention", () => {
    expect(() => validateWebGPUSsrFrame(undefined)).toThrow(expect.objectContaining({ code: "WEBGPU_SSR_FRAME_REQUIRED" }));
    expect(() => validateWebGPUSsrFrame({ ...frame(), projection: [1, 2] })).toThrow(expect.objectContaining({ code: "WEBGPU_SSR_FRAME_REQUIRED" }));
    expect(() => validateWebGPUSsrFrame({ ...frame(), clipRange: "other" })).toThrow(expect.objectContaining({ code: "WEBGPU_SSR_FRAME_REQUIRED" }));
  });

  it("the WGSL references every binding the auto layout must keep", () => {
    for (const name of ["u_ssr.", "u_sampler", "u_color", "u_depth"]) expect(SSR_TRACE_WGSL.split(name).length).toBeGreaterThan(2);
    // 6.0: the composite filters the trace with textureLoad; a phony assignment keeps the sampler binding referenced.
    for (const name of ["u_composite.intensity", "_ = u_sampler;", "u_color,", "u_reflection,"]) expect(SSR_COMPOSITE_WGSL).toContain(name);
  });
});

describe("W3 native WebGPU SSR: renderer pass plan", () => {
  const camera = { viewMatrix: new Float32Array(16), projectionMatrix: PERSPECTIVE, projectionMatrixInverse: new Float32Array(16).fill(2),
    viewProjectionMatrix: new Float32Array(16), previousViewProjectionMatrix: null, near: 0.1, far: 100, projection: "perspective" as const,
    position: [0, 0, 0] as const, depth: { mode: "reversed", requestedMode: "reversed", clipRange: "zero-to-one", clearValue: 0, compare: "greater-equal", biasSign: -1 } as const };
  const webgpu = { kind: "webgpu" } as never;
  const source = { depthTexture: {}, sampleCount: 1 } as never;
  const passes = [{ name: "tone-mapping", options: {} }, { name: "ssr", options: { intensity: 0.9, maxDistance: 18 } }] as never;

  it("attaches the frame convention and the v2 S3 options to the WebGPU ssr pass", () => {
    const planned = withWebgpuSsrFrame(webgpu, { v2: true, pipeline: { ssr: { intensity: 0.55, roughness: 0.42 } }, cameraFrame: camera } as never, source, passes);
    expect(planned[1]!.options).toMatchObject({ intensity: 0.55, roughness: 0.42, maxDistance: 18,
      webgpuFrame: { projection: PERSPECTIVE, far: 100, orthographic: false, clipRange: "zero-to-one", clearDepth: 0 } });
  });

  it("drops the pass when the v2 tier dropped S3, or without depth or camera; leaves WebGL2 untouched", () => {
    expect(withWebgpuSsrFrame(webgpu, { v2: true, pipeline: {}, cameraFrame: camera } as never, source, passes).map(p => p.name)).toEqual(["tone-mapping"]);
    expect(withWebgpuSsrFrame(webgpu, { cameraFrame: camera } as never, { depthTexture: undefined } as never, passes).map(p => p.name)).toEqual(["tone-mapping"]);
    expect(withWebgpuSsrFrame(webgpu, {} as never, source, passes).map(p => p.name)).toEqual(["tone-mapping"]);
    expect(withWebgpuSsrFrame({ kind: "webgl2" } as never, { v2: true, pipeline: {} } as never, source, passes)).toBe(passes);
    expect(withWebgpuSsrFrame(new MockRenderDevice(), {} as never, source, passes)).toBe(passes);
  });
});

describe("W3 pre-mount check", () => {
  const gapFn = (createProductionRuntimePostprocess as unknown as Record<symbol, (...args: unknown[]) => { code: string } | undefined>)[
    Symbol.for("@aura3d/root-postprocess/webgpu-post-gap/v1")]!;
  const canvas = { width: 640, height: 360 } as never;
  const ssrScene = () => scene().add(primitives.box()).add(effects.screenSpaceReflections({ intensity: 0.6 })).toJSON();

  it("an SSR scene is a depth gap until the renderer reports ssr as a native WebGPU depth stage", () => {
    expect(gapFn(ssrScene(), canvas)).toMatchObject({ code: "DEPTH_POSTPROCESS_UNSUPPORTED" });
    expect(gapFn(ssrScene(), canvas, undefined, ["ssr"])).toBeUndefined();
    // "ssr:msaa" only covers an explicit 4x frame (the tier's resolved MSAA); this bag resolves no sample count.
    expect((createProductionRuntimePostprocess(ssrScene(), [], 640, 360, true, { canvas }) as { sampleCount?: number }).sampleCount).toBeUndefined();
    expect(gapFn(ssrScene(), canvas, undefined, ["ssr:msaa"])).toMatchObject({ code: "DEPTH_POSTPROCESS_UNSUPPORTED" });
    // "ssr" exempts only SSR: volumetric light beside SSR leaves the fused route and still needs sampleable depth.
    expect(gapFn(scene().add(primitives.box()).add(effects.screenSpaceReflections({ intensity: 0.6 })).add(effects.volumetricFog({ density: 0.4 })).toJSON(), canvas, undefined, ["ssr"]))
      .toMatchObject({ code: "DEPTH_POSTPROCESS_UNSUPPORTED", missing: ["depth-textures", "volumetric-light"] });
    // Ambient occlusion has its own native WebGPU pass (wgpu-ssao lane), so it is no gap on a single-sample frame.
    expect(gapFn(scene().add(primitives.box()).add(effects.ambientOcclusion({})).toJSON(), canvas, undefined, ["ssr"])).toBeUndefined();
  });

  it("the renderer reports ssr only once the device advertises depth textures", () => {
    const stages = (Renderer as unknown as Record<symbol, () => readonly string[]>)[Symbol.for("@aura3d/rendering/webgpu-native-depth-stages/v1")]!;
    expect(stages()).toEqual(webgpuNativeDepthPostStages());
    expect(webgpuNativeDepthPostStages(true)).toEqual(["ssr", "ssr:msaa", "taa"]);
    expect(webgpuNativeDepthPostStages(false)).toEqual(["ssr:msaa"]);
  });
});

describe("W3 native WebGPU SSR: MSAA forward targets", () => {
  it("traces the 4x depth attachment with the multisampled variant", async () => {
    const f = await nativeFixture();
    try {
      const source = f.device.createRenderTarget({ width: 10, height: 5, format: "rgba16f", depth: true, sampleCount: 4, label: "forward" });
      const out = f.device.executeWebGPUSsr(source, { webgpuFrame: frame() });
      const trace = f.passes.find(pass => pass.label.startsWith("webgpu-ssr-trace"))!;
      expect(trace.label).toBe("webgpu-ssr-trace-24-msaa-pass");
      expect(trace.pipeline!.descriptor.fragment.module.code).toBe(SSR_TRACE_MSAA_WGSL);
      expect(SSR_TRACE_MSAA_WGSL).toContain("var u_depth: texture_depth_multisampled_2d;");
      expect(SSR_TRACE_MSAA_WGSL.replace("texture_depth_multisampled_2d", "texture_depth_2d")).toBe(SSR_TRACE_WGSL);
      expect(out.sampleCount ?? 1).toBe(1);
    } finally { f.device.dispose(); }
  });

  it("keeps MSAA without a sampleable depth texture only when SSR is the frame's only depth reader on WebGPU", () => {
    const webgpu = { kind: "webgpu" } as never;
    expect(webgpuMultisampledDepthServesPost(webgpu, { ssr: { intensity: 1 } } as never, 4)).toBe(true);
    expect(webgpuMultisampledDepthServesPost(webgpu, { v2: true, pipeline: { ssr: {} } } as never, 4)).toBe(true);
    expect(webgpuMultisampledDepthServesPost(webgpu, { v2: true, pipeline: { ssr: {}, ao: {} } } as never, 4)).toBe(false);
    expect(webgpuMultisampledDepthServesPost(webgpu, { ssr: {}, ssao: {} } as never, 4)).toBe(false);
    expect(webgpuMultisampledDepthServesPost(webgpu, { ssr: {} } as never, 1)).toBe(false);
    expect(webgpuMultisampledDepthServesPost({ kind: "webgl2" } as never, { ssr: {} } as never, 4)).toBe(false);
    expect(withWebgpuSsrFrame(webgpu, { cameraFrame: { projectionMatrix: PERSPECTIVE, projectionMatrixInverse: PERSPECTIVE, far: 100, projection: "perspective",
      depth: { clipRange: "minus-one-to-one", clearValue: 1 } } } as never, { sampleCount: 4, multisampledDepthTexture: {} } as never,
      [{ name: "ssr", options: {} }] as never)[0]!.options).toMatchObject({ webgpuFrame: { clipRange: "minus-one-to-one", clearDepth: 1 } });
  });

  it("emits guided, history and environment variants for both single-sample and MSAA targets with consistent bindings and material reads", () => {
    const variants = [
      { label: "single-unguided", code: SSR_TRACE_WGSL, guided: false, msaa: false, history: false, env: false },
      { label: "msaa-unguided", code: SSR_TRACE_MSAA_WGSL, guided: false, msaa: true, history: false, env: false },
      { label: "single-guided", code: SSR_GUIDED_TRACE_WGSL, guided: true, msaa: false, history: false, env: false },
      { label: "msaa-guided", code: SSR_GUIDED_TRACE_MSAA_WGSL, guided: true, msaa: true, history: false, env: false },
      { label: "single-history", code: ssrHistoryTrace(false, false), guided: false, msaa: false, history: true, env: false },
      { label: "msaa-history", code: ssrHistoryTrace(false, true), guided: false, msaa: true, history: true, env: false },
      { label: "single-guided-history", code: ssrHistoryTrace(true, false), guided: true, msaa: false, history: true, env: false },
      { label: "msaa-guided-history", code: ssrHistoryTrace(true, true), guided: true, msaa: true, history: true, env: false },
      { label: "single-env", code: ssrEnvironmentTrace(false, false, false), guided: false, msaa: false, history: false, env: true },
      { label: "msaa-env", code: ssrEnvironmentTrace(false, true, false), guided: false, msaa: true, history: false, env: true },
      { label: "single-guided-env", code: ssrEnvironmentTrace(true, false, false), guided: true, msaa: false, history: false, env: true },
      { label: "msaa-guided-env", code: ssrEnvironmentTrace(true, true, false), guided: true, msaa: true, history: false, env: true },
      { label: "single-guided-history-env", code: ssrEnvironmentTrace(true, false, true), guided: true, msaa: false, history: true, env: true },
      { label: "msaa-guided-history-env", code: ssrEnvironmentTrace(true, true, true), guided: true, msaa: true, history: true, env: true }
    ];
    for (const v of variants) {
      expect(v.code, v.label).toContain(v.msaa ? "var u_depth: texture_depth_multisampled_2d;" : "var u_depth: texture_depth_2d;");
      expect(v.code, v.label).toContain("let hitSceneZ = linearDepthAt(buv);");
      expect(v.code, v.label).toContain("if (hitSceneZ < u_ssr.far * 0.995 && -b.z - hitSceneZ < u_ssr.thickness)");
      expect(v.code, v.label).toContain("let fresnel = select(vec3f(1.0), mix(f0, vec3f(1.0), pow(1.0 - cosTheta, 5.0)), u_ssr.fresnelEnabled > 0.5);");
      expect(v.code, v.label).toContain("let confidence = clamp(edgeFade * distanceFade * facing * roughnessGate, 0.0, 0.85);");
      expect(v.code, v.label).toContain("let lod = clamp(log2(1.0 + roughness * roughness * mix(18.0, 14.0, metallic)), 0.0, 2.0);");
      if (v.guided) {
        expect(v.code, v.label).toContain("@group(0) @binding(4) var u_ssrNormalDepth: texture_2d<f32>;");
        expect(v.code, v.label).toContain("@group(0) @binding(5) var u_ssrSpecular: texture_2d<f32>;");
        expect(v.code, v.label).toContain("let metallic = clamp(normalLength - 1.0, 0.0, 1.0);");
        expect(v.code, v.label).toContain("let f0 = specular.rgb;");
        expect(v.code, v.label).toContain("let roughness = clamp(specular.a, 0.0, 1.0);");
      } else {
        expect(v.code, v.label).not.toContain("u_ssrNormalDepth");
        expect(v.code, v.label).not.toContain("u_ssrSpecular");
      }
      if (v.history) {
        const base = v.guided ? 6 : 4;
        expect(v.code, v.label).toContain(`@group(0) @binding(${base}) var u_history: texture_2d<f32>;`);
        expect(v.code, v.label).toContain(`@group(0) @binding(${base + 1}) var u_historyDepth: texture_2d<f32>;`);
        expect(v.code, v.label).toContain("if (length(prior - current) <= 0.15 + length(current) * 0.35) { current = prior; }");
      } else {
        expect(v.code, v.label).not.toContain("u_history");
      }
      if (v.env) {
        const envBinding = 4 + (v.guided ? 2 : 0) + (v.history ? 2 : 0);
        expect(v.code, v.label).toContain(`@group(0) @binding(${envBinding}) var u_ssrEnv: texture_2d<f32>;`);
        expect(v.code, v.label).toContain("envMiss(axis, roughness, pixel)");
      } else {
        expect(v.code, v.label).not.toContain("u_ssrEnv");
      }
    }
  });

  it("records POST_SSR_MATERIAL_INPUTS_UNAVAILABLE only when material guides are unavailable and unmasked", async () => {
    const f = await fixtureWithSource();
    try {
      resetPostSkipped();
      f.device.presentLdrPostprocess(f.source, { passes: [
        { name: "tone-mapping", options: { operator: "aces" } },
        { name: "ssr", options: { intensity: 0.7, webgpuFrame: frame() } }
      ], outputTarget: f.output } as never);
      expect(postSkippedReasons()).toContain("POST_SSR_MATERIAL_INPUTS_UNAVAILABLE");

      // With mirrorIds mask active, fallback diagnostic is suppressed.
      resetPostSkipped();
      f.device.presentLdrPostprocess(f.source, { passes: [
        { name: "tone-mapping", options: { operator: "aces" } },
        { name: "ssr", options: { intensity: 0.7, mirrorIds: ["floor"], webgpuFrame: frame({ view: [1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1] }) } }
      ], outputTarget: f.output } as never);
      expect(postSkippedReasons()).not.toContain("POST_SSR_MATERIAL_INPUTS_UNAVAILABLE");

      // With forward material guides populated, fallback diagnostic is NOT emitted.
      const guidedSource = f.device.createRenderTarget({
        width: 10, height: 5, format: "rgba16f", depth: "texture", label: "guided-forward",
        colorAttachments: [{ format: "rgba16f" }, { format: "rgba16f" }, { format: "rgba16f" }]
      });
      registerSsrTarget(guidedSource);
      submitSsrDraw({ getRenderTarget: () => guidedSource } as never, () => undefined);
      expect(hasSsrGuides(guidedSource)).toBe(true);
      resetPostSkipped();
      f.device.presentLdrPostprocess(guidedSource, { passes: [
        { name: "tone-mapping", options: { operator: "aces" } },
        { name: "ssr", options: { intensity: 0.7, webgpuFrame: frame() } }
      ], outputTarget: f.output } as never);
      expect(postSkippedReasons()).not.toContain("POST_SSR_MATERIAL_INPUTS_UNAVAILABLE");
      expect(f.passes.some(pass => pass.label === "webgpu-ssr-trace-24-material-pass")).toBe(true);
    } finally {
      resetPostSkipped();
      f.device.dispose();
    }
  });
});

describe("W3 review: A3D_QR_TIERS guard keeps WebGPU SSR on a 4x source", () => {
  const flagsWith = (...names: string[]) => resolveQrFlags({ options: Object.fromEntries(names.map((name) => [name, true])) }) as never;
  afterEach(() => { setRendererQrFlags(flagsWith()); resetPostSkipped(); resetPostprocessGuardWarnings(); vi.restoreAllMocks(); });
  const plan = (...names: string[]) => names.map(name => ({ name, options: {} })) as never;

  it("keeps ssr when the WebGPU trace can read the multisampled attachment, drops it otherwise", () => {
    setRendererQrFlags(flagsWith("A3D_QR_TIERS"));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const webgpu = { kind: "webgpu", presentLdrPostprocess: () => undefined } as never;
    const msaa = { sampleCount: 4, multisampledDepthTexture: {} } as never;
    expect(guardRendererPostprocessPlan(webgpu, {}, msaa, plan("ssr", "tone-mapping")).map(p => p.name)).toEqual(["ssr", "tone-mapping"]);
    expect(guardRendererPostprocessPlan(webgpu, {}, msaa, plan("ssr", "ssao", "tone-mapping")).map(p => p.name)).toEqual(["tone-mapping"]);
    const webgl2 = { kind: "webgl2", presentLdrPostprocess: () => undefined } as never;
    expect(guardRendererPostprocessPlan(webgl2, {}, msaa, plan("ssr", "tone-mapping")).map(p => p.name)).toEqual(["tone-mapping"]);
  });
});

describe("SSR on curved receivers", () => {
  const flags = [false, true];
  const traces = flags.flatMap((guided) => flags.flatMap((msaa) => [
    [`trace guided=${guided} msaa=${msaa}`, guided ? (msaa ? SSR_GUIDED_TRACE_MSAA_WGSL : SSR_GUIDED_TRACE_WGSL) : msaa ? SSR_TRACE_MSAA_WGSL : SSR_TRACE_WGSL],
    [`history guided=${guided} msaa=${msaa}`, ssrHistoryTrace(guided, msaa)],
    [`env guided=${guided} msaa=${msaa}`, ssrEnvironmentTrace(guided, msaa, false)],
    [`env history guided=${guided} msaa=${msaa}`, ssrEnvironmentTrace(guided, msaa, true)]
  ] as const));

  it.runIf(spawnSync("naga", ["--version"]).status === 0)("every WGSL variant validates with naga", () => {
    const dir = mkdtempSync(join(tmpdir(), "ssr-wgsl-"));
    try {
      for (const [name, code] of [...traces, ["composite", SSR_COMPOSITE_WGSL] as const]) {
        const file = join(dir, "ssr.wgsl");
        writeFileSync(file, code);
        expect(() => execFileSync("naga", [file], { stdio: "pipe" }), name).not.toThrow();
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  /** CPU mirror of `receiverBend` along one axis, over 24-bit depth of a camera with near 0.1 and far 1000. */
  function bend(viewZ: (pixel: number) => number): number {
    const near = 0.1, far = 1000, clipScale = (far + near) / (near - far), clipOffset = (2 * far * near) / (near - far);
    const stored = (pixel: number) => {
      const z = viewZ(pixel);
      const depth = Math.round((((-clipScale * z + clipOffset) / z) * 0.5 + 0.5) * 0xffffff) / 0xffffff;
      return -clipOffset / (depth * 2 - 1 + clipScale);
    };
    const here = 1 / stored(0), reach = 6;
    const side = Math.abs(stored(1) - stored(0)) <= Math.abs(stored(-1) - stored(0)) ? 1 : -1;
    const slope = (1 / stored(side) - here) * side * reach;
    const off = Math.min(Math.abs(1 / stored(reach) - here - slope), Math.abs(1 / stored(-reach) - here + slope));
    const t = Math.min(1, Math.max(0, off / (0.0000034 / Math.abs(clipOffset)) - 1));
    return t * t * (3 - 2 * t);
  }
  const pixelAngle = 1 / 869; // 720 rows, 45 degree field of view

  it("the bend test reads a plane as flat through 24-bit depth and a wave as curved", () => {
    // The formula mirrored above, in both shaders.
    for (const [shader, ortho, plain] of [[SSR_TRACE_GLSL, "ortho ? wide : 1.0 / wide", "u_projection[3][2]"], [SSR_TRACE_WGSL, "select(1.0 / wide, wide, ortho)", "u_ssr.projection[3][2]"]] as const) {
      expect(shader).toContain(ortho);
      expect(shader).toContain(plain);
      expect(shader).toContain("0.0000034 / max(abs(");
      expect(shader).toMatch(/BEND_REACH = 6\.0;/);
    }
    // Floors 0.5 to 3 m below the eye, from steep to 60 m away, at 40 sub-pixel offsets each.
    for (const height of [0.5, 0.85, 1.5, 3]) for (const distance of [1, 2, 5, 12, 30, 60]) for (let k = 0; k < 40; k++) {
      const down = height / distance;
      expect(bend((pixel) => height / (down - (pixel + k / 40) * pixelAngle * 0.5)), `floor ${height} m below, ${distance} m away`).toBe(0);
    }
    // A ball 0.3 m in radius, 3 m away, away from its silhouette.
    for (const offset of [0, 20, 40]) expect(bend((pixel) => 3 - Math.sqrt(0.09 - ((pixel + offset) * pixelAngle * 3) ** 2))).toBeGreaterThan(0.5);
  });

  it("filters, fades and marks a squeezed reflection the same way in GLSL and WGSL", () => {
    const wgsl = [SSR_TRACE_WGSL, SSR_GUIDED_TRACE_WGSL];
    for (const shader of [SSR_TRACE_GLSL, ...wgsl]) {
      expect(shader).toContain("smoothstep(0.5, 1.5, max(length(spread.xy), length(spread.zw)))");
      expect(shader).toContain("spread *= min(1.0, 96.0 / max(length(spread.xy), length(spread.zw)));");
      expect(shader).toContain("mix(rawRadiance, sum / 16.0, squeezed)");
      expect(shader).toContain("1.0 - squeezed * smoothstep(0.5, 1.0, behindHit)");
      // The unfiltered sample stays the result where nothing is squeezed.
      expect(shader).toContain("if (squeezed > 0.0) {");
    }
    // A guide that misses the depth by more than the fixed tolerance is accepted only on a surface that bends.
    for (const shader of [SSR_TRACE_GLSL, SSR_GUIDED_TRACE_WGSL]) {
      expect(shader).toContain("abs(surface.w - z) - max(z * 0.002, 0.001)");
      expect(shader).toContain("guideGap > stepX + stepY");
      expect(shader).toContain("length(turnX) + length(turnY) < 0.001 || !bends(uv, z, near, side");
    }
  });

  it("the composite softens only pixels the trace marked, so flat mirrors and floors stay sharp", () => {
    expect(SSR_COMPOSITE_WGSL).toContain("if (reflection.a < 1.5) { return vec4f(src.rgb + max(reflection.rgb, vec3f(0.0)) * reflection.a * u_composite.intensity, src.a); }");
    expect(SSR_COMPOSITE_GLSL).toMatch(/if \(refl\.a < 1\.5\) \{\s+o_color = vec4\(src\.rgb \+ max\(refl\.rgb, vec3\(0\.0\)\) \* refl\.a \* u_intensity, src\.a\);\s+return;/);
    // The mark never reaches the image as confidence.
    expect(SSR_COMPOSITE_WGSL).toContain("select(t.a, t.a - 2.0, t.a > 1.5)");
    expect(SSR_COMPOSITE_GLSL).toContain("(t.a > 1.5 ? t.a - 2.0 : t.a)");
  });
});
