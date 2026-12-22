// PR 0b-1 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.

import { reflectionFields } from "../ssrSelection.js";
import type { AuraEffectNode, AuraSceneNode, AuraSceneSnapshot } from "../nodes/types.js";
import { AuraRuntimeError } from "./errors.js";
import type { AuraAntiAliasMode, AuraPostPresetId } from "../../contracts/post.js";
import { isVisualDefaultNode, recordResolvedDefaultAntiAlias, visualDefaultsFor, withVisualDefaultEffects } from "../visualDefaults.js";
import { lookOutputPreset } from "../looks/lookOutputPreset.js";
import { prd03PostPresets } from "../postPresets.js";
import { colorToRgba } from "../colorUtils.js";
import { clampNumber, resolveNativeBloomRadius } from "../compiler/observations.js";
import { groups } from "../nodes/groups.js";
import { mediaMatches } from "../platform.js";
import { mergeLookColorGrade } from "../looks/lookGrade.js";
import { withBiomePost } from "../world/biomePost.js";
import { resolveCameraClipping } from "../RootRuntimeSupport.js";
import { QUALITY_TIERS, postOnlyTierFor, postV2ModulesReady, resolvePostAntiAlias, webgpuTaaEligible, resolvePostTier, resolveVolumetricFog, postVelocityCoverage, runtimeQualityStateFor, type CollectedLight, type RendererPostProcessOptions } from "@aura3d/rendering";
import type { AuraQualityTier } from "@aura3d/rendering/contracts";
import { lights } from "../nodes/lights.js";
import { outlineTargetsField } from "../nodes/outlineTargets.js";
import {
  applyRuntimePostOverrides,
  authoredPostContextFor,
  reconstructionForCanvas,
  createRootPostPipeline,
  legacyChainGradeFields,
  recordSubmittedPostprocess,
  resolvePostStagePrecedence,
  validatePostEffectNode,
  type PostFieldDiagnostic
} from "../postBridge.js";

/**
 * threejs-parity (§5.0 B-01): `AuraToneMappingOperator` admits "cineon" so the
 * public option compiles, and the renderer's ToneMappingOperator union now
 * names every operator with a shipped GLSL chunk (L7-02 landed Cineon in
 * `output/ToneMappingOperators.glsl.ts`). "none" still maps to pass-through.
 */
type RendererToneMappingOperator = "linear" | "reinhard" | "aces" | "agx" | "neutral" | "cineon";
function toneMappingOperatorFor(op: string | undefined): RendererToneMappingOperator | undefined {
  if (op === undefined || op === "none") return undefined;
  // The descriptor schedules the output stage. The v2 pipeline supplies the actual curve and its knots.
  if (op === "custom") return "linear";
  return op as RendererToneMappingOperator;
}

// The renderer recognizes this internal link only while both option bags are
// the exact, unchanged pair emitted for a single root DoF node. The legacy bag
// remains available to the WebGL fallback, whose focus model differs from v2.
const ROOT_DOF_TWIN = Symbol.for("@aura3d/root-postprocess/dof-twin/v1");

function rootDofFields(value: unknown): readonly (readonly [string, unknown])[] | null {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return null;
  const entries = Object.entries(value);
  if (Reflect.ownKeys(value).length !== entries.length || entries.some(([, field]) =>
    field !== null && !["undefined", "boolean", "number", "string"].includes(typeof field))) return null;
  return Object.freeze(entries.map(entry => Object.freeze(entry)));
}

function linkRootDofTwin(legacy: RendererPostProcessOptions["depthOfField"], nativeDof: unknown): void {
  const legacyFields = rootDofFields(legacy);
  const nativeFields = rootDofFields(nativeDof);
  if (!legacy || !legacyFields || !nativeFields) return;
  Object.defineProperty(legacy, ROOT_DOF_TWIN, {
    value: Object.freeze({ legacy, nativeDof, legacyFields, nativeFields })
  });
}

/**
 * The C-27 tier the post chain resolves with. An explicit
 * `post.setQualityTier(tier)` (or a live tiers-lane change) wins; `auto` and
 * "never set" answer High, except in GU47 E-G's `A3D_QR_TIERS` post-only mode
 * (`tiers.post`): once the app has rendered a frame, its device's tier
 * (capped at High, `resolvePostOnlyTier`), so phones stop paying for High
 * post while the rest of the tiers lane stays off. Otherwise the mount tier answers: the tier `renderer.quality`
 * names, else `medium` on coarse pointers and `high` elsewhere (`visualDefaultsTier`).
 */
export function resolvePostQualityTier(requested: AuraQualityTier | "auto" | null, canvas?: HTMLCanvasElement | OffscreenCanvas): AuraQualityTier {
  if (requested && requested !== "auto") return requested;
  return runtimeQualityStateFor(canvas)?.postTier ?? postOnlyTierFor(canvas) ?? visualDefaultsFor(canvas)?.tier ?? (mediaMatches("(pointer: coarse)") ? "medium" : "high");
}

/** Stable mounted owner and original scene, before any per-frame wrapper is built. */
export interface ProductionTemporalSceneIdentity {
  readonly owner: object;
  readonly snapshot: AuraSceneSnapshot;
}

function reducedRayBudgetActive(runtimeQuality: ReturnType<typeof runtimeQualityStateFor>): boolean {
  if (!runtimeQuality) return false;
  const typed = runtimeQuality as {
    readonly reducedRayBudget?: boolean;
    readonly decisions?: readonly { readonly costCenter?: string; readonly stepDirection?: "down" | "up"; readonly from: number; readonly to: number }[];
  };
  if (typed.reducedRayBudget !== undefined) return typed.reducedRayBudget;
  const decisions = typed.decisions;
  if (!decisions || decisions.length === 0) return false;
  let depth = 0;
  for (let i = 0; i < decisions.length; i += 1) {
    const decision = decisions[i]!;
    if (decision.costCenter !== "ssrGtaoRays") continue;
    const dir = decision.stepDirection ?? (decision.to > decision.from ? "down" : "up");
    depth += dir === "down" ? 1 : -1;
  }
  return depth > 0;
}

