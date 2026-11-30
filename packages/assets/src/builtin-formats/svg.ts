// Imported on first use by BuiltinFormatRegistry. No barrel re-exports this
// module, so its parser stays out of an application that never loads the format.
import { ProjectedGLTFLoader, withSVGPaintOrder } from "../loaders/ProjectedGLTFLoader.js";
import { createSVGGLTFAsset, SVGLoader, type SVGAsset } from "../loaders/VectorFormatLoaders.js";
import { adaptBuiltinFormat, type BuiltinFormatAdapterFactory } from "./shared.js";

export const create: BuiltinFormatAdapterFactory = (limits, entry) =>
  withSVGPaintOrder(adaptBuiltinFormat(entry, new ProjectedGLTFLoader<SVGAsset>("svg", new SVGLoader({ maxBytes: limits.maxFileBytes }), (asset) => createSVGGLTFAsset(asset))));
