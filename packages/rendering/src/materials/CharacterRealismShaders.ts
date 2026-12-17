/**
 * Aura3D 6.4.0 — Character Realism Quartet (WP-05):
 * 1. Multi-layer instanced GPU Shell Fur (`furShells`)
 * 2. Dual-lobe Kajiya-Kay / Scheuermann Anisotropic Hair (`hairKajiyaKay`)
 * 3. Zero-Texture Procedural Parallax Eyeball (`realisticEye`)
 * 4. Filament-Grade Single-Pass Subsurface Scattering (`subsurface`)
 * 5. Jimenez 2-Pass Separable Screen-Space Subsurface Scattering (`separableSSS`)
 * 6. Estevez-Kulla Charlie Microfiber Velvet Sheen + Neubelt Visibility (`velvet`)
 *
 * Dual WebGL2 (GLSL ES 3.00) + WebGPU (WGSL) shader specs and pure CPU reference
 * math with zero top-level side effects and 0 B minimal WebGL2 startup impact.
 *
 * MIT / Open-Algorithm Attribution:
 * - Multi-layer instanced shell fur extrusion & quadratic tapered strand cutout:
 *   Lengyel (2001) real-time fur shells; procedural dual-backend Aura3D 6.4.0 shader.
 * - Kajiya-Kay / Scheuermann dual shifted specular tangent hair shading:
 *   Kajiya & Kay (SIGGRAPH 1989) & Scheuermann (GDC/SIGGRAPH 2004, public algorithm).
 * - Zero-texture procedural Voronoi iris, concave cornea refraction & tear meniscus:
 *   procedural dual-backend Aura3D 6.4.0 shader (MIT License).
 * - Single-pass wrapped diffuse + backlighting subsurface transmittance:
 *   Barre-Brisebois & Bouchard (GDC 2011) / Google Filament PBR (Apache-2.0).
 * - 2-pass depth-aware separable screen-space SSS diffusion kernel:
 *   Jimenez et al. (CGF 2015, "Separable Subsurface Scattering", MIT / public algorithm).
 * - Charlie microfiber velvet sheen NDF & Neubelt visibility term:
 *   Estevez & Kulla (SIGGRAPH 2017) & Neubelt & Pettineo (SIGGRAPH 2013), glTF KHR_materials_sheen.
 */

export type CharacterRealismShaderId =
  | "fur-shells"
  | "hair-kajiya-kay"
  | "hair-kajiya-kay-fringe"
  | "realistic-eye"
  | "subsurface"
  | "velvet";

export type CharacterUniformType = "f32" | "i32" | "u32" | "bool" | "vec2" | "vec3" | "vec4" | "texture2d";

export interface CharacterUniformSpec {
  readonly type: CharacterUniformType;
  readonly value?: number | boolean | readonly number[];
}

export interface CharacterRealismShaderSpec {
  readonly id: CharacterRealismShaderId;
  /** Aura3D `material.custom` compatible stages (engine prepends `#version 300 es` + prelude). */
  readonly glsl: {
    readonly vertex: string;
    readonly fragment: string;
  };
  /** Standalone GLSL ES 3.00 stages (`#version 300 es`) directly valid in WebGL2 and `glslangValidator`. */
  readonly standaloneGlsl: {
    readonly vertex: string;
    readonly fragment: string;
  };
  /** Native WebGPU WGSL stages matching Aura3D's `/* @aura3d-bindings *\/` portable material ABI. */
  readonly wgsl: {
    readonly vertex: string;
    readonly fragment: string;
  };
  readonly uniforms: Readonly<Record<string, CharacterUniformSpec>>;
  readonly transparent?: boolean;
  readonly depthWrite?: boolean;
  readonly doubleSided?: boolean;
  readonly alphaToCoverage?: boolean;
  readonly metadata: Readonly<Record<string, unknown>>;
}

export type CharacterColorInput = string | readonly [number, number, number];

/* -------------------------------------------------------------------------- */
/* Option Interfaces                                                          */
/* -------------------------------------------------------------------------- */

export interface FurShellsOptions {
  /** Number of instanced extruded shell layers in [4, 32] (default 16). */
  readonly layers?: number;
  /** Total fur strand length in metres in (0, 0.5] (default 0.045). */
  readonly length?: number;
  /** Strand grid cell density across UV space in [4, 512] (default 64). */
  readonly density?: number;
  /** Quadratic cylinder taper exponent in [0, 4] (default 1.6). */
  readonly taper?: number;
  /** Gravity droop intensity along strand length in [0, 1] (default 0.35). */
  readonly droop?: number;
  /** Fur root / undercoat colour as hex string or linear RGB tuple (default `"#3a2518"`). */
  readonly rootColor?: CharacterColorInput;
  /** Fur tip / guard-hair colour as hex string or linear RGB tuple (default `"#a67a53"`). */
  readonly tipColor?: CharacterColorInput;
  /** Enable tangent-plane comb flow map (`u_combFlow`) sampling (default false). */
  readonly hasCombFlow?: boolean;
  /** Comb flow tangent bend strength in [0, 2] when `hasCombFlow` is true (default 0.65). */
  readonly combStrength?: number;
  /** Animated wind sway strength in [0, 2] (default 0.16). */
  readonly windStrength?: number;
  /** Wind direction vector (default `[1, 0, 0.35]`). */
  readonly windDirection?: readonly [number, number, number];
  /** Gravity direction vector (default `[0, -1, 0]`). */
  readonly gravity?: readonly [number, number, number];
  /** Optional explicit layer index override (`>= 0`) for non-instanced single-shell draws (default `-1` = use `gl_InstanceID` / `instance_index`). */
  readonly shellLayerOverride?: number;
}

export interface NormalizedFurShellsOptions {
  readonly layers: number;
  readonly length: number;
  readonly density: number;
  readonly taper: number;
  readonly droop: number;
  readonly rootColor: readonly [number, number, number];
  readonly tipColor: readonly [number, number, number];
  readonly hasCombFlow: boolean;
  readonly combStrength: number;
  readonly windStrength: number;
  readonly windDirection: readonly [number, number, number];
  readonly gravity: readonly [number, number, number];
  readonly shellLayerOverride: number;
}

export type HairFringeMode = "dual-pass" | "alpha-to-coverage";

export interface HairKajiyaKayOptions {
  /** Hair root colour as hex string or linear RGB tuple (default `"#1f140d"`). */
  readonly rootColor?: CharacterColorInput;
  /** Hair tip colour as hex string or linear RGB tuple (default `"#6b472b"`). */
  readonly tipColor?: CharacterColorInput;
  /** Primary (cuticle) tangent shift along normal in [-1, 1] (default -0.08). */
  readonly primaryShift?: number;
  /** Secondary (transmitted/pigmented) tangent shift along normal in [-1, 1] (default 0.14). */
  readonly secondaryShift?: number;
  /** Per-strand specular roughness in [0.02, 1.0] (default 0.28). */
  readonly strandRoughness?: number;
  /** Hair fringe alpha handling: `"dual-pass"` (opaque core + blended fringe) or `"alpha-to-coverage"` (default `"dual-pass"`). */
  readonly fringeMode?: HairFringeMode;
  /** Per-strand deterministic hash shift jitter amplitude in [0, 1] (default 0.24). */
  readonly strandJitter?: number;
  /** Optional secondary highlight tint override (defaults to lifted `tipColor`). */
  readonly secondaryTint?: CharacterColorInput;
}

export interface NormalizedHairKajiyaKayOptions {
  readonly rootColor: readonly [number, number, number];
  readonly tipColor: readonly [number, number, number];
  readonly secondaryTint: readonly [number, number, number];
  readonly primaryShift: number;
  readonly secondaryShift: number;
  readonly strandRoughness: number;
  readonly fringeMode: HairFringeMode;
  readonly strandJitter: number;
}

export interface RealisticEyeOptions {
  /** Iris stroma base colour as hex string or linear RGB tuple (default `"#2d6e7e"`). */
  readonly irisColor?: CharacterColorInput;
  /** Outer limbal ring colour as hex string or linear RGB tuple (default `"#0d1820"`). */
  readonly limbusColor?: CharacterColorInput;
  /** Sclera base colour as hex string or linear RGB tuple (default `"#ede6df"`). */
  readonly scleraColor?: CharacterColorInput;
  /** Dynamic pupil dilation in [0.08, 0.85] (default 0.32). */
  readonly pupilDilation?: number;
  /** Convex cornea refractive index in [1.0, 2.5] (default 1.376). */
  readonly corneaIor?: number;
  /** Anterior chamber / concave iris depth in millimetres in [0, 8] (default 2.4). */
  readonly irisDepthMm?: number;
  /** Wet lower-lid tear meniscus & corneal film intensity in [0, 1] (default 0.82). */
  readonly tearWetness?: number;
  /** Enable zero-texture cellular Voronoi iris + collarette synthesis (default true). */
  readonly proceduralIris?: boolean;
  /** Normalized iris radius in UV space in [0.08, 0.48] (default 0.26). */
  readonly irisRadiusUv?: number;
}

export interface NormalizedRealisticEyeOptions {
  readonly irisColor: readonly [number, number, number];
  readonly limbusColor: readonly [number, number, number];
  readonly scleraColor: readonly [number, number, number];
  readonly pupilDilation: number;
  readonly corneaIor: number;
  readonly corneaF0: number;
  readonly irisDepthMm: number;
  readonly tearWetness: number;
  readonly proceduralIris: boolean;
  readonly irisRadiusUv: number;
}

export type SubsurfacePreset = "skin" | "jade" | "wax" | "marble" | "foliage";

export interface SubsurfacePresetProfile {
  readonly preset: SubsurfacePreset;
  readonly color: readonly [number, number, number];
  readonly scatterColor: readonly [number, number, number];
  readonly thickness: number;
  readonly distortion: number;
  readonly power: number;
  readonly scale: number;
  readonly wrap: number;
  readonly roughness: number;
  readonly f0: number;
  readonly screenSpaceDiffusion: boolean;
}

export interface SubsurfaceOptions {
  /** Material preset (`"skin" | "jade" | "wax" | "marble" | "foliage"`, default `"skin"`). */
  readonly preset?: SubsurfacePreset;
  /** Surface albedo override as hex string or linear RGB tuple. */
  readonly color?: CharacterColorInput;
  /** Subsurface transmittance / scatter tint override as hex string or linear RGB tuple. */
  readonly scatterColor?: CharacterColorInput;
  /** Optical slab thickness in [0.01, 10] (preset default). */
  readonly thickness?: number;
  /** Backlighting normal distortion in [0, 2] (preset default). */
  readonly distortion?: number;
  /** Enable screen-space Jimenez SSS diffusion tag (default true for `"skin"`, false otherwise). */
  readonly screenSpaceDiffusion?: boolean;
  /** Backlighting view-dependent lobe exponent in [0.5, 16] (preset default). */
  readonly power?: number;
  /** Backlighting transmittance intensity scale in [0, 4] (preset default). */
  readonly scale?: number;
  /** Wrapped diffuse terminator factor in [0, 1] (preset default). */
  readonly wrap?: number;
  /** Specular GGX roughness in [0.04, 1] (preset default). */
  readonly roughness?: number;
}

export interface NormalizedSubsurfaceOptions {
  readonly preset: SubsurfacePreset;
  readonly color: readonly [number, number, number];
  readonly scatterColor: readonly [number, number, number];
  readonly thickness: number;
  readonly distortion: number;
  readonly screenSpaceDiffusion: boolean;
  readonly power: number;
  readonly scale: number;
  readonly wrap: number;
  readonly roughness: number;
  readonly f0: number;
}

export interface SeparableSSSOptions {
  /** World-space skin diffusion width in (0, 5.0] (default 0.015 m = 15 mm). */
  readonly width?: number;
  /** Per-channel RGB diffusion falloff (red widest, blue narrowest; default `[1.0, 0.37, 0.30]`). */
  readonly falloff?: CharacterColorInput;
  /** Per-channel RGB diffusion blend strength in [0, 1] (default `[0.48, 0.41, 0.28]`). */
  readonly strength?: CharacterColorInput;
  /** Depth discontinuity rejection threshold in metres in [0.001, 2.0] (default 0.04). */
  readonly depthThreshold?: number;
  /** Follow curved surface depth gradient when sampling (default true). */
  readonly followSurface?: boolean;
  /** Camera vertical FOV in degrees for perspective foreshortening scale in [10, 140] (default 50). */
  readonly fovDegrees?: number;
}

export interface NormalizedSeparableSSSOptions {
  readonly width: number;
  readonly falloff: readonly [number, number, number];
  readonly strength: readonly [number, number, number];
  readonly depthThreshold: number;
  readonly followSurface: boolean;
  readonly fovDegrees: number;
  readonly fovScale: number;
}

export interface SeparableSSSKernelTap {
  readonly weight: readonly [number, number, number];
  readonly offset: number;
}

export interface SeparableSSSDirectionPassDescriptor {
  readonly id: "separable-sss-horizontal" | "separable-sss-vertical";
  readonly axis: "horizontal" | "vertical";
  readonly direction: readonly [number, number];
  readonly order: "before-tonemap";
  readonly inputs: readonly ["color", "depth"];
  /** Standalone GLSL ES 3.00 fragment shader (`#version 300 es`, valid in WebGL2 / `glslangValidator`). */
  readonly glsl: string;
  /** Fragment body for Aura3D `effects.shaderPass` (`customPassFragmentSource` prepends prelude). */
  readonly fragmentBodyGlsl: string;
  /** Native WebGPU WGSL fragment shader matching `runWebGPUFullscreenPass` (`@binding(0..3)`). */
  readonly wgsl: string;
  readonly uniforms: Readonly<Record<string, readonly number[]>>;
  readonly kernel: readonly SeparableSSSKernelTap[];
}

export interface SeparableSSSPassDescriptor {
  readonly id: "separable-sss";
  readonly order: "before-tonemap";
  readonly inputs: readonly ["color", "depth"];
  readonly horizontal: SeparableSSSDirectionPassDescriptor;
  readonly vertical: SeparableSSSDirectionPassDescriptor;
  readonly passes: readonly [SeparableSSSDirectionPassDescriptor, SeparableSSSDirectionPassDescriptor];
  readonly kernel: readonly SeparableSSSKernelTap[];
  readonly options: NormalizedSeparableSSSOptions;
}

export interface VelvetOptions {
  /** Base velvet / felt / baize / moss albedo as hex string or linear RGB tuple (default `"#3b0a2a"`). */
  readonly color?: CharacterColorInput;
  /** Grazing microfiber sheen colour as hex string or linear RGB tuple (default `"#d98bb8"`). */
  readonly sheenColor?: CharacterColorInput;
  /** Charlie sheen microfiber roughness in [0.05, 1.0] (default 0.42). */
  readonly fuzzRoughness?: number;
  /** Microfiber warm subsurface wrap in [0, 1] (default 0.22). */
  readonly subsurface?: number;
  /** Overall Charlie sheen multiplier in [0, 2] (default 1.0). */
  readonly sheenWeight?: number;
  /** Underlying textile diffuse roughness in [0.1, 1.0] (default 0.85). */
  readonly baseRoughness?: number;
}

export interface NormalizedVelvetOptions {
  readonly color: readonly [number, number, number];
  readonly sheenColor: readonly [number, number, number];
  readonly fuzzRoughness: number;
  readonly subsurface: number;
  readonly sheenWeight: number;
  readonly baseRoughness: number;
}

/* -------------------------------------------------------------------------- */
/* Pure Validation & Math Helpers (Zero Side Effects)                         */
/* -------------------------------------------------------------------------- */

const PI = Math.PI;
const TWO_PI = Math.PI * 2;

