/**
 * Aura3D 6.3.0 — Cinematic Anamorphic Lens Flare + Brian Karis Anti-Firefly
 * Luminance-Weighted HDR Downsample (Dual GLSL ES 3.00 + WebGPU WGSL).
 *
 * Features:
 * - Horizontal multi-tap anamorphic optical streaks with chromatic dispersion
 * - Hexagonal aperture ghost halos reflected across the optical center
 * - Outer chromatic-fringed diffraction halo ring
 * - Karis 13-tap 5-quad `1 / (1 + luma)` anti-firefly HDR downsample pass
 *
 * Zero top-level side effects and 0 B minimal WebGL2 startup impact.
 *
 * MIT Attribution:
 * - Karis weighted 13-tap HDR downsample: Brian Karis (SIGGRAPH 2014,
 *   "Next Generation Post Processing in Call of Duty: Advanced Warfare", public algorithm).
 * - Anamorphic streak, hexagonal ghost halos & chromatic fringe: procedural
 *   dual-backend Aura3D 6.3.0 shader (MIT License).
 */

export interface AnamorphicFlareOptions {
  /** Bright-pass HDR luminance threshold (default 1.15, clamped [0.1, 16]). */
  readonly threshold?: number;
  /** Composite flare intensity multiplier (default 0.42, clamped [0, 4]). */
  readonly intensity?: number;
  /** Horizontal streak half-span in UV space (default 0.48, clamped [0.05, 1.5]). */
  readonly streakLength?: number;
  /** Anamorphic optical coating tint RGB (default `[0.52, 0.76, 1.0]`). */
  readonly streakTint?: readonly [number, number, number];
  /** Number of reflected hexagonal aperture ghosts (default 5, clamped integer [0, 8]). */
  readonly ghostCount?: number;
  /** Spacing factor between ghost reflections across screen center (default 0.36, clamped [0.05, 1.0]). */
  readonly ghostDispersal?: number;
  /** Hexagonal ghost intensity multiplier (default 0.28, clamped [0, 2]). */
  readonly ghostIntensity?: number;
  /** Outer diffraction halo radius in UV space (default 0.44, clamped [0.1, 0.9]). */
  readonly haloRadius?: number;
  /** Outer diffraction halo intensity multiplier (default 0.22, clamped [0, 2]). */
  readonly haloIntensity?: number;
  /** Radial/horizontal RGB chromatic fringe offset in UV space (default 0.018, clamped [0, 0.1]). */
  readonly chromaticFringe?: number;
  /** Apply Karis `1 / (1 + luma)` weighting to bright taps to suppress single-pixel fireflies (default true). */
  readonly antiFirefly?: boolean;
}

export interface NormalizedAnamorphicFlareOptions {
  readonly threshold: number;
  readonly intensity: number;
  readonly streakLength: number;
  readonly streakTint: readonly [number, number, number];
  readonly ghostCount: number;
  readonly ghostDispersal: number;
  readonly ghostIntensity: number;
  readonly haloRadius: number;
  readonly haloIntensity: number;
  readonly chromaticFringe: number;
  readonly antiFirefly: boolean;
}

export interface AnamorphicFlarePassDescriptor {
  readonly id: "anamorphic-flare";
  readonly order: "before-tonemap";
  readonly inputs: readonly ["color"];
  /** Standalone GLSL ES 3.00 fragment shader (`#version 300 es`, valid directly in WebGL2 / `glslangValidator`). */
  readonly glsl: string;
  /** Fragment body for Aura3D `effects.shaderPass` (`customPassFragmentSource` prepends prelude). */
  readonly fragmentBodyGlsl: string;
  /** Native WebGPU WGSL fragment shader matching `runWebGPUFullscreenPass` (`@binding(0..2)`). */
  readonly wgsl: string;
  /** Standalone GLSL ES 3.00 13-tap Karis anti-firefly weighted downsample shader. */
  readonly karisDownsampleGlsl: string;
  /** Native WebGPU WGSL 13-tap Karis anti-firefly weighted downsample shader. */
  readonly karisDownsampleWgsl: string;
  readonly uniforms: Readonly<Record<string, readonly number[]>>;
  readonly options: NormalizedAnamorphicFlareOptions;
}

