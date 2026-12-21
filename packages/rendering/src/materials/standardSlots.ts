import { trackStockFeature } from "./stockRecord";
/**
 * materials/standardSlots.ts: three.js r187 parity (step 8), the texture slots of the standard material that the
 * generated PBR program did not have: `displacementMap` (with `displacementScale` / `displacementBias`), `alphaMap`
 * and `lightMap` (with `lightMapIntensity`).
 *
 * Each slot is one C-02 ShaderFeature. A feature selects only for a lit generated program whose material carries the
 * slot's texture parameter and whose geometry has the UV set the slot reads, so a material without the slot gets no
 * feature bit, no define and no chunk: its program text and uniform set are the ones it had before this module.
 *
 *   parity.displacementMap  vertex:pars + vertex:world     moves the vertex along its object normal, after morph,
 *                                                          skinning and wind, and before the instance transform
 *   parity.alphaMap         fragment:pars + fragment:alpha  multiplies alpha by the map's green channel
 *   parity.lightMap         fragment:pars + fragment:emissive adds the map as diffuse irradiance (three.js units:
 *                                                          the surface shows `texel * intensity * albedo / pi`)
 *
 * The feature value is the UV set ("uv0" or "uv1"), so the UV set is part of the program key. Offset, scale and
 * rotation stay live uniforms taken from the texture binding. The WGSL twins are `webgpu/GeneratedPbrStandardSlots.ts`.
 */
import { registerShaderChunk, shaderChunk, type ShaderChunk, type ShaderFeature, type ShaderFeatureSelectInput } from "../contracts/program";
import { registerDepthVariantFeature, withStockDepthRegistration, type DepthVariantFeature } from "../contracts/shadows";
import { Material } from "../Material.js";
import { MaterialInstance } from "../MaterialInstance.js";
import type { UniformValue } from "../RenderDevice";
import { isTextureBinding } from "../TextureBinding.js";
import {
  STANDARD_ALPHA_MAP_FEATURE, STANDARD_ALPHA_MAP_TEXTURE_PARAM, STANDARD_DISPLACEMENT_BIAS_PARAM, STANDARD_DISPLACEMENT_FEATURE,
  STANDARD_DISPLACEMENT_SCALE_PARAM, STANDARD_DISPLACEMENT_TEXTURE_PARAM, STANDARD_LIGHT_MAP_FEATURE, STANDARD_LIGHT_MAP_INTENSITY_PARAM,
  STANDARD_LIGHT_MAP_TEXTURE_PARAM, STANDARD_REFLECTION_COLOR_PARAM, STANDARD_REFLECTION_MAP_FEATURE, STANDARD_REFLECTION_MAP_TEXTURE_PARAM,
  STANDARD_SCENE_REFLECTION_FEATURE, STANDARD_SLOTS_MARKER_UNIFORM
} from "../webgpu/GeneratedPbrStandardSlots";

export {
  STANDARD_REFLECTION_COLOR_PARAM, STANDARD_REFLECTION_MAP_FEATURE, STANDARD_REFLECTION_MAP_TEXTURE_PARAM, STANDARD_SCENE_REFLECTION_FEATURE
} from "../webgpu/GeneratedPbrStandardSlots";
export {
  STANDARD_ALPHA_MAP_FEATURE, STANDARD_ALPHA_MAP_TEXTURE_PARAM, STANDARD_DISPLACEMENT_BIAS_PARAM, STANDARD_DISPLACEMENT_FEATURE,
  STANDARD_DISPLACEMENT_SCALE_PARAM, STANDARD_DISPLACEMENT_TEXTURE_PARAM, STANDARD_LIGHT_MAP_FEATURE, STANDARD_LIGHT_MAP_INTENSITY_PARAM,
  STANDARD_LIGHT_MAP_TEXTURE_PARAM, STANDARD_SLOT_FEATURE_IDS, STANDARD_SLOTS_MARKER_UNIFORM
} from "../webgpu/GeneratedPbrStandardSlots";

