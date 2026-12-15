/**
 * PRD-15 T5.8 — `unique-ownership` (§6.12): a name exported by more than one
 * package index whose resolved declarations differ fails the gate. Re-export
 * chains and loader methods forwarded from the same declaration are fine.
 * Dated allowlist entries
 * in `tools/arch-gates/allowlist.json` tied to an open §12.4 request pass.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import type { GateFinding } from "../index";

interface AllowEntry {
  readonly rule: string;
  readonly name?: string;
  readonly packages?: readonly string[];
  readonly expires?: string;
  readonly request?: string;
}

function allowlist(root: string): readonly AllowEntry[] {
  const p = join(root, "tools/arch-gates/allowlist.json");
  if (!existsSync(p)) return [];
  const today = new Date().toISOString().slice(0, 10);
  return (JSON.parse(readFileSync(p, "utf8")) as AllowEntry[]).filter((e) => e.rule === "unique-ownership" && (!e.expires || e.expires >= today));
}

// 6.0 exports the loader namespaces on assets, then adds authoring operations
// on engine. Resolve direct references only. A wrapper, even one with an
// identical signature, owns a different implementation.
function referencedValue(checker: ts.TypeChecker, decl: ts.Declaration): ts.Declaration | undefined {
  const rhs = ts.isPropertyAssignment(decl) ? decl.initializer
    : ts.isPropertyAccessExpression(decl) && ts.isBinaryExpression(decl.parent)
      && decl.parent.left === decl && decl.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
      ? decl.parent.right : undefined;
  if (!rhs || !(ts.isIdentifier(rhs) || ts.isPropertyAccessExpression(rhs))) return;
  const symbol = checker.getSymbolAtLocation(rhs);
  if (!symbol) return;
  return (symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol).valueDeclaration;
}

function forwardsAssetLoaders(checker: ts.TypeChecker, name: string, exports: Map<string, ts.Symbol>): boolean {
  if (exports.size !== 2 || (name !== "geometry" && name !== "scene")) return false;
  const assets = exports.get("assets");
  const engine = exports.get("engine");
  if (!assets?.valueDeclaration || !engine?.valueDeclaration) return false;
  const source = checker.getTypeOfSymbolAtLocation(assets, assets.valueDeclaration);
  const target = checker.getTypeOfSymbolAtLocation(engine, engine.valueDeclaration);
  const methods = name === "geometry" ? ["load", "parse"] : ["load"];
  if (source.getProperties().length !== methods.length || source.getCallSignatures().length) return false;
  return methods.every((method) => {
    const owner = source.getProperty(method)?.valueDeclaration;
    const facade = target.getProperty(method)?.valueDeclaration;
    if (!owner || !facade) return false;
    const forwarded = referencedValue(checker, facade);
    return !!forwarded && (forwarded === owner || forwarded === referencedValue(checker, owner));
  });
}

export function checkUniqueOwnership(root: string): GateFinding[] {
  const findings: GateFinding[] = [];
  const config = ts.readConfigFile(join(root, "tsconfig.base.json"), ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
  const pkgDir = join(root, "packages");
  // Each package's index is its PUBLIC "." entry (aura.exports.json for
  // engine, whose src/index.ts is the transitional pre-4.0 barrel).
  const exportsSpec = JSON.parse(readFileSync(join(root, "aura.exports.json"), "utf8")) as { entries?: Record<string, { source?: string }> };
  const indexes = readdirSync(pkgDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(pkgDir, d.name, "src/index.ts")))
    .map((d) => ({
      pkg: d.name,
      file: d.name === "engine" && exportsSpec.entries?.["."]?.source
        ? join(root, exportsSpec.entries["."].source!)
        : join(pkgDir, d.name, "src/index.ts"),
    }));
  const program = ts.createProgram({ rootNames: indexes.map((i) => i.file), options: parsed.options });
  const checker = program.getTypeChecker();

  // name -> declKey -> exporting packages
  const loaderExports = new Map<string, Map<string, ts.Symbol>>();
  const byName = new Map<string, Map<string, Set<string>>>();
  for (const { pkg, file } of indexes) {
    const sf = program.getSourceFile(file);
    const sym = sf && checker.getSymbolAtLocation(sf);
    if (!sym) continue;
    for (const ex of checker.getExportsOfModule(sym)) {
      const resolved = ex.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(ex) : ex;
      const decl = resolved.getDeclarations()?.[0];
      const declSf = decl?.getSourceFile();
      if (!declSf) continue;
      if (ex.name === "geometry" || ex.name === "scene") {
        const symbols = loaderExports.get(ex.name) ?? new Map<string, ts.Symbol>();
        symbols.set(pkg, resolved);
        loaderExports.set(ex.name, symbols);
      }
      const key = `${relative(root, declSf.fileName).replace(/\\/g, "/")}#${decl?.pos ?? 0}`;
      const pkgs = byName.get(ex.getName()) ?? new Map<string, Set<string>>();
      const set = pkgs.get(key) ?? new Set<string>();
      set.add(pkg);
      pkgs.set(key, set);
      byName.set(ex.getName(), pkgs);
    }
  }

  const allowed = allowlist(root);
  for (const [name, decls] of byName) {
    const distinctDecls = [...decls.keys()];
    if (distinctDecls.length < 2) continue;
    const pkgs = [...new Set([...decls.values()].flatMap((s) => [...s]))].sort();
    if (pkgs.length < 2) continue;
    const loaders = loaderExports.get(name);
    if (loaders && forwardsAssetLoaders(checker, name, loaders)) continue;
    const isAllowed = allowed.some((e) => e.name === name && (!e.packages || e.packages.every((p) => pkgs.includes(p))));
    if (isAllowed) continue;
    findings.push({
      rule: "unique-ownership",
      file: "packages/*/src/index.ts",
      detail: `"${name}" declared by ${pkgs.map((p) => `@aura3d/${p}`).join(" + ")} with different declarations (${distinctDecls.slice(0, 3).join(", ")})`,
      enforced: true,
    });
  }
  return findings;
}
