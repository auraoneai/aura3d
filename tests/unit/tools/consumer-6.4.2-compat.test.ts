import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import ts from "typescript";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * A 6.4.2 app keeps compiling. The same code is checked against the published 6.4.2 types and against this source tree:
 * a hand-written app, every example 6.4.2 documented (its declarations' `@example`s and its docs), and every builder
 * 6.4.2 let a scene or a group take. Only code that is valid on 6.4.2 counts.
 */
const root = resolve(".");
const packageDir = resolve("node_modules/@aura3d/showcase-engine");
const consumer = "consumer-6.4.2.ts";
const consumerText = readFileSync(resolve("tests/fixtures/api-compat", consumer), "utf8");

interface Problem { readonly line: number; readonly message: string }
type Options = Pick<ts.CompilerOptions, "paths" | "baseUrl">;

function program(sources: ReadonlyMap<string, string>, options: Options): { readonly program: ts.Program; readonly path: (name: string) => string } {
  const path = (name: string) => join(root, "tests/unit/tools/__compat__", name);
  const texts = new Map([...sources].map(([name, text]) => [path(name), text]));
  const compilerOptions: ts.CompilerOptions = {
    target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ["lib.es2023.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"], types: ["@webgpu/types"], jsx: ts.JsxEmit.ReactJSX,
    strict: true, noEmit: true, skipLibCheck: true, esModuleInterop: true, ...options
  };
  const host = ts.createCompilerHost(compilerOptions);
  const { getSourceFile, fileExists, readFile } = host;
  host.fileExists = (file) => texts.has(file) || fileExists(file);
  host.readFile = (file) => texts.get(file) ?? readFile(file);
  host.getSourceFile = (file, language, ...rest) => {
    const text = texts.get(file);
    return text === undefined ? getSourceFile(file, language, ...rest) : ts.createSourceFile(file, text, language, true);
  };
  return { program: ts.createProgram([...texts.keys()], compilerOptions, host), path };
}

function problems(sources: ReadonlyMap<string, string>, options: Options): Map<string, Problem[]> {
  const checked = program(sources, options);
  return new Map([...sources.keys()].map((name) => {
    const file = checked.program.getSourceFile(checked.path(name))!;
    return [name, [...checked.program.getSyntacticDiagnostics(file), ...checked.program.getSemanticDiagnostics(file)].map((diagnostic) => ({
      line: file.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line + 1,
      message: ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")
    }))];
  }));
}

/** Every `@aura3d/engine` subpath of the published package, at its declaration file. */
function publishedPaths(): Record<string, string[]> {
  const { exports } = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")) as { readonly exports: Record<string, unknown> };
  return Object.fromEntries(Object.entries(exports).flatMap(([subpath, target]) => {
    const types = (target as { readonly types?: unknown } | null)?.types;
    return typeof types === "string" ? [[`@aura3d/engine${subpath.slice(1)}`, [join(packageDir, types)]]] : [];
  }));
}

function declarationExamples(directory: string, found = new Map<string, string>()): Map<string, string> {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) declarationExamples(path, found);
    else if (entry.name.endsWith(".d.ts")) {
      const text = readFileSync(path, "utf8").replace(/^[ \t]*\* ?/gm, "");
      for (const match of text.matchAll(/```(?:ts|typescript)\b[^\n]*\n([\s\S]*?)```/g)) if (match[1]!.includes("@aura3d/engine")) found.set(match[1]!.trimEnd(), path.slice(packageDir.length + 1));
    }
  }
  return found;
}

