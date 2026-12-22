import { afterEach, describe, expect, it, vi } from "vitest";
import { effects, lights, material, primitives, scene } from "@aura3d/engine";
import {
  resolveVisualDefaults,
  setVisualDefaults,
  visualDefaultsDirectPathBlockers,
  visualDefaultsNeedPost,
  visualDefaultsReport
} from "../../../packages/engine/src/agent-api/app/visualDefaults";
import {
  normalizeCreateAppRendererOptions,
  parseQualityRendererOptions,
  resolveRuntimeQualityPolicy
} from "../../../packages/engine/src/agent-api/app/rendererOptions";
import { createProductionRuntimePostprocess } from "../../../packages/engine/src/agent-api/compiler/postprocess";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { recordAuthoredPostContext, resetAuthoredPostContext } from "../../../packages/engine/src/agent-api/postBridge";
import { isPhysicsPreloaded, physics } from "../../../packages/engine/src/agent-api/nodes/physics";
import { createOnDemandPhysicsFacade } from "../../../packages/engine/src/agent-api/physics/onDemandPhysics";
import {
  P95_120_RENDER_SCALE_LADDER,
  RuntimeQualityGovernor,
  activeRayBudgetFromState,
  bindRuntimeQualityDevice,
  clearRuntimeQualityState,
  ensureRuntimeQualityState
} from "../../../packages/rendering/src/quality/RuntimeQualityGovernor";
import { webgpuTaaEligible } from "../../../packages/rendering/src/renderer/webgpuTaaEligible";
import { withWebgpuSsrFrame } from "../../../packages/rendering/src/renderer/PostprocessExecution";
import {
  packWebGPUSsrTraceUniformsInto,
  resolveAdaptiveWebGPUSsrSteps,
  resolveWebGPUSsrOptions,
  resolveWebGPUSsrTracePlan,
  webgpuSsrCompositeUniforms
} from "../../../packages/rendering/src/post/WebGPUScreenSpaceReflections";
import { SSR_TRACE_UNIFORM_BYTES } from "../../../packages/rendering/src/post/shaders/ssr.wgsl";
import { ScreenSpaceReflectionPass } from "../../../packages/rendering/src/ScreenSpaceReflectionPass";
import { createPlanarProjectionMatrix } from "../../../packages/rendering/src/PlanarReflection";
import {
  WebGPUPostDescriptorPool,
  WebGPUPostUniformCache,
  planWebGPUPostCoalescing,
  webgpuFusedCompositeFragment
} from "../../../packages/rendering/src/webgpu/WebGPUPostProcess";
import type { RenderDevice, RenderTarget } from "../../../packages/rendering/src/RenderDevice";

const matteBox = () => primitives.box({ name: "matte-box", material: material.pbr({ color: "#b87a42", roughness: 0.75 }) });
const chromeSphere = () => primitives.sphere({ name: "chrome-sphere", material: material.metal({ color: "#d4d8dc", roughness: 0.12 }) });
const glossyScene = () =>
  scene()
    .add(matteBox())
    .add(chromeSphere())
    .add(lights.directional({ position: [4, 8, 2], intensity: 3, shadow: true } as never))
    .toJSON();

afterEach(() => {
  resetAuthoredPostContext();
});

