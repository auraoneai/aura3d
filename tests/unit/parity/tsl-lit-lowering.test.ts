import { describe, expect, it } from "vitest";
import { material, tsl } from "../../../packages/engine/src/agent-api/index.js";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial.js";
import { lowerTslNodeForShaderGraph } from "../../../packages/engine/src/agent-api/nodes/tsl/graphLowering.js";
import { MockRenderDevice } from "../../../packages/rendering/src";

// three.js r187 parity, step 12: a lit node material (normalNode, roughnessNode or metalnessNode set) is built by the
// shader graph adapter, which has operations for the original TSL subset only. Functions added since are rewritten
// from their definitions into those operations, so a lit material can use them. These tests check the rewrite keeps
// each function's value, and which trees a lit material accepts. The rendered check is in
// tests/browser/parity-tsl-webgpu.spec.ts.

type Node = ReturnType<typeof tsl.float>;
const x = (): Node => tsl.uv().x;
const at = (node: Node, value: number): number[] => [...tsl.evaluate(node, { uv: [value, 0.5] }).value];
const lowered = (node: Node): Node => lowerTslNodeForShaderGraph(node) as Node;
/** Every operation name a tree uses. */
function operations(node: Node, seen = new Set<string>(), visited = new Set<Node>()): Set<string> {
  if (visited.has(node)) return seen;
  visited.add(node);
  const d = node.data as { k: string; op?: string; args?: readonly Node[]; src?: Node; uv?: Node; result?: Node };
  if (d.k === "op") seen.add(d.op!);
  for (const child of [...(d.args ?? []), d.src, d.uv, d.result]) if (child) operations(child, seen, visited);
  return seen;
}
/** The operations the shader graph adapter has (packages/engine/src/agent-api/nodes/shaderGraph.ts, TSL_OP). */
const GRAPH_OPERATIONS = new Set(["add", "sub", "mul", "div", "min", "max", "pow", "dot", "cross", "distance", "atan2", "step", "mod", "sin", "cos", "tan", "abs",
  "sign", "sqrt", "exp", "log", "fract", "floor", "ceil", "saturate", "oneMinus", "negate", "normalize", "length", "mix", "smoothstep", "clamp", "select",
  "lessThan", "greaterThan", "equal", "dFdx", "dFdy"]);

