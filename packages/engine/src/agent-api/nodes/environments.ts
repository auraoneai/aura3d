// PR 0b-1 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.

import type { AuraAssetRef, AuraColor, AuraEnvironmentMapPreset, AuraEnvironmentNode, AuraVec3 } from "./types.js";
import type { AuraEnvironmentOptions } from "./types.js";
import { AuraNodeBuilder } from "./builder.js";
import { defineAuraAssets, requireHdriTexture } from "./assets.js";
import { environmentMapPresets, environments } from "./environments.composite.js";

// ---------- PRD-02 §7 — environment sources (CCR-02-2 additions) ----------

export type AuraEnvironmentPresetName = "neutral" | "studio" | "outdoor" | "sunset" | "night" | "indoor" | "softbox";

function finiteGroundUniform(value: number): boolean {
  return Number.isFinite(value) && Number.isFinite(Math.fround(value));
}

export interface AuraGroundProjection {
  /** Height of the HDR camera above the plane at origin. */
  readonly captureHeight: number;
  readonly radius: number;
  readonly origin?: AuraVec3;
}

export interface AuraEnvironmentBackgroundOptions {
  readonly ground?: AuraGroundProjection;
  /** Draw the environment behind the scene. Default: true for preset/hdri/capture, false for neutral and legacy aliases. */
  readonly visible?: boolean;
  /** 0 = sharp; 1 = roughest mip. Default 0. */
  readonly blurriness?: number;
  /** Multiplier on background radiance only. Default 1. */
  readonly intensity?: number;
  /** Radians; defaults to the environment rotation. */
  readonly rotation?: number;
}

/**
 * CCR-02-2 (pending merge into the index.ts types section): until it lands,
 * `AuraEnvironmentNodeV2` carries the additive fields and widened
 * `environment` union. The C-36 environment handler reads this type.
 * Builders below cast the literal into the frozen `AuraEnvironmentNode`;
 * the runtime object keeps the version-2 fields verbatim.
 */
export interface AuraEnvironmentNodeV2 extends Omit<AuraEnvironmentNode, "environment"> {
  readonly environment:
    | AuraEnvironmentNode["environment"]
    | "color" | "debug" | "preset" | "neutral" | "none" | "capture";
  readonly radiance?: AuraVec3;
  readonly preset?: AuraEnvironmentPresetName;
  readonly diffuseIntensity?: number;
  readonly specularIntensity?: number;
  readonly background?: boolean | AuraEnvironmentBackgroundOptions;
  readonly capture?: {
    readonly position?: AuraVec3;
    readonly resolution?: 64 | 128 | 256;
    readonly near?: number;
    readonly far?: number;
    readonly update?: "once" | "on-demand" | { readonly everyNFrames: number };
    readonly include?: "sky-only" | "all";
  };
}

export interface AuraEnvironmentOptionsV2 {
  readonly name?: string;
  /** Scales diffuse and specular IBL. Default 1. */
  readonly intensity?: number;
  /** Default = intensity. */
  readonly diffuseIntensity?: number;
  /** Default = intensity. */
  readonly specularIntensity?: number;
  /** Radians about +Y. */
  readonly rotation?: number;
  readonly background?: boolean | AuraEnvironmentBackgroundOptions;
  /** Legacy tint; multiplies radiance. Deprecated for presets. */
  readonly color?: AuraColor;
}

function envV2<T extends AuraEnvironmentNodeV2>(node: T): AuraNodeBuilder<AuraEnvironmentNode> {
  // The frozen AuraEnvironmentNode type does not know the version-2 members yet
  // (CCR-02-2); the emitted object keeps them verbatim for the C-36 handler.
  return new AuraNodeBuilder<AuraEnvironmentNode>(node as unknown as AuraEnvironmentNode);
}

/**
 * `environments.hdri({ url })`: an HDR environment image named by URL, with no asset declaration and no cast.
 * The file is fetched as it is served; declare a typed texture asset with a hash when its bytes must be pinned.
 *
 * @example
 * import { environments, scene } from "@aura3d/engine";
 *
 * scene().add(environments.hdri({ url: "/hdri/studio_small_08_1k.hdr", intensity: 1, background: true }));
 */
