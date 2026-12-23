import * as classic from "./shaders/classic.js";
import { toonInk, toonStyles, type ToonStyle } from "./shaders/toonStyle.js";
// three.js r187 parity, step 8: the classic shading models and their texture slots.
//   material.basic     unlit colour with maps (MeshBasicMaterial).
//   material.lambert   diffuse-only lit surface (MeshLambertMaterial).
//   material.phong     Blinn-Phong lit surface with a specular colour and shininess (MeshPhongMaterial).
//   material.toon      the gradient-map / textured form of the cel-shaded material (MeshToonMaterial).
// Every model is generated as a portable `material.custom` program with paired GLSL and WGSL stages, so WebGL2 and
// WebGPU draw the same surface. A slot that is not set adds no uniform, no sampler and no shader code. The programs take
// matrix instances and matching four- and eight-weight forward/depth variants. The same generator
// carries the shader hook (`shader: { uniforms, glsl, wgsl }`): named chunks of the built-in vertex and fragment stages
// that an app may extend or replace, the counterpart of three's `onBeforeCompile`.

import type { AuraAssetRef, AuraColor, AuraCustomMaterialSpec, AuraCustomUniformSpec, AuraMaterialRimSpec, AuraMaterialSpec, AuraTextureRef } from "./types.js";
import { auraTextureRefTexture } from "../materials/textureBacking.js";
import { WGSL_SUN_SHADOW } from "../materials/shadowSurface.js";
import { assertPureCustomMaterialSpec } from "../sceneMathCore.js";
import { parsePureAuraColorLinear } from "../linearColorPure.js";
import { auraTextureRefTransformPure } from "../textureRefPure.js";

/**
 * A texture a classic material slot accepts: a live `texture.*` handle or a typed texture asset.
 *
 * @example
 * const colour: AuraClassicTexture = texture.data({ width: 1, height: 1, data: new Uint8Array([255, 128, 0, 255]) });
 */
export type AuraClassicTexture = AuraTextureRef | AuraAssetRef<"texture">;

/**
 * Code attached to one named chunk of a built-in shader stage. `before` and `after` are inserted around the built-in
 * chunk, `replace` takes its place. A plain string is shorthand for `{ after }`.
 *
 * @example
 * const tint: AuraShaderHookChunk = { after: "diffuseColor.rgb *= vec3(1.0, 0.5, 0.5);" };
 */
export interface AuraShaderHookChunk {
  readonly before?: string;
  readonly replace?: string;
  readonly after?: string;
}

/**
 * A chunk extension: a string (appended after the built-in chunk) or an explicit `{ before, replace, after }`.
 *
 * @example
 * const darker: AuraShaderHookSource = "outgoingLight *= 0.5;";
 */
export type AuraShaderHookSource = string | AuraShaderHookChunk;

/**
 * Named injection points of the built-in stages, in execution order.
 *
 * Vertex stage. `position` sets `transformed` (vec3, object space, displacement applied) and `objectNormal` (vec3).
 * `world` sets `worldPosition` (vec4) from them and writes the varyings and the clip position.
 *
 * Fragment stage. `color` sets `diffuseColor` (vec4: colour, colour map, vertex colour, opacity). `alpha` applies the
 * alpha map and the alpha test. `normal` sets `N` and `V` (vec3, world space; lit models and environment maps only).
 * `lighting` sets `outgoingLight` (vec3). `emissive` adds the emissive term. `output` writes `outColor` (vec4).
 * Also readable in the fragment stage: `worldPosition` (vec3), `uv0` and, when a slot uses the second set, `uv1`.
 *
 * `declarations` is global scope: functions, constants and (GLSL) extra varyings.
 *
 * @example
 * const stages: AuraShaderHookStages = {
 *   vertex: { position: "transformed.y += sin(transformed.x * 4.0 + uTime) * 0.1;" },
 *   fragment: { lighting: { after: "outgoingLight *= stripes;" }, declarations: "const float stripes = 0.5;" }
 * };
 */
export interface AuraShaderHookStages {
  readonly vertex?: {
    readonly declarations?: string;
    readonly position?: AuraShaderHookSource;
    readonly world?: AuraShaderHookSource;
  };
  readonly fragment?: {
    readonly declarations?: string;
    readonly color?: AuraShaderHookSource;
    readonly alpha?: AuraShaderHookSource;
    readonly normal?: AuraShaderHookSource;
    readonly lighting?: AuraShaderHookSource;
    readonly emissive?: AuraShaderHookSource;
    readonly output?: AuraShaderHookSource;
  };
}

/**
 * Shader hook for the classic materials: the supported way to change a built-in program, in place of three's
 * `onBeforeCompile`. `uniforms` are supplied by the app, read by name in GLSL and as `aura.u_<name>` in WGSL, and
 * updated at runtime with `handle.setUniform(name, value)`. A hook with GLSL but no WGSL makes the material WebGL2
 * only; a WebGPU mount that allows fallback then mounts WebGL2.
 *
 * @example
 * const surface = material.lambert({
 *   color: "#ffffff",
 *   shader: {
 *     uniforms: { tint: { type: "vec3", value: [1, 0.2, 0.2] } },
 *     glsl: { fragment: { color: "diffuseColor.rgb *= tint;" } },
 *     wgsl: { fragment: { color: "diffuseColor = vec4<f32>(diffuseColor.rgb * aura.u_tint, diffuseColor.a);" } }
 *   }
 * });
 */
export interface AuraShaderHook {
  readonly uniforms?: Readonly<Record<string, AuraCustomUniformSpec>>;
  readonly glsl?: AuraShaderHookStages;
  readonly wgsl?: AuraShaderHookStages;
}

/**
 * UV set per slot: 0 is the first set (`uvs`), 1 the second (`uv1s`).
 *
 * @example
 * const sets: AuraClassicTexCoords = { map: 0, lightMap: 1, aoMap: 1 };
 */
export interface AuraClassicTexCoords {
  readonly map?: 0 | 1;
  readonly alphaMap?: 0 | 1;
  readonly aoMap?: 0 | 1;
  readonly lightMap?: 0 | 1;
  readonly specularMap?: 0 | 1;
  readonly emissiveMap?: 0 | 1;
  readonly normalMap?: 0 | 1;
  readonly displacementMap?: 0 | 1;
  readonly bumpMap?: 0 | 1;
}

/**
 * Options shared by `material.basic`, `material.lambert` and `material.phong`.
 *
 * @example
 * const wall = material.basic({ map: assets.bricks, lightMap: assets.bake, lightMapIntensity: 1.5, aoMap: assets.ao });
 */
export interface AuraClassicMaterialOptions {
  /** Surface colour, default "#ffffff". Multiplied by `map` and, with `vertexColors`, the vertex colour. */
  readonly color?: AuraColor;
  /** Colour map (sRGB). Its alpha multiplies `opacity`. */
  readonly map?: AuraClassicTexture;
  /** 0..1, default 1. Below 1 the material blends. */
  readonly opacity?: number;
  /** Blend with what is behind. Needed for a soft `alphaMap`; a cutout uses `alphaTest`. */
  readonly transparent?: boolean;
  /** Separate opacity texture: its green channel multiplies the alpha. */
  readonly alphaMap?: AuraClassicTexture;
  /** Discard fragments whose alpha is below this value (0..1). Default 0: no cutout. */
  readonly alphaTest?: number;
  /** Ambient-occlusion map: its red channel darkens indirect light (all light on `material.basic`). */
  readonly aoMap?: AuraClassicTexture;
  /** 0..1 strength of `aoMap`, default 1. */
  readonly aoMapIntensity?: number;
  /** Baked light map (rgb). Read from the second UV set unless `texCoords.lightMap` is 0. */
  readonly lightMap?: AuraClassicTexture;
  /** Scale of `lightMap`, default 1. */
  readonly lightMapIntensity?: number;
  /** Per-material environment map, an equirectangular texture or live cube handle. */
  readonly envMap?: AuraClassicTexture | { readonly probe: NonNullable<NonNullable<AuraMaterialSpec["envMap"]>["probe"]> };
  /** Linear radiance multiplier, independent of the reflectivity blend weight. */
  readonly envMapIntensity?: number;
  /** Environment yaw in radians, independent of the camera. */
  readonly envMapRotation?: number;
  /** How the environment combines with the surface colour, default "multiply". */
  readonly combine?: "multiply" | "mix" | "add";
  /** 0..1 weight of the environment map, default 1. */
  readonly reflectivity?: number;
  /** "reflection" (default) mirrors the environment, "refraction" bends the view ray through the surface. */
  readonly envMapMode?: "reflection" | "refraction";
  /** Ratio of the two indices of refraction for `envMapMode: "refraction"`, default 0.98. */
  readonly refractionRatio?: number;
  /** Red channel scales the environment weight and, on `material.phong`, the specular highlight. */
  readonly specularMap?: AuraClassicTexture;
  /** Height map: each vertex moves along its normal by `texel.r * displacementScale + displacementBias`. */
  readonly displacementMap?: AuraClassicTexture;
  /** World units per unit of height, default 1. */
  readonly displacementScale?: number;
  /** Offset added to the scaled height, default 0. */
  readonly displacementBias?: number;
  /** Multiply the colour by the geometry's `colors` attribute. The geometry must carry one. */
  readonly vertexColors?: boolean;
  /** UV set per slot. */
  readonly texCoords?: AuraClassicTexCoords;
  /** Faces to draw, default "front". */
  readonly side?: "front" | "back" | "double";
  /** Apply scene fog, default true. */
  readonly fog?: boolean;
  /** Extend or replace chunks of the built-in program. */
  readonly shader?: AuraShaderHook;
  /** Faces that cast this material's shadow: `"front"`, `"back"` or `"double"` (three.js `shadowSide`). Default: the faces `side` shows. */
  readonly shadowSide?: "front" | "back" | "double";
}

/**
 * `material.lambert(options)`: diffuse-only lit surface. Up to 16 directional, point, spot and rectangular
 * lights with key and local shadows plus ambient, hemisphere and environment light, no specular highlight.
 *
 * @example
 * const clay = material.lambert({ color: "#c96f4a", emissive: "#220000", normalMap: assets.clayNormal });
 */
export interface AuraLambertMaterialOptions extends AuraClassicMaterialOptions {
  /** Derive one face normal per triangle before normal or bump mapping. */
  readonly flatShading?: boolean;
  /** Emitted colour, default "#000000". */
  readonly emissive?: AuraColor;
  /** Scale of the emitted colour, default 1. */
  readonly emissiveIntensity?: number;
  /** Emissive map (sRGB), multiplied by `emissive` (white when only the map is set). */
  readonly emissiveMap?: AuraClassicTexture;
  /** Tangent-space normal map. No tangent attribute is needed. */
  readonly normalMap?: AuraClassicTexture;
  /** Strength of `normalMap`, default 1. */
  readonly normalScale?: number;
  /** "tangent" (default) reads `normalMap` in the surface's tangent frame; "object" reads it as object-space normals. */
  readonly normalMapType?: "tangent" | "object";
  /** Height map (red channel) that tilts the shading normal without moving vertices. Applied after `normalMap`. */
  readonly bumpMap?: AuraClassicTexture;
  /** Height scale of `bumpMap` in world units, default 1. */
  readonly bumpScale?: number;
}

