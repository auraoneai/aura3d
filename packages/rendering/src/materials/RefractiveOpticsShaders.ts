/**
 * Aura3D 6.4.0 (WP-07) — Refractive Optics & Physical Surface Shaders:
 * - Multi-bounce cut `gemstone` (diamond, emerald, ruby, sapphire, amethyst; 3/6-band ROYGBIV dispersion)
 * - Belcour-Barla Airy thin-film `soapBubble` (soap films & iridescent oil slicks)
 * - Parallax fracture `iceCrystal`
 * - Blackbody Kelvin `lavaCrust`
 * - Pulsing subsurface `bioluminescent`
 * - Wobbling translucent `slimeGel`
 *
 * Dual WebGL2 (GLSL ES 3.00) + WebGPU (WGSL) shader specs and deterministic CPU
 * optical evaluators with zero top-level side effects and zero Three.js dependency.
 *
 * Attribution:
 * - Thin-film Airy spectral interference follows Laurent Belcour & Pascal Barla
 *   (SIGGRAPH 2017, "A Practical Extension to Microfacet Theory for the Modeling
 *   of Varying Iridescence").
 * - Multi-bounce faceted crystal dispersion & blackbody emission follow standard
 *   Cauchy dispersion, Beer-Lambert transmittance, and Planck/Tanner blackbody curves.
 */

export type OpticsUniformType =
  | "f32"
  | "i32"
  | "u32"
  | "bool"
  | "vec2"
  | "vec3"
  | "vec4"
  | "texture2d";

export interface OpticsUniformSpec {
  readonly type: OpticsUniformType;
  readonly value: number | boolean | readonly number[] | unknown;
}

export type RefractiveOpticsShaderId =
  | "gemstone"
  | "soap-bubble"
  | "ice-crystal"
  | "lava-crust"
  | "bioluminescent"
  | "slime-gel";

export interface OpticsShaderSpec {
  readonly id: RefractiveOpticsShaderId;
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
  readonly uniforms: Readonly<Record<string, OpticsUniformSpec>>;
  readonly transparent?: boolean;
  readonly depthWrite?: boolean;
  readonly doubleSided?: boolean;
  readonly metadata: Readonly<Record<string, unknown>>;
}

export type OpticsColorInput = string | readonly [number, number, number];

export const GEMSTONE_PRESET_NAMES = Object.freeze([
  "diamond",
  "emerald",
  "ruby",
  "sapphire",
  "amethyst"
] as const);

export type GemstonePreset = (typeof GEMSTONE_PRESET_NAMES)[number];

export interface GemstonePresetProfile {
  readonly preset: GemstonePreset;
  readonly ior: number;
  readonly dispersion: number;
  readonly absorption: readonly [number, number, number];
  readonly tint: readonly [number, number, number];
}

export const GEMSTONE_PRESETS: Readonly<Record<GemstonePreset, GemstonePresetProfile>> = Object.freeze({
  diamond: Object.freeze({
    preset: "diamond",
    ior: 2.417,
    dispersion: 0.044,
    absorption: Object.freeze([0.012, 0.010, 0.015] as const),
    tint: Object.freeze([0.99, 0.995, 1.0] as const)
  }),
  emerald: Object.freeze({
    preset: "emerald",
    ior: 1.577,
    dispersion: 0.014,
    absorption: Object.freeze([0.84, 0.08, 0.62] as const),
    tint: Object.freeze([0.14, 0.88, 0.42] as const)
  }),
  ruby: Object.freeze({
    preset: "ruby",
    ior: 1.770,
    dispersion: 0.018,
    absorption: Object.freeze([0.07, 0.92, 0.78] as const),
    tint: Object.freeze([0.96, 0.10, 0.22] as const)
  }),
  sapphire: Object.freeze({
    preset: "sapphire",
    ior: 1.770,
    dispersion: 0.018,
    absorption: Object.freeze([0.88, 0.42, 0.06] as const),
    tint: Object.freeze([0.12, 0.34, 0.96] as const)
  }),
  amethyst: Object.freeze({
    preset: "amethyst",
    ior: 1.544,
    dispersion: 0.013,
    absorption: Object.freeze([0.35, 0.85, 0.14] as const),
    tint: Object.freeze([0.62, 0.24, 0.92] as const)
  })
});

export interface GemstoneOptions {
  readonly preset?: GemstonePreset;
  /** Internal multi-bounce reflection count in integer [1, 8] (default 4). */
  readonly bounces?: number;
  /** Refractive index override in [1.0, 3.5]. */
  readonly ior?: number;
  /** Abbe/Cauchy dispersion spread in [0, 0.25]. */
  readonly dispersion?: number;
  /** Spectral sampling resolution: 3 (RGB) or 6 (ROYGBIV) bands (default 6). */
  readonly spectralBands?: 3 | 6;
  /** Optional absorption tint override. */
  readonly color?: OpticsColorInput;
}

export interface NormalizedGemstoneOptions {
  readonly preset: GemstonePreset;
  readonly bounces: number;
  readonly ior: number;
  readonly dispersion: number;
  readonly spectralBands: 3 | 6;
  readonly absorption: readonly [number, number, number];
  readonly tint: readonly [number, number, number];
}

export interface GemstoneDispersionResult {
  readonly rgb: readonly [number, number, number];
  readonly bandWavelengthsNm: readonly number[];
  readonly bandIors: readonly number[];
  readonly bandReflectance: readonly number[];
  readonly criticalAngleDeg: number;
  readonly totalInternalReflection: boolean;
}

export interface SoapBubbleOptions {
  /** Min and max thin-film thickness in nanometers `[minNm, maxNm]` (default `[180, 920]`). */
  readonly filmThicknessNm?: readonly [number, number];
  /** Animated curl-swirl drift speed >= 0 (default 0.6). */
  readonly swirlSpeed?: number;
  /** Film refractive index in [1.05, 2.5] (default 1.333). */
  readonly filmIor?: number;
  /** Base grazing alpha opacity in [0, 1] (default 0.18). */
  readonly baseOpacity?: number;
}

export interface NormalizedSoapBubbleOptions {
  readonly filmThicknessNm: readonly [number, number];
  readonly swirlSpeed: number;
  readonly filmIor: number;
  readonly baseOpacity: number;
}

export interface BelcourBarlaResult {
  readonly rgb: readonly [number, number, number];
  readonly opdNm: number;
  readonly cosThetaT: number;
  readonly fresnelR0: number;
}

export interface IceCrystalOptions {
  /** Tangent-space parallax depth of internal fractures in [0, 1] (default 0.45). */
  readonly crackDepth?: number;
  /** Surface frost crystal coverage in [0, 1] (default 0.35). */
  readonly frostAmount?: number;
  /** Deep glacial subsurface scatter color (default `"#7ad7f0"`). */
  readonly subsurfaceColor?: OpticsColorInput;
  /** Trapped micro-bubble column density in [0, 1] (default 0.4). */
  readonly bubbles?: number;
  /** Ice refractive index in [1.1, 2.0] (default 1.309). */
  readonly ior?: number;
}

export interface NormalizedIceCrystalOptions {
  readonly crackDepth: number;
  readonly frostAmount: number;
  readonly subsurfaceColor: readonly [number, number, number];
  readonly bubbles: number;
  readonly ior: number;
}

export interface LavaCrustOptions {
  /** Magma advection speed >= 0 (default 0.35). */
  readonly flowSpeed?: number;
  /** Cooled basalt crust coverage ratio in [0, 1] (default 0.58). */
  readonly crustRatio?: number;
  /** Molten fissure blackbody temperature in Kelvin [800, 6000] (default 1350). */
  readonly temperatureK?: number;
  /** Spatial frequency > 0 (default 3.0). */
  readonly scale?: number;
}

export interface NormalizedLavaCrustOptions {
  readonly flowSpeed: number;
  readonly crustRatio: number;
  readonly temperatureK: number;
  readonly scale: number;
  readonly blackbodyColor: readonly [number, number, number];
}

export interface BlackbodyKelvinResult {
  readonly temperatureK: number;
  readonly rgb: readonly [number, number, number];
  readonly emissionScale: number;
}

export interface BioluminescentOptions {
  /** Organic pulse frequency in Hertz [0, 20] (default 1.2). */
  readonly pulseHz?: number;
  /** Glowing vein emission color (default `"#2ef2d8"`). */
  readonly veinColor?: OpticsColorInput;
  /** Tissue body color (default `"#0b1b2b"`). */
  readonly baseColor?: OpticsColorInput;
  /** Rim subsurface translucency in [0, 1] (default 0.55). */
  readonly translucency?: number;
  /** Pattern scale > 0 (default 3.2). */
  readonly scale?: number;
}

export interface NormalizedBioluminescentOptions {
  readonly pulseHz: number;
  readonly veinColor: readonly [number, number, number];
  readonly baseColor: readonly [number, number, number];
  readonly translucency: number;
  readonly scale: number;
}

