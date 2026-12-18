/**
 * Aura3D 6.4.0 — Comprehensive NPR Stylized Looks, World-Pinned 3D Oil-Impasto
 * Brushstroke Splats, Far-Side Crease 3D Pixel-Art & Electron-Beam CRT Monitor
 * (Dual GLSL ES 3.00 + WebGPU WGSL).
 *
 * Presets:
 * - `"moebius-ink"`: wobble Sobel contours + hatched shadows + ligne-claire palette
 * - `"engraving-hatch"`: Praun 6-tier Tonal Art Map (TAM) procedural crosshatch
 * - `"comic-halftone"`: CMYK Ben-Day rotated halftone dots + ink contours
 * - `"sumi-e-wash"`: brush ink wash dilution + wet-edge bleed + rice-paper grain
 * - `"anime-cel"`: quantized cel ramp + Z-offset inverted-hull outline companion material
 * - `"oil-impasto-strokes"`: world-pinned 3D impasto brushstroke splats oriented along
 *   surface curvature & light gradients (zero screen-space swimming)
 * - `"ps1-retro"`: clip-space vertex-snap + affine UV warping companion material + RGB555 post
 * Plus standalone post passes:
 * - `pixelArt3D`: far-side crease outlines, virtual integer pixel height, palette & unlinedLayer
 * - `crtMonitor`: barrel curvature, beam scanlines, grille/slot/shadow phosphor mask & VHS chroma
 *
 * Zero top-level side effects; zero Three.js dependencies.
 */

export type NprLookPresetId =
  | "moebius-ink"
  | "engraving-hatch"
  | "comic-halftone"
  | "sumi-e-wash"
  | "anime-cel"
  | "oil-impasto-strokes"
  | "ps1-retro";

export type NprShaderId = NprLookPresetId | "pixel-art-3d" | "crt-monitor";

export type NprPostInput = "color" | "depth";
export type NprPostOrder = "before-tonemap" | "after-tonemap";
export type CrtPhosphorMask = "grille" | "slot" | "shadow";

export const NPR_LOOK_PRESET_IDS: readonly NprLookPresetId[] = Object.freeze([
  "moebius-ink",
  "engraving-hatch",
  "comic-halftone",
  "sumi-e-wash",
  "anime-cel",
  "oil-impasto-strokes",
  "ps1-retro"
]);

export interface NprShaderBundle {
  readonly id: NprShaderId;
  readonly fragmentBodyGlsl: string;
  readonly glsl: string;
  readonly wgsl: string;
  readonly inputs: readonly NprPostInput[];
  readonly order: NprPostOrder;
  readonly defaultUniforms: Readonly<Record<string, number | readonly number[]>>;
}

export interface NprCompanionMaterialShader {
  readonly id: "anime-inverted-hull" | "ps1-vertex-snap";
  readonly glsl: { readonly vertex: string; readonly fragment: string };
  readonly standaloneGlsl: { readonly vertex: string; readonly fragment: string };
  readonly wgsl: { readonly vertex: string; readonly fragment: string };
  readonly uniforms: Readonly<Record<string, { readonly type: "f32" | "vec2" | "vec3" | "vec4"; readonly value: number | readonly number[] }>>;
  readonly side: "front" | "back" | "double";
}

export interface NprLookPresetDescriptor {
  readonly id: NprLookPresetId;
  readonly label: string;
  readonly worldPinned: boolean;
  readonly background: string;
  readonly keyColor: string;
  readonly keyIntensity: number;
  readonly fogColor: string;
  readonly fogDensity: number;
  readonly grade: { readonly contrast: number; readonly saturation: number; readonly temperature: number };
  readonly shaderBundle: NprShaderBundle;
  readonly companionMaterial?: NprCompanionMaterialShader;
}

export interface NprLookOverrides {
  readonly inkStrength?: number;
  readonly inkThreshold?: number;
  readonly inkColor?: readonly [number, number, number];
  readonly wobbleAmplitude?: number;
  readonly hatchDensity?: number;
  readonly dotFrequency?: number;
  readonly paperGrain?: number;
  readonly celBands?: number;
  readonly strokeWorldSize?: number;
  readonly impastoRelief?: number;
  readonly curvatureAlignment?: number;
  readonly lightDirection?: readonly [number, number, number];
  readonly cameraPos?: readonly [number, number, number];
  readonly invViewProj?: readonly number[];
  readonly snapResolution?: readonly [number, number];
  readonly colorBits?: number;
}

export interface PixelArt3DOptions {
  /** Virtual pixel vertical resolution in `[60, 720]` (default `240`). */
  readonly height?: number;
  /** Colour quantization palette size in `[2, 256]` (default `32`). */
  readonly palette?: number;
  /** Draw crease & silhouette outlines on the far depth side only (default `true`). */
  readonly farSideOutlines?: boolean;
  /** Optional scene layer name exempted from outlines (e.g. `"vfx"` or `"ui"`). */
  readonly unlinedLayer?: string;
  /** Outline RGB colour (default `[0.06, 0.05, 0.09]`). */
  readonly outlineColor?: readonly [number, number, number];
  /** Depth/normal crease outline sensitivity in `[0.01, 1.0]` (default `0.12`). */
  readonly creaseThreshold?: number;
  /** Viewport aspect ratio width/height in `[0.25, 4.0]` (default `16 / 9`). */
  readonly aspect?: number;
}

export interface NormalizedPixelArt3DOptions {
  readonly height: number;
  readonly palette: number;
  readonly farSideOutlines: boolean;
  readonly unlinedLayer: string | undefined;
  readonly outlineColor: readonly [number, number, number];
  readonly creaseThreshold: number;
  readonly aspect: number;
}

export interface PixelArt3DPassDescriptor {
  readonly id: "pixel-art-3d";
  readonly order: NprPostOrder;
  readonly inputs: readonly NprPostInput[];
  readonly fragmentBodyGlsl: string;
  readonly glsl: string;
  readonly wgsl: string;
  readonly uniforms: Readonly<Record<string, number | readonly number[]>>;
  readonly options: NormalizedPixelArt3DOptions;
}

export interface CrtMonitorOptions {
  /** Barrel electron-beam curvature strength in `[0, 0.6]` (default `0.18`). */
  readonly curvature?: number;
  /** Scanline modulation intensity in `[0, 1]` (default `0.42`). */
  readonly scanlines?: number;
  /** Phosphor triad mask pattern: `"grille" | "slot" | "shadow"` (default `"grille"`). */
  readonly phosphorMask?: CrtPhosphorMask;
  /** Horizontal VHS chroma sub-carrier bleed in `[0, 1]` (default `0.24`). */
  readonly vhsChroma?: number;
  /** Phosphor halation/bloom boost in `[0, 1]` (default `0.22`). */
  readonly bloom?: number;
  /** Corner tube bezel vignette in `[0, 1]` (default `0.32`). */
  readonly vignette?: number;
}

export interface NormalizedCrtMonitorOptions {
  readonly curvature: number;
  readonly scanlines: number;
  readonly phosphorMask: CrtPhosphorMask;
  readonly vhsChroma: number;
  readonly bloom: number;
  readonly vignette: number;
}

export interface CrtMonitorPassDescriptor {
  readonly id: "crt-monitor";
  readonly order: NprPostOrder;
  readonly inputs: readonly NprPostInput[];
  readonly fragmentBodyGlsl: string;
  readonly glsl: string;
  readonly wgsl: string;
  readonly uniforms: Readonly<Record<string, number | readonly number[]>>;
  readonly options: NormalizedCrtMonitorOptions;
}

export interface OilImpastoSplatFieldOptions {
  /** Base brushstroke world length in metres in `[0.02, 4.0]` (default `0.24`). */
  readonly strokeLength?: number;
  /** Brushstroke aspect ratio length/width in `[1.2, 6.0]` (default `2.8`). */
  readonly aspectRatio?: number;
  /** Dominant key light direction for gradient-aligned stroke orientation (default `[0.55, 0.78, 0.30]`). */
  readonly lightDirection?: readonly [number, number, number];
  /** Deterministic seed for bristle jitter. */
  readonly seed?: number;
}

export interface OilImpastoSplatField {
  readonly count: number;
  /** World-space splat anchor centers (`count * 3`). Strictly pinned to 3D geometry — zero camera swimming. */
  readonly centers: Float32Array;
  /** Principal curvature / light-isophote tangent stroke axis (`count * 3`, unit vectors). */
  readonly tangents: Float32Array;
  /** Cross-stroke bitangent axis (`count * 3`, unit vectors). */
  readonly bitangents: Float32Array;
  /** Surface normal (`count * 3`, unit vectors). */
  readonly normals: Float32Array;
  /** Per-splat linear RGB paint albedo (`count * 3`). */
  readonly colors: Float32Array;
  /** `[length, width]` per splat (`count * 2`). */
  readonly sizes: Float32Array;
}

const IDENTITY_MAT4: readonly number[] = Object.freeze([
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1
]);

export const NPR_STANDALONE_GLSL_PRELUDE = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D u_color;
uniform sampler2D u_depthLinear;
uniform vec2 u_texelSize;
uniform float u_time;
in vec2 v_uv;
out vec4 outColor;
`;

function assertNum(value: number, min: number, max: number, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`NprStylizedLooks: ${name} must be finite in [${min}, ${max}], got ${String(value)}.`);
  }
  return value;
}

function resolveRgb(
  v: readonly [number, number, number] | undefined,
  fallback: readonly [number, number, number],
  name: string
): readonly [number, number, number] {
  if (v === undefined) return fallback;
  if (!Array.isArray(v) || v.length !== 3) {
    throw new RangeError(`NprStylizedLooks: ${name} must be a 3-element RGB tuple.`);
  }
  return Object.freeze([
    assertNum(v[0], 0, 4, `${name}[0]`),
    assertNum(v[1], 0, 4, `${name}[1]`),
    assertNum(v[2], 0, 4, `${name}[2]`)
  ] as const);
}

function resolveMat4(m: readonly number[] | undefined): readonly number[] {
  if (m === undefined) return IDENTITY_MAT4;
  if (!Array.isArray(m) || m.length !== 16 || !m.every((v) => typeof v === "number" && Number.isFinite(v))) {
    throw new RangeError("NprStylizedLooks: invViewProj must be a 16-element finite array.");
  }
  return Object.freeze([...m]);
}

function makeNprBundle(
  id: NprShaderId,
  fragmentBodyGlsl: string,
  wgsl: string,
  inputs: readonly NprPostInput[],
  order: NprPostOrder,
  defaultUniforms: Readonly<Record<string, number | readonly number[]>>
): NprShaderBundle {
  return Object.freeze({
    id,
    fragmentBodyGlsl,
    glsl: `${NPR_STANDALONE_GLSL_PRELUDE}${fragmentBodyGlsl}`,
    wgsl,
    inputs: Object.freeze([...inputs]),
    order,
    defaultUniforms: Object.freeze({ ...defaultUniforms })
  });
}

/* ========================================================================= */
/* 1. MOEBIUS INK — Wobble Sobel Contours + Hatched Shadows                  */
/* ========================================================================= */

const MOEBIUS_INK_GLSL_BODY = /* glsl */ `
uniform vec4 u_mbInk;    // xyz: inkColor, w: inkStrength
uniform vec4 u_mbParams; // x: inkThreshold, y: wobbleAmplitude, z: hatchDensity, w: colorBands

float mbLuma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

float mbReadDepth(vec2 uv) {
  ivec2 sz = textureSize(u_depthLinear, 0);
  ivec2 p = clamp(ivec2(uv * vec2(sz)), ivec2(0), max(sz - ivec2(1), ivec2(0)));
  return texelFetch(u_depthLinear, p, 0).r;
}

