// PRD-15 Phase 3 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.

import type { AuraEffectType, AuraEffectNode, AuraEnvironmentNode, AuraSceneCategory, AuraRendererColorManagementPreset, AuraSceneExposurePreset, AuraRendererQualityPreset, AuraRendererQualityProfileId, AuraRendererQualityProfile, AuraCreateAppRendererOptions, AuraRendererDiagnosticReport, AuraRendererRuntimeObservation, AuraSceneSnapshot, AuraRendererFrameTiming } from "./nodes/types.js";
import { AuraSceneBuilder } from "./nodes/scene.js";
import { analyzeProductionBridgeEligibility } from "./compiler/observations.js";
import { resolveProductionCameraDepth } from "./compiler/cameraDepth.js";
import { colorToClearColor } from "./colorUtils.js";
import { createMaterialCapabilityDiagnostics } from "./nodes/materialTools.js";
import { flattenSceneSnapshot, normalizeSceneSnapshot } from "./sceneMath.js";
import { groups } from "./nodes/groups.js";
import { normalizeCreateAppRendererOptions, normalizeTextureBudgetBytes, rendererQualityPresets, rendererQualityProfiles, resolveRendererQualityProfile } from "./app/rendererOptions.js";
import { rendererColorManagementPreset, sceneExposurePresets } from "./app/colorManagement.js";

export const renderer = {
  colorManagementPreset: (): AuraRendererColorManagementPreset => rendererColorManagementPreset,
  exposurePresets: (): Readonly<Record<AuraSceneCategory, AuraSceneExposurePreset>> => sceneExposurePresets,
  exposureFor: (category: AuraSceneCategory): AuraSceneExposurePreset => sceneExposurePresets[category],
  qualityPresets: (): Readonly<Record<"interactive" | "screenshot", AuraRendererQualityPreset>> => rendererQualityPresets,
  qualityProfiles: (): Readonly<Record<AuraRendererQualityProfileId, AuraRendererQualityProfile>> => rendererQualityProfiles,
  qualityProfile: (id: AuraRendererQualityProfileId): AuraRendererQualityProfile => resolveRendererQualityProfile(id),
  screenshotQuality: (): AuraRendererQualityPreset => rendererQualityPresets.screenshot,
  diagnostics: (sceneValue: AuraSceneBuilder | AuraSceneSnapshot, options?: AuraCreateAppRendererOptions): AuraRendererDiagnosticReport =>
    createRendererDiagnosticReport(flattenSceneSnapshot(normalizeSceneSnapshot(sceneValue)), undefined, options)
} as const;

/**
 * Builds the renderer report for a scene snapshot: scene category, exposure, tone mapping, bloom, shadows, occlusion,
 * fog, post-process passes, environment, text, texture budget and warnings. Called with only a snapshot it describes
 * what the scene requests, with `runtime.mounted` false and `runtime.backend` `"scene-plan"`; the engine passes its
 * own runtime observation to fill in what was actually rendered, which is what `app.diagnostics().renderer` returns.
 *
 * @example
 * import { primitives, scene } from "@aura3d/engine";
 * import { createRendererDiagnosticReport } from "@aura3d/engine/devtools";
 *
 * const snapshot = scene().add(primitives.box({ name: "crate" })).toJSON();
 * const report = createRendererDiagnosticReport(snapshot);
 * console.log(report.rendererMode, report.runtime.mounted, report.postprocess.runtimeStatus); // "production" false "disabled"
 * for (const warning of report.warnings) console.warn(warning);
 */
/** Grade fields beyond contrast/saturation that only the v2 chain reads. Exposure also reaches tone mapping on compat.post "3.0". */
const V2_ONLY_GRADE_FIELDS = ["temperature", "tint", "vibrance", "lift", "gamma", "gain", "shadows", "midtones", "highlights", "lut", "lutIntensity"] as const;

/**
 * The authored color-grade fields a mounted legacy post chain drops. Empty for the default v2 chain and for an
 * unmounted scene plan (the plan cannot see `compat.post`; the default chain reads every field).
 */
