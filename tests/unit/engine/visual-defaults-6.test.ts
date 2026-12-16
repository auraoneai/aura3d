import { afterEach, describe, expect, it } from "vitest";
import { effects, lights, material, primitives, scene } from "@aura3d/engine";
import type { AuraSceneSnapshot } from "../../../packages/engine/src/agent-api/nodes/types";
import {
  DEFAULT_AMBIENT_OCCLUSION_NODE,
  defaultAmbientOcclusionNode,
  isVisualDefaultNode,
  parseVisualDefaultsQuery,
  recordSceneGlossiness,
  resolveVisualDefaults,
  sceneGlossinessOf,
  setVisualDefaults,
  visualDefaultsDirectPathBlockers,
  visualDefaultsFor,
  visualDefaultsReport,
  withVisualDefaultEffects
} from "../../../packages/engine/src/agent-api/app/visualDefaults";
import { resolveShadowSystemConfig } from "../../../packages/engine/src/agent-api/compiler/shadows";
import { collectPrd02Lights } from "../../../packages/engine/src/agent-api/compiler/lights";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { createProductionRuntimePostprocess } from "../../../packages/engine/src/agent-api/compiler/postprocess";
import { latestSubmittedPostprocess, recordAuthoredPostContext } from "../../../packages/engine/src/agent-api/postBridge";
import {
  RUNTIME_QUALITY_LADDER,
  RuntimeQualityGovernor,
  clearRuntimeQualityState,
  compareRuntimeQualityPolicies,
  ensureRuntimeQualityState,
  type RuntimeQualityRungAllocation,
  type RuntimeQualitySample
} from "../../../packages/rendering/src/quality/RuntimeQualityGovernor";

/**
 * 6.0: the 5.8/5.9 visual capabilities are opt-out. Pure decisions only; the rendered and frame-cost proof runs on a
 * real GPU (Daytona Mac) outside the unit suite.
 */

const box = () => primitives.box({ name: "box", material: material.pbr({ color: "#c08040" }) });
const chrome = () => primitives.sphere({ name: "chrome", material: material.metal({ color: "#c0c0c0" }) });
const sunScene = (shadow: Record<string, unknown> | true = true) =>
  scene().add(box()).add(lights.directional({ position: [4, 8, 2], intensity: 3, shadow } as never)).toJSON();

describe("6.0 visual defaults: tier -> enabled set", () => {
  const enabled = (tier: "low" | "medium" | "high" | "ultra", quality?: "auto" | "production" | "safe-basic" | "cinematic") => {
    const d = resolveVisualDefaults({ quality, options: {}, tier });
    return { ambientOcclusion: d.ambientOcclusion, screenSpaceReflections: d.screenSpaceReflections, contactHardeningShadows: d.contactHardeningShadows, bloom: d.bloom, grade: d.grade };
  };

  it("low: none; medium: AO, bloom, grade; high and ultra: all five", () => {
    expect(enabled("low")).toEqual({ ambientOcclusion: false, screenSpaceReflections: false, contactHardeningShadows: false, bloom: false, grade: false });
    expect(enabled("medium")).toEqual({ ambientOcclusion: true, screenSpaceReflections: false, contactHardeningShadows: false, bloom: true, grade: true });
    expect(enabled("high")).toEqual({ ambientOcclusion: true, screenSpaceReflections: true, contactHardeningShadows: true, bloom: true, grade: true });
    expect(enabled("ultra")).toEqual(enabled("high"));
  });

  it("production and cinematic get the tier set; safe-basic gets none and says why", () => {
    expect(enabled("high", "production")).toEqual(enabled("high"));
    expect(enabled("high", "cinematic")).toEqual(enabled("high"));
    const safe = resolveVisualDefaults({ quality: "safe-basic", options: {}, tier: "high" });
    expect(safe.ambientOcclusion || safe.screenSpaceReflections || safe.contactHardeningShadows || safe.bloom || safe.grade).toBe(false);
    expect(safe.tierOff.map((entry) => entry.reason)).toEqual(Array(5).fill('quality "safe-basic" renders on the direct path'));
  });

  it("an explicit renderer.quality tier decides; auto on a fine pointer is high", () => {
    expect(resolveVisualDefaults({ quality: "auto", options: { renderer: { quality: "low" } } }).tier).toBe("low");
    expect(resolveVisualDefaults({ quality: "auto", options: { renderer: { quality: { tier: "medium" } } } as never }).tier).toBe("medium");
    expect(resolveVisualDefaults({ quality: "auto", options: {} }).tier).toBe("high");
  });

  it("compat.post 3.0 (legacy chain, no tier gating) gets none", () => {
    const legacy = resolveVisualDefaults({ quality: "auto", options: { compat: { post: "3.0" } }, tier: "ultra" });
    expect(legacy.ambientOcclusion || legacy.screenSpaceReflections || legacy.contactHardeningShadows).toBe(false);
  });
});

