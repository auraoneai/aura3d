// PRD-15 Phase 3 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.

import type { AuraAssetRef, AuraMaterialSpec, AuraCreateAppRendererOptions, AuraRendererDiagnosticReport, AuraSceneSnapshot, AuraBackend, AuraDiagnostics, AuraAssetProvenance, AuraAssetLoadState, AuraSceneEvidence } from "./nodes/types.js";
import type { LabelTelemetry, TextBucketSummary } from "./LabelTelemetry.js";
import type { ProjectedLabel } from "./WorldLabelRenderer.js";
import { AuraRuntimeError } from "./app/errors.js";
import { collectAuraSceneEvidence } from "./sceneEvidence.js";
import { createRendererDiagnosticReport } from "./rendererDiagnostics.js";
import { formatShaderFailure, getShaderFailures, type ShaderFailureRecord } from "@aura3d/rendering";
import { assertBuiltinModelFormatMetadata, findBuiltinModelFormat } from "@aura3d/assets/runtime";

import { sanitizeDiagnosticReport, sanitizeDiagnosticValue } from "./sanitizeDiagnostics.js";
import { resolveAssetVariant } from "../production-runtime/actor/assetVariant.js";
export { formatDiagnosticError, sanitizeDiagnosticText, sanitizeDiagnosticValue } from "./sanitizeDiagnostics.js";

export function resolveAssetManifestHash(asset: AuraAssetRef): string | undefined {
  if (typeof asset.hash === "string" && asset.hash.length > 0) return asset.hash;
  const sha256 = (asset as { readonly sha256?: string }).sha256;
  if (typeof sha256 === "string" && sha256.length > 0) return sha256;
  return undefined;
}

export function formatSkippedInlineModelWarning(node: { readonly name?: string; readonly asset: AuraAssetRef }): string {
  return `Model node "${node.name ?? node.asset.id}" (asset "${node.asset.id}") has no manifest hash/sha256 and was skipped by the production GLTF bridge`;
}

/**
 * Validates every model / splat / volume asset of `snapshot` and appends its load state to `assets`.
 * `variant` (C-17 `createAuraApp({ assets: { variant } })`) records the file each model loads in
 * `assets[i].url` / `assets[i].variant`, and pushes one `ASSET_VARIANT_*` message per asset to `warnings`
 * when the variant falls back or loads against a first-load digest pin (`ASSET_VARIANT_DIGEST_PINNED`; the same
 * rule `createTypedGLBActor` applies).
 */
