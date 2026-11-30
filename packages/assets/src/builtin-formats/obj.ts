// Imported on first use by BuiltinFormatRegistry. No barrel re-exports this
// module, so its parser stays out of an application that never loads the format.
import type { AssetLoadRequest, AssetLoader } from "../AssetLoader.js";
import type { GLTFAsset } from "../GLTFLoader.js";
import type { LoadContext } from "../LoadContext.js";
import { OBJLoader } from "../OBJLoader.js";
import { adaptBuiltinFormat, type BuiltinFormatAdapterFactory } from "./shared.js";

export const create: BuiltinFormatAdapterFactory = (limits, entry) => {
  const loader = new OBJLoader();
  // OBJLoader takes its size limit from the request. Apply the registry's file limit there,
  // without raising a lower limit the caller set. The loader's own 64 MiB ceiling still applies.
  const limited: AssetLoader<GLTFAsset> = {
    type: loader.type,
    canLoad: (request: AssetLoadRequest) => loader.canLoad(request),
    load: (request: AssetLoadRequest, context: LoadContext) => loader.load({ ...request, maxBytes: Math.min(request.maxBytes ?? limits.maxFileBytes, limits.maxFileBytes) }, context),
    dispose: (asset: GLTFAsset) => loader.dispose(asset)
  };
  return adaptBuiltinFormat(entry, limited);
};
