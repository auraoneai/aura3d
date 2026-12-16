/**
 * Aura3D 6.3.0 — Wet Urban Streets, Wet Automotive, Optical Prism Lenses,
 * Architectural Runoff Weathering Atlas & Parallax Interior Window Shaders.
 *
 * Dual WebGL2 (GLSL ES 3.00) + WebGPU (WGSL) material shader specs with zero
 * top-level side effects and 0 B minimal WebGL2 startup impact.
 *
 * MIT / CC0 Attribution:
 * - Porosity darkening (`1 - 0.643 * wetness`), IOR 1.333 clearcoat water film,
 *   capillary puddle feathering, coat-normal flattening, dry-zone exclusion
 *   rectangles, gravity-damped downward architectural runoff weathering
 *   (`R=rust, G=moss/splash, B=soot, A=edgeWear`), and 1.3–2.2 m parallax
 *   virtual interior sash windows: adapted from `w1379/Edinburgh-Through-the-Lens`
 *   (MIT License) and standard dielectric water optics.
 * - 3D Voronoi F1 rain-bead clearcoat perturbation, axle-distance road spray,
 *   dual-arc UV wiper-cleared windscreen, and `pingpong` optical prism
 *   automotive brake/tail-light lens facets: procedural dual-backend Aura3D
 *   6.3.0 shaders (MIT License).
 */

export type WetUrbanShaderId =
  | "wet-pavement"
  | "wet-car-paint"
  | "wiper-glass"
  | "prism-lens"
  | "weathered-facade"
  | "interior-window";

export type WetPavementSubstrate = "asphalt" | "cobble" | "flagstone";

export type WetUrbanUniformType = "f32" | "i32" | "u32" | "bool" | "vec2" | "vec3" | "vec4";

export interface WetUrbanUniformSpec {
  readonly type: WetUrbanUniformType;
  readonly value: number | boolean | readonly number[];
}

export interface WetUrbanShaderSpec {
  readonly id: WetUrbanShaderId;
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
  readonly uniforms: Readonly<Record<string, WetUrbanUniformSpec>>;
  readonly transparent?: boolean;
  readonly depthWrite?: boolean;
  readonly doubleSided?: boolean;
  readonly metadata: Readonly<Record<string, unknown>>;
}

export type WetUrbanColorInput = string | readonly [number, number, number];

export interface WetPavementOptions {
  /** Pavement substrate preset (default `"asphalt"`). */
  readonly substrate?: WetPavementSubstrate;
  /** Global surface wetness in [0, 1] driving porosity darkening `1 - 0.643 * wetness` (default 0.78). */
  readonly wetness?: number;
  /** Standing puddle coverage in [0, 1] (default 0.45). */
  readonly puddleCoverage?: number;
  /** Enable animated concentric rain-ring micro-ripples inside puddles (default true). */
  readonly rainRipples?: boolean;
  /** World XZ exclusion rectangles `[minX, minZ, maxX, maxZ]` kept dry (up to 4 zones). */
  readonly dryZones?: readonly (readonly [number, number, number, number])[];
}

export interface WetCarPaintOptions {
  /** Base lacquer colour as CSS hex or linear RGB tuple (default `"#6e1118"`). */
  readonly color?: WetUrbanColorInput;
  /** 3D Voronoi F1 rain droplet coverage perturbing coat normal only in [0, 1] (default 0.65). */
  readonly rainBeads?: number;
  /** Lower-body axle-distance wheel spray & road grime intensity in [0, 1] (default 0.35). */
  readonly roadSpray?: number;
  /** Enable 3D metallic micro-flake sparkle in basecoat (default true). */
  readonly flakes?: boolean;
  /** Clearcoat weight in [0, 1] (default 1.0). */
  readonly clearcoat?: number;
  /** Half-wheelbase along local/world Z in metres for front/rear wheel-well spray falloff (default 1.35). */
  readonly wheelBaseZ?: number;
  /** Max vertical sill spray height in metres (default 0.48). */
  readonly sprayHeight?: number;
}

export interface WiperGlassOptions {
  /** Number of windscreen wiper sweep arcs: 1 (single central) or 2 (overlapping dual-arc, default 2). */
  readonly arcs?: 1 | 2;
  /** Rain droplet accumulation intensity in [0, 1] (default 0.75). */
  readonly rain?: number;
  /** Wiper blade oscillation speed in rad/s (default 1.35). */
  readonly wiperSpeed?: number;
  /** Laminated glass tint as CSS hex or linear RGB tuple (default `"#141e28"`). */
  readonly tint?: WetUrbanColorInput;
  /** Base glazing alpha in [0.05, 1] (default 0.44). */
  readonly opacity?: number;
}

export interface PrismLensOptions {
  /** Optical acrylic colour as CSS hex or linear RGB tuple (default `"#e61a24"`). */
  readonly color?: WetUrbanColorInput;
  /** Internal LED/filament emissive intensity in [0, 12] (default 2.8). */
  readonly emissiveIntensity?: number;
  /** `pingpong` prism pyramid facet density across UV space in [2, 120] (default 28). */
  readonly facetScale?: number;
  /** Virtual reflector housing depth behind outer acrylic lens in [0.01, 0.5] (default 0.08). */
  readonly housingDepth?: number;
}

export interface RunoffWeatheringAtlas {
  readonly width: number;
  readonly height: number;
  readonly seed: number;
  readonly format: "rgba8unorm";
  /** Seamless RGBA8 data (`R=rust, G=moss/splash, B=soot, A=edgeWear`). */
  readonly data: Uint8Array;
}

export interface WeatheredFacadeOptions {
  /** Base masonry/concrete colour as CSS hex or linear RGB tuple (default `"#8b8479"`). */
  readonly baseColor?: WetUrbanColorInput;
  /** Iron-oxide rust runoff strength in [0, 1] (default 0.35). */
  readonly rust?: number;
  /** Damp moss & ground-splash strength in [0, 1] (default 0.30). */
  readonly moss?: number;
  /** Cornice & urban particulate soot strength in [0, 1] (default 0.40). */
  readonly soot?: number;
  /** Chipped paint / architectural corner edge wear in [0, 1] (default 0.35). */
  readonly edgeWear?: number;
  /** Residual dampness darkening & sheen in [0, 1] (default 0.22). */
  readonly wetness?: number;
}

export interface InteriorWindowOptions {
  /** Virtual interior room depth in metres, clamped to [1.3, 2.2] (default 1.75). */
  readonly depth?: number;
  /** Warm interior tungsten lamp glow in [0, 1] (default 0.78). */
  readonly warmLight?: number;
  /** Side curtain textile colour as CSS hex or linear RGB tuple (default `"#c8bca6"`). */
  readonly curtainColor?: WetUrbanColorInput;
  /** Enable animated vertical gravity rain rivulets on outer glass (default true). */
  readonly rainRivulets?: boolean;
  /** Sash window pane grid `[columns, rows]` (default `[2, 3]`). */
  readonly sashGrid?: readonly [number, number];
}

/* -------------------------------------------------------------------------- */
/* Pure Helpers (Zero Side Effects)                                           */
/* -------------------------------------------------------------------------- */

