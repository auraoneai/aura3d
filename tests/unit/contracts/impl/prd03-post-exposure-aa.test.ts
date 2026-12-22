import { describe, expect, test, beforeEach } from "vitest";
import {
  effects,
  scene,
  camera,
  primitives,
  type AuraApp
} from "@aura3d/engine";
import { createProductionRuntimePostprocess } from "../../../../packages/engine/src/agent-api/compiler/postprocess";
import {
  collectPostSection,
  latestSubmittedPostprocess,
  Prd03PostSurface,
  recordAuthoredPostContext,
  resetAuthoredPostContext,
  resetSubmittedPostprocess
} from "../../../../packages/engine/src/agent-api/postBridge";
import { resolveQrFlags } from "@aura3d/engine-runtime/contracts";
import { QUALITY_TIERS, Renderer, resolvePostAntiAlias } from "@aura3d/rendering";

/**
 * PRD-03 Phase 1 — flag-on wiring on the legacy chain: exposure product
 * (§6.4), C-38 operator, real depth range (§6.11/CCR-03-1), tier AA
 * (§6.5/§7.2, never FXAA on MSAA), and the r185 FXAA variant submit.
 */

const flagOnContext = (output?: { exposure?: number; toneMapping?: "none" | "linear" | "reinhard" | "aces" | "agx" | "neutral" }) =>
  ({ flags: resolveQrFlags({ options: ["post"] }), options: { output } });
const flagOffContext = () =>
  ({ flags: resolveQrFlags({ options: { A3D_QR_POST: false } }), options: {} });

const snapshotWithEffects = () =>
  scene()
    .add(primitives.box({ name: "post subject" }))
    .add(effects.bloom({ intensity: 0.5, threshold: 0.3 }))
    .add(effects.colorGrade({ contrast: 1.1, saturation: 1.2, exposure: 1.04 }))
    .add(effects.antiAlias({ mode: "fxaa" }))
    .toJSON();

