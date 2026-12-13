import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build, version as esbuildVersion } from "esbuild";
import ts from "typescript";
import { cliCommandFor } from "../../packages/aura3d-cli/src/contracts/commands.ts";
import { THREE_TO_A3D_MAPPINGS } from "../../packages/aura3d-cli/src/migrate-three/mappings.ts";
import "../../packages/aura3d-cli/src/commands/prd15/index.ts";
import { countCodemodRows } from "../../tools/bench-vs-threejs/gate.mjs";

const repo = fileURLToPath(new URL("../..", import.meta.url));
const [checkout, output] = process.argv.slice(2);
if (!checkout || !output) throw new Error("usage: r187-evaluate.mjs <r187 checkout> <new output directory>");
const upstream = resolve(checkout);
const work = resolve(output);
const revision = "7e89746a687bb88271253698fa108b1dd59825d0";
const version = "0.187.0";
const head = (cwd) => execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).trim();
if (head(upstream) !== revision || JSON.parse(readFileSync(join(upstream, "package.json"), "utf8")).version !== version) {
  throw new Error(`Expected Three.js ${version} at ${revision}`);
}
if (execFileSync("git", ["status", "--porcelain", "--untracked-files=no"], { cwd: upstream, encoding: "utf8" }).trim()) {
  throw new Error("Three.js checkout has tracked changes");
}
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const primaryModule = /<script\s+type="module"\s*>([\s\S]*?)<\/script>/g;
const corpus = readFileSync(new URL("r187-corpus.csv", import.meta.url), "utf8").trim().split("\n").slice(1);
if (corpus.length !== 100 || new Set(corpus.map((line) => line.split(",")[1])).size !== 100) {
  throw new Error("Expected 100 distinct example programs");
}
mkdirSync(work);
const migrate = cliCommandFor("migrate three");
if (!migrate) throw new Error("Missing aura3d migrate three command");
const ports = [];
for (const entry of corpus) {
  const [area, program] = entry.split(",");
  const htmlPath = join(upstream, "examples", program);
  const html = readFileSync(htmlPath, "utf8");
  const modules = [...html.matchAll(primaryModule)];
  if (modules.length !== 1) throw new Error(`Expected one inline entry in ${program}`);
  const [script, source] = modules[0];
  const id = basename(program, ".html");
  const file = join(work, `${id}.js`);
  writeFileSync(file, source);
  let stdout = "";
  let stderr = "";
  const status = await migrate.run([file, "--write", "--report"], {
    cwd: work,
    stdout: (line) => { stdout += line; },
    stderr: (line) => { stderr += line; },
  });
  if (status !== 0 || !/migrate-three: 1 files,/.test(stderr)) throw new Error(`${program}: ${stderr}`);
  const report = JSON.parse(stdout);
  const code = readFileSync(file, "utf8");
  const htmlLineOffset = html.slice(0, modules[0].index + script.indexOf(">") + 1).split("\n").length - 1;
  const origin = `https://github.com/mrdoob/three.js/blob/${revision}`;
  ports.push({
    file, code, htmlPath,
    result: {
      id, area, source: `${origin}/examples/${program}`, license: "MIT", licenseUrl: `${origin}/LICENSE`,
      sourceHtmlSha256: sha256(html), sourceModuleSha256: sha256(source), emittedModuleSha256: sha256(code),
      htmlLineOffset, command: `aura3d migrate three ${basename(file)} --write --report`, ...report,
      manualChanges: [], equivalence: "not measured",
    },
  });
}

const options = {
  allowJs: true, checkJs: true, noEmit: true, noResolve: true, types: [], skipLibCheck: true,
  target: ts.ScriptTarget.ESNext, moduleDetection: ts.ModuleDetectionKind.Force,
  lib: ["lib.esnext.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
};
const bindings = new Set([2304, 2448, 2454, 2552, 2588, 2632, 2663]);
const compilerMessage = (diagnostic) => ({
  line: diagnostic.file && diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line + 1,
  code: diagnostic.code, message: ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
});
const describeError = (message) => ({
  line: message.location?.line, file: message.location?.file, message: message.text,
});
const noThree = {
  name: "no-three-runtime",
  setup(context) {
    context.onResolve({ filter: /^three(?:\/|$)/ }, ({ path }) => ({
      errors: [{ text: `Remaining Three.js package import: ${path}` }],
    }));
  },
};

const results = [];
for (const { file, code, htmlPath, result } of ports) {
  const program = ts.createProgram([file], options);
  const source = program.getSourceFile(file);
  const syntaxDiagnostics = program.getSyntacticDiagnostics(source).map(compilerMessage);
  const missingBindings = syntaxDiagnostics.length ? [] :
    program.getSemanticDiagnostics(source).filter(({ code }) => bindings.has(code)).map(compilerMessage);
  let buildResult;
  try {
    const bundled = await build({
      absWorkingDir: repo, stdin: { contents: code, sourcefile: basename(file), resolveDir: dirname(htmlPath) },
      tsconfig: join(repo, "tsconfig.base.json"), platform: "browser", format: "esm", bundle: true,
      plugins: [noThree], write: false, logLevel: "silent", logLimit: 0,
    });
    writeFileSync(join(work, `${result.id}.bundle.js`), bundled.outputFiles[0].contents);
    buildResult = { status: "pass", warnings: bundled.warnings.map(describeError) };
  } catch (error) {
    if (!Array.isArray(error.errors) || !error.errors.length) throw error;
    buildResult = { status: "fail", errors: error.errors.map(describeError), warnings: error.warnings.map(describeError) };
  }
  const imports = source.statements.flatMap((node) =>
    ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) ? [node.moduleSpecifier.text] : []);
  const run = buildResult.status === "fail" ? "blocked: build failed" :
    missingBindings.length || syntaxDiagnostics.length ? "blocked: static JavaScript errors" : "pending ACR";
  results.push({ ...result, imports: [...new Set(imports)].sort(), build: buildResult, syntaxDiagnostics, missingBindings, run });
}
const totals = { exact: 0, approximate: 0, none: 0, pending: 0 };
const builds = { pass: 0, fail: 0 };
const runs = {};
for (const result of results) {
  for (const kind of Object.keys(totals)) totals[kind] += result.counts[kind];
  builds[result.build.status]++;
  runs[result.run] = (runs[result.run] ?? 0) + 1;
}
const mappingFile = "packages/aura3d-cli/src/migrate-three/mappings.ts";
const m1 = countCodemodRows(readFileSync(join(repo, mappingFile), "utf8"));
const mappingTable = { exact: 0, approximate: 0, none: 0, pending: 0 };
for (const row of THREE_TO_A3D_MAPPINGS) mappingTable[row.mapping]++;
const summary = {
  sha: head(repo), version, revision, programs: results.length, totals, builds, runs,
  syntaxErrorPrograms: results.filter((result) => result.syntaxDiagnostics.length).length,
  m1, mappingTable, runner: { node: process.version, esbuild: esbuildVersion, typescript: ts.version },
};
writeFileSync(join(work, "results.jsonl"), results.map((result) => JSON.stringify(result)).join("\n") + "\n");
writeFileSync(join(work, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
console.log(JSON.stringify(summary, null, 2));
