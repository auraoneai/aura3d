// Imported on first use by BuiltinFormatRegistry. No barrel re-exports this
// module, so its parser stays out of an application that never loads the format.
import { ColladaLoader } from "../loaders/ColladaLoader.js";
import { adaptBuiltinFormat, type BuiltinFormatAdapterFactory } from "./shared.js";

export const create: BuiltinFormatAdapterFactory = (limits, entry) =>
  adaptBuiltinFormat(entry, new ColladaLoader({ maxBytes: Math.min(limits.maxFileBytes, 32 * 1024 * 1024), maxVertices: Math.min(limits.maxElements, 250_000) }));