/**
 * `material.phong(options)`: Lambert diffuse plus a Blinn-Phong highlight. `shininess` sets the highlight size (higher
 * is smaller and brighter), `specular` its colour.
 *
 * @example
 * const plastic = material.phong({ color: "#2255cc", specular: "#ffffff", shininess: 80 });
 */
export interface AuraPhongMaterialOptions extends AuraLambertMaterialOptions {
  /** Highlight colour, default "#111111". */
  readonly specular?: AuraColor;
  /** Highlight exponent, default 30, clamped to 1..2048. */
  readonly shininess?: number;
}

/**
 * The textured form of `material.toon`. A texture slot (`gradientMap`, `map`, `normalMap`...), `gradientMapFilter` or
 * `shader` selects it; the other options here (`opacity`, `emissive`, `side`...) apply once it is selected.
 * Each light contributes `gradientMap(N.L * 0.5 + 0.5)`; without a gradient map the same coordinate is cut into `steps`
 * flat bands.
 *
 * @example
 * const hero = material.toon({ color: "#ffb347", gradientMap: threeToneHandle, map: assets.heroColour });
 */
export interface AuraClassicToonOptions extends AuraLambertMaterialOptions {
  readonly style?: ToonStyle;
  /** Period in framebuffer pixels for crosshatch and stipple. */
  readonly spacingPx?: number;
  /** Select a derivative-smoothed light threshold at 0.7 with Lambert normalization instead of discrete steps. */
  readonly toonCurve?: "softThreshold";
  /** Band count without a gradient map, 1..8, default 3. */
  readonly steps?: number;
  /** One-row gradient read left (facing away) to right (facing the light). */
  readonly gradientMap?: AuraClassicTexture;
  /** "nearest" (default) gives hard bands whatever the texture's own filter is; "linear" uses the texture's sampler. */
  /** Red broadcasts the first channel to all diffuse components. */
  readonly gradientMapMode?: "red" | "rgb";
  readonly gradientMapFilter?: "nearest" | "linear";
  /** Fresnel rim added to the emitted light. */
  readonly rim?: AuraMaterialRimSpec;
}

type ClassicModel = "matcap" | "normal" | "distance" | "basic" | "lambert" | "phong" | "toon";
type AllOptions = AuraPhongMaterialOptions & AuraClassicToonOptions & {
  readonly distanceOrigin?: readonly [number, number, number];
  readonly distanceNear?: number;
  readonly distanceFar?: number;
};

interface Slot {
  /** Public uniform key; the program reads `u_<key>`. */
  readonly key: string;
  readonly cube?: boolean;
  readonly uvSet: 0 | 1;
}

interface Plan {
  readonly model: ClassicModel;
  readonly lit: boolean;
  readonly flat: boolean;
  readonly banded: boolean;
  readonly owner: string;
  readonly map?: Slot;
  readonly alphaMap?: Slot;
  readonly aoMap?: Slot;
  readonly lightMap?: Slot;
  readonly specularMap?: Slot;
  readonly emissiveMap?: Slot;
  readonly normalMap?: Slot;
  readonly bumpMap?: Slot;
  readonly envMap?: Slot;
  readonly displacementMap?: Slot;
  readonly gradientMap?: Slot;
  readonly style?: ToonStyle;
  readonly softThreshold: boolean;
  readonly gradientSwizzle: "rrr" | "rgb";
  readonly gradientNearest: boolean;
  readonly objectNormals: boolean;
  readonly combine: "multiply" | "mix" | "add";
  readonly refraction: boolean;
  readonly alphaTest: boolean;
  readonly emissive: boolean;
  readonly rim: boolean;
  readonly vertexColors: boolean;
  readonly fog: boolean;
  readonly blended: boolean;
  readonly needNormal: boolean;
  readonly needUv0: boolean;
  readonly needUv1: boolean;
}

const HOOK_VERTEX_CHUNKS = ["position", "world"] as const;
const HOOK_FRAGMENT_CHUNKS = ["color", "alpha", "normal", "lighting", "emissive", "output"] as const;

const linearRgb = (color: AuraColor): [number, number, number] => {
  const [r, g, b] = parsePureAuraColorLinear(color);
  return [r, g, b];
};

function finite(value: number | undefined, fallback: number, min: number, max: number, owner: string, field: string): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new RangeError(`${owner}: ${field} must be a finite number`);
  return Math.min(max, Math.max(min, value));
}

function isTexture(value: unknown): value is AuraClassicTexture {
  if (value === null || typeof value !== "object") return false;
  const kind = (value as { readonly kind?: unknown }).kind;
  return kind === "aura-texture-ref" || (kind === "aura-asset-ref" && (value as { readonly type?: unknown }).type === "texture");
}

function chunk(builtin: readonly string[], hook: AuraShaderHookSource | undefined): string[] {
  if (hook === undefined) return [...builtin];
  if (typeof hook === "string") return [...builtin, hook];
  return [...(hook.before ? [hook.before] : []), ...(hook.replace !== undefined ? [hook.replace] : builtin), ...(hook.after ? [hook.after] : [])];
}

function assertHook(hook: AuraShaderHook | undefined, owner: string): void {
  if (hook === undefined) return;
  if (hook === null || typeof hook !== "object") throw new TypeError(`${owner}: shader must be an object`);
  for (const language of ["glsl", "wgsl"] as const) {
    const stages = hook[language];
    if (stages === undefined) continue;
    if (stages === null || typeof stages !== "object") throw new TypeError(`${owner}: shader.${language} must be an object`);
    for (const [stage, names] of [["vertex", HOOK_VERTEX_CHUNKS], ["fragment", HOOK_FRAGMENT_CHUNKS]] as const) {
      const entries = (stages as Record<string, unknown>)[stage];
      if (entries === undefined) continue;
      if (entries === null || typeof entries !== "object") throw new TypeError(`${owner}: shader.${language}.${stage} must be an object`);
      for (const [name, source] of Object.entries(entries as Record<string, unknown>)) {
        if (name === "declarations") {
          if (typeof source !== "string") throw new TypeError(`${owner}: shader.${language}.${stage}.declarations must be a string`);
          continue;
        }
        if (!(names as readonly string[]).includes(name)) {
          throw new TypeError(`${owner}: shader.${language}.${stage} has no chunk "${name}" (chunks: declarations, ${names.join(", ")})`);
        }
        const valid = typeof source === "string" || (source !== null && typeof source === "object"
          && Object.entries(source as Record<string, unknown>).every(([key, text]) => ["before", "replace", "after"].includes(key) && typeof text === "string"));
        if (!valid) throw new TypeError(`${owner}: shader.${language}.${stage}.${name} must be a string or { before, replace, after } strings`);
      }
    }
  }
}

/* ------------------------------------------------------------------------- */
/* GLSL                                                                       */
/* ------------------------------------------------------------------------- */

const GLSL_EQUIRECT = `vec2 clEquirectUv(vec3 direction) {
  vec3 d = direction / max(length(direction), 1e-4);
  return vec2(atan(d.z, d.x) * 0.15915494 + 0.5, acos(clamp(d.y, -1.0, 1.0)) * 0.31830989);
}`;

const GLSL_SOFT_THRESHOLD = `float clSoftThreshold(float x) {
  float width = max(0.5 * fwidth(x), 0.000001);
  return mix(0.7, 1.0, smoothstep(0.7 - width, 0.7 + width, x));
}`;

const GLSL_TOON_BAND = `float clToonBand(float x, float steps) {
  float s = max(steps, 1.0);
  return min(floor(clamp(x, 0.0, 1.0) * s) / max(s - 1.0, 1.0), 1.0);
}`;

/** Per-light loop over the packed direct lights (`LightUniforms.pack`: six vec4 per light, up to 16). */
function lightLoopGlsl(accumulate: readonly string[]): string[] {
  return [
    "  int clCount = min(int(u_lightCount), 16);",
    "  for (int i = 0; i < 16; ++i) {",
    "    if (i >= clCount) break;",
    "    int base = i * 6;",
    "    vec4 colorIntensity = u_lightData[base];",
    "    vec4 positionRange = u_lightData[base + 1];",
    "    vec4 directionKind = u_lightData[base + 2];",
    "    vec4 spotShadow = u_lightData[base + 3];",
    "    vec4 areaUp = u_lightData[base + 5];",
    "    float kind = directionKind.w;",
    classic.areaGlsl, ...accumulate.map(line => `        ${line}`), classic.endArea,
    "    vec3 L = -directionKind.xyz;",
    "    float attenuation = 1.0;",
    "    if (kind > 0.5) {",
    "      vec3 toLight = positionRange.xyz - worldPosition;",
    "      float distanceToLight = length(toLight);",
    "      L = distanceToLight > 0.0001 ? toLight / distanceToLight : -directionKind.xyz;",
    "      float ratio = distanceToLight / max(positionRange.w, 0.0001);",
    "      float ratio2 = ratio * ratio;",
    "      float rangeFalloff = positionRange.w <= 0.0 ? 1.0 : clamp(1.0 - ratio2 * ratio2, 0.0, 1.0);",
    "      float decay = u_lightData[base + 4].x;",
    "      float distancePower = decay == 2.0 ? distanceToLight * distanceToLight : pow(max(distanceToLight, 0.0001), decay);",
    "      attenuation = rangeFalloff * rangeFalloff / max(distancePower, 1.0);",
    "    }",
    "    if (kind > 1.5) {",
    "      vec3 fromLight = worldPosition - positionRange.xyz;",
    "      vec3 axis = directionKind.xyz / max(length(directionKind.xyz), 1e-4);",
    "      float cone = dot(axis, fromLight / max(length(fromLight), 1e-4));",
    "      if (areaUp.w > 0.5) cone = abs(cone);",
    "      attenuation *= smoothstep(cos(spotShadow.x), cos(spotShadow.x * max(1.0 - spotShadow.y, 0.001)), cone);",
    "    }",
    "    L = L / max(length(L), 1e-4);",
    "    if (kind < 0.5 && spotShadow.z > 0.5) attenuation *= a3dSunShadow(worldPosition, N, L);",
    classic.localGlsl,
    "    vec3 radiance = colorIntensity.rgb * colorIntensity.a * attenuation;",
    ...accumulate.map((line) => `    ${line}`),
    "  }"
  ];
}

