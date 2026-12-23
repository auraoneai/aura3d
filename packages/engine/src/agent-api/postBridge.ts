/**
 * PRD-03 — C-13 engine bridge: submitted postprocess telemetry, the C-31
 * `post`/`exposure` diagnostics sections, and the `MountedPostSurface` extension.
 * One module because it is the lane-owned seam between the compiler bridge and
 * the app surface.
 *
 * Diagnostics truthfulness (C-31): `compiler/postprocess.ts` records the exact
 * `RendererPostProcessOptions` it hands the renderer on every mount. The
 * sections read this store instead of `app.diagnostics()` — sections run
 * *inside* `diagnostics()`, so calling back into it would recurse. Anything
 * not measurable engine-side is either `null` or explicitly marked unavailable
 * when its existing shape includes placeholder counts. Recording never alters
 * the submitted options and runs identically flag-off: the `post` section must
 * report what the legacy chain executes today.
 */

import { outlineStyleFields, validOutlineStyleField, outlineTargetsOfNode } from "./nodes/outlineTargets.js";
import { AuraSceneBuilder } from "./nodes/scene.js";
import { parseColorCube, bakeColorLutTexture } from "@aura3d/assets/runtime";
import { reflectionFields } from "./ssrSelection.js";
import {
  createRendererPostprocessPlanDiagnostics,
  postGraphV2LastOutcome,
  postBloomSelection,
  postSkippedReasons,
  postStagesRan,
  postV2ModulesReady,
  customPostPassProgramsSettled,
  prepareCustomPostPassPrograms,
  postVelocityCoverage,
  qrCoreOutputOn,
  resolveHdrGradeUniforms,
  runtimeQualityStateFor,
  volumetricLightDirection,
  type CollectedLight,
  type RendererPostProcessOptions
} from "@aura3d/rendering";
import {
  registerPostPass,
  registeredPostPasses,
  type PostInsertAt,
  type PostPassDescriptor,
  type PostPipelineOptions,
  type PostSpace,
  type AuraQualityTier,
  type AuraQualityTierSettings,
  type QrFlags
} from "@aura3d/rendering/contracts";
import type { BloomOptionsV2, PostTierResolution, Texture } from "@aura3d/rendering";
import type { AuraCustomPostPass, AuraPostPassOrder, AuraPostSurface } from "../contracts/post.js";
import type { AuraOutputOptions } from "../contracts/output.js";
import { AuraRuntimeError } from "./compiler/errors.js";
import { groups } from "./nodes/groups.js";
import type { AuraApp, AuraCreateAppOptions, AuraEffectNode, AuraSceneNode, AuraSceneSnapshot, AuraTextureRef } from "./nodes/types.js";
import { expandPostPreset } from "./postPresets.js";
import { mergeLookColorGrade } from "./looks/lookGrade.js";
import { withBiomePost } from "./world/biomePost.js";
import { lookOutputPreset } from "./looks/lookOutputPreset.js";
import { colorToRgba } from "./colorUtils.js";
import { auraTextureRefTexture } from "./nodes/texture.js";
import { createSceneOutputs } from "./post/sceneOutputs.js";
import { createSceneTransition } from "./post/sceneTransition.js";
import { drawScenePass, snapshotScenePass } from "./post/scenePass.js";
import { createPostStack } from "./post/postStack.js";
import { createPostChainHandle, lowerPostPassMask, type AuraPostChain, type AuraPostChainHandle } from "./post/postChain.js";
import { resolveAppOutputColorPolicy } from "./app/colorManagement.js";
import {
  canvasMsaaDirectPathBlockers,
  directPathVetoReasons,
  renderPathBlockers,
  resolveAppRenderPath
} from "./app/renderPath.js";
import { visualDefaultsNeedPost } from "./visualDefaultOptions.js";
import { globalIlluminationSsgiFallback } from "./compiler/sceneLighting.js";

// These stores only use canvas identity. DOM diagnostics overlays are mounted
// elsewhere and do not exist for an OffscreenCanvas.
type PostCanvas = HTMLCanvasElement | OffscreenCanvas;

/* ------------------------------------------------------------------------- */
/* Submitted postprocess telemetry                                           */
/* ------------------------------------------------------------------------- */

export interface AuthoredPostSummary {
  readonly bloom: boolean;
  readonly ambientOcclusion: boolean;
  readonly contactOcclusion: boolean;
  readonly colorGrade: boolean;
  readonly antiAlias: boolean;
  readonly outline: boolean;
  readonly ssr: boolean;
  readonly depthOfField: boolean;
  readonly motionBlur: boolean;
  readonly volumetricFog: boolean;
  readonly colorGradeExposure: number | null;
  readonly antiAliasMode: string | null;
  /** Phase 1 (flag-on): the C-27 tier AA resolution that produced the submit. */
  readonly resolvedAntiAlias?: { readonly mode: string; readonly sampleCount: number; readonly sampleLevel?: number; readonly reason?: string } | null;
  /** Phase 1 (flag-on): the camera clipping forwarded to the legacy chain (CCR-03-1). */
  readonly depthRange?: { readonly near: number; readonly far: number; readonly projection: string } | null;
  /** Phase 2 (§7.1): field-validation diagnostics — deprecated + unsupported + informational. */
  readonly fieldDiagnostics?: readonly PostFieldDiagnostic[];
  /** Phase 2 (C-13): the assembled v2 pipeline options, when strict+flag-on. */
  readonly v2?: boolean;
}

export interface SubmittedPostprocessRecord {
  readonly sequence: number;
  readonly atMs: number;
  readonly renderWidth: number;
  readonly renderHeight: number;
  readonly temporalRequested: boolean;
  readonly options: RendererPostProcessOptions;
  readonly authored: AuthoredPostSummary;
}

let latest: SubmittedPostprocessRecord | null = null;

/**
 * Per-app binding (review P2): a module-global record is overwritten by
 * whichever app compiles most recently, and the compile runs inside the
 * app's async mount — after `ext.create` — so factory-time binding cannot
 * attribute it. The compile's canvas is the one handle that reaches both
 * sides: `createProductionRuntimePostprocess` records it, and
 * `collectPostSection(app)`/`collectExposureSection(app)` resolve the record
 * through `app.canvas`. Headless apps (no canvas) keep reading `latest`.
 */
const canvasRecords = new WeakMap<PostCanvas, SubmittedPostprocessRecord>();
interface ScopedPostDiagnosticView {
  readonly viewId: string | number;
  readonly frameId: number;
  readonly skipped: readonly string[];
  readonly stagesRan: readonly string[];
  readonly outcome: string | null;
}
interface CanvasPostBinding {
  readonly reader: () => readonly ScopedPostDiagnosticView[];
  readonly scopeId?: object;
  owner?: object;
}
const canvasDiagnosticReaders = new WeakMap<PostCanvas, CanvasPostBinding>();
const canvasPostOwners = new WeakMap<PostCanvas, object>();
const reconstructionPasses = new WeakMap<PostPassDescriptor, AuraCustomPostPass>();
/** Re-evaluate the active chain every frame so removal stops allocating history. */
export function reconstructionForCanvas(canvas?: PostCanvas) {
  let temporal = false;
  let confidence = 1;
  let requested = false;
  for (const descriptor of registeredPostPasses()) {
    const pass = reconstructionPasses.get(descriptor);
    if (!pass || pass.enabled === false || scopedPassOwners.get(descriptor)?.canvas !== canvas) continue;
    if (!pass.reconstruction) {
      requested ||= descriptor.inputs.some(input => input === "reactive" || input === "velocity" || input === "previousDepth");
      continue;
    }
    const { mode, confidence: limit } = pass.reconstruction;
    if (mode === "spatial") continue;
    requested = true;
    temporal ||= mode === "temporal";
    confidence = Math.min(confidence, limit);
  }
  return { requested, temporal, confidence };
}

const scopedPassOwners = new WeakMap<PostPassDescriptor, { readonly canvas: PostCanvas; readonly logicalId: string }>();

/** Bind the renderer mounted on this canvas; an old unmount cannot remove a newer binding. */
export function bindPostDiagnosticReader(canvas: PostCanvas, reader: () => readonly ScopedPostDiagnosticView[], scopeId?: object): () => void {
  const binding: CanvasPostBinding = { reader, scopeId, owner: canvasPostOwners.get(canvas) };
  canvasDiagnosticReaders.set(canvas, binding);
  return () => { if (canvasDiagnosticReaders.get(canvas) === binding) canvasDiagnosticReaders.delete(canvas); };
}
let sequence = 0;

export function recordSubmittedPostprocess(
  options: RendererPostProcessOptions,
  context: {
    readonly renderWidth: number;
    readonly renderHeight: number;
    readonly temporalRequested: boolean;
    readonly authored: AuthoredPostSummary;
    readonly canvas?: PostCanvas;
  }
): void {
  sequence += 1;
  latest = {
    sequence,
    atMs: Date.now(),
    renderWidth: context.renderWidth,
    renderHeight: context.renderHeight,
    temporalRequested: context.temporalRequested,
    options,
    authored: context.authored
  };
  if (context.canvas) canvasRecords.set(context.canvas, latest);
}

export function latestSubmittedPostprocess(): SubmittedPostprocessRecord | null {
  return latest;
}

/** The last postprocess submission recorded for `canvas` (null before its first compile). */
export function submittedPostprocessFor(canvas: PostCanvas): SubmittedPostprocessRecord | null {
  return canvasRecords.get(canvas) ?? null;
}

/** Test hook: clears the store between specs. */
export function resetSubmittedPostprocess(): void {
  latest = null;
  sequence = 0;
}

/* ------------------------------------------------------------------------- */
/* Authored post context (C-38 `options.output` + `post.setQualityTier`)       */
/* ------------------------------------------------------------------------- */

/**
 * The compiler runs outside `createAuraApp`'s options scope, so the C-38
 * `output` options and the requested quality tier are recorded here at app
 * creation / `post.setQualityTier` call time. The compiler reads this store
 * to wire PRD-03 Phase-1 behaviour (exposure product, operator, tier AA,
 * real depth range) — flag-gated by `flags.post` recorded alongside.
 */
export interface AuthoredPostContext {
  readonly flags: { readonly post: boolean };
  readonly output: AuraOutputOptions | undefined;
  readonly qualityTier: AuraQualityTier | "auto" | null;
  /** `compat.post === "3.0"` forces `pipeline: "legacy"` on the v2 bridge (§7.1). */
  readonly compatPost3: boolean;
}

interface MutableAuthoredPostContext {
  flags: { readonly post: boolean };
  output: AuraOutputOptions | undefined;
  qualityTier: AuraQualityTier | "auto" | null;
  compatPost3: boolean;
}

let authoredContext: MutableAuthoredPostContext | null = null;

/**
 * Per-app authored context — same async-mount scoping fix as `canvasRecords`
 * (review P2): two apps created back-to-back both run `ext.create` before
 * either async mount compiles, so a global context would hand the SECOND
 * app's flags/options to the first app's compile. Keyed by `app.canvas`.
 */
const canvasAuthored = new WeakMap<PostCanvas, MutableAuthoredPostContext>();

/** Called by the `prd03.post` app extension once per `createAuraApp`. */
export function recordAuthoredPostContext(ctx: { readonly flags: QrFlags; readonly options: unknown }, app?: AuraApp): void {
  if (ctx.options instanceof AuraSceneBuilder) return;
  const options = (ctx.options ?? {}) as AuraCreateAppOptions;
  const authoredOutput = options.output !== undefined || options.renderer?.output !== undefined
    ? { ...options.renderer?.output, ...options.output }
    : undefined;
  authoredContext = {
    flags: { post: ctx.flags.on("A3D_QR_POST") },
    output: authoredOutput ? { ...authoredOutput, ...resolveAppOutputColorPolicy(authoredOutput) } : undefined,
    qualityTier: app?.canvas ? null : authoredContext?.qualityTier ?? null,
    compatPost3: options.compat?.post === "3.0"
  };
  if (app?.canvas) canvasAuthored.set(app.canvas, authoredContext);
}

/** Runtime output updates belong only to the app whose canvas owns the bridge. */
export function updateAuthoredPostOutput(app: AuraApp, output: Partial<AuraOutputOptions>): void {
  const context = app.canvas ? canvasAuthored.get(app.canvas) : undefined;
  if (context) context.output = { ...context.output, ...output };
}

export function latestAuthoredPostContext(): AuthoredPostContext | null {
  return authoredContext;
}

/** Resolve a canvas independently; only canvas-less callers use the legacy latest context. */
export function authoredPostContextFor(canvas?: PostCanvas): AuthoredPostContext | null {
  return canvas ? canvasAuthored.get(canvas) ?? null : authoredContext;
}

function recordPostQualityTier(tier: AuraQualityTier | "auto", canvas?: PostCanvas): void {
  const target = canvas ? canvasAuthored.get(canvas) : authoredContext;
  if (target) {
    target.qualityTier = tier;
  } else {
    const context = { flags: { post: false }, output: undefined, qualityTier: tier, compatPost3: false };
    if (canvas) canvasAuthored.set(canvas, context);
    else authoredContext = context;
  }
}

/** Test hook: clears the authored context between specs. */
export function resetAuthoredPostContext(): void {
  authoredContext = null;
}

/* ------------------------------------------------------------------------- */
/* C-31 sections                                                             */
/* ------------------------------------------------------------------------- */

export interface PostSectionReport {
  readonly pipeline: "legacy" | "v2";
  readonly present: boolean;
  readonly requestedPasses: readonly string[];
  readonly submittedPasses: readonly string[];
  readonly pixelBackedPasses: readonly string[];
  readonly droppedPasses: readonly string[];
  readonly missingInputs: readonly string[];
  readonly executionMode: string | null;
  readonly readbackPasses: readonly string[];
  readonly fusedLdr: boolean;
  readonly targetFormat: string | null;
  readonly temporalRequested: boolean;
  /** Phase 1 (flag-on): the tier-AA resolution that produced the submit, with its reason. */
  readonly antiAlias: { readonly mode: string; readonly sampleCount: number; readonly sampleLevel?: number; readonly reason?: string; readonly tier: string } | null;
  /**
   * Velocity-binder counts track rigid-model transform history, not pixel
   * writes. `available: true` indicates a scoped observation; `false` or an
   * absent flag means the counts are not established measurements. The current
   * bridge has no item context, so its zero counts are unavailable placeholders,
   * not evidence of a static scene. `null` means no submission or no enabled
   * post context.
   */
  readonly velocityCoverage: {
    readonly items: number;
    readonly withVelocity: number;
    readonly moving: number;
    readonly movingWithHistory: number;
    readonly available?: boolean;
  } | null;
  /** Things the submit intentionally did not run (PRD §7.2 reasons + dropped passes + §6.9 runtime skips). */
  readonly skipped: readonly string[];
  /** C-31 stage trace (flag on): v2 HDR stages executed on the last frame. */
  readonly bloomSelection?: ReturnType<typeof postBloomSelection>;
  readonly stagesRan?: readonly string[];
  /** Per-view reports for this mounted renderer; absent for legacy unscoped callers. */
  readonly views?: readonly ScopedPostDiagnosticView[];
  readonly lut?: { readonly status: "ready" | "pending" | "failed"; readonly colorDomain: "display-srgb"; readonly intensity: number };
  readonly customPasses: readonly { readonly id: string; readonly status: string }[];
  readonly warnings: readonly string[];
  readonly source: "agent-api/postBridge.ts + RendererPostprocessPlanDiagnostics";
}

