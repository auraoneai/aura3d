/**
 * C-17 (PRD 05): `createAuraApp({ assets: { variant } })` selection.
 *
 * `aura3d assets optimize` writes a derived (optimized) GLB and, for the mobile profile, a smaller mobile
 * GLB beside the admitted source. `aura3d assets typegen --route` then emits each model with `url` (the
 * optimized file), `hash` (its SHA-256) and `variants: { source, mobile, sourceHash?, mobileHash? }`.
 * This module picks the file a model actually fetches for the requested variant:
 *
 * - `"optimized"` (default) keeps `url` and `hash`.
 * - `"source"` fetches `variants.source`, `"mobile"` fetches `variants.mobile`.
 * - A variant the asset does not declare falls back to `url` and reports `ASSET_VARIANT_UNAVAILABLE`.
 * - A variant with its own digest (`sourceHash` / `mobileHash`) is SHA-256 checked against that digest
 *   (`verification: "manifest"`).
 * - Without one (typed modules generated before the digests were recorded) the variant still never loads
 *   unchecked: the loader computes its SHA-256 on the first load, pins it per URL (memory plus `localStorage`,
 *   `variantDigestPin.ts`) and checks that load and every later one against the pin
 *   (`verification: "pin-on-first-load"` here, `"first-load-pinned"` / `"pinned"` on the actor). It reports
 *   `ASSET_VARIANT_DIGEST_PINNED` so the manifest gap stays visible; regenerate the typed module to record it.
 * - An asset whose integrity carries a dependency map (multi-file glTF) cannot switch files, because the
 *   map only covers the optimized document: it falls back to `url` with `ASSET_VARIANT_UNVERIFIABLE`.
 *
 * Only model assets have variants; other asset types always load their `url`.
 */
import type { AuraAssetsOption, AuraAssetVariants } from "../../contracts/assets.js";
import { pinnedAssetVariantDigest, type AssetVariantVerification } from "./variantDigestPin.js";

export type { AssetVariantVerification } from "./variantDigestPin.js";

/** The file selector of `createAuraApp({ assets: { variant } })`. */
export type AuraAssetVariant = NonNullable<AuraAssetsOption["variant"]>;

/** The asset fields variant selection reads and rewrites (a structural subset of `AuraAssetRef`). */
export interface AssetVariantInput {
  readonly id?: string;
  readonly type?: string;
  readonly url: string;
  readonly hash?: string;
  readonly sha256?: string;
  readonly integrity?: { readonly digest: string; readonly dependencies?: Readonly<Record<string, string>> } & object;
  readonly request?: object & { readonly integrity?: unknown; readonly expectedUrl?: string };
  readonly requiredDecoders?: readonly string[];
  readonly variants?: AuraAssetVariants;
}

/**
 * `ASSET_VARIANT_UNAVAILABLE` / `ASSET_VARIANT_UNVERIFIABLE`: the optimized file loads instead. `ASSET_VARIANT_DIGEST_PINNED`:
 * the variant loads, checked against a digest the runtime pinned because the manifest records none.
 */
export type AssetVariantWarningCode = "ASSET_VARIANT_UNAVAILABLE" | "ASSET_VARIANT_DIGEST_PINNED" | "ASSET_VARIANT_UNVERIFIABLE";

export interface ResolvedAssetVariant<T extends AssetVariantInput> {
  /** The asset to load: the input unchanged, or a copy pointing at the variant file. */
  readonly asset: T;
  readonly requested: AuraAssetVariant;
  /** The variant whose file is fetched. Differs from `requested` only on a fallback. */
  readonly used: AuraAssetVariant;
  readonly url: string;
  /** Always true: every file loads SHA-256 checked (against the manifest digest or a first-load pin). */
  readonly verified: true;
  /**
   * Where the digest comes from: `"optimized"` (the asset's own hash), `"manifest"` (`sourceHash` / `mobileHash`),
   * `"pinned"` (an earlier load pinned it; `asset.hash` carries it) or `"pin-on-first-load"` (the loader computes and
   * pins it before parsing; `asset.hash` is unset until then).
   */
  readonly verification: AssetVariantVerification;
  readonly warning?: { readonly code: AssetVariantWarningCode; readonly message: string };
}