describe("6.0 visual defaults: an explicit app setting always wins", () => {
  it("effects: false turns every default off; one key turns one off", () => {
    const none = resolveVisualDefaults({ quality: "auto", options: { effects: false }, tier: "ultra" });
    expect(none.optedOut).toEqual(["ambientOcclusion", "screenSpaceReflections", "contactHardeningShadows", "bloom", "grade"]);
    expect(none.ambientOcclusion || none.screenSpaceReflections || none.contactHardeningShadows || none.bloom || none.grade).toBe(false);
    const noAo = resolveVisualDefaults({ quality: "auto", options: { effects: { ambientOcclusion: false } }, tier: "high" });
    expect(noAo).toMatchObject({ ambientOcclusion: false, screenSpaceReflections: true, contactHardeningShadows: true, bloom: true, grade: true, optedOut: ["ambientOcclusion"] });
    const noPost = resolveVisualDefaults({ quality: "auto", options: { effects: { bloom: false, grade: false } }, tier: "high" });
    expect(noPost).toMatchObject({ bloom: false, grade: false, ambientOcclusion: true, optedOut: ["bloom", "grade"] });
  });

  it("an invalid effects value throws EFFECTS_OPTION_INVALID", () => {
    expect(() => resolveVisualDefaults({ quality: "auto", options: { effects: { ao: false } } })).toThrow(/EFFECTS_OPTION_INVALID: unknown effects.ao/);
    expect(() => resolveVisualDefaults({ quality: "auto", options: { effects: "off" } })).toThrow(/EFFECTS_OPTION_INVALID/);
    expect(() => resolveVisualDefaults({ quality: "auto", options: { effects: { ambientOcclusion: 0 } } })).toThrow(/must be a boolean/);
  });

  it("the post defaults are a direct-path blocker only while they add a stage", () => {
    expect(visualDefaultsDirectPathBlockers(resolveVisualDefaults({ quality: "auto", options: {}, tier: "high" }))[0]).toContain("ambient occlusion, screen-space reflections, bloom, grade");
    expect(visualDefaultsDirectPathBlockers(resolveVisualDefaults({ quality: "auto", options: { effects: false }, tier: "high" }))).toEqual([]);
    expect(visualDefaultsDirectPathBlockers(resolveVisualDefaults({ quality: "auto", options: {}, tier: "low" }))).toEqual([]);
  });
});

describe("6.0 visual defaults: ?aura3d-defaults= switch (same-build A/B)", () => {
  it("off turns every default off; a minus list turns some off; on or absent changes nothing", () => {
    expect(parseVisualDefaultsQuery("?aura3d-defaults=off")?.off).toEqual(["ambientOcclusion", "screenSpaceReflections", "contactHardeningShadows", "bloom", "grade"]);
    expect(parseVisualDefaultsQuery("?x=1&aura3d-defaults=-ao,-ssr")).toEqual({ value: "-ao,-ssr", off: ["ambientOcclusion", "screenSpaceReflections"], ignored: [] });
    expect(parseVisualDefaultsQuery("?aura3d-defaults=-ch,no-bloom,-grade,-bogus,ao")).toEqual({ value: "-ch,no-bloom,-grade,-bogus,ao", off: ["contactHardeningShadows", "bloom", "grade"], ignored: ["-bogus", "ao"] });
    expect(parseVisualDefaultsQuery("?aura3d-defaults=on")?.off).toEqual([]);
    expect(parseVisualDefaultsQuery("?autoplay=1")).toBeUndefined();
    expect(parseVisualDefaultsQuery(null)).toBeUndefined();
  });

  it("the switch is reported apart from app opt-outs and never turns a default on", () => {
    const d = resolveVisualDefaults({ quality: "auto", options: { effects: { grade: false } }, tier: "high", search: "?aura3d-defaults=-ao,-grade" });
    expect(d).toMatchObject({ ambientOcclusion: false, grade: false, bloom: true, optedOut: ["grade"], queryOff: ["ambientOcclusion"], query: { value: "-ao,-grade", ignored: [] } });
    const off = resolveVisualDefaults({ quality: "auto", options: {}, tier: "high", search: "?aura3d-defaults=off" });
    expect(visualDefaultsReport(off)).toMatchObject({ enabled: [], queryOff: ["ambientOcclusion", "screenSpaceReflections", "contactHardeningShadows", "bloom", "grade"] });
    expect(visualDefaultsDirectPathBlockers(off)).toEqual([]);
    const low = resolveVisualDefaults({ quality: "auto", options: {}, tier: "low", search: "?aura3d-defaults=on" });
    expect(low.ambientOcclusion || low.bloom).toBe(false);
  });
});