describe("resolvePostAntiAlias (§7.2)", () => {
  const velocity = { moving: 0, movingWithHistory: 0 };

  test("explicit modes", () => {
    const base = { renderPixels: 1_920 * 1_080, velocity };
    expect(resolvePostAntiAlias({ settings: QUALITY_TIERS.high, tier: "high", authored: "off", ...base }).mode).toBe("off");
    // E4: authored FXAA on an MSAA-capable tier is overridden by MSAA, reported.
    expect(resolvePostAntiAlias({ settings: QUALITY_TIERS.high, tier: "high", authored: "fxaa", ...base })).toEqual({ mode: "msaa", sampleCount: 4, reason: "FXAA_OVERRIDDEN_BY_MSAA" });
    // FXAA stays available where MSAA cannot run: the no-MSAA low tier, and
    // an MSAA tier blocked by the pixel guard.
    expect(resolvePostAntiAlias({ settings: QUALITY_TIERS.low, tier: "low", authored: "fxaa", ...base })).toEqual({ mode: "fxaa", sampleCount: 1 });
    expect(resolvePostAntiAlias({ settings: QUALITY_TIERS.high, tier: "high", authored: "fxaa", renderPixels: 3840 * 2160, velocity })).toEqual({ mode: "fxaa", sampleCount: 1 });
    expect(resolvePostAntiAlias({ settings: QUALITY_TIERS.high, tier: "high", authored: "smaa", ...base })).toEqual({ mode: "smaa", sampleCount: 1 });
    expect(resolvePostAntiAlias({ settings: QUALITY_TIERS.high, tier: "high", authored: "msaa", ...base })).toEqual({ mode: "msaa", sampleCount: 4 });
    // Static frame: every mover (none) has history → TAA allowed.
    expect(resolvePostAntiAlias({ settings: QUALITY_TIERS.high, tier: "high", authored: "taa", ...base })).toEqual({ mode: "taa", sampleCount: 1 });
  });

  test("explicit taa falls back when velocity coverage fails", () => {
    const input = { settings: QUALITY_TIERS.ultra, tier: "ultra" as const, authored: "taa" as const, renderPixels: 1_920 * 1_080, velocity: { moving: 3, movingWithHistory: 1 } };
    const resolved = resolvePostAntiAlias(input);
    expect(resolved.mode).toBe("msaa");
    expect(resolved.sampleCount).toBe(4);
    expect(resolved.reason).toBe("TAA_VELOCITY_COVERAGE");
  });

  test("pixel guard downgrades msaa to smaa above 2.4 Mpx", () => {
    const resolved = resolvePostAntiAlias({ settings: QUALITY_TIERS.high, tier: "high", authored: "msaa", renderPixels: 3840 * 2160, velocity });
    expect(resolved.mode).toBe("smaa");
    expect(resolved.sampleCount).toBe(1);
    expect(resolved.reason).toBe("msaa-pixel-guard");
  });

  test("auto: C-27 tier row drives the mode", () => {
    expect(resolvePostAntiAlias({ settings: QUALITY_TIERS.low, tier: "low", authored: "auto", renderPixels: 1_000_000, velocity }).mode).toBe("fxaa");
    // Medium and High draw a 4x target and never pick TAA by themselves, whatever the velocity coverage.
    for (const tier of ["medium", "high"] as const) {
      expect(QUALITY_TIERS[tier].postAntiAlias).toBe("none");
      for (const coverage of [velocity, { moving: 2, movingWithHistory: 0 }]) {
        expect(resolvePostAntiAlias({ settings: QUALITY_TIERS[tier], tier, authored: "auto", renderPixels: 1_000_000, velocity: coverage })).toEqual({ mode: "msaa", sampleCount: 4 });
      }
    }
    // CCR-03-4: the Ultra row resolves auto to TAA.
    for (const tier of ["ultra"] as const) {
      expect(QUALITY_TIERS[tier].postAntiAlias).toBe("taa");
      expect(resolvePostAntiAlias({ settings: QUALITY_TIERS[tier], tier, authored: "auto", renderPixels: 1_000_000, velocity })).toEqual({ mode: "taa", sampleCount: 1 });
      // Velocity-coverage failure → MSAA 4x fallback under the pixel guard, SMAA 1x above it, both reported.
      const failed = resolvePostAntiAlias({ settings: QUALITY_TIERS[tier], tier, authored: "auto", renderPixels: 1_000_000, velocity: { moving: 2, movingWithHistory: 0 } });
      expect(failed).toEqual({ mode: "msaa", sampleCount: 4, reason: "TAA_VELOCITY_COVERAGE" });
      const guarded = resolvePostAntiAlias({ settings: QUALITY_TIERS[tier], tier, authored: "auto", renderPixels: 3840 * 2160, velocity: { moving: 2, movingWithHistory: 0 } });
      expect(guarded).toEqual({ mode: "smaa", sampleCount: 1, reason: "TAA_VELOCITY_COVERAGE" });
      // A mount pinned to 4x keeps MSAA (Trap A), with the substitution reported.
      expect(resolvePostAntiAlias({ settings: QUALITY_TIERS[tier], tier, authored: "auto", renderPixels: 1_000_000, velocity, pinnedSampleCount: 4 }))
        .toEqual({ mode: "msaa", sampleCount: 4, reason: "MSAA_SAMPLE_COUNT_PINNED" });
    }
  });

  test("auto never selects taa for a postAntiAlias:none tier, even with full coverage", () => {
    const none = { ...QUALITY_TIERS.high, postAntiAlias: "none" as const };
    expect(resolvePostAntiAlias({ settings: none, tier: "high", authored: "auto", renderPixels: 1_000_000, velocity })).toEqual({ mode: "msaa", sampleCount: 4 });
    const resolved = resolvePostAntiAlias({ settings: none, tier: "high", authored: "auto", renderPixels: 3840 * 2160, velocity });
    expect(resolved.mode).toBe("smaa");
    expect(resolved.mode).not.toBe("taa");
  });

  test("invariant: FXAA never resolves on a multisampled forward target", () => {
    for (const tier of ["low", "medium", "high", "ultra"] as const) {
      for (const authored of ["auto", "msaa", "taa", "smaa", "fxaa", "off"] as const) {
        const resolved = resolvePostAntiAlias({ settings: QUALITY_TIERS[tier], tier, authored, renderPixels: 2_000_000, velocity: { moving: 1, movingWithHistory: 0 } });
        if (resolved.mode === "fxaa") expect(resolved.sampleCount).toBe(1);
        if (resolved.sampleCount === 4) expect(resolved.mode).not.toBe("fxaa");
      }
    }
  });
});

