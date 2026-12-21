// beat-three.js L-P1: pick the render path for one mount (direct canvas MSAA vs HDR multisampled target).

import { ALLOWLIST_PROGRAM_SHADERS, directPathItemBlockers, isQualityMode, qrCoreGeneratorOn, qrCoreOutputOn, resolveBloomFusionConfig, resolveRenderPath, withDirectPath, type AuraQualityMode, type BloomFusionConfig, type DirectPathItemLike, type RenderPathDecision } from "@aura3d/rendering";
import type { AuraBloomFusion, QrFlags } from "@aura3d/rendering/contracts";
import type { AuraCreateAppOptions, AuraModelNode, AuraSceneSnapshot } from "../nodes/types.js";
import { groups } from "../nodes/groups.js";
import { findPathTraceSpecs } from "../pathtrace/state.js";
import { isPlainDefaultOutput } from "../looks/plainLook.js";
import { ignoreInvalidUrlValue, parseBloomFusionOption, type UrlOptionPolicy } from "./rendererOptions.js";
import { resolveVisualDefaults, visualDefaultsDirectPathBlockers, type ResolvedVisualDefaults } from "../visualDefaultOptions.js";

/** What `app.diagnostics().renderPath` reports. */
export interface AuraRenderPathReport {
  readonly path: RenderPathDecision["path"];
  readonly quality: AuraQualityMode;
  readonly reason: string;
  /**
   * Bloom pass fusion mode that applies to this mount. `"off"` whenever no fused bloom pass can be issued: quality `production` or
   * `safe-basic`, the direct path (no post chain), the legacy LDR route (not HDR, so the pyramid never fuses), or a scene with no
   * bloom effect. Otherwise the selected mode. The pyramid itself additionally needs a five-mip-or-fewer plan, which depends on the
   * canvas size and is only known at render time.
   */
  readonly bloomFusion: AuraBloomFusion | "off";
}

/** Fusion is allowed only under quality `auto` or `cinematic`; the mount (`applyRenderPathToCanvas`) and the report both use this. */
export function bloomFusionAllowed(quality: AuraQualityMode): boolean {
  return quality === "auto" || quality === "cinematic";
}

/**
 * The bloom fusion mode to report. The pyramid fuses only on the HDR route (`hdr-msaa`) and only when the scene has a bloom
 * effect (the only source of a bloom pass), so every other combination reports `"off"`. The option is validated first so a
 * typo throws whatever the quality.
 */
function reportedBloomFusion(quality: AuraQualityMode, path: RenderPathDecision["path"], legacyLdrRoute: boolean, snapshot: AuraSceneSnapshot, options: AuraCreateAppOptions, search: string | null, policy: UrlOptionPolicy): AuraBloomFusion | "off" {
  const mode = parseBloomFusionOption(options.renderer, search, policy);
  if (!bloomFusionAllowed(quality) || path !== "hdr-msaa" || legacyLdrRoute) return "off";
  // A scope-"all" biome always contributes a bloom stage (its C-13 preset and bloom overrides, world/biomePost.ts).
  const hasBloom = groups.flatten(snapshot.nodes).some((node) => (node.kind === "effect" && node.effect === "bloom")
    || ((node.kind as string) === "biome" && ((node as { readonly scope?: string }).scope ?? "all") === "all"));
  return hasBloom ? mode : "off";
}

export interface AppRenderPath {
  readonly report: AuraRenderPathReport;
  /** Flags to hand the renderer; the app's own flags unchanged on the HDR path. */
  readonly flags: QrFlags;
  /**
   * True when this mount chose the direct path over the HDR one: the source then carries no
   * postprocess at all (no default tone-mapping chain), so the forward pass renders straight into
   * the canvas framebuffer and encodes in-shader.
   */
  readonly direct: boolean;
  /**
   * Warnings for `diagnostics().warnings`: ignored URL switches (RP-04, `QUALITY_URL_IGNORED:`) and what `safe-basic` does not
   * render (RP-06, `SAFE_BASIC_DROPS:`).
   */
  readonly warnings: readonly string[];
  /**
   * 6.0: the visual defaults (ambient occlusion, screen-space reflections, contact-hardening sun shadows, bloom, grade) this mount gets
   * for its quality mode, tier and `effects` opt-outs. A default that adds a post stage keeps `auto` off the direct path.
   */
  readonly visualDefaults?: ResolvedVisualDefaults;
}

