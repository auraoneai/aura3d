import { FRAME_STRUCT as FRAME, logDepthWgsl, mapUvWgsl, encodeOutputWgsl } from "./GeneratedMaterial.wgsl";
import { TEXTURE_MAPPING_WGSL, unlitMappedBaseUv } from "../shaders/textureMapping";
import { applyOutputWgsl, OUTPUT_HOOK_FEATURE, outputHookSource } from "../ShaderTemplateHooks";
import { ALPHA_HASH, ALPHA_HASH_WGSL, SOURCE_PREMULTIPLIED, OUTPUT_PREMULTIPLIED, WIDE_GAMUT_COLOR } from "../program/alphaHash";
import { MATERIAL_OUTPUT, readOutputCode, DISPLAY_TRANSFER_WGSL, MATERIAL_NOISE_WGSL } from "../output/materialOutput";
/** Generated forward unlit variants for native WebGPU draws. */
import { RenderDeviceError, type UniformValue } from "../RenderDevice";
import { type GeneratedPbrDescriptor, type GeneratedPbrProgram, type GeneratedPbrTextureResource, generatedDeformation, deformationBody, deformationDeclarations, deformationUniforms, INSTANCE_TEXTURE_RESOURCE, INSTANCE_TEXTURE_WGSL, instanceTextureFetchWgsl } from "./GeneratedPbrProgram";
import { DEPTH_COVERAGE_FEATURE, PROGRAM_LOG_DEPTH_FEATURE, depthCoverageUnsupportedReason } from "../program/ProgramFeatures";
import { NATIVE_POINT_WGSL } from "./NativePointShader";
import { ALPHA_TO_COVERAGE_FEATURE, GENERATED_ALPHA_TO_COVERAGE_WGSL, generatedAlphaToCoverage } from "./GeneratedAlphaToCoverage";
import { deriveShaderDataLayout, writeShaderData, type ShaderDataType } from "./ShaderDataLayout";
import { ZERO_TO_ONE_PROJECTION_WGSL, rasterClipDepthWgsl } from "./ProjectionClip";
import { PRD07_FOG_WGSL_FIELDS, packPrd07FogWgslFields, prd07FogWgsl } from "../atmosphere/shaders/fog.wgsl";
import { UV_STREAM_INPUT_LOCATIONS, generatedUvRead, generatedUvStreams, uvStreamName, validatePrd07FogMetadata } from "./GeneratedPbrProgram";
import { isUvSetIndex } from "../contracts/uvSets";

export interface GeneratedUnlitTextureResource {
  readonly uniform: "u_baseColorMap" | "u_emissiveMap" | "u_pointMap" | "u_billboardMask";
  readonly samplerBinding: number;
  readonly textureBinding: number;
  readonly dimension: "2d";
  readonly sampleType: "filterable-float";
}

export interface GeneratedUnlitProgram extends Pick<GeneratedPbrProgram, "skinning" | "morph" | "jointKinds"> {
  readonly deformationResources: readonly GeneratedPbrTextureResource[];
  readonly vertex: string;
  readonly fragment: string;
  readonly vertexEntryPoint: "vs_main";
  readonly fragmentEntryPoint: "fs_main";
  readonly materialBinding: { readonly group: 0; readonly binding: 0; readonly byteLength: number };
  readonly frameBinding: { readonly group: 1; readonly binding: 0; readonly minimumByteLength: 304 };
  readonly resources: readonly GeneratedUnlitTextureResource[];
  readonly requiredVertexLocations: readonly number[];
  /** UV stream locations (2, 7, 13, 15) the program reads as vec4 because it samples the packed upper set. */
  readonly wideUvLocations?: readonly number[];
  readonly requiredInstanceLocations: readonly number[];
  /** Original source topology; point quads have triangle raster topology. */
  readonly primitive: "triangles" | "lines" | "points";
  readonly rasterTopology: "triangles" | "lines";
  readonly point: { readonly attenuated: boolean; readonly mapped: boolean; readonly round: boolean } | null;
  /** `prd15.paritySprite`: camera-facing billboard rebuilt in view space (three's SpriteMaterial). */
  readonly sprite: boolean;
  readonly clipping: boolean;
  /** This program emits location 1; the device must validate paired depth writes. */
  readonly writesDepthCoverage: boolean;
  /** Staged per-member loop color; does not authorize batched execution. */
  readonly packedLoopColor: boolean;
  /** Writes ln(d / near) / ln(far / near) as @builtin(frag_depth) (logarithmic frames). */
  readonly logarithmicDepth: boolean;
  /** MASK coverage is written to output alpha for pipeline alpha-to-coverage instead of a hard discard. */
  readonly alphaToCoverage: boolean;
  readonly fog: "none" | "linear" | "exp" | "exp2" | "height";
  /** Native PRD-07 forward fog (`prd07.fog`), replacing the default fog body. */
  readonly prd07Fog: boolean;
  readonly requiresFloatColorAttachment: boolean;
}