export function validateSceneAssets(
  snapshot: AuraSceneSnapshot,
  assets: AuraAssetLoadState[],
  formatRegistry?: import("@aura3d/assets").FormatRegistry,
  variant?: import("../contracts/assets.js").AuraAssetsOption["variant"],
  warnings?: string[]
): void {
  const variantWarned = new Set<string>();
  const pending = [...snapshot.nodes].reverse();
  while (pending.length) {
    const node = pending.pop()!;
    if (node.kind === "group") {
      for (let index = node.children.length - 1; index >= 0; index -= 1) pending.push(node.children[index]!);
      continue;
    }
    if (node.kind !== "model" && node.kind !== "gaussian-splat" && node.kind !== "scalar-volume") continue;
    const asset = node.asset;
    if (!asset.url && !asset.optional) {
      throw new AuraRuntimeError(
        "missing-asset",
        node.kind === "model"
          ? `Aura3D asset "${asset.id}" is missing a URL. Suggested fix: run aura3d assets add ./asset.glb --name ${asset.id}.`
          : `Aura3D asset "${asset.id}" is missing a URL. Suggested fix: admit the asset with aura3d assets add --name ${asset.id}.`
      );
    }
    if (asset.type === "model" && asset.url && !["glb", "gltf"].includes(asset.format.toLowerCase())) {
      // Formats Aura3D parses itself need no registry; their parser loads on first use.
      const builtin = formatRegistry ? undefined : findBuiltinModelFormat(asset.format);
      if (!formatRegistry && !builtin) {
        throw new AuraRuntimeError(
          "failed-glb-load",
          `Aura3D model "${asset.id}" uses unsupported format "${asset.format}". Suggested fix: export GLB/glTF or add an explicit loader before using model(assets.${asset.id}).`
        );
      }
      if (builtin) assertBuiltinModelFormatMetadata(builtin, asset.formatMetadata);
      const selection = { format: asset.format, formatMetadata: asset.formatMetadata };
      const adapter = formatRegistry?.select({ url: asset.url, format: asset.format }, selection);
      if (adapter && !adapter.buildGLTFResources) {
        throw new AuraRuntimeError("failed-glb-load", `Native model adapter "${adapter.id}" cannot build Aura3D model resources.`);
      }
    }
    const resolvedHash = resolveAssetManifestHash(asset);
    const selected = node.kind === "model" && asset.url ? resolveAssetVariant(asset, variant) : undefined;
    if (selected?.warning && warnings && !variantWarned.has(asset.id)) {
      variantWarned.add(asset.id);
      if (!warnings.includes(selected.warning.message)) warnings.push(selected.warning.message);
    }
    assets.push({
      id: asset.id,
      type: asset.type,
      url: selected?.url ?? asset.url,
      ...(selected ? { variant: selected.used } : {}),
      status: asset.url ? "ready" : "optional-missing",
      provenance: createAssetProvenance(asset),
      ...(resolvedHash ? { hash: resolvedHash } : {}),
      message: asset.url ? undefined : "Optional placeholder asset has no URL yet."
    });
    if (node.kind === "model") validateMaterialTexture(node.material);
  }
}

