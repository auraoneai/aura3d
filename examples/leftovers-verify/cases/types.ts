import type { AuraCreateAppOptions, scene } from "@aura3d/engine";

/** One verification case: a scene, optional `createAuraApp` options, and an optional post-ready probe run against the app. */
export interface LeftoverCase {
  readonly scene: ReturnType<typeof scene>;
  readonly appOptions?: Partial<AuraCreateAppOptions>;
  /** Runs after `app.ready()`; its result is stored on `window.__LEFTOVERS__.probe`. */
  readonly afterReady?: (app: import("@aura3d/engine").AuraApp) => unknown | Promise<unknown>;
  /** Live probe read by `window.__LEFTOVERS__.live()` (e.g. sim state per frame). */
  readonly live?: () => Record<string, unknown>;
}
export type LeftoverCaseTable = Record<string, () => LeftoverCase | Promise<LeftoverCase>>;