describe("compiler Phase-1 wiring (flag A3D_QR_POST)", () => {
  beforeEach(() => {
    resetSubmittedPostprocess();
    resetAuthoredPostContext();
  });

  test("flag on: exposure = output.exposure × colorGrade.exposure; operator from C-38 output", () => {
    recordAuthoredPostContext(flagOnContext({ exposure: 1.05, toneMapping: "agx" }));
    const options = createProductionRuntimePostprocess(snapshotWithEffects(), [], 320, 200);
    const toneMapping = options.toneMapping as { exposure: number; operator: string };
    expect(toneMapping.exposure).toBeCloseTo(1.05 * 1.04, 6);
    expect(toneMapping.operator).toBe("agx");
  });

  test("flag on: toneMapping.exposure === 1.05 for colorGrade({exposure:1.05})", () => {
    recordAuthoredPostContext(flagOnContext());
    const options = createProductionRuntimePostprocess(
      scene().add(effects.colorGrade({ exposure: 1.05 })).toJSON(),
      [],
      320,
      200
    );
    expect((options.toneMapping as { exposure: number }).exposure).toBeCloseTo(1.05, 6);
  });

  test("flag off: the grade's exposure reaches tone mapping (leftovers item 3), aces, no depthRange, legacy fxaa semantics", () => {
    recordAuthoredPostContext(flagOffContext());
    const options = createProductionRuntimePostprocess(snapshotWithEffects(), [], 320, 200);
    const toneMapping = options.toneMapping as { exposure: number; operator: string };
    const gradeExposure = (snapshotWithEffects().nodes.find((n) => (n as { effect?: string }).effect === "color-grade") as { exposure?: number } | undefined)?.exposure ?? 1;
    expect(toneMapping.exposure).toBeCloseTo(gradeExposure, 6);
    expect(toneMapping.operator).toBe("aces");
    expect(options.depthRange).toBeUndefined();
    expect(options.sampleCount).toBeUndefined();
    expect(options.fxaa).toEqual({});
  });

  test("flag on: authored fxaa on the default high tier is overridden by MSAA (E4)", () => {
    recordAuthoredPostContext(flagOnContext());
    const options = createProductionRuntimePostprocess(snapshotWithEffects(), [], 320, 200);
    expect(options.fxaa).toBeUndefined();
    expect(options.sampleCount).toBe(4);
    expect(latestSubmittedPostprocess()?.authored.resolvedAntiAlias).toMatchObject({
      mode: "msaa",
      sampleCount: 4,
      reason: "FXAA_OVERRIDDEN_BY_MSAA"
    });
  });

  test("flag on: no antiAlias node still resolves the tier AA (E4 auto-resolve, high → msaa 4x)", () => {
    recordAuthoredPostContext(flagOnContext());
    const options = createProductionRuntimePostprocess(
      scene().add(effects.bloom({ intensity: 0.5 })).toJSON(),
      [],
      1280,
      720
    );
    expect(options.sampleCount).toBe(4);
    expect(options.fxaa).toBeUndefined();
    expect(options.taa).toBeUndefined();
    expect(options.temporal).toBeUndefined();
    expect(latestSubmittedPostprocess()?.authored.resolvedAntiAlias).toEqual({ mode: "msaa", sampleCount: 4 });
  });

  test("flag on: antiAlias node without authored mode resolves via the tier row (high → msaa 4x, no fxaa)", () => {
    recordAuthoredPostContext(flagOnContext());
    const options = createProductionRuntimePostprocess(
      scene().add(effects.antiAlias()).toJSON(),
      [],
      1280,
      720
    );
    expect(options.sampleCount).toBe(4);
    expect(options.fxaa).toBeUndefined();
    expect((options.pipeline as { antiAliasing?: string }).antiAliasing).toBe("msaa");
    expect(latestSubmittedPostprocess()?.authored.resolvedAntiAlias).toEqual({ mode: "msaa", sampleCount: 4 });
  });

  test("flag on: requested TAA over unsupported temporal geometry at High falls back to MSAA 4x with the coverage reason", () => {
    recordAuthoredPostContext(flagOnContext());
    const options = createProductionRuntimePostprocess(scene().add(effects.antiAlias({ mode: "taa" })).toJSON(), [], 1280, 720, false);
    expect(options.sampleCount).toBe(4);
    expect(options.taa).toBeUndefined();
    expect(latestSubmittedPostprocess()?.authored.resolvedAntiAlias).toEqual({ mode: "msaa", sampleCount: 4, reason: "TAA_VELOCITY_COVERAGE" });
  });

  test.each([
    {
      label: "auto on ultra",
      tier: "ultra" as const,
      snapshot: () => scene().add(primitives.box()).toJSON()
    },
    {
      label: "authored TAA",
      tier: "high" as const,
      snapshot: () => scene().add(primitives.box()).add(effects.antiAlias({ mode: "taa" })).toJSON()
    }
  ])("$label keeps temporal seeding requested when coverage is unknown", ({ tier, snapshot }) => {
    const context = flagOnContext();
    recordAuthoredPostContext(context);
    const surface = new Prd03PostSurface(context.flags);
    try {
      surface.setQualityTier(tier);
      const options = createProductionRuntimePostprocess(snapshot(), [], 320, 200);
      const pipeline = options.pipeline as { readonly antiAliasing?: string; readonly taa?: unknown } | undefined;
      const post = collectPostSection({} as AuraApp);
      expect(post.velocityCoverage?.available).toBe(false);
      expect(post.antiAlias).toMatchObject({ mode: "taa", sampleCount: 1, tier });
      expect(post.temporalRequested).toBe(true);
      expect(options.temporal).toEqual(expect.objectContaining({ sceneKey: expect.any(String) }));
      expect(options.taa).toEqual({ blend: 0.9 });
      expect(pipeline?.antiAliasing).toBe("taa");
      expect(pipeline?.taa).toBeDefined();
    } finally {
      surface.dispose();
    }
  });

  test("unsupported temporal inputs keep their existing AA fallback", () => {
    recordAuthoredPostContext(flagOnContext());
    const options = createProductionRuntimePostprocess(
      scene().add(primitives.box()).add(effects.antiAlias({ mode: "taa" })).toJSON(),
      [], 320, 200, false
    );
    const pipeline = options.pipeline as { readonly antiAliasing?: string; readonly taa?: unknown } | undefined;
    expect(latestSubmittedPostprocess()?.authored.resolvedAntiAlias).toEqual({
      mode: "msaa", sampleCount: 4, reason: "TAA_VELOCITY_COVERAGE"
    });
    expect(latestSubmittedPostprocess()?.temporalRequested).toBe(false);
    expect(options.temporal).toBeUndefined();
    expect(options.taa).toBeUndefined();
    expect(pipeline?.antiAliasing).toBe("msaa");
    expect(pipeline?.taa).toBeUndefined();
  });

  test("flag on: real camera depth range reaches the options (CCR-03-1)", () => {
    recordAuthoredPostContext(flagOnContext());
    const defaults = createProductionRuntimePostprocess(snapshotWithEffects(), [], 320, 200);
    expect(defaults.depthRange).toEqual({ near: 0.05, far: 100, projection: "perspective" });
    const custom = createProductionRuntimePostprocess(
      scene().camera(camera.perspective({ near: 0.5, far: 250 })).add(effects.bloom()).toJSON(),
      [],
      320,
      200
    );
    expect(custom.depthRange).toEqual({ near: 0.5, far: 250, projection: "perspective" });
    const ortho = createProductionRuntimePostprocess(
      scene().camera(camera.orthographic({ near: 0.5, far: 250 })).add(effects.bloom()).toJSON(),
      [],
      320,
      200
    );
    expect(ortho.depthRange?.projection).toBe("orthographic");
  });

  test("flag on: output.toneMapping 'none' disables the tone-mapping pass", () => {
    recordAuthoredPostContext(flagOnContext({ toneMapping: "none" }));
    const options = createProductionRuntimePostprocess(snapshotWithEffects(), [], 320, 200);
    expect(options.toneMapping).toBe(false);
  });

  test("post section reports the tier-AA resolution", () => {
    recordAuthoredPostContext(flagOnContext());
    createProductionRuntimePostprocess(snapshotWithEffects(), [], 320, 200);
    const post = collectPostSection({} as AuraApp);
    // The authored FXAA on an MSAA-capable tier is overridden by MSAA (E4).
    expect(post.antiAlias).toMatchObject({ mode: "msaa", sampleCount: 4, tier: "high" });
  });
});

describe("depthRange forwarding (CCR-03-1)", () => {
  test("executePostprocess forwards { near, far } into presentLdrPostprocess", async () => {
    const renderer = await Renderer.create({ backend: "mock", width: 3, height: 2, clearColor: [0.2, 0.3, 0.4, 1] });
    const received: ({ near: number; far: number } | undefined)[] = [];
    renderer.device.presentLdrPostprocess = (source, options) => {
      received.push(options.depthRange);
      renderer.device.presentRenderTarget?.(source);
    };
    renderer.render({
      renderItems: [],
      postprocess: {
        targetFormat: "rgba8",
        toneMapping: { exposure: 1, operator: "aces" },
        depthRange: { near: 0.05, far: 100, projection: "perspective" }
      }
    });
    expect(received).toEqual([{ near: 0.05, far: 100 }]);
    renderer.dispose();
  });
});