export function createProductionRuntimePostprocess(
  snapshot: AuraSceneSnapshot,
  lights: readonly CollectedLight[] = [],
  renderWidth = 1280,
  renderHeight = 720,
  temporalSupported = true,
  attach?: { readonly canvas?: HTMLCanvasElement | OffscreenCanvas; readonly frameTime?: number; readonly temporalSceneIdentity?: ProductionTemporalSceneIdentity }
): RendererPostProcessOptions {
  // 6.0 visual defaults: the default AO / SSR stages this canvas gets ride as extra effect nodes on the v2 chain (an
  // authored or look-preset node of the same stage wins). The temporal scene key stays on the authored snapshot.
  const authoredSnapshot = snapshot;
  // PRD-10 §6.3: a scope-"all" `world.biome` applies its post preset and `postOverrides` (EV, bloom, grade) as
  // look-sourced nodes, below anything the app or a look authors (world/biomePost.ts). Before the visual defaults so
  // their preset-stage check sees the biome's preset.
  snapshot = withBiomePost(snapshot);
  const defaultsContext = authoredPostContextFor(attach?.canvas);
  if (defaultsContext?.flags.post === true && !defaultsContext.compatPost3) {
    snapshot = withVisualDefaultEffects(snapshot, attach?.canvas, presetEffectNames(defaultsContext.output?.preset ?? lookOutputPreset(snapshot.nodes)), defaultsContext.output as { readonly toneMapping?: unknown; readonly lut?: unknown } | undefined);
  }
  // GU47 E-C handoff 1 (EC-5): this app's `app.post.setEffect` /
  // `setEffectEnabled` overrides apply to the compiler bag too (bloom pass
  // params, tone exposure, the legacy DOF/MB/SSR twins), keyed by the canvas
  // so two apps on one page never share them. Idempotent with the bridge.
  // 6.0: one node per single-node post stage (authored > look > default, regardless of scene order), the same choice
  // the v2 bridge makes, so the legacy pass bag and the `authored` report name the node that renders.
  const nodes = applyRuntimePostOverrides(resolvePostStagePrecedence(snapshot.nodes, groups.flatten(snapshot.nodes)).nodes, attach?.canvas);
  const authoredBloom = nodes.find((node): node is AuraEffectNode => node.kind === "effect" && node.effect === "bloom");
  // A5: the DISTINCT volumetric-fog node submits the depth-aware inscatter
  // pass (renderer-owned depth attaches automatically); quality "off" (or no
  // node) submits nothing and the scene keeps forward exp2 fog only.
  const authoredVolumetricFog = nodes.find((node): node is AuraEffectNode => node.kind === "effect" && node.effect === "volumetric-fog");
  const volumetricPass = authoredVolumetricFog
    ? resolveVolumetricFog(
      {
        density: authoredVolumetricFog.density,
        intensity: authoredVolumetricFog.intensity,
        ...(authoredVolumetricFog.lightPosition?.length === 2 ? { lightPosition: authoredVolumetricFog.lightPosition } : {}),
        ...(authoredVolumetricFog.heightFalloff !== undefined ? { heightFalloff: authoredVolumetricFog.heightFalloff } : {}),
        ...(authoredVolumetricFog.heightReference !== undefined ? { heightReference: authoredVolumetricFog.heightReference } : {}),
        ...(authoredVolumetricFog.volumetricQuality ? { quality: authoredVolumetricFog.volumetricQuality } : {})
      },
      lights,
      renderWidth,
      renderHeight
    ).pass
    : null;
  const bloomRequested = Boolean(authoredBloom);
  // Root previously advertised `ssao` in `requestedPasses` whenever a scene added
  // effects.ambientOcclusion() or effects.contactOcclusion(), but never submitted
  // an `ssao` option to the renderer. The advertised pass could therefore never
  // run, and `ambientOcclusionPass` was permanently false. Submit the real option
  // so the request and the rendered pass agree.
  const authoredAmbientOcclusion = nodes.find(
    (node): node is AuraEffectNode => node.kind === "effect" && node.effect === "ambient-occlusion"
  );
  // `effects.contactShadows()` is not an SSAO request: it produces a screen-space mask that forward lighting samples
  // (packages/rendering `prd02.contactShadows`), so it no longer lowers to this pass.
  const authoredContactOcclusion = nodes.find(
    (node): node is AuraEffectNode => node.kind === "effect" && node.effect === "contact-occlusion"
  );
  const authoredOcclusion = authoredAmbientOcclusion ?? authoredContactOcclusion;
  // The renderer owns temporal GPU inputs. Root checks actual drawable
  // geometry before requesting them; unsupported scenes retain ordinary output.
  // CR-4: a grade authored next to a look wins over the look's grade field by field (looks/lookGrade.ts).
  const authoredColorGrade = mergeLookColorGrade(nodes).find(
    (node): node is AuraEffectNode => node.kind === "effect" && node.effect === "color-grade"
  );
  const authoredAntiAlias = nodes.find(
    (node): node is AuraEffectNode => node.kind === "effect" && node.effect === "anti-alias"
  );
  const authoredOutline = nodes.find(
    (node): node is AuraEffectNode => node.kind === "effect" && node.effect === "outline"
  );
  const authoredSsr = nodes.find(
    (node): node is AuraEffectNode => node.kind === "effect" && node.effect === "screen-space-reflections"
  );
  const authoredDof = nodes.find(
    (node): node is AuraEffectNode => node.kind === "effect" && node.effect === "depth-of-field"
  );
  const authoredMotionBlur = nodes.find((node): node is AuraEffectNode => node.kind === "effect" && node.effect === "motion-blur");
  // PRD-03 Phase 1 (flag A3D_QR_POST): the authored anti-alias mode resolves
  // through the C-27 tier row — "auto" (or a missing mode) resolves via
  // `resolvePostAntiAlias`, which never returns FXAA on a multisampled
  // forward target. Flag-off keeps the legacy "mode ?? fxaa" semantics and
  // the resolution stays null.
  const authoredPostContext = authoredPostContextFor(attach?.canvas);
  const reflection = authoredSsr ? reflectionFields(authoredSsr) : {};
  const extendedSsr = Object.keys(reflection).length > 0;
  if (extendedSsr && authoredPostContext?.compatPost3) {
    throw new AuraRuntimeError("POST_FIELD_UNSUPPORTED", "SSR mirror selection and attenuation require post v2");
  }
  const customTone = authoredPostContext?.output?.toneMapping === "custom";
  if (customTone && authoredPostContext?.compatPost3) {
    throw new AuraRuntimeError("POST_FIELD_UNSUPPORTED", "Custom tone curves require post v2");
  }
  const postFlagOn = authoredPostContext?.flags.post === true || extendedSsr || customTone || !!(authoredAntiAlias?.exact || authoredAntiAlias?.jittered || authoredAntiAlias?.edgeMode);
  const legacyPostChain = !(postFlagOn && !authoredPostContext?.compatPost3);
  const legacyGradeDiagnostics: PostFieldDiagnostic[] = [];
  const resolvedTier = resolvePostQualityTier(authoredPostContext?.qualityTier ?? null, attach?.canvas);
  // `postAuthored` carries the authored/default split: a node whose list lacks
  // `mode` counts as `auto` (the factory's `mode ?? "fxaa"` fill is a default,
  // not an authored choice). Nodes serialized without `postAuthored` resolve
  // from `mode` directly.
  const authoredAaMode: AuraAntiAliasMode = authoredAntiAlias
    ? authoredAntiAlias.postAuthored !== undefined
      ? authoredAntiAlias.postAuthored.includes("mode")
        ? ((authoredAntiAlias.mode ?? "auto") as AuraAntiAliasMode)
        : "auto"
      : ((authoredAntiAlias.mode ?? "auto") as AuraAntiAliasMode)
    : "auto";
  // E4: resolve even without an authored AA node (authoredAaMode is then
  // "auto") so the tier's sampleCount reaches the forward target instead of
  // falling through to a renderer-internal default with no diagnostics.
  const runtimeQuality = runtimeQualityStateFor(attach?.canvas);
  const canvasDefaults = visualDefaultsFor(attach?.canvas);
  const rayBudgetSteppedDown = reducedRayBudgetActive(runtimeQuality);
  if (runtimeQuality?.eligibleCosts && (authoredOcclusion || authoredSsr)) {
    (runtimeQuality.eligibleCosts as Record<string, boolean>).ssrGtaoRays = true;
  }
  const reconstruction = reconstructionForCanvas(attach?.canvas);
  let effectiveAaMode: AuraAntiAliasMode = reconstruction.requested ? "taa" : authoredAaMode;
  let effectiveAaExact = authoredAntiAlias?.exact === true;
  const displayOnlyOutput = authoredPostContext?.output?.toneMapping === "none";
  // `compat.post: "3.0"` draws the 3.x chain, whose unauthored AA is FXAA. The tier row's TAA needs the v2 HDR targets.
  if (!reconstruction.requested && authoredAaMode === "auto" && authoredPostContext?.compatPost3 === true && canvasDefaults?.antiAliasExplicit === undefined) {
    effectiveAaMode = "fxaa";
    effectiveAaExact = true;
  }
  if (!reconstruction.requested && authoredAaMode === "auto" && canvasDefaults !== undefined) {
    if (canvasDefaults.antiAliasExplicit === false) {
      effectiveAaMode = "off";
    } else if (canvasDefaults.antiAliasExplicit === "fxaa") {
      effectiveAaMode = "fxaa";
      effectiveAaExact = true;
    } else if (canvasDefaults.antiAliasExplicit === "msaa") {
      effectiveAaMode = "msaa";
    } else if (canvasDefaults.antiAliasExplicit === "smaa") {
      effectiveAaMode = "smaa";
    } else if (canvasDefaults.antiAliasExplicit === "taa") {
      effectiveAaMode = "taa";
    } else if (canvasDefaults.antiAlias === "taa" && !displayOnlyOutput) {
      effectiveAaMode = "taa";
    } else if (canvasDefaults.antiAlias === "msaa") {
      effectiveAaMode = "msaa";
    } else if (canvasDefaults.antiAlias === "fxaa") {
      effectiveAaMode = "fxaa";
      effectiveAaExact = true;
    }
  }
  const resolvedAa = postFlagOn || effectiveAaMode === "ssaa"
    ? resolvePostAntiAlias({
      settings: QUALITY_TIERS[resolvedTier],
      tier: resolvedTier,
      authored: effectiveAaMode,
      exact: effectiveAaExact,
      renderPixels: Math.max(1, Math.round(renderWidth)) * Math.max(1, Math.round(renderHeight)),
      ...(!reconstruction.requested && runtimeQuality?.pinnedSampleCount !== undefined ? { pinnedSampleCount: runtimeQuality.pinnedSampleCount } : {}),
      // Compile-time facts: a static frame qualifies (moving 0/0). When the
      // route's geometry cannot support temporal inputs, mark one mover
      // without history so TAA resolves to its coverage fallback.
      // PRD-03 Phase 4: prefer the live C-14 coverage (movers vs movers with
      // history); before the first prepared frame it reads {0,0} = static.
      velocity: (() => {
        if (!temporalSupported) return { moving: 1, movingWithHistory: 0 };
        try {
          const c = postVelocityCoverage();
          return { moving: c.moving, movingWithHistory: c.movingWithHistory };
        } catch {
          return { moving: 0, movingWithHistory: 0 };
        }
      })()
    })
    : null;
  if (runtimeQuality && runtimeQuality.pinnedSampleCount === undefined && resolvedAa) {
    runtimeQuality.pinnedSampleCount = resolvedAa.sampleCount;
  }
  // A resolved coverage fallback or multisampled target must not leave the legacy TAA twin active.
  const taaRequested = (resolvedAa?.sampleCount ?? 1) === 1 && (resolvedAa?.mode === "smaa" && authoredAaMode === "smaa" && authoredAntiAlias?.jittered === true
    ? temporalSupported : (resolvedAa ? resolvedAa.mode : authoredAntiAlias?.mode) === "taa");
  if (attach?.canvas && canvasDefaults !== undefined && authoredAaMode === "auto" && resolvedAa) {
    const liveMode = resolvedAa.mode === "taa" && taaRequested
      ? "taa"
      : resolvedAa.mode === "msaa"
        ? "msaa"
        : resolvedAa.mode === "fxaa" || resolvedAa.mode === "smaa"
          ? "fxaa"
          : false;
    recordResolvedDefaultAntiAlias(attach.canvas, liveMode);
  }
  const temporalRequested = temporalSupported && (Boolean(authoredMotionBlur) || taaRequested);
  const sceneKey = productionTemporalSceneKey(authoredSnapshot, attach?.temporalSceneIdentity);
  const fxaaRequested = resolvedAa ? resolvedAa.mode === "fxaa" : (authoredAntiAlias?.mode ?? "fxaa") === "fxaa";
  // SMAA 1x on the legacy chain: a tier-resolved `smaa` (flag-on compat.post "3.0") or, flag-off, an authored
  // `antiAlias({ mode: "smaa" })`. The v2 route strips this field below and runs S11 from `pipeline.antiAliasing`.
  // `effects.antiAlias({ intensity })` (0..1, default 1): the FXAA/SMAA strength. Only a value below 1 rides the
  // submission, so a full-strength node submits exactly what it did before the field had a consumer.
  const aaIntensity = typeof authoredAntiAlias?.intensity === "number" && Number.isFinite(authoredAntiAlias.intensity)
    ? clampNumber(authoredAntiAlias.intensity, 0, 1) : 1;
  const aaIntensityField = aaIntensity < 1 ? { intensity: aaIntensity } : {};
  const smaaRequested = resolvedAa ? resolvedAa.mode === "smaa" && (resolvedAa.sampleCount ?? 1) === 1 : (authoredAntiAlias?.mode as string | undefined) === "smaa";
  const outlineChannels = colorToRgba(authoredOutline?.color ?? "#ff9822");
  // The authored tree, not the flattened list: a target may name a group.
  const outlineTargets = outlineTargetsField(authoredOutline, snapshot.nodes);
  const hiddenInkChannels = outlineTargets.targets && authoredOutline?.hiddenInkColor !== undefined
    ? colorToRgba(authoredOutline.hiddenInkColor) : undefined;
  let options: RendererPostProcessOptions = {
    // Tone mapping requires unclamped linear input. RGBA8 quantized dark clear
    // colors and clipped highlights before ACES, which produced washed-out output.
    // The renderer can promote the no-tone v2 route to float when its native
    // output stage and the device support a final linear-to-display transfer.
    targetFormat: postFlagOn && authoredPostContext?.output?.toneMapping === "none" ? "rgba8" : "rgba16f",
    ...(temporalRequested ? {
      temporal: { sceneKey,
        ...(reconstruction.temporal && taaRequested ? {
          reconstruction: "temporal" as const, outputWidth: renderWidth, outputHeight: renderHeight
        } : {}), ...(attach?.frameTime !== undefined ? { frameTime: attach.frameTime } : {}) },
      ...(authoredMotionBlur ? { motionBlur: { samples: 8, scale: clampNumber(authoredMotionBlur.intensity ?? .5, 0, 2) } } : {}),
      ...(taaRequested ? { taa: { blend: .9 } } : {})
    } : {}),
    ...(bloomRequested ? {
      bloom: {
        threshold: clampNumber(authoredBloom?.threshold ?? 0.78, 0, 1),
        // §7.1 (flag-on): the v2 chain reads the authored intensity — the
        // factory's antiBlowout/maxIntensity cap (`postIntensity` keeps the
        // pre-cap value) is a legacy safeguard; v2 maps it to clampLuminance
        // and accepts intensity in [0, 4].
        // 6.0: both routes honour the authored intensity, clamped to [0, 4] (BLOOM_INTENSITY_CLAMPED reports a clamp).
        intensity: clampNumber(authoredBloom?.postIntensity ?? authoredBloom?.intensity ?? 0.3, 0, 4),
        // Public bloom radius follows the normalized UnrealBloomPass-style
        // control used by routes and prefabs (normally 0..1), while the native
        // separable blur consumes an integer pixel kernel. Preserve legacy
        // explicit pixel kernels above 1 and spread normalized values across
        // 1..4 so common authored values such as 0.22/0.38 do not all collapse
        // to a one-pixel blur after rounding.
        radius: resolveNativeBloomRadius(authoredBloom?.radius),
        // §6.6 flag-on: the normalised 0..1 halo spread drives the v2 pyramid's
        // per-mip weights (legacy pixel kernels above 1 saturate at 1).
        ...(postFlagOn ? { spread: clampNumber(authoredBloom?.radius ?? 0.38, 0, 1) } : {}),
        ...(authoredBloom?.quality !== undefined ? { quality: authoredBloom.quality } : {}),
        ...(authoredBloom?.softKnee !== undefined ? { softKnee: authoredBloom.softKnee } : {}),
        ...(authoredBloom?.shoulder !== undefined ? { shoulder: authoredBloom.shoulder } : {})
      }
    } : {}),
    ...(authoredOcclusion ? {
      ssao: {
        // The renderer's SSAO radius is an integer sample-kernel size in pixels
        // (1-8), while the public effect `radius` is a world-space extent whose
        // default is 0.42. Passing the authored value straight through threw
        // "SSAO radius must be an integer in [1, 8]" and left the route with zero
        // draw calls, so it is mapped onto the kernel range instead.
        radius: Math.max(1, Math.min(8, Math.round((authoredOcclusion.radius ?? 0.42) * 8))),
        intensity: clampNumber(authoredOcclusion.intensity ?? 0.32, 0, 1),
        bias: 0.025
      }
    } : {}),
    // PRD-03 §6.4 (flag-on): exposure is a linear multiplier,
    // `output.exposure × colorGrade.exposure` (autoEv lands with C-13 auto-exposure).
    // The operator comes from C-38 `options.output`; "none" disables the pass.
    toneMapping: postFlagOn && authoredPostContext?.output?.toneMapping === "none"
      ? false
      : {
        // The flag-off legacy chain has no `output.exposure`; the grade's exposure still multiplies tone mapping there.
        exposure: postFlagOn
          ? (authoredPostContext?.output?.exposure ?? 1) * (typeof authoredColorGrade?.exposure === "number" ? authoredColorGrade.exposure : 1)
          : (typeof authoredColorGrade?.exposure === "number" && Number.isFinite(authoredColorGrade.exposure) && authoredColorGrade.exposure >= 0 ? authoredColorGrade.exposure : 1),
        whitePoint: 1,
        operator: postFlagOn
          ? (toneMappingOperatorFor(authoredPostContext?.output?.toneMapping) ?? "aces")
          : "aces",
        inputColorSpace: "linear",
        outputColorSpace: "srgb"
      },
    ...(authoredColorGrade ? {
      colorGrade: {
        contrast: clampNumber(authoredColorGrade.contrast ?? 1, 0, 3),
        saturation: clampNumber(authoredColorGrade.saturation ?? 1, 0, 3),
        // Legacy chains (`compat.post: "3.0"`, A3D_QR_POST off) have no S10/S10b stages, so the grade pass carries the
        // rest of the grade: vibrance in the display grade, temperature/tint/lift/gamma/gain/shadows/midtones/highlights
        // as the resolved S10 linear grade (applied before tone mapping) and the `.cube` LUT (applied after the grade).
        // The v2 chain reads those from `pipeline.grade` / `pipeline.lut` instead, so its pass stays contrast/saturation.
        ...(legacyPostChain ? legacyChainGradeFields(authoredColorGrade, legacyGradeDiagnostics) : {})
      }
    } : {}),
    ...(authoredOutline ? {
      outline: {
        color: [
          Math.round(outlineChannels[0] * 255),
          Math.round(outlineChannels[1] * 255),
          Math.round(outlineChannels[2] * 255),
          outlineTargets.targets ? Math.round(outlineChannels[3] * 255) : 255
        ] as const,
        width: Math.max(1, Math.min(6, Math.round(authoredOutline.width ?? 3))),
        threshold: clampNumber(authoredOutline.threshold ?? 0.12, 0, 4),
        opacity: clampNumber(authoredOutline.intensity ?? 0.9, 0, 1),
        // GU47 E-E (WP-5): `outline({ targets })` names become the renderer's
        // label match keys; an outline without targets adds nothing.
        ...outlineTargets,
        ...(hiddenInkChannels ? {
          hiddenInkColor: [
            Math.round(hiddenInkChannels[0] * 255),
            Math.round(hiddenInkChannels[1] * 255),
            Math.round(hiddenInkChannels[2] * 255),
            Math.round(hiddenInkChannels[3] * 255)
          ] as const
        } : {})
      }
    } : {}),
    // Flag-on: the resolved mode carries the forward-target sample count and
    // the FXAA pass presents through the dedicated r185 split + dither; a
    // `smaa` resolution submits the legacy `smaa` pass (the v2 S11 programs on
    // WebGL2, `executeWebGPUSmaa` on WebGPU, `smaaPixels` on the readback route).
    ...(resolvedAa ? { sampleCount: resolvedAa.sampleCount } : {}),
    ...(resolvedAa?.mode === "ssaa" ? { ssaa: { sampleLevel: authoredAntiAlias?.sampleLevel ?? 2 } } : {}),
    // E4: a tier-resolved fxaa (low tier, no authored node) must actually
    // submit its pass; flag-off legacy still requires an authored node.
    ...(fxaaRequested && (authoredAntiAlias || resolvedAa) ? { fxaa: resolvedAa ? { variant: "r185" as const, ...aaIntensityField } : { ...aaIntensityField } } : {}),
    ...(smaaRequested ? { smaa: { ...(authoredAntiAlias?.edgeMode ? { edgeMode: authoredAntiAlias.edgeMode } : {}), ...aaIntensityField } } : {}),
    ...(authoredSsr ? {
      ssr: {
        ...reflection,
        // A legacy or CPU fallback has no receiver coordinates. Keep it dark
        // for masked requests. The v2 GL and GPU stages take pipeline.ssr.
        intensity: reflection.mirrorIds ? 0 : clampNumber(authoredSsr.intensity ?? 0.9, 0, 2),
        maxDistance: clampNumber((authoredSsr as { maxDistance?: number }).maxDistance ?? 18, 0.5, 200),
        ...((authoredSsr as { roughness?: number }).roughness !== undefined
          ? { roughness: clampNumber((authoredSsr as { roughness?: number }).roughness!, 0, 1) }
          : {}),
        ...((authoredSsr as { thickness?: number }).thickness !== undefined
          ? { thickness: clampNumber((authoredSsr as { thickness?: number }).thickness!, 0.01, 10) }
          : {}),
        ...((authoredSsr as { steps?: number }).steps !== undefined
          ? { steps: rayBudgetSteppedDown ? 16 : clampNumber((authoredSsr as { steps?: number }).steps!, 16, 32) }
          : rayBudgetSteppedDown ? { steps: 16 } : {}),
        ...(canvasDefaults !== undefined ? { materialGuides: canvasDefaults.ssrMaterialGuides } : {})
      }
    } : {}),
    ...(authoredDof ? {
      depthOfField: {
        focusDepth: clampNumber(authoredDof.focus ?? 0.02, 0, 1),
        focusRange: clampNumber(0.02 + clampNumber(authoredDof.aperture ?? 0.35, 0, 1) * 0.3, 0.001, 1),
        maxRadius: Math.max(0, Math.min(8, Math.round(authoredDof.maxBlur ?? 4)))
      }
    } : {}),
    // §6.9 (Phase 3): on the strict v2 route the volumetric-fog node maps to
    // S4 god rays and the CPU `volumetric-light` pass is not emitted.
    ...(volumetricPass && !(postFlagOn && !authoredPostContext?.compatPost3) ? { volumetricLight: volumetricPass } : {}),
    // PRD-03 §6.11 / CCR-03-1 (flag-on): forward the real camera clipping so
    // depth-gated passes linearize against the authored range instead of the
    // 0.1/1000 placeholder.
    ...(postFlagOn ? {
      depthRange: {
        ...resolveCameraClipping({ near: snapshot.camera?.near, far: snapshot.camera?.far }),
        projection: (snapshot.camera?.mode === "orthographic" || snapshot.camera?.mode === "isometric" ? "orthographic" : "perspective") as "perspective" | "orthographic"
      }
    } : {})
  };

  // PRD-03 §7.1 / Phase 2 (flag-on): field allowlists + the v2 pipeline bag.
  // An unknown effect-node field throws POST_FIELD_UNSUPPORTED inside the
  // compile so `app.ready()` rejects before the first frame — the error never
  // lands in `diagnostics.errors`. `compat.post === "3.0"` opts out of the v2
  // chain entirely; flag-off warns (`option-ignored`) as before.
  const fieldDiagnostics: PostFieldDiagnostic[] = [...legacyGradeDiagnostics];
  for (const node of nodes) {
    if (node.kind !== "effect") continue;
    const nodeDiagnostics = validatePostEffectNode(node);
    if (nodeDiagnostics) fieldDiagnostics.push(...nodeDiagnostics);
  }
  const strictPostFields = postFlagOn && !authoredPostContext?.compatPost3;
  const rawBloomIntensity = authoredBloom?.postIntensity ?? authoredBloom?.intensity;
  if (!strictPostFields && typeof rawBloomIntensity === "number" && (rawBloomIntensity > 4 || rawBloomIntensity < 0)) {
    fieldDiagnostics.push({ code: "BLOOM_INTENSITY_CLAMPED", effect: "bloom", field: "intensity", message: `bloom intensity ${rawBloomIntensity} is outside [0, 4]; rendered at ${clampNumber(rawBloomIntensity, 0, 4)}.` });
  }
  // Q-03-2 (#95): flag-on, an authored effect whose serving chain has no GPU
  // pass is reported, never silently run on the CPU or dropped. On the
  // compat.post "3.0" legacy route, film grain and chromatic aberration have no
  // pass at all, and volumetric fog runs as the CPU `volumetric-light` pass.
  if (postFlagOn && !strictPostFields) {
    for (const effectName of ["film-grain", "chromatic-aberration"] as const) {
      // film-grain / chromatic-aberration are lane-03 factory ids outside the
      // frozen AuraEffectType union, so compare as strings.
      if (nodes.some((node) => node.kind === "effect" && (node.effect as string) === effectName)) {
        fieldDiagnostics.push({ code: "EFFECT_PENDING_GPU_PASS", effect: effectName, message: `${effectName} has no GPU pass on the compat.post "3.0" chain` });
      }
    }
    if (volumetricPass) {
      fieldDiagnostics.push({ code: "EFFECT_PENDING_GPU_PASS", effect: "volumetric-light", message: "volumetric fog runs as the CPU volumetric-light pass on the compat.post \"3.0\" chain" });
    }
  }
  if (strictPostFields) {
    const unsupported = fieldDiagnostics.find((diagnostic) => diagnostic.code === "POST_FIELD_UNSUPPORTED");
    if (unsupported) {
      throw new AuraRuntimeError("POST_FIELD_UNSUPPORTED", unsupported.message);
    }
    const tierSettings = QUALITY_TIERS[resolvedTier];
    // §6.8 (Phase 5): the C-27 row for the resolved tier gates which authored
    // or preset-contributed stages run (GTAO samples, DOF/MB enables, grain/CA).
    const tierResolution = resolvePostTier(tierSettings, resolvedTier, {
      taaResolved: taaRequested,
      autoExposureAuthored: authoredPostContext?.output?.autoExposure !== undefined && authoredPostContext?.output?.autoExposure !== false
    });
    const pipelineResult = createRootPostPipeline(snapshot, snapshot.camera, authoredPostContext?.output, tierSettings, lights, tierResolution, attach?.canvas, runtimeQuality?.renderScale);
    fieldDiagnostics.push(...pipelineResult.diagnostics);
    // On the v2 route, `pipeline.outputColorSpace` owns canvas color-space
    // negotiation (`webgpuOutputDefaults` / `executePostGraphWebGL2`). Leaving
    // `outputColorSpace: "srgb"` on `options.toneMapping` when `display-p3` is
    // requested contradicts `toneMappingDefaults.outputColorSpace` on WebGPU
    // (`WEBGPU_OUTPUT_COLOR_SPACE_UNSUPPORTED`).
    const omitLegacyToneSpace = pipelineResult.options.outputColorSpace === "display-p3"
      && options.toneMapping !== undefined && options.toneMapping !== false;
    // The operator and exposure come from the resolved pipeline: a look's or biome's post preset names them too, and
    // WebGPU tone-maps from this pass (it drew every agx / neutral / reinhard preset with ACES at exposure 1).
    const v2ToneMapping = options.toneMapping !== undefined && options.toneMapping !== false
      ? (() => {
        const { outputColorSpace, ...rest } = options.toneMapping;
        return {
          ...rest,
          operator: toneMappingOperatorFor(pipelineResult.options.toneMapping) ?? rest.operator,
          exposure: pipelineResult.options.exposure ?? rest.exposure,
          ...(omitLegacyToneSpace ? {} : { outputColorSpace })
        };
      })()
      : options.toneMapping;
    const pipelineAo = pipelineResult.options.ao && rayBudgetSteppedDown && typeof pipelineResult.options.ao === "object"
      ? {
        ...(pipelineResult.options.ao as Record<string, unknown>),
        directions: Math.min((pipelineResult.options.ao as { directions?: number }).directions ?? 4, 2),
        halfRes: true
      }
      : pipelineResult.options.ao;
    const pipelineSsr = pipelineResult.options.ssr && typeof pipelineResult.options.ssr === "object"
      ? {
        ...(pipelineResult.options.ssr as Record<string, unknown>),
        ...(canvasDefaults !== undefined ? { materialGuides: canvasDefaults.ssrMaterialGuides } : {}),
        ...(rayBudgetSteppedDown ? { steps: 16 } : {})
      }
      : pipelineResult.options.ssr;
    // The fields are readonly, so the v2 additions come in as a rebuilt
    // object — flag-off keeps the legacy bag untouched (byte-equal).
    options = {
      ...options,
      ...(v2ToneMapping ? { toneMapping: v2ToneMapping } : {}),
      ...(!tierResolution.ssr.enabled ? { ssr: undefined } : {}),
      ...(!tierResolution.dof.enabled ? { depthOfField: undefined } : {}),
      ...(!tierResolution.motionBlur.enabled ? { motionBlur: undefined } : {}),
      ...(!tierResolution.gtao.enabled ? { ssao: undefined } : {}),
      // v2 runs SMAA as S11 from `pipeline.antiAliasing`; the legacy pass would run it twice.
      ...(options.smaa ? { smaa: undefined } : {}),
      pipeline: {
        ...pipelineResult.options,
        ...(pipelineAo !== undefined ? { ao: pipelineAo } : {}),
        ...(pipelineSsr !== undefined ? { ssr: pipelineSsr } : {}),
        // The tier resolution (Phase 1) supplies the AA mode — the bridge's
        // "off" placeholder is never the answer under a strict field check.
        antiAliasing: resolvedAa?.mode ?? authoredAntiAlias?.mode ?? "off",
        // Phase 4: stamp the §8.6 TAA bag only when TAA actually runs — a
        // coverage fallback (msaa/smaa + TAA_VELOCITY_COVERAGE) must not
        // re-arm it through the `pipeline.taa` presence check in v2Stages.
        ...(authoredAntiAlias?.edgeMode ? { smaaEdgeMode: authoredAntiAlias.edgeMode } : {}),
        ...(aaIntensity < 1 ? { antiAliasIntensity: aaIntensity } : {}),
        ...(taaRequested ? {
          taa: {
            feedbackMin: Math.min(0.88, reconstruction.confidence),
            feedbackMax: Math.min(0.97, reconstruction.confidence),
            ...(reconstruction.temporal ? { reconstruction: "temporal" as const } : {}),
            varianceGamma: 1.0,
            // §6.8 tier kernel: Low/Medium resolve with the cheap medium S5 variant, High/Ultra the full one.
            variant: tierResolution.taa?.variant ?? "full",
            upscale: Boolean((pipelineResult.options.renderScale ?? 1) < 1),
            sharpness: typeof authoredAntiAlias?.sharpness === "number" ? authoredAntiAlias.sharpness : 0.2
          }
        } : {})
      },
      v2: true
    };
    // Multiple authored DoF nodes are not a proven twin: do not authorize
    // WebGPU to discard one as though it represented the other.
    if (nodes.filter(node => node.kind === "effect" && node.effect === "depth-of-field").length === 1) {
      linkRootDofTwin(options.depthOfField, pipelineResult.options.dof);
    }
    if (attach?.frameTime !== undefined) postV2ModulesReady().catch(() => undefined);
  }
  // C-31 feed (lane 03): the post/exposure diagnostics sections report what was
  // actually submitted — `toneMapping.exposure` carries the grade exposure on every chain.
  recordSubmittedPostprocess(options, {
    canvas: attach?.canvas,
    renderWidth,
    renderHeight,
    temporalRequested,
    authored: {
      bloom: bloomRequested && !isVisualDefaultNode(authoredBloom),
      // A 6.0 default stage is not an authored one (diagnostics `post.defaults` lists it).
      ambientOcclusion: Boolean(authoredAmbientOcclusion) && !isVisualDefaultNode(authoredAmbientOcclusion),
      contactOcclusion: Boolean(authoredContactOcclusion),
      colorGrade: Boolean(authoredColorGrade) && !isVisualDefaultNode(authoredColorGrade),
      antiAlias: Boolean(authoredAntiAlias),
      outline: Boolean(authoredOutline),
      ssr: Boolean(authoredSsr) && !isVisualDefaultNode(authoredSsr),
      depthOfField: Boolean(authoredDof),
      motionBlur: Boolean(authoredMotionBlur),
      volumetricFog: Boolean(authoredVolumetricFog),
      colorGradeExposure: typeof authoredColorGrade?.exposure === "number" ? authoredColorGrade.exposure : null,
      antiAliasMode: authoredAntiAlias?.mode ?? null,
      resolvedAntiAlias: resolvedAa
        ? { mode: resolvedAa.mode, sampleCount: resolvedAa.sampleCount,
          ...(options.ssaa ? { sampleLevel: options.ssaa.sampleLevel } : {}),
          ...(resolvedAa.reason ? { reason: resolvedAa.reason } : {}) }
        : null,
      depthRange: options.depthRange
        ? { near: options.depthRange.near, far: options.depthRange.far, projection: options.depthRange.projection ?? "perspective" }
        : null,
      fieldDiagnostics,
      v2: options.v2 === true
    }
  });
  return options;
}

