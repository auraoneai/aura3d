import { graphPhysical } from "./GraphPhysical";
import type { ShaderGraphDocument, ShaderGraphMaterialOutput } from "./ShaderGraphCompiler";

type Slots = Partial<Record<ShaderGraphMaterialOutput, string>>;
const unlit = new Set(["position", "color", "opacity", "emissive", "pointSize", "spriteRotation", "shadowVisibility", "output", "vertex", "depth"]);
/** Channels that adjust whatever lighting model is in use: ambient occlusion, environment, light and shadow scaling. */
const generic = new Set(["ao", "env", "lights", "shadow"]);
const classic = new Set(["lambert", "phong", "toon"]);
const sss = new Set(["distortion", "scale", "power", "attenuation", "scatteringColor"]);
export function surfaceModel(graph: ShaderGraphDocument) {
  if (graph.lightingModel !== undefined) return graph.lightingModel;
  const keys = Object.keys(graph.outputs ?? {});
  if (keys.some(key => sss.has(key))) return "sss";
  if (keys.some(key => key === "specular" || key === "shininess")) return "phong";
  if (keys.includes("ramp")) return "toon";
  return keys.some(key => !unlit.has(key)) ? "physical" : "basic";
}

export function validateSurface(graph: ShaderGraphDocument, error: (message: string) => void) {
  const model = surfaceModel(graph);
  if (graph.lightingModel !== undefined && (graph.stage !== "material" ||
    !["basic", "standard", "physical", "lambert", "phong", "toon", "sss"].includes(model))) error("Unknown graph lightingModel");
  for (const key of Object.keys(graph.outputs ?? {})) {
    if (unlit.has(key)) continue;
    if (generic.has(key) && model !== "basic") continue;
    const expected = sss.has(key) ? "sss" : key === "ramp" ? "toon" :
      key === "specular" || key === "shininess" ? "phong" : undefined;
    if (model === "basic" || (expected ? model !== expected : key !== "normal" && classic.has(model))) {
      error(key + " is incompatible with " + model + " lighting");
    }
  }
}