void main() {
  vec2 tx = max(u_texelSize, vec2(1.0 / 4096.0));
  float wobble = u_mbParams.y;
  // Hand-drawn ink pen UV wobble
  vec2 wOff = vec2(
    sin(v_uv.y * 190.0 + sin(v_uv.x * 43.0) * 1.4),
    cos(v_uv.x * 190.0 + cos(v_uv.y * 47.0) * 1.4)
  ) * tx * wobble;
  vec2 uv = clamp(v_uv + wOff, vec2(0.0), vec2(1.0));

  vec4 src = texture(u_color, uv);
  // 3x3 Sobel on luminance & inverse linear depth
  float l00 = mbLuma(texture(u_color, uv + vec2(-tx.x, -tx.y)).rgb);
  float l10 = mbLuma(texture(u_color, uv + vec2(  0.0, -tx.y)).rgb);
  float l20 = mbLuma(texture(u_color, uv + vec2( tx.x, -tx.y)).rgb);
  float l01 = mbLuma(texture(u_color, uv + vec2(-tx.x,   0.0)).rgb);
  float l21 = mbLuma(texture(u_color, uv + vec2( tx.x,   0.0)).rgb);
  float l02 = mbLuma(texture(u_color, uv + vec2(-tx.x,  tx.y)).rgb);
  float l12 = mbLuma(texture(u_color, uv + vec2(  0.0,  tx.y)).rgb);
  float l22 = mbLuma(texture(u_color, uv + vec2( tx.x,  tx.y)).rgb);
  float gxL = -l00 - 2.0 * l01 - l02 + l20 + 2.0 * l21 + l22;
  float gyL = -l00 - 2.0 * l10 - l20 + l02 + 2.0 * l12 + l22;
  float sobelL = length(vec2(gxL, gyL));

  float zc = mbReadDepth(uv);
  float sobelZ = 0.0;
  if (zc > 1e-4 && zc < 1e20) {
    float wc = 1.0 / zc;
    float wL = 1.0 / max(mbReadDepth(uv - vec2(tx.x, 0.0)), 1e-4);
    float wR = 1.0 / max(mbReadDepth(uv + vec2(tx.x, 0.0)), 1e-4);
    float wB = 1.0 / max(mbReadDepth(uv - vec2(0.0, tx.y)), 1e-4);
    float wT = 1.0 / max(mbReadDepth(uv + vec2(0.0, tx.y)), 1e-4);
    sobelZ = length(vec2(wR - wL, wT - wB)) / max(wc, 1e-4);
  }

  float edge = smoothstep(u_mbParams.x, u_mbParams.x * 2.2, max(sobelL * 0.65, sobelZ * 3.5));

  // Ligne-claire pastel value banding + shadow pen crosshatching
  float luma = mbLuma(src.rgb);
  float bands = max(u_mbParams.w, 3.0);
  float qLum = (floor(luma * bands) + 0.5) / bands;
  vec3 flatCol = src.rgb * (mix(luma, qLum, 0.65) / max(luma, 0.02));
  flatCol = mix(flatCol, flatCol * vec3(1.06, 1.02, 0.94), 0.25);

  float freq = u_mbParams.z;
  vec2 px = uv / tx;
  float h1 = smoothstep(0.35, 0.55, abs(sin((px.x + px.y) * freq * 0.14 + sin(px.y * 0.08) * 0.6)));
  float h2 = smoothstep(0.35, 0.55, abs(sin((px.x - px.y) * freq * 0.14)));
  float hatchMask = 0.0;
  if (luma < 0.45) hatchMask = max(hatchMask, (1.0 - h1) * smoothstep(0.45, 0.22, luma) * 0.55);
  if (luma < 0.22) hatchMask = max(hatchMask, (1.0 - h2) * smoothstep(0.22, 0.05, luma) * 0.72);

  float inkAmt = clamp(max(edge, hatchMask) * u_mbInk.w, 0.0, 1.0);
  outColor = vec4(mix(flatCol, u_mbInk.rgb, inkAmt), src.a);
}
`;

const MOEBIUS_INK_WGSL = /* wgsl */ `
struct MoebiusUniforms {
  values: array<vec4<f32>, 3>, // [0]=texel/time, [1]=u_mbInk, [2]=u_mbParams
};
@group(0) @binding(0) var<uniform> u_pass: MoebiusUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;

fn mbLuma(c: vec3<f32>) -> f32 { return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722)); }

fn mbReadDepth(uv: vec2<f32>) -> f32 {
  let sz = vec2<i32>(textureDimensions(u_depthLinear, 0));
  let p = clamp(vec2<i32>(uv * vec2<f32>(sz)), vec2<i32>(0), max(sz - vec2<i32>(1), vec2<i32>(0)));
  return textureLoad(u_depthLinear, p, 0).r;
}

@fragment fn fs_main(@location(0) uvIn: vec2<f32>) -> @location(0) vec4<f32> {
  let tx = max(u_pass.values[0].xy, vec2<f32>(1.0 / 4096.0));
  let ink = u_pass.values[1];
  let params = u_pass.values[2];

  let wOff = vec2<f32>(
    sin(uvIn.y * 190.0 + sin(uvIn.x * 43.0) * 1.4),
    cos(uvIn.x * 190.0 + cos(uvIn.y * 47.0) * 1.4)
  ) * tx * params.y;
  let uv = clamp(uvIn + wOff, vec2<f32>(0.0), vec2<f32>(1.0));

  let src = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let l00 = mbLuma(textureSampleLevel(u_color, u_sampler, uv + vec2<f32>(-tx.x, -tx.y), 0.0).rgb);
  let l10 = mbLuma(textureSampleLevel(u_color, u_sampler, uv + vec2<f32>(  0.0, -tx.y), 0.0).rgb);
  let l20 = mbLuma(textureSampleLevel(u_color, u_sampler, uv + vec2<f32>( tx.x, -tx.y), 0.0).rgb);
  let l01 = mbLuma(textureSampleLevel(u_color, u_sampler, uv + vec2<f32>(-tx.x,   0.0), 0.0).rgb);
  let l21 = mbLuma(textureSampleLevel(u_color, u_sampler, uv + vec2<f32>( tx.x,   0.0), 0.0).rgb);
  let l02 = mbLuma(textureSampleLevel(u_color, u_sampler, uv + vec2<f32>(-tx.x,  tx.y), 0.0).rgb);
  let l12 = mbLuma(textureSampleLevel(u_color, u_sampler, uv + vec2<f32>(  0.0,  tx.y), 0.0).rgb);
  let l22 = mbLuma(textureSampleLevel(u_color, u_sampler, uv + vec2<f32>( tx.x,  tx.y), 0.0).rgb);
  let gxL = -l00 - 2.0 * l01 - l02 + l20 + 2.0 * l21 + l22;
  let gyL = -l00 - 2.0 * l10 - l20 + l02 + 2.0 * l12 + l22;
  let sobelL = length(vec2<f32>(gxL, gyL));

  let zc = mbReadDepth(uv);
  var sobelZ = 0.0;
  if (zc > 1e-4 && zc < 1e20) {
    let wc = 1.0 / zc;
    let wL = 1.0 / max(mbReadDepth(uv - vec2<f32>(tx.x, 0.0)), 1e-4);
    let wR = 1.0 / max(mbReadDepth(uv + vec2<f32>(tx.x, 0.0)), 1e-4);
    let wB = 1.0 / max(mbReadDepth(uv - vec2<f32>(0.0, tx.y)), 1e-4);
    let wT = 1.0 / max(mbReadDepth(uv + vec2<f32>(0.0, tx.y)), 1e-4);
    sobelZ = length(vec2<f32>(wR - wL, wT - wB)) / max(wc, 1e-4);
  }

  let edge = smoothstep(params.x, params.x * 2.2, max(sobelL * 0.65, sobelZ * 3.5));
  let luma = mbLuma(src.rgb);
  let bands = max(params.w, 3.0);
  let qLum = (floor(luma * bands) + 0.5) / bands;
  var flatCol = src.rgb * (mix(luma, qLum, 0.65) / max(luma, 0.02));
  flatCol = mix(flatCol, flatCol * vec3<f32>(1.06, 1.02, 0.94), 0.25);

  let px = uv / tx;
  let h1 = smoothstep(0.35, 0.55, abs(sin((px.x + px.y) * params.z * 0.14 + sin(px.y * 0.08) * 0.6)));
  let h2 = smoothstep(0.35, 0.55, abs(sin((px.x - px.y) * params.z * 0.14)));
  var hatchMask = 0.0;
  if (luma < 0.45) { hatchMask = max(hatchMask, (1.0 - h1) * smoothstep(0.45, 0.22, luma) * 0.55); }
  if (luma < 0.22) { hatchMask = max(hatchMask, (1.0 - h2) * smoothstep(0.22, 0.05, luma) * 0.72); }

  let inkAmt = clamp(max(edge, hatchMask) * ink.w, 0.0, 1.0);
  return vec4<f32>(mix(flatCol, ink.rgb, inkAmt), src.a);
}
`;

/* ========================================================================= */
/* 2. ENGRAVING HATCH — Praun 6-Tier Tonal Art Map Crosshatching             */
/* ========================================================================= */

const ENGRAVING_HATCH_GLSL_BODY = /* glsl */ `
uniform vec4 u_ehInk;    // xyz: inkColor, w: inkStrength
uniform vec4 u_ehParams; // x: hatchDensity, y: paperTintStrength, z: contourThreshold, w: reserved

float ehLuma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

float ehStroke(float coord, float width) {
  float f = abs(fract(coord) - 0.5);
  return 1.0 - smoothstep(width * 0.45, width, f);
}

void main() {
  vec2 tx = max(u_texelSize, vec2(1.0 / 4096.0));
  vec4 src = texture(u_color, v_uv);
  float lum = clamp(ehLuma(src.rgb), 0.0, 1.0);
  vec2 px = v_uv / tx;
  float s = u_ehParams.x * 0.095;

  // Praun 6-tier nested Tonal Art Map (each darker tier accumulates denser cross-strokes)
  float t1 = ehStroke((px.x * 0.866 + px.y * 0.5) * s, 0.14);
  float t2 = ehStroke((px.x * 0.866 + px.y * 0.5) * s * 2.0 + 0.25, 0.16);
  float t3 = ehStroke((px.x * 0.5 - px.y * 0.866) * s, 0.16);
  float t4 = ehStroke((px.x * 0.5 - px.y * 0.866) * s * 2.0 + 0.35, 0.18);
  float t5 = ehStroke((px.x * 0.707 + px.y * 0.707) * s * 1.9, 0.15);
  float t6 = ehStroke((px.x * 0.707 - px.y * 0.707) * s * 2.1, 0.16);

  // Smoothly blend the 6 tonal weights across luminance [0..1]
  float shade = clamp(1.0 - lum, 0.0, 1.0) * 6.0;
  float w1 = clamp(shade - 0.0, 0.0, 1.0);
  float w2 = clamp(shade - 1.0, 0.0, 1.0);
  float w3 = clamp(shade - 2.0, 0.0, 1.0);
  float w4 = clamp(shade - 3.0, 0.0, 1.0);
  float w5 = clamp(shade - 4.0, 0.0, 1.0);
  float w6 = clamp(shade - 5.0, 0.0, 1.0);

  float hatch = max(max(t1 * w1, t2 * w2), max(max(t3 * w3, t4 * w4), max(t5 * w5, t6 * w6)));

  // Copperplate silhouette contour
  float gX = ehLuma(texture(u_color, v_uv + vec2(tx.x, 0.0)).rgb) - ehLuma(texture(u_color, v_uv - vec2(tx.x, 0.0)).rgb);
  float gY = ehLuma(texture(u_color, v_uv + vec2(0.0, tx.y)).rgb) - ehLuma(texture(u_color, v_uv - vec2(0.0, tx.y)).rgb);
  float contour = smoothstep(u_ehParams.z, u_ehParams.z * 2.4, length(vec2(gX, gY)) * 2.2);

  float darkWash = smoothstep(0.02, 0.16, lum);
  vec3 parchmentBase = mix(vec3(0.24, 0.20, 0.17), vec3(0.94, 0.90, 0.82), darkWash);
  vec3 parchment = mix(parchmentBase, src.rgb * 0.65 + parchmentBase * 0.35, 1.0 - u_ehParams.y);
  float inkAmt = clamp(max(hatch * (0.35 + 0.65 * darkWash), contour) * u_ehInk.w, 0.0, 1.0);
  outColor = vec4(mix(parchment, u_ehInk.rgb, inkAmt), src.a);
}
`;

const ENGRAVING_HATCH_WGSL = /* wgsl */ `
struct EngravingUniforms {
  values: array<vec4<f32>, 3>, // [0]=texel/time, [1]=u_ehInk, [2]=u_ehParams
};
@group(0) @binding(0) var<uniform> u_pass: EngravingUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;

fn ehLuma(c: vec3<f32>) -> f32 { return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722)); }

fn ehStroke(coord: f32, width: f32) -> f32 {
  let f = abs(fract(coord) - 0.5);
  return 1.0 - smoothstep(width * 0.45, width, f);
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let tx = max(u_pass.values[0].xy, vec2<f32>(1.0 / 4096.0));
  let ink = u_pass.values[1];
  let params = u_pass.values[2];

  let src = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let lum = clamp(ehLuma(src.rgb), 0.0, 1.0);
  let px = uv / tx;
  let s = params.x * 0.095;

  let t1 = ehStroke((px.x * 0.866 + px.y * 0.5) * s, 0.14);
  let t2 = ehStroke((px.x * 0.866 + px.y * 0.5) * s * 2.0 + 0.25, 0.16);
  let t3 = ehStroke((px.x * 0.5 - px.y * 0.866) * s, 0.16);
  let t4 = ehStroke((px.x * 0.5 - px.y * 0.866) * s * 2.0 + 0.35, 0.18);
  let t5 = ehStroke((px.x * 0.707 + px.y * 0.707) * s * 1.9, 0.15);
  let t6 = ehStroke((px.x * 0.707 - px.y * 0.707) * s * 2.1, 0.16);

  let shade = clamp(1.0 - lum, 0.0, 1.0) * 6.0;
  let w1 = clamp(shade - 0.0, 0.0, 1.0);
  let w2 = clamp(shade - 1.0, 0.0, 1.0);
  let w3 = clamp(shade - 2.0, 0.0, 1.0);
  let w4 = clamp(shade - 3.0, 0.0, 1.0);
  let w5 = clamp(shade - 4.0, 0.0, 1.0);
  let w6 = clamp(shade - 5.0, 0.0, 1.0);
  let hatch = max(max(t1 * w1, t2 * w2), max(max(t3 * w3, t4 * w4), max(t5 * w5, t6 * w6)));

  let gX = ehLuma(textureSampleLevel(u_color, u_sampler, uv + vec2<f32>(tx.x, 0.0), 0.0).rgb) -
           ehLuma(textureSampleLevel(u_color, u_sampler, uv - vec2<f32>(tx.x, 0.0), 0.0).rgb);
  let gY = ehLuma(textureSampleLevel(u_color, u_sampler, uv + vec2<f32>(0.0, tx.y), 0.0).rgb) -
           ehLuma(textureSampleLevel(u_color, u_sampler, uv - vec2<f32>(0.0, tx.y), 0.0).rgb);
  let contour = smoothstep(params.z, params.z * 2.4, length(vec2<f32>(gX, gY)) * 2.2);

  let darkWash = smoothstep(0.02, 0.16, lum);
  let parchmentBase = mix(vec3<f32>(0.24, 0.20, 0.17), vec3<f32>(0.94, 0.90, 0.82), darkWash);
  let parchment = mix(parchmentBase, src.rgb * 0.65 + parchmentBase * 0.35, 1.0 - params.y);
  let inkAmt = clamp(max(hatch * (0.35 + 0.65 * darkWash), contour) * ink.w, 0.0, 1.0);
  return vec4<f32>(mix(parchment, ink.rgb, inkAmt), src.a);
}
`;

/* ========================================================================= */
/* 3. COMIC HALFTONE — CMYK Ben-Day Rotated Halftone Dots + Ink              */
/* ========================================================================= */

const COMIC_HALFTONE_GLSL_BODY = /* glsl */ `
uniform vec4 u_chInk;    // xyz: inkColor, w: inkStrength
uniform vec4 u_chParams; // x: dotFrequency, y: inkThreshold, z: dotBlend, w: reserved

