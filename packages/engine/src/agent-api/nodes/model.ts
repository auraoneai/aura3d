// PRD-15 Phase 3 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.

import type { AuraAssetDefinition, AuraAssetRef, AuraModelFormat, AuraModelOptions, AuraModelNode } from "./types.js";
import { AuraNodeBuilder } from "./builder.js";
import { defineAuraAssets } from "./assets.js";
import { material } from "./material.js";
import { lazyNamespace } from "../lazyNamespace.js";
import { formatIgnoredOptions, unreadOptionKeys } from "./optionDiagnostics.js";
import { currentWorkerAssets } from "@aura3d/core";
import { assertValidPivot } from "../pivotGuard.js";

/**
 * Every top-level option `model()` reads, plus the transform extras it forwards to the node
 * (the render path reads `renderOrder`, `frustumCulled`, `layers`, `userData`; the scene graph
 * reads `rotationOrder`, `quaternion`). LOD and collider settings are retained on the
 * model snapshot; the renderer and physics bridge consume them independently.
 */
export const MODEL_OPTION_KEYS: readonly string[] = [
  "name", "position", "pivot", "rotation", "scale", "lookAt", "rotationOrder", "quaternion",
  "renderOrder", "frustumCulled", "layers", "userData",
  "material", "castShadow", "receiveShadow", "visible", "role", "scaleMode",
  "targetHeight", "targetMaxDimension", "targetLength", "physics", "hiddenNodeNames",
  "nodeTransforms", "materialOverrides", "variant", "wrinkle", "lod", "collider",
  "embeddedLights"
];

/** Builder label and readable keys for the OPTION_IGNORED note; `instances.model` passes its own. */
export interface ModelOptionGuard {
  readonly builder: string;
  readonly validKeys: readonly string[];
}

function modelIgnoredOptions(options: AuraModelOptions, guard: ModelOptionGuard): { readonly ignoredOptions?: readonly string[] } {
  const all = unreadOptionKeys(options, guard.validKeys);
  return all.length === 0 ? {} : { ignoredOptions: [formatIgnoredOptions(guard.builder, all, guard.validKeys)] };
}

function modelOptionError(message: string): never {
  const error = new Error(`MODEL_OPTION_UNSUPPORTED: ${message}`);
  Object.assign(error, { code: "MODEL_OPTION_UNSUPPORTED" });
  throw error;
}

function validateModelOptions(asset: AuraAssetRef<"model">, options: AuraModelOptions): void {
  validateModelColliderOption(asset, options);
  const lod = options.lod;
  if (lod !== undefined && lod !== false && lod !== "auto") {
    if (!lod || typeof lod !== "object" || "levels" in lod) {
      modelOptionError("model.lod accepts false, 'auto', or an MSFT_lod policy with bias and crossFadeSeconds; use distanceLod for authored primitive levels");
    }
    for (const key of Object.keys(lod)) {
      if (key !== "bias" && key !== "crossFadeSeconds") modelOptionError(`unknown model.lod field '${key}'`);
    }
    if (lod.bias !== undefined && (!Number.isFinite(lod.bias) || lod.bias <= 0)) {
      modelOptionError("model.lod.bias must be a finite positive number");
    }
    if (lod.crossFadeSeconds !== undefined && (!Number.isFinite(lod.crossFadeSeconds) || lod.crossFadeSeconds < 0)) {
      modelOptionError("model.lod.crossFadeSeconds must be a finite non-negative number");
    }
  }
}

/** `collider` is shared by model() and instances.model() (one bounds collider per instance there). */
function validateModelColliderOption(asset: AuraAssetRef<"model">, options: AuraModelOptions): void {
  const collider = options.collider;
  if (collider !== undefined && collider !== false && collider !== "auto" && collider !== "bounds") {
    modelOptionError("model.collider accepts false, 'auto', or 'bounds'");
  }
  if (collider === "auto" && asset.colliderUrl) {
    modelOptionError("model.collider 'auto' cannot load a collider sidecar in the synchronous scene physics bridge; use 'bounds' or an explicit physics shape");
  }
  if (collider && options.physics && (options.physics.shape !== undefined || options.physics.halfExtents !== undefined || options.physics.radius !== undefined || options.physics.halfHeight !== undefined)) {
    modelOptionError("model.collider cannot be combined with an explicit physics shape");
  }
}


export function model<TAsset extends AuraAssetRef<"model">>(
  asset: TAsset,
  options: AuraModelOptions = {}
): AuraNodeBuilder<AuraModelNode> {
  return buildModel(asset, options, { builder: "model", validKeys: MODEL_OPTION_KEYS });
}

