import { createThreeCompatFileLoaderDiagnostic, type ThreeCompatLoaderDiagnostic } from "./LoaderDiagnostics";

/** What {@link ThreeCompatGLTFLoader} reports for one glTF path: the file-level diagnostic and a fixed list of feature names. */
export interface ThreeCompatLoadedGltfAsset {
  readonly uri: string;
  readonly diagnostic: ThreeCompatLoaderDiagnostic;
  readonly capabilities: readonly string[];
}

/**
 * Migration helper that reports whether a glTF or GLB file exists on disk and its size. It does not open the
 * file: `capabilities` and `decoderNeeds` are the same fixed lists for every path. Use {@link GLTFLoader} to
 * load a model. Node only.
 *
 * @example
 * import { ThreeCompatGLTFLoader } from "@aura3d/engine/assets";
 *
 * const report = new ThreeCompatGLTFLoader().load("public/models/robot.glb");
 * console.log(report.diagnostic.status, report.diagnostic.bytes);
 */
export class ThreeCompatGLTFLoader {
  load(uri: string): ThreeCompatLoadedGltfAsset {
    return {
      uri,
      diagnostic: createThreeCompatFileLoaderDiagnostic("ThreeCompatGLTFLoader", uri, {
        decoderNeeds: ["draco-if-extension-present", "meshopt-if-extension-present", "ktx2-if-extension-present"]
      }),
      capabilities: ["pbr", "animations", "skins", "morph-targets", "images", "textures", "extension-diagnostics"]
    };
  }
}
