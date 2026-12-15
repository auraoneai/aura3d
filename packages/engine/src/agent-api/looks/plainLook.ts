// N3 plain look path. A simple lit scene whose author picked no look and no output (no `looks.preset`, no `output`
// option, no post effect) renders its authored colours close to what was asked for:
//
//  - output: the Khronos PBR Neutral tone map at exposure 1 instead of the implicit ACES fit. Neutral is the identity
//    below about 0.76 linear (minus a 0.04 toe offset) and compresses highlights without shifting hue, so a `#6a8a3c`
//    ground lit to albedo stays `#6a8a3c` instead of turning pale mint.
//  - no stacked fill: `environments.neutral()` next to an authored hemisphere or ambient light keeps its reflections but
//    yields its diffuse fill to those lights, so the fill is not counted twice (the benchmark's pale spider: neutral room
//    0.55 + hemisphere 0.9 + directional 2.6).
//
// `looks.preset("plain")` asks for the same path explicitly (and adds a shadowed key and a hemisphere fill). Anything
// the author chose wins: an `output` option, any look preset, any post effect, an HDRI, a background image or a
// non-WebGL2 renderer leaves the scene exactly as before (same snapshot object, no output). `createAuraApp({ plainLook:
// false })` opts an app out; `?a3d-plain-look=0` (URL) or `A3D_PLAIN_LOOK=0` (env) turns the default off for A/B captures.

import type { AuraOutputOptions } from "../../contracts/output.js";
import type { AuraSceneNode, AuraSceneSnapshot } from "../nodes/types.js";
import { normalizeToneMappingName } from "../app/toneMappingNames.js";

/** Group name `looks.preset("plain")` emits. */
export const PLAIN_LOOK_GROUP = "aura-look:plain";

/** Node kinds a plain scene may hold besides lights, non-HDRI environments, skies and orthogonal post effects. */
const PLAIN_GEOMETRY_KINDS: ReadonlySet<string> = new Set(["model", "primitive", "group", "label", "interaction", "line", "points", "sprite", "batched"]);

/**
 * Atmosphere and post-processing effects orthogonal to tone-mapping and diffuse-fill stacking: adding bloom, AA, AO,
 * vignette or fog to a simple lit scene preserves the plain output and `plainDiffuseYield` instead of snapping to ACES.
 */
const PLAIN_ORTHOGONAL_EFFECTS: ReadonlySet<string> = new Set([
  "fog",
  "bloom",
  "anti-alias",
  "vignette",
  "ambient-occlusion",
  "contact-occlusion"
]);

const plainOutputs = new WeakSet<object>();

/** The output the plain path applies (a fresh frozen object per app, recognisable through {@link isPlainDefaultOutput}). */
export function createPlainOutput(): AuraOutputOptions {
  const output: AuraOutputOptions = Object.freeze({ toneMapping: "neutral", exposure: 1 });
  plainOutputs.add(output);
  return output;
}

/** True for an output object the plain path created (not one the author passed). */
export function isPlainDefaultOutput(output: unknown): boolean {
  return typeof output === "object" && output !== null && plainOutputs.has(output);
}

/**
 * True when `toneMapping: "neutral"` should present through Khronos PBR Neutral (and pre-invert the clear through it):
 * the plain look path, or an authored neutral output that opts in with `neutralCurve: "khronos"`.
 */
export function usesKhronosNeutral(output: unknown): boolean {
  if (isPlainDefaultOutput(output)) return true;
  if (typeof output !== "object" || output === null) return false;
  const { neutralCurve, toneMapping } = output as AuraOutputOptions;
  return neutralCurve === "khronos" && normalizeToneMappingName(toneMapping, "output.toneMapping") === "neutral";
}

export function plainLookEnabled(backend?: unknown): boolean {
  try {
    if (typeof location !== "undefined" && /[?&]a3d-plain-look=(0|off|false)(&|$)/.test(location.search)) return false;
    if (typeof process !== "undefined" && process.env && /^(0|off|false)$/.test(process.env.A3D_PLAIN_LOOK ?? "")) return false;
  } catch {
    /* no location/process: default on */
  }
  if (backend === "webgpu" || backend === "direct") return true;
  return hdrTargetsAvailable();
}

let hdrProbe: boolean | undefined;

/** Record real device HDR render-target support once mounted so future plain-look checks avoid a throwaway canvas. */
export function recordPlainLookHdrSupport(available: boolean): void {
  hdrProbe = available;
}