function vertexGlsl(plan: Plan, hook: AuraShaderHookStages | undefined, weights: classic.Influences = 0): string {
  const lines: string[] = [];
  lines.push(...classic.glslInputs(weights));
  if (plan.needNormal) lines.push("#define A3D_REQUIRES_VERTEX_NORMAL 1");
  if (plan.needUv1) lines.push("layout(location = 7) in vec2 a_uv1;");
  if (plan.vertexColors) lines.push("layout(location = 4) in vec4 a_color;");
  lines.push("out vec3 vClWorld;");
  if (plan.needNormal) lines.push("out vec3 vClNormal;");
  if (plan.needUv0) lines.push("out vec2 vClUv;");
  if (plan.needUv1) lines.push("out vec2 vClUv1;");
  if (plan.vertexColors) lines.push("out vec4 vClColor;");
  if (hook?.vertex?.declarations) lines.push(hook.vertex.declarations);
  lines.push("void main() {");
  const displaced = plan.displacementMap;
  lines.push(...chunk([
    "  vec3 transformed = position;",
    plan.needNormal ? "  vec3 objectNormal = normal;" : "  vec3 objectNormal = vec3(0.0, 1.0, 0.0);",
    ...(displaced ? [
      `  float clHeight = textureLod(u_${displaced.key}, ${displaced.uvSet === 1 ? "a_uv1" : "uv"}, 0.0).r * u_clDisplacementScale + u_clDisplacementBias;`,
      "  transformed += objectNormal / max(length(objectNormal), 1e-4) * clHeight;"
    ] : [])
  ], hook?.vertex?.position));
  lines.push(...chunk([
    ...classic.glslTransform(weights, plan.needNormal),
    "  vClWorld = worldPosition.xyz;",
    ...(plan.needNormal ? (plan.model === "normal" ? [
      "  mat3 clModelBasis = mat3(modelMatrix);",
      "  float modelDet = determinant(clModelBasis);",
      "  vClNormal = (abs(modelDet) > 1.0e-12 && abs(modelDet) < 3.0e38) ? (normalMatrix * objectNormal) : vec3(0.0);"
    ] : ["  vClNormal = normalMatrix * objectNormal;"]) : []),
    ...(plan.needUv0 ? ["  vClUv = uv;"] : []),
    ...(plan.needUv1 ? ["  vClUv1 = a_uv1;"] : []),
    ...(plan.vertexColors ? ["  vClColor = a_color;"] : []),
    "  gl_Position = projectionMatrix * viewMatrix * worldPosition;"
  ], hook?.vertex?.world));
  lines.push("}");
  return lines.join("\n");
}

function fragmentGlsl(plan: Plan, hook: AuraShaderHookStages | undefined, depth: false | "depth" | "distance" = false): string {
  const uv = (slot: Slot): string => (slot.uvSet === 1 ? "uv1" : "uv0");
  const lines: string[] = [];
  if (plan.lit) lines.push(classic.surface.localShadowGlsl, plan.model === "toon" ? "#include <a3d_shadow>" : "#include <a3d_ibl>\n#include <a3d_shadow>", "uniform float u_lightCount;", "uniform vec4 u_lightData[96];");
  if (plan.model === "matcap") lines.push(classic.matcapDecodeGlsl);
  if (plan.rim) lines.push("#include <a3d_rim>");
  lines.push("in vec3 vClWorld;");
  if (plan.needNormal) lines.push("in vec3 vClNormal;");
  if (plan.needUv0) lines.push("in vec2 vClUv;");
  if (plan.needUv1) lines.push("in vec2 vClUv1;");
  if (plan.vertexColors) lines.push("in vec4 vClColor;");
  lines.push("out vec4 outColor;");
  if (plan.envMap && !plan.envMap.cube) lines.push(GLSL_EQUIRECT);
  if (plan.model === "toon" && !plan.gradientMap) lines.push(plan.softThreshold ? GLSL_SOFT_THRESHOLD : GLSL_TOON_BAND);
  if (hook?.fragment?.declarations) lines.push(hook.fragment.declarations);
  lines.push("void main() {", "  vec3 worldPosition = vClWorld;");
  if (plan.needUv0) lines.push("  vec2 uv0 = vClUv;");
  if (plan.needUv1) lines.push("  vec2 uv1 = vClUv1;");
  // Every implicit-derivative read happens here, ahead of any discard or branch.
  const texel = (name: string, slot: Slot): void => {
    lines.push(`  vec4 ${name} = texture(u_${slot.key}, ${uv(slot)});`);
  };
  if (plan.flat) lines.push(classic.faceGlsl);
  if (plan.map) texel("clMapTexel", plan.map);
  if (plan.model === "matcap" && plan.alphaMap) {
    lines.push("  float maskCos = cos(u_alphaMapTextureRotation), maskSin = sin(u_alphaMapTextureRotation);",
      `  vec2 maskUv = mat2(maskCos,maskSin,-maskSin,maskCos) * (${uv(plan.alphaMap)} * u_alphaMapTextureScale) + u_alphaMapTextureOffset;`,
      "  vec4 clAlphaTexel = vec4(texture(alphaMapTexture, maskUv).g);");
  } else if (plan.alphaMap) texel("clAlphaTexel", plan.alphaMap);
  if (plan.aoMap) texel("clAoTexel", plan.aoMap);
  if (plan.lightMap) texel("clLightTexel", plan.lightMap);
  if (plan.specularMap) texel("clSpecularTexel", plan.specularMap);
  if (plan.emissiveMap) texel("clEmissiveTexel", plan.emissiveMap);
  if (plan.normalMap) texel("clNormalTexel", plan.normalMap);
  if (plan.normalMap && !plan.objectNormals) {
    lines.push(
      "  vec3 clDp1 = dFdx(worldPosition);",
      "  vec3 clDp2 = dFdy(worldPosition);",
      `  vec2 clDuv1 = dFdx(${uv(plan.normalMap)});`,
      `  vec2 clDuv2 = dFdy(${uv(plan.normalMap)});`
    );
  }
  if (plan.bumpMap) {
    texel("clBumpTexel", plan.bumpMap);
    lines.push(
      "  float clBumpDx = dFdx(clBumpTexel.r) * u_clBumpScale;",
      "  float clBumpDy = dFdy(clBumpTexel.r) * u_clBumpScale;",
      "  vec3 clBumpPx = dFdx(worldPosition);",
      "  vec3 clBumpPy = dFdy(worldPosition);"
    );
  }
  lines.push(...chunk([
    "  vec4 diffuseColor = vec4(u_clColor, u_clOpacity);",
    ...(plan.map ? ["  diffuseColor *= clMapTexel;"] : []),
    ...(plan.vertexColors ? ["  diffuseColor *= vClColor;"] : [])
  ], hook?.fragment?.color));
  const alphaCutout = plan.alphaTest ? [`  if (diffuseColor.a < ${plan.model === "matcap" ? "u_alphaCutoff" : "u_clAlphaTest"}) discard;`] : [];
  lines.push(...chunk([
    ...(plan.alphaMap ? ["  diffuseColor.a *= clAlphaTexel.g;"] : []),
    ...(depth || !plan.style ? alphaCutout : [])
  ], hook?.fragment?.alpha));
  if (depth === "distance") return classic.surfaceNames([...lines, classic.shadowDistanceGlsl, "}"].join("\n"), plan.banded, plan.model === "matcap");
  if (depth) return classic.surfaceNames([...lines, classic.depthGlsl, "}"].join("\n"), plan.banded, plan.model === "matcap");
  lines.push(...chunk(plan.needNormal ? [
    plan.model === "normal"
      ? `  vec3 rawN = ${plan.flat ? "clFace" : "vClNormal"}; float rawNLargest = max(max(abs(rawN.x), abs(rawN.y)), abs(rawN.z)); vec3 N = (rawNLargest > 0.0 && all(lessThanEqual(abs(rawN), vec3(3.0e38)))) ? (rawN / rawNLargest) * inversesqrt(dot(rawN / rawNLargest, rawN / rawNLargest)) * (gl_FrontFacing ? 1.0 : -1.0) : vec3(0.0);`
      : `  vec3 N = normalize(${plan.flat ? "clFace" : "vClNormal"}) * (gl_FrontFacing ? 1.0 : -1.0);`,
    "  vec3 V = normalize(u_cameraPosition - worldPosition);",
    ...(plan.normalMap && plan.objectNormals ? [
      "  vec3 clObjectN = normalMatrix * (clNormalTexel.xyz * 2.0 - 1.0);",
      "  if (dot(clObjectN, clObjectN) > 0.0) N = normalize(clObjectN) * (gl_FrontFacing ? 1.0 : -1.0);"
    ] : []),
    ...(plan.normalMap && !plan.objectNormals ? [
      // Screen-space cotangent frame; the determinant sign keeps it right-handed under either derivative orientation.
      "  vec3 clDp2Perp = cross(clDp2, N);",
      "  vec3 clDp1Perp = cross(N, clDp1);",
      "  vec3 clT = clDp2Perp * clDuv1.x + clDp1Perp * clDuv2.x;",
      "  vec3 clB = clDp2Perp * clDuv1.y + clDp1Perp * clDuv2.y;",
      "  float clFrame = max(dot(clT, clT), dot(clB, clB));",
      "  if (clFrame > 0.0) {",
      "    float clHand = dot(clDp1, clDp2Perp) < 0.0 ? -1.0 : 1.0;",
      "    vec3 clMapN = clNormalTexel.xyz * 2.0 - 1.0;",
      "    clMapN.xy *= u_clNormalScale;",
      "    N = normalize(mat3(clT * (clHand * inversesqrt(clFrame)), clB * (clHand * inversesqrt(clFrame)), N) * clMapN);",
      "  }"
    ] : []),
    ...(plan.bumpMap ? [
      // Surface gradient of the height: the vector g on the tangent plane with g.dPdx = dh/dx and g.dPdy = dh/dy.
      "  vec3 clBumpX = cross(clBumpPy, N);",
      "  vec3 clBumpY = cross(N, clBumpPx);",
      "  float clBumpDet = dot(clBumpPx, clBumpX);",
      "  if (abs(clBumpDet) > 1e-10) N = normalize(N - (clBumpX * clBumpDx + clBumpY * clBumpDy) / clBumpDet);"
    ] : [])
  ] : [], hook?.fragment?.normal));
  const occlusion = plan.aoMap ? "mix(1.0, clAoTexel.r, u_clAoMapIntensity)" : "1.0";
  const strength = plan.specularMap ? "clSpecularTexel.r" : "1.0";
  const lighting: string[] = [];
  if (plan.model === "matcap") lighting.push(classic.matcapGlsl);
  else if (plan.model === "normal") lighting.push(classic.normalGlsl);
  else if (plan.model === "distance") lighting.push(classic.distanceGlsl);
  else if (!plan.lit) {
    lighting.push(`  vec3 outgoingLight = diffuseColor.rgb * ${plan.lightMap ? "(clLightTexel.rgb * u_clLightMapIntensity)" : "vec3(1.0)"} * ${occlusion};`);
  } else {
    lighting.push("  vec3 clDirectDiffuse = vec3(0.0);", "  vec3 clDirectSpecular = vec3(0.0);");
    const accumulate = plan.model === "toon"
      ? [plan.gradientMap
        ? (plan.gradientNearest
          ? `ivec2 clSize = textureSize(u_${plan.gradientMap.key}, 0); clDirectDiffuse += radiance * texelFetch(u_${plan.gradientMap.key}, ivec2(clamp(int((dot(N, L) * 0.5 + 0.5) * float(clSize.x)), 0, clSize.x - 1), clSize.y / 2), 0).${plan.gradientSwizzle};`
          : `clDirectDiffuse += radiance * textureLod(u_${plan.gradientMap.key}, vec2(dot(N, L) * 0.5 + 0.5, 0.5), 0.0).${plan.gradientSwizzle};`)
        : plan.softThreshold ? "clDirectDiffuse += radiance * clSoftThreshold(dot(N, L) * 0.5 + 0.5);"
        : "clDirectDiffuse += radiance * clToonBand(dot(N, L) * 0.5 + 0.5, u_clToonSteps);"]
      : [
        "float nDotL = max(dot(N, L), 0.0);",
        "clDirectDiffuse += radiance * nDotL;",
        ...(plan.model === "phong" ? [
          "vec3 H = normalize(L + V);",
          "float clEdge = 1.0 - clamp(dot(V, H), 0.0, 1.0);",
          "vec3 clFresnel = u_clSpecular + (vec3(1.0) - u_clSpecular) * (clEdge * clEdge * clEdge * clEdge * clEdge);",
          "clDirectSpecular += radiance * nDotL * clFresnel * (0.0795775 * (u_clShininess * 0.5 + 1.0) * pow(max(dot(N, H), 0.0), u_clShininess));"
        ] : [])
      ];
    lighting.push(...lightLoopGlsl(accumulate));
    if (plan.model === "toon") {
      lighting.push(`  vec3 clIndirect = (a3dHemiLight(N)${plan.softThreshold ? "" : " * 0.25"}${plan.lightMap ? " + clLightTexel.rgb * u_clLightMapIntensity" : ""}) * ${occlusion};`);
      lighting.push(plan.softThreshold
        ? "  vec3 outgoingLight = diffuseColor.rgb * (clDirectDiffuse + clIndirect) * 0.31830989;"
        : "  vec3 outgoingLight = diffuseColor.rgb * (clDirectDiffuse * 3.14159265 * 0.31830989 + clIndirect);");
      if (plan.banded && !plan.gradientMap) lighting.push(classic.shadowBandGlsl);
      if (plan.style) lighting.push(toonInk(plan.style, false));
    } else {
      lighting.push(`  vec3 clIndirect = (a3dEnvDiffuse(N)${plan.lightMap ? " + clLightTexel.rgb * u_clLightMapIntensity" : ""}) * ${occlusion};`);
      lighting.push(`  vec3 outgoingLight = diffuseColor.rgb * (clDirectDiffuse * 0.31830989 + clIndirect) + clDirectSpecular * ${strength};`);
    }
  }
  if (plan.envMap) {
    lighting.push(
      `  vec3 clEnvDir = ${plan.refraction ? "refract(-V, N, u_clRefractionRatio)" : "reflect(-V, N)"};`,
      "  float clCos = cos(u_clEnvRotation), clSin = sin(u_clEnvRotation);",
      "  clEnvDir = vec3(clCos * clEnvDir.x - clSin * clEnvDir.z, clEnvDir.y, clSin * clEnvDir.x + clCos * clEnvDir.z);",
      `  vec3 clEnv = textureLod(u_${plan.envMap.key}, ${plan.envMap.cube ? "clEnvDir" : "clEquirectUv(clEnvDir)"}, 0.0).rgb;`,
      "  clEnv *= u_clEnvIntensity;",
      `  float clEnvWeight = clamp(u_clReflectivity * ${strength}, 0.0, 1.0);`,
      plan.combine === "mix" ? "  outgoingLight = mix(outgoingLight, clEnv, clEnvWeight);"
        : plan.combine === "add" ? "  outgoingLight += clEnv * clEnvWeight;"
          : "  outgoingLight = mix(outgoingLight, outgoingLight * clEnv, clEnvWeight);"
    );
  }
  lines.push(...chunk(lighting, hook?.fragment?.lighting));
  if (plan.style) lines.push(...alphaCutout);
  lines.push(...chunk([
    ...(plan.emissive ? [`  outgoingLight += u_clEmissive * u_clEmissiveIntensity${plan.emissiveMap ? " * clEmissiveTexel.rgb" : ""};`] : []),
    ...(plan.rim ? ["  outgoingLight += a3dRim(N, V, u_clRimColor, u_clRimPower, u_clRimIntensity);"] : [])
  ], hook?.fragment?.emissive));
  lines.push(...chunk([`  outColor = vec4(outgoingLight, ${plan.blended ? "diffuseColor.a" : "1.0"});`], hook?.fragment?.output));
  lines.push("}");
  return classic.surfaceNames(lines.join("\n"), plan.banded, plan.model === "matcap");
}

