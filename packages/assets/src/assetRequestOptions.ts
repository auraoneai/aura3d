// Request policy and URL redaction without the loader error and identity code, so app startup can use them alone.
import type { AssetIntegrity, AssetRequestOptions } from "./AssetLoader";

const REQUEST_OPTION_KEYS = [
  "credentials", "headers", "cache", "priority", "mode", "redirect", "referrerPolicy",
  "allowedOrigins", "sourceOrigin", "expectedUrl", "maxBytes", "integrity", "securityContext", "resolveDependency"
] as const;

/**
 * Merge only transport settings; an omitted request setting does not erase a
 * context default. Mutable policy containers are copied when a request starts
 * so its cache identity and the later transport observe the same policy even
 * if the caller changes its own headers, allowlist, or digest map meanwhile.
 *
 * @example
 * import { mergeAssetRequestOptions } from "@aura3d/engine/assets";
 *
 * const defaults = { credentials: "omit", maxBytes: 8 * 1024 * 1024 } as const;
 * const options = mergeAssetRequestOptions(defaults, { maxBytes: 64 * 1024 * 1024 });
 * // { credentials: "omit", maxBytes: 67108864 }
 */
export function mergeAssetRequestOptions(
  defaults: AssetRequestOptions = {},
  overrides: AssetRequestOptions = {}
): AssetRequestOptions {
  const result: Record<string, unknown> = {};
  for (const key of REQUEST_OPTION_KEYS) {
    const value = overrides[key] === undefined ? defaults[key] : overrides[key];
    if (value === undefined) continue;
    if (key === "securityContext") {
      validateAssetSecurityContext(value);
      result[key] = value;
    } else if (key === "headers") {
      result[key] = copyHeaders(value as HeadersInit);
    } else if (key === "allowedOrigins") {
      result[key] = [...value as readonly string[]];
    } else if (key === "integrity") {
      const integrity = value as AssetIntegrity;
      result[key] = {
        ...integrity,
        ...(integrity.dependencies === undefined ? {} : { dependencies: { ...integrity.dependencies } })
      };
    } else {
      result[key] = value;
    }
  }
  return result as AssetRequestOptions;
}

function copyHeaders(headers: HeadersInit): HeadersInit {
  if (Array.isArray(headers)) return headers.map((pair): [string, string] => [pair[0], pair[1]]);
  // Accept Headers created in another realm as well as local instances. Keep
  // records and tuple lists in their original shapes for existing consumers.
  if (typeof Headers !== "undefined" && typeof (headers as Headers).get === "function" &&
      typeof (headers as Headers).forEach === "function") {
    return new Headers(headers);
  }
  return { ...headers };
}

export function validateAssetSecurityContext(value: unknown): asserts value is string {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError("Asset securityContext must be a non-empty authentication generation");
  }
}

/**
 * Remove credentials, signed query strings, fragments and inline data from diagnostics.
 *
 * @example
 * import { redactAssetUrl } from "@aura3d/engine/assets";
 *
 * const signed = "https://user:pw@cdn.example.com/models/robot.glb" + "?token=abc#lod1";
 * redactAssetUrl(signed); // "https://cdn.example.com/models/robot.glb"
 * redactAssetUrl("data:model/gltf-binary;base64,Z2xURg=="); // "data:<redacted>"
 */
export function redactAssetUrl(url: string): string {
  // URL parsing itself accepts surrounding whitespace. Apply the same
  // normalization before checking schemes so inline content is never passed
  // through merely because a caller included leading whitespace.
  const candidate = url.trim();
  if (/^data:/i.test(candidate)) return "data:<redacted>";
  if (/^blob:/i.test(candidate)) return "blob:<redacted>";
  try {
    const parsed = new URL(candidate);
    parsed.username = "";
    parsed.password = "";
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString();
  } catch {
    // A malformed authority can prevent URL parsing; preserve a useful path
    // while removing everything through the last @ in the authority. The
    // optional scheme and slash variants are handled without parsing secrets.
    const withoutQuery = candidate.split(/[?#]/, 1)[0] ?? "";
    return withoutQuery.replace(/^((?:[a-z][a-z\d+.-]*:\s*[\/\\]*|[\/\\]{2,}))[^/\\]*@/i, "$1");
  }
}