float chLuma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

float chDot(vec2 px, float angleRad, float freq, float coverage) {
  float ca = cos(angleRad);
  float sa = sin(angleRad);
  vec2 rot = vec2(ca * px.x - sa * px.y, sa * px.x + ca * px.y) * freq;
  vec2 cell = fract(rot) - 0.5;
  float radius = sqrt(clamp(coverage, 0.0, 1.0)) * 0.62;
  return 1.0 - smoothstep(radius - 0.06, radius + 0.06, length(cell));
}

void main() {
  vec2 tx = max(u_texelSize, vec2(1.0 / 4096.0));
  vec4 src = texture(u_color, v_uv);
  vec3 rgb = clamp(src.rgb, vec3(0.0), vec3(1.0));
  vec2 px = v_uv / tx;
  float freq = u_chParams.x * 0.012;

  // RGB -> CMYK separation
  float k = 1.0 - max(rgb.r, max(rgb.g, rgb.b));
  float invK = 1.0 / max(1.0 - k, 1e-4);
  float c = (1.0 - rgb.r - k) * invK;
  float m = (1.0 - rgb.g - k) * invK;
  float y = (1.0 - rgb.b - k) * invK;

  // Classic offset press CMYK screen angles (C=15°, M=75°, Y=0°, K=45°)
  float dC = chDot(px, 0.2617994, freq, c);
  float dM = chDot(px, 1.3089969, freq, m);
  float dY = chDot(px, 0.0,       freq, y);
  float dK = chDot(px, 0.7853982, freq, k);

  vec3 paper = vec3(0.97, 0.95, 0.90);
  vec3 cmykRgb = paper
    * mix(vec3(1.0), vec3(0.06, 0.84, 0.96), dC)
    * mix(vec3(1.0), vec3(0.96, 0.14, 0.62), dM)
    * mix(vec3(1.0), vec3(1.00, 0.92, 0.12), dY)
    * (1.0 - dK * 0.88);
  vec3 comicCol = mix(rgb, cmykRgb, clamp(u_chParams.z, 0.0, 1.0));

  float gX = chLuma(texture(u_color, v_uv + vec2(tx.x, 0.0)).rgb) - chLuma(texture(u_color, v_uv - vec2(tx.x, 0.0)).rgb);
  float gY = chLuma(texture(u_color, v_uv + vec2(0.0, tx.y)).rgb) - chLuma(texture(u_color, v_uv - vec2(0.0, tx.y)).rgb);
  float outline = smoothstep(u_chParams.y, u_chParams.y * 2.0, length(vec2(gX, gY)) * 2.4);

  outColor = vec4(mix(comicCol, u_chInk.rgb, clamp(outline * u_chInk.w, 0.0, 1.0)), src.a);
}
`;

const COMIC_HALFTONE_WGSL = /* wgsl */ `
struct ComicHalftoneUniforms {
  values: array<vec4<f32>, 3>, // [0]=texel/time, [1]=u_chInk, [2]=u_chParams
};
@group(0) @binding(0) var<uniform> u_pass: ComicHalftoneUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;

fn chLuma(c: vec3<f32>) -> f32 { return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722)); }

fn chDot(px: vec2<f32>, angleRad: f32, freq: f32, coverage: f32) -> f32 {
  let ca = cos(angleRad);
  let sa = sin(angleRad);
  let rot = vec2<f32>(ca * px.x - sa * px.y, sa * px.x + ca * px.y) * freq;
  let cell = fract(rot) - vec2<f32>(0.5);
  let radius = sqrt(clamp(coverage, 0.0, 1.0)) * 0.62;
  return 1.0 - smoothstep(radius - 0.06, radius + 0.06, length(cell));
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let tx = max(u_pass.values[0].xy, vec2<f32>(1.0 / 4096.0));
  let ink = u_pass.values[1];
  let params = u_pass.values[2];

  let src = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let rgb = clamp(src.rgb, vec3<f32>(0.0), vec3<f32>(1.0));
  let px = uv / tx;
  let freq = params.x * 0.012;

  let k = 1.0 - max(rgb.r, max(rgb.g, rgb.b));
  let invK = 1.0 / max(1.0 - k, 1e-4);
  let c = (1.0 - rgb.r - k) * invK;
  let m = (1.0 - rgb.g - k) * invK;
  let y = (1.0 - rgb.b - k) * invK;

  let dC = chDot(px, 0.2617994, freq, c);
  let dM = chDot(px, 1.3089969, freq, m);
  let dY = chDot(px, 0.0,       freq, y);
  let dK = chDot(px, 0.7853982, freq, k);

  let paper = vec3<f32>(0.97, 0.95, 0.90);
  let cmykRgb = paper
    * mix(vec3<f32>(1.0), vec3<f32>(0.06, 0.84, 0.96), dC)
    * mix(vec3<f32>(1.0), vec3<f32>(0.96, 0.14, 0.62), dM)
    * mix(vec3<f32>(1.0), vec3<f32>(1.00, 0.92, 0.12), dY)
    * (1.0 - dK * 0.88);
  let comicCol = mix(rgb, cmykRgb, clamp(params.z, 0.0, 1.0));

  let gX = chLuma(textureSampleLevel(u_color, u_sampler, uv + vec2<f32>(tx.x, 0.0), 0.0).rgb) -
           chLuma(textureSampleLevel(u_color, u_sampler, uv - vec2<f32>(tx.x, 0.0), 0.0).rgb);
  let gY = chLuma(textureSampleLevel(u_color, u_sampler, uv + vec2<f32>(0.0, tx.y), 0.0).rgb) -
           chLuma(textureSampleLevel(u_color, u_sampler, uv - vec2<f32>(0.0, tx.y), 0.0).rgb);
  let outline = smoothstep(params.y, params.y * 2.0, length(vec2<f32>(gX, gY)) * 2.4);

  return vec4<f32>(mix(comicCol, ink.rgb, clamp(outline * ink.w, 0.0, 1.0)), src.a);
}
`;

/* ========================================================================= */
/* 4. SUMI-E WASH — Brush Ink Wash + Xuan Rice-Paper Grain                   */
/* ========================================================================= */

const SUMI_E_WASH_GLSL_BODY = /* glsl */ `
uniform vec4 u_seInk;    // xyz: inkColor, w: inkStrength
uniform vec4 u_seParams; // x: paperGrain, y: bleedRadius, z: dryBrushThreshold, w: accentTint

float seLuma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

float seHash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float seNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(seHash21(i), seHash21(i + vec2(1.0, 0.0)), u.x),
    mix(seHash21(i + vec2(0.0, 1.0)), seHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  vec2 tx = max(u_texelSize, vec2(1.0 / 4096.0));
  vec4 src = texture(u_color, v_uv);

  // Soft sumi-e ink dilution bleed kernel
  float r = max(u_seParams.y, 0.5);
  vec3 wash = src.rgb * 0.34;
  wash += texture(u_color, clamp(v_uv + vec2( r,  0.0) * tx, vec2(0.0), vec2(1.0))).rgb * 0.165;
  wash += texture(u_color, clamp(v_uv + vec2(-r,  0.0) * tx, vec2(0.0), vec2(1.0))).rgb * 0.165;
  wash += texture(u_color, clamp(v_uv + vec2( 0.0,  r) * tx, vec2(0.0), vec2(1.0))).rgb * 0.165;
  wash += texture(u_color, clamp(v_uv + vec2( 0.0, -r) * tx, vec2(0.0), vec2(1.0))).rgb * 0.165;

  float lum = seLuma(wash);
  float srcLum = seLuma(src.rgb);
  float edgeDiff = abs(srcLum - lum);

  // Xuan rice-paper fibrous tooth grain
  vec2 px = v_uv / tx;
  float fiberH = seNoise2(vec2(px.x * 0.06, px.y * 0.32));
  float fiberV = seNoise2(vec2(px.x * 0.28, px.y * 0.07));
  float paperFiber = (fiberH * 0.55 + fiberV * 0.45);
  vec3 ricePaper = vec3(0.95, 0.93, 0.88) * (1.0 - (1.0 - paperFiber) * u_seParams.x * 0.18);

  // Traditional sumi-e 5-tone ink dilution + subtle vermilion/indigo accent preservation
  float inkDensity = pow(clamp(1.0 - lum, 0.0, 1.0), 1.25);
  float dryBrush = smoothstep(u_seParams.z, u_seParams.z * 2.5, edgeDiff * 4.5) * (0.45 + 0.55 * paperFiber);
  float chroma = max(src.r, max(src.g, src.b)) - min(src.r, min(src.g, src.b));
  vec3 inkTone = mix(ricePaper, u_seInk.rgb, clamp((inkDensity * 0.88 + dryBrush * 0.65) * u_seInk.w, 0.0, 1.0));
  vec3 accented = mix(inkTone, mix(inkTone, src.rgb * 0.9, 0.65), smoothstep(0.32, 0.68, chroma) * u_seParams.w);
  outColor = vec4(accented, src.a);
}
`;

const SUMI_E_WASH_WGSL = /* wgsl */ `
struct SumiEUniforms {
  values: array<vec4<f32>, 3>, // [0]=texel/time, [1]=u_seInk, [2]=u_seParams
};
@group(0) @binding(0) var<uniform> u_pass: SumiEUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;

fn seLuma(c: vec3<f32>) -> f32 { return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722)); }

fn seHash21(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}

