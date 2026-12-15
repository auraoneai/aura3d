/**
 * WebGPU side of custom post passes that carry GLSL only, and of app-supplied pass textures.
 *
 * A custom pass without a WGSL fragment is translated from its GLSL (`post/PostGlslToWgsl.ts`). The translated
 * module is compiled once and checked through `getCompilationInfo()` before the pass is allowed to draw: until the
 * check settles the pass is skipped with `WGSL_TRANSLATION_PENDING:<id>`, and a module with compile errors is
 * skipped with `WGSL_PROGRAM_MISSING:<id>`, exactly as a pass with no WGSL was before. A translated pass therefore
 * never draws with an invalid pipeline.
 */

import type { FrameContributorContext } from "../contracts/frameGraph";
import type { PostPassDescriptor } from "../contracts/post";
import { trackCustomPassProgramCheck } from "../post/CustomPassReadiness";
import { collectCustomPassTextures, customPassTextureSkipReason, type CustomPassTexture } from "../post/CustomPassTextures";
import { packPostWgslUniforms, PostGlslTranslationError, translatePostFragmentToWgsl, type PostWgslTranslation } from "../post/PostGlslToWgsl";
import type { PostDiagnosticToken } from "../renderer/PostDiagnosticsScope";
import { clearPostSkipped, recordPostSkipped } from "../renderer/postSkipped";
import { getRenderTargetTextureOwner, Texture } from "../Texture";

interface CompilationMessageLike { readonly type?: string; readonly message?: string; readonly lineNum?: number }
interface ShaderModuleLike { getCompilationInfo?(): Promise<{ readonly messages?: readonly CompilationMessageLike[] }> }
interface ShaderDeviceLike { createShaderModule?(descriptor: { readonly label?: string; readonly code: string }): unknown }

type Entry =
  | { readonly status: "ready"; readonly translation: PostWgslTranslation }
  | { readonly status: "pending" }
  | { readonly status: "failed"; readonly detail: string };

const programs = new WeakMap<object, Map<string, Entry>>();

/** Outcome of {@link resolveTranslatedCustomPass}. */
export type TranslatedCustomPass =
  | { readonly status: "ready"; readonly translation: PostWgslTranslation }
  | { readonly status: "pending" }
  | { readonly status: "failed"; readonly detail: string };

/**
 * The checked WGSL translation of a GLSL-only custom pass for one native device.
 *
 * `owner` scopes the cache (one entry per GLSL source per device object). A device without `getCompilationInfo`
 * (a test double) is treated as accepting the module. `alive` tells readiness waiters whether the device is still
 * usable (see `trackCustomPassProgramCheck`).
 */
export function resolveTranslatedCustomPass(owner: object, device: ShaderDeviceLike, glsl: string, passId: string, alive?: () => boolean): TranslatedCustomPass {
  // Translate first: the result is cached per source, and a source that cannot be translated needs no device.
  let translation: PostWgslTranslation;
  try {
    translation = translatePostFragmentToWgsl(glsl);
  } catch (error) {
    return { status: "failed", detail: error instanceof PostGlslTranslationError ? error.message : String(error) };
  }
  let cache = programs.get(owner);
  if (!cache) { cache = new Map(); programs.set(owner, cache); }
  const known = cache.get(glsl);
  if (known) return known;
  const entries = cache;
  const ready: Entry = { status: "ready", translation };
  let module: ShaderModuleLike | undefined;
  try {
    module = device.createShaderModule?.({ label: `webgpu-custom:${passId}-translated-check`, code: translation.wgsl }) as ShaderModuleLike | undefined;
  } catch (error) {
    const failed: Entry = { status: "failed", detail: error instanceof Error ? error.message : String(error) };
    entries.set(glsl, failed);
    return failed;
  }
  if (!module || typeof module.getCompilationInfo !== "function") {
    entries.set(glsl, ready);
    return ready;
  }
  entries.set(glsl, { status: "pending" });
  // Tracked so `customPostPassProgramsSettled()` (and `app.post.whenReady()`) can wait for this check.
  trackCustomPassProgramCheck(module.getCompilationInfo().then((info) => {
    const errors = (info.messages ?? []).filter((message) => message.type === "error");
    entries.set(glsl, errors.length === 0 ? ready
      : { status: "failed", detail: errors.slice(0, 4).map((message) => `line ${message.lineNum ?? 0}: ${message.message ?? ""}`).join("; ") });
  }, (error: unknown) => { entries.set(glsl, { status: "failed", detail: error instanceof Error ? error.message : String(error) }); }), alive, glsl);
  return entries.get(glsl)!;
}

