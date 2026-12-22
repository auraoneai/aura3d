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

const sourceError = (what: string): Error => Object.assign(new TypeError(`HDRI_SOURCE_INVALID: ${what}`), { code: "HDRI_SOURCE_INVALID" });
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

export function resolveHdriSource(options: TexturePair | AuraHdriUrlOptions): TexturePair {
  const raw: Record<string, unknown> = isRecord(options) ? options : {}, given = (key: string): boolean => raw[key] !== undefined;
  const hasUrl = given("url"), hasTexture = given("texture"), hasReflectionTexture = given("reflectionTexture");
  if (!isRecord(options) || (hasUrl
    ? hasTexture || hasReflectionTexture || (given("reflectionExr") && !given("reflectionUrl"))
    : given("reflectionUrl") || given("format") || (given("reflectionExr") && !hasReflectionTexture))) {
    throw sourceError("use url with reflectionUrl or texture with reflectionTexture");
  }
  if (hasUrl) {
    const urlOptions = options as unknown as AuraHdriUrlOptions;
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
    if (!isRecord(exr)) throw sourceError("exr must be an object { part?, layer?, level?, outputFormat?, deep? }");
    return Object.freeze({ ...asset, exr: Object.freeze({ ...exr }) }) as AuraAssetRef<"texture">;
  };
  return {
    texture: select(requireHdriTexture(pair.texture, "texture"), pair.exr),
    ...(hasReflectionTexture ? { reflectionTexture: select(requireHdriTexture(pair.reflectionTexture, "reflectionTexture"), pair.reflectionExr) } : {})
  };
}