const vec4: ShaderDataType = { kind: "vector", element: "f32", length: 4 };
const mat4: ShaderDataType = { kind: "matrix", columns: 4, rows: 4 };
const fields: readonly { readonly name: string; readonly type: ShaderDataType; readonly wgsl: string }[] = [
  { name: "model", type: mat4, wgsl: "mat4x4f" },
  { name: "geometry", type: mat4, wgsl: "mat4x4f" },
  ...["baseColor", "emissive", "baseUv", "emissiveUv", "mapControls", "alphaControls", "fogColor", "fogParams", "pointRaster", "baseMapping", "baseLinear"].map(name => ({ name, type: vec4, wgsl: "vec4f" })),
  { name: "clipPlanes", type: { kind: "array", element: vec4, length: 8 }, wgsl: "array<vec4f, 8>" },
  { name: "clipGroups", type: { kind: "array", element: vec4, length: 8 }, wgsl: "array<vec4f, 8>" },
  { name: "clipControl", type: vec4, wgsl: "vec4f" },
  { name: "packedLoopColor", type: vec4, wgsl: "vec4f" },
  // Logarithmic frames: u_a3dLogDepthView and (near, far) from u_a3dLogDepthRange.
  { name: "logDepthView", type: mat4, wgsl: "mat4x4f" },
  { name: "logDepthRange", type: vec4, wgsl: "vec4f" },
  // prd15.paritySprite: (u_spriteRotation, u_spriteCenter.xy, u_spriteSizeAttenuation) + clip inverse matrices.
  { name: "sprite", type: vec4, wgsl: "vec4f" },
  { name: "spriteViewToWorld", type: mat4, wgsl: "mat4x4f" },
  { name: "spriteWorldToObject", type: mat4, wgsl: "mat4x4f" },
  { name: "pointUv", type: vec4, wgsl: "vec4f" },
  { name: "maskUv", type: vec4, wgsl: "vec4f" },
  // PRD-07 forward fog (`prd07.fog`), packed from the u_fog* uniforms of the GLSL chunk.
  ...PRD07_FOG_WGSL_FIELDS.map(({ name, length }) => length
    ? { name, type: { kind: "array", element: vec4, length } as ShaderDataType, wgsl: `array<vec4f, ${length}>` }
    : { name, type: vec4, wgsl: "vec4f" })
];

export const GENERATED_UNLIT_MATERIAL_LAYOUT = deriveShaderDataLayout({ kind: "struct", fields: fields.map(({ name, type }) => ({ name, type })) }, "wgsl-uniform");
export const GENERATED_UNLIT_MATERIAL_OFFSETS: Readonly<Record<string, number>> = Object.freeze(
  Object.fromEntries(GENERATED_UNLIT_MATERIAL_LAYOUT.members!.map(({ name, offset }) => [name, offset]))
);

const MATERIAL = `struct GeneratedUnlitMaterial {\n${fields.map(({ name, wgsl }) => `  ${name}: ${wgsl},`).join("\n")}\n};
@group(0) @binding(0) var<uniform> material: GeneratedUnlitMaterial;`;
// Keep rigid material packets compact. Only deformed programs append the palette and morph slots.
const deformationFields: typeof fields = [
  { name: "bone", type: vec4, wgsl: "vec4f" },
  { name: "morph", type: vec4, wgsl: "vec4f" },
  { name: "morphIndices", type: { kind: "array", element: vec4, length: 16 }, wgsl: "array<vec4f, 16>" },
  { name: "morphWeights", type: { kind: "array", element: vec4, length: 16 }, wgsl: "array<vec4f, 16>" }
];
export const DEFORMED_UNLIT_MATERIAL_LAYOUT = deriveShaderDataLayout({ kind: "struct", fields: [...fields, ...deformationFields].map(({ name, type }) => ({ name, type })) }, "wgsl-uniform");
const deformedMaterial = MATERIAL.replace("\n};", "\n" + deformationFields.map(({ name, wgsl }) => `  ${name}: ${wgsl},`).join("\n") + "\n};");

const CLIPPING = `fn generatedUnlitClipRetains(world: vec3f, local: vec3f) -> bool {
  for (var group = 0u; group < 8u; group += 1u) {
    if (f32(group) >= material.clipControl.x) { break; }
    let params = material.clipGroups[group];
    let point = select(world, local, params.w > 0.5);
    let anyMode = params.z > 0.5;
    var keep = !anyMode;
    for (var plane = 0u; plane < u32(params.y); plane += 1u) {
      let inside = dot(material.clipPlanes[u32(params.x) + plane], vec4f(point, 1.0)) >= 0.0;
      if (anyMode) { keep = keep || inside; } else { keep = keep && inside; }
    }
    if (!keep) { return false; }
  }
  return true;
}`;

const LOG_DEPTH = logDepthWgsl("generatedUnlit");

const MAP_UV = mapUvWgsl("generatedUnlit");

const OUTPUT = encodeOutputWgsl("generatedUnlit");

/**
 * three's SpriteMaterial vertex program, as the GLSL `prd15.paritySprite` chunk: the quad's raw xy is offset by the
 * anchor, scaled by the model's x/y axis lengths, rotated in the screen plane and added to the view-space centre.
 * sizeAttenuation off scales by -viewZ under perspective so the sprite keeps a constant screen fraction.
 * `world` is the sprite centre (fog and the world varying read it, as on WebGL2).
 */
function SPRITE_VERTEX(instanced: boolean, clipping: boolean): string {
  return `let spriteCenterWorld = material.model * ${instanced ? "mat4x4f(instance0, instance1, instance2, instance3) * " : ""}vec4f(0.0, 0.0, 0.0, 1.0);
  var spriteView = frame.view * vec4f(spriteCenterWorld.xyz, 1.0);
  var spriteScale = vec2f(length(material.model[0].xyz), length(material.model[1].xyz));
  if (material.sprite.w < 0.5 && frame.projection[2][3] < -0.5) { spriteScale = spriteScale * -spriteView.z; }
  let spriteAligned = (position.xy - (material.sprite.yz - vec2f(0.5))) * spriteScale;
  let spriteCos = cos(material.sprite.x); let spriteSin = sin(material.sprite.x);
  spriteView = vec4f(spriteView.xy + vec2f(spriteCos * spriteAligned.x - spriteSin * spriteAligned.y, spriteSin * spriteAligned.x + spriteCos * spriteAligned.y), spriteView.zw);
  let world = vec4f(spriteCenterWorld.xyz, 1.0);
  let clip = frame.projection * spriteView;${clipping ? `
  let spriteClipWorldH = material.spriteViewToWorld * spriteView;
  let v_worldPos = spriteClipWorldH.xyz / spriteClipWorldH.w;
  let v_localPos = (material.spriteWorldToObject * vec4f(v_worldPos, 1.0)).xyz;` : ""}`;
}