function clamp(v: number | undefined, fallback: number, min: number, max: number): number {
  if (v === undefined || typeof v !== "number" || !Number.isFinite(v)) return fallback;
  return Math.min(max, Math.max(min, v));
}

export function normalizeAnamorphicFlareOptions(
  options: AnamorphicFlareOptions = {}
): NormalizedAnamorphicFlareOptions {
  const tint = options.streakTint;
  const streakTint: readonly [number, number, number] = tint
    ? Object.freeze([clamp(tint[0], 0.52, 0, 4), clamp(tint[1], 0.76, 0, 4), clamp(tint[2], 1.0, 0, 4)] as const)
    : Object.freeze([0.52, 0.76, 1.0] as const);

  return Object.freeze({
    threshold: clamp(options.threshold, 1.15, 0.1, 16),
    intensity: clamp(options.intensity, 0.42, 0, 4),
    streakLength: clamp(options.streakLength, 0.48, 0.05, 1.5),
    streakTint,
    ghostCount: Math.round(clamp(options.ghostCount, 5, 0, 8)),
    ghostDispersal: clamp(options.ghostDispersal, 0.36, 0.05, 1.0),
    ghostIntensity: clamp(options.ghostIntensity, 0.28, 0, 2),
    haloRadius: clamp(options.haloRadius, 0.44, 0.1, 0.9),
    haloIntensity: clamp(options.haloIntensity, 0.22, 0, 2),
    chromaticFringe: clamp(options.chromaticFringe, 0.018, 0, 0.1),
    antiFirefly: options.antiFirefly ?? true
  });
}

/**
 * Packs anamorphic flare options into four `vec4` uniforms shared identically
 * by GLSL ES 3.00 and WebGPU WGSL (`u_pass.values[1..4]`).
 */
export function buildAnamorphicFlareUniforms(
  options: AnamorphicFlareOptions = {}
): Readonly<Record<string, readonly number[]>> {
  const n = normalizeAnamorphicFlareOptions(options);
  return Object.freeze({
    // [threshold, intensity, streakLength, chromaticFringe]
    u_afParams0: Object.freeze([n.threshold, n.intensity, n.streakLength, n.chromaticFringe]),
    // [ghostCount, ghostDispersal, ghostIntensity, antiFirefly]
    u_afParams1: Object.freeze([n.ghostCount, n.ghostDispersal, n.ghostIntensity, n.antiFirefly ? 1 : 0]),
    // [tintR, tintG, tintB, haloRadius]
    u_afTint: Object.freeze([n.streakTint[0], n.streakTint[1], n.streakTint[2], n.haloRadius]),
    // [haloIntensity, 0, 0, 0]
    u_afGhost: Object.freeze([n.haloIntensity, 0, 0, 0])
  });
}

const STANDALONE_POST_GLSL_PRELUDE = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D u_color;
uniform vec2 u_texelSize;
uniform float u_time;
in vec2 v_uv;
out vec4 outColor;
`;

/* -------------------------------------------------------------------------- */
/* Karis 13-Tap 5-Quad Anti-Firefly Weighted HDR Downsample                   */
/* -------------------------------------------------------------------------- */

export const KARIS_DOWNSAMPLE_GLSL_BODY = /* glsl */ `
float afLuma(vec3 c) {
  return dot(max(c, vec3(0.0)), vec3(0.2126, 0.7152, 0.0722));
}

float afKarisWeight(vec3 c) {
  return 1.0 / (1.0 + afLuma(c));
}