function clamp(value: number | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function parseColorLinear(
  input: WetUrbanColorInput | undefined,
  fallback: readonly [number, number, number]
): readonly [number, number, number] {
  if (input === undefined) return fallback;
  if (Array.isArray(input)) {
    if (input.length !== 3 || !input.every((v) => typeof v === "number" && Number.isFinite(v))) {
      throw new RangeError("WetUrbanShaders: colour tuple must contain 3 finite numbers.");
    }
    return [clamp(input[0], fallback[0], 0, 4), clamp(input[1], fallback[1], 0, 4), clamp(input[2], fallback[2], 0, 4)];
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
    throw new RangeError(`WetUrbanShaders: invalid hex colour "${input}". Expected #rgb or #rrggbb.`);
  }
  throw new TypeError("WetUrbanShaders: colour must be a hex string or [r, g, b] tuple.");
}

const GLSL_UNIFORM_TYPES: Readonly<Record<WetUrbanUniformType, string>> = Object.freeze({
  f32: "float",
  i32: "int",
  u32: "uint",
  bool: "bool",
  vec2: "vec2",
  vec3: "vec3",
  vec4: "vec4"
});

function buildStandaloneMaterialGlsl(
  glsl: { readonly vertex: string; readonly fragment: string },
  uniforms: Readonly<Record<string, WetUrbanUniformSpec>>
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
/* Shared Vertex Stages (GLSL ES 3.00 + WGSL)                                 */
/* -------------------------------------------------------------------------- */

const SHARED_VERTEX_GLSL = /* glsl */ `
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

const SHARED_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
struct WetUrbanVertexOutput {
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
) -> WetUrbanVertexOutput {
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  var out: WetUrbanVertexOutput;
  out.vWorldPos = world.xyz;
  out.vWorldNormal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.vLocalPos = a_position;
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}
`;

/* -------------------------------------------------------------------------- */
/* 1. Wet Pavement (Asphalt / Cobble / Flagstone)                             */
/* -------------------------------------------------------------------------- */

const WET_PAVEMENT_SUBSTRATE_PRESETS: Readonly<Record<WetPavementSubstrate, {
  readonly code: number;
  readonly baseColor: readonly [number, number, number];
  readonly roughness: number;
  readonly grainScale: number;
}>> = Object.freeze({
  asphalt: Object.freeze({ code: 0, baseColor: [0.145, 0.155, 0.172] as const, roughness: 0.80, grainScale: 16.0 }),
  cobble: Object.freeze({ code: 1, baseColor: [0.225, 0.215, 0.205] as const, roughness: 0.74, grainScale: 6.5 }),
  flagstone: Object.freeze({ code: 2, baseColor: [0.275, 0.262, 0.238] as const, roughness: 0.69, grainScale: 2.2 })
});

const WET_PAVEMENT_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec2 vUv;
out vec4 outColor;

float wpHash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec2 wpHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float wpNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(wpHash21(i), wpHash21(i + vec2(1.0, 0.0)), u.x),
    mix(wpHash21(i + vec2(0.0, 1.0)), wpHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float wpFbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * wpNoise2(p);
    p = p * 2.04 + vec2(11.3, 7.1);
    a *= 0.5;
  }
  return s;
}

float wpRectExclusion(vec2 p, vec4 rect) {
  vec2 d = max(rect.xy - p, p - rect.zw);
  float sdf = length(max(d, vec2(0.0))) + min(max(d.x, d.y), 0.0);
  // 0 inside dry zone, smoothly feathers to 1 over 0.35 m outside border
  return smoothstep(-0.08, 0.35, sdf);
}

vec3 wpSubstratePattern(vec2 xz, float mode, float scale) {
  // Returns (height 0..1, mortarMask 0..1, albedoVar -0.15..0.15)
  if (mode < 0.5) {
    // Asphalt: dense micro-aggregate + subtle tar wheel-track wear
    float fine = wpNoise2(xz * scale * 2.4);
    float coarse = wpFbm(xz * 1.45);
    float h = mix(coarse, fine, 0.35);
    return vec3(h, 0.0, (fine - 0.5) * 0.12);
  } else if (mode < 1.5) {
    // Edinburgh Granite Setts / Cobblestone: staggered rounded blocks + deep mortar joints
    vec2 g = xz * vec2(scale, scale * 0.58);
    float row = floor(g.y);
    g.x += mod(row, 2.0) * 0.5;
    vec2 cell = floor(g);
    vec2 f = fract(g);
    vec2 jitter = (wpHash22(cell) - 0.5) * 0.08;
    vec2 d = abs(f - 0.5 + jitter);
    float edge = max(d.x, d.y);
    float crown = 1.0 - smoothstep(0.32, 0.49, edge);
    float mortar = smoothstep(0.42, 0.49, edge);
    float stoneTint = (wpHash21(cell + 13.7) - 0.5) * 0.22;
    float chip = wpNoise2(xz * scale * 3.0) * 0.18;
    return vec3(clamp(crown * 0.85 + chip * crown, 0.0, 1.0), mortar, stoneTint);
  } else {
    // Flagstone: running-bond Caithness slabs with sharp mortar seams & slab patina
    vec2 g = xz * vec2(scale * 0.85, scale * 0.55);
    float row = floor(g.y);
    g.x += mod(row, 2.0) * 0.37;
    vec2 cell = floor(g);
    vec2 f = fract(g);
    vec2 d = abs(f - 0.5);
    float edge = max(d.x, d.y);
    float mortar = smoothstep(0.465, 0.495, edge);
    float slabHeight = (1.0 - mortar) * (0.72 + 0.22 * wpFbm(xz * 2.5 + cell * 3.1));
    float stoneTint = (wpHash21(cell + 4.9) - 0.5) * 0.16;
    return vec3(slabHeight, mortar, stoneTint);
  }
}

vec2 wpRainRipplesGrad(vec2 xz, float timeSec) {
  vec2 grad = vec2(0.0);
  for (int layer = 0; layer < 3; layer++) {
    float fl = float(layer);
    vec2 p = xz * (2.6 + fl * 1.15) + vec2(fl * 13.7, fl * 7.3);
    vec2 cell = floor(p);
    vec2 f = fract(p);
    vec2 rnd = wpHash22(cell + fl * 19.1);
    float phase = fract(timeSec * (0.68 + 0.24 * rnd.x) + rnd.y);
    vec2 delta = f - (0.2 + 0.6 * rnd);
    float dist = length(delta);
    float radius = phase * 0.48;
    float ring = sin((dist - radius) * 44.0) * exp(-abs(dist - radius) * 16.0);
    float fade = (1.0 - phase) * smoothstep(0.02, 0.09, phase) * smoothstep(0.5, 0.12, dist);
    vec2 dir = delta / max(dist, 0.001);
    grad += dir * ring * fade * 0.28;
  }
  return grad;
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec2 xz = vWorldPos.xz;

  float mode = u_substrateParams.x;
  float macroRough = u_substrateParams.y;
  float grainScale = u_substrateParams.z;
  float baseWetness = u_wetnessParams.x;
  float puddleCoverage = u_wetnessParams.y;
  float ripplesEnabled = u_wetnessParams.z;
  float dryCount = u_wetnessParams.w;

  // Dry-zone exclusion rectangles [minX, minZ, maxX, maxZ]
  float dryMask = 1.0;
  if (dryCount > 0.5) dryMask = min(dryMask, wpRectExclusion(xz, u_dryZone0));
  if (dryCount > 1.5) dryMask = min(dryMask, wpRectExclusion(xz, u_dryZone1));
  if (dryCount > 2.5) dryMask = min(dryMask, wpRectExclusion(xz, u_dryZone2));
  if (dryCount > 3.5) dryMask = min(dryMask, wpRectExclusion(xz, u_dryZone3));

  vec3 sub = wpSubstratePattern(xz, mode, grainScale);
  vec3 subDx = wpSubstratePattern(xz + vec2(0.015, 0.0), mode, grainScale);
  vec3 subDz = wpSubstratePattern(xz + vec2(0.0, 0.015), mode, grainScale);
  vec3 subNormal = normalize(N + vec3(sub.x - subDx.x, 0.0, sub.x - subDz.x) * 2.2);

  // Standing puddle basin field + mortar water collection + capillary wet-halo feathering
  float basin = wpFbm(xz * 0.26) * 0.72 + (1.0 - sub.x) * 0.22 + sub.y * 0.24;
  float puddleThresh = 1.0 - clamp(puddleCoverage, 0.0, 1.0);
  float puddleRaw = smoothstep(puddleThresh - 0.06, puddleThresh + 0.09, basin);
  float capillaryHalo = smoothstep(puddleThresh - 0.20, puddleThresh + 0.02, basin);
  float puddleMask = puddleRaw * dryMask * smoothstep(0.05, 0.25, baseWetness);
  float localWetness = clamp((baseWetness * 0.85 + capillaryHalo * 0.35 + puddleMask * 0.5) * dryMask, 0.0, 1.0);

  // Edinburgh porous dielectric darkening: 1 - 0.643 * wetness
  float porosityDarken = 1.0 - 0.643 * localWetness;
  vec3 dryAlbedo = clamp(u_substrateColor + vec3(sub.z) - vec3(sub.y * 0.09), 0.02, 0.95);
  vec3 wetAlbedo = dryAlbedo * porosityDarken;

  // Coat-normal flattening inside puddles + optional animated rain micro-ripples
  vec3 coatN = normalize(mix(subNormal, N, puddleMask * 0.96));
  if (ripplesEnabled > 0.5 && puddleMask > 0.01) {
    vec2 rGrad = wpRainRipplesGrad(xz, uTime) * puddleMask;
    coatN = normalize(coatN + vec3(rGrad.x, 0.0, rGrad.y));
  }

  // Water clearcoat Fresnel at exact IOR 1.333: F0 = ((1.333-1)/(1.333+1))^2 = 0.020373
  float f0Water = 0.020373;
  float ndotvCoat = clamp(dot(coatN, V), 0.0, 1.0);
  float fresnelWater = f0Water + (1.0 - f0Water) * pow(1.0 - ndotvCoat, 5.0);

  // Dual-lobe street illumination (cool overcast sky + warm sodium/amber streetlamp key)
  vec3 Lkey = normalize(vec3(0.42, 0.76, 0.49));
  vec3 Hbase = normalize(Lkey + V);
  vec3 Hcoat = normalize(Lkey + V);
  float ndotl = max(dot(subNormal, Lkey), 0.0);
  float baseRough = mix(macroRough, macroRough * 0.48, localWetness);
  float baseSpecPow = mix(64.0, 10.0, baseRough * baseRough);
  float baseSpec = pow(max(dot(subNormal, Hbase), 0.0), baseSpecPow) * (0.04 + 0.08 * localWetness);

  // Crisp water clearcoat mirror lobe inside puddles + damp specular film outside
  float coatRough = mix(0.24, 0.025, puddleMask);
  float coatPow = mix(360.0, 28.0, coatRough);
  float coatSpec = pow(max(dot(coatN, Hcoat), 0.0), coatPow) * (0.45 + 1.15 * puddleMask);

  // Analytical reflection of moody wet-street sky & warm lamp glow
  vec3 R = reflect(-V, coatN);
  float skyGrad = clamp(R.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 skyRefl = mix(vec3(0.08, 0.11, 0.15), vec3(0.36, 0.46, 0.58), pow(skyGrad, 0.75));
  float lampGlint = pow(max(dot(R, normalize(vec3(-0.35, 0.48, -0.80))), 0.0), mix(18.0, 96.0, puddleMask));
  vec3 envRefl = skyRefl + vec3(1.05, 0.72, 0.36) * lampGlint * 0.85;

  vec3 hemi = mix(vec3(0.07, 0.08, 0.10), vec3(0.32, 0.39, 0.48), clamp(subNormal.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 diffuse = wetAlbedo * (hemi + vec3(0.95, 0.86, 0.74) * ndotl * 0.82);
  float coatWeight = clamp(localWetness * 0.55 + puddleMask * 0.45, 0.0, 1.0);
  vec3 color = diffuse * (1.0 - fresnelWater * coatWeight * 0.65)
    + vec3(baseSpec) * vec3(0.85, 0.90, 0.96)
    + (envRefl * fresnelWater + vec3(1.0, 0.92, 0.82) * coatSpec * fresnelWater) * coatWeight;

  outColor = vec4(max(color, vec3(0.0)), 1.0);
}
`;

const WET_PAVEMENT_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct WetUrbanVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};

fn wpHash21(p0: vec2<f32>) -> f32 {
  var p = fract(p0 * vec2<f32>(123.34, 456.21));
  p = p + vec2<f32>(dot(p, p + vec2<f32>(45.32)));
  return fract(p.x * p.y);
}

fn wpHash22(p0: vec2<f32>) -> vec2<f32> {
  var p3 = fract(vec3<f32>(p0.x, p0.y, p0.x) * vec3<f32>(0.1031, 0.1030, 0.0973));
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.xx + p3.yz) * p3.zy);
}

fn wpNoise2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(wpHash21(i), wpHash21(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(wpHash21(i + vec2<f32>(0.0, 1.0)), wpHash21(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}

fn wpFbm(p0: vec2<f32>) -> f32 {
  var p = p0;
  var s = 0.0;
  var a = 0.5;
  for (var i = 0; i < 4; i = i + 1) {
    s = s + a * wpNoise2(p);
    p = p * 2.04 + vec2<f32>(11.3, 7.1);
    a = a * 0.5;
  }
  return s;
}

fn wpRectExclusion(p: vec2<f32>, rect: vec4<f32>) -> f32 {
  let d = max(rect.xy - p, p - rect.zw);
  let sdf = length(max(d, vec2<f32>(0.0))) + min(max(d.x, d.y), 0.0);
  return smoothstep(-0.08, 0.35, sdf);
}

fn wpSubstratePattern(xz: vec2<f32>, mode: f32, scale: f32) -> vec3<f32> {
  if (mode < 0.5) {
    let fine = wpNoise2(xz * scale * 2.4);
    let coarse = wpFbm(xz * 1.45);
    return vec3<f32>(mix(coarse, fine, 0.35), 0.0, (fine - 0.5) * 0.12);
  } else if (mode < 1.5) {
    var g = xz * vec2<f32>(scale, scale * 0.58);
    let row = floor(g.y);
    g.x = g.x + (row - 2.0 * floor(row * 0.5)) * 0.5;
    let cell = floor(g);
    let f = fract(g);
    let jitter = (wpHash22(cell) - vec2<f32>(0.5)) * 0.08;
    let d = abs(f - vec2<f32>(0.5) + jitter);
    let edge = max(d.x, d.y);
    let crown = 1.0 - smoothstep(0.32, 0.49, edge);
    let mortar = smoothstep(0.42, 0.49, edge);
    let stoneTint = (wpHash21(cell + vec2<f32>(13.7)) - 0.5) * 0.22;
    let chip = wpNoise2(xz * scale * 3.0) * 0.18;
    return vec3<f32>(clamp(crown * 0.85 + chip * crown, 0.0, 1.0), mortar, stoneTint);
  } else {
    var g = xz * vec2<f32>(scale * 0.85, scale * 0.55);
    let row = floor(g.y);
    g.x = g.x + (row - 2.0 * floor(row * 0.5)) * 0.37;
    let cell = floor(g);
    let f = fract(g);
    let d = abs(f - vec2<f32>(0.5));
    let edge = max(d.x, d.y);
    let mortar = smoothstep(0.465, 0.495, edge);
    let slabHeight = (1.0 - mortar) * (0.72 + 0.22 * wpFbm(xz * 2.5 + cell * 3.1));
    let stoneTint = (wpHash21(cell + vec2<f32>(4.9)) - 0.5) * 0.16;
    return vec3<f32>(slabHeight, mortar, stoneTint);
  }
}

fn wpRainRipplesGrad(xz: vec2<f32>, timeSec: f32) -> vec2<f32> {
  var grad = vec2<f32>(0.0);
  for (var layer = 0; layer < 3; layer = layer + 1) {
    let fl = f32(layer);
    let p = xz * (2.6 + fl * 1.15) + vec2<f32>(fl * 13.7, fl * 7.3);
    let cell = floor(p);
    let f = fract(p);
    let rnd = wpHash22(cell + vec2<f32>(fl * 19.1));
    let phase = fract(timeSec * (0.68 + 0.24 * rnd.x) + rnd.y);
    let delta = f - (vec2<f32>(0.2) + 0.6 * rnd);
    let dist = length(delta);
    let radius = phase * 0.48;
    let ring = sin((dist - radius) * 44.0) * exp(-abs(dist - radius) * 16.0);
    let fade = (1.0 - phase) * smoothstep(0.02, 0.09, phase) * smoothstep(0.5, 0.12, dist);
    let dir = delta / max(dist, 0.001);
    grad = grad + dir * ring * fade * 0.28;
  }
  return grad;
}

@fragment fn fs_main(input: WetUrbanVertexOutput) -> @location(0) vec4<f32> {
  let N = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);
  let xz = input.vWorldPos.xz;

  let mode = aura.u_substrateParams.x;
  let macroRough = aura.u_substrateParams.y;
  let grainScale = aura.u_substrateParams.z;
  let baseWetness = aura.u_wetnessParams.x;
  let puddleCoverage = aura.u_wetnessParams.y;
  let ripplesEnabled = aura.u_wetnessParams.z;
  let dryCount = aura.u_wetnessParams.w;

  var dryMask = 1.0;
  if (dryCount > 0.5) { dryMask = min(dryMask, wpRectExclusion(xz, aura.u_dryZone0)); }
  if (dryCount > 1.5) { dryMask = min(dryMask, wpRectExclusion(xz, aura.u_dryZone1)); }
  if (dryCount > 2.5) { dryMask = min(dryMask, wpRectExclusion(xz, aura.u_dryZone2)); }
  if (dryCount > 3.5) { dryMask = min(dryMask, wpRectExclusion(xz, aura.u_dryZone3)); }

  let sub = wpSubstratePattern(xz, mode, grainScale);
  let subDx = wpSubstratePattern(xz + vec2<f32>(0.015, 0.0), mode, grainScale);
  let subDz = wpSubstratePattern(xz + vec2<f32>(0.0, 0.015), mode, grainScale);
  let subNormal = normalize(N + vec3<f32>(sub.x - subDx.x, 0.0, sub.x - subDz.x) * 2.2);

  let basin = wpFbm(xz * 0.26) * 0.72 + (1.0 - sub.x) * 0.22 + sub.y * 0.24;
  let puddleThresh = 1.0 - clamp(puddleCoverage, 0.0, 1.0);
  let puddleRaw = smoothstep(puddleThresh - 0.06, puddleThresh + 0.09, basin);
  let capillaryHalo = smoothstep(puddleThresh - 0.20, puddleThresh + 0.02, basin);
  let puddleMask = puddleRaw * dryMask * smoothstep(0.05, 0.25, baseWetness);
  let localWetness = clamp((baseWetness * 0.85 + capillaryHalo * 0.35 + puddleMask * 0.5) * dryMask, 0.0, 1.0);

  let porosityDarken = 1.0 - 0.643 * localWetness;
  let dryAlbedo = clamp(aura.u_substrateColor + vec3<f32>(sub.z) - vec3<f32>(sub.y * 0.09), vec3<f32>(0.02), vec3<f32>(0.95));
  let wetAlbedo = dryAlbedo * porosityDarken;

  var coatN = normalize(mix(subNormal, N, puddleMask * 0.96));
  if (ripplesEnabled > 0.5 && puddleMask > 0.01) {
    let rGrad = wpRainRipplesGrad(xz, aura.u_time) * puddleMask;
    coatN = normalize(coatN + vec3<f32>(rGrad.x, 0.0, rGrad.y));
  }

  let f0Water = 0.020373;
  let ndotvCoat = clamp(dot(coatN, V), 0.0, 1.0);
  let fresnelWater = f0Water + (1.0 - f0Water) * pow(1.0 - ndotvCoat, 5.0);

  let Lkey = normalize(vec3<f32>(0.42, 0.76, 0.49));
  let H = normalize(Lkey + V);
  let ndotl = max(dot(subNormal, Lkey), 0.0);
  let baseRough = mix(macroRough, macroRough * 0.48, localWetness);
  let baseSpecPow = mix(64.0, 10.0, baseRough * baseRough);
  let baseSpec = pow(max(dot(subNormal, H), 0.0), baseSpecPow) * (0.04 + 0.08 * localWetness);

  let coatRough = mix(0.24, 0.025, puddleMask);
  let coatPow = mix(360.0, 28.0, coatRough);
  let coatSpec = pow(max(dot(coatN, H), 0.0), coatPow) * (0.45 + 1.15 * puddleMask);

  let R = reflect(-V, coatN);
  let skyGrad = clamp(R.y * 0.5 + 0.5, 0.0, 1.0);
  let skyRefl = mix(vec3<f32>(0.08, 0.11, 0.15), vec3<f32>(0.36, 0.46, 0.58), pow(skyGrad, 0.75));
  let lampGlint = pow(max(dot(R, normalize(vec3<f32>(-0.35, 0.48, -0.80))), 0.0), mix(18.0, 96.0, puddleMask));
  let envRefl = skyRefl + vec3<f32>(1.05, 0.72, 0.36) * lampGlint * 0.85;

  let hemi = mix(vec3<f32>(0.07, 0.08, 0.10), vec3<f32>(0.32, 0.39, 0.48), clamp(subNormal.y * 0.5 + 0.5, 0.0, 1.0));
  let diffuse = wetAlbedo * (hemi + vec3<f32>(0.95, 0.86, 0.74) * ndotl * 0.82);
  let coatWeight = clamp(localWetness * 0.55 + puddleMask * 0.45, 0.0, 1.0);
  let color = diffuse * (1.0 - fresnelWater * coatWeight * 0.65)
    + vec3<f32>(baseSpec) * vec3<f32>(0.85, 0.90, 0.96)
    + (envRefl * fresnelWater + vec3<f32>(1.0, 0.92, 0.82) * coatSpec * fresnelWater) * coatWeight;

  return vec4<f32>(max(color, vec3<f32>(0.0)), 1.0);
}
`;

export function createWetPavementShaderSpec(options: WetPavementOptions = {}): WetUrbanShaderSpec {
  const substrate: WetPavementSubstrate = options.substrate ?? "asphalt";
  const preset = WET_PAVEMENT_SUBSTRATE_PRESETS[substrate];
  if (!preset) {
    throw new RangeError(`createWetPavementShaderSpec: unknown substrate "${String(substrate)}".`);
  }
  const wetness = clamp(options.wetness, 0.78, 0, 1);
  const puddleCoverage = clamp(options.puddleCoverage, 0.45, 0, 1);
  const rainRipples = options.rainRipples ?? true;

  const rawZones = options.dryZones ?? [];
  const normalizedZones: [number, number, number, number][] = [];
  for (let i = 0; i < Math.min(4, rawZones.length); i += 1) {
    const z = rawZones[i]!;
    if (!Array.isArray(z) || z.length !== 4 || !z.every((n) => typeof n === "number" && Number.isFinite(n))) {
      throw new RangeError(`createWetPavementShaderSpec: dryZones[${i}] must be [minX, minZ, maxX, maxZ].`);
    }
    normalizedZones.push([Math.min(z[0], z[2]), Math.min(z[1], z[3]), Math.max(z[0], z[2]), Math.max(z[1], z[3])]);
  }
  const padZone = (idx: number): readonly [number, number, number, number] =>
    normalizedZones[idx] ?? [1e6, 1e6, 1e6, 1e6];

  const uniforms: Record<string, WetUrbanUniformSpec> = Object.freeze({
    u_substrateColor: Object.freeze({ type: "vec3" as const, value: [...preset.baseColor] }),
    u_substrateParams: Object.freeze({
      type: "vec4" as const,
      value: [preset.code, preset.roughness, preset.grainScale, 1.333]
    }),
    u_wetnessParams: Object.freeze({
      type: "vec4" as const,
      value: [wetness, puddleCoverage, rainRipples ? 1 : 0, normalizedZones.length]
    }),
    u_dryZone0: Object.freeze({ type: "vec4" as const, value: padZone(0) }),
    u_dryZone1: Object.freeze({ type: "vec4" as const, value: padZone(1) }),
    u_dryZone2: Object.freeze({ type: "vec4" as const, value: padZone(2) }),
    u_dryZone3: Object.freeze({ type: "vec4" as const, value: padZone(3) })
  });

  const glsl = Object.freeze({ vertex: SHARED_VERTEX_GLSL, fragment: WET_PAVEMENT_FRAGMENT_GLSL });
  return Object.freeze({
    id: "wet-pavement",
    glsl,
    standaloneGlsl: buildStandaloneMaterialGlsl(glsl, uniforms),
    wgsl: Object.freeze({ vertex: SHARED_VERTEX_WGSL, fragment: WET_PAVEMENT_FRAGMENT_WGSL }),
    uniforms,
    metadata: Object.freeze({
      substrate,
      wetness,
      porosityDarkeningFactor: Number((1 - 0.643 * wetness).toFixed(4)),
      waterIor: 1.333,
      puddleCoverage,
      rainRipples,
      dryZones: Object.freeze(normalizedZones.map((z) => Object.freeze([...z] as const)))
    })
  });
}

/* -------------------------------------------------------------------------- */
/* 2. Wet Car Paint (3D Voronoi F1 Rain Beads + Axle-Distance Road Spray)     */
/* -------------------------------------------------------------------------- */

const WET_CAR_PAINT_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec2 vUv;
out vec4 outColor;

vec3 wcpHash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}

float wcpNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float n000 = wcpHash33(i).x;
  float n100 = wcpHash33(i + vec3(1.0, 0.0, 0.0)).x;
  float n010 = wcpHash33(i + vec3(0.0, 1.0, 0.0)).x;
  float n110 = wcpHash33(i + vec3(1.0, 1.0, 0.0)).x;
  float n001 = wcpHash33(i + vec3(0.0, 0.0, 1.0)).x;
  float n101 = wcpHash33(i + vec3(1.0, 0.0, 1.0)).x;
  float n011 = wcpHash33(i + vec3(0.0, 1.0, 1.0)).x;
  float n111 = wcpHash33(i + vec3(1.0, 1.0, 1.0)).x;
  return mix(
    mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
    mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
    u.z
  );
}

// 3D Voronoi F1: returns xyz = vector to closest droplet center, w = F1 distance
vec4 wcpVoronoiF1_3d(vec3 p) {
  vec3 cell = floor(p);
  vec3 f = fract(p);
  float minDist = 8.0;
  vec3 minOffset = vec3(0.0);
  for (int z = -1; z <= 1; z++) {
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec3 neighbor = vec3(float(x), float(y), float(z));
        vec3 rnd = wcpHash33(cell + neighbor);
        vec3 diff = neighbor + rnd - f;
        float d = dot(diff, diff);
        if (d < minDist) {
          minDist = d;
          minOffset = diff;
        }
      }
    }
  }
  return vec4(minOffset, sqrt(minDist));
}

