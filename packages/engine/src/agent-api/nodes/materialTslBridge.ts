// WP-3b lean pure public `material` entry & TSL/ShaderGraph/classic bridge.
//
// Zero runtime imports from `@aura3d/rendering`, `@aura3d/assets`, `compiler/`,
// `tsl/`, `shaderGraph.ts`, `wood.ts`, `texture.ts`, `material.classic.ts`,
// `material.visual.ts`, `materialTools.ts`, `PhysicalMaterialSpec.ts`, or
// `materialRenderState.ts`. Full-engine & Vitest consumers install the full
// `MaterialFullExtensions` automatically via `public/fullSurface.ts` and
// `nodes/material.ts`.

import type { AuraColor, AuraCustomMaterialSpec, AuraMaterialSpec, AuraProceduralTextureKind, AuraProceduralTextureSpec } from "./types.js";
import type { material as FullMaterialNamespace } from "./material.js";
import {
  assertPureAuraColorOption,
  assertPureCustomMaterialSpec,
  isAuraTextureRefPure,
  parsePureAuraColorLinear
} from "../sceneMathCore.js";
import { noteMaterialGuesses, noteUnrenderedOptions, normalizeThreeMaterialAliases } from "./optionDiagnostics.js";
import { markStudioMaterial } from "./studioMaterial.js";
import { lazyNamespace } from "../lazyNamespace.js";

export type MaterialFullExtensions = {
  readonly [K in keyof typeof FullMaterialNamespace]: (typeof FullMaterialNamespace)[K];
};

const MATERIAL_EXTENSIONS_KEY = Symbol.for("aura3d.material.extensions");

export function installMaterialExtensions(extensions: MaterialFullExtensions): void {
  (globalThis as Record<symbol, MaterialFullExtensions | undefined>)[MATERIAL_EXTENSIONS_KEY] = extensions;
}

function getExtensions(): MaterialFullExtensions | undefined {
  return (globalThis as Record<symbol, MaterialFullExtensions | undefined>)[MATERIAL_EXTENSIONS_KEY];
}

function requireExt<K extends keyof MaterialFullExtensions>(key: K): MaterialFullExtensions[K] {
  const ext = getExtensions();
  if (!ext) {
    throw new Error(
      `material.${String(key)} requires the full @aura3d/engine material surface.`
    );
  }
  return ext[key];
}

const MATERIAL_COLOR_KEYS = ["color", "emissive", "sheenColor", "specularColor", "attenuationColor"] as const;
const AURA_PRESET_DEFAULTS: unique symbol = Symbol.for("aura3d.presetDefaults");

function resolveSpecDefaults(defaults: AuraMaterialSpec, options: AuraMaterialSpec): AuraMaterialSpec {
  for (const key of MATERIAL_COLOR_KEYS) {
    assertPureAuraColorOption((options as Record<string, unknown>)[key], `material preset ({ ${key} })`);
  }
  const defaultedKeys = new Set<string>();
  for (const key of Object.keys(defaults)) {
    if (!Object.prototype.hasOwnProperty.call(options, key)) defaultedKeys.add(key);
  }
  const spec = { ...defaults, ...options } as AuraMaterialSpec & { [AURA_PRESET_DEFAULTS]?: ReadonlySet<string> };
  spec[AURA_PRESET_DEFAULTS] = defaultedKeys;
  return spec;
}

function presetFrom(defaults: AuraMaterialSpec, options: AuraMaterialSpec, base: (merged: AuraMaterialSpec) => AuraMaterialSpec): AuraMaterialSpec {
  const merged = resolveSpecDefaults(defaults, options);
  const spec = base(merged);
  (spec as { [AURA_PRESET_DEFAULTS]?: ReadonlySet<string> })[AURA_PRESET_DEFAULTS] =
    (merged as { [AURA_PRESET_DEFAULTS]?: ReadonlySet<string> })[AURA_PRESET_DEFAULTS];
  return spec;
}