const presetEffectNameCache = new Map<string, readonly string[]>();

/** Effect stages a post preset contributes (cached per preset id), so a 6.0 default never duplicates a look's stage. */
function presetEffectNames(id: AuraPostPresetId | undefined): readonly string[] {
  if (id === undefined) return [];
  let names = presetEffectNameCache.get(id);
  if (!names) {
    const preset = prd03PostPresets[id];
    names = preset ? preset.effects.map((builder) => builder.toJSON().effect) : [];
    presetEffectNameCache.set(id, names);
  }
  return names;
}

const productionTemporalSceneKeys = new WeakMap<AuraSceneSnapshot, string>();
const compiledTemporalSceneKeys = new WeakMap<object, WeakMap<AuraSceneSnapshot, string>>();

let productionTemporalSceneSequence = 0;

function productionTemporalSceneKey(snapshot: AuraSceneSnapshot, identity?: ProductionTemporalSceneIdentity): string {
  if (!identity) {
    let key = productionTemporalSceneKeys.get(snapshot);
    if (!key) { key = `root-scene-${++productionTemporalSceneSequence}`; productionTemporalSceneKeys.set(snapshot, key); }
    return key;
  }
  let scenes = compiledTemporalSceneKeys.get(identity.owner);
  if (!scenes) { scenes = new WeakMap(); compiledTemporalSceneKeys.set(identity.owner, scenes); }
  let key = scenes.get(identity.snapshot);
  if (!key) { key = `root-scene-${++productionTemporalSceneSequence}`; scenes.set(identity.snapshot, key); }
  return key;
}