/** `model()` with the OPTION_IGNORED label and key list of the calling builder. */
export function buildModel<TAsset extends AuraAssetRef<"model">>(
  asset: TAsset,
  options: AuraModelOptions,
  guard: ModelOptionGuard
): AuraNodeBuilder<AuraModelNode> {
  assertValidPivot(options.pivot);
  const pivot = options.pivot === undefined ? undefined : [...options.pivot] as [number, number, number];
  // instances.model has its own per-instance LOD contract; do not reinterpret it
  // as an imported-model MSFT_lod policy.
  if (guard.builder === "model") validateModelOptions(asset, options);
  else if (guard.builder === "instances.model") validateModelColliderOption(asset, options);
  const colliderBuilder = guard.builder === "model" || guard.builder === "instances.model";
  const embedded = options.embeddedLights;
  if (embedded !== undefined && typeof embedded !== "boolean" && embedded !== "additive" && embedded !== "replace") {
    if (!embedded || typeof embedded !== "object" || !["replace", "additive"].includes(embedded.mode)
      || Object.keys(embedded).some((key) => key !== "mode" && key !== "shadows")) {
      modelOptionError("model.embeddedLights accepts true or false, additive, replace, or a mode with shadow selectors");
    }
    if (embedded.shadows !== undefined && (!Array.isArray(embedded.shadows) || embedded.shadows.some((selector) =>
      !selector || typeof selector !== "object" || !Object.hasOwn(selector, "light") ||
      Object.entries(selector).some(([key, value]) => !["light", "node", "instance"].includes(key)
        || typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)))) {
      modelOptionError("model.embeddedLights.shadows requires non-negative light indices with optional node and instance indices");
    }
  }
  const ignored = modelIgnoredOptions(options, guard);
  return new AuraNodeBuilder({
    kind: "model",
    asset,
    name: options.name,
    position: options.position,
    ...(pivot === undefined ? {} : { pivot }),
    rotation: options.rotation,
    scale: options.scale,
    lookAt: options.lookAt,
    // Transform extras, as `primitive()` forwards them; spread only when set so node JSON is unchanged otherwise.
    ...(options.rotationOrder !== undefined ? { rotationOrder: options.rotationOrder } : {}),
    ...(options.quaternion !== undefined ? { quaternion: options.quaternion } : {}),
    ...(options.renderOrder !== undefined ? { renderOrder: options.renderOrder } : {}),
    ...(options.frustumCulled !== undefined ? { frustumCulled: options.frustumCulled } : {}),
    ...(options.layers !== undefined ? { layers: options.layers } : {}),
    ...(options.userData !== undefined ? { userData: options.userData } : {}),
    ...ignored,
    material: options.material,
    castShadow: options.castShadow ?? true,
    receiveShadow: options.receiveShadow ?? true,
    visible: options.visible ?? true,
    role: options.role,
    scaleMode: options.scaleMode,
    targetHeight: options.targetHeight,
    targetMaxDimension: options.targetMaxDimension,
    targetLength: options.targetLength,
    physics: options.physics ?? (colliderBuilder && options.collider ? { type: "static" } : undefined),
    hiddenNodeNames: options.hiddenNodeNames,
    ...(options.nodeTransforms !== undefined ? { nodeTransforms: options.nodeTransforms } : {}),
    ...(options.materialOverrides !== undefined ? { materialOverrides: options.materialOverrides } : {}),
    ...(options.variant !== undefined ? { variant: options.variant } : {}),
    ...(guard.builder === "model" && options.lod !== undefined ? { lod: options.lod } : {}),
    ...(colliderBuilder && options.collider !== undefined ? { collider: options.collider } : {}),
    wrinkle: options.wrinkle,
    ...(colliderBuilder && embedded ? { embeddedLights: embedded } : {})
  });
}

/** Options of `model.unverifiedUrl(url, options)`. Every field is optional. */
export interface AuraUnverifiedModelUrlOptions {
  /** Asset id shown in diagnostics and used as the default node id. Default: the file name plus a short URL fingerprint. */
  readonly id?: string;
  /** File format when the URL has no extension (a `blob:` or signed URL). Default: the URL extension, else `"glb"`. */
  readonly format?: AuraModelFormat;
  /** Fetch policy for the model and its dependencies: headers, credentials, allowed origins, byte limit. */
  readonly request?: AuraAssetDefinition["request"];
  /** Authored size in metres, used by `scaleMode` fitting before the file has loaded. */
  readonly bounds?: AuraAssetDefinition["bounds"];
  /** Clip names inside the file, for `AnimationController` and tooling. */
  readonly animations?: readonly string[];
  /** License text carried in the asset metadata. Default `"unknown"`. */
  readonly license?: string;
}

const UNVERIFIED_URL_SCHEME = /^(?:https?:|blob:|data:)/i;

function unverifiedUrlError(message: string): never {
  const error = new Error(`MODEL_UNVERIFIED_URL_INVALID: ${message}`);
  Object.assign(error, { code: "MODEL_UNVERIFIED_URL_INVALID" });
  throw error;
}