export interface SlimeGelOptions {
  /** Soft-body vertex harmonic wobble amplitude in [0, 2] (default 0.35). */
  readonly wobble?: number;
  /** Translucent gel body color (default `"#5ce64a"`). */
  readonly color?: OpticsColorInput;
  /** Optical volume transmission in [0, 1] (default 0.78). */
  readonly transmission?: number;
  /** Dielectric gel refractive index in [1.0, 2.5] (default 1.36). */
  readonly ior?: number;
}

export interface NormalizedSlimeGelOptions {
  readonly wobble: number;
  readonly color: readonly [number, number, number];
  readonly transmission: number;
  readonly ior: number;
}

/* -------------------------------------------------------------------------- */
/* Validation & Shared Helpers                                                */
/* -------------------------------------------------------------------------- */

const GLSL_UNIFORM_TYPES: Readonly<Record<OpticsUniformType, string>> = Object.freeze({
  f32: "float",
  i32: "int",
  u32: "uint",
  bool: "bool",
  vec2: "vec2",
  vec3: "vec3",
  vec4: "vec4",
  texture2d: "sampler2D"
});

function assertFinite(owner: string, field: string, value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RangeError(`${owner}: "${field}" must be a finite number (got ${String(value)}).`);
  }
  return value;
}

function assertRange(owner: string, field: string, value: number, min: number, max: number): number {
  assertFinite(owner, field, value);
  if (value < min || value > max) {
    throw new RangeError(`${owner}: "${field}" must be in [${min}, ${max}] (got ${value}).`);
  }
  return value;
}