/**
 * True when the post bag this scene would submit needs a depth-reading stage the WebGPU device has no native pass for.
 * Mirrors the Renderer check (`DEPTH_POSTPROCESS_UNSUPPORTED`, `postprocessRequiresDepthTexture`): the legacy passes,
 * and on the v2 chain the ssr / taa stages. Exempt because the WebGPU device runs them natively: depth of field,
 * ambient occlusion (the legacy ssao pass and the v2 ao stage) on its sampleable depth, and god rays, motion blur and
 * legacy volumetric light, which read the forward target's own depth attachment (`webgpuNativeDepthPassesCover` in the
 * renderer). A caller-supplied volumetric-light depth array needs no depth texture either: that frame keeps the
 * per-pass CPU kernel, which consumes the array.
 */
function postLacksWebgpuDepth(post: RendererPostProcessOptions, nativeDepthStages: readonly string[] = []): boolean {
  return webgpuDepthStagesMissing(post, nativeDepthStages).length > 0;
}

/** The depth-reading stages behind `postLacksWebgpuDepth`, named for the fallback report. */
function webgpuDepthStagesMissing(post: RendererPostProcessOptions, nativeDepthStages: readonly string[] = []): string[] {
  // Stages the renderer package reports as native on WebGPU over scene depth (W3: "ssr" with sampleable depth on any
  // frame, "ssr:msaa" on an explicit 4x frame whose only depth reader is SSR).
  const ssrMsaa = post.sampleCount === 4 && nativeDepthStages.includes("ssr:msaa");
  const native = (stage: string): boolean => nativeDepthStages.includes(stage) || (stage === "ssr" && ssrMsaa);
  const missing: string[] = [];
  if (volumetricLightLacksWebgpuDepth(post)) missing.push("volumetric-light");
  if (post.contactShadow && !post.contactShadow.depth) missing.push("contact-shadow");
  if (post.ssr && !post.ssr.depth && !native("ssr")) missing.push("legacy-ssr");
  const v2Bag = post.v2 === true && post.pipeline !== null && typeof post.pipeline === "object";
  // The native legacy ssao pass reads single-sample depth only; on a 4x forward target only the v2 GTAO stage
  // (which loads the multisampled attachment) replaces it, so a legacy-only ssao on msaa still needs WebGL2.
  if (post.ssao && !post.ssao.depth && (post.sampleCount ?? 1) > 1 && !(v2Bag && (post.pipeline as { ao?: unknown }).ao)) missing.push("legacy-ssao-msaa");
  if (!v2Bag) return missing;
  const bag = post.pipeline as { ssr?: unknown; taa?: unknown; antiAliasing?: unknown };
  if (bag.ssr && !native("ssr")) missing.push("ssr");
  if ((bag.taa || bag.antiAliasing === "taa") && (!native("taa") || !webgpuTaaEligible(post, bag))) missing.push("taa");
  return missing;
}

