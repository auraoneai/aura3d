/**
 * Bundle attribution: which source modules a bundle's critical path contains, how many minified bytes each
 * contributes, and the shortest static import chain that makes each one reachable from the entry.
 *
 * `tools/bundle-size/index.ts` reports one number per target. This module answers the follow-up question,
 * "what is in those bytes and why", with the same esbuild settings (ESM, splitting, minified, es2022) and the
 * same alias table, so its totals match that tool's `jsBytes` to within the chunk separators.
 *
 * Run it directly for a report of the one-cube consumer:
 *
 *   pnpm exec tsx --tsconfig tsconfig.base.json tools/bundle-size/attribution.ts [--top 40] [--entry <file>]
 *
 * It prints the top contributors and writes `tests/reports/bundle-attribution.json`.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { build, type Metafile, type Plugin } from "esbuild";

/** The smallest useful Aura3D app: one default cube. Same source as the `one-cube-consumer-observation` target. */
export const ONE_CUBE_CONSUMER = [
  'import { createAuraApp, primitives, scene } from "@aura3d/engine";',
  'createAuraApp("#app", { scene: scene().add(primitives.box()) });'
].join("\n");

export interface BundleAttributionOptions {
  /** Inline entry source. Exactly one of `stdin` and `entryPoint` is required. */
  readonly stdin?: string;
  /** Entry file, relative to `cwd`. */
  readonly entryPoint?: string;
  /** Specifiers left out of the bundle. Defaults to `["react"]`, as the size tool does for app targets. */
  readonly external?: readonly string[];
  /** Repository root. Defaults to `process.cwd()`. */
  readonly cwd?: string;
  /**
   * Source modules (repo-relative) the entry always loads with `import()` before its first frame, such as the
   * deferred `createAuraApp` boot (`lanes/core.ts`, `app/createAuraAppCore.ts`). Their chunks and static closure
   * count as critical path, and import chains pass through those dynamic edges. Defaults to none.
   */
  readonly bootImports?: readonly string[];
}

export interface AttributedModule {
  /** Source path relative to the repository root. */
  readonly path: string;
  /** Minified bytes this module contributes to the statically loaded chunks. */
  readonly bytes: number;
  /** Shortest static import chain from the entry to this module, entry first. */
  readonly chain: readonly string[];
}

export interface BundleAttribution {
  /** Minified bytes of every chunk the entry loads through static imports. */
  readonly criticalJsBytes: number;
  /** Sum of the per-chunk gzip sizes of those chunks. */
  readonly criticalGzipBytes: number;
  readonly criticalFiles: number;
  /** Minified bytes of chunks reachable only through `import()`. */
  readonly deferredJsBytes: number;
  readonly deferredGzipBytes: number;
  /** Modules with at least one byte on the critical path, largest first. */
  readonly modules: readonly AttributedModule[];
  /** Critical-path bytes grouped by package (`rendering`, `engine`, ...), largest first. */
  readonly packages: readonly (readonly [string, number])[];
}

const INLINE_ENTRY = "bundle-attribution-entry.ts";

function loadAliases(cwd: string): Map<string, string> {
  const generated = JSON.parse(readFileSync(resolve(cwd, "tsconfig.paths.generated.json"), "utf8")) as {
    compilerOptions?: { paths?: Record<string, string[]> };
  };
  const aliases = new Map<string, string>();
  for (const [specifier, targets] of Object.entries(generated.compilerOptions?.paths ?? {})) {
    const target = targets[0];
    if (!target || specifier.includes("*") || target.includes("*")) continue;
    aliases.set(specifier, resolve(cwd, target));
  }
  return aliases;
}

function aliasPlugin(cwd: string, external: ReadonlySet<string>): Plugin {
  return {
    name: "aura3d-source-alias",
    setup(buildApi) {
      const aliases = loadAliases(cwd);
      buildApi.onResolve({ filter: /^@aura3d\// }, (args) => {
        if (external.has(args.path)) return { path: args.path, external: true };
        const target = aliases.get(args.path);
        return target ? { path: target } : undefined;
      });
    }
  };
}

function packageOf(path: string): string {
  const workspace = /^packages\/([^/]+)\//u.exec(path);
  if (workspace) return workspace[1]!;
  const dependency = /node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?((?:@[^/]+\/)?[^/]+)/u.exec(path);
  return dependency ? `node_modules/${dependency[1]}` : path;
}

/**
 * Chunks the entry loads before it runs: the entry output and everything it imports statically, plus the chunks
 * whose entry module is one of `bootImports` (always loaded with `import()` at boot) and their static closure.
 */
function criticalOutputs(metafile: Metafile, entryKey: string, cwd: string, bootImports: ReadonlySet<string>): Set<string> {
  const keyByPath = new Map(Object.keys(metafile.outputs).map((key) => [resolve(cwd, key), key]));
  const visited = new Set<string>();
  const visit = (key: string): void => {
    if (visited.has(key)) return;
    visited.add(key);
    for (const dependency of metafile.outputs[key]?.imports ?? []) {
      if (dependency.external || dependency.kind === "dynamic-import") continue;
      const dependencyKey = keyByPath.get(resolve(cwd, dependency.path));
      if (dependencyKey) visit(dependencyKey);
    }
  };
  visit(entryKey);
  for (const [key, output] of Object.entries(metafile.outputs)) {
    if (output.entryPoint !== undefined && bootImports.has(resolve(cwd, output.entryPoint))) visit(key);
  }
  return visited;
}

/**
 * Bundles one entry the way the size tool does and attributes its critical-path bytes to source modules.
 *
 * @example
 * const report = await attributeBundle({ stdin: ONE_CUBE_CONSUMER });
 * console.log(report.criticalGzipBytes, report.modules[0]?.path);
 */