function proceduralTexturePure(
  texture: AuraProceduralTextureKind,
  options: Partial<Omit<AuraProceduralTextureSpec, "kind" | "texture">> = {}
): AuraProceduralTextureSpec {
  return {
    kind: "aura-procedural-texture",
    texture,
    scale: options.scale ?? 1,
    strength: options.strength ?? 1,
    contrast: options.contrast,
    direction: options.direction,
    colorA: options.colorA,
    colorB: options.colorB
  };
}

const STANDARD_MAPS = ["displacementMap", "alphaMap", "lightMap"] as const;

function assertStandardSlotsMinimal(builder: string, spec: AuraMaterialSpec | undefined): void {
  if (!spec) return;
  if (spec.envMap?.texture !== undefined && !isAuraTextureRefPure(spec.envMap.texture)) throw new TypeError("envMap.texture requires a texture handle");
  if (spec.envMapIntensity !== undefined && (!Number.isFinite(spec.envMapIntensity) || spec.envMapIntensity < 0)) throw new RangeError("envMapIntensity must be finite and non-negative");
  if (spec.envMapRotation !== undefined && !Number.isFinite(spec.envMapRotation)) throw new RangeError("envMapRotation must be finite");
  for (const option of STANDARD_MAPS) {
    const value = spec[option] as unknown;
    if (value === undefined || isAuraTextureRefPure(value)) continue;
    throw new TypeError(`MATERIAL_SLOT_TEXTURE_INVALID: ${builder}({ ${option} }) takes a texture handle`);
  }
  for (const option of ["displacementScale", "displacementBias", "lightMapIntensity"] as const) {
    const value = spec[option] as unknown;
    if (value !== undefined && (typeof value !== "number" || !Number.isFinite(value))) {
      throw new RangeError(`MATERIAL_SLOT_VALUE_INVALID: ${builder}({ ${option} }) must be a finite number`);
    }
  }
}

const SIMPLE_BASIC_KEYS = new Set(["color", "opacity", "transparent", "side", "shadowSide", "fog", "flatShading", "wireframe", "depthWrite", "depthTest", "toneMapped", "dithering"]);

const BASIC_VERTEX_GLSL = "out vec3 vClWorld;\nvoid main() {\n  vec4 worldPosition = modelMatrix * instanceMatrix * vec4(position, 1.0);\n  vClWorld = worldPosition.xyz;\n  gl_Position = projectionMatrix * viewMatrix * worldPosition;\n}";
const BASIC_DEPTH_GLSL = "in vec3 vClWorld;\nout vec4 outColor;\nvoid main() {\n  outColor = vec4(vec3(gl_FragCoord.z), 1.0);\n}";
const BASIC_VERTEX_WGSL = "/* @aura3d-bindings */\noverride a3dZeroToOneProjection: bool = false;\nstruct ClVertexOutput {\n  @builtin(position) position: vec4<f32>,\n  @location(0) vClWorld: vec3<f32>,\n};\n@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(8) m0: vec4<f32>, @location(9) m1: vec4<f32>, @location(10) m2: vec4<f32>, @location(11) m3: vec4<f32>) -> ClVertexOutput {\n  var out: ClVertexOutput;\n  let worldPosition = aura.u_modelMatrix * mat4x4<f32>(m0, m1, m2, m3) * vec4<f32>(a_position, 1.0);\n  out.vClWorld = worldPosition.xyz;\n  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * worldPosition;\n  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);\n  return out;\n}";
const BASIC_DEPTH_WGSL = "/* @aura3d-bindings */\n@fragment fn fs_main(@builtin(front_facing) f: bool, @builtin(position) p: vec4<f32>, @location(0) vClWorld: vec3<f32>) -> @location(0) vec4<f32> {\n  return vec4<f32>(p.z, p.z, p.z, 1.0);\n}";