type StageCheck = { status: "pending" | "ready" | "failed"; detail?: string };
const authoredStages = new WeakMap<object, Map<string, StageCheck>>();

/** Check each authored module once per device. A bad vertex never poisons the shared fragment. */
export function checkCustomStages(device: ShaderDeviceLike & object, pass: PostPassDescriptor, alive?: () => boolean): StageCheck {
  const sources = [pass.vertex?.wgsl, pass.fragment.wgsl];
  let pending = false;
  for (const source of sources) {
    if (!source) continue;
    let cache = authoredStages.get(device);
    if (!cache) authoredStages.set(device, cache = new Map());
    let state = cache.get(source);
    if (!state) {
      const entry: StageCheck = { status: "pending" };
      cache.set(source, entry);
      state = entry;
      try {
        const module = device.createShaderModule?.({ label: `webgpu-custom:${pass.id}-check`, code: source }) as ShaderModuleLike | undefined;
        const check = module?.getCompilationInfo?.();
        if (!check) entry.status = "ready";
        else trackCustomPassProgramCheck(check.then(info => {
          const errors = (info.messages ?? []).filter(message => message.type === "error");
          entry.status = errors.length ? "failed" : "ready";
          if (errors.length) entry.detail = errors.map(message => message.message).join("; ");
        }, error => { entry.status = "failed"; entry.detail = String(error); }), alive, source);
      } catch (error) { entry.status = "failed"; entry.detail = String(error); }
    }
    if (state.status === "failed") return state;
    pending ||= state.status === "pending";
  }
  return { status: pending ? "pending" : "ready" };
}

/** Start the active authored module checks and any required fragment translation. */
export function prepareTranslatedCustomPasses(device: ShaderDeviceLike & object, passes: readonly PostPassDescriptor[], alive?: () => boolean): void {
  for (const pass of passes) {
    checkCustomStages(device, pass, alive);
    const glsl = pass.fragment.glsl;
    if (pass.fragment.wgsl?.trim() || typeof glsl !== "string" || !glsl.trim()) continue;
    resolveTranslatedCustomPass(device, device, glsl, pass.id, alive);
  }
}

const textureViews = new WeakMap<object, unknown>();

/**
 * The sampled view of a native texture for a custom pass, created once per native texture so the pass's bind group
 * stays cached from frame to frame.
 */
export function customPassTextureView(native: { createView(descriptor?: { readonly dimension?: string }): unknown }, dimension: string): unknown {
  let view = textureViews.get(native);
  if (!view) {
    view = dimension === "3d" || dimension === "cube" ? native.createView({ dimension }) : native.createView();
    textureViews.set(native, view);
  }
  return view;
}

const warned = new Set<string>();

/** Report, once per pass and message, why a GLSL-only custom pass has no WebGPU program. */
export function warnCustomPassTranslation(passId: string, detail: string): void {
  const key = `${passId}:${detail}`;
  if (warned.has(key)) return;
  if (warned.size > 256) warned.clear();
  warned.add(key);
  console.warn(`[aura3d] custom post pass "${passId}" is skipped on WebGPU: its GLSL could not be turned into WGSL (${detail}). Supply fragment.wgsl for this pass.`);
}

let blank: Texture | undefined;

