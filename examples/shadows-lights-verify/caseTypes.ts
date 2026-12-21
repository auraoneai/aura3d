/**
 * Verification cases for the shadows-lights lane. Each case mounts one scene on the backend named by
 * `?backend=webgl2|webgpu`, waits for the first complete frame (the engine sets `data-aura3d-ready`), then times
 * `frames` frames and publishes `window.__AURA3D_VERIFY__` and `data-verify-done="true"`.
 */
import type { AuraApp, AuraSceneBuilder } from "@aura3d/engine";

export interface VerifyFrameBudget {
  /** Median frame time the case must stay under on a real Apple GPU at 1280x720, ms. */
  readonly webgl2: number;
  readonly webgpu: number;
}

export interface VerifyCase {
  readonly id: string;
  readonly title: string;
  /** Builds the scene. Called once per mount. */
  readonly build: () => AuraSceneBuilder;
  /** Quality tier passed to `renderer.quality.tier` (default "high"). */
  readonly tier?: "low" | "medium" | "high" | "ultra";
  /** Extra `createAuraApp` options merged over the defaults (shallow, `renderer` merged one level). */
  readonly appOptions?: Readonly<Record<string, unknown>>;
  readonly frameBudgetMs: VerifyFrameBudget;
  /** Human-readable pass criteria for the captured frame; copied into the cases JSON. */
  readonly criteria: readonly string[];
  /** Optional per-frame animation (moves casters/lights) so caching paths are exercised. */
  readonly animate?: (app: AuraApp, timeSeconds: number) => void;
  /** Optional probe returning extra JSON for `window.__AURA3D_VERIFY__.probe`. */
  readonly probe?: (app: AuraApp) => unknown;
}
