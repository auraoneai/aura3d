// Imported on first use by BuiltinFormatRegistry. No barrel re-exports this
// module, so its parser stays out of an application that never loads the format.
import { PLYLoader, STLLoader } from "../loaders/MeshFormatLoaders.js";
import { adaptBuiltinFormat, meshFormatLimits, type BuiltinFormatAdapterFactory } from "./shared.js";

/** PLY and STL share one parser module. */
export const create: BuiltinFormatAdapterFactory = (limits, entry) =>
  adaptBuiltinFormat(entry, entry.id === "stl" ? new STLLoader(undefined, meshFormatLimits(limits)) : new PLYLoader(undefined, meshFormatLimits(limits)));