function validateRange(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
  label: string,
  exclusiveMin = false
): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RangeError(`CharacterRealismShaders: ${label} must be a finite number, got ${String(value)}.`);
  }
  const belowMin = exclusiveMin ? value <= min : value < min;
  if (belowMin || value > max) {
    const bracket = exclusiveMin ? `(${min}, ${max}]` : `[${min}, ${max}]`;
    throw new RangeError(`CharacterRealismShaders: ${label} must be within ${bracket}, got ${value}.`);
  }
  return value;
}

function validateVec3(
  input: readonly [number, number, number] | undefined,
  fallback: readonly [number, number, number],
  label: string
): readonly [number, number, number] {
  if (input === undefined) return fallback;
  if (!Array.isArray(input) || input.length !== 3 || !input.every((v) => typeof v === "number" && Number.isFinite(v))) {
    throw new RangeError(`CharacterRealismShaders: ${label} must be a 3-element finite tuple.`);
  }
  return Object.freeze([input[0], input[1], input[2]] as const);
}

function normalizeVec3(v: readonly [number, number, number], fallback: readonly [number, number, number]): readonly [number, number, number] {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len <= 1e-6) return fallback;
  return Object.freeze([v[0] / len, v[1] / len, v[2] / len] as const);
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function parseColorLinear(
  input: CharacterColorInput | undefined,
  fallback: readonly [number, number, number],
  label: string,
  maxChannel = 4
): readonly [number, number, number] {
  if (input === undefined) return fallback;
  if (Array.isArray(input)) {
    if (input.length !== 3 || !input.every((v) => typeof v === "number" && Number.isFinite(v))) {
      throw new RangeError(`CharacterRealismShaders: ${label} tuple must contain 3 finite numbers.`);
    }
    if (input.some((v) => v < 0 || v > maxChannel)) {
      throw new RangeError(`CharacterRealismShaders: ${label} channels must be within [0, ${maxChannel}].`);
    }
    return Object.freeze([input[0], input[1], input[2]] as const);
  }
  if (typeof input === "string") {
    const trimmed = input.trim();
    const short = /^#([0-9a-fA-F]{3})$/.exec(trimmed);
    if (short) {
      const h = short[1]!;
      return Object.freeze([
        srgbToLinear(parseInt(h[0]! + h[0]!, 16) / 255),
        srgbToLinear(parseInt(h[1]! + h[1]!, 16) / 255),
        srgbToLinear(parseInt(h[2]! + h[2]!, 16) / 255)
      ] as const);
    }
    const full = /^#([0-9a-fA-F]{6})$/.exec(trimmed);
    if (full) {
      const h = full[1]!;
      return Object.freeze([
        srgbToLinear(parseInt(h.slice(0, 2), 16) / 255),
        srgbToLinear(parseInt(h.slice(2, 4), 16) / 255),
        srgbToLinear(parseInt(h.slice(4, 6), 16) / 255)
      ] as const);
    }
    throw new RangeError(`CharacterRealismShaders: invalid hex colour "${input}" for ${label}. Expected #rgb or #rrggbb.`);
  }
  throw new TypeError(`CharacterRealismShaders: ${label} must be a hex string or [r, g, b] tuple.`);
}

const GLSL_UNIFORM_TYPES: Readonly<Record<CharacterUniformType, string>> = Object.freeze({
  f32: "float",
  i32: "int",
  u32: "uint",
  bool: "bool",
  vec2: "vec2",
  vec3: "vec3",
  vec4: "vec4",
  texture2d: "sampler2D"
});

function buildStandaloneMaterialGlsl(
  glsl: { readonly vertex: string; readonly fragment: string },
  uniforms: Readonly<Record<string, CharacterUniformSpec>>
): { readonly vertex: string; readonly fragment: string } {
  const uniformDecls = Object.entries(uniforms)
    .map(([name, spec]) => `uniform ${GLSL_UNIFORM_TYPES[spec.type]} ${name};`)
    .join("\n");

  const vertexPrelude = `#version 300 es
precision highp float;
precision highp int;
in vec3 position;
in vec3 normal;
in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform float uTime;
${uniformDecls}
`;

  const fragmentPrelude = `#version 300 es
precision highp float;
precision highp int;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform float uTime;
${uniformDecls}
`;

  return Object.freeze({
    vertex: `${vertexPrelude}${glsl.vertex}`,
    fragment: `${fragmentPrelude}${glsl.fragment}`
  });
}

/* -------------------------------------------------------------------------- */
/* Shared Surface Vertex Stages (GLSL ES 3.00 + WGSL)                         */
/* -------------------------------------------------------------------------- */

const SHARED_CHARACTER_VERTEX_GLSL = /* glsl */ `
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec3 vLocalPos;
out vec2 vUv;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vWorldNormal = normalize(normalMatrix * normal);
  vLocalPos = position;
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const SHARED_CHARACTER_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
struct CharacterVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> CharacterVertexOutput {
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  var out: CharacterVertexOutput;
  out.vWorldPos = world.xyz;
  out.vWorldNormal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.vLocalPos = a_position;
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}
`;

/* -------------------------------------------------------------------------- */
/* 1. GPU Shell Fur (Multi-Layer Instanced Shell Extrusion)                   */
/* -------------------------------------------------------------------------- */

/** Clamps a shell layer index into `[0, totalLayers - 1]` and returns normalized height in `[0, 1]`. */
export function computeFurShellHeight(layerIndex: number, totalLayers: number): number {
  const validLayers = validateRange(totalLayers, 16, 4, 32, "layers");
  if (typeof layerIndex !== "number" || !Number.isFinite(layerIndex)) {
    throw new RangeError(`CharacterRealismShaders: layerIndex must be finite, got ${String(layerIndex)}.`);
  }
  const maxLayer = Math.max(Math.round(validLayers) - 1, 1);
  const clamped = Math.min(maxLayer, Math.max(0, Math.floor(layerIndex)));
  return clamped / maxLayer;
}

/**
 * Quadratic tapered cylinder strand radius in UV cell space (`r0 = 0.45`).
 * Returns `0` when the shell height exceeds the strand's deterministic height.
 */
export function computeFurStrandRadius(normalizedHeight: number, strandHeight: number, taper: number): number {
  const h = Math.min(1, Math.max(0, normalizedHeight));
  const sh = Math.min(1, Math.max(0.05, strandHeight));
  const tp = validateRange(taper, 1.6, 0, 4, "taper");
  if (h <= 0.001) return 0.5;
  const rel = h / sh;
  if (rel >= 1.0) return 0.0;
  return 0.45 * Math.pow(Math.max(1.0 - rel * rel, 0.0), Math.max(tp * 0.5, 0.25));
}

/** Root-to-tip fur ambient occlusion factor in `[0.22, 1.0]`. */
export function computeFurRootToTipAo(normalizedHeight: number): number {
  const h = Math.min(1, Math.max(0, normalizedHeight));
  return 0.22 + 0.78 * Math.pow(h, 0.72);
}

export function normalizeFurShellsOptions(options: FurShellsOptions = {}): NormalizedFurShellsOptions {
  const rawLayers = validateRange(options.layers, 16, 4, 32, "furShells.layers");
  if (!Number.isInteger(rawLayers)) {
    throw new RangeError(`CharacterRealismShaders: furShells.layers must be an integer in [4, 32], got ${rawLayers}.`);
  }
  const length = validateRange(options.length, 0.045, 0, 0.5, "furShells.length", true);
  const density = validateRange(options.density, 64, 4, 512, "furShells.density");
  const taper = validateRange(options.taper, 1.6, 0, 4, "furShells.taper");
  const droop = validateRange(options.droop, 0.35, 0, 1, "furShells.droop");
  const combStrength = validateRange(options.combStrength, 0.65, 0, 2, "furShells.combStrength");
  const windStrength = validateRange(options.windStrength, 0.16, 0, 2, "furShells.windStrength");
  const shellLayerOverride = validateRange(options.shellLayerOverride, -1, -1, rawLayers - 1, "furShells.shellLayerOverride");

  const rootColor = parseColorLinear(options.rootColor, [0.042, 0.019, 0.009], "furShells.rootColor");
  const tipColor = parseColorLinear(options.tipColor, [0.381, 0.194, 0.087], "furShells.tipColor");
  const windDirection = normalizeVec3(
    validateVec3(options.windDirection, [1, 0, 0.35], "furShells.windDirection"),
    [0.943858, 0, 0.330350]
  );
  const gravity = normalizeVec3(
    validateVec3(options.gravity, [0, -1, 0], "furShells.gravity"),
    [0, -1, 0]
  );

  return Object.freeze({
    layers: rawLayers,
    length,
    density,
    taper,
    droop,
    rootColor,
    tipColor,
    hasCombFlow: options.hasCombFlow === true,
    combStrength,
    windStrength,
    windDirection,
    gravity,
    shellLayerOverride
  });
}

function buildFurShellsVertexGlsl(withCombFlow: boolean): string {
  const combCode = withCombFlow
    ? `  vec2 combSample = textureLod(u_combFlow, uv, 0.0).rg * 2.0 - 1.0;
  vec3 combWorld = (T * combSample.x + B * combSample.y) * u_furParams1.z;
  vCombOffset = combSample * u_furParams1.z;`
    : `  vec3 combWorld = vec3(0.0);
  vCombOffset = vec2(0.0);`;

  return /* glsl */ `
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec3 vWorldTangent;
out vec2 vUv;
out vec2 vCombOffset;
out float vShellHeight;

void main() {
  vec4 baseWorld = modelMatrix * vec4(position, 1.0);
  vec3 N = normalize(normalMatrix * normal);
  vec3 upRef = abs(N.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 T = normalize(cross(upRef, N));
  vec3 B = cross(N, T);

  float totalLayers = max(u_furParams0.x, 4.0);
  float maxLayer = max(totalLayers - 1.0, 1.0);
  float rawLayer = u_furParams1.w >= 0.0 ? u_furParams1.w : float(gl_InstanceID);
  float layerIdx = clamp(rawLayer, 0.0, maxLayer);
  float h = layerIdx / maxLayer;

  float furLen = u_furParams0.y;
  float droop = u_furParams1.y;
  float windStrength = u_furWind.w;
  float windWave = sin(uTime * 2.35 + dot(baseWorld.xz, vec2(1.7, 1.3))) * 0.65
                 + cos(uTime * 3.75 + baseWorld.y * 2.1) * 0.35;

${combCode}

  vec3 bendVec = u_furGravity.xyz * droop + u_furWind.xyz * (windStrength * windWave) + combWorld;
  vec3 tangentBend = bendVec - N * dot(bendVec, N);
  float h2 = h * h;
  float normalScale = max(1.0 - 0.18 * h2 * clamp(length(tangentBend), 0.0, 1.5), 0.55);
  vec3 extruded = baseWorld.xyz + N * (h * furLen * normalScale) + tangentBend * (h2 * furLen * 1.15);

  vWorldPos = extruded;
  vWorldNormal = N;
  vWorldTangent = normalize(T + tangentBend * (0.5 * h));
  vUv = uv;
  vShellHeight = h;
  gl_Position = projectionMatrix * viewMatrix * vec4(extruded, 1.0);
}
`;
}

function buildFurShellsFragmentGlsl(withCombFlow: boolean): string {
  const combFlowRef = withCombFlow
    ? `  vec2 flow = (texture(u_combFlow, vUv).rg * 2.0 - 1.0) * u_furParams1.z;
  vec2 combShift = mix(vCombOffset, flow, 0.5);`
    : `  vec2 combShift = vCombOffset;`;

  return /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vWorldTangent;
in vec2 vUv;
in vec2 vCombOffset;
in float vShellHeight;
out vec4 outColor;

vec3 furHash23(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yzz) * p3.zyx);
}

void main() {
  float density = u_furParams0.z;
  float taper = u_furParams0.w;
  float h = clamp(vShellHeight, 0.0, 1.0);
  float windMod = u_furParams1.x;

${combFlowRef}

  vec2 cellUv = (vUv - combShift * (h * 0.08)) * density;
  vec2 cell = floor(cellUv);
  vec2 local = fract(cellUv) - vec2(0.5);
  vec3 rnd = furHash23(cell);

  // Deterministic per-cell strand height (undercoat + guard hairs)
  float strandHeight = mix(0.28, 1.0, rnd.x);
  vec2 jitter = (rnd.yz - vec2(0.5)) * 0.28;
  float radialDist = length(local - jitter);

  // Quadratic tapered cylinder cutout (base shell h == 0 stays solid skin/undercoat)
  if (h > 0.001) {
    float rel = h / max(strandHeight, 0.05);
    if (rel >= 1.0) discard;
    float radius = 0.45 * pow(max(1.0 - rel * rel, 1e-5), max(taper * 0.5, 0.25));
    if (radialDist > radius) discard;
  }

  vec3 N = normalize(vWorldNormal);
  vec3 T = normalize(vWorldTangent);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(vec3(0.45, 0.78, 0.44));
  vec3 H = normalize(L + V);

  // Root-to-tip ambient occlusion + colour gradient
  float ao = mix(0.22, 1.0, pow(max(h, 1e-4), 0.72));
  vec3 baseCol = mix(u_furRootColor, u_furTipColor, smoothstep(0.05, 0.95, h));
  baseCol *= (0.92 + 0.16 * rnd.y);

  // Soft wrapped diffuse + grazing rim scatter + Kajiya-Kay strand sheen
  float ndotl = dot(N, L);
  float wrapped = clamp((ndotl + 0.45) / 1.45, 0.0, 1.0);
  float ndotv = clamp(dot(N, V), 0.0, 1.0);
  float rim = pow(max(1.0 - ndotv, 1e-4), 3.0) * (0.28 + 0.32 * h);
  float dotTH = dot(normalize(T + N * 0.12), H);
  float sinTH = sqrt(max(1.0 - dotTH * dotTH, 0.0));
  float strandSpec = pow(max(sinTH, 1e-4), 36.0) * (0.14 + 0.12 * windMod) * h;

  vec3 hemi = mix(vec3(0.10, 0.11, 0.13), vec3(0.38, 0.42, 0.48), clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 color = baseCol * (hemi + vec3(1.0, 0.95, 0.88) * wrapped * 0.92) * ao
    + u_furTipColor * rim * ao * 0.55
    + mix(vec3(1.0), u_furTipColor, 0.5) * strandSpec * ao;

  outColor = vec4(max(color, vec3(0.0)), 1.0);
}
`;
}

function buildFurShellsVertexWgsl(withCombFlow: boolean): string {
  const combCode = withCombFlow
    ? `  let combSample = textureSampleLevel(u_combFlowTexture, u_combFlowSampler, a_uv, 0.0).rg * 2.0 - vec2<f32>(1.0);
  let combWorld = (T * combSample.x + B * combSample.y) * aura.u_furParams1.z;
  out.vCombOffset = combSample * aura.u_furParams1.z;`
    : `  let combWorld = vec3<f32>(0.0);
  out.vCombOffset = vec2<f32>(0.0);`;

  return /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
struct FurShellVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vWorldTangent: vec3<f32>,
  @location(3) vUv: vec2<f32>,
  @location(4) vCombOffset: vec2<f32>,
  @location(5) vShellHeight: f32,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @builtin(instance_index) instanceIndex: u32
) -> FurShellVertexOutput {
  let baseWorld = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  let N = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  let upRef = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(N.y) < 0.95);
  let T = normalize(cross(upRef, N));
  let B = cross(N, T);

  let totalLayers = max(aura.u_furParams0.x, 4.0);
  let maxLayer = max(totalLayers - 1.0, 1.0);
  let rawLayer = select(f32(instanceIndex), aura.u_furParams1.w, aura.u_furParams1.w >= 0.0);
  let layerIdx = clamp(rawLayer, 0.0, maxLayer);
  let h = layerIdx / maxLayer;

  let furLen = aura.u_furParams0.y;
  let droop = aura.u_furParams1.y;
  let windStrength = aura.u_furWind.w;
  let windWave = sin(aura.u_time * 2.35 + dot(baseWorld.xz, vec2<f32>(1.7, 1.3))) * 0.65
               + cos(aura.u_time * 3.75 + baseWorld.y * 2.1) * 0.35;

  var out: FurShellVertexOutput;
${combCode}

  let bendVec = aura.u_furGravity.xyz * droop + aura.u_furWind.xyz * (windStrength * windWave) + combWorld;
  let tangentBend = bendVec - N * dot(bendVec, N);
  let h2 = h * h;
  let normalScale = max(1.0 - 0.18 * h2 * clamp(length(tangentBend), 0.0, 1.5), 0.55);
  let extruded = baseWorld.xyz + N * (h * furLen * normalScale) + tangentBend * (h2 * furLen * 1.15);

  out.vWorldPos = extruded;
  out.vWorldNormal = N;
  out.vWorldTangent = normalize(T + tangentBend * (0.5 * h));
  out.vUv = a_uv;
  out.vShellHeight = h;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * vec4<f32>(extruded, 1.0));
  return out;
}
`;
}

