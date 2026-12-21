import {
  UniformsGroup,
  depthBindingError,
  depthBindings,
  isDepthBindingKind,
  type DepthBindingKind,
  Texture,
  TextureBinding,
  assertPortableUniformData,
  isTextureBinding,
  type NativeShaderStorageLayout,
  type NativeStorageBinding,
  type ShaderDataType,
  type UniformDataValue,
  type UniformValue
} from "@aura3d/rendering";
import { assertRawShader } from "./rawShader.js";
import { AuraRuntimeError } from "../../contracts/runtimeError.js";
import { lowerMaterialRenderOptions } from "../../contracts/materialRenderState.js";
import { parseAuraColorSrgb } from "../color.js";
import { auraTextureRefBackingStatus, auraTextureRefTexture } from "../nodes/texture.js";
import type { AuraAssetRef, AuraCustomMaterialSpec, AuraCustomUniformType, AuraTextureRef } from "../nodes/types.js";
import { auraTextureRefSampler, auraTextureRefTransform, isAuraTextureRef } from "./textureBinding.js";

/* ------------------------------------------------------------------------- */
/* Validation (SH-02)                                                         */
/* ------------------------------------------------------------------------- */

/** Names the generated prelude owns — user uniforms may not shadow them. */
const RESERVED_UNIFORM_NAMES = new Set([
  "uTime", "u_time", "uResolution", "u_resolution", "cameraPosition", "u_cameraPosition",
  "modelMatrix", "u_modelMatrix", "viewMatrix", "u_viewMatrix", "projectionMatrix", "u_projectionMatrix",
  "modelViewMatrix", "modelViewProjectionMatrix", "u_modelViewProjection", "normalMatrix", "u_normalMatrix",
  "position", "normal", "uv", "gl_Position", "gl_FragCoord", "gl_FragColor",
  "u_a3dSceneDepth", "u_a3dSceneDepthInfo", "u_a3dSceneDepthSize"
]);

const CUSTOM_UNIFORM_TYPES = [
  "f32", "i32", "u32", "bool", "vec2", "vec3", "vec4", "color3", "mat3", "mat4", "texture2d", "texture2d-array", "texture3d", "textureCube", "texture-cube", ...Object.keys(depthBindings) as DepthBindingKind[]
] as const satisfies readonly AuraCustomUniformType[];
export type SupportedCustomUniformType = typeof CUSTOM_UNIFORM_TYPES[number];
export type CustomTextureUniformType = "texture2d" | "texture2d-array" | "texture3d" | "textureCube" | "texture-cube" | DepthBindingKind;
export const isSupportedCustomUniformType = (type: string): type is SupportedCustomUniformType =>
  (CUSTOM_UNIFORM_TYPES as readonly string[]).includes(type);
export const isCustomTextureUniformType = (type: string): type is CustomTextureUniformType =>
  type === "texture2d" || type === "texture2d-array" || type === "texture3d" || type === "textureCube" || type === "texture-cube" || isDepthBindingKind(type);

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

type GraphDepthSpec = { readonly glsl: { readonly vertex: string; readonly fragment: string }; readonly wgsl: { readonly vertex: string; readonly fragment: string } };
export const graphDepthOf = (spec: AuraCustomMaterialSpec): GraphDepthSpec | undefined =>
  (spec as AuraCustomMaterialSpec & { readonly graphDepth?: GraphDepthSpec }).graphDepth;
type GraphSkinningSpec = Readonly<Record<"four" | "eight", { readonly forward: GraphDepthSpec; readonly depth: GraphDepthSpec }>>;
export const graphSkinningOf = (spec: AuraCustomMaterialSpec): GraphSkinningSpec | undefined =>
  (spec as AuraCustomMaterialSpec & { readonly graphSkinning?: GraphSkinningSpec }).graphSkinning;
