import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createThreeCompatFileLoaderDiagnostic, type ThreeCompatLoaderDiagnostic } from "./LoaderDiagnostics";

/** What {@link OBJLoaderThreeCompat} reports for one `.obj` file: counts of `v` and `f` lines, the `mtllib` names, and the file-level diagnostic. */
export interface ThreeCompatLoadedObjAsset {
  readonly uri: string;
  readonly vertices: number;
  readonly faces: number;
  readonly mtllibs: readonly string[];
  readonly diagnostic: ThreeCompatLoaderDiagnostic;
}

/**
 * Migration helper that reads an `.obj` file from disk and counts its `v ` and `f ` lines and lists its
 * `mtllib` references. It builds no geometry. Use {@link OBJLoader} to load a model for rendering. Node only,
 * synchronous, and it throws if the file cannot be read.
 *
 * @example
 * import { OBJLoaderThreeCompat } from "@aura3d/engine/assets";
 *
 * const summary = new OBJLoaderThreeCompat().load("public/models/crate.obj");
 * console.log(summary.vertices, summary.faces, summary.mtllibs);
 */
export class OBJLoaderThreeCompat {
  load(uri: string): ThreeCompatLoadedObjAsset {
    const text = readFileSync(resolve(uri), "utf8");
    return {
      uri,
      vertices: text.split("\n").filter((line) => line.startsWith("v ")).length,
      faces: text.split("\n").filter((line) => line.startsWith("f ")).length,
      mtllibs: text.split("\n").filter((line) => line.startsWith("mtllib ")).map((line) => line.slice("mtllib ".length).trim()),
      diagnostic: createThreeCompatFileLoaderDiagnostic("OBJLoaderThreeCompat", uri)
    };
  }
}
