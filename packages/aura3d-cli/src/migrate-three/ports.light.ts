import ts from "typescript";

// Only lower constructor snapshots. Unsupported expressions and options must
// leave the entire call available for manual migration, without dropped keys.
function port(target: string, note: string) {
  return { target, engineImport: target.split(".")[0]!, note };
}

export const ports: Record<string, ReturnType<typeof port>> = {
  AmbientLight: port("lights.ambient", "Ambient color and intensity, including the r187 unit-intensity default."),
  HemisphereLight: port("lights.hemisphere", "Independent sky and ground colors and an upward hemisphere axis."),
  DirectionalLight: port("lights.directional", "Upward source, origin target and shadows explicitly disabled at construction."),
  PointLight: port("lights.point", "Point source at the origin with intensity, range and decay."),
  SpotLight: port("lights.spot", "Spot source, target, intensity, range, half-angle, penumbra and decay."),
  RectAreaLight: port("lights.rectArea", "One-sided rectangle at the origin aimed down local -Z, with width and height."),
  Fog: port("effects.fog", "Linear scene fog with near/far in world units."),
  FogExp2: port("effects.fog", "Exponential squared scene fog with density in inverse world units."),
  MeshStandardMaterial: port("material.pbr", "Scalar PBR options with explicit white, roughness 1 and metalness 0 defaults."),
  MeshPhysicalMaterial: port("material.physical", "Scalar PBR, coating, transmission, sheen and optical parameters."),
  MeshBasicMaterial: port("material.basic", "Unlit classic material with color, fog, alpha and render-state options."),
  MeshLambertMaterial: port("material.lambert", "Diffuse classic material with color and emission."),
  MeshPhongMaterial: port("material.phong", "Blinn-Phong material with independent diffuse, specular, shininess and emission."),
  MeshNormalMaterial: port("material.normal", "Normal visualization with face side, wireframe and depth/write state.")
};

type Expr = ts.Expression | undefined;
type Fields = Record<string, string | null>;
const white = '"#ffffff"';

function parseArgs(args: string): readonly ts.Expression[] | null {
  const file = ts.createSourceFile("port.ts", "f(" + args + ")", ts.ScriptTarget.Latest, true);
  if ((file as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics.length) return null;
  const statement = file.statements[0];
  if (file.statements.length !== 1 || !statement || !ts.isExpressionStatement(statement)) return null;
  const call = statement.expression;
  if (!ts.isCallExpression(call) || call.expression.getText() !== "f" || call.end !== file.end) return null;
  return call.arguments;
}

function color(expr: Expr): string | null {
  if (!expr || expr.getText() === "undefined") return white;
  if (ts.isNumericLiteral(expr)) {
    const n = Number(expr.text);
    return Number.isInteger(n) && n >= 0 && n <= 0xffffff ? '"#' + n.toString(16).padStart(6, "0") + '"' : null;
  }
  if (ts.isStringLiteral(expr)) {
    const hex = expr.text.toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(hex)) return JSON.stringify(hex);
    if (/^#[0-9a-f]{3}$/.test(hex)) return JSON.stringify(hex.replace(/[0-9a-f]/g, "$&$&"));
  }
  // Nested Color calls already normalized by the emitter.
  if (ts.isTemplateExpression(expr) && /^`#\$\{new Color\([\w\s.,+-]+\)\.getHexString\(\)\}`$/.test(expr.getText())) return expr.getText();
  return null;
}

function scalar(expr: Expr, fallback: string, min = 0, max = Number.MAX_VALUE): string | null {
  if (!expr || expr.getText() === "undefined") return fallback;
  if (ts.isNumericLiteral(expr)) {
    const n = Number(expr.text);
    return n >= min && n <= max ? String(n) : null;
  }
  if (ts.isIdentifier(expr) && !["NaN", "Infinity"].includes(expr.text)) return expr.text;
  const angle = /^Math\.PI\s*\/\s*(\d+)$/.exec(expr.getText());
  if (angle && Math.PI / Number(angle[1]) <= max && Math.PI / Number(angle[1]) >= min) return expr.getText();
  return null;
}

function materialFields(name: string, args: readonly ts.Expression[]): Fields | null {
  const arg = args[0];
  if (args.length > 1 || arg && arg.getText() !== "undefined" && !ts.isObjectLiteralExpression(arg)) return null;
  const physical = name === "MeshPhysicalMaterial";
  const pbr = physical || name === "MeshStandardMaterial";
  const normal = name === "MeshNormalMaterial";
  const lit = !normal && name !== "MeshBasicMaterial";
  const phong = name === "MeshPhongMaterial";
  const fields: Fields = {};
  const seen = new Set<string>();
  for (const property of arg && ts.isObjectLiteralExpression(arg) ? arg.properties : []) {
    if (!ts.isPropertyAssignment(property) || !(ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))) return null;
    const key = property.name.text;
    if (seen.has(key)) return null;
    seen.add(key);
    const expr = property.initializer;
    const raw = expr.getText();
    if (raw === "undefined") continue;
    if (key === "side") {
      const side = ["front", "back", "double"][["FrontSide", "BackSide", "DoubleSide"].indexOf(raw.replace(/^THREE\./, ""))]
        ?? (/^[012]$/.test(raw) ? ["front", "back", "double"][Number(raw)] : undefined);
      if (!side) return null;
      fields.side = JSON.stringify(side);
    } else if (["wireframe", "depthTest", "depthWrite", "colorWrite"].includes(key) ||
        !normal && ["fog", "transparent"].includes(key) || pbr && key === "flatShading") {
      if (raw !== "true" && raw !== "false") return null;
      fields[key] = raw;
    } else if (!normal && key === "color" || lit && key === "emissive" || phong && key === "specular" ||
        physical && key === "sheenColor") {
      fields[key] = color(expr);
    } else if (pbr && (key === "roughness" || key === "metalness") ||
        physical && ["clearcoat", "clearcoatRoughness", "transmission", "sheen", "sheenRoughness"].includes(key) ||
        !normal && (key === "opacity" || key === "alphaTest")) {
      fields[key === "metalness" ? "metallic" : key] = scalar(expr, "", 0, 1);
    } else if (lit && key === "emissiveIntensity") fields[key] = scalar(expr, "", 0, 1024);
    else if (phong && key === "shininess") fields[key] = scalar(expr, "", 1, 2048);
    else if (physical && key === "ior") fields[key] = scalar(expr, "", 1, 2.333);
    else if (physical && key === "thickness") fields[key] = scalar(expr, "");
    else return null;
  }
  // Aura automatically enables blending for opacity < 1, unlike an opaque Three material.
  if (fields.opacity !== undefined && fields.opacity !== "1" && fields.transparent !== "true") return null;
  // Classic shaders reject blended depth writes. Three writes by default.
  if (!pbr && fields.transparent === "true" && fields.depthWrite !== "false") return null;
  if (pbr && fields.transparent === "true" && fields.depthWrite === undefined) fields.depthWrite = "true";
  if (pbr) {
    if (fields.color === undefined) fields.color = white;
    if (fields.roughness === undefined) fields.roughness = "1";
    if (fields.transparent === "true") fields.alphaMode = '"blend"';
    delete fields.transparent;
    if (fields.alphaTest !== undefined && fields.alphaTest !== "0") {
      if (fields.alphaMode) return null;
      fields.alphaMode = '"mask"';
      fields.alphaCutoff = fields.alphaTest;
    }
    delete fields.alphaTest;
  }
  if (lit && fields.emissiveIntensity !== undefined && fields.emissive === undefined) fields.emissive = '"#000000"';
  return fields;
}

