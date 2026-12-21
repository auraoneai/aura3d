/**
 * webgpu/GeneratedPbrStandardSlots.ts: WGSL half of the standard-material texture slots (three.js r187 parity, step 8):
 * `displacementMap`, `alphaMap` and `lightMap` on the generated PBR program. The GLSL half and the ShaderFeatures are
 * `materials/standardSlots.ts`; this module has no Material import so the native program template can use it.
 *
 * The slots add no member to the WebGPU material block. Their eighteen values are written into components of existing
 * members that every program leaves at zero, so the block keeps its size and a program without a slot keeps its exact
 * shader text. The packer writes them only for a draw whose selected slot feature set the marker uniform.
 */
import type { UniformValue } from "../RenderDevice";

export const STANDARD_DISPLACEMENT_FEATURE = "parity.displacementMap";
export const STANDARD_ALPHA_MAP_FEATURE = "parity.alphaMap";
export const STANDARD_LIGHT_MAP_FEATURE = "parity.lightMap";
/**
 * Classic (Phong) environment reflection: `texel(envMap, reflect(-view, n))` added to the emitted light, as the FBX
 * Phong reflection term `ReflectionColor * ReflectionFactor * envLookup` does. The map is equirectangular and carries
 * the colour and factor already multiplied in, so the term needs no uniform.
 */
export const STANDARD_REFLECTION_MAP_FEATURE = "parity.reflectionMap";
/**
 * Phong reflection without a reflection map: `reflectionColor * environment(reflect(-view, n))` added to the emitted
 * light, where the environment is whatever the program already shades its specular with, sampled as a mirror
 * (roughness 0): the PRD-02 probe (plus local probes), else the sampled environment map, else the procedural sky,
 * else the renderer's default procedural sky (`DEFAULT_RENDERER_ENVIRONMENT_LIGHTING`). The colour is
 * ReflectionColor x ReflectionFactor (`u_reflectionColor`).
 */
export const STANDARD_SCENE_REFLECTION_FEATURE = "parity.sceneReflection";

/** The three feature ids, for the native program validator and the generator's contributor allow-lists. */
export const STANDARD_SLOT_FEATURE_IDS: readonly string[] = [STANDARD_DISPLACEMENT_FEATURE, STANDARD_ALPHA_MAP_FEATURE, STANDARD_LIGHT_MAP_FEATURE, STANDARD_REFLECTION_MAP_FEATURE, STANDARD_SCENE_REFLECTION_FEATURE];

/** Material parameter names. Each `...Texture` is a TextureBinding; `...TextureTexCoord` (0 or 1) selects the UV set. */
export const STANDARD_DISPLACEMENT_TEXTURE_PARAM = "u_displacementTexture";
export const STANDARD_DISPLACEMENT_SCALE_PARAM = "u_displacementScale";
export const STANDARD_DISPLACEMENT_BIAS_PARAM = "u_displacementBias";
export const STANDARD_ALPHA_MAP_TEXTURE_PARAM = "u_alphaMapTexture";
export const STANDARD_LIGHT_MAP_TEXTURE_PARAM = "u_lightMapTexture";
export const STANDARD_LIGHT_MAP_INTENSITY_PARAM = "u_lightMapIntensity";
export const STANDARD_REFLECTION_MAP_TEXTURE_PARAM = "u_reflectionMapTexture";
/** Linear RGB reflection tint (ReflectionColor x ReflectionFactor) of `parity.sceneReflection`. */
export const STANDARD_REFLECTION_COLOR_PARAM = "u_reflectionColor";

/** Set by a selected slot feature for its draw: the WebGPU packer then writes the slot values into the block. */
export const STANDARD_SLOTS_MARKER_UNIFORM = "u_a3dStandardSlots";

/** UV set per selected slot; an absent key means the slot is not part of the program. */
export interface StandardSlotMode {
  readonly displacement?: 0 | 1;
  readonly alphaMap?: 0 | 1;
  readonly lightMap?: 0 | 1;
  /** The reflection map samples by direction, not by UV set; 0 marks it selected. */
  readonly reflectionMap?: 0;
  /** The scene (environment) reflection samples by direction; 0 marks it selected. */
  readonly sceneReflection?: 0;
}

interface SlotDescriptor {
  readonly features: { readonly features: Readonly<Record<string, string | number | boolean>> };
  readonly activeFeatures: readonly { readonly id: string; readonly value: string | number | boolean }[];
  readonly defines: Readonly<Record<string, string | number | true>>;
  readonly verifiedFeatures?: readonly string[];
}

