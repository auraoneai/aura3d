// PRD-15 Phase 3 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.

import type { AuraAssetDefinition, AuraAssetRef, AuraAssetMap, AuraSceneNode } from "./types.js";
import { markDefaultCredentials } from "./assetRequestDefaults.js";

export const auraAssetRefBrand: unique symbol = Symbol("AuraAssetRef");

export function requireHdriTexture(value: unknown, field: "texture" | "reflectionTexture"): AuraAssetRef<"texture"> {
  const asset = value as Partial<AuraAssetRef<"texture">> | null | undefined;
  // Scene snapshots may come from JSON, where the TypeScript brand is absent.
  if (asset?.kind !== "aura-asset-ref" || asset.type !== "texture"
    || typeof asset.id !== "string" || !asset.id.trim()
    || typeof asset.url !== "string" || !asset.url.trim()) {
    throw Object.assign(new TypeError(`HDRI_TEXTURE_INVALID: ${field} requires a texture asset ref from defineAuraAssets with a non-empty URL.`), { code: "HDRI_TEXTURE_INVALID" });
  }
  return asset as AuraAssetRef<"texture">;
}

export function validateHdriNode(node: AuraSceneNode): void {
  if (node.kind === "group") {
    for (const child of node.children) validateHdriNode(child);
  } else if (node.kind === "environment" && node.environment === "hdri") {
    requireHdriTexture(node.texture, "texture");
    if (node.reflectionTexture !== undefined) requireHdriTexture(node.reflectionTexture, "reflectionTexture");
  }
}

export function defineAuraAssets<const T extends Record<string, AuraAssetDefinition>>(definitions: T): AuraAssetMap<T> {
  const refs: Record<string, AuraAssetRef> = {};
  for (const [id, definition] of Object.entries(definitions)) {
    const sha256 = (definition as { readonly sha256?: string }).sha256;
    const normalizedHash = typeof definition.hash === "string" && definition.hash.length > 0
      ? definition.hash
      : typeof sha256 === "string" && sha256.length > 0
        ? sha256
        : undefined;
    // Content-hashed static assets carry a cryptographic digest and no caller-supplied
    // credential/header/security policy; default credentials to "omit" so fetch, parse,
    // texture, and GLB resource caches share one download/decode/upload across all uses
    // while still letting app-level ctx.request.credentials override when needed.
    const defaultOmitRequest = normalizedHash !== undefined
      && definition.request?.credentials === undefined
      && definition.request?.securityContext === undefined
      && definition.request?.headers === undefined
      ? markDefaultCredentials({ ...definition.request, credentials: "omit" as const })
      : undefined;
    refs[id] = {
      ...definition,
      ...(normalizedHash ? { hash: normalizedHash } : {}),
      ...(defaultOmitRequest ? { request: defaultOmitRequest } : {}),
      kind: "aura-asset-ref",
      id,
      [auraAssetRefBrand]: {
        type: definition.type,
        id
      }
    } as AuraAssetRef;
  }
  return refs as AuraAssetMap<T>;
}
