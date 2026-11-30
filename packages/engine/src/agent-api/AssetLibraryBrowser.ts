import type { AnimationAssetManifest, AnimationAssetManifestEntry, AnimationAssetManifestKind } from "./AnimationAssetManifest.js";

/**
 * Which entries an asset library browser shows. Every field given must match: `kind`, `profile` and `license` by
 * equality, `style` as a case-insensitive substring, and `lipSyncReady` against the entry's own `lipSyncReady` flag.
 * An empty filter shows everything.
 */
export interface AssetLibraryBrowserFilter {
  readonly kind?: AnimationAssetManifestKind;
  readonly profile?: string;
  readonly style?: string;
  readonly license?: string;
  readonly lipSyncReady?: boolean;
}

/**
 * A catalog the browser lists assets from, with its asset count. `offlineCatalog: false` marks a source that needs a
 * network service.
 */
export interface AssetLibraryMarketplaceSource {
  readonly id: string;
  readonly label: string;
  readonly assetCount: number;
  readonly offlineCatalog?: boolean | undefined;
}

/**
 * The current view of an asset library browser: how many entries the manifest has, the entries that pass the filter,
 * the selected id, and whether the visible entries all use typed asset keys and carry a licence.
 */
export interface AssetLibraryBrowserSnapshot {
  readonly kind: "asset-library-browser";
  readonly total: number;
  readonly visible: number;
  readonly selectedId?: string;
  readonly assets: readonly AnimationAssetManifestEntry[];
  /**
   * Flags computed over the visible entries. `editorDropReady` is true when each one has a typed `assets.` key and a
   * licence, which is what `editorReference` requires.
   */
  readonly evidence: {
    readonly typedAssetReferencesOnly: boolean;
    readonly licenseMetadata: boolean;
    readonly editorDropReady: boolean;
    readonly externalServicesIntegrated: false;
  };
}

/**
 * The detail view of one manifest entry: its preview clips, its material preview, and a flat metadata record with
 * licence, asset key, style and source fields for display.
 */
export interface AssetLibraryAssetDetail {
  readonly kind: "asset-library-detail";
  readonly asset: AnimationAssetManifestEntry;
  /**
   * The entry's `preview.animationPreviewClips`, or its `animationClips`. `previewable` is true when there is one.
   */
  readonly animationPreview: {
    readonly clips: readonly string[];
    readonly previewable: boolean;
  };
  /**
   * The entry's material preview. Without one, the count is 0 and `celShadingReady` is true only when the style text
   * contains "animation".
   */
  readonly materialPreview: {
    readonly materialCount: number;
    readonly swatches: readonly string[];
    readonly celShadingReady: boolean;
  };
  readonly metadata: Readonly<Record<string, string | number | boolean | readonly string[]>>;
}

/**
 * A reference to one library asset in the form an editor can drop into a scene: the entry id, its typed asset key as
 * `source`, its licence, category, style and clips.
 */
export interface AssetLibraryEditorReference {
  readonly kind: "aura-asset-ref";
  readonly id: string;
  readonly name: string;
  /** `"audio"` for an audio entry, `"glb"` when the asset key ends in `.glb`, otherwise `"unknown"`. */
  readonly type: "glb" | "audio" | "unknown";
  readonly source: string;
  readonly license: string;
  readonly category: AnimationAssetManifestKind;
  readonly profile?: string | undefined;
  readonly style: string;
  readonly clips?: readonly string[] | undefined;
  readonly lipSyncReady?: boolean | undefined;
}

/**
 * The browser's view across catalog sources: the sources with their summed asset count, whether all of them are
 * offline catalogs, the selected id and the ids visible under the current filter. `externalServicesIntegrated` is
 * always `false`: the browser only reads the manifest it was given.
 */
export interface AssetLibraryMarketplaceSnapshot {
  readonly kind: "asset-library-marketplace-browser";
  readonly sourceCount: number;
  readonly assetCount: number;
  readonly offlineCatalogOnly: boolean;
  readonly externalServicesIntegrated: false;
  readonly sources: readonly AssetLibraryMarketplaceSource[];
  readonly selectedId?: string | undefined;
  readonly visibleAssetIds: readonly string[];
}

