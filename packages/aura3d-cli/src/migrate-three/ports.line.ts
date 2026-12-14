import ts from "typescript";

const port = (target: string, note: string) => ({ target, engineImport: target.split(".")[0]!, note });
const style = (fields: string) => port("material.standard", "Spread the resulting options into the native node. Preserves " + fields + " for literal inputs. Port texture bindings and mutable updates separately.");
const thin = "Inline BufferGeometry with literal setFromPoints or a three-component position attribute and an optional inline basic line material.";
const wide = "Inline setPositions data and LineMaterial options. Supply an explicit material to avoid a randomized default color.";
export const ports: Record<string, ReturnType<typeof port>> = {
  LineBasicMaterial: style("color and unit width"),
  LineDashedMaterial: style("color, dash and gap lengths at unit scale"),
  LineMaterial: style("color, width, world units and optional dash pattern"),
  PointsMaterial: style("color, size, attenuation, alpha test and transparency"),
  SpriteMaterial: style("color, billboard rotation and attenuation"),
  Line: port("lines.line", thin),
  LineLoop: port("lines.loop", thin),
  LineSegments: port("lines.segments", thin + " Use independent pairs."),
  Line2: port("lines.fat", wide),
  LineSegments2: port("lines.segments", wide + " Use independent pairs."),
  LineGeometry: port("lines.fat", "Literal setPositions yields ordered positions for lines.fat. Port live edits separately."),
  LineSegmentsGeometry: port("lines.segments", "Literal setPositions yields endpoint pairs for lines.segments. Port live edits separately."),
  Points: port("points", "Inline position-only geometry with optional literal PointsMaterial."),
  Sprite: port("sprites.sprite", "Default center and optional inline SpriteMaterial with literal color, rotation and attenuation.")
};

type Expr = ts.Expression | undefined;
function number(e: Expr): number | null {
  if (!e) return null;
  if (ts.isNumericLiteral(e)) return Number(e.text);
  if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(e.operand)) return -Number(e.operand.text);
  return null;
}

function ctor(e: Expr, name: string) {
  if (!e || !ts.isNewExpression(e) || e.typeArguments) return null;
  const id = e.expression.getText();
  return id === name || id === "THREE." + name ? e.arguments ?? [] : null;
}

function positions(e: Expr, name: string): number[] | null {
  if (!e || !ts.isCallExpression(e) || !ts.isPropertyAccessExpression(e.expression) || e.questionDotToken || e.expression.questionDotToken) return null;
  if (ctor(e.expression.expression, name)?.length !== 0) return null;
  const method = e.expression.name.text;
  const [first, second] = e.arguments;
  let data = first;
  if (name !== "BufferGeometry") {
    if (method !== "setPositions" || e.arguments.length !== 1) return null;
  } else if (method === "setAttribute") {
    const attr = ctor(second, "Float32BufferAttribute");
    if (!first || !ts.isStringLiteral(first) || first.text !== "position" || e.arguments.length !== 2 ||
        !attr || attr.length !== 2 || number(attr[1]) !== 3) return null;
    data = attr[0];
  } else if (method !== "setFromPoints" || e.arguments.length !== 1) return null;
  if (!data || !ts.isArrayLiteralExpression(data)) return null;
  const values: number[] = [];
  for (const element of data.elements) {
    const components = method === "setFromPoints" ? ctor(element, "Vector3") : [element];
    if (!components || (method === "setFromPoints" && components.length !== 3)) return null;
    for (const component of components) {
      const value = number(component);
      if (value === null || !Number.isFinite(Math.fround(value))) return null;
      values.push(Math.fround(value));
    }
  }
  return values.length % 3 ? null : values;
}

