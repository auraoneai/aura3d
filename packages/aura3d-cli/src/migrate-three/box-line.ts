import ts from "typescript";
import type { MigrateRow } from "./emit.js";
import { applyMigrationEdits } from "./syntax.js";

const SPECIFIER = /^(?:three\/addons|three\/examples\/jsm)\/geometries\/BoxLineGeometry\.js$/;
const DIMENSIONS = ["width", "height", "depth", "widthSegments", "heightSegments", "depthSegments"];
const NOTE = "Use the native box grid and custom line geometry. Port any scene graph operations on the resulting node separately.";

export function migrateBoxLines(source: string) {
  if (!source.includes("/geometries/BoxLineGeometry.js")) return;
  const file = ts.createSourceFile("migration.ts", source, ts.ScriptTarget.Latest, true);
  const imports = file.statements.filter(ts.isImportDeclaration);
  const candidates = imports.filter((node) => ts.isStringLiteral(node.moduleSpecifier) && SPECIFIER.test(node.moduleSpecifier.text));
  const [statement] = candidates;
  if (candidates.length !== 1 || !statement || !ts.isStringLiteral(statement.moduleSpecifier)) return;
  const clause = statement.importClause;
  const members = clause?.namedBindings;
  if (clause?.isTypeOnly || clause?.name || !members || !ts.isNamedImports(members) || members.elements.length !== 1) return;
  const [member] = members.elements;
  if (!member || member.isTypeOnly || (member.propertyName ?? member.name).text !== "BoxLineGeometry") return;
  const root = imports.filter((node) => ts.isStringLiteral(node.moduleSpecifier) && /^three(?:\/webgpu|\/src\/three\.module\.js)?$/.test(node.moduleSpecifier.text))
    .map((node) => node.importClause).filter((c) => c && !c.isTypeOnly);
  const namespace = root[0]?.namedBindings;
  if (root.length !== 1 || !namespace || !ts.isNamespaceImport(namespace) || namespace.name.text !== "THREE") return;

  const refs = new Map<string, ts.Identifier[]>();
  const collect = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) {
      const list = refs.get(node.text) ?? [];
      list.push(node);
      refs.set(node.text, list);
    }
    ts.forEachChild(node, collect);
  };
  collect(file);
  if (refs.get("THREE")?.some((id) => id !== namespace.name &&
      (!ts.isPropertyAccessExpression(id.parent) || id.parent.expression !== id))) return;
  const fresh = (base: string): string => {
    let local = base;
    for (let i = 2; refs.has(local); i++) local = `${base}${i}`;
    return local;
  };
  const box = fresh("a3d_boxLineGeometry");
  const geometry = fresh("a3d_lineGeometry");
  const edits: { node: ts.Node; replacement: string }[] = [{ node: statement,
    replacement: `import { boxLineGeometry as ${box} } from "@aura3d/engine/procedural"; import { geometry as ${geometry} } from "@aura3d/engine";` }];
  const rows: MigrateRow[] = [];
  const record = (node: ts.Node, construct: string) => rows.push({
    construct, line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1, mapping: "approximate", note: NOTE,
  });
  const isCtor = (node: ts.Node | undefined, name: string): node is ts.NewExpression =>
    !!node && ts.isNewExpression(node) && !node.typeArguments && ts.isPropertyAccessExpression(node.expression) &&
    ts.isIdentifier(node.expression.expression) && node.expression.expression.text === "THREE" && node.expression.name.text === name;
  for (const ref of refs.get(member.name.text) ?? []) {
    if (ref === member.name || ref === member.propertyName) continue;
    const ctor = ref.parent;
    if (!ts.isNewExpression(ctor) || ctor.expression !== ref || ctor.typeArguments) return;
    const args = ctor.arguments ?? [];
    if (args.length > DIMENSIONS.length || args.some((arg, i) => {
      if (!ts.isNumericLiteral(arg)) return true;
      const n = Number(arg.text);
      return !Number.isFinite(n) || n <= 0 || (i >= 3 && (!Number.isInteger(n) || n > 4096));
    })) return;
    let input: ts.Node = ctor;
    let offset = "";
    const call = ctor.parent.parent;
    if (ts.isPropertyAccessExpression(ctor.parent) && ctor.parent.expression === ctor &&
        ctor.parent.name.text === "translate" && !ctor.parent.questionDotToken &&
        ts.isCallExpression(call) && call.expression === ctor.parent && !call.questionDotToken && !call.typeArguments &&
        call.arguments.length === 3 && call.arguments.every((arg) => ts.isNumericLiteral(arg) ||
          (ts.isPrefixUnaryExpression(arg) && arg.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(arg.operand)))) {
      input = call;
      offset = `[${call.arguments.map((arg) => arg.getText(file)).join(", ")}]`;
    }
    const parent = input.parent;
    if (!isCtor(parent, "LineSegments") || parent.arguments?.length !== 2 || parent.arguments[0] !== input) return;
    const material = parent.arguments[1];
    if (!isCtor(material, "LineBasicMaterial") || (material.arguments?.length ?? 0) > 1) return;
    let color = "#ffffff";
    const options = material.arguments?.[0];
    if (options) {
      if (!ts.isObjectLiteralExpression(options) || options.properties.length > 1) return;
      const prop = options.properties[0];
      if (prop) {
        if (!ts.isPropertyAssignment(prop) || !(ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) ||
            prop.name.text !== "color" || !ts.isNumericLiteral(prop.initializer)) return;
        const value = Number(prop.initializer.text);
        if (!Number.isInteger(value) || value < 0 || value > 0xffffff) return;
        color = `#${value.toString(16).padStart(6, "0")}`;
      }
    }
    const fields = args.map((arg, i) => `${DIMENSIONS[i]}: ${arg.getText(file)}`).join(", ");
    const grid = `${box}(${fields ? `{ ${fields} }` : ""})`;
    edits.push({ node: parent, replacement: `${geometry}.custom(${offset ? `${geometry}.translate(${grid}, ${offset})` : grid}, { material: { color: "${color}", unlit: true } })` });
    record(parent, "LineSegments");
    record(ctor, "BoxLineGeometry");
    record(material, "LineBasicMaterial");
  }
  if (edits.length === 1) return;
  record(statement, `import "${statement.moduleSpecifier.text}"`);
  return { source: applyMigrationEdits(file, edits), rows };
}