const directPathCanvases = new WeakSet<object>();

/** Record (per canvas, per mount) that the direct path was chosen; read by the render-input and clear-colour code. */
export function setDirectRenderPath(canvas: object, direct: boolean): void {
  if (direct) directPathCanvases.add(canvas);
  else directPathCanvases.delete(canvas);
}

const fusedBloomCanvases = new WeakSet<object>();

/** Record (per canvas, per mount) that look-neutral bloom pass fusion is allowed: quality `auto` or `cinematic`, never `production`. */
export function setFusedBloomPasses(canvas: object, enabled: boolean): void {
  if (enabled) fusedBloomCanvases.add(canvas);
  else fusedBloomCanvases.delete(canvas);
}

export function isFusedBloomPasses(canvas: object | undefined): boolean {
  return canvas !== undefined && fusedBloomCanvases.has(canvas);
}

/** Record this mount's route on the canvas: whether it is direct, and whether bloom pass fusion is allowed (one predicate: `bloomFusionAllowed`). */
export function applyRenderPathToCanvas(canvas: object, renderPath: Pick<AppRenderPath, "direct" | "report">): void {
  setDirectRenderPath(canvas, renderPath.direct);
  if (renderPath.direct && renderPath.report.quality === "auto") autoDirectPathCanvases.add(canvas);
  else autoDirectPathCanvases.delete(canvas);
  setFusedBloomPasses(canvas, bloomFusionAllowed(renderPath.report.quality));
}

/** The device fields the fused bloom pyramid reads. */
export interface BloomFusionDevice {
  bloomFusedPasses?: boolean;
  bloomFusion?: BloomFusionConfig;
}

/**
 * Configure a freshly created render device for this canvas's route: fused bloom passes plus the selected mode when the mount
 * allowed fusion (`auto` / `cinematic`), nothing at all otherwise so `production` keeps the original pass sequence.
 */
export function configureBloomFusionDevice(device: BloomFusionDevice, canvas: object | undefined, rendererOptions: AuraCreateAppOptions["renderer"]): void {
  if (!isFusedBloomPasses(canvas)) return;
  device.bloomFusedPasses = true;
  device.bloomFusion = resolveBloomFusionConfig(parseBloomFusionOption(rendererOptions));
}

/**
 * Internal app member (a symbol, never part of the public surface): asks a plain-look app that is on the direct path to
 * mount again on the HDR target because `what` (an output change, an output overlay, a runtime effect, a transparent
 * material set at runtime) is drawn there. Returns true when the app is leaving or has left the direct path for the HDR
 * target (so the caller's request will be honoured there); false when nothing changes (not a plain-look app, or not on
 * the direct path).
 */
export const LEAVE_DIRECT_PATH = Symbol.for("a3d.renderPath.leaveDirect");

/** Call {@link LEAVE_DIRECT_PATH} on `app` when it has one. */
export function leaveDirectPath(app: object | undefined, what: string): boolean {
  const leave = (app as { [LEAVE_DIRECT_PATH]?: (what: string) => boolean } | undefined)?.[LEAVE_DIRECT_PATH];
  return typeof leave === "function" ? leave(what) : false;
}

const autoDirectPathCanvases = new WeakSet<object>();

/**
 * True when this mount chose the direct path under quality `auto` (not `safe-basic`, which always draws direct and keeps
 * the encode it always had). The plain look's neutral encode and its exit to the HDR target apply only here.
 */
export function isAutoDirectRenderPath(canvas: object | undefined): boolean {
  return canvas !== undefined && autoDirectPathCanvases.has(canvas);
}

export function isDirectRenderPath(canvas: object | undefined): boolean {
  return canvas !== undefined && directPathCanvases.has(canvas);
}