describe("6.0 visual defaults: default effect nodes", () => {
  const canvas = {};
  afterEach(() => {
    setVisualDefaults(canvas, undefined);
    recordSceneGlossiness(canvas, undefined);
    clearRuntimeQualityState(canvas);
  });
  const effectNames = (snapshot: AuraSceneSnapshot) => snapshot.nodes.filter((node) => node.kind === "effect").map((node) => (node as { effect: string }).effect);

  it("adds AO, bloom, grade and vignette to a matte scene; SSR only joins when a surface is glossy", () => {
    const plain = scene().add(box()).toJSON();
    expect(withVisualDefaultEffects(plain, canvas)).toBe(plain);
    setVisualDefaults(canvas, resolveVisualDefaults({ quality: "auto", options: {}, tier: "high" }));
    const withDefaults = withVisualDefaultEffects(plain, canvas);
    expect(effectNames(withDefaults)).toEqual(["ambient-occlusion", "bloom", "color-grade", "vignette"]);
    expect(withDefaults.nodes.filter(isVisualDefaultNode)).toHaveLength(4);
    expect(visualDefaultsReport(visualDefaultsFor(canvas)!, canvas).contentOff).toEqual([
      { feature: "screenSpaceReflections", reason: "no glossy surface (roughness <= 0.35, or metallic with roughness <= 0.5) among 1 surfaces" }
    ]);
    // Memoised: the per-frame compile gets the same object.
    expect(withVisualDefaultEffects(plain, canvas)).toBe(withDefaults);
    const glossy = scene().add(box()).add(chrome()).toJSON();
    const ssr = withVisualDefaultEffects(glossy, canvas).nodes.find((node) => node.kind === "effect" && node.effect === "screen-space-reflections");
    expect(ssr).toMatchObject({ name: "aura default screen space reflections", intensity: 0.6, roughness: 0.12 });
  });

  it("the decoded GLB materials the mount records decide SSR (a matte snapshot with a glossy GLB gets it)", () => {
    setVisualDefaults(canvas, resolveVisualDefaults({ quality: "auto", options: {}, tier: "high" }));
    const glbMaterials = [{ roughness: 0.9, metallic: 0 }, { getParameter: (name: string) => (name === "u_roughness" ? 0.4 : 1) }, { roughness: 0.8 }];
    expect(sceneGlossinessOf(glbMaterials)).toEqual({ glossy: true, roughness: 0.4, glossySurfaces: 1, surfaces: 3 });
    recordSceneGlossiness(canvas, sceneGlossinessOf(glbMaterials));
    const plain = scene().add(box()).toJSON();
    expect(effectNames(withVisualDefaultEffects(plain, canvas))).toContain("screen-space-reflections");
    recordSceneGlossiness(canvas, sceneGlossinessOf([{ roughness: 0.7 }]));
    expect(effectNames(withVisualDefaultEffects(plain, canvas))).not.toContain("screen-space-reflections");
    // A glossy node in the snapshot (added after mount) still counts.
    expect(effectNames(withVisualDefaultEffects(scene().add(chrome()).toJSON(), canvas))).toContain("screen-space-reflections");
  });

  it("an authored AO, contact occlusion, SSR, bloom or grade node wins, and so does a look's post preset stage", () => {
    setVisualDefaults(canvas, resolveVisualDefaults({ quality: "auto", options: {}, tier: "high" }));
    const authoredAo = scene().add(chrome()).add(effects.ambientOcclusion({ intensity: 0.2 })).toJSON();
    expect(withVisualDefaultEffects(authoredAo, canvas).nodes.filter(isVisualDefaultNode).map((node) => (node as { effect: string }).effect))
      .toEqual(["screen-space-reflections", "bloom", "color-grade", "vignette"]);
    const contact = scene().add(chrome()).add(effects.contactOcclusion()).add(effects.screenSpaceReflections({ intensity: 0.8 }))
      .add(effects.bloom({ intensity: 0.5 })).add(effects.colorGrade({ contrast: 1.2 })).toJSON();
    expect(withVisualDefaultEffects(contact, canvas)).toBe(contact);
    expect(visualDefaultsReport(visualDefaultsFor(canvas)!, canvas).contentOff.map((entry) => entry.feature))
      .toEqual(["ambientOcclusion", "screenSpaceReflections", "bloom", "grade"]);
    const plain = scene().add(box()).toJSON();
    expect(effectNames(withVisualDefaultEffects(plain, canvas, ["bloom", "ambient-occlusion", "color-grade"]))).toEqual([]);
  });

  it("bloom and grade stay off for display-referred output (toneMapping none, or an output LUT)", () => {
    setVisualDefaults(canvas, resolveVisualDefaults({ quality: "auto", options: {}, tier: "high" }));
    const plain = scene().add(box()).toJSON();
    expect(effectNames(withVisualDefaultEffects(plain, canvas, [], { toneMapping: "none" }))).toEqual(["ambient-occlusion"]);
    expect(effectNames(withVisualDefaultEffects(scene().add(box()).toJSON(), canvas, [], { lut: { size: 16 } }))).toEqual(["ambient-occlusion"]);
  });

  it("the default AO is full strength with a radius scaled to the framing distance", () => {
    expect(DEFAULT_AMBIENT_OCCLUSION_NODE).toMatchObject({ effect: "ambient-occlusion", intensity: 1, radius: 0.8, falloff: 0.7, postAuthored: ["intensity", "radius", "falloff"] });
    expect(defaultAmbientOcclusionNode(2).radius).toBe(0.4);
    expect(defaultAmbientOcclusionNode(25).radius).toBe(2);
    expect(defaultAmbientOcclusionNode(400).radius).toBe(3);
    setVisualDefaults(canvas, resolveVisualDefaults({ quality: "auto", options: {}, tier: "medium" }));
    const far = scene().camera({ mode: "orbit", position: [0, 15, 20], target: [0, 0, 0] } as never).add(box()).toJSON();
    expect(withVisualDefaultEffects(far, canvas).nodes.find((node) => node.kind === "effect" && node.effect === "ambient-occlusion")).toMatchObject({ radius: 2 });
  });

  it("a governor step that drops the default AO removes its node; the others stay", () => {
    setVisualDefaults(canvas, resolveVisualDefaults({ quality: "auto", options: {}, tier: "high" }));
    const state = ensureRuntimeQualityState(canvas);
    state.defaultAmbientOcclusion = false;
    const plain = scene().add(chrome()).toJSON();
    expect(effectNames(withVisualDefaultEffects(plain, canvas))).toEqual(["screen-space-reflections", "bloom", "color-grade", "vignette"]);
  });

  it("the diagnostics report names what the governor stepped down", () => {
    const defaults = resolveVisualDefaults({ quality: "auto", options: { effects: { screenSpaceReflections: true } }, tier: "high" });
    setVisualDefaults(canvas, defaults);
    expect(visualDefaultsReport(defaults, canvas)).toMatchObject({ tier: "high", enabled: ["ambientOcclusion", "screenSpaceReflections", "contactHardeningShadows", "bloom", "grade"], steppedDown: [], queryOff: [] });
    expect(visualDefaultsReport(defaults, canvas).governor).toBeUndefined();
    const state = ensureRuntimeQualityState(canvas);
    state.rung = 2;
    expect(visualDefaultsReport(defaults, canvas).governor).toEqual({ rung: 2, decisions: [] });
    state.defaultContactHardening = false;
    state.postTier = "medium";
    expect(visualDefaultsReport(defaults, canvas).steppedDown).toEqual(["contactHardeningShadows", "screenSpaceReflections"]);
    state.defaultAmbientOcclusion = false;
    expect(visualDefaultsReport(defaults, canvas).steppedDown).toEqual(["contactHardeningShadows", "screenSpaceReflections", "ambientOcclusion"]);
    const ineffective = [{ rung: 1 as const, steppedAtMs: 8000, revertedAtMs: 11200, beforeMs: 21.1, afterMs: 20.9 }];
    state.ineffective = ineffective;
    expect(visualDefaultsReport(defaults, canvas).governor).toMatchObject({ rung: 2, ineffective });
  });
});