function assertPositive(owner: string, field: string, value: number): number {
  assertFinite(owner, field, value);
  if (value <= 0) {
    throw new RangeError(`${owner}: "${field}" must be > 0 (got ${value}).`);
  }
  return value;
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function parseColor(
  owner: string,
  input: OpticsColorInput | undefined,
  fallback: readonly [number, number, number]
): readonly [number, number, number] {
  if (input === undefined) return fallback;
  if (Array.isArray(input)) {
    if (input.length !== 3 || !input.every((v) => typeof v === "number" && Number.isFinite(v))) {
      throw new RangeError(`${owner}: color tuple must contain 3 finite numbers.`);
    }
    return [
      Math.min(4, Math.max(0, input[0]!)),
      Math.min(4, Math.max(0, input[1]!)),
      Math.min(4, Math.max(0, input[2]!))
    ];
  }
  if (typeof input === "string") {
    const trimmed = input.trim();
    const short = /^#([0-9a-fA-F]{3})$/.exec(trimmed);
    if (short) {
      const h = short[1]!;
      return [
        srgbToLinear(parseInt(h[0]! + h[0]!, 16) / 255),
        srgbToLinear(parseInt(h[1]! + h[1]!, 16) / 255),
        srgbToLinear(parseInt(h[2]! + h[2]!, 16) / 255)
      ];
    }
    const full = /^#([0-9a-fA-F]{6})$/.exec(trimmed);
    if (full) {
      const h = full[1]!;
      return [
        srgbToLinear(parseInt(h.slice(0, 2), 16) / 255),
        srgbToLinear(parseInt(h.slice(2, 4), 16) / 255),
        srgbToLinear(parseInt(h.slice(4, 6), 16) / 255)
      ];
    }
    throw new RangeError(`${owner}: invalid hex color "${input}". Expected #rgb or #rrggbb.`);
  }
  throw new TypeError(`${owner}: color must be a hex string or [r, g, b] tuple.`);
}

function buildStandaloneGlsl(
  glsl: { readonly vertex: string; readonly fragment: string },
  uniforms: Readonly<Record<string, OpticsUniformSpec>>
): { readonly vertex: string; readonly fragment: string } {
  const decls = Object.entries(uniforms)
    .map(([name, spec]) => `uniform ${GLSL_UNIFORM_TYPES[spec.type]} ${name};`)
    .join("\n");
  const common = `#version 300 es
precision highp float;
precision highp int;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform float uTime;
${decls}
`;
  const vertIn = `in vec3 position;\nin vec3 normal;\nin vec2 uv;\n`;
  return Object.freeze({
    vertex: `${common}${vertIn}${glsl.vertex}`,
    fragment: `${common}${glsl.fragment}`
  });
}

const OPTICS_VERTEX_GLSL = /* glsl */ `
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

const OPTICS_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
struct OpticsVertOut {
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
) -> OpticsVertOut {
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  var out: OpticsVertOut;
  out.vWorldPos = world.xyz;
  out.vWorldNormal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.vLocalPos = a_position;
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}
`;

/* -------------------------------------------------------------------------- */
/* 1. Multi-Bounce Cut Gemstone (3/6-Band ROYGBIV Dispersion)                 */
/* -------------------------------------------------------------------------- */

const BANDS_3_NM = Object.freeze([650, 540, 450] as const);
const BANDS_6_NM = Object.freeze([650, 600, 565, 515, 470, 425] as const);
const BANDS_6_RGB = Object.freeze([
  [1.0, 0.06, 0.02],
  [0.85, 0.42, 0.02],
  [0.52, 0.78, 0.04],
  [0.06, 0.92, 0.34],
  [0.04, 0.38, 0.96],
  [0.36, 0.08, 0.98]
] as const);

export function normalizeGemstoneOptions(options: GemstoneOptions = {}): NormalizedGemstoneOptions {
  const preset = options.preset ?? "diamond";
  if (typeof preset !== "string" || !(preset in GEMSTONE_PRESETS)) {
    throw new RangeError(
      `createGemstoneShaderSpec: unknown gemstone preset "${String(preset)}". Expected ${GEMSTONE_PRESET_NAMES.join(" | ")}.`
    );
  }
  const base = GEMSTONE_PRESETS[preset];
  const bounces = options.bounces ?? 4;
  assertFinite("createGemstoneShaderSpec", "bounces", bounces);
  if (!Number.isInteger(bounces) || bounces < 1 || bounces > 8) {
    throw new RangeError(`createGemstoneShaderSpec: "bounces" must be an integer in [1, 8] (got ${bounces}).`);
  }
  const ior = assertRange("createGemstoneShaderSpec", "ior", options.ior ?? base.ior, 1.0, 3.5);
  const dispersion = assertRange("createGemstoneShaderSpec", "dispersion", options.dispersion ?? base.dispersion, 0.0, 0.25);
  const spectralBands = options.spectralBands ?? 6;
  if (spectralBands !== 3 && spectralBands !== 6) {
    throw new RangeError(`createGemstoneShaderSpec: "spectralBands" must be 3 or 6 (got ${String(spectralBands)}).`);
  }
  const tint = parseColor("createGemstoneShaderSpec", options.color, base.tint);
  const absorption: readonly [number, number, number] = options.color
    ? [
        Math.max(0.01, -Math.log(Math.max(0.04, tint[0])) * 0.45),
        Math.max(0.01, -Math.log(Math.max(0.04, tint[1])) * 0.45),
        Math.max(0.01, -Math.log(Math.max(0.04, tint[2])) * 0.45)
      ]
    : base.absorption;
  return Object.freeze({ preset, bounces, ior, dispersion, spectralBands, absorption, tint });
}

/** Deterministic CPU Cauchy 3/6-band ROYGBIV gemstone dispersion & TIR evaluator. */
export function evaluateGemstoneDispersion(
  options: GemstoneOptions = {},
  viewCosTheta = 0.7
): GemstoneDispersionResult {
  const norm = normalizeGemstoneOptions(options);
  const cosTheta = assertRange("evaluateGemstoneDispersion", "viewCosTheta", viewCosTheta, 0.0, 1.0);
  const bands = norm.spectralBands === 6 ? BANDS_6_NM : BANDS_3_NM;
  const lambdaD = 587.6; // Fraunhofer d-line (nm)
  const invD2 = 1.0 / (lambdaD * lambdaD);
  const cauchyB = norm.dispersion * 4.6e5;

  const bandIors: number[] = [];
  const bandReflectance: number[] = [];
  let rAcc = 0;
  let gAcc = 0;
  let bAcc = 0;

  for (let i = 0; i < bands.length; i += 1) {
    const wl = bands[i]!;
    const nLambda = Math.max(1.01, norm.ior + cauchyB * (1.0 / (wl * wl) - invD2));
    bandIors.push(nLambda);
    const f0 = Math.pow((nLambda - 1.0) / (nLambda + 1.0), 2);
    const fresnel = f0 + (1.0 - f0) * Math.pow(1.0 - cosTheta, 5);
    bandReflectance.push(Math.max(0, Math.min(1, fresnel)));

    const pathLen = 0.65 + norm.bounces * 0.28;
    const transmitR = Math.exp(-norm.absorption[0] * pathLen);
    const transmitG = Math.exp(-norm.absorption[1] * pathLen);
    const transmitB = Math.exp(-norm.absorption[2] * pathLen);
    const energy = 0.35 + (1.0 - fresnel) * 0.75 + fresnel * 0.45;
    if (norm.spectralBands === 6) {
      const w = BANDS_6_RGB[i]!;
      rAcc += w[0] * transmitR * energy / 2.83;
      gAcc += w[1] * transmitG * energy / 2.64;
      bAcc += w[2] * transmitB * energy / 2.36;
    } else {
      if (i === 0) rAcc += transmitR * energy;
      if (i === 1) gAcc += transmitG * energy;
      if (i === 2) bAcc += transmitB * energy;
    }
  }

  const criticalSin = Math.min(1.0, 1.0 / norm.ior);
  const criticalAngleDeg = (Math.asin(criticalSin) * 180) / Math.PI;
  // Internal ray exiting with incidence sine > 1/ior triggers Total Internal Reflection
  const sinInc = Math.sqrt(Math.max(0, 1.0 - cosTheta * cosTheta));
  const totalInternalReflection = sinInc > criticalSin;

  return Object.freeze({
    rgb: Object.freeze([
      Math.max(0, Math.min(2, rAcc)),
      Math.max(0, Math.min(2, gAcc)),
      Math.max(0, Math.min(2, bAcc))
    ] as const),
    bandWavelengthsNm: bands,
    bandIors: Object.freeze(bandIors),
    bandReflectance: Object.freeze(bandReflectance),
    criticalAngleDeg,
    totalInternalReflection
  });
}

const GEMSTONE_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec2 vUv;
out vec4 outColor;

vec3 gemEnvSample(vec3 dir) {
  vec3 d = normalize(dir);
  float sky = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 base = mix(vec3(0.06, 0.07, 0.10), vec3(0.42, 0.50, 0.64), sky);
  float s1 = pow(max(dot(d, normalize(vec3(0.55, 0.78, 0.28))), 0.0), 96.0) * 3.8;
  float s2 = pow(max(dot(d, normalize(vec3(-0.62, 0.52, -0.58))), 0.0), 64.0) * 2.4;
  float s3 = pow(max(dot(d, normalize(vec3(0.10, -0.82, 0.56))), 0.0), 48.0) * 1.4;
  return base + vec3(1.0, 0.96, 0.90) * s1 + vec3(0.75, 0.88, 1.0) * s2 + vec3(0.95, 0.82, 0.70) * s3;
}

vec3 gemFacetNormal(vec3 pos, vec3 dir) {
  // Convex 16-plane brilliant-cut facet normal lookup (crown + pavilion)
  vec3 p = normalize(pos + dir * 0.35);
  float ang = atan(p.z, p.x);
  float snap = floor(ang * 1.2732395 + 0.5) * 0.78539816;
  float slope = p.y >= 0.0 ? 0.62 : -0.78;
  return normalize(vec3(cos(snap) * 0.78, slope, sin(snap) * 0.78));
}

float gemTraceBand(vec3 ro, vec3 rd, float nIor, int bounces) {
  vec3 p = ro;
  vec3 d = refract(rd, normalize(vWorldNormal), 1.0 / nIor);
  if (dot(d, d) < 1e-4) { d = reflect(rd, normalize(vWorldNormal)); }
  float acc = 0.0;
  float throughput = 1.0;
  for (int b = 0; b < 8; b++) {
    if (b >= bounces) { break; }
    vec3 fn = gemFacetNormal(p, d);
    if (dot(d, fn) < 0.0) { fn = -fn; }
    vec3 exitRay = refract(d, -fn, nIor);
    if (dot(exitRay, exitRay) > 1e-4) {
      float f0 = pow((nIor - 1.0) / (nIor + 1.0), 2.0);
      float F = f0 + (1.0 - f0) * pow(1.0 - clamp(abs(dot(d, fn)), 0.0, 1.0), 5.0);
      vec3 env = gemEnvSample(exitRay);
      acc += throughput * (1.0 - F) * dot(env, vec3(0.3333));
      throughput *= F * 0.92;
    } else {
      throughput *= 0.96; // Total internal reflection
    }
    d = normalize(reflect(d, -fn));
    p = normalize(p + d * 0.45);
  }
  acc += throughput * dot(gemEnvSample(d), vec3(0.3333));
  return acc;
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 rd = -V;
  float ior = u_gemParams.x;
  float disp = u_gemParams.y;
  int bounces = int(u_gemParams.z + 0.5);
  int bands = int(u_gemParams.w + 0.5);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float f0 = pow((ior - 1.0) / (ior + 1.0), 2.0);
  float Fext = f0 + (1.0 - f0) * pow(1.0 - ndv, 5.0);

  vec3 specCol = vec3(0.0);
  if (bands >= 6) {
    float e0 = gemTraceBand(vLocalPos, rd, max(1.01, ior - disp * 0.55), bounces);
    float e1 = gemTraceBand(vLocalPos, rd, max(1.01, ior - disp * 0.25), bounces);
    float e2 = gemTraceBand(vLocalPos, rd, max(1.01, ior + disp * 0.00), bounces);
    float e3 = gemTraceBand(vLocalPos, rd, max(1.01, ior + disp * 0.30), bounces);
    float e4 = gemTraceBand(vLocalPos, rd, max(1.01, ior + disp * 0.65), bounces);
    float e5 = gemTraceBand(vLocalPos, rd, max(1.01, ior + disp * 1.05), bounces);
    specCol = (
      vec3(1.0, 0.06, 0.02) * e0 +
      vec3(0.85, 0.42, 0.02) * e1 +
      vec3(0.52, 0.78, 0.04) * e2 +
      vec3(0.06, 0.92, 0.34) * e3 +
      vec3(0.04, 0.38, 0.96) * e4 +
      vec3(0.36, 0.08, 0.98) * e5
    ) / vec3(2.83, 2.64, 2.36);
  } else {
    float eR = gemTraceBand(vLocalPos, rd, max(1.01, ior - disp * 0.50), bounces);
    float eG = gemTraceBand(vLocalPos, rd, max(1.01, ior + disp * 0.05), bounces);
    float eB = gemTraceBand(vLocalPos, rd, max(1.01, ior + disp * 0.85), bounces);
    specCol = vec3(eR, eG, eB);
  }
  vec3 absorb = exp(-u_gemAbsorption * (0.65 + float(bounces) * 0.28));
  vec3 extRefl = gemEnvSample(reflect(rd, N));
  vec3 color = mix(specCol * absorb * u_gemTint, extRefl, Fext);
  outColor = vec4(max(color, vec3(0.0)), 1.0);
}
`;

const GEMSTONE_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct OpticsVertOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};

fn gemEnvSample(dir: vec3<f32>) -> vec3<f32> {
  let d = normalize(dir);
  let sky = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);
  let base = mix(vec3<f32>(0.06, 0.07, 0.10), vec3<f32>(0.42, 0.50, 0.64), sky);
  let s1 = pow(max(dot(d, normalize(vec3<f32>(0.55, 0.78, 0.28))), 0.0), 96.0) * 3.8;
  let s2 = pow(max(dot(d, normalize(vec3<f32>(-0.62, 0.52, -0.58))), 0.0), 64.0) * 2.4;
  let s3 = pow(max(dot(d, normalize(vec3<f32>(0.10, -0.82, 0.56))), 0.0), 48.0) * 1.4;
  return base + vec3<f32>(1.0, 0.96, 0.90) * s1 + vec3<f32>(0.75, 0.88, 1.0) * s2 + vec3<f32>(0.95, 0.82, 0.70) * s3;
}

fn gemFacetNormal(pos: vec3<f32>, dir: vec3<f32>) -> vec3<f32> {
  let p = normalize(pos + dir * 0.35);
  let ang = atan2(p.z, p.x);
  let snap = floor(ang * 1.2732395 + 0.5) * 0.78539816;
  let slope = select(-0.78, 0.62, p.y >= 0.0);
  return normalize(vec3<f32>(cos(snap) * 0.78, slope, sin(snap) * 0.78));
}

fn gemTraceBand(ro: vec3<f32>, rd: vec3<f32>, N: vec3<f32>, nIor: f32, bounces: i32) -> f32 {
  var p = ro;
  var d = refract(rd, N, 1.0 / nIor);
  if (dot(d, d) < 1e-4) { d = reflect(rd, N); }
  var acc = 0.0;
  var throughput = 1.0;
  for (var b = 0; b < 8; b = b + 1) {
    if (b >= bounces) { break; }
    var fnrm = gemFacetNormal(p, d);
    if (dot(d, fnrm) < 0.0) { fnrm = -fnrm; }
    let exitRay = refract(d, -fnrm, nIor);
    if (dot(exitRay, exitRay) > 1e-4) {
      let f0 = pow((nIor - 1.0) / (nIor + 1.0), 2.0);
      let F = f0 + (1.0 - f0) * pow(1.0 - clamp(abs(dot(d, fnrm)), 0.0, 1.0), 5.0);
      let env = gemEnvSample(exitRay);
      acc = acc + throughput * (1.0 - F) * dot(env, vec3<f32>(0.3333));
      throughput = throughput * F * 0.92;
    } else {
      throughput = throughput * 0.96;
    }
    d = normalize(reflect(d, -fnrm));
    p = normalize(p + d * 0.45);
  }
  acc = acc + throughput * dot(gemEnvSample(d), vec3<f32>(0.3333));
  return acc;
}

@fragment fn fs_main(input: OpticsVertOut) -> @location(0) vec4<f32> {
  let N = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);
  let rd = -V;
  let ior = aura.u_gemParams.x;
  let disp = aura.u_gemParams.y;
  let bounces = i32(aura.u_gemParams.z + 0.5);
  let bands = i32(aura.u_gemParams.w + 0.5);
  let ndv = clamp(dot(N, V), 0.0, 1.0);
  let f0 = pow((ior - 1.0) / (ior + 1.0), 2.0);
  let Fext = f0 + (1.0 - f0) * pow(1.0 - ndv, 5.0);

  var specCol = vec3<f32>(0.0);
  if (bands >= 6) {
    let e0 = gemTraceBand(input.vLocalPos, rd, N, max(1.01, ior - disp * 0.55), bounces);
    let e1 = gemTraceBand(input.vLocalPos, rd, N, max(1.01, ior - disp * 0.25), bounces);
    let e2 = gemTraceBand(input.vLocalPos, rd, N, max(1.01, ior + disp * 0.00), bounces);
    let e3 = gemTraceBand(input.vLocalPos, rd, N, max(1.01, ior + disp * 0.30), bounces);
    let e4 = gemTraceBand(input.vLocalPos, rd, N, max(1.01, ior + disp * 0.65), bounces);
    let e5 = gemTraceBand(input.vLocalPos, rd, N, max(1.01, ior + disp * 1.05), bounces);
    specCol = (
      vec3<f32>(1.0, 0.06, 0.02) * e0 +
      vec3<f32>(0.85, 0.42, 0.02) * e1 +
      vec3<f32>(0.52, 0.78, 0.04) * e2 +
      vec3<f32>(0.06, 0.92, 0.34) * e3 +
      vec3<f32>(0.04, 0.38, 0.96) * e4 +
      vec3<f32>(0.36, 0.08, 0.98) * e5
    ) / vec3<f32>(2.83, 2.64, 2.36);
  } else {
    let eR = gemTraceBand(input.vLocalPos, rd, N, max(1.01, ior - disp * 0.50), bounces);
    let eG = gemTraceBand(input.vLocalPos, rd, N, max(1.01, ior + disp * 0.05), bounces);
    let eB = gemTraceBand(input.vLocalPos, rd, N, max(1.01, ior + disp * 0.85), bounces);
    specCol = vec3<f32>(eR, eG, eB);
  }
  let absorb = exp(-aura.u_gemAbsorption * (0.65 + f32(bounces) * 0.28));
  let extRefl = gemEnvSample(reflect(rd, N));
  let color = mix(specCol * absorb * aura.u_gemTint, extRefl, Fext);
  return vec4<f32>(max(color, vec3<f32>(0.0)), 1.0);
}
`;

export function createGemstoneShaderSpec(options: GemstoneOptions = {}): OpticsShaderSpec {
  const norm = normalizeGemstoneOptions(options);
  const uniforms: Record<string, OpticsUniformSpec> = Object.freeze({
    u_gemParams: Object.freeze({
      type: "vec4" as const,
      value: [norm.ior, norm.dispersion, norm.bounces, norm.spectralBands]
    }),
    u_gemAbsorption: Object.freeze({ type: "vec3" as const, value: [...norm.absorption] }),
    u_gemTint: Object.freeze({ type: "vec3" as const, value: [...norm.tint] })
  });
  const glsl = Object.freeze({ vertex: OPTICS_VERTEX_GLSL, fragment: GEMSTONE_FRAGMENT_GLSL });
  return Object.freeze({
    id: "gemstone",
    glsl,
    standaloneGlsl: buildStandaloneGlsl(glsl, uniforms),
    wgsl: Object.freeze({ vertex: OPTICS_VERTEX_WGSL, fragment: GEMSTONE_FRAGMENT_WGSL }),
    uniforms,
    metadata: Object.freeze({
      preset: norm.preset,
      bounces: norm.bounces,
      ior: norm.ior,
      dispersion: norm.dispersion,
      spectralBands: norm.spectralBands
    })
  });
}

/* -------------------------------------------------------------------------- */
/* 2. Belcour-Barla Airy Thin-Film Soap Bubble                                */
/* -------------------------------------------------------------------------- */

function evalBelcourSensitivity(opdUm: number, shiftRad: number): readonly [number, number, number] {
  // Belcour-Barla (SIGGRAPH 2017) Gaussian CIE XYZ spectral Fourier transform:
  // Frequencies in cycles/um (X: 595nm + 446nm blue lobe, Y: 557nm, Z: 453nm),
  // variances in (cycles/um)^2 normalized to equal-energy whitepoint at opd = 0.
  const phase = 2.0 * Math.PI * opdUm;
  const p2 = 0.5 * phase * phase;
  const x =
    0.85 * Math.cos(1.6810 * phase + shiftRad) * Math.exp(-0.0043278 * p2) +
    0.15 * Math.cos(2.2399 * phase + shiftRad) * Math.exp(-0.0066121 * p2);
  const y = 1.00 * Math.cos(1.7953 * phase + shiftRad) * Math.exp(-0.0093046 * p2);
  const z = 1.089 * Math.cos(2.2084 * phase + shiftRad) * Math.exp(-0.0066121 * p2);
  // CIE XYZ -> linear sRGB
  return [
    3.2404542 * x - 1.5371385 * y - 0.4985314 * z,
    -0.9692660 * x + 1.8760108 * y + 0.0415560 * z,
    0.0556434 * x - 0.2040259 * y + 1.0572252 * z
  ];
}

/**
 * Belcour-Barla (SIGGRAPH 2017) Airy thin-film spectral interference evaluator.
 * Strictly returns linear RGB in `[0, 1]` for any finite film thickness `>= 0` nm,
 * viewing cosine in `[0, 1]`, and film IOR in `[1.05, 2.5]`.
 */
export function evaluateBelcourBarlaThinFilm(
  thicknessNm: number,
  cosThetaI: number,
  filmIor = 1.333,
  extIor = 1.0
): BelcourBarlaResult {
  assertRange("evaluateBelcourBarlaThinFilm", "thicknessNm", thicknessNm, 0.0, 10000.0);
  assertRange("evaluateBelcourBarlaThinFilm", "cosThetaI", cosThetaI, 0.0, 1.0);
  assertRange("evaluateBelcourBarlaThinFilm", "filmIor", filmIor, 1.05, 2.5);
  assertRange("evaluateBelcourBarlaThinFilm", "extIor", extIor, 1.0, 2.5);

  const eta = extIor / filmIor;
  const sin2T = eta * eta * Math.max(0.0, 1.0 - cosThetaI * cosThetaI);
  const cosThetaT = Math.sqrt(Math.max(0.0, 1.0 - sin2T));
  const opdNm = 2.0 * filmIor * thicknessNm * cosThetaT;

  // Schlick / dielectric interface reflectances for air -> soap film -> air
  const r0 = Math.pow((filmIor - extIor) / (filmIor + extIor), 2);
  const R12 = Math.min(0.999, r0 + (1.0 - r0) * Math.pow(1.0 - cosThetaI, 5));
  const R23 = Math.min(0.999, r0 + (1.0 - r0) * Math.pow(1.0 - cosThetaT, 5));
  const T121 = 1.0 - R12;
  const phi21 = filmIor > extIor ? Math.PI : 0.0;
  const phi23 = 0.0;
  const phi = phi21 + phi23;

  const r123 = Math.sqrt(Math.max(0, R12 * R23));
  const denom = Math.max(1e-6, 1.0 - R12 * R23);
  const C0 = R12 + (T121 * T121 * R23) / denom;
  const S0 = (T121 * T121 * r123) / denom;

  // 2-order Airy Fourier summation using Belcour-Barla Gaussian CIE XYZ sensitivity
  const s1 = evalBelcourSensitivity(opdNm * 1e-3, phi);
  const s2 = evalBelcourSensitivity(2.0 * opdNm * 1e-3, 2.0 * phi);
  const c1 = 2.0 * S0;
  const c2 = 2.0 * S0 * r123;

  const r = Math.max(0, Math.min(1, C0 + c1 * s1[0] + c2 * s2[0]));
  const g = Math.max(0, Math.min(1, C0 + c1 * s1[1] + c2 * s2[1]));
  const b = Math.max(0, Math.min(1, C0 + c1 * s1[2] + c2 * s2[2]));

  return Object.freeze({
    rgb: Object.freeze([r, g, b] as const),
    opdNm,
    cosThetaT,
    fresnelR0: r0
  });
}

export function normalizeSoapBubbleOptions(options: SoapBubbleOptions = {}): NormalizedSoapBubbleOptions {
  const range = options.filmThicknessNm ?? [180, 920];
  if (!Array.isArray(range) || range.length !== 2) {
    throw new RangeError('createSoapBubbleShaderSpec: "filmThicknessNm" must be a [minNm, maxNm] tuple.');
  }
  const minNm = assertRange("createSoapBubbleShaderSpec", "filmThicknessNm[0]", range[0]!, 10, 4000);
  const maxNm = assertRange("createSoapBubbleShaderSpec", "filmThicknessNm[1]", range[1]!, 10, 4000);
  if (maxNm < minNm) {
    throw new RangeError(`createSoapBubbleShaderSpec: filmThicknessNm[1] (${maxNm}) must be >= filmThicknessNm[0] (${minNm}).`);
  }
  const swirlSpeed = assertRange("createSoapBubbleShaderSpec", "swirlSpeed", options.swirlSpeed ?? 0.6, 0.0, 20.0);
  const filmIor = assertRange("createSoapBubbleShaderSpec", "filmIor", options.filmIor ?? 1.333, 1.05, 2.5);
  const baseOpacity = assertRange("createSoapBubbleShaderSpec", "baseOpacity", options.baseOpacity ?? 0.18, 0.0, 1.0);
  return Object.freeze({
    filmThicknessNm: Object.freeze([minNm, maxNm] as const),
    swirlSpeed,
    filmIor,
    baseOpacity
  });
}

const SOAP_BUBBLE_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec2 vUv;
out vec4 outColor;

vec3 bbSensitivity(float opdUm, float shiftRad) {
  float phase = 6.2831853 * opdUm;
  float p2 = 0.5 * phase * phase;
  float x = 0.85 * cos(1.6810 * phase + shiftRad) * exp(-0.0043278 * p2) +
            0.15 * cos(2.2399 * phase + shiftRad) * exp(-0.0066121 * p2);
  float y = cos(1.7953 * phase + shiftRad) * exp(-0.0093046 * p2);
  float z = 1.089 * cos(2.2084 * phase + shiftRad) * exp(-0.0066121 * p2);
  return vec3(
    3.2404542 * x - 1.5371385 * y - 0.4985314 * z,
    -0.9692660 * x + 1.8760108 * y + 0.0415560 * z,
    0.0556434 * x - 0.2040259 * y + 1.0572252 * z
  );
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float cosI = clamp(abs(dot(N, V)), 0.0, 1.0);
  float minNm = u_bubbleParams.x;
  float maxNm = u_bubbleParams.y;
  float swirlSpeed = u_bubbleParams.z;
  float filmIor = u_bubbleParams.w;

  float t = uTime * swirlSpeed;
  float swirl = sin(vLocalPos.x * 4.2 + t * 1.1) * cos(vLocalPos.y * 5.0 - t * 0.85) * 0.5 +
                sin((vLocalPos.z - vLocalPos.y) * 6.5 + t * 1.4) * 0.35;
  float thickNm = mix(minNm, maxNm, clamp(swirl * 0.5 + 0.5, 0.0, 1.0));
  float eta = 1.0 / filmIor;
  float cosT = sqrt(max(0.0, 1.0 - eta * eta * (1.0 - cosI * cosI)));
  float opdUm = 2.0 * filmIor * thickNm * cosT * 1e-3;

  float r0 = pow((filmIor - 1.0) / (filmIor + 1.0), 2.0);
  float R12 = min(0.999, r0 + (1.0 - r0) * pow(1.0 - cosI, 5.0));
  float R23 = min(0.999, r0 + (1.0 - r0) * pow(1.0 - cosT, 5.0));
  float T121 = 1.0 - R12;
  float r123 = sqrt(max(0.0, R12 * R23));
  float denom = max(1e-6, 1.0 - R12 * R23);
  float C0 = R12 + (T121 * T121 * R23) / denom;
  float S0 = (T121 * T121 * r123) / denom;

  vec3 irid = clamp(vec3(C0) + 2.0 * S0 * bbSensitivity(opdUm, 3.14159265) + 2.0 * S0 * r123 * bbSensitivity(2.0 * opdUm, 6.2831853), 0.0, 1.0);
  vec3 L = normalize(vec3(0.5, 0.8, 0.4));
  float spec = pow(max(dot(N, normalize(L + V)), 0.0), 180.0) * 1.8;
  float alpha = clamp(u_bubbleAlpha + (1.0 - cosI) * 0.68 + spec * 0.35, 0.05, 0.96);
  outColor = vec4(irid + vec3(spec), alpha);
}
`;

const SOAP_BUBBLE_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct OpticsVertOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};

fn bbSensitivity(opdUm: f32, shiftRad: f32) -> vec3<f32> {
  let phase = 6.2831853 * opdUm;
  let p2 = 0.5 * phase * phase;
  let x = 0.85 * cos(1.6810 * phase + shiftRad) * exp(-0.0043278 * p2) +
          0.15 * cos(2.2399 * phase + shiftRad) * exp(-0.0066121 * p2);
  let y = cos(1.7953 * phase + shiftRad) * exp(-0.0093046 * p2);
  let z = 1.089 * cos(2.2084 * phase + shiftRad) * exp(-0.0066121 * p2);
  return vec3<f32>(
    3.2404542 * x - 1.5371385 * y - 0.4985314 * z,
    -0.9692660 * x + 1.8760108 * y + 0.0415560 * z,
    0.0556434 * x - 0.2040259 * y + 1.0572252 * z
  );
}

@fragment fn fs_main(input: OpticsVertOut) -> @location(0) vec4<f32> {
  let N = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);
  let cosI = clamp(abs(dot(N, V)), 0.0, 1.0);
  let minNm = aura.u_bubbleParams.x;
  let maxNm = aura.u_bubbleParams.y;
  let swirlSpeed = aura.u_bubbleParams.z;
  let filmIor = aura.u_bubbleParams.w;

  let t = aura.u_time * swirlSpeed;
  let swirl = sin(input.vLocalPos.x * 4.2 + t * 1.1) * cos(input.vLocalPos.y * 5.0 - t * 0.85) * 0.5 +
              sin((input.vLocalPos.z - input.vLocalPos.y) * 6.5 + t * 1.4) * 0.35;
  let thickNm = mix(minNm, maxNm, clamp(swirl * 0.5 + 0.5, 0.0, 1.0));
  let eta = 1.0 / filmIor;
  let cosT = sqrt(max(0.0, 1.0 - eta * eta * (1.0 - cosI * cosI)));
  let opdUm = 2.0 * filmIor * thickNm * cosT * 1e-3;

  let r0 = pow((filmIor - 1.0) / (filmIor + 1.0), 2.0);
  let R12 = min(0.999, r0 + (1.0 - r0) * pow(1.0 - cosI, 5.0));
  let R23 = min(0.999, r0 + (1.0 - r0) * pow(1.0 - cosT, 5.0));
  let T121 = 1.0 - R12;
  let r123 = sqrt(max(0.0, R12 * R23));
  let denom = max(1e-6, 1.0 - R12 * R23);
  let C0 = R12 + (T121 * T121 * R23) / denom;
  let S0 = (T121 * T121 * r123) / denom;

  let irid = clamp(vec3<f32>(C0) + 2.0 * S0 * bbSensitivity(opdUm, 3.14159265) + 2.0 * S0 * r123 * bbSensitivity(2.0 * opdUm, 6.2831853), vec3<f32>(0.0), vec3<f32>(1.0));
  let L = normalize(vec3<f32>(0.5, 0.8, 0.4));
  let spec = pow(max(dot(N, normalize(L + V)), 0.0), 180.0) * 1.8;
  let alpha = clamp(aura.u_bubbleAlpha + (1.0 - cosI) * 0.68 + spec * 0.35, 0.05, 0.96);
  return vec4<f32>(irid + vec3<f32>(spec), alpha);
}
`;

export function createSoapBubbleShaderSpec(options: SoapBubbleOptions = {}): OpticsShaderSpec {
  const norm = normalizeSoapBubbleOptions(options);
  const uniforms: Record<string, OpticsUniformSpec> = Object.freeze({
    u_bubbleParams: Object.freeze({
      type: "vec4" as const,
      value: [norm.filmThicknessNm[0], norm.filmThicknessNm[1], norm.swirlSpeed, norm.filmIor]
    }),
    u_bubbleAlpha: Object.freeze({ type: "f32" as const, value: norm.baseOpacity })
  });
  const glsl = Object.freeze({ vertex: OPTICS_VERTEX_GLSL, fragment: SOAP_BUBBLE_FRAGMENT_GLSL });
  return Object.freeze({
    id: "soap-bubble",
    glsl,
    standaloneGlsl: buildStandaloneGlsl(glsl, uniforms),
    wgsl: Object.freeze({ vertex: OPTICS_VERTEX_WGSL, fragment: SOAP_BUBBLE_FRAGMENT_WGSL }),
    uniforms,
    transparent: true,
    depthWrite: false,
    doubleSided: true,
    metadata: Object.freeze({
      filmThicknessNm: norm.filmThicknessNm,
      swirlSpeed: norm.swirlSpeed,
      filmIor: norm.filmIor,
      baseOpacity: norm.baseOpacity
    })
  });
}

/* -------------------------------------------------------------------------- */
/* 3. Parallax Ice Crystal                                                    */
/* -------------------------------------------------------------------------- */

export function normalizeIceCrystalOptions(options: IceCrystalOptions = {}): NormalizedIceCrystalOptions {
  return Object.freeze({
    crackDepth: assertRange("createIceCrystalShaderSpec", "crackDepth", options.crackDepth ?? 0.45, 0.0, 1.0),
    frostAmount: assertRange("createIceCrystalShaderSpec", "frostAmount", options.frostAmount ?? 0.35, 0.0, 1.0),
    subsurfaceColor: parseColor("createIceCrystalShaderSpec", options.subsurfaceColor, [0.19, 0.68, 0.87]),
    bubbles: assertRange("createIceCrystalShaderSpec", "bubbles", options.bubbles ?? 0.4, 0.0, 1.0),
    ior: assertRange("createIceCrystalShaderSpec", "ior", options.ior ?? 1.309, 1.1, 2.0)
  });
}

const ICE_CRYSTAL_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec2 vUv;
out vec4 outColor;

float iceHash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float iceCrackLayer(vec2 uv) {
  vec2 n = floor(uv); vec2 f = fract(uv);
  float d1 = 8.0; float d2 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = vec2(iceHash21(n + g), iceHash21(n + g + vec2(17.3, 41.9)));
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
    }
  }
  return smoothstep(0.10, 0.01, sqrt(d2) - sqrt(d1));
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float crackDepth = u_iceParams.x;
  float frostAmt = u_iceParams.y;
  float bubbleAmt = u_iceParams.z;
  float ior = u_iceParams.w;

  vec2 pShift = V.xz * crackDepth * 0.22;
  float crack = 0.0;
  float bub = 0.0;
  for (int layer = 1; layer <= 3; layer++) {
    float fl = float(layer);
    vec2 luv = vUv * (4.0 + fl * 1.6) - pShift * fl;
    crack += iceCrackLayer(luv) * (0.55 / fl);
    vec2 bCell = fract(luv * 2.2) - 0.5;
    bub += smoothstep(0.24, 0.08, length(bCell)) * step(0.68, iceHash21(floor(luv * 2.2) + fl)) * (0.5 / fl);
  }
  float frost = smoothstep(0.35, 0.85, fract(sin(dot(floor(vUv * 48.0), vec2(12.98, 78.23))) * 43758.54)) * frostAmt;
  float f0 = pow((ior - 1.0) / (ior + 1.0), 2.0);
  float F = f0 + (1.0 - f0) * pow(1.0 - ndv, 5.0);
  vec3 L = normalize(vec3(0.45, 0.82, 0.35));
  float wrap = clamp((dot(N, L) + 0.55) / 1.55, 0.0, 1.0);
  float spec = pow(max(dot(N, normalize(L + V)), 0.0), mix(180.0, 22.0, frost)) * (1.2 - frost * 0.6);
  vec3 deepCol = u_iceSubsurface * (0.35 + 0.65 * wrap);
  vec3 col = mix(deepCol, vec3(0.94, 0.98, 1.0), clamp(crack * 0.85 + bub * bubbleAmt + frost * 0.65 + F * 0.7, 0.0, 1.0)) + vec3(spec);
  outColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;

