import ts from "typescript";

const dimensions = new Map([
  ["NumberKeyframeTrack", 1], ["VectorKeyframeTrack", 3], ["ColorKeyframeTrack", 3],
  ["QuaternionKeyframeTrack", 4], ["BooleanKeyframeTrack", 1], ["StringKeyframeTrack", 1]
]);
export const ports = Object.fromEntries([...dimensions.keys()].map((name) => [name, {
  engineImport: name,
  engineImportFrom: "@aura3d/engine/animation",
  target: name,
  note: "Convert ordered literal keyframes to an Aura track factory. Use track.sample(t) for evaluation. Dynamic buffers, mutable tracks and custom interpolation require explicit migration."
}]));

function numeric(node: ts.Expression): number | undefined {
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand)) return -Number(node.operand.text);
  return undefined;
}

/** Three converts numeric track buffers to float32 at construction. Preserve that rounding before sampling. */
export function emitPort(construct: string, args: string): string | null {
  const width = dimensions.get(construct);
  if (!width) return null;
  const file = ts.createSourceFile("track.ts", `track(${args})`, ts.ScriptTarget.Latest, true);
  const first = file.statements[0];
  if (file.statements.length !== 1 || !first || !ts.isExpressionStatement(first) || !ts.isCallExpression(first.expression)) return null;
  const [name, times, values, interpolation, ...rest] = first.expression.arguments;
  if (rest.length || !name || !ts.isStringLiteral(name) || !name.text.trim() || !times || !ts.isArrayLiteralExpression(times)
    || !values || !ts.isArrayLiteralExpression(values) || !times.elements.length || values.elements.length !== times.elements.length * width) return null;

  const time = times.elements.map((node) => Math.fround(numeric(node) ?? NaN));
  if (time.some((t, i) => !Number.isFinite(t) || t < 0 || (i > 0 && time[i - 1]! >= t))) return null;
  const discrete = construct === "BooleanKeyframeTrack" || construct === "StringKeyframeTrack";
  let mode = "";
  if (interpolation) {
    const expr = interpolation.getText(file);
    if (expr === "THREE.InterpolateDiscrete" || expr === "2300") mode = discrete ? "" : ', "step"';
    else if (expr !== "undefined" && (discrete || (expr !== "THREE.InterpolateLinear" && expr !== "2301"))) return null;
  }
  const data: (number | string | boolean)[] = [];
  for (const node of values.elements) {
    if (construct === "StringKeyframeTrack") {
      if (!ts.isStringLiteral(node)) return null;
      data.push(node.text);
    } else if (construct === "BooleanKeyframeTrack") {
      if (node.kind !== ts.SyntaxKind.TrueKeyword && node.kind !== ts.SyntaxKind.FalseKeyword) return null;
      data.push(node.kind === ts.SyntaxKind.TrueKeyword);
    } else {
      const n = Math.fround(numeric(node) ?? NaN);
      if (!Number.isFinite(n)) return null;
      data.push(n);
    }
  }
  return `${construct}(${JSON.stringify(name.text)}, ${JSON.stringify(time)}, ${JSON.stringify(data)}${mode})`;
}
