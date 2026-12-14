import ts from "typescript";

/**
 * Constructor ports for r187 post chains. A port is a scene node, a pass
 * descriptor, or a chain entry. The caller rejects imperative pass mutations
 * and composer ownership. Never evaluate options or discard user expressions.
 */
type Port = { target: string; engineImport: string; note: string };
const shader = (note: string): Port => ({ target: "effects.shaderPass", engineImport: "effects", note });
export const ports: Record<string, Port> = {
  ShaderPass: shader("Use an inline fullscreen shader with a null input sampler, numeric uniforms and a pass-through vertex stage. Other materials and mutable uniforms require a manual port."),
  DotScreenPass: shader("Use a pixel-space Vector2 center and literal angle and scale. Add the resulting pass to effects.chain."),
  FilmPass: shader("Use literal intensity and grayscale. Add the pass to the linear chain at the same elapsed time."),
  TexturePass: shader("Use a migrated live 2D texture and literal opacity. The pass composites into the chain color."),
  LUTPass: shader("Use { lut: texture, intensity } with a live cubic 3D LUT and literal intensity."),
  BloomPass: shader("Use one unmasked Gaussian BloomPass per chain with literal strength, matching kernel size and sigma. Insert the returned pass group in effects.chain."),
  SavePass: {
    target: "effects.pass.save", engineImport: "effects",
    note: "A single default SavePass stores the current image as SavePass.rt in effects.chain. Use named reads for consumers. External render targets require a manual port."
  },
  ClearMaskPass: {
    target: "effects.clearMask", engineImport: "effects",
    note: "End the current native post mask with effects.clearMask(). Migrate the opening stencil mask to a texture first."
  },
  LensflareElement: {
    target: "lights.lensFlare", engineImport: "",
    note: "Use the descriptor in lights.lensFlare({ elements: [...] }). Supply a live texture, pixel size, normalized distance and default white tint."
  }
};

const numeric = /^[+-]?(?:0|[1-9]\d*)(?:\.\d*)?(?:[Ee][+-]?\d+)?$|^[+-]?\.\d+(?:[Ee][+-]?\d+)?$/;
function literal(raw: string | undefined, fallback: number): number {
  return raw === undefined || raw === "undefined" ? fallback : numeric.test(raw) ? Number(raw) : NaN;
}
const reference = (s: string | undefined): s is string =>
  !!s && /^[a-zA-Z_$][\w$]*$/.test(s) && !/^(?:null|true|false|undefined|NaN|Infinity|this)$/.test(s);
const list = (raw: string): string[] => raw ? raw.split(",").map((arg) => arg.trim()) : [];
const pass = (glsl: string, fields: string): string =>
  `effects.shaderPass({ glsl: ${JSON.stringify(glsl)}, ${fields} })`;

// Native dotScreen uses a fixed pattern center. Anchor the two axes in input
// pixels instead and retain signed HDR values, including translucent alpha.
const dots = `
uniform vec2 u_origin;
uniform float u_radians;
uniform float u_frequency;
void main() {
  vec4 inputColor = texture(u_color, v_uv);
  vec2 delta = v_uv * vec2(textureSize(u_color, 0)) - u_origin;
  vec2 axis = vec2(cos(u_radians), sin(u_radians));
  vec2 waves = sin(u_frequency * vec2(dot(delta, vec2(axis.x, -axis.y)), dot(delta, axis.yx)));
  float ink = dot(inputColor.rgb, vec3(10.0 / 3.0)) + 4.0 * waves.x * waves.y - 5.0;
  outColor = vec4(vec3(ink), inputColor.a);
}`;

// Match the r187 UV/time noise distribution. The engine film preset uses
// screen-space grain and scan lines and would change the source behavior.
const film = `
uniform float u_gain;
uniform float u_mono;
void main() {
  vec4 src = texture(u_color, v_uv);
  vec2 sampleAt = fract(v_uv + vec2(u_time));
  float phase = mod(dot(sampleAt, vec2(12.9898, 78.233)), 3.141592653589793);
  float grain = fract(43758.5453 * sin(phase));
  vec3 graded = src.rgb * (1.0 + u_gain * min(1.0, grain + 0.1));
  float y = dot(graded, vec3(0.2126, 0.7152, 0.0722));
  outColor = vec4(mix(graded, vec3(y), u_mono), src.a);
}`;

// TexturePass disables blending for an opaque pass. Otherwise the copy
// shader scales all four components before straight-alpha blending.
const texture = `
uniform sampler2D u_overlay;
uniform float u_opacity;
void main() {
  vec4 bg = texture(u_color, v_uv);
  vec4 fg = texture(u_overlay, v_uv) * u_opacity;
  vec4 composite = vec4(fg.rgb * fg.a, fg.a) + bg * (1.0 - fg.a);
  outColor = u_opacity < 1.0 ? composite : fg;
}`;