/**
 * The plain output tone-maps through an rgba16f postprocess target. A WebGL2 device without EXT_color_buffer_float
 * cannot allocate one (HDR_POSTPROCESS_UNSUPPORTED), so such a device keeps the direct path it drew on before N3.
 * Probed once on a throwaway canvas; environments without a DOM (unit tests, workers) keep the default.
 */
function hdrTargetsAvailable(): boolean {
  if (hdrProbe !== undefined) return hdrProbe;
  try {
    if (typeof document === "undefined" || typeof document.createElement !== "function") return true;
    const gl = document.createElement("canvas").getContext("webgl2") as WebGL2RenderingContext | null;
    if (!gl) return (hdrProbe = true);
    hdrProbe = gl.getExtension("EXT_color_buffer_float") !== null;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    hdrProbe = true;
  }
  return hdrProbe;
}

export interface PlainLookAppOptions {
  readonly plainLook?: boolean;
  readonly lighting?: unknown;
  readonly output?: unknown;
  readonly effects?: unknown;
  readonly worker?: unknown;
  readonly frameMode?: unknown;
  readonly quality?: unknown;
  readonly renderer?: unknown;
}

/** App options that leave the output to the engine: no `plainLook: false`, output or lighting, main-thread WebGL2/WebGPU/auto. */
export function plainLookOptionsApply(options: PlainLookAppOptions): boolean {
  if (options.plainLook === false || options.output !== undefined || options.lighting !== undefined) return false;
  if (options.worker !== undefined || options.frameMode === "async") return false;
  if (typeof location !== "undefined" && /[?&](aura3d-tonemap|tm|aura3d-exp|exp)=/.test(location.search)) return false;
  const r = options.renderer as {
    readonly output?: unknown;
    readonly backend?: unknown;
    readonly qualityProfile?: unknown;
    readonly drawingPath?: unknown;
    readonly textureResidency?: unknown;
    readonly mode?: unknown;
    readonly fallback?: unknown;
    readonly requiredFeatures?: readonly unknown[];
  } | undefined;
  if (r === undefined) return true;
  if (r.output !== undefined) return false;
  if (r.backend !== undefined && r.backend !== "webgl2" && r.backend !== "webgpu" && r.backend !== "auto") return false;
  if (r.qualityProfile === "experimental-webgpu" || r.drawingPath !== undefined || r.textureResidency !== undefined) return false;
  if (r.mode !== undefined || r.fallback !== undefined || (r.requiredFeatures?.length ?? 0) > 0) return false;
  return true;
}

type Scan = { plainLook: boolean; otherLook: boolean; authored: boolean; lit: boolean; fill: boolean; postEffect: boolean };

function scan(nodes: readonly AuraSceneNode[], found: Scan): void {
  for (const raw of nodes) {
    const node = raw as unknown as Record<string, unknown> & { kind?: string };
    const kind = node.kind;
    if (kind === "group") {
      const name = typeof node.name === "string" ? node.name : "";
      if (name === PLAIN_LOOK_GROUP) found.plainLook = true;
      else if (name.startsWith("aura-look:")) found.otherLook = true;
      if (node.lookOutput === true || node.lookStage === true) found.otherLook = true;
      scan((node.children as readonly AuraSceneNode[] | undefined) ?? [], found);
      continue;
    }
    if (kind === "light") {
      found.lit = true;
      if ((node.light === "hemisphere" || node.light === "ambient") && (typeof node.intensity !== "number" || node.intensity > 0)) found.fill = true;
      continue;
    }
    if (kind === "environment") {
      found.lit = true;
      if (node.environment === "hdri" || node.environment === "capture") found.authored = true;
      continue;
    }
    if (kind === "sky") {
      found.lit = true;
      continue;
    }
    if (kind === "effect" && typeof node.effect === "string" && PLAIN_ORTHOGONAL_EFFECTS.has(node.effect)) {
      if (node.effect !== "fog") found.postEffect = true;
      continue;
    }
    if (typeof kind === "string" && PLAIN_GEOMETRY_KINDS.has(kind)) continue;
    // A look node, a post effect, a scene kit or any kind this module does not know: the author chose something.
    found.authored = true;
  }
}

/** A neutral environment that yields its diffuse fill to authored hemisphere/ambient lights (keeps reflections). */
const isYieldingNeutral = (node: AuraSceneNode): boolean => {
  const env = node as unknown as { kind?: string; environment?: string; diffuseIntensity?: unknown; lookFill?: unknown };
  return env.kind === "environment" && env.environment === "neutral" && env.diffuseIntensity === undefined && env.lookFill !== true;
};