export function legacyChainUnreadGradeFields(node: AuraEffectNode, chain: AuraRendererRuntimeObservation["postChain"]): readonly string[] {
  if (chain !== "compat-legacy" && chain !== "flag-off-legacy") return [];
  const record = node as unknown as Record<string, unknown>;
  const fields: string[] = [];
  if (chain === "flag-off-legacy" && typeof node.exposure === "number" && node.exposure !== 1) fields.push("exposure");
  for (const field of V2_ONLY_GRADE_FIELDS) if (record[field] !== undefined) fields.push(field);
  return fields;
}

export function createRendererDiagnosticReport(
  snapshot: AuraSceneSnapshot,
  runtime?: AuraRendererRuntimeObservation,
  rendererOptions?: AuraCreateAppRendererOptions
): AuraRendererDiagnosticReport {
  const flattened = groups.flatten(snapshot.nodes);
  // This reports the negotiated root camera contract, not proof of pixels.
  // Unsupported requests have no negotiated result to report.
  let depth: AuraRendererDiagnosticReport["depth"];
  if (runtime?.mounted && runtime.backend === "production-runtime") {
    try { depth = resolveProductionCameraDepth(snapshot.camera).depthConvention; } catch { /* preflight reports the unsupported request */ }
    // The renderer's live frame convention carries the device-negotiated clip
    // range, depth storage and precision for the same requested mode.
    if (depth && runtime.depth && runtime.depth.mode === depth.mode) depth = Object.freeze({ ...depth, ...runtime.depth, requestedMode: depth.requestedMode });
  }
  const names = flattened.map((node) => "name" in node ? node.name?.toLowerCase() ?? "" : "");
  const rendererSelection = normalizeCreateAppRendererOptions(rendererOptions);
  const productionEligibility = analyzeProductionBridgeEligibility(flattened);
  const sceneCategory = resolveRendererSceneCategory(snapshot, names);
  const exposure = sceneExposurePresets[sceneCategory];
  const bloom = flattened.find((node): node is AuraEffectNode => node.kind === "effect" && node.effect === "bloom");
  const fog = flattened.find((node): node is AuraEffectNode => node.kind === "effect" && (node.effect === "fog" || node.effect === "volumetric-fog"));
  const environment = flattened.find((node): node is AuraEnvironmentNode => node.kind === "environment");
  const contactShadows = names.filter((name) => name.includes("contact shadow") || name.includes("footprint") || name.includes("glow pool")).length;
  const ambientOcclusion = flattened.some((node) => node.kind === "effect" && node.effect === "ambient-occlusion");
  const contactOcclusion = flattened.some((node) => node.kind === "effect" && node.effect === "contact-occlusion") || contactShadows > 0;
  // Authored temporal intent is separate from device-observed execution.
  // Missing submissions remain visible without claiming an unmounted scene rendered.
  const colorGradeNode = flattened.find((node): node is AuraEffectNode => node.kind === "effect" && node.effect === "color-grade");
  const antiAliasNode = flattened.find((node): node is AuraEffectNode => node.kind === "effect" && node.effect === "anti-alias");
  const outlineNode = flattened.find((node): node is AuraEffectNode => node.kind === "effect" && node.effect === "outline");
  const ssrNode = flattened.find((node): node is AuraEffectNode => node.kind === "effect" && node.effect === "screen-space-reflections");
  const dofNode = flattened.find((node): node is AuraEffectNode => node.kind === "effect" && node.effect === "depth-of-field");
  const motionBlurNode = flattened.find((node): node is AuraEffectNode => node.kind === "effect" && node.effect === "motion-blur");
  const sdfTextRequested = flattened.some((node) => node.kind === "primitive" && node.text3D?.backend === "sdf");
  const fxaaRequested = (antiAliasNode?.mode ?? "fxaa") === "fxaa" && Boolean(antiAliasNode);
  const taaRequested = (antiAliasNode?.mode ?? "fxaa") === "taa";
  const taaWithheld = taaRequested && Boolean(runtime?.mounted) && !(runtime?.postprocess?.actualPasses ?? []).includes("taa");
  const motionBlurWithheld = Boolean(motionBlurNode) && Boolean(runtime?.mounted) && !(runtime?.postprocess?.actualPasses ?? []).includes("motion-blur");
  const runtimePostprocess = runtime?.postprocess;
  const runtimePasses = runtimePostprocess?.actualPasses ?? [];
  const postprocessRequested = Boolean(bloom) || ambientOcclusion || contactOcclusion
    || Boolean(colorGradeNode) || Boolean(antiAliasNode) || Boolean(outlineNode)
    || Boolean(ssrNode) || Boolean(dofNode) || Boolean(motionBlurNode) || runtimePasses.length > 0;
  const requestedPasses = runtimePasses.length > 0
    ? runtimePasses
    : requestedRendererPostProcessPasses(
      Boolean(bloom),
      ambientOcclusion,
      contactOcclusion,
      {
        colorGrade: Boolean(colorGradeNode),
        fxaa: fxaaRequested,
        smaa: (antiAliasNode?.mode as string | undefined) === "smaa",
        outline: Boolean(outlineNode),
        ssr: Boolean(ssrNode),
        depthOfField: Boolean(dofNode),
        motionBlurWithheld: Boolean(motionBlurNode),
        taaWithheld: taaRequested
      }
    );
  const runtimeStatus = !postprocessRequested
    ? "disabled"
    : runtime?.mounted
      ? runtimePostprocess?.pixelBacked
        ? "active"
        : "fallback"
      : "not-mounted";
  const warnings: string[] = [];
  if (!environment && (sceneCategory === "product" || sceneCategory === "material")) warnings.push("product/material scene has no explicit IBL environment node");
  if (!contactOcclusion) warnings.push("scene has no contact shadow or contact-occlusion grounding cue");
  if (bloom && (bloom.intensity ?? 0) > 0.95 && bloom.antiBlowout !== true) warnings.push("bloom is high without anti-blowout safeguards");
  if (motionBlurWithheld) warnings.push("TEMPORAL_INPUTS_UNAVAILABLE: motion-blur has no native submission");
  // GU47 E-F: the old "flipbook-sprite / light-beam is recorded but withheld" warnings were stale. Under the
  // default-on A3D_QR_VFX flipbooks draw through the particle pass (built-in, atlas-sprite or texture sheet)
  // and light-beam / lightCone / auroraRibbon through the prd07.beams pass; with the flag off the effect
  // system reports EFFECT_ZERO_PIXELS for them instead.
  // G1: the baked-SDF sampler mounts synchronously on the production bridge.
  // Warn only when the SDF request cannot be pixel-backed (non-production
  // mount, or the sampler fell back to the extruded mesh at runtime).
  if (sdfTextRequested && (!runtime?.mounted || !(runtime.text?.textPixelBacked ?? false))) {
    warnings.push(runtime?.mounted
      ? `text3D sdf backend fell back to the extruded mesh (${runtime.text?.reason ?? "sampler failed"}); textPixelBacked stays false`
      : "text3D sdf backend is recorded but unmounted: the production bridge samples the SDF atlas at mount, so textPixelBacked stays false until render");
  }
  if (taaWithheld) warnings.push("TEMPORAL_INPUTS_UNAVAILABLE: taa has no native submission");
  // GU47 e6 (g01 handoff), 6.0: on frames without forward-pass material guides the S3 trace has no per-pixel roughness, so the node's `roughness` is the surface roughness
  // assumed for every pixel, not a cutoff. 0.5 or more gates every pixel to zero (the stage runs and adds nothing);
  // 0.35..0.5 scales every reflection down. Aura Slam, Bunker Zero and Aura Diamond authored 0.5 as a "cutoff".
  const ssrGate = ssrNode ? ssrRoughnessGate((ssrNode as { readonly roughness?: unknown }).roughness) : 1;
  if (ssrNode && ssrGate < 1) {
    const roughness = (ssrNode as { readonly roughness?: number }).roughness;
    warnings.push(ssrGate <= 0
      ? `SSR_ROUGHNESS_GATED: on the fallback path without material guides, roughness ${roughness} makes reflection zero on every pixel. Use ${SSR_GATE_START} or less for full fallback strength.`
      : `SSR_ROUGHNESS_GATED: on the fallback path without material guides, roughness ${roughness} scales every reflection to ${ssrGate.toFixed(2)}. The gate fades from ${SSR_GATE_START} to ${SSR_GATE_END}.`);
  }
  // The default (A3D_QR_POST, v2) chain consumes every grade field: exposure multiplies the tone-mapping exposure
  // (compiler/postprocess.ts), temperature/tint/lift/gamma/gain/shadows/midtones/highlights run in the S10 linear grade
  // (hdrGradeUniforms.ts, WebGL2 v2Stages + WebGPU nativeHdrGrade) and `lut` binds the S10b display LUT (postBridge.ts).
  // Only a mounted legacy chain (`compat.post: "3.0"`, or A3D_QR_POST off) reads contrast/saturation alone; warn there.
  const legacyGradeFields = colorGradeNode ? legacyChainUnreadGradeFields(colorGradeNode, runtime?.postChain) : [];
  if (legacyGradeFields.length > 0) {
    warnings.push(`COLOR_GRADE_LEGACY_CHAIN: color-grade ${legacyGradeFields.join(", ")} ${legacyGradeFields.length === 1 ? "is" : "are"} not read by the ${runtime?.postChain === "compat-legacy" ? "compat.post \"3.0\"" : "A3D_QR_POST-off"} legacy post chain, which grades contrast/saturation only; remove compat.post "3.0" (or re-enable A3D_QR_POST) to run them`);
  }
  if (postprocessRequested && !runtime?.mounted) warnings.push("renderer diagnostics are a scene plan only; call createAuraApp(...).diagnostics() after the first render for pixel-backed pass status");
  if (postprocessRequested && runtime?.mounted && !runtimePostprocess?.pixelBacked) warnings.push("postprocess was requested but the runtime composer did not initialize a pixel-backed pass");
  if (rendererSelection.mode === "production" && !runtime?.mounted && productionEligibility.eligible) {
    warnings.push(`Renderer profile "${rendererSelection.profile.id}" will use the production renderer after createAuraApp mounts; inspect app.diagnostics().renderer.runtime for pixel-backed status.`);
  }
  if (rendererSelection.mode === "production" && !productionEligibility.eligible) {
    warnings.push(`Renderer profile "${rendererSelection.profile.id}" cannot mount this scene on the production renderer: ${productionEligibility.reasons.join("; ")}.`);
  }
  if (rendererSelection.profile.status === "fallback-only") {
    warnings.push(`Renderer profile "${rendererSelection.profile.id}" is a request profile; public claims require route-specific runtime diagnostics and screenshot proof.`);
  }
  if (rendererSelection.profile.id === "experimental-webgpu") {
    warnings.push("Experimental WebGPU profile cannot claim native WebGPU without adapter, backend, dispatch, render, and pixel evidence.");
  }
  warnings.push(...(runtime?.warnings ?? []));
  const environmentStatus = runtime?.environment ?? {
    enabled: Boolean(environment),
    preset: environment?.environment,
    intensity: environment?.intensity,
    evidence: environment
      ? `${environment.environment} IBL requested at intensity ${environment.intensity}`
      : "procedural fallback environment requested only; runtime environment prefilter status is unavailable until render"
  };
  const postprocessEvidence = !postprocessRequested
    ? "no renderer postprocess effects requested"
    : runtimeStatus === "not-mounted"
      ? "postprocess is requested in the scene graph but no runtime composer has mounted yet"
      : runtimePostprocess?.pixelBacked
        ? `runtime initialized pixel-backed pass chain: ${runtimePostprocess.actualPasses.join(", ") || "contact receiver only"}`
        : `runtime fell back without a pixel-backed composer: ${runtimePostprocess?.fallbackPasses.join(", ") || "direct render"}`;
  return {
    kind: "aura-renderer-diagnostics",
    ...(depth ? { depth } : {}),
    ...(runtime?.mounted && runtime.frameTiming ? { frameTiming: runtime.frameTiming } : {}),
    colorManagement: rendererColorManagementPreset,
    rendererMode: rendererSelection.mode,
    fallbackMode: rendererSelection.fallback,
    qualityProfile: rendererSelection.profile,
    sceneCategory,
    exposure,
    toneMapping: "aces-filmic",
    outputColorSpace: runtime?.mounted && (runtime.outputColorSpace === "srgb" || runtime.outputColorSpace === "display-p3")
      ? runtime.outputColorSpace : "unknown",
    linearWorkflow: true,
    bloom: {
      enabled: Boolean(bloom),
      rendered: runtimePostprocess?.bloomPass ?? false,
      intensity: bloom?.intensity ?? 0,
      threshold: bloom?.threshold ?? 0,
      radius: bloom?.radius ?? 0,
      antiBlowout: bloom?.antiBlowout ?? true,
      ...(bloom?.quality !== undefined ? { quality: bloom.quality } : {})
    },
    shadows: {
      // Never a source-authored `true`. When the runtime is mounted this is the
      // device-observed shadow-map state; when it is not mounted the scene has
      // only requested shadows and nothing has been proven yet.
      enabled: runtime?.mounted ? Boolean(runtime.shadow?.mapSampled) : false,
      requested: runtime?.shadow?.requested ?? false,
      mapRendered: runtime?.shadow?.mapRendered ?? false,
      mapSampled: runtime?.shadow?.mapSampled ?? false,
      mapSize: runtime?.shadow?.mapSize,
      label: runtime?.shadow?.label,
      nativeShadowMapBindings: runtime?.shadow?.nativeShadowMapBindings ?? 0,
      shadowRenderTargetsAllocated: runtime?.shadow?.shadowRenderTargetsAllocated ?? 0,
      observed: runtime?.mounted ? runtime.shadow?.observed ?? null : null,
      contactShadows,
      mapType: "pcf-soft",
      ...(runtime?.shadow?.spot === undefined ? {} : { spot: runtime.shadow.spot })
    },
    occlusion: {
      enabled: ambientOcclusion || contactOcclusion,
      ambientOcclusion,
      contactOcclusion,
      evidence: ambientOcclusion
        ? "ambient occlusion effect node is present"
        : contactOcclusion
          ? "contact shadows/contact-occlusion provide grounding"
          : "no grounding occlusion detected"
    },
    fog: {
      enabled: Boolean(fog),
      density: fog?.density ?? 0,
      // A5: a volumetric-fog node labels "volumetric" because it submits the
      // distinct inscatter pass; plain fog keeps the legacy intensity label.
      preset: fog ? (fog.effect === "volumetric-fog" || (fog.intensity ?? 0) > 0.65 ? "volumetric" : "depth") : "none"
    },
    postprocess: {
      enabled: runtimePostprocess?.pixelBacked ?? false,
      requested: postprocessRequested,
      renderPass: runtimePostprocess?.renderPass ?? false,
      outputPass: runtimePostprocess?.outputPass ?? false,
      bloomPass: runtimePostprocess?.bloomPass ?? false,
      ambientOcclusionPass: runtimePostprocess?.ambientOcclusionPass ?? false,
      contactOcclusionReceiver: runtimePostprocess?.contactOcclusionReceiver ?? false,
      pixelBacked: runtimePostprocess?.pixelBacked ?? false,
      runtimeStatus,
      requestedPasses,
      actualPasses: runtimePostprocess?.actualPasses ?? [],
      fallbackPasses: runtimePostprocess?.fallbackPasses ?? [],
      targetFormat: runtimePostprocess?.targetFormat,
      executionMode: runtimePostprocess?.executionMode ?? "unknown",
      evidence: postprocessEvidence
    },
    runtime: {
      mounted: runtime?.mounted ?? false,
      backend: runtime?.backend ?? "scene-plan",
      postprocessVerified: runtimePostprocess?.pixelBacked ?? false,
      passNames: runtimePostprocess?.actualPasses ?? [],
      warnings: runtime?.warnings ?? [],
      nativeInstancedSubmissions: runtime?.deviceDiagnostics?.nativeInstancedSubmissions ?? 0,
      nativeTemporalPasses: runtime?.deviceDiagnostics?.nativeTemporalPasses ?? 0,
      nativeTemporalBindings: runtime?.deviceDiagnostics?.nativeTemporalBindings ?? 0,
      submittedObjects: runtime?.deviceDiagnostics?.submittedObjects ?? 0,
      visibleObjects: runtime?.deviceDiagnostics?.visibleObjects ?? 0,
      culledObjects: runtime?.deviceDiagnostics?.culledObjects ?? 0,
      frustumTestedObjects: runtime?.deviceDiagnostics?.frustumTestedObjects ?? 0,
      bloom: runtime?.deviceDiagnostics?.bloom ?? null,
      samplerAnisotropyUploads: runtime?.deviceDiagnostics?.samplerAnisotropyUploads ?? 0,
      maxTextureAnisotropy: runtime?.deviceDiagnostics?.maxTextureAnisotropy ?? 1,
      lodSelections: runtime?.lodSelections ?? [],
      texturedMaterials: runtime?.texturedMaterials ?? []
    },
    environment: {
      enabled: environmentStatus.enabled,
      preset: environmentStatus.preset as AuraEnvironmentNode["environment"] | undefined,
      intensity: environmentStatus.intensity,
      evidence: environmentStatus.evidence,
      // B3: pass through the HDRI upgrade observation; the unmounted default
      // reports not-pixel-backed so static diagnostics never claim HDRI proof.
      iblPixelBacked: environmentStatus.iblPixelBacked ?? false,
      hdriStatus: environmentStatus.hdriStatus ?? "none",
      ...(environmentStatus.probeIdentity === undefined ? {} : { probeIdentity: environmentStatus.probeIdentity }),
      ...(environmentStatus.probeStatus === undefined ? {} : { probeStatus: environmentStatus.probeStatus }),
      ...(environmentStatus.dualProbe === undefined ? {} : { dualProbe: environmentStatus.dualProbe }),
      ...(environmentStatus.hdriRotation === undefined ? {} : { hdriRotation: environmentStatus.hdriRotation })
    },
    text: runtime?.text ?? {
      sdfTexts: flattened.filter((node) => node.kind === "primitive" && node.text3D?.backend === "sdf").length,
      textPixelBacked: false,
      quadCount: 0,
      lastOpacity: 1,
      reason: "SDF text requested in the scene graph but no runtime has mounted yet"
    },
    textures: runtime?.textures ?? {
      budgetBytes: normalizeTextureBudgetBytes(rendererOptions?.textureBudgetBytes),
      usedBytes: 0,
      requestedBytes: 0,
      overBudget: false,
      overBudgetBytes: 0,
      residentEntries: 0,
      evictedEntries: []
    },
    antialiasing: rendererQualityPresets.screenshot.antialiasing,
    screenshotQuality: rendererQualityPresets.screenshot,
    materialCapabilities: createMaterialCapabilityDiagnostics(snapshot),
    warnings
  };
}

