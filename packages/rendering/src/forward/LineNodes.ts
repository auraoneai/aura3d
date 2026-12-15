import type { ShaderSources } from "../RenderDevice";

// Structural TSL inputs keep the renderer independent of the engine package.
// Restored scene graphs are plain data, so no class/prototype checks here.
interface Expression { readonly type: string; readonly data: unknown }
export interface LineNodeGraph {
  readonly positionNode?: Expression;
  readonly lineDistanceNode?: Expression;
  readonly widthNode?: Expression;
  readonly fragmentNode?: Expression;
  /** RGB or RGBA tint, mutually exclusive with fragmentNode. */
  readonly colorNode?: Expression;
  readonly dashSizeNode?: Expression;
  readonly gapSizeNode?: Expression;
  readonly dashScaleNode?: Expression;
  readonly dashOffsetNode?: Expression;
  readonly opacityNode?: Expression;
  readonly alphaTest?: number;
}

type Stage = "position" | "distance" | "width" | "fragment";
const operators = new Map([["add", "+"], ["sub", "-"], ["mul", "*"], ["div", "/"]]);
const functions = new Set(["sin", "cos", "tan", "abs", "floor", "ceil", "fract", "sqrt", "exp", "log", "sign",
  "min", "max", "smoothstep", "step", "clamp", "mix", "pow", "normalize", "length", "dot", "distance", "cross"]);

function literal(value: number): string {
  if (!Number.isFinite(Math.fround(value)) || typeof value !== "number") throw new Error("Invalid line node constant");
  return Number.isInteger(value) && Math.abs(value) < 1e21 ? value + ".0" : String(value);
}

function expression(root: Expression, stage: Stage, gpu: boolean): string {
  const typename = (t: string) => {
    if (t === "float") return gpu ? "f32" : t;
    if (t === "vec2" || t === "vec3" || t === "vec4") return gpu ? t + "f" : t;
    throw new Error("Line nodes require floating point scalars or vectors");
  };
  let count = 0;
  const visit = (node: Expression): string => {
    if (++count > 256) throw new Error("Line node expression exceeds 256 operations");
    const type = typename(node.type);
    const d = node.data as { k: string; name: string; value: number[]; src: Expression; comps: string; op: string; args: Expression[] };
    if (d.k === "const") {
      if (!Array.isArray(d.value) || d.value.length !== (node.type === "float" ? 1 : Number(node.type[3]))) throw new Error("Invalid line constant size");
      return type + "(" + d.value.map(literal).join(", ") + ")";
    }
    if (d.k === "builtin") {
      if (d.name === "time") return gpu ? "aura.u_lineTime" : "u_lineTime";
      if (d.name === "positionLocal" && stage !== "fragment") return "linePoint";
      if (d.name === "uv") return typename("vec2") + "(lineArc, lineEdge)";
      if (d.name === "vertexColor" && stage === "fragment") return gpu ? "color" : "v_lineColor";
    }
    if (d.k === "swizzle" && typeof d.comps === "string" && /^[xyzw]{1,4}$/.test(d.comps)) return "(" + visit(d.src) + ")." + d.comps;
    if (d.k === "construct") return type + "(" + d.args.map(visit).join(", ") + ")";
    if (d.k === "op") {
      const target = d.args.find(a => a.type !== "float")?.type ?? node.type;
      const args = d.args.map(a => a.type === "float" && target !== "float" ? typename(target) + "(" + visit(a) + ")" : visit(a));
      if (args.some(a => a.length > 16384)) throw new Error("Line node expression exceeds 16 KiB");
      const [a, b] = args;
      const operator = operators.get(d.op);
      if (operator) return "(" + a + " " + operator + " " + b + ")";
      if (d.op === "distance" && gpu) return `length(${a} - ${b})`;
      if (functions.has(d.op)) return d.op + "(" + args.join(", ") + ")";
      if (d.op === "saturate") return `clamp(${a}, ${type}(0.0), ${type}(1.0))`;
      if (d.op === "oneMinus") return `(${type}(1.0) - ${a})`;
      if (d.op === "negate") return `(-${a})`;
      if (d.op === "mod") return gpu ? `(${a} - ${b} * floor(${a} / ${b}))` : `mod(${a}, ${b})`;
    }
    throw new Error(`Unsupported line ${stage} node: ${d.op ?? d.name ?? d.k}`);
  };
  return visit(root);
}