type GraphStorageSpec = {
  readonly forward: readonly NativeStorageBinding[];
  readonly depth: readonly NativeStorageBinding[];
  readonly forwardLayouts: readonly NativeShaderStorageLayout[];
  readonly depthLayouts: readonly NativeShaderStorageLayout[];
};
export const graphStorageOf = (spec: AuraCustomMaterialSpec): GraphStorageSpec | undefined =>
  (spec as AuraCustomMaterialSpec & { readonly graphStorage?: GraphStorageSpec }).graphStorage;

// Only specs returned by the graph adapter receive a clipping certificate.
// Keep the source-affecting parts in the fingerprint: a copied or edited
// custom spec must not inherit the adapter's forward/depth guarantee.
const compiledGraphSpecs = new WeakMap<object, string>();
const compiledGraphDataSpecs = new WeakSet<object>();
function graphSpecFingerprint(spec: AuraCustomMaterialSpec): string {
  const uniforms = Object.entries(spec.uniforms ?? {}).map(([name, uniform]) =>
    [name, typeof uniform === "string" ? uniform : uniform.type,
      typeof uniform !== "string" && uniform.type === "data" ? uniform.dataType : undefined]);
  const storage = graphStorageOf(spec);
  return JSON.stringify({ glsl: spec.glsl, wgsl: spec.wgsl, depth: graphDepthOf(spec), skinning: graphSkinningOf(spec),
    depthStages: spec.depthStages, skinningStages: spec.skinningStages, raw: spec.rawAttributes,
    lightVisibility: spec.lightVisibility, shadowDepth: spec.shadowDepth, shadowDistance: spec.shadowDistance,
    defines: spec.defines, precision: spec.precision, patch: spec.patch, wgslPatch: spec.wgslPatch, uniforms, aliases: spec.uniformAliases,
    fog: spec.fog, receiveShadow: spec.receiveShadow, castShadow: spec.castShadow, sceneDepth: spec.sceneDepth,
    storageLayouts: storage ? [storage.forwardLayouts, storage.depthLayouts] : undefined });
}

/** Internal: record the exact validated graph adapter program before exposing it. */
export function certifyCompiledGraphMaterialSpec(spec: AuraCustomMaterialSpec): void {
  compiledGraphSpecs.set(spec, graphSpecFingerprint(spec));
  if (Object.values(spec.uniforms ?? {}).some((uniform) => typeof uniform !== "string" && uniform.type === "data")) {
    compiledGraphDataSpecs.add(spec);
  }
}

export function hasCompiledGraphData(spec: AuraCustomMaterialSpec): boolean {
  return compiledGraphDataSpecs.has(spec);
}

export function assertCompiledGraphDataIntegrity(spec: AuraCustomMaterialSpec, owner: string): void {
  if (hasCompiledGraphData(spec) && compiledGraphSpecs.get(spec) !== graphSpecFingerprint(spec)) {
    invalidSpec(owner, "compiled graph data schema or shader sources changed; rebuild the graph material");
  }
}

export function isCertifiedGraphSpec(spec: AuraCustomMaterialSpec): boolean {
  const expected = compiledGraphSpecs.get(spec);
  // Arbitrary GLSL defines can rewrite generated clipping control flow. They
  // remain usable for ordinary draws but cannot certify this paired contract.
  return expected !== undefined && Object.keys(spec.defines ?? {}).length === 0 && expected === graphSpecFingerprint(spec);
}

const isGraphStagePair = (value: unknown): value is GraphDepthSpec => {
  if (!isRecord(value) || !isRecord(value.glsl) || !isRecord(value.wgsl)) return false;
  return [value.glsl.vertex, value.glsl.fragment, value.wgsl.vertex, value.wgsl.fragment]
    .every((source) => typeof source === "string" && source.trim().length > 0);
};

export function invalidSpec(owner: string, message: string): never {
  throw new AuraRuntimeError("invalid-material-spec", `${owner}: ${message}`);
}

/**
 * Synchronous validation for `material.custom(spec)` — throws
 * `AuraRuntimeError("invalid-material-spec")` on any contract violation.
 */