const ICE_CRYSTAL_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct OpticsVertOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};

fn iceHash21(p: vec2<f32>) -> f32 { return fract(sin(dot(p, vec2<f32>(127.1, 311.7))) * 43758.5453); }
fn iceCrackLayer(uv: vec2<f32>) -> f32 {
  let n = floor(uv); let f = fract(uv);
  var d1 = 8.0; var d2 = 8.0;
  for (var j = -1; j <= 1; j = j + 1) {
    for (var i = -1; i <= 1; i = i + 1) {
      let g = vec2<f32>(f32(i), f32(j));
      let o = vec2<f32>(iceHash21(n + g), iceHash21(n + g + vec2<f32>(17.3, 41.9)));
      let r = g + o - f;
      let d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
    }
  }
  return smoothstep(0.10, 0.01, sqrt(d2) - sqrt(d1));
}

@fragment fn fs_main(input: OpticsVertOut) -> @location(0) vec4<f32> {
  let N = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);
  let ndv = clamp(dot(N, V), 0.0, 1.0);
  let crackDepth = aura.u_iceParams.x;
  let frostAmt = aura.u_iceParams.y;
  let bubbleAmt = aura.u_iceParams.z;
  let ior = aura.u_iceParams.w;

  let pShift = V.xz * crackDepth * 0.22;
  var crack = 0.0;
  var bub = 0.0;
  for (var layer = 1; layer <= 3; layer = layer + 1) {
    let fl = f32(layer);
    let luv = input.vUv * (4.0 + fl * 1.6) - pShift * fl;
    crack = crack + iceCrackLayer(luv) * (0.55 / fl);
    let bCell = fract(luv * 2.2) - vec2<f32>(0.5);
    bub = bub + smoothstep(0.24, 0.08, length(bCell)) * step(0.68, iceHash21(floor(luv * 2.2) + vec2<f32>(fl))) * (0.5 / fl);
  }
  let frost = smoothstep(0.35, 0.85, fract(sin(dot(floor(input.vUv * 48.0), vec2<f32>(12.98, 78.23))) * 43758.54)) * frostAmt;
  let f0 = pow((ior - 1.0) / (ior + 1.0), 2.0);
  let F = f0 + (1.0 - f0) * pow(1.0 - ndv, 5.0);
  let L = normalize(vec3<f32>(0.45, 0.82, 0.35));
  let wrap = clamp((dot(N, L) + 0.55) / 1.55, 0.0, 1.0);
  let spec = pow(max(dot(N, normalize(L + V)), 0.0), mix(180.0, 22.0, frost)) * (1.2 - frost * 0.6);
  let deepCol = aura.u_iceSubsurface * (0.35 + 0.65 * wrap);
  let col = mix(deepCol, vec3<f32>(0.94, 0.98, 1.0), clamp(crack * 0.85 + bub * bubbleAmt + frost * 0.65 + F * 0.7, 0.0, 1.0)) + vec3<f32>(spec);
  return vec4<f32>(max(col, vec3<f32>(0.0)), 1.0);
}
`;

export function createIceCrystalShaderSpec(options: IceCrystalOptions = {}): OpticsShaderSpec {
  const norm = normalizeIceCrystalOptions(options);
  const uniforms: Record<string, OpticsUniformSpec> = Object.freeze({
    u_iceParams: Object.freeze({
      type: "vec4" as const,
      value: [norm.crackDepth, norm.frostAmount, norm.bubbles, norm.ior]
    }),
    u_iceSubsurface: Object.freeze({ type: "vec3" as const, value: [...norm.subsurfaceColor] })
  });
  const glsl = Object.freeze({ vertex: OPTICS_VERTEX_GLSL, fragment: ICE_CRYSTAL_FRAGMENT_GLSL });
  return Object.freeze({
    id: "ice-crystal",
    glsl,
    standaloneGlsl: buildStandaloneGlsl(glsl, uniforms),
    wgsl: Object.freeze({ vertex: OPTICS_VERTEX_WGSL, fragment: ICE_CRYSTAL_FRAGMENT_WGSL }),
    uniforms,
    metadata: Object.freeze({
      crackDepth: norm.crackDepth,
      frostAmount: norm.frostAmount,
      bubbles: norm.bubbles,
      ior: norm.ior
    })
  });
}

/* -------------------------------------------------------------------------- */
/* 4. Blackbody Kelvin Lava Crust                                             */
/* -------------------------------------------------------------------------- */

/**
 * Physical Planck/Tanner blackbody radiator evaluator (`temperatureK > 0`).
 * Returns strictly finite normalized chromaticity RGB in `[0, 1]` and relative
 * emission luminance scale for volcanic magma and thermal shaders.
 */
export function evaluateBlackbodyKelvin(temperatureK: number): BlackbodyKelvinResult {
  assertPositive("evaluateBlackbodyKelvin", "temperatureK", temperatureK);
  const T = Math.max(800, Math.min(12000, temperatureK));
  const t100 = T / 100.0;
  let r: number;
  let g: number;
  let b: number;
  if (t100 <= 66.0) {
    r = 1.0;
    g = Math.max(0, Math.min(1, (99.4708025861 * Math.log(t100) - 161.1195681661) / 255.0));
    b = t100 <= 19.0
      ? 0.0
      : Math.max(0, Math.min(1, (138.5177312231 * Math.log(t100 - 10.0) - 305.0447927307) / 255.0));
  } else {
    r = Math.max(0, Math.min(1, (329.698727446 * Math.pow(t100 - 60.0, -0.1332047592)) / 255.0));
    g = Math.max(0, Math.min(1, (288.1221695283 * Math.pow(t100 - 60.0, -0.0755148492)) / 255.0));
    b = 1.0;
  }
  // Low-temperature incandescent fade below 1600K so basalt cooling transitions smoothly
  const heatFactor = Math.max(0, Math.min(1, (temperatureK - 750) / 850));
  const linR = srgbToLinear(r) * Math.max(0.15, heatFactor);
  const linG = srgbToLinear(g) * Math.max(0.02, heatFactor * heatFactor);
  const linB = srgbToLinear(b) * Math.max(0.0, heatFactor * heatFactor * heatFactor);
  const emissionScale = Math.pow(T / 1200.0, 2.2);
  return Object.freeze({
    temperatureK,
    rgb: Object.freeze([Math.min(1, linR), Math.min(1, linG), Math.min(1, linB)] as const),
    emissionScale
  });
}

export function normalizeLavaCrustOptions(options: LavaCrustOptions = {}): NormalizedLavaCrustOptions {
  const flowSpeed = assertRange("createLavaCrustShaderSpec", "flowSpeed", options.flowSpeed ?? 0.35, 0.0, 20.0);
  const crustRatio = assertRange("createLavaCrustShaderSpec", "crustRatio", options.crustRatio ?? 0.58, 0.0, 1.0);
  const temperatureK = assertRange("createLavaCrustShaderSpec", "temperatureK", options.temperatureK ?? 1350, 800, 6000);
  const scale = assertPositive("createLavaCrustShaderSpec", "scale", options.scale ?? 3.0);
  const bb = evaluateBlackbodyKelvin(temperatureK);
  return Object.freeze({
    flowSpeed,
    crustRatio,
    temperatureK,
    scale,
    blackbodyColor: bb.rgb
  });
}

const LAVA_CRUST_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec2 vUv;
out vec4 outColor;

float lavaHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float lavaNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(lavaHash(i), lavaHash(i + vec2(1.0, 0.0)), u.x), mix(lavaHash(i + vec2(0.0, 1.0)), lavaHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float lavaFbm(vec2 p) {
  float s = 0.0; float a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * lavaNoise(p); p = p * 2.02 + vec2(9.2, 4.1); a *= 0.5; }
  return s;
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float flowSpeed = u_lavaParams.x;
  float crustRatio = u_lavaParams.y;
  float scale = u_lavaParams.z;
  float emisScale = u_lavaParams.w;

  vec2 uv = vUv * scale + vec2(uTime * flowSpeed * 0.22, -uTime * flowSpeed * 0.14);
  float warp = lavaFbm(uv * 1.3);
  float field = lavaFbm(uv * 2.0 + vec2(warp * 1.6, -warp * 1.2));
  float molten = 1.0 - smoothstep(crustRatio - 0.14, crustRatio + 0.10, field);
  vec3 crustCol = vec3(0.045, 0.042, 0.048) * (0.7 + 0.5 * lavaNoise(uv * 9.0));
  vec3 L = normalize(vec3(0.4, 0.8, 0.4));
  float ndl = max(dot(N, L), 0.0);
  float spec = pow(max(dot(N, normalize(L + V)), 0.0), 32.0) * 0.18 * (1.0 - molten);
  vec3 hotCore = mix(u_lavaColor * 0.75, u_lavaColor * 1.6 + vec3(0.25, 0.12, 0.02), molten);
  vec3 col = crustCol * (0.35 + 0.65 * ndl) + vec3(spec) + hotCore * molten * emisScale;
  outColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;

const LAVA_CRUST_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct OpticsVertOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};

fn lavaHash(p: vec2<f32>) -> f32 { return fract(sin(dot(p, vec2<f32>(127.1, 311.7))) * 43758.5453); }
fn lavaNoise(p: vec2<f32>) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(mix(lavaHash(i), lavaHash(i + vec2<f32>(1.0, 0.0)), u.x), mix(lavaHash(i + vec2<f32>(0.0, 1.0)), lavaHash(i + vec2<f32>(1.0, 1.0)), u.x), u.y);
}
fn lavaFbm(pIn: vec2<f32>) -> f32 {
  var p = pIn; var s = 0.0; var a = 0.5;
  for (var i = 0; i < 4; i = i + 1) { s = s + a * lavaNoise(p); p = p * 2.02 + vec2<f32>(9.2, 4.1); a = a * 0.5; }
  return s;
}

@fragment fn fs_main(input: OpticsVertOut) -> @location(0) vec4<f32> {
  let N = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);
  let flowSpeed = aura.u_lavaParams.x;
  let crustRatio = aura.u_lavaParams.y;
  let scale = aura.u_lavaParams.z;
  let emisScale = aura.u_lavaParams.w;

  let uv = input.vUv * scale + vec2<f32>(aura.u_time * flowSpeed * 0.22, -aura.u_time * flowSpeed * 0.14);
  let warp = lavaFbm(uv * 1.3);
  let field = lavaFbm(uv * 2.0 + vec2<f32>(warp * 1.6, -warp * 1.2));
  let molten = 1.0 - smoothstep(crustRatio - 0.14, crustRatio + 0.10, field);
  let crustCol = vec3<f32>(0.045, 0.042, 0.048) * (0.7 + 0.5 * lavaNoise(uv * 9.0));
  let L = normalize(vec3<f32>(0.4, 0.8, 0.4));
  let ndl = max(dot(N, L), 0.0);
  let spec = pow(max(dot(N, normalize(L + V)), 0.0), 32.0) * 0.18 * (1.0 - molten);
  let hotCore = mix(aura.u_lavaColor * 0.75, aura.u_lavaColor * 1.6 + vec3<f32>(0.25, 0.12, 0.02), molten);
  let col = crustCol * (0.35 + 0.65 * ndl) + vec3<f32>(spec) + hotCore * molten * emisScale;
  return vec4<f32>(max(col, vec3<f32>(0.0)), 1.0);
}
`;

