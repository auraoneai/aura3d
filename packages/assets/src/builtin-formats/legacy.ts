// Imported on first use by BuiltinFormatRegistry. No barrel re-exports this
// module, so its parser stays out of an application that never loads the format.
import { AMFLoader, KMZLoader, LDrawLoader, TDSLoader, VRMLLoader } from "../loaders/LegacySceneLoaders.js";
import { adaptBuiltinFormat, legacySceneLimits, type BuiltinFormatAdapterFactory } from "./shared.js";

/** AMF, 3DS, VRML, LDraw and KMZ share one parser module. */
export const create: BuiltinFormatAdapterFactory = (limits, entry) => {
  const options = legacySceneLimits(limits);
  switch (entry.id) {
    case "amf": return adaptBuiltinFormat(entry, new AMFLoader(options));
    case "legacy3ds": return adaptBuiltinFormat(entry, new TDSLoader(options));
    case "vrml": return adaptBuiltinFormat(entry, new VRMLLoader(options));
    case "ldraw": return adaptBuiltinFormat(entry, new LDrawLoader(options));
    case "kmz": return adaptBuiltinFormat(entry, new KMZLoader(options));
    default: throw new Error(`Not a legacy scene format: ${entry.id}`);
  }
};
