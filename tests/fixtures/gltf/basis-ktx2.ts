import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";

/** Encode a uniform RGBA image with the installed Basis Universal codec. */
export async function encodeBasisFixture(uastcMipChain = false, zstd = false, alphaRamp = false): Promise<Uint8Array> {
  const require = createRequire(import.meta.url);
  const root = dirname(require.resolve("@loaders.gl/textures"));
  const encoderPath = resolve(root, "libs/basis_encoder.js");
  const encoderModule = { exports: {} as any };
  new Function("module", "exports", "require", "__dirname", "__filename", readFileSync(encoderPath, "utf8"))(
    encoderModule, encoderModule.exports, require, dirname(encoderPath), encoderPath
  );
  const basis = await encoderModule.exports({ wasmBinary: readFileSync(resolve(root, "libs/basis_encoder.wasm")) });
  basis.initializeBasis();
  const encoder = new basis.BasisEncoder();
  try {
    const pixels = new Uint8Array(8 * 8 * 4);
    for (let offset = 0; offset < pixels.length; offset += 4) pixels.set([32, 128, 224, alphaRamp ? (offset / 4 % 8) * 32 + 16 : 255], offset);
    encoder.setCreateKTX2File(true);
    encoder.setSliceSourceImage(0, pixels, 8, 8, false);
    encoder.setPerceptual(false);
    encoder.setQualityLevel(128);
    encoder.setUASTC(uastcMipChain);
    encoder.setMipGen(uastcMipChain);
    if (uastcMipChain) encoder.setKTX2UASTCSupercompression(zstd);
    const destination = new Uint8Array(65536);
    const length = encoder.encode(destination);
    if (length <= 0) throw new Error("Basis fixture encoding failed");
    const bytes = destination.slice(0, length);
    if (alphaRamp) {
      const header = new DataView(bytes.buffer);
      bytes[header.getUint32(48, true) + 14] = 2;
    }
    return bytes;
  } finally {
    encoder.delete();
  }
}
