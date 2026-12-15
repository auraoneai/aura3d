import { compileShaderGraph, type ShaderGraphNode, type ShaderGraphTarget } from "./ShaderGraphCompiler";

/**
 * Pure raymarch transfer function, evaluated at each unclipped midpoint.
 * The predefined node IDs are position (unit cube vec3), density (source
 * scalar f32), gradient (source units per unit cube vec3), stepLength (f32)
 * and transmittance (remaining light before this step, f32). Return a vec4
 * of straight linear RGB and nonnegative extinction per unit distance.
 * The renderer applies density scaling and Beer-Lambert integration.
 */
export interface VolumeSampleGraph {
  readonly nodes: readonly ShaderGraphNode[];
  readonly output: string;
}

const parameters = [
  { name: "position", type: "vec3" }, { name: "density", type: "f32" },
  { name: "gradient", type: "vec3" }, { name: "stepLength", type: "f32" },
  { name: "transmittance", type: "f32" }
] as const;

/** @internal Generate only compiler-validated declarations and a fixed call site. */
export function compileVolumeSample(graph: VolumeSampleGraph, target: ShaderGraphTarget) {
  if (!Array.isArray(graph?.nodes) || graph.nodes.length > 128) {
    throw new RangeError("Volume sample graph requires at most 128 nodes");
  }
  const nodes: ShaderGraphNode[] = parameters.map(({ name, type }) => ({ id: name, name, type, op: "parameter" }));
  const compiled = compileShaderGraph({
    version: 1, stage: "material", nodes: [],
    functions: [{ name: "volumeSample", parameters, nodes: [...nodes, ...graph.nodes], output: graph.output, returnType: "vec4" }]
  }, target);
  const declarations = compiled.material!.fragment.declarations!.join("\n");
  const wgsl = target === "wgsl";
  const vec = wgsl ? "vec3<f32>" : "vec3";
  const binding = wgsl ? "let" : "vec3";
  const dimensions = wgsl ? "aura.u_dimensions" : "vec3(u_dimensions)";
  // Use the actual clipped interval at borders, including singleton axes.
  const gradient = graph.nodes.some(node => node.inputs?.includes("gradient") || (node.op === "parameter" && node.name === "gradient"));
  const offsets = ["x", "y", "z"].map((axis, index) => {
    const direction = [0, 1, 2].map(i => i === index ? "1.0" : "0.0").join(", ");
    const offset = `${vec}(${direction}) * voxelSpacing.${axis}`;
    return `(scalarAt(point + ${offset}) - scalarAt(point - ${offset})) / gradientSpan.${axis}`;
  });
  const setup = gradient ? `
      ${binding} voxelSpacing = ${vec}(1.0) / max(${dimensions} - ${vec}(1.0), ${vec}(1.0));
      ${binding} gradientSpan = min(point + voxelSpacing, ${vec}(1.0)) - max(point - voxelSpacing, ${vec}(0.0));
      ${binding} volumeGradient = ${vec}(${offsets.join(",\n        ")});` : "";
  const sample = `${setup}
      ${wgsl ? "let" : "vec4"} color = auraGraph_fn_vvolumeSample(point, scalarAt(point), ${gradient ? "volumeGradient" : vec + "(0.0)"}, stepSize, 1.0 - result.a);
      ${wgsl ? "let" : "float"} alpha = 1.0 - exp(-max(color.a, 0.0) * stepSize * ${wgsl ? "aura." : ""}u_density);`;
  return { declarations, sample };
}
