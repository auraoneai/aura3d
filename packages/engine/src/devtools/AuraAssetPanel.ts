import type { AuraAssetLoadState } from "../agent-api/index.js";

/**
 * One row of an asset debug table: the id, URL and status of one asset the scene references, as reported by
 * `app.diagnostics().assets`. The status comes from scene validation at mount: `"ready"` means the asset has a URL
 * and `"optional-missing"` means an optional asset has none yet, in which case `message` says so. It does not show
 * whether the file has finished downloading; use `app.loading` for that.
 */
export interface AuraAssetPanelRow {
  readonly id: string;
  readonly status: AuraAssetLoadState["status"];
  readonly url: string;
  readonly message?: string;
}

/**
 * Maps `app.diagnostics().assets` to plain rows for a debug table, keeping `id`, `status`, `url` and `message` and
 * dropping type, hash and provenance. Pure and synchronous: it builds no DOM and keeps the input order.
 *
 * @example
 * import { createAuraApp, scene } from "@aura3d/engine";
 * import { createAuraAssetPanelRows } from "@aura3d/engine/devtools";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
 * for (const row of createAuraAssetPanelRows(app.diagnostics().assets)) {
 *   console.log(row.id, row.status, row.url, row.message ?? "");
 * }
 */
export function createAuraAssetPanelRows(assets: readonly AuraAssetLoadState[]): readonly AuraAssetPanelRow[] {
  return assets.map((asset) => ({
    id: asset.id,
    status: asset.status,
    url: asset.url,
    message: asset.message
  }));
}
