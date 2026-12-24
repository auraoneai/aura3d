import { webgpuTaaEligible } from "./webgpuTaaEligible";
import { toneCurveUniform } from "../output/customToneCurve";
// PR 0b-2 carve-out (CONTRACTS.md §3.3) — verbatim move from Renderer.ts; 0 changed logic lines.
// File: packages/rendering/src/renderer/PostprocessExecution.ts — owner lane 03.

import { resolveOutputPasses } from "./resolveOutputPasses";
import { resolveHdrGradeUniforms, type HdrGradeInput } from "./hdrGradeUniforms";
import { standardizeDepthReadback } from "./FrameDepthConvention";
import type { RenderItem } from "../ForwardPass";
import { smaaPixels, type SmaaOptions } from "../reference/SmaaPixels";
import { type BloomOptions, BloomPass, type ChromaticAberrationOptions, type ColorGradeOptions, type ContactShadowPostProcessOptions, type DepthOfFieldOptions, type DepthTextureBinding, type FXAAOptions, FXAAPass, type FilmGrainOptions, type FusedLdrPostProcessPass, type MotionBlurOptions, type OutlineOptions, type SSAOOptions, type SSROptions, type TAAOptions, type ToneMappingOptions, ToneMappingPass, type VolumetricLightOptions, bloomFloatPixels, bloomPixels, chromaticAberrationPixels, colorGradePixels, contactShadowPixels, createDepthTextureBinding, depthOfFieldPixels, filmGrainPixels, fusedLdrPostprocessPixels, fxaaPixels, motionBlurPixels, outlinePixels, ssaoPixels, ssrPixels, taaPixels, toneMapFloatPixels, toneMapPixels, volumetricLightPixels, writePostProcessPixels } from "../PostProcessPass";
import { type LdrPostprocessPassDescriptor, type LdrPostprocessPresentationOptions, type NativeWebGPUDofFrame, type NativeWebGPUDofFrameSubmission, type RenderDevice, type RenderDeviceDiagnostics, RenderDeviceError, type RenderTarget, type RenderTargetDescriptor } from "../RenderDevice";
import type { RendererPostProcessOptions, RendererPostprocessDiagnostics } from "../Renderer";
import { type RendererPostProcessPassName, type RendererPostProcessPassPlan, type RendererPostprocessTargetFormat, createRendererPostprocessPasses, createRendererPostprocessPlanDiagnostics } from "../RendererPostprocessPlan";
import type { RenderSource } from "../contracts/renderSource";
import { isIterable } from "./RenderShared";
import { rendererQrFlags } from "./FrameGraph";
import { qrCoreOutputOn } from "./qrSubFlags";
import type { RendererHost } from "./RendererHost";
import { Scene } from "@aura3d/scene";
import { type PostPassDescriptor, type PostPipelineOptions, registeredPostPasses } from "../contracts/post";
import type { DofOptions, GtaoOptions, LutTexture3D } from "../post/PostGraph";
import { validateWebGPUDepthOfFieldOptions } from "../webgpu/WebGPUDepthOfFieldValidation";
import { webgl2DeviceHost } from "../webgl2/Counters";
import type { WebGL2DeviceHost } from "../webgl2/DeviceHost";
import { dofTransparentDepthFor } from "./DofTransparentDepth";
import { callerDepthUploadFor } from "./CallerDepthUpload";
import { type OutlineTargetOptions, outlineTargetPassFor, outlineTargetsOf } from "./OutlineTargets";
import { webgl2Identity } from "../webgl2/DeviceIdentity";
import { nativeDofDisplayStagesFor } from "../webgpu/NativeDofDisplayPlan";
import type { TemporalGpuBindings } from "../TemporalHistory";
import { clearPostSkipped, markTaaHistoryWritten, markPostV2Presented, recordPostSkipped, recordPostStage } from "./postSkipped";
import { postDiagnostics, type PostDiagnosticToken } from "./PostDiagnosticsScope";
import { guardPostprocessPlan } from "../quality/PostprocessGuard";
import { activeRayBudgetFromState, runtimeQualityDeviceStateFor } from "../quality/RuntimeQualityGovernor";
import { resolveAdaptiveWebGPUSsrSteps } from "./ssrStepBudget";
import { WebGPUPostDescriptorPool } from "../webgpu/WebGPUPostProcess";
import { renderTargetPoolSlot, type RenderTargetPoolLike } from "../contracts/device";
import { acquireTargetPoolLease, type TargetPoolLease } from "../resources/RenderTargetPoolLease";
import { resolveWebGPUGodRays, resolveWebGPUMotionBlur, type WebGPUDepthEffectCamera, type WebGPUGodRaysOptions, type WebGPUMotionBlurOptions } from "../webgpu/WebGPUDepthEffectRequests";
export { postProductionBuild, postSkippedReasons, recordPostSkipped, resetPostSkipped } from "./postSkipped";

/* Q-03-1 (#91, C-28/C-13, behind A3D_QR_TIERS): one C-28 pool per device for
 * the legacy chain's intermediate targets. The slot factory builds a new pool
 * per call, so the instance is cached here. */
const postChainPools = new WeakMap<RenderDevice, RenderTargetPoolLike>();

interface PostChainOwner {
  retired: boolean;
}

interface PostChainReleaseState {
  readonly pending: Map<TargetPoolLease, PostChainOwner>;
  readonly released: WeakSet<TargetPoolLease>;
  releasing: boolean;
}

// Keep failed releases reachable through the device after a renderer is retired,
// but retain their originating pipeline token so live owners remain isolated.
const postChainReleases = new WeakMap<RenderDevice, PostChainReleaseState>();

function postChainReleaseState(device: RenderDevice): PostChainReleaseState {
  let state = postChainReleases.get(device);
  if (!state) {
    state = { pending: new Map(), released: new WeakSet(), releasing: false };
    postChainReleases.set(device, state);
  }
  return state;
}

/** Guard even a provider-supplied lease against late and reentrant releases. */
function guardPostChainLease(backing: TargetPoolLease): TargetPoolLease {
  let released = false;
  let releasing = false;
  return {
    target: backing.target,
    release(): void {
      if (released || releasing) return;
      releasing = true;
      try {
        backing.release();
        released = true;
      } finally {
        releasing = false;
      }
    }
  };
}

function qrTiersOn(device: RenderDevice): boolean {
  return Boolean(rendererQrFlags(device).on("A3D_QR_TIERS"));
}

function postChainPool(device: RenderDevice): RenderTargetPoolLike {
  let pool = postChainPools.get(device);
  if (!pool) {
    pool = renderTargetPoolSlot.get(rendererQrFlags(device))(device);
    postChainPools.set(device, pool);
  }
  return pool;
}

/**
 * Q-03-1 (#91): under `A3D_QR_TIERS` the plan goes through lane 11's
 * `guardPostprocessPlan` before any pass runs, so a pass with no GPU
 * implementation never reaches a CPU readback. Mode comes from
 * `A3D_QR_STRICT` (throw `POSTPROCESS_PASS_CPU_ONLY`); otherwise dropped
 * passes are recorded as `POSTPROCESS_PASS_DROPPED:<name>` on the §6.9 skip
 * registry (`diagnostics().post.skipped`). Flag-off returns the plan as-is.
 */
export function guardRendererPostprocessPlan(
  device: RenderDevice,
  postprocess: RendererPostProcessOptions,
  source: RenderTarget,
  passes: readonly RendererPostProcessPassPlan[]
): readonly RendererPostProcessPassPlan[] {
  if (!qrTiersOn(device)) return passes;
  const flags = rendererQrFlags(device);
  const guarded = guardPostprocessPlan(passes, {
    mode: flags?.on("A3D_QR_STRICT") ? "throw" : "drop",
    gpuFusable: Boolean(device.presentLdrPostprocess),
    hasDepthTexture: Boolean(source.depthTexture) || webgpuSsrReadsMultisampledDepth(device, source, passes),
    cpuDeterministic: postprocess.execution === "cpu-deterministic"
  });
  for (const name of guarded.dropped) recordPostSkipped(`POSTPROCESS_PASS_DROPPED:${name}`, postprocess.postFrameContext?.diagnosticToken);
  return guarded.passes;
}

/* v2 module warm cache — the sync `render()` route cannot `import()`; the
 * first flag-on frame fires it, later frames run the real S1–S12 stages. */
let postV2Modules: typeof import("../post/v2Entry") | undefined;
const TRANSPARENT_PREMULTIPLIED = Object.freeze([0, 0, 0, 0] as const);

/** A signal frame must not race the deferred v2 HDR stage driver. */
export function postV2ModulesAvailable(): boolean {
  return postV2Modules !== undefined;
}

/* 03-S18c: what the last `tryExecutePostGraphV2` call did — "v2" when the v2
 * stages (and C-13 custom passes) ran, "v2-modules-loading" while the
 * deferred bag is still loading, or `legacy-chain:<reason>` when the seam
 * declined. `null` until a postprocess frame reached the seam (e.g. the
 * Renderer dropped the chain under core output). */
let lastPostGraphV2Outcome: string | null = null;

export function postGraphV2LastOutcome(token?: PostDiagnosticToken): string | null {
  return token ? postDiagnostics.snapshotToken(token)?.outcome ?? null : lastPostGraphV2Outcome;
}

/** Test hook. */
export function resetPostGraphV2Outcome(token?: PostDiagnosticToken): void {
  if (token) postDiagnostics.setOutcome(token, null);
  else lastPostGraphV2Outcome = null;
}

function setPostGraphV2Outcome(outcome: string, token?: PostDiagnosticToken): void {
  if (token) postDiagnostics.setOutcome(token, outcome);
  else lastPostGraphV2Outcome = outcome;
}

let postV2WarmPromise: Promise<void> | null = null;

export function warmPostV2Modules(): void {
  // Fire-and-forget from the frame path; a failed load is retried next frame.
  postV2ModulesReady().catch(() => undefined);
}

/**
 * Starts (once) and returns the deferred `post/v2Entry` load. The sync
 * `render()` route runs the v2 stages (S1–S12, C-13 custom passes) only
 * after this resolves; until then the seam reports `v2-modules-loading`.
 * Callers that need the first frames on the real v2 chain (the flag-on post
 * surface at mount, browser probes) await it. Rejection resets the warm so
 * the next frame retries.
 */
export function postV2ModulesReady(): Promise<void> {
  if (postV2Modules) return Promise.resolve();
  if (!postV2WarmPromise) {
    postV2WarmPromise = import("../post/v2Entry").then((modules) => {
      postV2Modules = modules;
    }).catch((error: unknown) => {
      postV2WarmPromise = null;
      throw error;
    });
  }
  return postV2WarmPromise;
}

export function collectPostprocess(source: RenderSource | Iterable<RenderItem> | Scene): RendererPostProcessOptions | undefined {
  if (source instanceof Scene || isIterable(source)) return undefined;
  // Weighted colour must be composited in linear space before presentation.
  // An explicit postprocess:false keeps the caller's direct route.
  if (source.transparencyMode === "weighted" && source.postprocess === undefined) {
    return { sampleCount: 1, toneMapping: { operator: "linear" } };
  }
  if (source.postprocess === true) return {};
  if (!source.postprocess) return undefined;
  return source.postprocess;
}

function canFuseLdrPostprocess(source: RenderTarget, passes: readonly RendererPostProcessPassPlan[], deviceKind?: string, forceCpuDeterministic = false): boolean {
  // The native volumetric-light pass exists only on the WebGPU device chain; the CPU fused kernel has none, so a
  // cpu-deterministic frame keeps the per-pass CPU route that runs `volumetricLightPixels`.
  return canFusePasses(isHdrRenderTarget(source), passes, deviceKind === "webgpu" && !forceCpuDeterministic);
}

export function webgpuAutoExposureRequested(device: RenderDevice, postprocess: RendererPostProcessOptions): boolean {
  if (device.kind !== "webgpu" || !postprocess.v2 || !postprocess.pipeline || typeof postprocess.pipeline !== "object") return false;
  const value = (postprocess.pipeline as PostPipelineOptions).autoExposure;
  return value !== undefined && value !== false;
}

export function webgpuDepthOfFieldRequested(device: RenderDevice, postprocess: RendererPostProcessOptions): boolean {
  if (device.kind !== "webgpu" || !postprocess.v2 || !postprocess.pipeline || typeof postprocess.pipeline !== "object") return false;
  const value = (postprocess.pipeline as PostPipelineOptions).dof;
  return value !== undefined && value !== false;
}

type WebgpuNativePostOptions = Pick<LdrPostprocessPresentationOptions, "nativeEffects" | "postFrameContext" | "autoExposure" | "nativeDepthOfField" | "nativeSceneDepthOfField" | "keepDofTargetsWarm" | "nativeLut" | "nativeHdrGrade" | "nativeDofDisplay" | "nativeAmbientOcclusion" | "nativeIndirectLight" | "nativeGodRays" | "nativeMotionBlur" | "nativeTaa"> & {
  readonly nativeSmaa?: boolean;
  readonly smaaEdgeMode?: PostPipelineOptions["smaaEdgeMode"];
  readonly antiAliasIntensity?: number;
  readonly customPasses?: readonly PostPassDescriptor[];
  readonly cameraFrame?: RendererPostProcessOptions["cameraFrame"];
};

/**
 * The post stages that native WebGPU depth of field cannot yet combine with,
 * as bounded identifiers (empty when the combination is supported).
 */
export function nativeDofConflicts(postprocess: RendererPostProcessOptions, pipeline: PostPipelineOptions, _scopeId?: object): string[] {
  const conflicts: string[] = [];
  const add = (condition: unknown, name: string): void => { if (condition) conflicts.push(name); };
  // The native chain runs in the WebGL2 v2 order around DoF: after-depth customs, S2 AO, S3 SSR, S4 god rays,
  // before/after-taa customs, S6 DoF, S7 motion blur (WebGPUDevice.presentLdrPostprocess), so those combine.
  const nativeTaa = webgpuTaaEligible(postprocess, pipeline);
  add(pipeline.taa && !nativeTaa, "taa");
  // MSAA: the 4x producer is resolved into the single-sample DoF source when the frame is sealed.
  // SMAA 1x and FXAA both run as native WGSL post-tonemap display AA stages on WebGPU.
  add(!(nativeTaa && pipeline.antiAliasing === "taa") && pipeline.antiAliasing !== undefined && pipeline.antiAliasing !== "off" && pipeline.antiAliasing !== "fxaa" && pipeline.antiAliasing !== "smaa" && pipeline.antiAliasing !== "ssaa" && pipeline.antiAliasing !== "msaa",
    `anti-aliasing-${String(pipeline.antiAliasing)}`);
  add(pipeline.antiAliasing === "fxaa" && !postprocess.fxaa, "fxaa");
  add(pipeline.nativeEffects?.length, "native-effects");
  add(pipeline.customPasses?.length, "custom-passes");
  // Registered passes anchored before DoF (after-depth, before/after-taa) run before it, like the v2 graph; their
  // `enabled` gate is evaluated per frame by the device, so a pass that is off this frame changes nothing.
  // The legacy depth-of-field twin is dropped on this route (the v2 lens owns S6, as on WebGL2 v2).
  add(postprocess.volumetricLight, "volumetric-light");
  // A legacy ssao twin is dropped when native GTAO owns S2; a legacy-only ssao has no slot before DoF.
  // The legacy ssr pass is the device's native S3 stage (it reads the single-sample DoF source depth).
  add(postprocess.contactShadow, "contact-shadow"); add(postprocess.ssao && !pipeline.ao, "ssao");
  // Full-frame WGSL outline and targeted outlines both run natively on WebGPU.
  add(postprocess.taa && !nativeTaa, "legacy-taa");
  // The v2 bag's chromatic aberration, vignette and grain run as native DoF
  // display stages (webgpu/NativeDofDisplayStages.ts); legacy twins do not.
  add(postprocess.chromaticAberration, "chromatic-aberration");
  add(postprocess.filmGrain, "film-grain");
  // pipeline.lut and display stages run natively on both sRGB and Display-P3 output.
  add(pipeline.bloom && !postprocess.bloom, "bloom"); add(pipeline.grade && !postprocess.colorGrade, "grade");
  return conflicts;
}

/** Reject combinations whose color/depth provenance or graph order is not yet implemented. */
export function validateNativeDofRoute(postprocess: RendererPostProcessOptions, pipeline: PostPipelineOptions, scopeId: object | undefined): void {
  const options = pipeline.dof;
  if (options === null || typeof options !== "object" || Array.isArray(options)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(options))) {
    throw new RenderDeviceError("Depth of field requires an options object", "WEBGPU_DOF_INVALID");
  }
  const conflicts = nativeDofConflicts(postprocess, pipeline, scopeId);
  if (conflicts.length) {
    throw new RenderDeviceError("Native depth of field cannot yet combine with the requested post stages", "WEBGPU_DOF_COMBINATION_UNSUPPORTED", { missing: conflicts.join(",") });
  }
}