/*
 * 5.7.0: canvas MSAA follows the route. On the HDR / post route the scene draws into the multisampled HDR target and the only
 * draws into the canvas are full-screen triangles (OutputPass, the post chain's last pass, overlays), which cover every sample
 * of every pixel the same way, so a multisampled canvas resolves to the same bytes and only costs GPU time (about 0.57 ms of
 * 1.78 ms on the homepage hero, M4 Max). The direct and legacy LDR routes draw geometry straight into the canvas and keep it.
 *
 * Context attributes are fixed for the life of a canvas: a later mount on the same canvas gets the same context whatever it
 * asks for. So the first WebGL2 mount decides, and is recorded here; a later mount that would need canvas MSAA on a canvas
 * created without it is kept on the HDR target (`canvasMsaaDirectPathBlockers`), which multisamples on its own.
 */
const canvasContextMsaa = new WeakMap<object, boolean>();

/** Reason a mount on `canvas` cannot take the direct path: its WebGL2 context was created without MSAA. */
export const CANVAS_WITHOUT_MSAA_REASON = "canvas WebGL2 context was created without MSAA (an earlier HDR-route mount)";

/**
 * Pre-5.7.0 escape hatch: `?canvasmsaa=on` or `globalThis.__A3D_CANVAS_MSAA__ = "on"` (URL wins) creates every canvas with
 * MSAA again, for A/B runs. Read at mount.
 */
export function canvasMsaaForcedOn(search: string | null = typeof location !== "undefined" ? location.search : null): boolean {
  let value = (globalThis as { __A3D_CANVAS_MSAA__?: unknown }).__A3D_CANVAS_MSAA__;
  if (search) {
    const q = new URLSearchParams(search).get("canvasmsaa");
    if (q === "on" || q === "auto") value = q;
  }
  return value === "on";
}

/**
 * The `antialias` attribute to request for this mount's WebGL2 canvas context: false when every frame of the route goes
 * through an offscreen scene target (`A3D_QR_CORE_OUTPUT` on for this renderer: the HDR route, with or without post), true
 * on the direct and legacy LDR routes. A canvas that already holds a context reports what that context has.
 */
export function resolveCanvasAntialias(canvas: object | undefined, flags: QrFlags, search?: string | null): boolean {
  const existing = canvas === undefined ? undefined : canvasContextMsaa.get(canvas);
  if (existing !== undefined) return existing;
  if (canvasMsaaForcedOn(search)) return true;
  return !qrCoreOutputOn(flags);
}

/** Record the `antialias` attribute the first WebGL2 context on `canvas` was requested with (first record wins). */
export function recordCanvasContextMsaa(canvas: object, msaa: boolean): void {
  if (!canvasContextMsaa.has(canvas)) canvasContextMsaa.set(canvas, msaa);
}

/** Whether `canvas` holds a WebGL2 context this engine created, and requested with MSAA; undefined when none was recorded. */
export function canvasContextHasMsaa(canvas: object | undefined): boolean | undefined {
  return canvas === undefined ? undefined : canvasContextMsaa.get(canvas);
}

/** RP-01-style blocker: a canvas whose context was created without MSAA cannot take the direct path (it would draw aliased). */
export function canvasMsaaDirectPathBlockers(canvas: object | undefined): string[] {
  return canvasContextHasMsaa(canvas) === false ? [CANVAS_WITHOUT_MSAA_REASON] : [];
}

/*
 * RP-01 / RP-03: reasons, found after the path was chosen, why this canvas must leave the direct path. The direct-path decision
 * reads the authored snapshot, so it cannot see a GLB's own BLEND or transmission materials (known only once decoded) or a custom
 * post pass registered after mount. Each mount on the canvas reads these as extra blockers, so the re-mount takes the HDR target.
 */
const directPathVetoes = new WeakMap<object, Map<string, number>>();

