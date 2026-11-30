// Imported on first use by BuiltinFormatRegistry. No barrel re-exports this
// module, so its parser stays out of an application that never loads the format.
import { createVOXFormatAdapter } from "../loaders/VoxelFormatLoaders.js";
import { meshFormatLimits, type BuiltinFormatAdapterFactory } from "./shared.js";

export const create: BuiltinFormatAdapterFactory = (limits) => createVOXFormatAdapter({ ...meshFormatLimits(limits), maxVoxelCount: limits.maxElements });