void main() {
  vec2 tx = max(u_texelSize, vec2(1.0 / 4096.0));
  vec2 uv = v_uv;

  // 13-tap overlapping 5-box layout (Karis SIGGRAPH 2014)
  vec3 a = texture(u_color, uv + vec2(-2.0,  2.0) * tx).rgb;
  vec3 b = texture(u_color, uv + vec2( 0.0,  2.0) * tx).rgb;
  vec3 c = texture(u_color, uv + vec2( 2.0,  2.0) * tx).rgb;
  vec3 d = texture(u_color, uv + vec2(-2.0,  0.0) * tx).rgb;
  vec3 e = texture(u_color, uv).rgb;
  vec3 f = texture(u_color, uv + vec2( 2.0,  0.0) * tx).rgb;
  vec3 g = texture(u_color, uv + vec2(-2.0, -2.0) * tx).rgb;
  vec3 h = texture(u_color, uv + vec2( 0.0, -2.0) * tx).rgb;
  vec3 i = texture(u_color, uv + vec2( 2.0, -2.0) * tx).rgb;

  vec3 j = texture(u_color, uv + vec2(-1.0,  1.0) * tx).rgb;
  vec3 k = texture(u_color, uv + vec2( 1.0,  1.0) * tx).rgb;
  vec3 l = texture(u_color, uv + vec2(-1.0, -1.0) * tx).rgb;
  vec3 m = texture(u_color, uv + vec2( 1.0, -1.0) * tx).rgb;

  // Five 2x2 groups weighted by inverse luminance 1 / (1 + luma) to eliminate specular fireflies
  vec3 g0 = (j + k + l + m) * 0.25;
  vec3 g1 = (a + b + d + e) * 0.25;
  vec3 g2 = (b + c + e + f) * 0.25;
  vec3 g3 = (d + e + g + h) * 0.25;
  vec3 g4 = (e + f + h + i) * 0.25;

  float w0 = afKarisWeight(g0) * 0.50;
  float w1 = afKarisWeight(g1) * 0.125;
  float w2 = afKarisWeight(g2) * 0.125;
  float w3 = afKarisWeight(g3) * 0.125;
  float w4 = afKarisWeight(g4) * 0.125;

  float wSum = max(w0 + w1 + w2 + w3 + w4, 1e-5);
  vec3 downsampled = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / wSum;
  outColor = vec4(max(downsampled, vec3(0.0)), 1.0);
}
`;

export const KARIS_DOWNSAMPLE_GLSL = `${STANDALONE_POST_GLSL_PRELUDE}${KARIS_DOWNSAMPLE_GLSL_BODY}`;

export const KARIS_DOWNSAMPLE_WGSL = /* wgsl */ `
struct KarisDownsampleUniforms {
  values: array<vec4<f32>, 1>, // [0] = (texelX, texelY, time, 0)
};
@group(0) @binding(0) var<uniform> u_pass: KarisDownsampleUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;

fn afLuma(c: vec3<f32>) -> f32 {
  return dot(max(c, vec3<f32>(0.0)), vec3<f32>(0.2126, 0.7152, 0.0722));
}