export function createLavaCrustShaderSpec(options: LavaCrustOptions = {}): OpticsShaderSpec {
  const norm = normalizeLavaCrustOptions(options);
  const bb = evaluateBlackbodyKelvin(norm.temperatureK);
  const uniforms: Record<string, OpticsUniformSpec> = Object.freeze({
    u_lavaParams: Object.freeze({
      type: "vec4" as const,
      value: [norm.flowSpeed, norm.crustRatio, norm.scale, bb.emissionScale]
    }),
    u_lavaColor: Object.freeze({ type: "vec3" as const, value: [...norm.blackbodyColor] })
  });
  const glsl = Object.freeze({ vertex: OPTICS_VERTEX_GLSL, fragment: LAVA_CRUST_FRAGMENT_GLSL });
  return Object.freeze({
    id: "lava-crust",
    glsl,
    standaloneGlsl: buildStandaloneGlsl(glsl, uniforms),
    wgsl: Object.freeze({ vertex: OPTICS_VERTEX_WGSL, fragment: LAVA_CRUST_FRAGMENT_WGSL }),
    uniforms,
    metadata: Object.freeze({
      flowSpeed: norm.flowSpeed,
      crustRatio: norm.crustRatio,
      temperatureK: norm.temperatureK,
      scale: norm.scale,
      emissionScale: bb.emissionScale
    })
  });
}

