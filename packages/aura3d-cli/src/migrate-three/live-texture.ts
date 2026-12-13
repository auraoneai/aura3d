import ts from "typescript";
import type { MigrateRow } from "./emit.js";
import { applyMigrationEdits } from "./syntax.js";

export function migrateLiveTextures(source: string) {
  if (!source.includes("CanvasTexture") && !source.includes("VideoTexture") &&
      !(source.includes("DataTexture") && source.includes("RedFormat"))) return;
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
  const migrateVideoColorSpace = (node: ts.NewExpression) => {
    const parent = node.parent;
    const assigned = ts.isBinaryExpression(parent) && parent.right === node &&
      parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(parent.left) &&
      ts.isExpressionStatement(parent.parent);
    const declared = ts.isVariableDeclaration(parent) && parent.initializer === node && ts.isIdentifier(parent.name) &&
      ts.isVariableDeclarationList(parent.parent) && parent.parent.declarations.length === 1 &&
      ts.isVariableStatement(parent.parent.parent);
    if (!assigned && !declared) return;
    const name = (ts.isBinaryExpression(parent) ? parent.left : parent.name) as ts.Identifier;
    const statement = assigned ? parent.parent : parent.parent.parent;
    const scope = statement.parent;
    if (!ts.isBlock(scope) && !ts.isSourceFile(scope)) return;
    const next = scope.statements[scope.statements.indexOf(statement as ts.Statement) + 1];
    if (!next || !ts.isExpressionStatement(next) || !ts.isBinaryExpression(next.expression)) return;
    const { left, right, operatorToken } = next.expression;
    if (operatorToken.kind !== ts.SyntaxKind.EqualsToken || !ts.isPropertyAccessExpression(left) ||
        !ts.isIdentifier(left.expression) || left.expression.text !== name.text || left.name.text !== "colorSpace") return;
    const colorSpace = isMember(right, "SRGBColorSpace") ? "srgb" :
      isMember(right, "LinearSRGBColorSpace") || isMember(right, "NoColorSpace") ? "linear" : undefined;
    if (colorSpace) edits.push({ node: right, replacement: JSON.stringify(colorSpace) });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isNewExpression(node) && isMember(node.expression, "VideoTexture") &&
        node.arguments?.length === 1 && !node.typeArguments) {
      const [video] = node.arguments;
      if (video && !ts.isSpreadElement(video)) {
        edits.push({ node, replacement: `${texture}.video({ video: ${video.getText(file)}, colorSpace: "linear" })` });
        migrateVideoColorSpace(node);
        rows.push({
          construct: "VideoTexture",
          line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
          mapping: "approximate",
          note: "Uses texture.video to upload decoded frames. Port custom sampler settings separately.",
        });
        return;
      }
    }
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