export interface ExposureSectionReport {
  readonly present: boolean;
  /** The multiplier the tone-mapping pass received (uniform sent). `null` when no post chain ran. */
  readonly applied: number | null;
  readonly operator: string | null;
  readonly whitePoint: number | null;
  readonly inputColorSpace: string | null;
  readonly outputColorSpace: string | null;
  /** Authored-but-unconsumed values, reported so the drop is visible (not silent). */
  readonly authoredGradeExposure: number | null;
  readonly outputExposureAuthored: number | null;
  readonly source: "agent-api/postBridge.ts";
}

/** Depth-consuming legacy passes — mirrors `postprocessRequiresDepthTexture`. */
function submittedNeedsDepthTexture(options: RendererPostProcessOptions): boolean {
  return Boolean(
    (options.volumetricLight && !options.volumetricLight.depth) ||
    (options.depthOfField && !options.depthOfField.depth) ||
    (options.contactShadow && !options.contactShadow.depth) ||
    (options.ssao && !options.ssao.depth) ||
    (options.ssr && !options.ssr.depth)
  );
}

function planForSubmitted(options: RendererPostProcessOptions, width: number, height: number) {
  const targetFormat = options.targetFormat ?? "rgba8";
  return createRendererPostprocessPlanDiagnostics(options, {
    sourceTargetFormat: targetFormat,
    targetFormat,
    // The production WebGL2 device implements presentLdrPostprocess; a mounted
    // forward target carries a depth texture exactly when the submitted chain
    // consumes depth.
    nativeLdrPostprocess: true,
    rendererDepthAvailable: submittedNeedsDepthTexture(options),
    rendererTemporalAvailable: Boolean(options.temporal),
    width,
    height
  });
}

export function collectPostSection(app: AuraApp): PostSectionReport {
  const submitted = app.canvas ? canvasRecords.get(app.canvas) ?? null : latestSubmittedPostprocess();
  const authoredContext = app.canvas ? canvasAuthored.get(app.canvas) ?? null : latestAuthoredPostContext();
  const scopedViews = app.canvas ? canvasDiagnosticReaders.get(app.canvas)?.reader() ?? [] : null;
  const outcomes = scopedViews ? [...new Set(scopedViews.map(view => view.outcome ?? "not-executed"))] : [];
  const scopedOutcome = outcomes.length === 0 ? "not-executed" : outcomes.length === 1 ? outcomes[0]! : "multiple-views";
  // 03-S18c: report what the renderer executed, not what was authored.
  // Registered C-13 passes run only when the v2 seam ran the stages
  // (`postGraphV2LastOutcome() === "v2"`); otherwise the reason names the
  // chain that served the frame (flag off, compat.post "3.0", a WebGPU
  // backend, cpu-deterministic, unfusable passes, modules still loading, or
  // `not-executed` when no postprocess frame reached the seam).
  const customStatus = !authoredContext?.flags.post
    ? "legacy-chain:A3D_QR_POST-off"
    : authoredContext.compatPost3
      ? "legacy-chain:compat.post-3.0"
      : scopedViews ? scopedOutcome : postGraphV2LastOutcome() ?? "not-executed";
  const custom = registeredPostPasses().filter(pass => {
    const owner = scopedPassOwners.get(pass);
    return !app.canvas || !owner || owner.canvas === app.canvas;
  }).map(pass => ({ id: scopedPassOwners.get(pass)?.logicalId ?? pass.id, status: customStatus }));
  const empty = {
    present: false,
    requestedPasses: [],
    submittedPasses: [],
    pixelBackedPasses: [],
    droppedPasses: [],
    missingInputs: [],
    executionMode: null,
    readbackPasses: [] as readonly string[],
    fusedLdr: false,
    targetFormat: null,
    temporalRequested: false,
    velocityCoverage: null,
    skipped: [] as readonly string[],
    warnings: [] as readonly string[]
  };
  const antiAlias = submitted?.authored.resolvedAntiAlias
    ? {
      ...submitted.authored.resolvedAntiAlias,
      tier: authoredContext?.qualityTier ?? "high"
    }
    : null;
  if (!submitted) {
    return {
      pipeline: "legacy",
      ...empty,
      antiAlias: null,
      customPasses: custom,
      source: "agent-api/postBridge.ts + RendererPostprocessPlanDiagnostics"
    };
  }
  const plan = planForSubmitted(submitted.options, submitted.renderWidth, submitted.renderHeight);
  const lut = (submitted.options.pipeline as PostPipelineOptions | undefined)?.lut as PostPipelineLutBag | undefined;
  const failedLut = submitted.authored.fieldDiagnostics?.some(d => d.code === "POST_LUT_UNAVAILABLE");
  return {
    pipeline: submitted.authored.v2 ? "v2" : "legacy",
    present: true,
    ...(lut || failedLut ? { lut: {
      status: lut?.status ?? (failedLut ? "failed" : "ready"),
      colorDomain: "display-srgb" as const,
      intensity: lut && !lut.status ? lut.intensity : 0
    } } : {}),
    requestedPasses: plan.requestedPassNames,
    submittedPasses: plan.submittedPassNames,
    pixelBackedPasses: plan.pixelBackedPassNames,
    droppedPasses: plan.plannedVsActual.dropped,
    missingInputs: plan.missingInputs,
    executionMode: plan.executionMode,
    readbackPasses: plan.readbackPassNames,
    fusedLdr: plan.canFuseLdr,
    targetFormat: plan.targetFormat,
    temporalRequested: submitted.temporalRequested,
    velocityCoverage: authoredContext?.flags.post ? postVelocityCoverage() : null,
    antiAlias,
    skipped: [
      ...(antiAlias?.reason ? [`aa:${antiAlias.reason}`] : []),
      ...plan.plannedVsActual.dropped,
      // §6.3: the indirect-fraction feature is registered but the lane-01
      // program generator is still the PR 0a stub — AO applies the
      // `u_aoFallbackStrength` path until C-02 lands real.
      ...(authoredContext?.flags.post && (submitted.authored.ambientOcclusion || submitted.authored.contactOcclusion)
        ? ["AO_INDIRECT_FRACTION_PENDING"]
        : []),
      // §6.9: a non-GPU pass the renderer skipped is recorded where it is skipped (`postCpuPassSkipped`) and arrives
      // through `postSkippedReasons` below. The plan's "pixel-backed" list is every submitted pass (GPU ones included),
      // so it is not a skip list: mapping it here reported bloom, tone mapping, grade and GTAO as POSTPROCESS_PASS_NOT_GPU
      // in production builds while they rendered.
      // §6.9: runtime record-and-skip reasons from the renderer / v2 drivers.
      // Selective bloom fallbacks are keyed per canvas (4.7.x) and reported
      // even on the legacy post route; scoped per-view reasons (native 5.0)
      // stay authoritative for everything else when the post flag is on.
      ...(authoredContext?.flags.post
        ? scopedViews
          ? [...new Set([
              ...scopedViews.flatMap(view => view.skipped),
              ...postSkippedReasons(app.canvas).filter((reason) => reason.startsWith("POST_SELECTIVE_BLOOM_UNAVAILABLE:"))
            ])]
          : postSkippedReasons(app.canvas)
        : postSkippedReasons(app.canvas).filter((reason) => reason.startsWith("POST_SELECTIVE_BLOOM_UNAVAILABLE:")))
    ],
    ...(authoredContext?.flags.post ? { stagesRan: scopedViews ? scopedViews.flatMap(view => view.stagesRan) : postStagesRan() } : {}),
    ...(scopedViews ? { views: scopedViews } : {}),
    bloomSelection: postBloomSelection(app.canvas),
    customPasses: custom,
    warnings: [
      ...plan.clarityWarnings,
      // §7.1: flag-off unknown fields warn as `option-ignored`; deprecated
      // fields + informational diagnostics keep their §7.1 names.
      ...(submitted.authored.fieldDiagnostics ?? []).map((diagnostic) =>
        diagnostic.code === "POST_FIELD_UNSUPPORTED" && !authoredContext?.flags.post
          ? `option-ignored:${diagnostic.effect}.${diagnostic.field}`
          : diagnostic.field
            ? `${diagnostic.code}:${diagnostic.effect}.${diagnostic.field}`
            : diagnostic.code === "POST_DUPLICATE_STAGE" && diagnostic.winner
              ? `${diagnostic.code}:${diagnostic.effect}:${diagnostic.winner.name ?? diagnostic.winner.effect}(${diagnostic.winner.source}) over ${(diagnostic.dropped ?? []).map((c) => `${c.name ?? c.effect}(${c.source})`).join(",")}`
              : `${diagnostic.code}:${diagnostic.effect}`)
    ],
    source: "agent-api/postBridge.ts + RendererPostprocessPlanDiagnostics"
  };
}

export function collectExposureSection(app: AuraApp): ExposureSectionReport {
  const submitted = app.canvas ? canvasRecords.get(app.canvas) ?? null : latestSubmittedPostprocess();
  const authoredContext = app.canvas ? canvasAuthored.get(app.canvas) ?? null : latestAuthoredPostContext();
  const toneMapping = submitted?.options.toneMapping;
  const toneMappingOptions = typeof toneMapping === "object" && toneMapping !== null ? toneMapping : undefined;
  return {
    present: submitted !== null,
    applied: toneMapping === false ? null : (toneMappingOptions?.exposure ?? (submitted ? 1 : null)),
    operator: (submitted?.options.pipeline as PostPipelineOptions | undefined)?.toneMapping === "custom" ? "custom"
      : toneMapping === false ? "off" : (toneMappingOptions?.operator ?? (submitted ? "aces" : null)),
    whitePoint: toneMappingOptions?.whitePoint ?? null,
    inputColorSpace: toneMappingOptions?.inputColorSpace ?? null,
    outputColorSpace: toneMappingOptions?.outputColorSpace ?? (submitted?.options.pipeline as PostPipelineOptions | undefined)?.outputColorSpace ?? null,
    authoredGradeExposure: submitted?.authored.colorGradeExposure ?? null,
    outputExposureAuthored: typeof authoredContext?.output?.exposure === "number" ? authoredContext.output.exposure : null,
    source: "agent-api/postBridge.ts"
  };
}

/* ------------------------------------------------------------------------- */
/* C-13 app surface                                                          */
/* ------------------------------------------------------------------------- */

let customPassSequence = 0;

/** Space implied by the anchor a custom pass inserts at. */
function spaceForAnchor(insertAt: PostInsertAt): PostSpace {
  return insertAt === "after-tonemap" ? "display" : "linear-hdr";
}

/**
 * SH-03: `AuraPostPassOrder` named slots map to fixed ordering keys inside the
 * chosen `insertAt` anchor — bloom slots sort before tonemap slots, so a pass
 * ordered "before-bloom" always precedes one ordered "after-tonemap" sharing
 * the anchor. Numbers are absolute keys (sorted ascending); omitted `order`
 * keeps registration order (`v2Stages` sorts stably).
 */
const ORDER_SLOT_KEYS: Record<Exclude<AuraPostPassOrder, number>, number> = {
  "before-bloom": 10,
  "after-bloom": 20,
  "before-tonemap": 30,
  "after-tonemap": 40
};

const descriptorOrder = (order: AuraPostPassOrder | undefined): number | undefined =>
  typeof order === "number" ? order : order ? ORDER_SLOT_KEYS[order] : undefined;

/** SH-03 `setPassUniform` store: descriptor id → key → value, merged over authored uniforms. */
const passUniformOverrides = new Map<string, Map<string, number | readonly number[]>>();

/** `setPassTexture` store: descriptor id → sampler uniform → texture handle (`null` removes an authored one). */
const passTextureOverrides = new Map<string, Map<string, AuraTextureRef | null>>();
const NO_PASS_TEXTURES: Readonly<Record<string, Texture | null>> = Object.freeze({});

/**
 * `AuraCustomPostPass` → `PostPassDescriptor`. Custom fragments are GPU-only by
 * contract (`AuraCustomPostPass` carries fragment/uniforms, never a cpu run).
 */
function customPassToDescriptor(pass: AuraCustomPostPass, canvas: PostCanvas | undefined, owner: object,
  scopedOverrides: Map<string, Map<string, number | readonly number[]>>,
  scopedTextureOverrides: Map<string, Map<string, AuraTextureRef | null>> = passTextureOverrides): PostPassDescriptor {
  customPassSequence += 1;
  const logicalId = `prd03.custom.${pass.name || `pass-${customPassSequence}`}`;
  let id = logicalId;
  while (canvas && registeredPostPasses().some(existing => existing.id === id)) {
    id = `${logicalId}.scope-${customPassSequence++}`;
  }
  const uniforms = pass.uniforms;
  const order = descriptorOrder(pass.order);
  const descriptor: PostPassDescriptor = {
    id,
    owner: "prd03",
    flag: "A3D_QR_POST",
    space: spaceForAnchor(pass.insertAt),
    insertAt: pass.insertAt,
    inputs: pass.inputs ?? ["color"],
    ...(pass.contactMask ? { contactMask: true } : {}),
    ...(canvas && pass.reconstruction?.mode === "spatial" ? {
      displaySize: () => ({ width: Math.max(1, canvas.width), height: Math.max(1, canvas.height) })
    } : {}),
    ...(pass.vertex ? { vertex: pass.vertex } : {}),
    ...(pass.destination ? { destination: pass.destination } : {}),
    ...(pass.viewport ? { viewport: pass.viewport } : {}),
    ...(pass.loadOp ? { loadOp: pass.loadOp } : {}),
    ...(pass.storeOp ? { storeOp: pass.storeOp } : {}),
    fragment: { glsl: pass.fragment.glsl, ...(pass.fragment.wgsl ? { wgsl: pass.fragment.wgsl } : {}) },
    uniforms: () => {
      const overrides = (canvas ? scopedOverrides : passUniformOverrides).get(logicalId);
      return overrides?.size ? { ...uniforms, ...Object.fromEntries(overrides) } : uniforms ?? {};
    },
    // SH-03: `enabled:false` stays registered but skips execution (v2Stages /
    // WebGPU both evaluate this callback each frame).
    enabled: () => pass.enabled !== false,
    ...(pass.outputRole ? { activeOutputRole: () => {
      if (pass.enabled === false) return undefined;
      if (pass.outputRole === "film") {
        const overrides = (canvas ? scopedOverrides : passUniformOverrides).get(logicalId);
        const noise = overrides?.get("u_noise") ?? uniforms?.u_noise;
        if (typeof noise !== "number" || noise <= 0) return undefined;
      }
      return pass.outputRole;
    } } : {}),
    textures: () => {
      const overrides = (canvas ? scopedTextureOverrides : passTextureOverrides).get(logicalId);
      if (!pass.textures && !pass.previous && !overrides?.size) return NO_PASS_TEXTURES;
      const resolved: Record<string, Texture | null> = {};
      for (const [key, handle] of Object.entries(pass.previous ?? {})) {
        const target = typeof handle === "function" ? handle() : handle;
        resolved[key] = target.disposed ? null : target.colorTexture;
      }
      for (const [key, ref] of Object.entries(pass.textures ?? {})) resolved[key] = auraTextureRefTexture(ref);
      if (overrides) for (const [key, ref] of overrides) { if (ref === null) delete resolved[key]; else resolved[key] = auraTextureRefTexture(ref); }
      return resolved;
    },
    ...(canvas ? { postScopeMatches: (scopeId: object | undefined) => {
      const binding = canvasDiagnosticReaders.get(canvas);
      return scopeId !== undefined && binding?.scopeId === scopeId && binding.owner === owner;
    } } : {}),
    ...(order !== undefined ? { order } : {}),
    gpuOnly: true,
    ...(pass.saveAs !== undefined ? { saveAs: pass.saveAs } : {}),
    ...(pass.source !== undefined ? { source: pass.source } : {}),
    ...(pass.reads !== undefined ? { reads: pass.reads } : {}),
    ...(pass.swap !== undefined ? { swap: pass.swap } : {}),
    ...(pass.scale !== undefined ? { scale: pass.scale } : {}),
    ...(pass.outputs !== undefined ? { outputs: pass.outputs } : {})
  };
  reconstructionPasses.set(descriptor, pass);
  if (canvas) scopedPassOwners.set(descriptor, { canvas, logicalId });
  return descriptor;
}

