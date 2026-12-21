import type { AuraAssetRef } from "./types.js";
import type { AuraHdriUrlOptions } from "./environments.js";
import { defineAuraAssets, requireHdriTexture } from "./assets.js";

type TexturePair = { readonly texture: AuraAssetRef<"texture">; readonly reflectionTexture?: AuraAssetRef<"texture"> };
export type RuntimeHdriSource = AuraAssetRef<"texture"> | AuraHdriUrlOptions;

function urlExtension(url: string): string | undefined {
  return /^(?:data:|blob:)/i.test(url) ? undefined : /\.([a-z0-9]+)$/i.exec(url.split(/[?#]/, 1)[0] ?? "")?.[1]?.toLowerCase();
}

/** A texture asset ref for an HDR image URL. The ID is an FNV-1a fingerprint. Cache identity also includes the full request. */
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
  const extension = urlExtension(url);
  return defineAuraAssets({ [id]: { type: "texture", format: format ?? extension ?? "hdr", url, ...(exr ? { exr } : {}) } })[id] as AuraAssetRef<"texture">;
}

export function resolveHdriSource(options: TexturePair | AuraHdriUrlOptions): TexturePair {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw Object.assign(new TypeError("HDRI_SOURCE_INVALID: use url with reflectionUrl or texture with reflectionTexture"), { code: "HDRI_SOURCE_INVALID" });
  }
  const raw = options as Record<string, unknown>;
  const hasUrl = raw.url !== undefined;
  const hasTexture = raw.texture !== undefined;
  const hasReflectionUrl = raw.reflectionUrl !== undefined;
  const hasReflectionTexture = raw.reflectionTexture !== undefined;
  const hasFormat = raw.format !== undefined;
  const hasExr = raw.exr !== undefined;
  const hasReflectionExr = raw.reflectionExr !== undefined;
  if (hasUrl
    ? hasTexture || hasReflectionTexture || (hasReflectionExr && !hasReflectionUrl)
    : hasReflectionUrl || hasFormat || (hasReflectionExr && !hasReflectionTexture)) {
    throw Object.assign(new TypeError("HDRI_SOURCE_INVALID: use url with reflectionUrl or texture with reflectionTexture"), { code: "HDRI_SOURCE_INVALID" });
  }
  if (hasUrl) {
    const urlOptions = options as AuraHdriUrlOptions;
    const reflectionUrl = urlOptions.reflectionUrl;
    const reflectionFormat = reflectionUrl !== undefined ? (urlExtension(reflectionUrl) ?? urlOptions.format) : undefined;
    return {
      texture: hdriUrlAsset(urlOptions.url, urlOptions.format, urlOptions.exr),
      ...(reflectionUrl !== undefined ? { reflectionTexture: hdriUrlAsset(reflectionUrl, reflectionFormat, urlOptions.reflectionExr) } : {})
    };
  }
  if ("url" in options && !hasTexture) {
    hdriUrlAsset(raw.url as string);
  }
  const pair = options as TexturePair & { readonly exr?: AuraHdriUrlOptions["exr"]; readonly reflectionExr?: AuraHdriUrlOptions["exr"] };
  // An explicit selection on the builder overrides the asset's own `exr`; the asset identity, hash and request stay.
  const select = (asset: AuraAssetRef<"texture">, exr: AuraHdriUrlOptions["exr"] | undefined): AuraAssetRef<"texture"> => {
    if (exr === undefined) return asset;
    if (!exr || typeof exr !== "object" || Array.isArray(exr)) {
      throw Object.assign(new TypeError("HDRI_SOURCE_INVALID: exr must be an object { part?, layer?, level?, outputFormat?, deep? }"), { code: "HDRI_SOURCE_INVALID" });
    }
    return Object.freeze({ ...asset, exr: Object.freeze({ ...exr }) }) as AuraAssetRef<"texture">;
  };
  return {
    texture: select(requireHdriTexture(pair.texture, "texture"), pair.exr),
    ...(hasReflectionTexture ? { reflectionTexture: select(requireHdriTexture(pair.reflectionTexture, "reflectionTexture"), pair.reflectionExr) } : {})
  };
}
