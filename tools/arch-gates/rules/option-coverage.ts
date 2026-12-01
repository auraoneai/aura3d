/**
 * Discovers documented option keys and audits the curated, typed A/B probes.
 * Discovery never invents values: an unknown option becomes an actionable
 * finding instead of a fabricated "__probe" object or a false coverage row.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import type { GateFinding } from "../index";

export interface DocumentedOption {
  readonly builder: string;
  readonly field: string;
  readonly file: string;
}

export interface OptionProbeSummary {
  readonly builder: string;
  readonly field: string;
  readonly disposition: "runtime" | "compile-only" | "unsupported" | "unverified";
  readonly observation?: string;
  readonly reason?: string;
}

const OUT_FILE = "packages/engine/src/agent-api/compiler/optionCoverage.ts";
// These are public authoring namespaces, not the registry's current rows: a
// newly documented builder must not vanish from the audit for lack of a row.
const PUBLIC_BUILDER = /^(?:(?:primitives|instances|geometry|material|lights|effects|interactions)\.[A-Za-z_$][\w$]*|model)$/;
const GAME_EFFECT_METHODS = new Set(["hitSpark", "blockSpark", "impactDecal", "groundDust", "dashTrail", "slashTrail", "impactFlash", "auraBurst", "shockwave", "ringShockwave", "superFlash"]);

/**
 * The fenced code blocks of a markdown document. A fence only counts at the start of a line (indentation allowed, so a
 * fence inside a list item still does), and a block ends at the next line that is only a closing fence. That matters
 * for the generated `docs/api/public-api.md`: every declaration is dumped inside one outer ```ts fence, and the JSDoc
 * `@example` blocks inside those declarations carry their own fences, written ` * ```ts` inside the comment. Such a
 * line is comment text of the declaration, not a fence: matching a fence anywhere paired those inner fences with each
 * other and handed the comment text (with its ` * ` prefixes) to the parser, which error recovery turned into calls.
 * Declarations are parsed as code, where those examples are comments and name no option.
 */
export function codeBlocks(markdown: string): string[] {
  return [...markdown.matchAll(/^[ \t]*```(?:ts|typescript|tsx|js|javascript)[ \t]*\r?\n([\s\S]*?)^[ \t]*```[ \t]*\r?$/gm)].map((match) => match[1]!);
}

/**
 * Parse code, not text patterns: nested calls and comments cannot create keys.
 * An identifier argument resolves to a `const` object literal declared in the
 * same example, so `const options = {...}; primitives.box(options)` is not
 * hidden from discovery.
 */
function optionObjects(expression: ts.Expression | undefined, bindings: ReadonlyMap<string, ts.Expression> = new Map(), seen = new Set<string>()): readonly ts.ObjectLiteralExpression[] {
  if (!expression) return [];
  if (ts.isObjectLiteralExpression(expression)) return [expression];
  if (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) || ts.isSatisfiesExpression(expression)) return optionObjects(expression.expression, bindings, seen);
  if (ts.isConditionalExpression(expression)) return [...optionObjects(expression.whenTrue, bindings, seen), ...optionObjects(expression.whenFalse, bindings, seen)];
  if (ts.isIdentifier(expression) && bindings.has(expression.text) && !seen.has(expression.text)) {
    return optionObjects(bindings.get(expression.text), bindings, new Set([...seen, expression.text]));
  }
  return [];
}

function constBindings(source: ts.SourceFile): Map<string, ts.Expression> {
  const bindings = new Map<string, ts.Expression>();
  const scan = (node: ts.Node): void => {
    if (ts.isVariableDeclarationList(node) && (node.flags & ts.NodeFlags.Const)) {
      for (const declaration of node.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.initializer) bindings.set(declaration.name.text, declaration.initializer);
      }
    }
    ts.forEachChild(node, scan);
  };
  scan(source);
  return bindings;
}