const lut = `
uniform sampler3D u_table;
uniform float u_mix;
void main() {
  vec4 original = texture(u_color, v_uv);
  float side = float(textureSize(u_table, 0).x);
  vec3 coordinate = (original.rgb * (side - 1.0) + vec3(0.5)) / side;
  vec3 mapped = texture(u_table, coordinate).rgb;
  outColor = vec4(mix(original.rgb, mapped, u_mix), original.a);
}`;

function lutPort(raw: string): string | null {
  if (!raw.startsWith("{") || !raw.endsWith("}")) return null;
  const fields = new Map<string, string>();
  for (const part of list(raw.slice(1, -1).trim().replace(/,$/, ""))) {
    const [key, value, ...rest] = part.split(":").map((s) => s.trim());
    if ((key !== "lut" && key !== "intensity") || fields.has(key) || rest.length) return null;
    fields.set(key, value ?? key);
  }
  const input = fields.get("lut");
  const intensity = literal(fields.get("intensity"), 1);
  if (!reference(input) || !Number.isFinite(intensity)) return null;
  return pass(lut, `textures: { u_table: ${input} }, uniforms: { u_mix: ${intensity} }`);
}

function dotPort(raw: string): string | null {
  let center = "[0.5, 0.5]";
  const vector = /^new\s+(?:THREE\.)?Vector2\s*\(([^()]*)\)\s*(?:,|$)/.exec(raw);
  let args: string[];
  if (vector) {
    const xy = list(vector[1]!.trim());
    const x = literal(xy[0], 0), y = literal(xy[1], 0);
    if (xy.length > 2 || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    center = `[${x}, ${y}]`;
    args = list(raw.slice(vector[0].length).trim());
  } else {
    args = list(raw);
    const point = args.shift();
    if (point !== undefined && point !== "undefined") {
      if (!reference(point)) return null;
      center = `[${point}.x, ${point}.y]`;
    }
  }
  const angle = literal(args[0], 1.57), scale = literal(args[1], 1);
  if (args.length > 2 || !Number.isFinite(angle) || !Number.isFinite(scale)) return null;
  return pass(dots, `uniforms: { u_origin: ${center}, u_radians: ${angle}, u_frequency: ${scale} }`);
}

const combine = `
uniform sampler2D u_blurred;
uniform float u_gain;
void main() {
  vec4 contribution = texture(u_blurred, v_uv) * u_gain;
  outColor = texture(u_color, v_uv) + vec4(contribution.rgb * contribution.a, contribution.a);
}`;

// BloomPass has a fixed 1/512 UV stride, independent of the output size.
// Unroll at migration time since custom pass uniform arrays have four lanes.
function bloomPort(args: string[]): string | null {
  const gain = literal(args[0], 1), size = literal(args[1], 25), sigma = literal(args[2], 4);
  if (args.length > 3 || !Number.isFinite(gain) || !Number.isFinite(sigma) || sigma <= 0 ||
      size !== Math.min(25, 2 * Math.ceil(3 * sigma) + 1)) return null;
  const radius = (size - 1) / 2;
  const kernel = Array.from({ length: size }, (_, i) => Math.exp(-0.5 * ((i - radius) / sigma) ** 2));
  const sum = kernel.reduce((a, b) => a + b, 0);
  const taps = kernel.map((v, i) => `  total += texture(u_color, v_uv + u_step * ${i - radius}.0) * ${(v / sum).toExponential(16)};`);
  const blur = ["uniform vec2 u_step;", "void main() {", "  vec4 total = vec4(0.0);", ...taps, "  outColor = total;", "}"].join("\n");
  return `[${[
    pass(blur, 'uniforms: { u_step: [0.001953125, 0] }, saveAs: "bloomH", swap: false'),
    pass(blur, 'uniforms: { u_step: [0, 0.001953125] }, source: "bloomH", saveAs: "bloomV", swap: false'),
    pass(combine, `uniforms: { u_gain: ${gain} }, reads: { u_blurred: "bloomV" }`)
  ].join(", ")}]`;
}

/** Accept data, never arbitrary JS. Getters, spreads and template substitutions can have side effects. */
function fields(node: ts.Expression | undefined): Map<string, ts.Expression> | null {
  if (!node || !ts.isObjectLiteralExpression(node)) return null;
  const values = new Map<string, ts.Expression>();
  for (const property of node.properties) {
    if (!ts.isPropertyAssignment(property) || (!ts.isIdentifier(property.name) && !ts.isStringLiteral(property.name))) return null;
    const key = property.name.text;
    if (key === "__proto__" || values.has(key)) return null;
    values.set(key, property.initializer);
  }
  return values;
}

/** Literal fullscreen shaders use the engine's color and UV bindings.
 * Keep the fragment math intact, and refuse macros, alternate varyings,
 * custom vertex transforms and unbound or nonnumeric uniforms. */
function shaderPort(raw: string): string | null {
  const source = ts.createSourceFile("inline.ts", `pass(${raw})`, ts.ScriptTarget.Latest, true);
  const first = source.statements[0];
  if ((source as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics?.length ||
      source.statements.length !== 1 || !first || !ts.isExpressionStatement(first) || !ts.isCallExpression(first.expression)) return null;
  const [object, sampler, ...extra] = first.expression.arguments;
  const name = sampler && ts.isStringLiteralLike(sampler) ? sampler.text : sampler ? "" : "tDiffuse";
  const options = fields(object);
  if (!/^[a-zA-Z_]\w*$/.test(name) || extra.length || options?.size !== 3) return null;
  const uniforms = fields(options.get("uniforms"));
  const vertex = options.get("vertexShader"), fragment = options.get("fragmentShader");
  if (!vertex || !fragment || !ts.isStringLiteralLike(vertex) || !ts.isStringLiteralLike(fragment) || !uniforms) return null;
  const body = vertex.text.replace(/\s/g, "");
  if (!/^varyingvec2vUv;voidmain\(\)\{vUv=uv;gl_Position=(?:projectionMatrix\*modelViewMatrix\*)?vec4\(position,1(?:\.0)?\);\}$/.test(body)) return null;
  let glsl = fragment.text;
  if (/#|\/\*|\/\/|\b(?:u_color|v_uv|u_depthLinear|u_normal|u_reactive|u_velocity|u_time|u_texelSize|outColor|precision|gl_FragCoord|gl_FragDepth|gl_FragData|discard)\b/.test(glsl)) return null;
  const declarations = new Map<string, string>();
  const input = fields(uniforms.get(name));
  if (input?.size !== 1 || input.get("value")?.kind !== ts.SyntaxKind.NullKeyword) return null;
  const values: Record<string, number | number[]> = {};
  const varying = /\bvarying\s+vec2\s+vUv\s*;/;
  if (!varying.test(glsl)) return null;
  glsl = glsl.replace(varying, "").replace(/\buniform\s+(float|vec[234]|sampler2D)\s+([A-Za-z_]\w*)\s*;/g, (decl, type, key) => {
    if (declarations.has(key)) return decl;
    declarations.set(key, type);
    return "";
  });
  if (/\b(?:varying|uniform|sampler2D)\b/.test(glsl) || !/\bgl_FragColor\s*=/.test(glsl)
    || declarations.get(name) !== "sampler2D" || declarations.size !== uniforms.size) return null;
  const header: string[] = [];
  for (const [key, value] of uniforms) {
    if (key === name) continue;
    const type = declarations.get(key);
    const field = fields(value);
    const init = field?.get("value");
    if (field?.size !== 1 || !init || !type || type === "sampler2D") return null;
    if (type === "float") {
      const n = literal(init.getText(source), NaN);
      if (!Number.isFinite(n)) return null;
      values[key] = n;
    } else {
      if (!ts.isArrayLiteralExpression(init) || init.elements.length !== Number(type.slice(-1))) return null;
      const vector = init.elements.map((item) => literal(item.getText(source), NaN));
      if (!vector.every(Number.isFinite)) return null;
      values[key] = vector;
    }
    header.push(`uniform ${type} ${key};`);
  }
  const adapted = glsl.replace(/\b[A-Za-z_]\w*\b/g, (token) =>
    token === name ? "u_color" : token === "vUv" ? "v_uv" : token === "gl_FragColor" ? "outColor" : token === "texture2D" ? "texture" : token);
  if (!/\btexture\s*\(\s*u_color\s*,/.test(adapted)) return null;
  return pass([...header, adapted].join("\n"), `uniforms: ${JSON.stringify(values)}`);
}

export function emitPort(construct: string, args: string): string | null {
  const raw = args.trim().replace(/,$/, "").trim();
  const parts = list(raw);
  switch (construct) {
    case "ClearMaskPass": return raw ? null : "effects.clearMask()";
    case "ShaderPass": return shaderPort(raw);
    case "SavePass": return raw && raw !== "undefined" ? null : 'effects.pass.save({ as: "SavePass.rt" })';
    case "LUTPass": return lutPort(raw);
    case "DotScreenPass": return dotPort(raw);
    case "BloomPass": return bloomPort(parts);
    case "FilmPass": {
      const intensity = literal(parts[0], 0.5);
      const mono = parts[1] ?? "false";
      if (parts.length > 2 || !Number.isFinite(intensity) || !["true", "false", "undefined"].includes(mono)) return null;
      return pass(film, `uniforms: { u_gain: ${intensity}, u_mono: ${mono === "true" ? 1 : 0} }`);
    }
    case "TexturePass": {
      const opacity = literal(parts[1], 1);
      if (parts.length > 2 || !reference(parts[0]) || !(opacity >= 0 && opacity <= 1)) return null;
      return pass(texture, `textures: { u_overlay: ${parts[0]} }, uniforms: { u_opacity: ${opacity} }`);
    }
    case "LensflareElement": {
      const size = literal(parts[1], 1), distance = literal(parts[2], 0);
      if (parts.length > 3 || !reference(parts[0]) || !Number.isFinite(size) || size <= 0 || !(distance >= 0 && distance <= 1)) return null;
      return `({ texture: ${parts[0]}, size: ${size}, distance: ${distance} })`;
    }
    default: return null;
  }
}