type Options = Record<string, string | boolean | number>;
function options(name: string, args: readonly ts.Expression[]): Options | null {
  const obj = args[0];
  if (args.length > 1 || (obj && !ts.isObjectLiteralExpression(obj))) return null;
  const fields: Options = { color: "#ffffff" };
  if (name === "LineMaterial") Object.assign(fields, { linewidth: 1, worldUnits: false, dashed: false });
  if (name === "LineDashedMaterial") Object.assign(fields, { dashSize: 3, gapSize: 1 });
  if (name === "PointsMaterial") Object.assign(fields, { size: 1, sizeAttenuation: true, alphaTest: 0, transparent: false });
  if (name === "SpriteMaterial") Object.assign(fields, { rotation: 0, sizeAttenuation: true });
  const seen = new Set<string>();
  for (const p of obj?.properties ?? []) {
    if (!ts.isPropertyAssignment(p) || !(ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) return null;
    const key = p.name.text;
    if (seen.has(key)) return null;
    seen.add(key);
    const v = p.initializer;
    const n = number(v);
    if (key === "color") {
      if (ts.isStringLiteral(v) && /^#[0-9a-f]{6}$/i.test(v.text)) fields.color = v.text;
      else if (n !== null && Number.isInteger(n) && n >= 0 && n <= 0xffffff) fields.color = "#" + n.toString(16).padStart(6, "0");
      else return null;
    } else if (Object.hasOwn(fields, key) && typeof fields[key] === "boolean") {
      if (v.kind !== ts.SyntaxKind.TrueKeyword && v.kind !== ts.SyntaxKind.FalseKeyword) return null;
      fields[key] = v.kind === ts.SyntaxKind.TrueKeyword;
    } else {
      if (n === null || !Number.isFinite(n)) return null;
      if (name.startsWith("Line") && name !== "LineMaterial" && key === "linewidth" && n === 1) continue;
      if (!Object.hasOwn(fields, key) && !(name === "LineMaterial" && ["dashSize", "gapSize", "dashOffset"].includes(key))) return null;
      if (key === "alphaTest" ? n < 0 || n > 1 : !["rotation", "dashOffset"].includes(key) && n <= 0) return null;
      fields[key] = n;
    }
  }
  if (name === "LineDashedMaterial") fields.dashed = true;
  if (name === "LineMaterial") {
    fields.width = fields.linewidth!;
    delete fields.linewidth;
    if (fields.dashed) {
      fields.dashSize ??= 1;
      fields.gapSize ??= 1;
      fields.dashOffset ??= 0;
    } else if (["dashSize", "gapSize", "dashOffset"].some(k => seen.has(k))) return null;
  }
  if (name === "SpriteMaterial") {
    fields.spriteRotation = fields.rotation!;
    delete fields.rotation;
  }
  return fields;
}

export function emitPort(construct: string, args: string): string | null {
  if (!Object.hasOwn(ports, construct)) return null;
  const geometry = construct.endsWith("Geometry");
  if (geometry && !args.startsWith(".setPositions(")) return null;
  const raw = geometry ? "new " + construct + "()" + args : args;
  const file = ts.createSourceFile("line.ts", "f(" + raw + ")", ts.ScriptTarget.Latest, true);
  if ((file as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics.length) return null;
  const stmt = file.statements[0];
  if (file.statements.length !== 1 || !stmt || !ts.isExpressionStatement(stmt) || !ts.isCallExpression(stmt.expression) ||
      stmt.expression.expression.getText() !== "f" || stmt.expression.end !== file.end) return null;
  const params = stmt.expression.arguments;
  const target = ports[construct]!.target;
  if (construct.endsWith("Material")) {
    const spec = options(construct, params);
    if (!spec) return null;
    const { color, ...rest } = spec;
    return `({ ...${JSON.stringify(rest)}, material: material.standard({ color: ${JSON.stringify(color)} }) })`;
  }
  const sprite = construct === "Sprite";
  const wide = construct === "Line2" || construct === "LineSegments2";
  if (params.length > (sprite || geometry ? 1 : 2)) return null;
  const spec: Record<string, unknown> = {};
  if (!sprite) {
    const kind = geometry ? construct : !wide ? "BufferGeometry" : construct === "Line2" ? "LineGeometry" : "LineSegmentsGeometry";
    const data = params[0] ? positions(params[0], kind) : [];
    if (!data || (data.length > 0 && data.length < (construct === "LineLoop" ? 9 : construct === "Points" ? 3 : 6)) ||
        (construct.startsWith("LineSegments") && data.length % 6) || (kind !== "BufferGeometry" && !data.length)) return null;
    spec.positions = data;
    if (geometry) return `${target}(${JSON.stringify(spec)}).toJSON().positions`;
  }
  const name = sprite ? "SpriteMaterial" : wide ? "LineMaterial" : construct === "Points" ? "PointsMaterial" : "LineBasicMaterial";
  const mat = params[sprite ? 0 : 1];
  const inputs = mat ? ctor(mat, name) : wide ? null : [];
  const values = inputs && options(name, inputs);
  if (!values) return null;
  const { color, ...rest } = values;
  return `${target}(${JSON.stringify({ ...spec, ...rest, ...(sprite ? { color } : { material: { color } }) })})`;
}
