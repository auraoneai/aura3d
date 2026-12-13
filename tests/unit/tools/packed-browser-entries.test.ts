import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";
import { packBrowser } from "../../../packages/engine/pack-browser.mjs";

it("keeps browser entries synchronous and shares their state without evaluating a lazy feature", async () => {
  const root = await mkdtemp(join(tmpdir(), "aura3d-browser-entries-"));
  try {
    const dist = join(root, "dist");
    await mkdir(dist);
    await writeFile(join(root, "package.json"), JSON.stringify({
      type: "module",
      sideEffects: ["./dist/subpath-only.js"],
      exports: {
        ".": { browser: "./dist/browser/engine.js", "aura3d-physics-eager": "./dist/engine.js" },
        "./renderer": { browser: "./dist/browser/renderer.js", "aura3d-physics-eager": "./dist/renderer.js" },
        "./extras": { browser: "./dist/browser/extras.js", "aura3d-physics-eager": "./dist/extras.js" }
      }
    }));
    await Promise.all([
      writeFile(join(dist, "engine.js"), 'export { state } from "./renderer.js"; export const feature = () => import("./feature.js");'),
      writeFile(join(dist, "renderer.js"), 'export const state = {}; export const asset = new URL("./worker.js", import.meta.url);'),
      writeFile(join(dist, "feature.js"), 'import { state } from "./renderer.js"; state.loaded = true; export { state };'),
      writeFile(join(dist, "extras.js"), 'import "./subpath-only.js"; export { state } from "./renderer.js";'),
      writeFile(join(dist, "subpath-only.js"), 'import { state } from "./renderer.js"; state.extrasLoaded = true;')
    ]);
    await packBrowser(root);
    const browser = join(dist, "browser");
    const engine = await import(pathToFileURL(join(browser, "engine.js")).href);
    const renderer = await import(pathToFileURL(join(browser, "renderer.js")).href);
    expect(engine.state).toBe(renderer.state);
    expect(renderer.asset.href).toBe(pathToFileURL(join(dist, "worker.js")).href);
    expect(engine.state.loaded).toBeUndefined();
    expect(engine.state.extrasLoaded).toBeUndefined();
    const graph = JSON.parse(await readFile(join(browser, "graph.json"), "utf8"));
    expect(graph.edges).toContainEqual(["engine.js", "feature.js"]);
    const entry = graph.chunks.find((chunk: { file: string }) => chunk.file === "engine.js");
    const shared = graph.chunks.find((chunk: { file: string }) => chunk.file === entry.imports[0]);
    expect(entry.imports).toHaveLength(1);
    expect(shared.imports).toEqual([]);
    expect([...entry.dynamicImports, ...shared.dynamicImports]).toHaveLength(1);
    expect((await engine.feature()).state).toBe(engine.state);
    expect(engine.state.loaded).toBe(true);
    const extras = await import(pathToFileURL(join(browser, "extras.js")).href);
    expect(extras.state).toBe(engine.state);
    expect(engine.state.extrasLoaded).toBe(true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