/** An absolute URL on another origin. `new URL("./robot.glb", import.meta.url).href` names the page's own origin. */
function isRemoteUrl(url: string): boolean {
  if (!/^https?:\/\//i.test(url)) return false;
  const origin = (globalThis as { readonly location?: { readonly origin?: string } }).location?.origin;
  if (!origin || origin === "null") return true;
  try { return new URL(url).origin !== origin; } catch { return true; }
}

export function createAssetProvenance(asset: AuraAssetRef): AuraAssetProvenance {
  const remote = isRemoteUrl(asset.url);
  const resolvedHash = resolveAssetManifestHash(asset);
  /*
   * A deployment may rewrite the URL of a generated manifest asset to an
   * immutable external asset host (for example, GitHub media or an object
   * store) so the site bundle does not need to carry every GLB.  URL location
   * is therefore not a sufficient trust signal: the manifest identity is the
   * typed ref's kind/id/hash plus durable source-path provenance.  Keep
   * `unsafeModelUrl(...)` blocked by its sentinel id, and do not bless an
   * arbitrary remote object that merely happens to carry a hash.
   */
  const manifestPaths = [
    asset.metadata?.provenance?.sourcePath,
    asset.metadata?.sourcePath,
    asset.metadata?.outputPath,
    asset.metadata?.provenance?.outputPath
  ];
  // Engine-bundled assets (`builtInCharacterAssets`) are hash-addressed and served from the package itself.
  const isEngineBuiltIn = asset.metadata?.provenance?.builtIn === true;
  const hasDurableManifestProvenance = asset.kind === "aura-asset-ref"
    && asset.id !== "unsafe"
    && typeof resolvedHash === "string"
    && resolvedHash.length > 0
    && (isEngineBuiltIn || manifestPaths.some((value) =>
      typeof value === "string" && value.replaceAll("\\", "/").startsWith("public/aura-assets/")
    ));
  const trustedManifestAsset = !remote || hasDurableManifestProvenance;
  // `model.unverifiedUrl(url)`: the developer chose to load this URL with no SHA-256. It is reported as an
  // unverified URL (never as a typed manifest asset) and carries the opt-in so the renderer loads it.
  const unverifiedOptIn = asset.type === "model" && asset.unverifiedUrl === true && asset.id !== "unsafe";
  const source = asset.id === "unsafe" || !trustedManifestAsset
    ? "unsafe-url"
    : resolvedHash
      ? "typed-aura-assets-manifest"
      : unverifiedOptIn ? "unsafe-url" : "inline-definition";
  return {
    source,
    id: asset.id,
    url: asset.url,
    ...(resolvedHash ? { hash: resolvedHash } : {}),
    ...(asset.bounds ? { bounds: asset.bounds } : {}),
    ...(unverifiedOptIn && source === "unsafe-url" ? { unverifiedOptIn: true as const } : {})
  };
}

/**
 * Models the production renderer loads: typed manifest assets (SHA-256 checked) and models declared with
 * `model.unverifiedUrl(url)`. Every other raw or inline model stays blocked.
 */
export function isBridgeLoadableModelAsset(asset: AuraAssetRef): boolean {
  const provenance = createAssetProvenance(asset);
  return provenance.source === "typed-aura-assets-manifest" || provenance.unverifiedOptIn === true;
}

function validateMaterialTexture(materialSpec?: AuraMaterialSpec): void {
  const texture = materialSpec?.texture;
  // Live texture handles are validated by their backing texture and renderer;
  // the image-format check below applies only to admitted asset references.
  if (!texture || texture.kind === "aura-texture-ref") return;
  if (!["png", "jpg", "jpeg", "webp", "ktx2"].includes(texture.format)) {
    throw new AuraRuntimeError(
      "unsupported-texture",
      `Aura3D texture asset "${texture.id}" uses unsupported format "${texture.format}". Suggested fix: use png, jpg, jpeg, webp, or ktx2 textures.`
    );
  }
}

export interface MutableDiagnostics {
  backend: AuraBackend;
  fps: number;
  drawCalls: number;
  renderSize: [number, number];
  assets: AuraAssetLoadState[];
  evidence: AuraSceneEvidence;
  renderer: AuraRendererDiagnosticReport;
  renderPath?: AuraDiagnostics["renderPath"];
  visualDefaults?: AuraDiagnostics["visualDefaults"];
  rendererMount?: AuraDiagnostics["rendererMount"];
  warnings: string[];
  errors: string[];
  /**
   * Last projected label set.
   *
   * Reported as diagnostics so a test can assert a callout was *placed on screen*
   * rather than merely present in the scene graph. Counting label nodes is what
   * let every production callout go missing while reports stayed green.
   */
  labels?: readonly ProjectedLabel[];
  labelTelemetry?: LabelTelemetry;
  textBuckets?: TextBucketSummary;
  /** GU47 E-D (ED-7): the device's triangles drawn last frame (every pass); set lazily by the mounted frame loop. */
  triangles?: number;
  /** GU47 E-D (ED-7): the device's live texture bytes; set lazily by the mounted frame loop. */
  textureBytes?: number;
}

/** GU47 E-D (ED-7): the two device counters `app.diagnostics()` reports (`RenderDeviceDiagnostics.triangles/textureBytes`). */
export interface DeviceFrameCounters {
  readonly triangles?: number;
  readonly textureBytes?: number;
}

/**
 * GU47 E-D (ED-7): reads the counters off the mounted lane Renderer (`controller.auraRenderer.device`); `undefined` when
 * the backend exposes no device diagnostics (headless, mocks).
 */
export function deviceFrameCounters(auraRenderer: unknown): DeviceFrameCounters | undefined {
  const device = (auraRenderer as { readonly device?: { getDiagnostics?(): unknown } } | null | undefined)?.device;
  const diagnostics = device?.getDiagnostics?.() as { readonly triangles?: unknown; readonly textureBytes?: unknown } | undefined;
  if (!diagnostics) return undefined;
  return {
    ...(typeof diagnostics.triangles === "number" ? { triangles: diagnostics.triangles } : {}),
    ...(typeof diagnostics.textureBytes === "number" ? { textureBytes: diagnostics.textureBytes } : {})
  };
}

export interface LazyFrameDiagnostics {
  /** A frame completed: the next read of `renderer` / `evidence` recomputes them. */
  invalidate(): void;
  /** Materialize both as plain values and detach (the renderer is about to be disposed). */
  freeze(): void;
}

/**
 * Per-frame diagnostics without per-frame cost.
 *
 * `renderer` (a full diagnostics report) and `evidence` (a scene walk) used to be rebuilt after every
 * rendered frame although they are only read by `app.diagnostics()`, the overlay and route markers.
 * Here they are computed on first read after a frame and cached until the next frame, so a frame
 * that nobody inspects pays nothing. While an async frame is pending the last value is served, the
 * same "previous completed frame" the eager version exposed. Assigning to either property overrides
 * the cached value until the next frame, so callers that write them keep working.
 */
export function bindLazyFrameDiagnostics(
  state: MutableDiagnostics,
  sources: {
    readonly renderer: () => AuraRendererDiagnosticReport;
    readonly evidence: () => AuraSceneEvidence;
    readonly busy: () => boolean;
    /** GU47 E-D (ED-7): the device's triangle / texture-byte counters (one device read per inspected frame). */
    readonly deviceCounters?: () => DeviceFrameCounters | undefined;
  }
): LazyFrameDiagnostics {
  let rendererValue = state.renderer;
  let evidenceValue = state.evidence;
  let rendererFresh = true;
  let evidenceFresh = true;
  let countersValue: DeviceFrameCounters | undefined;
  let countersFresh = false;
  const deviceCounters = sources.deviceCounters;
  const counters = (): DeviceFrameCounters | undefined => {
    if (!countersFresh && !sources.busy() && deviceCounters) { countersValue = deviceCounters(); countersFresh = true; }
    return countersValue;
  };
  if (deviceCounters) {
    for (const field of ["triangles", "textureBytes"] as const) {
      Object.defineProperty(state, field, {
        configurable: true,
        enumerable: true,
        get: () => { const value = counters()?.[field]; return typeof value === "number" && Number.isFinite(value) ? value : undefined; },
        // Like `renderer` / `evidence`: a write overrides the counter until the next frame.
        set: (value: number | undefined) => { countersValue = { ...counters(), [field]: value }; countersFresh = true; }
      });
    }
  }
  Object.defineProperty(state, "renderer", {
    configurable: true,
    enumerable: true,
    get: () => {
      if (!rendererFresh && !sources.busy()) { rendererValue = sources.renderer(); rendererFresh = true; }
      return rendererValue;
    },
    set: (value: AuraRendererDiagnosticReport) => { rendererValue = value; rendererFresh = true; }
  });
  Object.defineProperty(state, "evidence", {
    configurable: true,
    enumerable: true,
    get: () => {
      if (!evidenceFresh && !sources.busy()) { evidenceValue = sources.evidence(); evidenceFresh = true; }
      return evidenceValue;
    },
    set: (value: AuraSceneEvidence) => { evidenceValue = value; evidenceFresh = true; }
  });
  return {
    invalidate() { rendererFresh = false; evidenceFresh = false; countersFresh = false; },
    freeze() {
      const finalRenderer = state.renderer;
      const finalEvidence = state.evidence;
      Object.defineProperty(state, "renderer", { configurable: true, enumerable: true, writable: true, value: finalRenderer });
      Object.defineProperty(state, "evidence", { configurable: true, enumerable: true, writable: true, value: finalEvidence });
      if (deviceCounters) {
        const finalTriangles = state.triangles;
        const finalTextureBytes = state.textureBytes;
        Object.defineProperty(state, "triangles", { configurable: true, enumerable: true, writable: true, value: finalTriangles });
        Object.defineProperty(state, "textureBytes", { configurable: true, enumerable: true, writable: true, value: finalTextureBytes });
      }
    }
  };
}

export function createInitialDiagnostics(snapshot: AuraSceneSnapshot, rendererOptions?: AuraCreateAppRendererOptions): MutableDiagnostics {
  return {
    backend: "headless",
    fps: 0,
    drawCalls: 0,
    renderSize: [0, 0],
    assets: [],
    evidence: collectAuraSceneEvidence(snapshot),
    renderer: createRendererDiagnosticReport(snapshot, undefined, rendererOptions),
    warnings: snapshot.nodes.length === 0 ? ["Scene contains no renderable nodes. Add model(assets.assetId) or primitives.box()."] : [],
    errors: []
  };
}

/**
 * Strict mode: the renderer throws a `CUSTOM_SHADER_*` device error; surface it as the named engine error.
 * Non-strict failures never throw: they are listed in `diagnostics().shaderFailures` and `errors`.
 */
export function rethrowShaderFailure(error: unknown): never {
  const code = (error as { readonly code?: string } | null)?.code;
  if (typeof code === "string" && code.startsWith("CUSTOM_SHADER_")) {
    throw new AuraRuntimeError("custom-shader-compile-failed", (error as Error).message, { cause: error });
  }
  throw error;
}

export function snapshotDiagnostics(value: MutableDiagnostics, shaderFailureStore?: Parameters<typeof getShaderFailures>[0]): AuraDiagnostics {
  const shaderFailures: readonly ShaderFailureRecord[] = getShaderFailures(shaderFailureStore);
  const report: AuraDiagnostics = {
    backend: value.backend,
    fps: value.fps,
    drawCalls: value.drawCalls,
    renderSize: value.renderSize,
    assets: [...value.assets],
    evidence: value.evidence,
    renderer: value.renderer,
    ...(value.renderPath ? { renderPath: value.renderPath } : {}),
    ...(value.visualDefaults ? { visualDefaults: value.visualDefaults } : {}),
    // Spread so the live `debug.validationErrors` getter is read now (the sanitizer skips accessors).
    ...(value.rendererMount ? { rendererMount: { ...value.rendererMount, ...(value.rendererMount.debug ? { debug: { ...value.rendererMount.debug } } : {}),
      ...(value.rendererMount.msaa ? { msaa: { ...value.rendererMount.msaa } } : {}) } } : {}),
    warnings: [...value.warnings],
    errors: shaderFailures.length > 0 ? [...value.errors, ...shaderFailures.map(formatShaderFailure)] : [...value.errors],
    ...(shaderFailures.length > 0 ? { shaderFailures } : {}),
    ...(value.labels ? { labels: value.labels } : {}),
    ...(value.labelTelemetry ? { labelTelemetry: value.labelTelemetry } : {}),
    ...(value.textBuckets ? { textBuckets: value.textBuckets } : {}),
    ...(value.triangles !== undefined ? { triangles: value.triangles } : {}),
    ...(value.textureBytes !== undefined ? { textureBytes: value.textureBytes } : {})
  };
  // Each section receives a separate budget so a large scene/evidence report
  // cannot suppress later warnings or errors.
  const sanitized = Object.fromEntries(Object.entries(report).map(([key, entry]) => [key, key === "renderer" && entry ? sanitizeDiagnosticReport(entry as object) : sanitizeDiagnosticValue(entry)])) as unknown as AuraDiagnostics;
  // Runtime warnings and pass diagnostics can consume the renderer budget
  // before the asynchronous HDRI state. Isolate that section without invoking
  // accessors or relaxing the bounds on the main renderer report.
  if (report.renderer && sanitized.renderer && typeof sanitized.renderer === "object") {
    const environment = Object.getOwnPropertyDescriptor(report.renderer, "environment");
    if (environment && "value" in environment) {
      return { ...sanitized, renderer: {
        ...sanitized.renderer,
        environment: sanitizeDiagnosticValue(environment.value) as AuraRendererDiagnosticReport["environment"]
      } };
    }
  }
  return sanitized;
}