void main() {
  vec3 baseN = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);

  float rainBeads = u_paintParams.x;
  float roadSpray = u_paintParams.y;
  float flakesEnabled = u_paintParams.z;
  float clearcoatWeight = u_paintParams.w;
  float wheelBaseZ = u_axleParams.x;
  float sprayHeight = u_axleParams.y;

  // Lower-body axle-distance wheel spray & road silt grime
  float axleDist = length(vec2(abs(vLocalPos.z) - wheelBaseZ, max(vLocalPos.y, 0.0)));
  float sillRamp = 1.0 - smoothstep(0.04, max(sprayHeight, 0.1), vLocalPos.y);
  float wheelPlume = exp(-axleDist * 1.85) * (1.0 - smoothstep(0.15, sprayHeight * 1.45, vLocalPos.y));
  float splatter = wcpNoise3(vLocalPos * 14.0) * 0.65 + wcpNoise3(vLocalPos * 38.0) * 0.35;
  float sprayMask = clamp((sillRamp * 0.7 + wheelPlume * 0.95) * smoothstep(0.28, 0.78, splatter) * roadSpray, 0.0, 1.0);

  // 3D Voronoi F1 rain droplets perturbing CLEARCOAT normal ONLY (basecoat N stays pristine)
  vec3 beadSample = vLocalPos * 52.0;
  vec4 v1 = wcpVoronoiF1_3d(beadSample);
  vec4 v2 = wcpVoronoiF1_3d(beadSample * 1.9 + vec3(9.4, 3.1, 5.7));
  float upBias = clamp(baseN.y * 0.65 + 0.55, 0.25, 1.0);
  float cap1 = smoothstep(0.32, 0.04, v1.w) * upBias;
  float cap2 = smoothstep(0.26, 0.04, v2.w) * 0.65 * upBias;
  vec3 tangentPerturb = -(v1.xyz - baseN * dot(v1.xyz, baseN)) * cap1 * 1.9
                        -(v2.xyz - baseN * dot(v2.xyz, baseN)) * cap2 * 1.3;
  float activeBeads = rainBeads * (1.0 - sprayMask * 0.85);
  vec3 coatN = normalize(baseN + tangentPerturb * activeBeads);

  // Metallic lacquer basecoat with angle-dependent flop + optional 3D micro-flakes
  float ndotvBase = clamp(dot(baseN, V), 0.0, 1.0);
  vec3 flopColor = mix(u_paintColor * 0.42, u_paintColor * 1.18, pow(ndotvBase, 0.65));
  vec3 grimeColor = vec3(0.11, 0.105, 0.095);
  vec3 baseAlbedo = mix(flopColor, grimeColor, sprayMask * 0.82);

  vec3 Lkey = normalize(vec3(0.35, 0.85, 0.40));
  vec3 Lrim = normalize(vec3(-0.62, 0.45, -0.64));
  vec3 Hkey = normalize(Lkey + V);
  vec3 Hrim = normalize(Lrim + V);

  float flakeSparkle = 0.0;
  if (flakesEnabled > 0.5) {
    vec3 flakeCell = wcpHash33(floor(vLocalPos * 260.0));
    vec3 flakeN = normalize(baseN + (flakeCell - 0.5) * 0.42);
    flakeSparkle = pow(max(dot(flakeN, Hkey), 0.0), 48.0) * (1.0 - sprayMask) * 0.48;
  }

  float baseDiff = max(dot(baseN, Lkey), 0.0) * 0.78 + max(dot(baseN, Lrim), 0.0) * 0.28;
  float baseSpec = pow(max(dot(baseN, Hkey), 0.0), mix(38.0, 8.0, sprayMask)) * (0.28 * (1.0 - sprayMask * 0.75));
  vec3 hemi = mix(vec3(0.06, 0.07, 0.09), vec3(0.26, 0.31, 0.39), clamp(baseN.y * 0.5 + 0.5, 0.0, 1.0));

  // Clearcoat lobe (IOR 1.5 lacquer + water meniscus highlights driven purely by coatN)
  float ndotvCoat = clamp(dot(coatN, V), 0.0, 1.0);
  float f0Coat = 0.04;
  float fresnelCoat = f0Coat + (1.0 - f0Coat) * pow(1.0 - ndotvCoat, 5.0);
  float coatEffective = clearcoatWeight * (1.0 - sprayMask * 0.9);
  vec3 Rcoat = reflect(-V, coatN);
  float studioStrip = smoothstep(0.35, 0.78, Rcoat.y) * 0.75 + 0.14;
  vec3 coatRefl = mix(vec3(0.08, 0.10, 0.14), vec3(0.86, 0.92, 0.98), studioStrip);
  float coatSpecKey = pow(max(dot(coatN, Hkey), 0.0), 220.0) * 1.45;
  float coatSpecRim = pow(max(dot(coatN, Hrim), 0.0), 140.0) * 0.75;

  vec3 baseLayer = baseAlbedo * (hemi + baseDiff) + (u_paintColor * 0.65 + vec3(0.35)) * (baseSpec + flakeSparkle);
  vec3 coatLayer = (coatRefl * fresnelCoat + vec3(1.0, 0.98, 0.95) * (coatSpecKey + coatSpecRim) * (0.35 + fresnelCoat)) * coatEffective;
  vec3 color = baseLayer * (1.0 - fresnelCoat * coatEffective * 0.55) + coatLayer;

  outColor = vec4(max(color, vec3(0.0)), 1.0);
}
`;

const WET_CAR_PAINT_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct WetUrbanVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};

fn wcpHash33(p0: vec3<f32>) -> vec3<f32> {
  var p = fract(p0 * vec3<f32>(0.1031, 0.1030, 0.0973));
  p = p + vec3<f32>(dot(p, p.yxz + vec3<f32>(33.33)));
  return fract((p.xxy + p.yxx) * p.zyx);
}

fn wcpNoise3(p: vec3<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec3<f32>(3.0) - 2.0 * f);
  let n000 = wcpHash33(i).x;
  let n100 = wcpHash33(i + vec3<f32>(1.0, 0.0, 0.0)).x;
  let n010 = wcpHash33(i + vec3<f32>(0.0, 1.0, 0.0)).x;
  let n110 = wcpHash33(i + vec3<f32>(1.0, 1.0, 0.0)).x;
  let n001 = wcpHash33(i + vec3<f32>(0.0, 0.0, 1.0)).x;
  let n101 = wcpHash33(i + vec3<f32>(1.0, 0.0, 1.0)).x;
  let n011 = wcpHash33(i + vec3<f32>(0.0, 1.0, 1.0)).x;
  let n111 = wcpHash33(i + vec3<f32>(1.0, 1.0, 1.0)).x;
  return mix(
    mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
    mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
    u.z
  );
}

fn wcpVoronoiF1_3d(p: vec3<f32>) -> vec4<f32> {
  let cell = floor(p);
  let f = fract(p);
  var minDist = 8.0;
  var minOffset = vec3<f32>(0.0);
  for (var z = -1; z <= 1; z = z + 1) {
    for (var y = -1; y <= 1; y = y + 1) {
      for (var x = -1; x <= 1; x = x + 1) {
        let neighbor = vec3<f32>(f32(x), f32(y), f32(z));
        let rnd = wcpHash33(cell + neighbor);
        let diff = neighbor + rnd - f;
        let d = dot(diff, diff);
        if (d < minDist) {
          minDist = d;
          minOffset = diff;
        }
      }
    }
  }
  return vec4<f32>(minOffset, sqrt(minDist));
}

@fragment fn fs_main(input: WetUrbanVertexOutput) -> @location(0) vec4<f32> {
  let baseN = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);

  let rainBeads = aura.u_paintParams.x;
  let roadSpray = aura.u_paintParams.y;
  let flakesEnabled = aura.u_paintParams.z;
  let clearcoatWeight = aura.u_paintParams.w;
  let wheelBaseZ = aura.u_axleParams.x;
  let sprayHeight = aura.u_axleParams.y;

  let axleDist = length(vec2<f32>(abs(input.vLocalPos.z) - wheelBaseZ, max(input.vLocalPos.y, 0.0)));
  let sillRamp = 1.0 - smoothstep(0.04, max(sprayHeight, 0.1), input.vLocalPos.y);
  let wheelPlume = exp(-axleDist * 1.85) * (1.0 - smoothstep(0.15, sprayHeight * 1.45, input.vLocalPos.y));
  let splatter = wcpNoise3(input.vLocalPos * 14.0) * 0.65 + wcpNoise3(input.vLocalPos * 38.0) * 0.35;
  let sprayMask = clamp((sillRamp * 0.7 + wheelPlume * 0.95) * smoothstep(0.28, 0.78, splatter) * roadSpray, 0.0, 1.0);

  let beadSample = input.vLocalPos * 52.0;
  let v1 = wcpVoronoiF1_3d(beadSample);
  let v2 = wcpVoronoiF1_3d(beadSample * 1.9 + vec3<f32>(9.4, 3.1, 5.7));
  let upBias = clamp(baseN.y * 0.65 + 0.55, 0.25, 1.0);
  let cap1 = smoothstep(0.32, 0.04, v1.w) * upBias;
  let cap2 = smoothstep(0.26, 0.04, v2.w) * 0.65 * upBias;
  let tangentPerturb = -(v1.xyz - baseN * dot(v1.xyz, baseN)) * cap1 * 1.9
                       - (v2.xyz - baseN * dot(v2.xyz, baseN)) * cap2 * 1.3;
  let activeBeads = rainBeads * (1.0 - sprayMask * 0.85);
  let coatN = normalize(baseN + tangentPerturb * activeBeads);

  let ndotvBase = clamp(dot(baseN, V), 0.0, 1.0);
  let flopColor = mix(aura.u_paintColor * 0.42, aura.u_paintColor * 1.18, pow(ndotvBase, 0.65));
  let grimeColor = vec3<f32>(0.11, 0.105, 0.095);
  let baseAlbedo = mix(flopColor, grimeColor, sprayMask * 0.82);

  let Lkey = normalize(vec3<f32>(0.35, 0.85, 0.40));
  let Lrim = normalize(vec3<f32>(-0.62, 0.45, -0.64));
  let Hkey = normalize(Lkey + V);
  let Hrim = normalize(Lrim + V);

  var flakeSparkle = 0.0;
  if (flakesEnabled > 0.5) {
    let flakeCell = wcpHash33(floor(input.vLocalPos * 260.0));
    let flakeN = normalize(baseN + (flakeCell - vec3<f32>(0.5)) * 0.42);
    flakeSparkle = pow(max(dot(flakeN, Hkey), 0.0), 48.0) * (1.0 - sprayMask) * 0.48;
  }

  let baseDiff = max(dot(baseN, Lkey), 0.0) * 0.78 + max(dot(baseN, Lrim), 0.0) * 0.28;
  let baseSpec = pow(max(dot(baseN, Hkey), 0.0), mix(38.0, 8.0, sprayMask)) * (0.28 * (1.0 - sprayMask * 0.75));
  let hemi = mix(vec3<f32>(0.06, 0.07, 0.09), vec3<f32>(0.26, 0.31, 0.39), clamp(baseN.y * 0.5 + 0.5, 0.0, 1.0));

  let ndotvCoat = clamp(dot(coatN, V), 0.0, 1.0);
  let f0Coat = 0.04;
  let fresnelCoat = f0Coat + (1.0 - f0Coat) * pow(1.0 - ndotvCoat, 5.0);
  let coatEffective = clearcoatWeight * (1.0 - sprayMask * 0.9);
  let Rcoat = reflect(-V, coatN);
  let studioStrip = smoothstep(0.35, 0.78, Rcoat.y) * 0.75 + 0.14;
  let coatRefl = mix(vec3<f32>(0.08, 0.10, 0.14), vec3<f32>(0.86, 0.92, 0.98), studioStrip);
  let coatSpecKey = pow(max(dot(coatN, Hkey), 0.0), 220.0) * 1.45;
  let coatSpecRim = pow(max(dot(coatN, Hrim), 0.0), 140.0) * 0.75;

  let baseLayer = baseAlbedo * (hemi + vec3<f32>(baseDiff)) + (aura.u_paintColor * 0.65 + vec3<f32>(0.35)) * (baseSpec + flakeSparkle);
  let coatLayer = (coatRefl * fresnelCoat + vec3<f32>(1.0, 0.98, 0.95) * (coatSpecKey + coatSpecRim) * (0.35 + fresnelCoat)) * coatEffective;
  let color = baseLayer * (1.0 - fresnelCoat * coatEffective * 0.55) + coatLayer;

  return vec4<f32>(max(color, vec3<f32>(0.0)), 1.0);
}
`;

