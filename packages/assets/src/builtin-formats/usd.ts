// Imported on first use by BuiltinFormatRegistry. No barrel re-exports this
// module, so its parser stays out of an application that never loads the format.
import { USDLoader } from "../loaders/USDLoader.js";
import { adaptBuiltinFormat, type BuiltinFormatAdapterFactory } from "./shared.js";

export const create: BuiltinFormatAdapterFactory = (limits, entry) =>
  adaptBuiltinFormat(entry, new USDLoader(undefined, { maxFileBytes: limits.maxFileBytes, maxExpandedBytes: limits.maxExpandedBytes, maxVertices: Math.min(limits.maxElements, 250_000) }));