/* -------------------------------------------------------------------------- */
/* 5. Pulsing Subsurface Bioluminescent                                       */
/* -------------------------------------------------------------------------- */

export function normalizeBioluminescentOptions(options: BioluminescentOptions = {}): NormalizedBioluminescentOptions {
  return Object.freeze({
    pulseHz: assertRange("createBioluminescentShaderSpec", "pulseHz", options.pulseHz ?? 1.2, 0.0, 20.0),
    veinColor: parseColor("createBioluminescentShaderSpec", options.veinColor, [0.03, 0.89, 0.69]),
    baseColor: parseColor("createBioluminescentShaderSpec", options.baseColor, [0.003, 0.012, 0.024]),
    translucency: assertRange("createBioluminescentShaderSpec", "translucency", options.translucency ?? 0.55, 0.0, 1.0),
    scale: assertPositive("createBioluminescentShaderSpec", "scale", options.scale ?? 3.2)
  });
}

/** Deterministic bioluminescent harmonic pulse intensity in `[0, 1]`. */
export function evaluateBioluminescentPulse(timeSeconds: number, pulseHz = 1.2, spatialPhase = 0): number {
  assertFinite("evaluateBioluminescentPulse", "timeSeconds", timeSeconds);
  assertRange("evaluateBioluminescentPulse", "pulseHz", pulseHz, 0.0, 20.0);
  assertFinite("evaluateBioluminescentPulse", "spatialPhase", spatialPhase);
  const w = Math.sin(2.0 * Math.PI * pulseHz * timeSeconds - spatialPhase);
  return Math.max(0, Math.min(1, 0.28 + 0.72 * Math.pow(w * 0.5 + 0.5, 2.0)));
}

