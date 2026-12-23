/** Loads and registers the physical material lobes for code that is about to need them. */

let loading: Promise<void> | undefined;

/**
 * Register the physical material lobes: clearcoat, sheen, transmission, volume, specular, IOR, iridescence, anisotropy,
 * dispersion and the rest, with the shader features and the scene capture they draw with. They sit in a module of their
 * own that is fetched on the first call, so a bundled app that draws none of them does not download them.
 *
 * `Renderer.create()` with the materials feature on and `createGLTFRenderResources()` for a file that uses one already
 * do this. Call it yourself only when you construct `new Renderer(...)` directly or read `materialLobes()` before either
 * has run. Repeated calls share one load.
 *
 * @example
 * ```ts
 * import { allMaterialLobes, ensureMaterialLobes } from "@aura3d/rendering";
 *
 * await ensureMaterialLobes();
 * console.log(allMaterialLobes().some((lobe) => lobe.id === "clearcoat")); // true
 * ```
 */
export function ensureMaterialLobes(): Promise<void> {
  return loading ??= import("./registerPhysicalMaterials.js").then((module) => module.registerPhysicalMaterials()).catch((error: unknown) => {
    loading = undefined;
    throw error;
  });
}