/**
 * The real `post` extension value. Flag-off it behaves exactly like
 * `StubPostSurface` (addPostPass no-ops, the tier is only recorded); flag-on it
 * additionally registers the descriptor into the C-13 pass registry, where the
 * v2 graph picks it up. `setQualityTier` records either way — tier resolution
 * against `AuraQualityTierSettings` lands with the graph.
 */
const BRIDGE_SHADER_COMMENT = /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
const BRIDGE_SRGB_OETF_CALL = /\b(?:a3dLinearToSRGB|sRGBTransferOETF|linearToSrgb)\s*\(/;
const BRIDGE_SRGB_EOTF_CALL = /\b(?:a3dSrgbToLinear|sRGBTransferEOTF|srgbToLinear)\s*\(/;

function hasAuthoredDuplicateSrgbTransfer(source: string, space: PostSpace): boolean {
  const code = source.replace(BRIDGE_SHADER_COMMENT, "");
  const encodes = BRIDGE_SRGB_OETF_CALL.test(code)
    || (/\b0?\.0031308\b/.test(code) && /\b12\.92\b/.test(code) && /\b1\.055\b/.test(code));
  if (!encodes) return false;
  if (space === "linear-hdr") return true;
  const decodes = BRIDGE_SRGB_EOTF_CALL.test(code)
    || (/\b0?\.04045\b/.test(code) && /\b12\.92\b/.test(code) && /\b1\.055\b/.test(code));
  return !decodes;
}

export class Prd03PostSurface implements AuraPostSurface {
  private requestedTier: AuraQualityTier | "auto" | null = null;
  /** GU47 E-C (EC-5): this app's runtime effect overrides (`setEffect` / `setEffectEnabled`). */
  private readonly runtimeOverrides: RuntimePostOverrides;
  /** Releases of the passes this surface registered and that are still live. */
  private readonly releases = new Set<() => void>();
  private readonly scopeOwner = {};
  private readonly scopedPassNames = new Set<string>();
  private readonly livePasses = new Set<AuraCustomPostPass>();
  private readonly replaceStack = createPostStack(pass => this.addPostPass(pass));
  private readonly scopedUniformOverrides = new Map<string, Map<string, number | readonly number[]>>();
  private readonly scopedTextureOverrides = new Map<string, Map<string, AuraTextureRef | null>>();
  private authoredPostContext: MutableAuthoredPostContext | undefined;
  private readonly unsubscribeQuality: (() => void) | undefined;
  private disposed = false;

  constructor(
    private readonly flags: QrFlags,
    private readonly canvas?: PostCanvas,
    private readonly app?: AuraApp,
    private readonly onWorkerFrame?: (render: () => void) => () => void
  ) {
    this.runtimeOverrides = adoptRuntimePostOverrides(canvas);
    if (canvas) {
      this.authoredPostContext = canvasAuthored.get(canvas);
      canvasRecords.delete(canvas);
      canvasPostOwners.set(canvas, this.scopeOwner);
      const binding = canvasDiagnosticReaders.get(canvas);
      if (binding && binding.owner === undefined) binding.owner = this.scopeOwner;
    }
    this.unsubscribeQuality = qualityControllerOf(app)?.onChange((event) => {
      if (!this.disposed && (!this.canvas || canvasPostOwners.get(this.canvas) === this.scopeOwner)) {
        recordPostQualityTier(event.to, this.canvas);
        if (this.canvas) this.authoredPostContext = canvasAuthored.get(this.canvas);
      }
    });
  }

  /**
   * Resolves when every pass added so far can draw: the lazily loaded post stages are in and, on WebGPU, the
   * generated WGSL of every GLSL-only pass has been checked.
   */
  async whenReady(): Promise<void> {
    // An app with no custom pass has nothing to wait for: its readiness is unchanged.
    if (!this.flags.on("A3D_QR_POST") || this.releases.size === 0) return;
    await postV2ModulesReady().catch(() => undefined);
    const variants = new Set<string>();
    for (const pass of this.livePasses) {
      if (pass.enabled === false) continue;
      variants.add(pass.fragment.wgsl ?? pass.fragment.glsl);
      if (pass.vertex) variants.add(pass.vertex.wgsl);
    }
    if (variants.size) await customPostPassProgramsSettled(undefined, variants);
  }

  setChain(chain: AuraPostChain | null): void {
    if (this.disposed) throw new Error("POST_SURFACE_DISPOSED");
    this.replaceStack(chain);
  }

  /** Add an ordered chain of passes (`effects.chain`); the handle edits it while the app runs. */
  addChain(chain: AuraPostChain): AuraPostChainHandle {
    return createPostChainHandle(chain, (pass) => this.addPostPass(pass));
  }

  addPostPass(authored: AuraCustomPostPass): () => void {
    if (this.disposed) throw new Error("POST_SURFACE_DISPOSED");
    if (!this.flags.on("A3D_QR_POST")) return () => { /* stub chain: release is a no-op */ };
    if (authored.outputRole === "tone-map" && (authored.insertAt !== "before-tonemap" || authored.mask
      || authored.swap === false || authored.source || authored.destination)) {
      throw new AuraRuntimeError("POST_FIELD_UNSUPPORTED", "toneMap requires the current scene-linear colour before output");
    }
    const authoredSpace: PostSpace = authored.insertAt === "after-tonemap" ? "display" : "linear-hdr";
    if ((authored.outputRole as string | undefined) === "srgb-transfer"
      || hasAuthoredDuplicateSrgbTransfer(authored.fragment.glsl, authoredSpace)
      || (authored.fragment.wgsl ? hasAuthoredDuplicateSrgbTransfer(authored.fragment.wgsl, authoredSpace) : false)) {
      throw new AuraRuntimeError(
        "POST_FIELD_UNSUPPORTED",
        `POSTPROCESS_DOUBLE_TRANSFER:${authored.name}: OUT-output-pass already owns the final sRGB display transfer`
      );
    }
    const pass = lowerPostPassMask(authored);
    const descriptor = customPassToDescriptor(pass, this.canvas, this.scopeOwner, this.scopedUniformOverrides, this.scopedTextureOverrides);
    const scene = pass.sceneDraw;
    const transition = pass.sceneTransition ? createSceneTransition(pass.sceneTransition) : undefined;
    let progress = 0;
    if (transition) {
      const uniforms = descriptor.uniforms;
      Object.assign(descriptor, { uniforms: (frame: Parameters<NonNullable<PostPassDescriptor["uniforms"]>>[0]) =>
        ({ ...uniforms?.(frame), u_progress: progress }) });
    }
    const outputs = scene?.outputs && scene.renderer.device
      ? createSceneOutputs({ device: scene.renderer.device }, scene.outputs, !!scene.viewport) : undefined;
    // Publish the original planes, preserving integer bytes and signed values across scale changes.
    // The fullscreen draw copies only scene colour, so no fifth attachment is required.
    if (outputs && descriptor.outputs) {
      const names = descriptor.outputs.map(output => typeof output === "string" ? output : output.name);
      Object.assign(descriptor, {
        fragment: { glsl: "uniform sampler2D a3d_scene; void main() { outColor = texture(a3d_scene, v_uv); }" },
        outputs: undefined, swap: false,
        scenePlanes: () => outputs.planes().map((plane, index) => ({ ...plane, name: names[index]! }))
      });
    }
    let planes: Record<string, Texture> = {};
    let sceneTexture: Texture | null = null;
    if (scene || transition) {
      const inputs = descriptor.textures;
      Object.assign(descriptor, { textures: (frame: Parameters<NonNullable<PostPassDescriptor["textures"]>>[0]) =>
        ({ ...inputs?.(frame), ...planes, ...(scene ? { a3d_scene: sceneTexture } : {}) }) });
    }
    const logicalId = scopedPassOwners.get(descriptor)?.logicalId ?? descriptor.id;
    if (this.canvas && this.scopedPassNames.has(logicalId)) throw new Error(`REGISTRY_DUPLICATE:${logicalId}`);
    const unregister = registerPostPass(descriptor);
    let stopScene: (() => void) | undefined;
    if (scene || transition) {
      const render = () => {
        sceneTexture = null;
        planes = {};
        if (pass.enabled !== false) {
          if (transition) {
            const frame = transition.draw();
            progress = frame.progress;
            planes = { u_from: frame.u_from, u_to: frame.u_to };
            return;
          }
          if (!scene) return;
          const frame = outputs ? snapshotScenePass(scene) : scene;
          let pending = false;
          try {
            const target = drawScenePass(frame, result => { pending = !!result.pendingProgramDraws?.count; });
            if (outputs && pending) { outputs.reset(); return; }
            outputs?.draw(frame, target, drawScenePass);
            if (!outputs || outputs.planes().length) sceneTexture = target.colorTexture;
          } catch (error) {
            outputs?.reset();
            throw error;
          }
        } else outputs?.reset();
      };
      try {
        if (this.onWorkerFrame) stopScene = this.onWorkerFrame(render);
        else if (this.app) stopScene = this.app.onFrame(render);
        else render();
      } catch (error) { unregister(); outputs?.dispose(); transition?.dispose(); throw error; }
    }
    // Start the pass's WebGPU program check now, so `whenReady()` and `app.ready()` can wait for it.
    postV2ModulesReady().catch(() => undefined);
    prepareCustomPostPassPrograms();
    this.livePasses.add(pass);
    if (this.canvas) this.scopedPassNames.add(logicalId);
    const release = () => {
      if (!this.releases.delete(release)) return;
      // SH-03: removing a pass leaves no residue — registry entry AND staged
      // setPassUniform overrides both go away.
      (this.canvas ? this.scopedUniformOverrides : passUniformOverrides).delete(logicalId);
      (this.canvas ? this.scopedTextureOverrides : passTextureOverrides).delete(logicalId);
      this.livePasses.delete(pass);
      this.scopedPassNames.delete(logicalId);
      unregister();
      stopScene?.();
      transition?.dispose();
      outputs?.dispose();
      planes = {};
      sceneTexture = null;
    };
    this.releases.add(release);
    return release;
  }

  /**
   * GU47 phase 2: `app.dispose()` releases every pass this app added. The C-13
   * registry is page-global, so a pass the app never released used to outlive
   * it: the next app on the page that added a pass with the same name threw
   * `REGISTRY_DUPLICATE:prd03.custom.<name>`, and any other app kept running
   * the dead app's pass. Releasing is idempotent (the returned release and
   * dispose may both run).
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const failures: unknown[] = [];
    try { this.replaceStack(null); } catch (error) { failures.push(error); }
    for (const release of [...this.releases]) {
      try { release(); } catch (error) { failures.push(error); }
    }
    try { this.unsubscribeQuality?.(); } catch (error) { failures.push(error); }
    this.scopedUniformOverrides.clear();
    this.scopedTextureOverrides.clear();
    if (latestRuntimeOverrides === this.runtimeOverrides) latestRuntimeOverrides = new Map();
    if (this.canvas && canvasPostOwners.get(this.canvas) === this.scopeOwner) {
      canvasPostOwners.delete(this.canvas);
      if (canvasRuntimeOverrides.get(this.canvas) === this.runtimeOverrides) canvasRuntimeOverrides.delete(this.canvas);
      if (canvasAuthored.get(this.canvas) === this.authoredPostContext) canvasAuthored.delete(this.canvas);
      canvasRecords.delete(this.canvas);
    }
    if (this.authoredPostContext && authoredContext === this.authoredPostContext) authoredContext = null;
    if (failures.length === 1) throw failures[0];
    if (failures.length > 1) throw new AggregateError(failures, "POST_SURFACE_DISPOSE_FAILED");
  }

  /**
   * SH-03: mutate one numeric uniform of a registered custom pass
   * (`app.post.setPassUniform("invert", "strength", 0.5)`). The value is staged
   * onto the pass's `uniforms` callback output on the next frame — no
   * re-registration, no shader rebuild. `key` need not be pre-declared.
   */
  setPassUniform(passName: string, key: string, value: number | readonly number[]): void {
    if (typeof passName !== "string" || !passName.trim()) {
      throw new AuraRuntimeError("invalid-material-spec", "setPassUniform requires a pass name");
    }
    if (typeof key !== "string" || !key.trim()) {
      throw new AuraRuntimeError("invalid-material-spec", `setPassUniform(${passName}) requires a uniform key`);
    }
    const valid = typeof value === "number"
      ? Number.isFinite(value)
      : Array.isArray(value) && value.length > 0 && value.length <= 4096 && value.every(Number.isFinite);
    if (!valid) {
      throw new AuraRuntimeError("invalid-material-spec", `setPassUniform(${passName}, ${key}) expects a finite number or a 1–4096 number array`);
    }
    const id = `prd03.custom.${passName}`;
    const store = this.canvas ? this.scopedUniformOverrides : passUniformOverrides;
    let overrides = store.get(id);
    if (!overrides) {
      overrides = new Map();
      store.set(id, overrides);
    }
    overrides.set(key, value);
  }

  /**
   * Replace or remove one texture of a registered custom pass
   * (`app.post.setPassTexture("tint", "u_noise", texture.data({...}))`). The handle is resolved on the next frame;
   * `null` removes the texture, which skips the pass while its fragment still declares the sampler.
   */
  setPassTexture(passName: string, key: string, texture: AuraTextureRef | null): void {
    if (typeof passName !== "string" || !passName.trim()) {
      throw new AuraRuntimeError("invalid-material-spec", "setPassTexture requires a pass name");
    }
    if (typeof key !== "string" || !/^[A-Za-z_]\w*$/.test(key)) {
      throw new AuraRuntimeError("invalid-material-spec", `setPassTexture(${passName}) requires the sampler uniform name`);
    }
    if (texture !== null && (!texture || texture.kind !== "aura-texture-ref")) {
      throw new AuraRuntimeError("invalid-material-spec", `setPassTexture(${passName}, ${key}) expects a live texture handle or null`);
    }
    const id = `prd03.custom.${passName}`;
    const store = this.canvas ? this.scopedTextureOverrides : passTextureOverrides;
    let overrides = store.get(id);
    if (!overrides) {
      overrides = new Map();
      store.set(id, overrides);
    }
    overrides.set(key, texture);
  }

  /**
   * GU47 E-C (EC-5): `app.post.setEffect("bloom", { intensity: 1.4 })`. The
   * patch is validated now and merged into this app's override store; the
   * next frame's post derivation (`createRootPostPipeline`) applies it to the
   * effect node — no scene rebuild, no shader rebuild.
   */
  setEffect(name: string, patch: Record<string, number | string | boolean | number[] | readonly string[]>): void {
    writeRuntimePostEffect(this.runtimeOverrides, name, patch, undefined);
    if (this.flags.on("A3D_QR_POST")) postV2ModulesReady().catch(() => undefined);
  }

  /** GU47 E-C (EC-5): drop one runtime-controllable effect from the chain, or restore it. */
  setEffectEnabled(name: string, enabled: boolean): void {
    if (typeof enabled !== "boolean") {
      throw new AuraRuntimeError("POST_FIELD_UNSUPPORTED", `app.post.setEffectEnabled(${String(name)}) expects a boolean`);
    }
    writeRuntimePostEffect(this.runtimeOverrides, name, undefined, enabled);
    if (enabled && this.flags.on("A3D_QR_POST")) postV2ModulesReady().catch(() => undefined);
  }

  setQualityTier(tier: AuraQualityTier | "auto"): void {
    if (this.disposed || (this.canvas && canvasPostOwners.get(this.canvas) !== this.scopeOwner)) return;
    this.requestedTier = tier;
    // The compiler reads the shared context store when resolving tier AA (Phase 1).
    recordPostQualityTier(tier, this.canvas);
    if (this.canvas) this.authoredPostContext = canvasAuthored.get(this.canvas);
    // §6.8: delegate to the C-27 controller when lane 11 exposes `app.quality`;
    // `quality.onChange` re-records below so the next compile/frame re-resolves
    // the post tier. On this build's surface the recorded tier is the channel.
    if (tier !== "auto") {
      const quality = qualityControllerOf(this.app);
      void quality?.set(tier);
    }
  }

  /** Test/diagnostic accessor for the recorded tier. */
  get qualityTier(): AuraQualityTier | "auto" | null {
    return this.requestedTier;
  }
}

/** C-27 duck-type: `app.quality` is lane 11's surface — read it if present. */
function qualityControllerOf(app: AuraApp | undefined): { set(tier: AuraQualityTier, overrides?: unknown): Promise<void>; onChange(l: (e: { readonly to: AuraQualityTier }) => void): () => void } | undefined {
  const quality = (app as unknown as { quality?: { set(tier: AuraQualityTier, overrides?: unknown): Promise<void>; onChange(l: (e: { readonly to: AuraQualityTier }) => void): () => void } } | undefined)?.quality;
  return quality && typeof quality.set === "function" && typeof quality.onChange === "function" ? quality : undefined;
}

function snapshotFromAppSceneOption(sceneOption: unknown): AuraSceneSnapshot {
  if (sceneOption && typeof sceneOption === "object") {
    if ("toJSON" in sceneOption && typeof (sceneOption as { toJSON?: unknown }).toJSON === "function") {
      const json = (sceneOption as { toJSON(): unknown }).toJSON();
      if (json && typeof json === "object" && Array.isArray((json as { nodes?: unknown }).nodes)) {
        return json as AuraSceneSnapshot;
      }
    }
    if (Array.isArray((sceneOption as { nodes?: unknown }).nodes)) {
      return sceneOption as AuraSceneSnapshot;
    }
  }
  return {
    schema: "aura3d-scene-snapshot/1.0",
    background: "#070b12",
    camera: { mode: "perspective" },
    nodes: [],
    diagnostics: { enabled: false }
  };
}

/**
 * Only preload the lazy v2 post bundle (`v2Entry`, `CubeLut`, `fxaa.glsl`)
 * when this mount actually uses post-processing. Direct-path scenes (for example
 * `effects: false` on a plain WebGL2 scene, `quality: "safe-basic"`, or
 * `compat.post === "3.0"`) skip preloading; if the app later adds a custom pass,
 * enables an effect, or mounts an HDR/post scene, the v2 modules load on demand.
 */
export function shouldPreloadPostV2Modules(flags: QrFlags, rawOptions: unknown, canvas?: PostCanvas): boolean {
  if (!flags.on("A3D_QR_POST")) return false;
  const options = (rawOptions ?? {}) as AuraCreateAppOptions;
  if (options.compat?.post === "3.0") return false;
  try {
    const snapshot = snapshotFromAppSceneOption(options.scene);
    const extraBlockers = [...directPathVetoReasons(canvas), ...canvasMsaaDirectPathBlockers(canvas)];
    const decision = resolveAppRenderPath(snapshot, options, flags, { extraBlockers });
    if (decision.direct) return false;
    if (!qrCoreOutputOn(flags)) {
      return extraBlockers.length > 0
        || renderPathBlockers(snapshot, options).length > 0
        || (decision.visualDefaults !== undefined && visualDefaultsNeedPost(decision.visualDefaults));
    }
    return true;
  } catch {
    return false;
  }
}

/** C-38 factory: mounts `app.post` for prd03 with the app's resolved flags. */
export function createPrd03PostSurface(app: AuraApp, ctx: { readonly flags: QrFlags; readonly options: unknown }): AuraPostSurface {
  // Record the C-38 `output` options so `compiler/postprocess.ts` can wire
  // Phase-1 behaviour (exposure product, operator, tier AA) without reaching
  // back into `createAuraApp` scope.
  recordAuthoredPostContext(ctx, app);
  // Start the lazy v2 stage load at mount only when this app actually needs
  // post-processing, keeping direct-path / `effects: false` scenes free of the
  // on-demand v2 bundle. A failed load is retried by the frame path.
  if (shouldPreloadPostV2Modules(ctx.flags, ctx.options, app.canvas ?? undefined)) postV2ModulesReady().catch(() => undefined);
  return new Prd03PostSurface(ctx.flags, app.canvas ?? undefined, app);
}

/* ------------------------------------------------------------------------- */
/* GU47 E-C (EC-5): runtime post control (`app.post.setEffect`)               */
/* ------------------------------------------------------------------------- */

/** `app.post.setEffect` / `setEffectEnabled` names (factory names) → the effect node id they drive. */
export const POST_RUNTIME_EFFECTS: Readonly<Record<string, string>> = Object.freeze({
  bloom: "bloom",
  colorGrade: "color-grade",
  depthOfField: "depth-of-field",
  motionBlur: "motion-blur",
  chromaticAberration: "chromatic-aberration",
  volumetricFog: "volumetric-fog",
  vignette: "vignette",
  // GU47 E-E handoff H4: retarget the outline at runtime (`setEffect("outline", { targets: [id] })`).
  outline: "outline",
  // GU47 pass 4 (g19): an fps governor drops GTAO and grain at runtime (`setEffectEnabled("ambientOcclusion", false)`).
  ambientOcclusion: "ambient-occlusion",
  indirectLight: "indirect-light",
  filmGrain: "film-grain"
});

/** One `setEffect` patch value as stored: strings/numbers/booleans, number arrays, or a converted object (`tiltShift`). */
type RuntimePostValue = number | string | boolean | readonly number[] | readonly string[] | Readonly<Record<string, number>>;

interface RuntimePostEffectState {
  /** `undefined` = follow the scene (present when authored or patched). */
  enabled: boolean | undefined;
  readonly patch: Map<string, RuntimePostValue>;
  keepTargetsWarm?: boolean;
}

/** Effect node id → runtime state, per app. */
export type RuntimePostOverrides = Map<string, RuntimePostEffectState>;

const canvasRuntimeOverrides = new WeakMap<PostCanvas, RuntimePostOverrides>();
const emptyRuntimeOverrides: RuntimePostOverrides = new Map();
/**
 * The store a canvas-less derivation reads: the most recently created or
 * written app's. Exact for one app per page (every live game); the compiler
 * passes the canvas once E-G's `compiler/postprocess.ts` hook lands, which
 * scopes two apps on one page exactly.
 */
let latestRuntimeOverrides: RuntimePostOverrides = new Map();

/** A fresh store for a new post surface; it becomes the canvas-less default. */
function adoptRuntimePostOverrides(canvas: PostCanvas | undefined): RuntimePostOverrides {
  const store: RuntimePostOverrides = new Map();
  if (canvas) canvasRuntimeOverrides.set(canvas, store);
  latestRuntimeOverrides = store;
  return store;
}

function runtimePostOverridesFor(canvas: PostCanvas | undefined): RuntimePostOverrides {
  return canvas ? canvasRuntimeOverrides.get(canvas) ?? emptyRuntimeOverrides : latestRuntimeOverrides;
}

/** Test hook: forgets the canvas-less runtime overrides (per-canvas stores go with their canvas). */
export function resetRuntimePostOverrides(): void {
  latestRuntimeOverrides = new Map();
}

const RUNTIME_EFFECT_IDS = new Set(Object.values(POST_RUNTIME_EFFECTS));

function runtimeEffectId(name: string): string {
  if (typeof name === "string") {
    if (Object.prototype.hasOwnProperty.call(POST_RUNTIME_EFFECTS, name)) return POST_RUNTIME_EFFECTS[name]!;
    if (RUNTIME_EFFECT_IDS.has(name)) return name;
  }
  throw new AuraRuntimeError("POST_FIELD_UNSUPPORTED",
    `app.post: "${String(name)}" is not a runtime post effect (use ${Object.keys(POST_RUNTIME_EFFECTS).join(", ")}).`);
}

function runtimePatchValue(effectName: string, key: string, value: unknown, effectId?: string): RuntimePostValue {
  const reject = (why: string): never => {
    throw new AuraRuntimeError("POST_FIELD_UNSUPPORTED", `app.post.setEffect(${effectName}, { ${key} }) ${why}`);
  };
  if (key === "keepTargetsWarm") return typeof value === "boolean" ? value : reject("expects a boolean");
  // GU47 E-E handoff H4: outline `targets` is a list of node names / runtime ids (an empty list inks nothing).
  if (key === "targets") {
    if (!Array.isArray(value) || !value.every((entry) => typeof entry === "string" && entry.trim().length > 0)) {
      reject("expects an array of node names");
    }
    return Object.freeze([...(value as string[])]);
  }
  if (effectId === "outline" && outlineStyleFields.some((field) => field === key) && !validOutlineStyleField(key, value)) {
    return reject("expects a valid outline style value");
  }
  if (key === "hiddenInkColor") {
    if (typeof value !== "string") return reject("expects a CSS color string");
    colorToRgba(value);
    return value;
  }
  if (typeof value === "number") return Number.isFinite(value) ? value : reject("expects a finite number");
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    if (!value.trim()) reject("expects a non-empty string");
    // A CSS-style colour string becomes the RGB triple the bridge reads (the
    // compiled outline parses the colour string itself).
    if (key === "color" && effectId !== "outline") {
      const [r, g, b] = colorToRgba(value);
      return [r, g, b];
    }
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length === 0 || value.length > 4 || !value.every((entry) => typeof entry === "number" && Number.isFinite(entry))) {
      reject("expects 1-4 finite numbers");
    }
    // `tiltShift` is an object on the node; the flat patch carries [bandCenter, bandWidth, angleDeg?].
    if (key === "tiltShift") {
      if (value.length < 2) reject("expects [bandCenter, bandWidth, angleDeg?]");
      return { bandCenter: value[0]!, bandWidth: value[1]!, ...(value.length > 2 ? { angleDeg: value[2]! } : {}) };
    }
    return Object.freeze([...value]);
  }
  return reject("expects a number, string, boolean or number array");
}