/**
 * Pre-mount check (no device yet): the gap a v2 post bag has on WebGPU's native
 * depth-of-field route, so a caller can choose WebGL2 before a WebGPU context
 * is taken on the canvas. Only malformed lens options remain a gap: every valid
 * combination renders on the strict or the general scene route.
 */
export function webgpuNativeDofGap(postprocess: RendererPostProcessOptions | undefined): { readonly code: string; readonly missing: readonly string[] } | undefined {
  if (!postprocess?.v2 || !postprocess.pipeline || typeof postprocess.pipeline !== "object") return undefined;
  const pipeline = postprocess.pipeline as PostPipelineOptions;
  if (pipeline.dof === undefined || (pipeline.dof as unknown) === false) return undefined;
  const options = pipeline.dof as unknown;
  if (options === null || typeof options !== "object" || Array.isArray(options)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(options))) return { code: "WEBGPU_DOF_INVALID", missing: ["depth-of-field-options"] };
  // Row 22: a combination the strict coverage-proof route cannot take renders on the general scene route, which
  // serves every native-chain combination, so no post bag needs WebGL2 for depth of field.
  return undefined;
}

function isZeroNoOpWebgpuPass(pass: RendererPostProcessPassPlan): boolean {
  const opts = pass.options as Readonly<Record<string, unknown>> | undefined;
  if (!opts || typeof opts !== "object") return false;
  if (pass.name === "bloom") {
    return opts["intensity"] === 0 || opts["strength"] === 0;
  }
  if (pass.name === "ssr") {
    return opts["intensity"] === 0 && opts["mirrorIds"] === undefined;
  }
  if (pass.name === "outline") {
    return opts["opacity"] === 0 || opts["width"] === 0;
  }
  return false;
}

function postprocessPassesForRoute(postprocess: RendererPostProcessOptions, nativePost: WebgpuNativePostOptions | undefined, device?: RenderDevice): readonly RendererPostProcessPassPlan[] {
  const passes = createRendererPostprocessPasses(postprocess);
  // webgpuNativePostOptions already validated that any legacy twin is the
  // unchanged root-authored pair before this native-only filter runs. Native
  // GTAO owns AO like the WebGL2 v2 S2 stage, so the legacy ssao twin is dropped.
  // On WebGPU a v2 lens owns DoF (native, scene or recorded skipped), so the legacy twin never runs there.
  const v2Dof = device !== undefined && webgpuDepthOfFieldRequested(device, postprocess);
  const dropDof = Boolean(nativePost?.nativeDepthOfField || nativePost?.nativeSceneDepthOfField || v2Dof);
  const dropSsao = Boolean(nativePost?.nativeAmbientOcclusion);
  const isNativeWebgpu = device?.kind === "webgpu" && postprocess.execution !== "cpu-deterministic";
  const dropTaa = Boolean(isNativeWebgpu && nativePost?.nativeTaa);
  let hasVolumetric = false;
  let needsFilter = false;
  for (let i = 0; i < passes.length; i += 1) {
    const pass = passes[i]!;
    const name = pass.name;
    if (name === "volumetric-light") hasVolumetric = true;
    if (
      (dropDof && name === "depth-of-field")
      || (dropSsao && name === "ssao")
      || (isNativeWebgpu && ((dropTaa && name === "taa") || name === "motion-blur" || isZeroNoOpWebgpuPass(pass)))
    ) {
      needsFilter = true;
    }
  }
  const skipVolumetric = isNativeWebgpu && hasVolumetric && Boolean(rendererQrFlags(device!)?.on("A3D_QR_POST"));
  if (skipVolumetric) {
    recordPostSkipped("WEBGPU_VOLUMETRIC_LIGHT_SKIPPED:post-chain", postprocess.postFrameContext?.diagnosticToken);
    needsFilter = true;
  }
  if (!needsFilter) return passes;
  const out: RendererPostProcessPassPlan[] = [];
  for (let i = 0; i < passes.length; i += 1) {
    const pass = passes[i]!;
    const name = pass.name;
    if (dropDof && name === "depth-of-field") continue;
    if (dropSsao && name === "ssao") continue;
    if (isNativeWebgpu) {
      if (dropTaa && name === "taa") continue;
      if (name === "motion-blur") continue;
      if (skipVolumetric && name === "volumetric-light") continue;
      if (isZeroNoOpWebgpuPass(pass)) continue;
    }
    out.push(pass);
  }
  return out;
}

/** Legacy passes whose options may carry a caller-supplied CPU depth array (`options.depth`). */
const CALLER_DEPTH_PASSES: ReadonlySet<string> = new Set(["depth-of-field", "contact-shadow", "ssao", "ssr", "volumetric-light"]);

/**
 * WebGPU: a legacy pass with a caller-supplied CPU depth array runs on the native chain. The array is uploaded into a
 * depth attachment (`CallerDepthUpload`, re-written only when its contents change) and handed to the pass as
 * `depthSource`; the native kernel reads it as it reads the frame's own depth. WebGL2 and cpu-deterministic frames keep
 * their CPU kernels, which consume the array directly.
 */
export function withWebgpuCallerDepth(device: RenderDevice, postprocess: RendererPostProcessOptions, source: RenderTarget,
  passes: readonly RendererPostProcessPassPlan[]): readonly RendererPostProcessPassPlan[] {
  if (device.kind !== "webgpu" || postprocess.execution === "cpu-deterministic" || !device.presentLdrPostprocess) return passes;
  if (!passes.some(pass => CALLER_DEPTH_PASSES.has(pass.name) && postprocessPassHasDepth(pass.options))) return passes;
  const uploader = callerDepthUploadFor(device);
  return passes.map(pass => {
    if (!CALLER_DEPTH_PASSES.has(pass.name) || !postprocessPassHasDepth(pass.options)) return pass;
    const { depth, ...rest } = pass.options as Readonly<Record<string, unknown>> & { readonly depth: DepthTextureBinding };
    const depthSource = uploader.targetFor(pass.name, depth, { width: source.width, height: source.height });
    return { ...pass, options: { ...rest, depthSource, ...(pass.name === "depth-of-field" ? { linearDepthInput: true } : {}) } } as RendererPostProcessPassPlan;
  });
}

/**
 * W3: a 4x WebGPU source exposes no resolved depth texture, but the native SSR trace reads its multisampled attachment.
 * The C-27 guard then keeps the SSR pass, as long as no other depth-sampling pass (depth of field, SSAO) is planned.
 */
function webgpuSsrReadsMultisampledDepth(device: RenderDevice, source: RenderTarget, passes: readonly RendererPostProcessPassPlan[]): boolean {
  return device.kind === "webgpu" && (source.sampleCount ?? 1) === 4 && webgpuSsrDepthSource(source)
    && passes.some(pass => pass.name === "ssr") && !passes.some(pass => pass.name === "depth-of-field" || pass.name === "ssao");
}

/**
 * The depth a fused depth-reading pass can use: the sampleable depth texture, or on WebGPU a 4x target's
 * multisampled attachment, which the native SSAO, depth-of-field and contact-shadow kernels load directly.
 */
function passHasDepthSource(pass: RendererPostProcessPassPlan): boolean {
  return Boolean((pass.options as { readonly depthSource?: unknown } | undefined)?.depthSource);
}

function webgpuPassDepthSource(device: RenderDevice, source: RenderTarget): boolean {
  return Boolean(source.depthTexture) || (device.kind === "webgpu" && webgpuSsrDepthSource(source));
}

/** W3: the WebGPU SSR trace reads a single-sample depth texture or, on a 4x target, the multisampled attachment. */
function webgpuSsrDepthSource(source: RenderTarget): boolean {
  const samples = source.sampleCount ?? 1;
  return samples === 1 ? Boolean(source.depthTexture) : samples === 4 && Boolean(source.multisampledDepthTexture);
}

/**
 * W3: true when a WebGPU MSAA forward target needs no sampleable (resolved) depth texture because SSR is its only
 * depth reader: WebGPU cannot resolve depth, and the SSR trace reads the 4x attachment directly. The renderer then
 * keeps MSAA and a plain depth attachment instead of requesting an impossible 4x sampleable depth target.
 */
export function webgpuMultisampledDepthServesPost(device: RenderDevice, postprocess: RendererPostProcessOptions, sampleCount: number, postScopeId?: object): boolean {
  if (device.kind !== "webgpu" || sampleCount !== 4 || postprocess.execution === "cpu-deterministic") return false;
  const pipeline = postprocess.pipeline && typeof postprocess.pipeline === "object" ? postprocess.pipeline as PostPipelineOptions : undefined;
  if (!postprocess.ssr && !(postprocess.v2 === true && pipeline?.ssr)) return false;
  const { ssr: _ssr, ...rest } = postprocess;
  const withoutSsr = { ...rest, ...(pipeline ? { pipeline: { ...pipeline, ssr: undefined } } : {}) } as RendererPostProcessOptions;
  return !postprocessRequiresDepthTexture(withoutSsr, postScopeId);
}

/**
 * W3: on WebGPU the legacy `ssr` pass runs as the native WGSL trace, which needs the frame's raster projection and
 * depth convention (`WebGPUSsrFrame`) and takes the v2 S3 options (`pipeline.ssr`: roughness, thickness, steps) over the
 * legacy twin. A v2 bag whose tier dropped S3 drops the pass too, as WebGL2's v2 chain does. Without a camera frame or a
 * sampleable depth attachment the pass is skipped and recorded, never run on the CPU.
 */
export function withWebgpuSsrFrame(device: RenderDevice, postprocess: RendererPostProcessOptions, source: RenderTarget,
  passes: readonly RendererPostProcessPassPlan[]): readonly RendererPostProcessPassPlan[] {
  if (device.kind !== "webgpu" || postprocess.execution === "cpu-deterministic" || !passes.some(pass => pass.name === "ssr")) return passes;
  const pipeline = postprocess.v2 === true && postprocess.pipeline && typeof postprocess.pipeline === "object"
    ? postprocess.pipeline as PostPipelineOptions : undefined;
  const v2Ssr = pipeline?.ssr;
  const camera = postprocess.cameraFrame;
  const token = postprocess.postFrameContext?.diagnosticToken;
  const skip = (reason: string): readonly RendererPostProcessPassPlan[] => {
    if (reason) recordPostSkipped(reason, token);
    return passes.filter(pass => pass.name !== "ssr");
  };
  if (postprocess.v2 === true && !v2Ssr) return skip("");
  const ssrDepth = (passes.find(pass => pass.name === "ssr")?.options as { readonly depthSource?: RenderTarget } | undefined)?.depthSource;
  if (!webgpuSsrDepthSource(ssrDepth ?? source)) return skip("WEBGPU_SSR_DEPTH_UNAVAILABLE");
  const inverse = camera?.projectionMatrixInverse;
  if (!camera || !inverse || !camera.depth) return skip("WEBGPU_SSR_CAMERA_UNAVAILABLE");
  const webgpuFrame = { view: camera.viewMatrix, projection: camera.projectionMatrix, inverseProjection: inverse, far: camera.far,
    orthographic: camera.projection === "orthographic", clipRange: camera.depth.clipRange, clearDepth: camera.depth.clearValue };
  const sourcePixels = typeof source.width === "number" && typeof source.height === "number" && source.width > 0 && source.height > 0
    ? source.width * source.height
    : 0;
  const rayBudget = activeRayBudgetFromState(runtimeQualityDeviceStateFor(device));
  const hasTemporalHistory = Boolean(postprocess.taa || pipeline?.taa);
  const v2Record = v2Ssr && typeof v2Ssr === "object" ? v2Ssr as Readonly<Record<string, unknown>> : undefined;
  return passes.map(pass => {
    if (pass.name !== "ssr") return pass;
    const merged: Record<string, unknown> = { ...pass.options, ...(v2Record ?? {}), webgpuFrame };
    if (sourcePixels > 0 || rayBudget.reducedRayBudget) {
      const authoredSteps = typeof v2Record?.["steps"] === "number"
        ? v2Record["steps"]
        : typeof (pass.options as { readonly steps?: unknown }).steps === "number"
          ? (pass.options as { readonly steps: number }).steps
          : undefined;
      const roughness = typeof merged["roughness"] === "number" ? merged["roughness"] : undefined;
      merged["steps"] = resolveAdaptiveWebGPUSsrSteps({
        pixelCount: sourcePixels,
        authoredSteps,
        roughness,
        hasTemporalHistory,
        reducedRayBudget: rayBudget.reducedRayBudget
      });
    }
    return { ...pass, options: merged } as unknown as RendererPostProcessPassPlan;
  });
}

/**
 * True when every depth reader in this post bag is one the WebGPU native chain
 * serves from the forward target's own depth attachment: legacy volumetric
 * light, v2 god rays and v2 motion blur (`webgpu/WebGPUDepthEffects.ts`). Those
 * frames need no public sampleable depth texture, so the renderer neither
 * requires the `depth-textures` capability nor requests a sampleable depth
 * target (which would also forbid MSAA) for them.
 */
export function webgpuNativeDepthPassesCover(postprocess: RendererPostProcessOptions, postScopeId?: object): boolean {
  // cpu-deterministic frames never reach the native chain; they keep the CPU kernels and their depth requirement.
  if (postprocess.execution === "cpu-deterministic") return false;
  // Legacy volumetric light runs natively only inside the fused device chain. A plan pass outside that chain
  // (chromatic aberration, film grain, contact shadow, SSAO, SSR) sends the frame down the per-pass CPU route,
  // whose volumetric kernel reads the renderer-owned sampleable depth, so it still needs the depth texture.
  const volumetricNative = Boolean(postprocess.volumetricLight && !postprocess.volumetricLight.depth)
    && createRendererPostprocessPasses(postprocess).every(pass => WEBGPU_NATIVE_VOLUMETRIC_COMPANIONS.has(pass.name));
  const pipeline = postprocess.v2 === true && postprocess.pipeline !== null && typeof postprocess.pipeline === "object"
    ? { ...(postprocess.pipeline as Record<string, unknown>), godRays: undefined, motionBlur: undefined }
    : postprocess.pipeline;
  return !postprocessRequiresDepthTexture({ ...postprocess, ...(volumetricNative ? { volumetricLight: false } : {}), pipeline }, postScopeId);
}

/** Plan passes that keep a WebGPU frame on the fused native chain (`canFusePasses` with the native flag). */
const WEBGPU_NATIVE_VOLUMETRIC_COMPANIONS: ReadonlySet<string> = new Set([
  "bloom", "tone-mapping", "volumetric-light", "color-grade", "depth-of-field", "motion-blur", "taa", "outline", "fxaa", "smaa"
]);

/**
 * Under the post flag the renderer commits a frame's temporal history only when the frame's S7 actually presented
 * (`stageTemporalHistory` reads `consumePostV2Presented`). WebGL2 marks it from the v2 seam; the WebGPU native S7 marks
 * it here, after the device accepted the frame. Without it the previous view-projection never advanced and every
 * WebGPU frame reprojected to the identity (zero velocity, no blur).
 */
function markWebgpuTemporalPresented(nativePost: WebgpuNativePostOptions | undefined): void {
  const frame = nativePost?.postFrameContext;
  if (nativePost?.nativeTaa && frame) markTaaHistoryWritten(frame.scopeId, frame.viewId, frame.frameId);
  if (nativePost?.nativeMotionBlur && frame) markPostV2Presented(frame.scopeId, frame.viewId, frame.frameId);
}

/**
 * WebGPU: the native S4 god-ray and S7 motion-blur requests for this frame, computed from the
 * frame camera and temporal bindings exactly as the WebGL2 v2 stages compute their uniforms.
 * A stage whose inputs are missing is recorded on the skip registry, as WebGL2 does.
 */