function simpleBasicFallback(options: Record<string, unknown> = {}): AuraMaterialSpec {
  if (options === null || typeof options !== "object" || Array.isArray(options)) throw new TypeError("material.basic: options must be an object");
  for (const key of Object.keys(options)) {
    if (!SIMPLE_BASIC_KEYS.has(key) && options[key] !== undefined) return requireExt("basic")(options as never);
  }
  if (options.flatShading === true) return requireExt("basic")(options as never);
  const opacity = options.opacity === undefined ? 1 : Number(options.opacity);
  if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1) throw new RangeError("material.basic: opacity must be in [0, 1]");
  const [r, g, b] = parsePureAuraColorLinear((options.color ?? "#ffffff") as string | number);
  const blended = options.transparent === true || opacity < 1;
  const fog = options.fog !== false;
  const glsl = {
    vertex: BASIC_VERTEX_GLSL,
    fragment: `in vec3 vClWorld;\nout vec4 outColor;\nvoid main() {\n  outColor = vec4(u_clColor, ${blended ? "u_clOpacity" : "1.0"});\n}`
  };
  const wgsl = {
    vertex: BASIC_VERTEX_WGSL,
    fragment: `/* @aura3d-bindings */\n@fragment fn fs_main(@builtin(front_facing) f: bool, @builtin(position) p: vec4<f32>, @location(0) vClWorld: vec3<f32>) -> @location(0) vec4<f32> {\n  return vec4<f32>(aura.u_clColor, ${blended ? "aura.u_clOpacity" : "1.0"});\n}`
  };
  const custom: AuraCustomMaterialSpec = {
    glsl,
    wgsl,
    depthStages: {
      glsl: { vertex: BASIC_VERTEX_GLSL, fragment: BASIC_DEPTH_GLSL },
      wgsl: { vertex: BASIC_VERTEX_WGSL, fragment: BASIC_DEPTH_WGSL }
    },
    uniforms: { clColor: { type: "vec3", value: [r, g, b] }, clOpacity: { type: "f32", value: opacity } },
    uniformAliases: { color: "clColor", opacity: "clOpacity" },
    ...(blended ? { transparent: true } : {}),
    ...(options.side !== undefined ? { side: options.side as "front" | "back" | "double" } : {}),
    ...(options.shadowSide !== undefined ? { shadowSide: options.shadowSide as "front" | "back" | "double" } : {}),
    ...(options.wireframe !== undefined ? { wireframe: options.wireframe as boolean } : {}),
    ...(options.depthWrite !== undefined ? { depthWrite: options.depthWrite as boolean } : {}),
    ...(options.depthTest !== undefined ? { depthTest: options.depthTest as boolean } : {}),
    ...(options.toneMapped !== undefined ? { toneMapped: options.toneMapped as boolean } : {}),
    ...(options.dithering !== undefined ? { dithering: options.dithering as boolean } : {}),
    ...(fog ? { fog: true } : {}),
    castShadow: true
  };
  assertPureCustomMaterialSpec(custom, "material.basic");
  return { kind: "custom", custom };
}