const SLOTS: readonly { readonly key: keyof StandardSlotMode; readonly id: string; readonly define: string }[] = [
  { key: "displacement", id: STANDARD_DISPLACEMENT_FEATURE, define: "A3D_STD_DISPLACEMENT_MAP" },
  { key: "alphaMap", id: STANDARD_ALPHA_MAP_FEATURE, define: "A3D_STD_ALPHA_MAP" },
  { key: "lightMap", id: STANDARD_LIGHT_MAP_FEATURE, define: "A3D_STD_LIGHT_MAP" },
  { key: "reflectionMap", id: STANDARD_REFLECTION_MAP_FEATURE, define: "A3D_STD_REFLECTION_MAP" },
  { key: "sceneReflection", id: STANDARD_SCENE_REFLECTION_FEATURE, define: "A3D_STD_SCENE_REFLECTION" }
];

/** Every define a slot feature can emit (besides the shared `A3D_NEED_UV*`). */
export const STANDARD_SLOT_DEFINES: readonly string[] = SLOTS.flatMap(({ define }) => [define, `${define}_UV1`]);

/**
 * Reads the selected slots from a generated-program descriptor and checks that the feature bit, the active
 * contributor, its defines and its built-in identity agree. `unsupported` throws.
 */
export function standardSlotMode(descriptor: SlotDescriptor, unsupported: (field: string, detail: string) => never): StandardSlotMode {
  const mode: { -readonly [K in keyof StandardSlotMode]: StandardSlotMode[K] } = {};
  const has = (name: string): boolean => Object.prototype.hasOwnProperty.call(descriptor.defines, name);
  for (const { key, id, define } of SLOTS) {
    const active = descriptor.activeFeatures.find((feature) => feature.id === id);
    const bit = descriptor.features.features[id];
    const selected = active !== undefined;
    const valid = key === "reflectionMap" ? (value: unknown) => value === "env"
      : key === "sceneReflection" ? (value: unknown) => value === "scene"
      : (value: unknown) => value === "uv0" || value === "uv1";
    if (selected ? !valid(active.value) || bit !== active.value : bit !== undefined && bit !== false) {
      unsupported(`features.${id}`, `inconsistent ${id} metadata`);
    }
    if (selected && !descriptor.verifiedFeatures?.includes(id)) unsupported("activeFeatures", `a replaced or unverified ${id} contributor`);
    const second = selected && active.value === "uv1";
    if (has(define) !== selected || has(`${define}_UV1`) !== second) unsupported(`defines.${define}`, `inconsistent ${define} define`);
    if (selected) (mode as Record<string, 0 | 1>)[key] = second ? 1 : 0;
  }
  return mode;
}

/** True when any selected slot reads the given UV set. */
export function standardSlotsUseUvSet(mode: StandardSlotMode, uvSet: 0 | 1): boolean {
  return mode.displacement === uvSet || mode.alphaMap === uvSet || mode.lightMap === uvSet;
}

/** Texture resources of the selected slots (binding numbers 78..83, after the wind noise at 76/77). */
export function standardSlotResources(mode: StandardSlotMode): readonly {
  readonly uniform: "u_displacementTexture" | "u_alphaMapTexture" | "u_lightMapTexture" | "u_reflectionMapTexture";
  readonly samplerBinding: number; readonly textureBinding: number; readonly dimension: "2d"; readonly sampleType: "filterable-float";
}[] {
  return [
    ...(mode.displacement !== undefined ? [{ uniform: STANDARD_DISPLACEMENT_TEXTURE_PARAM, samplerBinding: 78, textureBinding: 79, dimension: "2d", sampleType: "filterable-float" } as const] : []),
    ...(mode.alphaMap !== undefined ? [{ uniform: STANDARD_ALPHA_MAP_TEXTURE_PARAM, samplerBinding: 80, textureBinding: 81, dimension: "2d", sampleType: "filterable-float" } as const] : []),
    ...(mode.lightMap !== undefined ? [{ uniform: STANDARD_LIGHT_MAP_TEXTURE_PARAM, samplerBinding: 82, textureBinding: 83, dimension: "2d", sampleType: "filterable-float" } as const] : []),
    ...(mode.reflectionMap !== undefined ? [{ uniform: STANDARD_REFLECTION_MAP_TEXTURE_PARAM, samplerBinding: 120, textureBinding: 121, dimension: "2d", sampleType: "filterable-float" } as const] : [])
  ];
}