function requestedRendererPostProcessPasses(
  hasBloom: boolean,
  ambientOcclusion: boolean,
  contactOcclusion: boolean,
  extra: {
    readonly colorGrade?: boolean;
    readonly fxaa?: boolean;
    readonly smaa?: boolean;
    readonly outline?: boolean;
    readonly ssr?: boolean;
    readonly depthOfField?: boolean;
    readonly motionBlurWithheld?: boolean;
    readonly taaWithheld?: boolean;
  } = {}
): readonly string[] {
  if (!hasBloom && !ambientOcclusion && !contactOcclusion && !extra.colorGrade && !extra.fxaa && !extra.smaa
    && !extra.outline && !extra.ssr && !extra.depthOfField && !extra.motionBlurWithheld && !extra.taaWithheld) return [];
  const passes = ["render"];
  if (ambientOcclusion || contactOcclusion) passes.push("ssao");
  if (hasBloom) passes.push("bloom");
  if (extra.colorGrade) passes.push("color-grade");
  if (extra.ssr) passes.push("ssr");
  if (extra.depthOfField) passes.push("depth-of-field");
  if (extra.outline) passes.push("outline");
  if (extra.fxaa) passes.push("fxaa");
  if (extra.smaa) passes.push("smaa");
  // Withheld intents stay visible in the request list with an explicit suffix
  // so requested-vs-actual never silently agrees on an unexecuted pass.
  if (extra.motionBlurWithheld) passes.push("motion-blur");
  if (extra.taaWithheld) passes.push("taa");
  passes.push("output");
  return passes;
}

