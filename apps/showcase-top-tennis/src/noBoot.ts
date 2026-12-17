/**
 * Prevents `examples/aura-slam/main` from auto-booting on module evaluation so
 * `apps/showcase-top-tennis/src/main.ts` can launch with the upgraded 6.4.0 showcase renderer.
 */
declare global {
  var __AURA_SLAM_NO_BOOT__: boolean | undefined;
}
globalThis.__AURA_SLAM_NO_BOOT__ = true;
export {};