export function assertAuraCustomMaterialSpec(spec: unknown, owner = "material.custom"): asserts spec is AuraCustomMaterialSpec {
  if (!isRecord(spec)) invalidSpec(owner, "spec must be an object");
  const glsl = spec.glsl;
  if (!isRecord(glsl)) invalidSpec(owner, "spec.glsl is required — GLSL is the authoritative path (WebGL2)");
  if (typeof glsl.fragment !== "string" || !glsl.fragment.trim()) {
    invalidSpec(owner, "spec.glsl.fragment must be a non-empty string (a WGSL-only spec cannot draw on WebGL2)");
  }
  if (glsl.vertex !== undefined && typeof glsl.vertex !== "string") invalidSpec(owner, "spec.glsl.vertex must be a string");
  const wgsl = spec.wgsl;
  if (wgsl !== undefined) {
    if (!isRecord(wgsl)) invalidSpec(owner, "spec.wgsl must be an object with vertex/fragment stages");
    if (wgsl.vertex !== undefined && typeof wgsl.vertex !== "string") invalidSpec(owner, "spec.wgsl.vertex must be a string");
    if (wgsl.fragment !== undefined && typeof wgsl.fragment !== "string") invalidSpec(owner, "spec.wgsl.fragment must be a string");
    if (wgsl.vertex === undefined && wgsl.fragment === undefined) invalidSpec(owner, "spec.wgsl must contain at least one stage");
  }
  if (spec.lightVisibility !== undefined && typeof spec.lightVisibility !== "boolean") invalidSpec(owner, "lightVisibility must be boolean");
  if (spec.sceneDepth !== undefined && typeof spec.sceneDepth !== "boolean") invalidSpec(owner, "sceneDepth must be boolean");
  if (spec.sceneDepth === true && spec.rawAttributes) invalidSpec(owner, "sceneDepth needs the adapter prelude; raw stages must declare u_a3dSceneDepth themselves");
  if (spec.lightVisibility && (spec.rawAttributes || spec.receiveShadow || spec.fog || spec.graphDepth ||
      !isRecord(wgsl) || typeof wgsl.fragment !== "string" ||
      ![glsl.fragment, wgsl.fragment].every(stage => /\ba3dLightVisibility\s*\(/.test(stage)) ||
      /#include\s*<a3d_(shadow|lights)>/.test(glsl.fragment))) {
    invalidSpec(owner, "lightVisibility requires paired GLSL/WGSL calls to a3dLightVisibility without legacy shadow, fog or raw stages");
  }
  for (const name of ["shadowDepth", "shadowDistance"] as const) {
    const pair = spec[name];
    if (pair === undefined) continue;
    const blockedByExplicitDepth = name === "shadowDepth" && (spec.graphDepth || spec.graphSkinning || spec.depthStages || spec.skinningStages);
    if (spec.castShadow !== true || !isRecord(wgsl) || !wgsl.fragment || spec.rawAttributes || blockedByExplicitDepth) {
      invalidSpec(owner, `${name} requires castShadow, paired portable forward stages and shared vertex deformation`);
    }
    if (!isRecord(pair) || typeof pair.glsl !== "string" || typeof pair.wgsl !== "string" ||
        !/\bvoid\s+main\s*\(/.test(pair.glsl) || !/@fragment\s+fn\s+fs_main\s*\(/.test(pair.wgsl) ||
        pair.vertex !== undefined) {
      invalidSpec(owner, `${name} requires paired GLSL main and WGSL fs_main fragments`);
    }
  }
  if (spec.programRevision !== undefined && (typeof spec.programRevision !== "string" || !spec.programRevision.trim())) invalidSpec(owner, "programRevision must be a non-empty string");
  if (spec.rawTransforms !== undefined && spec.rawAttributes === undefined) invalidSpec(owner, "rawTransforms require raw stages");
  if (spec.uniformGroups !== undefined && (!Array.isArray(spec.uniformGroups) || spec.uniformGroups.some(group => !(group instanceof UniformsGroup) || group.disposed)
    || spec.rawAttributes || spec.graphStorage)) invalidSpec(owner, "uniformGroups require live portable typed blocks without storage");
  if (spec.depthStages !== undefined || spec.skinningStages !== undefined) {
    if (spec.graphDepth || spec.graphSkinning || spec.rawAttributes || !wgsl || !wgsl.fragment || spec.castShadow !== true)
      invalidSpec(owner, "custom depth and skinning stages require paired forward stages and castShadow");
    if (spec.skinningStages && !spec.depthStages) invalidSpec(owner, "skinningStages require depthStages for unskinned draws");
  }
  if (spec.requiredFeatures !== undefined) {
    if (!Array.isArray(spec.requiredFeatures)) invalidSpec(owner, "requiredFeatures must be an array");
    for (const feature of spec.requiredFeatures) {
      const available = feature === "paired" ? wgsl && wgsl.fragment
        : feature === "depth" ? spec.castShadow === true
        : feature === "skinning" ? spec.skinningStages || spec.graphSkinning
        : feature === "uniformGroups" ? Array.isArray(spec.uniformGroups) && spec.uniformGroups.length : false;
      if (!available) invalidSpec(owner, "missing required feature " + String(feature));
    }
  }
  const graphDepth = spec.depthStages !== undefined ? spec.depthStages : spec.graphDepth;
  if (graphDepth !== undefined && !isGraphStagePair(graphDepth)) {
    invalidSpec(owner, "graphDepth requires paired GLSL/WGSL vertex and fragment stages");
  }
  const graphSkinning = spec.skinningStages !== undefined ? spec.skinningStages : spec.graphSkinning;
  if (graphSkinning !== undefined) {
    if (!isRecord(graphSkinning) || !isRecord(graphSkinning.four) || !isRecord(graphSkinning.eight)
      || !isGraphStagePair(graphSkinning.four.forward) || !isGraphStagePair(graphSkinning.four.depth)
      || !isGraphStagePair(graphSkinning.eight.forward) || !isGraphStagePair(graphSkinning.eight.depth)) {
      invalidSpec(owner, "graphSkinning requires paired forward and depth stages for four and eight influences");
    }
  }
  if (spec.graphStorage !== undefined) {
    const storage = spec.graphStorage;
    if (!isRecord(storage) || !Array.isArray(storage.forward) || !Array.isArray(storage.depth)
      || !Array.isArray(storage.forwardLayouts) || !Array.isArray(storage.depthLayouts)) {
      invalidSpec(owner, "graphStorage requires forward/depth resources and native shader layouts");
    }
  }
  const uniforms = spec.uniforms ?? {};
  if (!isRecord(uniforms)) invalidSpec(owner, "spec.uniforms must be a record of uniform specs");
  const loweredOwners = new Map<string, string>();
  for (const [name, uniform] of Object.entries(uniforms)) {
    if (!/^[A-Za-z_]\w*$/.test(name)) invalidSpec(owner, `uniform name "${name}" is not a valid identifier`);
    if (spec.rawAttributes === undefined && RESERVED_UNIFORM_NAMES.has(name)) {
      invalidSpec(owner, `uniform name "${name}" is reserved for a generated built-in`);
    }
    // The authored name is lowered to `u_<name>`, so `time` becomes the
    // prelude's own `u_time` and would fail GLSL compile with a redefinition.
    const lowered = spec.rawAttributes !== undefined || name.startsWith("u_") ? name : `u_${name}`;
    if (spec.rawAttributes === undefined && builtinLoweredUniformNames().has(lowered)) {
      invalidSpec(
        owner,
        `uniform "${name}" lowers to "${lowered}", which collides with a generated built-in declaration ` +
          `(built-ins: ${[...builtinLoweredUniformNames()].join(", ")}; reserved authored names: ${[...RESERVED_UNIFORM_NAMES].join(", ")}). ` +
          `Rename it, for example "my${name.charAt(0).toUpperCase()}${name.slice(1)}"`
      );
    }
    const previous = loweredOwners.get(lowered);
    if (previous !== undefined) {
      invalidSpec(owner, `uniforms "${previous}" and "${name}" both lower to "${lowered}"; rename one`);
    }
    loweredOwners.set(lowered, name);
    const type = isRecord(uniform) ? uniform.type : uniform;
    if (type === "data") {
      if (!isRecord(uniform) || !Object.hasOwn(uniform, "dataType") || !Object.hasOwn(uniform, "value")) {
        invalidSpec(owner, `uniform "${name}" (data) requires dataType and an initial value`);
      }
      if (!wgsl) invalidSpec(owner, `uniform "${name}" (data) requires paired WGSL stages`);
      normalizeCustomDataValue(uniform.dataType as ShaderDataType, uniform.value, name, owner);
      continue;
    }
    if (typeof type !== "string" || !isSupportedCustomUniformType(type)) {
      invalidSpec(owner, `uniform "${name}" has unsupported type ${String(type)} (expected one of ${CUSTOM_UNIFORM_TYPES.join(", ")})`);
    }
    if (isRecord(uniform) && uniform.value !== undefined) {
      normalizeCustomUniformValue(type as AuraCustomUniformType, uniform.value, name);
    }
    if (isRecord(uniform) && uniform.colorSpace !== undefined && uniform.colorSpace !== "srgb" && uniform.colorSpace !== "linear") {
      invalidSpec(owner, `uniform "${name}" colorSpace must be "srgb" or "linear"`);
    }
  }
  const aliases = spec.uniformAliases ?? {};
  if (!isRecord(aliases)) invalidSpec(owner, "spec.uniformAliases must be a record of public names to declared uniform names");
  for (const [name, target] of Object.entries(aliases)) {
    if (!/^[A-Za-z_]\w*$/.test(name) || typeof target !== "string" || !Object.prototype.hasOwnProperty.call(uniforms, target)) {
      invalidSpec(owner, `uniform alias "${name}" must name a declared uniform`);
    }
  }
  if (spec.precision !== undefined && (spec.rawAttributes || typeof spec.precision !== "string" || !["highp", "mediump", "lowp"].includes(spec.precision))) {
    invalidSpec(owner, "precision must be highp, mediump or lowp on a non-raw GLSL material");
  }
  const defines = spec.defines ?? {};
  if (!isRecord(defines)) invalidSpec(owner, "spec.defines must be a record");
  for (const [key, value] of Object.entries(defines)) {
    if (!/^[A-Za-z_]\w*$/.test(key)) invalidSpec(owner, `define name "${key}" is not a valid identifier`);
    if (!["string", "number", "boolean"].includes(typeof value)) invalidSpec(owner, `define "${key}" must be a string, number, or boolean`);
  }
  if (spec.wgslPatch !== undefined) {
    if (!isRecord(spec.wgslPatch)) invalidSpec(owner, "spec.wgslPatch must be a record of named WGSL chunks");
    for (const [name, source] of Object.entries(spec.wgslPatch)) {
      if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(name) || typeof source !== "string" || !source.trim()) invalidSpec(owner, `Invalid WGSL chunk "${name}"`);
    }
  }
  if (spec.patch !== undefined) {
    if (!isRecord(spec.patch)) invalidSpec(owner, "spec.patch must be a record of chunk name → GLSL source");
    for (const [name, source] of Object.entries(spec.patch)) {
      if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(name)) invalidSpec(owner, `patch chunk name "${name}" is invalid`);
      if (typeof source !== "string") invalidSpec(owner, `patch chunk "${name}" must be a string`);
    }
  }
  if (spec.wireframe !== undefined && typeof spec.wireframe !== "boolean") invalidSpec(owner, "wireframe must be a boolean");
  if (spec.side !== undefined && (typeof spec.side !== "string" || !["front", "back", "double"].includes(spec.side))) invalidSpec(owner, `side "${String(spec.side)}" is unsupported`);
  if (spec.blending !== undefined && (typeof spec.blending !== "string" || !["normal", "additive", "subtractive", "multiply", "custom"].includes(spec.blending))) {
    invalidSpec(owner, `blending "${String(spec.blending)}" is unsupported`);
  }
  if (spec.blending === "custom" && spec.blendEquation === undefined) {
    invalidSpec(owner, "blending \"custom\" needs blendEquation: { equation, src, dst } — or use normal/additive/subtractive/multiply");
  }
  if (spec.rawAttributes !== undefined) assertRawShader(spec as unknown as AuraCustomMaterialSpec);
  // r187 parity (s04): depthFunc, polygonOffset, colorWrite, stencil and blendEquation are validated here, at the builder.
  try { lowerMaterialRenderOptions(spec, owner); } catch (error) { invalidSpec(owner, error instanceof Error ? error.message.replace(`${owner}: `, "") : String(error)); }
  const transparent = spec.transparent === true || (spec.blending !== undefined && spec.blending !== "normal") || spec.blendEquation !== undefined;
  if (transparent && spec.depthWrite === true) {
    invalidSpec(owner, "transparent/blended materials cannot keep depthWrite — pass depthWrite:false or omit it");
  }
}

export const isTextureRef = (value: unknown): value is { readonly kind: "aura-texture-ref"; readonly id: string } =>
  isRecord(value) && value.kind === "aura-texture-ref" && typeof value.id === "string";

/** `assets.x` texture refs carry a url; the texture itself loads after mount. */
export const isAssetTextureRef = (value: unknown): value is AuraAssetRef<"texture"> =>
  isRecord(value) && value.kind === "aura-asset-ref" && value.type === "texture";

/**
 * A `texture.*` handle → a binding over its live device texture with the
 * handle's sampler state. Asset references use a separate deferred placeholder.
 */
function bindingForTextureRef(ref: AuraTextureRef, name: string): TextureBinding {
  const texture = auraTextureRefTexture(ref);
  if (!texture) {
    if (auraTextureRefBackingStatus(ref) === "disposed") invalidSpec("material.custom", `uniform "${name}" has no live backing texture`);
    // An unbacked reference retains the established optional placeholder;
    // a disposed owned handle above must never silently become a fallback.
    return new TextureBinding({ name, texture: null, required: false });
  }
  return new TextureBinding({ name, texture, sampler: auraTextureRefSampler(ref), transform: auraTextureRefTransform(ref), required: false });
}

export const numericArray = (value: unknown): readonly number[] | null => {
  if (typeof value === "number") return [value];
  if (typeof value === "boolean") return [value ? 1 : 0];
  if (ArrayBuffer.isView(value)) return Array.from(value as Float32Array);
  if (Array.isArray(value) && value.every((entry) => typeof entry === "number")) return value as readonly number[];
  if (isRecord(value) && typeof value.x === "number") {
    const num = (entry: unknown): number => (typeof entry === "number" ? entry : 0);
    return [value.x, num(value.y), num(value.z), num(value.w)];
  }
  return null;
};

const parseColor3 = (value: string): readonly number[] | null => {
  const hex = value.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{6}$/.test(hex)) return [0, 2, 4].map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255);
  // Any other CSS colour form (`#rgb`, rgb(), hsl(), names); sRGB channels like the hex path.
  try { return parseAuraColorSrgb(value).slice(0, 3); } catch { return null; }
};