function buildFurShellsFragmentWgsl(withCombFlow: boolean): string {
  const combFlowRef = withCombFlow
    ? `  let flow = (textureSampleLevel(u_combFlowTexture, u_combFlowSampler, input.vUv, 0.0).rg * 2.0 - vec2<f32>(1.0)) * aura.u_furParams1.z;
  let combShift = mix(input.vCombOffset, flow, 0.5);`
    : `  let combShift = input.vCombOffset;`;

  return /* wgsl */ `/* @aura3d-bindings */
struct FurShellVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vWorldTangent: vec3<f32>,
  @location(3) vUv: vec2<f32>,
  @location(4) vCombOffset: vec2<f32>,
  @location(5) vShellHeight: f32,
};

fn furHash23(p: vec2<f32>) -> vec3<f32> {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * vec3<f32>(0.1031, 0.1030, 0.0973));
  p3 = p3 + vec3<f32>(dot(p3, p3.yxz + vec3<f32>(33.33)));
  return fract((p3.xxy + p3.yzz) * p3.zyx);
}

@fragment fn fs_main(input: FurShellVertexOutput) -> @location(0) vec4<f32> {
  let density = aura.u_furParams0.z;
  let taper = aura.u_furParams0.w;
  let h = clamp(input.vShellHeight, 0.0, 1.0);
  let windMod = aura.u_furParams1.x;

${combFlowRef}

  let cellUv = (input.vUv - combShift * (h * 0.08)) * density;
  let cell = floor(cellUv);
  let local = fract(cellUv) - vec2<f32>(0.5);
  let rnd = furHash23(cell);

  let strandHeight = mix(0.28, 1.0, rnd.x);
  let jitter = (rnd.yz - vec2<f32>(0.5)) * 0.28;
  let radialDist = length(local - jitter);

  if (h > 0.001) {
    let rel = h / max(strandHeight, 0.05);
    if (rel >= 1.0) { discard; }
    let radius = 0.45 * pow(max(1.0 - rel * rel, 1e-5), max(taper * 0.5, 0.25));
    if (radialDist > radius) { discard; }
  }

  let N = normalize(input.vWorldNormal);
  let T = normalize(input.vWorldTangent);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);
  let L = normalize(vec3<f32>(0.45, 0.78, 0.44));
  let H = normalize(L + V);

  let ao = mix(0.22, 1.0, pow(max(h, 1e-4), 0.72));
  var baseCol = mix(aura.u_furRootColor, aura.u_furTipColor, smoothstep(0.05, 0.95, h));
  baseCol = baseCol * (0.92 + 0.16 * rnd.y);

  let ndotl = dot(N, L);
  let wrapped = clamp((ndotl + 0.45) / 1.45, 0.0, 1.0);
  let ndotv = clamp(dot(N, V), 0.0, 1.0);
  let rim = pow(max(1.0 - ndotv, 1e-4), 3.0) * (0.28 + 0.32 * h);
  let dotTH = dot(normalize(T + N * 0.12), H);
  let sinTH = sqrt(max(1.0 - dotTH * dotTH, 0.0));
  let strandSpec = pow(max(sinTH, 1e-4), 36.0) * (0.14 + 0.12 * windMod) * h;

  let hemi = mix(vec3<f32>(0.10, 0.11, 0.13), vec3<f32>(0.38, 0.42, 0.48), clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  let color = baseCol * (hemi + vec3<f32>(1.0, 0.95, 0.88) * wrapped * 0.92) * ao
    + aura.u_furTipColor * rim * ao * 0.55
    + mix(vec3<f32>(1.0), aura.u_furTipColor, 0.5) * strandSpec * ao;

  return vec4<f32>(max(color, vec3<f32>(0.0)), 1.0);
}
`;
}

const FUR_SHELLS_VERTEX_GLSL = buildFurShellsVertexGlsl(false);
const FUR_SHELLS_FRAGMENT_GLSL = buildFurShellsFragmentGlsl(false);
const FUR_SHELLS_VERTEX_WGSL = buildFurShellsVertexWgsl(false);
const FUR_SHELLS_FRAGMENT_WGSL = buildFurShellsFragmentWgsl(false);

const FUR_SHELLS_COMB_VERTEX_GLSL = buildFurShellsVertexGlsl(true);
const FUR_SHELLS_COMB_FRAGMENT_GLSL = buildFurShellsFragmentGlsl(true);
const FUR_SHELLS_COMB_VERTEX_WGSL = buildFurShellsVertexWgsl(true);
const FUR_SHELLS_COMB_FRAGMENT_WGSL = buildFurShellsFragmentWgsl(true);

export function createFurShellsShaderSpec(options: FurShellsOptions = {}): CharacterRealismShaderSpec {
  const n = normalizeFurShellsOptions(options);
  const uniforms: Record<string, CharacterUniformSpec> = {
    u_furRootColor: Object.freeze({ type: "vec3" as const, value: [...n.rootColor] }),
    u_furTipColor: Object.freeze({ type: "vec3" as const, value: [...n.tipColor] }),
    // [layers, length, density, taper]
    u_furParams0: Object.freeze({ type: "vec4" as const, value: [n.layers, n.length, n.density, n.taper] }),
    // [windStrength, droop, combStrength, shellLayerOverride]
    u_furParams1: Object.freeze({
      type: "vec4" as const,
      value: [n.windStrength, n.droop, n.hasCombFlow ? n.combStrength : 0, n.shellLayerOverride]
    }),
    // [windX, windY, windZ, windStrength]
    u_furWind: Object.freeze({
      type: "vec4" as const,
      value: [n.windDirection[0], n.windDirection[1], n.windDirection[2], n.windStrength]
    }),
    // [gravX, gravY, gravZ, 0]
    u_furGravity: Object.freeze({
      type: "vec4" as const,
      value: [n.gravity[0], n.gravity[1], n.gravity[2], 0]
    })
  };
  if (n.hasCombFlow) {
    uniforms.u_combFlow = Object.freeze({ type: "texture2d" as const });
  }
  const frozenUniforms = Object.freeze(uniforms);
  const glsl = Object.freeze({
    vertex: n.hasCombFlow ? FUR_SHELLS_COMB_VERTEX_GLSL : FUR_SHELLS_VERTEX_GLSL,
    fragment: n.hasCombFlow ? FUR_SHELLS_COMB_FRAGMENT_GLSL : FUR_SHELLS_FRAGMENT_GLSL
  });
  const wgsl = Object.freeze({
    vertex: n.hasCombFlow ? FUR_SHELLS_COMB_VERTEX_WGSL : FUR_SHELLS_VERTEX_WGSL,
    fragment: n.hasCombFlow ? FUR_SHELLS_COMB_FRAGMENT_WGSL : FUR_SHELLS_FRAGMENT_WGSL
  });

  return Object.freeze({
    id: "fur-shells",
    glsl,
    standaloneGlsl: buildStandaloneMaterialGlsl(glsl, frozenUniforms),
    wgsl,
    uniforms: frozenUniforms,
    transparent: false,
    depthWrite: true,
    doubleSided: true,
    metadata: Object.freeze({
      layers: n.layers,
      instanceCount: n.layers,
      length: n.length,
      density: n.density,
      taper: n.taper,
      droop: n.droop,
      hasCombFlow: n.hasCombFlow,
      combStrength: n.combStrength,
      windStrength: n.windStrength
    })
  });
}

/* -------------------------------------------------------------------------- */
/* 2. Kajiya-Kay / Scheuermann Dual-Lobe Anisotropic Hair                     */
/* -------------------------------------------------------------------------- */

/**
 * Scheuermann (2004) tangent shift along surface normal:
 * `ShiftTangent(T, N, shift) = normalize(T + N * shift)`.
 */
export function shiftHairTangent(
  tangent: readonly [number, number, number],
  normal: readonly [number, number, number],
  shift: number
): readonly [number, number, number] {
  const s = validateRange(shift, 0, -2, 2, "shift");
  const x = tangent[0] + normal[0] * s;
  const y = tangent[1] + normal[1] * s;
  const z = tangent[2] + normal[2] * s;
  return normalizeVec3([x, y, z], tangent);
}

/**
 * Kajiya-Kay anisotropic strand specular lobe (`StrandSpecular`):
 * `dirAtten = smoothstep(-1, 0, dot(T, H)); sinTH = sqrt(1 - dot(T, H)^2); spec = dirAtten * sinTH^exponent`.
 */
export function evaluateKajiyaKayLobe(
  shiftedTangent: readonly [number, number, number],
  lightDir: readonly [number, number, number],
  viewDir: readonly [number, number, number],
  exponent: number
): number {
  const expVal = validateRange(exponent, 64, 1, 512, "exponent");
  const T = normalizeVec3(shiftedTangent, [0, -1, 0]);
  const L = normalizeVec3(lightDir, [0, 1, 0]);
  const V = normalizeVec3(viewDir, [0, 0, 1]);
  const H = normalizeVec3([L[0] + V[0], L[1] + V[1], L[2] + V[2]], [0, 1, 0]);
  const dotTH = Math.min(1, Math.max(-1, T[0] * H[0] + T[1] * H[1] + T[2] * H[2]));
  const sinTH = Math.sqrt(Math.max(1 - dotTH * dotTH, 0));
  const t = Math.min(1, Math.max(0, dotTH + 1)); // smoothstep(-1, 0, dotTH)
  const dirAtten = t * t * (3 - 2 * t);
  return dirAtten * Math.pow(Math.max(sinTH, 1e-6), expVal);
}

export function normalizeHairKajiyaKayOptions(options: HairKajiyaKayOptions = {}): NormalizedHairKajiyaKayOptions {
  const fringeMode = options.fringeMode ?? "dual-pass";
  if (fringeMode !== "dual-pass" && fringeMode !== "alpha-to-coverage") {
    throw new RangeError(
      `CharacterRealismShaders: hairKajiyaKay.fringeMode must be "dual-pass" or "alpha-to-coverage", got "${String(fringeMode)}".`
    );
  }
  const rootColor = parseColorLinear(options.rootColor, [0.014, 0.007, 0.004], "hairKajiyaKay.rootColor");
  const tipColor = parseColorLinear(options.tipColor, [0.147, 0.064, 0.024], "hairKajiyaKay.tipColor");
  const defaultSecondary: readonly [number, number, number] = Object.freeze([
    Math.min(1, tipColor[0] * 1.45 + 0.08),
    Math.min(1, tipColor[1] * 1.35 + 0.05),
    Math.min(1, tipColor[2] * 1.25 + 0.03)
  ] as const);
  const secondaryTint = parseColorLinear(options.secondaryTint, defaultSecondary, "hairKajiyaKay.secondaryTint");
  const primaryShift = validateRange(options.primaryShift, -0.08, -1, 1, "hairKajiyaKay.primaryShift");
  const secondaryShift = validateRange(options.secondaryShift, 0.14, -1, 1, "hairKajiyaKay.secondaryShift");
  const strandRoughness = validateRange(options.strandRoughness, 0.28, 0.02, 1, "hairKajiyaKay.strandRoughness");
  const strandJitter = validateRange(options.strandJitter, 0.24, 0, 1, "hairKajiyaKay.strandJitter");

  return Object.freeze({
    rootColor,
    tipColor,
    secondaryTint,
    primaryShift,
    secondaryShift,
    strandRoughness,
    fringeMode,
    strandJitter
  });
}

const HAIR_KAJIYA_KAY_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec2 vUv;
out vec4 outColor;

