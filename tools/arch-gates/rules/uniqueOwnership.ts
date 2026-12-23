/**
 * PRD-15 T5.8 — `unique-ownership` (§6.12): a name exported by more than one
 * package index whose resolved declarations differ fails the gate. Re-export
 * chains and loader methods forwarded from the same declaration are fine, and so
 * is a type alias marked `@deprecated`: it keeps a published name compiling until
 * its removal and points at the owner under its new name.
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

/** `loaders.load` of `export const load = (() => loaders.load)()`: a direct reference that bundlers may drop when unused. */
function readOnce(decl: ts.VariableDeclaration): ts.Expression | undefined {
  const call = decl.initializer;
  if (!(decl.parent.flags & ts.NodeFlags.Const) || !call || !ts.isCallExpression(call) || call.arguments.length) return;
  const read = ts.isParenthesizedExpression(call.expression) ? call.expression.expression : call.expression;
  return ts.isArrowFunction(read) && !read.parameters.length && !read.modifiers?.length && ts.isPropertyAccessExpression(read.body) ? read.body : undefined;
}

// 6.0 exports the loader namespaces on assets, then adds authoring operations
// on engine. Resolve direct references only. A wrapper, even one with an
// identical signature, owns a different implementation.
function referencedValue(checker: ts.TypeChecker, decl: ts.Declaration): ts.Declaration | undefined {
  const rhs = ts.isPropertyAssignment(decl) ? decl.initializer
    : ts.isVariableDeclaration(decl) ? readOnce(decl)
    : ts.isPropertyAccessExpression(decl) && ts.isBinaryExpression(decl.parent)
      && decl.parent.left === decl && decl.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
      ? decl.parent.right : undefined;
  if (!rhs || !(ts.isIdentifier(rhs) || ts.isPropertyAccessExpression(rhs))) return;
  if (ts.isVariableDeclaration(decl) && ts.isPropertyAccessExpression(rhs)) {
    // The namespace may itself be an identity alias with declared types (assets `shims/jsonLoaders.ts`).
    const named = checker.getSymbolAtLocation(rhs.expression);
    const owner = named && throughIdentityAliases(checker, named.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(named) : named);
    return owner?.valueDeclaration && checker.getTypeOfSymbolAtLocation(owner, owner.valueDeclaration).getProperty(rhs.name.text)?.valueDeclaration;
  }
  const symbol = checker.getSymbolAtLocation(rhs);
  if (!symbol) return;
  return (symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol).valueDeclaration;
}

/** `Symbol.for("<key>")` literal key, or undefined. */
function symbolForKey(expr: ts.Expression | undefined): string | undefined {
  if (!expr) return;
  const e = ts.isParenthesizedExpression(expr) ? expr.expression : expr;
  if (!ts.isCallExpression(e) || e.arguments.length !== 1 || !ts.isStringLiteral(e.arguments[0]!)) return;
  const callee = e.expression;
  if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== "for" || !ts.isIdentifier(callee.expression) || callee.expression.text !== "Symbol") return;
  return e.arguments[0]!.text;
}

/** Registry key a `globalThis[KEY]` element access reads, where KEY is a `Symbol.for(...)` literal or a const bound to one. */
function registryKeyOf(checker: ts.TypeChecker, node: ts.ElementAccessExpression): string | undefined {
  const arg = node.argumentExpression;
  const direct = symbolForKey(arg);
  if (direct) return direct;
  if (!ts.isIdentifier(arg)) return;
  const decl = checker.getSymbolAtLocation(arg)?.valueDeclaration;
  return decl && ts.isVariableDeclaration(decl) ? symbolForKey(decl.initializer) : undefined;
}

/**
 * Body of the getter behind a facade member: a `get method() {}` accessor, or, when the facade type only
 * declares the member (`readonly load: ...` on a callable factory interface), the
 * `Object.defineProperty(<factory>, "method", { get() {} })` in the facade's module.
 */
