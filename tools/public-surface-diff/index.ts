import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { assertReleaseInventory } from "../release/release-inventory.mjs";
import { loadValidatedReleasePlan, type ExactReleasePlan } from "../release/exact-release-plan.mjs";
import { classifyReleaseChange, validateReleaseKind, type ReleaseChange, type ReleaseKind } from "./patch-compatibility.js";
import { declarationList, previousReleaseVersion, readPackageArchive, sha256, sha512, verifyPackedIdentity, type BaselineManifest, type PackedPackage } from "./prepare-baseline.js";
import { createRuntimeExportAnalyzer, type RuntimeExportSurface } from "./runtime-exports.js";

export interface ExportEntry {
  subpath: string;
  conditions: Record<string, string>;
  declarations: string[];
  asset: boolean;
  /** Ordered condition leaves, including null blockers omitted from conditions. */
  conditionOrder?: string[];
}
export interface Change { package: string; subpath: string; name: string; kind: ReleaseChange["kind"]; classification: ReturnType<typeof classifyReleaseChange>; condition?: string; before?: string; after?: string; widening?: boolean }
export interface RuntimeCondition {
  package: string;
  subpath: string;
  condition: string;
  before?: RuntimeExportSurface;
  after?: RuntimeExportSurface;
}
function escapeRegex(text: string): string { return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function flattenConditions(value: unknown, order: { keys: string[]; hasBlocker: boolean }, path: string[] = []): Record<string, string> {
  if (typeof value === "string") {
    order.keys.push(path.join("/") || "default");
    return { [path.join("/") || "default"]: value };
  }
  if (value === null) {
    order.keys.push(path.join("/") || "default");
    order.hasBlocker = true;
    return {};
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Unsupported export condition");
  return Object.assign({}, ...Object.entries(value).map(([key, target]) => {
    if (key.startsWith(".")) throw new Error(`Nested subpath in export condition: ${key}`);
    return flattenConditions(target, order, [...path, key]);
  }));
}
function declarationTarget(target: string): string {
  return target.replace(/\.mjs$/, ".d.mts").replace(/\.cjs$/, ".d.cts").replace(/\.js$/, ".d.ts");
}
/** Enumerate exact paths from the packed manifest and file listing, including
 * wildcard subpaths and nested conditions. Invalid or missing targets fail. */
export function expandExports(pkg: PackedPackage): ExportEntry[] {
  const raw = pkg.manifest.exports ?? pkg.manifest.main;
  if (!raw) return [];
  const record = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
  const exportsMap = record && Object.keys(record).some((key) => key.startsWith(".")) ? record : { ".": raw };
  const entries: ExportEntry[] = [];
  type ExportRule = { subpath: string; wildcard: number; conditions: Record<string, string>; order: { keys: string[]; hasBlocker: boolean } };
  const exact = new Map<string, ExportRule>(), patterns: ExportRule[] = [], subpaths = new Set<string>();
  for (const [subpath, value] of Object.entries(exportsMap)) {
    if (!/^\.(?:\/[^.]|$)/.test(subpath) || subpath.includes("..")) throw new Error(`Invalid export subpath ${subpath}`);
    if (/[\\%?#\0]/.test(subpath)) throw new Error(`Cannot safely resolve encoded export subpath ${subpath}`);
    const wildcard = subpath.indexOf("*");
    if (wildcard !== -1 && wildcard !== subpath.lastIndexOf("*")) throw new Error(`Unsupported export wildcard ${subpath}`);
    const order = { keys: [] as string[], hasBlocker: false };
    const conditions = flattenConditions(value, order);
    for (const target of Object.values(conditions)) {
      if (!target.startsWith("./") || target.split("/").includes("..")) throw new Error(`Invalid export target ${target}`);
      if (/[\\%?#\0]/.test(target)) throw new Error(`Cannot safely resolve encoded export target ${target}`);
    }
    const rule = { subpath, wildcard, conditions, order };
    if (wildcard === -1) {
      exact.set(subpath, rule);
      subpaths.add(subpath);
      continue;
    }
    patterns.push(rule);
    if (Object.keys(conditions).length === 0) continue; // retain blocked patterns for precedence
    let matched = false;
    for (const target of Object.values(conditions)) {
      if ((target.match(/\*/g) ?? []).length !== 1) throw new Error(`Cannot enumerate wildcard target ${target} for ${subpath}`);
      const [prefix, suffix] = target.slice(2).split("*");
      const pattern = new RegExp(`^${escapeRegex(prefix!)}([\\s\\S]+)${escapeRegex(suffix!)}$`);
      for (const path of pkg.paths) {
        const substitution = path.match(pattern)?.[1];
        if (!substitution) continue;
        if (/[\\%?#\0]/.test(substitution)) throw new Error(`Cannot safely enumerate wildcard substitution for ${subpath}`);
        subpaths.add(subpath.replace("*", () => substitution));
        matched = true;
      }
    }
    if (!matched) throw new Error(`Wildcard export ${subpath} has no packed targets`);
  }
  // Node prefers an exact key, then the longest pattern prefix and, for equal
  // prefixes, the longest full pattern. Null rules still take precedence.
  patterns.sort((a, b) => b.wildcard - a.wildcard || b.subpath.length - a.subpath.length);
  for (const subpath of subpaths) {
    let rule = exact.get(subpath), substitution = "";
    if (!rule) {
      rule = patterns.find((candidate) => subpath.startsWith(candidate.subpath.slice(0, candidate.wildcard))
        && subpath.endsWith(candidate.subpath.slice(candidate.wildcard + 1))
        && subpath.length >= candidate.subpath.length);
      if (!rule) throw new Error(`Cannot resolve export subpath ${subpath}`);
      substitution = subpath.slice(rule.wildcard, subpath.length - (rule.subpath.length - rule.wildcard - 1));
    }
    const { conditions, order } = rule;
    if (Object.keys(conditions).length === 0) continue; // selected subpath is blocked
    const concreteConditions = Object.fromEntries(Object.entries(conditions).map(([key, target]) =>
      [key, rule.wildcard === -1 ? target : target.replaceAll("*", () => substitution)]));
    for (const target of Object.values(concreteConditions)) if (!pkg.paths.includes(target.slice(2))) throw new Error(`Export target missing from ${pkg.manifest.name}: ${target}`);
    const explicit = Object.entries(concreteConditions).filter(([key]) => key.split("/").includes("types")).map(([, target]) => target.slice(2));
    let declarations = explicit;
    if (!declarations.length) declarations = Object.values(concreteConditions).map((target) => declarationTarget(target).slice(2)).filter((target) => pkg.files.has(target));
    if (!declarations.length && subpath === "." && pkg.manifest.types) declarations = [pkg.manifest.types.replace(/^\.\//, "")];
    declarations = [...new Set(declarations)].sort();
    for (const path of declarations) if (!pkg.files.has(path)) throw new Error(`Declaration missing from ${pkg.manifest.name}: ${path}`);
    const asset = Object.values(concreteConditions).every((target) => !/\.(?:m|c)?js$/.test(target) && !/\.d\.(?:m|c)?ts$/.test(target));
    if (!asset && declarations.length === 0) throw new Error(`No declarations for ${pkg.manifest.name}:${subpath}`);
    entries.push({ subpath, conditions: concreteConditions, declarations, asset, ...(order.hasBlocker ? { conditionOrder: [...order.keys] } : {}) });
  }
  return entries.sort((a, b) => a.subpath.localeCompare(b.subpath));
}
export function verifyBaseline(path: string, candidate: ExactReleasePlan): { manifest: BaselineManifest; packages: Map<string, PackedPackage> } {
  const absolute = resolve(path), root = realpathSync(dirname(absolute));
  const manifest = JSON.parse(readFileSync(absolute, "utf8")) as BaselineManifest;
  if (manifest.schema !== "aura3d.public-api-baseline/1" || manifest.candidatePlanSha256 !== candidate.reference.sha256 || !Array.isArray(manifest.packages) || !manifest.packages.length) throw new Error("Baseline manifest is missing or not bound to candidate plan");
  assertReleaseInventory(manifest.version, manifest.packages.map((entry) => entry.name));
  const packages = new Map<string, PackedPackage>();
  for (const entry of manifest.packages) {
    if (!entry.name || entry.version !== manifest.version || packages.has(entry.name) || !/^sha512-/.test(entry.integrity) || !/^https:\/\/registry\.npmjs\.org\//.test(entry.metadataOrigin) || !/^https:\/\/registry\.npmjs\.org\//.test(entry.archiveOrigin) || isAbsolute(entry.archive)) throw new Error("Invalid baseline package record");
    if (!entry.metadata || isAbsolute(entry.metadata) || !/^[a-f0-9]{64}$/.test(entry.metadataSha256) || entry.metadataOrigin !== `https://registry.npmjs.org/${encodeURIComponent(entry.name)}`) throw new Error(`Invalid metadata identity: ${entry.name}`);
    const metadataPath = realpathSync(resolve(root, entry.metadata));
    if (!metadataPath.startsWith(`${root}${sep}`)) throw new Error("Baseline metadata escapes its manifest directory");
    if (statSync(metadataPath).size > 16 * 1024 * 1024) throw new Error(`Baseline metadata exceeds limit: ${entry.name}`);
    const metadataBytes = readFileSync(metadataPath);
    if (sha256(metadataBytes) !== entry.metadataSha256) throw new Error(`Baseline metadata digest mismatch: ${entry.name}`);
    const metadata = JSON.parse(metadataBytes.toString("utf8")) as { name: string; versions: Record<string, { name: string; version: string; dist?: { tarball?: string; integrity?: string } }> };
    const published = metadata.versions?.[entry.version];
    if (metadata.name !== entry.name || published?.name !== entry.name || published.version !== entry.version || published.dist?.tarball !== entry.archiveOrigin || published.dist.integrity !== entry.integrity) throw new Error(`Baseline metadata does not bind archive: ${entry.name}`);
    // The manifest-stored digest binds this snapshot, not its provenance or freshness.
    if (entry.name === "@aura3d/engine") previousReleaseVersion(metadata.versions, candidate.version, manifest.version);
    const archivePath = realpathSync(resolve(root, entry.archive));
    if (!archivePath.startsWith(`${root}${sep}`)) throw new Error("Baseline archive escapes its manifest directory");
    if (statSync(archivePath).size > 128 * 1024 * 1024) throw new Error(`Baseline archive exceeds limit: ${entry.name}`);
    const bytes = readFileSync(archivePath);
    if (sha256(bytes) !== entry.sha256 || sha512(bytes) !== entry.integrity) throw new Error(`Baseline archive digest mismatch: ${entry.name}`);
    const pkg = readPackageArchive(bytes);
    verifyPackedIdentity(pkg, entry.name, entry.version);
    if (JSON.stringify(declarationList(pkg)) !== JSON.stringify(entry.declarations)) throw new Error(`Baseline declaration digest mismatch: ${entry.name}`);
    packages.set(entry.name, pkg);
  }
  return { manifest, packages };
}
function candidates(plan: ExactReleasePlan): Map<string, PackedPackage> {
  const result = new Map<string, PackedPackage>();
  for (const entry of plan.packages) {
    if (result.has(entry.name)) throw new Error(`Duplicate candidate package ${entry.name}`);
    const bytes = readFileSync(resolve(entry.tarball));
    if (sha256(bytes) !== entry.sha256 || sha512(bytes) !== entry.integrity) throw new Error(`Candidate digest mismatch: ${entry.name}`);
    const pkg = readPackageArchive(bytes);
    verifyPackedIdentity(pkg, entry.name, entry.version);
    result.set(entry.name, pkg);
  }
  return result;
}
/** Module (relative to the comparison root) that declares the shared unique symbols. */
export const SHARED_UNIQUE_SYMBOLS_FILE = "aura3d-diff-shared/unique-symbols.d.cts";
/**
 * Removes the identity that only exists because the baseline and the candidate are
 * two physical copies in one comparison program. A consumer only ever has one copy,
 * so these identities never distinguish the versions for real code:
 *
 * - `declare const brand: unique symbol` gets a fresh symbol per copy, so a brand
 *   keyed property (`[brand]`) never matches across copies. Each such declaration
 *   is re-pointed at one shared unique symbol keyed by package, file path and name;
 *   a renamed or moved brand still gets a different key and stays a change.
 * - private and `#private` members make a class nominal per declaration. They are
 *   not part of the public surface, so they are dropped; protected members, which
 *   subclasses do see, are compared as ordinary members. Constructors keep their
 *   modifiers.
 *
 * The rewrite is applied identically to both sides and only to the comparison's
 * temporary copies; the packed archives are not modified.
 */
export function neutralizeCopyIdentity(source: string, identity: string, sharedSpecifier: string, register: (key: string) => void): string {
  return source
    .replace(/^([ \t]*(?:export[ \t]+)?declare[ \t]+const[ \t]+)([A-Za-z_$][\w$]*)([ \t]*:[ \t]*)unique symbol([ \t]*;)/gm, (_match, head: string, name: string, colon: string, tail: string) => {
      const key = `u_${createHash("sha256").update(`${identity}\0${name}`).digest("hex").slice(0, 24)}`;
      register(key);
      return `${head}${name}${colon}typeof import(${JSON.stringify(sharedSpecifier)}).${key}${tail}`;
    })
    .replace(/^[ \t]*(?:private[ \t]+(?!constructor\b)[^\n;{}]*;|#private;)[ \t]*$\n?/gm, "")
    .replace(/^([ \t]*)protected[ \t]+(?!constructor\b)/gm, "$1")
    // A string literal type that spans lines is the inferred type of a constant holding source text (shader chunks,
    // worker bodies). Its content is data the release may edit, so both copies compare it as `string`.
    .replace(/([:=])([ \t]*)"(?:[^"\\\n]|\\.)*"(?=[ \t]*;)/g, (match) => match.includes("\\n") ? ": string" : match);
}
function unpackDeclarations(pkg: PackedPackage, parent: string, root: string, sharedKeys: Set<string>): string {
  const dir = join(parent, "node_modules", ...pkg.manifest.name.split("/"));
  for (const [path, bytes] of pkg.files) {
    // Runtime source remains archive data: only declarations and package scopes
    // are materialized for the existing TypeScript declaration comparison.
    if (path !== "package.json" && !path.endsWith("/package.json") && !/\.d\.(?:m|c)?ts$/i.test(path)) continue;
    const target = join(dir, path);
    mkdirSync(dirname(target), { recursive: true });
    if (path.endsWith("package.json")) { writeFileSync(target, bytes); continue; }
    let specifier = relative(dirname(target), join(root, SHARED_UNIQUE_SYMBOLS_FILE.replace(/\.d\.cts$/, ".cjs"))).split(sep).join("/");
    if (!specifier.startsWith(".")) specifier = `./${specifier}`;
    writeFileSync(target, neutralizeCopyIdentity(bytes.toString("utf8"), `${pkg.manifest.name}\0${path}`, specifier, (key) => sharedKeys.add(key)));
  }
  return dir;
}
type DeclarationValue = "value" | "type-only" | "unknown";
type SymbolInfo = { name: string; value: boolean; valueVerified: boolean; type: boolean; signature: string; symbol: ts.Symbol; location: ts.Node; removalVersion?: string };

/** The checker can expose a class behind `export type *` with Value flags.
 * Follow the actual export route instead of mistaking its target for a value
 * export. An unresolved route is kept unknown, not guessed from those flags. */
function declarationValues(checker: ts.TypeChecker): (file: ts.SourceFile, name: string) => DeclarationValue {
  const exportsByFile = new Map<ts.SourceFile, Map<string, ts.Symbol>>();
  const cache = new Map<string, DeclarationValue>();
  const exportsOf = (file: ts.SourceFile): Map<string, ts.Symbol> => {
    let entries = exportsByFile.get(file);
    if (!entries) {
      const module = checker.getSymbolAtLocation(file);
      entries = new Map(module ? checker.getExportsOfModule(module).map((symbol) => [symbol.name, symbol]) : []);
      exportsByFile.set(file, entries);
    }
    return entries;
  };
  const targetOf = (symbol: ts.Symbol): ts.Symbol => symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  const moduleFile = (specifier: ts.Expression | undefined): ts.SourceFile | undefined => {
    if (!specifier) return undefined;
    return checker.getSymbolAtLocation(specifier)?.getDeclarations()?.find(ts.isSourceFile);
  };
  const combine = (states: DeclarationValue[]): DeclarationValue =>
    states.includes("value") ? "value" : states.includes("unknown") ? "unknown" : "type-only";

  const resolveValue = (file: ts.SourceFile, name: string, seen: Set<string>): DeclarationValue => {
    const key = `${file.fileName}\0${name}`;
    const cached = cache.get(key);
    if (cached) return cached;
    if (seen.has(key) || seen.size > 256) return "unknown";
    const nextSeen = new Set(seen).add(key);
    const exported = exportsOf(file).get(name);
    if (!exported) return "unknown";
    const target = targetOf(exported);
    if (!(target.flags & ts.SymbolFlags.Value)) return "type-only";
    const own = (exported.getDeclarations() ?? []).filter((node) => node.getSourceFile() === file);
    const viaImport = (local: ts.Symbol | undefined): DeclarationValue => {
      if (!local) return "unknown";
      if (!(local.flags & ts.SymbolFlags.Alias)) return local.flags & ts.SymbolFlags.Value ? "value" : "type-only";
      const states: DeclarationValue[] = [];
      for (const node of local.getDeclarations() ?? []) {
        let declaration: ts.ImportDeclaration | undefined;
        let imported = "default";
        let typeOnly = false;
        if (ts.isImportSpecifier(node)) {
          const clause = node.parent.parent;
          declaration = ts.isImportDeclaration(clause.parent) ? clause.parent : undefined;
          imported = node.propertyName?.text ?? node.name.text;
          typeOnly = node.isTypeOnly || clause.isTypeOnly;
        } else if (ts.isImportClause(node)) {
          declaration = ts.isImportDeclaration(node.parent) ? node.parent : undefined;
          typeOnly = node.isTypeOnly;
        } else if (ts.isNamespaceImport(node)) {
          const clause = node.parent;
          declaration = ts.isImportDeclaration(clause.parent) ? clause.parent : undefined;
          typeOnly = clause.isTypeOnly;
          if (!typeOnly && declaration && moduleFile(declaration.moduleSpecifier)) { states.push("value"); continue; }
        } else if (ts.isImportEqualsDeclaration(node) && node.isTypeOnly) {
          states.push("type-only");
          continue;
        } else {
          states.push("unknown");
          continue;
        }
        if (typeOnly) states.push("type-only");
        else {
          const child = moduleFile(declaration?.moduleSpecifier);
          states.push(child ? resolveValue(child, imported, nextSeen) : "unknown");
        }
      }
      return states.length ? combine(states) : "unknown";
    };
    let result: DeclarationValue;
    if (own.length) {
      result = combine(own.map((node): DeclarationValue => {
        if (ts.isExportSpecifier(node)) {
          const declaration = node.parent.parent;
          if (node.isTypeOnly || declaration.isTypeOnly) return "type-only";
          if (!declaration.moduleSpecifier) return viaImport(checker.getExportSpecifierLocalTargetSymbol(node));
          const child = moduleFile(declaration.moduleSpecifier);
          return child ? resolveValue(child, node.propertyName?.text ?? node.name.text, nextSeen) : "unknown";
        }
        if (ts.isNamespaceExport(node)) return node.parent.isTypeOnly ? "type-only" : "value";
        if (ts.isExportDeclaration(node)) return node.isTypeOnly ? "type-only" : "value";
        return "value";
      }));
    } else {
      const states: DeclarationValue[] = [];
      for (const statement of file.statements) {
        if (!ts.isExportDeclaration(statement) || statement.exportClause || !statement.moduleSpecifier) continue;
        const child = moduleFile(statement.moduleSpecifier);
        if (!child) { states.push("unknown"); continue; }
        const childSymbol = exportsOf(child).get(name);
        if (!childSymbol || targetOf(childSymbol) !== target) continue;
        states.push(statement.isTypeOnly ? "type-only" : resolveValue(child, name, nextSeen));
      }
      result = states.length ? combine(states) : "unknown";
    }
    if (result !== "unknown") cache.set(key, result);
    return result;
  };
  return (file, name) => resolveValue(file, name, new Set());
}

function symbols(checker: ts.TypeChecker, file: ts.SourceFile, valueOf: (file: ts.SourceFile, name: string) => DeclarationValue): Map<string, SymbolInfo> {
  const module = checker.getSymbolAtLocation(file);
  const result = new Map<string, SymbolInfo>();
  // A script (non-module) declaration file, such as `vite-client.d.ts`, declares
  // ambient modules and exports nothing importable. It has no export names to
  // compare; its text is compared as a whole where the entrypoints are paired.
  if (!module && !ts.isExternalModule(file)) return result;
  if (!module) throw new Error(`Declaration is not a module: ${file.fileName}`);
  for (const exported of checker.getExportsOfModule(module)) {
    const target = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
    const aliasDeclarations = exported.getDeclarations() ?? [];
    const declarations = target.getDeclarations() ?? [];
    const location = declarations[0] ?? aliasDeclarations[0] ?? file;
    const signature = declarations.map((d) => d.getText().replace(/\s+/g, " ").trim()).sort().join(" | ");
    if (!signature) throw new Error(`Unresolved exported symbol ${exported.name} in ${file.fileName}`);
    const docs = aliasDeclarations.map((node) => {
      let owner: ts.Node = ts.isExportSpecifier(node) ? node.parent.parent : node;
      if (ts.isVariableDeclaration(owner) && ts.isVariableDeclarationList(owner.parent) && ts.isVariableStatement(owner.parent.parent)) owner = owner.parent.parent;
      return owner.getFullText();
    }).join("\n");
    const removalVersion = docs.match(/(?:remov(?:al|ed)|until)\D{0,60}(\d+\.\d+\.\d+)/i)?.[1];
    const constEnum = declarations.length > 0 && declarations.every((node) => ts.isEnumDeclaration(node)
      && ts.getModifiers(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.ConstKeyword));
    const value = !constEnum && !!(target.flags & ts.SymbolFlags.Value) ? valueOf(file, exported.name) : "type-only";
    result.set(exported.name, { name: exported.name, value: value !== "type-only", valueVerified: value !== "unknown", type: !!(target.flags & ts.SymbolFlags.Type), signature, symbol: target, location, removalVersion });
  }
  return result;
}
/** Compare the declaration dependency closure when TypeScript's nominal private
 * class members make the two physically separate package copies incompatible.
 * Equal source text alone is insufficient: referenced hidden types may change. */
/** Hard bounds for declaration-closure walks. A closure follows every identifier
 * through compiler libraries as well as package declarations, so its size is
 * driven by the surface a symbol reaches, not by the number of packages. The
 * per-closure cap bounds one exported symbol's reach (including the lib and
 * ambient types it touches); the global cap grows with the number of compared
 * entrypoints so a many-entrypoint release is not rejected for its breadth,
 * while a runaway walk still fails hard. */
export const DECLARATION_CLOSURE_PER_ENTRYPOINT_LIMIT = 200_000;
export const DECLARATION_CLOSURE_GLOBAL_LIMIT_PER_ENTRYPOINT = 400_000;
export interface DeclarationClosureBudget {
  readonly perEntrypoint: number;
  readonly global: number;
  /** Symbols whose declaration syntax was walked across both comparison passes. */
  spent: number;
}
export function createDeclarationClosureBudget(entrypoints: number, limits: { perEntrypoint?: number; globalPerEntrypoint?: number } = {}): DeclarationClosureBudget {
  const perEntrypoint = limits.perEntrypoint ?? DECLARATION_CLOSURE_PER_ENTRYPOINT_LIMIT;
  const globalPerEntrypoint = limits.globalPerEntrypoint ?? DECLARATION_CLOSURE_GLOBAL_LIMIT_PER_ENTRYPOINT;
  return { perEntrypoint, global: Math.max(1, entrypoints) * globalPerEntrypoint, spent: 0 };
}
/** What one symbol contributes to a closure: its declaration texts and the
 * symbols its declarations name. Cached per symbol so the many closures of one
 * run share the (expensive) syntax walk. */
export interface ClosureNode { readonly texts: readonly string[]; readonly dependencies: readonly ts.Symbol[] }
export interface DeclarationClosureCache {
  readonly nodes: Map<ts.Symbol, ClosureNode>;
  readonly digests: Map<ts.Symbol, string>;
  readonly comparisonRoot?: string;
}
export function createDeclarationClosureCache(comparisonRoot?: string): DeclarationClosureCache {
  return { nodes: new Map(), digests: new Map(), comparisonRoot };
}
/** Digest of the sorted declaration texts reachable from `root`. Equal digests mean
 * equal closures. Results are cached per root symbol because barrel entrypoints
 * re-export the same symbols many times. */
/** Digest of every declaration file of one extracted package (relative path and bytes). */
export function declarationFilesDigest(root: string): string {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules") continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(".d.ts") || entry.name.endsWith(".d.mts") || entry.name.endsWith(".d.cts")) files.push(path);
    }
  };
  walk(root);
  const hash = createHash("sha256");
  for (const file of files.sort()) hash.update(`${relative(root, file)}\0${createHash("sha256").update(readFileSync(file)).digest("hex")}\n`);
  return hash.digest("hex");
}
/** True when every package's declaration files are byte-identical on both sides: no declaration can have changed. */
export function allDeclarationsIdentical(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): boolean {
  if (before.size !== after.size) return false;
  for (const [name, dir] of before) {
    const other = after.get(name);
    if (!other || declarationFilesDigest(dir) !== declarationFilesDigest(other)) return false;
  }
  return true;
}
export function declarationClosure(checker: ts.TypeChecker, root: ts.Symbol, budget: DeclarationClosureBudget, label = "<symbol>", cache: DeclarationClosureCache = createDeclarationClosureCache(), side?: "before" | "after"): string {
  const known = cache.digests.get(root);
  if (known !== undefined) return known;
  const digest = computeDeclarationClosure(checker, root, budget, label, cache, side);
  cache.digests.set(root, digest);
  return digest;
}
function detectComparisonSide(checker: ts.TypeChecker, root: ts.Symbol, comparisonRoot: string): "before" | "after" | undefined {
  const resolved = root.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(root) : root;
  const sides = new Set<"before" | "after">();
  for (const declaration of resolved.getDeclarations() ?? []) {
    const first = relative(comparisonRoot, declaration.getSourceFile().fileName).split(sep)[0];
    if (first === "before" || first === "after") sides.add(first);
  }
  return sides.size === 1 ? [...sides][0] : undefined;
}
function computeDeclarationClosure(checker: ts.TypeChecker, root: ts.Symbol, budget: DeclarationClosureBudget, label: string, { nodes, comparisonRoot }: DeclarationClosureCache, side?: "before" | "after"): string {
  const resolveAlias = (input: ts.Symbol): ts.Symbol => input.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(input) : input;
  const activeSide = side ?? (comparisonRoot ? detectComparisonSide(checker, root, comparisonRoot) : undefined);
  const nodeOf = (symbol: ts.Symbol): ClosureNode => {
    const cached = nodes.get(symbol);
    if (cached) return cached;
    // Match the attribution pass. A shared node costs one syntax walk, but each
    // root still checks its entire reachable set and hashes all of its texts.
    budget.spent += 1;
    if (budget.spent > budget.global) {
      throw new Error(`Declaration dependency closures exceed the global limit of ${budget.global} symbols at ${label}`);
    }
    const texts: string[] = [], dependencies = new Set<ts.Symbol>();
    for (const node of symbol.getDeclarations() ?? []) {
      if (comparisonRoot) {
        const nodeSide = relative(comparisonRoot, node.getSourceFile().fileName).split(sep)[0];
        if (activeSide && (nodeSide === "before" || nodeSide === "after") && nodeSide !== activeSide) continue;
      }
      // TypeScript names external module symbols with the absolute source path.
      // Remove only the extraction-side prefix so identical modules compare
      // equally and changes to the resolved package or file remain visible.
      let name = symbol.name;
      if (comparisonRoot && ts.isSourceFile(node)) {
        const [entrySide, ...path] = relative(comparisonRoot, node.fileName).split(sep);
        if (entrySide === "before" || entrySide === "after") name = JSON.stringify(path.join("/"));
      }
      texts.push(`${name}:${node.getText().replace(/\s+/g, " ").trim()}`);
      const visitNode = (child: ts.Node): void => {
        if (ts.isIdentifier(child)) {
          const dependency = checker.getSymbolAtLocation(child);
          if (dependency) dependencies.add(resolveAlias(dependency));
        }
        ts.forEachChild(child, visitNode);
      };
      ts.forEachChild(node, visitNode);
    }
    const created = { texts, dependencies: [...dependencies] };
    nodes.set(symbol, created);
    return created;
  };
  const visited = new Set<ts.Symbol>();
  const contents: string[] = [];
  const pending: ts.Symbol[] = [resolveAlias(root)];
  while (pending.length) {
    const symbol = pending.pop()!;
    if (visited.has(symbol)) continue;
    visited.add(symbol);
    if (visited.size > budget.perEntrypoint) {
      throw new Error(`Declaration dependency closure exceeds limit: ${label} reaches more than ${budget.perEntrypoint} symbols`);
    }
    const node = nodeOf(symbol);
    contents.push(...node.texts);
    for (const dependency of node.dependencies) pending.push(dependency);
  }
  const hash = createHash("sha256");
  for (const text of contents.sort()) hash.update(text).update("\0");
  return hash.digest("hex");
}
/** One side's top-level declarations reachable from a symbol, keyed by their
 * location inside the compared package (side prefix removed), with their text. */
interface ClosureDeclaration { readonly symbol: ts.Symbol; readonly texts: string[]; readonly nodes: ts.Declaration[] }
export type ClosureDeclarations = Map<string, ClosureDeclaration>;
/** Top-level declarations (module, namespace or variable statement level) of the
 * compared packages reached from `root`. Compiler libraries and other files outside
 * the comparison's `before`/`after` trees are identical on both sides and skipped. */
/** What one symbol contributes to an attributed closure: the top-level declarations (keyed by location) it owns inside
 * the compared packages and the symbols its declarations name. Built once per symbol and shared by every closure of
 * one run, so a symbol's syntax is walked once however many changed exports reach it. */
interface AttributionNode { readonly dependencies: readonly ts.Symbol[]; readonly declarations: readonly { readonly key: string; readonly text: string; readonly node: ts.Declaration }[] }
export type AttributionNodeCache = Map<ts.Symbol, AttributionNode>;
export function createAttributionNodeCache(): AttributionNodeCache { return new Map(); }
/** `budget.spent` counts the symbols whose syntax is walked (the expensive work), not graph steps: a minor release can
 * name hundreds of changed exports that all reach one large type graph, and re-walking that graph for each one is what
 * overran the global limit on 5.8.0. The per-closure cap still bounds one export's reach. */
export function closureDeclarations(checker: ts.TypeChecker, root: ts.Symbol, temp: string, budget: DeclarationClosureBudget, label: string, nodes: AttributionNodeCache = createAttributionNodeCache(), side?: "before" | "after"): ClosureDeclarations {
  const resolveAlias = (input: ts.Symbol): ts.Symbol => input.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(input) : input;
  const activeSide = side ?? detectComparisonSide(checker, root, temp);
  const nodeOf = (symbol: ts.Symbol): AttributionNode => {
    const cached = nodes.get(symbol);
    if (cached) return cached;
    budget.spent += 1;
    if (budget.spent > budget.global) throw new Error(`Declaration dependency closures exceed the global limit of ${budget.global} symbols at ${label}`);
    const dependencies: ts.Symbol[] = [], declarations: { key: string; text: string; node: ts.Declaration }[] = [];
    for (const node of symbol.getDeclarations() ?? []) {
      const parts = relative(temp, node.getSourceFile().fileName).split(sep);
      const nodeSide = parts[0] === "before" || parts[0] === "after" ? parts[0] : undefined;
      if (activeSide && nodeSide && nodeSide !== activeSide) continue;
      if (nodeSide) {
        const owner = node.parent;
        if (owner && (ts.isSourceFile(owner) || ts.isModuleBlock(owner) || ts.isVariableDeclarationList(owner))) {
          const scopes: string[] = [];
          for (let up: ts.Node | undefined = owner; up; up = up.parent) if (ts.isModuleDeclaration(up)) scopes.unshift(up.name.getText());
          declarations.push({ node, key: `${parts.slice(1).join("/")}#${[...scopes, symbol.name].join(".")}#${ts.SyntaxKind[node.kind]}`, text: node.getText().replace(/\s+/g, " ").trim() });
        }
      }
      const visitNode = (child: ts.Node): void => {
        if (ts.isIdentifier(child)) {
          const dependency = checker.getSymbolAtLocation(child);
          if (dependency) dependencies.push(dependency);
        }
        ts.forEachChild(child, visitNode);
      };
      ts.forEachChild(node, visitNode);
    }
    const created = { dependencies, declarations };
    nodes.set(symbol, created);
    return created;
  };
  const result: ClosureDeclarations = new Map();
  // Transient symbols can refer to the same syntax node. Count each declaration
  // once while retaining separate overloads and merged declarations, even with identical text.
  const recorded = new Set<ts.Declaration>();
  const visited = new Set<ts.Symbol>(), pending: ts.Symbol[] = [root];
  while (pending.length) {
    const symbol = resolveAlias(pending.pop()!);
    if (visited.has(symbol)) continue;
    visited.add(symbol);
    if (visited.size > budget.perEntrypoint) throw new Error(`Declaration dependency closure exceeds limit: ${label} reaches more than ${budget.perEntrypoint} symbols`);
    const node = nodeOf(symbol);
    for (const declaration of node.declarations) {
      if (recorded.has(declaration.node)) continue;
      recorded.add(declaration.node);
      const entry = result.get(declaration.key) ?? { symbol, texts: [], nodes: [] };
      entry.texts.push(declaration.text);
      entry.nodes.push(declaration.node);
      result.set(declaration.key, entry);
    }
    for (const dependency of node.dependencies) pending.push(dependency);
  }
  return result;
}
/** Old assignable to new, and no property of the old type, or of an anonymous
 * object type nested in it, was removed (removing a property keeps old values
 * assignable but breaks code that reads it). Named types reached from here are
 * judged as their own declarations by `attributedWidening`. */
export function typeWidens(checker: ts.TypeChecker, before: ts.Type, after: ts.Type): boolean {
  if (!checker.isTypeAssignableTo(before, after)) return false;
  const seen = new Set<ts.Type>();
  const keepsMembers = (oldType: ts.Type, newType: ts.Type, nested: boolean): boolean => {
    if (seen.has(oldType)) return true;
    seen.add(oldType);
    if (nested && !(oldType.flags & ts.TypeFlags.Object && (oldType as ts.ObjectType).objectFlags & ts.ObjectFlags.Anonymous)) return true;
    if (!(oldType.flags & ts.TypeFlags.Object) || !(newType.flags & ts.TypeFlags.Object)) return true;
    const newMembers = new Map(checker.getPropertiesOfType(newType).map((property) => [property.escapedName, property]));
    for (const member of checker.getPropertiesOfType(oldType)) {
      const replacement = newMembers.get(member.escapedName);
      if (!replacement) return false;
      if (!keepsMembers(checker.getTypeOfSymbol(member), checker.getTypeOfSymbol(replacement), true)) return false;
    }
    return true;
  };
  return keepsMembers(before, after, false);
}
/**
 * Whether one changed declaration is, on its own, a widening a minor release may
 * ship. Types and interfaces: every old value satisfies the new type (old
 * assignable to new) and no member was removed (`typeWidens`); generic ones fail closed because their separately declared
 * type parameters cannot be related here. Functions, classes and other values with
 * call or construct signatures: the new value works for every existing caller (new
 * assignable to old) and a class instance does not widen. Plain value objects and
 * namespaces: every old member is still present, and a member whose declaration
 * text changed is itself caller-compatible; added members are additions.
 */
/**
 * A class or interface whose header (name, type parameters, heritage) and every
 * existing member keep their exact declaration text, and which only gains members:
 * any member for a class (callers keep every member they used; a class instance
 * does not widen otherwise), only optional members for an interface (old values
 * stay assignable). Named types the members mention are judged as their own
 * declarations by `attributedWidening`. This is decided on declaration text so it
 * also covers generic declarations, whose separately declared type parameters the
 * checker cannot relate across the two comparison copies. A merged or overloaded
 * shape whose existing member list changes fails closed.
 *
 * For an interface, an existing property whose type is an inline object literal
 * (`readonly physics?: { ... }`) may itself change in the same way: its name,
 * modifiers and optionality keep their text and the literal only gains optional
 * members, recursively. Old values stay assignable and every member a reader used
 * is kept. Any other change to an existing member fails closed.
 */
/** Declaration text with whitespace and the order of string-literal unions (which the compiler prints in no fixed order) taken out. */
function normalizeDeclText(text: string): string {
  return text.replace(/\s+/g, " ").trim().replace(/[;,]$/, "")
    .replace(/"[^"\\]*"(?: \| "[^"\\]*")+/g, (union) => union.split(" | ").sort().join(" | "));
}
function unwrapParens(node: ts.TypeNode): ts.TypeNode {
  let current = node;
  while (ts.isParenthesizedTypeNode(current)) current = current.type;
  return current;
}
function unwrapNullableTypeNode(node: ts.TypeNode): { readonly core: ts.TypeNode; readonly hasNull: boolean; readonly hasUndefined: boolean } {
  const inner = unwrapParens(node);
  if (!ts.isUnionTypeNode(inner)) return { core: inner, hasNull: false, hasUndefined: false };
  let hasNull = false, hasUndefined = false;
  const rest: ts.TypeNode[] = [];
  for (const part of inner.types) {
    const item = unwrapParens(part);
    if (item.kind === ts.SyntaxKind.NullKeyword || (ts.isLiteralTypeNode(item) && item.literal.kind === ts.SyntaxKind.NullKeyword)) { hasNull = true; continue; }
    if (item.kind === ts.SyntaxKind.UndefinedKeyword) { hasUndefined = true; continue; }
    rest.push(item);
  }
  return rest.length === 1 ? { core: rest[0]!, hasNull, hasUndefined } : { core: inner, hasNull: false, hasUndefined: false };
}
function unwrapArrayTypeNode(node: ts.TypeNode): { readonly readonlyArr: boolean; readonly element: ts.TypeNode } | undefined {
  const inner = unwrapParens(node);
  if (ts.isTypeOperatorNode(inner) && inner.operator === ts.SyntaxKind.ReadonlyKeyword && ts.isArrayTypeNode(inner.type)) {
    return { readonlyArr: true, element: unwrapParens(inner.type.elementType) };
  }
  if (ts.isArrayTypeNode(inner)) return { readonlyArr: false, element: unwrapParens(inner.elementType) };
  if (ts.isTypeReferenceNode(inner) && ts.isIdentifier(inner.typeName) && inner.typeArguments?.length === 1) {
    if (inner.typeName.text === "ReadonlyArray") return { readonlyArr: true, element: unwrapParens(inner.typeArguments[0]!) };
    if (inner.typeName.text === "Array") return { readonlyArr: false, element: unwrapParens(inner.typeArguments[0]!) };
  }
  return undefined;
}
function memberTextsEqualIgnoringComments(before: string, after: string): boolean {
  if (before === after) return true;
  if (declarationTextsEqualIgnoringComments([`interface _ { ${before} }`], [`interface _ { ${after} }`])) return true;
  return declarationTextsEqualIgnoringComments([`declare class _ { ${before} }`], [`declare class _ { ${after} }`]);
}
/** The declarations a node's inline `import("./x").Name` types name, as `package/file#Name`, in source order. */
function importedDeclarationKeys(checker: ts.TypeChecker, root: ts.Node): { readonly package: string; readonly name: string; readonly file: string; readonly packageDir: string }[] | undefined {
  const result: { package: string; name: string; file: string; packageDir: string }[] = [];
  let resolved = true;
  const visit = (node: ts.Node): void => {
    if (ts.isImportTypeNode(node)) {
      const name = node.qualifier && (ts.isIdentifier(node.qualifier) ? node.qualifier : node.qualifier.right);
      let symbol = name && checker.getSymbolAtLocation(name);
      if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
      const fileName = symbol?.getDeclarations()?.[0]?.getSourceFile().fileName;
      const owner = fileName && /^(.*\/node_modules\/((?:@[^/]+\/)?[^/]+))\/(.*)$/.exec(fileName);
      if (!symbol || !owner) resolved = false;
      else result.push({ packageDir: owner[1]!, package: owner[2]!, file: owner[3]!, name: symbol.name });
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
  return resolved ? result : undefined;
}
/** The file declares `name` itself; a re-export does not count. */
function declaresName(file: string, name: string): boolean {
  return new RegExp(`\\b(?:interface|type|class|enum|namespace|function|const|let|var) ${escapeRegex(name)}(?=\\s*[<={(:;]|\\s+(?:extends|implements)\\b)`).test(ts.sys.readFile(file) ?? "");
}
/**
 * Whether two declarations differ only in the paths of their inline import types, and each pair of paths leads to the
 * same declaration: the same file, or one the candidate moved it to (the old file no longer declares the name). The
 * named declarations themselves are compared as members of the dependency closure.
 */
function differOnlyByMovedImports(checker: ts.TypeChecker, before: ts.Symbol, after: ts.Symbol): boolean {
  return nodesDifferOnlyByMovedImports(checker, before.getDeclarations() ?? [], after.getDeclarations() ?? []);
}
function nodesDifferOnlyByMovedImports(checker: ts.TypeChecker, oldNodes: readonly ts.Node[], newNodes: readonly ts.Node[]): boolean {
  const erase = (node: ts.Node) => normalizeDeclText(node.getText()).replace(/import\((["'])\.[^"']*\1(?:, \{[^}]*\})?\)/g, "import()");
  if (oldNodes.length !== newNodes.length) return false;
  return oldNodes.every((oldNode, index) => {
    const newNode = newNodes[index]!;
    if (erase(oldNode) !== erase(newNode) && !memberTextsEqualIgnoringComments(erase(oldNode), erase(newNode))) return false;
    const oldKeys = importedDeclarationKeys(checker, oldNode), newKeys = importedDeclarationKeys(checker, newNode);
    return !!oldKeys && !!newKeys && oldKeys.length === newKeys.length && oldKeys.every((oldKey, at) => {
      const newKey = newKeys[at]!;
      return oldKey.package === newKey.package && oldKey.name === newKey.name
        && (oldKey.file === newKey.file || !declaresName(`${newKey.packageDir}/${oldKey.file}`, oldKey.name));
    });
  });
}
type CallableTypeNode = ts.MethodSignature | ts.CallSignatureDeclaration | ts.FunctionTypeNode | ts.MethodDeclaration | ts.FunctionDeclaration;
/**
 * Whether every call written against the old signature still type-checks and still gets what it was promised, decided
 * parameter by parameter: each old parameter keeps its text (comments and moved import paths aside), becomes optional or
 * takes a type the old one is assignable to (a union, or an array of one, may gain parts); added parameters are optional; and the return type keeps its text or is
 * assignable to the old one. The whole-signature assignability test cannot decide this across the two copies, because a
 * return type such as a builder class with a protected member is nominal. Generic signatures must keep their type
 * parameters' text and may only differ textually.
 */
export function signatureWidensByParts(checker: ts.TypeChecker, before: ts.Node, after: ts.Node): boolean {
  const callable = (node: ts.Node): node is CallableTypeNode =>
    ts.isMethodSignature(node) || ts.isCallSignatureDeclaration(node) || ts.isFunctionTypeNode(node) || ts.isMethodDeclaration(node) || ts.isFunctionDeclaration(node);
  if (!callable(before) || !callable(after) || before.kind !== after.kind || !before.type || !after.type) return false;
  const head = (node: CallableTypeNode) => normalizeDeclText([
    ...(ts.canHaveModifiers(node) ? ts.getModifiers(node) ?? [] : []).map((m) => m.getText()), node.name?.getText() ?? "",
    "questionToken" in node && node.questionToken ? "?" : "", (node.typeParameters ?? []).map((p) => p.getText()).join(",")
  ].join(" "));
  if (head(before) !== head(after) || after.parameters.length < before.parameters.length) return false;
  const generic = !!before.typeParameters?.length;
  const unusable = ts.TypeFlags.Any | ts.TypeFlags.TypeParameter;
  const same = (a: ts.Node, b: ts.Node) => memberTextsEqualIgnoringComments(`x: ${normalizeDeclText(a.getText())}`, `x: ${normalizeDeclText(b.getText())}`)
    || nodesDifferOnlyByMovedImports(checker, [a], [b]);
  const fits = (source: ts.TypeNode, target: ts.TypeNode) => {
    const from = checker.getTypeFromTypeNode(source), to = checker.getTypeFromTypeNode(target);
    return !generic && !(from.flags & unusable) && !(to.flags & unusable) && checker.isTypeAssignableTo(from, to);
  };
  const optional = (parameter: ts.ParameterDeclaration) => !!parameter.questionToken || !!parameter.initializer || !!parameter.dotDotDotToken;
  return after.parameters.every((parameter, index) => {
    const old = before.parameters[index];
    if (!old) return optional(parameter);
    if (!old.type || !parameter.type || !!old.dotDotDotToken !== !!parameter.dotDotDotToken || (optional(old) && !optional(parameter))) return false;
    // `optionalPropertyTypeWidens` compares unions, and arrays of them, part by part: it accepts one that gained a part.
    return same(old.type, parameter.type) || fits(old.type, parameter.type) || !generic && optionalPropertyTypeWidens(old.type, parameter.type, checker);
  }) && (same(before.type, after.type) || fits(after.type, before.type));
}
/** `signatureWidensByParts` for a member: a method, or a property whose type is one function. */
function memberSignatureWidens(checker: ts.TypeChecker, before: ts.Node, after: ts.Node): boolean {
  if (ts.isPropertySignature(before) && ts.isPropertySignature(after) && before.type && after.type) {
    const head = (member: ts.PropertySignature) => normalizeDeclText([...(ts.getModifiers(member) ?? []).map((m) => m.getText()), member.name.getText(), member.questionToken ? "?" : ""].join(" "));
    return head(before) === head(after) && signatureWidensByParts(checker, unwrapParens(before.type), unwrapParens(after.type));
  }
  return signatureWidensByParts(checker, before, after);
}
/**
 * A method that keeps every signature it had, in order, and gains overloads an old signature already covers: the added
 * one takes no more parameters, each of a type the old one accepts, and returns the same type. A call resolves to the
 * same result as before, and an object written against the old signature still implements all of them.
 */
function addsCoveredOverloads(checker: ts.TypeChecker, before: readonly ts.Node[], after: readonly ts.Node[]): boolean {
  if (after.length <= before.length || ![...before, ...after].every((node) => ts.isMethodSignature(node) && !node.typeParameters?.length && !!node.type)) return false;
  const old = before as readonly ts.MethodSignature[], next = after as readonly ts.MethodSignature[];
  const text = (node: ts.Node) => normalizeDeclText(node.getText());
  let kept = 0;
  const added: ts.MethodSignature[] = [];
  for (const node of next) {
    if (kept < old.length && memberTextsEqualIgnoringComments(text(old[kept]!), text(node))) kept += 1;
    else added.push(node);
  }
  return kept === old.length && added.every((node) => old.some((covering) => text(covering.type!) === text(node.type!)
    && !!covering.questionToken === !!node.questionToken && node.parameters.length <= covering.parameters.length
    && covering.parameters.every((parameter, index) => {
      const own = node.parameters[index];
      if (!own) return !!parameter.questionToken || !!parameter.dotDotDotToken;
      return !own.dotDotDotToken && !parameter.dotDotDotToken && (!own.questionToken || !!parameter.questionToken) && !!own.type && !!parameter.type
        && checker.isTypeAssignableTo(checker.getTypeFromTypeNode(own.type), checker.getTypeFromTypeNode(parameter.type));
    })));
}
function substituteTypeParamRefs(node: ts.Node, replacements: ReadonlyMap<string, string>): string {
  if (replacements.size === 0) return node.getText();
  const baseStart = node.getStart();
  const source = node.getText();
  const edits: { readonly start: number; readonly end: number; readonly text: string }[] = [];
  const visit = (child: ts.Node): void => {
    if (ts.isTypeReferenceNode(child) && ts.isIdentifier(child.typeName) && !child.typeArguments?.length) {
      const replacement = replacements.get(child.typeName.text);
      if (replacement !== undefined) {
        edits.push({ start: child.typeName.getStart() - baseStart, end: child.typeName.getEnd() - baseStart, text: replacement });
        return;
      }
    }
    ts.forEachChild(child, visit);
  };
  visit(node);
  if (edits.length === 0) return source;
  let result = "", cursor = 0;
  for (const edit of edits) {
    result += source.slice(cursor, edit.start) + edit.text;
    cursor = edit.end;
  }
  return result + source.slice(cursor);
}
function unionConstituents(node: ts.TypeNode): readonly ts.TypeNode[] {
  const inner = unwrapParens(node);
  return ts.isUnionTypeNode(inner) ? inner.types.map(unwrapParens) : [inner];
}
function syntacticUnionWidens(oldType: ts.TypeNode, newType: ts.TypeNode, checker?: ts.TypeChecker, allowLiteralWidening = true): boolean {
  const oldParts = unionConstituents(oldType), newParts = unionConstituents(newType);
  if (newParts.length < oldParts.length) return false;
  const newTexts = newParts.map((part) => normalizeDeclText(part.getText()));
  const used = new Set<number>();
  const unmatchedOld: ts.TypeNode[] = [];
  for (const oldPart of oldParts) {
    const oldText = normalizeDeclText(oldPart.getText());
    const matchIndex = newParts.findIndex((_, index) => !used.has(index) && (newTexts[index] === oldText || memberTextsEqualIgnoringComments(`x: ${oldText}`, `x: ${newTexts[index]!}`)));
    if (matchIndex >= 0) used.add(matchIndex);
    else unmatchedOld.push(oldPart);
  }
  let widened = newParts.length - oldParts.length;
  for (const oldPart of unmatchedOld) {
    if (!allowLiteralWidening || !ts.isTypeLiteralNode(oldPart)) return false;
    const candidates: number[] = [];
    for (let index = 0; index < newParts.length; index += 1) {
      if (used.has(index)) continue;
      const newPart = newParts[index]!;
      if (ts.isTypeLiteralNode(newPart) && widenedTypeLiteralMembers(oldPart.members, newPart.members, checker, true) > 0) candidates.push(index);
    }
    if (candidates.length !== 1) return false;
    used.add(candidates[0]!);
    widened += 1;
  }
  return widened > 0;
}
function optionalPropertyTypeWidens(oldType: ts.TypeNode, newType: ts.TypeNode, checker?: ts.TypeChecker): boolean {
  if (syntacticUnionWidens(oldType, newType, checker, true)) return true;
  const oldArr = unwrapArrayTypeNode(oldType), newArr = unwrapArrayTypeNode(newType);
  if (oldArr && newArr && oldArr.readonlyArr === newArr.readonlyArr) {
    if (syntacticUnionWidens(oldArr.element, newArr.element, checker, true)) return true;
    if (checker) {
      const oldElem = checker.getTypeFromTypeNode(oldArr.element), newElem = checker.getTypeFromTypeNode(newArr.element);
      if (!(oldElem.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never | ts.TypeFlags.TypeParameter))
        && !(newElem.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter))
        && typeWidens(checker, oldElem, newElem)) return true;
    }
  }
  if (checker) {
    const oldProp = checker.getTypeFromTypeNode(oldType), newProp = checker.getTypeFromTypeNode(newType);
    if (!(oldProp.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never | ts.TypeFlags.TypeParameter))
      && !(newProp.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter))
      && typeWidens(checker, oldProp, newProp)) return true;
  }
  return false;
}
function typeLiteralOnlyNarrows(oldList: ts.NodeArray<ts.TypeElement>, newList: ts.NodeArray<ts.TypeElement>): boolean {
  const collect = (list: ts.NodeArray<ts.TypeElement>) => {
    const map = new Map<string, ts.TypeElement[]>();
    for (const member of list) {
      const key = member.name ? member.name.getText() : ts.SyntaxKind[member.kind];
      map.set(key, [...(map.get(key) ?? []), member]);
    }
    return map;
  };
  const oldMap = collect(oldList), newMap = collect(newList);
  let narrowed = newMap.size - oldMap.size;
  if (narrowed < 0) return false;
  for (const [key, oldNodes] of oldMap) {
    const newNodes = newMap.get(key);
    if (!newNodes || oldNodes.length !== 1 || newNodes.length !== 1) return false;
    const oldText = normalizeDeclText(oldNodes[0]!.getText()), newText = normalizeDeclText(newNodes[0]!.getText());
    if (oldText === newText || memberTextsEqualIgnoringComments(oldText, newText)) continue;
    const oldMember = oldNodes[0]!, newMember = newNodes[0]!;
    if (!ts.isPropertySignature(oldMember) || !ts.isPropertySignature(newMember)) return false;
    const head = (member: ts.PropertySignature) => normalizeDeclText([...(ts.getModifiers(member) ?? []).map((m) => m.getText()), member.name.getText()].join(" "));
    if (head(oldMember) !== head(newMember) || (!oldMember.questionToken && !!newMember.questionToken)) return false;
    if (!oldMember.type || !newMember.type) return false;
    const oldInner = unwrapParens(oldMember.type), newInner = unwrapParens(newMember.type);
    if (ts.isTypeLiteralNode(oldInner) && ts.isTypeLiteralNode(newInner) && typeLiteralOnlyNarrows(oldInner.members, newInner.members)) {
      narrowed += 1;
      continue;
    }
    return false;
  }
  return narrowed > 0;
}
function syntacticReturnNarrows(oldType: ts.TypeNode, newType: ts.TypeNode): boolean {
  const oldInner = unwrapParens(oldType), newInner = unwrapParens(newType);
  if (ts.isIntersectionTypeNode(newInner)) {
    const oldText = normalizeDeclText(oldInner.getText());
    if (newInner.types.some((part) => {
      const partText = normalizeDeclText(unwrapParens(part).getText());
      return partText === oldText || memberTextsEqualIgnoringComments(`x: ${oldText}`, `x: ${partText}`);
    })) return true;
  }
  if (ts.isTypeLiteralNode(oldInner) && ts.isTypeLiteralNode(newInner)) {
    return typeLiteralOnlyNarrows(oldInner.members, newInner.members);
  }
  if (ts.isTypeReferenceNode(oldInner) && ts.isTypeReferenceNode(newInner)
    && ts.isIdentifier(oldInner.typeName) && ts.isIdentifier(newInner.typeName)
    && oldInner.typeName.text === "Promise" && newInner.typeName.text === "Promise"
    && oldInner.typeArguments?.length === 1 && newInner.typeArguments?.length === 1) {
    return syntacticReturnNarrows(oldInner.typeArguments[0]!, newInner.typeArguments[0]!);
  }
  return false;
}
function returnTypeNarrows(
  checker: ts.TypeChecker | undefined,
  oldDecl: ts.SignatureDeclaration,
  newDecl: ts.SignatureDeclaration,
  isGeneric: boolean
): boolean {
  if (!oldDecl.type || !newDecl.type) return false;
  if (normalizeDeclText(oldDecl.type.getText()) === normalizeDeclText(newDecl.type.getText())) return false;
  let newReturn: ts.Type | undefined;
  if (checker && !isGeneric) {
    const oldSignature = checker.getSignatureFromDeclaration(oldDecl), newSignature = checker.getSignatureFromDeclaration(newDecl);
    if (!oldSignature || !newSignature) return false;
    const oldReturn = checker.getReturnTypeOfSignature(oldSignature);
    newReturn = checker.getReturnTypeOfSignature(newSignature);
    if (oldReturn.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return false;
    if (checker.isTypeAssignableTo(newReturn, oldReturn)) return true;
    if (newReturn.flags & ts.TypeFlags.Never) return false;
  }
  return syntacticReturnNarrows(oldDecl.type, newDecl.type);
}
function classParameterWidens(
  checker: ts.TypeChecker | undefined,
  oldParam: ts.ParameterDeclaration,
  newParam: ts.ParameterDeclaration,
  isGeneric: boolean
): boolean {
  const mods = (parameter: ts.ParameterDeclaration) => normalizeDeclText([
    ...(ts.getModifiers(parameter) ?? []).map((m) => m.getText()),
    parameter.dotDotDotToken ? "..." : ""
  ].join(" "));
  if (mods(oldParam) !== mods(newParam)) return false;
  const oldOptional = !!oldParam.questionToken || !!oldParam.initializer;
  const newOptional = !!newParam.questionToken || !!newParam.initializer;
  if (oldOptional && !newOptional) return false;
  if (!oldParam.type || !newParam.type) return !oldOptional && newOptional && !oldParam.type && !newParam.type;
  const oldText = normalizeDeclText(oldParam.type.getText()), newText = normalizeDeclText(newParam.type.getText());
  if (oldText === newText || memberTextsEqualIgnoringComments(`x: ${oldText}`, `x: ${newText}`)) return !oldOptional && newOptional;
  if (ts.isFunctionTypeNode(unwrapParens(oldParam.type)) && ts.isFunctionTypeNode(unwrapParens(newParam.type))
    && appendsOptionalParameters(unwrapParens(oldParam.type), unwrapParens(newParam.type))) return true;
  if (syntacticUnionWidens(oldParam.type, newParam.type, checker, true)) return true;
  const oldArray = unwrapArrayTypeNode(oldParam.type), newArray = unwrapArrayTypeNode(newParam.type);
  if (oldArray?.readonlyArr && newArray?.readonlyArr && syntacticUnionWidens(oldArray.element, newArray.element, checker, true)) return true;
  if (checker && !isGeneric) {
    const oldType = checker.getTypeFromTypeNode(oldParam.type), newType = checker.getTypeFromTypeNode(newParam.type);
    if (!(oldType.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never | ts.TypeFlags.TypeParameter))
      && !(newType.flags & (ts.TypeFlags.Any | ts.TypeFlags.TypeParameter))
      && checker.isTypeAssignableTo(oldType, newType)) return true;
  }
  return false;
}
function classMemberOnlyWidens(
  checker: ts.TypeChecker | undefined,
  oldMember: ts.Node,
  newMember: ts.Node,
  isGenericClass: boolean
): boolean {
  if (oldMember.kind !== newMember.kind) return false;
  if (ts.isGetAccessorDeclaration(oldMember) && ts.isGetAccessorDeclaration(newMember)) {
    const head = (node: ts.GetAccessorDeclaration) => normalizeDeclText([
      ...(ts.getModifiers(node) ?? []).map((m) => m.getText()),
      node.name.getText()
    ].join(" "));
    if (head(oldMember) !== head(newMember)) return false;
    return returnTypeNarrows(checker, oldMember, newMember, isGenericClass);
  }
  if ((ts.isMethodDeclaration(oldMember) && ts.isMethodDeclaration(newMember))
    || (ts.isConstructorDeclaration(oldMember) && ts.isConstructorDeclaration(newMember))) {
    const head = (node: ts.MethodDeclaration | ts.ConstructorDeclaration) => normalizeDeclText([
      ...(ts.getModifiers(node) ?? []).map((m) => m.getText()),
      ts.isConstructorDeclaration(node) ? "constructor" : node.name.getText(),
      ts.isMethodDeclaration(node) && node.questionToken ? "?" : "",
      (node.typeParameters ?? []).map((p) => p.getText()).join(",")
    ].join(" "));
    if (head(oldMember) !== head(newMember) || newMember.parameters.length < oldMember.parameters.length) return false;
    if (!newMember.parameters.slice(oldMember.parameters.length).every((parameter) => !!parameter.questionToken || !!parameter.initializer || !!parameter.dotDotDotToken)) return false;
    const isGeneric = isGenericClass || !!(oldMember.typeParameters?.length || newMember.typeParameters?.length);
    let widened = newMember.parameters.length - oldMember.parameters.length;
    for (let index = 0; index < oldMember.parameters.length; index += 1) {
      const oldParam = oldMember.parameters[index]!, newParam = newMember.parameters[index]!;
      const oldText = normalizeDeclText(oldParam.getText()), newText = normalizeDeclText(newParam.getText());
      if (oldText === newText || memberTextsEqualIgnoringComments(`f(${oldText}): void`, `f(${newText}): void`)) continue;
      if (parameterOnlyGainsOptionalMembers(oldParam, newParam) || classParameterWidens(checker, oldParam, newParam, isGeneric)) {
        widened += 1;
        continue;
      }
      return false;
    }
    if (ts.isMethodDeclaration(oldMember) && ts.isMethodDeclaration(newMember)) {
      const oldRet = normalizeDeclText(oldMember.type?.getText() ?? ""), newRet = normalizeDeclText(newMember.type?.getText() ?? "");
      if (oldRet !== newRet && !memberTextsEqualIgnoringComments(`x: ${oldRet}`, `x: ${newRet}`)) {
        if (!returnTypeNarrows(checker, oldMember, newMember, isGeneric)) return false;
        widened += 1;
      }
    }
    return widened > 0;
  }
  return false;
}
function widenedTypeLiteralMembers(
  oldList: ts.NodeArray<ts.TypeElement>,
  newList: ts.NodeArray<ts.TypeElement>,
  checker?: ts.TypeChecker,
  insideOptional = false,
  defaultTypeParams: ReadonlyMap<string, string> = new Map()
): number {
  const collect = (list: ts.NodeArray<ts.TypeElement>) => {
    const map = new Map<string, ts.TypeElement[]>();
    for (const member of list) {
      const key = member.name ? member.name.getText() : ts.SyntaxKind[member.kind];
      map.set(key, [...(map.get(key) ?? []), member]);
    }
    return map;
  };
  const oldMap = collect(oldList), newMap = collect(newList);
  const oldTexts = (nodes: readonly ts.Node[] | undefined) => nodes?.map((node) => normalizeDeclText(node.getText())).join("\0");
  const newTexts = (nodes: readonly ts.Node[] | undefined) => nodes?.map((node) => normalizeDeclText(substituteTypeParamRefs(node, defaultTypeParams))).join("\0");
  let widened = 0;
  for (const [key, oldNodes] of oldMap) {
    const newNodes = newMap.get(key);
    const oldJoined = oldTexts(oldNodes), newJoined = newTexts(newNodes);
    if (newJoined === oldJoined) continue;
    if (oldNodes.length === newNodes?.length && oldNodes.every((oldNode, index) =>
      memberTextsEqualIgnoringComments(normalizeDeclText(oldNode.getText()), normalizeDeclText(substituteTypeParamRefs(newNodes[index]!, defaultTypeParams))))) continue;
    const oldMember = oldNodes[0], newMember = newNodes?.[0];
    if (checker && defaultTypeParams.size === 0 && oldNodes.length === newNodes?.length
      && oldNodes.every((oldNode, index) => normalizeDeclText(oldNode.getText()) === normalizeDeclText(newNodes[index]!.getText())
        || memberSignatureWidens(checker, oldNode, newNodes[index]!))) {
      widened += 1;
      continue;
    }
    if (checker && defaultTypeParams.size === 0 && newNodes && addsCoveredOverloads(checker, oldNodes, newNodes)) {
      widened += 1;
      continue;
    }
    if (oldNodes.length !== 1 || newNodes?.length !== 1 || !oldMember || !newMember) return -1;
    if (defaultTypeParams.size === 0 && appendsOptionalParameters(oldMember, newMember)) { widened += 1; continue; }
    if (!ts.isPropertySignature(oldMember) || !ts.isPropertySignature(newMember)) return -1;
    const head = (member: ts.PropertySignature) => normalizeDeclText([...(ts.getModifiers(member) ?? []).map((m) => m.getText()), member.name.getText(), member.questionToken ? "?" : ""].join(" "));
    if (head(oldMember) !== head(newMember) || !oldMember.type || !newMember.type) return -1;
    if (defaultTypeParams.size > 0) return -1;
    if (ts.isFunctionTypeNode(unwrapParens(oldMember.type)) && ts.isFunctionTypeNode(unwrapParens(newMember.type))
      && appendsOptionalParameters(unwrapParens(oldMember.type), unwrapParens(newMember.type))) {
      widened += 1;
      continue;
    }
    const isOptionalProp = !!oldMember.questionToken || insideOptional;
    const oldU = unwrapNullableTypeNode(oldMember.type), newU = unwrapNullableTypeNode(newMember.type);
    const lostNullable = (oldU.hasNull && !newU.hasNull) || (oldU.hasUndefined && !newU.hasUndefined);
    const addedNullable = (!oldU.hasNull && newU.hasNull) || (!oldU.hasUndefined && newU.hasUndefined);
    if (!lostNullable && (!addedNullable || isOptionalProp)) {
      if (ts.isTypeLiteralNode(oldU.core) && ts.isTypeLiteralNode(newU.core)) {
        const nested = widenedTypeLiteralMembers(oldU.core.members, newU.core.members, checker, isOptionalProp);
        if (nested > 0 || (nested === 0 && addedNullable)) { widened += Math.max(1, nested); continue; }
      }
      const oldArr = unwrapArrayTypeNode(oldU.core), newArr = unwrapArrayTypeNode(newU.core);
      if (oldArr && newArr && oldArr.readonlyArr === newArr.readonlyArr) {
        const oldElemU = unwrapNullableTypeNode(oldArr.element), newElemU = unwrapNullableTypeNode(newArr.element);
        const elemLost = (oldElemU.hasNull && !newElemU.hasNull) || (oldElemU.hasUndefined && !newElemU.hasUndefined);
        const elemAdded = (!oldElemU.hasNull && newElemU.hasNull) || (!oldElemU.hasUndefined && newElemU.hasUndefined);
        if (!elemLost && (!elemAdded || isOptionalProp) && ts.isTypeLiteralNode(oldElemU.core) && ts.isTypeLiteralNode(newElemU.core)) {
          const nested = widenedTypeLiteralMembers(oldElemU.core.members, newElemU.core.members, checker, isOptionalProp);
          if (nested > 0 || (nested === 0 && (addedNullable || elemAdded))) { widened += Math.max(1, nested); continue; }
        }
      }
    }
    if (isOptionalProp && optionalPropertyTypeWidens(oldMember.type, newMember.type, checker)) {
      widened += 1;
      continue;
    }
    return -1;
  }
  for (const member of newList) {
    const key = member.name ? member.name.getText() : ts.SyntaxKind[member.kind];
    if (oldMap.has(key)) continue;
    if (!(ts.isPropertySignature(member) || ts.isMethodSignature(member)) || !member.questionToken) return -1;
    widened += 1;
  }
  return widened;
}
function declarationsOnlyAddMembers(oldDecls: readonly ts.Declaration[], newDecls: readonly ts.Declaration[], checker?: ts.TypeChecker): boolean {
  const single = (list: readonly ts.Declaration[]) => {
    const kept = list.filter((node) => ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node) || (ts.isTypeAliasDeclaration(node) && ts.isTypeLiteralNode(node.type)));
    return kept.length === 1 && list.length === 1 ? kept[0] as ts.ClassDeclaration | ts.InterfaceDeclaration | ts.TypeAliasDeclaration : undefined;
  };
  const oldNode = single(oldDecls), newNode = single(newDecls);
  if (!oldNode || !newNode || ts.isClassDeclaration(oldNode) !== ts.isClassDeclaration(newNode) || ts.isTypeAliasDeclaration(oldNode) !== ts.isTypeAliasDeclaration(newNode)) return false;
  const normalize = normalizeDeclText;
  const memberList = (node: ts.ClassDeclaration | ts.InterfaceDeclaration | ts.TypeAliasDeclaration): ts.NodeArray<ts.ClassElement | ts.TypeElement> =>
    ts.isTypeAliasDeclaration(node) ? (node.type as ts.TypeLiteralNode).members : node.members;
  const heritage = (node: ts.ClassDeclaration | ts.InterfaceDeclaration | ts.TypeAliasDeclaration) => ts.isTypeAliasDeclaration(node) ? [] : [...(node.heritageClauses ?? [])];
  // A class that had no heritage and gains exactly one `extends` clause keeps every member it declared (checked below
  // member by member): its instances only gain the base class's members.
  const addsOnlyExtends = ts.isClassDeclaration(oldNode) && ts.isClassDeclaration(newNode) && heritage(oldNode).length === 0
    && heritage(newNode).length === 1 && heritage(newNode)[0]!.token === ts.SyntaxKind.ExtendsKeyword;
  // An interface or object-literal type alias may append defaulted type parameters (`<T = Default>`) when every
  // existing member stays identical once each appended parameter is substituted by its default.
  const oldTypeParams = oldNode.typeParameters ?? [], newTypeParams = newNode.typeParameters ?? [];
  const defaultTypeParams = new Map<string, string>();
  if (!ts.isClassDeclaration(oldNode) && newTypeParams.length > oldTypeParams.length) {
    const appended = newTypeParams.slice(oldTypeParams.length);
    if (appended.every((parameter) => parameter.default !== undefined)) {
      for (const parameter of appended) defaultTypeParams.set(parameter.name.text, normalize(parameter.default!.getText()));
    }
  }
  const header = (node: ts.ClassDeclaration | ts.InterfaceDeclaration | ts.TypeAliasDeclaration, withHeritage = true, typeParamCount?: number) => normalize([
    ...(ts.getModifiers(node) ?? []).map((m) => m.getText()), node.name?.getText() ?? "",
    ...(node.typeParameters ?? []).slice(0, typeParamCount).map((p) => p.getText()), ...(withHeritage ? heritage(node).map((h) => h.getText()) : [])
  ].join(" "));
  const sharedTypeParams = defaultTypeParams.size > 0 ? oldTypeParams.length : undefined;
  if (header(oldNode, !addsOnlyExtends, sharedTypeParams) !== header(newNode, !addsOnlyExtends, sharedTypeParams)) return false;
  const members = (list: ts.NodeArray<ts.ClassElement | ts.TypeElement>) => {
    const map = new Map<string, (ts.ClassElement | ts.TypeElement)[]>();
    for (const member of list) {
      const isStatic = (ts.canHaveModifiers(member) ? ts.getModifiers(member) ?? [] : []).some((m) => m.kind === ts.SyntaxKind.StaticKeyword);
      const key = `${ts.SyntaxKind[member.kind] === "Constructor" ? "constructor" : isStatic ? "static " : ""}${member.name ? member.name.getText() : ts.SyntaxKind[member.kind]}`;
      map.set(key, [...(map.get(key) ?? []), member]);
    }
    return map;
  };
  const texts = (nodes: readonly ts.Node[] | undefined) => nodes?.map((node) => normalize(node.getText())).join("\0");
  if (ts.isClassDeclaration(oldNode) || ts.isClassDeclaration(newNode)) {
    const isGenericClass = !!(oldNode.typeParameters?.length || newNode.typeParameters?.length);
    const oldMembers = members(memberList(oldNode)), newMembers = members(memberList(newNode));
    let widened = addsOnlyExtends ? 1 : 0;
    for (const [key, nodes] of oldMembers) {
      const replacements = newMembers.get(key);
      if (texts(replacements) === texts(nodes)) continue;
      if (replacements && nodes.length === replacements.length && nodes.every((node, index) => memberTextsEqualIgnoringComments(normalize(node.getText()), normalize(replacements[index]!.getText())))) continue;
      // A method, constructor or getter that only appends optional parameters, widens parameters or narrows return still accepts every old call.
      if (nodes.length !== 1 || replacements?.length !== 1) return false;
      if (!appendsOptionalParameters(nodes[0]!, replacements[0]!) && !classMemberOnlyWidens(checker, nodes[0]!, replacements[0]!, isGenericClass)) return false;
      widened += 1;
    }
    return widened + (newMembers.size - oldMembers.size) > 0 && newMembers.size >= oldMembers.size;
  }
  const widened = widenedTypeLiteralMembers(memberList(oldNode) as ts.NodeArray<ts.TypeElement>, memberList(newNode) as ts.NodeArray<ts.TypeElement>, checker, false, defaultTypeParams);
  return widened >= 0 && widened + defaultTypeParams.size > 0;
}
export function declarationOnlyAddsMembers(before: ts.Symbol, after: ts.Symbol, checker?: ts.TypeChecker): boolean {
  return declarationsOnlyAddMembers(before.getDeclarations() ?? [], after.getDeclarations() ?? [], checker);
}
/**
 * A method, constructor, function declaration, function type or method signature whose name, modifiers, type parameters,
 * return type and every existing parameter keep their exact text and which only appends optional (`?`, default or rest)
 * parameters, or whose options-object parameter only gains optional members (`parameterOnlyGainsOptionalMembers`). Every
 * call that type-checked before still does, and a class or object that implemented the old shorter signature is still
 * assignable to the new one, so it only widens. Anything else about a signature fails closed.
 */
export function appendsOptionalParameters(before: ts.Node, after: ts.Node): boolean {
  type Callable = ts.MethodSignature | ts.MethodDeclaration | ts.ConstructorDeclaration | ts.FunctionDeclaration | ts.FunctionTypeNode;
  const callable = (node: ts.Node): node is Callable =>
    ts.isMethodSignature(node) || ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node)
    || ts.isFunctionDeclaration(node) || ts.isFunctionTypeNode(node);
  if (!callable(before) || !callable(after) || before.kind !== after.kind) return false;
  const normalize = (text: string) => text.replace(/\s+/g, " ").trim();
  const head = (node: Callable) => normalize([
    ...(ts.canHaveModifiers(node) ? ts.getModifiers(node) ?? [] : []).map((m) => m.getText()),
    ts.isConstructorDeclaration(node) ? "constructor" : ts.isFunctionTypeNode(node) ? "=>" : node.name?.getText() ?? "",
    "questionToken" in node && node.questionToken ? "?" : "",
    (node.typeParameters ?? []).map((p) => p.getText()).join(","),
    node.type?.getText() ?? ""
  ].join(" "));
  if (head(before) !== head(after) || after.parameters.length < before.parameters.length) return false;
  let widened = after.parameters.length - before.parameters.length;
  for (let index = 0; index < before.parameters.length; index += 1) {
    if (normalize(before.parameters[index]!.getText()) === normalize(after.parameters[index]!.getText())) continue;
    if (!parameterOnlyGainsOptionalMembers(before.parameters[index]!, after.parameters[index]!)) return false;
    widened += 1;
  }
  return widened > 0 && after.parameters.slice(before.parameters.length).every((parameter) => !!parameter.questionToken || !!parameter.initializer || !!parameter.dotDotDotToken);
}
/**
 * A parameter whose name, modifiers and optionality keep their text and whose type is an object literal (alone or as
 * one constituent of an intersection, the other constituents unchanged) that keeps every member's exact text and only
 * gains optional members. Every object a caller could pass before is still accepted.
 */
function parameterOnlyGainsOptionalMembers(before: ts.ParameterDeclaration, after: ts.ParameterDeclaration): boolean {
  const normalize = normalizeDeclText;
  const head = (parameter: ts.ParameterDeclaration) => normalize([...(ts.getModifiers(parameter) ?? []).map((m) => m.getText()), parameter.dotDotDotToken ? "..." : "", parameter.name.getText(), parameter.questionToken ? "?" : "", parameter.initializer?.getText() ?? ""].join(" "));
  if (head(before) !== head(after) || !before.type || !after.type) return false;
  const parts = (node: ts.TypeNode): readonly ts.TypeNode[] => {
    const inner = unwrapParens(node);
    return ts.isIntersectionTypeNode(inner) ? inner.types : [inner];
  };
  const oldParts = parts(before.type), newParts = parts(after.type);
  if (oldParts.length !== newParts.length) return false;
  let gained = 0;
  for (let index = 0; index < oldParts.length; index += 1) {
    const oldPart = unwrapParens(oldParts[index]!), newPart = unwrapParens(newParts[index]!);
    if (normalize(oldPart.getText()) === normalize(newPart.getText())) continue;
    const oldU = unwrapNullableTypeNode(oldPart), newU = unwrapNullableTypeNode(newPart);
    if (oldU.hasNull !== newU.hasNull || oldU.hasUndefined !== newU.hasUndefined) return false;
    if (!ts.isTypeLiteralNode(oldU.core) || !ts.isTypeLiteralNode(newU.core)) return false;
    const nested = widenedTypeLiteralMembers(oldU.core.members, newU.core.members, undefined, true);
    if (nested <= 0) return false;
    gained += nested;
  }
  return gained > 0;
}
/**
 * A type alias whose header keeps its text and whose body is a union that keeps every constituent's exact text (or
 * widens an inline object literal constituent with optional members) and only gains constituents (a data union gaining a
 * variant, an option type gaining an object form). Every old value is still a member of the new type. A union that
 * dropped or narrowed a constituent is not accepted here.
 */
export function aliasUnionOnlyAppends(before: ts.Symbol, after: ts.Symbol, checker?: ts.TypeChecker): boolean {
  const single = (symbol: ts.Symbol) => {
    const declarations = symbol.getDeclarations() ?? [];
    return declarations.length === 1 && ts.isTypeAliasDeclaration(declarations[0]!) ? declarations[0] : undefined;
  };
  const oldNode = single(before), newNode = single(after);
  if (!oldNode || !newNode) return false;
  const normalize = (text: string) => text.replace(/\s+/g, " ").trim();
  const header = (node: ts.TypeAliasDeclaration) => normalize([...(ts.getModifiers(node) ?? []).map((m) => m.getText()), node.name.getText(), ...(node.typeParameters ?? []).map((p) => p.getText())].join(" "));
  if (header(oldNode) !== header(newNode) || !ts.isUnionTypeNode(unwrapParens(newNode.type))) return false;
  return syntacticUnionWidens(oldNode.type, newNode.type, checker, true);
}
/**
 * A class merged with one or more interfaces of the same name (the usual way a class gets members generated or declared
 * in another block): the declarations keep their number, kinds and headers, and the members taken together keep their
 * exact text (or only append optional parameters to a method) while the class instance only gains members. Anything
 * else fails closed, as `declarationOnlyAddsMembers` does for a single declaration.
 */
export function mergedClassOnlyAddsMembers(before: ts.Symbol, after: ts.Symbol, checker?: ts.TypeChecker): boolean {
  const merged = (symbol: ts.Symbol) => {
    const all = symbol.getDeclarations() ?? [];
    const kept = all.filter((node): node is ts.ClassDeclaration | ts.InterfaceDeclaration => ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node));
    return all.length > 1 && kept.length === all.length && kept.filter((node) => ts.isClassDeclaration(node)).length === 1 ? kept : undefined;
  };
  const oldNodes = merged(before), newNodes = merged(after);
  if (!oldNodes || !newNodes || oldNodes.length !== newNodes.length) return false;
  const normalize = normalizeDeclText;
  const header = (node: ts.ClassDeclaration | ts.InterfaceDeclaration) => normalize([
    ts.SyntaxKind[node.kind], ...(ts.getModifiers(node) ?? []).map((m) => m.getText()), node.name?.getText() ?? "",
    ...(node.typeParameters ?? []).map((p) => p.getText()), ...(node.heritageClauses ?? []).map((h) => h.getText())
  ].join(" "));
  for (let index = 0; index < oldNodes.length; index += 1) if (header(oldNodes[index]!) !== header(newNodes[index]!)) return false;
  const isGenericClass = oldNodes.some((node) => !!node.typeParameters?.length) || newNodes.some((node) => !!node.typeParameters?.length);
  const collect = (nodes: readonly (ts.ClassDeclaration | ts.InterfaceDeclaration)[]) => {
    const map = new Map<string, ts.Node[]>();
    for (const node of nodes) for (const member of node.members as ts.NodeArray<ts.ClassElement | ts.TypeElement>) {
      const isStatic = (ts.canHaveModifiers(member) ? ts.getModifiers(member) ?? [] : []).some((m) => m.kind === ts.SyntaxKind.StaticKeyword);
      const key = `${isStatic ? "static " : ""}${ts.isConstructorDeclaration(member) ? "constructor" : member.name ? member.name.getText() : ts.SyntaxKind[member.kind]}`;
      map.set(key, [...(map.get(key) ?? []), member]);
    }
    return map;
  };
  const oldMembers = collect(oldNodes), newMembers = collect(newNodes);
  const texts = (nodes: readonly ts.Node[] | undefined) => nodes?.map((node) => normalize(node.getText())).join("\0");
  let widened = 0;
  for (const [key, nodes] of oldMembers) {
    const replacements = newMembers.get(key);
    if (texts(replacements) === texts(nodes)) continue;
    if (replacements && nodes.length === replacements.length && nodes.every((node, index) => memberTextsEqualIgnoringComments(normalize(node.getText()), normalize(replacements[index]!.getText())))) continue;
    if (nodes.length !== 1 || replacements?.length !== 1) return false;
    if (!appendsOptionalParameters(nodes[0]!, replacements[0]!) && !classMemberOnlyWidens(checker, nodes[0]!, replacements[0]!, isGenericClass)) return false;
    widened += 1;
  }
  return widened + (newMembers.size - oldMembers.size) > 0 && newMembers.size >= oldMembers.size;
}
/**
 * A function declaration whose name, modifiers, type parameters and every parameter keep their exact text and whose
 * return type only changed to one the old return type accepts (the new return type is assignable to it, or is a
 * syntactic intersection narrowing `OldReturn & ...`, so each call's result still satisfies what a caller wrote against
 * the old signature). It exists because the plain assignability test of the two function values also compares the
 * parameters across the baseline and candidate copies, which fails for any parameter that mentions a class that gained
 * members even though the parameter text did not change. A parameter type that itself changed is judged as its own
 * declaration by `attributedWidening`. Generic functions fail closed.
 */
export function functionOnlyNarrowsReturn(checker: ts.TypeChecker, before: ts.Symbol, after: ts.Symbol): boolean {
  const single = (symbol: ts.Symbol) => {
    const declarations = symbol.getDeclarations() ?? [];
    return declarations.length === 1 && ts.isFunctionDeclaration(declarations[0]!) ? declarations[0] : undefined;
  };
  const oldNode = single(before), newNode = single(after);
  if (!oldNode || !newNode || !oldNode.type || !newNode.type || oldNode.typeParameters?.length || newNode.typeParameters?.length) return false;
  const normalize = (text: string) => text.replace(/\s+/g, " ").trim();
  const head = (node: ts.FunctionDeclaration) => normalize([
    ...(ts.getModifiers(node) ?? []).map((m) => m.getText()), node.name?.getText() ?? "", node.parameters.map((parameter) => parameter.getText()).join(",")
  ].join(" "));
  if (head(oldNode) !== head(newNode) || normalize(oldNode.type.getText()) === normalize(newNode.type.getText())) return false;
  return returnTypeNarrows(checker, oldNode, newNode, false) || returnsImplementationOf(checker, oldNode.type, newNode.type);
}
/** The new return type is a class or interface that declares it implements or extends the interface returned before. */
function returnsImplementationOf(checker: ts.TypeChecker, oldType: ts.TypeNode, newType: ts.TypeNode): boolean {
  const named = (node: ts.TypeNode) => ts.isTypeReferenceNode(node) && !node.typeArguments?.length && ts.isIdentifier(node.typeName) ? checker.getTypeFromTypeNode(node).symbol : undefined;
  const oldSymbol = named(oldType), newSymbol = named(newType);
  if (!oldSymbol || !newSymbol || !(oldSymbol.flags & ts.SymbolFlags.Interface)) return false;
  return (newSymbol.getDeclarations() ?? []).some((node) => (ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node))
    && (node.heritageClauses ?? []).some((clause) => clause.types.some((type) => {
      const base = checker.getTypeAtLocation(type).symbol;
      return !type.typeArguments?.length && base?.name === oldSymbol.name && samePackage(base, oldSymbol);
    })));
}
/** Both symbols come from the same package, one from each copy; a declaration may have moved to another internal file. */
function samePackage(a: ts.Symbol, b: ts.Symbol): boolean {
  const owner = (symbol: ts.Symbol) => /^.*\/node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(symbol.getDeclarations()?.[0]?.getSourceFile().fileName ?? "")?.[1];
  return owner(a) !== undefined && owner(a) === owner(b);
}
/**
 * An alias of an intersection (`Base & { ... }`) whose parts keep their count, order and text, except object literals that
 * only gain optional members or widen optional ones (`widenedTypeLiteralMembers`). A generic alias must also keep its type
 * parameters word for word, and its members are compared by text alone, since the checker cannot relate unbound parameters.
 */
function aliasIntersectionLiteralWidens(checker: ts.TypeChecker, before: ts.Symbol, after: ts.Symbol): boolean {
  const alias = (symbol: ts.Symbol) => {
    const declarations = symbol.getDeclarations() ?? [];
    const node = declarations.length === 1 ? declarations[0]! : undefined;
    return node && ts.isTypeAliasDeclaration(node) && ts.isIntersectionTypeNode(node.type)
      ? { parts: node.type.types.map(unwrapParens), parameters: (node.typeParameters ?? []).map((p) => normalizeDeclText(p.getText())).join(",") } : undefined;
  };
  const oldAlias = alias(before), newAlias = alias(after);
  if (!oldAlias || !newAlias || oldAlias.parameters !== newAlias.parameters || oldAlias.parts.length !== newAlias.parts.length) return false;
  const { parts: oldParts } = oldAlias, { parts: newParts } = newAlias;
  let widened = 0;
  for (const [index, oldPart] of oldParts.entries()) {
    const newPart = newParts[index]!;
    if (memberTextsEqualIgnoringComments(`x: ${normalizeDeclText(oldPart.getText())}`, `x: ${normalizeDeclText(newPart.getText())}`)) continue;
    if (!ts.isTypeLiteralNode(oldPart) || !ts.isTypeLiteralNode(newPart)) return false;
    const members = widenedTypeLiteralMembers(oldPart.members, newPart.members, oldAlias.parameters ? undefined : checker);
    if (members < 0) return false;
    widened += members;
  }
  return widened > 0;
}
/** A `readonly [...]` tuple constant whose existing elements keep their text and
 * which only appends elements (an inventory such as a template list gaining an
 * entry): `typeof value[number]` widens; nothing a caller read is removed. */
export function readonlyTupleOnlyAppends(before: ts.Symbol, after: ts.Symbol): boolean {
  const elements = (symbol: ts.Symbol) => {
    const node = symbol.valueDeclaration;
    if (!node || !ts.isVariableDeclaration(node) || !node.type || !ts.isTypeOperatorNode(node.type) || node.type.operator !== ts.SyntaxKind.ReadonlyKeyword || !ts.isTupleTypeNode(node.type.type)) return undefined;
    return node.type.type.elements.map((element) => element.getText().replace(/\s+/g, " ").trim());
  };
  const oldElements = elements(before), newElements = elements(after);
  return !!oldElements && !!newElements && newElements.length > oldElements.length && oldElements.every((text, index) => newElements[index] === text);
}
/**
 * A type alias (generic or not) whose header keeps its exact text and whose body is
 * an intersection (or a single type) where every constituent keeps its text except
 * `Omit<X, Keys>` constituents that only gain keys, each gained key naming a member
 * of the old `X` declared optional with type `never` (or no member at all). Such a
 * member only ever admitted an absent value, so dropping it from one constituent
 * lets another constituent widen it (for example an options type whose `worker?:
 * never` gives way to a real worker option) while every old value stays valid. `X`
 * itself and the other constituents' named types are judged as their own
 * declarations by `attributedWidening`. Decided on declaration text, like
 * `declarationOnlyAddsMembers`, so it also covers generic aliases.
 */
export function aliasOmitOnlyDropsNeverMembers(checker: ts.TypeChecker, before: ts.Symbol, after: ts.Symbol): boolean {
  const single = (symbol: ts.Symbol) => {
    const declarations = symbol.getDeclarations() ?? [];
    return declarations.length === 1 && ts.isTypeAliasDeclaration(declarations[0]!) ? declarations[0] : undefined;
  };
  const oldNode = single(before), newNode = single(after);
  if (!oldNode || !newNode) return false;
  const normalize = (text: string) => text.replace(/\s+/g, " ").trim();
  const header = (node: ts.TypeAliasDeclaration) => normalize([
    ...(ts.getModifiers(node) ?? []).map((m) => m.getText()), node.name.getText(), ...(node.typeParameters ?? []).map((p) => p.getText())
  ].join(" "));
  if (header(oldNode) !== header(newNode)) return false;
  const parts = (node: ts.TypeAliasDeclaration) => ts.isIntersectionTypeNode(node.type) ? [...node.type.types] : [node.type];
  const oldParts = parts(oldNode), newParts = parts(newNode);
  if (oldParts.length !== newParts.length) return false;
  const omit = (node: ts.TypeNode) => ts.isTypeReferenceNode(node) && node.typeName.getText() === "Omit" && node.typeArguments?.length === 2 ? node.typeArguments as ts.NodeArray<ts.TypeNode> : undefined;
  const keys = (node: ts.TypeNode): string[] | undefined => {
    const members = ts.isUnionTypeNode(node) ? [...node.types] : [node];
    const out: string[] = [];
    for (const member of members) {
      if (!ts.isLiteralTypeNode(member) || !ts.isStringLiteral(member.literal)) return undefined;
      out.push(member.literal.text);
    }
    return out;
  };
  let changed = 0;
  for (let index = 0; index < oldParts.length; index += 1) {
    const oldPart = oldParts[index]!, newPart = newParts[index]!;
    if (normalize(oldPart.getText()) === normalize(newPart.getText())) continue;
    const oldArgs = omit(oldPart), newArgs = omit(newPart);
    if (!oldArgs || !newArgs || normalize(oldArgs[0]!.getText()) !== normalize(newArgs[0]!.getText())) return false;
    const oldKeys = keys(oldArgs[1]!), newKeys = keys(newArgs[1]!);
    if (!oldKeys || !newKeys || !oldKeys.every((key) => newKeys.includes(key))) return false;
    const added = newKeys.filter((key) => !oldKeys.includes(key));
    if (added.length === 0) return false;
    const source = checker.getTypeFromTypeNode(oldArgs[0]!);
    for (const key of added) {
      const member = checker.getPropertyOfType(source, key);
      if (!member) continue;
      if (!(member.flags & ts.SymbolFlags.Optional)) return false;
      const declarations = member.getDeclarations() ?? [];
      if (declarations.length === 0 || !declarations.every((node) => ts.isPropertySignature(node) && node.type?.kind === ts.SyntaxKind.NeverKeyword)) return false;
    }
    changed += 1;
  }
  return changed > 0;
}
/**
 * A property of a value object (or of an object type) declared `readonly [...]` whose name, modifiers and optionality
 * keep their text and whose tuple keeps every existing element's exact text, in order, and only appends elements: an
 * inventory such as a list of supported names gaining entries. `typeof list[number]` widens and nothing a caller read
 * is removed. The same rule as `readonlyTupleOnlyAppends`, for a member instead of a top-level constant.
 */
export function propertyTupleOnlyAppends(before: ts.Symbol, after: ts.Symbol): boolean {
  const normalize = (text: string) => text.replace(/\s+/g, " ").trim();
  const shape = (symbol: ts.Symbol) => {
    const declarations = symbol.getDeclarations() ?? [];
    const node = declarations.length === 1 ? declarations[0] : undefined;
    if (!node || !ts.isPropertySignature(node) || !node.type || !ts.isTypeOperatorNode(node.type) || node.type.operator !== ts.SyntaxKind.ReadonlyKeyword || !ts.isTupleTypeNode(node.type.type)) return undefined;
    const head = normalize([...(ts.getModifiers(node) ?? []).map((m) => m.getText()), node.name.getText(), node.questionToken ? "?" : ""].join(" "));
    return { head, elements: node.type.type.elements.map((element) => normalize(element.getText())) };
  };
  const oldShape = shape(before), newShape = shape(after);
  if (!oldShape || !newShape || oldShape.head !== newShape.head) return false;
  if (newShape.elements.length > oldShape.elements.length && oldShape.elements.every((text, index) => newShape.elements[index] === text)) return true;
  return inventoryOnlyGainsNames(oldShape.elements, newShape.elements);
}
/**
 * A list of string literals with one spread in it (`["a", ...("b" | "c")[], "d"]`, a list built from others): every
 * element before the spread keeps its place and no name of the list is gone, wherever it now sits. Only the elements
 * before the spread have a fixed index.
 */
function inventoryOnlyGainsNames(before: readonly string[], after: readonly string[]): boolean {
  const literal = /^(["'])[^"']*\1$/, spread = /^\.\.\.\((.*)\)\[\]$/;
  const read = (elements: readonly string[]) => {
    const at = elements.findIndex((element) => spread.test(element));
    if (at < 0 || elements.some((element, index) => index !== at && !literal.test(element))) return undefined;
    const spreadNames = spread.exec(elements[at]!)![1]!.split("|").map((name) => name.trim());
    if (!spreadNames.every((name) => literal.test(name))) return undefined;
    return { head: elements.slice(0, at), names: new Set([...elements.slice(0, at), ...spreadNames, ...elements.slice(at + 1)]) };
  };
  const old = read(before), next = read(after);
  return !!old && !!next && next.names.size > old.names.size && old.head.every((name, index) => next.head[index] === name) && [...old.names].every((name) => next.names.has(name));
}
function propertyFunctionOnlyWidens(checker: ts.TypeChecker, before: ts.Symbol, after: ts.Symbol): boolean {
  const oldDecls = before.getDeclarations() ?? [], newDecls = after.getDeclarations() ?? [];
  if (oldDecls.length !== 1 || newDecls.length !== 1) return false;
  const oldDecl = oldDecls[0]!, newDecl = newDecls[0]!;
  if (appendsOptionalParameters(oldDecl, newDecl) || memberSignatureWidens(checker, oldDecl, newDecl)) return true;
  if (ts.isMethodSignature(oldDecl) && ts.isMethodSignature(newDecl)) {
    const head = (node: ts.MethodSignature) => normalizeDeclText([
      ...(ts.getModifiers(node) ?? []).map((m) => m.getText()),
      node.name.getText(),
      node.questionToken ? "?" : "",
      (node.typeParameters ?? []).map((p) => p.getText()).join(","),
      node.parameters.map((p) => p.getText()).join(",")
    ].join(" "));
    if (head(oldDecl) === head(newDecl) && !oldDecl.typeParameters?.length && !newDecl.typeParameters?.length
      && returnTypeNarrows(checker, oldDecl, newDecl, false)) return true;
  }
  if (ts.isPropertySignature(oldDecl) && ts.isPropertySignature(newDecl) && oldDecl.type && newDecl.type) {
    const head = (member: ts.PropertySignature) => normalizeDeclText([
      ...(ts.getModifiers(member) ?? []).map((m) => m.getText()),
      member.name.getText(),
      member.questionToken ? "?" : ""
    ].join(" "));
    if (head(oldDecl) !== head(newDecl)) return false;
    const oldFn = unwrapParens(oldDecl.type), newFn = unwrapParens(newDecl.type);
    if (!ts.isFunctionTypeNode(oldFn) || !ts.isFunctionTypeNode(newFn)) return false;
    if (appendsOptionalParameters(oldFn, newFn)) return true;
    const fnHead = (node: ts.FunctionTypeNode) => normalizeDeclText([
      (node.typeParameters ?? []).map((p) => p.getText()).join(","),
      node.parameters.map((p) => p.getText()).join(",")
    ].join(" "));
    if (fnHead(oldFn) === fnHead(newFn) && !oldFn.typeParameters?.length && !newFn.typeParameters?.length
      && returnTypeNarrows(checker, oldFn, newFn, false)) return true;
  }
  return false;
}
export function declarationSelfWidens(checker: ts.TypeChecker, before: ts.Symbol, after: ts.Symbol): boolean {
  const assignable = (source: ts.Type, target: ts.Type) => checker.isTypeAssignableTo(source, target);
  const isClass = !!(before.flags & ts.SymbolFlags.Class) && !!(after.flags & ts.SymbolFlags.Class);
  const generic = (symbol: ts.Symbol) => (symbol.getDeclarations() ?? []).some((node) => {
    const parameters = (node as ts.Node & { typeParameters?: ts.NodeArray<ts.TypeParameterDeclaration> }).typeParameters;
    return !!parameters && parameters.length > 0;
  });
  if ((before.flags & ts.SymbolFlags.Type) !== (after.flags & ts.SymbolFlags.Type) || (before.flags & ts.SymbolFlags.Value) !== (after.flags & ts.SymbolFlags.Value)) return false;
  if ((before.flags & (ts.SymbolFlags.Class | ts.SymbolFlags.Interface | ts.SymbolFlags.TypeAlias)) && declarationOnlyAddsMembers(before, after, checker)) return true;
  if ((before.flags & ts.SymbolFlags.Class) && (after.flags & ts.SymbolFlags.Class) && mergedClassOnlyAddsMembers(before, after, checker)) return true;
  if (interfaceGainsOptionalBases(checker, before, after) || aliasIntersectionLiteralWidens(checker, before, after)) return true;
  if (readonlyTupleOnlyAppends(before, after)) return true;
  if ((before.flags & ts.SymbolFlags.TypeAlias) && (after.flags & ts.SymbolFlags.TypeAlias) && aliasUnionOnlyAppends(before, after, checker)) return true;
  if ((before.flags & ts.SymbolFlags.TypeAlias) && (after.flags & ts.SymbolFlags.TypeAlias) && aliasOmitOnlyDropsNeverMembers(checker, before, after)) return true;
  if (before.flags & ts.SymbolFlags.Type) {
    const oldType = checker.getDeclaredTypeOfSymbol(before), newType = checker.getDeclaredTypeOfSymbol(after);
    if (isClass ? !assignable(newType, oldType) : (generic(before) || generic(after) || !typeWidens(checker, oldType, newType))) return false;
  }
  if (!(before.flags & ts.SymbolFlags.Value) || before.flags & ts.SymbolFlags.Enum) return true;
  const location = (symbol: ts.Symbol) => symbol.valueDeclaration ?? symbol.getDeclarations()?.[0];
  const oldLocation = location(before), newLocation = location(after);
  if (!oldLocation || !newLocation) return false;
  const oldValue = checker.getTypeOfSymbolAtLocation(before, oldLocation), newValue = checker.getTypeOfSymbolAtLocation(after, newLocation);
  if (assignable(newValue, oldValue)) return true;
  if (functionOnlyNarrowsReturn(checker, before, after)) return true;
  const oldDecls = before.getDeclarations() ?? [], newDecls = after.getDeclarations() ?? [];
  if (oldDecls.length === 1 && newDecls.length === 1) {
    if (appendsOptionalParameters(oldDecls[0]!, newDecls[0]!) || signatureWidensByParts(checker, oldDecls[0]!, newDecls[0]!)) return true;
    if (ts.isVariableDeclaration(oldDecls[0]!) && ts.isVariableDeclaration(newDecls[0]!) && oldDecls[0]!.type && newDecls[0]!.type) {
      const oldFn = unwrapParens(oldDecls[0]!.type), newFn = unwrapParens(newDecls[0]!.type);
      if (ts.isFunctionTypeNode(oldFn) && ts.isFunctionTypeNode(newFn) && appendsOptionalParameters(oldFn, newFn)) return true;
    }
  }
  const isPlainValueObject = (type: ts.Type): boolean =>
    !!(type.flags & ts.TypeFlags.Object)
    && !checker.isArrayType(type) && !checker.isTupleType(type)
    && !(type.symbol?.flags & ts.SymbolFlags.Class)
    && !type.getCallSignatures().length && !type.getConstructSignatures().length
    && !checker.getIndexInfosOfType(type).length;
  if (isClass || !isPlainValueObject(oldValue) || !isPlainValueObject(newValue)) return false;
  const text = (symbol: ts.Symbol) => (symbol.getDeclarations() ?? []).map((node) => normalizeDeclText(node.getText())).join(" | ");
  const seen = new Set<ts.Type>();
  const valueObjectWidens = (oldObj: ts.Type, newObj: ts.Type): boolean => {
    if (seen.has(oldObj)) return true;
    seen.add(oldObj);
    const oldMembers = checker.getPropertiesOfType(oldObj);
    const newMembers = new Map(checker.getPropertiesOfType(newObj).map((property) => [property.escapedName, property]));
    for (const member of oldMembers) {
      const replacement = newMembers.get(member.escapedName);
      if (!replacement) return false;
      if (!!(member.flags & ts.SymbolFlags.Optional) !== !!(replacement.flags & ts.SymbolFlags.Optional)) return false;
      const oldText = text(member), newText = text(replacement);
      if (oldText === newText || memberTextsEqualIgnoringComments(oldText, newText)) continue;
      if (differOnlyByMovedImports(checker, member, replacement)) continue;
      if (propertyTupleOnlyAppends(member, replacement)) continue;
      if (propertyFunctionOnlyWidens(checker, member, replacement)) continue;
      const oldMemberType = checker.getTypeOfSymbol(member), newMemberType = checker.getTypeOfSymbol(replacement);
      if (assignable(newMemberType, oldMemberType)) continue;
      if (isPlainValueObject(oldMemberType) && isPlainValueObject(newMemberType)
        && checker.getPropertiesOfType(oldMemberType).length > 0 && valueObjectWidens(oldMemberType, newMemberType)) continue;
      return false;
    }
    return true;
  };
  return valueObjectWidens(oldValue, newValue);
}
function movedDeclarationIdentity(key: string): string | undefined {
  const hash1 = key.indexOf("#");
  const hash2 = key.lastIndexOf("#");
  if (hash1 < 0 || hash2 <= hash1) return undefined;
  const filePath = key.slice(0, hash1);
  const symbolAndKind = key.slice(hash1 + 1);
  const segments = filePath.split("/");
  if (segments[0] !== "node_modules") return undefined;
  const pkg = segments[1]?.startsWith("@")
    ? (segments.length >= 3 ? `${segments[1]}/${segments[2]}` : undefined)
    : segments[1];
  return pkg ? `${pkg}#${symbolAndKind}` : undefined;
}
/**
 * A type declaration that disappeared under its own name but not as a type. Types are structural, so nothing that
 * mentioned it changed when the candidate's closure has a non-generic declaration the baseline's did not, with the same
 * members and assignable both ways (a rename, or another package's identical type), or when an interface became an
 * alias of the same name that every old value still satisfies. An exported name that is gone is reported as a
 * type removal on its own.
 */
function replacedTypeDeclaration(checker: ts.TypeChecker, key: string, old: ClosureDeclaration, before: ClosureDeclarations, after: ClosureDeclarations): boolean {
  const typeNode = (entry: ClosureDeclaration) => {
    const node = entry.nodes.length === 1 ? entry.nodes[0]! : undefined;
    return node && (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) && !node.typeParameters?.length ? node : undefined;
  };
  const node = typeNode(old);
  if (!node) return false;
  const oldType = checker.getDeclaredTypeOfSymbol(old.symbol);
  if (oldType.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never)) return false;
  const members = (type: ts.Type) => checker.getPropertiesOfType(type).map((property) => String(property.escapedName)).sort().join("\0");
  const sameName = movedDeclarationIdentity(key.replace(/#InterfaceDeclaration$/, "#TypeAliasDeclaration"));
  for (const [candidateKey, candidate] of after) {
    // A declaration both copies have only stands in for the lost one under the same name (a package dropping its own copy of another package's type).
    if (before.has(candidateKey) && candidate.symbol.name !== old.symbol.name || !typeNode(candidate)) continue;
    const newType = checker.getDeclaredTypeOfSymbol(candidate.symbol);
    if (newType.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never)) continue;
    if (!typeWidens(checker, oldType, newType)) continue;
    if (sameName !== undefined && movedDeclarationIdentity(candidateKey) === sameName) return true;
    if (members(oldType) === members(newType) && checker.isTypeAssignableTo(newType, oldType)) return true;
  }
  return false;
}
/**
 * A class no entry point exports as a value, and no declaration mentions through `typeof`, cannot be constructed or
 * extended by a consumer: only its instances reach them. Its constructor may change; its instance type may not widen.
 */
function instanceOnlyClassWidens(checker: ts.TypeChecker, old: ClosureDeclaration, next: ClosureDeclaration, before: ClosureDeclarations, exportedValues: ReadonlySet<ts.Symbol>): boolean {
  if (!(old.symbol.flags & ts.SymbolFlags.Class) || !(next.symbol.flags & ts.SymbolFlags.Class) || exportedValues.has(old.symbol)) return false;
  const mention = new RegExp(`\\btypeof (?:import\\([^)]*\\)\\.)?${old.symbol.name.replace(/\$/g, "\\$")}\\b|\\bextends ${old.symbol.name.replace(/\$/g, "\\$")}\\b`);
  for (const entry of before.values()) if (entry.texts.some((text) => mention.test(text))) return false;
  const generic = [...old.nodes, ...next.nodes].some((node) => ts.isClassDeclaration(node) && !!node.typeParameters?.length);
  if (generic) return false;
  if (checker.isTypeAssignableTo(checker.getDeclaredTypeOfSymbol(next.symbol), checker.getDeclaredTypeOfSymbol(old.symbol))) return true;
  // The two copies of a base class with a protected member are never assignable, so compare the class's own members.
  const oldNode = old.nodes[0], newNode = next.nodes[0];
  return old.nodes.length === 1 && next.nodes.length === 1 && !!oldNode && !!newNode && ts.isClassDeclaration(oldNode) && ts.isClassDeclaration(newNode)
    && heritageText(oldNode) === heritageText(newNode) && keepsEveryMember(checker, oldNode, newNode);
}
const heritageText = (node: ts.ClassDeclaration | ts.InterfaceDeclaration) => (node.heritageClauses ?? []).map((clause) => normalizeDeclText(clause.getText())).join(" ");
/** Every member the old declaration had, constructors aside, is still there with the same text or as a wider signature. */
function keepsEveryMember(checker: ts.TypeChecker, before: ts.ClassDeclaration | ts.InterfaceDeclaration, after: ts.ClassDeclaration | ts.InterfaceDeclaration): boolean {
  const own = (node: ts.ClassDeclaration | ts.InterfaceDeclaration) => {
    const map = new Map<string, ts.Node[]>();
    for (const member of node.members) {
      if (ts.isConstructorDeclaration(member)) continue;
      const key = member.name?.getText() ?? ts.SyntaxKind[member.kind]!;
      map.set(key, [...(map.get(key) ?? []), member]);
    }
    return map;
  };
  const oldMembers = own(before), newMembers = own(after);
  return [...oldMembers].every(([key, nodes]) => {
    const next = newMembers.get(key);
    return next?.length === nodes.length && nodes.every((node, index) =>
      memberTextsEqualIgnoringComments(normalizeDeclText(node.getText()), normalizeDeclText(next[index]!.getText()))
      || memberSignatureWidens(checker, node, next[index]!));
  });
}
/**
 * Whether the published surface only ever hands an interface to its consumers: nothing they call, implement or assign
 * takes one. The rule follows every mention of the interface in the baseline's declaration files out to where it sits.
 * A parameter, a type parameter, a mutable property and any wrapper it does not know make it an input. A mention
 * inside another named type counts as that type does. Functions and classes no entry point exports, and nothing reaches through
 * `typeof`, are engine internals and are skipped. A type no function or constant is seen to return fails closed.
 */
export function createOutputOnlyCheck(checker: ts.TypeChecker, files: readonly ts.SourceFile[], exportedValues: ReadonlySet<ts.Symbol>): (symbol: ts.Symbol) => boolean {
  const answers = new Map<ts.Symbol, boolean>();
  /** Types being followed for the current question: a cycle back to one of them adds no input of its own. */
  let following = new Set<ts.Symbol>();
  let handedOut = false;
  const resolved = (node: ts.Node) => {
    const symbol = checker.getSymbolAtLocation(node);
    return symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  };
  const internal = (name: ts.Identifier | undefined) => {
    const symbol = name && resolved(name);
    if (!symbol || exportedValues.has(symbol)) return false;
    const mention = new RegExp(`\\btypeof (?:import\\([^)]*\\)\\.)?${escapeRegex(symbol.name)}\\b|\\bextends ${escapeRegex(symbol.name)}\\b`);
    return !files.some((file) => file.text.includes(symbol.name) && mention.test(file.text));
  };
  const isOutput = (from: ts.Node): boolean => {
    let node = from;
    let sign = 1;
    for (let parent = node.parent; parent; node = parent, parent = parent.parent) {
      if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent) || ts.isImportClause(parent)) return true;
      if (ts.isQualifiedName(parent) || ts.isImportTypeNode(parent) || ts.isUnionTypeNode(parent) || ts.isIntersectionTypeNode(parent) || ts.isParenthesizedTypeNode(parent)
        || ts.isArrayTypeNode(parent) || ts.isTypeOperatorNode(parent) && parent.operator === ts.SyntaxKind.ReadonlyKeyword || ts.isTypeLiteralNode(parent)) continue;
      if (ts.isTypeReferenceNode(parent)) {
        if (node === parent.typeName || /^(?:Promise|Readonly|ReadonlyArray|ReadonlyMap|ReadonlySet)$/.test(parent.typeName.getText())) continue;
        return false;
      }
      if (ts.isIndexedAccessTypeNode(parent)) return node === parent.objectType;
      if (ts.isParameter(parent)) { sign = -sign; continue; }
      if (ts.isFunctionTypeNode(parent) || ts.isMethodSignature(parent) || ts.isCallSignatureDeclaration(parent) || ts.isMethodDeclaration(parent) || ts.isGetAccessorDeclaration(parent)) continue;
      if (ts.isPropertySignature(parent) || ts.isPropertyDeclaration(parent)) {
        if (!(ts.getModifiers(parent) ?? []).some((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword)) return false;
        continue;
      }
      if (ts.isConstructorDeclaration(parent)) return ts.isClassDeclaration(parent.parent) && internal(parent.parent.name);
      if (ts.isFunctionDeclaration(parent) || ts.isVariableDeclaration(parent)) {
        if (ts.isFunctionDeclaration(parent) && internal(parent.name)) return true;
        handedOut ||= sign > 0;
        return sign > 0;
      }
      if (ts.isHeritageClause(parent)) { continue; }
      if (ts.isExpressionWithTypeArguments(parent)) { if (node !== parent.expression) return false; continue; }
      if (ts.isInterfaceDeclaration(parent) || ts.isClassDeclaration(parent) || ts.isTypeAliasDeclaration(parent)) {
        if (sign < 0) return false;
        const owner = parent.name && resolved(parent.name);
        return !!owner && follow(owner);
      }
      return false;
    }
    return false;
  };
  const follow = (symbol: ts.Symbol): boolean => {
    if (following.has(symbol)) return true;
    following.add(symbol);
    const own = new Set<ts.Node>((symbol.getDeclarations() ?? []).map((node) => (node as ts.NamedDeclaration).name as ts.Node));
    const visit = (node: ts.Node): boolean => {
      if (ts.isIdentifier(node)) return node.text !== symbol.name || own.has(node) || resolved(node) !== symbol || isOutput(node);
      return ts.forEachChild(node, (child) => visit(child) ? undefined : true) !== true;
    };
    return files.every((file) => !file.text.includes(symbol.name) || visit(file));
  };
  return (symbol) => {
    if (!answers.has(symbol)) {
      following = new Set();
      handedOut = false;
      answers.set(symbol, follow(symbol) && handedOut);
    }
    return answers.get(symbol)!;
  };
}
/**
 * An interface that keeps every member and base it had and gains only bases whose members are all optional (an options
 * type picking up shared options): every old value still satisfies it.
 */
function interfaceGainsOptionalBases(checker: ts.TypeChecker, before: ts.Symbol, after: ts.Symbol): boolean {
  const oldNode = before.getDeclarations()?.[0], newNode = after.getDeclarations()?.[0];
  if (before.getDeclarations()?.length !== 1 || after.getDeclarations()?.length !== 1 || !oldNode || !newNode || !ts.isInterfaceDeclaration(oldNode) || !ts.isInterfaceDeclaration(newNode)
    || oldNode.typeParameters?.length || newNode.typeParameters?.length) return false;
  const bases = (node: ts.InterfaceDeclaration) => (node.heritageClauses ?? []).flatMap((clause) => [...clause.types]);
  const oldBases = new Set(bases(oldNode).map((type) => normalizeDeclText(type.getText())));
  const added = bases(newNode).filter((type) => !oldBases.has(normalizeDeclText(type.getText())));
  if (added.length === 0 || bases(newNode).length - added.length !== oldBases.size || !added.every((type) => {
    const members = checker.getPropertiesOfType(checker.getTypeAtLocation(type));
    return members.length > 0 && members.every((member) => member.flags & ts.SymbolFlags.Optional);
  })) return false;
  return widenedTypeLiteralMembers(oldNode.members, newNode.members, checker) >= 0;
}
/** An interface consumers only receive (`createOutputOnlyCheck`) may gain members and base types: every member they read is still there. */
function outputOnlyInterfaceGainsMembers(checker: ts.TypeChecker, old: ClosureDeclaration, next: ClosureDeclaration, outputOnly: (symbol: ts.Symbol) => boolean): boolean {
  const oldNode = old.nodes[0], newNode = next.nodes[0];
  if (old.nodes.length !== 1 || next.nodes.length !== 1 || !oldNode || !newNode || !ts.isInterfaceDeclaration(oldNode) || !ts.isInterfaceDeclaration(newNode)) return false;
  const parameters = (node: ts.InterfaceDeclaration) => (node.typeParameters ?? []).map((p) => normalizeDeclText(p.getText())).join(",");
  const bases = (node: ts.InterfaceDeclaration) => (node.heritageClauses ?? []).flatMap((clause) => clause.types.map((type) => normalizeDeclText(type.getText())));
  return parameters(oldNode) === parameters(newNode) && bases(oldNode).every((base) => bases(newNode).includes(base))
    && keepsEveryMember(checker, oldNode, newNode) && outputOnly(old.symbol);
}
/**
 * Attributes a failed comparison of an exported symbol to the declarations that
 * actually changed in its dependency closure. When every top-level declaration the
 * old symbol reached is still reached (or moved uniquely to another internal `.d.ts`
 * file within the same package), and each one whose text changed is itself a
 * widening (`declarationSelfWidens`), the exported symbol only differs because a
 * named type it mentions was widened. A minor release accepts that widening at the
 * type, so it is not re-reported as a break of every value whose (unchanged)
 * declaration mentions it. Nothing changed at all fails closed: the comparison
 * failed for a reason this attribution cannot see.
 */
export function attributedWidening(checker: ts.TypeChecker, before: ClosureDeclarations, after: ClosureDeclarations, exportedValues?: ReadonlySet<ts.Symbol>, outputOnly?: (symbol: ts.Symbol) => boolean): boolean {
  const unmatchedBeforeCounts = new Map<string, number>();
  for (const key of before.keys()) {
    if (after.has(key)) continue;
    const id = movedDeclarationIdentity(key);
    if (id) unmatchedBeforeCounts.set(id, (unmatchedBeforeCounts.get(id) ?? 0) + 1);
  }
  const unmatchedAfterByIdentity = new Map<string, ClosureDeclaration[]>();
  for (const [key, entry] of after) {
    if (before.has(key)) continue;
    const id = movedDeclarationIdentity(key);
    if (!id) continue;
    const list = unmatchedAfterByIdentity.get(id);
    if (list) list.push(entry);
    else unmatchedAfterByIdentity.set(id, [entry]);
  }
  const stripExportModifier = (texts: readonly string[]) => texts.map((text) => text.replace(/^export\s+/, ""));
  let changed = 0;
  for (const [key, old] of before) {
    let next = after.get(key);
    let moved = false;
    if (!next) {
      const id = movedDeclarationIdentity(key);
      const matches = id && unmatchedBeforeCounts.get(id) === 1 ? unmatchedAfterByIdentity.get(id) : undefined;
      if (!matches || matches.length !== 1) {
        if (!replacedTypeDeclaration(checker, key, old, before, after)) return false;
        changed += 1;
        continue;
      }
      next = matches[0]!;
      moved = true;
    }
    if (old.texts.join("\0") === next.texts.join("\0")) {
      if (moved) changed += 1;
      continue;
    }
    changed += 1;
    if (declarationTextsEqualIgnoringComments(old.texts, next.texts)) continue;
    if (moved && declarationTextsEqualIgnoringComments(stripExportModifier(old.texts), stripExportModifier(next.texts))) continue;
    if (old.symbol === next.symbol) {
      if (!declarationsOnlyAddMembers(old.nodes, next.nodes, checker)) return false;
      continue;
    }
    if (exportedValues && instanceOnlyClassWidens(checker, old, next, before, exportedValues)) continue;
    if (outputOnly && outputOnlyInterfaceGainsMembers(checker, old, next, outputOnly)) continue;
    if (!declarationSelfWidens(checker, old.symbol, next.symbol)) return false;
  }
  return changed > 0;
}
const commentFreePrinter = ts.createPrinter({ removeComments: true });
/**
 * Whether two declaration text lists differ only in block comments (the JSDoc on
 * a declaration's members). The texts are parsed and reprinted without comments,
 * so comment edits vanish while every token, including string and template
 * literal contents, still has to match. Such a change cannot affect any consumer,
 * and is common on generic declarations that `declarationSelfWidens` otherwise
 * fails closed on. Closure texts are whitespace-collapsed onto one line, where a
 * `//` comment would swallow the tokens after it, so any text the scanner sees a
 * line comment in fails closed.
 */
export function declarationTextsEqualIgnoringComments(before: readonly string[], after: readonly string[]): boolean {
  if (before.length !== after.length) return false;
  const hasLineComment = (text: string) => {
    const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, text);
    for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) if (token === ts.SyntaxKind.SingleLineCommentTrivia) return true;
    return false;
  };
  // A text that does not parse cleanly fails closed: error recovery (an unterminated comment, a stray token) can drop
  // tokens from the reprint, so two different texts could otherwise print the same. A variable's closure text is
  // its declarator alone (`name: Type`), which only parses inside a `declare const`.
  const reprint = (text: string): string | undefined => {
    const file = ts.createSourceFile("declaration.d.ts", text, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
    const parseDiagnostics = (file as ts.SourceFile & { readonly parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics;
    if (!parseDiagnostics || parseDiagnostics.length > 0) return undefined;
    return commentFreePrinter.printFile(file);
  };
  const strip = (text: string): string | undefined => reprint(text) ?? reprint(`declare const ${text};`);
  return before.every((text, index) => {
    const next = after[index]!;
    if (hasLineComment(text) || hasLineComment(next)) return false;
    const oldText = strip(text), newText = strip(next);
    return oldText !== undefined && oldText === newText;
  });
}
/** A retarget is conservatively treated as a break: matching declarations do
 * not establish the actual exports of the newly targeted runtime file. */
export function compareEntryConditions(name: string, before: ExportEntry, after: ExportEntry | undefined, release: ReleaseKind, version: string): Change[] {
  const changes: Change[] = [];
  const add = (kind: ReleaseChange["kind"], field: string, beforeTarget?: string, afterTarget?: string) => {
    const change = { kind, ...(beforeTarget !== undefined ? { before: beforeTarget } : {}), ...(afterTarget !== undefined ? { after: afterTarget } : {}) };
    changes.push({ package: name, subpath: before.subpath, name: field, ...change, classification: classifyReleaseChange(change, release, version) });
  };
  if (!after) { add("subpath-removal", before.subpath); return changes; }
  for (const [condition, target] of Object.entries(before.conditions)) {
    if (!Object.hasOwn(after.conditions, condition)) add("condition-removal", condition, target);
    else if (after.conditions[condition] !== target) add("condition-target-change", condition, target, after.conditions[condition]);
  }
  // Conditions are ordered: moving or inserting a branch before a retained
  // branch can select a different target even when every target string matches.
  const oldOrder = before.conditionOrder ?? Object.keys(before.conditions), newOrder = after.conditionOrder ?? Object.keys(after.conditions);
  const oldKeys = new Set(oldOrder), newKeys = new Set(newOrder);
  const oldRetained = oldOrder.filter((key) => newKeys.has(key));
  const newRetained = newOrder.filter((key) => oldKeys.has(key));
  const lastRetained = newOrder.reduce((last, key, index) => oldKeys.has(key) ? index : last, -1);
  const insertedEarlier = newOrder.some((key, index) => index < lastRetained && !oldKeys.has(key));
  if (insertedEarlier || oldRetained.some((key, index) => key !== newRetained[index])) {
    add("condition-order-change", "<condition-order>", JSON.stringify(oldOrder), JSON.stringify(newOrder));
  }
  return changes;
}

/** Select only a declaration whose condition is safely associated with this
 * runtime branch. Nested type conditions must match the same branch; ambiguous
 * or later-priority type branches are not silently applied to another one. */
function declarationForCondition(entry: ExportEntry, condition: string, target: string): string | undefined {
  const entries = Object.entries(entry.conditions);
  const runtimeIndex = entries.findIndex(([key]) => key === condition);
  const parts = condition.split("/");
  const explicit = entries.flatMap(([key, value], index) => {
    const components = key.split("/"), typeIndex = components.indexOf("types");
    return typeIndex < 0 ? [] : [{ value: value.slice(2), index, prefix: components.slice(0, typeIndex), suffix: components.slice(typeIndex + 1) }];
  });
  const inferred = declarationTarget(target).slice(2);
  const matches = explicit.filter((item) => item.suffix.length === 0
    && item.prefix.every((part, index) => parts[index] === part)
    && (item.index < runtimeIndex || item.value === inferred));
  if (matches.length) {
    const longest = Math.max(...matches.map((item) => item.prefix.length));
    const choices = [...new Set(matches.filter((item) => item.prefix.length === longest).map((item) => item.value))];
    return choices.length === 1 ? choices[0] : undefined;
  }
  if (explicit.length) return undefined;
  if (entry.declarations.includes(inferred)) return inferred;
  return entry.declarations.length === 1 ? entry.declarations[0] : undefined;
}

/** Compare packed condition targets, declarations and statically known runtime
 * export names. Unknown runtime bodies or export mechanisms always fail closed. */
export function diffPackedSurfaces(baseline: Map<string, PackedPackage>, candidate: Map<string, PackedPackage>, version: string, release: ReleaseKind): {
  pass: boolean;
  changes: Change[];
  diagnostics: string[];
  /** Compiler errors with an equivalent on the published baseline, or in third-party declarations: reported, not blocking. */
  inheritedDiagnostics: string[];
  inheritedRuntimeDiagnostics: string[];
  packagesCompared: number;
  runtimeExportsVerified: boolean;
  runtimeDiagnostics: string[];
  runtimeExports: RuntimeCondition[];
} {
  mkdirSync(resolve("tests/reports"), { recursive: true });
  const temp = mkdtempSync(resolve("tests/reports/aura3d-api-diff-"));
  try {
    const oldDirs = new Map<string, string>(), newDirs = new Map<string, string>(), sharedKeys = new Set<string>();
    for (const [name, pkg] of baseline) oldDirs.set(name, unpackDeclarations(pkg, join(temp, "before"), temp, sharedKeys));
    for (const [name, pkg] of candidate) newDirs.set(name, unpackDeclarations(pkg, join(temp, "after"), temp, sharedKeys));
    mkdirSync(dirname(join(temp, SHARED_UNIQUE_SYMBOLS_FILE)), { recursive: true });
    writeFileSync(join(temp, SHARED_UNIQUE_SYMBOLS_FILE), `${[...sharedKeys].sort().map((key) => `export declare const ${key}: unique symbol;`).join("\n")}\nexport {};\n`);
    const oldEntriesByPackage = new Map([...baseline].map(([name, pkg]) => [name, expandExports(pkg)]));
    const newEntriesByPackage = new Map([...candidate].map(([name, pkg]) => [name, expandExports(pkg)]));
    const runtimeEntries = (entries: ExportEntry[]) => new Set(entries.flatMap((entry) =>
      entry.asset ? [] : Object.entries(entry.conditions).filter(([key]) => !key.split("/").includes("types")).map(([, path]) => path.slice(2))));
    const oldAnalyzers = new Map([...baseline].map(([name, pkg]) => [name, createRuntimeExportAnalyzer(pkg, runtimeEntries(oldEntriesByPackage.get(name)!))]));
    const newAnalyzers = new Map([...candidate].map(([name, pkg]) => [name, createRuntimeExportAnalyzer(pkg, runtimeEntries(newEntriesByPackage.get(name)!))]));
    const pairs: { name: string; entry: ExportEntry; before: string; after: string }[] = [];
    const runtimeWork: { report: RuntimeCondition; beforeDecl?: string; afterDecl?: string }[] = [];
    const changes: Change[] = [];
    for (const [name, oldPkg] of baseline) {
      const newPkg = candidate.get(name);
      if (!newPkg) {
        const kind = "package-removal" as const;
        changes.push({ package: name, subpath: ".", name, kind, classification: classifyReleaseChange({ kind }, release, version) });
      }
      const binNames = (pkg: PackedPackage | undefined): string[] => {
        if (!pkg?.manifest.bin) return [];
        return typeof pkg.manifest.bin === "string" ? [pkg.manifest.name.split("/").at(-1)!] : Object.keys(pkg.manifest.bin);
      };
      const candidateBins = new Set(binNames(newPkg));
      for (const bin of binNames(oldPkg)) if (!candidateBins.has(bin)) {
        const kind = "bin-removal" as const;
        changes.push({ package: name, subpath: ".", name: bin, kind, classification: classifyReleaseChange({ kind }, release, version) });
      }
      const oldEntries = oldEntriesByPackage.get(name)!;
      const newEntries = newEntriesByPackage.get(name) ?? [];
      const byPath = new Map(newEntries.map((entry) => [entry.subpath, entry]));
      for (const entry of oldEntries) {
        const replacement = byPath.get(entry.subpath);
        changes.push(...compareEntryConditions(name, entry, replacement, release, version));
        if (!replacement || entry.asset || replacement.asset) continue;
        // Each declared condition must be represented; pair every old declaration
        // with its matching condition where possible and otherwise the default one.
        for (const decl of entry.declarations) {
          const key = Object.keys(entry.conditions).find((k) => entry.conditions[k]?.slice(2) === decl);
          const mapped = key ? replacement.conditions[key]?.slice(2) : undefined;
          const newDecl = mapped && replacement.declarations.includes(mapped) ? mapped : replacement.declarations[0];
          if (!newDecl) throw new Error(`No candidate declaration for ${name}:${entry.subpath}`);
          pairs.push({ name, entry, before: join(oldDirs.get(name)!, decl), after: join(newDirs.get(name)!, newDecl) });
        }
      }
    }
    for (const name of [...new Set([...baseline.keys(), ...candidate.keys()])].sort()) {
      const oldEntries = new Map((oldEntriesByPackage.get(name) ?? []).map((entry) => [entry.subpath, entry]));
      const newEntries = new Map((newEntriesByPackage.get(name) ?? []).map((entry) => [entry.subpath, entry]));
      for (const subpath of [...new Set([...oldEntries.keys(), ...newEntries.keys()])].sort()) {
        const oldEntry = oldEntries.get(subpath), newEntry = newEntries.get(subpath);
        const conditions = [...new Set([...Object.keys(oldEntry?.conditions ?? {}), ...Object.keys(newEntry?.conditions ?? {})])].sort();
        for (const condition of conditions) {
          if (condition.split("/").includes("types")) continue;
          const oldTarget = oldEntry?.conditions[condition], newTarget = newEntry?.conditions[condition];
          if (!(oldTarget && !oldEntry?.asset) && !(newTarget && !newEntry?.asset)) continue;
          const before = oldTarget ? oldAnalyzers.get(name)!.analyze(oldTarget, condition) : undefined;
          const after = newTarget ? newAnalyzers.get(name)!.analyze(newTarget, condition) : undefined;
          const beforeDecl = oldTarget && oldEntry && !oldEntry.asset ? declarationForCondition(oldEntry, condition, oldTarget) : undefined;
          const afterDecl = newTarget && newEntry && !newEntry.asset ? declarationForCondition(newEntry, condition, newTarget) : undefined;
          runtimeWork.push({
            report: { package: name, subpath, condition, ...(before ? { before } : {}), ...(after ? { after } : {}) },
            ...(beforeDecl ? { beforeDecl: join(oldDirs.get(name)!, beforeDecl) } : {}),
            ...(afterDecl ? { afterDecl: join(newDirs.get(name)!, afterDecl) } : {})
          });
        }
      }
    }
    const paths = [...new Set([
      ...pairs.flatMap((pair) => [pair.before, pair.after]),
      ...runtimeWork.flatMap((item) => [item.beforeDecl, item.afterDecl].filter((path): path is string => !!path))
    ])];
    const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext, noEmit: true, skipLibCheck: false, strict: true, types: [], noErrorTruncation: true };
    const host = ts.createCompilerHost(options);
    const packedManifests = new Map<string, string>();
    for (const dir of oldDirs.values()) packedManifests.set(join(dir, "package.json"), "before");
    for (const dir of newDirs.values()) packedManifests.set(join(dir, "package.json"), "after");
    const readHostFile = host.readFile.bind(host);
    host.readFile = (path) => {
      const contents = readHostFile(path), side = packedManifests.get(resolve(path));
      if (!contents || !side) return contents;
      // Prevent TypeScript's same-name/version package redirect from merging
      // physically different before/after archives. Only the compiler's
      // in-memory identity is tagged; the packed manifest stays untouched.
      const manifest = JSON.parse(contents) as { version?: string };
      if (typeof manifest.version !== "string") return contents;
      manifest.version += `${manifest.version.includes("+") ? "." : "+"}aura3d-diff.${side}`;
      return JSON.stringify(manifest);
    };
    const program = ts.createProgram(paths, options, host);
    const checker = program.getTypeChecker();
    // Compiler errors. The published baseline's own declaration errors (and errors in
    // third-party declarations) cannot be repaired by this release, so only errors
    // that appear on the candidate side with no equivalent on the baseline side block.
    // Positions are dropped from the equivalence key because the files differ.
    const sideOf = (path: string): "before" | "after" | undefined => { const first = path.split(sep)[0]; return first === "before" || first === "after" ? first : undefined; };
    const compilerErrors = ts.getPreEmitDiagnostics(program).filter((d) => d.category === ts.DiagnosticCategory.Error).map((d) => {
      const file = d.file ? relative(temp, d.file.fileName) : "", message = ts.flattenDiagnosticMessageText(d.messageText, " ");
      const normalize = (text: string) => text.replaceAll(`${temp}${sep}`, "").replace(/(^|[\\/"'])(?:before|after)([\\/]node_modules[\\/])/g, "$1<side>$2");
      // The baseline and candidate copies share one compiler program, so a `declare global`
      // block that both define can collide across sides (TS2717 and similar, with the
      // earlier declaration in `relatedInformation`). That is produced by the comparison
      // harness, not by either archive on its own: classify it as cross-side.
      const crossSide = (d.relatedInformation ?? []).some((related) => related.file && sideOf(relative(temp, related.file.fileName)) !== undefined && sideOf(relative(temp, related.file.fileName)) !== sideOf(file));
      return { side: crossSide ? undefined : sideOf(file), key: normalize(`${file}|TS${d.code}|${message}`), text: `${crossSide ? "[cross-side] " : ""}${file}:${d.start ?? 0} TS${d.code} ${message}` };
    });
    const baselineErrorKeys = new Set(compilerErrors.filter((error) => error.side === "before").map((error) => error.key));
    const introducedErrors = compilerErrors.filter((error) => error.side === "after" && !baselineErrorKeys.has(error.key));
    const diagnostics: string[] = introducedErrors.map((error) => error.text);
    const inheritedDiagnostics = compilerErrors.filter((error) => !introducedErrors.includes(error)).map((error) => error.text);
    const valueOf = declarationValues(checker);
    const symbolCache = new Map<string, Map<string, SymbolInfo>>();
    const symbolsFor = (path: string, name: string, subpath: string): Map<string, SymbolInfo> => {
      const cached = symbolCache.get(path);
      if (cached) return cached;
      const file = program.getSourceFile(path);
      if (!file) throw new Error(`Cannot load declarations for ${name}:${subpath}`);
      const result = symbols(checker, file, valueOf);
      for (const symbol of result.values()) {
        if (!symbol.valueVerified) diagnostics.push(`${relative(temp, path)}: cannot verify whether declaration ${JSON.stringify(symbol.name)} is a runtime value`);
      }
      symbolCache.set(path, result);
      return result;
    };
    const closureBudget = createDeclarationClosureBudget(pairs.length);
    const closureCache = { before: createDeclarationClosureCache(temp), after: createDeclarationClosureCache(temp) };
    const attributionCache = { before: new Map<ts.Symbol, ClosureDeclarations>(), after: new Map<ts.Symbol, ClosureDeclarations>() };
    const attributionNodes = { before: createAttributionNodeCache(), after: createAttributionNodeCache() };
    // Byte-identical declaration files on every package cannot hold a declaration change; the cross-program symbol
    // comparison is nominal for classes with private members and can report a false change for large namespace re-exports.
    const declarationsIdentical = allDeclarationsIdentical(oldDirs, newDirs);
    let exportedValues: ReadonlySet<ts.Symbol> | undefined;
    let outputOnly: ((symbol: ts.Symbol) => boolean) | undefined;
    for (const pair of declarationsIdentical ? [] : pairs) {
      const before = symbolsFor(pair.before, pair.name, pair.entry.subpath), after = symbolsFor(pair.after, pair.name, pair.entry.subpath);
      const ambientBefore = program.getSourceFile(pair.before), ambientAfter = program.getSourceFile(pair.after);
      if (ambientBefore && ambientAfter && (!ts.isExternalModule(ambientBefore) || !ts.isExternalModule(ambientAfter))) {
        // Ambient declaration files: any textual change (or a module/script flip)
        // is a declaration change because no named exports exist to compare.
        const normalize = (file: ts.SourceFile) => `${ts.isExternalModule(file) ? "module" : "script"}:${file.text.replace(/\s+/g, " ").trim()}`;
        const beforeText = normalize(ambientBefore), afterText = normalize(ambientAfter);
        if (beforeText !== afterText) {
          const change = { kind: "declaration-change" as const, before: beforeText, after: afterText };
          changes.push({ package: pair.name, subpath: pair.entry.subpath, name: "<ambient declarations>", ...change, classification: classifyReleaseChange(change, release, version) });
        }
        continue;
      }
      for (const symbol of before.values()) {
        const next = after.get(symbol.name);
        const report = (kind: ReleaseChange["kind"], beforeText?: string, afterText?: string, widening?: boolean) => changes.push({ package: pair.name, subpath: pair.entry.subpath, name: symbol.name, kind, before: beforeText, after: afterText, ...(widening ? { widening } : {}), classification: classifyReleaseChange({ kind, before: beforeText, after: afterText, removalVersion: symbol.removalVersion, ...(widening ? { widening } : {}) }, release, version) });
        if (symbol.value && !next?.value) report("value-removal");
        if (symbol.type && !next?.type) report("type-removal");
        if (!next) continue;
        let compatible = true;
        // One-way compatibility for a minor release (see ReleaseChange.widening).
        // Values keep the caller direction already required here: the new value
        // must be usable wherever the old one was. A class's instance type is
        // produced by its constructor, so it must not widen either. Interfaces and
        // type aliases may widen, but that is only decided declaration by
        // declaration through `attributedWidening` below, because a direct
        // old-to-new check would also accept a member removed from a type they
        // reference.
        let widening = true;
        if (symbol.value && next.value) compatible &&= checker.isTypeAssignableTo(checker.getTypeOfSymbolAtLocation(next.symbol, next.location), checker.getTypeOfSymbolAtLocation(symbol.symbol, symbol.location));
        widening &&= compatible;
        if (symbol.type && next.type) {
          const oldType = checker.getDeclaredTypeOfSymbol(symbol.symbol), newType = checker.getDeclaredTypeOfSymbol(next.symbol);
          const newToOld = checker.isTypeAssignableTo(newType, oldType);
          compatible &&= checker.isTypeAssignableTo(oldType, newType) && newToOld;
          const isClass = !!(symbol.symbol.flags & ts.SymbolFlags.Class) && !!(next.symbol.flags & ts.SymbolFlags.Class);
          widening &&= isClass && newToOld;
        }
        const label = `${pair.name}${pair.entry.subpath === "." ? "" : pair.entry.subpath.slice(1)}#${symbol.name}`;
        if (!compatible && symbol.signature === next.signature) {
          if (declarationClosure(checker, symbol.symbol, closureBudget, label, closureCache.before, "before") === declarationClosure(checker, next.symbol, closureBudget, label, closureCache.after, "after")) compatible = true;
        }
        if (!compatible && !widening && release === "minor") {
          const closures = (root: ts.Symbol, side: "before" | "after") => {
            let cached = attributionCache[side].get(root);
            if (!cached) attributionCache[side].set(root, cached = closureDeclarations(checker, root, temp, closureBudget, label, attributionNodes[side], side));
            return cached;
          };
          exportedValues ??= new Set(pairs.flatMap((entry) => [...symbolsFor(entry.before, entry.name, entry.entry.subpath).values()].filter((item) => item.value).map((item) => item.symbol)));
          outputOnly ??= createOutputOnlyCheck(checker, program.getSourceFiles().filter((file) => file.fileName.startsWith(join(temp, "before"))), exportedValues);
          widening = attributedWidening(checker, closures(symbol.symbol, "before"), closures(next.symbol, "after"), exportedValues, outputOnly);
        }
        if (!compatible || diagnostics.length > 0) report("declaration-change", symbol.signature, next.signature, !compatible && widening);
      }
    }
    const runtimeDiagnostics: string[] = [], inheritedRuntimeDiagnostics: string[] = [];
    for (const { report, beforeDecl, afterDecl } of runtimeWork) {
      const scope = `${report.package}:${report.subpath} [${report.condition}]`;
      for (const [side, surface, declaration] of [
        ["baseline", report.before, beforeDecl],
        ["candidate", report.after, afterDecl]
      ] as const) {
        if (!surface) continue;
        for (const issue of surface.issues) runtimeDiagnostics.push(`${side} ${scope}: ${issue}`);
        if (!declaration) {
          runtimeDiagnostics.push(`${side} ${scope}: cannot safely associate a declaration with this runtime condition`);
          continue;
        }
        if (!surface.verified) continue;
        const declared = symbolsFor(declaration, report.package, report.subpath);
        for (const symbol of declared.values()) {
          if (!symbol.valueVerified) {
            runtimeDiagnostics.push(`${side} ${scope}: declaration value ${JSON.stringify(symbol.name)} is unverified`);
          } else if (symbol.value && symbol.name === "export=") {
            runtimeDiagnostics.push(`${side} ${scope}: export= declaration cannot be safely reconciled with runtime names`);
          } else if (symbol.value && !surface.names.includes(symbol.name)) {
            // A published baseline whose declarations over-promise its runtime cannot be
            // repaired by this release; the same defect on the candidate still blocks.
            (side === "baseline" ? inheritedRuntimeDiagnostics : runtimeDiagnostics).push(`${side} ${scope}: declared value ${JSON.stringify(symbol.name)} is missing from ${surface.target}`);
          }
        }
      }
      if (!report.before?.verified || !report.after?.verified) continue;
      const afterNames = new Set(report.after.names);
      const beforeSymbols = beforeDecl ? symbolsFor(beforeDecl, report.package, report.subpath) : undefined;
      for (const name of report.before.names) {
        if (afterNames.has(name)) continue;
        const kind = "runtime-export-removal" as const;
        const removalVersion = beforeSymbols?.get(name)?.removalVersion;
        changes.push({
          package: report.package, subpath: report.subpath, condition: report.condition, name, kind,
          before: report.before.target, after: report.after.target,
          classification: classifyReleaseChange({ kind, removalVersion }, release, version)
        });
      }
    }
    const runtimeExports = runtimeWork.map((item) => item.report);
    const runtimeExportsVerified = runtimeExports.every((item) => (!item.before || item.before.verified) && (!item.after || item.after.verified));
    const declarationDiagnostics = [...new Set(diagnostics)], runtimeProblems = [...new Set(runtimeDiagnostics)];
    const pass = declarationDiagnostics.length === 0 && runtimeProblems.length === 0 && runtimeExportsVerified
      && changes.every((change) => change.classification.compatible);
    return { pass, changes, diagnostics: declarationDiagnostics, inheritedDiagnostics, inheritedRuntimeDiagnostics: [...new Set(inheritedRuntimeDiagnostics)], packagesCompared: baseline.size, runtimeExportsVerified, runtimeDiagnostics: runtimeProblems, runtimeExports };
  } finally { rmSync(temp, { recursive: true, force: true }); }
}
function option(name: string): string | undefined { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1]; }
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const baselinePath = option("--baseline-manifest"), planPath = option("--candidate-plan") ?? process.env.A3D_RELEASE_PLAN, kind = option("--release-kind"), out = option("--out");
  if (!baselinePath || !planPath || !out || !["patch", "minor", "major"].includes(kind ?? "")) throw new Error("Usage: public-surface-diff --baseline-manifest <file> --candidate-plan <plan> --release-kind patch|minor|major --out <file>");
  const plan = loadValidatedReleasePlan(process.cwd(), planPath);
  if (!plan) throw new Error("Validated candidate plan required");
  const baseline = verifyBaseline(baselinePath, plan);
  validateReleaseKind(baseline.manifest.version, plan.version, kind as ReleaseKind);
  const result = diffPackedSurfaces(baseline.packages, candidates(plan), plan.version, kind as ReleaseKind);
  const pass = result.pass;
  const report = { schema: "aura3d.public-surface-diff/2", generatedAt: new Date().toISOString(), baselineVersion: baseline.manifest.version, baselineManifestSha256: sha256(readFileSync(baselinePath)), candidate: plan.reference, candidateVersion: plan.version, releaseKind: kind, ...result };
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
  if (!pass) process.exitCode = 1;
  console.log(`packed API diff: ${pass ? "PASS" : "FAIL"}; ${result.changes.filter((change) => change.classification.breaking).length} breaking changes; ${result.diagnostics.length} declaration diagnostics; ${result.runtimeDiagnostics.length} runtime diagnostics; runtime exports ${result.runtimeExportsVerified ? "verified" : "unverified"}`);
}