describe("6.1.3 universal opt-out defaults (quality: 'auto')", () => {
  it("enables GTAO, SSR, ssrMaterialGuides, PCSS, bloom, grade, 4x MSAA, and runtimeQualityPolicy 'p95-120' by default", () => {
    const defaults = resolveVisualDefaults({ quality: "auto", options: {}, tier: "high" });
    expect(defaults).toMatchObject({
      tier: "high",
      ambientOcclusion: true,
      screenSpaceReflections: true,
      ssrMaterialGuides: true,
      contactHardeningShadows: true,
      bloom: true,
      grade: true,
      antiAlias: false, // no forced mode: the tier row decides (4x MSAA)
      runtimeQualityPolicy: "p95-120"
    });
    expect(defaults.optedOut).toEqual([]);

    const report = visualDefaultsReport(defaults);
    expect(report).toMatchObject({
      tier: "high",
      ambientOcclusion: true,
      screenSpaceReflections: true,
      ssrMaterialGuides: true,
      contactHardeningShadows: true,
      bloom: true,
      grade: true,
      antiAlias: false, // no forced mode: the tier row decides (4x MSAA)
      runtimeQualityPolicy: "p95-120"
    });

    // Renderer options default to "p95-120".
    expect(resolveRuntimeQualityPolicy(undefined)).toBe("p95-120");
    expect(normalizeCreateAppRendererOptions(undefined).runtimeQualityPolicy).toBe("p95-120");

    // Compiled postprocess bag submits 4x MSAA, no temporal inputs, + SSR material guides + GTAO + bloom + grade.
    const canvas = { width: 1280, height: 720 };
    try {
      recordAuthoredPostContext({ flags: resolveQrFlags({}), options: {} }, { canvas } as never);
      setVisualDefaults(canvas, defaults);
      const post = createProductionRuntimePostprocess(glossyScene(), [], 1280, 720, true, { canvas: canvas as never });
      const pipeline = post.pipeline as Record<string, unknown>;
      expect(post.v2).toBe(true);
      expect(post.sampleCount).toBe(4);
      expect(post.taa).toBeUndefined();
      expect(post.temporal).toBeUndefined();
      expect(pipeline["antiAliasing"]).toBe("msaa");
      expect(pipeline["taa"]).toBeUndefined();
      expect(pipeline["ao"]).toBeDefined();
      expect(pipeline["bloom"]).toBeDefined();
      expect(pipeline["grade"]).toBeDefined();
      expect(pipeline["ssr"]).toMatchObject({ intensity: 0.6, materialGuides: true });
      expect(webgpuTaaEligible(post, pipeline as { taa?: unknown; antiAliasing?: unknown })).toBe(false);
      expect(visualDefaultsReport(defaults, canvas)).toMatchObject({
        ambientOcclusion: true,
        screenSpaceReflections: true,
        ssrMaterialGuides: true,
        contactHardeningShadows: true,
        bloom: true,
        grade: true,
        antiAlias: "msaa",
        runtimeQualityPolicy: "p95-120"
      });
    } finally {
      setVisualDefaults(canvas, undefined);
      clearRuntimeQualityState(canvas);
    }
  });

  it("honors per-feature opt-outs cleanly without disturbing sibling defaults", () => {
    const noAa = resolveVisualDefaults({ quality: "auto", options: { effects: { antiAlias: false } }, tier: "high" });
    expect(noAa).toMatchObject({
      antiAlias: false,
      ambientOcclusion: true,
      screenSpaceReflections: true,
      ssrMaterialGuides: true,
      contactHardeningShadows: true,
      bloom: true,
      grade: true
    });

    const fxaa = resolveVisualDefaults({ quality: "auto", options: { effects: { antiAlias: "fxaa" } }, tier: "high" });
    expect(fxaa.antiAlias).toBe("fxaa");

    const msaa = resolveVisualDefaults({ quality: "auto", options: { effects: { antiAlias: "msaa" } }, tier: "high" });
    expect(msaa.antiAlias).toBe("msaa");

    const noSsr = resolveVisualDefaults({ quality: "auto", options: { effects: { screenSpaceReflections: false } }, tier: "high" });
    expect(noSsr).toMatchObject({
      screenSpaceReflections: false,
      ssrMaterialGuides: false,
      ambientOcclusion: true,
      antiAlias: false
    });

    const noGuides = resolveVisualDefaults({ quality: "auto", options: { effects: { ssrMaterialGuides: false } }, tier: "high" });
    expect(noGuides).toMatchObject({
      screenSpaceReflections: true,
      ssrMaterialGuides: false
    });

    const legacyPolicy = resolveVisualDefaults({
      quality: "auto",
      options: { renderer: { runtimeQualityPolicy: "legacy" } as never },
      tier: "high"
    });
    expect(legacyPolicy.runtimeQualityPolicy).toBe("legacy");
    expect(normalizeCreateAppRendererOptions({ runtimeQualityPolicy: "legacy" }).runtimeQualityPolicy).toBe("legacy");

    const offPolicy = resolveVisualDefaults({
      quality: "auto",
      options: { renderer: { runtimeQualityPolicy: "off" } as never },
      tier: "high"
    });
    expect(offPolicy.runtimeQualityPolicy).toBe("off");
    expect(normalizeCreateAppRendererOptions({ runtimeQualityPolicy: "off" }).runtimeQualityPolicy).toBe("off");
    expect(parseQualityRendererOptions({ runtimeQualityPolicy: "off" } as never, null).adaptive).toBe(false);

    // Compiled post bags verify antiAlias opt-outs and ssrMaterialGuides opt-out end-to-end.
    const canvas = { width: 1280, height: 720 };
    try {
      recordAuthoredPostContext({ flags: resolveQrFlags({}), options: { effects: { antiAlias: false, ssrMaterialGuides: false } } }, { canvas } as never);
      setVisualDefaults(canvas, resolveVisualDefaults({
        quality: "auto",
        options: { effects: { antiAlias: false, ssrMaterialGuides: false } },
        tier: "high"
      }));
      const post = createProductionRuntimePostprocess(glossyScene(), [], 1280, 720, true, { canvas: canvas as never });
      const pipeline = post.pipeline as Record<string, unknown>;
      expect(post.taa).toBeUndefined();
      expect(pipeline["antiAliasing"]).toBe("off");
      expect(pipeline["ssr"]).toMatchObject({ materialGuides: false });
      expect(webgpuTaaEligible(post, pipeline as { taa?: unknown; antiAliasing?: unknown })).toBe(false);

      // Explicit mode: "fxaa" honors FXAA rather than TAA or MSAA.
      setVisualDefaults(canvas, fxaa);
      const fxaaPost = createProductionRuntimePostprocess(glossyScene(), [], 1280, 720, true, { canvas: canvas as never });
      expect((fxaaPost.pipeline as Record<string, unknown>)["antiAliasing"]).toBe("fxaa");
      expect(fxaaPost.fxaa).toBeDefined();
      expect(fxaaPost.taa).toBeUndefined();

      // Explicit mode: "msaa" selects 4x MSAA and skips TAA.
      setVisualDefaults(canvas, msaa);
      const msaaPost = createProductionRuntimePostprocess(glossyScene(), [], 1280, 720, true, { canvas: canvas as never });
      expect(msaaPost.sampleCount).toBe(4);
      expect((msaaPost.pipeline as Record<string, unknown>)["antiAliasing"]).toBe("msaa");
      expect(msaaPost.taa).toBeUndefined();
    } finally {
      setVisualDefaults(canvas, undefined);
      clearRuntimeQualityState(canvas);
    }
  });

  it("keeps effects: false and quality: 'safe-basic' strictly zero-overhead (disables all post/SSR/TAA/GTAO/bloom/grade)", () => {
    const bare = resolveVisualDefaults({ quality: "auto", options: { effects: false }, tier: "ultra" });
    expect(bare).toMatchObject({
      ambientOcclusion: false,
      screenSpaceReflections: false,
      ssrMaterialGuides: false,
      contactHardeningShadows: false,
      bloom: false,
      grade: false,
      antiAlias: false
    });
    expect(visualDefaultsNeedPost(bare)).toBe(false);
    expect(visualDefaultsDirectPathBlockers(bare)).toEqual([]);

    const safeBasic = resolveVisualDefaults({ quality: "safe-basic", options: {}, tier: "high" });
    expect(safeBasic).toMatchObject({
      ambientOcclusion: false,
      screenSpaceReflections: false,
      ssrMaterialGuides: false,
      contactHardeningShadows: false,
      bloom: false,
      grade: false,
      antiAlias: false,
      runtimeQualityPolicy: "off"
    });
    expect(visualDefaultsNeedPost(safeBasic)).toBe(false);
    expect(visualDefaultsDirectPathBlockers(safeBasic)).toEqual([]);

    const canvas = { width: 640, height: 360 };
    try {
      recordAuthoredPostContext({ flags: resolveQrFlags({}), options: { effects: false } }, { canvas } as never);
      setVisualDefaults(canvas, bare);
      const post = createProductionRuntimePostprocess(glossyScene(), [], 640, 360, true, { canvas: canvas as never });
      const pipeline = post.pipeline as Record<string, unknown>;
      expect(pipeline["ao"]).toBeUndefined();
      expect(pipeline["ssr"]).toBeUndefined();
      expect(pipeline["bloom"]).toBeUndefined();
      expect(pipeline["grade"]).toBeUndefined();
      expect(pipeline["vignette"]).toBeUndefined();
      expect(pipeline["taa"]).toBeUndefined();
      expect(pipeline["antiAliasing"]).toBe("off");
      expect(post.taa).toBeUndefined();
      expect(post.temporal).toBeUndefined();
      expect(webgpuTaaEligible(post, pipeline as { taa?: unknown; antiAliasing?: unknown })).toBe(false);
    } finally {
      setVisualDefaults(canvas, undefined);
      clearRuntimeQualityState(canvas);
    }
  });

  it("skips a requested TAA when MSAA > 1, temporal is unsupported, or execution is cpu-deterministic", () => {
    // Explicit renderer.msaa > 1 keeps MSAA instead of single-sample TAA.
    const msaaRenderer = resolveVisualDefaults({ quality: "auto", options: { renderer: { msaa: 4 } }, tier: "ultra" });
    expect(msaaRenderer.antiAlias).toBe("msaa");

    const canvas = { width: 1280, height: 720 };
    try {
      const defaults = resolveVisualDefaults({ quality: "auto", options: { effects: { antiAlias: "taa" } }, tier: "high" });
      recordAuthoredPostContext({ flags: resolveQrFlags({}), options: {} }, { canvas } as never);
      setVisualDefaults(canvas, defaults);

      // temporalSupported = false -> automatic fallback to MSAA without TAA.
      const noTemporal = createProductionRuntimePostprocess(glossyScene(), [], 1280, 720, false, { canvas: canvas as never });
      const noTempPipe = noTemporal.pipeline as Record<string, unknown>;
      expect(noTemporal.taa).toBeUndefined();
      expect(noTempPipe["antiAliasing"]).toBe("msaa");
      expect(webgpuTaaEligible(noTemporal, noTempPipe as { taa?: unknown; antiAliasing?: unknown })).toBe(false);

      // pinnedSampleCount = 4 (MSAA > 1) -> ineligible for single-sample TAA.
      const state = ensureRuntimeQualityState(canvas);
      state.pinnedSampleCount = 4;
      const pinnedMsaa = createProductionRuntimePostprocess(glossyScene(), [], 1280, 720, true, { canvas: canvas as never });
      const pinnedPipe = pinnedMsaa.pipeline as Record<string, unknown>;
      expect(pinnedMsaa.sampleCount).toBe(4);
      expect(pinnedMsaa.taa).toBeUndefined();
      expect(webgpuTaaEligible(pinnedMsaa, pinnedPipe as { taa?: unknown; antiAliasing?: unknown })).toBe(false);

      // cpu-deterministic execution is never WebGPU TAA eligible.
      state.pinnedSampleCount = 1;
      const single = createProductionRuntimePostprocess(glossyScene(), [], 1280, 720, true, { canvas: canvas as never });
      expect(webgpuTaaEligible({ ...single, execution: "cpu-deterministic" }, single.pipeline as { taa?: unknown; antiAliasing?: unknown })).toBe(false);
    } finally {
      setVisualDefaults(canvas, undefined);
      clearRuntimeQualityState(canvas);
    }
  });
});

