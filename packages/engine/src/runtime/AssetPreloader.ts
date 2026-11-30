import {
  createResourceManager,
  type AuraResourceDescriptor,
  type AuraResourceManager,
  type AuraResourceManagerEvidence,
  type AuraResourceRecord
} from "./ResourceManager.js";

/**
 * Outcome of `preloadAll`. `loaded` and `failed` are the manager's records in state `"ready"` and `"error"`, which
 * includes records from earlier calls on the same manager. `ok` is true when no record failed and at least as many
 * are ready as descriptors were passed, so a list that repeats an id reports `ok: false`.
 */
export interface AuraAssetPreloadResult {
  readonly ok: boolean;
  readonly loaded: readonly AuraResourceRecord[];
  readonly failed: readonly AuraResourceRecord[];
  readonly evidence: AuraResourceManagerEvidence;
}

/**
 * Loads a list of resources through one `AuraResourceManager` and reports which succeeded. Made by
 * `createAssetPreloader`.
 */
export interface AuraAssetPreloader {
  /** The manager that holds the loaded resources; read them with `manager.get(id)`. */
  readonly manager: AuraResourceManager;
  /**
   * Starts every load at once and waits for all of them to settle. Never rejects: failures are reported in the
   * result.
   */
  preloadAll(descriptors: readonly AuraResourceDescriptor[]): Promise<AuraAssetPreloadResult>;
  /** Disposes every resource of the manager and resolves with its final summary. */
  disposeAll(): Promise<AuraResourceManagerEvidence>;
}

/**
 * Wraps a resource manager (a new one by default) with `preloadAll`, for a loading screen that needs one result for a
 * whole list. Loads run in parallel and take no reference, so the resources stay cached until `disposeAll()` or the
 * manager disposes them.
 *
 * @example
 * import { createAssetPreloader } from "@aura3d/engine/devtools";
 *
 * const preloader = createAssetPreloader();
 * const result = await preloader.preloadAll([
 *   { id: "level-1", kind: "json", url: "/levels/level-1.json" },
 *   { id: "theme", kind: "audio", url: "/audio/theme.ogg" }
 * ]);
 * for (const record of result.failed) console.warn(record.id, record.error);
 * console.log(`${result.evidence.ready} of ${result.evidence.total} loaded`, result.ok);
 * const level = preloader.manager.get<{ name: string }>("level-1");
 */
export function createAssetPreloader(manager: AuraResourceManager = createResourceManager()): AuraAssetPreloader {
  return {
    manager,
    async preloadAll(descriptors) {
      await Promise.allSettled(descriptors.map((descriptor) => manager.preload(descriptor)));
      const records = manager.records();
      const loaded = records.filter((record) => record.status === "ready");
      const failed = records.filter((record) => record.status === "error");
      return {
        ok: failed.length === 0 && loaded.length >= descriptors.length,
        loaded,
        failed,
        evidence: manager.evidence
      };
    },
    disposeAll() {
      return manager.disposeAll();
    }
  };
}
