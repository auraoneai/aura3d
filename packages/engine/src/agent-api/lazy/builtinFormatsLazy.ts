/**
 * Narrow lazy facade for the built-in model format registry (see `assetsBrowserLazy.ts`).
 * It is imported the first time a model in a non-glTF built-in format (OBJ, FBX, STL, ...)
 * is loaded, so the registry and its scene helpers stay off the critical path of ".".
 */
export { createBuiltinFormatRegistry } from "@aura3d/assets/gltf-runtime";