/** S3 roughness gate bounds, mirrored from `SSR_TRACE_GLSL` (`1 - smoothstep(0.35, 0.5, u_roughness)`). */
export const SSR_GATE_START = 0.35;
export const SSR_GATE_END = 0.5;

/**
 * GU47 e6: the S3 trace's roughness gate for an authored `screenSpaceReflections` `roughness` (clamped to [0, 1] and
 * defaulting to 0 like `resolveSsrOptions`). 1 = full reflections, 0 = the trace contributes nothing anywhere.
 */
export function ssrRoughnessGate(roughness: unknown): number {
  const r = typeof roughness === "number" && Number.isFinite(roughness) ? Math.min(1, Math.max(0, roughness)) : 0;
  const t = Math.min(1, Math.max(0, (r - SSR_GATE_START) / (SSR_GATE_END - SSR_GATE_START)));
  return 1 - t * t * (3 - 2 * t);
}

export function resolveRendererSceneCategory(snapshot: AuraSceneSnapshot, names: readonly string[]): AuraSceneCategory {
  const hasName = (needle: string) => names.some((name) => name.includes(needle));
  const hasEffect = (effect: AuraEffectType) => snapshot.nodes.some((node) => node.kind === "effect" && node.effect === effect);
  if (hasName("product") || hasName("sneaker") || hasName("turntable")) return "product";
  if (hasName("material") || hasName("swatch") || hasName("chrome") || hasName("clearcoat")) return "material";
  if (hasName("neon tunnel") || hasName("ring") && hasEffect("bloom")) return "neon";
  if (hasName("city") && (hasName("night") || hasName("street lamp") || hasName("moon"))) return "city-night";
  if (hasName("city")) return "city-day";
  if (hasName("solar") || hasName("planet") || hasName("starfield")) return "space";
  if (hasName("physics") || hasName("rigid body") || hasName("contact normal")) return "physics";
  if (hasName("chart") || hasName("data bar") || hasName("axis")) return "chart";
  if (
    hasName("game") ||
    hasName("golf") ||
    hasName("score") ||
    hasName("cup") ||
    hasName("race") ||
    hasName("car") ||
    hasName("circuit") ||
    hasName("runner") ||
    hasName("platform") ||
    hasName("checkpoint") ||
    hasName("arcade") ||
    hasName("blockfall")
  ) return "game";
  // A hand-built snapshot may omit `background`; absent is not an invalid colour, so use scene()'s default (#070b12).
  const background = colorToClearColor(snapshot.background ?? "#070b12");
  const luminance = background[0] * 0.2126 + background[1] * 0.7152 + background[2] * 0.0722;
  return luminance < 0.08 ? "neon" : "product";
}

