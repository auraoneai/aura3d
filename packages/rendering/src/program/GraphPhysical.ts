import type { ShaderGraphDocument, ShaderGraphMaterialOutput } from "./ShaderGraphCompiler";
import type { ShaderChunk } from "../contracts/program";
import { BRDF_CHUNK_GLSL } from "./chunks/brdf.glsl";
import { PHYSICAL_LIGHTING_WGSL } from "../webgpu/PhysicalLighting.wgsl";
import { A3D_PRD04_BSDF_LOBES_COMMON } from "../shaders/physical/bsdf_lobes_common.glsl";
import { A3D_PRD04_SPECULAR_IOR } from "../shaders/physical/specular_ior.glsl";
import { A3D_PRD04_ANISOTROPY } from "../shaders/physical/anisotropy.glsl";
import { A3D_PRD04_IRIDESCENCE } from "../shaders/physical/iridescence.glsl";
import { A3D_PRD04_SHEEN } from "../shaders/physical/sheen.glsl";
import { A3D_PRD04_CLEARCOAT } from "../shaders/physical/clearcoat.glsl";
import { A3D_PRD04_VOLUME } from "../shaders/physical/volume.glsl";
import { A3D_PRD04_TRANSMISSION } from "../shaders/physical/transmission.glsl";
import { A3D_PRD04_DISPERSION } from "../shaders/physical/dispersion.glsl";

// The graph adapter owns its uniforms. Reuse the generated forward BRDF without
// introducing a second AuraFrame block or per-material defaults on the device.
const glslBase = `
const float PI = 3.141592653589793;
const float RECIPROCAL_PI = 0.3183098861837907;
const float EPSILON = 1e-6;
float pow2(float x) { return x * x; }
float max3(vec3 v) { return max(max(v.x, v.y), v.z); }
float saturate(float x) { return clamp(x, 0.0, 1.0); }
vec3 saturate(vec3 v) { return clamp(v, vec3(0.0), vec3(1.0)); }
` + BRDF_CHUNK_GLSL.replace(/uniform float (u_diffuseRoughness|u_retroreflection|u_a3dMultiscatterKullaConty);/g, "const float $1 = 0.0;")
  .replace("texture(u_dfgLut, vec2(saturate(roughness), saturate(nDotV)))", "textureLod(u_dfgLut, vec2(saturate(roughness), saturate(nDotV)), 0.0)");

const wgslBase = PHYSICAL_LIGHTING_WGSL + `
const PI: f32 = A3D_PHYSICAL_PI;
const RECIPROCAL_PI: f32 = 0.3183098861837907;
fn pow2(x: f32) -> f32 { return x * x; }
fn max3(v: vec3f) -> f32 { return max(max(v.x, v.y), v.z); }
fn F_Schlick(f0: vec3f, f90: f32, c: f32) -> vec3f { return a3dPhysicalFresnel(f0, f90, c); }
fn Schlick_to_F0(f: vec3f, f90: f32, c: f32) -> vec3f {
  let w = min(a3dPhysicalPow5(1.0 - saturate(c)), 0.9999);
  return saturate((f - vec3f(f90 * w)) / (1.0 - w));
}
fn D_GGX(a: f32, nh: f32) -> f32 { return a3dPhysicalDggx(a, nh); }
fn V_GGX_SmithCorrelated(a: f32, nl: f32, nv: f32) -> f32 { return a3dPhysicalVisibility(a, nl, nv); }
fn a3dDFG(r: f32, nv: f32) -> vec2f {
  return textureSampleLevel(u_dfgLutTexture, u_dfgLutSampler, saturate(vec2f(r, nv)), 0.0).rg;
}
`;