/** Emit the same light traversal for both languages. All slot expressions are fragment locals. */
export function graphSurface(graph: ShaderGraphDocument, o: Slots, gpu: boolean) {
  const model = surfaceModel(graph);
  const v = gpu ? "vec3<f32>" : "vec3";
  const scalar = gpu ? "let" : "float";
  const vec = gpu ? "let" : "vec3";
  const white = v + "(1.0)";
  const isClassic = classic.has(model);
  const specialized = isClassic || model === "sss" || graph.lightingModel === "standard" || graph.lightingModel === "physical" ||
    Object.keys(o).some(k => !unlit.has(k) && !["normal", "roughness", "metalness"].includes(k));
  const physical = specialized && !isClassic ? graphPhysical(graph, o, gpu) : undefined;
  const f0 = physical?.f0 ?? `mix(${v}(0.04), auraGraph_baseColor, auraGraph_metalness)`;
  const direct = [
    ...(physical?.before ?? []),
    `  ${gpu ? "var" : "vec3"} auraGraph_direct = ${v}(0.0);`,
    gpu ? "  let surfaceList = auraGraphLightList(vec3<f32>(input.position.x, aura.u_clusterViewportSize.y - input.position.y, input.position.z));" :
      "  ivec2 surfaceList = auraGraphLightList();",
    gpu ? "  for (var surfaceIndex = 0; surfaceIndex < 64; surfaceIndex++) {" : "  for (int surfaceIndex = 0; surfaceIndex < 64; ++surfaceIndex) {",
    "    if (surfaceIndex >= surfaceList.y) { break; }",
    gpu ? "    let surfaceLight = auraGraphSampleLight(surfaceList, surfaceIndex, input.surfaceWorldPosition, auraGraph_normal, input.position.xy);" :
      "    AuraGraphLight surfaceLight = auraGraphSampleLight(surfaceList, surfaceIndex, auraGraph_surfaceWorldPosition, auraGraph_normal);",
    `    ${vec} surfaceRadiance = surfaceLight.radiance * ${o.shadow ? `mix(1.0, surfaceLight.visibility, clamp(${o.shadow}, 0.0, 1.0))` : "surfaceLight.visibility"}${o.lights ? ` * max(${o.lights}, ${v}(0.0))` : ""};`,
    `    ${scalar} surfaceNL = dot(auraGraph_normal, surfaceLight.direction);`,
    `    ${vec} surfaceSum = auraGraph_view + surfaceLight.direction;`,
    `    ${vec} surfaceHalf = surfaceSum / max(length(surfaceSum), 0.0001);`
  ];
  if (isClassic) {
    const steps = `clamp(floor(${o.ramp ?? "3.0"} + 0.5), 1.0, 8.0)`;
    const diffuse = model === "toon"
      ? `min(floor(clamp(surfaceNL * 0.5 + 0.5, 0.0, 1.0) * ${steps}) / max(${steps} - 1.0, 1.0), 1.0)`
      : "max(surfaceNL, 0.0) * 0.31830989";
    direct.push(`    auraGraph_direct += surfaceRadiance * auraGraph_baseColor * ${diffuse};`);
    if (model === "phong") direct.push(
      `    ${scalar} surfaceShininess = clamp(${o.shininess ?? "30.0"}, 1.0, 2048.0);`,
      `    ${vec} surfaceSpecular = ${o.specular ?? v + "(0.005605392)"};`,
      `    ${vec} surfaceFresnel = mix(surfaceSpecular, ${white}, pow(1.0 - clamp(dot(auraGraph_view, surfaceHalf), 0.0, 1.0), 5.0));`,
      "    auraGraph_direct += surfaceRadiance * max(0.0, surfaceNL) * surfaceFresnel * (0.0795775 * (surfaceShininess * 0.5 + 1.0) * pow(max(0.000001, dot(auraGraph_normal, surfaceHalf)), surfaceShininess));");
  } else {
    direct.push(...(physical?.perLight ?? []));
    if (model === "sss") direct.push(
      `    ${vec} scatterAxis = surfaceLight.direction + auraGraph_normal * ${o.distortion ?? "0.1"};`,
      `    ${scalar} scatterFacing = clamp(dot(auraGraph_view, -scatterAxis) / max(length(scatterAxis), 0.0001), 0.0, 1.0);`,
      `    ${scalar} scatterProfile = exp(-max(0.0, ${o.thickness ?? "1.0"}) * max(0.0, ${o.attenuation ?? "1.0"})) * pow(scatterFacing, max(0.0001, ${o.power ?? "2.0"}));`,
      `    auraGraph_direct += surfaceRadiance * ${o.scatteringColor ?? "auraGraph_baseColor"} * scatterProfile * max(0.0, ${o.scale ?? "1.0"}) * max(0.0, -surfaceNL);`);
  }
  direct.push("  }");
  const indirect = model === "toon" ? (gpu ? "auraGraph_hemi" : "a3dHemiLight(auraGraph_normal)") + " * 0.25 * auraGraph_baseColor" : isClassic ? "(auraGraph_ambient + auraGraph_envDiffuse) * auraGraph_baseColor" :
    `(auraGraph_ambient + auraGraph_envDiffuse) * auraGraph_baseColor * (1.0 - auraGraph_metalness) * (${white} - auraGraph_fresnel) + auraGraph_envSpecular * auraGraph_fresnel`;
  return {
    direct, specialized, f0, indirect, color: "auraGraph_direct + auraGraph_indirect",
    reflectionNormal: physical?.reflectionNormal ?? "auraGraph_normal",
    finish: physical?.finish ?? [],
    declarations: physical?.declarations ?? [],
    physical: physical !== undefined
  };
}
