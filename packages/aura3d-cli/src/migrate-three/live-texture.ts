import ts from "typescript";
import type { MigrateRow } from "./emit.js";
import { applyMigrationEdits } from "./syntax.js";

export function migrateLiveTextures(source: string) {
  if (!source.includes("CanvasTexture") && !(source.includes("DataTexture") && source.includes("RedFormat"))) return;
  const file = ts.createSourceFile("migration.ts", source, ts.ScriptTarget.Latest, true);
  const namespaces = file.statements.flatMap((statement) => {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) ||
        !/^(?:three|three\/webgpu|three\/src\/three\.module\.js)$/.test(statement.moduleSpecifier.text)) return [];
    if (statement.importClause?.isTypeOnly) return [];
    const binding = statement.importClause?.namedBindings;
    return binding && ts.isNamespaceImport(binding) && binding.name.text === "THREE" ? [binding.name] : [];
  });
  if (namespaces.length !== 1) return;

  const identifiers = new Set<string>();
  let safeNamespace = true;
  const collect = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) {
      identifiers.add(node.text);
      if (node.text === "THREE" && node !== namespaces[0] &&
          (!ts.isPropertyAccessExpression(node.parent) || node.parent.expression !== node)) safeNamespace = false;
    }
    ts.forEachChild(node, collect);
  };
  collect(file);
  if (!safeNamespace || identifiers.has("globalThis")) return;
  let texture = "a3d_dataTexture";
  for (let i = 2; identifiers.has(texture); i++) texture = `a3d_dataTexture${i}`;

  const edits: { node: ts.Node; replacement: string }[] = [];
  const rows: MigrateRow[] = [];
  const isMember = (node: ts.Node | undefined, name: string): boolean =>
    !!node && ts.isPropertyAccessExpression(node) && !node.questionDotToken &&
    ts.isIdentifier(node.expression) && node.expression.text === "THREE" && node.name.text === name;
  const visit = (node: ts.Node): void => {
    if (ts.isNewExpression(node) && isMember(node.expression, "CanvasTexture") &&
        node.arguments?.length === 1 && !node.typeArguments) {
      const [canvas] = node.arguments;
      if (canvas && !ts.isSpreadElement(canvas)) {
        edits.push({
          node,
          replacement: `${texture}.canvas({ canvas: ${canvas.getText(file)}, colorSpace: "linear" }) /* a3d: CanvasTexture → texture.canvas; port material assignments and sampler settings separately. */`,
        });
        rows.push({
          construct: "CanvasTexture",
          line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
          mapping: "approximate",
          note: "Default canvas textures use a native live handle. Set needsUpdate after repainting; port material assignments and sampler settings separately.",
        });
        return;
      }
    }
    if (ts.isNewExpression(node) && isMember(node.expression, "DataTexture") &&
        node.arguments?.length === 4 && !node.typeArguments) {
      const [data, width, height, format] = node.arguments;
      if (data && width && height && isMember(format, "RedFormat") &&
          [data, width, height].every((arg) => !ts.isSpreadElement(arg))) {
        edits.push({
          node,
          replacement: `globalThis.Object.assign(${texture}.data({ data: ${data.getText(file)}, width: ${width.getText(file)}, height: ${height.getText(file)}, format: "r8", expand: false, colorSpace: "linear" }), { minFilter: "nearest", magFilter: "nearest" })`,
        });
        rows.push({
          construct: "DataTexture",
          line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
          mapping: "approximate",
          note: "Migrates default unsigned-byte RedFormat to a live native R8 handle. Port material and shader consumers to use the handle.",
        });
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  if (!edits.length) return;
  return { source: applyMigrationEdits(file, edits), importStatement: `import { texture as ${texture} } from "@aura3d/engine";`, rows };
}