describe("tsl rewrite for the shader graph", () => {
  const scalar: readonly [string, (value: Node) => Node, number, number][] = [
    ["asin", (v) => tsl.asin(v), -1, 1], ["acos", (v) => tsl.acos(v), -1, 1], ["atan", (v) => tsl.atan(v), -20, 20],
    ["sinh", (v) => tsl.sinh(v), -4, 4], ["cosh", (v) => tsl.cosh(v), -4, 4], ["tanh", (v) => tsl.tanh(v), -30, 30],
    ["asinh", (v) => tsl.asinh(v), -20, 20], ["acosh", (v) => tsl.acosh(v), 1, 20], ["atanh", (v) => tsl.atanh(v), -0.99, 0.99],
    ["exp2", (v) => tsl.exp2(v), -8, 8], ["log2", (v) => tsl.log2(v), 0.01, 100], ["inverseSqrt", (v) => tsl.inverseSqrt(v), 0.01, 100],
    ["trunc", (v) => tsl.trunc(v), -5, 5], ["round", (v) => tsl.round(v), -5, 5], ["degrees", (v) => tsl.degrees(v), -7, 7], ["radians", (v) => tsl.radians(v), -400, 400]
  ];

  it("each rewritten function keeps its value across its domain and uses only operations the adapter has", () => {
    for (const [name, build, low, high] of scalar) {
      const node = build(x());
      const rewritten = lowered(node);
      expect([...operations(rewritten)].filter((operation) => !GRAPH_OPERATIONS.has(operation)), `${name} leaves operations the adapter lacks`).toEqual([]);
      for (let i = 0; i <= 400; i += 1) {
        const value = low + ((high - low) * i) / 400;
        const expected = at(node, value)[0]!;
        const actual = at(rewritten, value)[0]!;
        expect(Math.abs(actual - expected) / Math.max(1, Math.abs(expected)), `${name}(${value}): ${actual} against ${expected}`).toBeLessThan(1e-12);
      }
    }
  });

  it("round keeps ties-to-even and trunc keeps rounding toward zero", () => {
    const round = lowered(tsl.round(x()));
    for (const [value, expected] of [[0.5, 0], [1.5, 2], [2.5, 2], [3.5, 4], [-0.5, 0], [-1.5, -2], [-2.5, -2], [0.49, 0], [0.51, 1], [-1.2, -1], [7, 7]] as const) {
      expect(at(round, value)[0], `round(${value})`).toBeCloseTo(expected, 12);
    }
    const trunc = lowered(tsl.trunc(x()));
    for (const [value, expected] of [[1.7, 1], [-1.7, -1], [0.2, 0], [-0.2, 0], [3, 3]] as const) expect(at(trunc, value)[0], `trunc(${value})`).toBeCloseTo(expected, 12);
    // tanh stays finite far from zero, where a quotient of exponentials would overflow.
    const tanh = lowered(tsl.tanh(x()));
    expect(at(tanh, 400)[0]).toBe(1);
    expect(at(tanh, -400)[0]).toBe(-1);
  });

  it("reflect, refract and faceForward keep their values, including total internal reflection", () => {
    const incident = (value: Node): Node => tsl.normalize(tsl.vec3(value, -1, 0.2));
    const cases: readonly [string, Node][] = [
      ["reflect", tsl.reflect(tsl.vec3(x(), -0.5, 0.25), tsl.vec3(0, 1, 0))],
      ["refract", tsl.refract(incident(x()), tsl.vec3(0, 1, 0), 0.7)],
      // Past x = 0.89 the incident angle exceeds the critical angle for eta 1.5: the result is the zero vector.
      ["refract with total internal reflection", tsl.refract(incident(x()), tsl.vec3(0, 1, 0), 1.5)],
      ["faceForward", tsl.faceForward(tsl.vec3(0.2, 0.6, 1), tsl.vec3(0, 0, x().sub(0.5)), tsl.vec3(0, 0, 1))]
    ];
    for (const [name, node] of cases) {
      const rewritten = lowered(node);
      expect([...operations(rewritten)].filter((operation) => !GRAPH_OPERATIONS.has(operation)), name).toEqual([]);
      for (const value of [0, 0.1, 0.3, 0.49, 0.51, 0.7, 0.88, 0.9, 1, 1.5]) {
        const expected = at(node, value);
        at(rewritten, value).forEach((component, index) => expect(component, `${name} at ${value}, component ${index}`).toBeCloseTo(expected[index]!, 12));
      }
    }
    expect(at(lowered(cases[2]![1]), 1.5)).toEqual([0, 0, 0]);
  });

  it("comparisons and logic the adapter lacks keep their truth tables", () => {
    const a = (): Node => tsl.greaterThan(x(), 0.3);
    const b = (): Node => tsl.greaterThan(x(), 0.6);
    const flag = (condition: Node): Node => tsl.select(condition, 1, 0);
    const cases: readonly [string, Node][] = [
      ["and", flag(tsl.and(a(), b()))], ["or", flag(tsl.or(a(), b()))], ["not", flag(tsl.not(a()))], ["xor", flag(tsl.xor(a(), b()))],
      ["lessThanEqual", flag(tsl.lessThanEqual(x(), 0.5))], ["greaterThanEqual", flag(tsl.greaterThanEqual(x(), 0.5))], ["notEqual", flag(tsl.notEqual(x(), 0.5))],
      ["equals on a vector", flag(tsl.equals(tsl.floor(tsl.vec2(x().mul(2), x().mul(4))), tsl.vec2(1, 3)))]
    ];
    for (const [name, node] of cases) {
      const rewritten = lowered(node);
      expect([...operations(rewritten)].filter((operation) => !GRAPH_OPERATIONS.has(operation)), name).toEqual([]);
      for (const value of [0.1, 0.3, 0.45, 0.5, 0.55, 0.6, 0.8, 0.95]) expect(at(rewritten, value), `${name} at ${value}`).toEqual(at(node, value));
    }
  });

  it("leaves a tree that needs no rewrite untouched, and keeps uniform nodes the same objects", () => {
    const gain = tsl.uniform(0.5, { name: "uGain" });
    const plain = tsl.sin(x().mul(gain)).mul(0.5).add(0.5);
    expect(lowerTslNodeForShaderGraph(plain)).toBe(plain);
    // A rewritten tree still refers to the caller's uniform node, so its name and value are registered once.
    const rewritten = lowered(tsl.asin(x().mul(gain)));
    const uniforms = new Set<Node>();
    const collect = (node: Node, visited = new Set<Node>()): void => {
      if (visited.has(node)) return;
      visited.add(node);
      const d = node.data as { k: string; args?: readonly Node[]; src?: Node };
      if (d.k === "uniform") uniforms.add(node);
      for (const child of [...(d.args ?? []), d.src]) if (child) collect(child, visited);
    };
    collect(rewritten);
    expect([...uniforms]).toEqual([gain]);
    // A number or a colour string passes through.
    expect(lowerTslNodeForShaderGraph(0.5)).toBe(0.5);
    expect(lowerTslNodeForShaderGraph("#ff0000")).toBe("#ff0000");
    // An Fn that only returns an expression is that expression.
    const fn = tsl.Fn(() => tsl.sin(x()))();
    expect((lowerTslNodeForShaderGraph(fn) as Node).data.k).toBe("op");
  });
});