describe("6.0 visual defaults: the post bag the frame submits", () => {
  const compile = (options: Record<string, unknown>, snapshot: AuraSceneSnapshot = scene().add(box()).toJSON()) => {
    const canvas = { width: 640, height: 360 };
    recordAuthoredPostContext({ flags: resolveQrFlags({}), options }, { canvas } as never);
    setVisualDefaults(canvas, resolveVisualDefaults({ quality: "auto", options, tier: "high" }));
    const post = createProductionRuntimePostprocess(snapshot, [], 640, 360, true, { canvas: canvas as never });
    return { pipeline: post.pipeline as { ao?: unknown; ssr?: unknown } | undefined, authored: latestSubmittedPostprocess()!.authored };
  };

  it("a matte scene on high gets GTAO, bloom and the grade, reported as defaults rather than authored", () => {
    const { pipeline, authored } = compile({});
    expect(pipeline?.ao).toMatchObject({ intensity: 1, falloff: 0.7, directions: 4, halfRes: true });
    expect(pipeline?.ssr).toBeUndefined();
    expect((pipeline as { bloom?: unknown } | undefined)?.bloom).toMatchObject({ threshold: 1, intensity: 0.3 });
    expect((pipeline as { grade?: unknown } | undefined)?.grade).toMatchObject({ contrast: 1.1, saturation: 1.05, vibrance: 0.15 });
    expect(authored.ambientOcclusion).toBe(false);
    expect(authored.ssr).toBe(false);
    expect(authored.bloom).toBe(false);
    expect(authored.colorGrade).toBe(false);
  });

  it("a glossy scene gets the SSR stage with its roughness hint", () => {
    const { pipeline } = compile({}, scene().add(box()).add(chrome()).toJSON());
    expect(pipeline?.ssr).toMatchObject({ intensity: 0.6, roughness: 0.12 });
  });

  it("effects: false submits none of the stages", () => {
    const { pipeline } = compile({ effects: false }, scene().add(chrome()).toJSON());
    expect(pipeline?.ao).toBeUndefined();
    expect(pipeline?.ssr).toBeUndefined();
    expect((pipeline as { bloom?: unknown } | undefined)?.bloom).toBeUndefined();
    expect((pipeline as { grade?: unknown } | undefined)?.grade).toBeUndefined();
  });
});