/** Slot textures sampled in the vertex stage (declared there, not in the fragment stage). */
export function isStandardSlotVertexTexture(uniform: string): boolean {
  return uniform === STANDARD_DISPLACEMENT_TEXTURE_PARAM;
}

const SLOT_UV_WGSL = `fn generatedStdSlotUv(uv: vec2f, offset: vec2f, scale: vec2f, angle: f32) -> vec2f {
  let p = uv * scale; let c = cos(angle); let s = sin(angle);
  return vec2f(c * p.x - s * p.y, s * p.x + c * p.y) + offset;
}`;

/** Vertex-stage declarations: the displacement texture and the slot UV transform. Empty without displacement. */
export function standardSlotVertexDeclarationsWgsl(mode: StandardSlotMode): string {
  if (mode.displacement === undefined) return "";
  return `@group(0) @binding(78) var u_displacementTextureSampler: sampler;
@group(0) @binding(79) var u_displacementTextureTexture: texture_2d<f32>;
${SLOT_UV_WGSL}`;
}

/**
 * Vertex statements: move `deformedPosition` along `deformedNormal` by `texel.r * scale + bias`. Runs after morph,
 * skinning and wind, before the instance and model transforms, as the GLSL chunk does.
 */
export function standardSlotVertexBodyWgsl(mode: StandardSlotMode): string {
  if (mode.displacement === undefined) return "";
  return `let stdDisplacementLength = length(deformedNormal);
  if (stdDisplacementLength > 0.0001) {
    let stdDisplacementUv = generatedStdSlotUv(${mode.displacement === 1 ? "uv1" : "uv"}, material.detailControls.zw, material.normalControls.zw, material.windParams.y);
    deformedPosition += deformedNormal / stdDisplacementLength * (textureSampleLevel(u_displacementTextureTexture, u_displacementTextureSampler, stdDisplacementUv, 0.0).r * material.windParams.z + material.windParams.w);
  }`;
}

const REFLECTION_WGSL = `fn generatedStdReflectionUv(direction: vec3f) -> vec2f {
  let d = normalize(direction);
  return vec2f(fract(atan2(d.z, d.x) / 6.283185307 + 0.5), clamp(acos(clamp(d.y, -1.0, 1.0)) / 3.141592654, 0.0, 1.0));
}`;

/**
 * The renderer's default procedural sky (`DEFAULT_RENDERER_ENVIRONMENT_LIGHTING.proceduralMap`) as a mirror sees it:
 * the generated procedural specular radiance at roughness 0 with the default sky, horizon, ground and specular
 * colours. A scene reflection in a program with no environment of its own reflects this.
 */
const DEFAULT_SKY_WGSL = `fn generatedStdDefaultSky(r: vec3f) -> vec3f {
  let band = pow(clamp(r.y * 0.5 + 0.5, 0.0, 1.0), 18.0);
  let horizon = pow(clamp(1.0 - abs(r.y), 0.0, 1.0), 14.0);
  let side = pow(clamp(abs(r.x), 0.0, 1.0), 10.0) * smoothstep(0.0, 0.72, 1.0 - abs(r.y));
  let overhead = pow(clamp(r.y * 0.5 + 0.5, 0.0, 1.0), 22.0);
  return (vec3f(1.0, 0.94, 0.78) * max(band, 0.04) + vec3f(0.94, 0.82, 0.62) * horizon * 0.42
    + vec3f(0.64, 0.76, 0.94) * overhead * 0.28 + vec3f(0.12, 0.13, 0.15) * side * 0.22) * 0.82;
}`;

/** Fragment-stage helper declarations (the textures themselves come from the resource manifest). */
export function standardSlotFragmentDeclarationsWgsl(mode: StandardSlotMode, defaultSky = false): string {
  return `${mode.alphaMap !== undefined || mode.lightMap !== undefined ? SLOT_UV_WGSL : ""}${mode.reflectionMap !== undefined ? `\n${REFLECTION_WGSL}` : ""}${mode.sceneReflection !== undefined && defaultSky ? `\n${DEFAULT_SKY_WGSL}` : ""}`;
}

/**
 * ` + reflectionColor * environment(reflect(-view, n))`, appended to the emitted light. `environment` is the mirror
 * radiance expression of the program's own environment for a direction named `r` (see STANDARD_SCENE_REFLECTION_FEATURE);
 * the colour rides `material.clipControl.yzw` (written only for a marked draw). Empty when the slot is unused.
 */
export function standardSlotSceneReflectionWgsl(mode: StandardSlotMode, environment: (direction: string) => string): string {
  if (mode.sceneReflection === undefined) return "";
  return ` + material.clipControl.yzw * ${environment("reflect(-view, n)")}`;
}