fn afKarisWeight(c: vec3<f32>) -> f32 {
  return 1.0 / (1.0 + afLuma(c));
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let tx = max(u_pass.values[0].xy, vec2<f32>(1.0 / 4096.0));

  let a = textureSampleLevel(u_color, u_sampler, uv + vec2<f32>(-2.0,  2.0) * tx, 0.0).rgb;
  let b = textureSampleLevel(u_color, u_sampler, uv + vec2<f32>( 0.0,  2.0) * tx, 0.0).rgb;
  let c = textureSampleLevel(u_color, u_sampler, uv + vec2<f32>( 2.0,  2.0) * tx, 0.0).rgb;
  let d = textureSampleLevel(u_color, u_sampler, uv + vec2<f32>(-2.0,  0.0) * tx, 0.0).rgb;
  let e = textureSampleLevel(u_color, u_sampler, uv, 0.0).rgb;
  let f = textureSampleLevel(u_color, u_sampler, uv + vec2<f32>( 2.0,  0.0) * tx, 0.0).rgb;
  let g = textureSampleLevel(u_color, u_sampler, uv + vec2<f32>(-2.0, -2.0) * tx, 0.0).rgb;
  let h = textureSampleLevel(u_color, u_sampler, uv + vec2<f32>( 0.0, -2.0) * tx, 0.0).rgb;
  let i = textureSampleLevel(u_color, u_sampler, uv + vec2<f32>( 2.0, -2.0) * tx, 0.0).rgb;

  let j = textureSampleLevel(u_color, u_sampler, uv + vec2<f32>(-1.0,  1.0) * tx, 0.0).rgb;
  let k = textureSampleLevel(u_color, u_sampler, uv + vec2<f32>( 1.0,  1.0) * tx, 0.0).rgb;
  let l = textureSampleLevel(u_color, u_sampler, uv + vec2<f32>(-1.0, -1.0) * tx, 0.0).rgb;
  let m = textureSampleLevel(u_color, u_sampler, uv + vec2<f32>( 1.0, -1.0) * tx, 0.0).rgb;

  let g0 = (j + k + l + m) * 0.25;
  let g1 = (a + b + d + e) * 0.25;
  let g2 = (b + c + e + f) * 0.25;
  let g3 = (d + e + g + h) * 0.25;
  let g4 = (e + f + h + i) * 0.25;

  let w0 = afKarisWeight(g0) * 0.50;
  let w1 = afKarisWeight(g1) * 0.125;
  let w2 = afKarisWeight(g2) * 0.125;
  let w3 = afKarisWeight(g3) * 0.125;
  let w4 = afKarisWeight(g4) * 0.125;

  let wSum = max(w0 + w1 + w2 + w3 + w4, 1e-5);
  let downsampled = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / wSum;
  return vec4<f32>(max(downsampled, vec3<f32>(0.0)), 1.0);
}
`;

/* -------------------------------------------------------------------------- */
/* Anamorphic Lens Flare Composite (Streaks + Hex Ghosts + Chromatic Fringe)  */
/* -------------------------------------------------------------------------- */

export const ANAMORPHIC_FLARE_GLSL_BODY = /* glsl */ `
uniform vec4 u_afParams0; // [threshold, intensity, streakLength, chromaticFringe]
uniform vec4 u_afParams1; // [ghostCount, ghostDispersal, ghostIntensity, antiFirefly]
uniform vec4 u_afTint;    // [tintR, tintG, tintB, haloRadius]
uniform vec4 u_afGhost;   // [haloIntensity, 0, 0, 0]

float afLum(vec3 c) {
  return dot(max(c, vec3(0.0)), vec3(0.2126, 0.7152, 0.0722));
}

vec3 afBrightPass(vec2 uv, float threshold, float antiFirefly) {
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec3(0.0);
  vec2 tx = max(u_texelSize, vec2(1.0 / 2048.0)) * 2.0;
  // 5-tap Karis-weighted bright extraction with soft vertical/horizontal pre-blur
  vec3 c0 = texture(u_color, uv).rgb;
  vec3 c1 = texture(u_color, uv + vec2(-tx.x, -tx.y)).rgb;
  vec3 c2 = texture(u_color, uv + vec2( tx.x, -tx.y)).rgb;
  vec3 c3 = texture(u_color, uv + vec2(-tx.x,  tx.y)).rgb;
  vec3 c4 = texture(u_color, uv + vec2( tx.x,  tx.y)).rgb;

  vec3 avg;
  if (antiFirefly > 0.5) {
    float w0 = 1.0 / (1.0 + afLum(c0));
    float w1 = 1.0 / (1.0 + afLum(c1));
    float w2 = 1.0 / (1.0 + afLum(c2));
    float w3 = 1.0 / (1.0 + afLum(c3));
    float w4 = 1.0 / (1.0 + afLum(c4));
    avg = (c0 * w0 + (c1 * w1 + c2 * w2 + c3 * w3 + c4 * w4) * 0.5) / max(w0 + (w1 + w2 + w3 + w4) * 0.5, 1e-4);
  } else {
    avg = c0 * 0.5 + (c1 + c2 + c3 + c4) * 0.125;
  }

  float lum = afLum(avg);
  float knee = threshold * 0.35;
  float soft = clamp(lum - threshold + knee, 0.0, 2.0 * knee);
  soft = (soft * soft) / max(4.0 * knee, 1e-4);
  float excess = max(soft, lum - threshold);
  // Soft HDR compression keeps blazing emissive windows/thrusters from blowing out into harsh artifacts
  float compressed = excess / (1.0 + excess * 0.45);
  return max(avg * (compressed / max(lum, 1e-4)), vec3(0.0));
}