/* ------------------------------------------------------------------------- */
/* WGSL                                                                       */
/* ------------------------------------------------------------------------- */

const WGSL_MARKER = "/* @aura3d-bindings */";

const WGSL_CLIP = `override a3dZeroToOneProjection: bool = false;
fn clRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
fn clMat3Mul(m: mat4x4<f32>, v: vec3<f32>) -> vec3<f32> {
  return (m * vec4<f32>(v, 0.0)).xyz;
}`;

const WGSL_EQUIRECT = `fn clEquirectUv(direction: vec3<f32>) -> vec2<f32> {
  let d = direction / max(length(direction), 1e-4);
  return vec2<f32>(atan2(d.z, d.x) * 0.15915494 + 0.5, acos(clamp(d.y, -1.0, 1.0)) * 0.31830989);
}`;

const WGSL_SOFT_THRESHOLD = `fn clSoftThreshold(x: f32) -> f32 {
  let width = max(0.5 * fwidth(x), 0.000001);
  return mix(0.7, 1.0, smoothstep(0.7 - width, 0.7 + width, x));
}`;

const WGSL_TOON_BAND = `fn clToonBand(x: f32, steps: f32) -> f32 {
  let s = max(steps, 1.0);
  return min(floor(clamp(x, 0.0, 1.0) * s) / max(s - 1.0, 1.0), 1.0);
}`;

const WGSL_HEMI = `fn a3dHemiLight(n: vec3<f32>) -> vec3<f32> {
  let up = clamp(n.y / max(length(n), 1e-4) * 0.5 + 0.5, 0.0, 1.0);
  return mix(aura.u_a3dHemiGround, aura.u_a3dHemiSky, vec3<f32>(up));
}`;

const WGSL_RIM = `fn a3dRim(n: vec3<f32>, v: vec3<f32>, color: vec3<f32>, power: f32, intensity: f32) -> vec3<f32> {
  let facing = clamp(dot(n / max(length(n), 1e-4), v / max(length(v), 1e-4)), 0.0, 1.0);
  let edge = exp2(clamp(power, 0.1, 16.0) * log2(max(1.0 - facing, 1e-4)));
  return color * (clamp(intensity, 0.0, 16.0) * edge);
}`;

/** Scene diffuse environment light, the WGSL form of the `a3d_ibl` chunk's `a3dEnvDiffuse`. */
const WGSL_ENV_DIFFUSE = `fn a3dEnvShComponent(index: u32) -> f32 { return aura.u_a3dEnvSh[index / 4u][index % 4u]; }
fn a3dEnvShCoefficient(index: u32) -> vec3<f32> {
  let i = index * 3u;
  return vec3<f32>(a3dEnvShComponent(i), a3dEnvShComponent(i + 1u), a3dEnvShComponent(i + 2u));
}
fn a3dEnvShIrradiance(n: vec3<f32>) -> vec3<f32> {
  let d = n / max(length(n), 1e-4);
  return max(
    0.886227 * a3dEnvShCoefficient(0u)
      - 1.023328 * d.y * a3dEnvShCoefficient(1u)
      + 1.023328 * d.z * a3dEnvShCoefficient(2u)
      - 1.023328 * d.x * a3dEnvShCoefficient(3u)
      + 0.858086 * d.x * d.y * a3dEnvShCoefficient(4u)
      + 0.858086 * d.y * d.z * a3dEnvShCoefficient(5u)
      + 0.247708 * (3.0 * d.z * d.z - 1.0) * a3dEnvShCoefficient(6u)
      + 0.858086 * d.x * d.z * a3dEnvShCoefficient(7u)
      + 0.429043 * (d.x * d.x - d.y * d.y) * a3dEnvShCoefficient(8u),
    vec3<f32>(0.0)
  );
}
fn a3dEnvProcedural(n: vec3<f32>) -> vec3<f32> {
  let d = n / max(length(n), 1e-4);
  let c = mix(aura.u_a3dEnvGround, aura.u_a3dEnvSky, clamp(d.y * 0.5 + 0.5, 0.0, 1.0));
  return mix(c, aura.u_a3dEnvHorizon, clamp(1.0 - abs(d.y), 0.0, 1.0) * 0.55);
}
fn a3dEnvMapSample(direction: vec3<f32>, lod: f32) -> vec3<f32> {
  let d = direction / max(length(direction), 1e-4);
  let u = atan2(d.z, d.x) * 0.15915494 + 0.5 + aura.u_a3dEnvMapRotation;
  let v = acos(clamp(d.y, -1.0, 1.0)) * 0.31830989;
  let texel = textureSampleLevel(u_a3dEnvMapTexture, u_a3dEnvMapSampler, vec2<f32>(fract(u), clamp(v, 0.0, 1.0)), clamp(lod, 0.0, 8.0) * (aura.u_a3dEnvMapMaxLod / 8.0));
  var rgb = max(texel.rgb, vec3<f32>(0.0));
  if (aura.u_a3dEnvMapEncoding > 0.5 && aura.u_a3dEnvMapEncoding < 1.5) {
    let exponent = texel.a * 255.0;
    rgb = select(vec3<f32>(0.0), max(texel.rgb * exp2(exponent - 128.0) * (255.0 / 256.0), vec3<f32>(0.0)), exponent > 0.0);
  }
  return rgb * aura.u_a3dEnvMapIntensity;
}
fn a3dEnvDiffuse(N: vec3<f32>) -> vec3<f32> {
  let hemiMean = 0.5 * (aura.u_a3dHemiSky + aura.u_a3dHemiGround);
  let ambient = max(aura.u_a3dEnvAmbient - hemiMean, vec3<f32>(0.0)) + a3dHemiLight(N);
  let diffuse = ambient * 0.31830989;
  if (aura.u_a3dEnvMapEnabled > 0.5) { return diffuse + a3dEnvMapSample(N, 8.0); }
  if (aura.u_a3dEnvShEnabled > 0.5) { return diffuse + a3dEnvShIrradiance(N) * 0.31830989; }
  return diffuse + a3dEnvProcedural(N);
}`;