float hkHash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float hkNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hkHash21(i), hkHash21(i + vec2(1.0, 0.0)), u.x),
    mix(hkHash21(i + vec2(0.0, 1.0)), hkHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

vec3 hkShiftTangent(vec3 T, vec3 N, float shift) {
  return normalize(T + N * shift);
}

float hkStrandSpecular(vec3 T, vec3 V, vec3 L, float exponent) {
  vec3 H = normalize(L + V);
  float dotTH = dot(T, H);
  float sinTH = sqrt(max(1.0 - dotTH * dotTH, 0.0));
  float dirAtten = smoothstep(-1.0, 0.0, dotTH);
  return dirAtten * pow(max(sinTH, 1e-4), exponent);
}

void main() {
  vec3 N = normalize(vWorldNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vWorldPos);

  // Strand tangent oriented along hair growth direction (downward / UV.y)
  vec3 refAxis = abs(N.y) < 0.96 ? vec3(0.0, -1.0, 0.0) : vec3(0.0, 0.0, -1.0);
  vec3 B = normalize(cross(N, refAxis));
  vec3 T = normalize(cross(B, N));

  float primaryShift = u_hairParams0.x;
  float secondaryShift = u_hairParams0.y;
  float roughness = u_hairParams0.z;
  float jitterAmp = u_hairParams0.w;
  float modeCode = u_hairParams1.x; // 0 = dual-pass core, 1 = dual-pass fringe, 2 = alpha-to-coverage
  float coreCutoff = u_hairParams1.y;

  // Deterministic per-strand hash jitter + clumping variation
  float strandId = floor(vUv.x * 160.0);
  float strandRnd = hkHash21(vec2(strandId, 13.7));
  float clumpWave = hkNoise2(vec2(vUv.x * 38.0, vUv.y * 4.5));
  float shiftNoise = ((strandRnd - 0.5) * 1.4 + (clumpWave - 0.5) * 0.6) * jitterAmp;
  float sparkle = hkHash21(vec2(strandId * 1.37, floor(vUv.y * 48.0)));

  // Procedural tapered hair-card strand fringe alpha
  float tipLimit = mix(0.68, 1.0, strandRnd);
  float strandProfile = 1.0 - smoothstep(tipLimit - 0.24, tipLimit, vUv.y);
  float edgeTaper = smoothstep(0.0, 0.07, vUv.x) * smoothstep(1.0, 0.93, vUv.x);
  float microGap = smoothstep(0.08, 0.34, abs(fract(vUv.x * 160.0) - 0.5) * 2.0 * (1.0 - 0.35 * vUv.y) + strandProfile * 0.72);
  float rawAlpha = clamp(strandProfile * edgeTaper * microGap, 0.0, 1.0);
  float fw = max(fwidth(rawAlpha), 1e-4);

  float outAlpha = 1.0;
  if (modeCode < 0.5) {
    // Dual-pass opaque core pass: write depth where core coverage >= cutoff
    if (rawAlpha < coreCutoff) discard;
    outAlpha = 1.0;
  } else if (modeCode < 1.5) {
    // Dual-pass alpha-blended fringe pass: render soft wispy tips cleanly without self-sorting core
    if (rawAlpha >= coreCutoff || rawAlpha < 0.03) discard;
    outAlpha = clamp(rawAlpha / max(coreCutoff, 0.05), 0.0, 1.0);
  } else {
    // Alpha-to-coverage pass: derivative-sharpened coverage for MSAA hardware A2C
    outAlpha = clamp((rawAlpha - 0.48) / fw + 0.5, 0.0, 1.0);
    if (outAlpha < 0.04) discard;
  }

  // Root-to-tip melanin gradient with per-strand variation
  vec3 albedo = mix(u_hairRootColor, u_hairTipColor, smoothstep(0.02, 0.96, vUv.y));
  albedo *= (0.88 + 0.24 * strandRnd);

  // Shifted primary (cuticle white) + secondary (pigmented internal reflection) lobes
  vec3 t1 = hkShiftTangent(T, N, primaryShift + shiftNoise);
  vec3 t2 = hkShiftTangent(T, N, secondaryShift + shiftNoise * 1.35);

  vec3 Lkey = normalize(vec3(0.42, 0.78, 0.46));
  vec3 Lrim = normalize(vec3(-0.55, 0.42, -0.72));

  float expPrimary = mix(210.0, 22.0, roughness * roughness);
  float expSecondary = mix(84.0, 10.0, roughness * roughness);

  float spec1 = hkStrandSpecular(t1, V, Lkey, expPrimary);
  float spec2 = hkStrandSpecular(t2, V, Lkey, expSecondary) * (0.72 + 0.56 * sparkle);
  float rimSpec = hkStrandSpecular(t2, V, Lrim, expSecondary * 0.75) * 0.42;

  // Kajiya-Kay wrapped diffuse + backlit strand scatter
  float kajiyaDiff = mix(0.26, 1.0, clamp(dot(N, Lkey) * 0.5 + 0.5, 0.0, 1.0));
  float backDot = clamp(dot(V, -Lkey), 0.0, 1.0);
  float backScatter = (backDot * backDot * backDot) * 0.28 * (0.4 + 0.6 * vUv.y);
  vec3 hemi = mix(vec3(0.08, 0.08, 0.10), vec3(0.32, 0.36, 0.44), clamp(N.y * 0.5 + 0.5, 0.0, 1.0));

  vec3 specular = vec3(0.95, 0.96, 1.0) * (spec1 * 0.52)
                + u_hairSecondaryColor * (spec2 * 0.48 + rimSpec);
  vec3 color = albedo * (hemi + vec3(1.0, 0.95, 0.90) * kajiyaDiff * 0.85)
             + u_hairTipColor * backScatter
             + specular;

  outColor = vec4(max(color, vec3(0.0)), outAlpha);
}
`;

const HAIR_KAJIYA_KAY_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct CharacterVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};

fn hkHash21(p0: vec2<f32>) -> f32 {
  var p = fract(p0 * vec2<f32>(123.34, 456.21));
  p = p + vec2<f32>(dot(p, p + vec2<f32>(45.32)));
  return fract(p.x * p.y);
}

fn hkNoise2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(hkHash21(i), hkHash21(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(hkHash21(i + vec2<f32>(0.0, 1.0)), hkHash21(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}

fn hkShiftTangent(T: vec3<f32>, N: vec3<f32>, shift: f32) -> vec3<f32> {
  return normalize(T + N * shift);
}

fn hkStrandSpecular(T: vec3<f32>, V: vec3<f32>, L: vec3<f32>, exponent: f32) -> f32 {
  let H = normalize(L + V);
  let dotTH = dot(T, H);
  let sinTH = sqrt(max(1.0 - dotTH * dotTH, 0.0));
  let dirAtten = smoothstep(-1.0, 0.0, dotTH);
  return dirAtten * pow(max(sinTH, 1e-4), exponent);
}

@fragment fn fs_main(
  input: CharacterVertexOutput,
  @builtin(front_facing) frontFacing: bool
) -> @location(0) vec4<f32> {
  var N = normalize(input.vWorldNormal);
  if (!frontFacing) { N = -N; }
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);

  let refAxis = select(vec3<f32>(0.0, 0.0, -1.0), vec3<f32>(0.0, -1.0, 0.0), abs(N.y) < 0.96);
  let B = normalize(cross(N, refAxis));
  let T = normalize(cross(B, N));

  let primaryShift = aura.u_hairParams0.x;
  let secondaryShift = aura.u_hairParams0.y;
  let roughness = aura.u_hairParams0.z;
  let jitterAmp = aura.u_hairParams0.w;
  let modeCode = aura.u_hairParams1.x;
  let coreCutoff = aura.u_hairParams1.y;

  let strandId = floor(input.vUv.x * 160.0);
  let strandRnd = hkHash21(vec2<f32>(strandId, 13.7));
  let clumpWave = hkNoise2(vec2<f32>(input.vUv.x * 38.0, input.vUv.y * 4.5));
  let shiftNoise = ((strandRnd - 0.5) * 1.4 + (clumpWave - 0.5) * 0.6) * jitterAmp;
  let sparkle = hkHash21(vec2<f32>(strandId * 1.37, floor(input.vUv.y * 48.0)));

  let tipLimit = mix(0.68, 1.0, strandRnd);
  let strandProfile = 1.0 - smoothstep(tipLimit - 0.24, tipLimit, input.vUv.y);
  let edgeTaper = smoothstep(0.0, 0.07, input.vUv.x) * smoothstep(1.0, 0.93, input.vUv.x);
  let microGap = smoothstep(0.08, 0.34, abs(fract(input.vUv.x * 160.0) - 0.5) * 2.0 * (1.0 - 0.35 * input.vUv.y) + strandProfile * 0.72);
  let rawAlpha = clamp(strandProfile * edgeTaper * microGap, 0.0, 1.0);
  let fw = max(fwidth(rawAlpha), 1e-4);

  var outAlpha = 1.0;
  if (modeCode < 0.5) {
    if (rawAlpha < coreCutoff) { discard; }
    outAlpha = 1.0;
  } else if (modeCode < 1.5) {
    if (rawAlpha >= coreCutoff || rawAlpha < 0.03) { discard; }
    outAlpha = clamp(rawAlpha / max(coreCutoff, 0.05), 0.0, 1.0);
  } else {
    outAlpha = clamp((rawAlpha - 0.48) / fw + 0.5, 0.0, 1.0);
    if (outAlpha < 0.04) { discard; }
  }

  var albedo = mix(aura.u_hairRootColor, aura.u_hairTipColor, smoothstep(0.02, 0.96, input.vUv.y));
  albedo = albedo * (0.88 + 0.24 * strandRnd);

  let t1 = hkShiftTangent(T, N, primaryShift + shiftNoise);
  let t2 = hkShiftTangent(T, N, secondaryShift + shiftNoise * 1.35);

  let Lkey = normalize(vec3<f32>(0.42, 0.78, 0.46));
  let Lrim = normalize(vec3<f32>(-0.55, 0.42, -0.72));

  let expPrimary = mix(210.0, 22.0, roughness * roughness);
  let expSecondary = mix(84.0, 10.0, roughness * roughness);

  let spec1 = hkStrandSpecular(t1, V, Lkey, expPrimary);
  let spec2 = hkStrandSpecular(t2, V, Lkey, expSecondary) * (0.72 + 0.56 * sparkle);
  let rimSpec = hkStrandSpecular(t2, V, Lrim, expSecondary * 0.75) * 0.42;

  let kajiyaDiff = mix(0.26, 1.0, clamp(dot(N, Lkey) * 0.5 + 0.5, 0.0, 1.0));
  let backDot = clamp(dot(V, -Lkey), 0.0, 1.0);
  let backScatter = (backDot * backDot * backDot) * 0.28 * (0.4 + 0.6 * input.vUv.y);
  let hemi = mix(vec3<f32>(0.08, 0.08, 0.10), vec3<f32>(0.32, 0.36, 0.44), clamp(N.y * 0.5 + 0.5, 0.0, 1.0));

  let specular = vec3<f32>(0.95, 0.96, 1.0) * (spec1 * 0.52)
               + aura.u_hairSecondaryColor * (spec2 * 0.48 + rimSpec);
  let color = albedo * (hemi + vec3<f32>(1.0, 0.95, 0.90) * kajiyaDiff * 0.85)
            + aura.u_hairTipColor * backScatter
            + specular;

  return vec4<f32>(max(color, vec3<f32>(0.0)), outAlpha);
}
`;

function buildHairSpecInternal(
  n: NormalizedHairKajiyaKayOptions,
  passRole: "core" | "fringe" | "a2c"
): CharacterRealismShaderSpec {
  const modeCode = passRole === "core" ? 0 : passRole === "fringe" ? 1 : 2;
  const coreCutoff = 0.62;
  const uniforms: Readonly<Record<string, CharacterUniformSpec>> = Object.freeze({
    u_hairRootColor: Object.freeze({ type: "vec3" as const, value: [...n.rootColor] }),
    u_hairTipColor: Object.freeze({ type: "vec3" as const, value: [...n.tipColor] }),
    u_hairSecondaryColor: Object.freeze({ type: "vec3" as const, value: [...n.secondaryTint] }),
    // [primaryShift, secondaryShift, strandRoughness, strandJitter]
    u_hairParams0: Object.freeze({
      type: "vec4" as const,
      value: [n.primaryShift, n.secondaryShift, n.strandRoughness, n.strandJitter]
    }),
    // [modeCode, coreCutoff, 0, 0]
    u_hairParams1: Object.freeze({ type: "vec4" as const, value: [modeCode, coreCutoff, 0, 0] })
  });

  const glsl = Object.freeze({ vertex: SHARED_CHARACTER_VERTEX_GLSL, fragment: HAIR_KAJIYA_KAY_FRAGMENT_GLSL });
  return Object.freeze({
    id: passRole === "fringe" ? "hair-kajiya-kay-fringe" : "hair-kajiya-kay",
    glsl,
    standaloneGlsl: buildStandaloneMaterialGlsl(glsl, uniforms),
    wgsl: Object.freeze({ vertex: SHARED_CHARACTER_VERTEX_WGSL, fragment: HAIR_KAJIYA_KAY_FRAGMENT_WGSL }),
    uniforms,
    transparent: passRole === "fringe",
    depthWrite: passRole !== "fringe",
    doubleSided: true,
    alphaToCoverage: passRole === "a2c",
    metadata: Object.freeze({
      fringeMode: n.fringeMode,
      passRole,
      primaryShift: n.primaryShift,
      secondaryShift: n.secondaryShift,
      strandRoughness: n.strandRoughness,
      strandJitter: n.strandJitter,
      coreCutoff
    })
  });
}

export function createHairKajiyaKayShaderSpec(options: HairKajiyaKayOptions = {}): CharacterRealismShaderSpec {
  const n = normalizeHairKajiyaKayOptions(options);
  return buildHairSpecInternal(n, n.fringeMode === "alpha-to-coverage" ? "a2c" : "core");
}

/** Companion soft alpha-blend fringe pass for `fringeMode: "dual-pass"`. */
export function createHairKajiyaKayFringePassSpec(options: HairKajiyaKayOptions = {}): CharacterRealismShaderSpec {
  const n = normalizeHairKajiyaKayOptions({ ...options, fringeMode: "dual-pass" });
  return buildHairSpecInternal(n, "fringe");
}

/* -------------------------------------------------------------------------- */
/* 3. Zero-Texture Procedural Parallax Eyeball                                */
/* -------------------------------------------------------------------------- */

/** Exact dielectric Fresnel normal-incidence reflectance `F0 = ((ior - 1)/(ior + 1))^2`. */
export function computeCorneaF0(corneaIor: number): number {
  const ior = validateRange(corneaIor, 1.376, 1.0, 2.5, "corneaIor");
  const r = (ior - 1) / (ior + 1);
  return r * r;
}

/**
 * Tangent-space concave iris Snell refraction & parallax UV offset.
 * Given tangent-space view vector pointing toward the camera `(vx, vy, vz)`,
 * computes the refracted UV shift at normalized iris radial coordinate `radialU in [0, 1]`.
 */
export function computeIrisParallaxOffset(
  viewTangent: readonly [number, number, number],
  corneaIor: number,
  irisDepthMm: number,
  radialU: number,
  irisRadiusUv = 0.26
): readonly [number, number] {
  const ior = validateRange(corneaIor, 1.376, 1.0, 2.5, "corneaIor");
  const depthMm = validateRange(irisDepthMm, 2.4, 0, 8, "irisDepthMm");
  const radUv = validateRange(irisRadiusUv, 0.26, 0.08, 0.48, "irisRadiusUv");
  const v = normalizeVec3(viewTangent, [0, 0, 1]);
  const eta = 1.0 / ior;
  const sinTx = -v[0] * eta;
  const sinTy = -v[1] * eta;
  const cosT = Math.sqrt(Math.max(1.0 - (sinTx * sinTx + sinTy * sinTy), 0.05));
  const u = Math.min(1, Math.max(0, radialU));
  const bowlDepth = (depthMm / 12.0) * Math.max(1.0 - u * u, 0.0);
  const scale = (bowlDepth * radUv) / Math.max(cosT, 0.15);
  return Object.freeze([sinTx * scale, sinTy * scale] as const);
}

export function normalizeRealisticEyeOptions(options: RealisticEyeOptions = {}): NormalizedRealisticEyeOptions {
  const irisColor = parseColorLinear(options.irisColor, [0.026, 0.156, 0.209], "realisticEye.irisColor");
  const limbusColor = parseColorLinear(options.limbusColor, [0.004, 0.009, 0.015], "realisticEye.limbusColor");
  const scleraColor = parseColorLinear(options.scleraColor, [0.847, 0.791, 0.738], "realisticEye.scleraColor");
  const pupilDilation = validateRange(options.pupilDilation, 0.32, 0.08, 0.85, "realisticEye.pupilDilation");
  const corneaIor = validateRange(options.corneaIor, 1.376, 1.0, 2.5, "realisticEye.corneaIor");
  const irisDepthMm = validateRange(options.irisDepthMm, 2.4, 0, 8, "realisticEye.irisDepthMm");
  const tearWetness = validateRange(options.tearWetness, 0.82, 0, 1, "realisticEye.tearWetness");
  const irisRadiusUv = validateRange(options.irisRadiusUv, 0.26, 0.08, 0.48, "realisticEye.irisRadiusUv");
  const proceduralIris = options.proceduralIris ?? true;

  return Object.freeze({
    irisColor,
    limbusColor,
    scleraColor,
    pupilDilation,
    corneaIor,
    corneaF0: computeCorneaF0(corneaIor),
    irisDepthMm,
    tearWetness,
    proceduralIris,
    irisRadiusUv
  });
}

const REALISTIC_EYE_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec2 vUv;
out vec4 outColor;

vec2 eyeHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

// Seamless 2D Voronoi returning (F1, F2 - F1 edge ridge)
vec2 eyeVoronoi(vec2 p) {
  vec2 cell = floor(p);
  vec2 f = fract(p);
  float f1 = 8.0;
  float f2 = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 nb = vec2(float(x), float(y));
      vec2 rnd = eyeHash22(cell + nb);
      vec2 diff = nb + rnd - f;
      float d = dot(diff, diff);
      if (d < f1) {
        f2 = f1;
        f1 = d;
      } else if (d < f2) {
        f2 = d;
      }
    }
  }
  return vec2(sqrt(f1), sqrt(f2) - sqrt(f1));
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 upRef = abs(N.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 T = normalize(cross(upRef, N));
  vec3 B = cross(N, T);

  float pupilDilation = u_eyeParams0.x;
  float corneaIor = u_eyeParams0.y;
  float irisDepthMm = u_eyeParams0.z;
  float tearWetness = u_eyeParams0.w;
  float proceduralOn = u_eyeParams1.x;
  float irisRadiusUv = u_eyeParams1.y;
  float corneaF0 = u_eyeParams1.z;

  vec2 eyeUv = vUv - vec2(0.5);
  float r = length(eyeUv);
  float u = r / max(irisRadiusUv, 0.05);

  // Convex corneal bulge normal over iris dome
  float corneaMask = 1.0 - smoothstep(0.90, 1.08, u);
  vec3 corneaN = normalize(N + (T * eyeUv.x + B * eyeUv.y) * (corneaMask * 1.15 / max(irisRadiusUv, 0.1)));

  // Tangent-space Snell refraction into aqueous chamber & concave iris bowl parallax
  vec3 vTan = normalize(vec3(dot(V, T), dot(V, B), max(dot(V, N), 0.08)));
  vec3 refractDir = refract(-vTan, vec3(0.0, 0.0, 1.0), 1.0 / max(corneaIor, 1.0));
  float bowlDepth = (irisDepthMm / 12.0) * max(1.0 - u * u, 0.0) * corneaMask;
  vec2 parallaxUv = eyeUv + (refractDir.xy / max(abs(refractDir.z), 0.15)) * (bowlDepth * irisRadiusUv);

  float rIris = length(parallaxUv);
  float uIris = rIris / max(irisRadiusUv, 0.05);
  float theta = atan(parallaxUv.y, parallaxUv.x);
  vec2 radialDir = vec2(cos(theta), sin(theta));

  // Dynamic pupil dilation + cellular Voronoi iris stroma + collarette ring + limbal darkening
  float pupilRad = clamp(pupilDilation, 0.08, 0.85) * 0.72;
  float pupilMask = smoothstep(pupilRad - 0.025, pupilRad + 0.025, uIris);
  float radNorm = clamp((uIris - pupilRad) / max(1.0 - pupilRad, 0.05), 0.0, 1.0);

  vec3 irisAlbedo = u_eyeIrisColor;
  if (proceduralOn > 0.5) {
    // Periodic polar-mapped Voronoi ensures zero seam at +-PI
    vec2 stromaCoord = radialDir * (1.85 + radNorm * 2.85);
    vec2 vor = eyeVoronoi(stromaCoord * 2.4);
    vec2 fineVor = eyeVoronoi(radialDir * (4.0 + radNorm * 5.2));
    float crypts = smoothstep(0.08, 0.62, vor.x);
    float trabeculae = smoothstep(0.02, 0.24, vor.y);
    float radialFibers = 0.5 + 0.5 * sin(theta * 29.0 + vor.x * 4.2) * 0.6
                       + 0.2 * cos(theta * 61.0 - fineVor.x * 3.5);

    // Scalloped collarette ring around radNorm ~ 0.34
    float collaretteCenter = 0.34 + 0.045 * sin(theta * 11.0 + vor.x * 3.2);
    float colDelta = (radNorm - collaretteCenter) / 0.11;
    float collaretteBand = exp(-(colDelta * colDelta));
    vec3 warmCollarette = mix(u_eyeIrisColor * 1.45, vec3(0.55, 0.34, 0.12), 0.42);

    vec3 deepCrypt = u_eyeIrisColor * 0.42;
    vec3 fiberCol = mix(deepCrypt, u_eyeIrisColor * 1.32, clamp(crypts * 0.55 + trabeculae * 0.25 + radialFibers * 0.35, 0.0, 1.0));
    irisAlbedo = mix(fiberCol, warmCollarette, collaretteBand * 0.68);
  }

  // Dark collagen limbal ring around iris perimeter
  float limbalMask = smoothstep(0.76, 1.02, uIris);
  irisAlbedo = mix(irisAlbedo, u_eyeLimbusColor, limbalMask * 0.88);
  irisAlbedo *= pupilMask;

  // Caustic focusing: convex cornea focuses key light onto opposite side of concave iris bowl
  vec3 Lkey = normalize(vec3(0.42, 0.65, 0.63));
  vec3 Ltan = normalize(vec3(dot(Lkey, T), dot(Lkey, B), dot(Lkey, N)));
  vec3 concaveIrisN = normalize(vec3(-parallaxUv.xy / max(irisRadiusUv, 0.05) * 0.85, 0.65));
  float irisCaustic = clamp(dot(concaveIrisN, Ltan) * 0.7 + 0.35, 0.0, 1.0);
  vec3 irisLit = irisAlbedo * (vec3(0.18, 0.20, 0.24) + vec3(1.05, 0.98, 0.90) * irisCaustic * 1.08);

  // Warm sclera with subtle peripheral episcleral blush
  float scleraEdge = smoothstep(1.15, 2.1, u);
  vec2 sclVor = eyeVoronoi(eyeUv * 18.0);
  float veinMask = (1.0 - smoothstep(0.0, 0.06, sclVor.y)) * scleraEdge * 0.24;
  vec3 scleraCol = mix(u_eyeScleraColor, u_eyeScleraColor * vec3(1.0, 0.82, 0.78), scleraEdge * 0.35 + veinMask);
  float scleraWrap = clamp((dot(N, Lkey) + 0.38) / 1.38, 0.0, 1.0);
  vec3 scleraLit = scleraCol * (vec3(0.18, 0.19, 0.22) + vec3(1.0, 0.96, 0.92) * scleraWrap * 0.88);

  float irisBlend = 1.0 - smoothstep(0.95, 1.04, u);
  vec3 baseSurface = mix(scleraLit, irisLit, irisBlend);

  // Wet lower-lid tear meniscus band
  float meniscusY = -0.27 + eyeUv.x * eyeUv.x * 0.42;
  float menDelta = (eyeUv.y - meniscusY) / 0.032;
  float meniscusBand = exp(-(menDelta * menDelta)) * tearWetness * smoothstep(0.48, 0.18, abs(eyeUv.x));
  vec3 coatN = normalize(corneaN + B * (meniscusBand * 0.48));

  // Glossy cornea clearcoat + Fresnel reflection + crisp catchlight + tear meniscus glint
  float ndotvCoat = clamp(dot(coatN, V), 0.0, 1.0);
  float fresnel = corneaF0 + (1.0 - corneaF0) * pow(max(1.0 - ndotvCoat, 1e-4), 5.0);
  vec3 H = normalize(Lkey + V);
  float corneaSpec = pow(max(dot(coatN, H), 1e-5), 420.0) * (1.8 + 1.4 * meniscusBand);
  float tearGlint = pow(max(dot(coatN, normalize(vec3(-0.25, 0.72, 0.65) + V)), 1e-5), 180.0) * meniscusBand * 1.35;

  vec3 R = reflect(-V, coatN);
  float skyT = clamp(R.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 envRefl = mix(vec3(0.08, 0.09, 0.12), vec3(0.65, 0.76, 0.90), pow(max(skyT, 1e-4), 1.4));
  float wetFilm = mix(0.28 + 0.52 * tearWetness, 1.0, max(corneaMask, meniscusBand));

  vec3 color = baseSurface * (1.0 - fresnel * wetFilm * 0.55)
    + (envRefl * fresnel * 0.85 + vec3(1.0, 0.98, 0.95) * (corneaSpec + tearGlint)) * wetFilm;

  outColor = vec4(max(color, vec3(0.0)), 1.0);
}
`;

const REALISTIC_EYE_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct CharacterVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};

fn eyeHash22(p0: vec2<f32>) -> vec2<f32> {
  var p3 = fract(vec3<f32>(p0.x, p0.y, p0.x) * vec3<f32>(0.1031, 0.1030, 0.0973));
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.xx + p3.yz) * p3.zy);
}

fn eyeVoronoi(p: vec2<f32>) -> vec2<f32> {
  let cell = floor(p);
  let f = fract(p);
  var f1 = 8.0;
  var f2 = 8.0;
  for (var y: i32 = -1; y <= 1; y = y + 1) {
    for (var x: i32 = -1; x <= 1; x = x + 1) {
      let nb = vec2<f32>(f32(x), f32(y));
      let rnd = eyeHash22(cell + nb);
      let diff = nb + rnd - f;
      let d = dot(diff, diff);
      if (d < f1) {
        f2 = f1;
        f1 = d;
      } else if (d < f2) {
        f2 = d;
      }
    }
  }
  return vec2<f32>(sqrt(f1), sqrt(f2) - sqrt(f1));
}

@fragment fn fs_main(input: CharacterVertexOutput) -> @location(0) vec4<f32> {
  let N = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);
  let upRef = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(N.y) < 0.95);
  let T = normalize(cross(upRef, N));
  let B = cross(N, T);

  let pupilDilation = aura.u_eyeParams0.x;
  let corneaIor = aura.u_eyeParams0.y;
  let irisDepthMm = aura.u_eyeParams0.z;
  let tearWetness = aura.u_eyeParams0.w;
  let proceduralOn = aura.u_eyeParams1.x;
  let irisRadiusUv = aura.u_eyeParams1.y;
  let corneaF0 = aura.u_eyeParams1.z;

  let eyeUv = input.vUv - vec2<f32>(0.5);
  let r = length(eyeUv);
  let u = r / max(irisRadiusUv, 0.05);

  let corneaMask = 1.0 - smoothstep(0.90, 1.08, u);
  let corneaN = normalize(N + (T * eyeUv.x + B * eyeUv.y) * (corneaMask * 1.15 / max(irisRadiusUv, 0.1)));

  let vTan = normalize(vec3<f32>(dot(V, T), dot(V, B), max(dot(V, N), 0.08)));
  let refractDir = refract(-vTan, vec3<f32>(0.0, 0.0, 1.0), 1.0 / max(corneaIor, 1.0));
  let bowlDepth = (irisDepthMm / 12.0) * max(1.0 - u * u, 0.0) * corneaMask;
  let parallaxUv = eyeUv + (refractDir.xy / max(abs(refractDir.z), 0.15)) * (bowlDepth * irisRadiusUv);

  let rIris = length(parallaxUv);
  let uIris = rIris / max(irisRadiusUv, 0.05);
  let theta = atan2(parallaxUv.y, parallaxUv.x);
  let radialDir = vec2<f32>(cos(theta), sin(theta));

  let pupilRad = clamp(pupilDilation, 0.08, 0.85) * 0.72;
  let pupilMask = smoothstep(pupilRad - 0.025, pupilRad + 0.025, uIris);
  let radNorm = clamp((uIris - pupilRad) / max(1.0 - pupilRad, 0.05), 0.0, 1.0);

  var irisAlbedo = aura.u_eyeIrisColor;
  if (proceduralOn > 0.5) {
    let stromaCoord = radialDir * (1.85 + radNorm * 2.85);
    let vor = eyeVoronoi(stromaCoord * 2.4);
    let fineVor = eyeVoronoi(radialDir * (4.0 + radNorm * 5.2));
    let crypts = smoothstep(0.08, 0.62, vor.x);
    let trabeculae = smoothstep(0.02, 0.24, vor.y);
    let radialFibers = 0.5 + 0.5 * sin(theta * 29.0 + vor.x * 4.2) * 0.6
                     + 0.2 * cos(theta * 61.0 - fineVor.x * 3.5);

    let collaretteCenter = 0.34 + 0.045 * sin(theta * 11.0 + vor.x * 3.2);
    let colDelta = (radNorm - collaretteCenter) / 0.11;
    let collaretteBand = exp(-(colDelta * colDelta));
    let warmCollarette = mix(aura.u_eyeIrisColor * 1.45, vec3<f32>(0.55, 0.34, 0.12), 0.42);

    let deepCrypt = aura.u_eyeIrisColor * 0.42;
    let fiberCol = mix(deepCrypt, aura.u_eyeIrisColor * 1.32, clamp(crypts * 0.55 + trabeculae * 0.25 + radialFibers * 0.35, 0.0, 1.0));
    irisAlbedo = mix(fiberCol, warmCollarette, collaretteBand * 0.68);
  }

  let limbalMask = smoothstep(0.76, 1.02, uIris);
  irisAlbedo = mix(irisAlbedo, aura.u_eyeLimbusColor, limbalMask * 0.88);
  irisAlbedo = irisAlbedo * pupilMask;

  let Lkey = normalize(vec3<f32>(0.42, 0.65, 0.63));
  let Ltan = normalize(vec3<f32>(dot(Lkey, T), dot(Lkey, B), dot(Lkey, N)));
  let concaveIrisN = normalize(vec3<f32>(-parallaxUv.xy / max(irisRadiusUv, 0.05) * 0.85, 0.65));
  let irisCaustic = clamp(dot(concaveIrisN, Ltan) * 0.7 + 0.35, 0.0, 1.0);
  let irisLit = irisAlbedo * (vec3<f32>(0.18, 0.20, 0.24) + vec3<f32>(1.05, 0.98, 0.90) * irisCaustic * 1.08);

  let scleraEdge = smoothstep(1.15, 2.1, u);
  let sclVor = eyeVoronoi(eyeUv * 18.0);
  let veinMask = (1.0 - smoothstep(0.0, 0.06, sclVor.y)) * scleraEdge * 0.24;
  let scleraCol = mix(aura.u_eyeScleraColor, aura.u_eyeScleraColor * vec3<f32>(1.0, 0.82, 0.78), scleraEdge * 0.35 + veinMask);
  let scleraWrap = clamp((dot(N, Lkey) + 0.38) / 1.38, 0.0, 1.0);
  let scleraLit = scleraCol * (vec3<f32>(0.18, 0.19, 0.22) + vec3<f32>(1.0, 0.96, 0.92) * scleraWrap * 0.88);

  let irisBlend = 1.0 - smoothstep(0.95, 1.04, u);
  let baseSurface = mix(scleraLit, irisLit, irisBlend);

  let meniscusY = -0.27 + eyeUv.x * eyeUv.x * 0.42;
  let menDelta = (eyeUv.y - meniscusY) / 0.032;
  let meniscusBand = exp(-(menDelta * menDelta)) * tearWetness * smoothstep(0.48, 0.18, abs(eyeUv.x));
  let coatN = normalize(corneaN + B * (meniscusBand * 0.48));

  let ndotvCoat = clamp(dot(coatN, V), 0.0, 1.0);
  let fresnel = corneaF0 + (1.0 - corneaF0) * pow(max(1.0 - ndotvCoat, 1e-4), 5.0);
  let H = normalize(Lkey + V);
  let corneaSpec = pow(max(dot(coatN, H), 1e-5), 420.0) * (1.8 + 1.4 * meniscusBand);
  let tearGlint = pow(max(dot(coatN, normalize(vec3<f32>(-0.25, 0.72, 0.65) + V)), 1e-5), 180.0) * meniscusBand * 1.35;

  let R = reflect(-V, coatN);
  let skyT = clamp(R.y * 0.5 + 0.5, 0.0, 1.0);
  let envRefl = mix(vec3<f32>(0.08, 0.09, 0.12), vec3<f32>(0.65, 0.76, 0.90), pow(max(skyT, 1e-4), 1.4));
  let wetFilm = mix(0.28 + 0.52 * tearWetness, 1.0, max(corneaMask, meniscusBand));

  let color = baseSurface * (1.0 - fresnel * wetFilm * 0.55)
    + (envRefl * fresnel * 0.85 + vec3<f32>(1.0, 0.98, 0.95) * (corneaSpec + tearGlint)) * wetFilm;

  return vec4<f32>(max(color, vec3<f32>(0.0)), 1.0);
}
`;

export function createRealisticEyeShaderSpec(options: RealisticEyeOptions = {}): CharacterRealismShaderSpec {
  const n = normalizeRealisticEyeOptions(options);
  const uniforms: Readonly<Record<string, CharacterUniformSpec>> = Object.freeze({
    u_eyeIrisColor: Object.freeze({ type: "vec3" as const, value: [...n.irisColor] }),
    u_eyeLimbusColor: Object.freeze({ type: "vec3" as const, value: [...n.limbusColor] }),
    u_eyeScleraColor: Object.freeze({ type: "vec3" as const, value: [...n.scleraColor] }),
    // [pupilDilation, corneaIor, irisDepthMm, tearWetness]
    u_eyeParams0: Object.freeze({
      type: "vec4" as const,
      value: [n.pupilDilation, n.corneaIor, n.irisDepthMm, n.tearWetness]
    }),
    // [proceduralIris, irisRadiusUv, corneaF0, 0]
    u_eyeParams1: Object.freeze({
      type: "vec4" as const,
      value: [n.proceduralIris ? 1 : 0, n.irisRadiusUv, n.corneaF0, 0]
    })
  });

  const glsl = Object.freeze({ vertex: SHARED_CHARACTER_VERTEX_GLSL, fragment: REALISTIC_EYE_FRAGMENT_GLSL });
  return Object.freeze({
    id: "realistic-eye",
    glsl,
    standaloneGlsl: buildStandaloneMaterialGlsl(glsl, uniforms),
    wgsl: Object.freeze({ vertex: SHARED_CHARACTER_VERTEX_WGSL, fragment: REALISTIC_EYE_FRAGMENT_WGSL }),
    uniforms,
    transparent: false,
    depthWrite: true,
    doubleSided: false,
    metadata: Object.freeze({
      zeroTexture: true,
      proceduralIris: n.proceduralIris,
      pupilDilation: n.pupilDilation,
      corneaIor: n.corneaIor,
      corneaF0: Number(n.corneaF0.toFixed(6)),
      irisDepthMm: n.irisDepthMm,
      tearWetness: n.tearWetness,
      irisRadiusUv: n.irisRadiusUv
    })
  });
}

/* -------------------------------------------------------------------------- */
/* 4. Single-Pass Subsurface Scattering (Filament Wrapped + Backlighting)     */
/* -------------------------------------------------------------------------- */

export const SUBSURFACE_PRESETS: Readonly<Record<SubsurfacePreset, SubsurfacePresetProfile>> = Object.freeze({
  skin: Object.freeze({
    preset: "skin" as const,
    color: Object.freeze([0.58, 0.34, 0.24] as const),
    scatterColor: Object.freeze([0.88, 0.22, 0.11] as const),
    thickness: 0.65,
    distortion: 0.38,
    power: 2.6,
    scale: 0.95,
    wrap: 0.45,
    roughness: 0.42,
    f0: 0.028,
    screenSpaceDiffusion: true
  }),
  jade: Object.freeze({
    preset: "jade" as const,
    color: Object.freeze([0.14, 0.46, 0.28] as const),
    scatterColor: Object.freeze([0.18, 0.78, 0.42] as const),
    thickness: 1.45,
    distortion: 0.55,
    power: 3.2,
    scale: 1.35,
    wrap: 0.52,
    roughness: 0.18,
    f0: 0.055,
    screenSpaceDiffusion: false
  }),
  wax: Object.freeze({
    preset: "wax" as const,
    color: Object.freeze([0.82, 0.72, 0.52] as const),
    scatterColor: Object.freeze([0.96, 0.56, 0.20] as const),
    thickness: 1.10,
    distortion: 0.48,
    power: 2.2,
    scale: 1.25,
    wrap: 0.58,
    roughness: 0.36,
    f0: 0.036,
    screenSpaceDiffusion: false
  }),
  marble: Object.freeze({
    preset: "marble" as const,
    color: Object.freeze([0.84, 0.82, 0.78] as const),
    scatterColor: Object.freeze([0.76, 0.64, 0.52] as const),
    thickness: 2.20,
    distortion: 0.28,
    power: 3.8,
    scale: 0.62,
    wrap: 0.32,
    roughness: 0.22,
    f0: 0.044,
    screenSpaceDiffusion: false
  }),
  foliage: Object.freeze({
    preset: "foliage" as const,
    color: Object.freeze([0.16, 0.38, 0.10] as const),
    scatterColor: Object.freeze([0.48, 0.76, 0.12] as const),
    thickness: 0.28,
    distortion: 0.65,
    power: 2.0,
    scale: 1.55,
    wrap: 0.62,
    roughness: 0.46,
    f0: 0.040,
    screenSpaceDiffusion: false
  })
});

export function normalizeSubsurfaceOptions(options: SubsurfaceOptions = {}): NormalizedSubsurfaceOptions {
  const preset = options.preset ?? "skin";
  const profile = SUBSURFACE_PRESETS[preset];
  if (!profile) {
    throw new RangeError(
      `CharacterRealismShaders: unknown subsurface preset "${String(preset)}". Expected skin | jade | wax | marble | foliage.`
    );
  }
  const color = parseColorLinear(options.color, profile.color, "subsurface.color");
  const scatterColor = parseColorLinear(options.scatterColor, profile.scatterColor, "subsurface.scatterColor");
  const thickness = validateRange(options.thickness, profile.thickness, 0.01, 10, "subsurface.thickness");
  const distortion = validateRange(options.distortion, profile.distortion, 0, 2, "subsurface.distortion");
  const power = validateRange(options.power, profile.power, 0.5, 16, "subsurface.power");
  const scale = validateRange(options.scale, profile.scale, 0, 4, "subsurface.scale");
  const wrap = validateRange(options.wrap, profile.wrap, 0, 1, "subsurface.wrap");
  const roughness = validateRange(options.roughness, profile.roughness, 0.04, 1, "subsurface.roughness");
  const screenSpaceDiffusion = options.screenSpaceDiffusion ?? profile.screenSpaceDiffusion;

  return Object.freeze({
    preset,
    color,
    scatterColor,
    thickness,
    distortion,
    screenSpaceDiffusion,
    power,
    scale,
    wrap,
    roughness,
    f0: profile.f0
  });
}

/** CPU reference evaluation of Filament wrapped diffuse + view-dependent backlighting transmittance. */
export function evaluateSinglePassSubsurface(
  normal: readonly [number, number, number],
  lightDir: readonly [number, number, number],
  viewDir: readonly [number, number, number],
  options: SubsurfaceOptions = {}
): {
  readonly wrappedDiffuse: readonly [number, number, number];
  readonly backlighting: readonly [number, number, number];
  readonly total: readonly [number, number, number];
} {
  const n = normalizeSubsurfaceOptions(options);
  const N = normalizeVec3(normal, [0, 1, 0]);
  const L = normalizeVec3(lightDir, [0, 1, 0]);
  const V = normalizeVec3(viewDir, [0, 0, 1]);

  const ndotl = N[0] * L[0] + N[1] * L[1] + N[2] * L[2];
  const ndotlWrap = Math.min(1, Math.max(0, (ndotl + n.wrap) / ((1 + n.wrap) * (1 + n.wrap))));
  const denom = Math.max(n.wrap + 0.15, 0.2);
  const scatterBand = Math.exp(-((ndotl / denom) * (ndotl / denom))) * n.wrap * 0.45;

  const hBack = normalizeVec3([L[0] + N[0] * n.distortion, L[1] + N[1] * n.distortion, L[2] + N[2] * n.distortion], L);
  const vDotH = Math.min(1, Math.max(0, -(V[0] * hBack[0] + V[1] * hBack[1] + V[2] * hBack[2])));
  const backLobe = Math.pow(Math.max(vDotH, 0), n.power) * n.scale;

  const wrappedDiffuse: [number, number, number] = [0, 0, 0];
  const backlighting: [number, number, number] = [0, 0, 0];
  const total: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c += 1) {
    const alb = n.color[c]!;
    const sc = n.scatterColor[c]!;
    const atten = Math.exp(-n.thickness * (1 - Math.min(sc, 0.99)) * 0.85);
    wrappedDiffuse[c] = alb * ndotlWrap + sc * alb * scatterBand;
    backlighting[c] = backLobe * atten * sc;
    total[c] = wrappedDiffuse[c]! + backlighting[c]!;
  }

  return Object.freeze({
    wrappedDiffuse: Object.freeze(wrappedDiffuse),
    backlighting: Object.freeze(backlighting),
    total: Object.freeze(total)
  });
}

