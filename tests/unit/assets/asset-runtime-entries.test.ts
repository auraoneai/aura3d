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
  it("register nothing on import, and Renderer.create provides the renderer services", async () => {
    // First, before any other test loads the root. Bundlers drop imports made only for their setup, so the entry has none
    // (tests/unit/packaging/bundled-registrations.test.ts runs real bundles).
    const registries = await import("../../../packages/rendering/src/program/StockRegistries");
    const { frameUniformsSlot, instanceBufferSlot, programCacheSlot } = await import("@aura3d/rendering/contracts");
    const { materialLobes } = await import("../../../packages/rendering/src/contracts/materialLobes");
    const flags = { values: { A3D_QR_MATERIALS: true }, on: () => true };
    const lobes = () => materialLobes(flags).map((lobe) => lobe.id);
    const slots = () => [frameUniformsSlot.provided, instanceBufferSlot.provided, programCacheSlot.provided];
    const { skinningPaletteCache } = await import("@aura3d/rendering/asset-runtime");
    expect(registries.registeredPrd06SkinningPaletteCache()).toBe(skinningPaletteCache);
    expect(slots()).toEqual([false, false, false]);
    expect(lobes()).toEqual([]);
    const { createRenderer } = await import("../../../packages/rendering/src/renderer/RendererFactory");
    (await createRenderer({ backend: "mock", width: 4, height: 4 })).dispose();
    expect(slots()).toEqual([true, true, true]);
    expect(lobes()).toEqual([]);
    (await createRenderer({ backend: "mock", width: 4, height: 4, qrFlags: flags })).dispose();
    expect(lobes()).toEqual(expect.arrayContaining(["clearcoat", "sheen", "transmission", "iridescence", "anisotropy"]));
    // An app that registers the exported transmission capture itself, as it had to before 6.5.2, still can.
    const { registerFrameContributor } = await import("../../../packages/rendering/src/contracts/frameGraph");
    const { transmissionFrameContributor } = await import("../../../packages/rendering/src/forward/Transmission");
    const remove = registerFrameContributor(transmissionFrameContributor);
    expect(() => registerFrameContributor({ ...transmissionFrameContributor, id: transmissionFrameContributor.id } as never)).toThrow("REGISTRY_DUPLICATE");
    remove();
    // The factory is registered once it gets as far as using the device.
    expect(registries.createRegisteredProbeSkyPass({} as never)).toBeNull();
    const { prepareProbeSky } = await import("../../../packages/rendering/src/probes/prepareProbeSky");
    await prepareProbeSky();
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
    const animationRoot = await import("@aura3d/animation") as Module;
    expect(Object.keys(animation).length).toBeGreaterThan(10);
    for (const name of Object.keys(animation)) expect(animation[name], name).toBe(animationRoot[name]);
  }, 120_000);

  it("are the only way @aura3d/assets loads those packages: a root import puts a second copy of them in the bundle", () => {
    const wide = readdirSync(SOURCE, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts") && !file.endsWith(".d.ts"))
      .flatMap((file) => runtimeSpecifiers(join(SOURCE, file)).map((specifier) => `${file}: ${specifier}`))
      .filter((entry) => /: @aura3d\/(?:rendering|animation)$/.test(entry));
    expect(wide).toEqual([]);
  });
});
