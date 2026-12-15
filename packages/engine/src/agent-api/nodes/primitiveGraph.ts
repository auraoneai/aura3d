import type { ShaderGraphCompileResult, ShaderGraphDocument, ShaderGraphNode } from "@aura3d/rendering/shader-graph";
import { assertAuraCustomMaterialSpec, normalizeCustomUniformValue } from "../materials/customSpec.js";
import { evalOp, type TslOpName, type TslValue } from "./tsl/ir.js";
import type { AuraCustomMaterialSpec, AuraCustomUniformSpec, AuraMaterialSpec } from "./types.js";
import type { ShaderGraphMaterialOptions } from "./shaderGraph.js";
import { shadowFragmentGLSL, shadowFragmentWGSL, SPECIAL_SURFACE_VERTEX_GLSL, SPECIAL_SURFACE_VERTEX_WGSL } from "../materials/shadowSurface.js";

export interface PrimitiveGraph {
  readonly graph: ShaderGraphDocument;
  readonly uniforms: Readonly<Record<string, readonly number[]>>;
  readonly transparent: boolean;
}

// A receiver keeps the native shadow filter. The graph controls the visible fraction
// of its occlusion; a fully lit pixel still contributes zero alpha.
function shadowOutput(compiled: ShaderGraphCompileResult, cutoff: number): string {
  const { fragment, outputTypes } = compiled.material!;
  const { color, opacity, shadowVisibility } = fragment.outputs;
  const gpu = compiled.target === "wgsl";
  const rgba = outputTypes.color === "vec4";
  const rgb = color ? (rgba ? `(${color}).rgb` : color) : gpu ? "vec3<f32>(0.0)" : "vec3(0.0)";
  const alpha = `clamp(${shadowVisibility}, 0.0, 1.0) * clamp(1.0 - visibility, 0.0, 1.0) * (${opacity ?? "1.0"})${rgba ? ` * (${color}).a` : ""}`;
  return [
    gpu ? "let auraGraph_time = aura.u_time;" : "float auraGraph_time = uTime;",
    `${gpu ? "let" : "float"} receiverAlpha = clamp(${alpha}, 0.0, 1.0);`,
    ...(cutoff > 0 ? [`if (receiverAlpha < ${cutoff.toExponential()}) { discard; }`] : []),
    `${gpu ? "return vec4<f32>" : "outColor = vec4"}(${rgb}, receiverAlpha);`
  ].join("\n  ");
}

export function primitiveGraphMaterial(
  options: ShaderGraphMaterialOptions, uniforms: Record<string, AuraCustomUniformSpec>, uniformAliases: Record<string, string>,
  glsl: ShaderGraphCompileResult, wgsl: ShaderGraphCompileResult
): AuraMaterialSpec {
  const { graph } = options;
  if (graph.resources?.some(r => r.kind !== "uniform") || options.storage) throw new Error("Primitive graphs take numeric uniforms only");
  if (graph.outputs?.shadowVisibility) {
    const custom: AuraCustomMaterialSpec = {
      glsl: { vertex: SPECIAL_SURFACE_VERTEX_GLSL, fragment: shadowFragmentGLSL(shadowOutput(glsl, graph.alphaTest ?? 0)) },
      wgsl: { vertex: SPECIAL_SURFACE_VERTEX_WGSL, fragment: shadowFragmentWGSL(shadowOutput(wgsl, graph.alphaTest ?? 0)) },
      uniforms, uniformAliases, transparent: options.transparent ?? true, depthWrite: options.depthWrite ?? false,
      depthTest: options.depthTest, side: options.side, blending: options.blending
    };
    assertAuraCustomMaterialSpec(custom, "material.node");
    return { kind: "custom", custom };
  }
  const values: Record<string, readonly number[]> = Object.create(null);
  for (const r of graph.resources ?? []) {
    const type = r.type;
    if (type !== "f32" && type !== "vec2" && type !== "vec3" && type !== "vec4" && type !== "bool") throw new Error(`Unsupported primitive uniform ${r.name}`);
    const value = normalizeCustomUniformValue(type, options.uniforms?.[r.name], r.name);
    values[r.name] = typeof value === "number" || typeof value === "boolean" ? [Number(value)] : Array.from(value as ArrayLike<number>);
  }
  const transparent = options.transparent ?? !!(graph.outputs?.opacity || wgsl.material?.outputTypes.color === "vec4");
  return { primitiveGraph: { graph, uniforms: values, transparent }, depthTest: options.depthTest, depthWrite: options.depthWrite ?? !transparent };
}

// The native point and billboard programs share draw uniforms across forward,
// depth and clipping passes. Resolve expressions once per draw, never per point.
export function compilePrimitiveControl(spec: PrimitiveGraph, topology: "points" | "sprite", tint: readonly number[] = [1, 1, 1]) {
  const { graph, uniforms } = spec;
  const { pointSize, spriteRotation, color, opacity } = graph.outputs!;
  const control = topology === "points" ? pointSize : spriteRotation;
  if (!control) throw new Error(`Incompatible graph material for ${topology}`);
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const cache = new Map<string, TslValue>();
  let time = 0;
  function read(id: string): TslValue {
    const cached = cache.get(id);
    if (cached) return cached;
    const n: ShaderGraphNode = nodes.get(id)!;
    const type = n.type === "f32" ? "float" : n.type as TslValue["type"];
    const args = n.inputs?.map(read) ?? [];
    let value: readonly number[];
    switch (n.op) {
      case "constant": value = Array.isArray(n.value) ? n.value : [Number(n.value)]; break;
      case "input": value = [time]; break;
      case "uniform": value = uniforms[n.resource!]!; break;
      case "construct": value = args.flatMap(arg => arg.value); break;
      case "swizzle": value = [...n.components!].map(c => args[0]!.value["xyzw".indexOf(c)]!); break;
      default: value = evalOp(n.op === "less" ? "lessThan" : n.op === "greater" ? "greaterThan" : n.op as TslOpName, args, type);
    }
    const result = { type, value };
    cache.set(id, result);
    return result;
  }
  return (seconds: number) => {
    time = seconds;
    cache.clear();
    const sizeOrAngle = read(control).value[0]!;
    const rgb = color ? read(color).value : tint;
    const alpha = (rgb[3] ?? 1) * (opacity ? read(opacity).value[0]! : 1);
    if (![sizeOrAngle, ...rgb, alpha].every(Number.isFinite)) throw new RangeError(`Non-finite ${topology} graph output`);
    const rgba: [number, number, number, number] = [rgb[0]!, rgb[1]!, rgb[2]!, Math.max(0, Math.min(1, alpha))];
    return { sizeOrAngle, rgba };
  };
}
