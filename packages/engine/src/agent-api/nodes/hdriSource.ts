import type { AuraAssetRef } from "./types.js";
import type { AuraHdriUrlOptions } from "./environments.js";
import { defineAuraAssets, requireHdriTexture } from "./assets.js";

type TexturePair = { readonly texture: AuraAssetRef<"texture">; readonly reflectionTexture?: AuraAssetRef<"texture"> };
export type RuntimeHdriSource = AuraAssetRef<"texture"> | AuraHdriUrlOptions;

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
  const extension = /^(?:data:|blob:)/i.test(url) ? undefined : /\.([a-z0-9]+)$/i.exec(url.split(/[?#]/, 1)[0] ?? "")?.[1]?.toLowerCase();
  return defineAuraAssets({ [id]: { type: "texture", format: format ?? extension ?? "hdr", url, ...(exr ? { exr } : {}) } })[id] as AuraAssetRef<"texture">;
}

export function resolveHdriSource(options: TexturePair | AuraHdriUrlOptions): TexturePair {
  if (!options || typeof options !== "object" || ("url" in options
    ? "texture" in options || "reflectionTexture" in options || (options.reflectionExr !== undefined && options.reflectionUrl === undefined)
    : "reflectionUrl" in options || "reflectionExr" in options)) {
    throw Object.assign(new TypeError("HDRI_SOURCE_INVALID: use url with reflectionUrl or texture with reflectionTexture"), { code: "HDRI_SOURCE_INVALID" });
  }
  if ("url" in options) return {
    texture: hdriUrlAsset(options.url, options.format, options.exr),
    ...(options.reflectionUrl !== undefined ? { reflectionTexture: hdriUrlAsset(options.reflectionUrl, options.format, options.reflectionExr) } : {})
  };
  return {
    texture: requireHdriTexture(options.texture, "texture"),
    ...(options.reflectionTexture !== undefined ? { reflectionTexture: requireHdriTexture(options.reflectionTexture, "reflectionTexture") } : {})
  };
}
