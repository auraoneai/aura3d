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

export function installMaterialExtensions(extensions: Partial<MaterialFullExtensions>): void {
  const prev = (globalThis as Record<symbol, MaterialFullExtensions | undefined>)[MATERIAL_EXTENSIONS_KEY];
  (globalThis as Record<symbol, MaterialFullExtensions | undefined>)[MATERIAL_EXTENSIONS_KEY] = {
    ...(prev ?? {}),
    ...extensions
  } as MaterialFullExtensions;
}

function getExtensions(): MaterialFullExtensions | undefined {
  return (globalThis as Record<symbol, MaterialFullExtensions | undefined>)[MATERIAL_EXTENSIONS_KEY];
}

function requireExt<K extends keyof MaterialFullExtensions>(key: K): MaterialFullExtensions[K] {
  const ext = getExtensions();
  const fn = ext?.[key];
  if (!fn) {
    throw new Error(
      `material.${String(key)} requires the full @aura3d/engine material surface.`
    );
  }
  return fn;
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

const met = (o: AuraMaterialSpec, d: number) => ({ metallic: o.metallic ?? o.metalness ?? d, metalness: o.metalness ?? o.metallic ?? d });

export function custom(spec: AuraCustomMaterialSpec): AuraMaterialSpec {
  const ext = getExtensions();
  if (ext?.custom) return ext.custom(spec);
  assertPureCustomMaterialSpec(spec);
  return { kind: "custom", custom: spec };
}

export function pbr(rawOptions: AuraMaterialSpec = {}): AuraMaterialSpec {
  const ext = getExtensions();
  if (ext?.pbr) return ext.pbr(rawOptions);
  const { options, notes } = normalizeThreeMaterialAliases("material.pbr", rawOptions);
  for (const key of MATERIAL_COLOR_KEYS) assertPureAuraColorOption((options as Record<string, unknown>)[key], `material.pbr({ ${key} })`);
  assertStandardSlotsMinimal("material.pbr", options);
  return noteMaterialGuesses(
    noteUnrenderedOptions(
      "material.pbr",
      options,
      resolveSpecDefaults({ color: "#d7dee8", roughness: 0.55, ...met(options, 0) }, options)
    ),
    notes
  );
}

export function standard(options: AuraMaterialSpec = {}): AuraMaterialSpec {
  return pbr(options);
}

export function emissive(options: AuraMaterialSpec = {}): AuraMaterialSpec {
  return resolveSpecDefaults({ color: options.color ?? "#111827", emissive: options.emissive ?? options.color ?? "#38d6ff", roughness: options.roughness ?? 0.35, ...met(options, 0), practical: options.practical ?? true }, options);
}

export function metal(rawOptions: AuraMaterialSpec = {}): AuraMaterialSpec {
  const { options, notes } = normalizeThreeMaterialAliases("material.metal", rawOptions);
  return noteMaterialGuesses(
    noteUnrenderedOptions("material.metal", options, resolveSpecDefaults({ color: options.color ?? "#dce6ee", roughness: options.roughness ?? 0.12, ...met(options, 1), clearcoat: options.clearcoat ?? 0.12, clearcoatRoughness: options.clearcoatRoughness ?? 0.16, envMapIntensity: options.envMapIntensity ?? 1.45 }, options)),
    notes
  );
}

export function rubber(options: AuraMaterialSpec = {}): AuraMaterialSpec {
  return resolveSpecDefaults({ color: options.color ?? "#111317", roughness: options.roughness ?? 0.86, ...met(options, 0) }, options);
}

export function glass(options: AuraMaterialSpec = {}): AuraMaterialSpec {
  return resolveSpecDefaults({ color: options.color ?? "#d8f2ff", roughness: options.roughness ?? 0.04, ...met(options, 0), opacity: options.opacity ?? 0.24, transmission: options.transmission ?? 1, clearcoat: options.clearcoat ?? 1, clearcoatRoughness: options.clearcoatRoughness ?? 0.04, thickness: options.thickness ?? 0.74, ior: options.ior ?? 1.48, attenuationColor: options.attenuationColor ?? options.color ?? "#d8f2ff", attenuationDistance: options.attenuationDistance ?? 0.85, envMapIntensity: options.envMapIntensity ?? 1.85 }, options);
}

export function clearcoat(options: AuraMaterialSpec = {}): AuraMaterialSpec {
  return resolveSpecDefaults({ color: options.color ?? "#e8edf5", roughness: options.roughness ?? 0.16, ...met(options, 0), clearcoat: options.clearcoat ?? 1, clearcoatRoughness: options.clearcoatRoughness ?? 0.04, envMapIntensity: options.envMapIntensity ?? 1.35 }, options);
}

export function neon(options: AuraMaterialSpec = {}): AuraMaterialSpec {
  return resolveSpecDefaults({ color: options.color ?? "#0a1020", emissive: options.emissive ?? options.color ?? "#38d6ff", emissiveIntensity: options.emissiveIntensity ?? 2.8, roughness: options.roughness ?? 0.18, ...met(options, 0.04), practical: options.practical ?? true }, options);
}

export function fabric(options: AuraMaterialSpec = {}): AuraMaterialSpec {
  return resolveSpecDefaults({ color: options.color ?? "#d8dde6", roughness: options.roughness ?? 0.92, ...met(options, 0), envMapIntensity: options.envMapIntensity ?? 0.42, normal: options.normal ?? proceduralTexturePure("fabric-normal", { scale: 18, strength: 0.42, contrast: 0.62 }), sheen: options.sheen ?? 0.45, sheenRoughness: options.sheenRoughness ?? 0.78 }, options);
}

export function chrome(options: AuraMaterialSpec = {}): AuraMaterialSpec {
  return presetFrom({ name: options.name ?? "chrome", color: options.color ?? "#f8fbff", roughness: options.roughness ?? 0.018, ...met(options, 1), clearcoat: options.clearcoat ?? 0.22, clearcoatRoughness: options.clearcoatRoughness ?? 0.018, envMapIntensity: options.envMapIntensity ?? 2 }, options, metal);
}

export function studioMetal(options: AuraMaterialSpec = {}): AuraMaterialSpec {
  return markStudioMaterial(presetFrom({ name: options.name ?? "studio metal", color: options.color ?? "#d9dee5", roughness: options.roughness ?? 0.16, ...met(options, 1), clearcoat: options.clearcoat ?? 0, envMapIntensity: options.envMapIntensity ?? 1 }, options, metal));
}

export function studioGlass(options: AuraMaterialSpec & { readonly tint?: AuraColor } = {}): AuraMaterialSpec {
  const { tint, ...rest } = options;
  return markStudioMaterial(presetFrom({ name: rest.name ?? "studio glass", color: rest.color ?? tint ?? "#eaf6ff", roughness: rest.roughness ?? 0.01, opacity: rest.opacity ?? 1, transmission: rest.transmission ?? 1, thickness: rest.thickness ?? 0.8, ior: rest.ior ?? 1.5, clearcoat: rest.clearcoat ?? 0, attenuationColor: rest.attenuationColor ?? tint ?? "#a8d8ec", attenuationDistance: rest.attenuationDistance ?? 1.4, envMapIntensity: rest.envMapIntensity ?? 1.25 }, rest, glass));
}

export const proceduralTexture = proceduralTexturePure;

export function basic(options: Parameters<typeof FullMaterialNamespace["basic"]>[0] = {}): AuraMaterialSpec {
  const ext = getExtensions();
  if (ext?.basic) return ext.basic(options);
  return simpleBasicFallback(options as Record<string, unknown>);
}

export const material: typeof FullMaterialNamespace = /* @__PURE__ */ lazyNamespace(() => {
  const ns: Record<string, unknown> = {
    custom,
    pbr,
    standard,
    emissive,
    metal,
    rubber,
    glass,
    clearcoat,
    neon,
    fabric,
    chrome,
    studioMetal,
    studioGlass,
    proceduralTexture,
    basic
  };
  return new Proxy(ns, {
    get(target, prop, receiver) {
      if (Reflect.has(target, prop)) return Reflect.get(target, prop, receiver);
      if (typeof prop !== "string" || prop === "then" || prop === "toJSON") return undefined;
      const ext = getExtensions();
      if (ext && Reflect.has(ext, prop)) return Reflect.get(ext, prop);
      return (...a: unknown[]) => (requireExt(prop as keyof MaterialFullExtensions) as (...x: unknown[]) => unknown)(...a);
    },
    has(target, prop) {
      const ext = getExtensions();
      return Reflect.has(target, prop) || (ext ? Reflect.has(ext, prop) : false);
    },
    ownKeys(target) {
      const ext = getExtensions();
      return ext ? [...new Set([...Reflect.ownKeys(target), ...Reflect.ownKeys(ext)])] : Reflect.ownKeys(target);
    },
    getOwnPropertyDescriptor(target, prop) {
      const own = Reflect.getOwnPropertyDescriptor(target, prop);
      if (own) return own;
      const ext = getExtensions();
      const desc = ext ? Reflect.getOwnPropertyDescriptor(ext, prop) : undefined;
      return desc ? { ...desc, configurable: true } : undefined;
    }
  }) as unknown as typeof FullMaterialNamespace;
});