export function createWetCarPaintShaderSpec(options: WetCarPaintOptions = {}): WetUrbanShaderSpec {
  const color = parseColorLinear(options.color, [0.155, 0.005, 0.009]); // ~#6e1118 linear
  const rainBeads = clamp(options.rainBeads, 0.65, 0, 1);
  const roadSpray = clamp(options.roadSpray, 0.35, 0, 1);
  const flakes = options.flakes ?? true;
  const clearcoat = clamp(options.clearcoat, 1.0, 0, 1);
  const wheelBaseZ = clamp(options.wheelBaseZ, 1.35, 0.2, 6.0);
  const sprayHeight = clamp(options.sprayHeight, 0.48, 0.08, 2.0);

  const uniforms: Record<string, WetUrbanUniformSpec> = Object.freeze({
    u_paintColor: Object.freeze({ type: "vec3" as const, value: [...color] }),
    u_paintParams: Object.freeze({
      type: "vec4" as const,
      value: [rainBeads, roadSpray, flakes ? 1 : 0, clearcoat]
    }),
    u_axleParams: Object.freeze({
      type: "vec4" as const,
      value: [wheelBaseZ, sprayHeight, 0, 0]
    })
  });

  const glsl = Object.freeze({ vertex: SHARED_VERTEX_GLSL, fragment: WET_CAR_PAINT_FRAGMENT_GLSL });
  return Object.freeze({
    id: "wet-car-paint",
    glsl,
    standaloneGlsl: buildStandaloneMaterialGlsl(glsl, uniforms),
    wgsl: Object.freeze({ vertex: SHARED_VERTEX_WGSL, fragment: WET_CAR_PAINT_FRAGMENT_WGSL }),
    uniforms,
    metadata: Object.freeze({
      color: [...color],
      rainBeads,
      roadSpray,
      flakes,
      clearcoat,
      wheelBaseZ,
      sprayHeight
    })
  });
}

/* -------------------------------------------------------------------------- */
/* 3. Wiper Glass (Dual-Arc UV Wiper-Cleared Rainy Windscreen)                */
/* -------------------------------------------------------------------------- */

const WIPER_GLASS_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec2 vUv;
out vec4 outColor;

vec2 wgHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

// Evaluates one wiper arc pivoted at pivotUv with inner/outer radii and animated blade angle.
// Returns (inSweepArc 0..1, freshlyCleared 0..1, bladeMask 0..1)
vec3 wgEvaluateArc(vec2 uv, vec2 pivotUv, float innerR, float outerR, float bladeAngle, float sweepDir) {
  vec2 d = uv - pivotUv;
  float r = length(d);
  float ang = atan(d.x, max(d.y, 0.0001));
  float inRadius = smoothstep(innerR - 0.015, innerR + 0.015, r) * (1.0 - smoothstep(outerR - 0.018, outerR + 0.012, r));
  float inAngle = (1.0 - smoothstep(0.92, 0.99, abs(ang))) * step(0.0, d.y);
  float inSweep = inRadius * inAngle;

  float diff = (ang - bladeAngle) * sweepDir;
  // Trailing wake behind the blade is crystal clear, slowly re-accumulating droplets across the cycle
  float trail = clamp(1.0 - abs(diff) / 1.95, 0.0, 1.0);
  float freshlyCleared = inSweep * (0.68 + 0.32 * trail);

  float bladeLine = (1.0 - smoothstep(0.009, 0.022, abs(ang - bladeAngle))) * inRadius * step(0.0, d.y);
  return vec3(inSweep, freshlyCleared, bladeLine);
}

