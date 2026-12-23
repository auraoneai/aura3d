/** Loads the sky drawn into reflection-probe faces. */

let loading: Promise<void> | undefined;

/**
 * Load the sky pass that `renderer.renderProbeFace(..., { sky })` draws. `@aura3d/engine` loads it with its sky and
 * atmosphere effects. An app that uses `@aura3d/rendering` on its own awaits this before the first capture that asks
 * for a sky; without it that capture has no sky and the renderer says so in the console.
 *
 * @example
 * ```ts
 * import { prepareProbeSky } from "@aura3d/rendering";
 *
 * await prepareProbeSky();
 * // renderer.renderProbeFace(scene, 0, target, viewProjection, { sky });
 * ```
 */
export function prepareProbeSky(): Promise<void> {
  return loading ??= Promise.all([import("../atmosphere/SkyBackgroundPass.js"), import("../program/StockRegistries.js")]).then(([sky, registries]) => {
    registries.registerProbeSkyPassFactory((device) => new sky.SkyBackgroundPass(device));
  }).catch((error: unknown) => {
    loading = undefined;
    throw error;
  });
}