export async function attributeBundle(options: BundleAttributionOptions): Promise<BundleAttribution> {
  if ((options.stdin === undefined) === (options.entryPoint === undefined)) {
    throw new Error("attributeBundle needs exactly one of stdin and entryPoint");
  }
  const cwd = options.cwd ?? process.cwd();
  const external = options.external ?? ["react"];
  const result = await build({
    absWorkingDir: cwd,
    bundle: true,
    minify: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    write: false,
    metafile: true,
    splitting: true,
    outdir: resolve(cwd, "tests/reports/bundle-attribution/chunks"),
    entryNames: "entry",
    chunkNames: "chunk-[hash]",
    treeShaking: true,
    sourcemap: false,
    logLevel: "silent",
    plugins: [aliasPlugin(cwd, new Set(external))],
    external: [...external],
    ...(options.stdin !== undefined
      ? { stdin: { contents: options.stdin, loader: "ts" as const, resolveDir: cwd, sourcefile: INLINE_ENTRY } }
      : { entryPoints: [options.entryPoint!] })
  });
  const metafile = result.metafile;
  const entryInput = options.entryPoint ?? INLINE_ENTRY;
  const entryKey = Object.keys(metafile.outputs).find((key) => {
    const recorded = metafile.outputs[key]!.entryPoint;
    return typeof recorded === "string" && resolve(cwd, recorded) === resolve(cwd, entryInput);
  });
  if (!entryKey) throw new Error(`No bundle output matches entry ${entryInput}`);

  const bootImports = new Set((options.bootImports ?? []).map((path) => resolve(cwd, path)));
  const critical = criticalOutputs(metafile, entryKey, cwd, bootImports);
  const outputKeyByPath = new Map(Object.keys(metafile.outputs).map((key) => [resolve(cwd, key), key]));
  let criticalJsBytes = 0;
  let criticalGzipBytes = 0;
  let deferredJsBytes = 0;
  let deferredGzipBytes = 0;
  for (const file of result.outputFiles ?? []) {
    const key = outputKeyByPath.get(resolve(file.path));
    const gzipBytes = gzipSync(file.contents).byteLength;
    if (key && critical.has(key)) {
      criticalJsBytes += file.contents.byteLength;
      criticalGzipBytes += gzipBytes;
    } else {
      deferredJsBytes += file.contents.byteLength;
      deferredGzipBytes += gzipBytes;
    }
  }

  const bytesByModule = new Map<string, number>();
  for (const key of critical) {
    for (const [input, info] of Object.entries(metafile.outputs[key]!.inputs)) {
      bytesByModule.set(input, (bytesByModule.get(input) ?? 0) + info.bytesInOutput);
    }
  }

  // Breadth-first over static imports gives the shortest chain that makes each module reachable.
  const entryModule = Object.keys(metafile.inputs).find((input) => resolve(cwd, input) === resolve(cwd, entryInput));
  const parent = new Map<string, string | null>();
  if (entryModule) {
    parent.set(entryModule, null);
    const queue = [entryModule];
    for (let head = 0; head < queue.length; head += 1) {
      const current = queue[head]!;
      for (const record of metafile.inputs[current]?.imports ?? []) {
        if (record.external || parent.has(record.path)) continue;
        if (record.kind === "dynamic-import" && !bootImports.has(resolve(cwd, record.path))) continue;
        parent.set(record.path, current);
        queue.push(record.path);
      }
    }
  }
  const chainOf = (path: string): string[] => {
    const chain: string[] = [];
    for (let current: string | null | undefined = path; current; current = parent.get(current)) chain.push(current);
    return chain.reverse();
  };

  const modules = [...bytesByModule]
    .filter(([, bytes]) => bytes > 0)
    .sort((left, right) => right[1] - left[1])
    .map(([path, bytes]) => ({ path, bytes, chain: chainOf(path) }));
  const packages = new Map<string, number>();
  for (const module of modules) {
    const name = packageOf(module.path);
    packages.set(name, (packages.get(name) ?? 0) + module.bytes);
  }

  return {
    criticalJsBytes,
    criticalGzipBytes,
    criticalFiles: critical.size,
    deferredJsBytes,
    deferredGzipBytes,
    modules,
    packages: [...packages].sort((left, right) => right[1] - left[1])
  };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const option = (name: string): string | undefined => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
  };
  const top = Number(option("--top") ?? 40);
  const entryPoint = option("--entry");
  const report = await attributeBundle(entryPoint ? { entryPoint } : { stdin: ONE_CUBE_CONSUMER });
  const reportPath = "tests/reports/bundle-attribution.json";
  mkdirSync(dirname(resolve(reportPath)), { recursive: true });
  writeFileSync(resolve(reportPath), `${JSON.stringify({ entry: entryPoint ?? "one-cube consumer", ...report }, null, 2)}\n`);
  console.log(`critical path: ${report.criticalJsBytes} B minified, ${report.criticalGzipBytes} B gzip, ${report.criticalFiles} files, ${report.modules.length} modules`);
  console.log(`deferred (import()): ${report.deferredJsBytes} B minified, ${report.deferredGzipBytes} B gzip`);
  console.log("\nby package:");
  for (const [name, bytes] of report.packages) console.log(`${String(bytes).padStart(9)}  ${name}`);
  console.log(`\ntop ${top} modules (bytes, module, shortest static import chain):`);
  for (const module of report.modules.slice(0, top)) {
    console.log(`${String(module.bytes).padStart(9)}  ${module.path}`);
    console.log(`           via ${module.chain.slice(1, -1).join(" > ") || "(entry)"}`);
  }
  console.log(`\nfull report: ${reportPath}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