/** The feature value: which UV set the slot samples. */
export type StandardSlotUvSet = "uv0" | "uv1";

const FLAG = "A3D_QR_MATERIALS";
const OWNER = "prd04" as const;

type ParameterSource = { getParameter(name: string): UniformValue | undefined };

/** `vec2 name(vec2 uv)`: scale, rotate, then offset, the order the other generated map transforms use. */
function uvTransformGlsl(fn: string, texture: string): string {
  return `uniform vec2 ${texture}Offset;
uniform vec2 ${texture}Scale;
uniform float ${texture}Rotation;
vec2 ${fn}(vec2 uv) {
  vec2 p = uv * ${texture}Scale;
  float c = cos(${texture}Rotation), s = sin(${texture}Rotation);
  return vec2(c * p.x - s * p.y, s * p.x + c * p.y) + ${texture}Offset;
}`;
}

const DISPLACEMENT_PARS: ShaderChunk = {
  name: "a3d_std_displacement_pars",
  owner: OWNER,
  stage: "vertex",
  glsl: /* glsl */ `
uniform sampler2D ${STANDARD_DISPLACEMENT_TEXTURE_PARAM};
uniform float ${STANDARD_DISPLACEMENT_SCALE_PARAM};
uniform float ${STANDARD_DISPLACEMENT_BIAS_PARAM};
${uvTransformGlsl("a3dStdDisplacementUv", STANDARD_DISPLACEMENT_TEXTURE_PARAM)}
`
};

/**
 * `transformed`, `objectNormal`, `a3dLocal`, `a3dWorld` and `instanceMatrix` are the generator's vertex locals.
 * The body reads the UV stream the slot's value declared (`A3D_NEED_UV0` / `A3D_NEED_UV1`); a program that declares
 * neither (no UV set selected, e.g. a depth/velocity record without texture coordinates) has nothing to sample and
 * keeps the undisplaced position instead of reading an undeclared attribute.
 */
const DISPLACEMENT_CALL: ShaderChunk = {
  name: "a3d_std_displacement_call",
  owner: OWNER,
  stage: "vertex",
  requires: [DISPLACEMENT_PARS.name],
  glsl: /* glsl */ `#if defined(A3D_STD_DISPLACEMENT_MAP_UV1) || defined(A3D_NEED_UV0)
{
#ifdef A3D_STD_DISPLACEMENT_MAP_UV1
  vec2 a3dStdDisplacementCoord = a3dStdDisplacementUv(a_uv1);
#else
  vec2 a3dStdDisplacementCoord = a3dStdDisplacementUv(a_uv);
#endif
  float a3dStdNormalLength = length(objectNormal);
  if (a3dStdNormalLength > 1e-4) {
    transformed += objectNormal / a3dStdNormalLength * (textureLod(${STANDARD_DISPLACEMENT_TEXTURE_PARAM}, a3dStdDisplacementCoord, 0.0).r * ${STANDARD_DISPLACEMENT_SCALE_PARAM} + ${STANDARD_DISPLACEMENT_BIAS_PARAM});
    a3dLocal = u_geometryMatrix * vec4(transformed, 1.0);
    a3dWorld = u_modelMatrix * instanceMatrix * a3dLocal;
  }
}
#endif`
};

const ALPHA_MAP_PARS: ShaderChunk = {
  name: "a3d_std_alpha_map_pars",
  owner: OWNER,
  stage: "fragment",
  glsl: /* glsl */ `
uniform sampler2D ${STANDARD_ALPHA_MAP_TEXTURE_PARAM};
${uvTransformGlsl("a3dStdAlphaMapUv", STANDARD_ALPHA_MAP_TEXTURE_PARAM)}
`
};