vec3 afBlurredBright(vec2 uv, float radius, float threshold, float antiFirefly) {
  float edge = smoothstep(0.0, 0.08, uv.x) * smoothstep(1.0, 0.92, uv.x)
             * smoothstep(0.0, 0.08, uv.y) * smoothstep(1.0, 0.92, uv.y);
  if (edge <= 0.001) return vec3(0.0);
  vec3 s0 = afBrightPass(uv, threshold, antiFirefly);
  vec3 s1 = afBrightPass(uv + vec2( radius,  radius * 0.6), threshold, antiFirefly);
  vec3 s2 = afBrightPass(uv + vec2(-radius,  radius * 0.6), threshold, antiFirefly);
  vec3 s3 = afBrightPass(uv + vec2( radius, -radius * 0.6), threshold, antiFirefly);
  vec3 s4 = afBrightPass(uv + vec2(-radius, -radius * 0.6), threshold, antiFirefly);
  return (s0 * 0.28 + (s1 + s2 + s3 + s4) * 0.18) * edge;
}

vec3 afSampleChromatic(vec2 uv, vec2 dir, float fringe, float threshold, float antiFirefly) {
  float safeFringe = min(fringe, 0.005);
  float r = afBlurredBright(uv + dir * safeFringe, 0.014, threshold, antiFirefly).r;
  float g = afBlurredBright(uv, 0.014, threshold, antiFirefly).g;
  float b = afBlurredBright(uv - dir * safeFringe, 0.014, threshold, antiFirefly).b;
  return vec3(r, g, b);
}

float afHexAperture(vec2 p) {
  vec2 a = abs(p);
  return max(a.x * 0.8660254 + a.y * 0.5, a.y);
}