export interface AuraHdriUrlOptions {
  /** URL of a Radiance `.hdr` or OpenEXR `.exr` equirectangular image. */
  readonly url: string;
  /** Optional second image used for reflections; `url` keeps lighting the diffuse term. */
  readonly reflectionUrl?: string;
  /** File format when the URL has no extension. Default: the URL extension, else `"hdr"`. */
  readonly format?: string;
  /** Select parts, layers and levels independently when a multipart EXR contains both probes. */
  readonly exr?: AuraAssetRef<"texture">["exr"];
  readonly reflectionExr?: AuraAssetRef<"texture">["exr"];
}

/** A texture asset ref for an HDR image URL. The id carries an FNV-1a fingerprint of the URL, so two URLs never share one. */
function hdriUrlAsset(url: string, format?: string, exr?: AuraHdriUrlOptions["exr"]): AuraAssetRef<"texture"> {
  if (typeof url !== "string" || url.trim().length === 0) {
    throw Object.assign(new Error("HDRI_URL_INVALID: environments.hdri({ url }) needs a non-empty URL string"), { code: "HDRI_URL_INVALID" });
  }
  let hash = 0x811c9dc5;
  for (let index = 0; index < url.length; index += 1) {
    hash ^= url.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  const id = `hdri-${(hash >>> 0).toString(16).padStart(8, "0")}`;
  const extension = /^(?:data:|blob:)/i.test(url) ? undefined : /\.([a-z0-9]+)$/i.exec(url.split(/[?#]/, 1)[0] ?? "")?.[1]?.toLowerCase();
  return defineAuraAssets({ [id]: { type: "texture", format: format ?? extension ?? "hdr", url, ...(exr ? { exr } : {}) } })[id] as AuraAssetRef<"texture">;
}

/**
 * Call signatures of `environments.hdri`: an HDR image by URL, or a typed texture asset. The typed-asset signature is
 * declared last, so `Parameters<typeof environments.hdri>[0]` still resolves to it, as it did before the URL form existed.
 *
 * @example
 * import { defineAuraAssets, environments, scene } from "@aura3d/engine";
 *
 * const assets = defineAuraAssets({ sky: { type: "texture", format: "hdr", url: "/aura-assets/sky.hdr" } });
 * scene().add(environments.hdri({ texture: assets.sky }));
 * scene().add(environments.hdri({ url: "/hdri/sky.hdr" }));
 */
export interface AuraHdriBuilder {
  (options: AuraEnvironmentOptionsV2 & AuraHdriUrlOptions): AuraNodeBuilder<AuraEnvironmentNode>;
  (options: AuraEnvironmentOptionsV2 & {
    readonly texture: AuraAssetRef<"texture">;
    readonly reflectionTexture?: AuraAssetRef<"texture">;
  }): AuraNodeBuilder<AuraEnvironmentNode>;
}

/** User HDRI with the extended options (background on by default). */
const buildHdriEnvironment = (options: AuraEnvironmentOptionsV2 & ({
  readonly texture: AuraAssetRef<"texture">;
  readonly reflectionTexture?: AuraAssetRef<"texture">;
} | AuraHdriUrlOptions)): AuraNodeBuilder<AuraEnvironmentNode> => envV2({
  kind: "environment",
  environment: "hdri",
  name: options.name ?? "hdri ibl environment",
  intensity: options.intensity ?? 1,
  texture: "url" in options ? hdriUrlAsset(options.url, options.format, options.exr) : requireHdriTexture(options.texture, "texture"),
  ...("url" in options
    ? (options.reflectionUrl !== undefined ? { reflectionTexture: hdriUrlAsset(options.reflectionUrl, options.format, options.reflectionExr) } : {})
    : (options.reflectionTexture !== undefined ? { reflectionTexture: requireHdriTexture(options.reflectionTexture, "reflectionTexture") } : {})),
  ...(options.diffuseIntensity !== undefined ? { diffuseIntensity: options.diffuseIntensity } : {}),
  ...(options.specularIntensity !== undefined ? { specularIntensity: options.specularIntensity } : {}),
  ...(options.rotation !== undefined ? { rotation: options.rotation } : {}),
  ...(options.background !== undefined ? { background: options.background } : { background: true }),
  ...(options.color ? { color: options.color } : {})
});

const hdriEnvironment: AuraHdriBuilder = buildHdriEnvironment;

export const prd02EnvironmentBuilders = {
  /** Uniform linear RGB illumination. Exposure is a linear multiplier applied to both IBL and background. */
  color: (rgb: AuraVec3, options: Omit<AuraEnvironmentOptionsV2, "color"> & { readonly exposure?: number } = {}) => {
    const { exposure = 1, ...rest } = options;
    if (!Number.isFinite(exposure) || exposure < 0 || rgb.length !== 3 ||
        !rgb.every(v => Number.isFinite(v) && v >= 0 && v * exposure <= 65504)) {
      throw new RangeError("Invalid linear environment color or exposure");
    }
    const radiance: AuraVec3 = [rgb[0] * exposure, rgb[1] * exposure, rgb[2] * exposure];
    return envV2({ ...rest, kind: "environment", environment: "color", radiance,
      name: rest.name ?? "constant radiance", intensity: rest.intensity ?? 1, background: rest.background ?? true });
  },
  /** Opt-in calibration room with signed axis labels, emissive panels and linear reference swatches. */
  debug: (options: AuraEnvironmentOptionsV2 = {}) => envV2({
    ...options, kind: "environment", environment: "debug", name: options.name ?? "axis calibration",
    intensity: options.intensity ?? 1, background: options.background ?? true
  }),
  /** HDRI floor parallax inside a disc centred on origin. The horizon and sky remain at infinity. */
  grounded: (options: AuraGroundProjection & Parameters<typeof buildHdriEnvironment>[0]) => {
    const {captureHeight, radius, origin = [0,0,0]} = options;
    if (!(Math.fround(captureHeight) > 0 && Math.fround(radius) > 0 && finiteGroundUniform(captureHeight) && finiteGroundUniform(radius)
        && origin.length === 3 && origin.every(finiteGroundUniform))) throw new RangeError("Invalid grounded environment dimensions");
    const background = options.background === false ? false : {
      ...(typeof options.background === "object" ? options.background : {}),
      ground: { captureHeight, radius, origin }
    };
    return buildHdriEnvironment({ ...options, background });
  },
  /** Real prebaked HDRI preset (§6.2); background on by default. */
  preset: (name: AuraEnvironmentPresetName, options: AuraEnvironmentOptionsV2 = {}): AuraNodeBuilder<AuraEnvironmentNode> => envV2({
    kind: "environment",
    environment: "preset",
    preset: name,
    name: options.name ?? `${name} ibl environment`,
    intensity: options.intensity ?? 1,
    ...(options.diffuseIntensity !== undefined ? { diffuseIntensity: options.diffuseIntensity } : {}),
    ...(options.specularIntensity !== undefined ? { specularIntensity: options.specularIntensity } : {}),
    ...(options.rotation !== undefined ? { rotation: options.rotation } : {}),
    ...(options.background !== undefined ? { background: options.background } : { background: true }),
    ...(options.color ? { color: options.color } : {})
  }),
  /** Code-generated RoomEnvironment probe; the implicit default (background off). */
  neutral: (options: AuraEnvironmentOptionsV2 = {}): AuraNodeBuilder<AuraEnvironmentNode> => envV2({
    kind: "environment",
    environment: "neutral",
    name: options.name ?? "neutral room environment",
    intensity: options.intensity ?? 1,
    ...(options.diffuseIntensity !== undefined ? { diffuseIntensity: options.diffuseIntensity } : {}),
    ...(options.specularIntensity !== undefined ? { specularIntensity: options.specularIntensity } : {}),
    ...(options.rotation !== undefined ? { rotation: options.rotation } : {}),
    background: options.background ?? false,
    ...(options.color ? { color: options.color } : {})
  }),
  /** Explicit zero-IBL opt-out (stylized/unlit scenes). */
  none: (options: { readonly name?: string } = {}): AuraNodeBuilder<AuraEnvironmentNode> => envV2({
    kind: "environment",
    environment: "none",
    name: options.name ?? "no environment",
    intensity: 0,
    background: false
  }),
  /** Capture scene content (C-21 sky / biome sky) into the environment probe. */
  capture: (options: AuraEnvironmentOptionsV2 & {
    readonly position?: AuraVec3;
    readonly resolution?: 64 | 128 | 256;
    readonly near?: number;
    readonly far?: number;
    readonly update?: "once" | "on-demand" | { readonly everyNFrames: number };
    readonly include?: "sky-only" | "all";
  } = {}): AuraNodeBuilder<AuraEnvironmentNode> => envV2({
    kind: "environment",
    environment: "capture",
    name: options.name ?? "captured environment",
    intensity: options.intensity ?? 1,
    ...(options.diffuseIntensity !== undefined ? { diffuseIntensity: options.diffuseIntensity } : {}),
    ...(options.specularIntensity !== undefined ? { specularIntensity: options.specularIntensity } : {}),
    ...(options.rotation !== undefined ? { rotation: options.rotation } : {}),
    ...(options.background !== undefined ? { background: options.background } : { background: true }),
    ...(options.color ? { color: options.color } : {}),
    capture: {
      ...(options.position ? { position: options.position } : {}),
      ...(options.resolution !== undefined ? { resolution: options.resolution } : {}),
      ...(options.near !== undefined ? { near: options.near } : {}),
      ...(options.far !== undefined ? { far: options.far } : {}),
      ...(options.update !== undefined ? { update: options.update } : {}),
      include: options.include ?? "sky-only"
    }
  }),
  /** User HDRI with the extended options (background on by default): a typed texture asset, or `{ url }`. */
  hdri: hdriEnvironment
} as const;

const legacyAlias = (preset: AuraEnvironmentPresetName, label: string) =>
  (options: AuraEnvironmentOptionsV2 = {}): AuraNodeBuilder<AuraEnvironmentNode> => envV2({
    kind: "environment",
    environment: "preset",
    preset,
    name: options.name ?? label,
    intensity: options.intensity ?? 1,
    ...(options.color ? { color: options.color } : {}),
    // §11: legacy aliases keep the clear colour — background off.
    background: options.background ?? false
  });

const studioAlias = legacyAlias("studio", "studio ibl environment");

export interface AuraStudioEnvironmentOptions extends AuraEnvironmentOptionsV2 {
  /**
   * `"softbox"` binds the structured product-photography probe (overhead and key softboxes, strip lights, a windowed
   * fill and dark flags over a gradient room) that gives chrome, brushed steel and glass something to reflect.
   * Omitted or `"studio"` is the existing studio probe, unchanged.
   */
  readonly preset?: "studio" | "softbox";
}

/** `environments.studio()` with the additive `{ preset: "softbox" }` choice; every existing call is unchanged. */
const studioBuilder = (options: AuraStudioEnvironmentOptions = {}): AuraNodeBuilder<AuraEnvironmentNode> => {
  if (options.preset !== "softbox") return studioAlias(options);
  const { preset: _preset, ...rest } = options;
  return envV2({
    kind: "environment",
    environment: "preset",
    preset: "softbox",
    name: rest.name ?? "softbox studio ibl environment",
    intensity: rest.intensity ?? 1,
    ...(rest.diffuseIntensity !== undefined ? { diffuseIntensity: rest.diffuseIntensity } : {}),
    ...(rest.specularIntensity !== undefined ? { specularIntensity: rest.specularIntensity } : {}),
    ...(rest.rotation !== undefined ? { rotation: rest.rotation } : {}),
    // Like the other studio aliases: the clear colour stays the backdrop unless the author asks for the probe behind.
    background: rest.background ?? false,
    ...(rest.color ? { color: rest.color } : {})
  });
};

export const envSourceBuilders = {
  // §11 aliases: emit preset nodes; flag-off resolves via the additive
  // "preset" → "studio" key in the legacy preset table.
  studio: studioBuilder,
  materialLab: legacyAlias("studio", "material lab ibl environment"),
  productHero: legacyAlias("studio", "product hero ibl environment"),
  nightCinematic: legacyAlias("night", "night cinematic ibl environment"),
  metalStudio: legacyAlias("studio", "metal studio ibl environment"),
  glassStudio: legacyAlias("studio", "glass studio ibl environment"),
  presets: (): readonly AuraEnvironmentMapPreset[] => environmentMapPresets,
  forMaterial: (materialClass: "metal" | "glass" | "product" | "studio"): AuraNodeBuilder<AuraEnvironmentNode> => {
    if (materialClass === "metal") return environments.metalStudio();
    if (materialClass === "glass") return environments.glassStudio();
    if (materialClass === "product") return environments.productHero();
    return environments.studio();
  },
  // PRD-02 environment sources: preset/neutral/none/capture + extended hdri
  // (supersedes the B3 `hdri` above — options are a superset, §11).
  ...prd02EnvironmentBuilders
};