/** Runs before the generator's alpha-mode handling, so a mask cutoff and blending both see the mapped alpha. */
const ALPHA_MAP_CALL: ShaderChunk = {
  name: "a3d_std_alpha_map_call",
  owner: OWNER,
  stage: "fragment",
  requires: [ALPHA_MAP_PARS.name],
  glsl: /* glsl */ `#ifdef A3D_STD_ALPHA_MAP_UV1
a3dAlpha *= texture(${STANDARD_ALPHA_MAP_TEXTURE_PARAM}, a3dStdAlphaMapUv(v_uv1)).g;
#else
a3dAlpha *= texture(${STANDARD_ALPHA_MAP_TEXTURE_PARAM}, a3dStdAlphaMapUv(v_uv)).g;
#endif`
};

const LIGHT_MAP_PARS: ShaderChunk = {
  name: "a3d_std_light_map_pars",
  owner: OWNER,
  stage: "fragment",
  glsl: /* glsl */ `
uniform sampler2D ${STANDARD_LIGHT_MAP_TEXTURE_PARAM};
uniform float ${STANDARD_LIGHT_MAP_INTENSITY_PARAM};
${uvTransformGlsl("a3dStdLightMapUv", STANDARD_LIGHT_MAP_TEXTURE_PARAM)}
`
};

/**
 * Joins at `fragment:emissive`, after the direct, indirect and lobe terms and before the colour is summed, so it adds
 * to the indirect diffuse light of every lit variant (default indirect body, PRD-02 IBL, advanced lighting). An extra
 * `fragment:indirect` contributor is refused by the advanced-lighting and diffuse-transmission programs. The occlusion
 * map scales baked light too (`a3dAo` is declared by both indirect bodies).
 */
const LIGHT_MAP_CALL: ShaderChunk = {
  name: "a3d_std_light_map_call",
  owner: OWNER,
  stage: "fragment",
  requires: [LIGHT_MAP_PARS.name],
  glsl: /* glsl */ `{
#ifdef A3D_STD_LIGHT_MAP_UV1
  vec3 a3dStdLightMapTexel = texture(${STANDARD_LIGHT_MAP_TEXTURE_PARAM}, a3dStdLightMapUv(v_uv1)).rgb;
#else
  vec3 a3dStdLightMapTexel = texture(${STANDARD_LIGHT_MAP_TEXTURE_PARAM}, a3dStdLightMapUv(v_uv)).rgb;
#endif
  vec3 a3dStdLightMapDiffuse = a3dIndirectDiffuse(a3dStdLightMapTexel * ${STANDARD_LIGHT_MAP_INTENSITY_PARAM}, V, N, material);
#ifdef USE_OCCLUSION_MAP
  a3dStdLightMapDiffuse *= a3dAo;
#endif
#ifndef A3D_NATIVE_BAKED_LIGHTMAP
  indirectDiffuse += a3dStdLightMapDiffuse;
#endif
}`
};

const REFLECTION_MAP_PARS: ShaderChunk = {
  name: "a3d_std_reflection_map_pars",
  owner: OWNER,
  stage: "fragment",
  glsl: /* glsl */ `
uniform sampler2D ${STANDARD_REFLECTION_MAP_TEXTURE_PARAM};
vec2 a3dStdReflectionUv(vec3 direction) {
  vec3 d = normalize(direction);
  return vec2(fract(atan(d.z, d.x) / 6.283185307 + 0.5), clamp(acos(clamp(d.y, -1.0, 1.0)) / 3.141592654, 0.0, 1.0));
}
`
};

/**
 * Phong environment reflection (FBX ReflectionColor x ReflectionFactor x envLookup): the equirectangular map, whose
 * texels already carry the colour and factor, sampled along reflect(-V, N) and added to the emitted light, so it
 * sits on top of the lit result unaffected by lights or Fresnel. Level 0, so the longitude seam has no derivative
 * artefact. Same longitude/latitude convention as the generated equirectangular environment.
 */