/**
 * An in-memory browser over an animation asset manifest: filter the entries, select one, and read its detail or an
 * editor reference. It keeps the filter and the selection as state, never changes the manifest, and loads no file.
 *
 * @example
 * import { AssetLibraryBrowser, defineAnimationAssetManifest } from "@aura3d/engine/devtools";
 *
 * const browser = new AssetLibraryBrowser(defineAnimationAssetManifest([
 *   { id: "pip", kind: "character", assetId: "assets.pip", style: "rounded robot", license: "CC0-1.0", lipSyncReady: true, animationClips: ["Idle", "Wave"] },
 *   { id: "garden", kind: "set", assetId: "assets.garden", style: "moon garden", license: "CC-BY-4.0" }
 * ]));
 * const view = browser.setFilter({ kind: "character" });
 * console.log(view.visible, view.total, view.evidence.editorDropReady); // 1 2 true
 * browser.select("pip");
 * console.log(browser.detail().animationPreview.clips, browser.editorReference().source); // ["Idle", "Wave"] "assets.pip"
 */
export class AssetLibraryBrowser {
  private filter: AssetLibraryBrowserFilter = {};
  private selectedId?: string;

  /**
   * Creates a browser over the manifest with an empty filter and nothing selected. The manifest is kept by reference.
   *
   * @example
   * import { AssetLibraryBrowser, defineAnimationAssetManifest } from "@aura3d/engine/devtools";
   *
   * const manifest = defineAnimationAssetManifest([
   *   { id: "seed", kind: "prop", assetId: "assets.seed", style: "glowing seed", license: "CC0-1.0" }
   * ]);
   * const browser = new AssetLibraryBrowser(manifest);
   * console.log(browser.snapshot().total, browser.snapshot().selectedId); // 1 undefined
   */
  constructor(private readonly manifest: AnimationAssetManifest) {}

  /**
   * Replaces the whole filter and returns the new view. Pass `{}` to show every entry again. The selection is kept
   * even when the selected entry is filtered out.
   *
   * @example
   * import { AssetLibraryBrowser, defineAnimationAssetManifest } from "@aura3d/engine/devtools";
   *
   * const browser = new AssetLibraryBrowser(defineAnimationAssetManifest([
   *   { id: "pip", kind: "character", assetId: "assets.pip", style: "Rounded Robot", license: "CC0-1.0", lipSyncReady: true },
   *   { id: "nova", kind: "character", assetId: "assets.nova", style: "tall robot", license: "CC-BY-4.0", lipSyncReady: true },
   *   { id: "garden", kind: "set", assetId: "assets.garden", style: "moon garden", license: "CC-BY-4.0" }
   * ]));
   * console.log(browser.setFilter({ style: "robot", license: "CC0-1.0" }).assets.map((asset) => asset.id)); // ["pip"]
   * console.log(browser.setFilter({}).visible); // 3
   */
  setFilter(filter: AssetLibraryBrowserFilter): AssetLibraryBrowserSnapshot {
    this.filter = filter;
    return this.snapshot();
  }

  /**
   * Selects an entry by id and returns the view. Throws an `Error` when the manifest has no entry with that id. The
   * selected id is the default for `detail()` and `editorReference()`.
   *
   * @example
   * import { AssetLibraryBrowser, defineAnimationAssetManifest } from "@aura3d/engine/devtools";
   *
   * const browser = new AssetLibraryBrowser(defineAnimationAssetManifest([
   *   { id: "pip", kind: "character", assetId: "assets.pip", style: "rounded robot", license: "CC0-1.0", lipSyncReady: true }
   * ]));
   * console.log(browser.select("pip").selectedId); // "pip"
   * try {
   *   browser.select("nova");
   * } catch (error) {
   *   console.error(String(error)); // "Error: Unknown animation asset: nova"
   * }
   */
  select(id: string): AssetLibraryBrowserSnapshot {
    if (!this.manifest.entries.some((entry) => entry.id === id)) throw new Error(`Unknown animation asset: ${id}`);
    this.selectedId = id;
    return this.snapshot();
  }

