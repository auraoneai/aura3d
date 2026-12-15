import ts from "typescript";
import { describe, expect, it } from "vitest";
import { failureLines, reactPeerMajors } from "../../../tools/public-api-contract/index.js";
import { closureDeclarations, createAttributionNodeCache, createDeclarationClosureBudget, createDeclarationClosureCache, declarationClosure } from "../../../tools/public-surface-diff/index.js";
import { createRuntimeExportAnalyzer } from "../../../tools/public-surface-diff/runtime-exports.js";
import type { PackedPackage } from "../../../tools/public-surface-diff/prepare-baseline.js";

/** An in-memory declaration file: `T0 -> T1 -> ... -> T{n-1}`, one symbol per link. */
function chain(length: number): { checker: ts.TypeChecker; root: ts.Symbol } {
  const name = "/virtual/chain.d.ts";
  const lines = Array.from({ length }, (_, index) => index === length - 1 ? `export type T${index} = string;` : `export type T${index} = T${index + 1};`);
  const text = lines.join("\n");
  const options: ts.CompilerOptions = { noLib: true, noEmit: true, target: ts.ScriptTarget.ES2022 };
  const host = ts.createCompilerHost(options);
  const readFile = host.readFile.bind(host), fileExists = host.fileExists.bind(host), getSourceFile = host.getSourceFile.bind(host);
  host.fileExists = (path) => path === name || fileExists(path);
  host.readFile = (path) => path === name ? text : readFile(path);
  host.getSourceFile = (path, languageVersion, onError, shouldCreate) =>
    path === name ? ts.createSourceFile(path, text, languageVersion, true) : getSourceFile(path, languageVersion, onError, shouldCreate);
  const program = ts.createProgram([name], options, host);
  const checker = program.getTypeChecker();
  const file = program.getSourceFile(name)!;
  const root = checker.getExportsOfModule(checker.getSymbolAtLocation(file)!).find((symbol) => symbol.name === "T0")!;
  return { checker, root };
}