const REFLECTION_MAP_CALL: ShaderChunk = {
  name: "a3d_std_reflection_map_call",
  owner: OWNER,
  stage: "fragment",
  requires: [REFLECTION_MAP_PARS.name],
  glsl: /* glsl */ `a3dEmissive += textureLod(${STANDARD_REFLECTION_MAP_TEXTURE_PARAM}, a3dStdReflectionUv(reflect(-V, N)), 0.0).rgb;`
};

const SCENE_REFLECTION_PARS: ShaderChunk = {
  name: "a3d_std_scene_reflection_pars",
  owner: OWNER,
  stage: "fragment",
  glsl: /* glsl */ `
uniform vec3 ${STANDARD_REFLECTION_COLOR_PARAM};
// The renderer's default procedural sky (DEFAULT_RENDERER_ENVIRONMENT_LIGHTING.proceduralMap) as a mirror sees it: the
// procedural specular radiance at roughness 0 with the default sky, horizon, ground and specular colours.
vec3 a3dStdDefaultSkyReflection(vec3 r) {
  float band = pow(clamp(r.y * 0.5 + 0.5, 0.0, 1.0), 18.0);
  float horizon = pow(clamp(1.0 - abs(r.y), 0.0, 1.0), 14.0);
  float side = pow(clamp(abs(r.x), 0.0, 1.0), 10.0) * smoothstep(0.0, 0.72, 1.0 - abs(r.y));
  float overhead = pow(clamp(r.y * 0.5 + 0.5, 0.0, 1.0), 22.0);
  return (vec3(1.0, 0.94, 0.78) * max(band, 0.04) + vec3(0.94, 0.82, 0.62) * horizon * 0.42
    + vec3(0.64, 0.76, 0.94) * overhead * 0.28 + vec3(0.12, 0.13, 0.15) * side * 0.22) * 0.82;
}
`
};

/**
 * Phong reflection without a map (FBX ReflectionColor x ReflectionFactor x envLookup): the environment this program
 * already shades its specular with, sampled as a mirror along reflect(-V, N) and tinted by the reflection colour,
 * added to the emitted light like the map variant. The environment is the PRD-02 probe when the program has it, else
 * the sampled environment map, else the procedural sky, else the renderer's default sky; local reflection probes
 * blend in as they do for the specular term.
 */
const SCENE_REFLECTION_CALL: ShaderChunk = {
  name: "a3d_std_scene_reflection_call",
  owner: OWNER,
  stage: "fragment",
  requires: [SCENE_REFLECTION_PARS.name],
  glsl: /* glsl */ `{
  vec3 a3dStdSceneDirection = reflect(-V, N);
#if defined(A3D_PRD02_IBL)
  vec3 a3dStdSceneRadiance = a3dProbeRadiance(a3dStdSceneDirection, 0.0);
#elif defined(A3D_ENV_SAMPLE)
  vec3 a3dStdSceneRadiance = a3dSampleEnvironment(a3dStdSceneDirection, 0.0);
#elif defined(LIGHT_HEMISPHERE)
  vec3 a3dStdSceneRadiance = a3dProceduralSpecularRadiance(a3dStdSceneDirection, 0.0);
#else
  vec3 a3dStdSceneRadiance = a3dStdDefaultSkyReflection(normalize(a3dStdSceneDirection));
#endif
#ifdef A3D_LOCAL_PROBE
  a3dStdSceneRadiance = a3dStdSceneRadiance * a3d_probeGlobalWeight() + a3d_probeSpecular(v_worldPosition, a3dStdSceneDirection, 0.0) * u_a3dLocalProbeIntensity;
#endif
  a3dEmissive += ${STANDARD_REFLECTION_COLOR_PARAM} * a3dStdSceneRadiance;
}`
};

export const STANDARD_SLOT_CHUNKS: readonly ShaderChunk[] = [
  DISPLACEMENT_PARS, DISPLACEMENT_CALL, ALPHA_MAP_PARS, ALPHA_MAP_CALL, LIGHT_MAP_PARS, LIGHT_MAP_CALL, REFLECTION_MAP_PARS, REFLECTION_MAP_CALL,
  SCENE_REFLECTION_PARS, SCENE_REFLECTION_CALL
];