  /**
   * Returns the detail view of an entry, by id or of the selected entry. Throws an `Error` for an unknown id, which
   * includes calling it with no id before anything is selected.
   *
   * @example
   * import { AssetLibraryBrowser, defineAnimationAssetManifest } from "@aura3d/engine/devtools";
   *
   * const browser = new AssetLibraryBrowser(defineAnimationAssetManifest([{
   *   id: "pip", kind: "character", assetId: "assets.pip", style: "rounded robot", license: "CC0-1.0", lipSyncReady: true,
   *   animationClips: ["Idle", "Wave"], materialPreview: { materialCount: 2, swatches: ["#7de2ff", "#ffe18e"] }
   * }]));
   * const detail = browser.detail("pip");
   * console.log(detail.animationPreview.previewable, detail.materialPreview.swatches); // true ["#7de2ff", "#ffe18e"]
   * console.log(detail.metadata.license, detail.metadata.assetId); // "CC0-1.0" "assets.pip"
   */
  detail(id: string = this.selectedId ?? ""): AssetLibraryAssetDetail {
    const asset = this.manifest.entries.find((entry) => entry.id === id);
    if (!asset) throw new Error(`Unknown animation asset: ${id}`);
    const clips = asset.preview?.animationPreviewClips ?? asset.animationClips ?? [];
    return {
      kind: "asset-library-detail",
      asset,
      animationPreview: {
        clips,
        previewable: clips.length > 0
      },
      materialPreview: {
        materialCount: asset.materialPreview?.materialCount ?? 0,
        swatches: asset.materialPreview?.swatches ?? [],
        celShadingReady: asset.materialPreview?.celShadingReady ?? asset.style.toLowerCase().includes("animation")
      },
      metadata: {
        ...(asset.sourcePage ? { sourcePage: asset.sourcePage } : {}),
        ...(asset.attribution ? { attribution: asset.attribution } : {}),
        license: asset.license,
        assetId: asset.assetId,
        style: asset.style,
        ...(asset.lipSyncReady !== undefined ? { lipSyncReady: asset.lipSyncReady } : {}),
        ...(asset.metadata ?? {})
      }
    };
  }

  /**
   * Returns a reference an editor can place, for an entry by id or the selected entry. Throws an `Error` for an
   * unknown id, for an asset key that does not start with `assets.`, and for an entry with a blank licence.
   *
   * @example
   * import { AssetLibraryBrowser, defineAnimationAssetManifest } from "@aura3d/engine/devtools";
   *
   * const browser = new AssetLibraryBrowser(defineAnimationAssetManifest([
   *   { id: "theme", kind: "audio", assetId: "assets.theme", style: "lullaby", license: "CC0-1.0" },
   *   { id: "raw", kind: "prop", assetId: "models/raw.glb", style: "crate", license: "CC0-1.0" }
   * ]));
   * const reference = browser.editorReference("theme");
   * console.log(reference.kind, reference.type, reference.source); // "aura-asset-ref" "audio" "assets.theme"
   * try {
   *   browser.editorReference("raw");
   * } catch (error) {
   *   console.error(String(error)); // Error: Animation asset "raw" is not a typed Aura3D asset reference.
   * }
   */
  editorReference(id: string = this.selectedId ?? ""): AssetLibraryEditorReference {
    const asset = this.manifest.entries.find((entry) => entry.id === id);
    if (!asset) throw new Error(`Unknown animation asset: ${id}`);
    if (!asset.assetId.startsWith("assets.")) {
      throw new Error(`Animation asset "${id}" is not a typed Aura3D asset reference.`);
    }
    if (!asset.license.trim()) {
      throw new Error(`Animation asset "${id}" is missing license metadata.`);
    }
    return {
      kind: "aura-asset-ref",
      id: asset.id,
      name: asset.id,
      type: asset.kind === "audio" ? "audio" : asset.assetId.endsWith(".glb") ? "glb" : "unknown",
      source: asset.assetId,
      license: asset.license,
      category: asset.kind,
      profile: asset.profile,
      style: asset.style,
      clips: asset.animationClips,
      lipSyncReady: asset.lipSyncReady ?? asset.mouthCueReady
    };
  }

