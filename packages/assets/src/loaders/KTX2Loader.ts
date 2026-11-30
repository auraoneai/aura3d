import { createThreeCompatFileLoaderDiagnostic } from "./LoaderDiagnostics";

/**
 * Migration helper that reports whether a `.ktx2` file exists on disk, its size, and that it needs the Basis
 * Universal transcoder. It does not read or transcode the texture: use {@link transcodeKTX2BasisTexture} for that. Node only.
 *
 * @example
 * import { KTX2LoaderThreeCompat } from "@aura3d/engine/assets";
 *
 * const report = new KTX2LoaderThreeCompat().load("public/textures/rock.ktx2");
 * console.log(report.status, report.bytes, report.decoderNeeds); // e.g. "loaded" 524288 ["basis-universal-transcoder"]
 */
export class KTX2LoaderThreeCompat {
  load(uri: string) {
    return createThreeCompatFileLoaderDiagnostic("KTX2LoaderThreeCompat", uri, { decoderNeeds: ["basis-universal-transcoder"] });
  }
}
