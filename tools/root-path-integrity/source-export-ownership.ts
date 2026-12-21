/**
 * Live input of the T1b multi-owner audit: every runtime export of every published package entry point, read from the
 * sources. Each record's `signature` names the declaration the export resolves to (`file#name`), so re-exports and
 * plain `export const A = B` aliases of one implementation are identical and two implementations never are.
 * `export * as ns` resolves to the module itself, written `file#*`.
 *
 * It binds the entry points only (no type checking), so it runs from a fresh checkout without a build or a report.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import type { ExportOwnershipRecord } from "./pixel-export-policy";

interface EntryPoint { readonly ownerPackage: string; readonly subpath: string; readonly file: string }

/** The declaration target of a package.json `exports` value. */
function typesTarget(value: unknown): string | undefined {
  if (typeof value === "string") return /\.d\.ts$/.test(value) ? value : undefined;
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  for (const candidate of [record.types, ...Object.values(record)]) {
    const target = typesTarget(candidate);
    if (target) return target;
  }
  return undefined;
}

/** Published entry points mapped from their packed `dist` declaration to the source module it is built from. */
export function publishedSourceEntryPoints(root: string): EntryPoint[] {
  const entries: EntryPoint[] = [];
  const add = (manifestPath: string, toSource: (target: string) => string): void => {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { name: string; private?: boolean; exports?: Record<string, unknown> };
    if (manifest.private) return;
    for (const [subpath, value] of Object.entries(manifest.exports ?? {})) {
      const target = typesTarget(value);
      // Wildcards expose the same modules again; ambient declaration files (./vite-client) export nothing at runtime.
      if (!target || subpath.includes("*") || !target.startsWith("./dist/")) continue;
      const base = join(root, toSource(target.slice("./dist/".length).replace(/\.d\.ts$/, "")));
      const file = [`${base}.ts`, `${base}.tsx`].find((candidate) => existsSync(candidate));
      if (!file) throw new Error(`No source module for ${manifest.name}:${subpath} (${target})`);
      entries.push({ ownerPackage: manifest.name, subpath, file });
    }
  };
  // The root manifest publishes @aura3d/engine; its dist/<package>/ tree is built from packages/<package>/src/.
  add(join(root, "package.json"), (path) => path.replace(/^([^/]+)\//, "packages/$1/src/"));
  for (const name of readdirSync(join(root, "packages")).sort()) {
    const manifest = join(root, "packages", name, "package.json");
    if (existsSync(manifest)) add(manifest, (path) => `packages/${name}/src/${path}`);
  }
  return entries;
}

export function collectSourceExportOwnership(root: string): ExportOwnershipRecord[] {
  const entries = publishedSourceEntryPoints(root);
  const configPath = join(root, "tsconfig.base.json");
  const config = ts.parseJsonConfigFileContent(ts.readConfigFile(configPath, ts.sys.readFile).config, ts.sys, root, { noEmit: true, skipLibCheck: true }, configPath);
  const program = ts.createProgram([...new Set(entries.map((entry) => entry.file))], config.options);
  const checker = program.getTypeChecker();

  const resolveImplementation = (exported: ts.Symbol): ts.Symbol => {
    let symbol = exported;
    for (let hops = 0; hops < 16; hops += 1) {
      if (symbol.flags & ts.SymbolFlags.Alias) { symbol = checker.getAliasedSymbol(symbol); continue; }
      const declaration = symbol.valueDeclaration;
      const initializer = declaration && ts.isVariableDeclaration(declaration) ? declaration.initializer : undefined;
      const target = initializer && ts.isIdentifier(initializer) ? checker.getSymbolAtLocation(initializer) : undefined;
      if (!target) break;
      symbol = target;
    }
    return symbol;
  };

  const records: ExportOwnershipRecord[] = [];
  for (const entry of entries) {
    const source = program.getSourceFile(entry.file);
    const module = source && checker.getSymbolAtLocation(source);
    if (!module) throw new Error(`Entry point is not a module: ${relative(root, entry.file)}`);
    for (const exported of checker.getExportsOfModule(module)) {
      const symbol = resolveImplementation(exported);
      if (!(symbol.flags & ts.SymbolFlags.Value)) continue;
      const declaration = symbol.valueDeclaration ?? symbol.declarations?.[0];
      if (!declaration) throw new Error(`Unresolved export ${entry.ownerPackage}:${entry.subpath} ${exported.name}`);
      const file = relative(root, declaration.getSourceFile().fileName).split("\\").join("/");
      records.push({
        symbol: exported.name, kind: "runtime", ownerPackage: entry.ownerPackage, subpath: entry.subpath,
        signature: `${file}#${ts.isSourceFile(declaration) ? "*" : symbol.name}`
      });
    }
  }
  return records;
}
