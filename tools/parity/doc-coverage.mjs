#!/usr/bin/env node
/**
 * Documentation coverage of the public typed surface of `@aura3d/engine`.
 *
 * For every export subpath of the root package.json that has a `types` target, this reads the built
 * declaration file (run `pnpm build` first) and counts, per exported symbol:
 *   - whether it has a JSDoc description,
 *   - whether it has an `@example` tag.
 * It then does the same for the members of exported builder objects (`material`, `lights`, `effects`, ...),
 * because most of the API a developer calls lives on those objects and not on the export itself.
 *
 *   node tools/parity/doc-coverage.mjs                 # print a table
 *   node tools/parity/doc-coverage.mjs --json out.json # also write the full result
 *   node tools/parity/doc-coverage.mjs --root <dir>    # measure another checkout
 *   node tools/parity/doc-coverage.mjs --list-missing  # print undocumented names per subpath
 *
 * An alias export (`export { x } from`) is resolved to its declaration, so documentation written once on
 * the declaration counts wherever the name is re-exported.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const argument = (name) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; };
const root = path.resolve(argument("--root") ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "../.."));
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
const untyped = Object.entries(manifest.exports ?? {})
  .filter(([subpath, target]) => !typesTarget(target) && !subpath.endsWith(".css"))
  .map(([subpath]) => subpath);
if (entries.length === 0) {
  console.error("No built declaration files found. Run `pnpm build` first.");
  process.exit(1);
}

const program = ts.createProgram(entries.map((entry) => path.join(root, entry.types)), {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
  skipLibCheck: true, noEmit: true, types: []
});
const checker = program.getTypeChecker();

function documentation(symbol) {
  const resolved = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  const described = ts.displayPartsToString(resolved.getDocumentationComment(checker)).trim().length > 0;
  const tags = resolved.getJsDocTags(checker);
  return { resolved, described, example: tags.some((tag) => tag.name === "example"), deprecated: tags.some((tag) => tag.name === "deprecated") };
}

/** An exported const whose type is an object of callable members is a builder namespace. */
function builderMembers(resolved) {
  if (!(resolved.flags & ts.SymbolFlags.Variable) || !resolved.valueDeclaration) return [];
  const type = checker.getTypeOfSymbolAtLocation(resolved, resolved.valueDeclaration);
  if (type.getCallSignatures().length > 0 || type.getConstructSignatures().length > 0) return [];
  // A string, number or array constant is data, not a builder: its callable members are the built-in
  // methods of String or Array, which no Aura3D author can document.
  if (!(type.flags & ts.TypeFlags.Object) || checker.isArrayType(type) || checker.isTupleType(type)) return [];
  const members = type.getProperties().filter((member) => {
    const declaration = member.valueDeclaration ?? member.declarations?.[0];
    if (!declaration) return false;
    return checker.getTypeOfSymbolAtLocation(member, declaration).getCallSignatures().length > 0;
  });
  return members.length >= 2 ? members : [];
}

const result = { root, generatedFrom: "built declaration files (dist)", subpaths: [], untypedSubpaths: untyped };
const seenExports = new Set();
const seenMembers = new Set();
const totals = { exports: 0, described: 0, example: 0, members: 0, membersDescribed: 0, membersExample: 0 };
const missing = {};

for (const entry of entries) {
  const source = program.getSourceFile(path.join(root, entry.types));
  const moduleSymbol = source && checker.getSymbolAtLocation(source);
  if (!moduleSymbol) continue;
  const row = { subpath: entry.subpath, exports: 0, described: 0, example: 0, members: 0, membersDescribed: 0, membersExample: 0 };
  missing[entry.subpath] = { exports: [], members: [] };
  for (const symbol of checker.getExportsOfModule(moduleSymbol)) {
    const info = documentation(symbol);
    if (info.deprecated) continue;
    row.exports += 1;
    if (info.described) row.described += 1; else missing[entry.subpath].exports.push(symbol.name);
    if (info.example) row.example += 1;
    // Unique totals: the same declaration re-exported from several subpaths counts once.
    if (!seenExports.has(info.resolved)) {
      seenExports.add(info.resolved);
      totals.exports += 1;
      if (info.described) totals.described += 1;
      if (info.example) totals.example += 1;
    }
    for (const member of builderMembers(info.resolved)) {
      const memberInfo = documentation(member);
      if (memberInfo.deprecated) continue;
      row.members += 1;
      if (memberInfo.described) row.membersDescribed += 1; else missing[entry.subpath].members.push(`${symbol.name}.${member.name}`);
      if (memberInfo.example) row.membersExample += 1;
      if (!seenMembers.has(memberInfo.resolved)) {
        seenMembers.add(memberInfo.resolved);
        totals.members += 1;
        if (memberInfo.described) totals.membersDescribed += 1;
        if (memberInfo.example) totals.membersExample += 1;
      }
    }
  }
  result.subpaths.push(row);
}
result.totals = totals;

const percent = (part, whole) => whole === 0 ? "n/a" : `${(100 * part / whole).toFixed(1)}%`;
console.log(`Documentation coverage of @aura3d/engine ${manifest.version} (${entries.length} typed subpaths, ${untyped.length} without a types target)`);
console.log("subpath | exports | described | example | builder members | described | example");
for (const row of result.subpaths) {
  console.log(`${row.subpath} | ${row.exports} | ${row.described} (${percent(row.described, row.exports)}) | ${row.example} | ${row.members} | ${row.membersDescribed} (${percent(row.membersDescribed, row.members)}) | ${row.membersExample}`);
}
console.log(`UNIQUE TOTAL | ${totals.exports} | ${totals.described} (${percent(totals.described, totals.exports)}) | ${totals.example} (${percent(totals.example, totals.exports)}) | ${totals.members} | ${totals.membersDescribed} (${percent(totals.membersDescribed, totals.members)}) | ${totals.membersExample} (${percent(totals.membersExample, totals.members)})`);
// The Phase 1 audit counted each subpath's exports separately (a name re-exported from two subpaths counts twice).
const summed = result.subpaths.reduce((sum, row) => ({ exports: sum.exports + row.exports, described: sum.described + row.described, example: sum.example + row.example }), { exports: 0, described: 0, example: 0 });
result.summedOverSubpaths = summed;
console.log(`SUM OVER SUBPATHS (audit method) | ${summed.exports} | ${summed.described} (${percent(summed.described, summed.exports)}) | ${summed.example} (${percent(summed.example, summed.exports)})`);
if (process.argv.includes("--list-missing")) {
  for (const [subpath, names] of Object.entries(missing)) {
    if (names.exports.length) console.log(`\n${subpath} exports without a description (${names.exports.length}):\n  ${names.exports.join(", ")}`);
    if (names.members.length) console.log(`\n${subpath} builder members without a description (${names.members.length}):\n  ${names.members.join(", ")}`);
  }
}
const jsonPath = argument("--json");
if (jsonPath) writeFileSync(jsonPath, `${JSON.stringify({ ...result, missing }, null, 2)}\n`);