/** Add a reason that keeps `canvas` off the direct path; returns a release function (reference counted per reason). */
export function vetoDirectPath(canvas: object, reason: string): () => void {
  let reasons = directPathVetoes.get(canvas);
  if (!reasons) directPathVetoes.set(canvas, (reasons = new Map()));
  reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const count = (reasons!.get(reason) ?? 1) - 1;
    if (count > 0) reasons!.set(reason, count);
    else reasons!.delete(reason);
  };
}

export function directPathVetoReasons(canvas: object | undefined): string[] {
  return canvas === undefined ? [] : [...(directPathVetoes.get(canvas)?.keys() ?? [])];
}

/** RP-01: decoded-material blockers of a mounted scene's GLB actors (their render items at the default placement). */
export function decodedModelDirectPathBlockers(actors: readonly { readonly actor: { collectRenderItems(): readonly DirectPathItemLike[] } }[], plainLook = false): string[] {
  if (actors.length === 0) return [];
  const items: DirectPathItemLike[] = [];
  for (const entry of actors) {
    try {
      items.push(...entry.actor.collectRenderItems());
    } catch {
      // An actor that cannot collect here is not evidence either way; the frame loop reports its own errors.
    }
  }
  const blockers = directPathItemBlockers(items);
  // Plain look: only generated programs carry its neutral curve; a GLB material drawn by another shader keeps the HDR target.
  if (plainLook) for (const reason of plainLookMaterialBlockers(items.map((item) => item.material))) if (!blockers.includes(reason)) blockers.push(reason);
  return blockers;
}

/**
 * Plain look: materials of a mounted scene (GLB actors and primitives) whose shader is not a generated program. Only
 * generated programs run the plain look's neutral curve on the direct path; any other shader would encode with its own
 * curve, so such a scene mounts on the HDR target. A material whose shader cannot be read counts as one of those.
 */
export function plainLookMaterialBlockers(materials: Iterable<unknown>): string[] {
  const blockers: string[] = [];
  for (const entry of materials) {
    if (entry === undefined || entry === null) continue;
    const material = entry as { readonly shaderKey?: unknown; readonly baseMaterial?: { readonly shaderKey?: unknown } };
    const shaderKey = material.baseMaterial?.shaderKey ?? material.shaderKey;
    if (typeof shaderKey === "string" && ALLOWLIST_PROGRAM_SHADERS.has(shaderKey)) continue;
    const reason = `plain look: material shader "${typeof shaderKey === "string" ? shaderKey : "unknown"}" has no neutral encode`;
    if (!blockers.includes(reason)) blockers.push(reason);
  }
  return blockers;
}

const decodedBlockers = new WeakMap<object, readonly string[]>();

/** Called by the mount once its GLBs are decoded (direct path only); read once by the frame loop through {@link takeDecodedDirectPathBlockers}. */
export function recordDecodedDirectPathBlockers(canvas: object, blockers: readonly string[]): void {
  if (blockers.length > 0) decodedBlockers.set(canvas, blockers);
  else decodedBlockers.delete(canvas);
}

export function takeDecodedDirectPathBlockers(canvas: object): readonly string[] {
  const blockers = decodedBlockers.get(canvas) ?? [];
  decodedBlockers.delete(canvas);
  return blockers;
}

/** Effects the forward pass draws itself; every other effect is a post pass or a frame contributor that reads the HDR target. */
const FORWARD_ONLY_EFFECTS: ReadonlySet<string> = new Set(["fog"]);
const DIRECT_SAFE_NODE_KINDS: ReadonlySet<string> = new Set(["model", "primitive", "group", "light", "environment", "interaction", "label"]);

