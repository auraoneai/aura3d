import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createThreeCompatFileLoaderDiagnostic, type ThreeCompatLoaderDiagnostic } from "./LoaderDiagnostics";

/** What {@link MTLLoaderThreeCompat} reports for one `.mtl` file: the material names it declares and the file-level diagnostic. */
export interface ThreeCompatLoadedMtlAsset {
  readonly uri: string;
  readonly materials: readonly string[];
  readonly diagnostic: ThreeCompatLoaderDiagnostic;
}

/**
 * Migration helper that reads an `.mtl` file from disk and lists the names on its `newmtl` lines. It parses
 * no colours or texture maps. Use {@link OBJLoader} to load materials for rendering. Node only, synchronous,
 * and it throws if the file cannot be read.
 *
 * @example
 * import { MTLLoaderThreeCompat } from "@aura3d/engine/assets";
 *
 * const library = new MTLLoaderThreeCompat().load("public/models/crate.mtl");
 * console.log(library.materials); // e.g. ["wood", "metal-bands"]
 */
export class MTLLoaderThreeCompat {
  load(uri: string): ThreeCompatLoadedMtlAsset {
    const text = readFileSync(resolve(uri), "utf8");
    return {
      uri,
      materials: text.split("\n").filter((line) => line.startsWith("newmtl ")).map((line) => line.slice("newmtl ".length).trim()),
      diagnostic: createThreeCompatFileLoaderDiagnostic("MTLLoaderThreeCompat", uri)
    };
  }
}