void main() {
  vec4 src = texture(u_color, v_uv);

  float threshold = u_afParams0.x;
  float intensity = u_afParams0.y;
  float streakLen = min(u_afParams0.z, 0.24);
  float fringe = min(u_afParams0.w, 0.006);
  int ghostCount = int(u_afParams1.x + 0.5);
  float ghostDispersal = u_afParams1.y;
  float ghostIntensity = u_afParams1.z;
  float antiFirefly = u_afParams1.w;
  vec3 streakTint = u_afTint.rgb;
  float haloRadius = u_afTint.w;
  float haloIntensity = u_afGhost.x;

  // 1. Continuous smooth horizontal anamorphic optical streak (tightly spaced Gaussian taps, no separated squares)
  vec3 streak = vec3(0.0);
  float streakWeightSum = 0.0;
  for (int i = -8; i <= 8; i++) {
    float fi = float(i) / 8.0;
    float w = exp(-fi * fi * 3.6);
    vec2 tapUv = vec2(v_uv.x + fi * streakLen * 0.5, v_uv.y);
    vec3 tap = afBrightPass(tapUv, threshold, antiFirefly);
    // Subtle optical blue-cyan coating dispersion along the streak wings
    vec3 wingTint = mix(vec3(1.0), streakTint, clamp(abs(fi) * 1.15, 0.0, 1.0));
    streak += tap * wingTint * w;
    streakWeightSum += w;
  }
  streak = (streak / max(streakWeightSum, 1e-4)) * streakTint * 0.85;

  // 2. Soft out-of-focus hexagonal aperture ghosts (no fract() wrapping, blurred bokeh, gentle chromatic shift)
  vec2 flipUv = vec2(1.0) - v_uv;
  vec2 ghostVec = (vec2(0.5) - flipUv) * ghostDispersal;
  vec2 ghostDir = normalize(ghostVec + vec2(1e-5, 0.0));
  vec3 ghosts = vec3(0.0);
  for (int g = 0; g < 8; g++) {
    if (g >= ghostCount) break;
    float fg = float(g + 1);
    vec2 offset = flipUv + ghostVec * fg;
    if (offset.x < 0.02 || offset.x > 0.98 || offset.y < 0.02 || offset.y > 0.98) continue;
    vec2 centered = offset - vec2(0.5);
    float hexDist = afHexAperture(centered);
    float radialFade = pow(clamp(1.0 - hexDist * 2.15, 0.0, 1.0), 2.8);
    vec3 ghostSample = afSampleChromatic(offset, ghostDir, fringe * 0.35, threshold, antiFirefly);
    vec3 bounceTint = mix(streakTint, vec3(1.0, 0.86, 0.68), mod(fg, 2.0) * 0.35);
    ghosts += ghostSample * radialFade * bounceTint;
  }
  ghosts *= ghostIntensity * 0.22;

  // 3. Soft outer diffraction halo ring (wide-blurred, bounds-checked, subtle)
  vec2 haloVec = normalize(vec2(0.5) - flipUv + vec2(1e-5, 0.0)) * haloRadius;
  vec2 haloUv = flipUv + haloVec;
  float haloRing = pow(clamp(1.0 - abs(afHexAperture(haloUv - vec2(0.5)) - 0.18) * 3.8, 0.0, 1.0), 3.2);
  vec3 halo = afSampleChromatic(haloUv, ghostDir, fringe * 0.45, threshold, antiFirefly) * haloRing * haloIntensity * 0.18;

  vec3 flare = (streak + ghosts + halo) * intensity;
  outColor = vec4(max(src.rgb + flare, vec3(0.0)), src.a);
}
`;

export const ANAMORPHIC_FLARE_GLSL = `${STANDALONE_POST_GLSL_PRELUDE}${ANAMORPHIC_FLARE_GLSL_BODY}`;

export const ANAMORPHIC_FLARE_WGSL = /* wgsl */ `
struct AnamorphicFlareUniforms {
  // [0]=(texelX, texelY, time, 0), [1]=u_afParams0, [2]=u_afParams1, [3]=u_afTint, [4]=u_afGhost
  values: array<vec4<f32>, 5>,
};
@group(0) @binding(0) var<uniform> u_pass: AnamorphicFlareUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;

fn afLum(c: vec3<f32>) -> f32 {
  return dot(max(c, vec3<f32>(0.0)), vec3<f32>(0.2126, 0.7152, 0.0722));
}