/** Check a runtime post write without applying it; a worker app's page rejects a bad name or field at the call. */
export function checkRuntimePostEffect(name: string, patch: Parameters<typeof writeRuntimePostEffect>[2], enabled: boolean | undefined): void {
  writeRuntimePostEffect(new Map(), name, patch, enabled);
}

/** Validates and merges one `setEffect` / `setEffectEnabled` call into `store`. */
function writeRuntimePostEffect(
  store: RuntimePostOverrides,
  name: string,
  patch: Record<string, number | string | boolean | number[] | readonly string[]> | undefined,
  enabled: boolean | undefined
): void {
  const effectId = runtimeEffectId(name);
  const values = new Map<string, RuntimePostValue>();
  if (patch !== undefined) {
    if (patch === null || typeof patch !== "object" || Array.isArray(patch)) {
      throw new AuraRuntimeError("POST_FIELD_UNSUPPORTED", `app.post.setEffect(${name}) expects a field patch object`);
    }
    const allowed = POST_EFFECT_FIELDS[effectId] ?? [];
    for (const [key, value] of Object.entries(patch)) {
      if (key !== "intensity" && !(effectId === "depth-of-field" && key === "keepTargetsWarm") && !allowed.includes(key)) {
        throw new AuraRuntimeError("POST_FIELD_UNSUPPORTED",
          `app.post.setEffect(${name}): "${key}" is not a ${effectId} field (fields: intensity, ${allowed.join(", ")}).`);
      }
      values.set(key, runtimePatchValue(name, key, value, effectId));
    }
  }
  let state = store.get(effectId);
  if (!state) {
    state = { enabled: undefined, patch: new Map() };
    store.set(effectId, state);
  }
  for (const [key, value] of values) {
    // Cache policy alone must never synthesize an unauthored lens effect.
    if (key === "keepTargetsWarm") state.keepTargetsWarm = value === true;
    else state.patch.set(key, value);
  }
  if (enabled !== undefined) state.enabled = enabled;
  latestRuntimeOverrides = store;
}

function patchedEffectNode(node: AuraEffectNode, state: RuntimePostEffectState): AuraEffectNode {
  if (state.patch.size === 0) return node;
  const patch: Record<string, unknown> = Object.fromEntries(state.patch);
  // The v2 bloom mapping and the compiler's bloom bag read the pre-cap
  // `postIntensity` and the `radius` spread alias; mirror them so a runtime
  // intensity / scatter reaches both.
  if (node.effect === "bloom") {
    if (state.patch.has("intensity")) patch.postIntensity = patch.intensity;
    if (state.patch.has("scatter")) patch.radius = patch.scatter;
  }
  // `postAuthored` (CCR-03-3) marks authored keys; patched keys count as authored.
  const postAuthored = node.postAuthored === undefined ? undefined : [...new Set([...node.postAuthored, ...state.patch.keys()])];
  return { ...node, ...patch, ...(postAuthored ? { postAuthored } : {}) } as AuraEffectNode;
}

/**
 * Applies the runtime post overrides (`app.post.setEffect` /
 * `setEffectEnabled`) to a flattened node list: patched effects get their
 * fields (marked authored), disabled effects are dropped, and an effect that
 * was patched or enabled but is not declared is appended over its defaults.
 * Non-effect nodes pass through; with no overrides the input is returned as
 * is. Idempotent, so the compiler and the bridge may both apply it.
 */
export function applyRuntimePostOverrides<TNode extends AuraSceneNode>(nodes: readonly TNode[], canvas?: PostCanvas): readonly TNode[] {
  const store = runtimePostOverridesFor(canvas);
  if (store.size === 0) return nodes;
  const result: TNode[] = [];
  const present = new Set<string>();
  for (const node of nodes) {
    const state = (node as AuraSceneNode).kind === "effect" ? store.get((node as AuraEffectNode).effect) : undefined;
    if (!state) {
      result.push(node);
      continue;
    }
    present.add((node as AuraEffectNode).effect);
    if (state.enabled === false) continue;
    result.push(patchedEffectNode(node as AuraEffectNode, state) as unknown as TNode);
  }
  for (const [effectId, state] of store) {
    if (present.has(effectId) || state.enabled === false || (state.enabled !== true && state.patch.size === 0)) continue;
    const declared = { kind: "effect", effect: effectId, postAuthored: [] } as unknown as AuraEffectNode;
    result.push(patchedEffectNode(declared, state) as unknown as TNode);
  }
  return result;
}

/* ------------------------------------------------------------------------- */
/* Phase 2 — C-13 v2 bridge: field validation + v2 option assembly            */
/* ------------------------------------------------------------------------- */

/**
 * Own keys allowed on every effect node regardless of `effect` — the node's
 * shared bag fields (`AuraEffectNode`) plus the transform spec and the lane
 * bookkeeping field `postAuthored` (CCR-03-3).
 */
export const POST_EFFECT_COMMON_FIELDS: readonly string[] = [
  "kind", "effect", "name", "id", "intensity", "enabled", "animation", "postAuthored", "postIntensity",
  "position", "pivot", "rotation", "scale", "lookAt", "rotationOrder", "quaternion", "userData"
];

/**
 * §7.1 allowlist: v2-executed fields per post-relevant `effect` value. A field
 * absent from the node's `postAuthored` list takes its v2 default; a field
 * present but not in this list or `POST_EFFECT_DEPRECATED_FIELDS` throws
 * `POST_FIELD_UNSUPPORTED` (flag on) before the first frame.
 */
