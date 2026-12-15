// Imported on first use by BuiltinFormatRegistry. No barrel re-exports this
// module, so its parser stays out of an application that never loads the format.
import { createMD2ProjectedAdapter } from "../loaders/AnimationFormatLoaders.js";
import type { BuiltinFormatAdapterFactory } from "./shared.js";

export const create: BuiltinFormatAdapterFactory = (limits, entry) => createMD2ProjectedAdapter(limits, entry.supportedVersions);