fn afBrightPass(uv: vec2<f32>, tx: vec2<f32>, threshold: f32, antiFirefly: f32) -> vec3<f32> {
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    return vec3<f32>(0.0);
  }
  let t2 = tx * 2.0;
  let c0 = textureSampleLevel(u_color, u_sampler, uv, 0.0).rgb;
  let c1 = textureSampleLevel(u_color, u_sampler, uv + vec2<f32>(-t2.x, -t2.y), 0.0).rgb;
  let c2 = textureSampleLevel(u_color, u_sampler, uv + vec2<f32>( t2.x, -t2.y), 0.0).rgb;
  let c3 = textureSampleLevel(u_color, u_sampler, uv + vec2<f32>(-t2.x,  t2.y), 0.0).rgb;
  let c4 = textureSampleLevel(u_color, u_sampler, uv + vec2<f32>( t2.x,  t2.y), 0.0).rgb;

  var avg: vec3<f32>;
  if (antiFirefly > 0.5) {
    let w0 = 1.0 / (1.0 + afLum(c0));
    let w1 = 1.0 / (1.0 + afLum(c1));
    let w2 = 1.0 / (1.0 + afLum(c2));
    let w3 = 1.0 / (1.0 + afLum(c3));
    let w4 = 1.0 / (1.0 + afLum(c4));
    avg = (c0 * w0 + (c1 * w1 + c2 * w2 + c3 * w3 + c4 * w4) * 0.5) / max(w0 + (w1 + w2 + w3 + w4) * 0.5, 1e-4);
  } else {
    avg = c0 * 0.5 + (c1 + c2 + c3 + c4) * 0.125;
  }

  let lum = afLum(avg);
  let knee = threshold * 0.35;
  var soft = clamp(lum - threshold + knee, 0.0, 2.0 * knee);
  soft = (soft * soft) / max(4.0 * knee, 1e-4);
  let excess = max(soft, lum - threshold);
  let compressed = excess / (1.0 + excess * 0.45);
  return max(avg * (compressed / max(lum, 1e-4)), vec3<f32>(0.0));
}

fn afBlurredBright(uv: vec2<f32>, tx: vec2<f32>, radius: f32, threshold: f32, antiFirefly: f32) -> vec3<f32> {
  let edge = smoothstep(0.0, 0.08, uv.x) * smoothstep(1.0, 0.92, uv.x)
           * smoothstep(0.0, 0.08, uv.y) * smoothstep(1.0, 0.92, uv.y);
  if (edge <= 0.001) {
    return vec3<f32>(0.0);
  }
  let s0 = afBrightPass(uv, tx, threshold, antiFirefly);
  let s1 = afBrightPass(uv + vec2<f32>( radius,  radius * 0.6), tx, threshold, antiFirefly);
  let s2 = afBrightPass(uv + vec2<f32>(-radius,  radius * 0.6), tx, threshold, antiFirefly);
  let s3 = afBrightPass(uv + vec2<f32>( radius, -radius * 0.6), tx, threshold, antiFirefly);
  let s4 = afBrightPass(uv + vec2<f32>(-radius, -radius * 0.6), tx, threshold, antiFirefly);
  return (s0 * 0.28 + (s1 + s2 + s3 + s4) * 0.18) * edge;
}

fn afSampleChromatic(uv: vec2<f32>, tx: vec2<f32>, dir: vec2<f32>, fringe: f32, threshold: f32, antiFirefly: f32) -> vec3<f32> {
  let safeFringe = min(fringe, 0.005);
  let r = afBlurredBright(uv + dir * safeFringe, tx, 0.014, threshold, antiFirefly).r;
  let g = afBlurredBright(uv, tx, 0.014, threshold, antiFirefly).g;
  let b = afBlurredBright(uv - dir * safeFringe, tx, 0.014, threshold, antiFirefly).b;
  return vec3<f32>(r, g, b);
}