/** Scene fog, the WGSL form of `environment_fog_common`. */
const WGSL_FOG = `fn a3dEnvironmentFogFactor(worldPosition: vec3<f32>) -> f32 {
  if (aura.u_environmentFogEnabled < 0.5) { return 0.0; }
  var fogDepth = length(aura.u_cameraPosition - worldPosition);
  if (any(aura.u_a3dFogDepthPlane.xyz != vec3f(0.0))) {
    fogDepth = dot(aura.u_a3dFogDepthPlane, vec4f(worldPosition, 1.0));
  }
  var factor = 0.0;
  if (aura.u_environmentFogMode < 1.5) {
    factor = select(smoothstep(aura.u_environmentFogNear, aura.u_environmentFogFar, fogDepth), clamp((fogDepth - aura.u_environmentFogNear) / max(aura.u_environmentFogFar - aura.u_environmentFogNear, 1e-6), 0.0, 1.0), aura.u_environmentFogMode < 0.5);
  } else if (aura.u_environmentFogMode < 2.5) {
    factor = 1.0 - exp(-max(aura.u_environmentFogDensity, 0.0) * max(fogDepth, 0.0));
  } else {
    let scaledDensity = max(aura.u_environmentFogDensity, 0.0) * fogDepth;
    factor = 1.0 - exp(-(scaledDensity * scaledDensity));
  }
  var heightMultiplier = 1.0;
  if (aura.u_environmentFogHeightFalloff > 0.0) {
    heightMultiplier = exp(-max(0.0, worldPosition.y - aura.u_environmentFogHeightReference) * aura.u_environmentFogHeightFalloff);
  }
  return clamp(factor * heightMultiplier, 0.0, 1.0) * clamp(aura.u_environmentFogMaxOpacity, 0.0, 1.0);
}
fn a3dApplyEnvironmentFog(linearColor: vec3<f32>, worldPosition: vec3<f32>, fragCoord: vec2<f32>) -> vec3<f32> {
  let fogFactor = a3dEnvironmentFogFactor(worldPosition);
  var fogged = mix(linearColor, aura.u_environmentFogColor, fogFactor);
  if (aura.u_volumetricIntensity > 0.0) {
    let viewDistance = max(length(aura.u_cameraPosition - worldPosition), 0.000001);
    let viewDirection = (aura.u_cameraPosition - worldPosition) / viewDistance;
    let forwardLobe = pow(max(dot(viewDirection, aura.u_volumetricLightDirection), 0.0), 6.0);
    var heightGate = 1.0;
    if (aura.u_environmentFogHeightFalloff > 0.0) {
      heightGate = exp(-max(0.0, worldPosition.y - aura.u_environmentFogHeightReference) * aura.u_environmentFogHeightFalloff);
    }
    let inscatter = aura.u_volumetricIntensity * heightGate * forwardLobe * aura.u_volumetricLightColor * (0.15 + 0.85 * fogFactor);
    let dither = fract(sin(dot(fragCoord, vec2<f32>(12.9898, 78.233))) * 43758.5453) - 0.5;
    fogged = fogged + inscatter + vec3<f32>(dither * (1.0 / 255.0));
  }
  return fogged;
}`;

function lightLoopWgsl(accumulate: readonly string[]): string[] {
  return [
    "  let clCount = min(i32(aura.u_lightCount), 16);",
    "  for (var i = 0; i < 16; i = i + 1) {",
    "    if (i >= clCount) { break; }",
    "    let base = u32(i * 6);",
    "    let colorIntensity = aura.u_lightData[base];",
    "    let positionRange = aura.u_lightData[base + 1u];",
    "    let directionKind = aura.u_lightData[base + 2u];",
    "    let spotShadow = aura.u_lightData[base + 3u];",
    "    let areaUp = aura.u_lightData[base + 5u];",
    "    let kind = directionKind.w;",
    classic.areaWgsl, ...accumulate.map(line => `        ${line}`), classic.endArea,
    "    var L = -directionKind.xyz;",
    "    var attenuation = 1.0;",
    "    if (kind > 0.5) {",
    "      let toLight = positionRange.xyz - worldPosition;",
    "      let distanceToLight = length(toLight);",
    "      L = select(-directionKind.xyz, toLight / distanceToLight, distanceToLight > 0.0001);",
    "      let ratio = distanceToLight / max(positionRange.w, 0.0001);",
    "      let ratio2 = ratio * ratio;",
    "      let rangeFalloff = select(clamp(1.0 - ratio2 * ratio2, 0.0, 1.0), 1.0, positionRange.w <= 0.0);",
    "      let decay = aura.u_lightData[base + 4u].x;",
    "      var distancePower = distanceToLight * distanceToLight;",
    "      if (decay != 2.0) { distancePower = pow(max(distanceToLight, 0.0001), decay); }",
    "      attenuation = rangeFalloff * rangeFalloff / max(distancePower, 1.0);",
    "    }",
    "    if (kind > 1.5) {",
    "      let fromLight = worldPosition - positionRange.xyz;",
    "      let axis = directionKind.xyz / max(length(directionKind.xyz), 1e-4);",
    "      var cone = dot(axis, fromLight / max(length(fromLight), 1e-4));",
    "      if (areaUp.w > 0.5) { cone = abs(cone); }",
    "      attenuation = attenuation * smoothstep(cos(spotShadow.x), cos(spotShadow.x * max(1.0 - spotShadow.y, 0.001)), cone);",
    "    }",
    "    L = L / max(length(L), 1e-4);",
    // Match the PBR and graph PCSS disk rotation at each screen pixel.
    "    if (kind < 0.5 && spotShadow.z > 0.5) { attenuation = attenuation * a3dSunShadowPx(worldPosition, N, L, fragCoord.xy); }",
    classic.localWgsl,
    "    let radiance = colorIntensity.rgb * colorIntensity.a * attenuation;",
    ...accumulate.map((line) => `    ${line}`),
    "  }"
  ];
}

/** Inter-stage varyings in location order, shared by both WGSL stages. */
function varyings(plan: Plan): readonly { readonly name: string; readonly type: string }[] {
  return [
    { name: "vClWorld", type: "vec3<f32>" },
    ...(plan.needNormal ? [{ name: "vClNormal", type: "vec3<f32>" }] : []),
    ...(plan.needUv0 ? [{ name: "vClUv", type: "vec2<f32>" }] : []),
    ...(plan.needUv1 ? [{ name: "vClUv1", type: "vec2<f32>" }] : []),
    ...(plan.vertexColors ? [{ name: "vClColor", type: "vec4<f32>" }] : [])
  ];
}

function vertexWgsl(plan: Plan, hook: AuraShaderHookStages | undefined, weights: classic.Influences = 0): string {
  const lines: string[] = [WGSL_MARKER, WGSL_CLIP, "struct ClVertexOutput {", "  @builtin(position) position: vec4<f32>,"];
  varyings(plan).forEach((varying, index) => lines.push(`  @location(${index}) ${varying.name}: ${varying.type},`));
  lines.push("};");
  if (hook?.vertex?.declarations) lines.push(hook.vertex.declarations);
  if (weights) lines.push(classic.surface.skinningWgsl);
  lines.push("@vertex fn vs_main(", "  @location(0) a_position: vec3<f32>,");
  if (plan.needNormal) lines.push("  @location(1) a_normal: vec3<f32>,");
  if (plan.needUv0) lines.push("  @location(2) a_uv: vec2<f32>,");
  if (plan.vertexColors) lines.push("  @location(4) a_color: vec4<f32>,");
  if (plan.needUv1) lines.push("  @location(7) a_uv1: vec2<f32>,");
  lines.push(...classic.wgslInputs(weights));
  lines[lines.length - 1] = lines[lines.length - 1]!.replace(/,$/, "");
  lines.push(") -> ClVertexOutput {", "  var out: ClVertexOutput;");
  const displaced = plan.displacementMap;
  lines.push(...chunk([
    "  var transformed = a_position;",
    plan.needNormal ? "  var objectNormal = a_normal;" : "  var objectNormal = vec3<f32>(0.0, 1.0, 0.0);",
    ...(displaced ? [
      `  let clHeight = textureSampleLevel(u_${displaced.key}Texture, u_${displaced.key}Sampler, ${displaced.uvSet === 1 ? "a_uv1" : "a_uv"}, 0.0).r * aura.u_clDisplacementScale + aura.u_clDisplacementBias;`,
      "  transformed = transformed + objectNormal / max(length(objectNormal), 1e-4) * clHeight;"
    ] : [])
  ], hook?.vertex?.position));
  lines.push(...chunk([
    ...classic.wgslTransform(weights, plan.needNormal),
    "  out.vClWorld = worldPosition.xyz;",
    ...(plan.needNormal ? (plan.model === "normal" ? [
      "  let clModelBasis = mat3x3<f32>(aura.u_modelMatrix[0].xyz, aura.u_modelMatrix[1].xyz, aura.u_modelMatrix[2].xyz);",
      "  let modelDet = determinant(clModelBasis);",
      "  out.vClNormal = select(vec3<f32>(0.0), clMat3Mul(aura.u_normalMatrix, objectNormal), abs(modelDet) > 1.0e-12 && abs(modelDet) < 3.0e38);"
    ] : ["  out.vClNormal = clMat3Mul(aura.u_normalMatrix, objectNormal);"]) : []),
    ...(plan.needUv0 ? ["  out.vClUv = a_uv;"] : []),
    ...(plan.needUv1 ? ["  out.vClUv1 = a_uv1;"] : []),
    ...(plan.vertexColors ? ["  out.vClColor = a_color;"] : []),
    "  out.position = clRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * worldPosition);"
  ], hook?.vertex?.world));
  lines.push("  return out;", "}");
  return lines.join("\n");
}

