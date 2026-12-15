import { decodeDracoGeometry } from "../GLTFCompressionDecoders.js";
import { loadStandaloneDraco } from "../StandaloneDracoModule.js";
import { normalizeDecoderBasePath } from "../KTX2TranscodeWorker.js";

self.onmessage = async ({ data }) => {
  try {
    if (!data || typeof data !== "object" || !(data.bytes instanceof Uint8Array)) {
      throw new TypeError("Draco worker requires Uint8Array bytes");
    }
    const module = await loadStandaloneDraco(normalizeDecoderBasePath(data.basePath));
    const geometry = decodeDracoGeometry(module, data.bytes, undefined, data.attributeIds);
    self.postMessage({ geometry });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : "Draco decode failed" });
  }
};
