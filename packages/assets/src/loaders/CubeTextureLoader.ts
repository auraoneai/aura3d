import { createThreeCompatFileLoaderDiagnostic } from "./LoaderDiagnostics";

/**
 * Migration helper that checks the six face files of a cube map exist on disk and returns one
 * {@link ThreeCompatLoaderDiagnostic} per face. It decodes no pixels and creates no texture. Throws unless
 * exactly six paths are given. Node only.
 *
 * @example
 * import { CubeTextureLoaderThreeCompat } from "@aura3d/engine/assets";
 *
 * const faces = ["px", "nx", "py", "ny", "pz", "nz"].map((face) => `public/env/sky-${face}.png`);
 * const reports = new CubeTextureLoaderThreeCompat().load(faces);
 * console.log(reports.filter((report) => report.status === "missing").map((report) => report.uri));
 */
export class CubeTextureLoaderThreeCompat {
  load(uris: readonly string[]) {
    if (uris.length !== 6) throw new Error("CubeTextureLoaderThreeCompat requires six faces.");
    return uris.map((uri) => createThreeCompatFileLoaderDiagnostic("CubeTextureLoaderThreeCompat", uri));
  }
}