/**
 * ` + reflection`, appended to the program's emitted light: the equirectangular map sampled along the mirror direction
 * of the view about the shading normal (level 0, so the longitude seam has no derivative artefact). Empty when unused.
 */
export function standardSlotReflectionWgsl(mode: StandardSlotMode): string {
  if (mode.reflectionMap === undefined) return "";
  return " + textureSampleLevel(u_reflectionMapTextureTexture, u_reflectionMapTextureSampler, generatedStdReflectionUv(reflect(-view, n)), 0.0).rgb";
}

/** ` * vec4f(1, 1, 1, alphaMap.g)`, appended to the base colour expression; empty without an alpha map. */
export function standardSlotAlphaFactorWgsl(mode: StandardSlotMode): string {
  if (mode.alphaMap === undefined) return "";
  return ` * vec4f(1.0, 1.0, 1.0, textureSample(u_alphaMapTextureTexture, u_alphaMapTextureSampler, generatedStdSlotUv(input.${mode.alphaMap === 1 ? "uv1" : "uv"}, material.anisotropy.zw, material.logDepthRange.zw, material.rimParams.y)).g)`;
}

/**
 * Fragment statements adding the light map to `indirectDiffuse`, just before the colour is summed. `indirect` is the
 * program's indirect-lighting function and `extraArgument` its packed-colour argument (or empty).
 */
export function standardSlotLightMapWgsl(mode: StandardSlotMode, indirect: string, extraArgument: string, occlusion: boolean): string {
  if (mode.lightMap === undefined) return "";
  return `let stdLightMapTexel = textureSample(u_lightMapTextureTexture, u_lightMapTextureSampler, generatedStdSlotUv(input.${mode.lightMap === 1 ? "uv1" : "uv"}, material.controls.zw, material.advancedIntensity.zw, material.rimParams.z)).rgb;
  let stdLightMapDfg = textureSampleLevel(u_dfgLutTexture, u_dfgLutSampler, vec2f(roughness, clamp(dot(n, view), 0.0, 1.0)), 0.0).rg;
  indirectDiffuse += ${indirect}(dot(n, view), vec3f(0.0), stdLightMapTexel * material.rimParams.w, pbr, stdLightMapDfg${extraArgument}).diffuse${occlusion ? " * occlusion" : ""};`;
}

/**
 * Where each slot value lives in the material block: `[member, first component]`. Every listed component is written as
 * zero for a draw without the marker uniform, which is what the block held before the slots existed.
 */
export interface StandardSlotBlockValues {
  /** `detailControls.zw`: displacement UV offset. */
  readonly displacementOffset: readonly number[];
  /** `normalControls.zw`: displacement UV scale. */
  readonly displacementScaleUv: readonly number[];
  /** `windParams.yzw`: displacement UV rotation, displacement scale, displacement bias. */
  readonly displacementParams: readonly [number, number, number];
  /** `anisotropy.zw`: alpha-map UV offset. */
  readonly alphaOffset: readonly number[];
  /** `logDepthRange.zw`: alpha-map UV scale. */
  readonly alphaScaleUv: readonly number[];
  /** `controls.zw`: light-map UV offset. (`localShadowTexel.zw` belongs to contact-hardening shadows.) */
  readonly lightOffset: readonly number[];
  /** `advancedIntensity.zw`: light-map UV scale. */
  readonly lightScaleUv: readonly number[];
  /** `rimParams.yzw`: alpha-map UV rotation, light-map UV rotation, light-map intensity. */
  readonly slotParams: readonly [number, number, number];
  /** `clipControl.yzw`: scene reflection colour (ReflectionColor x ReflectionFactor). */
  readonly sceneReflectionColor: readonly [number, number, number];
}

const ZERO2: readonly number[] = [0, 0];
const NO_SLOT_VALUES: StandardSlotBlockValues = {
  displacementOffset: ZERO2, displacementScaleUv: ZERO2, displacementParams: [0, 0, 0],
  alphaOffset: ZERO2, alphaScaleUv: ZERO2, lightOffset: ZERO2, lightScaleUv: ZERO2, slotParams: [0, 0, 0], sceneReflectionColor: [0, 0, 0]
};

/**
 * The slot values of one draw. A draw without the marker reads one uniform and gets the all-zero values, so its packed
 * bytes are unchanged.
 */