export const POST_EFFECT_FIELDS: Readonly<Record<string, readonly string[]>> = {
  bloom: ["threshold", "knee", "scatter", "color", "clampLuminance"],
  "indirect-light": ["mode", "radius", "depthCutoff", "diffuseColor", "probeColor"],
  "ambient-occlusion": ["mode", "scale", "thickness", "distanceExponent", "normalSource", "output", "samples", "noiseSeed", "minDistance", "maxDistance", "directions", "steps", "bias", "depthCutoff", "radius", "intensity", "falloff", "multiBounce"],
  "contact-occlusion": ["radius", "intensity", "falloff", "multiBounce"],
  "color-grade": ["exposure", "temperature", "tint", "contrast", "saturation", "vibrance",
    "lift", "gamma", "gain", "shadows", "midtones", "highlights", "lut", "lutIntensity"],
  "anti-alias": ["mode", "sharpness", "sampleLevel", "edgeMode", "exact", "jittered"],
  vignette: ["intensity", "smoothness", "roundness", "color"],
  "film-grain": ["intensity", "size", "luminanceResponse"],
  "chromatic-aberration": ["intensity"],
  // Lane-07 factories route through this bridge on the v2 chain (§6.9).
  // GU47 E-C (EC-8): `godRayDensity` (S4 shaft density, decoupled from the fog
  // `density`) and the DOF `tiltShift` band; E-F adds the factory option types.
  // `noise` is atmosphere.volumetric.noise: consumed by the froxel medium (LiveAtmosphere → prd07.volumetric), not S4.
  "volumetric-fog": ["density", "color", "volumetricQuality", "lightPosition", "heightFalloff", "heightReference", "godRayDensity", "noise"],
  // Lane 514: `effects.godRays`: the S4 stage alone (no forward fog).
  "god-rays": ["godRayShadow", "density", "color", "lightPosition", "godRayDensity", "godRayDirection", "decay", "samples"],
  "depth-of-field": ["focusDistance", "fStop", "focalLength", "sensorHeightMm", "maxBlur", "tiltShift"],
  "motion-blur": ["shutter", "maxBlur", "samples", "tileSize", "timeScale"],
  // GU47 E-C (EC-6): S3 roughness hint (cutoff 0.5) and hit thickness.
  "screen-space-reflections": ["missEnvironment", "stochastic", "mirrorIds", "distanceFalloff", "fresnel", "opacity", "maxDistance", "intensity", "roughness", "thickness"],
  pixelation: ["size"],
  halftone: ["size", "angle", "strength", "center", "scale", "monochrome", "shape", "channelAngles", "scatter", "grayscale", "blendMode"],
  "dot-screen": ["size", "angle", "strength", "center", "scale", "monochrome", "shape", "channelAngles", "scatter", "grayscale", "blendMode"],
  glitch: ["intensity", "seed", "texture", "startFrame", "endFrame", "period", "duration", "separation"],
  transition: ["texture", "from", "mask", "softness", "progress"],
  "lens-dirt": ["texture", "intensity"],
  mask: ["texture", "invert", "opacity"],
  "clear-mask": [],
  afterimage: ["decay", "cutoff"],
  // GU47 E-E (WP-5): `targets` names the nodes whose silhouettes get ink
  // (compiled to renderer match keys by `nodes/outlineTargets.ts`).
  outline: ["color", "width", "threshold", "targets", "hiddenInkColor", ...outlineStyleFields]
};

/**
 * §7.1 deprecated fields — accepted with a `post-field-deprecated` diagnostic,
 * mapped where the spec says so (bloom `radius` → `scatter`, `maxIntensity` /
 * `antiBlowout` → `clampLuminance`; DOF `focus`/`aperture` convert with real
 * near/far). Everything else is ignored.
 */
export const POST_EFFECT_DEPRECATED_FIELDS: Readonly<Record<string, readonly string[]>> = {
  bloom: ["quality", "softKnee", "shoulder", "maxIntensity", "antiBlowout", "radius"],
  "ambient-occlusion": ["density", "color"],
  "contact-occlusion": ["density", "color"],
  "depth-of-field": ["focus", "aperture"]
};

/**
 * S5-WP19-04: shared-bag keys an effect builder accepts but never copies onto
 * the node, so nothing downstream reads them. `effects.bloom` drops the
 * transform spec and `animation`, and computes `postIntensity` itself. An
 * AUTHORED one (listed in `postAuthored`) is reported `POST_FIELD_UNSUPPORTED`
 * instead of passing through the common allowlist as a silent no-op.
 */
export const POST_EFFECT_INERT_FIELDS: Readonly<Record<string, readonly string[]>> = {
  // `userData` joined POST_EFFECT_COMMON_FIELDS in 6.4.1 for effects that carry it; `effects.bloom`
  // does not copy it onto the node, so an authored bloom `userData` is rejected instead of dropped.
  bloom: ["animation", "postIntensity", "position", "pivot", "rotation", "scale", "lookAt", "rotationOrder", "quaternion", "userData"]
};

export interface PostFieldDiagnostic {
  readonly code: "POST_FIELD_UNSUPPORTED" | "post-field-deprecated" | "BLOOM_THRESHOLD_BELOW_HDR_WHITE" | "preset-capability-degraded" | "post-tier-disabled" | "EFFECT_PENDING_GPU_PASS" | "POST_DUPLICATE_STAGE"
    | "BLOOM_INTENSITY_CLAMPED" | "BLOOM_CLAMP_BELOW_THRESHOLD" | "POST_LUT_PENDING" | "POST_LUT_UNAVAILABLE" | "POST_SELECTIVE_BLOOM_UNAVAILABLE" | "POST_SSR_MATERIAL_INPUTS_UNAVAILABLE";
  readonly effect: string;
  readonly field?: string;
  readonly message: string;
  /** POST_DUPLICATE_STAGE: the node that drives the stage and the nodes dropped for it, with their source. */
  readonly winner?: PostStageCandidate;
  readonly dropped?: readonly PostStageCandidate[];
}

/** Where a post effect node came from: the app/scene, a look preset, or a 6.0 visual default. */
export type PostEffectSource = "authored" | "look" | "default";

export interface PostStageCandidate {
  readonly effect: string;
  readonly name?: string;
  readonly source: PostEffectSource;
}

/** authored > look > 6.0 default. */
const POST_SOURCE_RANK: Readonly<Record<PostEffectSource, number>> = { authored: 3, look: 2, default: 1 };

/**
 * The post stage an effect node drives, for the effects whose stage takes one node. `color-grade` is not here: an
 * authored grade next to the look's merges field by field (looks/lookGrade.ts). Fog nodes are not post stages.
 */
const POST_SINGLE_NODE_STAGES: Readonly<Record<string, string>> = {
  "ambient-occlusion": "S2",
  "contact-occlusion": "S2",
  "indirect-light": "S2-indirect",
  "screen-space-reflections": "S3-ssr",
  "god-rays": "S4-god-rays",
  "depth-of-field": "S6-dof",
  "motion-blur": "S7-motion-blur",
  bloom: "S9-bloom",
  "chromatic-aberration": "S10-chromatic-aberration",
  vignette: "S11-vignette",
  "film-grain": "S12-film-grain"
};

const isLookGroup = (node: AuraSceneNode): boolean =>
  node.kind === "group" && typeof node.name === "string" && node.name.startsWith("aura-look:");

/**
 * Source of every effect node in the snapshot tree: a node inside an `aura-look:<id>` group (at any depth) or carrying
 * a look marker (`lookEffect`, `lookGrade`; `looks.nodes()` children) is the look's; a 6.0 visual default node
 * (`aura default ...`) is a default; everything else is authored by the app or scene.
 */
export function postEffectSources(tree: readonly AuraSceneNode[]): Map<AuraEffectNode, PostEffectSource> {
  const sources = new Map<AuraEffectNode, PostEffectSource>();
  const walk = (list: readonly AuraSceneNode[], inLook: boolean): void => {
    for (const node of list) {
      if (node.kind === "group") {
        const children = (node as { readonly children?: readonly AuraSceneNode[] }).children;
        if (children) walk(children, inLook || isLookGroup(node));
        continue;
      }
      if (node.kind !== "effect") continue;
      const marked = node as unknown as { readonly lookEffect?: unknown; readonly lookGrade?: unknown };
      const isDefault = typeof node.name === "string" && node.name.startsWith("aura default ");
      sources.set(node, isDefault ? "default" : inLook || marked.lookEffect === true || marked.lookGrade === true ? "look" : "authored");
    }
  };
  walk(tree, false);
  return sources;
}

/** Same-source S2 tie-break (T0-29): an SAO ambient-occlusion node, then ambient-occlusion, then contact-occlusion. */
function s2Preference(node: AuraEffectNode): number {
  if (node.effect === "ambient-occlusion") return node.mode === "sao" ? 2 : 1;
  return 0;
}

/**
 * 6.0: one node per single-node post stage, chosen deterministically regardless of scene order. An explicitly authored
 * app/scene effect wins over the look's same-stage effect, which wins over a 6.0 default (authored > look > default).
 * Same source: the S2 rule (SAO ambient-occlusion > ambient-occlusion > contact-occlusion), else the first in scene
 * order. Every stage with more than one node reports `POST_DUPLICATE_STAGE` naming the winner, the dropped nodes and
 * why. Nodes the tree does not contain (built by hand) count as authored.
 */
export function resolvePostStagePrecedence(
  tree: readonly AuraSceneNode[],
  nodes: readonly AuraSceneNode[]
): { readonly nodes: readonly AuraSceneNode[]; readonly diagnostics: readonly PostFieldDiagnostic[] } {
  const byStage = new Map<string, AuraEffectNode[]>();
  for (const node of nodes) {
    if (node.kind !== "effect") continue;
    const stage = POST_SINGLE_NODE_STAGES[node.effect];
    if (!stage) continue;
    const list = byStage.get(stage);
    if (list) list.push(node);
    else byStage.set(stage, [node]);
  }
  if (![...byStage.values()].some((list) => list.length > 1)) return { nodes, diagnostics: [] };
  const sources = postEffectSources(tree);
  const sourceOf = (node: AuraEffectNode): PostEffectSource => sources.get(node) ?? "authored";
  const candidate = (node: AuraEffectNode): PostStageCandidate => ({
    effect: node.effect,
    ...(typeof node.name === "string" ? { name: node.name } : {}),
    source: sourceOf(node)
  });
  const label = (c: PostStageCandidate): string => `${c.name ? `"${c.name}" ` : ""}(${c.effect}, ${c.source})`;
  const dropped = new Set<AuraEffectNode>();
  const diagnostics: PostFieldDiagnostic[] = [];
  for (const [stage, list] of byStage) {
    if (list.length < 2) continue;
    let winner = list[0]!;
    for (const node of list.slice(1)) {
      const rank = POST_SOURCE_RANK[sourceOf(node)] - POST_SOURCE_RANK[sourceOf(winner)];
      if (rank > 0 || (rank === 0 && stage === "S2" && s2Preference(node) > s2Preference(winner))) winner = node;
    }
    const losers = list.filter((node) => node !== winner);
    for (const node of losers) dropped.add(node);
    const stageId = stage === "S2" ? (winner.mode === "sao" ? "S2-sao" : winner.mode === "ssao" ? "S2-ssao" : "S2-gtao") : stage;
    const win = candidate(winner);
    const lost = losers.map(candidate);
    const outranked = lost.filter((c) => POST_SOURCE_RANK[c.source] < POST_SOURCE_RANK[win.source]);
    const reason = outranked.length === lost.length
      ? `an ${win.source} effect overrides a ${[...new Set(lost.map((c) => c.source))].join("/")} one (authored > look > 6.0 default)`
      : stage === "S2"
        ? "same source: ambient-occlusion drives S2 over contact-occlusion (run the post-v2 codemod to merge contactOcclusion)"
        : "same source: the first in scene order drives it";
    diagnostics.push({
      code: "POST_DUPLICATE_STAGE",
      effect: stageId,
      message: `POST_DUPLICATE_STAGE: ${list.length} effect nodes (${list.map((node) => node.effect).join(" + ")}) target stage ${stageId}; `
        + `${label(win)} drives it and ${lost.map(label).join(", ")} ${lost.length === 1 ? "is" : "are"} dropped: ${reason}.`,
      winner: win,
      dropped: lost
    });
  }
  return { nodes: nodes.filter((node) => node.kind !== "effect" || !dropped.has(node)), diagnostics };
}

function isAuthored(node: AuraEffectNode, field: string): boolean {
  return node.postAuthored === undefined || node.postAuthored.includes(field);
}

/**
 * Validates one effect node's own keys against the allowlists. Returns the
 * diagnostics the caller either throws on (flag on, unknown fields) or warns
 * with (flag off / deprecated). `undefined` for non-post effects — those are
 * other lanes' to validate.
 */
export function validatePostEffectNode(node: AuraEffectNode): readonly PostFieldDiagnostic[] | undefined {
  const fields = POST_EFFECT_FIELDS[node.effect];
  if (!fields) return undefined;
  const deprecated = POST_EFFECT_DEPRECATED_FIELDS[node.effect] ?? [];
  const diagnostics: PostFieldDiagnostic[] = [];
  if (node.effect === "depth-of-field" && node.sensorHeightMm !== undefined &&
      (!Number.isFinite(node.sensorHeightMm) || node.sensorHeightMm < 1 || node.sensorHeightMm > 100)) {
    diagnostics.push({
      code: "POST_FIELD_UNSUPPORTED", effect: node.effect, field: "sensorHeightMm",
      message: "effects.depthOfField sensorHeightMm must be between 1 and 100 mm."
    });
  }
  if (node.effect === "outline" && outlineTargetsOfNode(node) === undefined) {
    for (const field of ["hiddenInkColor", ...outlineStyleFields]) {
      if (Reflect.get(node, field) === undefined) continue;
      diagnostics.push({
        code: "POST_FIELD_UNSUPPORTED",
        effect: "outline",
        field,
        message: `effects.outline field "${field}" requires targeted outlines (set "targets").`
      });
    }
  }
  // §7.1 applies to AUTHORED fields: `postAuthored` (CCR-03-3) lists the keys
  // the caller actually wrote — factory-default own keys are excluded. Nodes
  // built without the bridge marker fall back to validating every own key.
  const keys = node.postAuthored ?? Object.keys(node);
  const inert = node.postAuthored !== undefined ? POST_EFFECT_INERT_FIELDS[node.effect] ?? [] : [];
  for (const key of keys) {
    if (!inert.includes(key) && (POST_EFFECT_COMMON_FIELDS.includes(key) || fields.includes(key))) continue;
    if (deprecated.includes(key)) {
      diagnostics.push({
        code: "post-field-deprecated",
        effect: node.effect,
        field: key,
        message: `effects.${node.effect} field "${key}" is deprecated under the v2 post chain (§7.1 mapping).`
      });
      continue;
    }
    diagnostics.push({
      code: "POST_FIELD_UNSUPPORTED",
      effect: node.effect,
      field: key,
      message: `effects.${node.effect} field "${key}" has no v2 post-chain consumer (POST_FIELD_UNSUPPORTED).`
    });
  }
  return diagnostics;
}

/* version-2 option bags ---------------------------------------------------------- */

const V2_BLOOM_DEFAULTS = { threshold: 1.0, knee: 0.25, intensity: 0.25, scatter: 0.7, clampLuminance: 64 } as const;

