import { beforeAll, describe, expect, it } from "vitest";
import { attributeBundle, ONE_CUBE_CONSUMER, type BundleAttribution } from "../../../tools/bundle-size/attribution.ts";

/**
 * What a one-cube app loads before it can run. The app imports `createAuraApp`, `scene` and `primitives`
 * only, so builder namespaces it never names must not be on its critical path. The bundle is built from
 * the workspace sources with the same esbuild settings as `tools/bundle-size`.
 */
describe("one-cube consumer critical path", () => {
  let report: BundleAttribution;
  const bytesOf = (path: string): number => report.modules.find((module) => module.path === path)?.bytes ?? 0;

  beforeAll(async () => {
    // Since 8bf5ddc769 `createAuraApp` is a synchronous facade that loads the full runtime with `import()`
    // (createAuraApp.ts loadFullRuntime) before the first frame of any non-minimal scene; the default cube
    // takes that path, so those boot imports are part of what the app loads before it can run. The cube's
    // default PBR material makes the compiler load the materials lane (lanes/optionalLoader.ts) before it too.
    report = await attributeBundle({
      stdin: ONE_CUBE_CONSUMER,
      bootImports: [
        "packages/engine/src/lanes/core.ts",
        "packages/engine/src/agent-api/app/createAuraAppCore.ts",
        "packages/engine/src/lanes/prd04.ts"
      ]
    });
  }, 180_000);

  it("attributes every critical-path byte to a module and an import chain", () => {
    const attributed = report.modules.reduce((total, module) => total + module.bytes, 0);
    // esbuild's per-module bytes exclude chunk wrappers and cross-chunk import statements.
    expect(attributed).toBeGreaterThan(report.criticalJsBytes * 0.97);
    expect(attributed).toBeLessThanOrEqual(report.criticalJsBytes);
    const renderer = report.modules.find((module) => module.path === "packages/rendering/src/Renderer.ts");
    expect(renderer?.chain[0]).toBe("bundle-attribution-entry.ts");
    expect(renderer?.chain.at(-1)).toBe("packages/rendering/src/Renderer.ts");
  });

  it.each([
    "packages/engine/src/agent-api/nodes/prefabs/index.ts",
    "packages/engine/src/agent-api/nodes/prefabs/cityBlock.ts",
    "packages/engine/src/agent-api/nodes/city.ts",
    "packages/engine/src/agent-api/nodes/instances.ts",
    "packages/engine/src/agent-api/nodes/model.ts",
    "packages/engine/src/agent-api/nodes/charts.ts",
    "packages/engine/src/agent-api/nodes/neon.ts",
    "packages/engine/src/agent-api/nodes/product.ts"
  ])("leaves the unused builder namespace %s out", (path) => {
    expect(bytesOf(path)).toBe(0);
  });

  // A scene without a model does not load the module that creates model actors. It is fetched with
  // `import()` when the first model mounts; the small modules the lanes call synchronously stay.
  it.each([
    "packages/engine/src/production-runtime/TypedGLBActor.ts",
    "packages/engine/src/production-runtime/actor/TypedGLBActorAnimation.ts",
    "packages/engine/src/production-runtime/actor/TypedGLBActorLod.ts",
    "packages/engine/src/production-runtime/actor/ModelTextureShare.ts",
    "packages/engine/src/production-runtime/LodSelector.ts"
  ])("leaves the model actor module %s off the critical path", (path) => {
    expect(bytesOf(path)).toBe(0);
  });

  it("keeps the model-handle seams the lanes call synchronously, and keeps them small", () => {
    const seams = bytesOf("packages/engine/src/production-runtime/actor/TypedGLBActorSeams.ts");
    const animationSeams = bytesOf("packages/engine/src/production-runtime/actor/TypedGLBActorAnimationSeams.ts");
    expect(seams).toBeGreaterThan(0);
    expect(animationSeams).toBeGreaterThan(0);
    expect(seams + animationSeams).toBeLessThan(8_000);
  });

  it("still carries what one cube needs", () => {
    expect(bytesOf("packages/engine/src/agent-api/nodes/primitives.ts")).toBeGreaterThan(0);
    expect(bytesOf("packages/engine/src/agent-api/nodes/scene.ts")).toBeGreaterThan(0);
    expect(bytesOf("packages/engine/src/agent-api/app/createAuraAppCore.ts")).toBeGreaterThan(0);
  });
});
