/**
 * PRD-16 05-S11 — decoder bundle budgets on the default model() path:
 *   - initial growth ≤ 3 KB gz (decoder wiring delta on the engine entry)
 *   - meshopt decoder lazy, ≤ 20 KB gz (vendored file, runtime URL fetch)
 *   - draco + basis + wasm decoders never enter an initial JS chunk —
 *     they load through `${basePath}...` dynamic-import URLs, so esbuild
 *     must not attribute any packages/assets/vendor/ input to the bundle.
 */

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build, type Plugin } from "esbuild";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "..", "..", "..", "..");
const MESHOPT_VENDOR = "packages/assets/vendor/meshopt/meshopt_decoder.mjs";
const BUDGET_INITIAL_GROWTH_GZ = 3 * 1024;
const BUDGET_MESHOPT_GZ = 20 * 1024;

function loadGeneratedAliases(): Map<string, string> {
  const generated = JSON.parse(readFileSync(resolve(root, "tsconfig.paths.generated.json"), "utf8")) as {
    compilerOptions?: { paths?: Record<string, string[]> };
  };
  const aliases = new Map<string, string>();
  for (const [specifier, targets] of Object.entries(generated.compilerOptions?.paths ?? {})) {
    const target = targets[0];
    if (!target || specifier.includes("*") || target.includes("*")) continue;
    aliases.set(specifier, resolve(root, target));
  }
  return aliases;
}

const aliasPlugin: Plugin = {
  name: "aura3d-source-alias",
  setup(buildApi) {
    const aliases = loadGeneratedAliases();
    buildApi.onResolve({ filter: /^@aura3d\// }, (args) => {
      const target = aliases.get(args.path);
      return target ? { path: target } : undefined;
    });
  },
};

async function bundle(stdinContents: string) {
  // Code splitting on, so a dynamic `import()` becomes its own on-demand chunk. The initial
  // bundle is the entry chunk plus every chunk it reaches through static imports; a lazily
  // imported decoder (the meshopt `import("meshoptimizer/decoder")` fallback) is not part of it.
  const result = await build({
    stdin: { contents: stdinContents, resolveDir: root, loader: "ts" },
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    minify: true,
    metafile: true,
    splitting: true,
    outdir: "out",
    plugins: [aliasPlugin],
    external: ["three", "node:*"],
  });
  const outputs = result.metafile!.outputs;
  // The stdin entry is the one output whose entry point is `<stdin>`; other outputs with an entry point are the
  // engine's own dynamic-import chunks.
  const entry = Object.keys(outputs).find((key) => outputs[key]!.entryPoint === "<stdin>");
  expect(entry).toBeDefined();
  const initial = new Set<string>();
  const queue = [entry!];
  while (queue.length > 0) {
    const key = queue.pop()!;
    if (initial.has(key) || !outputs[key]) continue;
    initial.add(key);
    for (const imported of outputs[key]!.imports) if (imported.kind === "import-statement" && !imported.external) queue.push(imported.path);
  }
  const fileFor = (key: string) => result.outputFiles!.find((file) => file.path === resolve(root, key));
  return {
    gzipBytes: [...initial].reduce((sum, key) => sum + gzipSync(fileFor(key)!.contents).length, 0),
    // Modules that contribute bytes to the initial chunks. `metafile.inputs` also lists every
    // parsed module (including ones esbuild drops), so it is not evidence of what ships.
    emitted: [...initial].flatMap((key) =>
      Object.entries(outputs[key]!.inputs)
        .filter(([, info]) => info.bytesInOutput > 0)
        .map(([input]) => input.replaceAll("\\", "/"))
    ),
  };
}

const ENGINE_ENTRY = 'export * from "./packages/engine/src/public/index.ts";';
const DECODER_ENTRY = `${ENGINE_ENTRY}\nexport { createAppAssetDecoders } from "./packages/engine/src/agent-api/AssetDecoders";`;
// Decoder payloads that must load lazily: the vendored copies, the npm
// packages they come from, and any wasm.
const LAZY_DECODER_INPUT = /packages\/assets\/vendor\/|\/node_modules\/draco3d\/|\/meshoptimizer\/meshopt_decoder|basis_transcoder|draco_decoder|\.wasm$/;

describe("PRD-05 bundle budgets", () => {
  it("decoder wiring adds ≤ 3 KB gz to the initial engine bundle", async () => {
    const base = await bundle(ENGINE_ENTRY);
    const withDecoders = await bundle(DECODER_ENTRY);
    expect(withDecoders.gzipBytes - base.gzipBytes).toBeLessThanOrEqual(BUDGET_INITIAL_GROWTH_GZ);
  }, 120_000);

  it("keeps draco/basis/meshopt decoders and wasm out of the initial bundle", async () => {
    const { emitted } = await bundle(DECODER_ENTRY);
    expect(emitted.length).toBeGreaterThan(0);
    expect(emitted.filter((input) => LAZY_DECODER_INPUT.test(input))).toEqual([]);
  }, 120_000);

  it("vendored meshopt decoder stays ≤ 20 KB gz", () => {
    const file = resolve(root, MESHOPT_VENDOR);
    expect(existsSync(file)).toBe(true);
    expect(gzipSync(readFileSync(file)).length).toBeLessThanOrEqual(BUDGET_MESHOPT_GZ);
  });
});