const padMat3 = (values: readonly number[]): readonly number[] => {
  if (values.length !== 9) return values;
  // column-major mat3 → padded column-major mat4 (last row/column identity).
  return [
    values[0]!, values[1]!, values[2]!, 0,
    values[3]!, values[4]!, values[5]!, 0,
    values[6]!, values[7]!, values[8]!, 0,
    0, 0, 0, 1
  ];
};

const scalarCount = (type: SupportedCustomUniformType): number =>
  type === "f32" || type === "i32" || type === "u32" || type === "bool" ? 1
    : type === "vec2" ? 2
      : type === "vec3" || type === "color3" ? 3
        : type === "vec4" ? 4
          : type === "mat3" ? 9
            : type === "mat4" ? 16
              : 0;

/**
 * Lowers an authored value onto the portable uniform channel. Throws
 * `invalid-material-spec` on wrong arity / non-finite numbers / bad texture.
 */
export function normalizeCustomUniformValue(type: AuraCustomUniformType, value: unknown, name = "uniform"): UniformValue {
  if (!isSupportedCustomUniformType(type)) invalidSpec("material.custom", `uniform "${name}" has unsupported type ${type}`);
  if (isCustomTextureUniformType(type)) {
    let binding: TextureBinding | undefined;
    if (isTextureBinding(value)) binding = value;
    else if (value instanceof Texture) binding = new TextureBinding({ name, texture: value, required: type !== "texture2d" });
    else if (isAuraTextureRef(value)) binding = bindingForTextureRef(value, name);
    // Placeholder until `upgradeCustomMaterialTextures` loads the asset's url.
    else if (type === "texture2d" && isAssetTextureRef(value)) binding = new TextureBinding({ name, texture: null, required: false });
    // An empty declaration samples the neutral fallback; on an imported model
    // slot it receives the slot's authored map of the same name.
    else if (type === "texture2d" && (value === undefined || value === null)) binding = new TextureBinding({ name, texture: null, required: false });
    if (!binding) invalidSpec("material.custom", `uniform "${name}" (${type}) expects a TextureBinding, a texture handle or a Texture${type === "texture2d" ? ", or a texture asset ref" : ""}`);
    const texture = binding.texture;
    if (!texture && type !== "texture2d") invalidSpec("material.custom", `uniform "${name}" requires a bound ${type} texture`);
    if (texture && (texture.disposed || !texture.usage.includes("sampled"))) invalidSpec("material.custom", `uniform "${name}" requires a live texture with sampled usage`);
    if (texture && type === "texture2d" && (texture.dimension !== "2d" || texture.format === "depth24")) invalidSpec("material.custom", `uniform "${name}" expects a 2d color texture`);
    if (texture && type === "texture2d-array" && (texture.dimension !== "2d-array" || texture.format === "depth24")) invalidSpec("material.custom", `uniform "${name}" expects a 2d-array texture`);
    if (texture && (type === "textureCube" || type === "texture-cube") && (texture.dimension !== "cube" || texture.format === "depth24")) invalidSpec("material.custom", `uniform "${name}" expects a color cube texture`);
    if (texture && type === "texture3d" && (texture.dimension !== "3d" || texture.format === "depth24")) invalidSpec("material.custom", `uniform "${name}" expects a 3d texture`);
    if (isDepthBindingKind(type)) {
      const error = depthBindingError(type, binding);
      if (error) invalidSpec("material.custom", `uniform "${name}" ${error}`);
    }
    return binding;
  }
  if (type === "color3" && typeof value === "string") {
    const color = parseColor3(value);
    if (!color) invalidSpec("material.custom", `uniform "${name}" (color3) expects a CSS colour string; COLOR_INVALID: ${JSON.stringify(value).slice(0, 64)}`);
    return [...color!];
  }
  const scalars = numericArray(value);
  if (!scalars) invalidSpec("material.custom", `uniform "${name}" (${type}) needs a number, boolean, vector, or typed-array value`);
  const expected = scalarCount(type);
  const normalized = type === "mat3" ? padMat3(scalars) : scalars;
  const stored = type === "mat3" ? 16 : expected;
  if (normalized.length !== stored) {
    invalidSpec("material.custom", `uniform "${name}" (${type}) expects ${expected} scalar values, got ${scalars.length}`);
  }
  if (!normalized.every(Number.isFinite)) invalidSpec("material.custom", `uniform "${name}" contains non-finite values`);
  if (type === "u32" && (typeof value === "boolean" || !Number.isInteger(normalized[0]) || normalized[0]! < 0 || normalized[0]! > 0xffffffff)) {
    invalidSpec("material.custom", `uniform "${name}" (u32) must be an integer between 0 and 4294967295`);
  }
  if (type === "i32" && (typeof value === "boolean" || !Number.isInteger(normalized[0]) || normalized[0]! < -0x80000000 || normalized[0]! > 0x7fffffff)) {
    invalidSpec("material.custom", `uniform "${name}" (i32) must be an integer between -2147483648 and 2147483647`);
  }
  if (type === "bool" && normalized[0] !== 0 && normalized[0] !== 1) {
    invalidSpec("material.custom", `uniform "${name}" (bool) must be a boolean or 0 or 1`);
  }
  return normalized.length === 1 ? normalized[0]! : [...normalized];
}