function withWebgpuDepthStages(device: RenderDevice, postprocess: RendererPostProcessOptions,
  nativePost: WebgpuNativePostOptions | undefined): WebgpuNativePostOptions | undefined {
  if (device.kind !== "webgpu" || postprocess.execution === "cpu-deterministic") return nativePost;
  const token = postprocess.postFrameContext?.diagnosticToken;
  const pipeline = postprocess.v2 === true && postprocess.pipeline && typeof postprocess.pipeline === "object"
    ? postprocess.pipeline as PostPipelineOptions : undefined;
  const camera = (postprocess.cameraFrame ?? undefined) as WebGPUDepthEffectCamera | undefined;
  let nativeGodRays: LdrPostprocessPresentationOptions["nativeGodRays"];
  let nativeMotionBlur: LdrPostprocessPresentationOptions["nativeMotionBlur"];
  if (pipeline?.godRays) {
    if (camera) nativeGodRays = resolveWebGPUGodRays(pipeline.godRays as WebGPUGodRaysOptions, camera);
    else recordPostSkipped("POST_GRAPH_V2_CAMERA_REQUIRED:webgpu-god-rays", token);
  }
  const legacyBlur = postprocess.motionBlur ? postprocess.motionBlur as { readonly samples?: number; readonly scale?: number; readonly temporal?: TemporalGpuBindings } : undefined;
  // On the v2 route the tier owns the stage: a pipeline without motionBlur (below High) means no S7 this frame, even
  // though the compiler still carries the legacy motion-blur twin.
  if (postprocess.v2 === true && pipeline && !pipeline.motionBlur && legacyBlur) recordPostSkipped("S7_TIER_DISABLED:webgpu", token);
  else if (pipeline?.motionBlur || legacyBlur) {
    const temporal = legacyBlur?.temporal ?? (postprocess.taa as { temporal?: TemporalGpuBindings } | undefined)?.temporal;
    const options: WebGPUMotionBlurOptions = pipeline?.motionBlur && typeof pipeline.motionBlur === "object"
      ? pipeline.motionBlur as WebGPUMotionBlurOptions
      : { shutter: legacyBlur?.scale ?? 1, ...(legacyBlur?.samples !== undefined ? { samples: legacyBlur.samples } : {}) };
    if (!camera || (!temporal?.v2 && !options.velocity)) recordPostSkipped("S7_VELOCITY_UNAVAILABLE:webgpu", token);
    else {
      // A graph producer supplies velocity directly and needs no previous camera frame.
      nativeMotionBlur = resolveWebGPUMotionBlur(options, temporal?.v2 ?? {
        unjittered: camera.viewProjectionMatrix, previous: camera.viewProjectionMatrix, jitterClip: [0, 0], frameTime: 1 / 60
      }, camera);
      if (!nativeMotionBlur.velocity && temporal?.v2?.motionSource === "object") {
        nativeMotionBlur = { ...nativeMotionBlur, velocity: temporal.velocity, velocitySource: "object" };
      }
      // Same C-31 trace as WebGL2 S1-C: how far the camera reprojection is from the identity (static camera -> 0).
      let deviation = 0;
      const reproj = nativeMotionBlur.reprojection;
      for (let idx = 0; idx < reproj.length; idx += 1) {
        const delta = Math.abs(reproj[idx]! - (idx % 5 === 0 ? 1 : 0));
        if (delta > deviation) deviation = delta;
      }
      recordPostStage(`S1C:reproj-dev=${deviation.toExponential(2)}`, token);
    }
  }
  let nativeTaa: LdrPostprocessPresentationOptions["nativeTaa"];
  const wantsTaa = pipeline?.taa || pipeline?.antiAliasing === "taa";
  if (wantsTaa && !postprocess.taa && !postprocess.temporal) {
    recordPostSkipped("WEBGPU_TAA_INPUTS_REQUIRED", token);
  } else if (wantsTaa && pipeline) {
    const temporal = (postprocess.taa as { temporal?: TemporalGpuBindings } | undefined)?.temporal;
    if (!camera || !temporal?.v2 || !nativePost?.postFrameContext || (postprocess.sampleCount ?? 1) !== 1) {
      throw new RenderDeviceError("Native TAA requires a single-sample frame, camera and view history", "WEBGPU_TAA_INPUTS_REQUIRED");
    }
    clearPostSkipped("WEBGPU_TAA_INPUTS_REQUIRED", token);
    const aa = pipeline.taa as { feedbackMin?: number; feedbackMax?: number; varianceGamma?: number; variant?: "medium" | "full" } | undefined;
    nativeTaa = {
      inputs: {
        ...temporal,
        historyValid: temporal.historyValid && !nativePost.postFrameContext.cameraCut,
        hasExpectedDepth: temporal.v2.expectedPreviousDepth === "velocity-alpha" || temporal.v2.previousDepth === "object-velocity",
        ...(aa?.feedbackMin !== undefined ? { feedbackMin: aa.feedbackMin } : {}),
        ...(aa?.feedbackMax !== undefined ? { feedbackMax: aa.feedbackMax } : {}),
        ...(aa?.varianceGamma !== undefined ? { varianceGamma: aa.varianceGamma } : {}),
        ...(aa?.variant === "medium" ? { variant: "medium" as const } : {})
      },
      cameraMotion: nativeMotionBlur ?? resolveWebGPUMotionBlur({}, temporal.v2, camera)
    };
  } else {
    clearPostSkipped("WEBGPU_TAA_INPUTS_REQUIRED", token);
  }
  if (!nativeGodRays && !nativeMotionBlur && !nativeTaa) return nativePost;
  return { ...nativePost, ...(nativeTaa ? { nativeTaa } : {}), ...(nativeGodRays ? { nativeGodRays } : {}), ...(nativeMotionBlur ? { nativeMotionBlur } : {}) };
}

/** Forward native effects and frame attribution to the backend that executes them. */
function webgpuNativePostOptions(device: RenderDevice, postprocess: RendererPostProcessOptions, source: RenderTarget): WebgpuNativePostOptions | undefined {
  if (device.kind !== "webgpu") return undefined;
  const pipeline = postprocess.v2 && postprocess.pipeline && typeof postprocess.pipeline === "object"
    ? postprocess.pipeline as PostPipelineOptions : undefined;
  const effects = pipeline?.nativeEffects;
  if (effects?.length && postprocess.execution === "cpu-deterministic") throw new RenderDeviceError("Native WebGPU effects require native postprocessing", "WEBGPU_NATIVE_EFFECTS_UNAVAILABLE");
  const autoExposure = webgpuAutoExposureRequested(device, postprocess) ? pipeline!.autoExposure : undefined;
  const depthOfField = webgpuDepthOfFieldRequested(device, postprocess) ? pipeline!.dof : undefined;
  if (autoExposure !== undefined && (autoExposure === null || typeof autoExposure !== "object" || Array.isArray(autoExposure)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(autoExposure)))) {
    throw new RenderDeviceError("WebGPU auto exposure requires an options object", "WEBGPU_AUTO_EXPOSURE_INVALID");
  }
  if (autoExposure !== undefined && (postprocess.execution === "cpu-deterministic" || !device.presentLdrPostprocess)) {
    throw new RenderDeviceError("WebGPU auto exposure requires native postprocessing", "WEBGPU_AUTO_EXPOSURE_NATIVE_REQUIRED");
  }
  if (autoExposure !== undefined && !isHdrRenderTarget(source)) {
    throw new RenderDeviceError("WebGPU auto exposure requires a linear HDR source", "WEBGPU_AUTO_EXPOSURE_HDR_REQUIRED");
  }
  const context = postprocess.postFrameContext;
  let nativeDepthOfField: LdrPostprocessPresentationOptions["nativeDepthOfField"];
  let nativeSceneDepthOfField: LdrPostprocessPresentationOptions["nativeSceneDepthOfField"];
  const dofRoute = context?.nativeDepthOfFieldRoute;
  if (depthOfField !== undefined && dofRoute === "scene") {
    nativeSceneDepthOfField = webgpuSceneDepthOfField(device, postprocess, pipeline!, source, depthOfField);
  } else if (depthOfField !== undefined && dofRoute !== "skipped") {
    validateNativeDofRoute(postprocess, pipeline!, context?.scopeId);
    if (postprocess.execution === "cpu-deterministic" || !device.presentLdrPostprocess || device.canPresentNativeDepthOfField?.() !== true) {
      throw new RenderDeviceError("Depth of field requires the native WebGPU implementation", "WEBGPU_DOF_NATIVE_REQUIRED");
    }
    if (!isHdrRenderTarget(source) || source.colorTexture.colorSpace !== "linear" || (source.sampleCount ?? 1) !== 1) {
      throw new RenderDeviceError("Depth of field requires a single-sample linear HDR source", "WEBGPU_DOF_HDR_REQUIRED");
    }
    const dofFrame = (context as (typeof context & { readonly nativeDepthOfFieldFrame?: NativeWebGPUDofFrame }))?.nativeDepthOfFieldFrame;
    if (!dofFrame || device.validateNativeDepthOfFieldFrame?.(dofFrame, source) !== true
      || dofFrame.source !== source || dofFrame.scopeId !== context?.scopeId || dofFrame.viewId !== context?.viewId
      || dofFrame.frameId !== context?.frameId || dofFrame.deviceGeneration !== device.generation
      || dofFrame.alpha !== "opaque" || dofFrame.depthModel !== "single-surface"
      || dofFrame.coverage?.target !== source || dofFrame.coverage.colorAttachment !== 1
      || dofFrame.coverage.encoding !== "depth-coverage-red8" || typeof dofFrame.isCurrent !== "function" || dofFrame.isCurrent() !== true) {
      throw new RenderDeviceError("Depth of field requires a current device-verified frame with matching coverage", "WEBGPU_DOF_FRAME_REQUIRED");
    }
    nativeDepthOfField = { options: depthOfField as NonNullable<LdrPostprocessPresentationOptions["nativeDepthOfField"]>["options"], frame: dofFrame };
  }
  // The v2 bag's chromatic aberration, vignette and grain run as native display stages on every native chain
  // (sRGB and Display-P3 alike), matching the WebGL2 v2 graph with or without depth of field.
  const nativeDofDisplay = nativeDofDisplayStagesFor(pipeline as Parameters<typeof nativeDofDisplayStagesFor>[0]);
  const validView = typeof context?.viewId === "string" || (typeof context?.viewId === "number" && Number.isFinite(context.viewId));
  const frame = context?.scopeId && typeof context.scopeId === "object" && validView && Number.isSafeInteger(context.frameId) && context.frameId! >= 0
    ? { scopeId: context.scopeId, viewId: context.viewId, frameId: context.frameId!, cameraCut: context.cameraCut,
      ...(context.noiseFrameId !== undefined ? { noiseFrameId: context.noiseFrameId } : {}),
      ...(context.timeSeconds !== undefined ? { timeSeconds: context.timeSeconds } : {}),
      ...(context.diagnosticToken ? { diagnosticToken: context.diagnosticToken } : {}) }
    : undefined;
  if (autoExposure !== undefined && !frame) throw new RenderDeviceError("WebGPU auto exposure requires a renderer, view and frame identity", "POSTPROCESS_HISTORY_IDENTITY_REQUIRED");
  if (autoExposure !== undefined && !Number.isFinite(frame?.timeSeconds)) throw new RenderDeviceError("WebGPU auto exposure requires a finite frame time", "WEBGPU_AUTO_EXPOSURE_TIME_REQUIRED");
  const { nativeAmbientOcclusion, nativeIndirectLight } = webgpuScreenLighting(device, postprocess, pipeline);
  const nativeLut = webgpuNativeLut(pipeline, context?.diagnosticToken);
  // The v2 S10 linear grade (white balance, lift/gamma/gain, tonal ranges); identity resolves to null and draws nothing.
  const nativeHdrGrade = postprocess.v2 === true && postprocess.execution !== "cpu-deterministic" ? resolveHdrGradeUniforms(pipeline?.grade as HdrGradeInput | undefined) ?? undefined : undefined;
  const nativeSmaa = postprocess.v2 === true && postprocess.execution !== "cpu-deterministic" && pipeline?.antiAliasing === "smaa";
  const customPasses = postprocess.v2 === true && postprocess.execution !== "cpu-deterministic" && pipeline?.customPasses?.length ? pipeline.customPasses : undefined;
  const needsCameraFrame = postprocess.execution !== "cpu-deterministic" && postprocess.cameraFrame !== undefined
    && (Boolean(postprocess.outline && outlineTargetsOf(postprocess.outline) === null) || v2CustomPassesNeedDepth(pipeline, context?.scopeId));
  const cameraFrame = needsCameraFrame ? postprocess.cameraFrame : undefined;
  if (!pipeline?.keepDofTargetsWarm && !effects?.length && !frame && autoExposure === undefined && !nativeDepthOfField && !nativeSceneDepthOfField && !nativeAmbientOcclusion && !nativeIndirectLight && !nativeLut && !nativeDofDisplay && !nativeHdrGrade && !nativeSmaa && !customPasses && !cameraFrame) return undefined;
  return { ...(effects?.length ? { nativeEffects: effects } : {}), ...(frame ? { postFrameContext: frame as NonNullable<WebgpuNativePostOptions["postFrameContext"]> } : {}),
    ...(autoExposure !== undefined ? { autoExposure: autoExposure as NonNullable<WebgpuNativePostOptions["autoExposure"]> } : {}),
    ...(pipeline?.keepDofTargetsWarm === true ? { keepDofTargetsWarm: true } : {}),
    ...(nativeDepthOfField ? { nativeDepthOfField } : {}), ...(nativeSceneDepthOfField ? { nativeSceneDepthOfField } : {}),
    ...(nativeDofDisplay ? { nativeDofDisplay } : {}), ...(nativeLut ? { nativeLut } : {}), ...(nativeHdrGrade ? { nativeHdrGrade } : {}),
    ...(nativeIndirectLight ? { nativeIndirectLight } : {}),
    ...(nativeAmbientOcclusion ? { nativeAmbientOcclusion } : {}), ...(nativeSmaa ? { nativeSmaa: true, smaaEdgeMode: pipeline?.smaaEdgeMode } : {}),
    ...(pipeline?.antiAliasIntensity !== undefined && postprocess.v2 === true ? { antiAliasIntensity: pipeline.antiAliasIntensity } : {}),
    ...(customPasses ? { customPasses } : {}), ...(cameraFrame ? { cameraFrame } : {}) };
}

/**
 * The v2 `pipeline.lut` bag for the WebGPU chain's S10b LUT stage, once its `.cube` text (or parsed data) arrived.
 * Until then the frame renders the identity grade and records `LUT_PENDING` / `LUT_UNAVAILABLE`, as WebGL2 does.
 */
function webgpuNativeLut(pipeline: PostPipelineOptions | undefined, token: PostDiagnosticToken | undefined): LdrPostprocessPresentationOptions["nativeLut"] {
  const bag = pipeline?.lut as { readonly source?: unknown; readonly cube?: unknown; readonly data?: LutTexture3D; readonly intensity?: unknown; readonly status?: unknown } | undefined;
  if (!bag || typeof bag !== "object" || typeof bag.source !== "string") return undefined;
  if (typeof bag.cube !== "string" && !bag.data) {
    recordPostSkipped(`${bag.status === "failed" ? "LUT_UNAVAILABLE" : "LUT_PENDING"}:${bag.source}`, token);
    return undefined;
  }
  return { source: bag.source, ...(typeof bag.cube === "string" ? { cube: bag.cube } : {}), ...(bag.data ? { data: bag.data } : {}),
    ...(typeof bag.intensity === "number" ? { intensity: bag.intensity } : {}) };
}

/**
 * Per-pass CPU chains: a legacy `color-grade` pass's S10 `linearGrade` runs before the operator, so it moves onto the
 * chain's `tone-mapping` pass (which the CPU tone kernels apply pre-operator). Without tone mapping it stays on the
 * grade pass, which applies it first. Chains without a linear grade are returned unchanged (same array).
 */
export function cpuLinearGradePasses(passes: readonly RendererPostProcessPassPlan[]): readonly RendererPostProcessPassPlan[] {
  const grade = passes.find((pass) => pass.name === "color-grade");
  const linearGrade = (grade?.options as { readonly linearGrade?: unknown } | undefined)?.linearGrade;
  if (!grade || linearGrade === undefined || !passes.some((pass) => pass.name === "tone-mapping")) return passes;
  return passes.map((pass) => {
    if (pass.name === "tone-mapping") return { ...pass, options: { ...(pass.options as object), linearGrade } } as RendererPostProcessPassPlan;
    if (pass === grade) {
      const { linearGrade: _moved, ...rest } = pass.options as Record<string, unknown>;
      return { ...pass, options: rest } as RendererPostProcessPassPlan;
    }
    return pass;
  });
}

/** WebGL2 v2 S6 never blurs linear depth at or beyond 990 m (`z_mm >= 9.9e5`), the S1 sky sentinel included. */
const SCENE_DOF_SKY_DEPTH_METERS = 990;

/**
 * The general-scene native DoF request: the v2 lens fields and the frame camera planes. It serves every frame the
 * native chain presents: any post stage combination (each renderer pass has a native WGSL stage), single-sample or
 * 4x depth, LDR or HDR sources (the device copies a non-float source into a float lens input). Only a frame without
 * camera planes or with out-of-range optics records the reason and renders without DoF.
 */