function numberField(node: AuraEffectNode, field: string, fallback: number): number {
  const value = (node as unknown as Record<string, unknown>)[field];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

type NativePostEffect = NonNullable<PostPipelineOptions["nativeEffects"]>[number];

/** Lower authored display effects without reordering duplicates or mask boundaries. */
function lowerNativePostEffects(nodes: readonly AuraEffectNode[]): NativePostEffect[] {
  const effects: NativePostEffect[] = [];
  const bounded = (node: AuraEffectNode, field: string, fallback: number, min: number, max: number): number => {
    const raw = (node as unknown as Record<string, unknown>)[field];
    const value = raw === undefined ? fallback : raw;
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
      throw new AuraRuntimeError("POST_FIELD_UNSUPPORTED", `effects.${node.effect} ${field} must be finite and in [${min}, ${max}]`);
    }
    return value;
  };
  const texture = (node: AuraEffectNode, ref = node.texture) => {
    const backing = auraTextureRefTexture(ref);
    if (!backing || backing.disposed || backing.dimension !== "2d") {
      throw new AuraRuntimeError("POSTPROCESS_INPUT_UNAVAILABLE", `effects.${node.effect} requires a live 2D texture`);
    }
    return backing;
  };
  const extras = (node: AuraEffectNode, keys: string[]) => Object.fromEntries(
    keys.filter(key => Object.hasOwn(node, key)).map(key => [key, (node as unknown as Record<string, unknown>)[key]])
  );
  for (const node of nodes) {
    switch (node.effect) {
      case "pixelation": effects.push({ kind: node.effect, size: bounded(node, "size", 6, 1, 4096) }); break;
      case "halftone":
      case "dot-screen": effects.push({ ...extras(node, ["center", "scale", "monochrome", "shape", "channelAngles", "scatter", "grayscale", "blendMode"]), kind: node.effect, size: bounded(node, "size", 8, 1, 4096), angle: bounded(node, "angle", Math.PI / 4, -1e6, 1e6), strength: bounded(node, "strength", 1, 0, 1) }); break;
      case "glitch": effects.push({ ...extras(node, ["startFrame", "endFrame", "period", "duration", "separation"]), ...(node.texture !== undefined ? { texture: texture(node) } : {}), kind: node.effect, intensity: bounded(node, "intensity", 0.15, 0, 1), seed: bounded(node, "seed", 0, -1e6, 1e6) }); break;
      case "transition": effects.push({ kind: node.effect, texture: texture(node),
        ...(node.transitionFrom ? { from: texture(node, node.transitionFrom) } : {}),
        ...(node.mask ? { mask: texture(node, node.mask) } : {}),
        ...(node.softness !== undefined ? { softness: bounded(node, "softness", 0, 0, 1) } : {}), progress: bounded(node, "progress", 0, 0, 1) }); break;
      case "lens-dirt": effects.push({ kind: node.effect, texture: texture(node), intensity: bounded(node, "intensity", 1, 0, 1) }); break;
      case "mask":
        if (node.invert !== undefined && typeof node.invert !== "boolean") throw new AuraRuntimeError("POST_FIELD_UNSUPPORTED", "effects.mask invert must be boolean");
        effects.push({ kind: node.effect, texture: texture(node), invert: node.invert ?? false, opacity: bounded(node, "opacity", 1, 0, 1) });
        break;
      case "clear-mask": effects.push({ kind: node.effect }); break;
      case "afterimage": effects.push({ kind: node.effect, ...(node.cutoff !== undefined ? { cutoff: bounded(node, "cutoff", 0, 0, 1) } : {}), decay: bounded(node, "decay", 0.85, 0, 1) }); break;
    }
  }
  return effects;
}

function authoredNumber(node: AuraEffectNode, field: string, fallback: number): number {
  return isAuthored(node, field) ? numberField(node, field, fallback) : fallback;
}

interface RgbLike { readonly r: number; readonly g: number; readonly b: number }

function rgbField(node: AuraEffectNode, field: string, fallback: RgbLike): RgbLike {
  const value = (node as unknown as Record<string, unknown>)[field];
  // S5-WP19-04: the builders accept `AuraColor` strings ("#rrggbb"); the
  // bridge previously read only arrays/objects, so a string bloom/vignette/
  // volumetric colour silently fell back. Parse it exactly as the runtime
  // `handle.set({ color })` patch path does.
  if (typeof value === "string" && value.trim()) {
    const [r, g, b] = colorToRgba(value);
    return { r, g, b };
  }
  if (Array.isArray(value) && value.length >= 3) {
    return { r: Number(value[0]), g: Number(value[1]), b: Number(value[2]) };
  }
  if (value && typeof value === "object" && "r" in value) {
    const v = value as { r: unknown; g: unknown; b: unknown };
    return { r: Number(v.r), g: Number(v.g), b: Number(v.b) };
  }
  return fallback;
}

/**
 * GU47 E-C: grade terms (`lift`, `gamma`, `gain`, `shadows`, `midtones`,
 * `highlights`) also accept a scalar applied to all three channels — the
 * `AuraEffectNode` field had been typed `number` for shadows/highlights while
 * the bridge only read RGB, so a numeric value never reached a pixel.
 * Non-finite channels fall back per channel.
 */
function gradeRgbField(node: AuraEffectNode, field: string, fallback: RgbLike): RgbLike {
  const value = (node as unknown as Record<string, unknown>)[field];
  if (typeof value === "number") return Number.isFinite(value) ? { r: value, g: value, b: value } : fallback;
  const rgb = rgbField(node, field, fallback);
  return {
    r: Number.isFinite(rgb.r) ? rgb.r : fallback.r,
    g: Number.isFinite(rgb.g) ? rgb.g : fallback.g,
    b: Number.isFinite(rgb.b) ? rgb.b : fallback.b
  };
}

/** Temperature / tint are normalised white-balance offsets in [-1, 1] (0 = neutral). */
const clampUnit = (value: number): number => Math.min(1, Math.max(-1, value));

/**
 * GU47 E-C (EC-8): local stand-ins for the option fields lane E-F adds to
 * `nodes/effects.ts` (PRD §3.1): DOF `tiltShift` and volumetricFog
 * `godRayDensity`. Read structurally until that merges.
 */
interface AuraDofTiltShiftLocal { readonly bandCenter: number; readonly bandWidth: number; readonly angleDeg?: number }

/** The DOF node's tilt-shift band, centre/width clamped to [0, 1]; `undefined` when absent or malformed. */
function dofTiltShiftOf(node: AuraEffectNode): AuraDofTiltShiftLocal | undefined {
  const tilt = (node as unknown as { readonly tiltShift?: Partial<AuraDofTiltShiftLocal> }).tiltShift;
  if (!tilt || typeof tilt !== "object") return undefined;
  const { bandCenter, bandWidth, angleDeg } = tilt;
  if (typeof bandCenter !== "number" || !Number.isFinite(bandCenter) || typeof bandWidth !== "number" || !Number.isFinite(bandWidth)) return undefined;
  return {
    bandCenter: Math.min(1, Math.max(0, bandCenter)),
    bandWidth: Math.min(1, Math.max(0, bandWidth)),
    ...(typeof angleDeg === "number" && Number.isFinite(angleDeg) ? { angleDeg } : {})
  };
}

/**
 * GU47 E-C (EC-7): every material `bloom` weight in the scene. `bloom` is
 * E-D's `AuraMaterialSpec` field (0..2, default 1). Include LOD materials,
 * whose effective material can differ from the primitive's parent.
 */
function materialBloomWeights(nodes: readonly AuraSceneNode[]): unknown[] {
  const weights: unknown[] = [];
  for (const node of nodes) {
    const material = (node as { readonly material?: unknown }).material;
    if (material && typeof material === "object" && "bloom" in material) weights.push((material as { readonly bloom?: unknown }).bloom);
    if (node.kind === "primitive") {
      for (const level of node.lod?.levels ?? []) weights.push(level.material?.bloom);
    }
  }
  return weights;
}

/** Mirrors `NativeBloomPyramid.selectiveBloomActive`. */
function selectiveBloomActive(weights: readonly unknown[]): boolean {
  return weights.some((weight) => typeof weight === "number" && Number.isFinite(weight) && Math.min(2, Math.max(0, weight)) !== 1);
}

/** volumetricFog `godRayDensity` (S4 march fraction) clamped to [0.05, 1]; `undefined` when not authored. */
/** Lane 514: only an `effects.godRays` node carries `decay` / `samples` / `godRayDirection`; a volumetric-fog node keeps 0.94 and the tier's samples. */
function godRayDecayOf(node: AuraEffectNode): number {
  if (node.effect !== "god-rays") return 0.94;
  return typeof node.decay === "number" && Number.isFinite(node.decay) ? Math.min(0.995, Math.max(0.5, node.decay)) : 0.94;
}
/**
 * S4 sample count. `tierSamples` is the resolved tier's count (undefined when no tier resolved). A volumetric-fog node
 * keeps the old value (the tier's, else 32); an `effects.godRays` node uses its authored count, never above the tier's.
 */
function godRaySamples(node: AuraEffectNode, tierSamples: number | undefined): 32 | 48 | 64 {
  if (node.effect !== "god-rays") return (tierSamples ?? 32) as 32 | 48 | 64;
  const authored = node.samples === 32 || node.samples === 48 || node.samples === 64 ? node.samples : 48;
  return Math.min(authored, tierSamples ?? 64) as 32 | 48 | 64;
}
function godRayDirectionOf(node: AuraEffectNode, sun: readonly [number, number, number] | null): readonly [number, number, number] | undefined {
  const d = node.effect === "god-rays" ? node.godRayDirection : undefined;
  if (Array.isArray(d) && d.length === 3) return [d[0], d[1], d[2]];
  return sun ?? undefined;
}

function godRayDensityOf(node: AuraEffectNode): number | undefined {
  const value = (node as unknown as { readonly godRayDensity?: unknown }).godRayDensity;
  return typeof value === "number" && Number.isFinite(value) ? Math.min(1, Math.max(0.05, value)) : undefined;
}

/* ------------------------------------------------------------------------- */
/* GU47 E-C (EC-2): `.cube` LUT delivery for `effects.colorGrade({ lut })`     */
/* ------------------------------------------------------------------------- */

/** Use the asset reader for input-domain resampling, including LUT_3D_INPUT_RANGE. */
function readDisplayLut(text: string): BakedColorLut {
  const table = parseColorCube(text, { transfer: "srgb" });
  if (table.domainMin.some(v => v !== 0) || table.domainMax.some(v => v !== 1)) return bakeColorLutTexture(table);
  return { kind: "baked-color-lut", transfer: "srgb", rowOrder: "red-fastest", size: table.size,
    data: table.data, domainMin: [0, 0, 0], domainMax: [1, 1, 1] };
}

interface PostLutRecord {
  status: "pending" | "ready" | "failed";
  cube?: string;
  parsed?: BakedColorLut;
  error?: string;
  settled: Promise<void>;
}

/** Served `.cube` URL → load state. Shared by every app on the page (same URL, same bytes). */
const postLutRecords = new Map<string, PostLutRecord>();

/**
 * The served URL of a `colorGrade({ lut })` value: a typed `.cube` asset
 * (`aura3d assets add grade.cube --type lut` → `assets.grade`, whose `url` is
 * the hashed public path) or a plain URL string. `null` for anything else.
 */
export function postLutUrl(lut: unknown): string | null {
  if (typeof lut === "string") return lut.trim() ? lut.trim() : null;
  if (lut && typeof lut === "object") {
    const url = (lut as { readonly url?: unknown }).url;
    if (typeof url === "string" && url.trim()) return url.trim();
  }
  return null;
}

/**
 * Seeds a `.cube` by URL so the first frame binds it without a fetch (inline
 * grades, tests, preloaders). A later `colorGrade({ lut: url })` uses it.
 */
export function preloadPostLut(url: string, cube: string): void {
  try {
    postLutRecords.set(url, { status: "ready", cube, parsed: readDisplayLut(cube), settled: Promise.resolve() });
  } catch (error) {
    postLutRecords.set(url, { status: "failed", error: String(error), settled: Promise.resolve() });
  }
}

/** Settles once every requested `.cube` has loaded or failed (capture specs await it). */
export function postLutsSettled(): Promise<void> {
  return Promise.all([...postLutRecords.values()].map((record) => record.settled)).then(() => undefined);
}

/** Test hook: forgets every requested / preloaded LUT. */
export function resetPostLuts(): void {
  postLutRecords.clear();
}

const postLutListeners = new Set<() => void>();
let postLutRevisionCount = 0;
/** Changes whenever a requested `.cube` has loaded or failed; a retained frame compiled at another revision is stale. */
export function postLutRevision(): number { return postLutRevisionCount; }
/** Calls `listener` whenever a requested `.cube` has loaded or failed; returns the unsubscribe. */
export function onPostLutSettled(listener: () => void): () => void {
  postLutListeners.add(listener);
  return () => { postLutListeners.delete(listener); };
}