export function normalizeCustomDataValue(type: ShaderDataType, value: unknown, name: string, owner = "material.custom"): UniformDataValue {
  try {
    assertPortableUniformData(type, value, `uniform "${name}"`);
    return value;
  } catch (error) {
    return invalidSpec(owner, error instanceof Error ? error.message : `uniform "${name}" has invalid data`);
  }
}

/** Built-in uniform declarations shared by both stages (all u_-prefixed). */
export const BUILTIN_DECLS: readonly string[] = [
  "uniform mat4 u_modelViewProjection;",
  "uniform mat4 u_modelMatrix;",
  "uniform mat4 u_normalMatrix;",
  "uniform mat4 u_viewMatrix;",
  "uniform mat4 u_projectionMatrix;",
  "uniform vec3 u_cameraPosition;",
  "uniform float u_time;",
  "uniform vec2 u_resolution;"
];

let builtinLoweredNames: ReadonlySet<string> | undefined;
/** `u_*` names declared by BUILTIN_DECLS — the single source for the lowered-name collision check. */
function builtinLoweredUniformNames(): ReadonlySet<string> {
  builtinLoweredNames ??= new Set(
    BUILTIN_DECLS.map((decl) => /\b(u_\w+)\s*;/.exec(decl)?.[1]).filter((name): name is string => name !== undefined)
  );
  return builtinLoweredNames;
}