const SUBSURFACE_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec2 vUv;
out vec4 outColor;

const float SSS_PI = 3.141592653589793;

float sssD_GGX(float ndoth, float alpha) {
  float a2 = alpha * alpha;
  float denom = ndoth * ndoth * (a2 - 1.0) + 1.0;
  return a2 / max(SSS_PI * denom * denom, 1e-5);
}

float sssV_SmithGGX(float ndotv, float ndotl, float alpha) {
  float a2 = alpha * alpha;
  float gv = ndotl * sqrt(ndotv * ndotv * (1.0 - a2) + a2);
  float gl = ndotv * sqrt(ndotl * ndotl * (1.0 - a2) + a2);
  return 0.5 / max(gv + gl, 1e-4);
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(vec3(0.45, 0.74, 0.50));
  vec3 Lback = normalize(vec3(-0.48, 0.36, -0.80));

  float thickness = u_sssParams0.x;
  float distortion = u_sssParams0.y;
  float power = u_sssParams0.z;
  float scale = u_sssParams0.w;
  float wrap = u_sssParams1.x;
  float roughness = u_sssParams1.y;
  float f0 = u_sssParams1.z;

  // Filament energy-conserving wrapped diffuse + terminator scatter band
  float ndotl = dot(N, L);
  float ndotlWrap = clamp((ndotl + wrap) / ((1.0 + wrap) * (1.0 + wrap)), 0.0, 1.0);
  float termD = ndotl / max(wrap + 0.15, 0.2);
  float scatterBand = exp(-(termD * termD)) * wrap * 0.45;
  vec3 wrappedDiffuse = u_sssBaseColor * ndotlWrap + u_sssScatterColor * u_sssBaseColor * scatterBand;

  // Barre-Brisebois / Filament view-dependent backlighting transmittance
  vec3 atten = exp(-thickness * (vec3(1.0) - min(u_sssScatterColor, vec3(0.99))) * 0.85);
  vec3 HbackKey = normalize(L + N * distortion);
  vec3 HbackRim = normalize(Lback + N * distortion);
  float vdhKey = clamp(dot(V, -HbackKey), 0.0, 1.0);
  float vdhRim = clamp(dot(V, -HbackRim), 0.0, 1.0);
  vec3 backTransmittance = (pow(max(vdhKey, 1e-4), power) * 0.65 + pow(max(vdhRim, 1e-4), power) * 0.85)
    * scale * atten * u_sssScatterColor;

  // Achromatic dielectric GGX specular lobe
  vec3 H = normalize(L + V);
  float ndotv = max(dot(N, V), 1e-4);
  float ndotlPos = max(ndotl, 0.0);
  float ndoth = max(dot(N, H), 0.0);
  float vdoth = clamp(dot(V, H), 0.0, 1.0);
  float alpha = roughness * roughness;
  float D = sssD_GGX(ndoth, alpha);
  float Vis = sssV_SmithGGX(ndotv, max(ndotlPos, 1e-4), alpha);
  float F = f0 + (1.0 - f0) * pow(max(1.0 - vdoth, 1e-4), 5.0);
  vec3 specular = vec3(D * Vis * F * ndotlPos);

  vec3 hemi = mix(vec3(0.08, 0.08, 0.10), vec3(0.32, 0.36, 0.42), clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 ambient = u_sssBaseColor * hemi + u_sssScatterColor * u_sssBaseColor * 0.08;
  vec3 color = ambient + wrappedDiffuse * vec3(1.02, 0.96, 0.90) + backTransmittance + specular;

  outColor = vec4(max(color, vec3(0.0)), 1.0);
}
`;

const SUBSURFACE_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct CharacterVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};

const SSS_PI: f32 = 3.141592653589793;

fn sssD_GGX(ndoth: f32, alpha: f32) -> f32 {
  let a2 = alpha * alpha;
  let denom = ndoth * ndoth * (a2 - 1.0) + 1.0;
  return a2 / max(SSS_PI * denom * denom, 1e-5);
}

fn sssV_SmithGGX(ndotv: f32, ndotl: f32, alpha: f32) -> f32 {
  let a2 = alpha * alpha;
  let gv = ndotl * sqrt(ndotv * ndotv * (1.0 - a2) + a2);
  let gl = ndotv * sqrt(ndotl * ndotl * (1.0 - a2) + a2);
  return 0.5 / max(gv + gl, 1e-4);
}

@fragment fn fs_main(input: CharacterVertexOutput) -> @location(0) vec4<f32> {
  let N = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);
  let L = normalize(vec3<f32>(0.45, 0.74, 0.50));
  let Lback = normalize(vec3<f32>(-0.48, 0.36, -0.80));

  let thickness = aura.u_sssParams0.x;
  let distortion = aura.u_sssParams0.y;
  let power = aura.u_sssParams0.z;
  let scale = aura.u_sssParams0.w;
  let wrap = aura.u_sssParams1.x;
  let roughness = aura.u_sssParams1.y;
  let f0 = aura.u_sssParams1.z;

  let ndotl = dot(N, L);
  let ndotlWrap = clamp((ndotl + wrap) / ((1.0 + wrap) * (1.0 + wrap)), 0.0, 1.0);
  let termD = ndotl / max(wrap + 0.15, 0.2);
  let scatterBand = exp(-(termD * termD)) * wrap * 0.45;
  let wrappedDiffuse = aura.u_sssBaseColor * ndotlWrap + aura.u_sssScatterColor * aura.u_sssBaseColor * scatterBand;

  let atten = exp(-thickness * (vec3<f32>(1.0) - min(aura.u_sssScatterColor, vec3<f32>(0.99))) * 0.85);
  let HbackKey = normalize(L + N * distortion);
  let HbackRim = normalize(Lback + N * distortion);
  let vdhKey = clamp(dot(V, -HbackKey), 0.0, 1.0);
  let vdhRim = clamp(dot(V, -HbackRim), 0.0, 1.0);
  let backTransmittance = (pow(max(vdhKey, 1e-4), power) * 0.65 + pow(max(vdhRim, 1e-4), power) * 0.85)
    * scale * atten * aura.u_sssScatterColor;

  let H = normalize(L + V);
  let ndotv = max(dot(N, V), 1e-4);
  let ndotlPos = max(ndotl, 0.0);
  let ndoth = max(dot(N, H), 0.0);
  let vdoth = clamp(dot(V, H), 0.0, 1.0);
  let alpha = roughness * roughness;
  let D = sssD_GGX(ndoth, alpha);
  let Vis = sssV_SmithGGX(ndotv, max(ndotlPos, 1e-4), alpha);
  let F = f0 + (1.0 - f0) * pow(max(1.0 - vdoth, 1e-4), 5.0);
  let specular = vec3<f32>(D * Vis * F * ndotlPos);

  let hemi = mix(vec3<f32>(0.08, 0.08, 0.10), vec3<f32>(0.32, 0.36, 0.42), clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  let ambient = aura.u_sssBaseColor * hemi + aura.u_sssScatterColor * aura.u_sssBaseColor * 0.08;
  let color = ambient + wrappedDiffuse * vec3<f32>(1.02, 0.96, 0.90) + backTransmittance + specular;

  return vec4<f32>(max(color, vec3<f32>(0.0)), 1.0);
}
`;

export function createSubsurfaceShaderSpec(options: SubsurfaceOptions = {}): CharacterRealismShaderSpec {
  const n = normalizeSubsurfaceOptions(options);
  const uniforms: Readonly<Record<string, CharacterUniformSpec>> = Object.freeze({
    u_sssBaseColor: Object.freeze({ type: "vec3" as const, value: [...n.color] }),
    u_sssScatterColor: Object.freeze({ type: "vec3" as const, value: [...n.scatterColor] }),
    // [thickness, distortion, power, scale]
    u_sssParams0: Object.freeze({ type: "vec4" as const, value: [n.thickness, n.distortion, n.power, n.scale] }),
    // [wrap, roughness, f0, screenSpaceDiffusion]
    u_sssParams1: Object.freeze({
      type: "vec4" as const,
      value: [n.wrap, n.roughness, n.f0, n.screenSpaceDiffusion ? 1 : 0]
    })
  });

  const glsl = Object.freeze({ vertex: SHARED_CHARACTER_VERTEX_GLSL, fragment: SUBSURFACE_FRAGMENT_GLSL });
  return Object.freeze({
    id: "subsurface",
    glsl,
    standaloneGlsl: buildStandaloneMaterialGlsl(glsl, uniforms),
    wgsl: Object.freeze({ vertex: SHARED_CHARACTER_VERTEX_WGSL, fragment: SUBSURFACE_FRAGMENT_WGSL }),
    uniforms,
    transparent: false,
    depthWrite: true,
    doubleSided: n.preset === "foliage",
    metadata: Object.freeze({
      preset: n.preset,
      thickness: n.thickness,
      distortion: n.distortion,
      power: n.power,
      scale: n.scale,
      wrap: n.wrap,
      roughness: n.roughness,
      f0: n.f0,
      screenSpaceDiffusion: n.screenSpaceDiffusion
    })
  });
}

/* -------------------------------------------------------------------------- */
/* 5. Jimenez 2-Pass Separable Screen-Space SSS (Horizontal + Vertical)       */
/* -------------------------------------------------------------------------- */

const JIMENEZ_GAUSSIANS: readonly {
  readonly variance: number;
  readonly rgb: readonly [number, number, number];
}[] = Object.freeze([
  Object.freeze({ variance: 0.0064, rgb: Object.freeze([0.233, 0.455, 0.649] as const) }),
  Object.freeze({ variance: 0.0484, rgb: Object.freeze([0.100, 0.336, 0.344] as const) }),
  Object.freeze({ variance: 0.1870, rgb: Object.freeze([0.118, 0.198, 0.000] as const) }),
  Object.freeze({ variance: 0.5670, rgb: Object.freeze([0.113, 0.007, 0.007] as const) }),
  Object.freeze({ variance: 1.9900, rgb: Object.freeze([0.358, 0.004, 0.000] as const) }),
  Object.freeze({ variance: 7.4100, rgb: Object.freeze([0.078, 0.000, 0.000] as const) })
]);

function evaluateJimenezProfile(r: number, falloff: readonly [number, number, number]): [number, number, number] {
  const out: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c += 1) {
    const f = Math.max(falloff[c]!, 0.001);
    const rr = (r / f) * (r / f);
    let acc = 0;
    for (let g = 0; g < JIMENEZ_GAUSSIANS.length; g += 1) {
      const lobe = JIMENEZ_GAUSSIANS[g]!;
      const gauss = Math.exp(-rr / (2 * lobe.variance)) / Math.sqrt(TWO_PI * lobe.variance);
      acc += lobe.rgb[c]! * gauss;
    }
    out[c] = acc / f;
  }
  return out;
}