function geometryHasAttribute(input: ShaderFeatureSelectInput, semantic: string): boolean {
  const attributes = input.item.geometry?.vertexBuffer?.format?.attributes;
  if (!attributes) return false;
  for (let index = 0; index < attributes.length; index += 1) {
    const attribute = attributes[index]!;
    if (attribute.semantic === semantic || attribute.shaderName === `a_${semantic}`) return true;
  }
  return false;
}

/**
 * The UV set a slot reads for this draw, or undefined when the slot does not apply: no live texture on the material,
 * an unlit program, or a geometry without texture coordinates. The first lookup is the whole cost for a material
 * without the slot.
 */
export function standardSlotUvSet(input: ShaderFeatureSelectInput, textureParam: string): StandardSlotUvSet | undefined {
  const material = input.item.material as (ParameterSource & object) | undefined;
  if (!material) return undefined;
  const binding = material.getParameter(textureParam);
  if (binding === undefined) return undefined;
  if (!isTextureBinding(binding) || !binding.texture || binding.texture.disposed) return undefined;
  const base = material instanceof MaterialInstance ? material.baseMaterial : material;
  if (!(base instanceof Material) || base.disposed) return undefined;
  if (base.programFeatures({ flags: input.flags, tier: input.tier }).lighting !== "lit") return undefined;
  // A slot set to the second UV set reads the first one on a geometry that has only one.
  if (material.getParameter(`${textureParam}TexCoord`) === 1 && geometryHasAttribute(input, "uv1")) return "uv1";
  return geometryHasAttribute(input, "uv") ? "uv0" : undefined;
}

/**
 * Displacement needs a vertex normal, and is not applied to a draw of a merged batch: the batch places each member
 * with its own matrix after this stage, and the displaced position would be placed with the batch's matrix instead.
 */
function displacementApplies(input: ShaderFeatureSelectInput): boolean {
  if ((input.item as { readonly multiDraw?: unknown }).multiDraw !== undefined) return false;
  return geometryHasAttribute(input, "normal");
}

function slotDefines(token: string, value: string | number | boolean): Readonly<Record<string, string | number | true>> {
  if (value === "uv1") return { [token]: 1, [`${token}_UV1`]: 1, A3D_NEED_UV1: true };
  if (value === "uv0") return { [token]: 1, A3D_NEED_UV0: true };
  return {};
}

/** The binding's transform as live uniforms, plus the marker the WebGPU packer reads. */
function bindSlotTransform(item: { readonly material?: unknown }, textureParam: string, set: (name: string, value: UniformValue) => void): void {
  const binding = (item.material as ParameterSource | undefined)?.getParameter(textureParam);
  if (!isTextureBinding(binding)) return;
  set(`${textureParam}Offset`, binding.offset as readonly number[]);
  set(`${textureParam}Scale`, binding.scale as readonly number[]);
  set(`${textureParam}Rotation`, binding.rotation);
  set(STANDARD_SLOTS_MARKER_UNIFORM, 1);
}

/** `displacementMap`: the vertex moves along its normal by `texel.r * scale + bias`. */
export const displacementMapFeature: ShaderFeature = trackStockFeature({
  id: STANDARD_DISPLACEMENT_FEATURE,
  owner: OWNER,
  flag: FLAG,
  hooks: ["vertex:pars", "vertex:world"],
  chunks: [DISPLACEMENT_PARS.name, DISPLACEMENT_CALL.name],
  select(input: ShaderFeatureSelectInput) {
    return displacementApplies(input) ? standardSlotUvSet(input, STANDARD_DISPLACEMENT_TEXTURE_PARAM) : undefined;
  },
  defines(value): Readonly<Record<string, string | number | true>> {
    return slotDefines("A3D_STD_DISPLACEMENT_MAP", value);
  },
  bindUniforms(_value, item, set) {
    bindSlotTransform(item, STANDARD_DISPLACEMENT_TEXTURE_PARAM, set);
  }
});