export const WGSL_MARKER = "/* @aura3d-bindings */";
/**
 * r187 parity (s12): the default vertex stage with the raster depth remap every built-in WebGPU program applies (GL clip
 * z in [-w, w] to WebGPU's [0, w]; passed through on zero-to-one reversed frames). `DEFAULT_WGSL_VERTEX` writes GL clip
 * z unchanged, so a material on it sorts wrongly against other geometry on WebGPU. That stage is kept as it is for
 * hand-authored `material.custom` specs, whose output must not change; node materials (`material.node`) use this one.
 * It moves x, y and w exactly as the default does, so it keeps the position-only query certificate.
 *
 * @example
 * import { material, tsl } from "@aura3d/engine";
 *
 * // A node material with no vertex work of its own is given this stage as `wgsl.vertex`.
 * const spec = material.node({ colorNode: tsl.color("#ff0000") });
 * console.log(spec.custom?.wgsl?.vertex);
 */
export const DEPTH_REMAPPED_WGSL_VERTEX = `${WGSL_MARKER}
override a3dZeroToOneProjection: bool = false;
@vertex
fn vs_main(@location(0) position: vec3f) -> @builtin(position) vec4f {
  let clip = aura.u_modelViewProjection * vec4f(position, 1.0);
  return vec4f(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
`;