fn seNoise2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(seHash21(i), seHash21(i + vec2<f32>(1.0, 0.0)), u.x),
    mix(seHash21(i + vec2<f32>(0.0, 1.0)), seHash21(i + vec2<f32>(1.0, 1.0)), u.x),
    u.y
  );
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let tx = max(u_pass.values[0].xy, vec2<f32>(1.0 / 4096.0));
  let ink = u_pass.values[1];
  let params = u_pass.values[2];

  let src = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let r = max(params.y, 0.5);
  var wash = src.rgb * 0.34;
  wash = wash + textureSampleLevel(u_color, u_sampler, clamp(uv + vec2<f32>( r,  0.0) * tx, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * 0.165;
  wash = wash + textureSampleLevel(u_color, u_sampler, clamp(uv + vec2<f32>(-r,  0.0) * tx, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * 0.165;
  wash = wash + textureSampleLevel(u_color, u_sampler, clamp(uv + vec2<f32>( 0.0,  r) * tx, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * 0.165;
  wash = wash + textureSampleLevel(u_color, u_sampler, clamp(uv + vec2<f32>( 0.0, -r) * tx, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * 0.165;

  let lum = seLuma(wash);
  let srcLum = seLuma(src.rgb);
  let edgeDiff = abs(srcLum - lum);

  let px = uv / tx;
  let fiberH = seNoise2(vec2<f32>(px.x * 0.06, px.y * 0.32));
  let fiberV = seNoise2(vec2<f32>(px.x * 0.28, px.y * 0.07));
  let paperFiber = fiberH * 0.55 + fiberV * 0.45;
  let ricePaper = vec3<f32>(0.95, 0.93, 0.88) * (1.0 - (1.0 - paperFiber) * params.x * 0.18);

  let inkDensity = pow(max(clamp(1.0 - lum, 0.0, 1.0), 1e-6), 1.25);
  let dryBrush = smoothstep(params.z, params.z * 2.5, edgeDiff * 4.5) * (0.45 + 0.55 * paperFiber);
  let chroma = max(src.r, max(src.g, src.b)) - min(src.r, min(src.g, src.b));
  let inkTone = mix(ricePaper, ink.rgb, clamp((inkDensity * 0.88 + dryBrush * 0.65) * ink.w, 0.0, 1.0));
  let accented = mix(inkTone, mix(inkTone, src.rgb * 0.9, 0.65), smoothstep(0.32, 0.68, chroma) * params.w);
  return vec4<f32>(accented, src.a);
}
`;

/* ========================================================================= */
/* 5. ANIME CEL — Quantized Cel Ramp + Z-Offset Inverted-Hull Outlines       */
/* ========================================================================= */

const ANIME_CEL_GLSL_BODY = /* glsl */ `
uniform vec4 u_acInk;    // xyz: inkColor, w: inkStrength
uniform vec4 u_acParams; // x: celBands, y: inkThreshold, z: specThreshold, w: rimBoost

float acLuma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

float acReadDepth(vec2 uv) {
  ivec2 sz = textureSize(u_depthLinear, 0);
  ivec2 p = clamp(ivec2(uv * vec2(sz)), ivec2(0), max(sz - ivec2(1), ivec2(0)));
  return texelFetch(u_depthLinear, p, 0).r;
}

void main() {
  vec2 tx = max(u_texelSize, vec2(1.0 / 4096.0));
  vec4 src = texture(u_color, v_uv);
  float lum = acLuma(src.rgb);
  float bands = max(u_acParams.x, 2.0);
  float stepped = (floor(lum * bands) + 0.5) / bands;
  float crispSpec = smoothstep(u_acParams.z, u_acParams.z + 0.04, lum) * 0.18;
  vec3 cel = src.rgb * (stepped / max(lum, 0.02)) + vec3(crispSpec);

  // Depth silhouette + luminance crease ink
  float zc = acReadDepth(v_uv);
  float depthEdge = 0.0;
  if (zc > 1e-4 && zc < 1e20) {
    float zL = acReadDepth(v_uv - vec2(tx.x, 0.0));
    float zR = acReadDepth(v_uv + vec2(tx.x, 0.0));
    float zB = acReadDepth(v_uv - vec2(0.0, tx.y));
    float zT = acReadDepth(v_uv + vec2(0.0, tx.y));
    float maxDiff = max(max(abs(zR - zc), abs(zL - zc)), max(abs(zT - zc), abs(zB - zc))) / max(zc, 0.1);
    depthEdge = smoothstep(u_acParams.y, u_acParams.y * 2.2, maxDiff);
  }
  float gX = acLuma(texture(u_color, v_uv + vec2(tx.x, 0.0)).rgb) - acLuma(texture(u_color, v_uv - vec2(tx.x, 0.0)).rgb);
  float gY = acLuma(texture(u_color, v_uv + vec2(0.0, tx.y)).rgb) - acLuma(texture(u_color, v_uv - vec2(0.0, tx.y)).rgb);
  float lumaEdge = smoothstep(u_acParams.y * 1.4, u_acParams.y * 2.8, length(vec2(gX, gY)) * 2.0);

  float outline = clamp(max(depthEdge, lumaEdge * 0.7) * u_acInk.w, 0.0, 1.0);
  outColor = vec4(mix(cel, u_acInk.rgb, outline), src.a);
}
`;

const ANIME_CEL_WGSL = /* wgsl */ `
struct AnimeCelUniforms {
  values: array<vec4<f32>, 3>, // [0]=texel/time, [1]=u_acInk, [2]=u_acParams
};
@group(0) @binding(0) var<uniform> u_pass: AnimeCelUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;

fn acLuma(c: vec3<f32>) -> f32 { return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722)); }

fn acReadDepth(uv: vec2<f32>) -> f32 {
  let sz = vec2<i32>(textureDimensions(u_depthLinear, 0));
  let p = clamp(vec2<i32>(uv * vec2<f32>(sz)), vec2<i32>(0), max(sz - vec2<i32>(1), vec2<i32>(0)));
  return textureLoad(u_depthLinear, p, 0).r;
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let tx = max(u_pass.values[0].xy, vec2<f32>(1.0 / 4096.0));
  let ink = u_pass.values[1];
  let params = u_pass.values[2];

  let src = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let lum = acLuma(src.rgb);
  let bands = max(params.x, 2.0);
  let stepped = (floor(lum * bands) + 0.5) / bands;
  let crispSpec = smoothstep(params.z, params.z + 0.04, lum) * 0.18;
  let cel = src.rgb * (stepped / max(lum, 0.02)) + vec3<f32>(crispSpec);

  let zc = acReadDepth(uv);
  var depthEdge = 0.0;
  if (zc > 1e-4 && zc < 1e20) {
    let zL = acReadDepth(uv - vec2<f32>(tx.x, 0.0));
    let zR = acReadDepth(uv + vec2<f32>(tx.x, 0.0));
    let zB = acReadDepth(uv - vec2<f32>(0.0, tx.y));
    let zT = acReadDepth(uv + vec2<f32>(0.0, tx.y));
    let maxDiff = max(max(abs(zR - zc), abs(zL - zc)), max(abs(zT - zc), abs(zB - zc))) / max(zc, 0.1);
    depthEdge = smoothstep(params.y, params.y * 2.2, maxDiff);
  }
  let gX = acLuma(textureSampleLevel(u_color, u_sampler, uv + vec2<f32>(tx.x, 0.0), 0.0).rgb) -
           acLuma(textureSampleLevel(u_color, u_sampler, uv - vec2<f32>(tx.x, 0.0), 0.0).rgb);
  let gY = acLuma(textureSampleLevel(u_color, u_sampler, uv + vec2<f32>(0.0, tx.y), 0.0).rgb) -
           acLuma(textureSampleLevel(u_color, u_sampler, uv - vec2<f32>(0.0, tx.y), 0.0).rgb);
  let lumaEdge = smoothstep(params.y * 1.4, params.y * 2.8, length(vec2<f32>(gX, gY)) * 2.0);

  let outline = clamp(max(depthEdge, lumaEdge * 0.7) * ink.w, 0.0, 1.0);
  return vec4<f32>(mix(cel, ink.rgb, outline), src.a);
}
`;

// Companion Z-offset inverted-hull outline material shader (back-face extrusion + view Z-bias)
const ANIME_HULL_VERTEX_GLSL = /* glsl */ `
void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vec3 worldNormal = normalize(normalMatrix * normal);
  vec4 viewPos = viewMatrix * worldPos;
  vec3 viewNormal = normalize(mat3(viewMatrix) * worldNormal);
  // Distance-scaled outline width + Z-offset bias away from camera to prevent interior face z-fighting
  float distScale = clamp(-viewPos.z * 0.18, 0.4, 2.5);
  viewPos.xyz += viewNormal * (u_hullWidth * distScale);
  viewPos.z -= u_hullZOffset;
  gl_Position = projectionMatrix * viewPos;
}
`;

const ANIME_HULL_FRAGMENT_GLSL = /* glsl */ `
out vec4 outColor;
void main() {
  outColor = vec4(u_hullColor, 1.0);
}
`;

const ANIME_HULL_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
struct HullOut {
  @builtin(position) position: vec4<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> HullOut {
  let _keepUv = a_uv.x * 0.0;
  let worldPos = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  let worldNormal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  var viewPos = aura.u_viewMatrix * worldPos;
  let viewNormal = normalize((aura.u_viewMatrix * vec4<f32>(worldNormal, 0.0)).xyz);
  let distScale = clamp(-viewPos.z * 0.18, 0.4, 2.5);
  let extruded = vec4<f32>(viewPos.xyz + viewNormal * (aura.u_hullWidth * distScale) - vec3<f32>(0.0, 0.0, aura.u_hullZOffset) + vec3<f32>(_keepUv), viewPos.w);
  var out: HullOut;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * extruded);
  return out;
}
`;

const ANIME_HULL_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
@fragment fn fs_main() -> @location(0) vec4<f32> {
  return vec4<f32>(aura.u_hullColor, 1.0);
}
`;

export const ANIME_INVERTED_HULL_SHADERS: NprCompanionMaterialShader = Object.freeze({
  id: "anime-inverted-hull",
  glsl: Object.freeze({ vertex: ANIME_HULL_VERTEX_GLSL, fragment: ANIME_HULL_FRAGMENT_GLSL }),
  standaloneGlsl: Object.freeze({
    vertex: `#version 300 es
precision highp float;
in vec3 position;
in vec3 normal;
in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform float u_hullWidth;
uniform float u_hullZOffset;
${ANIME_HULL_VERTEX_GLSL}`,
    fragment: `#version 300 es
precision highp float;
uniform vec3 u_hullColor;
${ANIME_HULL_FRAGMENT_GLSL}`
  }),
  wgsl: Object.freeze({ vertex: ANIME_HULL_VERTEX_WGSL, fragment: ANIME_HULL_FRAGMENT_WGSL }),
  uniforms: Object.freeze({
    u_hullColor: Object.freeze({ type: "vec3" as const, value: [0.07, 0.05, 0.09] as const }),
    u_hullWidth: Object.freeze({ type: "f32" as const, value: 0.018 }),
    u_hullZOffset: Object.freeze({ type: "f32" as const, value: 0.035 })
  }),
  side: "back"
});

/* ========================================================================= */
/* 6. OIL IMPASTO STROKES — World-Pinned 3D Curvature & Light Splat Strokes  */
/* ========================================================================= */

const OIL_IMPASTO_GLSL_BODY = /* glsl */ `
uniform vec4 u_oiParams;      // x: strokeWorldSize, y: impastoRelief, z: curvatureAlignment, w: bristleContrast
uniform vec4 u_oiLight;       // xyz: lightDirection (normalized), w: specularGlint
uniform vec4 u_oiCamera;      // xyz: cameraPos, w: maxWorldRange
uniform mat4 u_oiInvViewProj; // column-major inverse view-projection for zero-swimming world pinning

float oiLuma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

vec3 oiHash33(vec3 p) {
  vec3 q = fract(p * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yxz + 33.33);
  return fract((q.xxy + q.yxx) * q.zyx);
}

float oiReadDepth(vec2 uv) {
  ivec2 sz = textureSize(u_depthLinear, 0);
  ivec2 p = clamp(ivec2(uv * vec2(sz)), ivec2(0), max(sz - ivec2(1), ivec2(0)));
  return texelFetch(u_depthLinear, p, 0).r;
}

vec3 oiReconstructWorld(vec2 uv, float depth) {
  vec4 clip = u_oiInvViewProj * vec4(uv * 2.0 - 1.0, 0.0, 1.0);
  vec3 ray = normalize(clip.xyz / max(abs(clip.w), 1e-4) - u_oiCamera.xyz);
  return u_oiCamera.xyz + ray * min(depth, max(u_oiCamera.w, 10.0));
}

void main() {
  vec2 tx = max(u_texelSize, vec2(1.0 / 4096.0));
  vec4 src = texture(u_color, v_uv);
  float zc = oiReadDepth(v_uv);
  bool hasDepth = zc > 1e-4 && zc < 1e20;
  float worldCell = max(u_oiParams.x, 0.02);

  // World-pinned 3D position + surface normal + principal curvature from linear depth
  vec3 worldPos = hasDepth ? oiReconstructWorld(v_uv, zc) : vec3(v_uv * 12.0, 0.0);
  vec3 worldNormal = vec3(0.0, 1.0, 0.0);
  vec3 curvatureDir = vec3(1.0, 0.0, 0.0);
  if (hasDepth) {
    float zR = oiReadDepth(clamp(v_uv + vec2(tx.x, 0.0), vec2(0.0), vec2(1.0)));
    float zL = oiReadDepth(clamp(v_uv - vec2(tx.x, 0.0), vec2(0.0), vec2(1.0)));
    float zT = oiReadDepth(clamp(v_uv + vec2(0.0, tx.y), vec2(0.0), vec2(1.0)));
    float zB = oiReadDepth(clamp(v_uv - vec2(0.0, tx.y), vec2(0.0), vec2(1.0)));
    vec3 pR = oiReconstructWorld(v_uv + vec2(tx.x, 0.0), zR > 1e-4 ? zR : zc);
    vec3 pL = oiReconstructWorld(v_uv - vec2(tx.x, 0.0), zL > 1e-4 ? zL : zc);
    vec3 pT = oiReconstructWorld(v_uv + vec2(0.0, tx.y), zT > 1e-4 ? zT : zc);
    vec3 pB = oiReconstructWorld(v_uv - vec2(0.0, tx.y), zB > 1e-4 ? zB : zc);
    vec3 dPx = pR - pL;
    vec3 dPy = pT - pB;
    worldNormal = normalize(cross(dPx, dPy) + vec3(0.0, 1e-5, 0.0));
    // Project light gradient tangent (cross(N, L)) blended with local surface curvature vector
    vec3 lightDir = normalize(u_oiLight.xyz + vec3(1e-5));
    vec3 lightIso = cross(worldNormal, lightDir);
    float isoLen = length(lightIso);
    vec3 curvVec = (pR + pL - 2.0 * worldPos) - (pT + pB - 2.0 * worldPos);
    vec3 curvTan = curvVec - worldNormal * dot(curvVec, worldNormal);
    float curvLen = length(curvTan);
    vec3 baseFlow = isoLen > 1e-4 ? lightIso / isoLen : normalize(dPx + vec3(1e-5));
    curvatureDir = curvLen > 1e-4
      ? normalize(mix(baseFlow, curvTan / curvLen, clamp(u_oiParams.z, 0.0, 1.0)))
      : baseFlow;
  }

  // World-pinned 3D Voronoi brushstroke splat cell (anchored strictly in world space — zero swimming!)
  vec3 gridPos = worldPos / worldCell;
  vec3 baseCell = floor(gridPos);
  vec3 bestCell = baseCell;
  vec3 bestOffset = vec3(0.0);
  float bestDist = 1e9;
  vec3 strokeBitangent = normalize(cross(worldNormal, curvatureDir) + vec3(0.0, 0.0, 1e-5));

  for (int dz = -1; dz <= 1; dz++) {
    for (int dy = -1; dy <= 1; dy++) {
      for (int dx = -1; dx <= 1; dx++) {
        vec3 cell = baseCell + vec3(float(dx), float(dy), float(dz));
        vec3 jitter = oiHash33(cell) * 0.72 + 0.14;
        vec3 delta = (cell + jitter) - gridPos;
        // Elliptical anisotropic brushstroke metric stretched along curvature/light tangent
        float along = dot(delta, curvatureDir) * 0.42;
        float across = dot(delta, strokeBitangent) * 1.35;
        float normalSep = dot(delta, worldNormal) * 1.8;
        float d2 = along * along + across * across + normalSep * normalSep;
        if (d2 < bestDist) {
          bestDist = d2;
          bestCell = cell;
          bestOffset = delta;
        }
      }
    }
  }

  vec3 cellRand = oiHash33(bestCell);
  // Screen-space flow sample aligned with luminance gradient so paint colour stays cohesive within each splat
  float gx = oiLuma(texture(u_color, v_uv + vec2(tx.x, 0.0)).rgb) - oiLuma(texture(u_color, v_uv - vec2(tx.x, 0.0)).rgb);
  float gy = oiLuma(texture(u_color, v_uv + vec2(0.0, tx.y)).rgb) - oiLuma(texture(u_color, v_uv - vec2(0.0, tx.y)).rgb);
  float gLen = length(vec2(gx, gy));
  vec2 flow2D = gLen > 0.01 ? vec2(-gy, gx) / gLen : vec2(cos(cellRand.x * 3.14159), sin(cellRand.x * 3.14159));

  vec3 splatColor = src.rgb * 0.40;
  splatColor += texture(u_color, clamp(v_uv + flow2D * tx * 2.2, vec2(0.0), vec2(1.0))).rgb * 0.22;
  splatColor += texture(u_color, clamp(v_uv - flow2D * tx * 2.2, vec2(0.0), vec2(1.0))).rgb * 0.22;
  splatColor += texture(u_color, clamp(v_uv + flow2D * tx * 4.0, vec2(0.0), vec2(1.0))).rgb * 0.08;
  splatColor += texture(u_color, clamp(v_uv - flow2D * tx * 4.0, vec2(0.0), vec2(1.0))).rgb * 0.08;

  // World-pinned bristle furrow grooves & thick oil impasto ridge specular relief
  float acrossCoord = dot(bestOffset, strokeBitangent);
  float alongCoord = dot(bestOffset, curvatureDir);
  float bristle = sin(acrossCoord * 28.0 + cellRand.y * 6.2831853) * 0.5 + 0.5;
  float edgeRim = smoothstep(0.18, 0.65, sqrt(bestDist));
  float heightRidge = bristle * (1.0 - edgeRim * 0.45) + edgeRim * 0.55;

  // Pigment temperature micro-variation per world-pinned brushstroke
  vec3 tintShift = mix(vec3(0.95, 0.97, 1.03), vec3(1.05, 1.01, 0.95), cellRand.z);
  vec3 paint = splatColor * tintShift * (1.0 + (heightRidge - 0.5) * u_oiParams.w * 0.22);

  // Specular glint on thick impasto ridge facing key light
  vec3 V = normalize(u_oiCamera.xyz - worldPos + vec3(0.0, 0.0, 1e-4));
  vec3 H = normalize(normalize(u_oiLight.xyz + vec3(1e-5)) + V);
  vec3 bumpedN = normalize(worldNormal + strokeBitangent * ((bristle - 0.5) * u_oiParams.y * 0.65) + curvatureDir * (alongCoord * 0.15));
  float spec = pow(max(dot(bumpedN, H), 0.0), 22.0) * u_oiLight.w * u_oiParams.y;
  paint += vec3(spec) * (0.45 + 0.55 * oiLuma(splatColor));

  outColor = vec4(max(paint, vec3(0.0)), src.a);
}
`;

const OIL_IMPASTO_WGSL = /* wgsl */ `
struct OilImpastoUniforms {
  // [0]=texel/time, [1]=u_oiParams, [2]=u_oiLight, [3]=u_oiCamera, [4..7]=invViewProj cols
  values: array<vec4<f32>, 8>,
};
@group(0) @binding(0) var<uniform> u_pass: OilImpastoUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;

fn oiLuma(c: vec3<f32>) -> f32 { return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722)); }

fn oiHash33(p: vec3<f32>) -> vec3<f32> {
  var q = fract(p * vec3<f32>(0.1031, 0.1030, 0.0973));
  q = q + vec3<f32>(dot(q, q.yxz + vec3<f32>(33.33)));
  return fract((q.xxy + q.yxx) * q.zyx);
}

fn oiReadDepth(uv: vec2<f32>) -> f32 {
  let sz = vec2<i32>(textureDimensions(u_depthLinear, 0));
  let p = clamp(vec2<i32>(uv * vec2<f32>(sz)), vec2<i32>(0), max(sz - vec2<i32>(1), vec2<i32>(0)));
  return textureLoad(u_depthLinear, p, 0).r;
}

fn oiReconstructWorld(uv: vec2<f32>, depth: f32) -> vec3<f32> {
  let invVp = mat4x4<f32>(u_pass.values[4], u_pass.values[5], u_pass.values[6], u_pass.values[7]);
  let ndc = vec2<f32>(uv.x * 2.0 - 1.0, (1.0 - uv.y) * 2.0 - 1.0);
  let clip = invVp * vec4<f32>(ndc, 0.0, 1.0);
  let cam = u_pass.values[3].xyz;
  let ray = normalize(clip.xyz / max(abs(clip.w), 1e-4) - cam);
  return cam + ray * min(depth, max(u_pass.values[3].w, 10.0));
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let tx = max(u_pass.values[0].xy, vec2<f32>(1.0 / 4096.0));
  let params = u_pass.values[1];
  let lightCfg = u_pass.values[2];
  let camCfg = u_pass.values[3];

  let src = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let zc = oiReadDepth(uv);
  let hasDepth = zc > 1e-4 && zc < 1e20;
  let worldCell = max(params.x, 0.02);

  let worldPos = select(vec3<f32>(uv * 12.0, 0.0), oiReconstructWorld(uv, zc), hasDepth);
  var worldNormal = vec3<f32>(0.0, 1.0, 0.0);
  var curvatureDir = vec3<f32>(1.0, 0.0, 0.0);
  if (hasDepth) {
    let zR = oiReadDepth(clamp(uv + vec2<f32>(tx.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)));
    let zL = oiReadDepth(clamp(uv - vec2<f32>(tx.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)));
    let zT = oiReadDepth(clamp(uv + vec2<f32>(0.0, tx.y), vec2<f32>(0.0), vec2<f32>(1.0)));
    let zB = oiReadDepth(clamp(uv - vec2<f32>(0.0, tx.y), vec2<f32>(0.0), vec2<f32>(1.0)));
    let pR = oiReconstructWorld(uv + vec2<f32>(tx.x, 0.0), select(zc, zR, zR > 1e-4));
    let pL = oiReconstructWorld(uv - vec2<f32>(tx.x, 0.0), select(zc, zL, zL > 1e-4));
    let pT = oiReconstructWorld(uv + vec2<f32>(0.0, tx.y), select(zc, zT, zT > 1e-4));
    let pB = oiReconstructWorld(uv - vec2<f32>(0.0, tx.y), select(zc, zB, zB > 1e-4));
    let dPx = pR - pL;
    let dPy = pT - pB;
    worldNormal = normalize(cross(dPx, dPy) + vec3<f32>(0.0, 1e-5, 0.0));
    let lightDir = normalize(lightCfg.xyz + vec3<f32>(1e-5));
    let lightIso = cross(worldNormal, lightDir);
    let isoLen = length(lightIso);
    let curvVec = (pR + pL - 2.0 * worldPos) - (pT + pB - 2.0 * worldPos);
    let curvTan = curvVec - worldNormal * dot(curvVec, worldNormal);
    let curvLen = length(curvTan);
    let baseFlow = select(normalize(dPx + vec3<f32>(1e-5)), lightIso / max(isoLen, 1e-5), isoLen > 1e-4);
    curvatureDir = select(baseFlow, normalize(mix(baseFlow, curvTan / max(curvLen, 1e-5), clamp(params.z, 0.0, 1.0))), curvLen > 1e-4);
  }

  let gridPos = worldPos / worldCell;
  let baseCell = floor(gridPos);
  var bestCell = baseCell;
  var bestOffset = vec3<f32>(0.0);
  var bestDist = 1e9;
  let strokeBitangent = normalize(cross(worldNormal, curvatureDir) + vec3<f32>(0.0, 0.0, 1e-5));

  for (var dz: i32 = -1; dz <= 1; dz = dz + 1) {
    for (var dy: i32 = -1; dy <= 1; dy = dy + 1) {
      for (var dx: i32 = -1; dx <= 1; dx = dx + 1) {
        let cell = baseCell + vec3<f32>(f32(dx), f32(dy), f32(dz));
        let jitter = oiHash33(cell) * 0.72 + vec3<f32>(0.14);
        let delta = (cell + jitter) - gridPos;
        let along = dot(delta, curvatureDir) * 0.42;
        let across = dot(delta, strokeBitangent) * 1.35;
        let normalSep = dot(delta, worldNormal) * 1.8;
        let d2 = along * along + across * across + normalSep * normalSep;
        if (d2 < bestDist) {
          bestDist = d2;
          bestCell = cell;
          bestOffset = delta;
        }
      }
    }
  }

  let cellRand = oiHash33(bestCell);
  let gx = oiLuma(textureSampleLevel(u_color, u_sampler, uv + vec2<f32>(tx.x, 0.0), 0.0).rgb) -
           oiLuma(textureSampleLevel(u_color, u_sampler, uv - vec2<f32>(tx.x, 0.0), 0.0).rgb);
  let gy = oiLuma(textureSampleLevel(u_color, u_sampler, uv + vec2<f32>(0.0, tx.y), 0.0).rgb) -
           oiLuma(textureSampleLevel(u_color, u_sampler, uv - vec2<f32>(0.0, tx.y), 0.0).rgb);
  let gLen = length(vec2<f32>(gx, gy));
  let flow2D = select(vec2<f32>(cos(cellRand.x * 3.14159), sin(cellRand.x * 3.14159)), vec2<f32>(-gy, gx) / max(gLen, 1e-5), gLen > 0.01);

  var splatColor = src.rgb * 0.40;
  splatColor = splatColor + textureSampleLevel(u_color, u_sampler, clamp(uv + flow2D * tx * 2.2, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * 0.22;
  splatColor = splatColor + textureSampleLevel(u_color, u_sampler, clamp(uv - flow2D * tx * 2.2, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * 0.22;
  splatColor = splatColor + textureSampleLevel(u_color, u_sampler, clamp(uv + flow2D * tx * 4.0, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * 0.08;
  splatColor = splatColor + textureSampleLevel(u_color, u_sampler, clamp(uv - flow2D * tx * 4.0, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * 0.08;

  let acrossCoord = dot(bestOffset, strokeBitangent);
  let alongCoord = dot(bestOffset, curvatureDir);
  let bristle = sin(acrossCoord * 28.0 + cellRand.y * 6.2831853) * 0.5 + 0.5;
  let edgeRim = smoothstep(0.18, 0.65, sqrt(bestDist));
  let heightRidge = bristle * (1.0 - edgeRim * 0.45) + edgeRim * 0.55;

  let tintShift = mix(vec3<f32>(0.95, 0.97, 1.03), vec3<f32>(1.05, 1.01, 0.95), cellRand.z);
  var paint = splatColor * tintShift * (1.0 + (heightRidge - 0.5) * params.w * 0.22);

  let V = normalize(camCfg.xyz - worldPos + vec3<f32>(0.0, 0.0, 1e-4));
  let H = normalize(normalize(lightCfg.xyz + vec3<f32>(1e-5)) + V);
  let bumpedN = normalize(worldNormal + strokeBitangent * ((bristle - 0.5) * params.y * 0.65) + curvatureDir * (alongCoord * 0.15));
  let spec = pow(max(dot(bumpedN, H), 0.0), 22.0) * lightCfg.w * params.y;
  paint = paint + vec3<f32>(spec) * (0.45 + 0.55 * oiLuma(splatColor));

  return vec4<f32>(max(paint, vec3<f32>(0.0)), src.a);
}
`;

/**
 * Computes the deterministic world-pinned 3D brushstroke anchor cell for any 3D surface point.
 * Independent of camera position/rotation — guarantees zero screen-space swimming!
 */
export function evaluateWorldPinnedCellAnchor(
  worldPos: readonly [number, number, number],
  strokeWorldSize = 0.24
): readonly [number, number, number] {
  const s = assertNum(strokeWorldSize, 0.02, 16, "strokeWorldSize");
  return Object.freeze([
    Math.floor(worldPos[0] / s),
    Math.floor(worldPos[1] / s),
    Math.floor(worldPos[2] / s)
  ] as const);
}

/**
 * Generates oriented 3D world-pinned oil-impasto brushstroke splat instances along
 * mesh surface curvature & light isophote gradients (zero screen-space swimming).
 */
export function generateOilImpastoSplatField(
  positions: ArrayLike<number>,
  normals: ArrayLike<number>,
  colors?: ArrayLike<number>,
  options: OilImpastoSplatFieldOptions = {}
): OilImpastoSplatField {
  if (!positions || positions.length < 3 || positions.length % 3 !== 0) {
    throw new RangeError("generateOilImpastoSplatField: positions must be a non-empty multiple of 3 floats.");
  }
  if (!normals || normals.length !== positions.length) {
    throw new RangeError("generateOilImpastoSplatField: normals must match positions length.");
  }
  const strokeLength = assertNum(options.strokeLength ?? 0.24, 0.02, 4.0, "strokeLength");
  const aspectRatio = assertNum(options.aspectRatio ?? 2.8, 1.2, 6.0, "aspectRatio");
  const rawL = options.lightDirection ?? [0.55, 0.78, 0.3];
  const lLen = Math.hypot(rawL[0], rawL[1], rawL[2]) || 1;
  const lx = rawL[0] / lLen;
  const ly = rawL[1] / lLen;
  const lz = rawL[2] / lLen;
  const seed = (options.seed ?? 0x1a2b3c4d) >>> 0;

  const count = positions.length / 3;
  const centers = new Float32Array(count * 3);
  const tangents = new Float32Array(count * 3);
  const bitangents = new Float32Array(count * 3);
  const outNormals = new Float32Array(count * 3);
  const outColors = new Float32Array(count * 3);
  const sizes = new Float32Array(count * 2);

  for (let i = 0; i < count; i++) {
    const o = i * 3;
    const px = positions[o]!;
    const py = positions[o + 1]!;
    const pz = positions[o + 2]!;
    let nx = normals[o]!;
    let ny = normals[o + 1]!;
    let nz = normals[o + 2]!;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    nx /= nLen;
    ny /= nLen;
    nz /= nLen;

    // Orient brush tangent along iso-luminance contour cross(N, L) blended with neighbour normal curvature
    let tx = ny * lz - nz * ly;
    let ty = nz * lx - nx * lz;
    let tz = nx * ly - ny * lx;
    let tLen = Math.hypot(tx, ty, tz);
    if (tLen < 1e-4) {
      // Fallback tangent orthogonal to normal when N || L
      const ax = Math.abs(ny) > 0.9 ? 1 : 0;
      const ay = Math.abs(ny) > 0.9 ? 0 : 1;
      tx = ny * 0 - nz * ay;
      ty = nz * ax - nx * 0;
      tz = nx * ay - ny * ax;
      tLen = Math.hypot(tx, ty, tz) || 1;
    }
    tx /= tLen;
    ty /= tLen;
    tz /= tLen;

    const bx = ny * tz - nz * ty;
    const by = nz * tx - nx * tz;
    const bz = nx * ty - ny * tx;

    // Deterministic world-pinned hash for stroke size variation
    const hx = Math.floor(px / strokeLength);
    const hy = Math.floor(py / strokeLength);
    const hz = Math.floor(pz / strokeLength);
    let h = (Math.imul(hx, 374761393) ^ Math.imul(hy, 668265263) ^ Math.imul(hz, 2147483647) ^ seed) >>> 0;
    h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
    const jitter = ((h >>> 8) & 0xffff) / 65536;
    const len = strokeLength * (0.78 + jitter * 0.44);

    centers[o] = px;
    centers[o + 1] = py;
    centers[o + 2] = pz;
    tangents[o] = tx;
    tangents[o + 1] = ty;
    tangents[o + 2] = tz;
    bitangents[o] = bx;
    bitangents[o + 1] = by;
    bitangents[o + 2] = bz;
    outNormals[o] = nx;
    outNormals[o + 1] = ny;
    outNormals[o + 2] = nz;
    outColors[o] = colors ? (colors[o] ?? 0.72) : 0.72;
    outColors[o + 1] = colors ? (colors[o + 1] ?? 0.68) : 0.68;
    outColors[o + 2] = colors ? (colors[o + 2] ?? 0.62) : 0.62;
    sizes[i * 2] = len;
    sizes[i * 2 + 1] = len / aspectRatio;
  }

  return { count, centers, tangents, bitangents, normals: outNormals, colors: outColors, sizes };
}

/* ========================================================================= */
/* 7. PS1 RETRO — Vertex-Snap + Affine UV Companion + RGB555 Bayer Post      */
/* ========================================================================= */

const PS1_RETRO_GLSL_BODY = /* glsl */ `
uniform vec4 u_ps1Params; // x: gridW, y: gridH, z: colorLevels (32 = RGB555), w: ditherStrength

float ps1Bayer(vec2 p) {
  int x = int(mod(floor(p.x), 4.0));
  int y = int(mod(floor(p.y), 4.0));
  int idx = (((x & 1) ^ (y & 1)) << 3) | ((y & 1) << 2) | ((((x >> 1) & 1) ^ ((y >> 1) & 1)) << 1) | ((y >> 1) & 1);
  return float(idx) / 16.0 - 0.5;
}

void main() {
  vec2 grid = max(u_ps1Params.xy, vec2(64.0, 48.0));
  vec2 pixelCoord = floor(v_uv * grid);
  vec2 snappedUv = (pixelCoord + 0.5) / grid;
  vec4 src = texture(u_color, snappedUv);
  float levels = max(u_ps1Params.z - 1.0, 1.0);
  float dither = ps1Bayer(pixelCoord) * (u_ps1Params.w / levels);
  vec3 quant = floor(clamp(src.rgb + dither, vec3(0.0), vec3(1.0)) * levels + 0.5) / levels;
  outColor = vec4(quant, src.a);
}
`;

const PS1_RETRO_WGSL = /* wgsl */ `
struct Ps1RetroUniforms {
  values: array<vec4<f32>, 2>, // [0]=texel/time, [1]=u_ps1Params
};
@group(0) @binding(0) var<uniform> u_pass: Ps1RetroUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;

fn ps1Bayer(p: vec2<f32>) -> f32 {
  let x = u32(i32(floor(p.x)) & 3);
  let y = u32(i32(floor(p.y)) & 3);
  let idx = (((x & 1u) ^ (y & 1u)) << 3u) | ((y & 1u) << 2u) | ((((x >> 1u) & 1u) ^ ((y >> 1u) & 1u)) << 1u) | ((y >> 1u) & 1u);
  return f32(idx) / 16.0 - 0.5;
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let params = u_pass.values[1];
  let grid = max(params.xy, vec2<f32>(64.0, 48.0));
  let pixelCoord = floor(uv * grid);
  let snappedUv = (pixelCoord + vec2<f32>(0.5)) / grid;
  let src = textureSampleLevel(u_color, u_sampler, snappedUv, 0.0);
  let levels = max(params.z - 1.0, 1.0);
  let dither = ps1Bayer(pixelCoord) * (params.w / levels);
  let quant = floor(clamp(src.rgb + vec3<f32>(dither), vec3<f32>(0.0), vec3<f32>(1.0)) * levels + vec3<f32>(0.5)) / levels;
  return vec4<f32>(quant, src.a);
}
`;

// Companion PS1 vertex-snap + affine UV warping material shader
const PS1_VERTEX_SNAP_GLSL_VERT = /* glsl */ `
out vec3 vAffineUvW;
out vec3 vWorldNormal;

void main() {
  vec4 clip = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
  // Snap clip-space XY to PlayStation 1 low-res integer vertex grid
  vec2 snapGrid = max(u_ps1SnapRes, vec2(64.0, 48.0)) * 0.5;
  vec2 ndc = clip.xy / max(abs(clip.w), 1e-4);
  vec2 snappedNdc = floor(ndc * snapGrid + 0.5) / snapGrid;
  clip.xy = snappedNdc * clip.w;
  // Pre-multiply UV by clip.w so perspective-correct hardware interpolation produces authentic PS1 affine warping
  vAffineUvW = vec3(uv * clip.w, clip.w);
  vWorldNormal = normalize(normalMatrix * normal);
  gl_Position = clip;
}
`;

const PS1_VERTEX_SNAP_GLSL_FRAG = /* glsl */ `
in vec3 vAffineUvW;
in vec3 vWorldNormal;
out vec4 outColor;

void main() {
  vec2 affineUv = vAffineUvW.xy / max(abs(vAffineUvW.z), 1e-4);
  float checker = mod(floor(affineUv.x * 8.0) + floor(affineUv.y * 8.0), 2.0);
  float ndotl = 0.35 + 0.65 * max(dot(normalize(vWorldNormal), normalize(vec3(0.4, 0.85, 0.35))), 0.0);
  vec3 col = mix(u_ps1BaseColor * 0.82, u_ps1BaseColor * 1.12, checker) * ndotl;
  vec3 rgb555 = floor(clamp(col, vec3(0.0), vec3(1.0)) * 31.0 + 0.5) / 31.0;
  outColor = vec4(rgb555, 1.0);
}
`;

const PS1_VERTEX_SNAP_WGSL_VERT = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
struct Ps1Varying {
  @builtin(position) position: vec4<f32>,
  @location(0) @interpolate(linear) vAffineUv: vec2<f32>,
  @location(1) vWorldNormal: vec3<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> Ps1Varying {
  var clip = aura.u_projectionMatrix * aura.u_viewMatrix * aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  let snapGrid = max(aura.u_ps1SnapRes, vec2<f32>(64.0, 48.0)) * 0.5;
  let ndc = clip.xy / max(abs(clip.w), 1e-4);
  let snappedNdc = floor(ndc * snapGrid + vec2<f32>(0.5)) / snapGrid;
  clip = vec4<f32>(snappedNdc * clip.w, clip.z, clip.w);
  var out: Ps1Varying;
  out.vAffineUv = a_uv;
  out.vWorldNormal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.position = a3dRasterPosition(clip);
  return out;
}
`;

const PS1_VERTEX_SNAP_WGSL_FRAG = /* wgsl */ `/* @aura3d-bindings */
@fragment fn fs_main(
  @location(0) @interpolate(linear) vAffineUv: vec2<f32>,
  @location(1) vWorldNormal: vec3<f32>
) -> @location(0) vec4<f32> {
  let cSum = floor(vAffineUv.x * 8.0) + floor(vAffineUv.y * 8.0);
  let checker = cSum - 2.0 * floor(cSum * 0.5);
  let ndotl = 0.35 + 0.65 * max(dot(normalize(vWorldNormal), normalize(vec3<f32>(0.4, 0.85, 0.35))), 0.0);
  let col = mix(aura.u_ps1BaseColor * 0.82, aura.u_ps1BaseColor * 1.12, checker) * ndotl;
  let rgb555 = floor(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)) * 31.0 + vec3<f32>(0.5)) / 31.0;
  return vec4<f32>(rgb555, 1.0);
}
`;

export const PS1_VERTEX_SNAP_SHADERS: NprCompanionMaterialShader = Object.freeze({
  id: "ps1-vertex-snap",
  glsl: Object.freeze({ vertex: PS1_VERTEX_SNAP_GLSL_VERT, fragment: PS1_VERTEX_SNAP_GLSL_FRAG }),
  standaloneGlsl: Object.freeze({
    vertex: `#version 300 es
precision highp float;
in vec3 position;
in vec3 normal;
in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec2 u_ps1SnapRes;
${PS1_VERTEX_SNAP_GLSL_VERT}`,
    fragment: `#version 300 es
precision highp float;
uniform vec3 u_ps1BaseColor;
${PS1_VERTEX_SNAP_GLSL_FRAG}`
  }),
  wgsl: Object.freeze({ vertex: PS1_VERTEX_SNAP_WGSL_VERT, fragment: PS1_VERTEX_SNAP_WGSL_FRAG }),
  uniforms: Object.freeze({
    u_ps1SnapRes: Object.freeze({ type: "vec2" as const, value: [320, 240] as const }),
    u_ps1BaseColor: Object.freeze({ type: "vec3" as const, value: [0.68, 0.72, 0.78] as const })
  }),
  side: "front"
});

/* ========================================================================= */
/* 8. PIXEL ART 3D — Far-Side Crease Outlines + Virtual Grid + Palette       */
/* ========================================================================= */

const PIXEL_ART_3D_GLSL_BODY = /* glsl */ `
uniform vec4 u_paGrid;    // x: virtualW, y: virtualH, z: paletteLevels, w: farSideOutlines (>0.5)
uniform vec4 u_paOutline; // xyz: outlineColor, w: creaseThreshold

float paLuma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

float paReadDepth(vec2 uv) {
  ivec2 sz = textureSize(u_depthLinear, 0);
  ivec2 p = clamp(ivec2(uv * vec2(sz)), ivec2(0), max(sz - ivec2(1), ivec2(0)));
  return texelFetch(u_depthLinear, p, 0).r;
}

void main() {
  vec2 grid = max(u_paGrid.xy, vec2(80.0, 60.0));
  vec2 px = floor(v_uv * grid);
  vec2 cellUv = (px + 0.5) / grid;
  vec2 stepUv = vec2(1.0) / grid;

  vec4 src = texture(u_color, cellUv);
  float levels = max(u_paGrid.z - 1.0, 1.0);
  vec3 quant = floor(clamp(src.rgb, vec3(0.0), vec3(1.0)) * levels + 0.5) / levels;

  float outlineMask = 0.0;
  if (u_paGrid.w > 0.5) {
    float zc = paReadDepth(cellUv);
    if (zc > 1e-4 && zc < 1e20) {
      float zL = paReadDepth(clamp(cellUv - vec2(stepUv.x, 0.0), vec2(0.0), vec2(1.0)));
      float zR = paReadDepth(clamp(cellUv + vec2(stepUv.x, 0.0), vec2(0.0), vec2(1.0)));
      float zB = paReadDepth(clamp(cellUv - vec2(0.0, stepUv.y), vec2(0.0), vec2(1.0)));
      float zT = paReadDepth(clamp(cellUv + vec2(0.0, stepUv.y), vec2(0.0), vec2(1.0)));
      // Far-side silhouette outline: trigger ONLY where current pixel is FARTHER than a neighbour
      // (so foreground sprites keep clean silhouettes without eroding thin details!)
      float farDiff = max(
        max(max(zc - zL, 0.0), max(zc - zR, 0.0)),
        max(max(zc - zB, 0.0), max(zc - zT, 0.0))
      ) / max(zc, 0.1);
      outlineMask = smoothstep(u_paOutline.w, u_paOutline.w * 2.0, farDiff);
    } else {
      // Crease highlight fallback when linear depth is absent
      float lc = paLuma(src.rgb);
      float lR = paLuma(texture(u_color, clamp(cellUv + vec2(stepUv.x, 0.0), vec2(0.0), vec2(1.0))).rgb);
      float lT = paLuma(texture(u_color, clamp(cellUv + vec2(0.0, stepUv.y), vec2(0.0), vec2(1.0))).rgb);
      outlineMask = smoothstep(u_paOutline.w * 1.6, u_paOutline.w * 3.0, max(max(lR - lc, 0.0), max(lT - lc, 0.0)));
    }
  }

  outColor = vec4(mix(quant, u_paOutline.rgb, outlineMask), src.a);
}
`;

const PIXEL_ART_3D_WGSL = /* wgsl */ `
struct PixelArt3DUniforms {
  values: array<vec4<f32>, 3>, // [0]=texel/time, [1]=u_paGrid, [2]=u_paOutline
};
@group(0) @binding(0) var<uniform> u_pass: PixelArt3DUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;

fn paLuma(c: vec3<f32>) -> f32 { return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722)); }

fn paReadDepth(uv: vec2<f32>) -> f32 {
  let sz = vec2<i32>(textureDimensions(u_depthLinear, 0));
  let p = clamp(vec2<i32>(uv * vec2<f32>(sz)), vec2<i32>(0), max(sz - vec2<i32>(1), vec2<i32>(0)));
  return textureLoad(u_depthLinear, p, 0).r;
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let gridCfg = u_pass.values[1];
  let outCfg = u_pass.values[2];
  let grid = max(gridCfg.xy, vec2<f32>(80.0, 60.0));
  let px = floor(uv * grid);
  let cellUv = (px + vec2<f32>(0.5)) / grid;
  let stepUv = vec2<f32>(1.0) / grid;

  let src = textureSampleLevel(u_color, u_sampler, cellUv, 0.0);
  let levels = max(gridCfg.z - 1.0, 1.0);
  let quant = floor(clamp(src.rgb, vec3<f32>(0.0), vec3<f32>(1.0)) * levels + vec3<f32>(0.5)) / levels;

  var outlineMask = 0.0;
  if (gridCfg.w > 0.5) {
    let zc = paReadDepth(cellUv);
    if (zc > 1e-4 && zc < 1e20) {
      let zL = paReadDepth(clamp(cellUv - vec2<f32>(stepUv.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)));
      let zR = paReadDepth(clamp(cellUv + vec2<f32>(stepUv.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)));
      let zB = paReadDepth(clamp(cellUv - vec2<f32>(0.0, stepUv.y), vec2<f32>(0.0), vec2<f32>(1.0)));
      let zT = paReadDepth(clamp(cellUv + vec2<f32>(0.0, stepUv.y), vec2<f32>(0.0), vec2<f32>(1.0)));
      let farDiff = max(
        max(max(zc - zL, 0.0), max(zc - zR, 0.0)),
        max(max(zc - zB, 0.0), max(zc - zT, 0.0))
      ) / max(zc, 0.1);
      outlineMask = smoothstep(outCfg.w, outCfg.w * 2.0, farDiff);
    } else {
      let lc = paLuma(src.rgb);
      let lR = paLuma(textureSampleLevel(u_color, u_sampler, clamp(cellUv + vec2<f32>(stepUv.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb);
      let lT = paLuma(textureSampleLevel(u_color, u_sampler, clamp(cellUv + vec2<f32>(0.0, stepUv.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb);
      outlineMask = smoothstep(outCfg.w * 1.6, outCfg.w * 3.0, max(max(lR - lc, 0.0), max(lT - lc, 0.0)));
    }
  }

  return vec4<f32>(mix(quant, outCfg.rgb, outlineMask), src.a);
}
`;

/* ========================================================================= */
/* 9. CRT MONITOR — Curvature, Scanlines, Grille/Slot/Shadow Mask & VHS      */
/* ========================================================================= */

const CRT_MONITOR_GLSL_BODY = /* glsl */ `
uniform vec4 u_crtParams0; // x: curvature, y: scanlines, z: maskType (0=grille, 1=slot, 2=shadow), w: vhsChroma
uniform vec4 u_crtParams1; // x: bloom, y: vignette, zw: reserved

vec2 crtWarpUv(vec2 uv, float curvature) {
  vec2 c = uv * 2.0 - 1.0;
  vec2 offset = c.yx / max(4.2 - curvature * 4.5, 1.4);
  c = c + c * offset * offset * curvature * 3.2;
  return c * 0.5 + 0.5;
}

vec3 crtPhosphorMask(vec2 px, float maskType) {
  int mx = int(mod(floor(px.x), 3.0));
  int my = int(mod(floor(px.y), 2.0));
  if (maskType < 0.5) {
    // Aperture grille (Trinitron vertical RGB stripes)
    return mx == 0 ? vec3(1.14, 0.88, 0.88) : (mx == 1 ? vec3(0.88, 1.14, 0.88) : vec3(0.88, 0.88, 1.14));
  } else if (maskType < 1.5) {
    // Slot mask (staggered brick RGB triads)
    int shiftX = int(mod(floor(px.x) + float(my) * 1.5, 3.0));
    float slotBar = mod(floor(px.y), 4.0) < 0.5 ? 0.82 : 1.05;
    vec3 triad = shiftX == 0 ? vec3(1.12, 0.90, 0.90) : (shiftX == 1 ? vec3(0.90, 1.12, 0.90) : vec3(0.90, 0.90, 1.12));
    return triad * slotBar;
  } else {
    // Delta shadow mask (hexagonal dot triad)
    int shiftX = int(mod(floor(px.x + float(my) * 1.5), 3.0));
    float dotDim = mod(floor(px.x + px.y), 2.0) < 0.5 ? 1.06 : 0.88;
    vec3 triad = shiftX == 0 ? vec3(1.12, 0.89, 0.89) : (shiftX == 1 ? vec3(0.89, 1.12, 0.89) : vec3(0.89, 0.89, 1.12));
    return triad * dotDim;
  }
}

void main() {
  vec2 tx = max(u_texelSize, vec2(1.0 / 4096.0));
  vec2 warped = crtWarpUv(v_uv, u_crtParams0.x);
  if (warped.x < 0.0 || warped.x > 1.0 || warped.y < 0.0 || warped.y > 1.0) {
    outColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  // VHS horizontal chroma sub-carrier smear & RGB convergence offset
  float chromaOff = u_crtParams0.w * tx.x * 4.5;
  float r = texture(u_color, clamp(warped + vec2(chromaOff, 0.0), vec2(0.0), vec2(1.0))).r;
  float g = texture(u_color, warped).g;
  float b = texture(u_color, clamp(warped - vec2(chromaOff, 0.0), vec2(0.0), vec2(1.0))).b;
  vec3 col = vec3(r, g, b);

  // Subtle horizontal phosphor bloom
  vec3 blur = (
    texture(u_color, clamp(warped + vec2(tx.x * 2.0, 0.0), vec2(0.0), vec2(1.0))).rgb +
    texture(u_color, clamp(warped - vec2(tx.x * 2.0, 0.0), vec2(0.0), vec2(1.0))).rgb
  ) * 0.5;
  col += blur * u_crtParams1.x * 0.35;

  // Electron-beam Gaussian scanline modulation (brighter lines swell slightly)
  vec2 px = warped / tx;
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float scanWave = 0.5 + 0.5 * sin(px.y * 3.14159265);
  float beam = mix(1.0, 0.45 + 0.55 * pow(scanWave, mix(1.4, 0.65, clamp(luma, 0.0, 1.0))), u_crtParams0.y);
  col *= beam;

  // Phosphor triad mask
  col *= crtPhosphorMask(px, u_crtParams0.z);

  // CRT curved glass bezel vignette
  vec2 edge = warped * (1.0 - warped);
  float vig = pow(clamp(edge.x * edge.y * 16.0, 0.0, 1.0), 0.28);
  col *= mix(1.0, vig, u_crtParams1.y);

  outColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;

const CRT_MONITOR_WGSL = /* wgsl */ `
struct CrtMonitorUniforms {
  values: array<vec4<f32>, 3>, // [0]=texel/time, [1]=u_crtParams0, [2]=u_crtParams1
};
@group(0) @binding(0) var<uniform> u_pass: CrtMonitorUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;

fn crtWarpUv(uv: vec2<f32>, curvature: f32) -> vec2<f32> {
  var c = uv * 2.0 - vec2<f32>(1.0);
  let offset = vec2<f32>(c.y, c.x) / max(4.2 - curvature * 4.5, 1.4);
  c = c + c * offset * offset * curvature * 3.2;
  return c * 0.5 + vec2<f32>(0.5);
}

fn crtMod3(v: f32) -> i32 {
  let m = v - 3.0 * floor(v / 3.0);
  return i32(floor(m));
}

fn crtPhosphorMask(px: vec2<f32>, maskType: f32) -> vec3<f32> {
  let mx = crtMod3(floor(px.x));
  let my = i32(floor(px.y - 2.0 * floor(px.y * 0.5)));
  if (maskType < 0.5) {
    if (mx == 0) { return vec3<f32>(1.14, 0.88, 0.88); }
    if (mx == 1) { return vec3<f32>(0.88, 1.14, 0.88); }
    return vec3<f32>(0.88, 0.88, 1.14);
  } else if (maskType < 1.5) {
    let shiftX = crtMod3(floor(px.x) + f32(my) * 1.5);
    let y4 = floor(px.y) - 4.0 * floor(floor(px.y) * 0.25);
    let slotBar = select(1.05, 0.82, y4 < 0.5);
    var triad = vec3<f32>(0.90, 0.90, 1.12);
    if (shiftX == 0) { triad = vec3<f32>(1.12, 0.90, 0.90); }
    else if (shiftX == 1) { triad = vec3<f32>(0.90, 1.12, 0.90); }
    return triad * slotBar;
  } else {
    let shiftX = crtMod3(floor(px.x + f32(my) * 1.5));
    let sum2 = floor(px.x + px.y) - 2.0 * floor(floor(px.x + px.y) * 0.5);
    let dotDim = select(0.88, 1.06, sum2 < 0.5);
    var triad = vec3<f32>(0.89, 0.89, 1.12);
    if (shiftX == 0) { triad = vec3<f32>(1.12, 0.89, 0.89); }
    else if (shiftX == 1) { triad = vec3<f32>(0.89, 1.12, 0.89); }
    return triad * dotDim;
  }
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let tx = max(u_pass.values[0].xy, vec2<f32>(1.0 / 4096.0));
  let p0 = u_pass.values[1];
  let p1 = u_pass.values[2];

  let warped = crtWarpUv(uv, p0.x);
  if (warped.x < 0.0 || warped.x > 1.0 || warped.y < 0.0 || warped.y > 1.0) {
    return vec4<f32>(0.0, 0.0, 0.0, 1.0);
  }

  let chromaOff = p0.w * tx.x * 4.5;
  let r = textureSampleLevel(u_color, u_sampler, clamp(warped + vec2<f32>(chromaOff, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).r;
  let g = textureSampleLevel(u_color, u_sampler, warped, 0.0).g;
  let b = textureSampleLevel(u_color, u_sampler, clamp(warped - vec2<f32>(chromaOff, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).b;
  var col = vec3<f32>(r, g, b);

  let blur = (
    textureSampleLevel(u_color, u_sampler, clamp(warped + vec2<f32>(tx.x * 2.0, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb +
    textureSampleLevel(u_color, u_sampler, clamp(warped - vec2<f32>(tx.x * 2.0, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb
  ) * 0.5;
  col = col + blur * p1.x * 0.35;

  let px = warped / tx;
  let luma = dot(col, vec3<f32>(0.2126, 0.7152, 0.0722));
  let scanWave = 0.5 + 0.5 * sin(px.y * 3.14159265);
  let beam = mix(1.0, 0.45 + 0.55 * pow(max(scanWave, 1e-6), mix(1.4, 0.65, clamp(luma, 0.0, 1.0))), p0.y);
  col = col * beam;
  col = col * crtPhosphorMask(px, p0.z);

  let edge = warped * (vec2<f32>(1.0) - warped);
  let vig = pow(max(clamp(edge.x * edge.y * 16.0, 0.0, 1.0), 1e-6), 0.28);
  col = col * mix(1.0, vig, p1.y);

  return vec4<f32>(max(col, vec3<f32>(0.0)), 1.0);
}
`;

/* ========================================================================= */
/* Uniform Builders, Pass Factories & Preset Registry                        */
/* ========================================================================= */

export function buildNprLookUniforms(
  id: NprLookPresetId,
  overrides: NprLookOverrides = {}
): Readonly<Record<string, number | readonly number[]>> {
  switch (id) {
    case "moebius-ink":
      return Object.freeze({
        u_mbInk: Object.freeze([
          ...resolveRgb(overrides.inkColor, [0.09, 0.07, 0.06], "inkColor"),
          assertNum(overrides.inkStrength ?? 0.85, 0, 1, "inkStrength")
        ]),
        u_mbParams: Object.freeze([
          assertNum(overrides.inkThreshold ?? 0.14, 0.01, 1, "inkThreshold"),
          assertNum(overrides.wobbleAmplitude ?? 0.85, 0, 4, "wobbleAmplitude"),
          assertNum(overrides.hatchDensity ?? 6.5, 1, 24, "hatchDensity"),
          assertNum(overrides.celBands ?? 6, 2, 16, "celBands")
        ])
      });
    case "engraving-hatch":
      return Object.freeze({
        u_ehInk: Object.freeze([
          ...resolveRgb(overrides.inkColor, [0.11, 0.09, 0.08], "inkColor"),
          assertNum(overrides.inkStrength ?? 0.76, 0, 1, "inkStrength")
        ]),
        u_ehParams: Object.freeze([
          assertNum(overrides.hatchDensity ?? 8.0, 1, 32, "hatchDensity"),
          assertNum(overrides.paperGrain ?? 0.48, 0, 1, "paperGrain"),
          assertNum(overrides.inkThreshold ?? 0.16, 0.01, 1, "inkThreshold"),
          0
        ])
      });
    case "comic-halftone":
      return Object.freeze({
        u_chInk: Object.freeze([
          ...resolveRgb(overrides.inkColor, [0.06, 0.05, 0.07], "inkColor"),
          assertNum(overrides.inkStrength ?? 0.88, 0, 1, "inkStrength")
        ]),
        u_chParams: Object.freeze([
          assertNum(overrides.dotFrequency ?? 18.0, 2, 80, "dotFrequency"),
          assertNum(overrides.inkThreshold ?? 0.15, 0.01, 1, "inkThreshold"),
          0.86,
          0
        ])
      });
    case "sumi-e-wash":
      return Object.freeze({
        u_seInk: Object.freeze([
          ...resolveRgb(overrides.inkColor, [0.08, 0.08, 0.10], "inkColor"),
          assertNum(overrides.inkStrength ?? 0.92, 0, 1, "inkStrength")
        ]),
        u_seParams: Object.freeze([
          assertNum(overrides.paperGrain ?? 0.68, 0, 1, "paperGrain"),
          2.4,
          assertNum(overrides.inkThreshold ?? 0.12, 0.01, 1, "inkThreshold"),
          0.55
        ])
      });
    case "anime-cel":
      return Object.freeze({
        u_acInk: Object.freeze([
          ...resolveRgb(overrides.inkColor, [0.07, 0.05, 0.09], "inkColor"),
          assertNum(overrides.inkStrength ?? 0.90, 0, 1, "inkStrength")
        ]),
        u_acParams: Object.freeze([
          assertNum(overrides.celBands ?? 4, 2, 12, "celBands"),
          assertNum(overrides.inkThreshold ?? 0.11, 0.01, 1, "inkThreshold"),
          0.84,
          0.35
        ])
      });
    case "oil-impasto-strokes": {
      const ld = overrides.lightDirection ?? [0.55, 0.78, 0.30];
      const lLen = Math.hypot(ld[0], ld[1], ld[2]) || 1;
      const cam = overrides.cameraPos ?? [0, 1.8, 5.0];
      return Object.freeze({
        u_oiParams: Object.freeze([
          assertNum(overrides.strokeWorldSize ?? 0.24, 0.02, 4.0, "strokeWorldSize"),
          assertNum(overrides.impastoRelief ?? 0.58, 0, 1.5, "impastoRelief"),
          assertNum(overrides.curvatureAlignment ?? 0.75, 0, 1, "curvatureAlignment"),
          0.78
        ]),
        u_oiLight: Object.freeze([ld[0] / lLen, ld[1] / lLen, ld[2] / lLen, 0.42]),
        u_oiCamera: Object.freeze([cam[0], cam[1], cam[2], 240]),
        u_oiInvViewProj: resolveMat4(overrides.invViewProj)
      });
    }
    case "ps1-retro": {
      const snap = overrides.snapResolution ?? [320, 240];
      const bits = assertNum(overrides.colorBits ?? 5, 2, 8, "colorBits");
      return Object.freeze({
        u_ps1Params: Object.freeze([
          assertNum(snap[0], 64, 1920, "snapResolution[0]"),
          assertNum(snap[1], 48, 1080, "snapResolution[1]"),
          Math.pow(2, Math.round(bits)),
          1.0
        ])
      });
    }
  }
}

export const NPR_SHADER_BUNDLES: Readonly<Record<NprShaderId, NprShaderBundle>> = Object.freeze({
  "moebius-ink": makeNprBundle("moebius-ink", MOEBIUS_INK_GLSL_BODY, MOEBIUS_INK_WGSL, ["color", "depth"], "after-tonemap", buildNprLookUniforms("moebius-ink")),
  "engraving-hatch": makeNprBundle("engraving-hatch", ENGRAVING_HATCH_GLSL_BODY, ENGRAVING_HATCH_WGSL, ["color"], "after-tonemap", buildNprLookUniforms("engraving-hatch")),
  "comic-halftone": makeNprBundle("comic-halftone", COMIC_HALFTONE_GLSL_BODY, COMIC_HALFTONE_WGSL, ["color"], "after-tonemap", buildNprLookUniforms("comic-halftone")),
  "sumi-e-wash": makeNprBundle("sumi-e-wash", SUMI_E_WASH_GLSL_BODY, SUMI_E_WASH_WGSL, ["color"], "after-tonemap", buildNprLookUniforms("sumi-e-wash")),
  "anime-cel": makeNprBundle("anime-cel", ANIME_CEL_GLSL_BODY, ANIME_CEL_WGSL, ["color", "depth"], "after-tonemap", buildNprLookUniforms("anime-cel")),
  "oil-impasto-strokes": makeNprBundle("oil-impasto-strokes", OIL_IMPASTO_GLSL_BODY, OIL_IMPASTO_WGSL, ["color", "depth"], "after-tonemap", buildNprLookUniforms("oil-impasto-strokes")),
  "ps1-retro": makeNprBundle("ps1-retro", PS1_RETRO_GLSL_BODY, PS1_RETRO_WGSL, ["color"], "after-tonemap", buildNprLookUniforms("ps1-retro")),
  "pixel-art-3d": makeNprBundle("pixel-art-3d", PIXEL_ART_3D_GLSL_BODY, PIXEL_ART_3D_WGSL, ["color", "depth"], "after-tonemap", {
    u_paGrid: [427, 240, 32, 1],
    u_paOutline: [0.06, 0.05, 0.09, 0.12]
  }),
  "crt-monitor": makeNprBundle("crt-monitor", CRT_MONITOR_GLSL_BODY, CRT_MONITOR_WGSL, ["color"], "after-tonemap", {
    u_crtParams0: [0.18, 0.42, 0, 0.24],
    u_crtParams1: [0.22, 0.32, 0, 0]
  })
});

export const NPR_LOOK_PRESETS: Readonly<Record<NprLookPresetId, NprLookPresetDescriptor>> = Object.freeze({
  "moebius-ink": Object.freeze({
    id: "moebius-ink",
    label: "Moebius Ink (Wobble Sobel + Ligne Claire Hatching)",
    worldPinned: false,
    background: "#d9e7f4",
    keyColor: "#fff4d6",
    keyIntensity: 2.3,
    fogColor: "#e6dcc8",
    fogDensity: 0.008,
    grade: Object.freeze({ contrast: 1.08, saturation: 1.12, temperature: 0.09 }),
    shaderBundle: NPR_SHADER_BUNDLES["moebius-ink"]
  }),
  "engraving-hatch": Object.freeze({
    id: "engraving-hatch",
    label: "Engraving Hatch (Praun 6-Tier Tonal Art Map)",
    worldPinned: false,
    background: "#eee8da",
    keyColor: "#fffbf2",
    keyIntensity: 2.2,
    fogColor: "#ebe4d4",
    fogDensity: 0.006,
    grade: Object.freeze({ contrast: 1.18, saturation: 0.25, temperature: 0.05 }),
    shaderBundle: NPR_SHADER_BUNDLES["engraving-hatch"]
  }),
  "comic-halftone": Object.freeze({
    id: "comic-halftone",
    label: "Comic Halftone (CMYK Ben-Day Offset Press)",
    worldPinned: false,
    background: "#f6efe2",
    keyColor: "#fff8e8",
    keyIntensity: 2.5,
    fogColor: "#f2e8d6",
    fogDensity: 0.005,
    grade: Object.freeze({ contrast: 1.24, saturation: 1.28, temperature: 0.04 }),
    shaderBundle: NPR_SHADER_BUNDLES["comic-halftone"]
  }),
  "sumi-e-wash": Object.freeze({
    id: "sumi-e-wash",
    label: "Sumi-e Wash (Ink Dilution + Xuan Rice Paper)",
    worldPinned: false,
    background: "#efeae0",
    keyColor: "#fffaf0",
    keyIntensity: 1.9,
    fogColor: "#ece6da",
    fogDensity: 0.011,
    grade: Object.freeze({ contrast: 1.16, saturation: 0.32, temperature: 0.03 }),
    shaderBundle: NPR_SHADER_BUNDLES["sumi-e-wash"]
  }),
  "anime-cel": Object.freeze({
    id: "anime-cel",
    label: "Anime Cel (Quantized Ramp + Z-Offset Inverted-Hull Outlines)",
    worldPinned: false,
    background: "#7ec4f4",
    keyColor: "#fff5dc",
    keyIntensity: 2.6,
    fogColor: "#a8d8f8",
    fogDensity: 0.005,
    grade: Object.freeze({ contrast: 1.12, saturation: 1.22, temperature: 0.05 }),
    shaderBundle: NPR_SHADER_BUNDLES["anime-cel"],
    companionMaterial: ANIME_INVERTED_HULL_SHADERS
  }),
  "oil-impasto-strokes": Object.freeze({
    id: "oil-impasto-strokes",
    label: "Oil Impasto Strokes (World-Pinned 3D Curvature & Light Splats)",
    worldPinned: true,
    background: "#2d2a34",
    keyColor: "#ffe2b6",
    keyIntensity: 2.35,
    fogColor: "#3a3544",
    fogDensity: 0.009,
    grade: Object.freeze({ contrast: 1.14, saturation: 1.16, temperature: 0.07 }),
    shaderBundle: NPR_SHADER_BUNDLES["oil-impasto-strokes"]
  }),
  "ps1-retro": Object.freeze({
    id: "ps1-retro",
    label: "PS1 Retro (Vertex Snap + Affine UV + RGB555 Bayer)",
    worldPinned: false,
    background: "#1b202e",
    keyColor: "#ffebc6",
    keyIntensity: 1.95,
    fogColor: "#22283a",
    fogDensity: 0.024,
    grade: Object.freeze({ contrast: 1.12, saturation: 1.04, temperature: -0.02 }),
    shaderBundle: NPR_SHADER_BUNDLES["ps1-retro"],
    companionMaterial: PS1_VERTEX_SNAP_SHADERS
  })
});

export function getNprShaderBundle(id: NprShaderId): NprShaderBundle {
  const bundle = NPR_SHADER_BUNDLES[id];
  if (!bundle) {
    throw new RangeError(`NprStylizedLooks: unknown shader id "${String(id)}".`);
  }
  return bundle;
}

export function getNprLookPreset(id: NprLookPresetId): NprLookPresetDescriptor {
  const preset = NPR_LOOK_PRESETS[id];
  if (!preset) {
    throw new RangeError(`NprStylizedLooks: unknown NPR preset "${String(id)}". Expected ${NPR_LOOK_PRESET_IDS.join(" | ")}.`);
  }
  return preset;
}

export function normalizePixelArt3DOptions(options: PixelArt3DOptions = {}): NormalizedPixelArt3DOptions {
  const height = Math.round(assertNum(options.height ?? 240, 60, 720, "pixelArt3D.height"));
  const palette = Math.round(assertNum(options.palette ?? 32, 2, 256, "pixelArt3D.palette"));
  const aspect = assertNum(options.aspect ?? 16 / 9, 0.25, 4.0, "pixelArt3D.aspect");
  const creaseThreshold = assertNum(options.creaseThreshold ?? 0.12, 0.01, 1.0, "pixelArt3D.creaseThreshold");
  const outlineColor = resolveRgb(options.outlineColor, [0.06, 0.05, 0.09], "pixelArt3D.outlineColor");
  if (options.unlinedLayer !== undefined && (typeof options.unlinedLayer !== "string" || !options.unlinedLayer.trim())) {
    throw new RangeError("pixelArt3D.unlinedLayer must be a non-empty layer name string when specified.");
  }
  return Object.freeze({
    height,
    palette,
    farSideOutlines: options.farSideOutlines ?? true,
    unlinedLayer: options.unlinedLayer,
    outlineColor,
    creaseThreshold,
    aspect
  });
}

export function buildPixelArt3DUniforms(options: PixelArt3DOptions = {}): Readonly<Record<string, number | readonly number[]>> {
  const n = normalizePixelArt3DOptions(options);
  const virtualW = Math.max(80, Math.round(n.height * n.aspect));
  return Object.freeze({
    u_paGrid: Object.freeze([virtualW, n.height, n.palette, n.farSideOutlines ? 1 : 0]),
    u_paOutline: Object.freeze([n.outlineColor[0], n.outlineColor[1], n.outlineColor[2], n.creaseThreshold])
  });
}

export function createPixelArt3DPass(options: PixelArt3DOptions = {}): PixelArt3DPassDescriptor {
  const normalized = normalizePixelArt3DOptions(options);
  const bundle = NPR_SHADER_BUNDLES["pixel-art-3d"];
  return Object.freeze({
    id: "pixel-art-3d",
    order: bundle.order,
    inputs: bundle.inputs,
    fragmentBodyGlsl: bundle.fragmentBodyGlsl,
    glsl: bundle.glsl,
    wgsl: bundle.wgsl,
    uniforms: buildPixelArt3DUniforms(normalized),
    options: normalized
  });
}

export function normalizeCrtMonitorOptions(options: CrtMonitorOptions = {}): NormalizedCrtMonitorOptions {
  const phosphorMask: CrtPhosphorMask = options.phosphorMask ?? "grille";
  if (phosphorMask !== "grille" && phosphorMask !== "slot" && phosphorMask !== "shadow") {
    throw new RangeError(`crtMonitor: invalid phosphorMask "${String(phosphorMask)}". Expected "grille" | "slot" | "shadow".`);
  }
  return Object.freeze({
    curvature: assertNum(options.curvature ?? 0.18, 0, 0.6, "crtMonitor.curvature"),
    scanlines: assertNum(options.scanlines ?? 0.42, 0, 1, "crtMonitor.scanlines"),
    phosphorMask,
    vhsChroma: assertNum(options.vhsChroma ?? 0.24, 0, 1, "crtMonitor.vhsChroma"),
    bloom: assertNum(options.bloom ?? 0.22, 0, 1, "crtMonitor.bloom"),
    vignette: assertNum(options.vignette ?? 0.32, 0, 1, "crtMonitor.vignette")
  });
}

export function buildCrtMonitorUniforms(options: CrtMonitorOptions = {}): Readonly<Record<string, number | readonly number[]>> {
  const n = normalizeCrtMonitorOptions(options);
  const maskCode = n.phosphorMask === "grille" ? 0 : n.phosphorMask === "slot" ? 1 : 2;
  return Object.freeze({
    u_crtParams0: Object.freeze([n.curvature, n.scanlines, maskCode, n.vhsChroma]),
    u_crtParams1: Object.freeze([n.bloom, n.vignette, 0, 0])
  });
}

export function createCrtMonitorPass(options: CrtMonitorOptions = {}): CrtMonitorPassDescriptor {
  const normalized = normalizeCrtMonitorOptions(options);
  const bundle = NPR_SHADER_BUNDLES["crt-monitor"];
  return Object.freeze({
    id: "crt-monitor",
    order: bundle.order,
    inputs: bundle.inputs,
    fragmentBodyGlsl: bundle.fragmentBodyGlsl,
    glsl: bundle.glsl,
    wgsl: bundle.wgsl,
    uniforms: buildCrtMonitorUniforms(normalized),
    options: normalized
  });
}
