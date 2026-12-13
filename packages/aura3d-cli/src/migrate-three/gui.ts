import ts from "typescript";
import type { MigrateRow } from "./emit.js";
import { applyMigrationEdits } from "./syntax.js";

const SPEC = /^(?:three\/addons|three\/examples\/jsm)\/libs\/lil-gui\.module\.min\.js$/;
const NOTE = "Uses a native tuning overlay for numeric sliders; overlay layout and controls differ from lil-gui.";

export function migrateNumericGui(source: string) {
  if (!source.includes("/libs/lil-gui.module.min.js")) return;
  const file = ts.createSourceFile("migration.ts", source, ts.ScriptTarget.Latest, true);
  const imports = file.statements.filter(ts.isImportDeclaration).filter((node) =>
    ts.isStringLiteral(node.moduleSpecifier) && SPEC.test(node.moduleSpecifier.text));
  const [statement] = imports;
  if (imports.length !== 1 || !statement || !ts.isStringLiteral(statement.moduleSpecifier)) return;
  const clause = statement.importClause;
  if (!clause || clause.isTypeOnly) return;
  let binding = clause.name;
  if (clause.namedBindings) {
    const named = clause.namedBindings;
    if (binding || !ts.isNamedImports(named) || named.elements.length !== 1) return;
    const [entry] = named.elements;
    if (!entry || entry.isTypeOnly || (entry.propertyName ?? entry.name).text !== "GUI") return;
    binding = entry.name;
  }
  if (!binding) return;
  const identifiers: ts.Identifier[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) identifiers.push(node);
    ts.forEachChild(node, visit);
  };
  visit(file);
  const uses = identifiers.filter((id) => id.text === binding.text && !ts.isImportSpecifier(id.parent) && id !== binding);
  if (uses.length !== 1) return;
  const [use] = uses;
  if (!use || !ts.isNewExpression(use.parent) || use.parent.expression !== use || use.parent.arguments?.length || use.parent.typeArguments) return;
  const ctor = use.parent;
  const decl = ctor.parent;
  if (!ts.isVariableDeclaration(decl) || decl.initializer !== ctor || !ts.isIdentifier(decl.name)) return;
  const panel = decl.name;
  const list = decl.parent;
  if (!ts.isVariableDeclarationList(list) || list.declarations.length !== 1 || !(list.flags & ts.NodeFlags.Const)) return;
  const declaration = list.parent;
  if (!ts.isVariableStatement(declaration) || declaration.modifiers?.length) return;
  const scope = declaration.parent;
  if (!ts.isBlock(scope) && !ts.isSourceFile(scope)) return;
  const numeric = (node: ts.Expression) =>
    ts.isNumericLiteral(node) || (ts.isPrefixUnaryExpression(node) &&
      node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand)) ? Number(node.getText(file)) : NaN;
  const asCall = (node: ts.Node, method: string) => {
    if (!ts.isCallExpression(node) || node.questionDotToken || node.typeArguments) return;
    const access = node.expression;
    if (!ts.isPropertyAccessExpression(access) || access.questionDotToken || access.name.text !== method) return;
    return { receiver: access.expression, args: node.arguments };
  };
  const names = new Set(identifiers.map((id) => id.text));
  const fresh = (base: string) => {
    let local = base;
    for (let i = 2; names.has(local); i++) local = `${base}${i}`;
    return local;
  };
  const factory = fresh("a3d_tuneOverlay");
  const change = fresh("a3d_tuneChange");
  const rows: MigrateRow[] = [];
  const record = (node: ts.Node, construct: string) => rows.push({
    construct, line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1, mapping: "approximate", note: NOTE,
  });
  const keys = new Set<string>();
  const handled = new Set<ts.Node>([panel]);
  const schema: string[] = [];
  const handlers: string[] = [];
  const edits: { node: ts.Node; replacement: string }[] = [];
  let visibility: "open" | "close" | undefined;
  for (const node of scope.statements.slice(scope.statements.indexOf(declaration) + 1)) {
    if (!ts.isExpressionStatement(node)) break;
    const open = asCall(node.expression, "open");
    const visibilityCall = open ?? asCall(node.expression, "close");
    if (visibilityCall && !visibilityCall.args.length && ts.isIdentifier(visibilityCall.receiver) &&
        visibilityCall.receiver.text === panel.text) {
      handled.add(visibilityCall.receiver);
      visibility = open ? "open" : "close";
      break;
    }
    const onChange = asCall(node.expression, "onChange");
    const add = asCall(onChange?.receiver ?? node.expression, "add");
    if (!add || !ts.isIdentifier(add.receiver) || add.receiver.text !== panel.text || add.args.length !== 5) break;
    const [target, key, min, max, step] = add.args;
    if (!ts.isIdentifier(target!) || !ts.isStringLiteral(key!) || key.text in Object.prototype || keys.has(key.text)) return;
    const range = [min!, max!, step!].map(numeric);
    if (!range.every(Number.isFinite) || range[0]! >= range[1]! || range[2]! <= 0) return;
    const callback = onChange?.args[0];
    if ((onChange && onChange.args.length !== 1) || (callback && !ts.isIdentifier(callback))) return;
    keys.add(key.text);
    const ref = fresh(`a3d_tuneModel_${schema.length}`);
    const listener = callback && fresh(`a3d_tuneListener_${schema.length}`);
    const label = JSON.stringify(key.text);
    const [lo, hi, inc] = range;
    schema.push(`[${label}]: { value: ${ref}[${label}], min: ${lo}, max: ${hi}, step: ${inc} }`);
    handlers.push(`case ${label}: ${ref}[${label}] = ${change}.value;${listener ? ` ${listener}(${change}.value);` : ""} break;`);
    edits.push({ node, replacement: `const ${ref} = ${target.text};${callback ? ` const ${listener} = ${callback.text};` : ""}` });
    handled.add(add.receiver);
    record(node, "GUI.add");
  }
  if (!edits.length || identifiers.some((id) => id.text === panel.text && !handled.has(id))) return;
  const last = edits.at(-1)!;
  const toggle = visibility === "close" ? ', toggleKey: "Backquote", hideHint: false' : ", toggleKey: false";
  last.replacement += ` const ${panel.text} = ${factory}({ id: ${JSON.stringify(panel.text)}, schema: { ${schema.join(", ")} }, onChange: (${change}) => { switch (${change}.key) { ${handlers.join(" ")} } }${toggle}, autoOpenParam: false, storage: null, eventTarget: null });${visibility ? "" : ` ${panel.text}.open();`}`;
  edits.push({ node: declaration, replacement: "" });
  edits.push({ node: statement, replacement: `import { createAuraTuneOverlay as ${factory} } from "@aura3d/engine/devtools";` });
  record(statement, `import "${statement.moduleSpecifier.text}"`);
  record(ctor, "GUI");
  return { source: applyMigrationEdits(file, edits), rows };
}
