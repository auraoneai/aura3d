// Imported on first use by BuiltinFormatRegistry. No barrel re-exports this
// module, so its parser stays out of an application that never loads the format.
import { createMD2GLTFAsset, MD2Loader, type MD2Asset } from "../loaders/AnimationFormatLoaders.js";
import { ProjectedGLTFLoader } from "../loaders/ProjectedGLTFLoader.js";
import { adaptBuiltinFormat, type BuiltinFormatAdapterFactory } from "./shared.js";

export const create: BuiltinFormatAdapterFactory = (limits, entry) =>
  adaptBuiltinFormat(entry, new ProjectedGLTFLoader<MD2Asset>("md2", new MD2Loader({ maxBytes: limits.maxFileBytes, maxVertices: limits.maxElements, maxDecodedBytes: limits.maxDecodedBytes }),
    (asset) => createMD2GLTFAsset(asset, { maxBytes: limits.maxDecodedBytes })));