export function normalizeSeparableSSSOptions(options: SeparableSSSOptions = {}): NormalizedSeparableSSSOptions {
  const width = validateRange(options.width, 0.015, 0, 5.0, "separableSSS.width", true);
  const falloff = parseColorLinear(options.falloff, [1.0, 0.37, 0.30], "separableSSS.falloff", 4);
  const strength = parseColorLinear(options.strength, [0.48, 0.41, 0.28], "separableSSS.strength", 1);
  const depthThreshold = validateRange(options.depthThreshold, 0.04, 0.001, 2.0, "separableSSS.depthThreshold");
  const followSurface = options.followSurface ?? true;
  const fovDegrees = validateRange(options.fovDegrees, 50, 10, 140, "separableSSS.fovDegrees");
  const fovScale = 1.0 / Math.tan((fovDegrees * 0.5 * PI) / 180);

  return Object.freeze({
    width,
    falloff,
    strength,
    depthThreshold,
    followSurface,
    fovDegrees,
    fovScale
  });
}

/**
 * Computes Jimenez (2015) 11-tap importance-sampled symmetric 1D Gaussian skin diffusion
 * kernel. Per-channel weights `(R, G, B)` are strictly non-negative, symmetric, and sum
 * to exactly `1.0` for every channel before and after `strength` blending.
 */