function fragmentWgsl(plan: Plan, hook: AuraShaderHookStages | undefined, depth: false | "depth" | "distance" = false): string {
  const uv = (slot: Slot): string => (slot.uvSet === 1 ? "uv1" : "uv0");
  const lines: string[] = [WGSL_MARKER];
  if (plan.lit) lines.push(WGSL_HEMI, WGSL_SUN_SHADOW, classic.surface.localShadowWgsl);
  if (plan.lit && plan.model !== "toon") lines.push(WGSL_ENV_DIFFUSE);
  if (plan.model === "matcap") lines.push(classic.matcapDecodeWgsl);
  if (plan.rim) lines.push(WGSL_RIM);
  if (plan.fog) lines.push(WGSL_FOG);
  if (plan.envMap && !plan.envMap.cube) lines.push(WGSL_EQUIRECT);
  if (plan.model === "toon" && !plan.gradientMap) lines.push(plan.softThreshold ? WGSL_SOFT_THRESHOLD : WGSL_TOON_BAND);
  if (hook?.fragment?.declarations) lines.push(hook.fragment.declarations);
  lines.push("@fragment fn fs_main(", "  @builtin(front_facing) frontFacing: bool,", "  @builtin(position) fragCoord: vec4<f32>,");
  const inputs = varyings(plan);
  inputs.forEach((varying, index) => lines.push(`  @location(${index}) ${varying.name}: ${varying.type}${index === inputs.length - 1 ? "" : ","}`));
  lines.push(") -> @location(0) vec4<f32> {", "  let worldPosition = vClWorld;");
  if (plan.needUv0) lines.push("  let uv0 = vClUv;");
  if (plan.needUv1) lines.push("  let uv1 = vClUv1;");
  const texel = (name: string, slot: Slot): void => {
    lines.push(`  let ${name} = textureSample(u_${slot.key}Texture, u_${slot.key}Sampler, ${uv(slot)});`);
  };
  if (plan.flat) lines.push(classic.faceWgsl);
  if (plan.map) texel("clMapTexel", plan.map);
  if (plan.model === "matcap" && plan.alphaMap) {
    lines.push("  let maskCos = cos(aura.u_alphaMapTextureRotation); let maskSin = sin(aura.u_alphaMapTextureRotation);",
      `  let maskUv = mat2x2f(maskCos,maskSin,-maskSin,maskCos) * (${uv(plan.alphaMap)} * aura.u_alphaMapTextureScale) + aura.u_alphaMapTextureOffset;`,
      "  let clAlphaTexel = vec4f(textureSample(u_alphaMapTextureTexture, u_alphaMapTextureSampler, maskUv).g);");
  } else if (plan.alphaMap) texel("clAlphaTexel", plan.alphaMap);
  if (plan.aoMap) texel("clAoTexel", plan.aoMap);
  if (plan.lightMap) texel("clLightTexel", plan.lightMap);
  if (plan.specularMap) texel("clSpecularTexel", plan.specularMap);
  if (plan.emissiveMap) texel("clEmissiveTexel", plan.emissiveMap);
  if (plan.normalMap) texel("clNormalTexel", plan.normalMap);
  if (plan.normalMap && !plan.objectNormals) {
    lines.push(
      "  let clDp1 = dpdx(worldPosition);",
      "  let clDp2 = dpdy(worldPosition);",
      `  let clDuv1 = dpdx(${uv(plan.normalMap)});`,
      `  let clDuv2 = dpdy(${uv(plan.normalMap)});`
    );
  }
  if (plan.bumpMap) {
    texel("clBumpTexel", plan.bumpMap);
    lines.push(
      "  let clBumpDx = dpdx(clBumpTexel.r) * aura.u_clBumpScale;",
      "  let clBumpDy = dpdy(clBumpTexel.r) * aura.u_clBumpScale;",
      "  let clBumpPx = dpdx(worldPosition);",
      "  let clBumpPy = dpdy(worldPosition);"
    );
  }
  lines.push(...chunk([
    "  var diffuseColor = vec4<f32>(aura.u_clColor, aura.u_clOpacity);",
    ...(plan.map ? ["  diffuseColor = diffuseColor * clMapTexel;"] : []),
    ...(plan.vertexColors ? ["  diffuseColor = diffuseColor * vClColor;"] : [])
  ], hook?.fragment?.color));
  const alphaCutout = plan.alphaTest ? [`  if (diffuseColor.a < aura.${plan.model === "matcap" ? "u_alphaCutoff" : "u_clAlphaTest"}) { discard; }`] : [];
  lines.push(...chunk([
    ...(plan.alphaMap ? ["  diffuseColor.a = diffuseColor.a * clAlphaTexel.g;"] : []),
    ...(depth || !plan.style ? alphaCutout : [])
  ], hook?.fragment?.alpha));
  if (depth === "distance") return classic.surfaceNames([...lines, classic.shadowDistanceWgsl, "}"].join("\n"), plan.banded, plan.model === "matcap");
  if (depth) return classic.surfaceNames([...lines, classic.depthWgsl, "}"].join("\n"), plan.banded, plan.model === "matcap");
  lines.push(...chunk(plan.needNormal ? [
    plan.model === "normal"
      ? `  let rawN = ${plan.flat ? "clFace" : "vClNormal"}; let rawNLargest = max(max(abs(rawN.x), abs(rawN.y)), abs(rawN.z)); var N = vec3<f32>(0.0); if (rawNLargest > 0.0 && all(abs(rawN) <= vec3<f32>(3.0e38))) { let scaledN = rawN / rawNLargest; N = scaledN * inverseSqrt(dot(scaledN, scaledN)) * select(-1.0, 1.0, frontFacing); }`
      : `  var N = normalize(${plan.flat ? "clFace" : "vClNormal"}); if (!frontFacing) { N = -N; }`,
    "  let V = normalize(aura.u_cameraPosition - worldPosition);",
    ...(plan.normalMap && plan.objectNormals ? [
      "  let clObjectN = (aura.u_normalMatrix * vec4<f32>(clNormalTexel.xyz * 2.0 - vec3<f32>(1.0), 0.0)).xyz;",
      "  if (dot(clObjectN, clObjectN) > 0.0) { N = normalize(clObjectN) * select(-1.0, 1.0, frontFacing); }"
    ] : []),
    ...(plan.normalMap && !plan.objectNormals ? [
      "  let clDp2Perp = cross(clDp2, N);",
      "  let clDp1Perp = cross(N, clDp1);",
      "  let clT = clDp2Perp * clDuv1.x + clDp1Perp * clDuv2.x;",
      "  let clB = clDp2Perp * clDuv1.y + clDp1Perp * clDuv2.y;",
      "  let clFrame = max(dot(clT, clT), dot(clB, clB));",
      "  if (clFrame > 0.0) {",
      "    let clHand = select(1.0, -1.0, dot(clDp1, clDp2Perp) < 0.0) * inverseSqrt(clFrame);",
      "    let clMapN = vec3<f32>((clNormalTexel.xy * 2.0 - vec2<f32>(1.0)) * aura.u_clNormalScale, clNormalTexel.z * 2.0 - 1.0);",
      "    N = normalize(mat3x3<f32>(clT * clHand, clB * clHand, N) * clMapN);",
      "  }"
    ] : []),
    ...(plan.bumpMap ? [
      "  let clBumpX = cross(clBumpPy, N);",
      "  let clBumpY = cross(N, clBumpPx);",
      "  let clBumpDet = dot(clBumpPx, clBumpX);",
      "  if (abs(clBumpDet) > 1e-10) { N = normalize(N - (clBumpX * clBumpDx + clBumpY * clBumpDy) / clBumpDet); }"
    ] : [])
  ] : [], hook?.fragment?.normal));
  const occlusion = plan.aoMap ? "mix(1.0, clAoTexel.r, aura.u_clAoMapIntensity)" : "1.0";
  const strength = plan.specularMap ? "clSpecularTexel.r" : "1.0";
  const lighting: string[] = [];
  if (plan.model === "matcap") lighting.push(classic.matcapWgsl);
  else if (plan.model === "normal") lighting.push(classic.normalWgsl);
  else if (plan.model === "distance") lighting.push(classic.distanceWgsl);
  else if (!plan.lit) {
    lighting.push(`  var outgoingLight = diffuseColor.rgb * ${plan.lightMap ? "(clLightTexel.rgb * aura.u_clLightMapIntensity)" : "vec3<f32>(1.0)"} * ${occlusion};`);
  } else {
    lighting.push("  var clDirectDiffuse = vec3<f32>(0.0);", "  var clDirectSpecular = vec3<f32>(0.0);");
    const accumulate = plan.model === "toon"
      ? (plan.gradientMap
        ? (plan.gradientNearest
          ? [
            `let clSize = vec2<i32>(textureDimensions(u_${plan.gradientMap.key}Texture));`,
            `clDirectDiffuse = clDirectDiffuse + radiance * textureLoad(u_${plan.gradientMap.key}Texture, vec2<i32>(clamp(i32((dot(N, L) * 0.5 + 0.5) * f32(clSize.x)), 0, clSize.x - 1), clSize.y / 2), 0).${plan.gradientSwizzle};`
          ]
          : [`clDirectDiffuse = clDirectDiffuse + radiance * textureSampleLevel(u_${plan.gradientMap.key}Texture, u_${plan.gradientMap.key}Sampler, vec2<f32>(dot(N, L) * 0.5 + 0.5, 0.5), 0.0).${plan.gradientSwizzle};`])
        : plan.softThreshold ? ["clDirectDiffuse = clDirectDiffuse + radiance * clSoftThreshold(dot(N, L) * 0.5 + 0.5);"]
        : ["clDirectDiffuse = clDirectDiffuse + radiance * clToonBand(dot(N, L) * 0.5 + 0.5, aura.u_clToonSteps);"])
      : [
        "let nDotL = max(dot(N, L), 0.0);",
        "clDirectDiffuse = clDirectDiffuse + radiance * nDotL;",
        ...(plan.model === "phong" ? [
          "let H = normalize(L + V);",
          "let clEdge = 1.0 - clamp(dot(V, H), 0.0, 1.0);",
          "let clFresnel = aura.u_clSpecular + (vec3<f32>(1.0) - aura.u_clSpecular) * (clEdge * clEdge * clEdge * clEdge * clEdge);",
          "clDirectSpecular = clDirectSpecular + radiance * nDotL * clFresnel * (0.0795775 * (aura.u_clShininess * 0.5 + 1.0) * pow(max(dot(N, H), 1e-6), aura.u_clShininess));"
        ] : [])
      ];
    lighting.push(...lightLoopWgsl(accumulate));
    if (plan.model === "toon") {
      lighting.push(`  let clIndirect = (a3dHemiLight(N)${plan.softThreshold ? "" : " * 0.25"}${plan.lightMap ? " + clLightTexel.rgb * aura.u_clLightMapIntensity" : ""}) * ${occlusion};`);
      lighting.push(plan.softThreshold
        ? "  var outgoingLight = diffuseColor.rgb * (clDirectDiffuse + clIndirect) * 0.31830989;"
        : "  var outgoingLight = diffuseColor.rgb * (clDirectDiffuse * 3.14159265 * 0.31830989 + clIndirect);");
      if (plan.banded && !plan.gradientMap) lighting.push(classic.shadowBandWgsl);
      if (plan.style) lighting.push(toonInk(plan.style, true));
    } else {
      lighting.push(`  let clIndirect = (a3dEnvDiffuse(N)${plan.lightMap ? " + clLightTexel.rgb * aura.u_clLightMapIntensity" : ""}) * ${occlusion};`);
      lighting.push(`  var outgoingLight = diffuseColor.rgb * (clDirectDiffuse * 0.31830989 + clIndirect) + clDirectSpecular * ${strength};`);
    }
  }
  if (plan.envMap) {
    lighting.push(
      `  var clEnvDir = ${plan.refraction ? "refract(-V, N, aura.u_clRefractionRatio)" : "reflect(-V, N)"};`,
      "  let clCos = cos(aura.u_clEnvRotation); let clSin = sin(aura.u_clEnvRotation);",
      "  clEnvDir = vec3<f32>(clCos * clEnvDir.x - clSin * clEnvDir.z, clEnvDir.y, clSin * clEnvDir.x + clCos * clEnvDir.z);",
      `  var clEnv = textureSampleLevel(u_${plan.envMap.key}Texture, u_${plan.envMap.key}Sampler, ${plan.envMap.cube ? "clEnvDir" : "clEquirectUv(clEnvDir)"}, 0.0).rgb;`,
      "  clEnv *= aura.u_clEnvIntensity;",
      `  let clEnvWeight = clamp(aura.u_clReflectivity * ${strength}, 0.0, 1.0);`,
      plan.combine === "mix" ? "  outgoingLight = mix(outgoingLight, clEnv, clEnvWeight);"
        : plan.combine === "add" ? "  outgoingLight = outgoingLight + clEnv * clEnvWeight;"
          : "  outgoingLight = mix(outgoingLight, outgoingLight * clEnv, clEnvWeight);"
    );
  }
  lines.push(...chunk(lighting, hook?.fragment?.lighting));
  if (plan.style) lines.push(...alphaCutout);
  lines.push(...chunk([
    ...(plan.emissive ? [`  outgoingLight = outgoingLight + aura.u_clEmissive * aura.u_clEmissiveIntensity${plan.emissiveMap ? " * clEmissiveTexel.rgb" : ""};`] : []),
    ...(plan.rim ? ["  outgoingLight = outgoingLight + a3dRim(N, V, aura.u_clRimColor, aura.u_clRimPower, aura.u_clRimIntensity);"] : [])
  ], hook?.fragment?.emissive));
  lines.push(...chunk([`  var outColor = vec4<f32>(outgoingLight, ${plan.blended ? "diffuseColor.a" : "1.0"});`], hook?.fragment?.output));
  if (plan.fog) lines.push("  outColor = vec4<f32>(a3dApplyEnvironmentFog(outColor.rgb, worldPosition, fragCoord.xy), outColor.a);");
  lines.push("  return outColor;", "}");
  return classic.surfaceNames(lines.join("\n"), plan.banded, plan.model === "matcap");
}