function unsupported(field: string, detail: string): never {
  throw new RenderDeviceError(`Generated WebGPU unlit does not support ${detail}`, "WGSL_PROGRAM_MISSING", { field });
}

/** The producer supplies structural axes and the actually emitted contributors. */
export function createGeneratedUnlitProgram(descriptor: GeneratedPbrDescriptor): GeneratedUnlitProgram {
  const f = descriptor.features;
  if (!f || f.pass !== "forward" || f.lighting !== "unlit") unsupported("pass", "anything except forward unlit materials");
  const depthCoverageIssue = depthCoverageUnsupportedReason(f);
  if (depthCoverageIssue) unsupported(`features.${DEPTH_COVERAGE_FEATURE}`, depthCoverageIssue);
  const writesDepthCoverage = f.features[DEPTH_COVERAGE_FEATURE] === true;
  const primitive = f.features["a3d.nativePrimitive"];
  if (primitive !== "triangles" && primitive !== "lines" && primitive !== "points") unsupported("primitive", `primitive ${String(primitive)}`);
  const isPoint = primitive === "points";
  if (f.drawId || (f as typeof f & { graph?: unknown }).graph) unsupported("vertex", "draw IDs or graphs");
  if (f.instancing && (typeof f.instancing.color !== "boolean" ||
    (f.instancing.emissive !== undefined && typeof f.instancing.emissive !== "boolean") || f.instancing.emissive === true)) {
    unsupported("instancing", "invalid or emissive instance inputs");
  }
  if (isPoint && f.instancing) unsupported("instancing", "instanced point quads");
  if (f.backgroundCoverage || f.extensions.length || descriptor.activeExtensions.length) unsupported("material", "coverage attachments or extension lobes");
  if (!["opaque", "mask", "blend"].includes(f.alphaMode)) unsupported("alphaMode", `alpha mode ${String(f.alphaMode)}`);
  if (!["none", "linear", "exp", "exp2", "height"].includes(f.fog)) unsupported("fog", `fog ${f.fog}`);
  for (const [name, map] of Object.entries(f.maps)) {
    if (map && (name !== "baseColor" && name !== "emissive" || !isUvSetIndex(map.uvSet))) unsupported(`maps.${name}`, `map ${name}`);
  }
  const allowedFeatures = new Set([ALPHA_HASH, WIDE_GAMUT_COLOR, SOURCE_PREMULTIPLIED, OUTPUT_PREMULTIPLIED, OUTPUT_HOOK_FEATURE, "prd06.deform", "prd06.joint0Type", "prd06.joint1Type", MATERIAL_OUTPUT, "a3d.nativePrimitive", "a3d.clipping", "a3d.output.srgb", "a3d.packedLoopColor", "prd02.ibl", "prd02.shadowFilter", "prd03.indirectFraction", ALPHA_TO_COVERAGE_FEATURE, DEPTH_COVERAGE_FEATURE, PROGRAM_LOG_DEPTH_FEATURE, "prd07.fog", ...(isPoint ? ["prd15.parityPoints"] : primitive === "triangles" ? ["prd15.paritySprite", "prd15.parityPoints"] : [])]);
  for (const [name, value] of Object.entries(f.features)) {
    if (value !== false && !allowedFeatures.has(name)) unsupported(`features.${name}`, `feature ${name}`);
    if ((name === "a3d.clipping" || name === "a3d.output.srgb" || name === "a3d.packedLoopColor" || name === PROGRAM_LOG_DEPTH_FEATURE) && typeof value !== "boolean") unsupported(`features.${name}`, `invalid ${name}`);
  }
  const logDepth = f.features[PROGRAM_LOG_DEPTH_FEATURE] === true;
  const active = new Map<string, string | number | boolean>();
  for (const feature of descriptor.activeFeatures) {
    if (active.has(feature.id) || !["prd06.deform", "prd02.ibl", "prd02.shadowFilter", "prd03.indirectFraction", "a3d.packedLoopColor", ALPHA_TO_COVERAGE_FEATURE, "prd07.fog", ...(isPoint ? ["prd15.parityPoints"] : primitive === "triangles" ? ["prd15.paritySprite", "prd15.parityPoints"] : [])].includes(feature.id)
      || f.features[feature.id] !== feature.value) unsupported("activeFeatures", `contributor ${feature.id}`);
    active.set(feature.id, feature.value);
  }
  const ibl = active.has("prd02.ibl"), fraction = active.has("prd03.indirectFraction");
  const packedLoopColor = active.get("a3d.packedLoopColor") === true;
  if ((active.has("a3d.packedLoopColor") && !packedLoopColor) || (f.features["a3d.packedLoopColor"] === true) !== packedLoopColor) unsupported("features.a3d.packedLoopColor", "inactive packed member color");
  if (packedLoopColor && (f.alphaMode !== "opaque" || f.instancing || isPoint)) unsupported("features.a3d.packedLoopColor", "packed member color with nonopaque, instanced or point draws");
  const pointValue = active.get("prd15.parityPoints");
  if (pointValue !== undefined && (typeof pointValue !== "number" || !Number.isInteger(pointValue) || pointValue < 1 || pointValue > 119 || (pointValue & 8) !== 0)) {
    unsupported("activeFeatures.prd15.parityPoints", "invalid point feature bits");
  }
  const inactivePointValue = f.features["prd15.parityPoints"];
  if (isPoint && inactivePointValue !== undefined && inactivePointValue !== false && pointValue === undefined) {
    unsupported("features.prd15.parityPoints", "inactive point feature metadata");
  }
  const pointBits = typeof pointValue === "number" ? pointValue : 0;
  const point = isPoint ? { attenuated: (pointBits & 1) !== 0, mapped: (pointBits & 2) !== 0, round: (pointBits & 4) !== 0 } : null;
  if ((ibl && active.get("prd02.ibl") !== true) || (fraction && active.get("prd03.indirectFraction") !== "indirectFraction")
    || descriptor.lighting.iblReplacesIndirect !== (descriptor.lighting.compilerLightingConjunction && ibl)) unsupported("lighting", "inconsistent contributor metadata");
  const prd07Fog = validatePrd07FogMetadata(descriptor, active, unsupported);
  const clipping = f.features["a3d.clipping"] === true;
  const sprite = active.has("prd15.paritySprite");
  if ((sprite && active.get("prd15.paritySprite") !== true) || (!sprite && f.features["prd15.paritySprite"] !== undefined && f.features["prd15.paritySprite"] !== false)) {
    unsupported("features.prd15.paritySprite", "inconsistent prd15.paritySprite metadata");
  }
  const transformed = (pointBits & 64) !== 0;
  if (transformed && !point?.mapped) unsupported("features.prd15.parityPoints", "transformed point UVs require a map");
  const mask = (pointBits & 32) !== 0;
  const uncapped = (pointBits & 16) !== 0;
  if (!isPoint && pointBits !== 0 && (!sprite || pointBits !== 32 || f.maps.baseColor?.uvSet !== 0)) {
    unsupported("features.prd15.parityPoints", "only UV0 sprite masks can use point sampling on triangles");
  }
  const outputSrgb = f.features["a3d.output.srgb"] === true;
  // As on WebGL2, alpha-to-coverage draws keep coverage alpha and skip the indirect-fraction tag.
  const alphaToCoverage = generatedAlphaToCoverage(active, f, isPoint || writesDepthCoverage, unsupported);
  const baseMap = f.maps.baseColor, emissiveMap = f.maps.emissive;
  const uv0 = baseMap?.uvSet === 0 || emissiveMap?.uvSet === 0;
  const uv1 = baseMap?.uvSet === 1 || emissiveMap?.uvSet === 1;
  const uv2 = [baseMap, emissiveMap].some(map => map?.uvSet === 2);
  const uv3 = [baseMap, emissiveMap].some(map => map?.uvSet === 3);
  // Sets 4..7 ride in the `.zw` half of streams 0..3; a stream is bound when either of its sets is sampled.
  const upperUv = [4, 5, 6, 7].map((set) => [baseMap, emissiveMap].some(map => map?.uvSet === set));
  const uvStreams = generatedUvStreams([uv0, uv1, uv2, uv3, ...upperUv]);
  const [p0, p1, p2, p3] = uvStreams.present as [boolean, boolean, boolean, boolean];
  const uvType = (stream: number): string => uvStreams.wide[stream] ? "vec4f" : "vec2f";
  if (f.features["prd06.deform"] && !active.has("prd06.deform")) unsupported("prd06.deform", "inactive deformation metadata");
  const mode = generatedDeformation(descriptor, active, unsupported);
  const { skinning, morph, jointKinds } = mode;
  const deformed = Boolean(skinning || morph);
  if (deformed && (isPoint || sprite || packedLoopColor)) unsupported("vertex", "incompatible deformation inputs");
  // Eight influences, instancing and UV stream 2 (sets 2 and 6) need 17 vertex inputs: the instance block is then read
  // from the instance data texture, as the GLSL generator selects it (`program/chunks/instancing.glsl.ts`).
  const instanceTexture = Boolean(f.instancing) && skinning === 8 && p2;
  const { skinningWgsl, morphWgsl } = deformationDeclarations(mode);
  const materialStruct = deformed ? deformedMaterial : MATERIAL;
  const deformationResources: GeneratedPbrTextureResource[] = [];
  if (skinning) deformationResources.push({ uniform: "u_boneTexture", textureBinding: 48, dimension: "2d", sampleType: "unfilterable-float" });
  if (morph) deformationResources.push({ uniform: "u_morphTexture", textureBinding: 49, dimension: "2d-array", sampleType: "unfilterable-float" });
  if (instanceTexture) deformationResources.push(INSTANCE_TEXTURE_RESOURCE);
  const expected: Readonly<Record<string, boolean>> = {
    USE_SKINNING: Boolean(f.skinning), USE_MORPH: Boolean(f.morph),
    A3D_MORPH_NORMALS: morph?.normals === true, A3D_MORPH_TANGENTS: morph?.tangents === true,
    A3D_JOINT0_UINT: jointKinds[0] === "uint", A3D_JOINT0_SINT: jointKinds[0] === "sint",
    A3D_JOINT1_UINT: jointKinds[1] === "uint", A3D_JOINT1_SINT: jointKinds[1] === "sint",
    A3D_NEED_UV2: uv2, A3D_NEED_UV3: uv3,
    A3D_NEED_UV4: upperUv[0]!, A3D_NEED_UV5: upperUv[1]!, A3D_NEED_UV6: upperUv[2]!, A3D_NEED_UV7: upperUv[3]!,
    A3D_GENERATED_PROGRAM: true, A3D_LIT: false, A3D_CLIPPING: clipping, A3D_DEPTH_COVERAGE: writesDepthCoverage, A3D_LOG_DEPTH: logDepth,
    A3D_PRD04_ALPHA_TO_COVERAGE: alphaToCoverage, ALPHA_TO_COVERAGE: alphaToCoverage,
    USE_INSTANCING: Boolean(f.instancing), USE_INSTANCING_COLOR: Boolean(f.instancing?.color), USE_INSTANCING_EMISSIVE: false, A3D_INSTANCE_TEXTURE: instanceTexture,
    VERTEX_COLORS: f.vertexColors, USE_BASE_COLOR_MAP: Boolean(baseMap), USE_BASE_COLOR_MAP_UV1: baseMap?.uvSet === 1,
    USE_BASE_COLOR_MAP_TRANSFORM: Boolean(baseMap?.transform), USE_EMISSIVE_MAP: Boolean(emissiveMap),
    USE_EMISSIVE_MAP_UV1: emissiveMap?.uvSet === 1, USE_EMISSIVE_MAP_TRANSFORM: Boolean(emissiveMap?.transform),
    A3D_NEED_UV0: uv0, A3D_NEED_UV1: uv1, A3D_NEED_NORMAL: f.flatShading,
    ALPHA_MASK: f.alphaMode === "mask", ALPHA_BLEND: f.alphaMode === "blend", DOUBLE_SIDED: f.doubleSided,
    FLAT_SHADING: f.flatShading, DIFFUSE_BURLEY: f.diffuseModel === "burley", SPECULAR_AA: f.specularAntialiasing,
    FOG_LINEAR: f.fog === "linear", FOG_EXP: f.fog === "exp", FOG_EXP2: f.fog === "exp2" || f.fog === "height", FOG_HEIGHT: f.fog === "height",
    A3D_FOG: prd07Fog !== undefined, A3D_FOG_FROXEL_TIER: prd07Fog?.startsWith("volumetric") === true, A3D_FOG_NOISE: prd07Fog?.endsWith("-noise") === true,
    A3D_PRD02_IBL: ibl, A3D_INDIRECT_FRACTION: fraction, A3D_PACKED_LOOP_COLOR: packedLoopColor,
    ENVMAP_TYPE_EQUIRECT: f.environment === "equirect", ENVMAP_TYPE_CUBE_UV: f.environment === "pmrem-cube",
    A3D_ENV_SAMPLE: f.environment !== "none", LIGHTS_CLUSTERED: f.lights.clustered, LIGHT_HEMISPHERE: f.lights.hemisphere,
    SHADOW_CONTACT: f.shadows.contact, A3D_PARITY_POINTS: pointBits !== 0, A3D_PARITY_SPRITE: sprite,
    A3D_POINT_TRANSFORM: transformed, A3D_BILLBOARD_MASK: mask, A3D_POINT_UNCAPPED: uncapped,
    A3D_PARITY_POINT_ATTENUATION: Boolean(point?.attenuated), A3D_PARITY_POINT_MAP: Boolean(point?.mapped), A3D_PARITY_POINT_ROUND: Boolean(point?.round)
  };
  for (const [name, present] of Object.entries(expected)) {
    const defined = Object.prototype.hasOwnProperty.call(descriptor.defines, name);
    if (defined !== present || (present && descriptor.defines[name] !== true && descriptor.defines[name] !== 1)) {
      unsupported(`defines.${name}`, `inconsistent ${name} define`);
    }
  }
  const allowedDefines = new Set([...Object.keys(expected), ...(skinning ? ["A3D_SKINNING"] : []), ...(morph ? ["A3D_MORPH", "A3D_MORPH_MAX_ACTIVE"] : []), "A3D_NUM_DIRECT_LIGHTS", "NUM_DIR_LIGHTS", "NUM_POINT_LIGHTS", "NUM_SPOT_LIGHTS", "NUM_RECT_LIGHTS", "NUM_SHADOW_CASCADES", "NUM_LOCAL_SHADOWS", "SHADOW_PCF_TAPS", "A3D_SHADOW_FILTER"]);
  for (const name of Object.keys(descriptor.defines)) if (!allowedDefines.has(name)) unsupported(`defines.${name}`, `define ${name}`);
  const tagged = fraction && f.alphaMode !== "blend" && !alphaToCoverage;
  if (tagged && outputSrgb) unsupported("features.a3d.output.srgb", "indirect-fraction tags on direct output");

  const resources: GeneratedUnlitTextureResource[] = [];
  if (baseMap) resources.push({ uniform: "u_baseColorMap", samplerBinding: 1, textureBinding: 2, dimension: "2d", sampleType: "filterable-float" });
  if (emissiveMap) resources.push({ uniform: "u_emissiveMap", samplerBinding: 3, textureBinding: 4, dimension: "2d", sampleType: "filterable-float" });
  if (mask) resources.push({ uniform: "u_billboardMask", samplerBinding: 7, textureBinding: 8, dimension: "2d", sampleType: "filterable-float" });
  if (point?.mapped) resources.push({ uniform: "u_pointMap", samplerBinding: 5, textureBinding: 6, dimension: "2d", sampleType: "filterable-float" });
  const instanceStart = skinning === 8 ? 10 : 8;
  const instanceLocations = f.instancing && !instanceTexture ? Array.from({ length: f.instancing.color ? 5 : 4 }, (_, i) => instanceStart + i) : [];
  const vertexInput = ["@location(0) position: vec3f", ...(p0 ? [`@location(2) uv: ${uvType(0)}`] : []), ...(point ? ["@location(3) pointCorner: vec2f"] : []), ...(p1 ? [`@location(7) uv1: ${uvType(1)}`] : []),
    ...(skinning ? ["@location(5) joints: vec4f", "@location(6) weights: vec4f"] : []),
    ...(skinning === 8 ? ["@location(8) joints1: vec4f", "@location(9) weights1: vec4f"] : []),
    ...(morph ? ["@builtin(vertex_index) vertexIndex: u32"] : []), ...(instanceTexture ? ["@builtin(instance_index) instanceIndex: u32"] : []),
    ...(p2 ? [`@location(13) uv2: ${uvType(2)}`] : []), ...(p3 ? [`@location(15) uv3: ${uvType(3)}`] : []),
    ...(f.vertexColors ? ["@location(4) color: vec4f"] : []), ...instanceLocations.map((location, i) => `@location(${location}) instance${i === 4 ? "Color" : i}: vec4f`)].join(", ");
  const varyings = `${p2 ? `@location(9) uv2: ${uvType(2)},` : ""} ${p3 ? `@location(10) uv3: ${uvType(3)},` : ""} @location(0) ${point ? "@interpolate(flat) " : ""}world: vec3f, ${clipping ? `@location(1) ${point ? "@interpolate(flat) " : ""}local: vec3f,` : ""} ${p0 ? `@location(2) uv: ${uvType(0)},` : ""} ${p1 ? `@location(3) uv1: ${uvType(1)},` : ""} ${f.vertexColors ? "@location(4) color: vec4f," : ""} ${f.instancing?.color ? "@location(5) instanceColor: vec4f," : ""} ${point ? "@location(6) @interpolate(linear) pointCoord: vec2f, @location(7) pointInvalid: f32," : ""} ${sprite && clipping ? "@location(8) v_worldPos: vec3f," : ""}`;
  const vertex = `${materialStruct}\n${skinningWgsl}\n${morphWgsl}\n${instanceTexture ? `${INSTANCE_TEXTURE_WGSL}\n` : ""}${FRAME}\n${ZERO_TO_ONE_PROJECTION_WGSL}\n${point ? NATIVE_POINT_WGSL : ""}
struct VertexOutput { @builtin(position) position: vec4f, ${varyings} };
@vertex fn vs_main(${vertexInput}) -> VertexOutput {
  var output: VertexOutput;${instanceTexture ? `\n  ${instanceTextureFetchWgsl(Boolean(f.instancing?.color))}` : ""}
  ${deformed ? `var deformedPosition = position;
  ${f.vertexColors ? "var deformedColor = color;" : ""}
  ${deformationBody(mode, f.vertexColors, false)}` : ""}
  let local = material.geometry * vec4f(${deformed ? "deformedPosition" : "position"}, 1.0);
  ${sprite ? SPRITE_VERTEX(Boolean(f.instancing), clipping) : `let world = material.model * ${f.instancing ? "mat4x4f(instance0, instance1, instance2, instance3) * " : ""}local;
  let clip = frame.viewProjection * world;`}
  ${point ? `var expanded = A3dPointExpansion(vec4f(2.0, 2.0, 2.0, 1.0), 1.0);
  if (a3dPointCanExpand(clip, ${point.attenuated}) && a3dPointCenterInSceneClip(clip)) {
    let pixels = ${uncapped ? point.attenuated ? "material.pointRaster.x * (0.5 * frame.resolutionFarTime.y) / max(clip.w, 1e-3)" : "material.pointRaster.x" : `a3dPointPixelSize(material.pointRaster.x, frame.resolutionFarTime.y, clip.w, ${point.attenuated}, material.pointRaster.w)`};
    expanded = a3dPointExpandSceneClip(clip, pointCorner, pixels, material.pointRaster.yz);
  }
  output.position = vec4f(expanded.clip.xy, ${rasterClipDepthWgsl("expanded.clip")}, expanded.clip.w);
  output.pointCoord = pointCorner; output.pointInvalid = expanded.invalid;` : `output.position = vec4f(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);`}
  output.world = world.xyz;
  ${clipping ? (sprite ? "output.local = v_localPos; output.v_worldPos = v_worldPos;" : "output.local = local.xyz;") : ""}
  ${p0 ? "output.uv = uv;" : ""} ${p1 ? "output.uv1 = uv1;" : ""}
  ${p2 ? "output.uv2 = uv2;" : ""} ${p3 ? "output.uv3 = uv3;" : ""}
  ${f.vertexColors ? deformed ? "output.color = deformedColor;" : "output.color = color;" : ""} ${f.instancing?.color ? "output.instanceColor = instanceColor;" : ""}
  return output;
}`;
  const textureDecls = resources.map(resource => `@group(0) @binding(${resource.samplerBinding}) var ${resource.uniform}Sampler: sampler;\n@group(0) @binding(${resource.textureBinding}) var ${resource.uniform}Texture: texture_2d<f32>;`).join("\n");
  const uv = (set: number): string => uvStreams.wide[set % 4] ? generatedUvRead("input.", set) : `input.${uvStreamName(set % 4)}`;
  const policy = readOutputCode(f.features);
  const transfer = policy >= 3 ? "a3dDisplayTransfer" : "generatedUnlitEncodeOutput";
  const encoded = transfer + "(color)" + (policy % 3 === 2 ? " + vec3f(a3dMaterialNoise(input.position.xy))" : "");
  const tag = !outputSrgb && f.alphaMode !== "blend" && !alphaToCoverage && policy ? " + " + (4 * policy) + ".0" : "";
  const premultiplied = f.features[SOURCE_PREMULTIPLIED] === true;
  const fragment = `${f.features[ALPHA_HASH] ? ALPHA_HASH_WGSL : ""}
${materialStruct}\n${FRAME}\n${textureDecls}\n${point ? NATIVE_POINT_WGSL : ""}\n${clipping ? CLIPPING : ""}\n${logDepth ? LOG_DEPTH : ""}\n${baseMap || emissiveMap || point?.mapped || mask ? MAP_UV : ""}\n${baseMap ? TEXTURE_MAPPING_WGSL : ""}\n${outputSrgb ? (policy >= 3 ? DISPLAY_TRANSFER_WGSL : OUTPUT) : ""}
${outputSrgb && policy % 3 === 2 ? MATERIAL_NOISE_WGSL : ""}\n${prd07Fog ? prd07FogWgsl("material", prd07Fog.endsWith("-noise")) : ""}
struct FragmentInput { @builtin(position) position: vec4f, ${varyings} };
${writesDepthCoverage ? "struct GeneratedDepthCoverageOutput { @location(0) color: vec4f, @location(1) depthCoverage: vec4f, };" : ""}
${logDepth && !writesDepthCoverage ? "struct GeneratedLogDepthOutput { @location(0) color: vec4f, @builtin(frag_depth) depth: f32, };" : ""}
@fragment fn fs_main(input: FragmentInput) -> ${writesDepthCoverage ? "GeneratedDepthCoverageOutput" : logDepth ? "GeneratedLogDepthOutput" : "@location(0) vec4f"} {
  ${premultiplied ? "var" : "let"} base = material.baseColor${f.vertexColors ? " * input.color" : ""}${f.instancing?.color ? " * input.instanceColor" : ""}${baseMap ? ` * textureSample(u_baseColorMapTexture, u_baseColorMapSampler, generatedUnlitMapUv(${unlitMappedBaseUv(uv(baseMap.uvSet))}, material.baseUv, material.mapControls.x))` : ""}${point?.mapped ? transformed ? " * textureSample(u_pointMapTexture, u_pointMapSampler, generatedUnlitMapUv(input.pointCoord, material.pointUv, material.mapControls.z))" : " * textureSample(u_pointMapTexture, u_pointMapSampler, input.pointCoord)" : ""}${mask ? ` * vec4f(1.0, 1.0, 1.0, textureSample(u_billboardMaskTexture, u_billboardMaskSampler, generatedUnlitMapUv(${point ? "input.pointCoord" : "input.uv"}, material.maskUv, material.mapControls.w)).g)` : ""}${packedLoopColor ? " * material.packedLoopColor" : ""};
  ${emissiveMap ? `let emissiveSample = textureSample(u_emissiveMapTexture, u_emissiveMapSampler, generatedUnlitMapUv(${uv(emissiveMap.uvSet)}, material.emissiveUv, material.mapControls.y)).rgb;` : ""}
  ${point ? "if (input.pointInvalid > 0.0) { discard; }" : ""}
  ${point?.round ? "if (!a3dPointInRoundFootprint(input.pointCoord)) { discard; }" : ""}
  ${premultiplied ? `base = vec4f(select(vec3f(0.0), base.rgb / max(base.a, 1e-20), base.a > 0.0), base.a);` : ""}
  ${f.features[ALPHA_HASH] ? `if (base.a <= a3dAlphaHash(input.world)) { discard; }` : ""}
  ${alphaToCoverage ? GENERATED_ALPHA_TO_COVERAGE_WGSL("base.a", "material.alphaControls.x") : f.alphaMode === "mask" ? "if (base.a < material.alphaControls.x) { discard; }" : ""}
  let ${f.fog === "none" && !prd07Fog ? "color" : "unfogged"} = max(base.rgb + material.emissive.rgb * material.emissive.a${emissiveMap ? " * emissiveSample" : ""}, ${f.features[WIDE_GAMUT_COLOR] === true ? "min(base.rgb * 65504.0 + material.emissive.rgb, vec3f(0.0))" : "vec3f(0.0)"});
  ${prd07Fog ? "let color = a3dPrd07ApplyFog(unfogged, input.world, max(-(frame.view * vec4f(input.world, 1.0)).z, 0.0));" : ""}
  ${f.fog !== "none" && !prd07Fog ? `let eyeDepth = -(frame.view * vec4f(input.world, 1.0)).z;
  let fogDepth = select(eyeDepth, length(input.world - frame.cameraPositionNear.xyz), (u32(material.fogColor.w) & 1u) != 0u);
  ${f.fog === "linear" ? "let tFog = clamp((fogDepth - material.fogParams.x) / max(material.fogParams.y - material.fogParams.x, 0.0001), 0.0, 1.0); let fogAmount = select(smoothstep(0.0, 1.0, tFog), tFog, material.fogColor.w >= 2.0);" : `let density = material.fogParams.z${f.fog === "height" || f.fog === "exp" ? " * exp(-max(input.world.y, 0.0) * material.fogParams.w)" : ""};
  let distance = density * fogDepth;
  let fogAmount = ${f.fog === "exp" ? "1.0 - exp(-max(distance, 0.0))" : "clamp(1.0 - exp(-distance * distance), 0.0, 1.0)"};`}
  let color = mix(unfogged, material.fogColor.rgb, fogAmount);` : ""}
  ${clipping ? `if (!generatedUnlitClipRetains(${sprite ? "input.v_worldPos" : "input.world"}, input.local)) { discard; }` : ""}
  ${writesDepthCoverage
    ? `return GeneratedDepthCoverageOutput(vec4f(color, 1.0), vec4f(1.0, 0.0, 0.0, 0.0));` /* depth coverage rejects logarithmic depth (depthCoverageUnsupportedReason) */
    : logDepth
      ? `return GeneratedLogDepthOutput(vec4f(${outputSrgb ? encoded : "color"}${f.features[OUTPUT_PREMULTIPLIED] ? " * base.a" : ""}, ${tagged ? "2.0" : f.alphaMode === "blend" ? "base.a" : alphaToCoverage ? "a3dCoverage" : "1.0"}${tag}), generatedUnlitLogFragmentDepth(input.world));`
      : `return vec4f(${outputSrgb ? encoded : "color"}${f.features[OUTPUT_PREMULTIPLIED] ? " * base.a" : ""}, ${tagged ? "2.0" : f.alphaMode === "blend" ? "base.a" : alphaToCoverage ? "a3dCoverage" : "1.0"}${tag});`}
}`;
  return Object.freeze<GeneratedUnlitProgram>({ vertex, fragment: applyOutputWgsl(fragment, outputHookSource(f.features[OUTPUT_HOOK_FEATURE], "wgsl"), "input.world"),
    vertexEntryPoint: "vs_main", fragmentEntryPoint: "fs_main",
    materialBinding: { group: 0, binding: 0, byteLength: deformed ? DEFORMED_UNLIT_MATERIAL_LAYOUT.size : GENERATED_UNLIT_MATERIAL_LAYOUT.size },
    frameBinding: { group: 1, binding: 0, minimumByteLength: 304 }, resources,
    skinning, morph, jointKinds, deformationResources,
    wideUvLocations: UV_STREAM_INPUT_LOCATIONS.filter((_, stream) => uvStreams.wide[stream]),
    requiredVertexLocations: [0, ...(p0 ? [2] : []), ...(point ? [3] : []), ...(f.vertexColors ? [4] : []), ...(skinning ? [5, 6] : []), ...(p1 ? [7] : []), ...(skinning === 8 ? [8, 9] : []), ...(p2 ? [13] : []), ...(p3 ? [15] : [])],
    requiredInstanceLocations: instanceLocations,
    primitive, rasterTopology: isPoint ? "triangles" : primitive, point, sprite, clipping, packedLoopColor, writesDepthCoverage, logarithmicDepth: logDepth, alphaToCoverage,
    fog: f.fog as GeneratedUnlitProgram["fog"], prd07Fog: prd07Fog !== undefined, requiresFloatColorAttachment: tagged || tag !== "" });
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as const;
function numbers(uniforms: ReadonlyMap<string, UniformValue>, name: string, length: number, fallback: readonly number[]): number[] {
  const value = uniforms.get(name);
  if (value === undefined) return [...fallback];
  if (typeof value === "number" && length === 1 && Number.isFinite(value) && Number.isFinite(Math.fround(value))) return [value];
  if (Array.isArray(value) || (ArrayBuffer.isView(value) && !(value instanceof DataView))) {
    const result = Array.from(value as ArrayLike<number>);
    if (result.length === length && result.every(number => Number.isFinite(number) && Number.isFinite(Math.fround(number)))) return result;
  }
  throw new RenderDeviceError(`Invalid ${name}`, "WEBGPU_UNLIT_UNIFORM_INVALID", { name });
}

export function packGeneratedUnlitMaterialUniforms(uniforms: ReadonlyMap<string, UniformValue>, packedLoopColor = false, deformed = false): Uint8Array {
  const memberValue = packedLoopColor ? uniforms.get("u_a3dPackedLoopColor") : undefined;
  if (packedLoopColor && memberValue === undefined) throw new RenderDeviceError("Missing u_a3dPackedLoopColor", "WEBGPU_UNLIT_UNIFORM_INVALID", { name: "u_a3dPackedLoopColor" });
  const memberColor = memberValue === undefined ? [1, 1, 1, 1] : numbers(new Map([["u_a3dPackedLoopColor", memberValue]]), "u_a3dPackedLoopColor", 4, [1, 1, 1, 1]);
  const scalar = (name: string, fallback = 0): number => numbers(uniforms, name, 1, [fallback])[0]!;
  const uv = (name: string): number[] => [...numbers(uniforms, `${name}Offset`, 2, [0, 0]), ...numbers(uniforms, `${name}Scale`, 2, [1, 1])];
  const planes = numbers(uniforms, "u_a3dClipPlanes", 32, new Array<number>(32).fill(0));
  const groups = numbers(uniforms, "u_a3dClipGroups", 32, new Array<number>(32).fill(0));
  return writeShaderData(deformed ? DEFORMED_UNLIT_MATERIAL_LAYOUT : GENERATED_UNLIT_MATERIAL_LAYOUT, {
    ...(deformed ? deformationUniforms(uniforms) : {}),
    model: numbers(uniforms, "u_modelMatrix", 16, IDENTITY), geometry: numbers(uniforms, "u_geometryMatrix", 16, IDENTITY),
    baseColor: numbers(uniforms, "u_baseColor", 4, [1, 1, 1, 1]),
    emissive: [...numbers(uniforms, "u_emissiveColor", 3, [0, 0, 0]), scalar("u_emissiveStrength")],
    baseMapping: numbers(uniforms, "u_baseColorMapping", 4, [0, 0, 0, 0]),
    baseLinear: numbers(uniforms, "u_baseColorLinear", 4, [0, 0, 0, 0]),
    baseUv: uv("u_baseColorTexture"), emissiveUv: uv("u_emissiveTexture"),
    pointUv: uv("u_pointMap"), maskUv: uv("u_billboardMask"),
    mapControls: [scalar("u_baseColorTextureRotation"), scalar("u_emissiveTextureRotation"), scalar("u_pointMapRotation"), scalar("u_billboardMaskRotation")],
    alphaControls: [scalar("u_alphaCutoff"), 0, 0, 0],
    fogColor: [...numbers(uniforms, "u_fogColor", 3, [0, 0, 0]), scalar("u_fogSelection")],
    fogParams: [...numbers(uniforms, "u_fogRange", 2, [0, 1]), scalar("u_fogDensity"), scalar("u_fogHeightFalloff")],
    pointRaster: [scalar("u_pointSize", 1), ...numbers(uniforms, "u_a3dPointViewport", 2, [1, 1]), scalar("u_pointMaxScreen", 0.12)],
    clipPlanes: Array.from({ length: 8 }, (_, index) => planes.slice(index * 4, index * 4 + 4)),
    clipGroups: Array.from({ length: 8 }, (_, index) => groups.slice(index * 4, index * 4 + 4)),
    clipControl: [scalar("u_a3dClipGroupCount"), 0, 0, 0],
    packedLoopColor: memberColor,
    logDepthView: numbers(uniforms, "u_a3dLogDepthView", 16, IDENTITY),
    logDepthRange: [...numbers(uniforms, "u_a3dLogDepthRange", 2, [1, 2]), 0, 0],
    sprite: [scalar("u_spriteRotation"), ...numbers(uniforms, "u_spriteCenter", 2, [0.5, 0.5]), scalar("u_spriteSizeAttenuation", 1)],
    spriteViewToWorld: numbers(uniforms, "u_a3dSpriteViewToWorld", 16, IDENTITY),
    spriteWorldToObject: numbers(uniforms, "u_a3dSpriteWorldToObject", 16, IDENTITY),
    // Only a program that selected the stock prd07.fog feature receives u_fogMode (its bindUniforms always writes it).
    ...packPrd07FogWgslFields(uniforms, (name, length, fallback) => uniforms.has("u_fogMode") ? numbers(uniforms, name, length, fallback) : [...fallback])
  });
}