function webgpuSceneDepthOfField(device: RenderDevice, postprocess: RendererPostProcessOptions, _pipeline: PostPipelineOptions,
  _source: RenderTarget, depthOfField: unknown): LdrPostprocessPresentationOptions["nativeSceneDepthOfField"] {
  const token = postprocess.postFrameContext?.diagnosticToken;
  const skip = (reason: string): undefined => { recordPostSkipped(`WEBGPU_DOF_SKIPPED:${reason}`, token); return undefined; };
  if (postprocess.execution === "cpu-deterministic" || !device.presentLdrPostprocess) {
    throw new RenderDeviceError("Depth of field requires the native WebGPU implementation", "WEBGPU_DOF_NATIVE_REQUIRED");
  }
  const frameCamera = postprocess.cameraFrame;
  const range = postprocess.depthRange;
  const camera = frameCamera ?? (range ? { near: range.near, far: range.far, projection: range.projection ?? "perspective" } : undefined);
  // An infinite far plane is valid for perspective (1/far = 0 in the linearization), never for orthographic.
  if (!camera || !Number.isFinite(camera.near) || !(camera.far > camera.near)
    || (camera.projection === "orthographic" ? !Number.isFinite(camera.far) : !(camera.near > 0))) return skip("camera");
  const dof = depthOfField !== null && typeof depthOfField === "object" ? depthOfField as Partial<DofOptions> : undefined;
  if (!dof) return skip("options");
  // The native kernel always works at half resolution (the v2 default); `halfRes: false` keeps the half-res kernel.
  const options: Partial<DofOptions> = {
    ...(dof.focusDistance !== undefined ? { focusDistance: dof.focusDistance } : {}), ...(dof.fStop !== undefined ? { fStop: dof.fStop } : {}),
    ...(dof.focalLengthMm !== undefined ? { focalLengthMm: dof.focalLengthMm } : {}), ...(dof.sensorHeightMm !== undefined ? { sensorHeightMm: dof.sensorHeightMm } : {}),
    ...(dof.maxBlurPx !== undefined ? { maxBlurPx: dof.maxBlurPx } : {}),
    ...(dof.tiltShift ? { tiltShift: dof.tiltShift } : {})
  };
  const skyDepthMeters = SCENE_DOF_SKY_DEPTH_METERS, maxGeometryDepthMeters = Math.fround(skyDepthMeters * 0.999);
  try { validateWebGPUDepthOfFieldOptions(options, maxGeometryDepthMeters, skyDepthMeters); } catch { return skip("options"); }
  return { options, camera: { near: camera.near, far: camera.far, orthographic: camera.projection === "orthographic" }, maxGeometryDepthMeters, skyDepthMeters };
}

/**
 * Row 22: a scene-route DoF frame that drew transparent surfaces focuses on them, not through them. The lens reads a
 * depth target holding the opaque depth plus every dominant transparent surface (`DofTransparentDepth`); frames
 * without transparent items keep reading the forward depth unchanged.
 */
function withDofLensDepth(device: RenderDevice, postprocess: RendererPostProcessOptions, nativePost: WebgpuNativePostOptions | undefined,
  forward: RenderTarget): WebgpuNativePostOptions | undefined {
  const request = nativePost?.nativeSceneDepthOfField;
  const frame = postprocess.postFrameContext;
  const camera = postprocess.cameraFrame;
  if (!request || !frame || !camera?.viewProjectionMatrix) return nativePost;
  const lens = dofTransparentDepthFor(device).build({
    forward, items: frame.items, viewProjectionMatrix: camera.viewProjectionMatrix, cameraPosition: camera.position,
    timeSeconds: frame.timeSeconds, depthConvention: camera.depth, depthViewMatrix: camera.viewMatrix,
    depthRange: { near: camera.near, far: camera.far }
  });
  if (!lens) return nativePost;
  recordPostStage("S6:dof-transparent-depth", frame.diagnosticToken);
  return { ...nativePost, nativeSceneDepthOfField: { ...request, depthSource: lens } };
}

/**
 * The v2 S2 lighting requests for the native WebGPU chain share authored
 * fields and the frame camera. Absent without a camera or a native chain, in
 * which case the legacy ssao twin (if any) runs instead.
 */
function webgpuScreenLighting(device: RenderDevice, postprocess: RendererPostProcessOptions,
  pipeline: PostPipelineOptions | undefined): Pick<WebgpuNativePostOptions, "nativeAmbientOcclusion" | "nativeIndirectLight"> {
  const ao = pipeline?.ao;
  const camera = postprocess.cameraFrame;
  if ((!ao && !pipeline?.indirectLight) || !camera || postprocess.execution === "cpu-deterministic" || !device.presentLdrPostprocess
    || !device.info.capabilities?.includes("depth-textures")) return {};
  const frame = { projectionMatrix: camera.projectionMatrix, ...(camera.projectionMatrixInverse ? { projectionMatrixInverse: camera.projectionMatrixInverse } : {}),
    near: camera.near, far: camera.far, orthographic: camera.projection === "orthographic" };
  const rayBudget = activeRayBudgetFromState(runtimeQualityDeviceStateFor(device));
  const aoOptions = ao && typeof ao === "object"
    ? (rayBudget.reducedRayBudget
      ? {
        ...(ao as Partial<GtaoOptions>),
        directions: Math.min((ao as Partial<GtaoOptions>).directions ?? 4, rayBudget.gtaoDirections ?? 2) as 2 | 4,
        halfRes: true
      }
      : ao as Partial<GtaoOptions>)
    : undefined;
  return {
    ...(aoOptions ? { nativeAmbientOcclusion: { options: aoOptions, camera: frame } } : {}),
    ...(pipeline?.indirectLight ? { nativeIndirectLight: { options: pipeline.indirectLight, camera: frame } } : {})
  };
}

function webgpuNativeOnlyPasses(source: RenderTarget, postprocess: RendererPostProcessOptions): readonly LdrPostprocessPassDescriptor[] {
  if (!isHdrRenderTarget(source)) return [];
  const pipeline = postprocess.pipeline as PostPipelineOptions;
  return [{ name: "tone-mapping", options: { operator: postprocess.toneMapping === false &&
    ((pipeline.autoExposure !== undefined && pipeline.autoExposure !== false) || (pipeline.dof !== undefined && pipeline.dof !== false) || pipeline.toneMapping === undefined || (pipeline.toneMapping as string) === "none")
    ? "linear" : pipeline.toneMapping, exposure: pipeline.exposure } }];
}

/** An HDR effect frame still needs its authored tone or a linear output conversion. */
function withWebgpuExposureOutputPass(passes: readonly RendererPostProcessPassPlan[], postprocess: RendererPostProcessOptions,
  nativePost: WebgpuNativePostOptions | undefined, source?: RenderTarget): readonly RendererPostProcessPassPlan[] {
  const pipeline = postprocess.pipeline as PostPipelineOptions;
  const authored = (nativePost?.nativeDepthOfField || nativePost?.nativeSceneDepthOfField) && postprocess.toneMapping !== false
    ? passes.map(pass => pass.name === "tone-mapping"
      ? { ...pass, options: { operator: pipeline.toneMapping, exposure: pipeline.exposure, ...pass.options } }
      : pass)
    : passes;
  // A linear HDR source without a tone operator (webgpuLinearHdrWithoutTone) gets the same linear output conversion.
  const linearHdr = source !== undefined && isHdrRenderTarget(source) && source.colorTexture.colorSpace === "linear";
  if ((!nativePost?.autoExposure && !nativePost?.nativeDepthOfField && !nativePost?.nativeSceneDepthOfField && !linearHdr) || postprocess.toneMapping !== false || authored.length === 0 || authored.some(pass => pass.name === "tone-mapping")) return authored;
  const index = authored[0]?.name === "bloom" ? 1 : 0;
  return [...authored.slice(0, index), { name: "tone-mapping", options: { operator: "linear", exposure: pipeline.exposure } }, ...authored.slice(index)];
}

function webgpuOutputPolicyRequested(device: RenderDevice, postprocess: RendererPostProcessOptions): boolean {
  if (device.kind !== "webgpu" || !postprocess.v2 || !postprocess.pipeline || typeof postprocess.pipeline !== "object") return false;
  const pipeline = postprocess.pipeline as PostPipelineOptions;
  return pipeline.outputColorSpace !== undefined || pipeline.alphaMode !== undefined || pipeline.toneMapping === "custom";
}

/**
 * Check the caller's declaration before choosing any backend or fallback.
 * Legacy CPU/fused routes otherwise silently discard this pipeline policy.
 */
function postprocessPreservesAlpha(postprocess: RendererPostProcessOptions): boolean {
  const pipeline = postprocess.pipeline;
  if (!pipeline || typeof pipeline !== "object") return false;
  const { alphaMode, inputAlphaMode } = pipeline as { readonly alphaMode?: unknown; readonly inputAlphaMode?: unknown };
  if (alphaMode !== undefined && alphaMode !== "opaque" && alphaMode !== "straight" && alphaMode !== "premultiplied") {
    throw new RenderDeviceError("OUTPUT_ALPHA_MODE_UNSUPPORTED: unsupported postprocess output alpha mode", "OUTPUT_ALPHA_MODE_UNSUPPORTED", { alphaMode });
  }
  if (inputAlphaMode !== undefined && inputAlphaMode !== "premultiplied") {
    throw new RenderDeviceError("OUTPUT_INPUT_ALPHA_MODE_UNSUPPORTED: expected premultiplied scene-linear opacity", "OUTPUT_INPUT_ALPHA_MODE_UNSUPPORTED", { inputAlphaMode });
  }
  if (alphaMode === "straight" || alphaMode === "premultiplied") {
    if (inputAlphaMode !== "premultiplied") {
      throw new RenderDeviceError("OUTPUT_INPUT_ALPHA_MODE_UNAVAILABLE: alpha-preserving postprocess requires a premultiplied scene-linear source", "OUTPUT_INPUT_ALPHA_MODE_UNAVAILABLE");
    }
    return true;
  }
  if (inputAlphaMode !== undefined) {
    throw new RenderDeviceError("OUTPUT_INPUT_ALPHA_MODE_UNSUPPORTED: opaque output uses the legacy coverage contract", "OUTPUT_INPUT_ALPHA_MODE_UNSUPPORTED");
  }
  return false;
}

function assertPostprocessAlphaBackend(device: RenderDevice, postprocess: RendererPostProcessOptions, targetedOutline: readonly string[] | null): void {
  if (!postprocessPreservesAlpha(postprocess)) return;
  // WebGPU's native tone shader transforms associated RGB directly; its final
  // copy only changes output association. The CPU and legacy fused kernels have
  // the same missing unassociation. Only the WebGL2 v2 OutputPass can honor
  // the declared input contract. A targeted outline and arbitrary display
  // custom passes draw after OUT without an alpha-association warranty.
  if (device.kind !== "webgl2" || postprocess.v2 !== true || postprocess.execution === "cpu-deterministic" || (targetedOutline?.length ?? 0) > 0) {
    throw new RenderDeviceError("POSTPROCESS_OUTPUT_POLICY_UNAVAILABLE: alpha-preserving output requires the WebGL2 v2 OutputPass route without unverified post-output draws", "POSTPROCESS_OUTPUT_POLICY_UNAVAILABLE", {
      backend: device.kind,
      execution: postprocess.execution,
      v2: postprocess.v2,
      targetedOutline: (targetedOutline?.length ?? 0) > 0
    });
  }
  const pipeline = postprocess.pipeline as PostPipelineOptions;
  const scopeId = postprocess.postFrameContext?.scopeId ?? postprocess.postFrameContext?.diagnosticToken?.scopeId;
  const seen = new Set<string>();
  for (const pass of [...(pipeline.customPasses ?? []), ...registeredPostPasses()]) {
    if (pass.postScopeMatches?.(scopeId) === false || seen.has(pass.id)) continue;
    seen.add(pass.id); // Same first-descriptor-wins rule as the v2 graph.
    if (pass.insertAt === "after-tonemap" && pass.space === "display") {
      throw new RenderDeviceError("POSTPROCESS_OUTPUT_POLICY_UNAVAILABLE: a display custom pass has no alpha-association warranty", "POSTPROCESS_OUTPUT_POLICY_UNAVAILABLE", { customDisplay: true, pass: pass.id });
    }
  }
}

function webgpuOutputDefaults(device: RenderDevice, postprocess: RendererPostProcessOptions, outputTarget?: RenderTarget): Readonly<Record<string, unknown>> {
  if (device.kind !== "webgpu") return { outputColorSpace: "srgb" };
  const pipeline = postprocess.v2 && postprocess.pipeline && typeof postprocess.pipeline === "object"
    ? postprocess.pipeline as PostPipelineOptions : undefined;
  const requested = pipeline?.outputColorSpace ?? "srgb";
  if (requested !== "srgb" && requested !== "display-p3") {
    throw new RenderDeviceError("Unsupported WebGPU output color space", "WEBGPU_OUTPUT_COLOR_SPACE_UNSUPPORTED", { requested });
  }
  if (outputTarget && requested === "display-p3") {
    throw new RenderDeviceError("WebGPU cannot convert offscreen postprocess output to display-p3", "WEBGPU_OUTPUT_COLOR_SPACE_UNSUPPORTED");
  }
  let active: "srgb" | "display-p3" = "srgb";
  if (!outputTarget) {
    if (!device.negotiateOutputColorSpace) throw new RenderDeviceError("WebGPU canvas color space cannot be negotiated", "WEBGPU_OUTPUT_COLOR_SPACE_UNAVAILABLE");
    const result = device.negotiateOutputColorSpace(requested);
    if (!result || (result.active !== "srgb" && result.active !== "display-p3") || (requested === "srgb" && result.active !== "srgb")) {
      throw new RenderDeviceError("WebGPU canvas color space does not match its output transform", "WEBGPU_OUTPUT_COLOR_SPACE_UNAVAILABLE");
    }
    active = result.active;
  }
  if (!outputTarget && pipeline?.alphaMode && pipeline.alphaMode !== "opaque") {
    const active = device.getPresentationAlphaMode?.();
    if (active !== pipeline.alphaMode) throw new RenderDeviceError("Output alpha mode does not match the canvas", "OUTPUT_ALPHA_MODE_UNAVAILABLE", { requested: pipeline.alphaMode, active });
  }
  return { outputColorSpace: active,
    ...(pipeline?.toneMapping !== undefined ? { operator: pipeline.toneMapping } : {}),
    ...(pipeline?.toneMapping === "custom" ? { operator: "linear", customToneCurve: toneCurveUniform(pipeline.customToneCurve) } : {}),
    ...(pipeline?.exposure !== undefined ? { exposure: pipeline.exposure } : {}),
    ...(pipeline?.alphaMode ? { alphaMode: pipeline.alphaMode } : {}) };
}

function canFusePasses(sourceIsHdr: boolean, passes: readonly RendererPostProcessPassPlan[], webgpuNative = false): boolean {
  return passes.length > 0
    && (!sourceIsHdr || passes[0]?.name === "tone-mapping" || (passes[0]?.name === "bloom" && passes[1]?.name === "tone-mapping"))
    && passes.every((pass) => pass.name === "bloom" || pass.name === "tone-mapping" || pass.name === "color-grade" || pass.name === "depth-of-field" || pass.name === "motion-blur" || pass.name === "ssao" || pass.name === "ssr" || pass.name === "taa" || pass.name === "outline" || pass.name === "fxaa"
      // SMAA 1x presents natively on both devices (WebGL2 LegacyPost, WebGPU executeWebGPUSmaa) and on the CPU fused route.
      || pass.name === "smaa"
      // The WebGPU native chain runs legacy volumetric light (WebGPUDepthEffects), contact shadow, chromatic
      // aberration and film grain (WebGPULegacyPostStages) on the GPU; WebGL2 keeps its CPU route for them.
      // A caller-supplied depth array keeps the per-pass CPU route, which consumes that array directly.
      || (webgpuNative && (pass.name === "volumetric-light" || pass.name === "contact-shadow") && !postprocessPassHasDepth(pass.options))
      || (webgpuNative && (pass.name === "chromatic-aberration" || pass.name === "film-grain")))
    && passes.every((pass, index) => {
      const previousRank = index === 0 ? -1 : ldrFusionPassRank(passes[index - 1]!.name);
      return ldrFusionPassRank(pass.name) >= previousRank;
    });
}

const FUSABLE_LDR_PASS_NAMES: ReadonlySet<string> = new Set([
  "bloom", "tone-mapping", "color-grade", "depth-of-field", "motion-blur",
  "ssao", "ssr", "taa", "outline", "fxaa", "smaa"
]);