/** Path of a URL without its query string and fragment; `""` for `data:` and `blob:` URLs, which carry no file name. */
function unverifiedUrlPath(url: string): string {
  if (/^(?:data:|blob:)/i.test(url)) return "";
  return url.split(/[?#]/, 1)[0] ?? "";
}

/** FNV-1a of the whole URL, so two models with one file name on different hosts get different ids. */
function unverifiedUrlFingerprint(url: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < url.length; index += 1) {
    hash ^= url.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * Declare a model by URL, with no pre-computed SHA-256 (three.js `GLTFLoader.load(url)`).
 *
 * The typed path stays the default: `defineModelAssets` and `aura3d assets add` pin each file to a SHA-256, so a
 * changed or swapped file fails to load instead of rendering. This form skips that check. The bytes at the URL are
 * trusted as they arrive, a build is no longer reproducible from its source alone, and `app.diagnostics().assets`
 * reports the model with `provenance.source: "unsafe-url"` and `provenance.unverifiedOptIn: true`. Use it for
 * prototypes, user-supplied files (`URL.createObjectURL(file)`) and content whose bytes change by design.
 *
 * @example
 * import { createAuraApp, model, scene } from "@aura3d/engine";
 *
 * const robot = model.unverifiedUrl("https://cdn.example.com/models/robot.glb");
 * const app = createAuraApp(document.querySelector("canvas")!, {
 *   scene: scene().add(model(robot, { name: "robot", position: [0, 0, 0] }))
 * });
 * await app.ready();
 */
function unverifiedModelUrl(url: string, options: AuraUnverifiedModelUrlOptions = {}): AuraAssetRef<"model"> {
  if (typeof url !== "string" || url.trim().length === 0) unverifiedUrlError("the URL must be a non-empty string");
  if (/^[a-z][a-z0-9+.-]*:/i.test(url) && !UNVERIFIED_URL_SCHEME.test(url)) {
    unverifiedUrlError("only http(s), blob:, data: and relative URLs can be loaded");
  }
  const path = unverifiedUrlPath(url);
  const extension = /\.([a-z0-9][a-z0-9_-]*)$/i.exec(path)?.[1]?.toLowerCase();
  const format = options.format ?? extension ?? "glb";
  const fileName = (path.split("/").pop() ?? "").replace(/\.[^.]*$/, "").replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  const id = options.id ?? `${fileName || "model"}-${unverifiedUrlFingerprint(url)}`;
  if (typeof id !== "string" || id.length === 0) unverifiedUrlError("options.id must be a non-empty string");
  // `unsafe` is the sentinel id of the removed 4.x helper, which stays blocked by the production bridge.
  if (id === "unsafe") unverifiedUrlError("options.id \"unsafe\" is reserved");
  const definition: AuraAssetDefinition = {
    type: "model",
    format,
    url,
    unverifiedUrl: true,
    ...(options.request ? { request: options.request } : {}),
    ...(options.bounds ? { bounds: options.bounds } : {}),
    metadata: {
      ...(options.animations ? { animations: options.animations } : {}),
      license: options.license ?? "unknown"
    }
  };
  return defineAuraAssets({ [id]: definition })[id] as AuraAssetRef<"model">;
}

/**
 * `model.unverifiedUrl(url, options?)`: an asset ref for a model loaded straight from a URL, with no SHA-256 check.
 * Opt-in and named for the trade; `model(assets.x)` with a typed, hashed asset stays the default.
 *
 * @example
 * import { model, scene } from "@aura3d/engine";
 *
 * const dropped = model.unverifiedUrl(URL.createObjectURL(new Blob([])), { format: "glb", id: "dropped-file" });
 * scene().add(model(dropped, { scaleMode: "fit", targetMaxDimension: 2 }));
 */
model.unverifiedUrl = unverifiedModelUrl;

export function unsafeModelUrl(url: string, options: Omit<AuraAssetDefinition, "type" | "format" | "url"> = {}): AuraAssetRef<"model", "unsafe"> {
  const format = url.toLowerCase().endsWith(".gltf") ? "gltf" : "glb";
  return defineAuraAssets({
    unsafe: {
      ...options,
      type: "model",
      format,
      url,
      metadata: {
        ...(options.metadata ?? {}),
        license: options.metadata?.license ?? "unknown"
      }
    }
  }).unsafe;
}

export const builtInCharacterAssets = /* @__PURE__ */ lazyNamespace(() => defineAuraAssets({
  humanoid: {
    type: "model",
    format: "glb",
    url: currentWorkerAssets()?.humanoid ?? new URL("../assets/humanoid-fixture.glb", import.meta.url).href,
    bounds: [0.7, 1.7, 0.6],
    hash: "sha256-dfb230fc1f942f259dd00281a1186953ad602fc5d69067ce63e24b2aa439736b",
    metadata: {
      materials: ["skinned soldier body", "uniform armor", "visor"],
      // Exactly the clips authored in humanoid-fixture.glb (guarded by a GLB-parsing test); do not add names that are not in the binary.
      animations: ["Idle", "Run", "TPose", "Walk"],
      textures: ["embedded soldier/vanguard textures"],
      license: "Aura3D bundled soldier fixture from the existing repository corpus",
      // Bundled with the engine package and addressed by hash; served from the package origin, so its
      // URL is http(s) in a browser. Marks it as trusted for the production bridge (see createAssetProvenance).
      provenance: { builtIn: true }
    }
  }
} as const));