/** Reasons this scene needs the HDR target. Conservative: anything not known to render identically on the direct path is listed. */
export function renderPathBlockers(snapshot: AuraSceneSnapshot, options: AuraCreateAppOptions): string[] {
  const blockers: string[] = [];
  // Plain look: the generated forward program runs the same Khronos PBR Neutral curve as the output pass, so the look
  // itself no longer needs the HDR target; only what another shader would encode differently does.
  if (isPlainDefaultOutput(options.output) && options.renderer?.output === undefined) for (const reason of plainLookDirectPathBlockers(snapshot.nodes)) blockers.push(reason);
  else if (options.output !== undefined || options.renderer?.output !== undefined) blockers.push("output options (tone mapping, exposure, dithering) are authored");
  if (options.renderer?.backend !== undefined && options.renderer.backend !== "webgl2") blockers.push(`backend ${String(options.renderer.backend)}`);
  if (typeof location !== "undefined" && /[?&](aura3d-tonemap|tm|aura3d-exp|exp)=/.test(location.search)) blockers.push("URL tone-mapping or exposure override");
  if (snapshot.backgroundToneMapped === false) blockers.push("background opts out of tone mapping");
  // RP-02: the background-image shader encodes with its own ACES fit (Narkowicz), not the r185 curve the direct path's forward
  // shader uses, so on the direct path the backdrop and the scene would be tone-mapped differently (linear 0.18 grey: 141 vs 127).
  if (snapshot.backgroundImage !== undefined) blockers.push("background image");
  for (const reason of nodeDirectPathBlockers(snapshot.nodes)) blockers.push(reason);
  return blockers;
}

/** Name prefix of the hidden FX pool nodes `createGame` appends to every game scene (`packages/game`, `fxPoolNodeName`). */
const GAME_FX_POOL_NODE_PREFIX = "a3g-fx-";

/**
 * What keeps a plain-look scene on the HDR target. The plain look's Khronos PBR Neutral curve exists on the direct path
 * only in the generated forward program, so anything another shader would write to the canvas is listed:
 *
 * - a visible environment background: the background shader encodes with its own filmic curve;
 * - a `createGame` scene: its juice overlays (flash, vignette, fade) are drawn by the output pass and its bursts by the
 *   effect passes, from the first hit on, so such a scene starts where it would end up.
 */
export function plainLookDirectPathBlockers(nodes: AuraSceneSnapshot["nodes"]): string[] {
  const blockers: string[] = [];
  for (const node of groups.flatten(nodes)) {
    if (node.kind === "environment") {
      const background = (node as { readonly background?: unknown }).background;
      if (background !== undefined && background !== false && !blockers.includes("plain look: visible environment background")) blockers.push("plain look: visible environment background");
    } else if (typeof (node as { readonly name?: unknown }).name === "string" && (node as { readonly name: string }).name.startsWith(GAME_FX_POOL_NODE_PREFIX)) {
      if (!blockers.includes("plain look: game scene (output-pass overlays and effect passes)")) blockers.push("plain look: game scene (output-pass overlays and effect passes)");
    }
  }
  return blockers;
}

/**
 * True when a material spec set at runtime needs the HDR target: the material conditions of
 * {@link nodeDirectPathBlockers} without the message list, for the per-change check of a direct-path app.
 */
export function materialNeedsHdrTarget(material: unknown): boolean {
  if (material === null || typeof material !== "object") return false;
  const m = material as { readonly kind?: unknown; readonly shader?: unknown; readonly transmission?: unknown; readonly alphaMode?: unknown; readonly transparent?: unknown; readonly blendEquation?: unknown; readonly blend?: unknown; readonly opacity?: unknown };
  return m.kind !== undefined || m.shader !== undefined || (typeof m.transmission === "number" && m.transmission > 0)
    || m.transparent === true || m.blendEquation !== undefined || m.alphaMode === "blend" || m.blend !== undefined || (typeof m.opacity === "number" && m.opacity < 1);
}

/**
 * The node-level part of {@link renderPathBlockers}: effects other than fog, node kinds the direct path does not draw, HDRI
 * environments, and custom, transmissive or transparent materials (authored, from the asset manifest, or overrides). Also used for
 * nodes added at runtime (RP-03).
 */
