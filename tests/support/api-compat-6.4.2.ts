/**
 * Typechecks 6.4.2 code against the published 6.4.2 types and against this source tree and prints the result as JSON.
 * `tests/unit/tools/consumer-6.4.2-compat.test.ts` runs it as a child process: it is a minute of synchronous compiler
 * work, longer than vitest lets a worker stay silent.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import ts from "typescript";

const root = resolve(".");
const packageDir = resolve("node_modules/@aura3d/showcase-engine");
const consumer = "consumer-6.4.2.ts";
const consumerText = readFileSync(resolve("tests/fixtures/api-compat", consumer), "utf8");

export interface Problem { readonly line: number; readonly message: string }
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

export interface CompatReport {
  /** File name to source, and what each file is. */
  readonly sources: Record<string, string>;
  readonly labels: Record<string, string>;
  readonly before: Record<string, readonly Problem[]>;
  readonly after: Record<string, readonly Problem[]>;
}

function report(): CompatReport {
  const sources = new Map<string, string>([[consumer, consumerText]]);
  const labels = new Map<string, string>([[consumer, consumer]]);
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
  const before = problems(sources, published);
  const after = problems(sources, { baseUrl: config.baseUrl ?? dirname(base), paths: config.paths });
  return { sources: Object.fromEntries(sources), labels: Object.fromEntries(labels), before: Object.fromEntries(before), after: Object.fromEntries(after) };
}

process.stdout.write(JSON.stringify(report()));