const VALID = new Set<AuraAssetVariant>(["optimized", "source", "mobile"]);

/** Validates the app option; `undefined` means the default `"optimized"`. */
export function normalizeAssetVariant(value: unknown): AuraAssetVariant {
  if (value === undefined) return "optimized";
  if (typeof value === "string" && VALID.has(value as AuraAssetVariant)) return value as AuraAssetVariant;
  throw new TypeError(`assets.variant must be "optimized", "source" or "mobile" (got ${JSON.stringify(value)})`);
}

/** Pick the file `asset` loads for `requested` (see the module comment for the rules). */
export function resolveAssetVariant<T extends AssetVariantInput>(asset: T, requested: unknown): ResolvedAssetVariant<T> {
  const variant = normalizeAssetVariant(requested);
  const keep = (warning?: ResolvedAssetVariant<T>["warning"]): ResolvedAssetVariant<T> => ({
    asset, requested: variant, used: warning ? "optimized" : variant, url: asset.url, verified: true, verification: "optimized", ...(warning ? { warning } : {})
  });
  if (variant === "optimized" || (asset.type !== undefined && asset.type !== "model")) return keep();
  const label = `asset "${asset.id ?? asset.url}"`;
  const url = variant === "source" ? asset.variants?.source : asset.variants?.mobile;
  if (typeof url !== "string" || url.length === 0) {
    return keep({
      code: "ASSET_VARIANT_UNAVAILABLE",
      message: `ASSET_VARIANT_UNAVAILABLE: ${label} has no "${variant}" variant; loading the optimized file ${asset.url}. ` +
        (variant === "mobile"
          ? "Run aura3d assets optimize with the mobile profile, then aura3d assets typegen --route."
          : "Run aura3d assets typegen --route so the typed module records the source URL.")
    });
  }
  // The same file under another name: nothing to switch, the optimized digest still applies.
  if (url === asset.url) return keep();
  const dependencies = asset.integrity?.dependencies;
  if (dependencies && Object.keys(dependencies).length > 0) {
    return keep({
      code: "ASSET_VARIANT_UNVERIFIABLE",
      message: `ASSET_VARIANT_UNVERIFIABLE: ${label} binds dependency digests to its optimized document only, so the "${variant}" variant ` +
        `(${url}) cannot be verified; loading the optimized file ${asset.url}.`
    });
  }
  const variantHash = variant === "source" ? asset.variants?.sourceHash : asset.variants?.mobileHash;
  const manifestHash = typeof variantHash === "string" && variantHash.length > 0 ? variantHash : undefined;
  const pinned = manifestHash ? undefined : pinnedAssetVariantDigest(url);
  const hash = manifestHash ?? pinned;
  const verification: AssetVariantVerification = manifestHash ? "manifest" : pinned ? "pinned" : "pin-on-first-load";
  const { integrity: _requestIntegrity, expectedUrl: _expectedUrl, ...request } = (asset.request ?? {}) as Record<string, unknown>;
  const { hash: _hash, sha256: _sha256, integrity: _integrity, requiredDecoders, ...rest } = asset as AssetVariantInput & Record<string, unknown>;
  const next = {
    ...rest,
    url,
    ...(hash ? { hash } : {}),
    // The optimized file's decoder list does not describe the source file; the loader sniffs the GLB itself.
    ...(variant !== "source" && requiredDecoders ? { requiredDecoders } : {}),
    ...(asset.request ? { request } : {})
  } as unknown as T;
  return {
    asset: next,
    requested: variant,
    used: variant,
    url,
    verified: true,
    verification,
    ...(manifestHash ? {} : {
      warning: {
        code: "ASSET_VARIANT_DIGEST_PINNED" as const,
        message: `ASSET_VARIANT_DIGEST_PINNED: ${label} "${variant}" variant (${url}) has no recorded SHA-256, so the runtime pins the digest ` +
          "of its first load and checks every load against it. Re-run aura3d assets typegen --route to record the variant digest."
      }
    })
  };
}