function markYield(nodes: readonly AuraSceneNode[]): readonly AuraSceneNode[] {
  let changed = false;
  const out = nodes.map((node) => {
    if (isYieldingNeutral(node)) {
      changed = true;
      return { ...node, plainDiffuseYield: true } as unknown as AuraSceneNode;
    }
    const children = (node as { children?: readonly AuraSceneNode[] }).children;
    if (node.kind === "group" && Array.isArray(children)) {
      const next = markYield(children);
      if (next !== children) {
        changed = true;
        return { ...node, children: next } as AuraSceneNode;
      }
    }
    return node;
  });
  return changed ? out : nodes;
}

export interface PlainLookResolution {
  /** `"default"`: nothing authored; `"preset"`: `looks.preset("plain")`. */
  readonly source: "default" | "preset";
  readonly snapshot: AuraSceneSnapshot;
  readonly output: AuraOutputOptions;
}

/**
 * The plain path for one scene, or `null` when the author chose a look, an output or a post effect (or the scene has no
 * authored light at all: the 5.1 cold-start look covers bare geometry). Pure: never mutates `snapshot`.
 */
export function resolvePlainLook(snapshot: AuraSceneSnapshot, options: PlainLookAppOptions): PlainLookResolution | null {
  if (!plainLookOptionsApply(options)) return null;
  const found: Scan = { plainLook: false, otherLook: false, authored: false, lit: false, fill: false, postEffect: false };
  scan(snapshot.nodes, found);
  const backend = (options.renderer as { readonly backend?: unknown } | undefined)?.backend;
  let source: PlainLookResolution["source"];
  if (found.plainLook && !found.otherLook) source = "preset";
  else {
    if (found.plainLook || found.otherLook || found.authored || !found.lit) return null;
    if (snapshot.backgroundImage !== undefined || snapshot.backgroundToneMapped === false) return null;
    // Direct-path plain scenes (`effects: false`, no post effects) tone-map inline in the forward
    // shader without allocating an rgba16f target, so avoid creating a throwaway WebGL2 context.
    const directPlainPath = options.effects === false && !found.postEffect
      && (options.quality === undefined || options.quality === "auto" || options.quality === "safe-basic");
    // Avoid creating a throwaway WebGL context when the scene already rules out the default.
    if (!plainLookEnabled(directPlainPath ? "direct" : backend)) return null;
    source = "default";
  }
  const nodes = found.fill ? markYield(snapshot.nodes) : snapshot.nodes;
  return { source, snapshot: nodes === snapshot.nodes ? snapshot : { ...snapshot, nodes }, output: createPlainOutput() };
}

/**
 * N2 + N3: the output for a bare scene that received the cold-start hero stage (over the structured room). Bare geometry
 * authored no look or output either, so it takes the same PBR Neutral output as a lit plain scene; `null` when the app
 * authored an output/lighting, opted out (`plainLook: false`, `?a3d-plain-look=0`) or selected a non-default path.
 */
export function coldStartPlainOutput(options: PlainLookAppOptions): AuraOutputOptions | null {
  const backend = (options.renderer as { readonly backend?: unknown } | undefined)?.backend;
  if (!plainLookOptionsApply(options) || !plainLookEnabled(backend)) return null;
  return createPlainOutput();
}

/** Apply the no-stack rule to a later scene (`app.setScene`) of an app already on the plain path. */
export function withPlainFillYield(snapshot: AuraSceneSnapshot): AuraSceneSnapshot {
  const found: Scan = { plainLook: false, otherLook: false, authored: false, lit: false, fill: false, postEffect: false };
  scan(snapshot.nodes, found);
  if (!found.fill) return snapshot;
  const nodes = markYield(snapshot.nodes);
  return nodes === snapshot.nodes ? snapshot : { ...snapshot, nodes };
}

/**
 * `app.setScene` on an app that booted on the plain path: the next scene re-decides against the author's own options.
 * A plain next scene keeps the neutral output (and the no-stack rule); a scene that authors a look, post effect or HDRI
 * returns no output, so the app falls back to what the author passed (a look's own output preset applies again instead
 * of being overridden by the neutral tone map). Apps that did not boot on the plain path never call this.
 */
export function plainLookForNextScene(
  next: AuraSceneSnapshot,
  authoredOptions: PlainLookAppOptions
): { readonly snapshot: AuraSceneSnapshot; readonly output?: AuraOutputOptions } {
  const resolved = resolvePlainLook(next, authoredOptions);
  return resolved ? { snapshot: resolved.snapshot, output: resolved.output } : { snapshot: next };
}