vec3 wgRainBeads(vec2 uv, float timeSec) {
  vec2 g = uv * vec2(26.0, 18.0);
  g.y += timeSec * 0.25;
  vec2 cell = floor(g);
  vec2 f = fract(g);
  vec2 rnd = wgHash22(cell);
  vec2 center = 0.22 + 0.56 * rnd;
  vec2 diff = f - center;
  diff.y *= 0.72; // gravity elongation
  float dist = length(diff);
  float drop = smoothstep(0.28, 0.05, dist);
  vec2 normalXy = diff * drop * 3.5;
  return vec3(normalXy, drop);
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec2 uv = vUv;

  float arcCount = u_wiperParams.x;
  float rainAmount = u_wiperParams.y;
  float wiperSpeed = u_wiperParams.z;
  float baseAlpha = u_wiperParams.w;

  float phase = uTime * wiperSpeed;
  float bladeAngle = sin(phase) * 0.90;
  float sweepDir = cos(phase) >= 0.0 ? 1.0 : -1.0;

  vec3 arcResult;
  if (arcCount < 1.5) {
    arcResult = wgEvaluateArc(uv, vec2(0.50, -0.06), 0.14, 0.80, bladeAngle, sweepDir);
  } else {
    vec3 arcLeft = wgEvaluateArc(uv, vec2(0.28, -0.06), 0.13, 0.72, bladeAngle, sweepDir);
    vec3 arcRight = wgEvaluateArc(uv, vec2(0.74, -0.06), 0.13, 0.72, bladeAngle, sweepDir);
    arcResult = max(arcLeft, arcRight);
  }

  float cleared = arcResult.y;
  float bladeMask = arcResult.z;

  // Heavy rain bead accumulation outside the sweep arc; clear film inside
  vec3 coarseDrops = wgRainBeads(uv, uTime * 0.65);
  vec3 fineDrops = wgRainBeads(uv * 2.1 + vec2(3.7, 1.9), uTime * 0.30);
  float outsideAccum = (1.0 - cleared * 0.92) * rainAmount;
  vec2 beadSlope = (coarseDrops.xy + fineDrops.xy * 0.55) * outsideAccum;
  float beadMask = clamp((coarseDrops.z + fineDrops.z * 0.5) * outsideAccum, 0.0, 1.0);

  vec3 glassN = normalize(N + vec3(beadSlope.x, beadSlope.y, 0.0) * 0.45);
  float ndotv = clamp(dot(glassN, V), 0.0, 1.0);
  float f0Glass = 0.0426; // IOR 1.52 laminated windscreen
  float fresnel = f0Glass + (1.0 - f0Glass) * pow(1.0 - ndotv, 5.0);

  vec3 R = reflect(-V, glassN);
  vec3 skyRefl = mix(vec3(0.09, 0.12, 0.17), vec3(0.56, 0.68, 0.82), clamp(R.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 lampGlow = vec3(1.0, 0.78, 0.48) * pow(max(dot(R, normalize(vec3(0.3, 0.5, 0.8))), 0.0), 40.0) * (0.4 + 0.8 * beadMask);

  vec3 glassColor = u_glassTint * (0.55 + 0.45 * outsideAccum) + skyRefl * fresnel + lampGlow + vec3(0.18, 0.22, 0.27) * beadMask * 0.45;
  // Dark rubber wiper blade silhouette
  glassColor = mix(glassColor, vec3(0.025, 0.028, 0.032), bladeMask);
  float alpha = clamp(baseAlpha + fresnel * 0.45 + beadMask * 0.30 + bladeMask * 0.55, 0.08, 0.98);

  outColor = vec4(max(glassColor, vec3(0.0)), alpha);
}
`;

const WIPER_GLASS_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct WetUrbanVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};

fn wgHash22(p0: vec2<f32>) -> vec2<f32> {
  var p3 = fract(vec3<f32>(p0.x, p0.y, p0.x) * vec3<f32>(0.1031, 0.1030, 0.0973));
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.xx + p3.yz) * p3.zy);
}

fn wgEvaluateArc(uv: vec2<f32>, pivotUv: vec2<f32>, innerR: f32, outerR: f32, bladeAngle: f32, sweepDir: f32) -> vec3<f32> {
  let d = uv - pivotUv;
  let r = length(d);
  let ang = atan2(d.x, max(d.y, 0.0001));
  let inRadius = smoothstep(innerR - 0.015, innerR + 0.015, r) * (1.0 - smoothstep(outerR - 0.018, outerR + 0.012, r));
  let abovePivot = select(0.0, 1.0, d.y >= 0.0);
  let inAngle = (1.0 - smoothstep(0.92, 0.99, abs(ang))) * abovePivot;
  let inSweep = inRadius * inAngle;

  let diff = (ang - bladeAngle) * sweepDir;
  let trail = clamp(1.0 - abs(diff) / 1.95, 0.0, 1.0);
  let freshlyCleared = inSweep * (0.68 + 0.32 * trail);
  let bladeLine = (1.0 - smoothstep(0.009, 0.022, abs(ang - bladeAngle))) * inRadius * abovePivot;
  return vec3<f32>(inSweep, freshlyCleared, bladeLine);
}

fn wgRainBeads(uv: vec2<f32>, timeSec: f32) -> vec3<f32> {
  var g = uv * vec2<f32>(26.0, 18.0);
  g.y = g.y + timeSec * 0.25;
  let cell = floor(g);
  let f = fract(g);
  let rnd = wgHash22(cell);
  let center = vec2<f32>(0.22) + 0.56 * rnd;
  var diff = f - center;
  diff.y = diff.y * 0.72;
  let dist = length(diff);
  let drop = smoothstep(0.28, 0.05, dist);
  return vec3<f32>(diff * drop * 3.5, drop);
}

@fragment fn fs_main(input: WetUrbanVertexOutput) -> @location(0) vec4<f32> {
  let N = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);
  let uv = input.vUv;

  let arcCount = aura.u_wiperParams.x;
  let rainAmount = aura.u_wiperParams.y;
  let wiperSpeed = aura.u_wiperParams.z;
  let baseAlpha = aura.u_wiperParams.w;

  let phase = aura.u_time * wiperSpeed;
  let bladeAngle = sin(phase) * 0.90;
  let sweepDir = select(-1.0, 1.0, cos(phase) >= 0.0);

  var arcResult: vec3<f32>;
  if (arcCount < 1.5) {
    arcResult = wgEvaluateArc(uv, vec2<f32>(0.50, -0.06), 0.14, 0.80, bladeAngle, sweepDir);
  } else {
    let arcLeft = wgEvaluateArc(uv, vec2<f32>(0.28, -0.06), 0.13, 0.72, bladeAngle, sweepDir);
    let arcRight = wgEvaluateArc(uv, vec2<f32>(0.74, -0.06), 0.13, 0.72, bladeAngle, sweepDir);
    arcResult = max(arcLeft, arcRight);
  }

  let cleared = arcResult.y;
  let bladeMask = arcResult.z;

  let coarseDrops = wgRainBeads(uv, aura.u_time * 0.65);
  let fineDrops = wgRainBeads(uv * 2.1 + vec2<f32>(3.7, 1.9), aura.u_time * 0.30);
  let outsideAccum = (1.0 - cleared * 0.92) * rainAmount;
  let beadSlope = (coarseDrops.xy + fineDrops.xy * 0.55) * outsideAccum;
  let beadMask = clamp((coarseDrops.z + fineDrops.z * 0.5) * outsideAccum, 0.0, 1.0);

  let glassN = normalize(N + vec3<f32>(beadSlope.x, beadSlope.y, 0.0) * 0.45);
  let ndotv = clamp(dot(glassN, V), 0.0, 1.0);
  let f0Glass = 0.0426;
  let fresnel = f0Glass + (1.0 - f0Glass) * pow(1.0 - ndotv, 5.0);

  let R = reflect(-V, glassN);
  let skyRefl = mix(vec3<f32>(0.09, 0.12, 0.17), vec3<f32>(0.56, 0.68, 0.82), clamp(R.y * 0.5 + 0.5, 0.0, 1.0));
  let lampGlow = vec3<f32>(1.0, 0.78, 0.48) * pow(max(dot(R, normalize(vec3<f32>(0.3, 0.5, 0.8))), 0.0), 40.0) * (0.4 + 0.8 * beadMask);

  var glassColor = aura.u_glassTint * (0.55 + 0.45 * outsideAccum) + skyRefl * fresnel + lampGlow + vec3<f32>(0.18, 0.22, 0.27) * beadMask * 0.45;
  glassColor = mix(glassColor, vec3<f32>(0.025, 0.028, 0.032), bladeMask);
  let alpha = clamp(baseAlpha + fresnel * 0.45 + beadMask * 0.30 + bladeMask * 0.55, 0.08, 0.98);

  return vec4<f32>(max(glassColor, vec3<f32>(0.0)), alpha);
}
`;

export function createWiperGlassShaderSpec(options: WiperGlassOptions = {}): WetUrbanShaderSpec {
  const arcs: 1 | 2 = options.arcs === 1 ? 1 : 2;
  const rain = clamp(options.rain, 0.75, 0, 1);
  const wiperSpeed = clamp(options.wiperSpeed, 1.35, 0, 6);
  const tint = parseColorLinear(options.tint, [0.007, 0.014, 0.024]);
  const opacity = clamp(options.opacity, 0.44, 0.05, 1);

  const uniforms: Record<string, WetUrbanUniformSpec> = Object.freeze({
    u_glassTint: Object.freeze({ type: "vec3" as const, value: [...tint] }),
    u_wiperParams: Object.freeze({
      type: "vec4" as const,
      value: [arcs, rain, wiperSpeed, opacity]
    })
  });

  const glsl = Object.freeze({ vertex: SHARED_VERTEX_GLSL, fragment: WIPER_GLASS_FRAGMENT_GLSL });
  return Object.freeze({
    id: "wiper-glass",
    glsl,
    standaloneGlsl: buildStandaloneMaterialGlsl(glsl, uniforms),
    wgsl: Object.freeze({ vertex: SHARED_VERTEX_WGSL, fragment: WIPER_GLASS_FRAGMENT_WGSL }),
    uniforms,
    transparent: true,
    depthWrite: false,
    metadata: Object.freeze({ arcs, rain, wiperSpeed, opacity })
  });
}

/* -------------------------------------------------------------------------- */
/* 4. Prism Lens (`pingpong` Optical Prism Brake/Tail-Light Facets)           */
/* -------------------------------------------------------------------------- */

const PRISM_LENS_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec2 vUv;
out vec4 outColor;

float plPingPong(float x, float len) {
  float t = mod(x, len * 2.0);
  return len - abs(t - len);
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);

  float emissiveIntensity = u_prismParams.x;
  float facetScale = u_prismParams.y;
  float housingDepth = u_prismParams.z;

  // Build local orthonormal tangent basis around surface normal
  vec3 upRef = abs(N.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 T = normalize(cross(upRef, N));
  vec3 B = cross(N, T);

  // Refract view ray through outer PMMA acrylic (IOR 1.49) to rear prism facets
  vec3 refr = refract(-V, N, 1.0 / 1.49);
  vec2 parallaxUv = vUv + vec2(dot(refr, T), dot(refr, B)) * housingDepth;

  // Pingpong triangular pyramid prism flutes (horizontal + vertical + 45-deg pillow optics)
  vec2 fuv = parallaxUv * facetScale;
  float px = plPingPong(fuv.x, 1.0);
  float py = plPingPong(fuv.y, 1.0);
  float pd = plPingPong((fuv.x + fuv.y) * 0.7071, 1.0);

  float sx = (mod(fuv.x, 2.0) < 1.0) ? 1.0 : -1.0;
  float sy = (mod(fuv.y, 2.0) < 1.0) ? 1.0 : -1.0;
  vec3 prismN = normalize(N + T * (sx * 0.48) + B * (sy * 0.44));

  // Virtual silvered parabolic reflector hot-spots behind the faceted ruby acrylic
  vec3 Lkey = normalize(vec3(0.3, 0.7, 0.65));
  vec3 Hprism = normalize(Lkey + V);
  float retroGlint = pow(max(dot(prismN, V), 0.0), 14.0);
  float facetSparkle = pow(max(dot(prismN, Hprism), 0.0), 64.0);
  float fluteCrest = 0.55 + 0.45 * (px * py * 0.7 + pd * 0.3);

  // Internal acrylic absorption + emissive brake/tail filament glow
  vec3 internalCore = u_prismColor * (0.28 + 0.72 * fluteCrest) * (0.65 + retroGlint * 1.45);
  vec3 emissiveGlow = u_prismColor * emissiveIntensity * (0.45 + 0.55 * fluteCrest + retroGlint * 0.65);

  // Outer clear PMMA acrylic Fresnel clearcoat (IOR 1.49 -> F0 = 0.0387)
  float ndotv = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = 0.0387 + (1.0 - 0.0387) * pow(1.0 - ndotv, 5.0);
  vec3 R = reflect(-V, N);
  vec3 outerSpec = vec3(0.95, 0.96, 1.0) * (pow(max(dot(N, Hprism), 0.0), 180.0) * 1.2 + clamp(R.y * 0.5 + 0.5, 0.0, 1.0) * 0.35);

  vec3 color = internalCore + emissiveGlow + (u_prismColor * 0.5 + vec3(0.5)) * facetSparkle * 1.1 + outerSpec * fresnel;
  outColor = vec4(max(color, vec3(0.0)), 1.0);
}
`;

const PRISM_LENS_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct WetUrbanVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};

fn plPingPong(x: f32, len: f32) -> f32 {
  let period = len * 2.0;
  let t = x - period * floor(x / period);
  return len - abs(t - len);
}

@fragment fn fs_main(input: WetUrbanVertexOutput) -> @location(0) vec4<f32> {
  let N = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);

  let emissiveIntensity = aura.u_prismParams.x;
  let facetScale = aura.u_prismParams.y;
  let housingDepth = aura.u_prismParams.z;

  let upRef = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(N.y) < 0.95);
  let T = normalize(cross(upRef, N));
  let B = cross(N, T);

  let refr = refract(-V, N, 1.0 / 1.49);
  let parallaxUv = input.vUv + vec2<f32>(dot(refr, T), dot(refr, B)) * housingDepth;

  let fuv = parallaxUv * facetScale;
  let px = plPingPong(fuv.x, 1.0);
  let py = plPingPong(fuv.y, 1.0);
  let pd = plPingPong((fuv.x + fuv.y) * 0.7071, 1.0);

  let mx = fuv.x - 2.0 * floor(fuv.x * 0.5);
  let my = fuv.y - 2.0 * floor(fuv.y * 0.5);
  let sx = select(-1.0, 1.0, mx < 1.0);
  let sy = select(-1.0, 1.0, my < 1.0);
  let prismN = normalize(N + T * (sx * 0.48) + B * (sy * 0.44));

  let Lkey = normalize(vec3<f32>(0.3, 0.7, 0.65));
  let Hprism = normalize(Lkey + V);
  let retroGlint = pow(max(dot(prismN, V), 0.0), 14.0);
  let facetSparkle = pow(max(dot(prismN, Hprism), 0.0), 64.0);
  let fluteCrest = 0.55 + 0.45 * (px * py * 0.7 + pd * 0.3);

  let internalCore = aura.u_prismColor * (0.28 + 0.72 * fluteCrest) * (0.65 + retroGlint * 1.45);
  let emissiveGlow = aura.u_prismColor * emissiveIntensity * (0.45 + 0.55 * fluteCrest + retroGlint * 0.65);

  let ndotv = clamp(dot(N, V), 0.0, 1.0);
  let fresnel = 0.0387 + (1.0 - 0.0387) * pow(1.0 - ndotv, 5.0);
  let R = reflect(-V, N);
  let outerSpec = vec3<f32>(0.95, 0.96, 1.0) * (pow(max(dot(N, Hprism), 0.0), 180.0) * 1.2 + clamp(R.y * 0.5 + 0.5, 0.0, 1.0) * 0.35);

  let color = internalCore + emissiveGlow + (aura.u_prismColor * 0.5 + vec3<f32>(0.5)) * facetSparkle * 1.1 + outerSpec * fresnel;
  return vec4<f32>(max(color, vec3<f32>(0.0)), 1.0);
}
`;

export function createPrismLensShaderSpec(options: PrismLensOptions = {}): WetUrbanShaderSpec {
  const color = parseColorLinear(options.color, [0.79, 0.011, 0.018]); // ruby brake lens ~#e61a24
  const emissiveIntensity = clamp(options.emissiveIntensity, 2.8, 0, 12);
  const facetScale = clamp(options.facetScale, 28.0, 2, 120);
  const housingDepth = clamp(options.housingDepth, 0.08, 0.01, 0.5);

  const uniforms: Record<string, WetUrbanUniformSpec> = Object.freeze({
    u_prismColor: Object.freeze({ type: "vec3" as const, value: [...color] }),
    u_prismParams: Object.freeze({
      type: "vec4" as const,
      value: [emissiveIntensity, facetScale, housingDepth, 1.49]
    })
  });

  const glsl = Object.freeze({ vertex: SHARED_VERTEX_GLSL, fragment: PRISM_LENS_FRAGMENT_GLSL });
  return Object.freeze({
    id: "prism-lens",
    glsl,
    standaloneGlsl: buildStandaloneMaterialGlsl(glsl, uniforms),
    wgsl: Object.freeze({ vertex: SHARED_VERTEX_WGSL, fragment: PRISM_LENS_FRAGMENT_WGSL }),
    uniforms,
    metadata: Object.freeze({ color: [...color], emissiveIntensity, facetScale, housingDepth })
  });
}

/* -------------------------------------------------------------------------- */
/* 5. Runoff Weathering Atlas + Weathered Architectural Facade                */
/* -------------------------------------------------------------------------- */

function hashPeriodic2D(ix: number, iy: number, period: number, seed: number): number {
  const wx = ((ix % period) + period) % period;
  const wy = ((iy % period) + period) % period;
  let h = (wx * 374761393 + wy * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function periodicNoise2D(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const n00 = hashPeriodic2D(ix, iy, period, seed);
  const n10 = hashPeriodic2D(ix + 1, iy, period, seed);
  const n01 = hashPeriodic2D(ix, iy + 1, period, seed);
  const n11 = hashPeriodic2D(ix + 1, iy + 1, period, seed);
  return (n00 * (1 - sx) + n10 * sx) * (1 - sy) + (n01 * (1 - sx) + n11 * sx) * sy;
}

function periodicFbm2D(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let o = 0; o < octaves; o += 1) {
    sum += amp * periodicNoise2D(u, v, p, seed + o * 97);
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
}

/**
 * Generates a deterministic seamless RGBA8 gravity-damped downward weathering atlas:
 * - `R` = iron-oxide rust streaks dripping downward from upper bolt/sill anchors
 * - `G` = damp moss & ground-level rain splash rising from lower ledges
 * - `B` = urban particulate soot & cornice staining under overhangs
 * - `A` = architectural edge wear / chipped paint ridges
 */
export function generateRunoffWeatheringAtlas(size = 128, seed = 630): RunoffWeatheringAtlas {
  if (!Number.isInteger(size) || size < 16 || size > 1024) {
    throw new RangeError(`generateRunoffWeatheringAtlas: size must be an integer in [16, 1024], received ${size}.`);
  }
  if (typeof seed !== "number" || !Number.isFinite(seed)) {
    throw new RangeError("generateRunoffWeatheringAtlas: seed must be a finite number.");
  }
  const intSeed = (Math.floor(seed) | 0) ^ 0x5f3759df;
  const data = new Uint8Array(size * size * 4);

  // Pre-build periodic height/source grids and integrate gravity-damped downward streaks
  const rustSrc = new Float32Array(size * size);
  const sootSrc = new Float32Array(size * size);
  const rustOut = new Float32Array(size * size);
  const sootOut = new Float32Array(size * size);

  for (let y = 0; y < size; y += 1) {
    const v = y / size;
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const idx = y * size + x;
      // Sparse sharp rust emitters along upper sills/fasteners
      const rNoise = periodicFbm2D(u, v, 8, 3, intSeed + 11);
      const rStreak = periodicNoise2D(u, 0.125, 24, intSeed + 37);
      const rEmit = rNoise > 0.62 && rStreak > 0.52 ? (rNoise - 0.62) * 3.8 : 0;
      rustSrc[idx] = rEmit;

      // Broader cornice/ledge soot emitters
      const sNoise = periodicFbm2D(u, v, 6, 3, intSeed + 73);
      sootSrc[idx] = sNoise > 0.46 ? (sNoise - 0.46) * 2.1 : 0;
    }
  }

  // Two wrapped vertical gravity passes ensure vertical seamlessness (y=0 connects to y=size-1)
  const rustDecay = Math.exp(-3.4 / size);
  const sootDecay = Math.exp(-2.2 / size);
  for (let pass = 0; pass < 2; pass += 1) {
    for (let y = 0; y < size; y += 1) {
      const prevY = (y - 1 + size) % size;
      const v = y / size;
      for (let x = 0; x < size; x += 1) {
        const u = x / size;
        const idx = y * size + x;
        // Subtle lateral micro-meander from periodic noise
        const drift = periodicNoise2D(u, v, 16, intSeed + 131) - 0.5;
        const shiftX = drift > 0.22 ? 1 : drift < -0.22 ? -1 : 0;
        const px = (x + shiftX + size) % size;
        const prevIdx = prevY * size + px;

        rustOut[idx] = Math.min(1, rustSrc[idx]! + rustOut[prevIdx]! * rustDecay);
        sootOut[idx] = Math.min(1, sootSrc[idx]! + sootOut[prevIdx]! * sootDecay);
      }
    }
  }

  // Pack seamless RGBA8 channels
  for (let y = 0; y < size; y += 1) {
    const v = y / size;
    // Periodic bottom-splash & top-cornice emphasis using smooth periodic cosine envelope
    const splashBand = Math.pow(0.5 - 0.5 * Math.cos(2 * Math.PI * v), 1.35);
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const idx = y * size + x;

      const rust = clamp(rustOut[idx]!, 0, 0, 1);

      // G: damp moss + ground rain splash
      const mossBase = periodicFbm2D(u, v, 8, 4, intSeed + 211);
      const mossDetail = periodicNoise2D(u, v, 32, intSeed + 257);
      const moss = clamp((mossBase * 0.72 + mossDetail * 0.28) * (0.35 + 0.95 * splashBand) - 0.16, 0, 0, 1);

      // B: gravity-damped soot stain modulated by micro-grain
      const sootGrain = periodicFbm2D(u, v, 12, 3, intSeed + 313);
      const soot = clamp(sootOut[idx]! * (0.55 + 0.65 * sootGrain), 0, 0, 1);

      // A: chipped paint / architectural bevel edge wear (high-frequency Laplacian ridge)
      const hC = periodicFbm2D(u, v, 16, 3, intSeed + 409);
      const hR = periodicFbm2D(u + 1 / size, v, 16, 3, intSeed + 409);
      const hD = periodicFbm2D(u, v + 1 / size, 16, 3, intSeed + 409);
      const ridge = Math.abs(hC - hR) * 7.5 + Math.abs(hC - hD) * 7.5;
      const chip = periodicNoise2D(u, v, 32, intSeed + 467) > 0.58 ? 0.45 : 0.0;
      const edgeWear = clamp(ridge * 0.85 + chip * (hC * 0.9), 0, 0, 1);

      const p = idx * 4;
      data[p] = Math.round(rust * 255);
      data[p + 1] = Math.round(moss * 255);
      data[p + 2] = Math.round(soot * 255);
      data[p + 3] = Math.round(edgeWear * 255);
    }
  }

  return Object.freeze({
    width: size,
    height: size,
    seed,
    format: "rgba8unorm",
    data
  });
}

const WEATHERED_FACADE_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec2 vUv;
out vec4 outColor;

float wfHash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.53);
  return fract(p.x * p.y);
}

float wfNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(wfHash21(i), wfHash21(i + vec2(1.0, 0.0)), u.x),
    mix(wfHash21(i + vec2(0.0, 1.0)), wfHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float wfFbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * wfNoise2(p);
    p = p * 2.02 + vec2(9.2, 5.7);
    a *= 0.5;
  }
  return s;
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);

  float rustWeight = u_weatherParams.x;
  float mossWeight = u_weatherParams.y;
  float sootWeight = u_weatherParams.z;
  float edgeWearWeight = u_weatherParams.w;
  float dampness = u_facadeExtra.x;

  // Tri-planar facade UV aligned with world gravity (Y down for runoff streaks)
  vec2 wallUv = abs(N.x) > abs(N.z) ? vWorldPos.zy : vWorldPos.xy;
  float fineGrain = wfFbm(wallUv * 6.5);
  float masonryBlocks = wfNoise2(floor(wallUv * vec2(2.0, 4.0)));

  // Gravity-damped downward runoff channels (matching atlas R=rust, G=moss, B=soot, A=edgeWear)
  float streakCol = wfNoise2(vec2(wallUv.x * 5.2, floor(wallUv.y * 0.45) * 3.1));
  float dripLen = fract(-wallUv.y * 0.45 + streakCol * 0.35);
  float rustMask = smoothstep(0.56, 0.88, streakCol) * exp(-dripLen * 3.2) * (0.55 + 0.45 * fineGrain) * rustWeight;

  float lowSplash = 1.0 - smoothstep(0.0, 1.65, max(vWorldPos.y, 0.0));
  float crevice = smoothstep(0.35, 0.82, wfFbm(wallUv * 3.8 + vec2(4.2, 1.7)));
  float mossMask = clamp((lowSplash * 0.8 + max(N.y, 0.0) * 0.45) * crevice * mossWeight, 0.0, 1.0);

  float overhangSoot = smoothstep(0.42, 0.86, wfFbm(vec2(wallUv.x * 2.8, wallUv.y * 0.9))) * exp(-dripLen * 1.9);
  float sootMask = clamp(overhangSoot * sootWeight, 0.0, 1.0);

  // Chipped paint / corner curvature edge wear
  float edgeNoise = wfFbm(wallUv * 12.0 + vec2(17.1, 8.3));
  float cornerBand = max(abs(fract(vUv.x) - 0.5), abs(fract(vUv.y) - 0.5));
  float edgeMask = clamp(smoothstep(0.36, 0.495, cornerBand) * smoothstep(0.32, 0.72, edgeNoise) * edgeWearWeight * 1.35, 0.0, 1.0);

  vec3 stone = u_facadeColor * (0.88 + 0.16 * masonryBlocks + (fineGrain - 0.5) * 0.14);
  stone = mix(stone, vec3(0.24, 0.075, 0.025), rustMask);      // R: iron-oxide rust
  stone = mix(stone, vec3(0.055, 0.105, 0.038), mossMask);     // G: damp moss / splash
  stone = mix(stone, stone * 0.24, sootMask * 0.85);           // B: particulate soot
  stone = mix(stone, min(u_facadeColor * 1.48 + vec3(0.09), vec3(0.92)), edgeMask); // A: chipped primer/edge wear

  // Residual rain dampness porosity darkening
  stone *= (1.0 - 0.643 * dampness * (0.4 + 0.6 * lowSplash));

  vec3 Lkey = normalize(vec3(0.48, 0.72, 0.50));
  vec3 H = normalize(Lkey + V);
  float ndotl = max(dot(N, Lkey), 0.0);
  float rough = clamp(0.84 + sootMask * 0.12 - dampness * 0.35 - edgeMask * 0.12, 0.18, 0.98);
  float spec = pow(max(dot(N, H), 0.0), mix(48.0, 6.0, rough)) * (0.04 + dampness * 0.16);
  vec3 hemi = mix(vec3(0.09, 0.10, 0.12), vec3(0.38, 0.43, 0.49), clamp(N.y * 0.5 + 0.5, 0.0, 1.0));

  vec3 color = stone * (hemi + vec3(0.96, 0.90, 0.82) * ndotl * 0.82) + vec3(spec);
  outColor = vec4(max(color, vec3(0.0)), 1.0);
}
`;

const WEATHERED_FACADE_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct WetUrbanVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};

fn wfHash21(p0: vec2<f32>) -> f32 {
  var p = fract(p0 * vec2<f32>(127.1, 311.7));
  p = p + vec2<f32>(dot(p, p + vec2<f32>(34.53)));
  return fract(p.x * p.y);
}

fn wfNoise2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(wfHash21(i), wfHash21(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(wfHash21(i + vec2<f32>(0.0, 1.0)), wfHash21(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}

fn wfFbm(p0: vec2<f32>) -> f32 {
  var p = p0;
  var s = 0.0;
  var a = 0.5;
  for (var i = 0; i < 4; i = i + 1) {
    s = s + a * wfNoise2(p);
    p = p * 2.02 + vec2<f32>(9.2, 5.7);
    a = a * 0.5;
  }
  return s;
}

@fragment fn fs_main(input: WetUrbanVertexOutput) -> @location(0) vec4<f32> {
  let N = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);

  let rustWeight = aura.u_weatherParams.x;
  let mossWeight = aura.u_weatherParams.y;
  let sootWeight = aura.u_weatherParams.z;
  let edgeWearWeight = aura.u_weatherParams.w;
  let dampness = aura.u_facadeExtra.x;

  let wallUv = select(input.vWorldPos.xy, input.vWorldPos.zy, abs(N.x) > abs(N.z));
  let fineGrain = wfFbm(wallUv * 6.5);
  let masonryBlocks = wfNoise2(floor(wallUv * vec2<f32>(2.0, 4.0)));

  let streakCol = wfNoise2(vec2<f32>(wallUv.x * 5.2, floor(wallUv.y * 0.45) * 3.1));
  let dripLen = fract(-wallUv.y * 0.45 + streakCol * 0.35);
  let rustMask = smoothstep(0.56, 0.88, streakCol) * exp(-dripLen * 3.2) * (0.55 + 0.45 * fineGrain) * rustWeight;

  let lowSplash = 1.0 - smoothstep(0.0, 1.65, max(input.vWorldPos.y, 0.0));
  let crevice = smoothstep(0.35, 0.82, wfFbm(wallUv * 3.8 + vec2<f32>(4.2, 1.7)));
  let mossMask = clamp((lowSplash * 0.8 + max(N.y, 0.0) * 0.45) * crevice * mossWeight, 0.0, 1.0);

  let overhangSoot = smoothstep(0.42, 0.86, wfFbm(vec2<f32>(wallUv.x * 2.8, wallUv.y * 0.9))) * exp(-dripLen * 1.9);
  let sootMask = clamp(overhangSoot * sootWeight, 0.0, 1.0);

  let edgeNoise = wfFbm(wallUv * 12.0 + vec2<f32>(17.1, 8.3));
  let cornerBand = max(abs(fract(input.vUv.x) - 0.5), abs(fract(input.vUv.y) - 0.5));
  let edgeMask = clamp(smoothstep(0.36, 0.495, cornerBand) * smoothstep(0.32, 0.72, edgeNoise) * edgeWearWeight * 1.35, 0.0, 1.0);

  var stone = aura.u_facadeColor * (0.88 + 0.16 * masonryBlocks + (fineGrain - 0.5) * 0.14);
  stone = mix(stone, vec3<f32>(0.24, 0.075, 0.025), rustMask);
  stone = mix(stone, vec3<f32>(0.055, 0.105, 0.038), mossMask);
  stone = mix(stone, stone * 0.24, sootMask * 0.85);
  stone = mix(stone, min(aura.u_facadeColor * 1.48 + vec3<f32>(0.09), vec3<f32>(0.92)), edgeMask);
  stone = stone * (1.0 - 0.643 * dampness * (0.4 + 0.6 * lowSplash));

  let Lkey = normalize(vec3<f32>(0.48, 0.72, 0.50));
  let H = normalize(Lkey + V);
  let ndotl = max(dot(N, Lkey), 0.0);
  let rough = clamp(0.84 + sootMask * 0.12 - dampness * 0.35 - edgeMask * 0.12, 0.18, 0.98);
  let spec = pow(max(dot(N, H), 0.0), mix(48.0, 6.0, rough)) * (0.04 + dampness * 0.16);
  let hemi = mix(vec3<f32>(0.09, 0.10, 0.12), vec3<f32>(0.38, 0.43, 0.49), clamp(N.y * 0.5 + 0.5, 0.0, 1.0));

  let color = stone * (hemi + vec3<f32>(0.96, 0.90, 0.82) * ndotl * 0.82) + vec3<f32>(spec);
  return vec4<f32>(max(color, vec3<f32>(0.0)), 1.0);
}
`;