export function standardSlotBlockValues(
  uniforms: ReadonlyMap<string, UniformValue>,
  numbers: (uniforms: ReadonlyMap<string, UniformValue>, name: string, length: number, fallback: readonly number[]) => readonly number[],
  scalar: (uniforms: ReadonlyMap<string, UniformValue>, name: string, fallback: number) => number
): StandardSlotBlockValues {
  if (!uniforms.has(STANDARD_SLOTS_MARKER_UNIFORM)) return NO_SLOT_VALUES;
  const transform = (texture: string): { readonly offset: readonly number[]; readonly scale: readonly number[]; readonly rotation: number } => ({
    offset: numbers(uniforms, `${texture}Offset`, 2, [0, 0]),
    scale: numbers(uniforms, `${texture}Scale`, 2, [1, 1]),
    rotation: scalar(uniforms, `${texture}Rotation`, 0)
  });
  const displacement = transform(STANDARD_DISPLACEMENT_TEXTURE_PARAM);
  const alpha = transform(STANDARD_ALPHA_MAP_TEXTURE_PARAM);
  const light = transform(STANDARD_LIGHT_MAP_TEXTURE_PARAM);
  return {
    displacementOffset: displacement.offset, displacementScaleUv: displacement.scale,
    displacementParams: [displacement.rotation, scalar(uniforms, STANDARD_DISPLACEMENT_SCALE_PARAM, 1), scalar(uniforms, STANDARD_DISPLACEMENT_BIAS_PARAM, 0)],
    alphaOffset: alpha.offset, alphaScaleUv: alpha.scale,
    lightOffset: light.offset, lightScaleUv: light.scale,
    slotParams: [alpha.rotation, light.rotation, scalar(uniforms, STANDARD_LIGHT_MAP_INTENSITY_PARAM, 1)],
    sceneReflectionColor: sceneReflectionBlockColor(uniforms.get(STANDARD_REFLECTION_COLOR_PARAM))
  };
}

/** The scene reflection colour the `parity.sceneReflection` bind wrote (finite, non-negative RGB), else black. */
function sceneReflectionBlockColor(value: UniformValue | undefined): readonly [number, number, number] {
  if (!Array.isArray(value) && !(ArrayBuffer.isView(value) && !(value instanceof DataView))) return [0, 0, 0];
  const rgb = value as ArrayLike<number>;
  if (rgb.length !== 3) return [0, 0, 0];
  const color = [Number(rgb[0]), Number(rgb[1]), Number(rgb[2])] as const;
  return color.every((c) => Number.isFinite(c) && c >= 0) ? color : [0, 0, 0];
}

/** Uniform-struct bindings of the displacement slot in the native shadow-depth program. */
export const STANDARD_DISPLACEMENT_DEPTH_BINDINGS: readonly { readonly name: string; readonly kind: "float" | "vec2" | "texture2d" }[] = [
  { name: STANDARD_DISPLACEMENT_SCALE_PARAM, kind: "float" },
  { name: STANDARD_DISPLACEMENT_BIAS_PARAM, kind: "float" },
  { name: `${STANDARD_DISPLACEMENT_TEXTURE_PARAM}Offset`, kind: "vec2" },
  { name: `${STANDARD_DISPLACEMENT_TEXTURE_PARAM}Scale`, kind: "vec2" },
  { name: `${STANDARD_DISPLACEMENT_TEXTURE_PARAM}Rotation`, kind: "float" },
  { name: STANDARD_DISPLACEMENT_TEXTURE_PARAM, kind: "texture2d" }
];

/** Statement displacing `local` in the native shadow-depth vertex stage, given its `normal` and UV input names. */
export function standardDisplacementDepthWgsl(uvInput: string, skinned = false): string {
  return `let displacementNormal = ${skinned ? "select(normal, (skin * vec4f(normal, 0.0)).xyz, weightSum > 0.0001)" : "normal"};
  let stdDisplacementLength = length(displacementNormal);
  if (stdDisplacementLength > 0.0001) {
    let stdScaled = ${uvInput} * aura.u_displacementTextureScale;
    let stdCos = cos(aura.u_displacementTextureRotation); let stdSin = sin(aura.u_displacementTextureRotation);
    let stdUv = vec2<f32>(stdCos * stdScaled.x - stdSin * stdScaled.y, stdSin * stdScaled.x + stdCos * stdScaled.y) + aura.u_displacementTextureOffset;
    let stdHeight = textureSampleLevel(u_displacementTextureTexture, u_displacementTextureSampler, stdUv, 0.0).r * aura.u_displacementScale + aura.u_displacementBias;
    local = vec4<f32>(local.xyz + displacementNormal / stdDisplacementLength * stdHeight, local.w);
  }`;
}
