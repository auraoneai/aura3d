// Imported on first use by BuiltinFormatRegistry. No barrel re-exports this
// module, so its parser stays out of an application that never loads the format.
import { RhinoLoader } from "../loaders/RhinoLoader.js";
import { adaptBuiltinFormat, type BuiltinFormatAdapterFactory } from "./shared.js";

export const create: BuiltinFormatAdapterFactory = (limits, entry) =>
  adaptBuiltinFormat(entry, new RhinoLoader({ limits: { maxFileBytes: limits.maxFileBytes, maxVertices: Math.min(limits.maxElements, 1_000_000), maxFaces: Math.min(limits.maxElements, 1_000_000) } }));
