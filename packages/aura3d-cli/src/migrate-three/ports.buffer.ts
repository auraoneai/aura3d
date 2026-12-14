import ts from "typescript";

const storage = new Map([
  ["BufferAttribute", ""], ["Float32BufferAttribute", "Float32Array"],
  ["Uint16BufferAttribute", "Uint16Array"], ["Uint32BufferAttribute", "Uint32Array"]
]);
const supported = new Set(["Float32Array", "Int8Array", "Uint8Array", "Uint8ClampedArray", "Int16Array", "Uint16Array", "Int32Array", "Uint32Array"]);

export const ports: Record<string, { target: string; engineImport: string; engineImportFrom?: string; note: string }> = {
  ...Object.fromEntries([...storage.keys()].map(name => [name, {
    target: "Geometry.attribute", engineImport: "Geometry", engineImportFrom: "@aura3d/engine/renderer",
    note: "Use Geometry.attribute with a literal typed array of whole 1–4 component vectors. Attach the source with geometry.setAttribute and edit the resulting geometry.getAttribute view. Port indices separately."
  }])),
  CanvasTexture: {
    target: "texture.canvas", engineImport: "texture",
    note: "Pass a single canvas binding. Keep raw color values with linear sampling and mark needsUpdate after repainting. Set custom wrapping and filtering explicitly on the handle."
  }
};

function finiteLiteral(node: ts.Expression): boolean {
  if (ts.isPrefixUnaryExpression(node) && (node.operator === ts.SyntaxKind.MinusToken || node.operator === ts.SyntaxKind.PlusToken)) node = node.operand;
  return ts.isNumericLiteral(node) && Number.isFinite(Math.fround(Number(node.text)));
}

export function emitPort(construct: string, args: string): string | null {
  const file = ts.createSourceFile("attribute.ts", `make(${args})`, ts.ScriptTarget.Latest, true);
  const stmt = file.statements[0];
  if ((file as ts.SourceFile & { parseDiagnostics?: ts.Diagnostic[] }).parseDiagnostics?.length ||
    file.statements.length !== 1 || !stmt || !ts.isExpressionStatement(stmt) || !ts.isCallExpression(stmt.expression)) return null;
  const [input, size, normalized, ...extra] = stmt.expression.arguments;
  if (!input || extra.length) return null;
  if (construct === "CanvasTexture") {
    if (size || !ts.isIdentifier(input) || ["undefined", "NaN", "Infinity"].includes(input.text)) return null;
    return `texture.canvas({ canvas: ${input.getText(file)}, colorSpace: "linear", flipY: true })`;
  }
  const type = storage.get(construct);
  if (type === undefined || !size || !ts.isNumericLiteral(size) || !/^[1-4]$/.test(size.text)) return null;
  if (normalized && normalized.kind !== ts.SyntaxKind.TrueKeyword && normalized.kind !== ts.SyntaxKind.FalseKeyword) return null;
  let values: ts.Expression = input;
  if (ts.isNewExpression(input)) {
    if (!ts.isIdentifier(input.expression) || !supported.has(input.expression.text) || input.typeArguments || input.arguments?.length !== 1) return null;
    values = input.arguments[0]!;
  } else if (!type) return null;
  if (!ts.isArrayLiteralExpression(values) || !values.elements.length || values.elements.length % Number(size.text) ||
    !values.elements.every(finiteLiteral)) return null;
  const data = type ? `new ${type}(${input.getText(file)})` : input.getText(file);
  return `Geometry.attribute(${data}, ${size.text}, ${normalized?.kind === ts.SyntaxKind.TrueKeyword})`;
}