/** Pass names `canFuseLdrPostprocess` cannot route (labels the legacy-route reason).
 * "order" = all names fusable but ordering/prefix rules unmet. */
function unfusedPassNames(passes: readonly RendererPostProcessPassPlan[]): string {
  const unfused = passes.map((pass) => pass.name).filter((name) => !FUSABLE_LDR_PASS_NAMES.has(name));
  return unfused.length ? unfused.join(",") : "order";
}

/**
 * Why the PostGraph v2 seam cannot run this postprocess, or `null` when it can.
 * Both the Renderer (before it builds the frame) and `tryExecutePostGraphV2` ask,
 * so the frame route and the execution agree. A non-null reason means the
 * explicit legacy chain (compat.post "3.0", `-post`, WebGPU, cpu-deterministic)
 * encodes the frame itself.
 */
export function postV2SeamDeclineReason(
  deviceKind: string,
  postprocess: RendererPostProcessOptions,
  passes: readonly RendererPostProcessPassPlan[],
  sourceIsHdr: boolean
): string | null {
  if (postprocess.v2 !== true) return "no-v2-plan";
  if (deviceKind !== "webgl2") return "backend";
  if (!postprocess.pipeline || typeof postprocess.pipeline !== "object") return "no-pipeline";
  if (postprocess.execution === "cpu-deterministic") return "cpu-deterministic";
  // The v2 output stage supplies the linear transfer when no tone operator is authored.
  const needsExplicitTonePass = sourceIsHdr && (postprocess.pipeline as PostPipelineOptions).toneMapping !== "none";
  if (passes.length > 0 && !canFusePasses(needsExplicitTonePass, passes)) return unfusedPassNames(passes);
  return null;
}

function ldrFusionPassRank(name: RendererPostProcessPassName): number {
  if (name === "bloom") return -1;
  if (name === "tone-mapping") return 0;
  // Plan order: volumetric light follows tone mapping and precedes the grade (WebGPU fusion only).
  if (name === "volumetric-light") return 0.5;
  if (name === "color-grade") return 1;
  // Plan order (createRendererPostprocessPasses); only the WebGPU native chain admits these three.
  if (name === "chromatic-aberration") return 1.2;
  if (name === "film-grain") return 1.4;
  if (name === "depth-of-field") return 2;
  if (name === "motion-blur") return 3;
  if (name === "contact-shadow") return 3.5;
  if (name === "ssao") return 4;
  if (name === "ssr") return 5;
  if (name === "taa") return 6;
  if (name === "outline") return 7;
  if (name === "fxaa" || name === "smaa") return 8;
  return Number.POSITIVE_INFINITY;
}

function isDepthPostprocessPass(name: RendererPostProcessPassName): name is "volumetric-light" | "depth-of-field" | "contact-shadow" | "ssao" | "ssr" {
  return name === "volumetric-light" || name === "depth-of-field" || name === "contact-shadow" || name === "ssao" || name === "ssr";
}

function postprocessPassHasDepth(options: RendererPostProcessPassPlan["options"]): boolean {
  return typeof options === "object" && options !== null && "depth" in options && Boolean((options as { readonly depth?: unknown }).depth);
}

function withRendererDepth<T extends VolumetricLightOptions | DepthOfFieldOptions | ContactShadowPostProcessOptions | SSAOOptions | SSROptions>(options: T, depth: DepthTextureBinding | undefined): T {
  return depth && !options.depth ? { ...options, depth } : options;
}

function isHdrRenderTarget(target: RenderTarget): boolean {
  return target.colorTexture.format === "rgba16f" || target.colorTexture.format === "rgba32f";
}

/** GU47 E-E: the chain's options without the outline (a targeted outline runs after the chain instead). */
function withoutOutline(postprocess: RendererPostProcessOptions): RendererPostProcessOptions {
  const { outline: _outline, ...rest } = postprocess;
  return rest;
}

export function postprocessRequiresDepthTexture(postprocess: RendererPostProcessOptions, postScopeId?: object): boolean {
  return Boolean(
    // GU47 E-E: a targeted outline tests its mask against scene depth so hidden target pixels get no ink.
    outlineTargetsOf(postprocess.outline) !== null ||
    (postprocess.volumetricLight && !postprocess.volumetricLight.depth) ||
    (postprocess.depthOfField && !postprocess.depthOfField.depth) ||
    (postprocess.contactShadow && !postprocess.contactShadow.depth) ||
    (postprocess.ssao && !postprocess.ssao.depth) ||
    (postprocess.ssr && !postprocess.ssr.depth) ||
    // PRD-03 §6.9: on the v2 route the legacy fields are not populated — the
    // depth-needing stages (S1 depth-prep feeding S2 GTAO / S4 god rays /
    // Phase-4 DOF+motion blur+SSR) live on the pipeline bag instead.
    (postprocess.v2 === true && (v2PipelineNeedsDepth(postprocess.pipeline) || v2CustomPassesNeedDepth(postprocess.pipeline, postScopeId)))
  );
}

function v2PipelineNeedsDepth(pipeline: unknown): boolean {
  if (pipeline === null || typeof pipeline !== "object") return false;
  const bag = pipeline as { indirectLight?: unknown; ao?: unknown; godRays?: unknown; dof?: unknown; motionBlur?: unknown; ssr?: unknown; taa?: unknown; antiAliasing?: unknown };
  // S5 TAA reads linear Z for disocclusion and S1-C reads device depth for
  // camera velocity — the depth attachment is required on the forward target.
  return [bag.ao, bag.indirectLight, bag.godRays, bag.dof, bag.motionBlur, bag.ssr, bag.taa].some(Boolean) || bag.antiAliasing === "taa";
}

/** True when this frame reads the view's reactive surface: the TAA resolve, or a custom pass with a `reactive` input. */
export function postReadsReactive(postprocess: RendererPostProcessOptions, postScopeId?: object): boolean {
  return postReadsMotion(postprocess, ["reactive"], postScopeId);
}

/** True when motion blur is all that reads this frame's velocity. */
export function blurAloneReadsVelocity(postprocess: RendererPostProcessOptions, postScopeId?: object): boolean {
  return !postReadsMotion(postprocess, ["reactive", "velocity", "previousDepth"], postScopeId) && !postprocess.temporal?.expectedPreviousDepth;
}

/** The part of one frame's motion that motion blur shows, as its stage scales velocity; undefined when something else reads the velocity too. */
export function motionBlurShutter(postprocess: RendererPostProcessOptions, frameTime: number, postScopeId?: object): number | undefined {
  if (!blurAloneReadsVelocity(postprocess, postScopeId)) return undefined;
  const authored = (postprocess.pipeline as { readonly motionBlur?: { readonly shutter?: number; readonly timeScale?: number } } | undefined)?.motionBlur;
  const legacy = postprocess.motionBlur as { readonly scale?: number } | undefined;
  const shutter = (authored ? (authored.shutter ?? 0.5) * (authored.timeScale ?? 1) : legacy?.scale ?? 1) * ((1 / 60) / Math.max(frameTime, 1e-4));
  return Number.isFinite(shutter) ? Math.abs(shutter) : undefined;
}

function postReadsMotion(postprocess: RendererPostProcessOptions, inputs: readonly string[], postScopeId: object | undefined): boolean {
  if (postprocess.taa) return true;
  const { customPasses } = (postprocess.pipeline ?? {}) as { readonly customPasses?: readonly PostPassDescriptor[] };
  return [...(customPasses ?? []), ...registeredPostPasses()]
    .some((pass) => pass.postScopeMatches?.(postScopeId) !== false && pass.inputs.some((input) => inputs.includes(input)));
}

/**
 * GU47 phase 2: a C-13 custom pass that declares a `depth` input (`effects.toon({ inkSource: "depth" })`,
 * `effects.shaderPass({ inputs: ["color", "depth"] })`) reads the scene depth: the HDR anchors bind the S1 linear depth,
 * the after-tonemap tail linearises `sceneDepth`. Both come from the forward target's depth texture, which only the
 * effects above used to request, so in a scene whose only depth reader was the custom pass the HDR driver skipped every
 * stage (`WEBGL_LDR_POSTPROCESS_DEPTH_REQUIRED`) and the tail bound no depth. Same pass set as the v2 driver reads
 * (`mergedCustomPasses`: the pipeline bag, then the page registry `app.post.addPostPass` fills).
 */
function v2CustomPassesNeedDepth(pipeline: unknown, postScopeId?: object): boolean {
  const bag = pipeline !== null && typeof pipeline === "object" ? (pipeline as { customPasses?: readonly PostPassDescriptor[] }).customPasses : undefined;
  const wantsDepth = (pass: PostPassDescriptor): boolean => pass.postScopeMatches?.(postScopeId) !== false && (pass.inputs.includes("depth") || pass.inputs.includes("normal"));
  return Boolean(bag?.some(wantsDepth)) || registeredPostPasses().some(wantsDepth);
}

export function defaultPostprocessTargetFormat(
  device: RenderDevice,
  postprocess: RendererPostProcessOptions
): Extract<RenderTargetDescriptor["format"], "rgba8" | "rgba16f" | "rgba32f"> {
  if (postprocess.toneMapping === false && !webgpuAutoExposureRequested(device, postprocess) && !webgpuDepthOfFieldRequested(device, postprocess)) return "rgba8";
  return device.info.capabilities?.includes("hdr-render-targets") ? "rgba16f" : "rgba8";
}

/**
 * Keep v2 scene color in a float target until the native linear output conversion.
 */
export function webgpuLinearHdrWithoutTone(device: RenderDevice, postprocess: RendererPostProcessOptions): boolean {
  return device.kind === "webgpu" && postprocess.toneMapping === false && postprocess.v2 === true
    && postprocess.execution !== "cpu-deterministic" && typeof device.presentLdrPostprocess === "function"
    && device.info.capabilities?.includes("hdr-render-targets") === true;
}

export function linearHdrWithoutTone(device: RenderDevice, postprocess: RendererPostProcessOptions): boolean {
  if (device.kind === "webgpu") return webgpuLinearHdrWithoutTone(device, postprocess);
  if (device.kind !== "webgl2" || postprocess.toneMapping !== false
    || (postprocess.pipeline as PostPipelineOptions | undefined)?.toneMapping !== "none"
    || !device.info.capabilities?.includes("hdr-render-targets")
    || postV2SeamDeclineReason(device.kind, postprocess, createRendererPostprocessPasses(postprocess), true) !== null) return false;
  const support = device.getRenderTargetFormatSupport?.(postprocess.targetFormat === "rgba32f" ? "rgba32f" : "rgba16f");
  const samples = postprocess.sampleCount ?? (postprocess.taa && postprocess.temporal ? 1 : 4);
  return support?.renderable === true && support.maxSamples >= samples;
}

/** The forward target format a postprocess frame draws into. */
export function resolvePostprocessTargetFormat(
  device: RenderDevice,
  postprocess: RendererPostProcessOptions
): Extract<RenderTargetDescriptor["format"], "rgba8" | "rgba16f" | "rgba32f"> {
  const format = postprocess.targetFormat ?? defaultPostprocessTargetFormat(device, postprocess);
  return format === "rgba8" && linearHdrWithoutTone(device, postprocess) ? "rgba16f" : format;
}

export function createPostprocessDiagnostics(
  postprocess: RendererPostProcessOptions | undefined,
  ownedTargets: readonly RenderTarget[],
  width: number,
  height: number,
  context: {
    readonly targetFormat?: RendererPostprocessTargetFormat;
    readonly nativeLdrPostprocess?: boolean;
    readonly rendererDepthAvailable?: boolean;
    /** The issuing device's state for this exact frame, not a cumulative stage trace. */
    readonly nativeDepthOfFieldSubmission?: NativeWebGPUDofFrameSubmission & { readonly frame: NativeWebGPUDofFrame };
  } = {}
): (RendererPostprocessDiagnostics & Pick<RenderDeviceDiagnostics, "nativeDepthOfField">) | undefined {
  if (!postprocess) return undefined;
  const passes = createRendererPostprocessPasses(postprocess);
  const targetFormat = context.targetFormat ?? postprocess.targetFormat ?? "rgba8";
  const pipeline = postprocess.v2 && postprocess.pipeline && typeof postprocess.pipeline === "object"
    ? postprocess.pipeline as PostPipelineOptions : undefined;
  const nativeFrame = postprocess.postFrameContext?.nativeDepthOfFieldFrame;
  const token = postprocess.postFrameContext?.diagnosticToken;
  const submission = context.nativeDepthOfFieldSubmission;
  const matchingSubmission = Boolean(nativeFrame && submission?.frame === nativeFrame
    && nativeFrame.scopeId === postprocess.postFrameContext?.scopeId && nativeFrame.viewId === postprocess.postFrameContext?.viewId
    && nativeFrame.frameId === postprocess.postFrameContext?.frameId
    && (!token || (token.scopeId === nativeFrame.scopeId && token.viewId === nativeFrame.viewId && token.frameId === nativeFrame.frameId)));
  const nativeDepthOfField: RenderDeviceDiagnostics["nativeDepthOfField"] =
    nativeFrame && pipeline?.dof !== undefined && pipeline.dof !== false
      ? { requested: true, depthPreparation: matchingSubmission && submission?.depthSubmitted === true ? "submitted" : "not-observed",
        effect: matchingSubmission && submission?.depthSubmitted === true && submission.effectSubmitted === true ? "submitted" : "not-observed", pixelValidation: "not-established" }
      : undefined;
  const plan = createRendererPostprocessPlanDiagnostics(postprocess, {
    sourceTargetFormat: targetFormat,
    targetFormat,
    nativeLdrPostprocess: context.nativeLdrPostprocess,
    rendererDepthAvailable: context.rendererDepthAvailable,
    width,
    height
  });
  return {
    postprocessPasses: passes.length,
    postprocessPassNames: passes.map((pass) => pass.name),
    postprocessTargetFormat: targetFormat,
    postprocessRenderTargets: ownedTargets.length,
    postprocessTextures: ownedTargets.reduce((total, target) => total + (target.colorTextures?.length ?? 1) + (target.depthTexture ? 1 : 0), 0),
    postprocessTargetWidth: width,
    postprocessTargetHeight: height,
    ...(nativeDepthOfField ? { nativeDepthOfField } : {}),
    postprocessPlan: nativeDepthOfField
      ? { ...plan, claimBoundary: "This plan covers the legacy postprocess chain. Native depth of field is reported separately by nativeDepthOfField; submission does not establish GPU validation or rendered pixels." }
      : plan
  };
}

export class RendererPostprocessPipeline {
  // One pipeline is created for each Renderer; this token does not retain it.
  private readonly chainOwner: PostChainOwner = { retired: false };
  private readonly postDescriptorPool = new WebGPUPostDescriptorPool();

  constructor(readonly host: RendererHost) {}

  /** Pre-render twin of the `tryExecutePostGraphV2` decline check (same shared predicate); `null` = the v2 seam runs this chain. */
  v2SeamDeclineFor(postprocess: RendererPostProcessOptions): string | null {
    const format = resolvePostprocessTargetFormat(this.host.device, postprocess);
    return postV2SeamDeclineReason(this.host.device.kind, postprocess, createRendererPostprocessPasses(postprocess), format !== "rgba8");
  }

  /**
   * Intermediate chain target. Flag-off: a fresh device target owned by the
   * frame (`ownedTargets`, disposed by the Renderer). Under `A3D_QR_TIERS`
   * (Q-03-1, #91): acquired from the C-28 pool and tracked in `pooled`, which
   * the caller releases back to the pool when the chain finishes.
   */
  private chainTarget(label: string, ownedTargets: RenderTarget[], pooled: TargetPoolLease[] | null): RenderTarget {
    if (pooled) {
      const lease = guardPostChainLease(acquireTargetPoolLease(postChainPool(this.host.device), {
        width: this.host.width,
        height: this.host.height,
        format: "rgba8",
        samples: 1,
        depth: false
      }));
      pooled.push(lease);
      return lease.target;
    }
    const target = this.host.device.createRenderTarget({
      width: this.host.width,
      height: this.host.height,
      label,
      format: "rgba8",
      depth: false
    });
    ownedTargets.push(target);
    return target;
  }

  /** Removes (and records) the flag-on CPU pixel passes; tone mapping, bloom and FXAA have their own passes. */
  private dropSkippedCpuPasses(passes: readonly RendererPostProcessPassPlan[], cpuDeterministic: boolean, token?: PostDiagnosticToken): readonly RendererPostProcessPassPlan[] {
    return passes.filter((pass) => pass.name === "tone-mapping" || pass.name === "bloom" || pass.name === "fxaa" || !this.postCpuPassSkipped(pass.name, cpuDeterministic, token));
  }