describe("6.0 visual defaults: contact-hardening sun shadows", () => {
  const config = (snapshot: AuraSceneSnapshot, contactHardeningDefault?: boolean) =>
    resolveShadowSystemConfig(snapshot, collectPrd02Lights(snapshot).descriptors, "high", contactHardeningDefault === undefined ? {} : { contactHardeningDefault });

  it("a shadowed sun gets a defaulted contact-hardening shadow only when asked", () => {
    expect(config(sunScene()).contactHardening).toBeUndefined();
    expect(config(sunScene(), true).contactHardening).toEqual({ lightSize: 0.05, defaulted: true });
    expect(config(sunScene({ lightSize: 0.1 }), true).contactHardening).toEqual({ lightSize: 0.1, defaulted: true });
  });

  it("an authored contactHardening (true or false) or a hard filter wins over the default", () => {
    expect(config(sunScene({ contactHardening: false }), true).contactHardening).toBeUndefined();
    expect(config(sunScene({ contactHardening: true, lightSize: 0.2 }), true).contactHardening).toEqual({ lightSize: 0.2 });
    expect(config(sunScene({ filter: "hard" }), true).contactHardening).toBeUndefined();
  });
});

describe("6.0 visual defaults: governor step-down order (most expensive first)", () => {
  const stepDownSequence = (): RuntimeQualityRungAllocation[] => {
    const gov = new RuntimeQualityGovernor({ mountTier: "high", policy: "p95" });
    const seen: RuntimeQualityRungAllocation[] = [gov.allocation];
    let now = 0;
    for (let frame = 0; frame < 20000 && gov.rung < 4; frame += 1) {
      // Each rung saves 2 ms (an effective step) while the frame stays over budget.
      const ms = 30 - gov.rung * 2;
      now += ms;
      const step = gov.sample({ nowMs: now, rafDeltaMs: ms, cpuBodyMs: 8, gpuMs: ms });
      if (step.changed) seen.push(step.allocation);
    }
    return seen;
  };

  it("p95 ladder: contact hardening first, then SSR (post medium), then render scale, then the default AO", () => {
    const seen = stepDownSequence();
    expect(seen.map((allocation) => allocation.rung)).toEqual([0, 1, 2, 3, 4]);
    expect(seen.map((allocation) => allocation.defaultContactHardening !== false)).toEqual([true, false, false, false, false]);
    expect(seen.map((allocation) => allocation.maxPostTier)).toEqual(["ultra", "ultra", "medium", "medium", "medium"]);
    expect(seen.map((allocation) => allocation.renderScale)).toEqual([1, 1, 1, 0.85, 0.85]);
    expect(seen.map((allocation) => allocation.defaultAmbientOcclusion !== false)).toEqual([true, true, true, true, false]);
  });

  it("thermal ladder: contact hardening off from rung 1, default AO off from rung 3", () => {
    expect(RUNTIME_QUALITY_LADDER.map((allocation) => allocation.defaultContactHardening)).toEqual([true, false, false, false, false]);
    expect(RUNTIME_QUALITY_LADDER.map((allocation) => allocation.defaultAmbientOcclusion)).toEqual([true, true, true, false, false]);
  });
});