export function nodeDirectPathBlockers(nodes: AuraSceneSnapshot["nodes"]): string[] {
  const blockers: string[] = [];
  const seen = new Set<string>();
  const note = (message: string): void => {
    if (seen.has(message)) return;
    seen.add(message);
    blockers.push(message);
  };
  // `renderer.pathTrace` composites its image in the HDR post chain, which the direct path does not have.
  if (findPathTraceSpecs(nodes).some((spec) => spec.enabled)) note("renderer.pathTrace node");
  for (const node of groups.flatten(nodes)) {
    if (node.kind === "effect") {
      if (!FORWARD_ONLY_EFFECTS.has(node.effect)) note(`effect "${node.effect}"`);
      continue;
    }
    if (!DIRECT_SAFE_NODE_KINDS.has(node.kind)) {
      note(`${node.kind} node`);
      continue;
    }
    // A visible HDRI background is encoded by the environment-background shader's own (different) filmic curve.
    if (node.kind === "environment" && node.environment === "hdri") note("hdri environment");
    if (node.kind !== "model" && node.kind !== "primitive") continue;
    if (node.kind === "model") for (const reason of modelAssetBlockers(node)) note(reason);
    const material = node.material;
    if (!material) continue;
    if (material.kind !== undefined) note(`${material.kind} material`);
    if (material.shader !== undefined) note(`shader material "${material.shader}"`);
    if (typeof material.transmission === "number" && material.transmission > 0) note("transmission material");
    // Blending happens after the in-shader encode on the direct path (display space) but before it on the HDR path (linear).
    if (material.transparent === true || material.blendEquation !== undefined || material.alphaMode === "blend" || material.blend !== undefined || (typeof material.opacity === "number" && material.opacity < 1)) note("transparent material");
  }
  return blockers;
}

/**
 * RP-01: material facts the asset manifest records for a typed GLB (`metadata.materialMetadata`, written by `aura3d assets add`
 * and `assets typegen`), plus `materialOverrides` opacity. A BLEND or partly transparent material blends after the in-shader encode
 * on the direct path. Transmission is not in the manifest; the mount catches it after decode (`decodedModelDirectPathBlockers`).
 */
function modelAssetBlockers(node: AuraModelNode): string[] {
  const reasons: string[] = [];
  const facts = (node.asset?.metadata as { readonly materialMetadata?: unknown } | undefined)?.materialMetadata;
  if (Array.isArray(facts)) {
    const transparent = facts.some((fact: { alphaMode?: unknown; opacity?: unknown } | null) =>
      fact !== null && typeof fact === "object"
      // glTF ignores base-colour alpha on OPAQUE and MASK materials, so opacity counts only when no alpha mode was recorded.
      && (typeof fact.alphaMode === "string" ? fact.alphaMode.toUpperCase() === "BLEND" : typeof fact.opacity === "number" && fact.opacity < 1));
    if (transparent) reasons.push("model asset has a transparent (BLEND) material");
  }
  if (node.materialOverrides?.some((override) => override.transparent === true || override.blendEquation !== undefined || (typeof override.opacity === "number" && override.opacity < 1))) reasons.push("transparent material override");
  return reasons;
}

function requestedQuality(options: AuraCreateAppOptions, search: string | null, policy: UrlOptionPolicy): AuraQualityMode | undefined {
  let fromOptions: AuraQualityMode | undefined;
  if (options.quality !== undefined) {
    if (!isQualityMode(options.quality)) {
      throw new Error(`QUALITY_OPTION_INVALID:quality=${String(options.quality)} (expected auto|production|safe-basic|cinematic)`);
    }
    fromOptions = options.quality;
  }
  // `?aura3d-render=<mode>` wins over the option (like `?aura3d-quality=`): compare a page's two render paths without a rebuild.
  // RP-04: a typo there warns and keeps the code option (strict apps still throw).
  const fromUrl = search ? new URLSearchParams(search).get("aura3d-render") : null;
  if (fromUrl !== null) {
    if (isQualityMode(fromUrl)) return fromUrl;
    ignoreInvalidUrlValue(`?aura3d-render=${fromUrl} (expected auto|production|safe-basic|cinematic); using "${fromOptions ?? "auto"}"`, policy);
  }
  // `renderer.qualityProfile` is a deprecated pixel-ratio/draw-budget preset, not a pipeline request.
  return fromOptions;
}