/* ------------------------------------------------------------------------- */
/* Builder                                                                    */
/* ------------------------------------------------------------------------- */

function buildClassicMaterial(model: ClassicModel, owner: string, options: AllOptions, banded?: Pick<AuraCustomMaterialSpec, "uniforms" | "defines">): AuraMaterialSpec {
  if (options === null || typeof options !== "object" || Array.isArray(options)) throw new TypeError(`${owner}: options must be an object`);
  assertHook(options.shader, owner);
  if (options.flatShading !== undefined && typeof options.flatShading !== "boolean") throw new TypeError(`${owner}: flatShading must be a boolean`);
  const view = model === "matcap" || model === "normal" || model === "distance";
  const lit = !view && model !== "basic";
  const uniforms: Record<string, AuraCustomUniformSpec> = {};
  const aliases: Record<string, string> = {};
  const scalar = (key: string, alias: string, value: number): void => {
    uniforms[key] = { type: "f32", value };
    aliases[alias] = key;
  };
  const colour = (key: string, alias: string, value: AuraColor): void => {
    uniforms[key] = { type: "vec3", value: linearRgb(value) };
    aliases[alias] = key;
  };
  const slot = (field: keyof AuraClassicTexCoords | "envMap" | "gradientMap", key: string, srgb: boolean, defaultUv: 0 | 1 = 0): Slot | undefined => {
    const value = (options as Record<string, unknown>)[field];
    if (value === undefined) return undefined;
    if (field === "envMap" && options.envMap && typeof options.envMap === "object" && "probe" in options.envMap) {
      const cube = options.envMap.probe?.specularCube;
      if (!cube || cube.disposed || cube.dimension !== "cube" || cube.colorSpace !== "linear") throw new TypeError(`${owner}: envMap.probe requires a live linear cube`);
      uniforms[key] = { type: "textureCube", value: cube };
      return { key, uvSet: 0, cube: true };
    }
    if (!isTexture(value)) throw new TypeError(`${owner}: ${field} must be a texture handle or a typed texture asset`);
    const requested = field === "envMap" || field === "gradientMap" ? undefined : options.texCoords?.[field];
    if (requested !== undefined && requested !== 0 && requested !== 1) throw new RangeError(`${owner}: texCoords.${field} must be 0 or 1`);
    // A colour asset uploads as sRGB, so the sampler decodes before it filters (and before mip selection), the way
    // `material.pbr` reads its base-colour map. A handle already carries its own colour space.
    if (field === "envMap" && value.kind === "aura-texture-ref" && auraTextureRefTexture(value)?.dimension === "cube") {
      uniforms[key] = { type: "textureCube", value };
      return { key, uvSet: 0, cube: true };
    }
    uniforms[key] = srgb && value.kind === "aura-asset-ref" ? { type: "texture2d", value, colorSpace: "srgb" } : { type: "texture2d", value };
    return { key, uvSet: requested ?? defaultUv };
  };

  const opacity = finite(options.opacity, 1, 0, 1, owner, "opacity");
  if (options.transparent !== undefined && typeof options.transparent !== "boolean") throw new TypeError(`${owner}: transparent must be a boolean`);
  const alphaTestValue = finite(options.alphaTest, 0, 0, 1, owner, "alphaTest");
  const blended = options.transparent === true || opacity < 1;
  colour(model === "matcap" ? "matcapColor" : "clColor", "color", options.color ?? (model === "toon" ? "#d7dee8" : "#ffffff"));
  scalar(model === "matcap" ? "matcapOpacity" : "clOpacity", "opacity", opacity);

  const map = model === "matcap" ? undefined : slot("map", "clMap", true);
  if (model === "matcap") {
    if (!isTexture(options.map)) throw new TypeError("material.matcap: map must be a texture handle or typed texture asset");
    uniforms.matcapMap = { type: "texture2d", value: options.map };
    uniforms.matcapDecodeSrgb = { type: "f32", value: options.map.kind === "aura-asset-ref" ? 1 : 0 };
  }
  const matcapMask = model === "matcap" && options.alphaMap?.kind === "aura-texture-ref" ? options.alphaMap : undefined;
  const alphaMap = slot("alphaMap", model === "matcap" ? "alphaMapTexture" : "clAlphaMap", false, matcapMask?.channel ?? 0);
  if (model === "matcap" && alphaMap) {
    const transform = matcapMask && auraTextureRefTransformPure(matcapMask);
    uniforms.alphaMapTextureScale = { type: "vec2", value: transform?.scale ?? [1, 1] };
    uniforms.alphaMapTextureOffset = { type: "vec2", value: transform?.offset ?? [0, 0] };
    uniforms.alphaMapTextureRotation = { type: "f32", value: transform?.rotation ?? 0 };
  }
  const aoMap = slot("aoMap", "clAoMap", false);
  const lightMap = slot("lightMap", "clLightMap", true, 1);
  const specularMap = slot("specularMap", "clSpecularMap", false);
  const emissiveMap = lit ? slot("emissiveMap", "clEmissiveMap", true) : undefined;
  const normalMap = lit || view ? slot("normalMap", "clNormalMap", false) : undefined;
  const bumpMap = lit || view ? slot("bumpMap", "clBumpMap", false) : undefined;
  const displacementMap = slot("displacementMap", "clDisplacementMap", false);
  const envMap = slot("envMap", "clEnvMap", true);
  const gradientMap = model === "toon" ? slot("gradientMap", "clGradientMap", false) : undefined;

  if (alphaTestValue > 0) scalar(model === "matcap" ? "alphaCutoff" : "clAlphaTest", "alphaTest", alphaTestValue);
  if (aoMap) scalar("clAoMapIntensity", "aoMapIntensity", finite(options.aoMapIntensity, 1, 0, 1, owner, "aoMapIntensity"));
  if (lightMap) scalar("clLightMapIntensity", "lightMapIntensity", finite(options.lightMapIntensity, 1, 0, 1024, owner, "lightMapIntensity"));
  const normalMapType = options.normalMapType ?? "tangent";
  if (normalMapType !== "tangent" && normalMapType !== "object") throw new RangeError(`${owner}: normalMapType must be tangent or object`);
  if (normalMap && normalMapType === "tangent") scalar("clNormalScale", "normalScale", finite(options.normalScale, 1, -16, 16, owner, "normalScale"));
  if (bumpMap) scalar("clBumpScale", "bumpScale", finite(options.bumpScale, 1, -100, 100, owner, "bumpScale"));
  if (displacementMap) {
    scalar("clDisplacementScale", "displacementScale", finite(options.displacementScale, 1, -1e6, 1e6, owner, "displacementScale"));
    scalar("clDisplacementBias", "displacementBias", finite(options.displacementBias, 0, -1e6, 1e6, owner, "displacementBias"));
  }
  const combine = options.combine ?? "multiply";
  if (combine !== "multiply" && combine !== "mix" && combine !== "add") throw new RangeError(`${owner}: combine must be multiply, mix or add`);
  const envMapMode = options.envMapMode ?? "reflection";
  if (envMapMode !== "reflection" && envMapMode !== "refraction") throw new RangeError(`${owner}: envMapMode must be reflection or refraction`);
  if (envMap) {
    scalar("clReflectivity", "reflectivity", finite(options.reflectivity, 1, 0, 1, owner, "reflectivity"));
    if (options.envMapIntensity !== undefined && options.envMapIntensity < 0) throw new RangeError(`${owner}: envMapIntensity must be non-negative`);
    scalar("clEnvIntensity", "envMapIntensity", finite(options.envMapIntensity, 1, 0, Number.MAX_VALUE, owner, "envMapIntensity"));
    scalar("clEnvRotation", "envMapRotation", finite(options.envMapRotation, 0, -1e6, 1e6, owner, "envMapRotation"));
    if (envMapMode === "refraction") scalar("clRefractionRatio", "refractionRatio", finite(options.refractionRatio, 0.98, 0, 1, owner, "refractionRatio"));
  }
  const emissive = lit && (options.emissive !== undefined || emissiveMap !== undefined);
  if (emissive) {
    colour("clEmissive", "emissive", options.emissive ?? "#ffffff");
    scalar("clEmissiveIntensity", "emissiveIntensity", finite(options.emissiveIntensity, 1, 0, 1024, owner, "emissiveIntensity"));
  }
  if (model === "phong") {
    colour("clSpecular", "specular", options.specular ?? "#111111");
    scalar("clShininess", "shininess", finite(options.shininess, 30, 1, 2048, owner, "shininess"));
  }
  if (model === "distance") {
    uniforms.distanceOrigin = { type: "vec3", value: [...(options.distanceOrigin ?? [0, 0, 0])] };
    uniforms.distanceNear = { type: "f32", value: options.distanceNear ?? 0 };
    uniforms.distanceFar = { type: "f32", value: options.distanceFar ?? 100 };
  }
  if (options.gradientMapMode !== undefined && options.gradientMapMode !== "red" && options.gradientMapMode !== "rgb") throw new RangeError(`${owner}: gradientMapMode must be red or rgb`);
  const gradientFilter = options.gradientMapFilter ?? "nearest";
  if (gradientFilter !== "nearest" && gradientFilter !== "linear") throw new RangeError(`${owner}: gradientMapFilter must be nearest or linear`);
  const style = options.style;
  if (style !== undefined && (model !== "toon" || !toonStyles.includes(style))) throw new TypeError(`${owner}: unsupported toon style`);
  if (style === "crosshatch" || style === "stipple") {
    scalar("clInkSpacing", "spacingPx", finite(options.spacingPx, 9, 3, 512, owner, "spacingPx"));
  } else if (options.spacingPx !== undefined) throw new TypeError(`${owner}: spacingPx requires crosshatch or stipple`);
  const softThreshold = options.toonCurve === "softThreshold";
  if (options.toonCurve !== undefined && (!softThreshold || model !== "toon" || gradientMap || options.steps !== undefined || options.gradientMapFilter !== undefined)) {
    throw new TypeError(`${owner}: toonCurve must be softThreshold without steps, gradientMap or gradientMapFilter`);
  }
  if (model === "toon" && !gradientMap && !softThreshold) scalar("clToonSteps", "steps", Math.round(finite(options.steps, 3, 1, 8, owner, "steps")));
  const rim = model === "toon" && options.rim !== undefined;
  if (rim) {
    colour("clRimColor", "rimColor", options.rim!.color);
    scalar("clRimPower", "rimPower", finite(options.rim!.power, 3, 0.1, 16, owner, "rim.power"));
    scalar("clRimIntensity", "rimIntensity", finite(options.rim!.intensity, 1, 0, 16, owner, "rim.intensity"));
  }
  if (options.vertexColors !== undefined && typeof options.vertexColors !== "boolean") throw new TypeError(`${owner}: vertexColors must be a boolean`);
  if (options.fog !== undefined && typeof options.fog !== "boolean") throw new TypeError(`${owner}: fog must be a boolean`);
  if (options.side !== undefined && options.side !== "front" && options.side !== "back" && options.side !== "double") {
    throw new RangeError(`${owner}: side must be front, back, or double`);
  }

  const hook = options.shader;
  for (const [name, uniform] of Object.entries(hook?.uniforms ?? {})) {
    if (Object.hasOwn(uniforms, name) || Object.hasOwn(aliases, name)) throw new RangeError(`${owner}: shader.uniforms.${name} collides with a built-in uniform of this material`);
    uniforms[name] = uniform;
  }
  const fragmentSlots = [map, alphaMap, aoMap, lightMap, specularMap, emissiveMap, normalMap, bumpMap];
  const allSlots = [...fragmentSlots, displacementMap];
  const plan: Plan = {
    model, lit, banded: !!banded, flat: options.flatShading === true, owner, map, alphaMap, aoMap, lightMap, specularMap, emissiveMap, normalMap, bumpMap, envMap, displacementMap, gradientMap,
    style, softThreshold,
    gradientSwizzle: options.gradientMapMode === "red" ? "rrr" : "rgb",
    gradientNearest: gradientFilter === "nearest",
    objectNormals: normalMapType === "object",
    combine,
    refraction: envMapMode === "refraction",
    alphaTest: alphaTestValue > 0,
    emissive,
    rim,
    vertexColors: options.vertexColors === true,
    fog: options.fog !== false,
    blended,
    needNormal: lit || model === "matcap" || model === "normal" || envMap !== undefined || displacementMap !== undefined,
    // A hook may read `uv0` without the material using a map.
    needUv0: hook !== undefined || allSlots.some((entry) => entry?.uvSet === 0),
    needUv1: allSlots.some((entry) => entry?.uvSet === 1)
  };
  // A hook written for one language only keeps the other language's built-in program, except that a GLSL-only hook
  // drops the WGSL pair: the two backends would otherwise draw different surfaces from one material.
  const wgslPair = hook?.glsl !== undefined && hook.wgsl === undefined ? undefined : {
    vertex: vertexWgsl(plan, hook?.wgsl),
    fragment: fragmentWgsl(plan, hook?.wgsl)
  };
  const maskVarying = (source: string) => model === "matcap" && alphaMap?.uvSet === 1 ? source.replaceAll("vClUv1", "vMaskUv") : source;
  const glsl = { vertex: maskVarying(vertexGlsl(plan, hook?.glsl)), fragment: maskVarying(fragmentGlsl(plan, hook?.glsl)) };
  // Depth reuses the same displacement, color and cutout code without lighting.
  const depthPlan = { ...plan, lit: false, fog: false, rim: false, flat: false, normalMap: undefined, bumpMap: undefined,
    aoMap: undefined, lightMap: undefined, emissiveMap: undefined, specularMap: undefined, envMap: undefined };
  const glDepth = maskVarying(fragmentGlsl(depthPlan, hook?.glsl, "depth"));
  const gpuDepth = fragmentWgsl(depthPlan, hook?.wgsl, "depth");
  const glDist = model === "distance" ? maskVarying(fragmentGlsl(depthPlan, hook?.glsl, "distance")) : undefined;
  const gpuDist = model === "distance" ? fragmentWgsl(depthPlan, hook?.wgsl, "distance") : undefined;
  const variant = (weights: 4 | 8) => {
    const glVertex = maskVarying(vertexGlsl(plan, hook?.glsl, weights));
    const gpuVertex = vertexWgsl(plan, hook?.wgsl, weights);
    return {
      forward: { glsl: { vertex: glVertex, fragment: glsl.fragment }, wgsl: { vertex: gpuVertex, fragment: wgslPair!.fragment } },
      depth: { glsl: { vertex: glVertex, fragment: glDepth }, wgsl: { vertex: gpuVertex, fragment: gpuDepth } }
    };
  };
  const custom: AuraCustomMaterialSpec = {
    glsl,
    ...(wgslPair ? {
      depthStages: { glsl: { vertex: glsl.vertex, fragment: glDepth }, wgsl: { vertex: wgslPair.vertex, fragment: gpuDepth } },
      skinningStages: { four: variant(4), eight: variant(8) },
      ...(glDist && gpuDist ? { shadowDistance: { glsl: glDist, wgsl: gpuDist } } : {})
    } : {}),
    ...(wgslPair ? { wgsl: wgslPair } : {}),
    ...(banded ?? { uniforms, uniformAliases: aliases }),
    ...(blended ? { transparent: true } : {}),
    ...(options.side === undefined ? {} : { side: options.side }),
    ...(options.shadowSide === undefined ? {} : { shadowSide: options.shadowSide }),
    ...(plan.fog ? { fog: true } : {}),
    castShadow: true
  };
  assertPureCustomMaterialSpec(custom, owner);
  return { kind: "custom", custom, ...(plan.flat ? { flatShading: true } : {}) };
}