export function documentedOptionReferences(markdown: string, file: string): DocumentedOption[] {
  const found = new Map<string, DocumentedOption>();
  const blocks = codeBlocks(markdown);
  // A game controller is frequently named `effects` in examples. It is not
  // the root `effects` builder namespace even when used in later snippets.
  const shadowsRootEffects = blocks.some((block) => {
    const parsed = ts.createSourceFile("example.ts", block, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    let found = false;
    const scan = (node: ts.Node): void => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === "effects" && node.initializer && ts.isCallExpression(node.initializer) && node.initializer.expression.getText(parsed) === "game.effects") found = true;
      ts.forEachChild(node, scan);
    };
    scan(parsed);
    return found;
  });
  for (const block of blocks) {
    const source = ts.createSourceFile("example.ts", block, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const bindings = constBindings(source);
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node)) {
        const builder = node.expression.getText(source);
        // API reference sketches may resemble calls but contain `name?` and
        // union-type notation. Do not mistake malformed pseudocode for an
        // executable example or manufacture keys from parser recovery.
        const parseErrors = (source as ts.SourceFile & { readonly parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics;
        const malformed = parseErrors.some((diagnostic) => diagnostic.start !== undefined && diagnostic.start >= node.getStart(source) && diagnostic.start < node.end);
        if (!malformed && PUBLIC_BUILDER.test(builder) && !(shadowsRootEffects && builder.startsWith("effects.") && GAME_EFFECT_METHODS.has(builder.slice("effects.".length)))) {
          // These calls have a required positional object/asset before their
          // options. Never mistake a geometry spec or asset literal for options.
          const positional = builder === "geometry.custom" || builder === "instances.model" || builder === "model" || builder === "primitives.custom";
          const candidate = positional ? node.arguments[1] : node.arguments[0];
          for (const options of optionObjects(candidate, bindings)) for (const property of options.properties) {
            if (ts.isSpreadAssignment(property) || ("name" in property && property.name && ts.isComputedPropertyName(property.name))) {
              // A spread or computed key can carry more options than the AST
              // can name; report the gap rather than silently omitting it.
              found.set(`${builder}.*`, { builder, field: "*", file });
              continue;
            }
            if (!ts.isPropertyAssignment(property) && !ts.isShorthandPropertyAssignment(property) && !ts.isMethodDeclaration(property)) continue;
            if (!ts.isIdentifier(property.name) && !ts.isStringLiteral(property.name)) continue;
            const field = property.name.text;
            found.set(`${builder}.${field}`, { builder, field, file });
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return [...found.values()];
}

/**
 * Read explicit rows from the typed registry without importing its runtime
 * dependencies. The typed helper's first, second and fifth arguments are the
 * builder, field and downstream observation. Unsupported rows are literals.
 */
export function readOptionProbeSummaries(sourceText: string): OptionProbeSummary[] {
  const source = ts.createSourceFile(OUT_FILE, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const helpers = new Set<string>();
  const unsupportedHelpers = new Set<string>();
  const rows: OptionProbeSummary[] = [];
  const literal = (node: ts.Node | undefined): string | undefined => node && ts.isStringLiteral(node) ? node.text : undefined;
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isCallExpression(node.initializer) && ts.isIdentifier(node.initializer.expression) && node.initializer.expression.text === "forOptions") {
      helpers.add(node.name.text);
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isCallExpression(node.initializer) && ts.isIdentifier(node.initializer.expression) && node.initializer.expression.text === "unsupportedFor") {
      unsupportedHelpers.add(node.name.text);
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && helpers.has(node.expression.text)) {
      const builder = literal(node.arguments[0]);
      const field = literal(node.arguments[1]);
      const observation = literal(node.arguments[4]);
      if (builder && field) rows.push({ builder, field, disposition: "runtime", observation });
    }
    // `unsupportedFor<T>()` helpers: builder, field, A, B, observation (the
    // runtime error code), then the actionable reason.
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && unsupportedHelpers.has(node.expression.text)) {
      const builder = literal(node.arguments[0]);
      const field = literal(node.arguments[1]);
      if (builder && field) rows.push({ builder, field, disposition: "unsupported", observation: literal(node.arguments[4]), reason: literal(node.arguments[5]) });
    }
    if (ts.isObjectLiteralExpression(node)) {
      const fields = new Map<string, string>();
      for (const property of node.properties) {
        if (!ts.isPropertyAssignment(property) || !ts.isIdentifier(property.name)) continue;
        const value = literal(property.initializer);
        if (value !== undefined) fields.set(property.name.text, value);
      }
      const disposition = fields.get("disposition");
      if (fields.has("builder") && fields.has("field") && (disposition === "runtime" || disposition === "compile-only" || disposition === "unsupported" || disposition === "unverified")) {
        rows.push({ builder: fields.get("builder")!, field: fields.get("field")!, disposition, observation: fields.get("observation"), reason: fields.get("reason") });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return rows;
}

export function auditOptionProbes(documented: readonly DocumentedOption[], rows: readonly OptionProbeSummary[]): GateFinding[] {
  const findings: GateFinding[] = [];
  const byKey = new Map<string, OptionProbeSummary>();
  for (const row of rows) {
    const key = `${row.builder}.${row.field}`;
    if (byKey.has(key)) findings.push({ rule: "option-coverage", file: OUT_FILE, detail: `duplicate probe ${key}`, enforced: true });
    byKey.set(key, row);
    if (!row.observation || (row.disposition === "unsupported" && !row.reason)) {
      findings.push({ rule: "option-coverage", file: OUT_FILE, detail: `${key}: ${row.disposition} requires an observation${row.disposition === "unsupported" ? " and an actionable reason" : ""}`, enforced: true });
    }
  }
  for (const ref of documented) {
    const key = `${ref.builder}.${ref.field}`;
    const row = byKey.get(key);
    if (!row) findings.push({ rule: "option-coverage", file: ref.file, detail: `${key} has no typed consumer probe`, enforced: true });
    else if (row.disposition === "compile-only" || row.disposition === "unverified") findings.push({ rule: "option-coverage", file: ref.file, detail: `${key} has ${row.disposition} evidence only; add a runtime consumer or an actionable unsupported diagnostic`, enforced: true });
  }
  return findings;
}

/**
 * Type-driven discovery: every property of every option type a typed probe
 * helper (`forOptions<T>()`) is declared against, for every builder probed
 * through that helper. This finds supported options that no example happens
 * to spell out. Requires the TypeScript checker; never imports runtime code.
 */
export function typedOptionInventory(root: string): DocumentedOption[] {
  const file = join(root, OUT_FILE);
  if (!existsSync(file)) return [];
  const config = ts.getParsedCommandLineOfConfigFile(join(root, "tsconfig.base.json"), {}, {
    ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => undefined
  });
  const program = ts.createProgram([file], { ...(config?.options ?? {}), noEmit: true });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  if (!source) return [];
  const helperFields = new Map<string, string[]>();
  const helperBuilders = new Map<string, Set<string>>();
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isCallExpression(node.initializer) &&
        ts.isIdentifier(node.initializer.expression) && node.initializer.expression.text === "forOptions" && node.initializer.typeArguments?.[0]) {
      const type = checker.getApparentType(checker.getTypeFromTypeNode(node.initializer.typeArguments[0]));
      helperFields.set(node.name.text, checker.getPropertiesOfType(type).map((property) => property.name).sort());
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && helperFields.has(node.expression.text) && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
      const builders = helperBuilders.get(node.expression.text) ?? new Set<string>();
      builders.add(node.arguments[0].text);
      helperBuilders.set(node.expression.text, builders);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  const found = new Map<string, DocumentedOption>();
  for (const [helper, builders] of helperBuilders) for (const builder of builders) for (const field of helperFields.get(helper) ?? []) {
    found.set(`${builder}.${field}`, { builder, field, file: OUT_FILE });
  }
  return [...found.values()].sort((a, b) => `${a.builder}.${a.field}`.localeCompare(`${b.builder}.${b.field}`));
}

/**
 * Typed options without a runtime probe or actionable unsupported row. These
 * are reported (not yet enforced) so the gap is visible and countable; the
 * documented-example audit above stays enforced.
 */
export function typedOptionGaps(inventory: readonly DocumentedOption[], rows: readonly OptionProbeSummary[]): GateFinding[] {
  const covered = new Set(rows.filter((row) => row.disposition === "runtime" || (row.disposition === "unsupported" && row.reason)).map((row) => `${row.builder}.${row.field}`));
  const missing = new Map<string, string[]>();
  for (const option of inventory) {
    if (covered.has(`${option.builder}.${option.field}`)) continue;
    missing.set(option.builder, [...(missing.get(option.builder) ?? []), option.field]);
  }
  return [...missing].map(([builder, fields]) => ({ rule: "option-coverage", file: OUT_FILE,
    detail: `${builder}: ${fields.length} typed option(s) have no runtime probe or actionable unsupported row: ${fields.join(", ")}` }));
}

function docs(root: string): DocumentedOption[] {
  const apiDir = join(root, "docs/api");
  const files = [
    ...(existsSync(apiDir) ? readdirSync(apiDir).filter((name) => name.endsWith(".md")).sort().map((name) => join(apiDir, name)) : []),
    join(root, "docs/agents/recipes.md")
  ].filter(existsSync);
  const refs = new Map<string, DocumentedOption>();
  for (const file of files) for (const ref of documentedOptionReferences(readFileSync(file, "utf8"), relative(root, file))) refs.set(`${ref.builder}.${ref.field}`, ref);
  return [...refs.values()];
}

function staleDiagnosticFindings(root: string, rows: readonly OptionProbeSummary[]): GateFinding[] {
  const agentApi = join(root, "packages/engine/src/agent-api");
  if (!existsSync(agentApi)) return [];
  const covered = new Set(rows.filter((row) => row.disposition === "runtime").map((row) => `${row.builder}.${row.field}`));
  const findings: GateFinding[] = [];
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name);
      if (entry.isDirectory()) { if (entry.name !== "dist") visit(file); continue; }
      if (!/^diagnosticOnly\.prd\d+\.ts$/.test(entry.name)) continue;
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(/"([a-zA-Z0-9_.-]+)":\s*\{\s*reason:/g)) {
        if (covered.has(match[1]!)) findings.push({ rule: "option-coverage", file: relative(root, file), detail: `diagnostic-only field "${match[1]}" has a named consumer probe; its owner should review the stale entry` });
      }
    }
  };
  visit(agentApi);
  return findings;
}

export function optionCoverageRule(_files: string[], root: string, options: { typed?: boolean } = {}): GateFinding[] {
  const path = join(root, OUT_FILE);
  if (!existsSync(path)) return [{ rule: "option-coverage", file: OUT_FILE, detail: "typed option probe registry is missing", enforced: true }];
  const rows = readOptionProbeSummaries(readFileSync(path, "utf8"));
  return [...auditOptionProbes(docs(root), rows), ...staleDiagnosticFindings(root, rows),
    ...(options.typed === false ? [] : typedOptionGaps(typedOptionInventory(root), rows))];
}

/** The historical command now discovers gaps without overwriting reviewed probes. */
export function scaffoldOptionCoverage(root: string): void {
  const findings = optionCoverageRule([], root);
  for (const finding of findings) console.error(`${finding.file}: ${finding.detail}`);
  const required = findings.filter((finding) => finding.enforced);
  if (required.length) throw new Error(`option-coverage: ${required.length} documented option probes need review`);
  console.log("option-coverage: all discovered documented options have explicit consumer probes");
}