describe("6.1.3 RuntimeQualityGovernor 'p95-120' GPU-fill adaptation ladder", () => {
  it("steps down half-res SSR/GTAO rays before disabling effects, smoothly reaches 0.70 renderScale, and restores to 1.0 when headroom returns", () => {
    expect(P95_120_RENDER_SCALE_LADDER).toEqual([1.0, 0.92, 0.85, 0.78, 0.70]);
    const governor = new RuntimeQualityGovernor({
      policy: "p95-120",
      mountTier: "high",
      targetFrameMs: 16.67,
      warmupFrames: 0,
      warmupMs: 0
    });
    let nowMs = 0;
    const feed = (count: number, ms: number) => {
      for (let i = 0; i < count; i += 1) {
        nowMs += ms;
        governor.sample({
          nowMs,
          rafDeltaMs: ms,
          cpuBodyMs: 4,
          gpuMs: ms,
          eligibleCosts: { ssrGtaoRays: true, renderScale: true }
        });
      }
    };

    // Sustained p95 overrun (24 ms > 16.67 ms): first steps down SSR/GTAO ray budget, then smoothly scales renderScale down to 0.70.
    const observedScales: number[] = [governor.allocation.renderScale];
    for (let phase = 0; phase < 5; phase += 1) {
      feed(190, 24);
      const scale = governor.allocation.renderScale;
      if (observedScales[observedScales.length - 1] !== scale) observedScales.push(scale);
    }

    expect(governor.allocation.reducedRayBudget).toBe(true);
    expect(governor.allocation.ssrMaxSteps).toBe(16);
    expect(governor.allocation.gtaoDirections).toBe(2);
    // Visual effects stay enabled throughout GPU-fill scaling (never dropped to medium/low tier or AO off).
    expect(governor.allocation.maxPostTier).toBe("ultra");
    expect(governor.allocation.defaultAmbientOcclusion).toBe(true);
    expect(observedScales).toEqual([1.0, 0.92, 0.85, 0.78, 0.70]);
    expect(governor.allocation.renderScale).toBe(0.70);
    expect(governor.allocation.resolutionScale).toBe(0.70);

    // Derive live ray-budget state from decisions (as compiler/postprocess.ts and PostprocessExecution.ts do).
    expect(activeRayBudgetFromState({ rung: governor.rung, decisions: governor.decisions })).toEqual({
      reducedRayBudget: true,
      ssrMaxSteps: 16,
      gtaoDirections: 2,
      gtaoSteps: 4
    });

    // Headroom returns (10 ms < 80% of 16.67 ms): smoothly restores back up to renderScale 1.0 and full ray budget.
    const restoredScales: number[] = [governor.allocation.renderScale];
    for (let phase = 0; phase < 12; phase += 1) {
      feed(520, 10);
      const scale = governor.allocation.renderScale;
      if (restoredScales[restoredScales.length - 1] !== scale) restoredScales.push(scale);
    }
    expect(restoredScales).toEqual([0.70, 0.78, 0.85, 0.92, 1.0]);
    expect(governor.rung).toBe(0);
    expect(governor.allocation.renderScale).toBe(1.0);
    expect(governor.allocation.reducedRayBudget).toBe(false);
    expect(activeRayBudgetFromState({ rung: governor.rung, decisions: governor.decisions })).toEqual({
      reducedRayBudget: false
    });
  });

  it("supports 'legacy' (6.0 trimmed-mean) and 'off' opt-out policies cleanly", () => {
    const off = new RuntimeQualityGovernor({ policy: "off", warmupFrames: 0, warmupMs: 0 });
    for (let i = 1; i <= 600; i += 1) {
      const step = off.sample({ nowMs: i * 35, rafDeltaMs: 35, cpuBodyMs: 4, gpuMs: 35 });
      expect(step.changed).toBe(false);
    }
    expect(off.rung).toBe(0);
    expect(off.allocation.renderScale).toBe(1.0);

    // Legacy 6.0 trimmed-mean ignores isolated vsync jitter that p95-120 reacts to.
    const legacy = new RuntimeQualityGovernor({ policy: "legacy", targetFrameMs: 16.67, warmupFrames: 0, warmupMs: 0 });
    let t = 0;
    for (let i = 0; i < 600; i += 1) {
      const ms = i % 12 === 11 ? 33.34 : 16.67;
      t += ms;
      legacy.sample({ nowMs: t, rafDeltaMs: ms, cpuBodyMs: 4 });
    }
    expect(legacy.rung).toBe(0);
  });
});