  /** Encode a linear forward target before any display-space native effects. */
  private presentLinearWebgpuCanvas(
    current: RenderTarget,
    postprocess: RendererPostProcessOptions,
    outputTarget: RenderTarget | undefined,
    nativePost: WebgpuNativePostOptions | undefined,
    outputDefaults: Readonly<Record<string, unknown>>
  ): boolean {
    const device = this.host.device;
    // A linear HDR source without a tone operator (webgpuLinearHdrWithoutTone) takes the same encode on an opaque canvas.
    const linearSource = current.colorTexture.format === "rgba8"
      || (isHdrRenderTarget(current) && webgpuLinearHdrWithoutTone(device, postprocess) && device.getPresentationAlphaMode?.() === "opaque");
    if (device.kind !== "webgpu" || outputTarget || !linearSource || current.colorTexture.colorSpace !== "linear" ||
        nativePost?.autoExposure || nativePost?.nativeDepthOfField || nativePost?.nativeSceneDepthOfField) return false;
    if (postprocess.execution === "cpu-deterministic" || !device.presentLdrPostprocess) {
      throw new RenderDeviceError("Linear WebGPU canvas output requires native sRGB encoding", "WEBGPU_OUTPUT_POLICY_UNAVAILABLE");
    }
    if ((outputDefaults.alphaMode !== undefined && outputDefaults.alphaMode !== "opaque") || device.getPresentationAlphaMode?.() !== "opaque") {
      throw new RenderDeviceError("Linear WebGPU canvas output requires an opaque presentation surface", "OUTPUT_ALPHA_MODE_UNAVAILABLE");
    }
    device.presentLdrPostprocess(current, {
      passes: [{ name: "tone-mapping", options: { operator: "linear", exposure: outputDefaults.exposure ?? 1, whitePoint: 1 } }],
      ...nativePost,
      toneMappingDefaults: { ...outputDefaults, alphaMode: "opaque" }
    });
    markWebgpuTemporalPresented(nativePost);
    return true;
  }

  /** Every pass was skipped: present the source, or copy it to an explicit output. */
  private presentUnchanged(current: RenderTarget, outputTarget: RenderTarget | undefined): void {
    if (outputTarget) {
      this.host.device.setRenderTarget(current);
      writePostProcessPixels(this.host.device, current, outputTarget, this.host.device.readPixels(0, 0, current.width, current.height));
    } else {
      this.host.device.presentRenderTarget?.(current);
    }
  }

