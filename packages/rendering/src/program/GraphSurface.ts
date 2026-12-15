import type { ShaderGraphDocument, ShaderGraphMaterialOutput } from "./ShaderGraphCompiler";

type Slots = Partial<Record<ShaderGraphMaterialOutput, string>>;
const unlit = new Set(["position", "color", "opacity", "emissive", "pointSize", "spriteRotation", "shadowVisibility"]);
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
  const unit = (x: string) => "clamp(" + x + ", 0.0, 1.0)";
  const isClassic = classic.has(model);
  const specialized = isClassic || model === "sss" || Object.keys(o).some(k => !unlit.has(k) && !["normal","roughness","metalness"].includes(k));
  const ior = `max(1.0, ${o.ior ?? "1.5"})`;
  const dielectric = `${o.specularColor ?? white} * ${unit(o.specularIntensity ?? "1.0")} * pow((${ior} - 1.0) / (${ior} + 1.0), 2.0)`;
  const f0 = specialized ? `mix(${dielectric}, auraGraph_baseColor, auraGraph_metalness)` : `mix(${v}(0.04), auraGraph_baseColor, auraGraph_metalness)`;
  const direct = [
    `  ${gpu ? "var" : "vec3"} auraGraph_direct = ${v}(0.0);`,
    gpu ? "  let surfaceList = auraGraphLightList(vec3<f32>(input.position.x, aura.u_clusterViewportSize.y - input.position.y, input.position.z));" :
      "  ivec2 surfaceList = auraGraphLightList();",
    gpu ? "  for (var surfaceIndex = 0; surfaceIndex < 64; surfaceIndex++) {" : "  for (int surfaceIndex = 0; surfaceIndex < 64; ++surfaceIndex) {",
    "    if (surfaceIndex >= surfaceList.y) { break; }",
    gpu ? "    let surfaceLight = auraGraphSampleLight(surfaceList, surfaceIndex, input.surfaceWorldPosition, auraGraph_normal, input.position.xy);" :
      "    AuraGraphLight surfaceLight = auraGraphSampleLight(surfaceList, surfaceIndex, auraGraph_surfaceWorldPosition, auraGraph_normal);",
    `    ${vec} surfaceRadiance = surfaceLight.radiance * surfaceLight.visibility;`,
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
    const roughness = o.anisotropy ? `mix(auraGraph_roughness, 1.0, ${unit(o.anisotropy)} * pow(abs(surfaceHalf.x), 2.0))` : "auraGraph_roughness";
    direct.push(`    ${vec} surfaceF0 = auraGraph_f0;`);
    const film = o.iridescence ? `mix(surfaceF0, ${v}(0.5) + 0.5 * cos(${v}(0.025, 0.030, 0.035) * ${o.iridescenceThickness ?? "400.0"} * abs(dot(surfaceHalf, auraGraph_view))), ${unit(o.iridescence)})` : "surfaceF0";
    direct.push(`    ${vec} surfaceBase = auraGraphSurfaceLight(auraGraph_normal, auraGraph_view, surfaceLight.direction, surfaceRadiance, auraGraph_baseColor, ${roughness}, auraGraph_metalness, ${film});`);
    if (o.clearcoat) {
      direct.push(`    ${scalar} surfaceCoat = ${unit(o.clearcoat)};`,
        `    ${vec} surfaceGloss = auraGraphDirectLight(auraGraph_normal, auraGraph_view, surfaceLight.direction, surfaceRadiance, ${v}(0.0), ${unit(o.clearcoatRoughness ?? "0.0")}, 0.0);`,
        "    auraGraph_direct += surfaceBase * (1.0 - surfaceCoat * (0.04 + 0.96 * pow(1.0 - clamp(dot(auraGraph_normal, auraGraph_view), 0.0, 1.0), 5.0))) + surfaceGloss * surfaceCoat;");
    } else direct.push("    auraGraph_direct += surfaceBase;");
    if (o.sheen || o.sheenColor) direct.push(`    auraGraph_direct += surfaceRadiance * max(0.0, surfaceNL) * ${o.sheenColor ?? white} * ${unit(o.sheen ?? "1.0")} * pow(1.0 - clamp(dot(surfaceHalf, auraGraph_view), 0.0, 1.0), 1.0 + 4.0 * ${unit(o.sheenRoughness ?? "0.5")});`);
    if (o.diffuseTransmission) direct.push(`    auraGraph_direct += surfaceRadiance * max(0.0, -surfaceNL) * ${o.diffuseTransmissionColor ?? white} * ${unit(o.diffuseTransmission)} * 0.318309886;`);
    if (model === "sss") direct.push(
      `    ${vec} scatterAxis = surfaceLight.direction + auraGraph_normal * ${o.distortion ?? "0.1"};`,
      `    ${scalar} scatterFacing = clamp(dot(auraGraph_view, -scatterAxis) / max(length(scatterAxis), 0.0001), 0.0, 1.0);`,
      `    ${scalar} scatterProfile = exp(-max(0.0, ${o.thickness ?? "1.0"}) * max(0.0, ${o.attenuation ?? "1.0"})) * pow(scatterFacing, max(0.0001, ${o.power ?? "2.0"}));`,
      `    auraGraph_direct += surfaceRadiance * ${o.scatteringColor ?? "auraGraph_baseColor"} * scatterProfile * max(0.0, ${o.scale ?? "1.0"}) * max(0.0, -surfaceNL);`);
  }
  direct.push("  }");
  const indirect = model === "toon" ? (gpu ? "auraGraph_hemi" : "a3dHemiLight(auraGraph_normal)") + " * 0.25 * auraGraph_baseColor" : isClassic ? "(auraGraph_ambient + auraGraph_envDiffuse) * auraGraph_baseColor" :
    `(auraGraph_ambient + auraGraph_envDiffuse) * auraGraph_baseColor * (1.0 - auraGraph_metalness) * (${white} - auraGraph_fresnel) + auraGraph_envSpecular * auraGraph_fresnel`;
  let color = "auraGraph_direct + auraGraph_indirect";
  const transmission = graph.nodes.find(node => node.id === graph.outputs?.transmission);
  const constantZero = !graph.statements?.length && transmission?.op === "constant" && transmission.value === 0;
  if (o.transmission && !constantZero) {
    const uv = gpu ? "input.position.xy / aura.u_graphBackdropSize" : "gl_FragCoord.xy / u_graphBackdropSize";
    const offset = `auraGraph_normal.xy * ((1.0 / ${ior} - 1.0) * ${o.thickness ?? "0.0"})`;
    const sample = gpu ? `textureSampleLevel(u_graphBackdropTexture, u_graphBackdropSampler, ${uv} + ${offset}, auraGraph_roughness * 5.0)` :
      `textureLod(u_graphBackdrop, ${uv} + ${offset}, auraGraph_roughness * 5.0)`;
    const tint = `pow(max(${o.attenuationColor ?? white}, ${v}(0.00001)), ${v}(max(0.0, ${o.thickness ?? "0.0"}) / max(0.00001, ${o.attenuationDistance ?? "1.0"})))`;
    color = `mix(${color}, ${sample}.rgb * auraGraph_baseColor * ${tint}, ${unit(o.transmission)} * (1.0 - auraGraph_metalness))`;
  }
  const declarations = o.transmission && !constantZero && !gpu ? ["uniform sampler2D u_graphBackdrop;", "uniform vec2 u_graphBackdropSize;"] : [];
  return { direct, specialized, f0, indirect, color, declarations };
}