const BIOLUM_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec2 vUv;
out vec4 outColor;

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float pulseHz = u_bioParams.x;
  float translucency = u_bioParams.y;
  float scale = u_bioParams.z;

  vec3 p = vLocalPos * scale;
  float ridge = 1.0 - abs(sin(p.x * 2.1 + sin(p.y * 2.7 + p.z * 1.9)) * cos(p.z * 2.3 - sin(p.x * 1.7)));
  float vein = pow(clamp(ridge, 0.0, 1.0), 5.0);
  float wave = sin(6.2831853 * pulseHz * uTime - length(p) * 1.4);
  float pulse = 0.28 + 0.72 * pow(wave * 0.5 + 0.5, 2.0);
  float rim = pow(1.0 - ndv, 2.2) * translucency;
  vec3 L = normalize(vec3(0.4, 0.85, 0.35));
  float wrap = clamp((dot(N, L) + 0.45) / 1.45, 0.0, 1.0);
  vec3 col = u_bioBase * (0.3 + 0.7 * wrap) + u_bioVein * (vein * pulse * 1.65 + rim * 0.85);
  outColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;

const BIOLUM_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct OpticsVertOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};

@fragment fn fs_main(input: OpticsVertOut) -> @location(0) vec4<f32> {
  let N = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);
  let ndv = clamp(dot(N, V), 0.0, 1.0);
  let pulseHz = aura.u_bioParams.x;
  let translucency = aura.u_bioParams.y;
  let scale = aura.u_bioParams.z;

  let p = input.vLocalPos * scale;
  let ridge = 1.0 - abs(sin(p.x * 2.1 + sin(p.y * 2.7 + p.z * 1.9)) * cos(p.z * 2.3 - sin(p.x * 1.7)));
  let vein = pow(clamp(ridge, 0.0, 1.0), 5.0);
  let wave = sin(6.2831853 * pulseHz * aura.u_time - length(p) * 1.4);
  let pulse = 0.28 + 0.72 * pow(wave * 0.5 + 0.5, 2.0);
  let rim = pow(1.0 - ndv, 2.2) * translucency;
  let L = normalize(vec3<f32>(0.4, 0.85, 0.35));
  let wrap = clamp((dot(N, L) + 0.45) / 1.45, 0.0, 1.0);
  let col = aura.u_bioBase * (0.3 + 0.7 * wrap) + aura.u_bioVein * (vein * pulse * 1.65 + rim * 0.85);
  return vec4<f32>(max(col, vec3<f32>(0.0)), 1.0);
}
`;

export function createBioluminescentShaderSpec(options: BioluminescentOptions = {}): OpticsShaderSpec {
  const norm = normalizeBioluminescentOptions(options);
  const uniforms: Record<string, OpticsUniformSpec> = Object.freeze({
    u_bioParams: Object.freeze({
      type: "vec4" as const,
      value: [norm.pulseHz, norm.translucency, norm.scale, 0]
    }),
    u_bioVein: Object.freeze({ type: "vec3" as const, value: [...norm.veinColor] }),
    u_bioBase: Object.freeze({ type: "vec3" as const, value: [...norm.baseColor] })
  });
  const glsl = Object.freeze({ vertex: OPTICS_VERTEX_GLSL, fragment: BIOLUM_FRAGMENT_GLSL });
  return Object.freeze({
    id: "bioluminescent",
    glsl,
    standaloneGlsl: buildStandaloneGlsl(glsl, uniforms),
    wgsl: Object.freeze({ vertex: OPTICS_VERTEX_WGSL, fragment: BIOLUM_FRAGMENT_WGSL }),
    uniforms,
    metadata: Object.freeze({
      pulseHz: norm.pulseHz,
      translucency: norm.translucency,
      scale: norm.scale
    })
  });
}

/* -------------------------------------------------------------------------- */
/* 6. Wobbling Translucent Slime Gel                                          */
/* -------------------------------------------------------------------------- */

export function normalizeSlimeGelOptions(options: SlimeGelOptions = {}): NormalizedSlimeGelOptions {
  return Object.freeze({
    wobble: assertRange("createSlimeGelShaderSpec", "wobble", options.wobble ?? 0.35, 0.0, 2.0),
    color: parseColor("createSlimeGelShaderSpec", options.color, [0.11, 0.79, 0.07]),
    transmission: assertRange("createSlimeGelShaderSpec", "transmission", options.transmission ?? 0.78, 0.0, 1.0),
    ior: assertRange("createSlimeGelShaderSpec", "ior", options.ior ?? 1.36, 1.0, 2.5)
  });
}

const SLIME_VERTEX_GLSL = /* glsl */ `
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec3 vLocalPos;
out vec2 vUv;
void main() {
  float wob = u_slimeParams.x;
  float jiggle = sin(position.y * 4.5 + uTime * 3.6) * cos(position.x * 3.8 - uTime * 2.9) * wob * 0.08;
  vec3 displaced = position + normal * jiggle;
  vec4 world = modelMatrix * vec4(displaced, 1.0);
  vWorldPos = world.xyz;
  vWorldNormal = normalize(normalMatrix * normal);
  vLocalPos = displaced;
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const SLIME_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
struct OpticsVertOut {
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
) -> OpticsVertOut {
  let wob = aura.u_slimeParams.x;
  let jiggle = sin(a_position.y * 4.5 + aura.u_time * 3.6) * cos(a_position.x * 3.8 - aura.u_time * 2.9) * wob * 0.08;
  let displaced = a_position + a_normal * jiggle;
  let world = aura.u_modelMatrix * vec4<f32>(displaced, 1.0);
  var out: OpticsVertOut;
  out.vWorldPos = world.xyz;
  out.vWorldNormal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.vLocalPos = displaced;
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}
`;

const SLIME_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec2 vUv;
out vec4 outColor;

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float transmission = u_slimeParams.y;
  float ior = u_slimeParams.z;
  float f0 = pow((ior - 1.0) / (ior + 1.0), 2.0);
  float F = f0 + (1.0 - f0) * pow(1.0 - ndv, 5.0);
  vec3 L = normalize(vec3(0.45, 0.85, 0.35));
  float wrap = clamp((dot(N, L) + 0.6) / 1.6, 0.0, 1.0);
  float spec = pow(max(dot(N, normalize(L + V)), 0.0), 140.0) * 1.45;
  float bubble = smoothstep(0.18, 0.06, length(fract(vLocalPos * 6.0) - 0.5)) * 0.32;
  vec3 body = u_slimeColor * (0.45 + 0.65 * wrap + bubble);
  vec3 rimGlow = (u_slimeColor * 0.6 + vec3(0.45)) * F;
  float alpha = clamp(1.0 - transmission * 0.65 * ndv + F * 0.4, 0.22, 0.98);
  outColor = vec4(max(body + rimGlow + vec3(spec), vec3(0.0)), alpha);
}
`;

const SLIME_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct OpticsVertOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};

