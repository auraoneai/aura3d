import { readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { createFilter } from "vite";

const require = createRequire(import.meta.url);
const requireFromVite = createRequire(require.resolve("vite/package.json"));
const { rollup } = await import(pathToFileURL(requireFromVite.resolve("rollup")).href);

function rebaseAssetUrls(code, id, out) {
  if (!code.includes("import.meta.url")) return null;
  const source = ts.createSourceFile(id, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const edits = [];
  function visit(node) {
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "URL" &&
        node.arguments?.length === 2 && node.arguments[1].getText(source) === "import.meta.url") {
      const path = node.arguments[0];
      if (ts.isStringLiteralLike(path) && /^\.\.?\//.test(path.text)) {
        const rebased = relative(out, resolve(dirname(id), path.text)).split(sep).join("/");
        edits.push([path.getStart(source), path.end, JSON.stringify(rebased.startsWith(".") ? rebased : "./" + rebased)]);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return edits.length === 0 ? null : {
    code: edits.reverse().reduce((current, [start, end, replacement]) => current.slice(0, start) + replacement + current.slice(end), code),
    map: null,
  };
}

export async function packBrowser(root) {
  const manifest = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  const dist = join(root, "dist");
  const out = join(dist, "browser");
  const hasSideEffects = Array.isArray(manifest.sideEffects)
    ? createFilter(manifest.sideEffects.map(pattern => pattern.includes("/") ? pattern : `**/${pattern}`), undefined, { resolve: root })
    : () => manifest.sideEffects !== false;
  const input = Object.fromEntries(Object.values(manifest.exports).flatMap(entry => {
    const target = typeof entry.browser === "object" ? entry.browser.default : entry.browser;
    if (!target?.startsWith("./dist/browser/")) return [];
    const original = (typeof entry.browser === "object" ? entry.browser : entry)["aura3d-physics-eager"];
    return [[target.slice("./dist/browser/".length, -".js".length), resolve(root, original)]];
  }));
  const startup = new Set();
  const edges = [];
  let collected = false;
  const build = await rollup({
    input,
    treeshake: { moduleSideEffects: (id, external) => external || hasSideEffects(id) },
    preserveEntrySignatures: "strict",
    external: id => !id.startsWith(".") && !isAbsolute(id) && !id.startsWith("#"),
    plugins: [{
      name: "packed-browser",
      resolveId(id, importer) {
        if (id === "#aura3d/legacy-physics-access") return join(dist, "engine/public/browser-physics-access.js");
        if (id === "#aura3d/rapier-init") return { id, external: true };
        if (importer && id.startsWith(".")) return resolve(dirname(importer), id);
        return null;
      },
      transform(code, id) {
        if (!id.startsWith(dist + sep)) return null;
        return rebaseAssetUrls(code, id, out);
      },
    }],
    onwarn(warning, warn) {
      if (warning.code !== "CIRCULAR_DEPENDENCY") warn(warning);
    },
  });
  try {
    await rm(out, { recursive: true, force: true });
    const output = await build.write({
      dir: out,
      format: "es",
      entryFileNames: "[name].js",
      chunkFileNames: "[name]-[hash].js",
      hoistTransitiveImports: false,
      onlyExplicitManualChunks: true,
      manualChunks(id, api) {
        if (!collected) {
          collected = true;
          const visit = path => {
            if (startup.has(path)) return;
            const module = api.getModuleInfo(path);
            if (!module || module.isExternal) return;
            startup.add(path);
            module.importedIds.forEach(visit);
          };
          visit(input.engine);
          for (const importer of api.getModuleIds()) {
            for (const target of api.getModuleInfo(importer).dynamicallyImportedIds) {
              edges.push([relative(dist, importer), isAbsolute(target) ? relative(dist, target) : target]);
            }
          }
        }
        if (!startup.has(id)) return;
        const workspace = relative(dist, id).split(sep)[0];
        // Animation mixes startup playback state and optional rigs in the same workspace.
        // Let Rollup assign those modules by entry and dynamic reachability.
        if (workspace !== "animation") return workspace.endsWith(".js") ? "core" : workspace;
      },
    });
    await writeFile(join(out, "graph.json"), JSON.stringify({ edges: edges.sort(), chunks: output.output.flatMap(chunk =>
      chunk.type === "chunk" ? [{ file: chunk.fileName, imports: chunk.imports, dynamicImports: chunk.dynamicImports }] : []) }, null, 2));
  } finally {
    await build.close();
  }
}