describe("declaration closure bounds", () => {
  it("walks a closure past the former 20,000-symbol cap with the default budget", () => {
    const { checker, root } = chain(25_000);
    const budget = createDeclarationClosureBudget(121);
    expect(declarationClosure(checker, root, budget, "pkg#T0")).toMatch(/^[0-9a-f]{64}$/);
    expect(budget.spent).toBeGreaterThanOrEqual(25_000);
    expect(budget.spent).toBeLessThan(budget.global);
  });

  it("fails hard when one closure exceeds the per-entrypoint cap, naming the symbol", () => {
    const { checker, root } = chain(60);
    const budget = createDeclarationClosureBudget(1, { perEntrypoint: 50 });
    expect(() => declarationClosure(checker, root, budget, "@aura3d/x/sub#T0")).toThrow(/exceeds limit: @aura3d\/x\/sub#T0 reaches more than 50 symbols/);
  });

  it("scales the global cap with the entrypoint count and fails hard above it", () => {
    expect(createDeclarationClosureBudget(121).global).toBe(121 * createDeclarationClosureBudget(1).global);
    const { checker, root } = chain(40);
    const budget = createDeclarationClosureBudget(1, { perEntrypoint: 1_000, globalPerEntrypoint: 60 });
    const cache = createDeclarationClosureCache();
    expect(() => declarationClosure(checker, root, budget, "a#T0", cache)).not.toThrow();
    // The same root again is served from the cache and does not spend the budget twice.
    const spent = budget.spent;
    declarationClosure(checker, root, budget, "b#T0", cache);
    expect(budget.spent).toBe(spent);
    const other = chain(40);
    expect(() => declarationClosure(other.checker, other.root, budget, "c#T0")).toThrow(/exceed the global limit of 60 symbols at c#T0/);
  });

  it("charges shared syntax once while hashing every export and enforcing each reach limit", () => {
    const { checker, roots } = fan(20, 50);
    const cache = createDeclarationClosureCache();
    const budget = createDeclarationClosureBudget(1, { perEntrypoint: 100, globalPerEntrypoint: 150 });
    const values = roots.map((root) => declarationClosure(checker, root, budget, root.name, cache));
    expect(new Set(values).size).toBe(roots.length);
    expect(budget.spent).toBe(cache.nodes.size);
    const fresh = createDeclarationClosureBudget(1);
    expect(values).toEqual(roots.map((root) => declarationClosure(checker, root, fresh)));

    // A previously traversed dependency graph still counts towards an individual root's reach.
    const warmed = createDeclarationClosureCache();
    declarationClosure(checker, roots[0]!, fresh, "warm", warmed);
    const narrow = createDeclarationClosureBudget(1, { perEntrypoint: 30 });
    expect(() => declarationClosure(checker, roots[1]!, narrow, "pkg#R1", warmed)).toThrow(/pkg#R1 reaches more than 30 symbols/);
  });

  it("digests equal closures equally and different closures differently", () => {
    const a = chain(30), b = chain(30), c = chain(31);
    const budget = createDeclarationClosureBudget(3);
    expect(declarationClosure(a.checker, a.root, budget)).toBe(declarationClosure(b.checker, b.root, budget));
    expect(declarationClosure(a.checker, a.root, budget)).not.toBe(declarationClosure(c.checker, c.root, budget));
  });

  it("ignores an extracted module's comparison side while retaining its resolved path and text", () => {
    const location = "/virtual/api-diff";
    const declaration = "export declare const control: { enabled: boolean };";
    const modules = new Map([
      [`${location}/before/node_modules/example/ops.d.ts`, declaration],
      [`${location}/after/node_modules/example/ops.d.ts`, declaration],
      [`${location}/after/node_modules/example/other.d.ts`, declaration]
    ]);
    const options: ts.CompilerOptions = { noLib: true, noEmit: true };
    const host = ts.createCompilerHost(options);
    host.getSourceFile = (path, target) => {
      const contents = modules.get(path);
      return contents === undefined ? undefined : ts.createSourceFile(path, contents, target, true);
    };
    const program = ts.createProgram([...modules.keys()], options, host);
    const checker = program.getTypeChecker();
    const budget = createDeclarationClosureBudget(modules.size);
    const cache = createDeclarationClosureCache(location);
    const [before, after, other] = [...modules.keys()].map(path => declarationClosure(
      checker, checker.getSymbolAtLocation(program.getSourceFile(path)!)!, budget, path, cache
    ));
    expect(before).toBe(after);
    expect(before).not.toBe(other);

    // Replace the candidate module at its original path in a new program.
    const candidatePath = `${location}/after/node_modules/example/ops.d.ts`;
    modules.set(candidatePath, declaration.replace("boolean", "number"));
    const changed = ts.createProgram([candidatePath], options, host);
    const changedChecker = changed.getTypeChecker();
    const changedSymbol = changedChecker.getSymbolAtLocation(changed.getSourceFile(candidatePath)!)!;
    expect(declarationClosure(changedChecker, changedSymbol, budget, candidatePath, cache)).not.toBe(before);
  });
});

/** Many exported roots that all reach one shared chain, in a file under `<temp>/after/` as the attributed closure expects. */
function fan(roots: number, shared: number): { checker: ts.TypeChecker; roots: ts.Symbol[] } {
  const name = "/virtual/after/fan.d.ts";
  const lines = [
    ...Array.from({ length: roots }, (_, index) => `export type R${index} = S0 | { readonly tag${index}: string };`),
    ...Array.from({ length: shared }, (_, index) => index === shared - 1 ? `export type S${index} = string;` : `export type S${index} = S${index + 1};`)
  ];
  const text = lines.join("\n");
  const options: ts.CompilerOptions = { noLib: true, noEmit: true, target: ts.ScriptTarget.ES2022 };
  const host = ts.createCompilerHost(options);
  const readFile = host.readFile.bind(host), fileExists = host.fileExists.bind(host), getSourceFile = host.getSourceFile.bind(host);
  host.fileExists = (path) => path === name || fileExists(path);
  host.readFile = (path) => path === name ? text : readFile(path);
  host.getSourceFile = (path, languageVersion, onError, shouldCreate) =>
    path === name ? ts.createSourceFile(path, text, languageVersion, true) : getSourceFile(path, languageVersion, onError, shouldCreate);
  const program = ts.createProgram([name], options, host);
  const checker = program.getTypeChecker();
  const exports = checker.getExportsOfModule(checker.getSymbolAtLocation(program.getSourceFile(name)!)!);
  return { checker, roots: exports.filter((symbol) => /^R\d+$/.test(symbol.name)) };
}

describe("attributed declaration closures", () => {
  it("counts syntax nodes once across transient symbols and preserves separate declarations", () => {
    const { checker, roots } = fan(3, 1);
    const [root, alias, other] = roots as [ts.Symbol, ts.Symbol, ts.Symbol];
    const nodes = createAttributionNodeCache();
    const shared = { key: "merged", text: "interface Item {}", node: root.getDeclarations()![0]! };
    nodes.set(root, { dependencies: [alias, other], declarations: [shared] });
    nodes.set(alias, { dependencies: [], declarations: [{ ...shared }] });
    nodes.set(other, { dependencies: [], declarations: [{ ...shared, node: other.getDeclarations()![0]! }] });
    const closure = closureDeclarations(checker, root, "/virtual", createDeclarationClosureBudget(1), "fixture", nodes);
    expect(closure.get("merged")?.texts).toEqual([shared.text, shared.text]);
  });

  it("walks a shared type graph once however many changed exports reach it", () => {
    const { checker, roots } = fan(300, 500);
    expect(roots).toHaveLength(300);
    const budget = createDeclarationClosureBudget(1, { perEntrypoint: 10_000, globalPerEntrypoint: 2_000 });
    const nodes = createAttributionNodeCache();
    const sizes = roots.map((root) => closureDeclarations(checker, root, "/virtual", budget, "pkg#R", nodes).size);
    // 300 roots x about 500 shared symbols is 150,000 graph steps, far above the 2,000 limit; only unique symbols spend it:
    // each root, its own `tag` member and type literal, and the 500 shared links.
    expect(budget.spent).toBeLessThanOrEqual(300 * 3 + 500 + 5);
    expect(budget.spent).toBeLessThan(2_000);
    expect(new Set(sizes).size).toBe(1);
    expect(sizes[0]).toBeGreaterThan(500);
  });

  it("returns the same declarations with a shared cache as with a fresh one", () => {
    const { checker, roots } = fan(5, 20);
    const budget = createDeclarationClosureBudget(1);
    const shared = createAttributionNodeCache();
    for (const root of roots) {
      closureDeclarations(checker, root, "/virtual", budget, "warm", shared);
      const withShared = closureDeclarations(checker, root, "/virtual", budget, "pkg#R", shared);
      const fresh = closureDeclarations(checker, root, "/virtual", budget, "pkg#R");
      expect([...withShared].map(([key, value]) => [key, value.texts])).toEqual([...fresh].map(([key, value]) => [key, value.texts]));
    }
  });

  it("still fails hard when one closure exceeds the per-entrypoint cap", () => {
    const { checker, roots } = fan(1, 80);
    const budget = createDeclarationClosureBudget(1, { perEntrypoint: 50 });
    expect(() => closureDeclarations(checker, roots[0]!, "/virtual", budget, "@aura3d/x#R0")).toThrow(/exceeds limit: @aura3d\/x#R0 reaches more than 50 symbols/);
  });

  it("fails hard above the global limit when the symbols walked are genuinely many", () => {
    const { checker, roots } = fan(1, 80);
    const budget = createDeclarationClosureBudget(1, { perEntrypoint: 1_000, globalPerEntrypoint: 30 });
    expect(() => closureDeclarations(checker, roots[0]!, "/virtual", budget, "c#R0")).toThrow(/exceed the global limit of 30 symbols at c#R0/);
  });

  it("isolates before and after sides when a merged global symbol spans both trees", () => {
    const location = "/virtual/side-isolation";
    const beforePath = `${location}/before/node_modules/@aura3d/pkg/index.d.ts`;
    const afterPath = `${location}/after/node_modules/@aura3d/pkg/index.d.ts`;
    const modules = new Map([
      [beforePath, [
        "export interface SharedBefore { readonly a: number }",
        "declare global { interface SharedGlobal { readonly fromBefore?: SharedBefore } }",
        "export declare function readGlobal(g: SharedGlobal): void;"
      ].join("\n")],
      [afterPath, [
        "export interface SharedBefore { readonly a: number }",
        "export interface OnlyInAfter { readonly b: string }",
        "declare global { interface SharedGlobal { readonly fromBefore?: SharedBefore; readonly fromAfter?: OnlyInAfter } }",
        "export declare function readGlobal(g: SharedGlobal): void;"
      ].join("\n")]
    ]);
    const options: ts.CompilerOptions = { noLib: true, noEmit: true, target: ts.ScriptTarget.ES2022 };
    const host = ts.createCompilerHost(options);
    host.getSourceFile = (path, target) => {
      const contents = modules.get(path);
      return contents === undefined ? undefined : ts.createSourceFile(path, contents, target, true);
    };
    const program = ts.createProgram([...modules.keys()], options, host);
    const checker = program.getTypeChecker();
    const exportOf = (path: string, name: string) =>
      checker.getExportsOfModule(checker.getSymbolAtLocation(program.getSourceFile(path)!)!).find((symbol) => symbol.name === name)!;
    const beforeRoot = exportOf(beforePath, "readGlobal");
    const afterRoot = exportOf(afterPath, "readGlobal");
    const budget = createDeclarationClosureBudget(2);
    const beforeClosure = closureDeclarations(checker, beforeRoot, location, budget, "before#readGlobal", createAttributionNodeCache(), "before");
    const afterClosure = closureDeclarations(checker, afterRoot, location, budget, "after#readGlobal", createAttributionNodeCache(), "after");

    // Before walk must never collect after-only declarations or after's SharedGlobal augmentation.
    expect([...beforeClosure.keys()].some((key) => key.includes("#OnlyInAfter#"))).toBe(false);
    expect(beforeClosure.get("node_modules/@aura3d/pkg/index.d.ts#global.SharedGlobal#InterfaceDeclaration")?.texts).toEqual([
      "interface SharedGlobal { readonly fromBefore?: SharedBefore }"
    ]);
    // After walk must only collect after's declarations, never before's SharedGlobal augmentation.
    expect([...afterClosure.keys()].some((key) => key.includes("#OnlyInAfter#"))).toBe(true);
    expect(afterClosure.get("node_modules/@aura3d/pkg/index.d.ts#global.SharedGlobal#InterfaceDeclaration")?.texts).toEqual([
      "interface SharedGlobal { readonly fromBefore?: SharedBefore; readonly fromAfter?: OnlyInAfter }"
    ]);
    // declarationClosure digests must also stay side-isolated.
    const beforeDigest = declarationClosure(checker, beforeRoot, budget, "before#readGlobal", createDeclarationClosureCache(location), "before");
    const afterDigest = declarationClosure(checker, afterRoot, budget, "after#readGlobal", createDeclarationClosureCache(location), "after");
    expect(beforeDigest).not.toBe(afterDigest);
  });
});

function packed(files: Record<string, string>): PackedPackage {
  const manifest = { name: "@aura3d/fixture", version: "1.0.0", type: "module" as const };
  const all = { "package.json": JSON.stringify(manifest), ...files };
  return { manifest, files: new Map(Object.entries(all).map(([path, text]) => [path, Buffer.from(text)])), paths: Object.keys(all) };
}

describe("packed runtime export analysis of real emitted JavaScript", () => {
  it("bounds each linked entrypoint and verifies every module behind it", () => {
    const source = (start: number) => Array.from({ length: 1024 }, (_, i) => `import "./d${i + start}.js";`).join("\n");
    const files = {
      ...Object.fromEntries(Array.from({ length: 2048 }, (_, i) => [`d${i}.js`, "export {};"])),
      "index.js": source(0) + 'export { linked } from "./linked.js";',
      "linked.js": source(1024) + "export const linked = true;"
    };
    const roots = new Set(["index.js", "linked.js"]);
    const analyze = (modules: Record<string, string>, entries?: Set<string>) =>
      createRuntimeExportAnalyzer(packed(modules), entries).analyze("./index.js", "import");
    expect(analyze(files).issues.join(" ")).toMatch(/module graph exceeds analysis limit/);
    expect(analyze(files, roots)).toMatchObject({ verified: true, names: ["linked"] });
    const invalid = analyze({ ...files, "d2047.js": 'import { absent } from "./d0.js";' }, roots);
    expect(invalid.verified).toBe(false);
    expect(invalid.issues.join(" ")).toMatch(/missing imported runtime name "absent"/);
    const oversized = analyze({ ...files, "linked.js": source(0) + files["linked.js"] }, roots);
    expect(oversized.issues.join(" ")).toMatch(/module graph exceeds analysis limit/);
  });

  it("enforces depth across entrypoints without poisoning a shallower second traversal", () => {
    const files = Object.fromEntries(Array.from({ length: 130 }, (_, i) =>
      [`d${i}.js`, i === 129 ? "export const leaf = 1;" : `import "./d${i + 1}.js";`]));
    const analyzer = createRuntimeExportAnalyzer(packed(files), new Set(["d40.js"]));
    expect(analyzer.analyze("./d0.js", "import").issues.join(" ")).toMatch(/module graph exceeds analysis limit/);
    expect(analyzer.analyze("./d40.js", "import").verified).toBe(true);
    expect(analyzer.analyze("./d0.js", "import").verified).toBe(false);
  });

  it("accepts a class `extends` clause but still rejects TypeScript-only syntax", () => {
    const ok = createRuntimeExportAnalyzer(packed({ "index.js": "class Base {}\nexport class Child extends Base {}\n" })).analyze("./index.js", "import");
    expect(ok).toMatchObject({ verified: true, names: ["Child"] });
    const bad = createRuntimeExportAnalyzer(packed({ "index.js": "export const value = 1 as number;\n" })).analyze("./index.js", "import");
    expect(bad.verified).toBe(false);
    expect(bad.issues.join("\n")).toMatch(/unsupported TypeScript or JSX syntax/);
    const typeArgs = createRuntimeExportAnalyzer(packed({ "index.js": "class Base {}\nexport class Child extends Base<string> {}\n" })).analyze("./index.js", "import");
    expect(typeArgs.verified).toBe(false);
  });

  it("does not let imports of external modules, dynamic import() or eval-style code change an ES module's names", () => {
    const source = [
      "import { readFileSync } from \"node:fs\";",
      "import Local from \"some-package\";",
      "export { Local };",
      "export { thing as renamed } from \"some-package\";",
      "export * as ns from \"some-package\";",
      "export const load = () => import(\"./lazy.js\");",
      "export const make = () => new Function(\"return 1\");",
      "export const read = () => globalThis[\"x\" + 1] ?? readFileSync;"
    ].join("\n");
    const result = createRuntimeExportAnalyzer(packed({ "index.js": source, "lazy.js": "export default 1;\n" })).analyze("./index.js", "import");
    expect(result.issues).toEqual([]);
    expect(result.verified).toBe(true);
    expect(result.names).toEqual(["Local", "load", "make", "ns", "read", "renamed"]);
  });

  it("still fails closed for `export *` from an external module, whose names cannot be known", () => {
    const result = createRuntimeExportAnalyzer(packed({ "index.js": "export * from \"some-package\";\nexport const own = 1;\n" })).analyze("./index.js", "import");
    expect(result.verified).toBe(false);
    expect(result.issues.join("\n")).toMatch(/external module is not verified: some-package/);
  });

  it("treats locals and property names called module or exports as ordinary names", () => {
    const source = [
      "export function run(module, exports) { return module + exports; }",
      "export const pick = ({ module: renamed }) => renamed;",
      "export class Holder { static module = null; module() { return Holder.module; } }",
      "export const box = { exports: {}, module: 1 };"
    ].join("\n");
    const result = createRuntimeExportAnalyzer(packed({ "index.js": source })).analyze("./index.js", "import");
    expect(result.issues).toEqual([]);
    expect(result.verified).toBe(true);
  });

  it("still rejects a free CommonJS binding in an ES module", () => {
    const result = createRuntimeExportAnalyzer(packed({ "index.js": "export const value = 1;\nmodule.exports = value;\n" })).analyze("./index.js", "import");
    expect(result.verified).toBe(false);
  });

  it("keeps dynamic evaluation fail-closed in CommonJS, where it can rewrite exports", () => {
    const manifest = { name: "@aura3d/fixture", version: "1.0.0" };
    const pkg: PackedPackage = {
      manifest,
      files: new Map([["package.json", Buffer.from(JSON.stringify(manifest))], ["index.js", Buffer.from("exports.a = 1;\nnew Function(\"exports\", \"exports.b = 2\")(exports);\n")]]),
      paths: ["package.json", "index.js"]
    };
    const result = createRuntimeExportAnalyzer(pkg).analyze("./index.js", "require");
    expect(result.verified).toBe(false);
    expect(result.issues.join("\n")).toMatch(/dynamic (Function|eval)/);
  });

  it("resolves a CommonJS wrapper over an ES module to the module's export names", () => {
    const manifest = { name: "@aura3d/fixture", version: "1.0.0", type: "module" as const };
    const files = { "package.json": JSON.stringify(manifest), "index.js": "export const a = 1;\nexport const b = 2;\n", "index.cjs": "\"use strict\";\nmodule.exports = require(\"./index.js\");\n" };
    const pkg: PackedPackage = { manifest, files: new Map(Object.entries(files).map(([path, text]) => [path, Buffer.from(text)])), paths: Object.keys(files) };
    const result = createRuntimeExportAnalyzer(pkg).analyze("./index.cjs", "require");
    expect(result.issues).toEqual([]);
    expect(result.names).toEqual(["a", "b"]);
  });
});

describe("public API contract diagnostics", () => {
  it("reads React majors from each comparator, never from minor or patch numbers", () => {
    expect(reactPeerMajors("^18.0.0 || ^19.0.0")).toEqual([18, 19]);
    expect(reactPeerMajors(">=18.2.0")).toEqual([18]);
    expect(reactPeerMajors("~19.1.4 || 20")).toEqual([19, 20]);
  });

  it("prints every failing check with its leading output, capped", () => {
    const check = (id: string, status: "passed" | "failed", detail = "") => ({ id, status, command: [], exitCode: status === "failed" ? 2 : 0, detail });
    const lines = failureLines([
      check("a:install", "passed"),
      check("a:types:NodeNext", "failed", "Command failed: npm exec tsc\nconsumer.ts(1,1): error TS2306: not a module\nsecond line"),
      check("a:import:@aura3d/x", "failed", "Error [ERR_PACKAGE_PATH_NOT_EXPORTED]: nope")
    ], 200);
    expect(lines[0]).toBe("FAILED a:types:NodeNext (exit 2)");
    expect(lines).toContain("    consumer.ts(1,1): error TS2306: not a module");
    expect(lines).not.toContain("    Command failed: npm exec tsc");
    expect(lines).toContain("FAILED a:import:@aura3d/x (exit 2)");
    const many = failureLines(Array.from({ length: 500 }, (_, index) => check(`c:${index}`, "failed", "boom")), 200);
    expect(many).toHaveLength(200);
    expect(many.at(-1)).toMatch(/500 failing checks in total/);
  });
});