/** `scene().add(...)` and `group(...)` of what each public function returns, one statement per line. */
function builderStatements(options: Options): string {
  const { program: probe, path } = program(new Map([["probe.ts", `import * as engine from "@aura3d/engine"; export { engine };`]]), options);
  const checker = probe.getTypeChecker(), file = probe.getSourceFile(path("probe.ts"))!;
  const statement = file.statements[0] as ts.ImportDeclaration;
  const module = checker.getAliasedSymbol(checker.getSymbolAtLocation((statement.importClause!.namedBindings as ts.NamespaceImport).name)!);
  const lines = [`import * as engine from "@aura3d/engine"; const stage = engine.scene(); type Made<T> = T extends (...args: any) => infer R ? R : never;`];
  const collect = (name: string, type: ts.Type, depth: number): void => {
    if (type.getCallSignatures().length > 0) lines.push(`stage.add(null! as Made<typeof ${name}>);`, `engine.group("g", [null! as Made<typeof ${name}>]);`);
    else if (depth < 2 && type.flags & ts.TypeFlags.Object && !checker.isArrayLikeType(type)) {
      for (const member of checker.getPropertiesOfType(type)) if (/^[A-Za-z_$][\w$]*$/.test(member.name)) collect(`${name}.${member.name}`, checker.getTypeOfSymbolAtLocation(member, file), depth + 1);
    }
  };
  for (const exported of checker.getExportsOfModule(module)) {
    const symbol = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
    if (symbol.flags & ts.SymbolFlags.Value && /^[a-z]/.test(exported.name)) collect(`engine.${exported.name}`, checker.getTypeOfSymbolAtLocation(symbol, file), 0);
  }
  return lines.join("\n");
}

describe("an app written for @aura3d/engine 6.4.2", () => {
  const sources = new Map<string, string>([[consumer, consumerText]]);
  const labels = new Map<string, string>([[consumer, consumer]]);
  let before: Map<string, Problem[]>, after: Map<string, Problem[]>;

  beforeAll(() => {
    expect(existsSync(packageDir), "the published package, npm:@aura3d/engine@6.4.2").toBe(true);
    expect((JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")) as { readonly version: string }).version).toBe("6.4.2");
    const published = { baseUrl: root, paths: publishedPaths() };
    const base = resolve("tsconfig.base.json");
    const config = ts.parseJsonConfigFileContent(ts.readConfigFile(base, ts.sys.readFile).config, ts.sys, dirname(base), {}, base).options;
    const documented = (JSON.parse(readFileSync(resolve("tests/fixtures/api-compat/docs-examples-6.4.2.json"), "utf8")) as { readonly examples: Record<string, readonly string[]> }).examples;
    const add = (label: string, text: string) => {
      const name = `example-${sources.size}.${/<\w+[^<>]*\/>/.test(text) ? "tsx" : "ts"}`;
      sources.set(name, `${text}\nexport {};\n`);
      labels.set(name, label);
    };
    for (const [label, lines] of Object.entries(documented)) add(label, lines.join("\n"));
    for (const [text, label] of declarationExamples(join(packageDir, "dist"))) add(label, text);
    sources.set("builders.ts", builderStatements(published));
    before = problems(sources, published);
    after = problems(sources, { baseUrl: config.baseUrl ?? dirname(base), paths: config.paths });
  }, 300_000);

  it("typechecks against the published 6.4.2 package and against this source tree", () => {
    expect(before.get(consumer)).toEqual([]);
    expect(after.get(consumer)).toEqual([]);
  });

  it("still compiles every documented 6.4.2 example", () => {
    const valid = [...labels.keys()].filter((name) => name !== consumer && before.get(name)!.length === 0);
    expect(valid.length).toBeGreaterThan(800);
    expect(valid.flatMap((name) => after.get(name)!.map((problem) => `${labels.get(name)}:${problem.line} ${problem.message}`))).toEqual([]);
  });

  it("still adds every builder 6.4.2 let a scene or a group take, and the world builders it did not", () => {
    const lines = sources.get("builders.ts")!.split("\n");
    const rejected = (side: Map<string, Problem[]>) => new Set(side.get("builders.ts")!.map((problem) => problem.line));
    const old = rejected(before), now = rejected(after);
    const accepted = lines.flatMap((_, index) => index > 0 && !old.has(index + 1) ? [index + 1] : []);
    expect(accepted.length).toBeGreaterThan(200);
    expect(accepted.filter((line) => now.has(line)).map((line) => lines[line - 1])).toEqual([]);
    const builders = ["world.tree", "world.forest", "world.waterfall", "world.waterfallVolumetric", "world.underwater", "world.city", "world.osmCity", "world.roadSpline", "lod.octahedralImpostor"];
    expect(lines.filter((text, index) => now.has(index + 1) && builders.some((name) => text.includes(`typeof engine.${name}>`)))).toEqual([]);
  });
});