describe("6.1.3 SSR & WebGPU post GPU-fill optimizations", () => {
  it("optimizes ScreenSpaceReflectionPass with half-res tracing, projection-inverse caching, adaptive steps, and static temporal reuse", () => {
    const calls: Array<{ maxSteps: number; width: number; height: number }> = [];
    const createdTargets: RenderTarget[] = [];
    const makeTarget = (width: number, height: number): RenderTarget => ({
      id: createdTargets.length + 1,
      label: "rt",
      width,
      height,
      disposed: false,
      colorTexture: { id: "c", width, height, format: "rgba16f", colorSpace: "linear", disposed: false } as never,
      depthTexture: { id: "d", width, height, format: "depth24", disposed: false } as never,
      dispose() { (this as { disposed: boolean }).disposed = true; }
    });
    const device = {
      kind: "webgl2",
      createRenderTarget: (desc: { width: number; height: number }) => {
        const target = makeTarget(desc.width, desc.height);
        createdTargets.push(target);
        return target;
      },
      executeReflectionSurfaceSsr: (_src: RenderTarget, _norm: RenderTarget, out: RenderTarget, opts: { maxSteps: number }) => {
        calls.push({ maxSteps: opts.maxSteps, width: out.width, height: out.height });
      }
    } as unknown as RenderDevice;

    const pass = new ScreenSpaceReflectionPass(device, { width: 1280, height: 720, maxSteps: 32 });
    const sceneTarget = makeTarget(1280, 720);
    const normalMask = makeTarget(1280, 720);
    const proj = createPlanarProjectionMatrix(Math.PI / 3, 16 / 9, 0.1, 100);

    // Frame 1: half-res trace (640x360), adaptive step down to 16 with temporal history on >=900k px frame.
    const r1 = pass.execute({ scene: sceneTarget, normalMask, projection: proj, frame: 1, temporalHistoryAvailable: true });
    expect(r1.nativeDraws).toBe(1);
    expect(calls[0]).toEqual({ maxSteps: 16, width: 640, height: 360 });
    expect(pass.stats.halfResolution).toBe(true);

    // Frame 2: identical projection hits inverse cache; staticFrame reuses output with 0 draws and 0 target reallocations.
    const r2 = pass.execute({ scene: sceneTarget, normalMask, projection: proj, frame: 2, staticFrame: true, temporalHistoryAvailable: true });
    expect(r2.nativeDraws).toBe(0);
    expect(r2.target).toBe(r1.target);
    expect(createdTargets).toHaveLength(1);
    expect(pass.stats.projectionCacheHits).toBe(1);
    expect(pass.stats.temporalReusedFrames).toBe(1);

    pass.dispose();
    expect(createdTargets[0]!.disposed).toBe(true);
  });

  it("applies adaptive WebGPU SSR step budgets, materialGuides opt-out, and allocation-free uniform packing", () => {
    expect(resolveAdaptiveWebGPUSsrSteps({ pixelCount: 1280 * 720, hasTemporalHistory: true })).toBe(16);
    expect(resolveAdaptiveWebGPUSsrSteps({ pixelCount: 1920 * 1080 })).toBe(16);
    expect(resolveAdaptiveWebGPUSsrSteps({ pixelCount: 640 * 360, reducedRayBudget: true })).toBe(16);
    expect(resolveAdaptiveWebGPUSsrSteps({ pixelCount: 640 * 360 })).toBe(24);
    expect(resolveAdaptiveWebGPUSsrSteps({ pixelCount: 1920 * 1080, authoredSteps: 32 })).toBe(32);

    const plan = resolveWebGPUSsrTracePlan({ width: 1280, height: 720, guided: false, hasTemporalHistory: true });
    expect(plan).toEqual({
      traceWidth: 640,
      traceHeight: 360,
      halfResolution: true,
      steps: 16,
      temporalReuse: true,
      materialGuides: true
    });

    const optedOut = resolveWebGPUSsrOptions({ intensity: 0.6, materialGuides: false });
    expect(webgpuSsrCompositeUniforms(optedOut, undefined, true)[1]).toBe(0);
    expect(webgpuSsrCompositeUniforms(resolveWebGPUSsrOptions({ intensity: 0.6 }), undefined, true)[1]).toBe(1);

    const scratch = new Float32Array(SSR_TRACE_UNIFORM_BYTES / 4);
    const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const packed = packWebGPUSsrTraceUniformsInto(
      scratch,
      { projection: identity, inverseProjection: identity, far: 100, orthographic: false, clipRange: "zero-to-one", clearDepth: 0 },
      resolveWebGPUSsrOptions({ steps: 16 }),
      1280,
      720
    );
    expect(packed).toBe(scratch);
    expect(packed[32]).toBe(1280);
    expect(packed[33]).toBe(720);
    expect(packed[38]).toBe(16);

    // PostprocessExecution.withWebgpuSsrFrame adapts SSR steps under governor ray step-down.
    const webgpu = { kind: "webgpu" } as unknown as RenderDevice;
    const canvas = {};
    const state = ensureRuntimeQualityState(canvas);
    state.reducedRayBudget = true;
    bindRuntimeQualityDevice(webgpu, state);
    try {
      const camera = {
        viewMatrix: identity,
        projectionMatrix: identity,
        projectionMatrixInverse: identity,
        far: 100,
        projection: "perspective" as const,
        depth: { clipRange: "zero-to-one" as const, clearValue: 0 as const }
      };
      const planned = withWebgpuSsrFrame(
        webgpu,
        { v2: true, pipeline: { ssr: { intensity: 0.6, materialGuides: true }, taa: {} }, taa: {}, cameraFrame: camera } as never,
        { width: 1280, height: 720, depthTexture: {}, sampleCount: 1 } as never,
        [{ name: "ssr", options: { intensity: 0.6 } }] as never
      );
      expect(planned[0]!.options).toMatchObject({ steps: 16, materialGuides: true });
    } finally {
      clearRuntimeQualityState(canvas, webgpu);
    }
  });

  it("coalesces compatible WebGPU composite stages and reuses cached uniform/bind-group/descriptor resources cleanly", () => {
    const plan = planWebGPUPostCoalescing({
      passes: [
        { name: "bloom" },
        { name: "tone-mapping" },
        { name: "color-grade" }
      ],
      hasVignette: true,
      hasTaa: true
    });
    expect(plan.canFuseComposite).toBe(true);
    expect(plan.coalescedStages).toEqual(["bloom-composite", "tone-mapping", "color-grade", "vignette"]);
    expect(plan.passSplitsSaved).toBe(3);

    const wgsl = webgpuFusedCompositeFragment({ includeBloom: true, includeVignette: true });
    expect(wgsl).toContain("fn fs_fused_composite");
    expect(wgsl).toContain("u_bloom");
    expect(wgsl).toContain("vignette_intensity");

    const destroyed: string[] = [];
    const cache = new WebGPUPostUniformCache<{ id: string }, { group: number }>();
    const s1 = cache.acquireStaging("tone", 4);
    const s2 = cache.acquireStaging("tone", 4);
    expect(s1).toBe(s2);
    const b1 = cache.acquireUniformBuffer("tone", 16, () => ({ id: "buf-1" }));
    const b2 = cache.acquireUniformBuffer("tone", 16, () => ({ id: "buf-2" }));
    expect(b1).toBe(b2);
    const viewA = { tex: "A" };
    let createdGroups = 0;
    const g1 = cache.acquireBindGroup("tone", [b1, viewA], () => ({ group: ++createdGroups }));
    const g2 = cache.acquireBindGroup("tone", [b1, viewA], () => ({ group: ++createdGroups }));
    expect(g1).toBe(g2);
    expect(cache.stats()).toMatchObject({ bindGroupHits: 1, bindGroupMisses: 1, uniformBuffers: 1 });
    cache.dispose((buf) => destroyed.push(buf.id));
    expect(destroyed).toEqual(["buf-1"]);
    expect(cache.stats().uniformBuffers).toBe(0);

    // Descriptor pool reuses exact descriptor array on steady frames and allocates cleanly on change.
    const pool = new WebGPUPostDescriptorPool();
    const toneOpts = { operator: "aces" };
    const p1 = pool.packDescriptors([{ name: "tone-mapping", options: toneOpts }]);
    const p2 = pool.packDescriptors([{ name: "tone-mapping", options: toneOpts }]);
    expect(p2).toBe(p1);
    const p3 = pool.packDescriptors([{ name: "bloom", options: {} }, { name: "tone-mapping", options: toneOpts }]);
    expect(p3).not.toBe(p1);
    expect(p1).toHaveLength(1);
    expect(pool.packDepthRange({ near: 0.1, far: 100 })).toBe(pool.packDepthRange({ near: 0.1, far: 100 }));
  });
});

describe("6.1.3 transparent lazy async physics bootstrap", () => {
  it("physics.worldAsync() auto-preloads transparently without throwing or requiring manual preloadPhysics()", async () => {
    const world = await physics.worldAsync({ gravity: [0, -9.81, 0] });
    try {
      expect(isPhysicsPreloaded()).toBe(true);
      const body = world.createBody({ type: "dynamic", position: [0, 3, 0], shape: physics.sphere(0.5) });
      world.step(1 / 60);
      expect(body.position[1]).toBeLessThan(3);
    } finally {
      world.dispose();
    }
  });

  it("onDemandPhysics facade exposes ensureReady() to transparently await lazy Rapier load", async () => {
    let ready = false;
    const load = vi.fn(async () => { ready = true; });
    const real = {
      step: vi.fn(() => []),
      contacts: vi.fn(() => []),
      bodies: { has: () => true }
    } as never;
    const { facade } = createOnDemandPhysicsFacade({
      isReady: () => ready,
      load,
      failure: () => undefined,
      real: () => real,
      layers: undefined
    });
    const resolved = await (facade as unknown as { ensureReady(): Promise<unknown> }).ensureReady();
    expect(load).toHaveBeenCalledOnce();
    expect(resolved).toBe(real);
  });
});