export const material: typeof FullMaterialNamespace = /* @__PURE__ */ lazyNamespace(() => ({
  copy: (source: AuraMaterialSpec) => requireExt("copy")(source),
  with: (source: AuraMaterialSpec, options: Partial<AuraMaterialSpec>) => requireExt("with")(source, options),
  get pbrHooks() { return requireExt("pbrHooks"); },
  get clippedCustom() { return requireExt("clippedCustom"); },
  raw: (options: Parameters<typeof FullMaterialNamespace["raw"]>[0]) => requireExt("raw")(options),
  get woodNode() { return requireExt("woodNode"); },
  wood: (options?: Parameters<typeof FullMaterialNamespace["wood"]>[0]) => requireExt("wood")(options),
  custom: (spec: AuraCustomMaterialSpec): AuraMaterialSpec => {
    const ext = getExtensions();
    if (ext) return ext.custom(spec);
    assertPureCustomMaterialSpec(spec);
    return { kind: "custom", custom: spec };
  },
  toon: (options?: Parameters<typeof FullMaterialNamespace["toon"]>[0]) => requireExt("toon")(options),
  strata: (options?: Parameters<typeof FullMaterialNamespace["strata"]>[0]) => requireExt("strata")(options),
  caustics: (options?: Parameters<typeof FullMaterialNamespace["caustics"]>[0]) => requireExt("caustics")(options),
  lightBeam: (options?: Parameters<typeof FullMaterialNamespace["lightBeam"]>[0]) => requireExt("lightBeam")(options),
  matcap: (options: Parameters<typeof FullMaterialNamespace["matcap"]>[0]) => requireExt("matcap")(options),
  get matcapNode() { return requireExt("matcapNode"); },
  get normalNode() { return requireExt("normalNode"); },
  depth: (options?: Parameters<typeof FullMaterialNamespace["depth"]>[0]) => requireExt("depth")(options),
  normal: (options?: Parameters<typeof FullMaterialNamespace["normal"]>[0]) => requireExt("normal")(options),
  distance: (options?: Parameters<typeof FullMaterialNamespace["distance"]>[0]) => requireExt("distance")(options),
  shadow: (options?: Parameters<typeof FullMaterialNamespace["shadow"]>[0]) => requireExt("shadow")(options),
  get velocity() { return requireExt("velocity"); },
  get graphRegistry() { return requireExt("graphRegistry"); },
  get nodeInstance() { return requireExt("nodeInstance"); },
  get importNodeObjects() { return requireExt("importNodeObjects"); },
  node: (options: Parameters<typeof FullMaterialNamespace["node"]>[0], renderer?: Parameters<typeof FullMaterialNamespace["node"]>[1]) =>
    requireExt("node")(options, renderer),
  pbr: (rawOptions: AuraMaterialSpec = {}): AuraMaterialSpec => {
    const ext = getExtensions();
    if (ext) return ext.pbr(rawOptions);
    const { options, notes } = normalizeThreeMaterialAliases("material.pbr", rawOptions);
    for (const key of MATERIAL_COLOR_KEYS) assertPureAuraColorOption((options as Record<string, unknown>)[key], `material.pbr({ ${key} })`);
    assertStandardSlotsMinimal("material.pbr", options);
    return noteMaterialGuesses(
      noteUnrenderedOptions(
        "material.pbr",
        options,
        resolveSpecDefaults({ color: "#d7dee8", roughness: 0.55, metallic: options.metallic ?? options.metalness ?? 0, metalness: options.metalness ?? options.metallic ?? 0 }, options)
      ),
      notes
    );
  },
  standard: (options: AuraMaterialSpec = {}): AuraMaterialSpec => material.pbr(options),
  physical: (options?: AuraMaterialSpec) => requireExt("physical")(options),
  emissive: (options: AuraMaterialSpec = {}): AuraMaterialSpec =>
    resolveSpecDefaults({ color: options.color ?? "#111827", emissive: options.emissive ?? options.color ?? "#38d6ff", roughness: options.roughness ?? 0.35, metallic: options.metallic ?? options.metalness ?? 0, metalness: options.metalness ?? options.metallic ?? 0, practical: options.practical ?? true }, options),
  metal: (rawOptions: AuraMaterialSpec = {}): AuraMaterialSpec => {
    const { options, notes } = normalizeThreeMaterialAliases("material.metal", rawOptions);
    return noteMaterialGuesses(
      noteUnrenderedOptions("material.metal", options, resolveSpecDefaults({ color: options.color ?? "#dce6ee", roughness: options.roughness ?? 0.12, metallic: options.metallic ?? options.metalness ?? 1, metalness: options.metalness ?? options.metallic ?? 1, clearcoat: options.clearcoat ?? 0.12, clearcoatRoughness: options.clearcoatRoughness ?? 0.16, envMapIntensity: options.envMapIntensity ?? 1.45 }, options)),
      notes
    );
  },
  rubber: (options: AuraMaterialSpec = {}): AuraMaterialSpec =>
    resolveSpecDefaults({ color: options.color ?? "#111317", roughness: options.roughness ?? 0.86, metallic: options.metallic ?? options.metalness ?? 0, metalness: options.metalness ?? options.metallic ?? 0 }, options),
  glass: (options: AuraMaterialSpec = {}): AuraMaterialSpec =>
    resolveSpecDefaults({ color: options.color ?? "#d8f2ff", roughness: options.roughness ?? 0.04, metallic: options.metallic ?? options.metalness ?? 0, metalness: options.metalness ?? options.metallic ?? 0, opacity: options.opacity ?? 0.24, transmission: options.transmission ?? 1, clearcoat: options.clearcoat ?? 1, clearcoatRoughness: options.clearcoatRoughness ?? 0.04, thickness: options.thickness ?? 0.74, ior: options.ior ?? 1.48, attenuationColor: options.attenuationColor ?? options.color ?? "#d8f2ff", attenuationDistance: options.attenuationDistance ?? 0.85, envMapIntensity: options.envMapIntensity ?? 1.85 }, options),
  clearcoat: (options: AuraMaterialSpec = {}): AuraMaterialSpec =>
    resolveSpecDefaults({ color: options.color ?? "#e8edf5", roughness: options.roughness ?? 0.16, metallic: options.metallic ?? options.metalness ?? 0, metalness: options.metalness ?? options.metallic ?? 0, clearcoat: options.clearcoat ?? 1, clearcoatRoughness: options.clearcoatRoughness ?? 0.04, envMapIntensity: options.envMapIntensity ?? 1.35 }, options),
  neon: (options: AuraMaterialSpec = {}): AuraMaterialSpec =>
    resolveSpecDefaults({ color: options.color ?? "#0a1020", emissive: options.emissive ?? options.color ?? "#38d6ff", emissiveIntensity: options.emissiveIntensity ?? 2.8, roughness: options.roughness ?? 0.18, metallic: options.metallic ?? options.metalness ?? 0.04, metalness: options.metalness ?? options.metallic ?? 0.04, practical: options.practical ?? true }, options),
  reflectiveFloor: (options?: AuraMaterialSpec) => requireExt("reflectiveFloor")(options),
  solarSun: (options?: AuraMaterialSpec) => requireExt("solarSun")(options),
  solarCorona: (options?: AuraMaterialSpec) => requireExt("solarCorona")(options),
  fabric: (options: AuraMaterialSpec = {}): AuraMaterialSpec =>
    resolveSpecDefaults({ color: options.color ?? "#d8dde6", roughness: options.roughness ?? 0.92, metallic: options.metallic ?? options.metalness ?? 0, metalness: options.metalness ?? options.metallic ?? 0, envMapIntensity: options.envMapIntensity ?? 0.42, normal: options.normal ?? proceduralTexturePure("fabric-normal", { scale: 18, strength: 0.42, contrast: 0.62 }), sheen: options.sheen ?? 0.45, sheenRoughness: options.sheenRoughness ?? 0.78 }, options),
  skin: (options?: Parameters<typeof FullMaterialNamespace["skin"]>[0]) => requireExt("skin")(options),
  hairCards: (options?: Parameters<typeof FullMaterialNamespace["hairCards"]>[0]) => requireExt("hairCards")(options),
  textile: (options?: Parameters<typeof FullMaterialNamespace["textile"]>[0]) => requireExt("textile")(options),
  eye: (options?: Parameters<typeof FullMaterialNamespace["eye"]>[0]) => requireExt("eye")(options),
  chrome: (options: AuraMaterialSpec = {}): AuraMaterialSpec =>
    presetFrom({ name: options.name ?? "chrome", color: options.color ?? "#f8fbff", roughness: options.roughness ?? 0.018, metallic: options.metallic ?? options.metalness ?? 1, metalness: options.metalness ?? options.metallic ?? 1, clearcoat: options.clearcoat ?? 0.22, clearcoatRoughness: options.clearcoatRoughness ?? 0.018, envMapIntensity: options.envMapIntensity ?? 2 }, options, material.metal),
  brushedMetal: (options?: AuraMaterialSpec) => requireExt("brushedMetal")(options),
  frostedGlass: (options?: AuraMaterialSpec) => requireExt("frostedGlass")(options),
  clearGlass: (options?: AuraMaterialSpec) => requireExt("clearGlass")(options),
  studioMetal: (options: AuraMaterialSpec = {}): AuraMaterialSpec =>
    markStudioMaterial(presetFrom({ name: options.name ?? "studio metal", color: options.color ?? "#d9dee5", roughness: options.roughness ?? 0.16, metallic: options.metallic ?? options.metalness ?? 1, metalness: options.metalness ?? options.metallic ?? 1, clearcoat: options.clearcoat ?? 0, envMapIntensity: options.envMapIntensity ?? 1 }, options, material.metal)),
  studioGlass: (options: AuraMaterialSpec & { readonly tint?: AuraColor } = {}): AuraMaterialSpec => {
    const { tint, ...rest } = options;
    return markStudioMaterial(presetFrom({ name: rest.name ?? "studio glass", color: rest.color ?? tint ?? "#eaf6ff", roughness: rest.roughness ?? 0.01, opacity: rest.opacity ?? 1, transmission: rest.transmission ?? 1, thickness: rest.thickness ?? 0.8, ior: rest.ior ?? 1.5, clearcoat: rest.clearcoat ?? 0, attenuationColor: rest.attenuationColor ?? tint ?? "#a8d8ec", attenuationDistance: rest.attenuationDistance ?? 1.4, envMapIntensity: rest.envMapIntensity ?? 1.25 }, rest, material.glass));
  },
  blackRubber: (options?: AuraMaterialSpec) => requireExt("blackRubber")(options),
  matteClay: (options?: AuraMaterialSpec) => requireExt("matteClay")(options),
  ceramic: (options?: AuraMaterialSpec) => requireExt("ceramic")(options),
  glowingEmissive: (options?: AuraMaterialSpec) => requireExt("glowingEmissive")(options),
  clearcoatPaint: (options?: AuraMaterialSpec) => requireExt("clearcoatPaint")(options),
  sneakerMesh: (options?: AuraMaterialSpec) => requireExt("sneakerMesh")(options),
  sneakerRubber: (options?: AuraMaterialSpec) => requireExt("sneakerRubber")(options),
  felt: (options?: AuraMaterialSpec) => requireExt("felt")(options),
  lacquer: (options?: AuraMaterialSpec) => requireExt("lacquer")(options),
  carPaint: (options?: Parameters<typeof FullMaterialNamespace["carPaint"]>[0]) => requireExt("carPaint")(options),
  planet: (preset?: Parameters<typeof FullMaterialNamespace["planet"]>[0], options?: AuraMaterialSpec) => requireExt("planet")(preset, options),
  atmosphere: (options?: AuraMaterialSpec) => requireExt("atmosphere")(options),
  proceduralTexture: proceduralTexturePure,
  get proceduralTextures() { return requireExt("proceduralTextures"); },
  parameters: (name: string, spec: AuraMaterialSpec) => requireExt("parameters")(name, spec),
  fromParameters: (parameters: Parameters<typeof FullMaterialNamespace["fromParameters"]>[0]) => requireExt("fromParameters")(parameters),
  labParameters: () => requireExt("labParameters")(),
  presets: () => requireExt("presets")(),
  inspector: (name: string, spec: AuraMaterialSpec) => requireExt("inspector")(name, spec),
  visualQA: (nodes: Parameters<typeof FullMaterialNamespace["visualQA"]>[0]) => requireExt("visualQA")(nodes),
  capabilityDiagnostics: (input?: Parameters<typeof FullMaterialNamespace["capabilityDiagnostics"]>[0]) => requireExt("capabilityDiagnostics")(input),
  basic: (options: Parameters<typeof FullMaterialNamespace["basic"]>[0] = {}): AuraMaterialSpec => {
    const ext = getExtensions();
    if (ext) return ext.basic(options);
    return simpleBasicFallback(options as Record<string, unknown>);
  },
  lambert: (options?: Parameters<typeof FullMaterialNamespace["lambert"]>[0]) => requireExt("lambert")(options),
  phong: (options?: Parameters<typeof FullMaterialNamespace["phong"]>[0]) => requireExt("phong")(options)
} as unknown as typeof FullMaterialNamespace));