/**
 * `material.basic(options)`: unlit surface, three's `MeshBasicMaterial`. The colour and colour map are drawn as they
 * are; `lightMap` and `aoMap` shade it from baked data, `envMap` with `combine` adds a reflection or refraction.
 *
 * @example
 * const sign = material.basic({ color: "#ffffff", map: assets.sign, alphaMap: assets.signMask, alphaTest: 0.5 });
 */
export function basicMaterial(options: AuraClassicMaterialOptions = {}): AuraMaterialSpec {
  return buildClassicMaterial("basic", "material.basic", options);
}

/**
 * `material.lambert(options)`: diffuse-only lit surface, three's `MeshLambertMaterial`.
 *
 * @example
 * const clay = material.lambert({ color: "#c96f4a" });
 */
export function lambertMaterial(options: AuraLambertMaterialOptions = {}): AuraMaterialSpec {
  return buildClassicMaterial("lambert", "material.lambert", options);
}

/**
 * `material.phong(options)`: Blinn-Phong lit surface, three's `MeshPhongMaterial`.
 *
 * @example
 * const plastic = material.phong({ color: "#2255cc", specular: "#ffffff", shininess: 80 });
 */
export function phongMaterial(options: AuraPhongMaterialOptions = {}): AuraMaterialSpec {
  return buildClassicMaterial("phong", "material.phong", options);
}

/**
 * `material.toon` options that select the textured form: the texture slots, `gradientMapFilter` and `shader`. The
 * banded form never read any of them. Scalar options the banded form ignored (`opacity`, `side`, `fog`, `emissive`...)
 * do not switch forms on their own, so a scene written against the banded form draws exactly as before.
 */
const CLASSIC_TOON_KEYS: readonly string[] = [
  "style", "spacingPx", "toonCurve", "gradientMapMode", "gradientMap", "gradientMapFilter", "map", "alphaMap", "aoMap", "lightMap", "envMap", "specularMap", "displacementMap",
  "emissiveMap", "normalMap", "bumpMap", "shader"
];

/**
 * True when `material.toon` options ask for the textured form (a gradient map, a colour map, another slot or a hook).
 *
 * @example
 * usesClassicToonOptions({ color: "#ffffff", steps: 3 }); // false: the banded program is used unchanged
 */
export function usesClassicToonOptions(options: object): boolean {
  return CLASSIC_TOON_KEYS.some((key) => (options as Record<string, unknown>)[key] !== undefined);
}

/**
 * The textured form of `material.toon`: three's `MeshToonMaterial` with `gradientMap`.
 *
 * @example
 * const hero = classicToonMaterial({ color: "#ffb347", gradientMap: threeToneHandle });
 */
export function classicToonMaterial(options: AuraClassicToonOptions = {}): AuraMaterialSpec {
  return buildClassicMaterial("toon", "material.toon", options);
}


/** View-dependent unlit surfaces use the same deformed position and perturbed normal as the lit models. */
export function classicViewMaterial(model: "matcap" | "normal" | "distance", options: AllOptions): AuraMaterialSpec {
  return buildClassicMaterial(model, `material.${model}`, { ...options, fog: false });
}


export function bandedClassicMaterial(options: AuraClassicToonOptions, bindings: Pick<AuraCustomMaterialSpec, "uniforms" | "defines">): AuraMaterialSpec {
  return buildClassicMaterial("toon", "material.toon", options, bindings);
}
