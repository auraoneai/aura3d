import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build as viteBuild } from "vite";
import { describe, expect, it } from "vitest";
import { auraConsumer } from "../../../tools/packed-consumer-check/r187-profiles.js";
import {
  AuraColorParseError,
  camera,
  environments,
  material,
  primitives,
  scene
} from "../../../packages/engine/src/public/index.js";
import { isMinimalDirectWebGL2Scene } from "../../../packages/engine/src/agent-api/app/directWebGL2Kernel.js";
import { collectW3 } from "../../../tools/bench-vs-threejs/run-w-ambition.mjs";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const THREE_CUBE_GZIP_BYTES = 129.1 * 1024;
const CUBE_STARTUP_TARGET_BYTES = 50 * 1024;

describe("WP-3b: @aura3d/engine cube barrel tree-shaking", () => {
  it("bundles exact r187-profiles auraConsumer('cube') with <= 50 KB gz startup, 0 WASM, <= 7 chunks, and 0 rendering/HDRI bytes", async () => {
    // Rollup/Vite (used by create-aura3d & production browser builds) tree-shakes `export * as`
    // namespaces per member; stock esbuild retains whole namespaces on member access (evanw/esbuild#1737).
    const outDir = mkdtempSync(join(tmpdir(), "aura-cube-treeshake-"));
    try {
      const entryFile = join(outDir, "cube-consumer.ts");
      const distDir = join(outDir, "dist");
      writeFileSync(entryFile, auraConsumer("cube"), "utf8");
      const builtPublicEntry = join(REPO_ROOT, "dist", "engine", "public", "index.js");
      const built = await viteBuild({
        root: outDir,
        logLevel: "silent",
        resolve: {
          alias: [{ find: /^@aura3d\/engine$/, replacement: builtPublicEntry }]
        },
        build: {
          outDir: distDir,
          emptyOutDir: true,
          minify: "esbuild",
          rollupOptions: {
            input: entryFile,
            treeshake: true,
            external: ["@dimforge/rapier3d-compat", "recast-navigation", "recast-navigation/generators"],
            output: {
              entryFileNames: "cube.mjs",
              chunkFileNames: "chunk-[name]-[hash].mjs"
            }
          }
        }
      });
      const rollOutput = Array.isArray(built) ? built[0] : built;
      const chunks = rollOutput && "output" in rollOutput ? rollOutput.output : [];
      type RollupChunk = Extract<(typeof chunks)[number], { readonly type: "chunk" }>;
      const chunkMap = new Map<string, RollupChunk>();
      let entryChunk: RollupChunk | undefined;
      for (const item of chunks) {
        if (item.type === "chunk") {
          chunkMap.set(item.fileName, item);
          if (item.isEntry) entryChunk = item;
        }
      }
      expect(entryChunk).toBeTruthy();

      const startupNames = new Set<string>();
      const queue = [entryChunk!.fileName];
      while (queue.length > 0) {
        const current = queue.pop()!;
        if (startupNames.has(current)) continue;
        startupNames.add(current);
        const ch = chunkMap.get(current);
        for (const imp of ch?.imports ?? []) queue.push(imp);
      }

      let startupJsGzip = 0;
      let startupWasmGzip = 0;
      let hasEmbeddedHdri = false;
      const renderingInputs: string[] = [];
      const assetsInputs: string[] = [];

      for (const fileName of readdirSync(distDir)) {
        if (fileName.endsWith(".wasm")) {
          startupWasmGzip += gzipSync(readFileSync(join(distDir, fileName)), { level: 9 }).length;
        }
      }
      for (const name of startupNames) {
        const bytes = readFileSync(join(distDir, name));
        startupJsGzip += gzipSync(bytes, { level: 9 }).length;
        const text = bytes.toString("utf8");
        if (/neutralEmbedded|softboxEmbedded/.test(text)) hasEmbeddedHdri = true;
        const ch = chunkMap.get(name);
        for (const modId of Object.keys(ch?.modules ?? {})) {
          const norm = modId.replaceAll("\\", "/");
          if (norm.includes("/dist/rendering/") || norm.includes("/packages/rendering/")) renderingInputs.push(norm);
          if (norm.includes("/dist/assets/") || norm.includes("/packages/assets/")) assetsInputs.push(norm);
        }
      }

      expect(startupWasmGzip).toBe(0);
      expect(startupJsGzip + startupWasmGzip).toBeLessThanOrEqual(THREE_CUBE_GZIP_BYTES);
      expect(startupJsGzip + startupWasmGzip).toBeLessThanOrEqual(CUBE_STARTUP_TARGET_BYTES);
      expect(startupNames.size).toBeLessThanOrEqual(7); // <= 8 HTTP requests including HTML
      expect(hasEmbeddedHdri).toBe(false);
      expect(renderingInputs).toEqual([]);
      // `app.loading` answers before the runtime loads, so the request policy (option merging, URL redaction, abort
      // merging; two leaf modules, about 1 KB) ships. No loader, manager or decoder does.
      expect(assetsInputs.map((path) => path.split("/").pop()).sort()).toEqual(["assetRequestOptions.js", "eitherSignal.js"]);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  }, 120_000);

  it("preserves scene(), material.basic(), material.pbr(), and environments.none() runtime behavior", () => {
    const basicMat = material.basic({ color: "#d86a3a" });
    expect(basicMat.kind).toBe("custom");
    expect(basicMat.custom?.uniformAliases).toEqual({ color: "clColor", opacity: "clOpacity" });
    expect(basicMat.custom?.uniforms?.clOpacity).toEqual({ type: "f32", value: 1 });
    expect(typeof basicMat.custom?.glsl.fragment).toBe("string");
    expect(typeof basicMat.custom?.wgsl?.fragment).toBe("string");

    const pbrMat = material.pbr({ color: "#d86a3a", roughness: 0.45, metalness: 0.3 });
    expect(pbrMat.color).toBe("#d86a3a");
    expect(pbrMat.roughness).toBe(0.45);
    expect(pbrMat.metalness).toBe(0.3);
    expect(pbrMat.metallic).toBe(0.3);

    const envNode = environments.none().toJSON();
    expect(envNode).toMatchObject({ kind: "environment", environment: "none" });

    const world = scene()
      .background("#000000")
      .camera(camera.perspective({ position: [2, 2, 4], target: [0, 0, 0], fov: 45 }))
      .add(primitives.box({ name: "subject", castShadow: false, material: basicMat }).runtime({ id: "subject" }))
      .add(environments.none());

    const snapshot = world.toJSON();
    expect(snapshot.background).toBe("#000000");
    expect(snapshot.nodes).toHaveLength(2);
    expect(
      isMinimalDirectWebGL2Scene(snapshot, {
        scene: snapshot,
        effects: false,
        renderer: { backend: "webgl2", allowFallback: false }
      })
    ).toBe(true);

    // Invalid colors still throw AuraColorParseError / COLOR_INVALID.
    expect(() => scene().background("not-a-color")).toThrow(AuraColorParseError);
    expect(() => material.pbr({ color: "not-a-color" })).toThrow(AuraColorParseError);
  });

  it("supports standalone pure material.basic fallback when full material extensions are absent", () => {
    const extKey = Symbol.for("aura3d.material.extensions");
    const saved = (globalThis as Record<symbol, unknown>)[extKey];
    (globalThis as Record<symbol, unknown>)[extKey] = undefined;
    try {
      const basic = material.basic({ color: "#d86a3a" });
      expect(basic.kind).toBe("custom");
      expect(basic.custom?.uniformAliases).toEqual({ color: "clColor", opacity: "clOpacity" });
      expect(basic.custom?.uniforms?.clOpacity).toEqual({ type: "f32", value: 1 });
      expect(basic.custom?.wgsl?.vertex).toContain("@aura3d-bindings");
      expect(basic.custom?.wgsl?.fragment).toContain("@aura3d-bindings");

      const world = scene()
        .background("#000000")
        .camera(camera.perspective({ position: [2, 2, 4], target: [0, 0, 0], fov: 45 }))
        .add(primitives.box({ name: "subject", castShadow: false, material: basic }))
        .add(environments.none());
      expect(
        isMinimalDirectWebGL2Scene(world.toJSON(), {
          scene: world,
          effects: false,
          renderer: { backend: "webgl2", allowFallback: false }
        })
      ).toBe(true);
    } finally {
      (globalThis as Record<symbol, unknown>)[extKey] = saved;
    }
  });

  it("collectW3 accepts both browser.json full-session transfers and build.json startup.outputs", () => {
    const workDir = mkdtempSync(join(tmpdir(), "aura-w3-collect-"));
    const evidenceRoot = join(workDir, "evidence");
    const candidate = "deadbeef1234567890abcdef1234567890abcdef";
    try {
      const browserPath = join(workDir, "browser.json");
      writeFileSync(
        browserPath,
        JSON.stringify({
          schema: "aura3d.r187-esbuild-browser/2",
          source: { commit: candidate },
          comparator: "0.187.0",
          compression: "gzip-9",
          browser: { name: "Chromium", version: "136", profile: "headless" },
          profiles: {
            cube: {
              aura: { session: { jsGzip: 32_222, wasmGzip: 0, codeGzip: 32_222 } },
              control: { session: { jsGzip: 132_183, wasmGzip: 0, codeGzip: 132_183 } }
            }
          }
        })
      );
      const fromBrowser = collectW3({ candidate, evidenceRoot: join(evidenceRoot, "browser"), buildJsonPath: browserPath });
      expect(fromBrowser.entry.failures).toBe(0);
      expect(fromBrowser.entry.data.fullSession).toBe(true);
      expect(fromBrowser.entry.data.aura).toEqual({ js: 32_222, wasm: 0 });
      expect(fromBrowser.entry.data.three).toEqual({ js: 132_183, wasm: 0 });

      const buildPath = join(workDir, "build.json");
      writeFileSync(
        buildPath,
        JSON.stringify({
          schema: "aura3d.r187-esbuild-source/2",
          source: { commit: candidate },
          comparator: "0.187.0",
          compression: "gzip-9",
          esbuild: "0.28.0",
          node: process.version,
          builds: {
            cube: {
              outputs: [
                { file: "dist/entry.js", bytes: 93_000, gzipBytes: 32_000 },
                { file: "dist/lazy-core.js", bytes: 8_000_000, gzipBytes: 2_500_000 }
              ],
              startup: {
                outputs: ["dist/entry.js"]
              }
            },
            "control-cube": {
              outputs: [{ file: "dist/three.js", bytes: 500_000, gzipBytes: 132_183 }],
              startup: {
                outputs: ["dist/three.js"]
              }
            }
          }
        })
      );
      const fromBuild = collectW3({ candidate, evidenceRoot: join(evidenceRoot, "build"), buildJsonPath: buildPath });
      expect(fromBuild.entry.failures).toBe(0);
      expect(fromBuild.entry.data.fullSession).toBe(true);
      expect(fromBuild.entry.data.aura).toEqual({ js: 32_000, wasm: 0 });
      expect(fromBuild.entry.data.three).toEqual({ js: 132_183, wasm: 0 });
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });
});
