import ts from "typescript";
import type { MigrateRow } from "./emit.js";
import { applyMigrationEdits } from "./syntax.js";

export function migrateSceneOptions(source: string) {
  if ((!source.includes("background") && !source.includes("fog")) || !source.includes("THREE.Scene")) return;
  const file = ts.createSourceFile("migration.ts", source, ts.ScriptTarget.Latest, true);
  const namespaces = file.statements.flatMap((statement) => {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) ||
        !/^three(?:\/webgpu|\/src\/three\.module\.js)?$/.test(statement.moduleSpecifier.text) || statement.importClause?.isTypeOnly) return [];
    const binding = statement.importClause?.namedBindings;
    return binding && ts.isNamespaceImport(binding) && binding.name.text === "THREE" ? [binding.name] : [];
  });
  if (namespaces.length !== 1) return;

  const isCtor = (node: ts.Node | undefined, name: string): node is ts.NewExpression =>
    !!node && ts.isNewExpression(node) && !node.typeArguments && ts.isPropertyAccessExpression(node.expression) &&
    ts.isIdentifier(node.expression.expression) && node.expression.expression.text === "THREE" && node.expression.name.text === name;
  const isScene = (node: ts.Node | undefined): boolean => isCtor(node, "Scene") && node.arguments?.length === 0;
  const refs = new Map<string, ts.Identifier[]>();
  const assignments: ts.BinaryExpression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) {
      const list = refs.get(node.text) ?? [];
      list.push(node);
      refs.set(node.text, list);
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isExpressionStatement(node.parent) && ts.isPropertyAccessExpression(node.left) &&
        ts.isIdentifier(node.left.expression) && ["background", "fog"].includes(node.left.name.text)) assignments.push(node);
    ts.forEachChild(node, visit);
  };
  visit(file);
  if (refs.get("THREE")?.some((id) => id !== namespaces[0] &&
      (!ts.isPropertyAccessExpression(id.parent) || id.parent.expression !== id))) return;

  const edits: { node: ts.Node; replacement: string }[] = [];
  const rows: MigrateRow[] = [];
  for (const node of assignments) {
    if (!ts.isPropertyAccessExpression(node.left) || !ts.isIdentifier(node.left.expression)) continue;
    const name = node.left.expression.text;
    const entries = refs.get(name) ?? [];
    const declarations = entries.filter((id) => ts.isVariableDeclaration(id.parent) && id.parent.name === id);
    if (declarations.length !== 1 || entries.some((id) => {
      const parent = id.parent;
      return id !== declarations[0] && !(ts.isPropertyAccessExpression(parent) && parent.expression === id) &&
        !(ts.isCallExpression(parent) && parent.arguments.some((arg) => arg === id)) &&
        !(ts.isBinaryExpression(parent) && parent.left === id && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && isScene(parent.right));
    })) continue;
    const declaration = declarations[0]!.parent as ts.VariableDeclaration;
    const writes = entries.filter((id) => ts.isBinaryExpression(id.parent) && id.parent.left === id);
    const assignment = writes[0]?.parent;
    const anchor = isScene(declaration.initializer) && writes.length === 0 ? declaration.parent.parent :
      !declaration.initializer && writes.length === 1 && assignment ? assignment.parent : undefined;
    if (!anchor || (!ts.isVariableStatement(anchor) && !ts.isExpressionStatement(anchor)) ||
        anchor.parent !== node.parent.parent || anchor.end > node.getStart(file) ||
        !(ts.isBlock(anchor.parent) || ts.isSourceFile(anchor.parent))) continue;
    if (node.left.name.text === "fog") {
      if ((!isCtor(node.right, "Fog") && !isCtor(node.right, "FogExp2")) ||
          entries.some((id) => ts.isPropertyAccessExpression(id.parent) && id.parent.expression === id &&
            id.parent.name.text === "fog" && id.parent !== node.left)) continue;
      edits.push({ node, replacement: `${name}.add(${node.right.getText(file)})` });
      continue;
    }
    if (!isCtor(node.right, "Color") || node.right.arguments?.length !== 1) continue;
    const value = node.right.arguments[0];
    let color: string;
    if (value && ts.isNumericLiteral(value) && Number.isInteger(Number(value.text)) &&
        Number(value.text) >= 0 && Number(value.text) <= 0xffffff) {
      color = `#${Number(value.text).toString(16).padStart(6, "0")}`;
    } else if (value && ts.isStringLiteral(value) && /^#[0-9a-f]{6}$/i.test(value.text)) {
      color = value.text;
    } else continue;
    edits.push({ node, replacement: `${name}.background("${color}", { toneMapped: false })` });
    rows.push({ construct: "Scene.background", line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
      mapping: "approximate", note: "Sets the native scene builder's solid background without tone mapping." });
  }
  if (edits.length) return { source: applyMigrationEdits(file, edits), rows };
}