describe("6.0: content-gated sub-flags are on by default", () => {
  it("transmission, runtime decals and glTF LOD resolve on with no source, and an explicit false wins", () => {
    const flags = resolveQrFlags({});
    expect(flags.on("A3D_QR_MATERIALS_TRANSMISSION")).toBe(true);
    expect(flags.on("A3D_QR_VFX_DECALS")).toBe(true);
    expect(flags.on("A3D_QR_ASSETS_LOD")).toBe(true);
    expect(resolveQrFlags({ options: { A3D_QR_MATERIALS_TRANSMISSION: false } }).on("A3D_QR_MATERIALS_TRANSMISSION")).toBe(false);
    expect(resolveQrFlags({ options: "none" }).on("A3D_QR_MATERIALS_TRANSMISSION")).toBe(false);
  });
});

it("restores the correct effective defaults when canvases share snapshots or switch back to a cached scene", () => {
  const plain = scene().add(box()).add(effects.bloom()).toJSON();
  const glossy = scene().add(chrome()).toJSON();
  const defaults = resolveVisualDefaults({ quality: "auto", options: {}, tier: "high" });
  const a = {}, b = {};
  setVisualDefaults(a, defaults);
  setVisualDefaults(b, defaults);
  withVisualDefaultEffects(plain, a);
  withVisualDefaultEffects(glossy, b);
  expect(visualDefaultsReport(defaults, b).effective).toContain("screenSpaceReflections");
  withVisualDefaultEffects(plain, b);
  expect(visualDefaultsReport(defaults, b).effective).toEqual(["ambientOcclusion", "contactHardeningShadows", "grade"]);
  expect(visualDefaultsReport(defaults, b)).toEqual(visualDefaultsReport(defaults, a));
  setVisualDefaults(b, undefined);
  expect(visualDefaultsReport(defaults, b).contentOff).toEqual([]);
});