function getterBody(facade: ts.Declaration, method: string): ts.Block | undefined {
  if (ts.isGetAccessorDeclaration(facade)) return facade.body;
  let found: ts.Block | undefined;
  const visit = (node: ts.Node): void => {
    if (found) return;
    if (ts.isCallExpression(node) && node.expression.getText() === "Object.defineProperty" && node.arguments.length === 3
      && ts.isStringLiteral(node.arguments[1]!) && node.arguments[1]!.text === method && ts.isObjectLiteralExpression(node.arguments[2]!)) {
      for (const prop of node.arguments[2]!.properties) {
        if ((ts.isMethodDeclaration(prop) || ts.isGetAccessorDeclaration(prop)) && prop.name.getText() === "get" && prop.body) found = prop.body;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(facade.getSourceFile());
  return found;
}

/**
 * Lean-bundle forwarding: the engine facade's `load`/`parse` is a getter returning
 * `globalThis[Symbol.for(key)]` (or `.method` of it), and the engine's full surface binds that same key
 * to the assets declaration (`globalThis[Symbol.for(key)] = assetsValue`). Minimal `scene()` bundles then
 * never import `@aura3d/assets`, while the full engine forwards the original loader. Both halves are
 * checked against the AST, so a wrapper or a key bound to anything else still fails.
 */
function forwardsThroughLoaderRegistry(checker: ts.TypeChecker, program: ts.Program, root: string, owner: ts.Declaration, facade: ts.Declaration, method: string): boolean {
  const body = getterBody(facade, method);
  if (!body) return false;
  let ret = body.statements.find(ts.isReturnStatement)?.expression;
  while (ret && (ts.isAsExpression(ret) || ts.isParenthesizedExpression(ret) || ts.isNonNullExpression(ret))) ret = ret.expression;
  if (!ret) return false;
  let key: string | undefined;
  let viaMember = false;
  const findAccess = (node: ts.Node): void => {
    if (key) return;
    if (ts.isElementAccessExpression(node) && /globalThis/.test(node.expression.getText())) key = registryKeyOf(checker, node);
    else ts.forEachChild(node, findAccess);
  };
  findAccess(body);
  if (!key) return false;
  // `return loaders.load` forwards a member of the registered namespace; `return (registry ?? fallback)` the value itself.
  if (ts.isPropertyAccessExpression(ret) && ret.name.text === method) viaMember = true;
  const fullSurface = program.getSourceFile(join(root, "packages/engine/src/public/fullSurface.ts"));
  if (!fullSurface) return false;
  let bound: ts.Declaration | undefined;
  let boundSymbol: ts.Symbol | undefined;
  const visit = (node: ts.Node): void => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
      && ts.isElementAccessExpression(node.left) && symbolForKey(node.left.argumentExpression) === key) {
      const symbol = checker.getSymbolAtLocation(node.right);
      if (symbol) {
        boundSymbol = throughIdentityAliases(checker, symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol);
        bound = boundSymbol.valueDeclaration;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(fullSurface);
  if (!bound) return false;
  if (viaMember) {
    // The key holds the assets namespace itself; its `method` is the owner.
    const ns = checker.getTypeOfSymbolAtLocation(boundSymbol!, bound);
    const member = ns.getProperty(method)?.valueDeclaration;
    return member === owner;
  }
  return bound === owner || bound === referencedValue(checker, owner);
}

function forwardsAssetLoaders(checker: ts.TypeChecker, name: string, exports: Map<string, ts.Symbol>, program?: ts.Program, root?: string): boolean {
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
    if (forwarded && (forwarded === owner || forwarded === referencedValue(checker, owner))) return true;
    return !!program && !!root && forwardsThroughLoaderRegistry(checker, program, root, owner, facade, method);
  });
}

/**
 * `export const X: typeof _X = _X` (public/fullSurface.ts binds every non-cube value this way so esbuild
 * splitting keeps full-engine chunks out of minimal bundles) is the same runtime value as `_X`, not a second
 * declaration. Follow such identity aliases, transitively, to the declaration they bind.
 */
function throughIdentityAliases(checker: ts.TypeChecker, symbol: ts.Symbol): ts.Symbol {
  let current = symbol;
  for (let depth = 0; depth < 8; depth += 1) {
    const decl = current.valueDeclaration;
    if (!decl || !ts.isVariableDeclaration(decl) || !decl.initializer || !ts.isIdentifier(decl.initializer)) return current;
    if (!(decl.parent.flags & ts.NodeFlags.Const)) return current;
    const target = checker.getSymbolAtLocation(decl.initializer);
    if (!target) return current;
    const resolved = target.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(target) : target;
    if (resolved === current) return current;
    current = resolved;
  }
  return current;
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
      const resolved = throughIdentityAliases(checker, ex.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(ex) : ex);
      const decl = resolved.getDeclarations()?.[0];
      const declSf = decl?.getSourceFile();
      if (!declSf) continue;
      if (ex.name === "geometry" || ex.name === "scene") {
        const symbols = loaderExports.get(ex.name) ?? new Map<string, ts.Symbol>();
        symbols.set(pkg, resolved);
        loaderExports.set(ex.name, symbols);
      }
      if (decl && ts.isTypeAliasDeclaration(decl) && ts.getJSDocDeprecatedTag(decl)) continue;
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
    if (loaders && forwardsAssetLoaders(checker, name, loaders, program, root)) continue;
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
