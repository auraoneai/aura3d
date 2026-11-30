#!/usr/bin/env node
/**
 * Type-check every `@example` in the public typed surface of `@aura3d/engine`.
 *
 * For each export subpath of the root package.json that has a `types` target, this reads the built
 * declaration file (run `pnpm build` first), collects the `@example` blocks of every exported symbol and of
 * every member of an exported builder object, writes each block to its own module, and type-checks those
 * modules against the built declarations, the way an installed consumer would see them.
 *
 * An example passes only when it compiles as a stand-alone module: it imports what it uses from
 * `@aura3d/engine` (or a subpath) and declares every other name it mentions. A fragment that relies on an
 * undeclared variable fails. "Passes" means it type-checks; no example is executed.
 *
 *   node tools/parity/check-doc-examples.mjs                    # check all, exit 1 on any failure
 *   node tools/parity/check-doc-examples.mjs --subpath ./game   # only one subpath
 *   node tools/parity/check-doc-examples.mjs --json out.json    # write the full result
 *   node tools/parity/check-doc-examples.mjs --root <dir>       # check another checkout
 *   node tools/parity/check-doc-examples.mjs --match '^camera'  # only symbols whose name matches the regex
 *   node tools/parity/check-doc-examples.mjs --file a.ts        # also check one stand-alone example file
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const argument = (name) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; };
const root = path.resolve(argument("--root") ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "../.."));
const only = argument("--subpath");
const manifest = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));

function typesTarget(target) {
  if (!target || typeof target === "string") return undefined;
  if (typeof target.types === "string") return target.types;
  for (const value of Object.values(target)) {
    const nested = typesTarget(value);
    if (nested) return nested;
  }
  return undefined;
}

const entries = Object.entries(manifest.exports ?? {})
  .map(([subpath, target]) => ({ subpath, types: typesTarget(target) }))
  .filter((entry) => entry.types && existsSync(path.join(root, entry.types)));
if (entries.length === 0) {
  console.error("No built declaration files found. Run `pnpm build` first.");
  process.exit(1);
}

// 1. Collect the examples from the declarations.
const reader = ts.createProgram(entries.map((entry) => path.join(root, entry.types)), {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
  skipLibCheck: true, noEmit: true, types: []
});
const checker = reader.getTypeChecker();

function exampleBlocks(symbol) {
  const blocks = [];
  for (const tag of symbol.getJsDocTags(checker)) {
    if (tag.name !== "example") continue;
    const text = ts.displayPartsToString(tag.text ?? []);
    const fenced = [...text.matchAll(/```[a-zA-Z]*\n([\s\S]*?)```/g)].map((match) => match[1]);
    const code = (fenced.length ? fenced.join("\n") : text).trim();
    if (code) blocks.push(code);
  }
  return blocks;
}

function builderMembers(resolved) {
  if (!(resolved.flags & ts.SymbolFlags.Variable) || !resolved.valueDeclaration) return [];
  const type = checker.getTypeOfSymbolAtLocation(resolved, resolved.valueDeclaration);
  if (type.getCallSignatures().length > 0 || type.getConstructSignatures().length > 0) return [];
  if (!(type.flags & ts.TypeFlags.Object) || checker.isArrayType(type) || checker.isTupleType(type)) return [];
  return type.getProperties();
}

const examples = [];
const seen = new Set();
const match = argument("--match") ? new RegExp(argument("--match")) : null;
function collect(subpath, name, symbol) {
  if (match && !match.test(name)) return;
  for (const code of exampleBlocks(symbol)) {
    const key = `${name}\u0000${code}`;
    if (seen.has(key)) continue;
    seen.add(key);
    examples.push({ subpath, name, code });
  }
}
for (const entry of entries) {
  if (only && entry.subpath !== only) continue;
  const source = reader.getSourceFile(path.join(root, entry.types));
  const moduleSymbol = source && checker.getSymbolAtLocation(source);
  if (!moduleSymbol) continue;
  for (const symbol of checker.getExportsOfModule(moduleSymbol)) {
    const resolved = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    collect(entry.subpath, symbol.name, resolved);
    for (const member of builderMembers(resolved)) collect(entry.subpath, `${symbol.name}.${member.name}`, member);
    // Members of exported classes and interfaces carry examples too.
    for (const member of resolved.members?.values() ?? []) collect(entry.subpath, `${symbol.name}#${member.name}`, member);
  }
}

const extraFile = argument("--file");
if (extraFile) examples.push({ subpath: "(file)", name: extraFile, code: readFileSync(path.resolve(extraFile), "utf8") });

// 2. Type-check each example as its own module, against the built declarations.
const scratch = path.join(root, "node_modules/.cache/parity-doc-examples");
rmSync(scratch, { recursive: true, force: true });
mkdirSync(scratch, { recursive: true });
const files = examples.map((example, index) => {
  const file = path.join(scratch, `example-${String(index).padStart(4, "0")}.ts`);
  const isModule = /^\s*(import|export)\s/m.test(example.code);
  writeFileSync(file, `${example.code}\n${isModule ? "" : "export {};\n"}`);
  return file;
});
const paths = {};
for (const entry of entries) paths[`${manifest.name}${entry.subpath.slice(1)}`] = [path.join(root, entry.types)];
const program = ts.createProgram(files, {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
  lib: ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"], strict: true, skipLibCheck: true, noEmit: true, types: [],
  baseUrl: root, paths
});
const failures = new Map();
for (const diagnostic of ts.getPreEmitDiagnostics(program)) {
  const index = diagnostic.file ? files.indexOf(path.resolve(diagnostic.file.fileName)) : -1;
  if (index < 0) continue;
  const { line } = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
  const message = `line ${line + 1}: TS${diagnostic.code} ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`;
  failures.set(index, [...(failures.get(index) ?? []), message]);
}
rmSync(scratch, { recursive: true, force: true });

const failed = [...failures.entries()].map(([index, messages]) => ({ ...examples[index], messages }));
const bySubpath = new Map();
for (const [index, example] of examples.entries()) {
  const row = bySubpath.get(example.subpath) ?? { examples: 0, failed: 0 };
  row.examples += 1;
  if (failures.has(index)) row.failed += 1;
  bySubpath.set(example.subpath, row);
}
console.log(`@example blocks in @aura3d/engine ${manifest.version}: ${examples.length} found, ${examples.length - failed.length} type-check, ${failed.length} fail`);
for (const [subpath, row] of bySubpath) console.log(`  ${subpath}: ${row.examples} examples, ${row.failed} fail`);
for (const failure of failed) {
  console.log(`\nFAIL ${failure.subpath} ${failure.name}`);
  for (const message of failure.messages.slice(0, 4)) console.log(`  ${message}`);
}
const jsonPath = argument("--json");
if (jsonPath) writeFileSync(jsonPath, `${JSON.stringify({ total: examples.length, failed, bySubpath: Object.fromEntries(bySubpath) }, null, 2)}\n`);
process.exit(failed.length === 0 ? 0 : 1);
