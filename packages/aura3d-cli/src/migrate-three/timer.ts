import ts from "typescript";
import type { MigrateRow } from "./emit.js";
import { applyMigrationEdits } from "./syntax.js";

const ROOT = /^(?:three|three\/webgpu|three\/src\/three\.module\.js)$/;
const NOTE = "Uses a manually stepped Aura frame loop; port the simulation to app.onFrame when migrating renderer ownership.";

export function migrateTimers(source: string) {
  if (!source.includes("Timer")) return;
  const file = ts.createSourceFile("migration.ts", source, ts.ScriptTarget.Latest, true);
  const namespace = file.statements.flatMap((stmt) => {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier) || !ROOT.test(stmt.moduleSpecifier.text)) return [];
    const binding = stmt.importClause?.namedBindings;
    return binding && ts.isNamespaceImport(binding) && binding.name.text === "THREE" ? [binding.name] : [];
  });
  if (namespace.length !== 1) return;
  const identifiers = new Map<string, ts.Identifier[]>();
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) {
      const list = identifiers.get(node.text) ?? [];
      list.push(node);
      identifiers.set(node.text, list);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  if (identifiers.has("globalThis") || identifiers.get("THREE")?.some((id) =>
    id !== namespace[0] && (!ts.isPropertyAccessExpression(id.parent) || id.parent.expression !== id))) return;
  const reserved = new Set(identifiers.keys());
  const fresh = (base: string) => {
    let name = base;
    for (let i = 2; reserved.has(name); i++) name = `${base}${i}`;
    reserved.add(name);
    return name;
  };
  const frameLoop = fresh("a3d_createFrameLoop");
  const edits: { node: ts.Node; replacement: string }[] = [];
  const rows: MigrateRow[] = [];
  const record = (node: ts.Node, construct: string) => {
    rows.push({ construct, line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1, mapping: "approximate", note: NOTE });
  };
  for (const member of identifiers.get("Timer") ?? []) {
    const access = member.parent;
    if (!ts.isPropertyAccessExpression(access) || access.name !== member ||
        !ts.isIdentifier(access.expression) || access.expression.text !== "THREE") continue;
    const ctor = access.parent;
    if (!ts.isNewExpression(ctor) || ctor.expression !== access || ctor.arguments?.length || ctor.typeArguments) continue;
    const parent = ctor.parent;
    const assigned = ts.isBinaryExpression(parent) && parent.right === ctor &&
      parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(parent.left) &&
      ts.isExpressionStatement(parent.parent);
    const declared = ts.isVariableDeclaration(parent) && parent.initializer === ctor && ts.isIdentifier(parent.name);
    if (!assigned && !declared) continue;
    const binding = ts.isBinaryExpression(parent) ? parent.left : parent.name;
    if (!ts.isIdentifier(binding)) continue;
    const name = binding.text;
    const references = identifiers.get(name) ?? [];
    const declarations = references.filter((id) => ts.isVariableDeclaration(id.parent) && id.parent.name === id);
    const declaration = declarations[0];
    if (declarations.length !== 1 || !declaration || !ts.isVariableDeclaration(declaration.parent)) continue;
    const decl = declaration.parent;
    const list = decl.parent;
    if (!ts.isVariableDeclarationList(list) || !(list.flags & (assigned ? ts.NodeFlags.Let : ts.NodeFlags.Const)) ||
        (assigned ? !!decl.initializer : list.declarations.length !== 1) ||
        !ts.isVariableStatement(list.parent) || list.parent.modifiers?.length || decl.type) continue;
    const anchor = assigned ? parent.parent : list.parent;
    if (assigned && (!ts.isSourceFile(list.parent.parent) || anchor.getStart(file) < list.parent.end ||
        (!ts.isBlock(anchor.parent) && !ts.isSourceFile(anchor.parent)) ||
        edits.some(({ node }) => node === list.parent))) continue;
    const methods = new Map<ts.CallExpression, string>();
    let visibility: ts.CallExpression | undefined;
    const safe = references.every((id) => {
      if (id === declaration || id === binding) return true;
      if (id.getStart(file) < anchor.end) return false;
      const lookup = id.parent;
      if (!ts.isPropertyAccessExpression(lookup) || lookup.expression !== id || lookup.questionDotToken) return false;
      const call = lookup.parent;
      if (!ts.isCallExpression(call) || call.expression !== lookup || call.questionDotToken || call.typeArguments) return false;
      const method = lookup.name.text;
      if (method === "connect") {
        if (visibility || call.arguments.length !== 1 || call.arguments[0]?.getText(file) !== "document" ||
            !ts.isExpressionStatement(call.parent) || call.parent.parent !== anchor.parent) return false;
        visibility = call;
      } else if (method === "update") {
        if (call.arguments.length || !ts.isExpressionStatement(call.parent)) return false;
      } else if ((method !== "getDelta" && method !== "getElapsed") || call.arguments.length) return false;
      methods.set(call, method);
      return true;
    });
    if (!safe || ![...methods.values()].includes("update")) continue;
    if (visibility && [...methods.keys()].some((call) => call !== visibility && call.getStart(file) < visibility!.end)) continue;
    const previous = fresh(`${name}PreviousMs`);
    const tick = fresh(`${name}Tick`);
    const doc = visibility ? fresh(`${name}Document`) : "";
    const now = "globalThis.performance.now()";
    const create = `${frameLoop}({ useRaf: false, fixedDt: 0 })`;
    if (assigned) {
      edits.push({ node: list.parent, replacement: `let ${previous}, ${tick}${doc ? `, ${doc}` : ""}; ${list.parent.getText(file)}` });
      edits.push({ node: anchor, replacement: `${name} = ${create}; ${previous} = ${now}; ${tick} = ${name}.snapshot();${doc ? ` ${doc} = undefined;` : ""}` });
    } else {
      edits.push({ node: list.parent, replacement: `const ${name} = ${create}; let ${previous} = ${now}; let ${tick} = ${name}.snapshot();${doc ? ` let ${doc};` : ""}` });
    }
    record(ctor, "Timer");
    for (const [call, method] of methods) {
      let replacement: string;
      if (method === "connect") {
        replacement = `(${doc} = document, ${doc}.addEventListener("visibilitychange", () => { if (!${doc}.hidden) ${previous} = ${now}; }))`;
      } else if (method === "update") {
        const sample = fresh(`${name}NowMs`);
        const advance = `const ${sample} = ${now}; ${tick} = ${name}.step((${sample} - ${previous}) / 1000); ${previous} = ${sample};`;
        replacement = `(() => { ${doc ? `if (${doc}?.hidden) { ${tick} = ${name}.step(0); return; } ` : ""}${advance} })()`;
      } else {
        replacement = method === "getDelta" ? `(${tick}.lastFrame?.dt ?? 0)` : `${tick}.time`;
      }
      edits.push({ node: call, replacement });
      record(call, `Timer.${method}`);
    }
  }
  if (!edits.length) return;
  return {
    source: applyMigrationEdits(file, edits),
    importStatement: `import { createFrameLoop as ${frameLoop} } from "@aura3d/engine";`,
    rows,
  };
}