export function createWeatheredFacadeShaderSpec(options: WeatheredFacadeOptions = {}): WetUrbanShaderSpec {
  const baseColor = parseColorLinear(options.baseColor, [0.258, 0.231, 0.191]); // Edinburgh Craigleith sandstone ~#8b8479
  const rust = clamp(options.rust, 0.35, 0, 1);
  const moss = clamp(options.moss, 0.30, 0, 1);
  const soot = clamp(options.soot, 0.40, 0, 1);
  const edgeWear = clamp(options.edgeWear, 0.35, 0, 1);
  const wetness = clamp(options.wetness, 0.22, 0, 1);

  const uniforms: Record<string, WetUrbanUniformSpec> = Object.freeze({
    u_facadeColor: Object.freeze({ type: "vec3" as const, value: [...baseColor] }),
    u_weatherParams: Object.freeze({
      type: "vec4" as const,
      value: [rust, moss, soot, edgeWear]
    }),
    u_facadeExtra: Object.freeze({
      type: "vec4" as const,
      value: [wetness, 0, 0, 0]
    })
  });

  const glsl = Object.freeze({ vertex: SHARED_VERTEX_GLSL, fragment: WEATHERED_FACADE_FRAGMENT_GLSL });
  return Object.freeze({
    id: "weathered-facade",
    glsl,
    standaloneGlsl: buildStandaloneMaterialGlsl(glsl, uniforms),
    wgsl: Object.freeze({ vertex: SHARED_VERTEX_WGSL, fragment: WEATHERED_FACADE_FRAGMENT_WGSL }),
    uniforms,
    metadata: Object.freeze({ baseColor: [...baseColor], rust, moss, soot, edgeWear, wetness })
  });
}

/* -------------------------------------------------------------------------- */
/* 6. Interior Window (1.3–2.2 m Parallax Virtual Room + Sash + Rivulets)     */
/* -------------------------------------------------------------------------- */

const INTERIOR_WINDOW_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec2 vUv;
out vec4 outColor;

float iwHash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