export function computeSeparableSSSKernel(
  options: SeparableSSSOptions = {},
  tapCount = 11
): readonly SeparableSSSKernelTap[] {
  const n = normalizeSeparableSSSOptions(options);
  if (!Number.isInteger(tapCount) || tapCount < 5 || tapCount > 25 || tapCount % 2 === 0) {
    throw new RangeError(`CharacterRealismShaders: separableSSS tapCount must be an odd integer in [5, 25], got ${tapCount}.`);
  }
  const range = 3.0;
  const half = (tapCount - 1) / 2;
  const offsets: number[] = [];
  for (let i = 0; i < tapCount; i += 1) {
    const u = (i - half) / half; // [-1, 1]
    const sign = u < 0 ? -1 : u > 0 ? 1 : 0;
    offsets.push(sign * u * u * range);
  }

  const rawWeights: [number, number, number][] = [];
  const sums: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < tapCount; i += 1) {
    const o = offsets[i]!;
    const left = i === 0 ? o - (offsets[1]! - o) : offsets[i - 1]!;
    const right = i === tapCount - 1 ? o + (o - offsets[i - 1]!) : offsets[i + 1]!;
    const area = Math.max(0.5 * (right - left), 1e-6);
    const p = evaluateJimenezProfile(Math.abs(o), n.falloff);
    const w: [number, number, number] = [p[0] * area, p[1] * area, p[2] * area];
    rawWeights.push(w);
    sums[0] += w[0];
    sums[1] += w[1];
    sums[2] += w[2];
  }

  const taps: SeparableSSSKernelTap[] = [];
  for (let i = 0; i < tapCount; i += 1) {
    const rw = rawWeights[i]!;
    const isCenter = i === half;
    const normR = sums[0] > 0 ? rw[0] / sums[0] : (isCenter ? 1 : 0);
    const normG = sums[1] > 0 ? rw[1] / sums[1] : (isCenter ? 1 : 0);
    const normB = sums[2] > 0 ? rw[2] / sums[2] : (isCenter ? 1 : 0);

    const wR = isCenter ? (1 - n.strength[0]) + n.strength[0] * normR : n.strength[0] * normR;
    const wG = isCenter ? (1 - n.strength[1]) + n.strength[1] * normG : n.strength[1] * normG;
    const wB = isCenter ? (1 - n.strength[2]) + n.strength[2] * normB : n.strength[2] * normB;

    taps.push(Object.freeze({
      weight: Object.freeze([wR, wG, wB] as const),
      offset: offsets[i]!
    }));
  }

  return Object.freeze(taps);
}

/**
 * Packs a horizontal `[1, 0]` or vertical `[0, 1]` Jimenez 2-pass SSS descriptor into
 * eight `vec4` uniforms matching both GLSL ES 3.00 and WebGPU `runWebGPUFullscreenPass` (`values[1..8]`).
 */
export function buildSeparableSSSUniforms(
  options: SeparableSSSOptions = {},
  direction: readonly [number, number] = [1, 0]
): Readonly<Record<string, readonly number[]>> {
  const n = normalizeSeparableSSSOptions(options);
  const kernel = computeSeparableSSSKernel(n, 11);
  // Symmetric 11-tap kernel: center = index 5, positive pairs = indices 6..10
  const c = kernel[5]!;
  const p1 = kernel[6]!;
  const p2 = kernel[7]!;
  const p3 = kernel[8]!;
  const p4 = kernel[9]!;
  const p5 = kernel[10]!;

  return Object.freeze({
    // [dirX, dirY, width, depthThreshold]
    u_sssParams: Object.freeze([direction[0], direction[1], n.width, n.depthThreshold]),
    // [followSurface, pairCount, fovScale, 0]
    u_sssFlags: Object.freeze([n.followSurface ? 1 : 0, 5, n.fovScale, 0]),
    u_sssKernel0: Object.freeze([c.weight[0], c.weight[1], c.weight[2], 0]),
    u_sssKernel1: Object.freeze([p1.weight[0], p1.weight[1], p1.weight[2], p1.offset]),
    u_sssKernel2: Object.freeze([p2.weight[0], p2.weight[1], p2.weight[2], p2.offset]),
    u_sssKernel3: Object.freeze([p3.weight[0], p3.weight[1], p3.weight[2], p3.offset]),
    u_sssKernel4: Object.freeze([p4.weight[0], p4.weight[1], p4.weight[2], p4.offset]),
    u_sssKernel5: Object.freeze([p5.weight[0], p5.weight[1], p5.weight[2], p5.offset])
  });
}

const STANDALONE_SSS_POST_PRELUDE = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D u_color;
uniform sampler2D u_depthLinear;
uniform vec2 u_texelSize;
uniform float u_time;
in vec2 v_uv;
out vec4 outColor;
`;

export const SEPARABLE_SSS_GLSL_BODY = /* glsl */ `
uniform vec4 u_sssParams;  // [dirX, dirY, sssWidth, depthThreshold]
uniform vec4 u_sssFlags;   // [followSurface, pairCount, fovScale, 0]
uniform vec4 u_sssKernel0; // center [wR, wG, wB, 0]
uniform vec4 u_sssKernel1; // pair 1 [wR, wG, wB, offset]
uniform vec4 u_sssKernel2; // pair 2 [wR, wG, wB, offset]
uniform vec4 u_sssKernel3; // pair 3 [wR, wG, wB, offset]
uniform vec4 u_sssKernel4; // pair 4 [wR, wG, wB, offset]
uniform vec4 u_sssKernel5; // pair 5 [wR, wG, wB, offset]

float sssReadDepth(vec2 uv) {
  ivec2 sz = textureSize(u_depthLinear, 0);
  ivec2 p = clamp(ivec2(uv * vec2(sz)), ivec2(0), max(sz - ivec2(1), ivec2(0)));
  return texelFetch(u_depthLinear, p, 0).r;
}

vec3 sssAccumPair(vec2 uv, vec2 stepUv, vec4 tap, vec3 centerColor, float centerDepth, float depthThreshold, float followSurface) {
  vec2 delta = stepUv * tap.w;
  vec2 uvPlus = clamp(uv + delta, vec2(0.001), vec2(0.999));
  vec2 uvMinus = clamp(uv - delta, vec2(0.001), vec2(0.999));

  vec3 cPlus = texture(u_color, uvPlus).rgb;
  vec3 cMinus = texture(u_color, uvMinus).rgb;
  float zPlus = sssReadDepth(uvPlus);
  float zMinus = sssReadDepth(uvMinus);

  float dzScale = mix(1.0, 0.72, followSurface);
  float sPlus = clamp(abs(centerDepth - zPlus) * dzScale / max(depthThreshold, 1e-4), 0.0, 1.0);
  float sMinus = clamp(abs(centerDepth - zMinus) * dzScale / max(depthThreshold, 1e-4), 0.0, 1.0);

  vec3 safePlus = mix(cPlus, centerColor, sPlus);
  vec3 safeMinus = mix(cMinus, centerColor, sMinus);
  return tap.rgb * (safePlus + safeMinus);
}

void main() {
  vec4 src = texture(u_color, v_uv);
  float centerDepth = sssReadDepth(v_uv);
  if (centerDepth <= 0.0001 || centerDepth >= 1e29) {
    outColor = src;
    return;
  }

  vec2 dir = u_sssParams.xy;
  float sssWidth = u_sssParams.z;
  float depthThreshold = u_sssParams.w;
  float followSurface = u_sssFlags.x;
  float fovScale = u_sssFlags.z;

  // Perspective-foreshortened diffusion step in UV space
  vec2 tx = max(u_texelSize, vec2(1.0 / 4096.0));
  float aspect = tx.x / max(tx.y, 1e-6);
  float scale = min((sssWidth * fovScale) / max(centerDepth, 0.05), 0.08);
  vec2 stepUv = vec2(dir.x * aspect, dir.y) * scale;

  vec3 accum = src.rgb * u_sssKernel0.rgb;
  accum += sssAccumPair(v_uv, stepUv, u_sssKernel1, src.rgb, centerDepth, depthThreshold, followSurface);
  accum += sssAccumPair(v_uv, stepUv, u_sssKernel2, src.rgb, centerDepth, depthThreshold, followSurface);
  accum += sssAccumPair(v_uv, stepUv, u_sssKernel3, src.rgb, centerDepth, depthThreshold, followSurface);
  accum += sssAccumPair(v_uv, stepUv, u_sssKernel4, src.rgb, centerDepth, depthThreshold, followSurface);
  accum += sssAccumPair(v_uv, stepUv, u_sssKernel5, src.rgb, centerDepth, depthThreshold, followSurface);

  outColor = vec4(max(accum, vec3(0.0)), src.a);
}
`;

export const SEPARABLE_SSS_GLSL = `${STANDALONE_SSS_POST_PRELUDE}${SEPARABLE_SSS_GLSL_BODY}`;

export const SEPARABLE_SSS_WGSL = /* wgsl */ `
struct SeparableSSSUniforms {
  // [0]=(texelX, texelY, time, 0), [1]=u_sssParams, [2]=u_sssFlags, [3..8]=u_sssKernel0..5
  values: array<vec4<f32>, 9>,
};
@group(0) @binding(0) var<uniform> u_pass: SeparableSSSUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;

fn sssReadDepth(uv: vec2<f32>) -> f32 {
  let sz = vec2<i32>(textureDimensions(u_depthLinear, 0));
  let p = clamp(vec2<i32>(uv * vec2<f32>(sz)), vec2<i32>(0), max(sz - vec2<i32>(1), vec2<i32>(0)));
  return textureLoad(u_depthLinear, p, 0).r;
}

