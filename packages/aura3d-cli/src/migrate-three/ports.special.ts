import ts from "typescript";

export const ports: Record<string, {target: string; engineImport: string; note: string}> = {
  LightProbe: {target: "lights.lightProbe", engineImport: "lights", note: "SH9 constructor snapshot only. The renderer projects probe lighting onto hemisphere irradiance."},
  MeshToonMaterial: {target: "material.toon", engineImport: "material", note: "Untextured diffuse, emission and render state with the r187 smooth threshold. Scene lighting and shadow packets remain renderer-specific."},
  ShadowMaterial: {target: "material.shadow", engineImport: "material", note: "Single directional receiver with fog and depth writes explicitly off. Rebuild multi-light shadows manually."},
  MeshDepthMaterial: {target: "material.custom", engineImport: "material", note: "BasicDepthPacking for standard projected depth on rigid primitives. Review reversed/log depth, deformation and packed shadow passes separately."}
};

// The built-in preview is linear eye depth. Preserve the projected Z/W
// interpolation instead, including on devices with low-precision fragment Z.
const depth = {
  glsl: {
    vertex: "out vec2 clipZW; void main(){ gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); clipZW = gl_Position.zw; }",
    fragment: "in vec2 clipZW; out vec4 outColor; void main(){ outColor = vec4(vec3(0.5 - 0.5 * clipZW.x / clipZW.y), 1.0); }"
  },
  wgsl: {
    vertex: `override a3dZeroToOneProjection: bool = false;
struct DepthPoint { @builtin(position) pos: vec4f, @location(0) zw: vec2f };
@vertex fn vs_main(@location(0) p: vec3f) -> DepthPoint {
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * aura.u_modelMatrix * vec4f(p, 1.0);
  let z = select(0.5 * (clip.z + clip.w), clip.z, a3dZeroToOneProjection);
  return DepthPoint(vec4f(clip.xy, z, clip.w), vec2f(z, clip.w));
}`,
    fragment: "@fragment fn fs_main(@location(0) zw: vec2f) -> @location(0) vec4f { return vec4f(vec3f(1.0 - zw.x / zw.y), 1.0); }"
  }
};

function probe(args: readonly ts.Expression[]): string | null {
  if (args.length > 2) return null;
  const [sh, power] = args;
  const intensity = !power || power.getText() === "undefined" ? 1 : ts.isNumericLiteral(power) ? Number(power.text) : NaN;
  if (!Number.isFinite(intensity)) return null;
  let values: number[] = Array(27).fill(0);
  if (sh && sh.getText() !== "undefined") {
    if (!ts.isCallExpression(sh) || sh.arguments.length !== 1 || !ts.isPropertyAccessExpression(sh.expression) ||
        sh.expression.name.text !== "fromArray" || sh.questionDotToken || sh.expression.questionDotToken ||
        sh.expression.expression.getText() !== "new THREE.SphericalHarmonics3()") return null;
    const arr = sh.arguments[0]!;
    if (!ts.isArrayLiteralExpression(arr) || arr.elements.length !== 27) return null;
    values = arr.elements.map(v => ts.isNumericLiteral(v) ? Number(v.text) :
      ts.isPrefixUnaryExpression(v) && v.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(v.operand) ? -Number(v.operand.text) : NaN);
    if (!values.every(Number.isFinite)) return null;
  }
  return `lights.lightProbe({ sh: ${JSON.stringify(values)}, intensity: ${intensity}, position: [0, 0, 0] })`;
}

export function emitPort(name: string, raw: string): string | null {
  if (!Object.hasOwn(ports, name)) return null;
  const file = ts.createSourceFile("special.ts", `f(${raw})`, ts.ScriptTarget.Latest, true);
  const stmt = file.statements[0];
  if ((file as ts.SourceFile & {parseDiagnostics: readonly ts.Diagnostic[]}).parseDiagnostics.length ||
      !stmt || !ts.isExpressionStatement(stmt) || !ts.isCallExpression(stmt.expression) ||
      stmt.expression.expression.getText() !== "f" || stmt.expression.end !== file.end) return null;
  const args = stmt.expression.arguments;
  if (name === "LightProbe") return probe(args);
  const arg = args[0];
  if (args.length > 1 || (arg && arg.getText() !== "undefined" && !ts.isObjectLiteralExpression(arg))) return null;
  const toon = name === "MeshToonMaterial";
  const shadow = name === "ShadowMaterial";
  const opts: Record<string, unknown> = toon ? { toonCurve: "softThreshold", color: "#ffffff" } : shadow ? {} : {...depth};
  const seen = new Set<string>();
  for (const prop of arg && ts.isObjectLiteralExpression(arg) ? arg.properties : []) {
    if (!ts.isPropertyAssignment(prop) || !(ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))) return null;
    const key = prop.name.text;
    if (seen.has(key)) return null;
    seen.add(key);
    const value = prop.initializer;
    const text = value.getText();
    if (key === "side" && /^[012]$/.test(text)) opts.side = ["front", "back", "double"][Number(text)];
    else if (["depthTest", "depthWrite", "wireframe", "colorWrite"].includes(key) || (toon || shadow) && ["fog", "transparent"].includes(key)) {
      if (text !== "true" && text !== "false") return null;
      opts[key] = text === "true";
    } else if ((toon || shadow) && key === "color" || toon && key === "emissive") {
      if (ts.isNumericLiteral(value) && Number.isInteger(+value.text) && +value.text <= 0xffffff) opts[key] = "#" + (+value.text).toString(16).padStart(6, "0");
      else if (ts.isStringLiteral(value) && /^#[0-9a-f]{6}$/i.test(value.text)) opts[key] = value.text;
      else return null;
    } else if ((toon || shadow) && key === "opacity" || toon && key === "emissiveIntensity") {
      if (!ts.isNumericLiteral(value) || +value.text > (key === "opacity" ? 1 : 1024)) return null;
      opts[key] = +value.text;
    } else if (name !== "MeshDepthMaterial" || key !== "depthPacking" || text !== "3200") return null;
  }
  if (shadow) {
    if (opts.wireframe !== undefined || opts.depthWrite !== false || opts.fog !== false || opts.transparent === false) return null;
    delete opts.depthWrite;
    delete opts.fog;
    delete opts.transparent;
  }
  if (toon) {
    if (opts.transparent === true ? opts.depthWrite !== false : (opts.opacity ?? 1) !== 1) return null;
    if (opts.emissiveIntensity !== undefined) opts.emissive ??= "#000000";
  }
  return `${ports[name]!.target}(${JSON.stringify(opts)})`;
}