export interface ResolveAppRenderPathContext {
  /** URL query to read the debug switches from; defaults to `location.search`. */
  readonly search?: string | null;
  /** Reasons found after mount that keep this canvas off the direct path (see {@link vetoDirectPath}). */
  readonly extraBlockers?: readonly string[];
}

export function resolveAppRenderPath(snapshot: AuraSceneSnapshot, options: AuraCreateAppOptions, flags: QrFlags, context: ResolveAppRenderPathContext = {}): AppRenderPath {
  const search = context.search !== undefined ? context.search : typeof location !== "undefined" ? location.search : null;
  const warnings: string[] = [];
  const policy: UrlOptionPolicy = { strict: options.strict ?? flags.on("A3D_QR_STRICT"), warnings };
  const quality = requestedQuality(options, search, policy) ?? "auto";
  const visualDefaults = resolveVisualDefaults({ quality, options, search });
  if (!qrCoreOutputOn(flags)) {
    const explicit = flags.values.A3D_QR_CORE_OUTPUT !== undefined;
    return {
      report: { path: "direct", quality, reason: explicit ? "A3D_QR_CORE_OUTPUT is off: legacy LDR route" : "A3D_QR_CORE is off: legacy LDR route (its own post chain is kept)", bloomFusion: reportedBloomFusion(quality, "direct", true, snapshot, options, search, policy) },
      flags,
      direct: false,
      warnings,
      visualDefaults
    };
  }
  if (flags.values.A3D_QR_CORE_OUTPUT !== undefined) {
    return { report: { path: "hdr-msaa", quality, reason: "A3D_QR_CORE_OUTPUT is set explicitly", bloomFusion: reportedBloomFusion(quality, "hdr-msaa", false, snapshot, options, search, policy) }, flags, direct: false, warnings, visualDefaults };
  }
  // RP-06: blockers are computed for safe-basic too, so what it does not render is named instead of dropped silently.
  // 6.0: a default post stage (AO, SSR) needs the HDR target; `effects: false` (or `safe-basic`) keeps the direct path.
  const blockers = quality === "auto" || quality === "safe-basic"
    ? [...new Set([...renderPathBlockers(snapshot, options), ...visualDefaultsDirectPathBlockers(visualDefaults), ...(context.extraBlockers ?? [])])]
    : [];
  // The plain look's neutral curve lives in the generated forward program; with the generator off the legacy shaders would encode.
  if (quality === "auto" && isPlainDefaultOutput(options.output) && options.renderer?.output === undefined && !qrCoreGeneratorOn(flags)) {
    blockers.push("plain look: generated programs are off (A3D_QR_CORE_GENERATOR)");
  }
  const decision = resolveRenderPath({ quality, blockers });
  if (quality === "safe-basic" && blockers.length > 0) {
    warnings.push(`SAFE_BASIC_DROPS: quality "safe-basic" renders on the direct path, which has no post chain or HDR target, so these are not rendered: ${blockers.join("; ")}. Use quality "auto" or "production" to keep them.`);
  }
  return {
    report: { path: decision.path, quality: decision.quality, reason: decision.reason, bloomFusion: reportedBloomFusion(decision.quality, decision.path, false, snapshot, options, search, policy) },
    flags: decision.path === "direct" ? withDirectPath(flags) : flags,
    direct: decision.path === "direct",
    warnings,
    visualDefaults
  };
}

/**
 * Whether the WebGL drawing buffer must survive presentation: capture and
 * evidence runs read the canvas after the frame was presented. An explicit
 * `preserveDrawingBuffer` option wins; otherwise `?capture=1` / `?qa=1`.
 */
export function wantsPreservedDrawingBuffer(
  options: Pick<AuraCreateAppOptions, "preserveDrawingBuffer">,
  search: string | null = typeof location !== "undefined" ? location.search : null
): boolean {
  if (typeof options.preserveDrawingBuffer === "boolean") return options.preserveDrawingBuffer;
  if (!search) return false;
  const params = new URLSearchParams(search);
  const on = (key: string): boolean => {
    const raw = params.get(key);
    return raw !== null && raw !== "0" && raw.toLowerCase() !== "false";
  };
  return on("capture") || on("qa");
}