describe("WP23: 120-frame p95 policy vs 90-frame trimmed-mean governor comparison", () => {
  const openLoopSamples = (count: number, msAt: (i: number) => number): RuntimeQualitySample[] => {
    let nowMs = 0;
    return Array.from({ length: count }, (_, i) => {
      const ms = msAt(i);
      nowMs += ms;
      return { nowMs, rafDeltaMs: ms, cpuBodyMs: 6 };
    });
  };

  it("compares both policies on identical 60 Hz vsync jitter traces", () => {
    const samples = openLoopSamples(1200, (i) => (i % 12 === 11 ? 33.34 : 16.67));
    const cmp = compareRuntimeQualityPolicies(samples, { mountTier: "high", targetFrameMs: 16.67, warmupFrames: 0, warmupMs: 0 });
    // Trimmed-mean 90-frame policy trims the tail and stays at rung 0; 120-frame nearest-rank p95 sees 33.34 > 16.67.
    expect(cmp.trimmedMean90.finalRung).toBe(0);
    expect(cmp.trimmedMean90.decisions).toEqual([]);
    expect(cmp.p95Window120.stepDownCount).toBeGreaterThanOrEqual(1);
    expect(cmp.p95Window120.stats.windowFrames).toBe(120);
    expect(cmp.p95Window120.stats.evaluatedWindows).toBeGreaterThan(0);
  });

  it("achieves >=99% 120-frame within-budget windows after closed-loop relief and recovers in reverse stack order", () => {
    let nowMs = 0;
    const closedLoop = {
      count: 6600,
      sampleAt(index: number, rung: number): RuntimeQualitySample {
        if (index === 0) nowMs = 0;
        // Phase 1 (0..1800): GPU-bound overload (25 ms at rung 0, relieved to 15 ms at rung >= 1)
        // Phase 2 (1800..6600): thermal recovery / light scene (11 ms < 80% of 16.67 ms = 13.336 ms)
        const ms = index < 1800 ? (rung === 0 ? 25 : 15) : 11;
        nowMs += ms;
        return { nowMs, rafDeltaMs: ms, cpuBodyMs: 5, gpuMs: ms };
      }
    };

    const cmp = compareRuntimeQualityPolicies(closedLoop, { mountTier: "high", targetFrameMs: 16.67, warmupFrames: 0, warmupMs: 0 });
    expect(cmp.trimmedMean90.stepDownCount).toBeGreaterThanOrEqual(1);
    expect(cmp.trimmedMean90.finalRung).toBe(0);
    expect(cmp.p95Window120.stepDownCount).toBe(1);
    expect(cmp.p95Window120.stepUpCount).toBe(1);
    expect(cmp.p95Window120.finalRung).toBe(0);
    expect(cmp.p95Window120.decisions.map((d) => d.costCenter)).toEqual(["probeCadence", "probeCadence"]);

    // Long steady-state soak after stabilization: >=99% of 120-frame windows stay within budget.
    let soakNow = 0;
    const soak = compareRuntimeQualityPolicies({
      count: 15000,
      sampleAt: (index, rung): RuntimeQualitySample => {
        if (index === 0) soakNow = 0;
        const ms = rung === 0 ? 22 : 14;
        soakNow += ms;
        return { nowMs: soakNow, rafDeltaMs: ms, cpuBodyMs: 4, gpuMs: ms };
      }
    }, { mountTier: "high", targetFrameMs: 16.67, warmupFrames: 0, warmupMs: 0 });
    expect(soak.p95Window120.stats.evaluatedWindows).toBeGreaterThan(400);
    expect(soak.p95Window120.withinBudgetRatio!).toBeGreaterThanOrEqual(0.99);
  });

  it("prevents quality oscillation via ceiling lock on repeated overload traces and distinguishes CPU-bound ineffective steps", () => {
    // CPU-bound constant 21 ms regardless of rung: trimmed-mean reverts as ineffective and halts descent; p95-120 logs all 4 steps.
    // The CPU body is the whole frame: a frame with a light CPU body is GPU-bound and skips past the ineffective rung.
    const cpuBound = openLoopSamples(3200, () => 21).map((sample) => ({ ...sample, cpuBodyMs: sample.rafDeltaMs }));
    const cmp = compareRuntimeQualityPolicies(cpuBound, { mountTier: "high", targetFrameMs: 16.67, warmupFrames: 0, warmupMs: 0 });
    expect(cmp.trimmedMean90.descentHalted).toBe(true);
    expect(cmp.trimmedMean90.ineffective.length).toBe(1);
    expect(cmp.trimmedMean90.finalRung).toBe(0);
    expect(cmp.p95Window120.finalRung).toBe(4);
    expect(cmp.p95Window120.decisions.map((d) => d.costCenter)).toEqual([
      "probeCadence", "particleResolution", "ssrGtaoRays", "shadowTaps",
      "renderScale", "renderScale", "renderScale", "renderScale"
    ]);
  });
});