function emit(graph: LineNodeGraph, gpu: boolean) {
  const slot = (node: Expression | undefined, stage: Stage, fallback: string, expected: string) => {
    if (node === undefined) return fallback;
    if (node.type !== expected) throw new Error(`Line ${stage} node requires ${expected}`);
    return expression(node, stage, gpu);
  };
  const vec4 = gpu ? "vec4f" : "vec4";
  const position = slot(graph.positionNode, "position", "linePoint", "vec3");
  const width = slot(graph.widthNode, "width", gpu ? "aura.u_lineWidth" : "u_lineWidth", "float");
  const arc = slot(graph.lineDistanceNode, "distance", "lineArc", "float");
  if (graph.fragmentNode && graph.colorNode) throw new Error("Choose either colorNode or fragmentNode");
  const color = graph.colorNode ?? graph.fragmentNode;
  const rgba = color?.type === "vec4";
  const tint = slot(color, "fragment", gpu ? "vec3f(1.0)" : "vec3(1.0)", rgba ? "vec4" : "vec3");
  const opacity = slot(graph.opacityNode, "fragment", "1.0", "float");
  const mask = graph.alphaTest ?? 0;
  if (!(mask >= 0 && mask <= 1)) throw new Error("Line alphaTest requires a value in [0, 1]");
  const vertex = gpu ? `
fn linePosition(linePoint: vec3f, lineArc: f32, lineEdge: f32) -> vec3f { return ${position}; }
fn lineDistance(linePoint: vec3f, lineArc: f32, lineEdge: f32) -> f32 { return ${arc}; }
fn lineWidth(linePoint: vec3f, lineArc: f32, lineEdge: f32) -> f32 { return max(0.0, ${width}); }
` : `
uniform float u_lineTime;
vec3 linePosition(vec3 linePoint, float lineArc, float lineEdge) { return ${position}; }
float lineDistance(vec3 linePoint, float lineArc, float lineEdge) { return ${arc}; }
float lineWidth(vec3 linePoint, float lineArc, float lineEdge) { return max(0.0, ${width}); }
`;
  const dash = (["DashSize", "GapSize", "DashScale", "DashOffset"] as const).map(name => {
    const key = name === "GapSize" ? "gapSizeNode" : name === "DashScale" ? "dashScaleNode" : name === "DashOffset" ? "dashOffsetNode" : "dashSizeNode";
    const value = slot(graph[key], "fragment", (gpu ? "aura." : "") + "u_line" + name, "float");
    return (gpu ? "let" : "float") + " node" + name + " = " + (name.endsWith("Size") ? "max(0.0, " + value + ")" : value) + ";";
  });
  const fragment = `
  ${gpu ? "let lineArc = distance" : "float lineArc = v_lineDistance"};
  ${dash.join("\n  ")}
  ${gpu ? "let lineTint" : "vec4 lineTint"} = ${rgba ? tint : vec4 + "(" + tint + ", 1.0)"};
  ${gpu ? "let lineResult = aura.u_baseColor * color" : "vec4 lineResult = u_baseColor * v_lineColor"} * ${vec4}(lineTint.rgb, clamp(lineTint.a * ${opacity}, 0.0, 1.0));
  if (lineResult.a <= 0.0 || lineResult.a < ${literal(mask)}) { discard; }
`;
  if (vertex.length + fragment.length > 32768) throw new Error("Line node program exceeds 32 KiB");
  return { vertex, fragment };
}

export function compileLineNodes(graph: LineNodeGraph) {
  const slots = ["positionNode", "lineDistanceNode", "widthNode", "fragmentNode", "colorNode", "dashSizeNode", "gapSizeNode", "dashScaleNode", "dashOffsetNode", "opacityNode", "alphaTest"];
  for (const key of Object.keys(graph)) if (!slots.includes(key)) throw new Error("Unsupported line node slot: " + key);
  const gl = emit(graph, false);
  const wg = emit(graph, true);
  return Object.freeze({ gl: Object.freeze(gl), wg: Object.freeze(wg), key: JSON.stringify([gl, wg]) });
}
export type LineProgram = ReturnType<typeof compileLineNodes>;

function replace(source: string, anchor: string, replacement: string): string {
  if (source.split(anchor).length !== 2) throw new Error("Line shader contract changed at " + anchor);
  return source.replace(anchor, () => replacement);
}