function requestPostLut(url: string): PostLutRecord {
  const existing = postLutRecords.get(url);
  if (existing) return existing;
  const record: PostLutRecord = { status: "pending", settled: Promise.resolve() };
  postLutRecords.set(url, record);
  const host = globalThis as { fetch?: (input: string) => Promise<{ readonly ok: boolean; readonly status: number; text(): Promise<string> }> };
  if (typeof host.fetch !== "function") {
    record.status = "failed";
    record.error = "fetch is unavailable";
    return record;
  }
  record.settled = (async () => {
    try {
      const response = await host.fetch!(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      record.cube = await response.text();
      record.parsed = readDisplayLut(record.cube);
      record.status = "ready";
    } catch (error) {
      record.status = "failed";
      record.error = error instanceof Error ? error.message : String(error);
    }
    postLutRevisionCount += 1;
    for (const listener of [...postLutListeners]) listener();
  })();
  return record;
}

type BakedColorLut = import("@aura3d/assets/importers").BakedColorLut;
const bakedLutSources = new WeakMap<BakedColorLut, string>();
let bakedLutSerial = 0;

/** Both renderers key uploads by source. Keep intensity animation independent of table identity. */
function bakedLutSource(lut: BakedColorLut): string | undefined {
  const cached = bakedLutSources.get(lut);
  if (cached) return cached;
  if (lut.transfer !== "srgb" || lut.rowOrder !== "red-fastest" ||
      !Array.isArray(lut.domainMin) || lut.domainMin.length !== 3 || lut.domainMin.some(v => v !== 0) ||
      !Array.isArray(lut.domainMax) || lut.domainMax.length !== 3 || lut.domainMax.some(v => v !== 1) ||
      !Number.isInteger(lut.size) || lut.size < 2 || lut.size > 65 ||
      !(lut.data instanceof Float32Array) || lut.data.length !== lut.size ** 3 * 4 ||
      lut.data.some(v => !Number.isFinite(v))) return undefined;
  const source = `aura:baked-lut:${++bakedLutSerial}`;
  bakedLutSources.set(lut, source);
  return source;
}

/** The S10b bag holds a baked texture, loaded cube text, or the URL load state. */
export interface PostPipelineLutBag {
  readonly data?: BakedColorLut;
  readonly source: string;
  readonly intensity: number;
  readonly cube?: string;
  readonly status?: "pending" | "failed";
}

/**
 * `pipeline.lut` for the S10b display grade. With the `.cube` text loaded the
 * bag carries it (the renderer parses and uploads once per source); while it
 * loads, or after the load failed, the bag carries `status` instead, the tail
 * binds the identity LUT exactly as an authored lut rendered before GU47, and
 * a `POST_LUT_PENDING` / `POST_LUT_UNAVAILABLE` diagnostic says why.
 */
function resolvePipelineLut(gradeNode: AuraEffectNode, diagnostics: PostFieldDiagnostic[]): PostPipelineLutBag | undefined {
  const value = (gradeNode as unknown as Record<string, unknown>).lut;
  if (value === undefined || value === null || value === "") return undefined;
  const intensity = Math.min(1, Math.max(0, numberField(gradeNode, "lutIntensity", 1)));
  if (typeof value === "object" && "kind" in value && value.kind === "baked-color-lut") {
    const data = value as BakedColorLut;
    const source = bakedLutSource(data);
    if (source) return { source, intensity, data };
    diagnostics.push({ code: "POST_LUT_UNAVAILABLE", effect: "color-grade", field: "lut", message: "Expected a uniform red-fastest sRGB table from bakeColorLutTexture." });
    return undefined;
  }
  const url = postLutUrl(value);
  if (!url) {
    diagnostics.push({ code: "POST_LUT_UNAVAILABLE", effect: "color-grade", field: "lut", message: "colorGrade lut must be a typed .cube asset (aura3d assets add <file.cube> --type lut) or a served .cube URL or baked table." });
    return undefined;
  }
  const record = requestPostLut(url);
  if (record.status === "ready" && record.cube !== undefined && record.parsed) return { source: url, intensity, cube: record.cube, data: record.parsed };
  diagnostics.push(record.status === "failed"
    ? { code: "POST_LUT_UNAVAILABLE", effect: "color-grade", field: "lut", message: `colorGrade lut ${url} failed to load (${record.error ?? "unknown"}); S10b binds the identity LUT.` }
    : { code: "POST_LUT_PENDING", effect: "color-grade", field: "lut", message: `colorGrade lut ${url} is loading; S10b binds the identity LUT until it arrives.` });
  return { source: url, intensity, status: record.status === "failed" ? "failed" : "pending" };
}

/** The `.cube` LUT a legacy-chain `color-grade` pass applies after its display grade (`data` = parsed table). */
export interface LegacyChainGradeLut {
  readonly source: string;
  /** size³ RGBA, red-fastest, sRGB-encoded display domain (the parsed `.cube` / baked table). */
  readonly data: { readonly size: number; readonly data: Float32Array };
  readonly intensity: number;
}

/** The grade fields a legacy post chain's `color-grade` pass carries beyond contrast/saturation. */
export interface LegacyChainGradeFields {
  /** Display-domain vibrance in [-1, 1] (the legacy present's vibrance term). */
  readonly vibrance?: number;
  /** Resolved S10 linear grade (white balance from temperature/tint, lift/gamma/gain, tonal ranges), applied before tone mapping. */
  readonly linearGrade?: import("@aura3d/rendering").HdrGradeUniforms;
  /** The S10b display LUT, applied to the graded display colour; absent while the `.cube` loads (`POST_LUT_PENDING`). */
  readonly lut?: LegacyChainGradeLut;
}

/**
 * The rest of an authored `effects.colorGrade` for the legacy post chains (`compat.post: "3.0"`, A3D_QR_POST off),
 * which have no S10 / S10b stages: the legacy `color-grade` pass carries the same resolved S10 linear grade the v2
 * chain draws (`resolveHdrGradeUniforms`, identity omitted), vibrance, and the parsed `.cube` LUT. WebGL2, WebGPU and
 * the CPU readback route all apply them, so every grade field renders on both chains. A LUT that is still loading or
 * failed reports `POST_LUT_PENDING` / `POST_LUT_UNAVAILABLE` exactly as on the v2 chain and renders without it.
 */
export function legacyChainGradeFields(gradeNode: AuraEffectNode, diagnostics: PostFieldDiagnostic[]): LegacyChainGradeFields {
  const vibrance = authoredNumber(gradeNode, "vibrance", 0);
  const linearGrade = resolveHdrGradeUniforms({
    temperature: clampUnit(authoredNumber(gradeNode, "temperature", 0)),
    tint: clampUnit(authoredNumber(gradeNode, "tint", 0)),
    lift: gradeRgbField(gradeNode, "lift", { r: 0, g: 0, b: 0 }),
    gamma: gradeRgbField(gradeNode, "gamma", { r: 1, g: 1, b: 1 }),
    gain: gradeRgbField(gradeNode, "gain", { r: 1, g: 1, b: 1 }),
    shadows: gradeRgbField(gradeNode, "shadows", { r: 1, g: 1, b: 1 }),
    midtones: gradeRgbField(gradeNode, "midtones", { r: 1, g: 1, b: 1 }),
    highlights: gradeRgbField(gradeNode, "highlights", { r: 1, g: 1, b: 1 })
  });
  const lutBag = resolvePipelineLut(gradeNode, diagnostics);
  const lutData = lutBag?.data;
  return {
    ...(vibrance !== 0 ? { vibrance: Math.min(1, Math.max(-1, vibrance)) } : {}),
    ...(linearGrade ? { linearGrade } : {}),
    ...(lutBag && lutData && !lutBag.status ? { lut: { source: lutBag.source, data: lutData, intensity: lutBag.intensity } } : {})
  };
}

/**
 * §6.6 v2 bloom mapping: authored fields win; fields absent from
 * `postAuthored` take the v2 defaults (factory defaults are legacy). A
 * threshold < 1 is honored as linear HDR and reported
 * `BLOOM_THRESHOLD_BELOW_HDR_WHITE`. `radius` aliases `scatter`;
 * `maxIntensity`/`antiBlowout` map to `clampLuminance`.
 */
export function mapBloomOptionsV2(node: AuraEffectNode, mipLevels: 3 | 5 | 6): { readonly options: BloomOptionsV2; readonly diagnostics: readonly PostFieldDiagnostic[] } {
  const diagnostics: PostFieldDiagnostic[] = [];
  const nodeFields = node as unknown as Record<string, unknown>;
  const threshold = authoredNumber(node, "threshold", V2_BLOOM_DEFAULTS.threshold);
  if (threshold < 1) {
    diagnostics.push({
      code: "BLOOM_THRESHOLD_BELOW_HDR_WHITE",
      effect: "bloom",
      field: "threshold",
      message: `bloom threshold ${threshold} is below HDR white; honored as linear HDR (§6.6).`
    });
  }
  const scatterAuthored = isAuthored(node, "scatter") ? numberField(node, "scatter", NaN) : NaN;
  const radiusAlias = isAuthored(node, "radius") ? numberField(node, "radius", NaN) : NaN;
  const maxIntensity = isAuthored(node, "maxIntensity") ? numberField(node, "maxIntensity", NaN) : NaN;
  const antiBlowout = isAuthored(node, "antiBlowout") ? nodeFields.antiBlowout === true : false;
  const requestedClamp = authoredNumber(node, "clampLuminance",
    Number.isFinite(maxIntensity) ? maxIntensity : antiBlowout ? V2_BLOOM_DEFAULTS.clampLuminance : V2_BLOOM_DEFAULTS.clampLuminance);
  // 6.0: the clamp bounds the luminance feeding bloom, so a cap at or under the threshold leaves nothing above it to
  // bloom (`effects.cinematicBloom` capped at 0.92 over a 0.72 threshold; Thermal Drift had no glow at all). Such a cap
  // falls back to the default firefly clamp and is reported.
  const clampLuminance = requestedClamp > Math.max(0, threshold) ? requestedClamp : V2_BLOOM_DEFAULTS.clampLuminance;
  if (clampLuminance !== requestedClamp) {
    diagnostics.push({
      code: "BLOOM_CLAMP_BELOW_THRESHOLD",
      effect: "bloom",
      field: isAuthored(node, "clampLuminance") ? "clampLuminance" : "maxIntensity",
      message: `bloom luminance cap ${requestedClamp} is not above the threshold ${threshold}, so nothing would bloom; the cap is ${V2_BLOOM_DEFAULTS.clampLuminance} instead.`
    });
  }
  const tintAuthored = isAuthored(node, "color");
  const tint = tintAuthored ? rgbField(node, "color", { r: 1, g: 1, b: 1 }) : { r: 1, g: 1, b: 1 };
  // `postIntensity` is the authored value when the builder (or a pre-6.0 node's antiBlowout cap) changed it.
  const rawIntensity = isAuthored(node, "intensity") && typeof node.postIntensity === "number" && Number.isFinite(node.postIntensity)
    ? node.postIntensity
    : authoredNumber(node, "intensity", V2_BLOOM_DEFAULTS.intensity);
  const intensity = Math.min(4, Math.max(0, rawIntensity));
  if (intensity !== rawIntensity) {
    diagnostics.push({
      code: "BLOOM_INTENSITY_CLAMPED",
      effect: "bloom",
      field: "intensity",
      message: `bloom intensity ${rawIntensity} is outside [0, 4]; rendered at ${intensity}.`
    });
  }
  return {
    options: {
      threshold: Math.min(64, Math.max(0, threshold)),
      knee: Math.min(1, Math.max(0, authoredNumber(node, "knee", V2_BLOOM_DEFAULTS.knee))),
      intensity,
      scatter: Math.min(1, Math.max(0, Number.isFinite(scatterAuthored) ? scatterAuthored : Number.isFinite(radiusAlias) ? radiusAlias : V2_BLOOM_DEFAULTS.scatter)),
      tint: [tint.r, tint.g, tint.b] as const,
      clampLuminance,
      mips: mipLevels
    },
    diagnostics
  };
}

/**
 * The v2 root post pipeline (C-13): assembles `PostPipelineOptions` from the
 * snapshot's effect nodes + C-38 `output` + C-27 tier settings. Throws
 * `AuraRuntimeError("POST_FIELD_UNSUPPORTED", ...)` on an unknown effect-node
 * field — this runs inside the compile, so `app.ready()` rejects before the
 * first frame instead of the error dying inside `diagnostics.errors`.
 *
 * GU47 E-C (EC-5): the runtime overrides of `app.post.setEffect` /
 * `setEffectEnabled` apply after the look-grade merge and preset expansion,
 * every derivation (the compiler derives once per frame). `canvas` scopes
 * them to one app; without it the latest app's overrides apply.
 *
 * PRD-10 §6.3: a scope-"all" `world.biome` node contributes its C-13 preset
 * (when neither `output.preset` nor a look names one) and its `postOverrides`
 * (exposure `2^exposureEv` on the grade, bloom threshold/strength, the named
 * grade) as look-sourced nodes; authored nodes and a look's stages win
 * (`world/biomePost.ts` `withBiomePost`).
 */
export function createRootPostPipeline(
  snapshot: AuraSceneSnapshot,
  camera: { readonly near?: number; readonly far?: number; readonly mode?: string } | undefined,
  output: AuraOutputOptions | undefined,
  tierSettings: AuraQualityTierSettings,
  lights: readonly CollectedLight[] = [],
  tierResolution?: PostTierResolution,
  canvas?: PostCanvas,
  renderScale?: number
): { readonly options: PostPipelineOptions; readonly diagnostics: readonly PostFieldDiagnostic[] } {
  // PRD-10 §6.3: a scope-"all" biome's post preset + overrides (idempotent when the caller already applied them).
  snapshot = withBiomePost(snapshot);
  const nodes = groups.flatten(snapshot.nodes);
  const diagnostics: PostFieldDiagnostic[] = [];
  for (const node of nodes) {
    if (node.kind !== "effect") continue;
    const nodeDiagnostics = validatePostEffectNode(node);
    if (nodeDiagnostics) diagnostics.push(...nodeDiagnostics);
    const unsupported = nodeDiagnostics?.find((d) => d.code === "POST_FIELD_UNSUPPORTED");
    if (unsupported) {
      throw new AuraRuntimeError("POST_FIELD_UNSUPPORTED", unsupported.message);
    }
  }

  // §6.8 (Phase 5): `output.preset` expands into `output` + effect nodes.
  // Authored `output` fields win over the preset's; an authored effect node
  // overrides the preset's same-effect node field by field. Presets naming
  // agx/neutral render that operator (GU47 E-C, EC-3).
  // CR-4: a grade authored next to a look wins over the look's grade field by field (looks/lookGrade.ts).
  // 6.0: one node per single-node stage, authored > look > 6.0 default regardless of scene order (Aura FC lost its own
  // AO and bloom to the look's, which came first). The dropped nodes are reported, never silently lost.
  const staged = resolvePostStagePrecedence(snapshot.nodes, nodes);
  diagnostics.push(...staged.diagnostics);
  const authoredEffectNodes = mergeLookColorGrade(staged.nodes.filter((node): node is AuraEffectNode => node.kind === "effect"));
  // GU47 E-A handoff: a look's declared post preset (the `output.preset` child
  // `looks.preset` emits, or a v1 look node's preset) applies when the app
  // authors no `output.preset`. Authored `output` fields still win over the
  // preset's, and the look's own grade/bloom nodes win field by field.
  const lookPreset = output?.preset === undefined ? lookOutputPreset(snapshot.nodes) : undefined;
  const expansion = expandPostPreset(lookPreset === undefined ? output : { ...output, preset: lookPreset }, authoredEffectNodes);
  const effectiveOutput = expansion.output;
  const effectNodes = applyRuntimePostOverrides(expansion.nodes, canvas);
  const nativeEffects = lowerNativePostEffects(effectNodes);

  const tierDisabled = (stage: string, reason: string): void => {
    diagnostics.push({
      code: "post-tier-disabled",
      effect: stage,
      message: `${stage} is off on the ${tierResolution?.tier ?? "resolved"} post tier (${reason}).`
    });
  };

  const effect = (kind: string) => effectNodes.find((node): node is AuraEffectNode => node.kind === "effect" && node.effect === kind);
  const bloomNode = effect("bloom");
  const gradeNode = effect("color-grade");
  const vignetteNode = effect("vignette");
  const grainNode = effect("film-grain");
  const caNode = effect("chromatic-aberration");
  // Lane 514: an authored `effects.godRays` node drives S4 and wins over a volumetric-fog node for the shafts.
  const volumetricNode = effect("god-rays") ?? effect("volumetric-fog");
  const dofNode = effect("depth-of-field");
  const mbNode = effect("motion-blur");
  // `effects.globalIllumination({ model: "ddgi" | "auto" })` is shaded by ray-traced probes in the forward pass;
  // only a mount whose renderer cannot sample them (marked by the scene-lighting driver) serves it with SSGI here.
  const giFallback = canvas !== undefined && globalIlluminationSsgiFallback(canvas) ? effect("global-illumination") : undefined;
  const indirect = effect("indirect-light") ?? (giFallback ? { ...giFallback, effect: "indirect-light", mode: "screen" } as AuraEffectNode : undefined);
  const ssrNode = effect("screen-space-reflections");

  // §6.9/§8.4 (Phase 3): ambient-occlusion and contact-occlusion both target
  // S2 (GTAO by default, SAO on request). `radius` is interpreted in
  // metres flag-on; contactOcclusion is ambientOcclusion with a 0.2 m
  // default radius. T0-29 (#979) / 6.0: `resolvePostStagePrecedence` above
  // leaves one S2 node (authored > look > default, then the SAO/AO/contact
  // rule) and reports the rest as POST_DUPLICATE_STAGE instead of throwing.
  const aoNode = effectNodes.find((node): node is AuraEffectNode =>
    node.kind === "effect" && (node.effect === "ambient-occlusion" || node.effect === "contact-occlusion"));
  const aoStage = aoNode?.mode === "sao" ? "S2-sao" : aoNode?.mode === "ssao" ? "S2-ssao" : "S2-gtao";

  // §6.9: the god-ray light is the strongest DIRECTIONAL light in the
  // compiled RenderSource — direction TOWARD the light for the S4 project.
  const strongestDirectional = lights.reduce<CollectedLight | null>((best, light) =>
    light.kind === "directional" && light.intensity > 0 && (!best || light.intensity > best.intensity) ? light : best, null);
  const godRayLightDirection = strongestDirectional ? volumetricLightDirection(strongestDirectional) : null;

  const bloom = bloomNode ? mapBloomOptionsV2(bloomNode, tierSettings.bloomMipLevels) : undefined;
  if (bloom) diagnostics.push(...bloom.diagnostics);
  // This is only a request. The renderer checks the actual target, programs,
  // producers and pre-bloom stages and reports an unavailable reason per frame.
  const selectiveBloomRequested = Boolean(bloom) && selectiveBloomActive(materialBloomWeights(nodes));
  const unsupportedBloomSource = Boolean(bloom) && nodes.some((node) => {
    if (node.kind === "primitive" || node.kind === "model") return false;
    const material = (node as { readonly material?: { readonly bloom?: unknown } }).material;
    return selectiveBloomActive([material?.bloom]);
  });

  const exposure = (effectiveOutput?.exposure ?? 1) * authoredNumber(gradeNode ?? ({} as AuraEffectNode), "exposure", 1);
  const toneMapping = effectiveOutput?.toneMapping ?? "aces";
  const { outputColorSpace, alphaMode } = resolveAppOutputColorPolicy(effectiveOutput);

  // §6.8 tier gates (Phase 5): `resolvePostTier` decides which authored or
  // preset-contributed stages the resolved tier can afford. Disabled stages
  // drop their option bag and report `post-tier-disabled` so `post.skipped`
  // shows the tier, not a missing node.
  const aoEnabled = tierResolution === undefined || tierResolution.gtao.enabled;
  if (aoNode && !aoEnabled) tierDisabled(aoStage, "ambientOcclusion off in C-27");
  const godRaysEnabled = tierResolution === undefined || tierResolution.godRays.enabled;
  if (volumetricNode && !godRaysEnabled) tierDisabled("S4-god-rays", "god rays off below Medium");
  const dofEnabled = tierResolution === undefined || tierResolution.dof.enabled;
  if (dofNode && !dofEnabled) tierDisabled("S6-dof", "DOF off below High");
  const mbEnabled = tierResolution === undefined || tierResolution.motionBlur.enabled;
  if (mbNode && !mbEnabled) tierDisabled("S7-motion-blur", "motion blur off on Low");
  const ssrEnabled = tierResolution === undefined || tierResolution.ssr.enabled;
  if (ssrNode && !ssrEnabled) tierDisabled("S3-ssr", "SSR off below High");
  // Only the executing S3 driver knows whether the forward material guides
  // were written. It records POST_SSR_MATERIAL_INPUTS_UNAVAILABLE per view.
  const grainEnabled = tierResolution === undefined || tierResolution.allowsFilmGrain;
  if (grainNode && !grainEnabled) tierDisabled("S12-film-grain", "grain off on Low");
  const caEnabled = tierResolution === undefined || tierResolution.allowsChromaticAberration;
  if (caNode && !caEnabled) tierDisabled("S10-chromatic-aberration", "CA off on Low");
  // S8 auto-exposure: authored `output.autoExposure` (CCR-03-2) gated by the
  // C-27 tier row (off on Low; "if preset" otherwise).
  const authoredAe = effectiveOutput?.autoExposure;
  const aeRequested = authoredAe !== undefined && authoredAe !== false;
  const aeEnabled = tierResolution === undefined || tierResolution.autoExposure;
  if (aeRequested && !aeEnabled) tierDisabled("S8-auto-exposure", "auto-exposure off on Low");
  // GU47 E-C (EC-2): the S10b `.cube` LUT, once loaded.
  const lutBag = gradeNode ? resolvePipelineLut(gradeNode, diagnostics) : undefined;

  const dynamicRenderScale = renderScale ?? runtimeQualityStateFor(canvas)?.renderScale;
  const effectiveRenderScale = typeof dynamicRenderScale === "number" && Number.isFinite(dynamicRenderScale) && dynamicRenderScale > 0 && dynamicRenderScale < 1
    ? dynamicRenderScale
    : 1;

  const options: PostPipelineOptions = {
    // A disabled lens still owns its explicitly requested recurring-shot cache.
    ...(dofEnabled && runtimePostOverridesFor(canvas).get("depth-of-field")?.keepTargetsWarm === true
      ? { keepDofTargetsWarm: true } : {}),
    ...(nativeEffects.length ? { nativeEffects } : {}),
    antiAliasing: "off", // resolved by the caller through resolvePostAntiAlias
    depthRange: {
      near: camera?.near ?? 0.1,
      far: camera?.far ?? 1000,
      projection: camera?.mode === "orthographic" || camera?.mode === "isometric" ? "orthographic" : "perspective"
    },
    // Preserve an active dynamic renderScale (< 1) from the runtime governor or
    // caller; default to 1 when the forward target is rendered at full backing size
    // (never `tierSettings.minRenderScale`, which is only the governor's floor).
    renderScale: effectiveRenderScale,
    // A scene without a selective request keeps the exact bloom bag.
    ...(bloom ? { bloom: selectiveBloomRequested || unsupportedBloomSource ? {
      ...bloom.options,
      ...(selectiveBloomRequested ? { selectiveRequested: true } : {}),
      ...(unsupportedBloomSource ? { selectiveUnsupportedSource: true } : {})
    } : bloom.options } : {}),
    exposure,
    toneMapping: toneMapping as PostPipelineOptions["toneMapping"],
    ...(toneMapping === "custom" ? { customToneCurve: effectiveOutput?.customToneCurve } : {}),
    outputColorSpace,
    alphaMode,
    // This is the caller's warranty, not something a preset or the requested
    // destination alpha association can establish.
    ...(output?.inputAlphaMode !== undefined ? { inputAlphaMode: output.inputAlphaMode } : {}),
    dither: effectiveOutput?.dither !== false,
    backgroundPassthrough: effectiveOutput?.backgroundPassthrough === true,
    ...(indirect ? {
      indirectLight: {
        mode: "screen" as const,
        radius: numberField(indirect, "radius", 2),
        intensity: numberField(indirect, "intensity", 1),
        depthCutoff: numberField(indirect, "depthCutoff", 0.05),
        diffuseColor: rgbField(indirect, "diffuseColor", { r: 0.8, g: 0.8, b: 0.8 }),
        probeColor: rgbField(indirect, "probeColor", { r: 0, g: 0, b: 0 })
      }
    } : {}),
    ...(aoNode && aoEnabled ? {
      ao: {
        radius: aoNode.effect === "contact-occlusion"
          ? numberField(aoNode, "radius", 0.2)
          : numberField(aoNode, "radius", 0.35),
        intensity: numberField(aoNode, "intensity", 1),
        falloff: numberField(aoNode, "falloff", 1),
        directions: aoNode.directions ?? (tierResolution?.gtao.enabled === true ? tierResolution.gtao.directions : 4) as 2 | 4,
        steps: aoNode.steps ?? (tierResolution?.gtao.enabled === true ? tierResolution.gtao.steps : 4) as 4 | 6,
        halfRes: tierResolution?.gtao.enabled === true ? tierResolution.gtao.halfRes : true,
        temporal: tierResolution?.gtao.enabled === true ? tierResolution.gtao.temporal : true,
        multiBounce: aoNode.multiBounce !== false,
        fallbackStrength: 0.6,
        ...(aoNode.mode === "ssao" ? { mode: "ssao", temporal: false } : {}),
        ...(aoNode.thickness !== undefined ? { thickness: aoNode.thickness } : {}),
        ...(aoNode.distanceExponent !== undefined ? { distanceExponent: aoNode.distanceExponent } : {}),
        ...(aoNode.normalSource !== undefined ? { normalSource: aoNode.normalSource } : {}),
        ...(aoNode.output !== undefined ? { output: aoNode.output } : {}),
        ...(aoNode.samples !== undefined ? { samples: aoNode.samples } : {}),
        ...(aoNode.noiseSeed !== undefined ? { noiseSeed: aoNode.noiseSeed } : {}),
        ...(aoNode.minDistance !== undefined ? { minDistance: aoNode.minDistance } : {}),
        ...(aoNode.maxDistance !== undefined ? { maxDistance: aoNode.maxDistance } : {}),

        ...(aoNode.mode === "sao" ? {
          mode: "sao", scale: numberField(aoNode, "scale", 1), bias: numberField(aoNode, "bias", 0.002),
          depthCutoff: numberField(aoNode, "depthCutoff", 0.5), halfRes: false, temporal: false
        } : {})
      }
    } : {}),
    ...(volumetricNode && godRaysEnabled ? {
      godRays: {
        ...(volumetricNode.godRayShadow ? { shadowLight: volumetricNode.godRayShadow } : {}),
        samples: godRaySamples(volumetricNode, tierResolution?.godRays.enabled === true ? tierResolution.godRays.samples : undefined),
        decay: godRayDecayOf(volumetricNode),
        ...(volumetricNode.effect === "god-rays" ? { frameAnchored: true } : {}),
        weight: numberField(volumetricNode, "intensity", 0.7),
        // GU47 E-C (EC-8): S4 shaft density comes from `godRayDensity` only;
        // the fog `density` no longer rides along (S4 never read it), and an
        // omitted value keeps the full march.
        ...(godRayDensityOf(volumetricNode) !== undefined ? { density: godRayDensityOf(volumetricNode) } : {}),
        // GU47 phase 2: the fog `density` is the shaft medium (distance scaling), never the march density.
        medium: numberField(volumetricNode, "density", 0.18),
        intensity: numberField(volumetricNode, "intensity", 0.7),
        color: rgbField(volumetricNode, "color", { r: 0.44, g: 0.52, b: 0.73 }),
        // GU47 pass 4 (g08, g18): only a 3-number lightPosition is a world point; the UV pair is the forward anchor.
        lightWorld: Array.isArray(volumetricNode.lightPosition) && volumetricNode.lightPosition.length === 3 ? volumetricNode.lightPosition.slice(0, 3) as unknown as readonly [number, number, number] : undefined,
        ...(godRayDirectionOf(volumetricNode, godRayLightDirection) ? { lightDirection: godRayDirectionOf(volumetricNode, godRayLightDirection)! } : {})
      }
    } : {}),
    ...(dofNode && dofEnabled ? {
      dof: {
        // §7.1: legacy `focus` fraction converts with real near/far; the new
        // `focusDistance` field (metres) wins when authored.
        focusDistance: isAuthored(dofNode, "focusDistance")
          ? numberField(dofNode, "focusDistance", 3)
          : (camera?.near ?? 0.1) + numberField(dofNode, "focus", 0.02) * ((camera?.far ?? 1000) - (camera?.near ?? 0.1)),
        fStop: numberField(dofNode, "fStop", 2.8),
        focalLengthMm: numberField(dofNode, "focalLength", 50),
        maxBlurPx: numberField(dofNode, "maxBlur", 12),
        halfRes: tierResolution?.dof.enabled === true ? tierResolution.dof.halfRes : true,
        sensorHeightMm: dofNode.sensorHeightMm === undefined ? 24 : dofNode.sensorHeightMm,
        // GU47 E-C (EC-8): screen-space band mode replaces the thin-lens CoC.
        ...(dofTiltShiftOf(dofNode) ? { tiltShift: dofTiltShiftOf(dofNode) } : {})
      }
    } : {}),
    ...(mbNode && mbEnabled ? {
      motionBlur: {
        // §8.8: authored shutter × node timeScale (C-23's per-node scale;
        // session-level timeScale lands via QR-03-12).
        shutter: numberField(mbNode, "shutter", numberField(mbNode, "intensity", 0.5)) * numberField(mbNode, "timeScale", 1),
        maxBlurPx: numberField(mbNode, "maxBlur", 32),
        // §8.8: legal sets — samples 8|12|16; the tier sets the default taps.
        samples: (() => {
          const tierDefault = tierResolution?.motionBlur.enabled === true ? tierResolution.motionBlur.samples : 12;
          const s = numberField(mbNode, "samples", tierDefault);
          return (s <= 8 ? 8 : s <= 12 ? 12 : 16) as 8 | 12 | 16;
        })(),
        tileSize: numberField(mbNode, "tileSize", 16) <= 16 ? 16 : 20
      }
    } : {}),
    // GU47 E-C (EC-6): an authored screenSpaceReflections node runs the S3
    // trace (v2Stages); roughness/thickness ride along only when authored.
    ...(ssrNode && ssrEnabled ? {
      ssr: {
        ...reflectionFields(ssrNode),
        intensity: numberField(ssrNode, "intensity", 0.9),
        maxDistance: numberField(ssrNode, "maxDistance", 18),
        ...(Number.isFinite(numberField(ssrNode, "roughness", NaN)) ? { roughness: numberField(ssrNode, "roughness", 0) } : {}),
        ...(Number.isFinite(numberField(ssrNode, "thickness", NaN)) ? { thickness: numberField(ssrNode, "thickness", 0.25) } : {})
      }
    } : {}),
    ...(gradeNode ? {
      grade: {
        // GU47 E-C: these reach pixels in the S10 linear grade (v2Stages
        // `runHdrGradeDraw`); an all-default bag resolves to no draw.
        temperature: clampUnit(authoredNumber(gradeNode, "temperature", 0)),
        tint: clampUnit(authoredNumber(gradeNode, "tint", 0)),
        contrast: authoredNumber(gradeNode, "contrast", 1),
        saturation: authoredNumber(gradeNode, "saturation", 1),
        vibrance: authoredNumber(gradeNode, "vibrance", 0),
        lift: gradeRgbField(gradeNode, "lift", { r: 0, g: 0, b: 0 }),
        gamma: gradeRgbField(gradeNode, "gamma", { r: 1, g: 1, b: 1 }),
        gain: gradeRgbField(gradeNode, "gain", { r: 1, g: 1, b: 1 }),
        shadows: gradeRgbField(gradeNode, "shadows", { r: 1, g: 1, b: 1 }),
        midtones: gradeRgbField(gradeNode, "midtones", { r: 1, g: 1, b: 1 }),
        highlights: gradeRgbField(gradeNode, "highlights", { r: 1, g: 1, b: 1 })
      }
    } : {}),
    ...(lutBag ? { lut: lutBag } : {}),
    ...(vignetteNode ? {
      vignette: {
        intensity: numberField(vignetteNode, "intensity", 0.3),
        smoothness: numberField(vignetteNode, "smoothness", 1),
        roundness: numberField(vignetteNode, "roundness", 1),
        color: rgbField(vignetteNode, "color", { r: 0, g: 0, b: 0 })
      }
    } : {}),
    ...(grainNode && grainEnabled ? {
      ...(expansion.preset && !authoredEffectNodes.some(node => node.effect === "film-grain") ? { presetFilmGrain: true } : {}),
      filmGrain: {
        intensity: numberField(grainNode, "intensity", 0.05),
        size: numberField(grainNode, "size", 1),
        luminanceResponse: numberField(grainNode, "luminanceResponse", 1)
      }
    } : {}),
    ...(caNode && caEnabled ? { chromaticAberration: { intensity: numberField(caNode, "intensity", 0.0015) } } : {}),
    ...(aeRequested && aeEnabled ? {
      autoExposure: {
        minEv: (authoredAe as { readonly minEv?: number })?.minEv ?? -4,
        maxEv: (authoredAe as { readonly maxEv?: number })?.maxEv ?? 4,
        speedUp: (authoredAe as { readonly speedUp?: number })?.speedUp ?? 3,
        speedDown: (authoredAe as { readonly speedDown?: number })?.speedDown ?? 1,
        meteringMask: (authoredAe as { readonly meteringMask?: "center-weighted" | "average" })?.meteringMask ?? "center-weighted",
        compensationEv: (authoredAe as { readonly compensationEv?: number })?.compensationEv ?? 0
      }
    } : {})
  };
  return { options, diagnostics };
}