describe("lit node materials accept the rewritten functions", () => {
  const u = x;
  const lit = (slot: string, node: unknown): ReturnType<typeof material.node> =>
    material.node({ colorNode: tsl.vec3(1, 0.4, 0.2), roughnessNode: tsl.float(0.5), [slot]: node } as never);

  it("builds a lit material with paired GLSL and WGSL for each of them", () => {
    const trees: Record<string, [string, unknown]> = {
      asin: ["roughnessNode", tsl.asin(u())], acos: ["roughnessNode", tsl.acos(u())], atan: ["roughnessNode", tsl.atan(u())],
      sinh: ["roughnessNode", tsl.sinh(u())], cosh: ["roughnessNode", tsl.cosh(u())], tanh: ["roughnessNode", tsl.tanh(u())],
      asinh: ["roughnessNode", tsl.asinh(u())], acosh: ["roughnessNode", tsl.acosh(u().add(1))], atanh: ["roughnessNode", tsl.atanh(u())],
      exp2: ["roughnessNode", tsl.exp2(u())], log2: ["roughnessNode", tsl.log2(u().add(1))], inverseSqrt: ["roughnessNode", tsl.inverseSqrt(u().add(1))],
      trunc: ["roughnessNode", tsl.trunc(u())], round: ["roughnessNode", tsl.round(u())], degrees: ["roughnessNode", tsl.degrees(u())], radians: ["roughnessNode", tsl.radians(u())],
      reflect: ["emissiveNode", tsl.reflect(tsl.normalWorld, tsl.vec3(0, 1, 0))], refract: ["emissiveNode", tsl.refract(tsl.normalWorld, tsl.vec3(0, 1, 0), 0.7)],
      faceForward: ["normalNode", tsl.faceForward(tsl.normalWorld, tsl.positionWorld, tsl.normalWorld)],
      logic: ["roughnessNode", tsl.select(tsl.and(tsl.or(tsl.lessThanEqual(u(), 0.5), tsl.greaterThanEqual(u(), 0.8)), tsl.not(tsl.notEqual(u(), 0.2))), 0.2, 0.9)],
      Fn: ["roughnessNode", tsl.Fn(() => tsl.sin(u()).mul(0.5).add(0.5))()],
      toneMapping: ["emissiveNode", tsl.agxToneMapping(tsl.vec3(tsl.uv(), 0.5))], sRGB: ["emissiveNode", tsl.sRGBTransferOETF(tsl.vec3(tsl.uv(), 0.5))],
      hue: ["emissiveNode", tsl.hue(tsl.vec3(tsl.uv(), 0.5), 1)], rotate: ["emissiveNode", tsl.vec3(tsl.rotate(tsl.uv(), 0.5), 0)]
    };
    for (const [name, [slot, node]] of Object.entries(trees)) {
      const spec = lit(slot, node);
      expect(spec.kind, name).toBe("custom");
      // The graph adapter's lit program, in both languages.
      expect(spec.custom?.glsl.vertex, name).toContain("@aura3d-graph-lighting:metallic-roughness");
      expect(spec.custom?.wgsl?.fragment, name).toContain("@fragment");
      const instance = createCustomShaderMaterial(spec.custom!);
      expect(instance.graphLightingModel, name).toBe("metallic-roughness");
      expect(instance.compile(new MockRenderDevice()).ok, name).toBe(true);
      instance.dispose();
    }
  });

  it("a tree the adapter accepts as written is not rewritten", () => {
    // The rewrite runs only after the adapter refuses a tree, so an accepted tree reaches the adapter as authored.
    // A tree with sin (which the adapter has) and one with the same shape using asin (which it lacks) differ in the
    // authored function only: the first keeps its sin call and gains no rewritten operations.
    const withSin = material.node({ colorNode: tsl.vec3(1, 0.4, 0.2), roughnessNode: tsl.sin(tsl.uv().x).mul(0.5).add(0.5) });
    const withAsin = material.node({ colorNode: tsl.vec3(1, 0.4, 0.2), roughnessNode: tsl.asin(tsl.uv().x).mul(0.5).add(0.5) });
    const count = (source: string | undefined, text: string): number => (source ?? "").split(text).length - 1;
    for (const language of ["glsl", "wgsl"] as const) {
      const sinFragment = withSin.custom?.[language]?.fragment;
      const asinFragment = withAsin.custom?.[language]?.fragment;
      const arctangent = language === "glsl" ? "atan(" : "atan2(";
      // asin is rewritten to atan2(x, sqrt(max(1 - x x, 0))): one more arctangent and one more square root than sin.
      expect(count(asinFragment, arctangent) - count(sinFragment, arctangent), `${language} arctangent calls`).toBe(1);
      expect(count(asinFragment, "sqrt(") - count(sinFragment, "sqrt("), `${language} square roots`).toBe(1);
      expect(count(sinFragment, "sin(") - count(asinFragment, "sin("), `${language} sine calls`).toBe(1);
    }
  });

  it("lowers lit fwidth to the sum of absolute derivatives on both backends", () => {
    const width = tsl.fwidth(u());
    expect(operations(lowered(width))).toEqual(new Set(["add", "abs", "dFdx", "dFdy"]));
    const spec = lit("roughnessNode", width);
    expect(spec.custom?.glsl.fragment).toMatch(/abs\(dFdx\(.+\)\) \+ abs\(dFdy\(/);
    expect(spec.custom?.wgsl?.fragment).toMatch(/abs\(dpdx\(.+\)\) \+ abs\(\(-dpdy\(/);
  });

  it("uses screen-space derivatives for the tangent frame of a lit normal map", () => {
    const spec = lit("normalNode", tsl.normalMap(tsl.vec3(0.5, 0.5, 1)));
    expect(spec.custom?.glsl.fragment).toContain("dFdx(auraGraph_positionWorld)");
    expect(spec.custom?.glsl.fragment).toContain("dFdy(auraGraph_uv0)");
    expect(spec.custom?.wgsl?.fragment).toContain("dpdx(auraGraph_positionWorld)");
    expect(spec.custom?.wgsl?.fragment).toContain("(-dpdy(auraGraph_uv0))");
  });

  it("still names what a lit material cannot express", () => {
    const failure = (slot: string, node: unknown): string => {
      try { lit(slot, node); } catch (error) { return `${(error as Error).name}: ${(error as Error).message.split("\n")[0]}`; }
      return "accepted";
    };
    expect(failure("roughnessNode", tsl.hash(u()))).toMatch(/^ShaderGraphError: legacy-unsupported: TSL operation hash/);
    expect(failure("roughnessNode", tsl.noise(tsl.uv()))).toMatch(/^ShaderGraphError: legacy-unsupported: TSL operation hash/);
    expect(failure("emissiveNode", tsl.mat3(u()).mul(tsl.vec3(1, 1, 1)))).toMatch(/^ShaderGraphError: legacy-unsupported: node type mat3/);
    expect(failure("emissiveNode", tsl.vec3(tsl.screenUV, 0))).toMatch(/^ShaderGraphError: legacy-unsupported: TSL accessor screenCoordinate/);
    expect(failure("emissiveNode", tsl.vertexColor().rgb)).toMatch(/^ShaderGraphError: legacy-unsupported: TSL accessor vertexColor/);
    expect(failure("roughnessNode", tsl.Fn(() => { const value = u().toVar(); return value; })())).toMatch(/^ShaderGraphError: legacy-unsupported: TSL call nodes/);
  });
});
