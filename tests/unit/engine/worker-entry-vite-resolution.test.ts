/**
 * Row 41: the worker case of examples/formats-verify imports
 * `@aura3d/engine/worker` and creates the packaged render worker with
 * `new Worker(new URL("./render.worker.js", import.meta.url), { type: "module" })`.
 * This proves, without a full `vite build`, that the route's own Vite config
 * resolves that import and the worker URL to the source worker entry, and that
 * the worker entry bundles as an ES module worker with every import resolved
 * (esbuild over the worker entry only, using the config's aliases).
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Plugin as EsbuildPlugin } from "esbuild";
import { resolveConfig } from "vite";
import { describe, expect, it } from "vitest";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const route = path.join(repo, "examples/formats-verify");

describe("formats-verify worker entry resolution", () => {
  it("resolves @aura3d/engine/worker and the packaged worker URL through the route's Vite config", async () => {
    const { default: routeConfig } = await import("../../../examples/formats-verify/vite.config");
    const config = await resolveConfig({ ...routeConfig, configFile: false, logLevel: "silent" } as never, "build");
    expect(config.worker.format).toBe("es");
    const resolve = config.createResolver();
    const workerModule = await resolve("@aura3d/engine/worker", path.join(route, "cases/worker.ts"));
    expect(workerModule).toBeDefined();
    expect(workerModule!.replace(/\\/g, "/")).toMatch(/packages\/engine\/src\/public\/worker\.ts$/);
    // workerFactory names the emitted `.js`; the route's worker plugins map it to the source entry.
    const factory = path.join(repo, "packages/engine/src/agent-api/app/workerFactory.ts");
    const requested = path.join(path.dirname(factory), "render.worker.js");
    // The route config passes the worker plugins as a factory (`worker.plugins: () => [...]`).
    const factoryPlugins = (routeConfig as { worker: { plugins: () => readonly unknown[] } }).worker.plugins;
    const plugins = factoryPlugins().flat() as readonly { name?: string; resolveId?: (id: string) => unknown }[];
    const sourceEntries = plugins.find((plugin) => plugin.name === "a3d-source-worker-entries");
    expect(sourceEntries).toBeDefined();
    const resolved = sourceEntries!.resolveId!(requested) as string;
    expect(resolved).toBe(requested.replace(/\.js$/, ".ts"));
    expect(existsSync(resolved)).toBe(true);
  });

  it("bundles the render worker entry as an ES module with every import resolved", async () => {
    const { default: routeConfig } = await import("../../../examples/formats-verify/vite.config");
    const config = await resolveConfig({ ...routeConfig, configFile: false, logLevel: "silent" } as never, "build");
    const resolve = config.createResolver();
    const viteResolve: EsbuildPlugin = {
      name: "vite-config-resolve",
      setup(builder) {
        builder.onResolve({ filter: /^@aura3d\// }, async (args) => {
          const found = await resolve(args.path, args.importer);
          return found ? { path: found } : { errors: [{ text: `unresolved ${args.path}` }] };
        });
        // Source worker entries named by their emitted `.js` file, as the route's worker plugin maps them.
        builder.onResolve({ filter: /\.worker\.js$/ }, (args) => {
          const file = path.resolve(args.resolveDir, args.path);
          return existsSync(file) ? { path: file } : { path: file.replace(/\.js$/, ".ts") };
        });
      }
    };
    const result = await build({
      entryPoints: [path.join(repo, "packages/engine/src/agent-api/app/render.worker.ts")],
      bundle: true, write: false, format: "esm", platform: "browser", target: "es2022", logLevel: "silent",
      plugins: [viteResolve],
      loader: { ".wasm": "file", ".png": "file", ".glb": "file", ".svg": "file" }, outdir: path.join(repo, "tmp/esbuild-worker-check"),
      // Optional peers the engine loads only on request.
      external: ["rhino3dm", "@dimforge/*", "node:*"]
    });
    expect(result.errors).toEqual([]);
    const main = result.outputFiles.find((file) => file.path.endsWith("render.worker.js"))!;
    expect(main.text).toContain("installWorkerRenderer");
    expect(main.text.length).toBeGreaterThan(10_000);
  }, 120_000);
});