fn sssAccumPair(
  uv: vec2<f32>,
  stepUv: vec2<f32>,
  tap: vec4<f32>,
  centerColor: vec3<f32>,
  centerDepth: f32,
  depthThreshold: f32,
  followSurface: f32
) -> vec3<f32> {
  let delta = stepUv * tap.w;
  let uvPlus = clamp(uv + delta, vec2<f32>(0.001), vec2<f32>(0.999));
  let uvMinus = clamp(uv - delta, vec2<f32>(0.001), vec2<f32>(0.999));

  let cPlus = textureSampleLevel(u_color, u_sampler, uvPlus, 0.0).rgb;
  let cMinus = textureSampleLevel(u_color, u_sampler, uvMinus, 0.0).rgb;
  let zPlus = sssReadDepth(uvPlus);
  let zMinus = sssReadDepth(uvMinus);

  let dzScale = mix(1.0, 0.72, followSurface);
  let sPlus = clamp(abs(centerDepth - zPlus) * dzScale / max(depthThreshold, 1e-4), 0.0, 1.0);
  let sMinus = clamp(abs(centerDepth - zMinus) * dzScale / max(depthThreshold, 1e-4), 0.0, 1.0);

  let safePlus = mix(cPlus, centerColor, sPlus);
  let safeMinus = mix(cMinus, centerColor, sMinus);
  return tap.rgb * (safePlus + safeMinus);
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let src = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let centerDepth = sssReadDepth(uv);
  if (centerDepth <= 0.0001 || centerDepth >= 1e29) {
    return src;
  }

  let tx = max(u_pass.values[0].xy, vec2<f32>(1.0 / 4096.0));
  let params = u_pass.values[1];
  let flags = u_pass.values[2];

  let dir = params.xy;
  let sssWidth = params.z;
  let depthThreshold = params.w;
  let followSurface = flags.x;
  let fovScale = flags.z;

  let aspect = tx.x / max(tx.y, 1e-6);
  let scale = min((sssWidth * fovScale) / max(centerDepth, 0.05), 0.08);
  let stepUv = vec2<f32>(dir.x * aspect, dir.y) * scale;

  var accum = src.rgb * u_pass.values[3].rgb;
  accum = accum + sssAccumPair(uv, stepUv, u_pass.values[4], src.rgb, centerDepth, depthThreshold, followSurface);
  accum = accum + sssAccumPair(uv, stepUv, u_pass.values[5], src.rgb, centerDepth, depthThreshold, followSurface);
  accum = accum + sssAccumPair(uv, stepUv, u_pass.values[6], src.rgb, centerDepth, depthThreshold, followSurface);
  accum = accum + sssAccumPair(uv, stepUv, u_pass.values[7], src.rgb, centerDepth, depthThreshold, followSurface);
  accum = accum + sssAccumPair(uv, stepUv, u_pass.values[8], src.rgb, centerDepth, depthThreshold, followSurface);

  return vec4<f32>(max(accum, vec3<f32>(0.0)), src.a);
}
`;

export function createSeparableSSSPass(options: SeparableSSSOptions = {}): SeparableSSSPassDescriptor {
  const normalized = normalizeSeparableSSSOptions(options);
  const kernel = computeSeparableSSSKernel(normalized, 11);
  const inputs = Object.freeze(["color", "depth"] as const);

  const horizontal: SeparableSSSDirectionPassDescriptor = Object.freeze({
    id: "separable-sss-horizontal" as const,
    axis: "horizontal" as const,
    direction: Object.freeze([1, 0] as const),
    order: "before-tonemap" as const,
    inputs,
    glsl: SEPARABLE_SSS_GLSL,
    fragmentBodyGlsl: SEPARABLE_SSS_GLSL_BODY,
    wgsl: SEPARABLE_SSS_WGSL,
    uniforms: buildSeparableSSSUniforms(normalized, [1, 0]),
    kernel
  });

  const vertical: SeparableSSSDirectionPassDescriptor = Object.freeze({
    id: "separable-sss-vertical" as const,
    axis: "vertical" as const,
    direction: Object.freeze([0, 1] as const),
    order: "before-tonemap" as const,
    inputs,
    glsl: SEPARABLE_SSS_GLSL,
    fragmentBodyGlsl: SEPARABLE_SSS_GLSL_BODY,
    wgsl: SEPARABLE_SSS_WGSL,
    uniforms: buildSeparableSSSUniforms(normalized, [0, 1]),
    kernel
  });

  return Object.freeze({
    id: "separable-sss",
    order: "before-tonemap",
    inputs,
    horizontal,
    vertical,
    passes: Object.freeze([horizontal, vertical] as const),
    kernel,
    options: normalized
  });
}

/* -------------------------------------------------------------------------- */
/* 6. Charlie Microfiber Velvet Sheen (Estevez-Kulla NDF + Neubelt V)         */
/* -------------------------------------------------------------------------- */

/**
 * Estevez & Kulla (2017) Charlie sheen Normal Distribution Function:
 * `D_Charlie(r, NoH) = ((2 + 1/r) * sin(theta_h)^(1/r)) / (2 * PI)`.
 */
export function evaluateCharlieNdf(fuzzRoughness: number, nDotH: number): number {
  const r = validateRange(fuzzRoughness, 0.42, 0.05, 1.0, "fuzzRoughness");
  const cosH = Math.min(1, Math.max(0, nDotH));
  const invR = 1.0 / r;
  const sin2H = Math.max(1.0 - cosH * cosH, 0.0078125);
  return ((2.0 + invR) * Math.pow(sin2H, invR * 0.5)) / TWO_PI;
}

/**
 * Neubelt & Pettineo (2013) smooth sheen visibility term:
 * `V_Neubelt(NoV, NoL) = 1 / (4 * (NoL + NoV - NoL * NoV))`.
 */
export function evaluateNeubeltVisibility(nDotV: number, nDotL: number): number {
  const nv = Math.min(1, Math.max(0, nDotV));
  const nl = Math.min(1, Math.max(0, nDotL));
  return 1.0 / Math.max(4.0 * (nl + nv - nl * nv), 1e-4);
}

/** Full Charlie sheen specular BRDF evaluation `sheenColor * D_Charlie * V_Neubelt`. */
export function evaluateCharlieSheenBrdf(
  fuzzRoughness: number,
  nDotV: number,
  nDotL: number,
  nDotH: number,
  sheenColor: readonly [number, number, number]
): readonly [number, number, number] {
  const d = evaluateCharlieNdf(fuzzRoughness, nDotH);
  const v = evaluateNeubeltVisibility(nDotV, nDotL);
  const dv = d * v;
  return Object.freeze([sheenColor[0] * dv, sheenColor[1] * dv, sheenColor[2] * dv] as const);
}

export function normalizeVelvetOptions(options: VelvetOptions = {}): NormalizedVelvetOptions {
  const color = parseColorLinear(options.color, [0.044, 0.003, 0.023], "velvet.color");
  const sheenColor = parseColorLinear(options.sheenColor, [0.694, 0.258, 0.485], "velvet.sheenColor");
  const fuzzRoughness = validateRange(options.fuzzRoughness, 0.42, 0.05, 1.0, "velvet.fuzzRoughness");
  const subsurface = validateRange(options.subsurface, 0.22, 0, 1, "velvet.subsurface");
  const sheenWeight = validateRange(options.sheenWeight, 1.0, 0, 2, "velvet.sheenWeight");
  const baseRoughness = validateRange(options.baseRoughness, 0.85, 0.1, 1.0, "velvet.baseRoughness");

  return Object.freeze({
    color,
    sheenColor,
    fuzzRoughness,
    subsurface,
    sheenWeight,
    baseRoughness
  });
}

const VELVET_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec2 vUv;
out vec4 outColor;

const float VELVET_TWO_PI = 6.283185307179586;

float velHash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}

float velNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(velHash21(i), velHash21(i + vec2(1.0, 0.0)), u.x),
    mix(velHash21(i + vec2(0.0, 1.0)), velHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

// Estevez & Kulla (2017) Charlie sheen NDF
float velD_Charlie(float fuzzRoughness, float ndoth) {
  float invR = 1.0 / clamp(fuzzRoughness, 0.05, 1.0);
  float sin2h = max(1.0 - ndoth * ndoth, 0.0078125);
  return (2.0 + invR) * pow(sin2h, invR * 0.5) / VELVET_TWO_PI;
}

// Neubelt & Pettineo (2013) sheen visibility term
float velV_Neubelt(float ndotv, float ndotl) {
  return 1.0 / max(4.0 * (ndotl + ndotv - ndotl * ndotv), 1e-4);
}

// Analytic directional albedo approximation for glTF KHR_materials_sheen energy conservation
float velSheenAlbedo(float cosTheta, float roughness) {
  float c = clamp(1.0 - cosTheta, 0.0, 1.0);
  return clamp((0.12 + 0.58 * pow(max(c, 1e-4), 2.6)) * mix(1.0, 0.65, roughness), 0.0, 0.92);
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 upRef = abs(N.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 T = normalize(cross(upRef, N));
  vec3 B = cross(N, T);

  float fuzzRoughness = u_velvetParams.x;
  float subsurface = u_velvetParams.y;
  float sheenWeight = u_velvetParams.z;
  float baseRoughness = u_velvetParams.w;

  // Fine procedural microfiber nap perturbation (velvet / felt / baize / moss pile)
  float napA = velNoise2(vUv * 68.0);
  float napB = velNoise2(vUv * 145.0 + vec2(7.3, 19.1));
  vec3 microN = normalize(N + (T * (napA - 0.5) + B * (napB - 0.5)) * 0.14);

  vec3 L = normalize(vec3(0.45, 0.76, 0.47));
  vec3 H = normalize(L + V);
  float ndotv = clamp(dot(microN, V), 1e-4, 1.0);
  float ndotl = dot(microN, L);
  float ndotlPos = max(ndotl, 0.0);
  float ndoth = clamp(dot(microN, H), 0.0, 1.0);

  // Estevez-Kulla Charlie NDF + Neubelt visibility
  float D = velD_Charlie(fuzzRoughness, ndoth);
  float Vis = velV_Neubelt(ndotv, max(ndotlPos, 1e-4));
  vec3 sheenSpec = u_velvetSheenColor * (D * Vis * ndotlPos * sheenWeight);

  // Energy-conserving albedo scaling under microfiber sheen layer
  float maxSheen = max(u_velvetSheenColor.r, max(u_velvetSheenColor.g, u_velvetSheenColor.b));
  float eV = velSheenAlbedo(ndotv, fuzzRoughness);
  float eL = velSheenAlbedo(ndotlPos, fuzzRoughness);
  float albedoScale = clamp(1.0 - maxSheen * max(eV, eL) * min(sheenWeight, 1.0), 0.08, 1.0);

  // Wrapped microfiber subsurface diffuse + Oren-Nayar roughness softening
  float wrap = subsurface * 0.55;
  float wrappedNdotL = clamp((ndotl + wrap) / (1.0 + wrap), 0.0, 1.0);
  vec3 diffColor = u_velvetColor * (0.90 + 0.20 * napA);
  vec3 hemi = mix(vec3(0.08, 0.08, 0.10), vec3(0.32, 0.36, 0.44), clamp(microN.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 diffuse = diffColor * albedoScale * (hemi + vec3(1.0, 0.96, 0.92) * wrappedNdotL * (0.72 + 0.22 * baseRoughness));

  // Ambient grazing microfiber rim glow (environment sheen integral)
  vec3 envSheen = u_velvetSheenColor * eV * sheenWeight * 0.42;

  vec3 color = diffuse + sheenSpec + envSheen;
  outColor = vec4(max(color, vec3(0.0)), 1.0);
}
`;

const VELVET_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct CharacterVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};

const VELVET_TWO_PI: f32 = 6.283185307179586;

fn velHash21(p0: vec2<f32>) -> f32 {
  var p = fract(p0 * vec2<f32>(127.1, 311.7));
  p = p + vec2<f32>(dot(p, p + vec2<f32>(34.5)));
  return fract(p.x * p.y);
}

fn velNoise2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(velHash21(i), velHash21(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(velHash21(i + vec2<f32>(0.0, 1.0)), velHash21(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}

fn velD_Charlie(fuzzRoughness: f32, ndoth: f32) -> f32 {
  let invR = 1.0 / clamp(fuzzRoughness, 0.05, 1.0);
  let sin2h = max(1.0 - ndoth * ndoth, 0.0078125);
  return (2.0 + invR) * pow(sin2h, invR * 0.5) / VELVET_TWO_PI;
}

fn velV_Neubelt(ndotv: f32, ndotl: f32) -> f32 {
  return 1.0 / max(4.0 * (ndotl + ndotv - ndotl * ndotv), 1e-4);
}

fn velSheenAlbedo(cosTheta: f32, roughness: f32) -> f32 {
  let c = clamp(1.0 - cosTheta, 0.0, 1.0);
  return clamp((0.12 + 0.58 * pow(max(c, 1e-4), 2.6)) * mix(1.0, 0.65, roughness), 0.0, 0.92);
}

@fragment fn fs_main(input: CharacterVertexOutput) -> @location(0) vec4<f32> {
  let N = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);
  let upRef = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(N.y) < 0.95);
  let T = normalize(cross(upRef, N));
  let B = cross(N, T);

  let fuzzRoughness = aura.u_velvetParams.x;
  let subsurface = aura.u_velvetParams.y;
  let sheenWeight = aura.u_velvetParams.z;
  let baseRoughness = aura.u_velvetParams.w;

  let napA = velNoise2(input.vUv * 68.0);
  let napB = velNoise2(input.vUv * 145.0 + vec2<f32>(7.3, 19.1));
  let microN = normalize(N + (T * (napA - 0.5) + B * (napB - 0.5)) * 0.14);

  let L = normalize(vec3<f32>(0.45, 0.76, 0.47));
  let H = normalize(L + V);
  let ndotv = clamp(dot(microN, V), 1e-4, 1.0);
  let ndotl = dot(microN, L);
  let ndotlPos = max(ndotl, 0.0);
  let ndoth = clamp(dot(microN, H), 0.0, 1.0);

  let D = velD_Charlie(fuzzRoughness, ndoth);
  let Vis = velV_Neubelt(ndotv, max(ndotlPos, 1e-4));
  let sheenSpec = aura.u_velvetSheenColor * (D * Vis * ndotlPos * sheenWeight);

  let maxSheen = max(aura.u_velvetSheenColor.r, max(aura.u_velvetSheenColor.g, aura.u_velvetSheenColor.b));
  let eV = velSheenAlbedo(ndotv, fuzzRoughness);
  let eL = velSheenAlbedo(ndotlPos, fuzzRoughness);
  let albedoScale = clamp(1.0 - maxSheen * max(eV, eL) * min(sheenWeight, 1.0), 0.08, 1.0);

  let wrap = subsurface * 0.55;
  let wrappedNdotL = clamp((ndotl + wrap) / (1.0 + wrap), 0.0, 1.0);
  let diffColor = aura.u_velvetColor * (0.90 + 0.20 * napA);
  let hemi = mix(vec3<f32>(0.08, 0.08, 0.10), vec3<f32>(0.32, 0.36, 0.44), clamp(microN.y * 0.5 + 0.5, 0.0, 1.0));
  let diffuse = diffColor * albedoScale * (hemi + vec3<f32>(1.0, 0.96, 0.92) * wrappedNdotL * (0.72 + 0.22 * baseRoughness));

  let envSheen = aura.u_velvetSheenColor * eV * sheenWeight * 0.42;

  let color = diffuse + sheenSpec + envSheen;
  return vec4<f32>(max(color, vec3<f32>(0.0)), 1.0);
}
`;

export function createVelvetShaderSpec(options: VelvetOptions = {}): CharacterRealismShaderSpec {
  const n = normalizeVelvetOptions(options);
  const uniforms: Readonly<Record<string, CharacterUniformSpec>> = Object.freeze({
    u_velvetColor: Object.freeze({ type: "vec3" as const, value: [...n.color] }),
    u_velvetSheenColor: Object.freeze({ type: "vec3" as const, value: [...n.sheenColor] }),
    // [fuzzRoughness, subsurface, sheenWeight, baseRoughness]
    u_velvetParams: Object.freeze({
      type: "vec4" as const,
      value: [n.fuzzRoughness, n.subsurface, n.sheenWeight, n.baseRoughness]
    })
  });

  const glsl = Object.freeze({ vertex: SHARED_CHARACTER_VERTEX_GLSL, fragment: VELVET_FRAGMENT_GLSL });
  return Object.freeze({
    id: "velvet",
    glsl,
    standaloneGlsl: buildStandaloneMaterialGlsl(glsl, uniforms),
    wgsl: Object.freeze({ vertex: SHARED_CHARACTER_VERTEX_WGSL, fragment: VELVET_FRAGMENT_WGSL }),
    uniforms,
    transparent: false,
    depthWrite: true,
    doubleSided: true,
    metadata: Object.freeze({
      fuzzRoughness: n.fuzzRoughness,
      subsurface: n.subsurface,
      sheenWeight: n.sheenWeight,
      baseRoughness: n.baseRoughness
    })
  });
}
