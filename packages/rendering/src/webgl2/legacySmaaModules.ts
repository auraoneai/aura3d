// Its own module because the package barrel exports the preload: exporting it from LegacyPost.ts put that file and the whole
// WebGL2 device into the first load of every bundle.

// The legacy chain's SMAA 1x runs the same three programs the v2 graph's S11 stage runs. Like S11 (§8.14) the
// programs and lookup tables load lazily, so a flag-off frame without SMAA never carries them. A mount whose post bag
// submits `smaa` preloads them (`preloadLegacySmaa`, awaited with the scene compile), so its first frame is
// anti-aliased; a pass added later presents without SMAA and records `SMAA_PENDING` until they arrive (never silent).
export type LegacySmaaModules = {
  readonly glsl: typeof import("../post/shaders/smaa.glsl");
  readonly textures: typeof import("../post/smaa/textures");
};
let legacySmaaModules: LegacySmaaModules | null = null;
let legacySmaaLoad: Promise<void> | null = null;

/** Settles once the legacy SMAA programs/lookups requested so far have loaded (or failed). */
export function legacySmaaSettled(): Promise<void> {
  return legacySmaaLoad ?? Promise.resolve();
}

/**
 * Starts loading the legacy chain's SMAA programs and lookup tables (idempotent) and settles when they are in. Mounts
 * whose post bag submits a `smaa` pass await it before the first frame, so that frame is anti-aliased instead of
 * recording `SMAA_PENDING`. A failed load settles (never rejects); the frame path retries it.
 */
export function preloadLegacySmaa(): Promise<void> {
  legacySmaaReady();
  return legacySmaaSettled();
}

/** True once the legacy SMAA modules are loaded (the next `smaa` frame runs the three S11 programs). */
export function legacySmaaLoaded(): boolean {
  return legacySmaaModules !== null;
}

/** The loaded modules, or `null` while the load this starts is pending. */
export function legacySmaaReady(): LegacySmaaModules | null {
  if (legacySmaaModules) return legacySmaaModules;
  legacySmaaLoad ??= Promise.all([import("../post/shaders/smaa.glsl"), import("../post/smaa/textures")])
    .then(([glsl, textures]) => { legacySmaaModules = { glsl, textures }; })
    .catch(() => { legacySmaaLoad = null; });
  return null;
}
