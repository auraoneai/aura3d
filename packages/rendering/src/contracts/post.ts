/**
 * C-13 — post graph (rendering side, CONTRACTS.md). Provider: PRD 03. Flag: A3D_QR_POST.
 */

import type { RegistryEntry } from "./core";
import { createRegistry } from "./core";
import type { FrameContributorContext } from "./frameGraph";
import type { AuraToneMappingOperatorLike } from "./output";

export type PostSpace = "linear-hdr" | "display";
export type PostInsertAt = "after-depth" | "before-taa" | "after-taa" | "before-tonemap" | "after-tonemap";
export interface PostPassDescriptor extends RegistryEntry {
  readonly contactMask?: boolean;
  /** Active built-in output operation, including runtime noise overrides. */
  readonly activeOutputRole?: () => "tone-map" | "film" | undefined;
  readonly id: string;                         // "<prdNN>.<name>"
  readonly insertAt: PostInsertAt;
  readonly space: PostSpace;                   // must be "linear-hdr" unless insertAt === "after-tonemap"
  readonly inputs: readonly ("color" | "depth" | "velocity" | "normal" | "reactive" | "previousDepth")[];
  readonly displaySize?: () => { width: number; height: number };
  readonly fragment: { readonly glsl: string; readonly wgsl?: string };
  readonly uniforms?: (frame: FrameContributorContext) => Readonly<Record<string, number | readonly number[]>>;
  readonly enabled?: (frame: FrameContributorContext) => boolean;
  /** Optional owner gate, evaluated before planning a renderer's custom passes. */
  readonly postScopeMatches?: (scopeId: object | undefined) => boolean;
  /**
   * threejs-parity SH-03 (additive): deterministic ordering inside the chosen
   * `insertAt` anchor — ascending sort, stable for equal/absent keys so
   * registration order is preserved when `order` is omitted. The engine maps
   * its named `AuraPostPassOrder` slots onto numbers before registering.
   */
  readonly order?: number;
  /** Optional paired vertex programs, with main / vs_post entry points. */
  readonly vertex?: { readonly glsl: string; readonly wgsl: string };
  /** A caller-owned frame or history target. A resolver may return its replacement after resize. */
  readonly destination?: import("../RenderDevice").RenderTarget | (() => import("../RenderDevice").RenderTarget);
  readonly viewport?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly loadOp?: "load" | "clear";
  readonly storeOp?: "store";
  readonly gpuOnly: true;                      // CPU passes are rejected: POSTPROCESS_PASS_NOT_GPU:<id>
  /**
   * App-supplied textures, keyed by the sampler uniform that reads each one (`uniform sampler2D u_noise;` or
   * `sampler3D`). Sampled with linear filtering and clamp-to-edge on both back ends. A disposed texture skips the
   * pass for the frame with `POSTPROCESS_INPUT_UNAVAILABLE:<id>:texture:<name>`.
   */
  readonly textures?: (frame: FrameContributorContext) => Readonly<Record<string, import("../Texture").Texture | null | undefined>>;
  /**
   * Keep this pass's output for later passes of the same anchor in this frame, under a name they list in `reads`
   * (three's SavePass, and the write side of an explicit read and write buffer).
   */
  readonly saveAs?: string | readonly string[];
  /**
   * Read this saved output as `u_color` instead of the chain's current colour (an explicit read buffer). With
   * `saveAs` and `swap: false` a group of passes can run entirely in side buffers and leave the frame untouched.
   * A name no earlier pass saved this frame skips the pass with `POSTPROCESS_INPUT_UNAVAILABLE:<id>:buffer:<name>`.
   */
  readonly source?: string;
  /**
   * `false`: the output does not become the next pass's input (three's `needsSwap = false`); the next pass still
   * reads what this pass read. Use it with `saveAs`. Default `true`.
   */
  readonly swap?: boolean;
  /**
   * Saved outputs this pass samples: sampler uniform name to the `saveAs` name of an earlier pass. A name no earlier
   * pass saved this frame skips the pass with `POSTPROCESS_INPUT_UNAVAILABLE:<id>:buffer:<name>`.
   */
  readonly reads?: Readonly<Record<string, string>>;
  /**
   * Size of this pass's target as a fraction of the frame (0.0625 to 1, default 1). Later passes return to the
   * frame size unless they set their own scale.
   */
  readonly scale?: number;
  /**
   * Extra colour outputs (multiple render targets). The fragment declares one `layout(location = N) out vec4 x;`
   * per entry, in this order from location 1. Every output of such a pass is a side buffer: location 0 is saved
   * under `saveAs`, each entry under its own name, and the chain's colour is left as it was. Up to 3 entries.
   */
  readonly outputs?: readonly PostPassOutput[];
  /** Live scene planes owned by the scene registration, valid only during this frame. */
  readonly scenePlanes?: () => readonly { name: string; target: import("../RenderDevice").RenderTarget; index: number }[];
}

/** One extra colour output of a pass: a name, or a name with a format (default: the format of the pass's space). */
export type PostPassOutput = string | { readonly name: string; readonly format?: "rgba8" | "rgba16f" };

