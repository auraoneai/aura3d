// Imported on first use by BuiltinFormatRegistry. No barrel re-exports this
// module, so its parser stays out of an application that never loads the format.
import { Model3MFLoader } from "../loaders/Model3MFLoader.js";
import { adaptBuiltinFormat, type BuiltinFormatAdapterFactory } from "./shared.js";

export const create: BuiltinFormatAdapterFactory = (limits, entry) =>
  adaptBuiltinFormat(entry, new Model3MFLoader({ maxArchiveBytes: limits.maxFileBytes, maxExpandedBytes: limits.maxExpandedBytes, maxVertices: limits.maxElements, maxTriangles: limits.maxElements }));