  /** Retry only unacknowledged releases in the requested ownership scope. */
  private retryChainTargets(scope: "owner" | "retired" | "retired-peers" = "owner", requireIdle = true): void {
    const state = postChainReleases.get(this.host.device);
    if (!state) return;
    const leases = [...state.pending].filter(([, owner]) => scope === "owner"
      ? owner === this.chainOwner
      : owner.retired && (scope === "retired" || owner !== this.chainOwner)).map(([lease]) => lease);
    if (state.releasing && (requireIdle || leases.length > 0)) {
      throw new RenderDeviceError("Postprocess target release is already in progress", "POSTPROCESS_TARGET_RELEASE_BUSY");
    }
    if (leases.length === 0) return;
    const existing = new Set(state.pending.keys());
    const errors: unknown[] = [];
    state.releasing = true;
    try {
      for (const lease of leases) {
        try {
          lease.release();
          state.released.add(lease);
          state.pending.delete(lease);
        } catch (error) {
          errors.push(error);
        }
      }
    } finally {
      state.releasing = false;
    }
    if ([...state.pending.keys()].some(lease => !existing.has(lease))) {
      errors.push(new RenderDeviceError("Postprocess target release was deferred by reentrant cleanup", "POSTPROCESS_TARGET_RELEASE_DEFERRED"));
    }
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) throw new AggregateError(errors, "Postprocess target release failed", { cause: errors[0] });
  }

  /** Mark the pipeline retired before renderer teardown invokes callbacks. */
  retireChainOwner(): void {
    this.chainOwner.retired = true;
  }

  /** Retire and drain this renderer's completed, failed chain releases. */
  drainRetainedChainTargets(): void {
    this.retireChainOwner();
    this.retryChainTargets("owner", false);
  }

  /** At last-device-owner teardown, drain retired owners without touching live peers. */
  drainRetiredChainTargets(includeCurrent: boolean): void {
    this.retryChainTargets(includeCurrent ? "retired" : "retired-peers", false);
  }

  private releaseChainTargets(pooled: TargetPoolLease[] | null, executionFailure?: { readonly error: unknown }): void {
    if (!pooled?.length) return;
    const state = postChainReleaseState(this.host.device);
    // Transfer ownership before invoking any provider callbacks. Failed leases
    // remain reachable on the device; completed siblings must never run twice.
    for (const lease of pooled.splice(0)) {
      if (!state.released.has(lease) && !state.pending.has(lease)) state.pending.set(lease, this.chainOwner);
    }
    try {
      this.retryChainTargets();
    } catch (error) {
      if (executionFailure) {
        throw new AggregateError([executionFailure.error, error], "Postprocess execution and target release failed", { cause: executionFailure.error });
      }
      throw error;
    }
  }

  /**
   * PRD-03 C-13 / Phase 2: flag-on (`v2` + pipeline bag) on a WebGL2 device
   * routes the present through `executePostGraphWebGL2` — the device
   * internals carve (CONTRACTS §3.1) — instead of the per-pass loop. Returns
   * true when the v2 seam executed.
   */
  private tryExecutePostGraphV2(
    postprocess: RendererPostProcessOptions,
    current: RenderTarget,
    passes: readonly RendererPostProcessPassPlan[],
    outputTarget?: RenderTarget,
    v2Modules?: typeof import("../post/v2Entry")
  ): boolean {
    // Declines are reported through the §6.9 skip registry so
    // `diagnostics().output.postSkipped` names the frames that took the explicit
    // legacy chain (compat.post "3.0", `-post`, WebGPU, cpu-deterministic).
    const token = postprocess.postFrameContext?.diagnosticToken;
    const declined = postV2SeamDeclineReason(this.host.device.kind, postprocess, passes, isHdrRenderTarget(current));
    if (declined !== null) {
      if (this.host.device.kind !== "webgpu" && (postprocess.pipeline as PostPipelineOptions | undefined)?.toneMapping === "custom") {
        throw new RenderDeviceError("Custom tone curves require native output", "POSTPROCESS_OUTPUT_POLICY_UNAVAILABLE", { reason: declined });
      }
      if (postprocessPreservesAlpha(postprocess)) {
        throw new RenderDeviceError("POSTPROCESS_OUTPUT_POLICY_UNAVAILABLE: the requested alpha policy cannot use the legacy postprocess fallback", "POSTPROCESS_OUTPUT_POLICY_UNAVAILABLE", { reason: declined });
      }
      // On WebGPU the "legacy" chain is the backend's native WGSL post route (tone, bloom, grade, GTAO, SSR and the v2
      // stages all run on the GPU there), not a fallback: only a real decline is a skipped reason.
      const nativeWebgpuRoute = declined === "backend" && this.host.device.kind === "webgpu";
      if (!nativeWebgpuRoute && qrCoreOutputOn(rendererQrFlags(this.host.device))) recordPostSkipped(`POSTPROCESS_LEGACY_ROUTE:${declined}`, token);
      setPostGraphV2Outcome(`legacy-chain:${declined}`, token);
      return false;
    }
    const pipeline = postprocess.pipeline as PostPipelineOptions;
    warmPostV2Modules();
    v2Modules = v2Modules ?? postV2Modules;
    const host = webgl2DeviceHost(this.host.device);
    if (!v2Modules && host && postprocessPreservesAlpha(postprocess)) {
      // 5.7.1: an alpha-preserving request can only present through the v2 OutputPass route, which needs the lazily imported
      // module bag (target leases, the FXAA/S12 tail). A sync frame that runs before the import resolves used to fall
      // through to the fused present and throw POSTPROCESS_OUTPUT_POLICY_UNAVAILABLE, failing the mount whenever the
      // first frame won the race (load-timing dependent). That frame now presents transparent and the next frame after
      // the import takes the OutputPass route. Opaque output never reaches this branch.
      this.host.device.setRenderTarget(outputTarget ?? null);
      this.host.device.clear(TRANSPARENT_PREMULTIPLIED);
      recordPostSkipped("POSTPROCESS_ALPHA_OUTPUT_DEFERRED:v2-modules-loading", token);
      setPostGraphV2Outcome("v2-modules-loading", token);
      return true;
    }
    // Without the deferred module bag the seam runs the fused present only:
    // no v2 stage (and no C-13 custom pass) executes this frame.
    const outcome = v2Modules ? "v2" : "v2-modules-loading";
    // The temporal surfaces of this route belong to the v2 stages: upscaling TAA keeps output-sized history that the
    // fused present cannot bind. A frame that beats the import skips its temporal passes instead of failing.
    const temporalBound = (pass: { readonly name: string; readonly options: unknown }): boolean =>
      (pass.name === "taa" || pass.name === "motion-blur") && Boolean((pass.options as { readonly temporal?: unknown } | undefined)?.temporal);
    const descriptors = (v2Modules ? passes : passes.filter((pass) => !temporalBound(pass))).map((pass) => ({
      name: pass.name,
      options: pass.options as Readonly<Record<string, unknown>>
    })) as readonly LdrPostprocessPassDescriptor[];
    // Phase 4: the Renderer stamps the flag-on TemporalHistory bindings onto
    // `taa.temporal` / `motionBlur.temporal` — lift them for the v2 stages.
    const temporal =
      (postprocess.taa as { temporal?: TemporalGpuBindings } | undefined)?.temporal ??
      (postprocess.motionBlur as { temporal?: TemporalGpuBindings } | undefined)?.temporal;
    const deferHistory = this.host.deferViewPostHistory;
    if (!webgl2Identity) throw new RenderDeviceError("PostGraph v2 requires a WebGL2 device host.", "POST_GRAPH_V2_UNSUPPORTED");
    const dofLensDepth = v2Modules && pipeline.dof ? this.webgl2DofLensDepth(postprocess, current) : null;
    webgl2Identity.executePostGraphWebGL2(host, current, {
      ...(dofLensDepth ? { dofLensDepth } : {}),
      pipeline,
      passes: descriptors,
      ...(v2Modules ? { v2: v2Modules } : {}),
      ...(postprocess.cameraFrame ? { cameraFrame: postprocess.cameraFrame } : {}),
      ...(postprocess.postFrameContext ? { frameContext: postprocess.postFrameContext } : {}),
      ...(temporal ? { temporal } : {}),
      ...(deferHistory ? { deferHistory } : {}),
      ...(outputTarget ? { outputTarget } : {}),
      ...(postprocess.depthRange ? { depthRange: postprocess.depthRange } : {})
    });
    setPostGraphV2Outcome(outcome, token);
    if (v2Modules && postprocess.temporal && postprocess.motionBlur) {
      const context = postprocess.postFrameContext;
      markPostV2Presented(context?.scopeId, context?.viewId, context?.frameId);
    }
    return true;
  }

  /** Row 22 (WebGL2 v2 S6): the lens depth with the frame's dominant transparent surfaces, or null without any. */
  private webgl2DofLensDepth(postprocess: RendererPostProcessOptions, current: RenderTarget): RenderTarget | null {
    const frame = postprocess.postFrameContext;
    const camera = postprocess.cameraFrame;
    if (!frame || !camera?.viewProjectionMatrix || !current.depthTexture) return null;
    // The copy reads the resolved depth texture of a multisampled forward target.
    webgl2DeviceHost(this.host.device)?.resolveMultisampleTarget(current as Parameters<WebGL2DeviceHost["resolveMultisampleTarget"]>[0]);
    return dofTransparentDepthFor(this.host.device).build({
      forward: current, items: frame.items, viewProjectionMatrix: camera.viewProjectionMatrix, cameraPosition: camera.position,
      timeSeconds: frame.timeSeconds, depthConvention: camera.depth, depthViewMatrix: camera.viewMatrix,
      depthRange: { near: camera.near, far: camera.far }
    });
  }

  executePostprocess(postprocess: RendererPostProcessOptions, ownedTargets: RenderTarget[], outputTarget?: RenderTarget): void {
    // GU47 E-E: an outline with `targets` inks only those nodes' silhouettes, so the chain runs without the
    // full-frame luma outline and the target ink blends onto the chain's output afterwards. No `targets`: unchanged.
    const outlineTargets = outlineTargetsOf(postprocess.outline);
    assertPostprocessAlphaBackend(this.host.device, postprocess, outlineTargets);
    this.retryChainTargets();
    const pooled = qrTiersOn(this.host.device) ? [] as TargetPoolLease[] : null;
    let failure: { readonly error: unknown } | undefined;
    try {
      this.executePostprocessChain(outlineTargets ? withoutOutline(postprocess) : postprocess, ownedTargets, outputTarget, pooled);
      if (outlineTargets) this.executeOutlineTargets(postprocess, outlineTargets, ownedTargets[0], outputTarget);
    } catch (error) {
      failure = { error };
      throw error;
    } finally {
      this.releaseChainTargets(pooled, failure);
    }
  }

  /**
   * GU47 E-E: the targeted outline pass (`OutlineTargets.ts`): a mask of only the target items, then a ring of the
   * outline colour `width` px wide around the mask's visible silhouette, blended onto the final output.
   */
  private executeOutlineTargets(
    postprocess: RendererPostProcessOptions,
    targets: readonly string[],
    forwardTarget: RenderTarget | undefined,
    outputTarget: RenderTarget | undefined
  ): void {
    const device = this.host.device;
    // WebGPU draws the same mask and ring through the OutlineTargets.ts WGSL twin (checked submission when the device
    // offers it), with single-sample or 4x scene depth, so targeted outlines run on both backends.
    const frame = postprocess.postFrameContext;
    const viewProjection = postprocess.cameraFrame?.viewProjectionMatrix;
    if (!frame || !viewProjection) {
      recordPostSkipped("OUTLINE_TARGETS_FRAME_CONTEXT_MISSING", postprocess.postFrameContext?.diagnosticToken);
      return;
    }
    // A WebGPU 4x forward target has no resolved depth texture; the ink reads its multisampled attachment instead.
    const multisampledDepth = device.kind === "webgpu" && (forwardTarget?.sampleCount ?? 1) === 4 ? forwardTarget?.multisampledDepthTexture ?? null : null;
    const sceneDepth = frame.sceneDepth.available ? frame.sceneDepth.texture : multisampledDepth;
    // The forward target may be multisampled; its depth texture holds resolved depth only after the blit.
    if (sceneDepth && forwardTarget) webgl2DeviceHost(device)?.resolveMultisampleTarget(forwardTarget as Parameters<WebGL2DeviceHost["resolveMultisampleTarget"]>[0]);
    const outline = (typeof postprocess.outline === "object" ? postprocess.outline : {}) as OutlineTargetOptions;
    outlineTargetPassFor(device).execute({
      ...outline,
      items: frame.items,
      timeSeconds: frame.timeSeconds,
      targets,
      viewProjectionMatrix: viewProjection,
      cameraPosition: postprocess.cameraFrame?.position,
      depthConvention: postprocess.cameraFrame?.depth,
      depthViewMatrix: postprocess.cameraFrame?.viewMatrix,
      depthRange: postprocess.cameraFrame ? { near: postprocess.cameraFrame.near, far: postprocess.cameraFrame.far } : undefined,
      width: this.host.width,
      height: this.host.height,
      ...(outline.width !== undefined ? { radius: outline.width } : {}),
      sceneDepth,
      ...(sceneDepth && sceneDepth === multisampledDepth ? { sceneDepthMultisampled: true } : {}),
      output: outputTarget ?? null
    });
  }

  private executePostprocessChain(postprocess: RendererPostProcessOptions, ownedTargets: RenderTarget[], outputTarget: RenderTarget | undefined, pooled: TargetPoolLease[] | null): void {
    const forwardTarget = ownedTargets[0];
    let current = forwardTarget;
    if (!current) {
      throw new RenderDeviceError("Renderer postprocess missing forward render target", "POSTPROCESS_TARGET_MISSING");
    }
    postprocess = resolveOutputPasses(postprocess);
    const nativePost = withDofLensDepth(this.host.device, postprocess, withWebgpuDepthStages(this.host.device, postprocess, webgpuNativePostOptions(this.host.device, postprocess, current)), current);
    if (webgpuOutputPolicyRequested(this.host.device, postprocess) && postprocess.execution === "cpu-deterministic") {
      throw new RenderDeviceError("WebGPU output policy requires native postprocess presentation", "WEBGPU_OUTPUT_POLICY_UNAVAILABLE");
    }
    const outputDefaults = webgpuOutputDefaults(this.host.device, postprocess, outputTarget);
    let passes = withWebgpuExposureOutputPass(guardRendererPostprocessPlan(this.host.device, postprocess, current, withWebgpuSsrFrame(this.host.device, postprocess, current, withWebgpuCallerDepth(this.host.device, postprocess, current, postprocessPassesForRoute(postprocess, nativePost, this.host.device)))), postprocess, nativePost, this.host.device.kind === "webgpu" ? current : undefined);
    if (passes.length === 0) {
      // §6.9: a pipeline-only frame (e.g. vignette + toneMapping:"none")
      // emits no plan passes — the v2 route still applies its stages.
      if (postprocess.v2 === true && this.tryExecutePostGraphV2(postprocess, current, passes, outputTarget)) return;
      if (this.presentLinearWebgpuCanvas(current, postprocess, outputTarget, nativePost, outputDefaults)) return;
      const outputPolicy = webgpuOutputPolicyRequested(this.host.device, postprocess);
      if ((nativePost?.nativeEffects?.length || nativePost?.autoExposure || nativePost?.nativeDepthOfField || nativePost?.nativeSceneDepthOfField || nativePost?.nativeAmbientOcclusion || nativePost?.nativeIndirectLight || nativePost?.nativeGodRays || nativePost?.nativeMotionBlur || nativePost?.nativeTaa || nativePost?.nativeSmaa || nativePost?.nativeDofDisplay || nativePost?.nativeHdrGrade || nativePost?.nativeLut || nativePost?.customPasses?.length || outputPolicy) && postprocess.execution !== "cpu-deterministic" && this.host.device.presentLdrPostprocess) {
        this.host.device.presentLdrPostprocess(current, { passes: webgpuNativeOnlyPasses(current, postprocess), ...nativePost, ...(outputTarget ? { outputTarget } : {}), toneMappingDefaults: outputDefaults });
        markWebgpuTemporalPresented(nativePost);
        return;
      }
      if (outputPolicy) throw new RenderDeviceError("WebGPU output policy requires native postprocess presentation", "WEBGPU_OUTPUT_POLICY_UNAVAILABLE");
      if (outputTarget) {
        this.host.device.setRenderTarget(current);
        writePostProcessPixels(this.host.device, current, outputTarget, this.host.device.readPixels(0, 0, current.width, current.height));
      } else {
        this.host.device.presentRenderTarget?.(current);
      }
      return;
    }
    if (this.tryExecutePostGraphV2(postprocess, current, passes, outputTarget)) return;
    if (this.executeFusedLdrPostprocess(current, passes, outputTarget, postprocess.execution === "cpu-deterministic", postprocess.depthRange, nativePost, outputDefaults)) return;
    if (nativePost?.nativeTaa) throw new RenderDeviceError("TAA requires a compatible native postprocess chain", "WEBGPU_TAA_NATIVE_REQUIRED");
    if (nativePost?.nativeDepthOfField) throw new RenderDeviceError("Depth of field requires a compatible native postprocess chain", "WEBGPU_DOF_NATIVE_REQUIRED");
    // Every renderer pass has a native WGSL stage (row 20) and caller depth arrays are uploaded (withWebgpuCallerDepth),
    // so a native WebGPU frame always fuses above. This guard only fires on a device without native presentation.
    if (nativePost?.nativeSceneDepthOfField || nativePost?.nativeIndirectLight || nativePost?.nativeAmbientOcclusion) {
      throw new RenderDeviceError("WebGPU ambient occlusion, SSGI and depth of field require the native chain", "WEBGPU_NATIVE_CHAIN_REQUIRED",
        { passes: passes.map(pass => pass.name).join(",") });
    }
    if (nativePost?.autoExposure) throw new RenderDeviceError("WebGPU auto exposure requires a compatible native postprocess chain", "WEBGPU_AUTO_EXPOSURE_NATIVE_REQUIRED");
    if (nativePost?.nativeEffects?.length) throw new RenderDeviceError("Native WebGPU effects require a compatible postprocess chain", "WEBGPU_NATIVE_EFFECTS_UNAVAILABLE");
    if (webgpuOutputPolicyRequested(this.host.device, postprocess)) throw new RenderDeviceError("WebGPU output policy requires a compatible native postprocess chain", "WEBGPU_OUTPUT_POLICY_UNAVAILABLE");
    // §6.9/T0-17: flag-on CPU pixel passes are recorded and skipped before the
    // per-pass loop, so a skipped pass costs no readback (the previous
    // record-and-skip still read the frame back to copy it through).
    passes = this.dropSkippedCpuPasses(passes, postprocess.execution === "cpu-deterministic", postprocess.postFrameContext?.diagnosticToken);
    if (passes.length === 0) {
      this.presentUnchanged(current, outputTarget);
      return;
    }
    passes = cpuLinearGradePasses(passes);
    for (let index = 0; index < passes.length; index += 1) {
      const pass = passes[index]!;
      const nextPass = passes[index + 1];
      if (pass.name === "bloom" && isHdrRenderTarget(current)) {
        if (nextPass?.name !== "tone-mapping") {
          throw new RenderDeviceError("Renderer HDR bloom requires tone mapping immediately after the float bloom pass.", "HDR_BLOOM_TONEMAPPING_REQUIRED", {
            source: current.label
          });
        }
        const isCombinedLast = index + 1 === passes.length - 1;
        const target = isCombinedLast ? outputTarget : this.chainTarget("renderer-postprocess-tone-mapping", ownedTargets, pooled);
        if (target && isCombinedLast) ownedTargets.push(target);
        this.host.device.setRenderTarget(current);
        const bloomed = bloomFloatPixels(
          this.host.device.readFloatPixels(0, 0, current.width, current.height),
          current.width,
          current.height,
          pass.options as BloomOptions
        );
        const mapped = toneMapFloatPixels(
          bloomed.pixels,
          current.width,
          current.height,
          {
            outputColorSpace: "srgb",
            ...(nextPass.options as ToneMappingOptions)
          }
        );
        writePostProcessPixels(this.host.device, current, target, mapped.pixels);
        if (target) current = target;
        index += 1;
        continue;
      }
      const isLast = index === passes.length - 1;
      const target = isLast ? outputTarget : this.chainTarget(`renderer-postprocess-${pass.name}`, ownedTargets, pooled);
      if (target && isLast) ownedTargets.push(target);
      if (pass.name === "tone-mapping") {
        new ToneMappingPass({
          source: current,
          target,
          outputColorSpace: "srgb",
          ...(pass.options as ToneMappingOptions)
        }).execute({ device: this.host.device, width: this.host.width, height: this.host.height });
      } else if (pass.name === "bloom") {
        new BloomPass({
          source: current,
          target,
          ...(pass.options as BloomOptions)
        }).execute({ device: this.host.device, width: this.host.width, height: this.host.height });
      } else if (pass.name === "fxaa") {
        new FXAAPass({
          source: current,
          target,
          ...(pass.options as FXAAOptions)
        }).execute({ device: this.host.device, width: this.host.width, height: this.host.height });
      } else if (pass.name === "smaa") {
        this.host.device.setRenderTarget(current);
        const smoothed = smaaPixels(this.host.device.readPixels(0, 0, current.width, current.height), current.width, current.height, pass.options as SmaaOptions);
        writePostProcessPixels(this.host.device, current, target, smoothed.pixels);
      } else {
        this.executePixelPostprocessPass(pass, current, target, forwardTarget, postprocess.execution === "cpu-deterministic", postprocess.postFrameContext?.diagnosticToken);
      }
      if (target) current = target;
    }
  }

  /**
   * The fused native chain could not take this frame (it carries a per-pass stage), so run SSGI on the WebGPU
   * device in place on the forward target before those passes. Only a target the device cannot copy into records
   * `WEBGPU_SSGI_NATIVE_CHAIN_UNAVAILABLE`.
   */
  private applyUnfusedScreenLight(current: RenderTarget, request: { readonly options: unknown; readonly camera: unknown }, kind: "ssgi",
    token: Parameters<typeof recordPostSkipped>[1]): void {
    const device = this.host.device as RenderDevice & { applyWebGPUScreenLightInPlace?: (target: RenderTarget, request: never, kind: "ssgi", token?: unknown) => boolean };
    const applied = device.kind === "webgpu" && typeof device.applyWebGPUScreenLightInPlace === "function"
      && device.applyWebGPUScreenLightInPlace(current, request as never, kind, token);
    if (!applied) recordPostSkipped("WEBGPU_SSGI_NATIVE_CHAIN_UNAVAILABLE", token);
  }

  private executeFusedLdrPostprocess(
    current: RenderTarget,
    passes: readonly RendererPostProcessPassPlan[],
    outputTarget?: RenderTarget,
    forceCpuDeterministic = false,
    depthRange?: RendererPostProcessOptions["depthRange"],
    nativePost?: WebgpuNativePostOptions,
    outputDefaults: Readonly<Record<string, unknown>> = { outputColorSpace: "srgb" }
  ): boolean {
    const nativeHdrBloom = isHdrRenderTarget(current) && passes[0]?.name === "bloom" && passes[1]?.name === "tone-mapping";
    if (nativeHdrBloom && (forceCpuDeterministic || !this.host.device.presentLdrPostprocess)) return false;
    if (!canFuseLdrPostprocess(current, passes, this.host.device.kind, forceCpuDeterministic)) return false;
    if (!forceCpuDeterministic && !this.host.device.presentLdrPostprocess && passes.some((pass) => pass.name === "depth-of-field" || pass.name === "motion-blur" || pass.name === "ssao" || pass.name === "ssr" || pass.name === "taa")) return false;
    // A caller that supplies its own `depth` array for depth-of-field/SSAO/SSR gets a plain
    // depth renderbuffer, because `postprocessRequiresDepthTexture` only requests a
    // sampleable depth texture when the renderer has to generate the depth itself. The
    // backend's fused path samples `depthTextureHandle` regardless and used to throw
    // `WEBGL_LDR_POSTPROCESS_DEPTH_REQUIRED`, failing the whole render rather than falling
    // back. Declining fusion here routes those passes through the per-pass CPU path, which
    // consumes the caller's depth directly and is the behaviour the options already imply.
    if (!forceCpuDeterministic && !webgpuPassDepthSource(this.host.device, current) && passes.some((pass) => !passHasDepthSource(pass) && (pass.name === "depth-of-field" || pass.name === "ssao" || pass.name === "contact-shadow" || (pass.name === "ssr" && !(this.host.device.kind === "webgpu" && webgpuSsrDepthSource(current)))))) return false;
    if (!forceCpuDeterministic && this.host.device.presentLdrPostprocess) {
      const packedRange = this.postDescriptorPool.packDepthRange(depthRange);
      this.host.device.presentLdrPostprocess(current, {
        passes: this.postDescriptorPool.packDescriptors(passes),
        ...(outputTarget ? { outputTarget } : {}),
        ...nativePost,
        toneMappingDefaults: outputDefaults,
        // CCR-03-1: real camera range for depth-gated native passes.
        ...(packedRange ? { depthRange: packedRange } : {})
      });
      markWebgpuTemporalPresented(nativePost);
      return true;
    }
    this.host.device.setRenderTarget(current);
    const pixels = fusedLdrPostprocessPixels(
      this.host.device.readPixels(0, 0, current.width, current.height),
      current.width,
      current.height,
      passes as readonly FusedLdrPostProcessPass[],
      {
        mutateInput: true,
        scratch: this.host.fusedLdrPostprocessScratch,
        toneMappingDefaults: { outputColorSpace: "srgb" }
      }
    );
    writePostProcessPixels(this.host.device, current, outputTarget, pixels);
    return true;
  }

  async executePostprocessAsync(postprocess: RendererPostProcessOptions, ownedTargets: RenderTarget[], outputTarget?: RenderTarget): Promise<void> {
    // GU47 E-E: same targeted-outline split as `executePostprocess`.
    const outlineTargets = outlineTargetsOf(postprocess.outline);
    assertPostprocessAlphaBackend(this.host.device, postprocess, outlineTargets);
    this.retryChainTargets();
    const pooled = qrTiersOn(this.host.device) ? [] as TargetPoolLease[] : null;
    let failure: { readonly error: unknown } | undefined;
    try {
      await this.executePostprocessChainAsync(outlineTargets ? withoutOutline(postprocess) : postprocess, ownedTargets, outputTarget, pooled);
      if (outlineTargets && !this.host.device.disposed) this.executeOutlineTargets(postprocess, outlineTargets, ownedTargets[0], outputTarget);
    } catch (error) {
      failure = { error };
      throw error;
    } finally {
      this.releaseChainTargets(pooled, failure);
    }
  }

  private async executePostprocessChainAsync(postprocess: RendererPostProcessOptions, ownedTargets: RenderTarget[], outputTarget: RenderTarget | undefined, pooled: TargetPoolLease[] | null): Promise<void> {
    const forwardTarget = ownedTargets[0];
    let current = forwardTarget;
    if (!current) {
      throw new RenderDeviceError("Renderer postprocess missing forward render target", "POSTPROCESS_TARGET_MISSING");
    }
    postprocess = resolveOutputPasses(postprocess);
    const nativePost = withDofLensDepth(this.host.device, postprocess, withWebgpuDepthStages(this.host.device, postprocess, webgpuNativePostOptions(this.host.device, postprocess, current)), current);
    if (webgpuOutputPolicyRequested(this.host.device, postprocess) && postprocess.execution === "cpu-deterministic") {
      throw new RenderDeviceError("WebGPU output policy requires native postprocess presentation", "WEBGPU_OUTPUT_POLICY_UNAVAILABLE");
    }
    const outputDefaults = webgpuOutputDefaults(this.host.device, postprocess, outputTarget);
    let passes = withWebgpuExposureOutputPass(guardRendererPostprocessPlan(this.host.device, postprocess, current, withWebgpuSsrFrame(this.host.device, postprocess, current, withWebgpuCallerDepth(this.host.device, postprocess, current, postprocessPassesForRoute(postprocess, nativePost, this.host.device)))), postprocess, nativePost, this.host.device.kind === "webgpu" ? current : undefined);
    if (passes.length === 0) {
      const v2ModulesEmpty = postprocess.v2 === true && this.host.device.kind === "webgl2"
        ? await import("../post/v2Entry")
        : undefined;
      if (this.host.device.disposed || (current as { disposed?: boolean }).disposed) return;
      if (postprocess.v2 === true && this.tryExecutePostGraphV2(postprocess, current, passes, outputTarget, v2ModulesEmpty)) return;
      if (this.presentLinearWebgpuCanvas(current, postprocess, outputTarget, nativePost, outputDefaults)) return;
      const outputPolicy = webgpuOutputPolicyRequested(this.host.device, postprocess);
      if ((nativePost?.nativeEffects?.length || nativePost?.autoExposure || nativePost?.nativeDepthOfField || nativePost?.nativeSceneDepthOfField || nativePost?.nativeAmbientOcclusion || nativePost?.nativeIndirectLight || nativePost?.nativeGodRays || nativePost?.nativeMotionBlur || nativePost?.nativeTaa || nativePost?.nativeSmaa || nativePost?.nativeDofDisplay || nativePost?.nativeHdrGrade || nativePost?.nativeLut || nativePost?.customPasses?.length || outputPolicy) && postprocess.execution !== "cpu-deterministic" && this.host.device.presentLdrPostprocess) {
        this.host.device.presentLdrPostprocess(current, { passes: webgpuNativeOnlyPasses(current, postprocess), ...nativePost, ...(outputTarget ? { outputTarget } : {}), toneMappingDefaults: outputDefaults });
        markWebgpuTemporalPresented(nativePost);
        return;
      }
      if (outputPolicy) throw new RenderDeviceError("WebGPU output policy requires native postprocess presentation", "WEBGPU_OUTPUT_POLICY_UNAVAILABLE");
      if (outputTarget) {
        this.host.device.setRenderTarget(current);
        writePostProcessPixels(this.host.device, current, outputTarget, await this.readRenderTargetPixelsAsync(current));
      } else {
        this.host.device.presentRenderTarget?.(current);
      }
      return;
    }
    // C-13 v2 seam: the ONLY import() of `post/` GPU modules in the
    // renderer — the deferred chunk the bundle gate measures. The sync
    // `executePostprocess` path runs the same carve without the bag (the
    // transitional fused mapping needs none of it).
    const v2Modules = postprocess.v2 === true && this.host.device.kind === "webgl2"
      ? await import("../post/v2Entry")
      : undefined;
    if (this.host.device.disposed || (current as { disposed?: boolean }).disposed) return;
    if (this.tryExecutePostGraphV2(postprocess, current, passes, outputTarget, v2Modules)) return;
    if (await this.executeFusedLdrPostprocessAsync(current, passes, outputTarget, postprocess.execution === "cpu-deterministic", postprocess.depthRange, nativePost, outputDefaults)) return;
    if (nativePost?.nativeTaa) throw new RenderDeviceError("TAA requires a compatible native postprocess chain", "WEBGPU_TAA_NATIVE_REQUIRED");
    if (nativePost?.nativeDepthOfField) throw new RenderDeviceError("Depth of field requires a compatible native postprocess chain", "WEBGPU_DOF_NATIVE_REQUIRED");
    // Every renderer pass has a native WGSL stage (row 20) and caller depth arrays are uploaded (withWebgpuCallerDepth),
    // so a native WebGPU frame always fuses above. This guard only fires on a device without native presentation.
    if (nativePost?.nativeSceneDepthOfField || nativePost?.nativeIndirectLight || nativePost?.nativeAmbientOcclusion) {
      throw new RenderDeviceError("WebGPU ambient occlusion, SSGI and depth of field require the native chain", "WEBGPU_NATIVE_CHAIN_REQUIRED",
        { passes: passes.map(pass => pass.name).join(",") });
    }
    if (nativePost?.autoExposure) throw new RenderDeviceError("WebGPU auto exposure requires a compatible native postprocess chain", "WEBGPU_AUTO_EXPOSURE_NATIVE_REQUIRED");
    if (nativePost?.nativeEffects?.length) throw new RenderDeviceError("Native WebGPU effects require a compatible postprocess chain", "WEBGPU_NATIVE_EFFECTS_UNAVAILABLE");
    if (webgpuOutputPolicyRequested(this.host.device, postprocess)) throw new RenderDeviceError("WebGPU output policy requires a compatible native postprocess chain", "WEBGPU_OUTPUT_POLICY_UNAVAILABLE");
    // §6.9/T0-17: flag-on CPU pixel passes are recorded and skipped before the
    // per-pass loop, so a skipped pass costs no readback (the previous
    // record-and-skip still read the frame back to copy it through).
    passes = this.dropSkippedCpuPasses(passes, postprocess.execution === "cpu-deterministic", postprocess.postFrameContext?.diagnosticToken);
    if (passes.length === 0) {
      this.presentUnchanged(current, outputTarget);
      return;
    }
    passes = cpuLinearGradePasses(passes);
    for (let index = 0; index < passes.length; index += 1) {
      const pass = passes[index]!;
      const nextPass = passes[index + 1];
      if (pass.name === "bloom" && isHdrRenderTarget(current)) {
        if (nextPass?.name !== "tone-mapping") {
          throw new RenderDeviceError("Renderer HDR bloom requires tone mapping immediately after the float bloom pass.", "HDR_BLOOM_TONEMAPPING_REQUIRED", {
            source: current.label
          });
        }
        const isCombinedLast = index + 1 === passes.length - 1;
        const target = isCombinedLast ? outputTarget : this.chainTarget("renderer-postprocess-tone-mapping", ownedTargets, pooled);
        if (target && isCombinedLast) ownedTargets.push(target);
        const bloomed = bloomFloatPixels(
          await this.readRenderTargetFloatPixelsAsync(current),
          current.width,
          current.height,
          pass.options as BloomOptions
        );
        const mapped = toneMapFloatPixels(
          bloomed.pixels,
          current.width,
          current.height,
          {
            outputColorSpace: "srgb",
            ...(nextPass.options as ToneMappingOptions)
          }
        );
        writePostProcessPixels(this.host.device, current, target, mapped.pixels);
        if (target) current = target;
        index += 1;
        continue;
      }
      const isLast = index === passes.length - 1;
      const target = isLast ? outputTarget : this.chainTarget(`renderer-postprocess-${pass.name}`, ownedTargets, pooled);
      if (target && isLast) ownedTargets.push(target);
      if (pass.name === "tone-mapping") {
        const mapped = isHdrRenderTarget(current)
          ? toneMapFloatPixels(await this.readRenderTargetFloatPixelsAsync(current), current.width, current.height, {
              outputColorSpace: "srgb",
              ...(pass.options as ToneMappingOptions)
            })
          : toneMapPixels(await this.readRenderTargetPixelsAsync(current), current.width, current.height, {
              outputColorSpace: "srgb",
              ...(pass.options as ToneMappingOptions)
            });
        writePostProcessPixels(this.host.device, current, target, mapped.pixels);
      } else if (pass.name === "bloom") {
        const bloomed = bloomPixels(await this.readRenderTargetPixelsAsync(current), current.width, current.height, pass.options as BloomOptions);
        writePostProcessPixels(this.host.device, current, target, bloomed.pixels);
      } else if (pass.name === "fxaa") {
        const smoothed = fxaaPixels(await this.readRenderTargetPixelsAsync(current), current.width, current.height, pass.options as FXAAOptions);
        writePostProcessPixels(this.host.device, current, target, smoothed.pixels);
      } else if (pass.name === "smaa") {
        const smoothed = smaaPixels(await this.readRenderTargetPixelsAsync(current), current.width, current.height, pass.options as SmaaOptions);
        writePostProcessPixels(this.host.device, current, target, smoothed.pixels);
      } else {
        await this.executePixelPostprocessPassAsync(pass, current, target, forwardTarget, postprocess.execution === "cpu-deterministic", postprocess.postFrameContext?.diagnosticToken);
      }
      if (target) current = target;
    }
  }

  private async executeFusedLdrPostprocessAsync(
    current: RenderTarget,
    passes: readonly RendererPostProcessPassPlan[],
    outputTarget?: RenderTarget,
    forceCpuDeterministic = false,
    depthRange?: RendererPostProcessOptions["depthRange"],
    nativePost?: WebgpuNativePostOptions,
    outputDefaults: Readonly<Record<string, unknown>> = { outputColorSpace: "srgb" }
  ): Promise<boolean> {
    const nativeHdrBloom = isHdrRenderTarget(current) && passes[0]?.name === "bloom" && passes[1]?.name === "tone-mapping";
    if (nativeHdrBloom && (forceCpuDeterministic || !this.host.device.presentLdrPostprocess)) return false;
    if (!canFuseLdrPostprocess(current, passes, this.host.device.kind, forceCpuDeterministic)) return false;
    if (!forceCpuDeterministic && !this.host.device.presentLdrPostprocess && passes.some((pass) => pass.name === "depth-of-field" || pass.name === "motion-blur" || pass.name === "ssao" || pass.name === "ssr" || pass.name === "taa")) return false;
    // A caller that supplies its own `depth` array for depth-of-field/SSAO/SSR gets a plain
    // depth renderbuffer, because `postprocessRequiresDepthTexture` only requests a
    // sampleable depth texture when the renderer has to generate the depth itself. The
    // backend's fused path samples `depthTextureHandle` regardless and used to throw
    // `WEBGL_LDR_POSTPROCESS_DEPTH_REQUIRED`, failing the whole render rather than falling
    // back. Declining fusion here routes those passes through the per-pass CPU path, which
    // consumes the caller's depth directly and is the behaviour the options already imply.
    if (!forceCpuDeterministic && !webgpuPassDepthSource(this.host.device, current) && passes.some((pass) => !passHasDepthSource(pass) && (pass.name === "depth-of-field" || pass.name === "ssao" || pass.name === "contact-shadow" || (pass.name === "ssr" && !(this.host.device.kind === "webgpu" && webgpuSsrDepthSource(current)))))) return false;
    if (!forceCpuDeterministic && this.host.device.presentLdrPostprocess) {
      const packedRange = this.postDescriptorPool.packDepthRange(depthRange);
      this.host.device.presentLdrPostprocess(current, {
        passes: this.postDescriptorPool.packDescriptors(passes),
        ...(outputTarget ? { outputTarget } : {}),
        ...nativePost,
        toneMappingDefaults: outputDefaults,
        // CCR-03-1: real camera range for depth-gated native passes.
        ...(packedRange ? { depthRange: packedRange } : {})
      });
      markWebgpuTemporalPresented(nativePost);
      return true;
    }
    const pixels = fusedLdrPostprocessPixels(
      await this.readRenderTargetPixelsAsync(current),
      current.width,
      current.height,
      passes as readonly FusedLdrPostProcessPass[],
      {
        mutateInput: true,
        scratch: this.host.fusedLdrPostprocessScratch,
        toneMappingDefaults: { outputColorSpace: "srgb" }
      }
    );
    writePostProcessPixels(this.host.device, current, outputTarget, pixels);
    return true;
  }

  private executePixelPostprocessPass(pass: RendererPostProcessPassPlan, source: RenderTarget, target: RenderTarget | undefined, forwardTarget: RenderTarget, cpuDeterministic = false, token?: PostDiagnosticToken): void {
    this.host.device.setRenderTarget(source);
    const input = this.host.device.readPixels(0, 0, source.width, source.height);
    const skipped = this.postCpuPassSkipped(pass.name, cpuDeterministic, token);
    const rendererDepth = !skipped && isDepthPostprocessPass(pass.name) && !postprocessPassHasDepth(pass.options)
      ? this.readRendererOwnedDepthTexture(forwardTarget)
      : undefined;
    const result = skipped
      // §6.9 record-and-skip (T0-17/FLAG-ON-4): copy the input through so
      // the chain survives; the skip is on diagnostics().post.skipped.
      ? input
      : pass.name === "color-grade"
      ? colorGradePixels(input, source.width, source.height, pass.options as ColorGradeOptions).pixels
      : pass.name === "chromatic-aberration"
        ? chromaticAberrationPixels(input, source.width, source.height, pass.options as ChromaticAberrationOptions).pixels
        : pass.name === "film-grain"
          ? filmGrainPixels(input, source.width, source.height, pass.options as FilmGrainOptions).pixels
          : pass.name === "depth-of-field"
          ? depthOfFieldPixels(input, source.width, source.height, withRendererDepth(pass.options as DepthOfFieldOptions, rendererDepth)).pixels
          : pass.name === "volumetric-light"
            ? volumetricLightPixels(input, source.width, source.height, withRendererDepth(pass.options as VolumetricLightOptions, rendererDepth)).pixels
          : pass.name === "motion-blur"
            ? motionBlurPixels(input, source.width, source.height, pass.options as MotionBlurOptions).pixels
            : pass.name === "contact-shadow"
              ? contactShadowPixels(input, source.width, source.height, withRendererDepth(pass.options as ContactShadowPostProcessOptions, rendererDepth)).pixels
            : pass.name === "ssao"
              ? ssaoPixels(input, source.width, source.height, withRendererDepth(pass.options as SSAOOptions, rendererDepth)).pixels
              : pass.name === "ssr"
                ? ssrPixels(input, source.width, source.height, withRendererDepth(pass.options as SSROptions, rendererDepth)).pixels
                  : pass.name === "taa"
                    ? taaPixels(input, source.width, source.height, pass.options as TAAOptions).pixels
                    : pass.name === "outline"
                      ? outlinePixels(input, source.width, source.height, pass.options as OutlineOptions).pixels
                      : undefined;
    if (!result) {
      throw new RenderDeviceError("Renderer postprocess pass is outside the supported renderer pass catalog", "POSTPROCESS_PASS_UNKNOWN", {
        pass: pass.name
      });
    }
    writePostProcessPixels(this.host.device, source, target, result);
  }

  private async executePixelPostprocessPassAsync(pass: RendererPostProcessPassPlan, source: RenderTarget, target: RenderTarget | undefined, forwardTarget: RenderTarget, cpuDeterministic = false, token?: PostDiagnosticToken): Promise<void> {
    const input = await this.readRenderTargetPixelsAsync(source);
    const skipped = this.postCpuPassSkipped(pass.name, cpuDeterministic, token);
    const rendererDepth = !skipped && isDepthPostprocessPass(pass.name) && !postprocessPassHasDepth(pass.options)
      ? this.readRendererOwnedDepthTexture(forwardTarget)
      : undefined;
    const result = skipped
      ? input
      : pass.name === "color-grade"
      ? colorGradePixels(input, source.width, source.height, pass.options as ColorGradeOptions).pixels
      : pass.name === "chromatic-aberration"
        ? chromaticAberrationPixels(input, source.width, source.height, pass.options as ChromaticAberrationOptions).pixels
        : pass.name === "film-grain"
          ? filmGrainPixels(input, source.width, source.height, pass.options as FilmGrainOptions).pixels
          : pass.name === "depth-of-field"
          ? depthOfFieldPixels(input, source.width, source.height, withRendererDepth(pass.options as DepthOfFieldOptions, rendererDepth)).pixels
          : pass.name === "volumetric-light"
            ? volumetricLightPixels(input, source.width, source.height, withRendererDepth(pass.options as VolumetricLightOptions, rendererDepth)).pixels
          : pass.name === "motion-blur"
            ? motionBlurPixels(input, source.width, source.height, pass.options as MotionBlurOptions).pixels
            : pass.name === "contact-shadow"
              ? contactShadowPixels(input, source.width, source.height, withRendererDepth(pass.options as ContactShadowPostProcessOptions, rendererDepth)).pixels
            : pass.name === "ssao"
              ? ssaoPixels(input, source.width, source.height, withRendererDepth(pass.options as SSAOOptions, rendererDepth)).pixels
              : pass.name === "ssr"
                ? ssrPixels(input, source.width, source.height, withRendererDepth(pass.options as SSROptions, rendererDepth)).pixels
                  : pass.name === "taa"
                    ? taaPixels(input, source.width, source.height, pass.options as TAAOptions).pixels
                    : pass.name === "outline"
                      ? outlinePixels(input, source.width, source.height, pass.options as OutlineOptions).pixels
                      : undefined;
    if (!result) {
      throw new RenderDeviceError("Renderer postprocess pass is outside the supported renderer pass catalog", "POSTPROCESS_PASS_UNKNOWN", {
        pass: pass.name
      });
    }
    writePostProcessPixels(this.host.device, source, target, result);
  }

  /**
   * §6.9/T0-17 (FLAG-ON-4): with `A3D_QR_POST` on, a non-GPU post pass must
   * never kill the frame — every build records
   * `POSTPROCESS_PASS_NOT_GPU:<name>` and the caller copies the input
   * through (`postSkippedReasons` surfaces it into
   * `diagnostics().post.skipped`). The previous dev-only throw fired per
   * frame once the v2 seam declined.
   */
  private postCpuPassSkipped(passName: string, cpuDeterministic: boolean, token?: PostDiagnosticToken): boolean {
    const flags = rendererQrFlags(this.host?.device);
    if (!flags?.on("A3D_QR_POST") || cpuDeterministic) return false;
    recordPostSkipped(`POSTPROCESS_PASS_NOT_GPU:${passName}`, token);
    return true;
  }

  private async readRenderTargetPixelsAsync(target: RenderTarget): Promise<Uint8Array> {
    this.host.device.setRenderTarget(target);
    if (this.host.device.readPixelsAsync && target.colorTexture.format === "rgba8") {
      return this.host.device.readPixelsAsync(0, 0, target.width, target.height);
    }
    return this.host.device.readPixels(0, 0, target.width, target.height);
  }

  private async readRenderTargetFloatPixelsAsync(target: RenderTarget): Promise<Float32Array> {
    this.host.device.setRenderTarget(target);
    if (this.host.device.readFloatPixelsAsync && isHdrRenderTarget(target)) {
      return this.host.device.readFloatPixelsAsync(0, 0, target.width, target.height);
    }
    return this.host.device.readFloatPixels(0, 0, target.width, target.height);
  }

  private readRendererOwnedDepthTexture(forwardTarget: RenderTarget): DepthTextureBinding {
    if (!forwardTarget.depthTexture) {
      throw new RenderDeviceError("Renderer-owned depth postprocess requires the forward target to expose a depth texture.", "POSTPROCESS_DEPTH_TARGET_MISSING", {
        renderTarget: forwardTarget.label
      });
    }
    if (!this.host.device.readDepthPixels) {
      throw new RenderDeviceError("Renderer-owned depth postprocess requires backend depth readback.", "DEPTH_READBACK_UNSUPPORTED", {
        backend: this.host.device.kind
      });
    }
    this.host.device.setRenderTarget(forwardTarget);
    return createDepthTextureBinding({
      label: forwardTarget.depthTexture.label,
      width: forwardTarget.width,
      height: forwardTarget.height,
      // Reference passes reconstruct standard window depth.
      data: standardizeDepthReadback(this.host.device.readDepthPixels(0, 0, forwardTarget.width, forwardTarget.height), this.host.device.getDepthConvention?.())
    });
  }
}