/**
 * Legacy volumetric light without a caller depth array runs on the WebGPU native chain only when the frame stays on the
 * fused device route. A cpu-deterministic frame, or a companion pass outside that route (chromatic aberration, film
 * grain, contact shadow, SSAO, SSR), sends it to the CPU kernel, which needs the sampleable depth texture. Conservative
 * superset of the renderer's `webgpuNativeDepthPassesCover`, so the pre-check never passes a frame the renderer rejects.
 */
function volumetricLightLacksWebgpuDepth(post: RendererPostProcessOptions): boolean {
  if (!post.volumetricLight || post.volumetricLight.depth) return false;
  return post.execution === "cpu-deterministic" || Boolean(post.chromaticAberration || post.filmGrain || post.contactShadow || post.ssao || post.ssr);
}

type WebgpuPostGap = { readonly code: string; readonly missing: readonly string[] };

/**
 * Every gap the scene's final post bag (authored look, output context, tier AA) has on WebGPU, from the same compile the
 * frame path submits: the sampleable-depth gap above, then the caller-supplied native depth-of-field combination check
 * (owned by the renderer package). Checked before a WebGPU context is taken, so the app can still choose WebGL2.
 */
function webgpuPostGapForPostprocess(
  snapshot: AuraSceneSnapshot,
  canvas: HTMLCanvasElement | OffscreenCanvas,
  dofGap?: (post: RendererPostProcessOptions) => WebgpuPostGap | undefined,
  nativeDepthStages?: readonly string[]
): WebgpuPostGap | undefined {
  let post: RendererPostProcessOptions;
  try { post = createProductionRuntimePostprocess(snapshot, [], canvas.width, canvas.height, true, { canvas }); } catch { return undefined; }
  // "depth-textures" stays first for existing readers; the stage names say which pass lacks a WebGPU twin.
  if (postLacksWebgpuDepth(post, nativeDepthStages)) return { code: "DEPTH_POSTPROCESS_UNSUPPORTED", missing: ["depth-textures", ...webgpuDepthStagesMissing(post, nativeDepthStages)] };
  let gap: WebgpuPostGap | undefined;
  try { gap = dofGap?.(post); } catch { return undefined; }
  // Scene content is no gap: frames the coverage-proof DoF route cannot draw (lit or custom materials, environment
  // backgrounds, fog, particles) take the renderer's general scene DoF route over the frame's own depth.
  return gap;
}

Object.defineProperty(createProductionRuntimePostprocess, Symbol.for("@aura3d/root-postprocess/webgpu-post-gap/v1"), {
  value: webgpuPostGapForPostprocess, configurable: true
});
