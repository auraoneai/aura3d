// Imported on first use by BuiltinFormatRegistry. No barrel re-exports this
// module, so its parser stays out of an application that never loads the format.
import { ScientificRenderableLoader, type ScientificFormat } from "../loaders/ScientificFormatLoaders.js";
import { adaptBuiltinFormat, type BuiltinFormatAdapterFactory } from "./shared.js";

/** PCD, PDB, VTK, XYZ and G-code share one parser module. */
export const create: BuiltinFormatAdapterFactory = (limits, entry) =>
  adaptBuiltinFormat(entry, new ScientificRenderableLoader(entry.id as ScientificFormat, { maxBytes: limits.maxFileBytes, maxElements: limits.maxElements, maxOutputBytes: limits.maxDecodedBytes }));
