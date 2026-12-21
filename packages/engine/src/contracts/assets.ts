/**
 * C-17 — asset manifest plumbing (engine side, CONTRACTS.md). Provider: PRD 05.
 * Flag: A3D_QR_ASSETS. Declaration-only additions land on AuraAssetDefinition,
 * AuraModelOptions and AuraCreateAppOptions in index.ts (PR 0a).
 */

// AuraAssetDefinition (index.ts:951) additions:
//   variants?: { source?: string; mobile?: string; sourceHash?: string; mobileHash?: string };
//   requiredDecoders?: readonly ("meshopt"|"draco"|"ktx2")[];
//   lods?: readonly { level: number; screenCoverage: number }[];
//   colliderUrl?: string;
//   budget?: { triangles: number; gpuBytesHigh: number }
// AuraModelOptions additions: lod?: false | "auto" | { bias?: number; crossFadeSeconds?: number }; collider?: "auto" | "bounds" | false
// AuraCreateAppOptions.assets?: { decoders?: { basePath?: string; meshopt?: boolean; draco?: boolean; ktx2?: boolean; workerCount?: number }; variant?: "optimized" | "source" | "mobile"; maxTextureSize?: number; lod?: false }

export interface AuraAssetDecodersOption { readonly basePath?: string; readonly meshopt?: boolean; readonly draco?: boolean; readonly ktx2?: boolean; readonly workerCount?: number; }
export interface AuraAssetsOption {
  readonly decoders?: AuraAssetDecodersOption;
  /**
   * Which file each model asset loads (C-17). `"optimized"` (default) loads the asset's `url`, the file
   * `aura3d assets optimize` derived. `"source"` loads `variants.source` (the admitted original) and
   * `"mobile"` loads `variants.mobile` (the mobile-profile file), both written by
   * `aura3d assets typegen --route`. A variant is SHA-256 checked against `variants.sourceHash` /
   * `variants.mobileHash`. Without that digest (a typed module generated before the digests were recorded) the
   * runtime computes the file's SHA-256 on its first load, pins it per URL (memory and `localStorage`) and checks
   * that load and every later one against the pin, so changed bytes fail with `AssetIntegrityError`;
   * `app.diagnostics().warnings` reports `ASSET_VARIANT_DIGEST_PINNED` until the module is regenerated. An asset without the requested variant, or one whose integrity binds
   * dependency digests to the optimized document, loads `url` and reports `ASSET_VARIANT_UNAVAILABLE` /
   * `ASSET_VARIANT_UNVERIFIABLE` (once per asset). `app.diagnostics().assets[i].variant` names the
   * variant each asset loaded. Non-model assets always load `url`.
   */
  readonly variant?: "optimized" | "source" | "mobile";
  readonly maxTextureSize?: number;
  readonly lod?: false;
  /**
   * Non-secret, unique authentication generation for this app or worker.
   * It overrides asset-level generations and is fixed for the owner's lifetime.
   * Dispose and recreate the app or worker with a fresh generation whenever
   * ambient credentials or authorization change. Game audio has its own
   * independent security-context API.
   *
   * Request-policy-aware caches do not reuse requests that may use browser
   * credentials when no generation is supplied. This value partitions cache
   * identity; it is not sent as an authentication credential.
   */
  readonly securityContext?: string;
}

export interface AuraAssetLodOption { readonly bias?: number; readonly crossFadeSeconds?: number; }
export type AuraModelLodOption = false | "auto" | AuraAssetLodOption;
export type AuraModelColliderOption = "auto" | "bounds" | false;
export type AuraAssetRequiredDecoder = "meshopt" | "draco" | "ktx2";
/**
 * Alternate files of one model asset, written by `aura3d assets typegen --route`: the admitted `source`
 * and the `mobile`-profile output, each with the SHA-256 (`sha256-<hex>`) its fetch is checked against.
 */
/**
 * Alternate files of a model asset (C-17), written by `aura3d assets typegen --route`. `sourceHash` / `mobileHash`
 * (`sha256-<hex>`) are the SHA-256 of `source` / `mobile`; typegen always records them (hashing the file on disk when
 * the manifest lacks the digest). A missing digest is pinned on the first load instead (see `AuraAssetsOption.variant`).
 */
export interface AuraAssetVariants {
  /** URL of the admitted source file. */
  readonly source?: string;
  /** URL of the mobile-profile file from `aura3d assets optimize`. */
  readonly mobile?: string;
  /** SHA-256 of `source`. */
  readonly sourceHash?: string;
  /** SHA-256 of `mobile`. */
  readonly mobileHash?: string;
}
export interface AuraAssetLodLevel { readonly level: number; readonly screenCoverage: number; }
export interface AuraAssetBudget { readonly triangles: number; readonly gpuBytesHigh: number; }