/** `alphaMap`: alpha is multiplied by the map's green channel. */
export const alphaMapFeature: ShaderFeature = trackStockFeature({
  id: STANDARD_ALPHA_MAP_FEATURE,
  owner: OWNER,
  flag: FLAG,
  hooks: ["fragment:pars", "fragment:alpha"],
  chunks: [ALPHA_MAP_PARS.name, ALPHA_MAP_CALL.name],
  select(input: ShaderFeatureSelectInput) {
    return standardSlotUvSet(input, STANDARD_ALPHA_MAP_TEXTURE_PARAM);
  },
  defines(value): Readonly<Record<string, string | number | true>> {
    return slotDefines("A3D_STD_ALPHA_MAP", value);
  },
  bindUniforms(_value, item, set) {
    bindSlotTransform(item, STANDARD_ALPHA_MAP_TEXTURE_PARAM, set);
  }
});

/** `lightMap`: baked diffuse irradiance, `texel * lightMapIntensity`. */
export const lightMapFeature: ShaderFeature = trackStockFeature({
  id: STANDARD_LIGHT_MAP_FEATURE,
  owner: OWNER,
  flag: FLAG,
  hooks: ["fragment:pars", "fragment:emissive"],
  chunks: [LIGHT_MAP_PARS.name, LIGHT_MAP_CALL.name],
  select(input: ShaderFeatureSelectInput) {
    return standardSlotUvSet(input, STANDARD_LIGHT_MAP_TEXTURE_PARAM);
  },
  defines(value): Readonly<Record<string, string | number | true>> {
    return slotDefines("A3D_STD_LIGHT_MAP", value);
  },
  bindUniforms(_value, item, set) {
    bindSlotTransform(item, STANDARD_LIGHT_MAP_TEXTURE_PARAM, set);
  }
});

/**
 * `reflectionMap`: additive Phong environment reflection. Selects for a lit generated program whose material carries a
 * live `u_reflectionMapTexture`; it needs no UV set, so the value is the fixed "env".
 */
export const reflectionMapFeature: ShaderFeature = trackStockFeature({
  id: STANDARD_REFLECTION_MAP_FEATURE,
  owner: OWNER,
  flag: FLAG,
  hooks: ["fragment:pars", "fragment:emissive"],
  chunks: [REFLECTION_MAP_PARS.name, REFLECTION_MAP_CALL.name],
  select(input: ShaderFeatureSelectInput) {
    const material = input.item.material as (ParameterSource & object) | undefined;
    const binding = material?.getParameter(STANDARD_REFLECTION_MAP_TEXTURE_PARAM);
    if (!isTextureBinding(binding) || !binding.texture || binding.texture.disposed || binding.texture.dimension !== "2d") return undefined;
    const base = material instanceof MaterialInstance ? material.baseMaterial : material;
    if (!(base instanceof Material) || base.disposed) return undefined;
    return base.programFeatures({ flags: input.flags, tier: input.tier }).lighting === "lit" ? "env" : undefined;
  },
  defines(value): Readonly<Record<string, string | number | true>> {
    return value === "env" ? { A3D_STD_REFLECTION_MAP: 1 } : {};
  }
});

/** A finite, non-negative RGB reflection tint with some colour, or undefined. */
export function sceneReflectionColor(value: UniformValue | undefined): readonly [number, number, number] | undefined {
  if (!Array.isArray(value) && !(ArrayBuffer.isView(value) && !(value instanceof DataView))) return undefined;
  const rgb = value as ArrayLike<number>;
  if (rgb.length !== 3) return undefined;
  const color = [Number(rgb[0]), Number(rgb[1]), Number(rgb[2])] as const;
  return color.every((c) => Number.isFinite(c) && c >= 0) && color.some((c) => c > 0) ? color : undefined;
}