fn afHexAperture(p: vec2<f32>) -> f32 {
  let a = abs(p);
  return max(a.x * 0.8660254 + a.y * 0.5, a.y);
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let tx = max(u_pass.values[0].xy, vec2<f32>(1.0 / 2048.0));
  let p0 = u_pass.values[1];
  let p1 = u_pass.values[2];
  let tintCfg = u_pass.values[3];
  let ghostCfg = u_pass.values[4];

  let src = textureSampleLevel(u_color, u_sampler, uv, 0.0);

  let threshold = p0.x;
  let intensity = p0.y;
  let streakLen = min(p0.z, 0.24);
  let fringe = min(p0.w, 0.006);
  let ghostCount = i32(p1.x + 0.5);
  let ghostDispersal = p1.y;
  let ghostIntensity = p1.z;
  let antiFirefly = p1.w;
  let streakTint = tintCfg.rgb;
  let haloRadius = tintCfg.w;
  let haloIntensity = ghostCfg.x;

  // 1. Continuous smooth horizontal anamorphic optical streak (tightly spaced Gaussian taps, no separated squares)
  var streak = vec3<f32>(0.0);
  var streakWeightSum = 0.0;
  for (var i = -8; i <= 8; i = i + 1) {
    let fi = f32(i) / 8.0;
    let w = exp(-fi * fi * 3.6);
    let tapUv = vec2<f32>(uv.x + fi * streakLen * 0.5, uv.y);
    let tap = afBrightPass(tapUv, tx, threshold, antiFirefly);
    let wingTint = mix(vec3<f32>(1.0), streakTint, clamp(abs(fi) * 1.15, 0.0, 1.0));
    streak = streak + tap * wingTint * w;
    streakWeightSum = streakWeightSum + w;
  }
  streak = (streak / max(streakWeightSum, 1e-4)) * streakTint * 0.85;

  // 2. Soft out-of-focus hexagonal aperture ghosts (no fract() wrapping, blurred bokeh, gentle chromatic shift)
  let flipUv = vec2<f32>(1.0) - uv;
  let ghostVec = (vec2<f32>(0.5) - flipUv) * ghostDispersal;
  let ghostDir = normalize(ghostVec + vec2<f32>(1e-5, 0.0));
  var ghosts = vec3<f32>(0.0);
  for (var g = 0; g < 8; g = g + 1) {
    if (g >= ghostCount) { break; }
    let fg = f32(g + 1);
    let offset = flipUv + ghostVec * fg;
    if (offset.x < 0.02 || offset.x > 0.98 || offset.y < 0.02 || offset.y > 0.98) { continue; }
    let centered = offset - vec2<f32>(0.5);
    let hexDist = afHexAperture(centered);
    let radialFade = pow(clamp(1.0 - hexDist * 2.15, 0.0, 1.0), 2.8);
    let ghostSample = afSampleChromatic(offset, tx, ghostDir, fringe * 0.35, threshold, antiFirefly);
    let parity = fg - 2.0 * floor(fg * 0.5);
    let bounceTint = mix(streakTint, vec3<f32>(1.0, 0.86, 0.68), parity * 0.35);
    ghosts = ghosts + ghostSample * radialFade * bounceTint;
  }
  ghosts = ghosts * ghostIntensity * 0.22;

  // 3. Soft outer diffraction halo ring (wide-blurred, bounds-checked, subtle)
  let haloVec = normalize(vec2<f32>(0.5) - flipUv + vec2<f32>(1e-5, 0.0)) * haloRadius;
  let haloUv = flipUv + haloVec;
  let haloRing = pow(clamp(1.0 - abs(afHexAperture(haloUv - vec2<f32>(0.5)) - 0.18) * 3.8, 0.0, 1.0), 3.2);
  let halo = afSampleChromatic(haloUv, tx, ghostDir, fringe * 0.45, threshold, antiFirefly) * haloRing * haloIntensity * 0.18;

  let flare = (streak + ghosts + halo) * intensity;
  return vec4<f32>(max(src.rgb + flare, vec3<f32>(0.0)), src.a);
}
`;

export function createAnamorphicFlarePass(options: AnamorphicFlareOptions = {}): AnamorphicFlarePassDescriptor {
  const normalized = normalizeAnamorphicFlareOptions(options);
  return Object.freeze({
    id: "anamorphic-flare",
    order: "before-tonemap",
    inputs: Object.freeze(["color"] as const),
    glsl: ANAMORPHIC_FLARE_GLSL,
    fragmentBodyGlsl: ANAMORPHIC_FLARE_GLSL_BODY,
    wgsl: ANAMORPHIC_FLARE_WGSL,
    karisDownsampleGlsl: KARIS_DOWNSAMPLE_GLSL,
    karisDownsampleWgsl: KARIS_DOWNSAMPLE_WGSL,
    uniforms: buildAnamorphicFlareUniforms(normalized),
    options: normalized
  });
}