/**
 * §6.1 space rule: every insertion anchor before `after-tonemap` is
 * `linear-hdr`; only `after-tonemap` passes may declare `display`. Violations
 * throw `POSTPROCESS_SPACE_INVALID:<id>`.
 */
export function validatePostPassSpace(pass: Pick<PostPassDescriptor, "id" | "insertAt" | "space">): void {
  const required = pass.insertAt === "after-tonemap" ? "display" : "linear-hdr";
  if (pass.space !== required) {
    throw new Error(`POSTPROCESS_SPACE_INVALID:${pass.id}`);
  }
}

const postPasses = createRegistry<PostPassDescriptor>("postPasses");

export function registerPostPass(pass: PostPassDescriptor): () => void {
  if (pass.gpuOnly !== true) throw new Error(`POSTPROCESS_PASS_NOT_GPU:${pass.id}`);
  validatePostPassSpace(pass);
  return postPasses.register(pass);
}

export function registeredPostPasses(): readonly PostPassDescriptor[] {
  return postPasses.all();
}

export interface PostGraphReport { readonly stages: readonly { readonly name: string; readonly format: string; readonly width: number; readonly height: number; readonly gpuMs?: number }[]; readonly skipped: readonly { readonly name: string; readonly reason: string }[]; }
export interface PostPipelineOptions {
  /** Request bounded reuse of WebGPU scene depth-of-field targets between shots. */
  readonly keepDofTargetsWarm?: boolean;
  readonly smaaEdgeMode?: "color" | "luma" | "alpha";
  /**
   * `effects.antiAlias({ intensity })`: post-AA strength in [0, 1] for the S11 FXAA and SMAA stages. Each stage scales
   * its per-pixel blend by it (FXAA's contrast-weighted blend amount, SMAA's edge weights), so 0 leaves the frame
   * unfiltered and 1 (or omitted) is the full filter, bit-identical to a frame without the field.
   */
  readonly antiAliasIntensity?: number;
  readonly antiAliasing: "msaa" | "taa" | "smaa" | "ssaa" | "fxaa" | "off"; readonly renderScale?: number;
  readonly depthRange: { readonly near: number; readonly far: number; readonly projection: "perspective" | "orthographic" };
  readonly indirectLight?: {
    readonly mode: "screen";
    readonly radius?: number;
    readonly intensity?: number;
    readonly depthCutoff?: number;
    readonly diffuseColor?: { readonly r: number; readonly g: number; readonly b: number };
    readonly probeColor?: { readonly r: number; readonly g: number; readonly b: number };
  };
  readonly ao?: unknown; readonly ssr?: unknown; readonly godRays?: unknown; readonly taa?: unknown; readonly dof?: unknown; readonly motionBlur?: unknown;
  readonly exposure: number; readonly bloom?: unknown; readonly toneMapping: AuraToneMappingOperatorLike;
  readonly customToneCurve?: import("./output").OutputPassOptions["customToneCurve"];
  readonly outputColorSpace?: "srgb" | "display-p3";
  readonly alphaMode?: "opaque" | "straight" | "premultiplied";
  /**
   * WebGL2 v2 OutputPass route only: the caller warrants that the texture
   * entering OUT is scene-linear premultiplied RGB with opacity in alpha.
   * This warranty covers the scene clear and all HDR stages, bloom and custom
   * passes before OUT, not just the initial source. It cannot be inferred from
   * the requested output `alphaMode`; a coverage alpha or arbitrary effect
   * does not establish it. Omit for the legacy opaque/coverage contract.
   */
  readonly inputAlphaMode?: "premultiplied";
  /** Only preset grain yields to an authored film pass. */
  readonly presetFilmGrain?: boolean;
  readonly grade?: unknown; readonly lut?: unknown; readonly vignette?: unknown; readonly filmGrain?: unknown; readonly chromaticAberration?: unknown;
  readonly dither: boolean; readonly backgroundPassthrough?: boolean; readonly customPasses?: readonly PostPassDescriptor[];
  /** Authored effects run in order; texture-backed inputs must be available when executed. */
  readonly nativeEffects?: readonly import("../post/NativeEffectShaders").NativePostEffect[];
  /** CCR-03-2: `output.autoExposure` typed in post/PostGraph.ts (AutoExposureOptionsV2 | false). */
  readonly autoExposure?: unknown;
} // `unknown` members are typed by PRD 03 in post/PostGraph.ts (GtaoOptions, BloomOptionsV2, TaaOptions, DofOptions, MotionBlurOptions, ColorGradeOptionsV2, LutTexture3D, AutoExposureOptionsV2) — adding the concrete types is an allowed additive CCR.
// RendererPostProcessOptions (Renderer.ts:378) additions (PR 0a): pipeline?: "v2" | "legacy"; v2?: PostPipelineOptions
// RenderDevice.executePostGraph?(source: SceneTargets, options: PostPipelineOptions, output: RenderTarget | null): PostGraphReport  (optional member, PR 0a)