interface InspectedFrameTimingLike {
  readonly frameNumber: number;
  readonly cpuTimeMs: number | null;
  readonly gpuTimeMs: number | null;
  readonly gpuTimeReason?: string;
  readonly gpuViewTiming?: { readonly nativePasses?: AuraRendererFrameTiming["nativePasses"]; readonly views: readonly { readonly viewId: string | number; readonly gpuTimeMs: number | null }[] } | null;
}

/**
 * Whole-frame timing from a renderer's inspection history. GPU results settle
 * frames later, so this reports the newest frame whose GPU total was measured,
 * or else the newest frame with `gpuMs: null` and the renderer's reason.
 */
export function rendererFrameTimingFromInspection(history: readonly InspectedFrameTimingLike[] | null | undefined): AuraRendererFrameTiming | undefined {
  if (!history || history.length === 0) return undefined;
  let frame = history[history.length - 1]!;
  for (let index = history.length - 1; index >= 0; index -= 1) {
    if (history[index]!.gpuTimeMs !== null) { frame = history[index]!; break; }
  }
  const gpuMs = frame.gpuTimeMs;
  return {
    frameNumber: frame.frameNumber,
    cpuMs: frame.cpuTimeMs,
    gpuMs,
    ...(gpuMs === null ? { gpuReason: frame.gpuTimeReason ?? "GPU frame timing unavailable" } : {}),
    ...(frame.gpuViewTiming?.nativePasses ? { nativePasses: frame.gpuViewTiming.nativePasses } : {}),
    views: (frame.gpuViewTiming?.views ?? []).map((view) => ({ viewId: view.viewId, gpuMs: view.gpuTimeMs }))
  };
}
