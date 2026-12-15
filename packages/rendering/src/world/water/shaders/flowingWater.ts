import type { PortableShaderBinding } from "../../../RenderDevice.js";

type Input<K extends PortableShaderBinding["kind"]> = { readonly name: string; readonly kind: K };

/** The two normal layers share a clock and a world-space velocity. The current
 * field can cover a whole river while the finer normal tiles repeat inside it. */
export interface FlowingWaterNode {
  readonly kind: "flowingWater";
  readonly periodSeconds: number;
  readonly directionVelocity: Input<"vec2">;
  readonly mapEnabledAndSpeed: Input<"vec2">;
  readonly flowMap: Input<"texture2d">;
  readonly flowSize: Input<"float">;
  readonly detailSize: Input<"float">;
  readonly normals: readonly [Input<"texture2d">, Input<"texture2d">];
}

export const flowingWater: FlowingWaterNode = {
  kind: "flowingWater",
  periodSeconds: 4,
  directionVelocity: { name: "u_flow0", kind: "vec2" },
  mapEnabledAndSpeed: { name: "u_flow1", kind: "vec2" },
  flowMap: { name: "u_flowMap", kind: "texture2d" },
  flowSize: { name: "u_flowMapSize", kind: "float" },
  detailSize: { name: "u_detailSize", kind: "float" },
  normals: [{ name: "u_normal0", kind: "texture2d" }, { name: "u_normal1", kind: "texture2d" }]
};

export function flowBindings(node: FlowingWaterNode) {
  return [node.directionVelocity, node.mapEnabledAndSpeed, node.flowMap, node.flowSize, node.detailSize, ...node.normals];
}

/** Positive velocity translates features forward, so sample coordinates move back.
 * Each wrapping phase has zero weight and zero weight derivative at its seam. */
export function lowerFlowingWater(node: FlowingWaterNode, language: "glsl" | "wgsl"): string {
  if (!Number.isFinite(node.periodSeconds) || node.periodSeconds <= 0) throw new RangeError("Invalid water flow period");
  const period = Number.isInteger(node.periodSeconds) ? `${node.periodSeconds}.0` : String(node.periodSeconds);
  const wg = language === "wgsl";
  const uniform = (input: Input<"float" | "vec2">) => (wg ? "aura." : "") + input.name;
  const sample = ({ name }: Input<"texture2d">, uv: string) => wg
    ? `textureSampleLevel(${name}Texture, ${name}Sampler, ${uv}, 0.0)` : `textureLod(${name}, ${uv}, 0.0)`;
  const declarations = wg ? "" : flowBindings(node).map(({ kind, name }) =>
    `uniform ${kind === "texture2d" ? "highp sampler2D" : kind} ${name};`).join("\n");
  const v2 = wg ? "vec2f" : "vec2";
  const vector = wg ? "let" : "vec2";
  const scalar = wg ? "let" : "float";
  const control = uniform(node.mapEnabledAndSpeed);
  return `${declarations}
${wg ? "fn a3dWaterFlow(xz: vec2f, time: f32) -> vec2f" : "vec2 a3dWaterFlow(vec2 xz, float time)"} {
  ${vector} uv = xz / ${uniform(node.detailSize)};
  ${wg ? "var velocity" : "vec2 velocity"} = ${uniform(node.directionVelocity)};
  if (${control}.x > 0.5) {
    ${vector} flowUV = xz / ${uniform(node.flowSize)};
    velocity = (${sample(node.flowMap, "flowUV")}.rg * 2.0 - ${v2}(1.0)) * ${control}.y;
  }
  ${scalar} phase = fract(time / ${period});
  ${scalar} other = fract(phase + 0.5);
  ${vector} travel = velocity * (${period} / ${uniform(node.detailSize)});
  ${vector} a = ${sample(node.normals[0], "uv - phase * travel")}.rg;
  ${vector} b = ${sample(node.normals[1], "uv - other * travel")}.rg;
  ${scalar} weight = 0.5 - 0.5 * cos(6.28318530718 * phase);
  return mix(b, a, weight) * 2.0 - ${v2}(1.0);
}
`;
}

export function waterSampling(language: "glsl" | "wgsl"): string {
  const wg = language === "wgsl";
  const u = wg ? "aura." : "";
  const v2 = wg ? "vec2f" : "vec2";
  const v3 = wg ? "vec3f" : "vec3";
  const v4 = wg ? "vec4f" : "vec4";
  const scalar = wg ? "f32" : "float";
  const variable = (type: string) => wg ? "let" : type;
  const sample = (name: string, uv: string) => wg
    ? `textureSampleLevel(${name}Texture, ${name}Sampler, ${uv}, 0.0)` : `textureLod(${name}, ${uv}, 0.0)`;
  return `
${lowerFlowingWater(flowingWater, language)}

${wg ? "fn a3dWaterTrace(origin: vec3f, dir: vec3f, fallback: vec3f) -> vec3f" : "vec3 a3dWaterTrace(vec3 origin, vec3 dir, vec3 fallback)"} {
  for (${wg ? "var" : "int"} stepIndex = 1; stepIndex <= 24; stepIndex++) {
    ${variable(scalar)} s = ${scalar}(stepIndex);
    ${variable(v4)} hit = ${v4}(origin + dir * (0.045 * s * s), 1.0);
    ${variable(v4)} clip = ${u}u_viewProjection * hit;
    if (clip.w <= 0.0001) { break; }
    ${variable(v2)} uv = clip.xy / clip.w * ${v2}(0.5, ${wg ? "-0.5" : "0.5"}) + ${v2}(0.5);
    if (min(uv.x, uv.y) <= 0.0 || max(uv.x, uv.y) >= 1.0) { break; }
    ${variable(scalar)} diff = dot(hit, ${u}u_viewDepth) - a3dWaterSceneLinearDepth(uv);
    if (diff >= 0.0 && diff < 0.05 + 0.09 * s) {
      ${variable(v2)} edge = min(uv, ${v2}(1.0) - uv);
      return mix(fallback, ${sample("u_sceneColor", "uv")}.rgb, smoothstep(0.0, 0.08, min(edge.x, edge.y)));
    }
  }
  return fallback;
}
`;
}
