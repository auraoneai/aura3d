// Imported on first use by BuiltinFormatRegistry. No barrel re-exports this
// module, so its parser stays out of an application that never loads the format.
import { FBXLoader } from "../loaders/FBXLoader.js";
import { adaptBuiltinFormat, type BuiltinFormatAdapterFactory } from "./shared.js";

export const create: BuiltinFormatAdapterFactory = (limits, entry) =>
  adaptBuiltinFormat(entry, new FBXLoader({ maxBytes: limits.maxFileBytes, maxArrayElements: limits.maxElements * 4, maxTexturePixels: limits.maxPixels }));