vec2 iwRainRivulets(vec2 uv, float timeSec) {
  float cols = 14.0;
  float colId = floor(uv.x * cols);
  float localX = fract(uv.x * cols) - 0.5;
  float wiggle = sin(uv.y * 16.0 + colId * 3.7) * 0.18;
  float speed = 0.22 + 0.18 * iwHash11(colId + 5.1);
  float dropY = fract(uv.y * 2.2 + timeSec * speed + iwHash11(colId + 19.3));
  float head = smoothstep(0.16, 0.02, length(vec2(localX - wiggle, (dropY - 0.18) * 1.8)));
  float trail = smoothstep(0.11, 0.01, abs(localX - wiggle)) * smoothstep(0.15, 0.92, dropY) * 0.45;
  float mask = clamp(head + trail, 0.0, 1.0);
  return vec2((localX - wiggle) * mask * 2.2, mask);
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);

  float roomDepth = u_windowParams.x;
  float warmLight = u_windowParams.y;
  float rivuletsOn = u_windowParams.z;
  vec2 sashGrid = u_sashParams.xy;

  // Tangent basis on window pane
  vec3 upRef = abs(N.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 T = normalize(cross(upRef, N));
  vec3 B = cross(N, T);

  // Outer rain rivulets refract interior parallax ray slightly
  vec2 riv = vec2(0.0);
  if (rivuletsOn > 0.5) {
    riv = iwRainRivulets(vUv, uTime);
  }
  vec2 paneUv = clamp(vUv + vec2(riv.x * 0.012, -riv.y * 0.008), vec2(0.001), vec2(0.999));

  // Tangent-space view ray into virtual room of depth [1.3, 2.2] metres (room box [-1,1] x [-1,1] x [0, roomDepth])
  vec3 rayDir = vec3(-dot(V, T), -dot(V, B), max(dot(V, N), 0.12));
  vec2 startXY = paneUv * 2.0 - 1.0;

  float tBack = roomDepth / rayDir.z;
  float tX = ((rayDir.x > 0.0 ? 1.0 : -1.0) - startXY.x) / (abs(rayDir.x) < 1e-4 ? 1e-4 : rayDir.x);
  float tY = ((rayDir.y > 0.0 ? 1.0 : -1.0) - startXY.y) / (abs(rayDir.y) < 1e-4 ? 1e-4 : rayDir.y);
  float tHit = min(tBack, min(tX, tY));
  vec3 hitPos = vec3(startXY + rayDir.xy * tHit, rayDir.z * tHit);

  // Shade virtual interior walls, floor, ceiling & back wall wainscoting
  vec3 wallTint = vec3(0.24, 0.21, 0.18);
  if (tHit == tY) {
    wallTint = rayDir.y > 0.0 ? vec3(0.30, 0.28, 0.26) : vec3(0.11, 0.09, 0.075); // ceiling vs hardwood floor
  } else if (tHit == tBack) {
    float wainscot = smoothstep(-0.28, -0.22, hitPos.y);
    float frameArt = step(abs(hitPos.x), 0.34) * step(abs(hitPos.y - 0.16), 0.26);
    wallTint = mix(vec3(0.15, 0.13, 0.11), vec3(0.27, 0.24, 0.20), wainscot);
    wallTint = mix(wallTint, vec3(0.10, 0.09, 0.08), frameArt * 0.55);
  }

  // Warm tungsten interior lamp (2700K) centered inside room depth
  vec3 lampPos = vec3(0.18, 0.24, roomDepth * 0.52);
  float lampDist = length(hitPos - lampPos);
  float lampAtten = 1.0 / (0.35 + lampDist * lampDist * 1.15);
  vec3 tungsten = vec3(1.18, 0.72, 0.32) * warmLight;
  float bulbGlow = exp(-length(hitPos.xy - lampPos.xy) * 4.5) * step(tBack * 0.85, tHit) * warmLight * 0.9;
  vec3 roomColor = wallTint * (vec3(0.05, 0.06, 0.08) + tungsten * lampAtten * 1.6) + tungsten * bulbGlow;

  // Translucent pleated side curtains just behind the glazing (depth ~0.14 m)
  vec2 curtainUv = paneUv + rayDir.xy * (0.14 / rayDir.z) * 0.5;
  float curtainEdgeL = 0.20 + 0.05 * sin(curtainUv.y * 3.14159);
  float curtainEdgeR = 0.80 - 0.05 * sin(curtainUv.y * 3.14159);
  float inCurtain = max(1.0 - smoothstep(curtainEdgeL - 0.04, curtainEdgeL + 0.02, curtainUv.x),
                        smoothstep(curtainEdgeR - 0.02, curtainEdgeR + 0.04, curtainUv.x));
  float pleats = 0.72 + 0.28 * sin(curtainUv.x * 58.0);
  vec3 curtainCol = u_curtainColor * pleats * (vec3(0.14, 0.15, 0.18) + tungsten * 0.88);
  roomColor = mix(roomColor, curtainCol, inCurtain * 0.84);

  // Outer glazing reflection (IOR 1.52) + rain rivulet glint
  vec3 glassN = normalize(N + T * (riv.x * 0.22));
  float ndotv = clamp(dot(glassN, V), 0.0, 1.0);
  float fresnel = 0.0426 + (1.0 - 0.0426) * pow(1.0 - ndotv, 5.0);
  vec3 R = reflect(-V, glassN);
  vec3 extSky = mix(vec3(0.05, 0.07, 0.11), vec3(0.28, 0.36, 0.48), clamp(R.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 glazed = mix(roomColor, extSky, fresnel * 0.78) + vec3(0.32, 0.38, 0.45) * riv.y * fresnel;

  // Georgian/Victorian painted timber sash muntin bars & outer frame
  vec2 paneLocal = fract(vUv * sashGrid);
  float muntin = max(1.0 - smoothstep(0.028, 0.042, min(paneLocal.x, 1.0 - paneLocal.x)),
                     1.0 - smoothstep(0.028, 0.042, min(paneLocal.y, 1.0 - paneLocal.y)));
  float outerFrame = max(1.0 - smoothstep(0.04, 0.06, min(vUv.x, 1.0 - vUv.x)),
                         1.0 - smoothstep(0.04, 0.06, min(vUv.y, 1.0 - vUv.y)));
  float woodMask = clamp(max(muntin, outerFrame), 0.0, 1.0);
  vec3 woodColor = vec3(0.09, 0.095, 0.105) * (0.7 + 0.3 * max(N.y, 0.0));

  vec3 color = mix(glazed, woodColor, woodMask);
  outColor = vec4(max(color, vec3(0.0)), 1.0);
}
`;

const INTERIOR_WINDOW_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct WetUrbanVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};

fn iwHash11(p0: f32) -> f32 {
  var p = fract(p0 * 0.1031);
  p = p * (p + 33.33);
  p = p * (p + p);
  return fract(p);
}

fn iwRainRivulets(uv: vec2<f32>, timeSec: f32) -> vec2<f32> {
  let cols = 14.0;
  let colId = floor(uv.x * cols);
  let localX = fract(uv.x * cols) - 0.5;
  let wiggle = sin(uv.y * 16.0 + colId * 3.7) * 0.18;
  let speed = 0.22 + 0.18 * iwHash11(colId + 5.1);
  let dropY = fract(uv.y * 2.2 + timeSec * speed + iwHash11(colId + 19.3));
  let head = smoothstep(0.16, 0.02, length(vec2<f32>(localX - wiggle, (dropY - 0.18) * 1.8)));
  let trail = smoothstep(0.11, 0.01, abs(localX - wiggle)) * smoothstep(0.15, 0.92, dropY) * 0.45;
  let mask = clamp(head + trail, 0.0, 1.0);
  return vec2<f32>((localX - wiggle) * mask * 2.2, mask);
}

@fragment fn fs_main(input: WetUrbanVertexOutput) -> @location(0) vec4<f32> {
  let N = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);

  let roomDepth = aura.u_windowParams.x;
  let warmLight = aura.u_windowParams.y;
  let rivuletsOn = aura.u_windowParams.z;
  let sashGrid = aura.u_sashParams.xy;

  let upRef = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(N.y) < 0.95);
  let T = normalize(cross(upRef, N));
  let B = cross(N, T);

  var riv = vec2<f32>(0.0);
  if (rivuletsOn > 0.5) {
    riv = iwRainRivulets(input.vUv, aura.u_time);
  }
  let paneUv = clamp(input.vUv + vec2<f32>(riv.x * 0.012, -riv.y * 0.008), vec2<f32>(0.001), vec2<f32>(0.999));

  let rayDir = vec3<f32>(-dot(V, T), -dot(V, B), max(dot(V, N), 0.12));
  let startXY = paneUv * 2.0 - vec2<f32>(1.0);

  let tBack = roomDepth / rayDir.z;
  let rxDenom = select(rayDir.x, 1e-4, abs(rayDir.x) < 1e-4);
  let ryDenom = select(rayDir.y, 1e-4, abs(rayDir.y) < 1e-4);
  let tX = (select(-1.0, 1.0, rayDir.x > 0.0) - startXY.x) / rxDenom;
  let tY = (select(-1.0, 1.0, rayDir.y > 0.0) - startXY.y) / ryDenom;
  let tHit = min(tBack, min(tX, tY));
  let hitPos = vec3<f32>(startXY + rayDir.xy * tHit, rayDir.z * tHit);

  var wallTint = vec3<f32>(0.24, 0.21, 0.18);
  if (tHit == tY) {
    wallTint = select(vec3<f32>(0.11, 0.09, 0.075), vec3<f32>(0.30, 0.28, 0.26), rayDir.y > 0.0);
  } else if (tHit == tBack) {
    let wainscot = smoothstep(-0.28, -0.22, hitPos.y);
    let inArtX = select(0.0, 1.0, abs(hitPos.x) <= 0.34);
    let inArtY = select(0.0, 1.0, abs(hitPos.y - 0.16) <= 0.26);
    wallTint = mix(vec3<f32>(0.15, 0.13, 0.11), vec3<f32>(0.27, 0.24, 0.20), wainscot);
    wallTint = mix(wallTint, vec3<f32>(0.10, 0.09, 0.08), inArtX * inArtY * 0.55);
  }

  let lampPos = vec3<f32>(0.18, 0.24, roomDepth * 0.52);
  let lampDist = length(hitPos - lampPos);
  let lampAtten = 1.0 / (0.35 + lampDist * lampDist * 1.15);
  let tungsten = vec3<f32>(1.18, 0.72, 0.32) * warmLight;
  let hitBackMask = select(0.0, 1.0, tHit >= tBack * 0.85);
  let bulbGlow = exp(-length(hitPos.xy - lampPos.xy) * 4.5) * hitBackMask * warmLight * 0.9;
  var roomColor = wallTint * (vec3<f32>(0.05, 0.06, 0.08) + tungsten * lampAtten * 1.6) + tungsten * bulbGlow;

  let curtainUv = paneUv + rayDir.xy * (0.14 / rayDir.z) * 0.5;
  let curtainEdgeL = 0.20 + 0.05 * sin(curtainUv.y * 3.14159);
  let curtainEdgeR = 0.80 - 0.05 * sin(curtainUv.y * 3.14159);
  let inCurtain = max(1.0 - smoothstep(curtainEdgeL - 0.04, curtainEdgeL + 0.02, curtainUv.x),
                      smoothstep(curtainEdgeR - 0.02, curtainEdgeR + 0.04, curtainUv.x));
  let pleats = 0.72 + 0.28 * sin(curtainUv.x * 58.0);
  let curtainCol = aura.u_curtainColor * pleats * (vec3<f32>(0.14, 0.15, 0.18) + tungsten * 0.88);
  roomColor = mix(roomColor, curtainCol, inCurtain * 0.84);

  let glassN = normalize(N + T * (riv.x * 0.22));
  let ndotv = clamp(dot(glassN, V), 0.0, 1.0);
  let fresnel = 0.0426 + (1.0 - 0.0426) * pow(1.0 - ndotv, 5.0);
  let R = reflect(-V, glassN);
  let extSky = mix(vec3<f32>(0.05, 0.07, 0.11), vec3<f32>(0.28, 0.36, 0.48), clamp(R.y * 0.5 + 0.5, 0.0, 1.0));
  let glazed = mix(roomColor, extSky, fresnel * 0.78) + vec3<f32>(0.32, 0.38, 0.45) * riv.y * fresnel;

  let paneLocal = fract(input.vUv * sashGrid);
  let muntin = max(1.0 - smoothstep(0.028, 0.042, min(paneLocal.x, 1.0 - paneLocal.x)),
                   1.0 - smoothstep(0.028, 0.042, min(paneLocal.y, 1.0 - paneLocal.y)));
  let outerFrame = max(1.0 - smoothstep(0.04, 0.06, min(input.vUv.x, 1.0 - input.vUv.x)),
                       1.0 - smoothstep(0.04, 0.06, min(input.vUv.y, 1.0 - input.vUv.y)));
  let woodMask = clamp(max(muntin, outerFrame), 0.0, 1.0);
  let woodColor = vec3<f32>(0.09, 0.095, 0.105) * (0.7 + 0.3 * max(N.y, 0.0));

  let color = mix(glazed, woodColor, woodMask);
  return vec4<f32>(max(color, vec3<f32>(0.0)), 1.0);
}
`;

export function createInteriorWindowShaderSpec(options: InteriorWindowOptions = {}): WetUrbanShaderSpec {
  const depth = clamp(options.depth, 1.75, 1.3, 2.2);
  const warmLight = clamp(options.warmLight, 0.78, 0, 1);
  const curtainColor = parseColorLinear(options.curtainColor, [0.578, 0.503, 0.381]); // linen ~#c8bca6
  const rainRivulets = options.rainRivulets ?? true;
  const sashCols = Math.round(clamp(options.sashGrid?.[0], 2, 1, 6));
  const sashRows = Math.round(clamp(options.sashGrid?.[1], 3, 1, 8));

  const uniforms: Record<string, WetUrbanUniformSpec> = Object.freeze({
    u_curtainColor: Object.freeze({ type: "vec3" as const, value: [...curtainColor] }),
    u_windowParams: Object.freeze({
      type: "vec4" as const,
      value: [depth, warmLight, rainRivulets ? 1 : 0, 0]
    }),
    u_sashParams: Object.freeze({
      type: "vec4" as const,
      value: [sashCols, sashRows, 0, 0]
    })
  });

  const glsl = Object.freeze({ vertex: SHARED_VERTEX_GLSL, fragment: INTERIOR_WINDOW_FRAGMENT_GLSL });
  return Object.freeze({
    id: "interior-window",
    glsl,
    standaloneGlsl: buildStandaloneMaterialGlsl(glsl, uniforms),
    wgsl: Object.freeze({ vertex: SHARED_VERTEX_WGSL, fragment: INTERIOR_WINDOW_FRAGMENT_WGSL }),
    uniforms,
    metadata: Object.freeze({
      depth,
      warmLight,
      curtainColor: [...curtainColor],
      rainRivulets,
      sashGrid: Object.freeze([sashCols, sashRows] as const)
    })
  });
}