  /**
   * Returns the view across catalog sources. With no sources it reports one offline source for the manifest itself.
   * `assetCount` is the sum of the counts you pass, and `visibleAssetIds` follows the current filter.
   *
   * @example
   * import { AssetLibraryBrowser, defineAnimationAssetManifest } from "@aura3d/engine/devtools";
   *
   * const browser = new AssetLibraryBrowser(defineAnimationAssetManifest([
   *   { id: "pip", kind: "character", assetId: "assets.pip", style: "rounded robot", license: "CC0-1.0", lipSyncReady: true }
   * ]));
   * const local = browser.marketplaceSnapshot();
   * console.log(local.sources[0]?.id, local.offlineCatalogOnly); // "aura3d-typed-manifest" true
   * const mixed = browser.marketplaceSnapshot([
   *   { id: "studio-pack", label: "Studio pack", assetCount: 120, offlineCatalog: true },
   *   { id: "partner-store", label: "Partner store", assetCount: 900, offlineCatalog: false }
   * ]);
   * console.log(mixed.assetCount, mixed.offlineCatalogOnly); // 1020 false
   */
  marketplaceSnapshot(sources: readonly AssetLibraryMarketplaceSource[] = []): AssetLibraryMarketplaceSnapshot {
    const snapshot = this.snapshot();
    const inferredSources = sources.length > 0
      ? sources
      : [{
        id: "aura3d-typed-manifest",
        label: "Aura3D typed asset manifest",
        assetCount: this.manifest.entries.length,
        offlineCatalog: true
      }];
    return {
      kind: "asset-library-marketplace-browser",
      sourceCount: inferredSources.length,
      assetCount: inferredSources.reduce((count, source) => count + source.assetCount, 0),
      offlineCatalogOnly: inferredSources.every((source) => source.offlineCatalog !== false),
      externalServicesIntegrated: false,
      sources: inferredSources,
      selectedId: this.selectedId,
      visibleAssetIds: snapshot.assets.map((asset) => asset.id)
    };
  }

  /**
   * Returns the current view: the entries that pass the filter, the totals, the selected id and the readiness flags.
   * It filters the manifest again on every call.
   *
   * @example
   * import { AssetLibraryBrowser, defineAnimationAssetManifest } from "@aura3d/engine/devtools";
   *
   * const browser = new AssetLibraryBrowser(defineAnimationAssetManifest([
   *   { id: "pip", kind: "character", assetId: "assets.pip", style: "rounded robot", license: "CC0-1.0", lipSyncReady: true },
   *   { id: "raw", kind: "prop", assetId: "models/raw.glb", style: "crate", license: "" }
   * ]));
   * const view = browser.snapshot();
   * console.log(view.visible, view.evidence.typedAssetReferencesOnly, view.evidence.licenseMetadata); // 2 false false
   */
  snapshot(): AssetLibraryBrowserSnapshot {
    const assets = this.manifest.entries.filter((entry) =>
      (!this.filter.kind || entry.kind === this.filter.kind)
      && (!this.filter.profile || entry.profile === this.filter.profile)
      && (!this.filter.style || entry.style.toLowerCase().includes(this.filter.style.toLowerCase()))
      && (!this.filter.license || entry.license === this.filter.license)
      && (this.filter.lipSyncReady === undefined || entry.lipSyncReady === this.filter.lipSyncReady)
    );
    return {
      kind: "asset-library-browser",
      total: this.manifest.entries.length,
      visible: assets.length,
      selectedId: this.selectedId,
      assets,
      evidence: {
        typedAssetReferencesOnly: assets.every((asset) => asset.assetId.startsWith("assets.")),
        licenseMetadata: assets.every((asset) => asset.license.trim().length > 0),
        editorDropReady: assets.every((asset) => asset.assetId.startsWith("assets.") && asset.license.trim().length > 0),
        externalServicesIntegrated: false
      }
    };
  }
}