// The native transmission chunks normally own group 1. Portable programs use
// frame bindings instead, including the viewport convention of the capture.
function refraction(gpu: boolean, dispersion: boolean): string {
  if (gpu) {
    const body = A3D_PRD04_TRANSMISSION.wgsl!;
    return (body.slice(body.indexOf("override a3dPrd04TransmissionBicubic")) + (dispersion ? A3D_PRD04_DISPERSION.wgsl! : ""))
      .replaceAll("a3d_prd04_transmission.transmissionSamplerSize", "aura.u_graphBackdropSize")
      .replaceAll("a3d_prd04_transmission.viewMatrix", "aura.u_viewMatrix")
      .replaceAll("a3d_prd04_transmission.projectionMatrix", "aura.u_projectionMatrix")
      .replaceAll("a3d_prd04_transmissionTex", "u_graphBackdropTexture")
      .replaceAll("a3d_prd04_transmissionSmp", "u_graphBackdropSampler")
      .replace("clip.xy / divisor * 0.5", "clip.xy / divisor * vec2f(0.5, -0.5)");
  }
  const body = A3D_PRD04_TRANSMISSION.glsl;
  return ("uniform mat4 u_geometryMatrix;\nuniform sampler2D u_graphBackdrop;\nuniform vec2 u_graphBackdropSize;\n" +
    body.slice(body.indexOf("#ifdef A3D_TRANSMISSION_BICUBIC"), body.lastIndexOf("#endif")) +
    (dispersion ? A3D_PRD04_DISPERSION.glsl.replace(/^#(if |endif).*$/gm, "") : ""))
    .replaceAll("a3d_prd04_transmissionSampler", "u_graphBackdrop")
    .replaceAll("a3d_prd04_viewMatrix", "u_viewMatrix")
    .replaceAll("a3d_prd04_projectionMatrix", "u_projectionMatrix")
    .replaceAll("modelMatrix", "surfaceModelMatrix");
}

type Slots = Partial<Record<ShaderGraphMaterialOutput, string>>;
export function graphPhysical(graph: ShaderGraphDocument, o: Slots, gpu: boolean) {
  const v = gpu ? "vec3f" : "vec3";
  const vector = gpu ? "let" : "vec3";
  const scalar = gpu ? "let" : "float";
  const mutable = gpu ? "var" : "vec3";
  const white = v + "(1.0)";
  const zero = v + "(0.0)";
  const unitTexel = gpu ? "vec4f(1.0)" : "vec4(1.0)";
  const state = gpu ? "&surfaceLobes" : "surfaceLobes";
  const n = "auraGraph_normal", eye = "auraGraph_view", rough = "auraGraph_roughness";
  const incident = "surfaceLight.direction";
  const ior = `max(0.0001, ${o.ior ?? "1.5"})`;
  const intensity = `saturate(${o.specularIntensity ?? "1.0"})`;
  const factor = `max(${o.specularColor ?? white}, ${zero})`;
  const dielectric = `a3dPrd04SpecIorSpecularColor(${ior}, ${factor}, ${intensity})`;
  const f0 = `a3dPrd04SpecIorSpecularColorBlended(${dielectric}, auraGraph_baseColor, auraGraph_metalness)`;
  const chunks: ShaderChunk[] = [A3D_PRD04_BSDF_LOBES_COMMON, A3D_PRD04_SPECULAR_IOR];
  const before = [
    gpu ? "var surfaceLobes: A3DPrd04Lobes;" : "A3DPrd04Lobes surfaceLobes;",
    `${scalar} surfaceNV = saturate(dot(${n}, ${eye}));`,
    `${scalar} surfaceF90 = a3dPrd04SpecIorSpecularF90(${intensity}, auraGraph_metalness);`,
    `${mutable} surfaceDiffuse = ${zero};`,
    `${mutable} surfaceSpecular = ${zero};`,
    gpu ? `let surfaceMaterial = AuraPhysicalMaterial(auraGraph_baseColor, auraGraph_metalness, ${rough}, ${ior}, ${intensity}, ${factor}, 0.0, 0.0);` :
      `PhysicalMaterial surfaceMaterial = a3dMakeMaterial(auraGraph_baseColor, auraGraph_metalness, ${rough}, ${ior}, ${intensity}, ${factor}, ${n});`,
    ...(gpu ? ["let surfaceDfg = a3dDFG(auraGraph_roughness, surfaceNV);"] : [])
  ];
  const perLight = gpu ? [
    `let surfaceResponse = a3dPhysicalDirect(${n}, ${eye}, ${incident}, surfaceRadiance, surfaceMaterial, surfaceDfg, a3dDFG(${rough}, surfaceNL));`,
    "surfaceDiffuse += surfaceResponse.diffuse;", "surfaceSpecular += surfaceResponse.specular;"
  ] : [`a3dDirectLight(${incident}, surfaceRadiance, ${eye}, ${n}, surfaceMaterial, surfaceDiffuse, surfaceSpecular);`];
  const finish = [
    `${vector} surfaceIrradiance = (auraGraph_ambient + auraGraph_envDiffuse) * PI;`,
    ...(gpu ? [
      "let surfaceIndirect = a3dPhysicalIndirect(surfaceNV, auraGraph_envSpecular, surfaceIrradiance, surfaceMaterial, surfaceDfg);",
      "surfaceDiffuse += surfaceIndirect.diffuse;", "surfaceSpecular += surfaceIndirect.specular;"
    ] : [
      `surfaceDiffuse += a3dIndirectDiffuse(surfaceIrradiance, ${eye}, ${n}, surfaceMaterial);`,
      `surfaceSpecular += a3dIndirectSpecular(auraGraph_envSpecular, surfaceIrradiance, ${eye}, ${n}, surfaceMaterial);`
    ])
  ];
  let reflectionNormal = n;
  if (o.iridescence || o.anisotropy) {
    perLight.push(`${scalar} surfaceAlpha = pow2(${rough});`,
      `${vector} surfaceF = F_Schlick(auraGraph_f0, surfaceF90, dot(${eye}, surfaceHalf));`,
      `${scalar} surfaceVD = V_GGX_SmithCorrelated(surfaceAlpha, surfaceNL, surfaceNV) * D_GGX(surfaceAlpha, dot(${n}, surfaceHalf));`);
  }
  if (o.iridescence) {
    chunks.push(A3D_PRD04_IRIDESCENCE);
    const thickness = o.iridescenceThickness ?? "400.0";
    before.push(`a3dPrd04IridescenceInit(${state}, ${o.iridescence}, ${o.iridescenceIOR ?? "1.3"}, ${unitTexel}, ${unitTexel}, ${thickness}, ${thickness}, ${dielectric}, auraGraph_baseColor, auraGraph_metalness, surfaceNV);`);
    perLight.push(`${vector} surfaceFilm = a3dPrd04IridescenceFresnelMix(surfaceF, surfaceLobes.iridescenceFresnel, surfaceLobes.iridescence);`,
      "surfaceSpecular += surfaceRadiance * max(0.0, surfaceNL) * (surfaceFilm - surfaceF) * surfaceVD;");
    const addr = gpu ? "&" : "";
    finish.push(...["filmSingle", "filmMulti", "baseSingle", "baseMulti"].map(name => `${mutable} ${name} = ${zero};`),
      `a3dPrd04ComputeMultiscatteringIridescence(${n}, ${eye}, auraGraph_f0, surfaceF90, surfaceLobes.iridescence, surfaceLobes.iridescenceF0, ${rough}, ${addr}filmSingle, ${addr}filmMulti);`,
      `a3dPrd04ComputeMultiscattering(${n}, ${eye}, auraGraph_f0, surfaceF90, ${rough}, ${addr}baseSingle, ${addr}baseMulti);`,
      "surfaceSpecular += auraGraph_envSpecular * (filmSingle - baseSingle) + surfaceIrradiance * RECIPROCAL_PI * (filmMulti - baseMulti);");
  }
  if (o.anisotropy) {
    chunks.push(A3D_PRD04_ANISOTROPY);
    const theta = o.anisotropyRotation ?? "0.0";
    const axis = gpu ? "vec2f" : "vec2";
    before.push(`${mutable} surfaceTangent = ${o.anisotropyTangent ?? v + "(1.0, 0.0, 0.0)"};`,
      `surfaceTangent -= ${n} * dot(surfaceTangent, ${n});`,
      `if (length(surfaceTangent) < 0.0001) { surfaceTangent = cross(${n}, ${v}(0.0, 1.0, 0.0)); }`,
      `if (length(surfaceTangent) < 0.0001) { surfaceTangent = cross(${n}, ${v}(0.0, 0.0, 1.0)); }`,
      "surfaceTangent = normalize(surfaceTangent);",
      `a3dPrd04AnisotropyInit(${state}, ${axis}(cos(${theta}), sin(${theta})) * ${o.anisotropy}, ${unitTexel}, false, surfaceTangent, cross(${n}, surfaceTangent), ${rough});`);
    perLight.push(`${vector} surfaceAniso = a3dPrd04AnisotropyDirect(${incident}, ${eye}, ${n}, auraGraph_f0, surfaceF90, ${rough}, surfaceLobes);`,
      "surfaceSpecular += surfaceRadiance * max(0.0, surfaceNL) * (surfaceAniso - surfaceF * surfaceVD);");
    reflectionNormal = `a3dPrd04AnisotropyBentNormal(${eye}, ${n}, ${rough}, surfaceLobes.anisotropyB, surfaceLobes.anisotropy)`;
  }
  if (o.diffuseTransmission) {
    const color = o.diffuseTransmissionColor ?? white;
    before.push(`${scalar} surfaceBackWeight = saturate(${o.diffuseTransmission}) * (1.0 - auraGraph_metalness);`,
      `${mutable} surfaceBack = ${zero};`);
    perLight.push(`${vector} surfaceAvailable = ${white} - saturate(max(F_Schlick(${dielectric}, ${intensity}, surfaceNV), F_Schlick(${dielectric}, ${intensity}, -surfaceNL)));`,
      `surfaceBack += surfaceRadiance * max(0.0, -surfaceNL) * ${color} * surfaceAvailable * RECIPROCAL_PI;`);
    finish.push(`surfaceDiffuse = surfaceDiffuse * (1.0 - saturate(${o.diffuseTransmission})) + surfaceBack * surfaceBackWeight;`);
  }
  if (o.sheen || o.sheenColor) {
    chunks.push(A3D_PRD04_SHEEN);
    const args = "surfaceLobes.sheenColor, surfaceLobes.sheenRoughness";
    before.push(`a3dPrd04SheenInit(${state}, ${o.sheenColor ?? white} * ${o.sheen ?? "1.0"}, ${o.sheenRoughness ?? "0.5"}, ${unitTexel}, ${unitTexel});`,
      `${mutable} surfaceSheen = ${zero};`);
    perLight.push(`surfaceSheen += surfaceRadiance * max(0.0, surfaceNL) * a3dPrd04SheenDirect(${incident}, ${eye}, ${n}, ${args});`);
    finish.push(`${scalar} surfaceCompensation = a3dPrd04SheenEnergyCompensationIndirect(${n}, ${eye}, ${args});`,
      "surfaceDiffuse *= surfaceCompensation;",
      `surfaceSpecular = surfaceSpecular * surfaceCompensation + surfaceSheen + a3dPrd04SheenIndirect(${n}, ${eye}, surfaceLobes.sheenRoughness, surfaceLobes.sheenColor, surfaceIrradiance);`);
  }
  if (o.clearcoat) {
    chunks.push(A3D_PRD04_CLEARCOAT);
    const coatN = "surfaceLobes.clearcoatNormal", coatR = "surfaceLobes.clearcoatRoughness";
    before.push(`a3dPrd04ClearcoatInit(${state}, ${o.clearcoat}, ${o.clearcoatRoughness ?? "0.0"}, ${unitTexel}, ${unitTexel}, normalize(${o.clearcoatNormal ?? n}), a3dPrd04GeometryRoughness(${n}));`,
      `${mutable} surfaceCoat = ${zero};`);
    perLight.push(`surfaceCoat += surfaceRadiance * max(0.0, dot(${coatN}, ${incident})) * a3dPrd04ClearcoatDirect(${incident}, ${eye}, ${coatN}, ${coatR});`);
    const coatEnv = o.env ?? `${gpu ? "auraGraphEnvSpecular" : "a3dEnvSpecular"}(reflect(-${eye}, ${coatN}), ${coatR})`;
    finish.push(`${vector} surfaceCoatEnv = ${o.ao ? `(${coatEnv}) * clamp(${o.ao}, 0.0, 1.0)` : coatEnv};`,
      `${vector} surfaceCoatIndirect = a3dPrd04ClearcoatIndirect(${coatN}, ${eye}, ${coatR}, surfaceCoatEnv);`,
      `surfaceSpecular = a3dPrd04ComposeClearcoat(surfaceSpecular, surfaceLobes.clearcoat, ${coatN}, ${eye}, surfaceCoat, surfaceCoatIndirect);`,
      `surfaceDiffuse *= ${white} - surfaceLobes.clearcoat * F_Schlick(${v}(0.04), 1.0, dot(${coatN}, ${eye}));`);
  }
  const transmission = graph.nodes.find(node => node.id === graph.outputs?.transmission);
  const zeroTransmission = !graph.statements?.length && transmission?.op === "constant" && transmission.value === 0;
  const declarations = [gpu ? wgslBase : glslBase, ...chunks.map(chunk => gpu ? chunk.wgsl! : chunk.glsl)];
  if (o.transmission && !zeroTransmission) {
    declarations.push(gpu ? A3D_PRD04_VOLUME.wgsl! : A3D_PRD04_VOLUME.glsl.replace(/^#(if|ifdef|endif)\b.*$/gm, ""), refraction(gpu, !!o.dispersion));
    const world = gpu ? "input.surfaceWorldPosition" : "auraGraph_surfaceWorldPosition";
    const matrix = gpu ? "aura.u_modelMatrix * aura.u_geometryMatrix" : "u_modelMatrix * u_geometryMatrix";
    const fn = o.dispersion ? "a3dGetIBLVolumeRefractionDispersion" : "a3dGetIBLVolumeRefraction";
    if (o.backdrop && o.dispersion) {
      // backdropNode with dispersion: the three spectral bands each refract at their own IOR (a3dPrd04DispersionIors),
      // so each band's Beer-Lambert path length comes from its own ray, and band c of the backdrop replaces band c of
      // the refracted sample, as a3dGetIBLVolumeRefractionDispersion does for the captured backdrop.
      const band = (index: number) => [
        `${vector} surfaceRay${index} = a3dVolumeTransmissionRay(${n}, ${eye}, ${o.thickness ?? "0.0"}, surfaceBandIors[${index}], ${matrix});`,
        `${vector} surfaceBand${index} = a3dVolumeAttenuation(length(surfaceRay${index}), ${o.attenuationColor ?? white}, ${o.attenuationDistance ?? "1e30"});`
      ];
      finish.push(`${vector} surfaceBandIors = a3dPrd04DispersionIors(${ior}, ${o.dispersion});`, ...band(0), ...band(1), ...band(2),
        `${vector} surfaceBackdrop = max(${o.backdrop}, ${zero});`,
        `${vector} surfaceRefracted = (${white} - a3dPrd04EnvironmentBRDF(${n}, ${eye}, auraGraph_f0, surfaceF90, ${rough})) * clamp(auraGraph_baseColor * (1.0 - auraGraph_metalness), ${zero}, ${white}) * ${v}(surfaceBand0.x * surfaceBackdrop.x, surfaceBand1.y * surfaceBackdrop.y, surfaceBand2.z * surfaceBackdrop.z);`,
        `surfaceDiffuse = mix(surfaceDiffuse, surfaceRefracted, saturate(${o.transmission}));`);
      return { before, perLight, finish, f0, reflectionNormal, declarations };
    }
    if (o.backdrop) {
      // backdropNode replaces the refracted scene sample. The refraction ray still sets the Beer-Lambert path
      // length, and the environment BRDF still takes the reflected share, exactly as a3dGetIBLVolumeRefraction does.
      finish.push(`${vector} surfaceRay = a3dVolumeTransmissionRay(${n}, ${eye}, ${o.thickness ?? "0.0"}, ${ior}, ${matrix});`,
        `${vector} surfaceRefracted = (${white} - a3dPrd04EnvironmentBRDF(${n}, ${eye}, auraGraph_f0, surfaceF90, ${rough})) * clamp(auraGraph_baseColor * (1.0 - auraGraph_metalness), ${zero}, ${white}) * a3dVolumeAttenuation(length(surfaceRay), ${o.attenuationColor ?? white}, ${o.attenuationDistance ?? "1e30"}) * max(${o.backdrop}, ${zero});`,
        `surfaceDiffuse = mix(surfaceDiffuse, surfaceRefracted, saturate(${o.transmission}));`);
      return { before, perLight, finish, f0, reflectionNormal, declarations };
    }
    finish.push(`${vector} surfaceRefracted = ${fn}(${n}, ${eye}, ${rough}, auraGraph_baseColor * (1.0 - auraGraph_metalness), auraGraph_f0, surfaceF90, ${world}, ${matrix}, ${o.dispersion ? o.dispersion + ", " : ""}${ior}, ${o.thickness ?? "0.0"}, ${o.attenuationColor ?? white}, ${o.attenuationDistance ?? "1e30"}).rgb;`,
      `surfaceDiffuse = mix(surfaceDiffuse, surfaceRefracted, saturate(${o.transmission}));`);
  }
  return { before, perLight, finish, f0, reflectionNormal, declarations };
}