/**
 * `sceneReflection`: Phong reflection of the scene environment, for a lit generated program whose material carries a
 * reflection colour (`u_reflectionColor`) and no reflection map (the map variant, `reflectionMap`, then wins).
 */
export const sceneReflectionFeature: ShaderFeature = trackStockFeature({
  id: STANDARD_SCENE_REFLECTION_FEATURE,
  owner: OWNER,
  flag: FLAG,
  hooks: ["fragment:pars", "fragment:emissive"],
  chunks: [SCENE_REFLECTION_PARS.name, SCENE_REFLECTION_CALL.name],
  select(input: ShaderFeatureSelectInput) {
    const material = input.item.material as (ParameterSource & object) | undefined;
    if (!material || !sceneReflectionColor(material.getParameter(STANDARD_REFLECTION_COLOR_PARAM))) return undefined;
    if (reflectionMapFeature.select!(input) !== undefined) return undefined;
    const base = material instanceof MaterialInstance ? material.baseMaterial : material;
    if (!(base instanceof Material) || base.disposed) return undefined;
    return base.programFeatures({ flags: input.flags, tier: input.tier }).lighting === "lit" ? "scene" : undefined;
  },
  defines(value): Readonly<Record<string, string | number | true>> {
    return value === "scene" ? { A3D_STD_SCENE_REFLECTION: 1 } : {};
  },
  bindUniforms(_value, item, set) {
    const color = sceneReflectionColor((item.material as ParameterSource | undefined)?.getParameter(STANDARD_REFLECTION_COLOR_PARAM));
    set(STANDARD_REFLECTION_COLOR_PARAM, color ? [...color] : [0, 0, 0]);
    // The WebGPU packer writes the colour into the material block only for a marked draw.
    set(STANDARD_SLOTS_MARKER_UNIFORM, 1);
  }
});

export const STANDARD_SLOT_FEATURES: readonly ShaderFeature[] = [displacementMapFeature, alphaMapFeature, lightMapFeature, reflectionMapFeature, sceneReflectionFeature];


/**
 * Shadow depth: the caster is displaced the same way, so the shadow follows the displaced shape. The chunk is the
 * C-18 `a3dDeform` entry of the PRD-02 depth program, which declares only the position (and the alpha-test UV set),
 * so it declares the normal and the UV set it reads unless the depth program already did.
 */
const DISPLACEMENT_DEPTH: ShaderChunk = {
  name: "a3d_std_displacement_depth",
  owner: OWNER,
  stage: "vertex",
  glsl: /* glsl */ `
layout(location = 1) in vec3 a_normal;
#ifdef A3D_STD_DISPLACEMENT_MAP_UV1
#if !(A3D_DEPTH_ALPHA_MAP && A3D_DEPTH_ALPHA_UV1) && !(A3D_DEPTH_GREEN_MASK && A3D_DEPTH_MASK_UV1)
layout(location = 7) in vec2 a_uv1;
#endif
#else
#if !(A3D_DEPTH_ALPHA_MAP && !A3D_DEPTH_ALPHA_UV1 && !A3D_DEPTH_ALPHA_UV2 && !A3D_DEPTH_ALPHA_UV3) && !(A3D_DEPTH_GREEN_MASK && !A3D_DEPTH_MASK_UV1)
layout(location = 2) in vec2 a_uv;
#endif
#endif
uniform sampler2D ${STANDARD_DISPLACEMENT_TEXTURE_PARAM};
uniform float ${STANDARD_DISPLACEMENT_SCALE_PARAM};
uniform float ${STANDARD_DISPLACEMENT_BIAS_PARAM};
${uvTransformGlsl("a3dStdDisplacementUv", STANDARD_DISPLACEMENT_TEXTURE_PARAM)}
void a3dDeform(inout vec4 localPos, inout vec3 localNormal, inout vec4 localTangent) {
#ifdef A3D_STD_DISPLACEMENT_MAP_UV1
  vec2 a3dStdDisplacementCoord = a3dStdDisplacementUv(a_uv1.xy);
#else
  vec2 a3dStdDisplacementCoord = a3dStdDisplacementUv(a_uv.xy);
#endif
  float a3dStdNormalLength = length(localNormal);
  if (a3dStdNormalLength > 1e-4) {
    localPos.xyz += localNormal / a3dStdNormalLength * (textureLod(${STANDARD_DISPLACEMENT_TEXTURE_PARAM}, a3dStdDisplacementCoord, 0.0).r * ${STANDARD_DISPLACEMENT_SCALE_PARAM} + ${STANDARD_DISPLACEMENT_BIAS_PARAM});
  }
}
`
};