@fragment fn fs_main(input: OpticsVertOut) -> @location(0) vec4<f32> {
  let N = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);
  let ndv = clamp(dot(N, V), 0.0, 1.0);
  let transmission = aura.u_slimeParams.y;
  let ior = aura.u_slimeParams.z;
  let f0 = pow((ior - 1.0) / (ior + 1.0), 2.0);
  let F = f0 + (1.0 - f0) * pow(1.0 - ndv, 5.0);
  let L = normalize(vec3<f32>(0.45, 0.85, 0.35));
  let wrap = clamp((dot(N, L) + 0.6) / 1.6, 0.0, 1.0);
  let spec = pow(max(dot(N, normalize(L + V)), 0.0), 140.0) * 1.45;
  let bubble = smoothstep(0.18, 0.06, length(fract(input.vLocalPos * 6.0) - vec3<f32>(0.5))) * 0.32;
  let body = aura.u_slimeColor * (0.45 + 0.65 * wrap + bubble);
  let rimGlow = (aura.u_slimeColor * 0.6 + vec3<f32>(0.45)) * F;
  let alpha = clamp(1.0 - transmission * 0.65 * ndv + F * 0.4, 0.22, 0.98);
  return vec4<f32>(max(body + rimGlow + vec3<f32>(spec), vec3<f32>(0.0)), alpha);
}
`;

export function createSlimeGelShaderSpec(options: SlimeGelOptions = {}): OpticsShaderSpec {
  const norm = normalizeSlimeGelOptions(options);
  const uniforms: Record<string, OpticsUniformSpec> = Object.freeze({
    u_slimeParams: Object.freeze({
      type: "vec4" as const,
      value: [norm.wobble, norm.transmission, norm.ior, 0]
    }),
    u_slimeColor: Object.freeze({ type: "vec3" as const, value: [...norm.color] })
  });
  const glsl = Object.freeze({ vertex: SLIME_VERTEX_GLSL, fragment: SLIME_FRAGMENT_GLSL });
  return Object.freeze({
    id: "slime-gel",
    glsl,
    standaloneGlsl: buildStandaloneGlsl(glsl, uniforms),
    wgsl: Object.freeze({ vertex: SLIME_VERTEX_WGSL, fragment: SLIME_FRAGMENT_WGSL }),
    uniforms,
    transparent: true,
    depthWrite: false,
    metadata: Object.freeze({
      wobble: norm.wobble,
      transmission: norm.transmission,
      ior: norm.ior
    })
  });
}