/** A 1x1 transparent black texture bound for an engine input a translated pass reads but did not declare. */
export function customPassBlankTexture(): Texture {
  if (!blank || blank.disposed) blank = new Texture({ width: 1, height: 1, data: new Uint8Array(4), label: "a3d-custom-pass-blank" });
  return blank;
}

/** Bindings and uniform bytes of one translated custom-pass draw. */
export interface TranslatedCustomPassDraw {
  readonly views: readonly unknown[];
  readonly uniforms: Float32Array;
}

/**
 * Resolve the texture views (binding 2 onward, in the translation's order) and pack the uniform buffer of a
 * translated custom pass. Returns `null` after recording the reason when an input or texture cannot be bound.
 */
export function planTranslatedCustomPassDraw(args: {
  readonly translation: PostWgslTranslation;
  readonly pass: PostPassDescriptor;
  readonly frame: FrameContributorContext;
  readonly token: PostDiagnosticToken | undefined;
  readonly width: number;
  readonly height: number;
  readonly timeSeconds: number;
  readonly colorView: unknown;
  /** Linear view depth of this frame, or `null` when the chain cannot provide it. */
  readonly depthView: () => unknown | null;
  readonly guideView?: ((input: string) => unknown | null) | undefined;
  /** Native sampled view of a texture; throws when the texture cannot be sampled on this device. */
  readonly textureView: (texture: Texture) => unknown;
  /** Views of the saved outputs the pass reads, by sampler uniform name. */
  readonly bufferViews?: ReadonlyMap<string, unknown>;
  /** Size of the pass's target when it differs from its input. */
  readonly outputSize?: readonly [number, number];
}): TranslatedCustomPassDraw | null {
  const { translation, pass, token } = args;
  const supplied = collectCustomPassTextures(pass, args.frame, token);
  if (supplied === null) return null;
  const byName = new Map<string, CustomPassTexture>(supplied.map((entry) => [entry.name, entry]));
  const views: unknown[] = [];
  let flipMask = 0;
  for (const texture of translation.textures) {
    if (texture.name === "u_color") { views.push(args.colorView); continue; }
    if (texture.builtin) {
      const input = texture.name === "u_depthLinear" ? "depth" : texture.name.slice(2);
      const declared = pass.inputs.some(name => name === input);
      const view = !declared ? args.textureView(customPassBlankTexture())
        : input === "depth" ? args.depthView() : args.guideView?.(input);
      if (!view) {
        recordPostSkipped(`POSTPROCESS_INPUT_UNAVAILABLE:${pass.id}:${input}`, token);
        return null;
      }
      views.push(view);
      continue;
    }
    const bufferView = args.bufferViews?.get(texture.name);
    if (bufferView !== undefined && texture.dimension === "2d") {
      // A saved output is a render target: its rows are stored top first.
      views.push(bufferView);
      flipMask |= 1 << texture.index;
      continue;
    }
    const entry = byName.get(texture.name);
    const reason = customPassTextureSkipReason(pass.id, texture.name);
    const dimensionMatches = entry && entry.texture.dimension === texture.dimension;
    if (!entry || !dimensionMatches) {
      recordPostSkipped(reason, token);
      return null;
    }
    try {
      views.push(args.textureView(entry.texture));
    } catch {
      recordPostSkipped(reason, token);
      return null;
    }
    clearPostSkipped(reason, token);
    // A render target's rows are stored top first on WebGPU; the translated sampler flips them back.
    if (getRenderTargetTextureOwner(entry.texture) !== undefined) flipMask |= 1 << texture.index;
  }
  const declared = pass.uniforms?.(args.frame) ?? {};
  return {
    views,
    uniforms: packPostWgslUniforms(translation, declared, { texelSize: [1 / args.width, 1 / args.height], timeSeconds: args.timeSeconds, flipMask, ...(args.outputSize ? { outputSize: args.outputSize } : {}) })
  };
}