/**
 * Depth-pass twin of parity.displacementMap. Runs after skinning and wind.
 * A shadow proxy retains its own geometry.
 */
export const displacementMapDepthFeature: DepthVariantFeature = {
  id: STANDARD_DISPLACEMENT_FEATURE,
  owner: OWNER,
  flag: FLAG,
  passes: ["depth", "distance"],
  hooks: ["vertex:deform"],
  chunks: [DISPLACEMENT_DEPTH.name],
  select(input: ShaderFeatureSelectInput) {
    // A shadow proxy (a coarser stand-in geometry) has no normals or texture coordinates to displace with.
    if (input.item.shadowGeometry !== undefined || !displacementApplies(input)) return undefined;
    return standardSlotUvSet(input, STANDARD_DISPLACEMENT_TEXTURE_PARAM);
  },
  defines(value): Readonly<Record<string, string | number | true>> {
    return value === "uv1" ? { A3D_STD_DISPLACEMENT_MAP: 1, A3D_STD_DISPLACEMENT_MAP_UV1: 1 } : value === "uv0" ? { A3D_STD_DISPLACEMENT_MAP: 1 } : {};
  },
  bindUniforms(_value, item, set) {
    const material = item.material as ParameterSource | undefined;
    const binding = material?.getParameter(STANDARD_DISPLACEMENT_TEXTURE_PARAM);
    if (!isTextureBinding(binding)) return;
    set(STANDARD_DISPLACEMENT_TEXTURE_PARAM, binding);
    set(STANDARD_DISPLACEMENT_SCALE_PARAM, material?.getParameter(STANDARD_DISPLACEMENT_SCALE_PARAM) ?? 1);
    set(STANDARD_DISPLACEMENT_BIAS_PARAM, material?.getParameter(STANDARD_DISPLACEMENT_BIAS_PARAM) ?? 0);
    set(`${STANDARD_DISPLACEMENT_TEXTURE_PARAM}Offset`, binding.offset as readonly number[]);
    set(`${STANDARD_DISPLACEMENT_TEXTURE_PARAM}Scale`, binding.scale as readonly number[]);
    set(`${STANDARD_DISPLACEMENT_TEXTURE_PARAM}Rotation`, binding.rotation);
  }
};

/** True for the unchanged built-in displacement depth feature (the native depth shader lowers only that one). */
export function isStandardDisplacementDepthFeature(feature: { readonly id: string; readonly chunks: readonly string[] }): boolean {
  return feature === displacementMapDepthFeature && feature.chunks.length === 1 && feature.chunks[0] === DISPLACEMENT_DEPTH.name
    && shaderChunk(DISPLACEMENT_DEPTH.name) === DISPLACEMENT_DEPTH;
}

let depthRegistered = false;

/** Registers the slot chunks and the displacement depth feature; idempotent. The forward features register with the PRD-04 feature list. */
export function registerStandardSlotChunks(): void {
  for (const chunk of [...STANDARD_SLOT_CHUNKS, DISPLACEMENT_DEPTH]) {
    if (shaderChunk(chunk.name) === undefined) registerShaderChunk(chunk);
  }
  if (depthRegistered) return;
  depthRegistered = true;
  // Registered as a built-in depth provider, so frames that require audited depth providers keep their fast paths.
  withStockDepthRegistration(() => registerDepthVariantFeature(displacementMapDepthFeature));
}
