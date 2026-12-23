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

describe("asset-runtime entries of @aura3d/rendering and @aura3d/animation", () => {
  it("provides the renderer services the package root did, for an app on another renderer entry", async () => {
    // First, before any other test loads the root: with `@aura3d/rendering/production-runtime` nothing else provides these.
    const registries = await import("../../../packages/rendering/src/program/StockRegistries");
    const { frameUniformsSlot, instanceBufferSlot, programCacheSlot } = await import("@aura3d/rendering/contracts");
    const { materialLobes } = await import("../../../packages/rendering/src/contracts/materialLobes");
    const lobes = () => materialLobes({ values: { A3D_QR_MATERIALS: true }, on: () => true }).map((lobe) => lobe.id);
    const slots = () => [frameUniformsSlot.provided, instanceBufferSlot.provided, programCacheSlot.provided];
    expect(registries.registeredPrd06SkinningPaletteCache()).toBeUndefined();
    expect(slots()).toEqual([false, false, false]);
    expect(lobes()).toEqual([]);
    const { skinningPaletteCache } = await import("@aura3d/rendering/asset-runtime");
    expect(registries.registeredPrd06SkinningPaletteCache()).toBe(skinningPaletteCache);
    expect(slots()).toEqual([true, true, true]);
    expect(lobes()).toEqual(expect.arrayContaining(["clearcoat", "sheen", "transmission", "iridescence", "anisotropy"]));
    // The factory is registered once it gets as far as using the device.
    const device = new Proxy({}, { get: () => { throw new Error("device used"); } });
    let sky: unknown;
    try { sky = registries.createRegisteredProbeSkyPass(device as never); } catch (error) { sky = error; }
    expect(sky).not.toBeNull();
  });

  it("exports the same objects as the package roots, so instanceof and shared caches agree", async () => {
    type Module = Record<string, unknown>;
    const rendering = await import("@aura3d/rendering/asset-runtime") as Module;
    const renderingRoot = await import("@aura3d/rendering") as Module;
    expect(Object.keys(rendering).length).toBeGreaterThan(30);
    for (const name of Object.keys(rendering)) expect(rendering[name], name).toBe(renderingRoot[name]);
    const animation = await import("@aura3d/animation/asset-runtime") as Module;
    const animationRoot = { ...await import("@aura3d/animation/lanes") as Module, ...await import("@aura3d/animation") as Module };
    expect(Object.keys(animation).length).toBeGreaterThan(20);
    for (const name of Object.keys(animation)) expect(animation[name], name).toBe(animationRoot[name]);
  }, 120_000);

  it("are the only way @aura3d/assets loads those packages: a root import puts a second copy of them in the bundle", () => {
    const wide = readdirSync(SOURCE, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts") && !file.endsWith(".d.ts"))
      .flatMap((file) => runtimeSpecifiers(join(SOURCE, file)).map((specifier) => `${file}: ${specifier}`))
      .filter((entry) => /: @aura3d\/(?:rendering|animation|animation\/lanes)$/.test(entry));
    expect(wide).toEqual([]);
  });
});