/** Apply after clipping and depth specialization so both passes use exactly the same mask. */
export function applyLineNodes(source: ShaderSources, program?: LineProgram): ShaderSources {
  if (!program) return source;
  if (!source.webgpu || !source.portableBindings) throw new Error("Line graph needs paired shader stages");
  const { gl, wg } = program;
  const vertex = (s: string, gpu: boolean) => {
    // Geometry.screenSpaceLineSegments emits four indexed vertices per edge.
    // Location 7 follows the three optional clipping varyings at 4..6.
    if (gpu) {
      s = replace(s, "struct LineOut {", "struct LineOut {\n  @location(7) @interpolate(flat) edgeIndex: f32,");
      s = replace(s, "@vertex fn vs_main(", "@vertex fn vs_main(@builtin(vertex_index) vertexIndex: u32, ");
      s = replace(s, "var out: LineOut;", "var out: LineOut;\n  let lineEdge = f32(vertexIndex / 4u);\n  out.edgeIndex = lineEdge;");
    } else {
      s = replace(s, "void main() {", "flat out float v_lineEdge;\nvoid main() {\n  float lineEdge = float(gl_VertexID / 4);\n  v_lineEdge = lineEdge;");
    }
    const entry = gpu ? "@vertex fn vs_main(" : "void main() {";
    const start = gpu ? "lineStart" : "a_lineStart";
    const end = gpu ? "lineEnd" : "a_lineEnd";
    const point = gpu ? "position" : "a_position";
    const distance = gpu ? "distance" : "a_lineDistance";
    const other = gpu ? "otherDistance" : "a_lineOtherDistance";
    const width = gpu ? "aura.u_lineWidth" : "u_lineWidth";
    const anchor = gpu ? "let along = corner.y;" : "float along = a_lineCorner.y;";
    const [prefix, body] = s.split(anchor);
    if (!prefix || !body) throw new Error("Missing line expansion");
    const expanded = body.replaceAll(gpu ? "vec4f(lineStart," : "vec4(a_lineStart,", gpu ? "vec4f(nodeStart," : "vec4(nodeStart,")
      .replaceAll(gpu ? "vec4f(lineEnd," : "vec4(a_lineEnd,", gpu ? "vec4f(nodeEnd," : "vec4(nodeEnd,")
      .replaceAll(gpu ? "vec4f(position," : "vec4(a_position,", gpu ? "vec4f(nodePoint," : "vec4(nodePoint,")
      .replaceAll(width, "nodeWidth")

      .replaceAll(`mix(${distance}, ${other}, along)`, "nodeDistanceStart")
      .replaceAll(`mix(${other}, ${distance}, along)`, "nodeDistanceEnd");
    const scalar = gpu ? "let" : "float";
    const vector = gpu ? "let" : "vec3";
    const cut = gpu ? "let t = mix(startT, endT, along);" : "float t = mix(startT, endT, along);";
    const interpolated = replace(expanded, cut, cut + `
  ${scalar} nodeWidth = mix(lineWidth(${start}, rawStart, lineEdge), lineWidth(${end}, rawEnd, lineEdge), t);`);
    return replace(prefix, entry, (gpu ? wg.vertex : gl.vertex) + entry) + anchor + `
  ${scalar} rawStart = mix(${distance}, ${other}, along);
  ${scalar} rawEnd = mix(${other}, ${distance}, along);
  ${vector} nodeStart = linePosition(${start}, rawStart, lineEdge);
  ${vector} nodeEnd = linePosition(${end}, rawEnd, lineEdge);
  ${vector} nodePoint = linePosition(${point}, ${distance}, lineEdge);
  ${scalar} nodeDistanceStart = lineDistance(${start}, rawStart, lineEdge);
  ${scalar} nodeDistanceEnd = lineDistance(${end}, rawEnd, lineEdge);
` + interpolated;
  };
  const g = "if (u_lineDashSize > 0.0)";
  const w = "if (aura.u_lineDashSize > 0.0)";
  const dashBody = (s: string, anchor: string) => {
    const start = s.indexOf(anchor);
    if (start < 0) throw new Error("Missing line dash mask");
    return s.slice(0, start) + s.slice(start).replace(/(?:aura\.)?u_line(DashSize|GapSize|DashScale|DashOffset)/g, "node$1");
  };
  const mask = "if (nodeDashSize > 0.0)";
  const fragment = replace(replace(dashBody(source.fragment, g), "uniform vec4 u_baseColor;", "uniform vec4 u_baseColor;\nuniform float u_lineTime;\nflat in float v_lineEdge;"), mask, "float lineEdge = v_lineEdge;\n" + gl.fragment + mask)
    .replace("outColor = u_baseColor * v_lineColor * vec4(1.0, 1.0, 1.0, coverage);", "outColor = lineResult * vec4(1.0, 1.0, 1.0, coverage);");
  const nativeFragment = replace(dashBody(source.webgpu.fragment, w), mask, wg.fragment + mask)
    .replace("@fragment fn fs_main(", "@fragment fn fs_main(@location(7) @interpolate(flat) lineEdge: f32, ")
    .replace("return aura.u_baseColor * color * vec4f(1.0, 1.0, 1.0, coverage);", "return lineResult * vec4f(1.0, 1.0, 1.0, coverage);");
  return {
    ...source, label: source.label + ":nodes",
    vertex: vertex(source.vertex, false), fragment,
    webgpu: { ...source.webgpu, vertex: vertex(source.webgpu.vertex, true), fragment: nativeFragment },
    portableBindings: [...source.portableBindings, { name: "u_lineTime", kind: "float" }]
  };
}