/**
 * r187 parity (s12): `DEPTH_REMAPPED_WGSL_VERTEX` that also hands the fragment stage the world position at
 * `@location(0)`, for a node material whose only vertex need is scene fog (`fog: true`). Positions are moved exactly as
 * the default stage moves them, so it keeps the position-only query certificate as well.
 *
 * @example
 * import { material, tsl } from "@aura3d/engine";
 *
 * // A fogged node material with no vertex work of its own is given this stage as `wgsl.vertex`.
 * const spec = material.node({ colorNode: tsl.color("#ff0000"), fog: true });
 * console.log(spec.custom?.wgsl?.vertex);
 */
export const DEPTH_REMAPPED_WORLD_WGSL_VERTEX = `${WGSL_MARKER}
override a3dZeroToOneProjection: bool = false;
struct A3dWorldVertexOutput {
  @builtin(position) position: vec4f,
  @location(0) world: vec3f,
};
@vertex
fn vs_main(@location(0) position: vec3f) -> A3dWorldVertexOutput {
  let clip = aura.u_modelViewProjection * vec4f(position, 1.0);
  var output: A3dWorldVertexOutput;
  output.position = vec4f(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  output.world = (aura.u_modelMatrix * vec4f(position, 1.0)).xyz;
  return output;
}
`;