export function emitPort(construct: string, args: string): string | null {
  if (!Object.hasOwn(ports, construct)) return null;
  const a = parseArgs(args);
  if (!a) return null;
  const tint = color(a[0]);
  const source = { color: tint, intensity: scalar(a[1], "1") };
  const down = { position: "[0, 1, 0]", target: "[0, 0, 0]", shadow: "false" };
  function call(fields: Fields | null, arity: number): string | null {
    if (!fields || a!.length > arity || Object.values(fields).includes(null)) return null;
    return ports[construct]!.target + "({ " + Object.entries(fields).map(([k, v]) => k + ": " + v).join(", ") + " })";
  }
  switch (construct) {
    case "AmbientLight": return call(source, 2);
    case "DirectionalLight": return call({ ...source, ...down }, 2);
    case "HemisphereLight": return call({ skyColor: tint, groundColor: color(a[1]), intensity: scalar(a[2], "1"), position: down.position }, 3);
    case "PointLight": return call({ ...source, distance: scalar(a[2], "0"), decay: scalar(a[3], "2"), position: "[0, 0, 0]", shadow: "false" }, 4);
    case "SpotLight": return call({ ...source, distance: scalar(a[2], "0"), angle: scalar(a[3], "Math.PI / 3", 0, Math.PI / 2), penumbra: scalar(a[4], "0", 0, 1), decay: scalar(a[5], "2"), ...down }, 6);
    case "RectAreaLight": return call({ ...source, width: scalar(a[2], "10", Number.MIN_VALUE), height: scalar(a[3], "10", Number.MIN_VALUE), position: "[0, 0, 0]", target: "[0, 0, -1]", twoSided: "false" }, 4);
    case "Fog": return call({ mode: '"linear"', color: tint, near: scalar(a[1], "1"), far: scalar(a[2], "1000"), depth: '"view"', interpolation: '"smooth"' }, 3);
    case "FogExp2": return call({ mode: '"exp2"', color: tint, density: scalar(a[1], "0.00025"), depth: '"view"', heightFalloff: "0" }, 2);
    default: return call(materialFields(construct, a), 1);
  }
}
