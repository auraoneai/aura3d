import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const SOURCE = resolve(import.meta.dirname, "../../../packages/assets/src");

/** Specifiers `file` loads at run time (type-only imports are erased). */
function runtimeSpecifiers(file: string): string[] {
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, removeComments: true }
  });
  return ts.preProcessFile(outputText, true, true).importedFiles.map((item) => item.fileName);
}

describe("@aura3d/rendering/asset-runtime", () => {
  it("registers the shared skinning palette cache without the package root or the prd06 lane", async () => {
    // First, before any other test loads the root: an app on `@aura3d/rendering/production-runtime` relies on it.
    const { registeredPrd06SkinningPaletteCache } = await import("../../../packages/rendering/src/program/StockRegistries");
    expect(registeredPrd06SkinningPaletteCache()).toBeUndefined();
    const { skinningPaletteCache } = await import("@aura3d/rendering/asset-runtime");
    expect(registeredPrd06SkinningPaletteCache()).toBe(skinningPaletteCache);
  });

  it("exports the same objects as the package root, so instanceof and shared caches agree", async () => {
    const narrow = await import("@aura3d/rendering/asset-runtime") as Record<string, unknown>;
    const root = await import("@aura3d/rendering") as Record<string, unknown>;
    expect(Object.keys(narrow).length).toBeGreaterThan(30);
    for (const name of Object.keys(narrow)) expect(narrow[name], name).toBe(root[name]);
  }, 120_000);

  it("is the only way @aura3d/assets loads the renderer: the package root would put a second renderer in the bundle", () => {
    const roots = readdirSync(SOURCE, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts") && !file.endsWith(".d.ts"))
      .filter((file) => runtimeSpecifiers(join(SOURCE, file)).includes("@aura3d/rendering"));
    expect(roots).toEqual([]);
  });
});
