/**
 * Aura3D 6.4.0 (WP-09) — Anime/Cel Uber Stylized Water (`mode: "stylized"`)
 * and 3D Volumetric Backlit Waterfall (`VolumetricWaterfallSystem`).
 *
 * Provides dual WebGL2 (GLSL ES 3.00) + WebGPU (WGSL) `ShaderSources` plus pure CPU
 * evaluators and geometry builders (zero stubs, zero top-level side effects, zero Three.js):
 * - Stylized Water: quantized cel depth color bands, animated concentric shore foam rings,
 *   crisp geometric anime specular shapes (`diamond`, `star`, `circle`, `ribbon`), and
 *   multi-layer view-parallax Voronoi caustics.
 * - Volumetric Backlit Waterfall: 3D raymarched descending vapor curtain, cascaded
 *   shadow-map self-lighting (`shadowReceivers`), Henyey-Greenstein sunlit-backscatter
 *   spray plumes (`backlitSpray`), and depth-soft scene intersection fade (`depthSoftFade`).
 */

import type { PortableShaderBinding, ShaderSources } from "../../RenderDevice.js";
import { ZERO_TO_ONE_PROJECTION_WGSL, rasterClipDepthWgsl } from "../../webgpu/ProjectionClip.js";

function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function assertRgb(rgb: readonly [number, number, number], label: string): readonly [number, number, number] {
  if (!Array.isArray(rgb) || rgb.length !== 3 || !Number.isFinite(rgb[0]) || !Number.isFinite(rgb[1]) || !Number.isFinite(rgb[2])) {
    throw new RangeError(`${label}: expected finite [r, g, b] triple`);
  }
  if (rgb[0] < 0 || rgb[1] < 0 || rgb[2] < 0) {
    throw new RangeError(`${label}: RGB components must be >= 0`);
  }
  return [rgb[0], rgb[1], rgb[2]];
}

/* ========================================================================= */
/* 1. Anime / Cel Uber Stylized Water (`mode: "stylized"`)                   */
/* ========================================================================= */

export type StylizedSpecularShape = "diamond" | "star" | "circle" | "ribbon";

export interface StylizedWaterOptions {
  readonly shallowColor?: readonly [number, number, number];
  readonly midColor?: readonly [number, number, number];
  readonly deepColor?: readonly [number, number, number];
  readonly foamColor?: readonly [number, number, number];
  /** Number of quantized toon depth bands (`2..8`, default `4`). */
  readonly depthBands?: number;
  /** Depth in metres at which water reaches the deepest color band (default `8.0`). */
  readonly maxDepthMeters?: number;
  /** Number of concentric animated shoreline foam rings (`1..6`, default `3`). */
  readonly shoreFoamRings?: number;
  /** Shoreline foam ring band width in metres (default `1.8`). */
  readonly shoreFoamWidth?: number;
  /** Geometric anime specular glint shape (default `"diamond"`). */
  readonly specularShape?: StylizedSpecularShape;
  /** Specular glint cutoff threshold in `(0, 1)` (default `0.78`). */
  readonly specularThreshold?: number;
  /** Number of view-parallax caustic layers (`1 | 2 | 3`, default `2`). */
  readonly parallaxCausticLayers?: 1 | 2 | 3;
  /** Parallax caustic intensity multiplier (default `0.55`). */
  readonly causticStrength?: number;
  /** Toon band edge feather width in `(0, 0.5]` (default `0.06`). */
  readonly celEdgeSharpness?: number;
  /** Stylized wave amplitude scale (default `1.0`). */
  readonly waveScale?: number;
}

export interface StylizedWaterConfig {
  readonly shallowColor: readonly [number, number, number];
  readonly midColor: readonly [number, number, number];
  readonly deepColor: readonly [number, number, number];
  readonly foamColor: readonly [number, number, number];
  readonly depthBands: number;
  readonly maxDepthMeters: number;
  readonly shoreFoamRings: number;
  readonly shoreFoamWidth: number;
  readonly specularShape: StylizedSpecularShape;
  readonly specularShapeIndex: number;
  readonly specularThreshold: number;
  readonly parallaxCausticLayers: 1 | 2 | 3;
  readonly causticStrength: number;
  readonly celEdgeSharpness: number;
  readonly waveScale: number;
}

const SPECULAR_SHAPE_INDEX: Readonly<Record<StylizedSpecularShape, number>> = {
  diamond: 0,
  star: 1,
  circle: 2,
  ribbon: 3
};

/** Validate and normalize `StylizedWaterOptions` into a resolved `StylizedWaterConfig`. */
export function resolveStylizedWaterConfig(options: StylizedWaterOptions = {}): StylizedWaterConfig {
  const shallowColor = assertRgb(options.shallowColor ?? [0.16, 0.84, 0.86], "resolveStylizedWaterConfig(shallowColor)");
  const midColor = assertRgb(options.midColor ?? [0.06, 0.48, 0.78], "resolveStylizedWaterConfig(midColor)");
  const deepColor = assertRgb(options.deepColor ?? [0.02, 0.16, 0.42], "resolveStylizedWaterConfig(deepColor)");
  const foamColor = assertRgb(options.foamColor ?? [0.97, 0.99, 1.0], "resolveStylizedWaterConfig(foamColor)");

  const depthBands = options.depthBands ?? 4;
  if (!Number.isInteger(depthBands) || depthBands < 2 || depthBands > 8) {
    throw new RangeError("resolveStylizedWaterConfig: depthBands must be an integer in [2, 8]");
  }
  const maxDepthMeters = options.maxDepthMeters ?? 8.0;
  if (!Number.isFinite(maxDepthMeters) || maxDepthMeters <= 0) {
    throw new RangeError("resolveStylizedWaterConfig: maxDepthMeters must be finite and > 0");
  }
  const shoreFoamRings = options.shoreFoamRings ?? 3;
  if (!Number.isInteger(shoreFoamRings) || shoreFoamRings < 1 || shoreFoamRings > 6) {
    throw new RangeError("resolveStylizedWaterConfig: shoreFoamRings must be an integer in [1, 6]");
  }
  const shoreFoamWidth = options.shoreFoamWidth ?? 1.8;
  if (!Number.isFinite(shoreFoamWidth) || shoreFoamWidth <= 0) {
    throw new RangeError("resolveStylizedWaterConfig: shoreFoamWidth must be finite and > 0");
  }
  const specularShape = options.specularShape ?? "diamond";
  if (!(specularShape in SPECULAR_SHAPE_INDEX)) {
    throw new RangeError(`resolveStylizedWaterConfig: invalid specularShape "${String(specularShape)}"`);
  }
  const specularThreshold = options.specularThreshold ?? 0.78;
  if (!Number.isFinite(specularThreshold) || specularThreshold <= 0 || specularThreshold >= 1) {
    throw new RangeError("resolveStylizedWaterConfig: specularThreshold must be finite in (0, 1)");
  }
  const parallaxCausticLayers = options.parallaxCausticLayers ?? 2;
  if (parallaxCausticLayers !== 1 && parallaxCausticLayers !== 2 && parallaxCausticLayers !== 3) {
    throw new RangeError("resolveStylizedWaterConfig: parallaxCausticLayers must be 1, 2, or 3");
  }
  const causticStrength = options.causticStrength ?? 0.55;
  if (!Number.isFinite(causticStrength) || causticStrength < 0) {
    throw new RangeError("resolveStylizedWaterConfig: causticStrength must be finite and >= 0");
  }
  const celEdgeSharpness = options.celEdgeSharpness ?? 0.06;
  if (!Number.isFinite(celEdgeSharpness) || celEdgeSharpness <= 0 || celEdgeSharpness > 0.5) {
    throw new RangeError("resolveStylizedWaterConfig: celEdgeSharpness must be finite in (0, 0.5]");
  }
  const waveScale = options.waveScale ?? 1.0;
  if (!Number.isFinite(waveScale) || waveScale < 0) {
    throw new RangeError("resolveStylizedWaterConfig: waveScale must be finite and >= 0");
  }

  return {
    shallowColor,
    midColor,
    deepColor,
    foamColor,
    depthBands,
    maxDepthMeters,
    shoreFoamRings,
    shoreFoamWidth,
    specularShape,
    specularShapeIndex: SPECULAR_SHAPE_INDEX[specularShape],
    specularThreshold,
    parallaxCausticLayers,
    causticStrength,
    celEdgeSharpness,
    waveScale
  };
}

export interface StylizedWaterBandSample {
  /** Quantized depth band index in `0 .. depthBands - 1`. */
  readonly bandIndex: number;
  /** Quantized normalized depth in `[0, 1]`. */
  readonly quantizedDepth: number;
  /** Resolved RGB cel water body color before foam/specular. */
  readonly bodyColor: readonly [number, number, number];
  /** Animated concentric shoreline foam ring mask in `[0, 1]`. */
  readonly shoreFoamMask: number;
}

/**
 * Pure CPU reference evaluator for stylized water quantized depth bands and
 * animated concentric shoreline foam rings.
 */
export function evaluateStylizedWaterBand(
  depthMeters: number,
  config: StylizedWaterConfig,
  timeSeconds = 0
): StylizedWaterBandSample {
  if (!Number.isFinite(depthMeters) || depthMeters < 0) {
    throw new RangeError("evaluateStylizedWaterBand: depthMeters must be finite and >= 0");
  }
  if (!Number.isFinite(timeSeconds)) {
    throw new RangeError("evaluateStylizedWaterBand: timeSeconds must be finite");
  }

  const normDepth = clamp(depthMeters / config.maxDepthMeters, 0, 1);
  const bandIndex = Math.min(config.depthBands - 1, Math.floor(normDepth * config.depthBands));
  const quantizedDepth = bandIndex / Math.max(1, config.depthBands - 1);

  let r: number;
  let g: number;
  let b: number;
  if (quantizedDepth <= 0.5) {
    const t = quantizedDepth * 2;
    r = lerp(config.shallowColor[0], config.midColor[0], t);
    g = lerp(config.shallowColor[1], config.midColor[1], t);
    b = lerp(config.shallowColor[2], config.midColor[2], t);
  } else {
    const t = (quantizedDepth - 0.5) * 2;
    r = lerp(config.midColor[0], config.deepColor[0], t);
    g = lerp(config.midColor[1], config.deepColor[1], t);
    b = lerp(config.midColor[2], config.deepColor[2], t);
  }

  // Concentric animated shore foam rings within `shoreFoamWidth`.
  let shoreFoamMask = 0;
  if (depthMeters < config.shoreFoamWidth) {
    const shoreT = depthMeters / config.shoreFoamWidth;
    const phase = shoreT * config.shoreFoamRings - timeSeconds * 0.45;
    const frac = phase - Math.floor(phase);
    const ringBand = smoothstep(0.18, 0.24, frac) * (1 - smoothstep(0.46, 0.52, frac));
    const contactLine = 1 - smoothstep(0.04, 0.14, shoreT);
    const falloff = 1 - smoothstep(0.75, 1.0, shoreT);
    shoreFoamMask = clamp(Math.max(contactLine, ringBand * falloff), 0, 1);
  }

  return {
    bandIndex,
    quantizedDepth,
    bodyColor: [r, g, b],
    shoreFoamMask
  };
}

export interface StylizedWaterUniformValues {
  readonly u_shallowColor: Float32Array;
  readonly u_midColor: Float32Array;
  readonly u_deepColor: Float32Array;
  readonly u_foamColor: Float32Array;
  readonly u_stylizedParams0: Float32Array;
  readonly u_stylizedParams1: Float32Array;
  readonly u_time: number;
}

/** Pack resolved `StylizedWaterConfig` into typed uniform values for WebGL2 & WebGPU. */
export function packStylizedWaterUniforms(
  config: StylizedWaterConfig,
  timeSeconds: number
): StylizedWaterUniformValues {
  const t = Number.isFinite(timeSeconds) ? timeSeconds : 0;
  return {
    u_shallowColor: Float32Array.from(config.shallowColor),
    u_midColor: Float32Array.from(config.midColor),
    u_deepColor: Float32Array.from(config.deepColor),
    u_foamColor: Float32Array.from(config.foamColor),
    u_stylizedParams0: Float32Array.from([
      config.depthBands,
      config.maxDepthMeters,
      config.shoreFoamRings,
      config.shoreFoamWidth
    ]),
    u_stylizedParams1: Float32Array.from([
      config.specularShapeIndex,
      config.specularThreshold,
      config.parallaxCausticLayers,
      config.causticStrength
    ]),
    u_time: t
  };
}

const STYLIZED_WATER_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_modelMatrix", kind: "mat4" },
  { name: "u_viewProjection", kind: "mat4" },
  { name: "u_cameraPosition", kind: "vec3" },
  { name: "u_sunDirection", kind: "vec3" },
  { name: "u_sunColor", kind: "vec3" },
  { name: "u_shallowColor", kind: "vec3" },
  { name: "u_midColor", kind: "vec3" },
  { name: "u_deepColor", kind: "vec3" },
  { name: "u_foamColor", kind: "vec3" },
  { name: "u_stylizedParams0", kind: "vec4" },
  { name: "u_stylizedParams1", kind: "vec4" },
  { name: "u_stylizedParams2", kind: "vec4" },
  { name: "u_time", kind: "float" }
];

const STYLIZED_WATER_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// aura64.water.stylized — anime/cel Uber stylized water surface.
in vec3 a_position;
in float a_shoreDepth;

uniform mat4 u_modelMatrix;
uniform mat4 u_viewProjection;
uniform vec4 u_stylizedParams2; // [celEdgeSharpness, waveScale, waterHeight, pad]
uniform float u_time;

out vec3 v_worldPos;
out vec2 v_xz;
out float v_shoreDepth;
out vec3 v_normal;

void main() {
  vec4 baseWorld = u_modelMatrix * vec4(a_position, 1.0);
  vec2 xz = baseWorld.xz;
  float amp = max(u_stylizedParams2.y, 0.0) * 0.14;
  float w1 = sin(xz.x * 0.85 + xz.y * 0.45 + u_time * 1.9);
  float w2 = cos(xz.x * 0.55 - xz.y * 0.95 - u_time * 1.5);
  float dispY = (w1 * 0.65 + w2 * 0.35) * amp;
  float dhdx = (0.85 * 0.65 * cos(xz.x * 0.85 + xz.y * 0.45 + u_time * 1.9)
              - 0.55 * 0.35 * sin(xz.x * 0.55 - xz.y * 0.95 - u_time * 1.5)) * amp;
  float dhdz = (0.45 * 0.65 * cos(xz.x * 0.85 + xz.y * 0.45 + u_time * 1.9)
              + 0.95 * 0.35 * sin(xz.x * 0.55 - xz.y * 0.95 - u_time * 1.5)) * amp;

  vec3 wp = vec3(baseWorld.x, baseWorld.y + u_stylizedParams2.z + dispY, baseWorld.z);
  v_worldPos = wp;
  v_xz = xz;
  v_shoreDepth = a_shoreDepth;
  v_normal = normalize(vec3(-dhdx, 1.0, -dhdz));
  gl_Position = u_viewProjection * vec4(wp, 1.0);
}
`;

const STYLIZED_WATER_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// aura64.water.stylized — shore foam rings, crisp specular shapes, quantized depth bands & parallax caustics.
in vec3 v_worldPos;
in vec2 v_xz;
in float v_shoreDepth;
in vec3 v_normal;
out vec4 o_color;

uniform vec3 u_cameraPosition;
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_shallowColor;
uniform vec3 u_midColor;
uniform vec3 u_deepColor;
uniform vec3 u_foamColor;
uniform vec4 u_stylizedParams0; // [depthBands, maxDepthMeters, shoreFoamRings, shoreFoamWidth]
uniform vec4 u_stylizedParams1; // [specularShapeIndex, specularThreshold, parallaxCausticLayers, causticStrength]
uniform vec4 u_stylizedParams2; // [celEdgeSharpness, waveScale, waterHeight, pad]
uniform float u_time;

vec2 a3dStyleHash2(vec2 p) {
  vec2 q = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(q) * 43758.5453);
}

float a3dStyleVoronoiEdge(vec2 p, float t) {
  vec2 ip = floor(p);
  vec2 fp = fract(p);
  float d1 = 8.0;
  float d2 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 rnd = a3dStyleHash2(ip + g);
      vec2 cellPt = g + 0.5 + 0.42 * sin(t * 1.2 + rnd * 6.2831853);
      float d = length(cellPt - fp);
      if (d < d1) {
        d2 = d1;
        d1 = d;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  return 1.0 - smoothstep(0.02, 0.14, d2 - d1);
}

float a3dStyleSpecularShape(vec2 cellUv, float shapeIdx) {
  vec2 p = abs(cellUv - vec2(0.5)) * 2.0;
  if (shapeIdx < 0.5) {
    // Diamond sparkle
    return 1.0 - smoothstep(0.55, 0.65, p.x + p.y);
  } else if (shapeIdx < 1.5) {
    // 4-point anime star sparkle
    float crossArm = min(p.x * 2.6 + p.y * 0.45, p.y * 2.6 + p.x * 0.45);
    return 1.0 - smoothstep(0.55, 0.68, crossArm);
  } else if (shapeIdx < 2.5) {
    // Crisp circular droplet glint
    return 1.0 - smoothstep(0.45, 0.54, length(p));
  }
  // Stylized ribbon streak
  return 1.0 - smoothstep(0.28, 0.36, p.y + p.x * 0.15);
}

void main() {
  // Compute derivatives before any discard for cross-backend uniformity.
  vec2 gradX = dFdx(v_xz);
  vec2 gradY = dFdy(v_xz);
  float aaScale = clamp(length(gradX) + length(gradY), 0.001, 0.5);
  if (v_shoreDepth < 0.0) discard;

  float depthBands = max(u_stylizedParams0.x, 2.0);
  float maxDepth = max(u_stylizedParams0.y, 0.25);
  float foamRings = max(u_stylizedParams0.z, 1.0);
  float foamWidth = max(u_stylizedParams0.w, 0.1);
  float edgeSharp = clamp(u_stylizedParams2.x, 0.01, 0.45);

  // 1. Quantized toon depth color bands
  float normDepth = clamp(v_shoreDepth / maxDepth, 0.0, 1.0);
  float scaledBand = normDepth * (depthBands - 1.0);
  float bandLo = floor(scaledBand);
  float bandFrac = smoothstep(0.5 - edgeSharp, 0.5 + edgeSharp, fract(scaledBand));
  float qDepth = clamp((bandLo + bandFrac) / max(1.0, depthBands - 1.0), 0.0, 1.0);
  vec3 shallowToMid = mix(u_shallowColor, u_midColor, clamp(qDepth * 2.0, 0.0, 1.0));
  vec3 bodyCol = mix(shallowToMid, u_deepColor, clamp((qDepth - 0.5) * 2.0, 0.0, 1.0));

  vec3 N = normalize(v_normal);
  vec3 V = normalize(u_cameraPosition - v_worldPos);
  vec3 L = normalize(u_sunDirection);
  vec3 H = normalize(L + V);

  // 2. Multi-layer view-parallax Voronoi caustics
  float causticStrength = max(u_stylizedParams1.w, 0.0);
  int layerCount = int(clamp(floor(u_stylizedParams1.z + 0.5), 1.0, 3.0));
  vec2 viewParallax = V.xz / max(abs(V.y), 0.35);
  float causticAccum = 0.0;
  for (int l = 0; l < 3; l++) {
    if (l >= layerCount) break;
    float lf = float(l + 1);
    vec2 pUv = (v_xz - viewParallax * (0.28 * lf)) * (0.62 + 0.34 * lf) + vec2(u_time * 0.14 * lf, -u_time * 0.11 * lf);
    causticAccum += a3dStyleVoronoiEdge(pUv, u_time + lf * 1.7) * (1.0 / lf);
  }
  float depthCausticFade = 1.0 - smoothstep(0.25, 0.95, normDepth);
  float crispCaustic = smoothstep(0.32, 0.44, causticAccum) * depthCausticFade;
  bodyCol += u_foamColor * u_sunColor * crispCaustic * causticStrength * 0.45;

  // 3. Animated concentric shoreline foam rings with organic wobble
  float wobble = 0.16 * sin(v_xz.x * 2.1 + u_time * 1.8) * cos(v_xz.y * 1.9 - u_time * 1.4);
  float shoreT = clamp((v_shoreDepth + wobble * 0.25) / foamWidth, 0.0, 1.0);
  float ringPhase = fract(shoreT * foamRings - u_time * 0.45);
  float ringMask = smoothstep(0.18, 0.24, ringPhase) * (1.0 - smoothstep(0.46, 0.52, ringPhase));
  float contactMask = 1.0 - smoothstep(0.04, 0.12 + aaScale * 0.08, shoreT);
  float shoreMask = clamp(max(contactMask, ringMask * (1.0 - smoothstep(0.72, 1.0, shoreT))), 0.0, 1.0);

  // 4. Crisp geometric anime specular shapes
  float ndh = max(dot(N, H), 0.0);
  float specEnvelope = smoothstep(u_stylizedParams1.y, min(0.995, u_stylizedParams1.y + 0.12), ndh);
  vec2 sparkleGrid = fract(v_xz * 1.45 + vec2(u_time * 0.22, -u_time * 0.18));
  float shapeMask = a3dStyleSpecularShape(sparkleGrid, u_stylizedParams1.x);
  float crispSpec = smoothstep(0.35, 0.45, specEnvelope * (0.45 + 0.95 * shapeMask));

  // Stylized Fresnel cel rim
  float rim = smoothstep(0.62, 0.72, pow(1.0 - max(dot(N, V), 0.0), 3.0));
  vec3 col = mix(bodyCol, u_foamColor, clamp(shoreMask + rim * 0.18, 0.0, 1.0));
  col += u_sunColor * u_foamColor * crispSpec * 0.95;

  o_color = vec4(col, 0.95);
}
`;

const STYLIZED_WATER_VARYINGS_WGSL = /* wgsl */ `
struct StylizedWaterVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) xz: vec2<f32>,
  @location(2) shoreDepth: f32,
  @location(3) normal: vec3<f32>,
};`;

const STYLIZED_WATER_VERT_WGSL = /* wgsl */ `
// aura64.water.stylized — WGSL twin.
/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}
${STYLIZED_WATER_VARYINGS_WGSL}

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_shoreDepth: f32
) -> StylizedWaterVarying {
  var out: StylizedWaterVarying;
  let baseWorld = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  let xz = baseWorld.xz;
  let amp = max(aura.u_stylizedParams2.y, 0.0) * 0.14;
  let w1 = sin(xz.x * 0.85 + xz.y * 0.45 + aura.u_time * 1.9);
  let w2 = cos(xz.x * 0.55 - xz.y * 0.95 - aura.u_time * 1.5);
  let dispY = (w1 * 0.65 + w2 * 0.35) * amp;
  let dhdx = (0.85 * 0.65 * cos(xz.x * 0.85 + xz.y * 0.45 + aura.u_time * 1.9)
            - 0.55 * 0.35 * sin(xz.x * 0.55 - xz.y * 0.95 - aura.u_time * 1.5)) * amp;
  let dhdz = (0.45 * 0.65 * cos(xz.x * 0.85 + xz.y * 0.45 + aura.u_time * 1.9)
            + 0.95 * 0.35 * sin(xz.x * 0.55 - xz.y * 0.95 - aura.u_time * 1.5)) * amp;

  let wp = vec3<f32>(baseWorld.x, baseWorld.y + aura.u_stylizedParams2.z + dispY, baseWorld.z);
  out.worldPos = wp;
  out.xz = xz;
  out.shoreDepth = a_shoreDepth;
  out.normal = normalize(vec3<f32>(-dhdx, 1.0, -dhdz));
  let clip = aura.u_viewProjection * vec4<f32>(wp, 1.0);
  out.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  return out;
}
`;

const STYLIZED_WATER_FRAG_WGSL = /* wgsl */ `
// aura64.water.stylized — WGSL twin.
/* @aura3d-bindings */
${STYLIZED_WATER_VARYINGS_WGSL}

fn a3dStyleHash2(p: vec2<f32>) -> vec2<f32> {
  let q = vec2<f32>(dot(p, vec2<f32>(127.1, 311.7)), dot(p, vec2<f32>(269.5, 183.3)));
  return fract(sin(q) * 43758.5453);
}

fn a3dStyleVoronoiEdge(p: vec2<f32>, t: f32) -> f32 {
  let ip = floor(p);
  let fp = fract(p);
  var d1 = 8.0;
  var d2 = 8.0;
  for (var j = -1; j <= 1; j = j + 1) {
    for (var i = -1; i <= 1; i = i + 1) {
      let g = vec2<f32>(f32(i), f32(j));
      let rnd = a3dStyleHash2(ip + g);
      let cellPt = g + vec2<f32>(0.5) + 0.42 * sin(vec2<f32>(t * 1.2) + rnd * 6.2831853);
      let d = length(cellPt - fp);
      if (d < d1) {
        d2 = d1;
        d1 = d;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  return 1.0 - smoothstep(0.02, 0.14, d2 - d1);
}

fn a3dStyleSpecularShape(cellUv: vec2<f32>, shapeIdx: f32) -> f32 {
  let p = abs(cellUv - vec2<f32>(0.5)) * 2.0;
  if (shapeIdx < 0.5) {
    return 1.0 - smoothstep(0.55, 0.65, p.x + p.y);
  } else if (shapeIdx < 1.5) {
    let crossArm = min(p.x * 2.6 + p.y * 0.45, p.y * 2.6 + p.x * 0.45);
    return 1.0 - smoothstep(0.55, 0.68, crossArm);
  } else if (shapeIdx < 2.5) {
    return 1.0 - smoothstep(0.45, 0.54, length(p));
  }
  return 1.0 - smoothstep(0.28, 0.36, p.y + p.x * 0.15);
}

@fragment fn fs_main(vIn: StylizedWaterVarying) -> @location(0) vec4<f32> {
  let gradX = dpdx(vIn.xz);
  let gradY = dpdy(vIn.xz);
  let aaScale = clamp(length(gradX) + length(gradY), 0.001, 0.5);
  if (vIn.shoreDepth < 0.0) { discard; }

  let depthBands = max(aura.u_stylizedParams0.x, 2.0);
  let maxDepth = max(aura.u_stylizedParams0.y, 0.25);
  let foamRings = max(aura.u_stylizedParams0.z, 1.0);
  let foamWidth = max(aura.u_stylizedParams0.w, 0.1);
  let edgeSharp = clamp(aura.u_stylizedParams2.x, 0.01, 0.45);

  let normDepth = clamp(vIn.shoreDepth / maxDepth, 0.0, 1.0);
  let scaledBand = normDepth * (depthBands - 1.0);
  let bandLo = floor(scaledBand);
  let bandFrac = smoothstep(0.5 - edgeSharp, 0.5 + edgeSharp, fract(scaledBand));
  let qDepth = clamp((bandLo + bandFrac) / max(1.0, depthBands - 1.0), 0.0, 1.0);
  let shallowToMid = mix(aura.u_shallowColor, aura.u_midColor, clamp(qDepth * 2.0, 0.0, 1.0));
  var bodyCol = mix(shallowToMid, aura.u_deepColor, clamp((qDepth - 0.5) * 2.0, 0.0, 1.0));

  let N = normalize(vIn.normal);
  let V = normalize(aura.u_cameraPosition - vIn.worldPos);
  let L = normalize(aura.u_sunDirection);
  let H = normalize(L + V);

  let causticStrength = max(aura.u_stylizedParams1.w, 0.0);
  let layerCount = i32(clamp(floor(aura.u_stylizedParams1.z + 0.5), 1.0, 3.0));
  let viewParallax = V.xz / max(abs(V.y), 0.35);
  var causticAccum = 0.0;
  for (var l = 0; l < 3; l = l + 1) {
    if (l >= layerCount) { break; }
    let lf = f32(l + 1);
    let pUv = (vIn.xz - viewParallax * (0.28 * lf)) * (0.62 + 0.34 * lf) + vec2<f32>(aura.u_time * 0.14 * lf, -aura.u_time * 0.11 * lf);
    causticAccum = causticAccum + a3dStyleVoronoiEdge(pUv, aura.u_time + lf * 1.7) * (1.0 / lf);
  }
  let depthCausticFade = 1.0 - smoothstep(0.25, 0.95, normDepth);
  let crispCaustic = smoothstep(0.32, 0.44, causticAccum) * depthCausticFade;
  bodyCol = bodyCol + aura.u_foamColor * aura.u_sunColor * crispCaustic * causticStrength * 0.45;

  let wobble = 0.16 * sin(vIn.xz.x * 2.1 + aura.u_time * 1.8) * cos(vIn.xz.y * 1.9 - aura.u_time * 1.4);
  let shoreT = clamp((vIn.shoreDepth + wobble * 0.25) / foamWidth, 0.0, 1.0);
  let ringPhase = fract(shoreT * foamRings - aura.u_time * 0.45);
  let ringMask = smoothstep(0.18, 0.24, ringPhase) * (1.0 - smoothstep(0.46, 0.52, ringPhase));
  let contactMask = 1.0 - smoothstep(0.04, 0.12 + aaScale * 0.08, shoreT);
  let shoreMask = clamp(max(contactMask, ringMask * (1.0 - smoothstep(0.72, 1.0, shoreT))), 0.0, 1.0);

  let ndh = max(dot(N, H), 0.0);
  let specEnvelope = smoothstep(aura.u_stylizedParams1.y, min(0.995, aura.u_stylizedParams1.y + 0.12), ndh);
  let sparkleGrid = fract(vIn.xz * 1.45 + vec2<f32>(aura.u_time * 0.22, -aura.u_time * 0.18));
  let shapeMask = a3dStyleSpecularShape(sparkleGrid, aura.u_stylizedParams1.x);
  let crispSpec = smoothstep(0.35, 0.45, specEnvelope * (0.45 + 0.95 * shapeMask));

  let rim = smoothstep(0.62, 0.72, pow(1.0 - max(dot(N, V), 0.0), 3.0));
  var col = mix(bodyCol, aura.u_foamColor, clamp(shoreMask + rim * 0.18, 0.0, 1.0));
  col = col + aura.u_sunColor * aura.u_foamColor * crispSpec * 0.95;

  return vec4<f32>(col, 0.95);
}
`;

/**
 * Dual WebGL2 (GLSL ES 3.00) + WebGPU (WGSL) `ShaderSources` for anime/cel
 * Uber Stylized Water (`mode: "stylized"`).
 */
export function createStylizedWaterShaderSources(options: { readonly label?: string } = {}): ShaderSources {
  return {
    label: options.label ?? "aura64-stylized-water",
    marker: "aura64.water.stylized",
    vertex: STYLIZED_WATER_VERT_GLSL,
    fragment: STYLIZED_WATER_FRAG_GLSL,
    webgpu: {
      vertex: STYLIZED_WATER_VERT_WGSL,
      fragment: STYLIZED_WATER_FRAG_WGSL
    },
    portableBindings: STYLIZED_WATER_BINDINGS
  };
}

/* ========================================================================= */
/* 2. 3D Volumetric Backlit Waterfall (`VolumetricWaterfallSystem`)          */
/* ========================================================================= */

export interface VolumetricWaterfallOptions {
  /** Curtain width in metres (default `5.0`). */
  readonly width?: number;
  /** Vertical drop height in metres (default `12.0`). */
  readonly height?: number;
  /** Volumetric mist & spray plume depth in metres (default `3.5`). */
  readonly depth?: number;
  /** Descending cascade speed multiplier (default `1.4`). */
  readonly flowSpeed?: number;
  /** Enable 3D raymarched volumetric mist & vapor curtain (default `true`). */
  readonly volumetricMist?: boolean;
  /** Enable Henyey-Greenstein sunlit-backscatter spray plumes (default `true`). */
  readonly backlitSpray?: boolean;
  /** Enable cascaded shadow-map self-lighting & receiver shadowing (default `true`). */
  readonly shadowReceivers?: boolean;
  /** Depth-soft scene intersection fade distance in metres (default `1.6`). */
  readonly depthSoftFade?: number;
  /** Raymarch step count through the 3D vapor volume (`8..64`, default `24`). */
  readonly raymarchSteps?: number;
  /** Henyey-Greenstein forward scattering anisotropy `g ∈ (-0.95, 0.95)` (default `0.62`). */
  readonly backscatterAnisotropy?: number;
  /** Base volumetric vapor density multiplier (default `0.85`). */
  readonly mistDensity?: number;
  readonly waterColor?: readonly [number, number, number];
  readonly foamColor?: readonly [number, number, number];
  readonly mistTint?: readonly [number, number, number];
}

export interface VolumetricWaterfallGeometryData {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
  readonly vertexCount: number;
  readonly triangleCount: number;
}

export interface VolumetricWaterfallSpraySample {
  readonly density: number;
  readonly transmittance: number;
  readonly phaseGain: number;
  readonly shadowFactor: number;
  readonly backlitRadiance: readonly [number, number, number];
}

const VOLUMETRIC_WATERFALL_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_modelMatrix", kind: "mat4" },
  { name: "u_invModelMatrix", kind: "mat4" },
  { name: "u_viewProjection", kind: "mat4" },
  { name: "u_lightViewProjection", kind: "mat4" },
  { name: "u_cameraPosition", kind: "vec3" },
  { name: "u_sunDirection", kind: "vec3" },
  { name: "u_sunColor", kind: "vec3" },
  { name: "u_skyColor", kind: "vec3" },
  { name: "u_waterColor", kind: "vec3" },
  { name: "u_foamColor", kind: "vec3" },
  { name: "u_mistTint", kind: "vec3" },
  { name: "u_volumeBounds", kind: "vec4" },
  { name: "u_volumetricFlags", kind: "vec4" },
  { name: "u_scatterParams", kind: "vec4" },
  { name: "u_viewportFar", kind: "vec4" },
  { name: "u_sceneDepth", kind: "texture2d" },
  { name: "u_shadowMap", kind: "texture2d" },
  { name: "u_time", kind: "float" }
];

const VOLUMETRIC_WATERFALL_VERT_GLSL = /* glsl */ `#version 300 es
precision highp float;
// aura64.waterfall.volumetric — 3D raymarched vapor curtain, cascaded shadow self-lighting & sunlit backlit spray.
in vec3 a_position;
in vec3 a_normal;
in vec2 a_uv;

uniform mat4 u_modelMatrix;
uniform mat4 u_viewProjection;

out vec3 v_worldPos;
out vec3 v_localPos;
out vec3 v_normal;
out vec2 v_uv;

void main() {
  vec4 world4 = u_modelMatrix * vec4(a_position, 1.0);
  v_worldPos = world4.xyz;
  v_localPos = a_position;
  v_normal = normalize(mat3(u_modelMatrix) * a_normal);
  v_uv = a_uv;
  gl_Position = u_viewProjection * world4;
}
`;

const VOLUMETRIC_WATERFALL_FRAG_GLSL = /* glsl */ `#version 300 es
precision highp float;
// aura64.waterfall.volumetric — raymarched 3D vapor + shadow-map self-lighting + depth-soft sunlit backscatter.
in vec3 v_worldPos;
in vec3 v_localPos;
in vec3 v_normal;
in vec2 v_uv;
out vec4 o_color;

uniform mat4 u_modelMatrix;
uniform mat4 u_invModelMatrix;
uniform vec3 u_cameraPosition;
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_skyColor;
uniform vec3 u_waterColor;
uniform vec3 u_foamColor;
uniform vec3 u_mistTint;
uniform mat4 u_lightViewProjection;
uniform vec4 u_volumeBounds;    // [width, height, depth, flowSpeed]
uniform vec4 u_volumetricFlags; // [volumetricMist, backlitSpray, shadowReceivers, depthSoftFade]
uniform vec4 u_scatterParams;   // [mistDensity, backscatterAnisotropy, raymarchSteps, nearPlane]
uniform vec4 u_viewportFar;     // [viewportW, viewportH, farPlane, cascadeBias]
uniform highp sampler2D u_sceneDepth;
uniform highp sampler2D u_shadowMap;
uniform float u_time;

float a3dVolHash(vec3 p) {
  vec3 q = fract(p * 0.1031);
  q += dot(q, q.yzx + vec3(33.33));
  return fract((q.x + q.y) * q.z);
}

float a3dVolNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (vec3(3.0) - 2.0 * f);
  float n000 = a3dVolHash(i + vec3(0.0, 0.0, 0.0));
  float n100 = a3dVolHash(i + vec3(1.0, 0.0, 0.0));
  float n010 = a3dVolHash(i + vec3(0.0, 1.0, 0.0));
  float n110 = a3dVolHash(i + vec3(1.0, 1.0, 0.0));
  float n001 = a3dVolHash(i + vec3(0.0, 0.0, 1.0));
  float n101 = a3dVolHash(i + vec3(1.0, 0.0, 1.0));
  float n011 = a3dVolHash(i + vec3(0.0, 1.0, 1.0));
  float n111 = a3dVolHash(i + vec3(1.0, 1.0, 1.0));
  float nx00 = mix(n000, n100, u.x);
  float nx10 = mix(n010, n110, u.x);
  float nx01 = mix(n001, n101, u.x);
  float nx11 = mix(n011, n111, u.x);
  return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
}

float a3dVolWaterfallDensity(vec3 localP, vec3 dims, float speed, float t) {
  vec3 uvw = vec3(
    localP.x / max(dims.x, 0.1) + 0.5,
    localP.y / max(dims.y, 0.1),
    localP.z / max(dims.z, 0.1)
  );
  if (min(uvw.x, min(uvw.y, uvw.z)) < 0.0 || max(uvw.x, max(uvw.y, uvw.z)) > 1.0) return 0.0;

  float drop = 1.0 - uvw.y;
  float curtainCenterZ = 0.22 + 0.42 * sqrt(max(drop, 0.0));
  float zDist = abs(uvw.z - curtainCenterZ);
  float edgeX = smoothstep(0.0, 0.16, uvw.x) * smoothstep(1.0, 0.84, uvw.x);
  float coreSheet = exp(-pow(zDist / 0.18, 2.0)) * edgeX;

  // Expanding plunge-pool mist & spray billow toward the base (uvw.y -> 0)
  float basePlume = (1.0 - smoothstep(0.0, 0.42, uvw.y)) * exp(-pow((uvw.z - 0.55) / 0.42, 2.0)) * edgeX;

  vec3 scrollP = vec3(uvw.x * 5.2, uvw.y * 3.4 + t * speed * 1.45, uvw.z * 4.5 - t * speed * 0.35);
  float fbm = 0.58 * a3dVolNoise3(scrollP) + 0.28 * a3dVolNoise3(scrollP * 2.15 + vec3(4.1, 1.7, 2.9))
            + 0.14 * a3dVolNoise3(scrollP * 4.2 - vec3(1.3, 5.2, 3.1));
  float mistEnable = step(0.5, u_volumetricFlags.x);
  return max(0.0, (coreSheet * (0.45 + 0.85 * fbm) + basePlume * mistEnable * (0.35 + 0.95 * fbm)) * u_scatterParams.x);
}

float a3dVolPhaseHG(float cosTheta, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (12.5663706 * pow(max(0.04, 1.0 + g2 - 2.0 * g * cosTheta), 1.5));
}

float a3dVolLinearDepth(float rawD, float nearP, float farP) {
  float z = rawD * 2.0 - 1.0;
  return (2.0 * nearP * farP) / max(1e-4, farP + nearP - z * (farP - nearP));
}

vec2 a3dRayBoxIntersect(vec3 ro, vec3 rd, vec3 bMin, vec3 bMax) {
  vec3 invRd = vec3(1.0) / (rd + vec3(1e-6));
  vec3 t0 = (bMin - ro) * invRd;
  vec3 t1 = (bMax - ro) * invRd;
  vec3 tMin = min(t0, t1);
  vec3 tMax = max(t0, t1);
  return vec2(max(max(tMin.x, tMin.y), tMin.z), min(min(tMax.x, tMax.y), tMax.z));
}

float a3dSampleShadowCascade(vec3 worldPos) {
  if (u_volumetricFlags.z < 0.5) return 1.0;
  vec4 lightClip = u_lightViewProjection * vec4(worldPos, 1.0);
  if (lightClip.w <= 1e-4) return 1.0;
  vec3 proj = (lightClip.xyz / lightClip.w) * 0.5 + vec3(0.5);
  if (min(proj.x, proj.y) < 0.0 || max(proj.x, proj.y) > 1.0 || proj.z > 1.0) return 1.0;
  float stored = textureLod(u_shadowMap, proj.xy, 0.0).r;
  float bias = max(u_viewportFar.w, 0.0015);
  return smoothstep(proj.z - bias * 2.0, proj.z + bias, stored);
}

void main() {
  vec3 dims = max(u_volumeBounds.xyz, vec3(0.25));
  vec3 bMin = vec3(-0.5 * dims.x, 0.0, 0.0);
  vec3 bMax = vec3(0.5 * dims.x, dims.y, dims.z);

  vec3 localCam = (u_invModelMatrix * vec4(u_cameraPosition, 1.0)).xyz;
  vec3 localDir = normalize(v_localPos - localCam);
  vec2 hit = a3dRayBoxIntersect(localCam, localDir, bMin, bMax);
  float tStart = max(0.0, hit.x);
  float tEnd = hit.y;
  if (tEnd <= tStart) discard;

  vec3 worldDir = normalize(v_worldPos - u_cameraPosition);
  vec3 sunDir = normalize(u_sunDirection);
  vec3 localSun = normalize(mat3(u_invModelMatrix) * sunDir);

  int steps = int(clamp(floor(u_scatterParams.z + 0.5), 8.0, 48.0));
  float stepLen = (tEnd - tStart) / float(steps);
  float cosTheta = clamp(dot(worldDir, sunDir), -1.0, 1.0);
  float phase = u_volumetricFlags.y > 0.5
    ? mix(0.25, a3dVolPhaseHG(cosTheta, clamp(u_scatterParams.y, -0.9, 0.92)) * 3.8, 0.85)
    : 0.35;

  float transmittance = 1.0;
  vec3 accumRadiance = vec3(0.0);

  for (int i = 0; i < 48; i++) {
    if (i >= steps || transmittance < 0.02) break;
    float tCur = tStart + (float(i) + 0.5) * stepLen;
    vec3 lp = localCam + localDir * tCur;
    float density = a3dVolWaterfallDensity(lp, dims, u_volumeBounds.w, u_time);
    if (density > 0.002) {
      // Self-shadowing light march + cascaded shadow-map receiver lookup
      float sunOcc = 0.0;
      for (int s = 1; s <= 3; s++) {
        sunOcc += a3dVolWaterfallDensity(lp + localSun * (float(s) * 0.45), dims, u_volumeBounds.w, u_time) * 0.45;
      }
      float selfLight = exp(-sunOcc * 1.35);
      vec3 wp = (u_modelMatrix * vec4(lp, 1.0)).xyz;
      float cascadeVis = a3dSampleShadowCascade(wp);
      float lightVis = selfLight * (0.28 + 0.72 * cascadeVis);

      float height01 = clamp(lp.y / dims.y, 0.0, 1.0);
      vec3 albedo = mix(u_mistTint, mix(u_waterColor, u_foamColor, 0.55 + 0.35 * density), smoothstep(0.08, 0.65, height01));
      vec3 direct = u_sunColor * lightVis * (0.42 + phase);
      vec3 ambient = u_skyColor * (0.35 + 0.3 * height01);
      float alphaStep = 1.0 - exp(-density * stepLen * 1.15);
      accumRadiance += transmittance * albedo * (direct + ambient) * alphaStep;
      transmittance *= (1.0 - alphaStep);
    }
  }

  // Depth-soft scene intersection fade
  vec2 screenUv = clamp(gl_FragCoord.xy / max(u_viewportFar.xy, vec2(1.0)), vec2(0.0), vec2(1.0));
  float rawSceneDepth = textureLod(u_sceneDepth, screenUv, 0.0).r;
  float sceneLin = a3dVolLinearDepth(rawSceneDepth, u_scatterParams.w, u_viewportFar.z);
  float fragLin = a3dVolLinearDepth(gl_FragCoord.z, u_scatterParams.w, u_viewportFar.z);
  float softRange = max(u_volumetricFlags.w, 0.05);
  float depthSoft = clamp((sceneLin - fragLin) / softRange, 0.0, 1.0);

  float finalAlpha = clamp((1.0 - transmittance) * depthSoft, 0.0, 0.96);
  if (finalAlpha < 0.01) discard;
  o_color = vec4(accumRadiance * depthSoft, finalAlpha);
}
`;

const VOLUMETRIC_WATERFALL_VARYINGS_WGSL = /* wgsl */ `
struct VolumetricWaterfallVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) localPos: vec3<f32>,
  @location(2) normal: vec3<f32>,
  @location(3) uv: vec2<f32>,
};`;

const VOLUMETRIC_WATERFALL_VERT_WGSL = /* wgsl */ `
// aura64.waterfall.volumetric — WGSL twin.
/* @aura3d-bindings */
${ZERO_TO_ONE_PROJECTION_WGSL}
${VOLUMETRIC_WATERFALL_VARYINGS_WGSL}

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> VolumetricWaterfallVarying {
  var out: VolumetricWaterfallVarying;
  let world4 = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  let m3 = mat3x3<f32>(
    aura.u_modelMatrix[0].xyz,
    aura.u_modelMatrix[1].xyz,
    aura.u_modelMatrix[2].xyz
  );
  out.worldPos = world4.xyz;
  out.localPos = a_position;
  out.normal = normalize(m3 * a_normal);
  out.uv = a_uv;
  let clip = aura.u_viewProjection * world4;
  out.position = vec4<f32>(clip.xy, ${rasterClipDepthWgsl("clip")}, clip.w);
  return out;
}
`;

const VOLUMETRIC_WATERFALL_FRAG_WGSL = /* wgsl */ `
// aura64.waterfall.volumetric — WGSL twin.
/* @aura3d-bindings */
${VOLUMETRIC_WATERFALL_VARYINGS_WGSL}

fn a3dVolHash(p: vec3<f32>) -> f32 {
  var q = fract(p * 0.1031);
  q = q + vec3<f32>(dot(q, q.yzx + vec3<f32>(33.33)));
  return fract((q.x + q.y) * q.z);
}

fn a3dVolNoise3(p: vec3<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec3<f32>(3.0) - 2.0 * f);
  let n000 = a3dVolHash(i + vec3<f32>(0.0, 0.0, 0.0));
  let n100 = a3dVolHash(i + vec3<f32>(1.0, 0.0, 0.0));
  let n010 = a3dVolHash(i + vec3<f32>(0.0, 1.0, 0.0));
  let n110 = a3dVolHash(i + vec3<f32>(1.0, 1.0, 0.0));
  let n001 = a3dVolHash(i + vec3<f32>(0.0, 0.0, 1.0));
  let n101 = a3dVolHash(i + vec3<f32>(1.0, 0.0, 1.0));
  let n011 = a3dVolHash(i + vec3<f32>(0.0, 1.0, 1.0));
  let n111 = a3dVolHash(i + vec3<f32>(1.0, 1.0, 1.0));
  let nx00 = mix(n000, n100, u.x);
  let nx10 = mix(n010, n110, u.x);
  let nx01 = mix(n001, n101, u.x);
  let nx11 = mix(n011, n111, u.x);
  return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
}

fn a3dVolWaterfallDensity(localP: vec3<f32>, dims: vec3<f32>, speed: f32, t: f32) -> f32 {
  let uvw = vec3<f32>(
    localP.x / max(dims.x, 0.1) + 0.5,
    localP.y / max(dims.y, 0.1),
    localP.z / max(dims.z, 0.1)
  );
  if (min(uvw.x, min(uvw.y, uvw.z)) < 0.0 || max(uvw.x, max(uvw.y, uvw.z)) > 1.0) { return 0.0; }

  let drop = 1.0 - uvw.y;
  let curtainCenterZ = 0.22 + 0.42 * sqrt(max(drop, 0.0));
  let zDist = abs(uvw.z - curtainCenterZ);
  let edgeX = smoothstep(0.0, 0.16, uvw.x) * smoothstep(1.0, 0.84, uvw.x);
  let coreSheet = exp(-pow(zDist / 0.18, 2.0)) * edgeX;
  let basePlume = (1.0 - smoothstep(0.0, 0.42, uvw.y)) * exp(-pow((uvw.z - 0.55) / 0.42, 2.0)) * edgeX;

  let scrollP = vec3<f32>(uvw.x * 5.2, uvw.y * 3.4 + t * speed * 1.45, uvw.z * 4.5 - t * speed * 0.35);
  let fbm = 0.58 * a3dVolNoise3(scrollP) + 0.28 * a3dVolNoise3(scrollP * 2.15 + vec3<f32>(4.1, 1.7, 2.9))
          + 0.14 * a3dVolNoise3(scrollP * 4.2 - vec3<f32>(1.3, 5.2, 3.1));
  let mistEnable = step(0.5, aura.u_volumetricFlags.x);
  return max(0.0, (coreSheet * (0.45 + 0.85 * fbm) + basePlume * mistEnable * (0.35 + 0.95 * fbm)) * aura.u_scatterParams.x);
}

fn a3dVolPhaseHG(cosTheta: f32, g: f32) -> f32 {
  let g2 = g * g;
  return (1.0 - g2) / (12.5663706 * pow(max(0.04, 1.0 + g2 - 2.0 * g * cosTheta), 1.5));
}

fn a3dVolLinearDepth(rawD: f32, nearP: f32, farP: f32) -> f32 {
  let z = rawD * 2.0 - 1.0;
  return (2.0 * nearP * farP) / max(1e-4, farP + nearP - z * (farP - nearP));
}

fn a3dRayBoxIntersect(ro: vec3<f32>, rd: vec3<f32>, bMin: vec3<f32>, bMax: vec3<f32>) -> vec2<f32> {
  let invRd = vec3<f32>(1.0) / (rd + vec3<f32>(1e-6));
  let t0 = (bMin - ro) * invRd;
  let t1 = (bMax - ro) * invRd;
  let tMin = min(t0, t1);
  let tMax = max(t0, t1);
  return vec2<f32>(max(max(tMin.x, tMin.y), tMin.z), min(min(tMax.x, tMax.y), tMax.z));
}

fn a3dSampleShadowCascade(worldPos: vec3<f32>) -> f32 {
  if (aura.u_volumetricFlags.z < 0.5) { return 1.0; }
  let lightClip = aura.u_lightViewProjection * vec4<f32>(worldPos, 1.0);
  if (lightClip.w <= 1e-4) { return 1.0; }
  let proj = (lightClip.xyz / lightClip.w) * 0.5 + vec3<f32>(0.5);
  if (min(proj.x, proj.y) < 0.0 || max(proj.x, proj.y) > 1.0 || proj.z > 1.0) { return 1.0; }
  let stored = textureSampleLevel(u_shadowMapTexture, u_shadowMapSampler, proj.xy, 0.0).r;
  let bias = max(aura.u_viewportFar.w, 0.0015);
  return smoothstep(proj.z - bias * 2.0, proj.z + bias, stored);
}

@fragment fn fs_main(vIn: VolumetricWaterfallVarying) -> @location(0) vec4<f32> {
  let dims = max(aura.u_volumeBounds.xyz, vec3<f32>(0.25));
  let bMin = vec3<f32>(-0.5 * dims.x, 0.0, 0.0);
  let bMax = vec3<f32>(0.5 * dims.x, dims.y, dims.z);

  let localCam = (aura.u_invModelMatrix * vec4<f32>(aura.u_cameraPosition, 1.0)).xyz;
  let localDir = normalize(vIn.localPos - localCam);
  let hit = a3dRayBoxIntersect(localCam, localDir, bMin, bMax);
  let tStart = max(0.0, hit.x);
  let tEnd = hit.y;
  if (tEnd <= tStart) { discard; }

  let worldDir = normalize(vIn.worldPos - aura.u_cameraPosition);
  let sunDir = normalize(aura.u_sunDirection);
  let invM3 = mat3x3<f32>(
    aura.u_invModelMatrix[0].xyz,
    aura.u_invModelMatrix[1].xyz,
    aura.u_invModelMatrix[2].xyz
  );
  let localSun = normalize(invM3 * sunDir);

  let steps = i32(clamp(floor(aura.u_scatterParams.z + 0.5), 8.0, 48.0));
  let stepLen = (tEnd - tStart) / f32(steps);
  let cosTheta = clamp(dot(worldDir, sunDir), -1.0, 1.0);
  let phase = select(
    0.35,
    mix(0.25, a3dVolPhaseHG(cosTheta, clamp(aura.u_scatterParams.y, -0.9, 0.92)) * 3.8, 0.85),
    aura.u_volumetricFlags.y > 0.5
  );

  var transmittance = 1.0;
  var accumRadiance = vec3<f32>(0.0);

  for (var i = 0; i < 48; i = i + 1) {
    if (i >= steps || transmittance < 0.02) { break; }
    let tCur = tStart + (f32(i) + 0.5) * stepLen;
    let lp = localCam + localDir * tCur;
    let density = a3dVolWaterfallDensity(lp, dims, aura.u_volumeBounds.w, aura.u_time);
    if (density > 0.002) {
      var sunOcc = 0.0;
      for (var s = 1; s <= 3; s = s + 1) {
        sunOcc = sunOcc + a3dVolWaterfallDensity(lp + localSun * (f32(s) * 0.45), dims, aura.u_volumeBounds.w, aura.u_time) * 0.45;
      }
      let selfLight = exp(-sunOcc * 1.35);
      let wp = (aura.u_modelMatrix * vec4<f32>(lp, 1.0)).xyz;
      let cascadeVis = a3dSampleShadowCascade(wp);
      let lightVis = selfLight * (0.28 + 0.72 * cascadeVis);

      let height01 = clamp(lp.y / dims.y, 0.0, 1.0);
      let albedo = mix(aura.u_mistTint, mix(aura.u_waterColor, aura.u_foamColor, 0.55 + 0.35 * density), smoothstep(0.08, 0.65, height01));
      let direct = aura.u_sunColor * lightVis * (0.42 + phase);
      let ambient = aura.u_skyColor * (0.35 + 0.3 * height01);
      let alphaStep = 1.0 - exp(-density * stepLen * 1.15);
      accumRadiance = accumRadiance + transmittance * albedo * (direct + ambient) * alphaStep;
      transmittance = transmittance * (1.0 - alphaStep);
    }
  }

  let screenUv = clamp(vIn.position.xy / max(aura.u_viewportFar.xy, vec2<f32>(1.0)), vec2<f32>(0.0), vec2<f32>(1.0));
  let rawSceneDepth = textureSampleLevel(u_sceneDepthTexture, u_sceneDepthSampler, screenUv, 0.0).r;
  let sceneLin = a3dVolLinearDepth(rawSceneDepth, aura.u_scatterParams.w, aura.u_viewportFar.z);
  let fragLin = a3dVolLinearDepth(vIn.position.z, aura.u_scatterParams.w, aura.u_viewportFar.z);
  let softRange = max(aura.u_volumetricFlags.w, 0.05);
  let depthSoft = clamp((sceneLin - fragLin) / softRange, 0.0, 1.0);

  let finalAlpha = clamp((1.0 - transmittance) * depthSoft, 0.0, 0.96);
  if (finalAlpha < 0.01) { discard; }
  return vec4<f32>(accumRadiance * depthSoft, finalAlpha);
}
`;

/**
 * Dual WebGL2 (GLSL ES 3.00) + WebGPU (WGSL) `ShaderSources` for the 3D raymarched
 * volumetric backlit waterfall with cascaded shadow-map self-lighting and depth-soft fade.
 */
export function createVolumetricWaterfallShaderSources(options: { readonly label?: string } = {}): ShaderSources {
  return {
    label: options.label ?? "aura64-volumetric-waterfall",
    marker: "aura64.waterfall.volumetric",
    vertex: VOLUMETRIC_WATERFALL_VERT_GLSL,
    fragment: VOLUMETRIC_WATERFALL_FRAG_GLSL,
    webgpu: {
      vertex: VOLUMETRIC_WATERFALL_VERT_WGSL,
      fragment: VOLUMETRIC_WATERFALL_FRAG_WGSL
    },
    portableBindings: VOLUMETRIC_WATERFALL_BINDINGS
  };
}

/**
 * 3D Volumetric Backlit Waterfall system managing bounding volume proxy geometry,
 * Henyey-Greenstein sunlit-backscatter evaluation, depth-soft fade, shadow-receiver
 * self-lighting, and dual WGSL/GLSL shader uniform packing.
 */
export class VolumetricWaterfallSystem {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly flowSpeed: number;
  readonly volumetricMist: boolean;
  readonly backlitSpray: boolean;
  readonly shadowReceivers: boolean;
  readonly depthSoftFade: number;
  readonly raymarchSteps: number;
  readonly backscatterAnisotropy: number;
  readonly mistDensity: number;
  readonly waterColor: readonly [number, number, number];
  readonly foamColor: readonly [number, number, number];
  readonly mistTint: readonly [number, number, number];
  readonly shaderSources: ShaderSources;

  constructor(options: VolumetricWaterfallOptions = {}) {
    const width = options.width ?? 5.0;
    const height = options.height ?? 12.0;
    const depth = options.depth ?? 3.5;
    const flowSpeed = options.flowSpeed ?? 1.4;
    const depthSoftFade = options.depthSoftFade ?? 1.6;
    const raymarchSteps = options.raymarchSteps ?? 24;
    const backscatterAnisotropy = options.backscatterAnisotropy ?? 0.62;
    const mistDensity = options.mistDensity ?? 0.85;

    if (!Number.isFinite(width) || width <= 0) throw new RangeError("VolumetricWaterfallSystem: width must be > 0");
    if (!Number.isFinite(height) || height <= 0) throw new RangeError("VolumetricWaterfallSystem: height must be > 0");
    if (!Number.isFinite(depth) || depth <= 0) throw new RangeError("VolumetricWaterfallSystem: depth must be > 0");
    if (!Number.isFinite(flowSpeed) || flowSpeed <= 0) throw new RangeError("VolumetricWaterfallSystem: flowSpeed must be > 0");
    if (!Number.isFinite(depthSoftFade) || depthSoftFade <= 0) throw new RangeError("VolumetricWaterfallSystem: depthSoftFade must be > 0");
    if (!Number.isInteger(raymarchSteps) || raymarchSteps < 8 || raymarchSteps > 64) {
      throw new RangeError("VolumetricWaterfallSystem: raymarchSteps must be an integer in [8, 64]");
    }
    if (!Number.isFinite(backscatterAnisotropy) || backscatterAnisotropy <= -0.95 || backscatterAnisotropy >= 0.95) {
      throw new RangeError("VolumetricWaterfallSystem: backscatterAnisotropy must be finite in (-0.95, 0.95)");
    }
    if (!Number.isFinite(mistDensity) || mistDensity < 0) {
      throw new RangeError("VolumetricWaterfallSystem: mistDensity must be finite and >= 0");
    }

    this.width = width;
    this.height = height;
    this.depth = depth;
    this.flowSpeed = flowSpeed;
    this.volumetricMist = options.volumetricMist ?? true;
    this.backlitSpray = options.backlitSpray ?? true;
    this.shadowReceivers = options.shadowReceivers ?? true;
    this.depthSoftFade = depthSoftFade;
    this.raymarchSteps = raymarchSteps;
    this.backscatterAnisotropy = backscatterAnisotropy;
    this.mistDensity = mistDensity;
    this.waterColor = assertRgb(options.waterColor ?? [0.12, 0.48, 0.58], "VolumetricWaterfallSystem(waterColor)");
    this.foamColor = assertRgb(options.foamColor ?? [0.94, 0.97, 1.0], "VolumetricWaterfallSystem(foamColor)");
    this.mistTint = assertRgb(options.mistTint ?? [0.88, 0.94, 0.98], "VolumetricWaterfallSystem(mistTint)");
    this.shaderSources = createVolumetricWaterfallShaderSources();
  }

  /** Normalized Henyey-Greenstein phase function for sunlit backlit spray glow. */
  evaluatePhaseHenyeyGreenstein(cosTheta: number, g = this.backscatterAnisotropy): number {
    if (!Number.isFinite(cosTheta)) {
      throw new RangeError("VolumetricWaterfallSystem.evaluatePhaseHenyeyGreenstein: cosTheta must be finite");
    }
    if (!Number.isFinite(g) || g <= -0.99 || g >= 0.99) {
      throw new RangeError("VolumetricWaterfallSystem.evaluatePhaseHenyeyGreenstein: g must be in (-0.99, 0.99)");
    }
    const c = clamp(cosTheta, -1, 1);
    const g2 = g * g;
    return (1 - g2) / (4 * Math.PI * Math.pow(Math.max(0.01, 1 + g2 - 2 * g * c), 1.5));
  }

  /** Smooth `[0, 1]` depth-soft scene intersection fade controlled by `depthSoftFade`. */
  evaluateDepthSoftFactor(sceneLinearDepth: number, fragmentLinearDepth: number): number {
    if (!Number.isFinite(sceneLinearDepth) || !Number.isFinite(fragmentLinearDepth)) {
      throw new RangeError("VolumetricWaterfallSystem.evaluateDepthSoftFactor: depths must be finite");
    }
    return clamp((sceneLinearDepth - fragmentLinearDepth) / this.depthSoftFade, 0, 1);
  }

  /**
   * Pure CPU reference evaluation of 3D vapor density, Beer-Lambert self-transmittance,
   * shadow-receiver modulation, and Henyey-Greenstein backlit spray radiance at `localPos`.
   */
  evaluateBacklitSpraySample(
    localPos: readonly [number, number, number],
    viewDir: readonly [number, number, number],
    sunDir: readonly [number, number, number],
    shadowVisibility = 1.0,
    timeSeconds = 0
  ): VolumetricWaterfallSpraySample {
    const u = localPos[0] / this.width + 0.5;
    const v = localPos[1] / this.height;
    const w = localPos[2] / this.depth;
    if (u < 0 || u > 1 || v < 0 || v > 1 || w < 0 || w > 1) {
      return {
        density: 0,
        transmittance: 1,
        phaseGain: 0,
        shadowFactor: 1,
        backlitRadiance: [0, 0, 0]
      };
    }

    const drop = 1 - v;
    const centerZ = 0.22 + 0.42 * Math.sqrt(Math.max(drop, 0));
    const edgeX = smoothstep(0, 0.16, u) * smoothstep(1, 0.84, u);
    const core = Math.exp(-(((w - centerZ) / 0.18) ** 2)) * edgeX;
    const basePlume = this.volumetricMist
      ? (1 - smoothstep(0, 0.42, v)) * Math.exp(-(((w - 0.55) / 0.42) ** 2)) * edgeX
      : 0;
    const ripple = 0.55 + 0.45 * Math.sin(u * 14 + v * 9 + timeSeconds * this.flowSpeed * 4.5);
    const density = Math.max(0, (core * (0.5 + 0.5 * ripple) + basePlume * 0.75) * this.mistDensity);
    const transmittance = Math.exp(-density * 1.15);

    const vLen = Math.hypot(viewDir[0], viewDir[1], viewDir[2]) || 1;
    const sLen = Math.hypot(sunDir[0], sunDir[1], sunDir[2]) || 1;
    const cosTheta = (viewDir[0] * sunDir[0] + viewDir[1] * sunDir[1] + viewDir[2] * sunDir[2]) / (vLen * sLen);
    const phaseGain = this.backlitSpray
      ? lerp(0.25, this.evaluatePhaseHenyeyGreenstein(cosTheta) * 3.8, 0.85)
      : 0.35;
    const shadowFactor = this.shadowReceivers ? 0.28 + 0.72 * clamp(shadowVisibility, 0, 1) : 1.0;
    const gain = (1 - transmittance) * shadowFactor * (0.42 + phaseGain);

    return {
      density,
      transmittance,
      phaseGain,
      shadowFactor,
      backlitRadiance: [
        this.mistTint[0] * gain,
        this.mistTint[1] * gain,
        this.mistTint[2] * gain
      ]
    };
  }

  /**
   * Generate indexed 3D volumetric bounding-box proxy geometry (`[-width/2, width/2] × [0, height] × [0, depth]`)
   * for front/back raymarched volumetric waterfall rendering.
   */
  createVolumeProxyGeometry(): VolumetricWaterfallGeometryData {
    const hw = this.width * 0.5;
    const h = this.height;
    const d = this.depth;

    // 6 faces × 4 vertices = 24 vertices with crisp outward normals and face UVs.
    const faces: readonly {
      readonly n: readonly [number, number, number];
      readonly v: readonly (readonly [number, number, number])[];
    }[] = [
      { n: [0, 0, 1], v: [[-hw, 0, d], [hw, 0, d], [hw, h, d], [-hw, h, d]] },
      { n: [0, 0, -1], v: [[hw, 0, 0], [-hw, 0, 0], [-hw, h, 0], [hw, h, 0]] },
      { n: [1, 0, 0], v: [[hw, 0, d], [hw, 0, 0], [hw, h, 0], [hw, h, d]] },
      { n: [-1, 0, 0], v: [[-hw, 0, 0], [-hw, 0, d], [-hw, h, d], [-hw, h, 0]] },
      { n: [0, 1, 0], v: [[-hw, h, d], [hw, h, d], [hw, h, 0], [-hw, h, 0]] },
      { n: [0, -1, 0], v: [[-hw, 0, 0], [hw, 0, 0], [hw, 0, d], [-hw, 0, d]] }
    ];

    const positions = new Float32Array(24 * 3);
    const normals = new Float32Array(24 * 3);
    const uvs = new Float32Array(24 * 2);
    const indices = new Uint32Array(6 * 6);
    const faceUvs: readonly (readonly [number, number])[] = [[0, 0], [1, 0], [1, 1], [0, 1]];

    for (let f = 0; f < 6; f += 1) {
      const face = faces[f]!;
      const baseV = f * 4;
      for (let k = 0; k < 4; k += 1) {
        const vi = baseV + k;
        positions[vi * 3] = face.v[k]![0];
        positions[vi * 3 + 1] = face.v[k]![1];
        positions[vi * 3 + 2] = face.v[k]![2];
        normals[vi * 3] = face.n[0];
        normals[vi * 3 + 1] = face.n[1];
        normals[vi * 3 + 2] = face.n[2];
        uvs[vi * 2] = faceUvs[k]![0];
        uvs[vi * 2 + 1] = faceUvs[k]![1];
      }
      const baseI = f * 6;
      indices[baseI] = baseV;
      indices[baseI + 1] = baseV + 1;
      indices[baseI + 2] = baseV + 2;
      indices[baseI + 3] = baseV;
      indices[baseI + 4] = baseV + 2;
      indices[baseI + 5] = baseV + 3;
    }

    return {
      positions,
      normals,
      uvs,
      indices,
      vertexCount: 24,
      triangleCount: 12
    };
  }

  /** Pack typed volumetric waterfall uniforms for WebGL2 & WebGPU draw submission. */
  packUniforms(
    timeSeconds: number,
    sunDirection: readonly [number, number, number] = [0.35, 0.88, 0.32],
    sunColor: readonly [number, number, number] = [1.0, 0.96, 0.88],
    skyColor: readonly [number, number, number] = [0.52, 0.72, 0.94]
  ): Readonly<Record<string, Float32Array | number>> {
    return {
      u_time: Number.isFinite(timeSeconds) ? timeSeconds : 0,
      u_sunDirection: Float32Array.from(sunDirection),
      u_sunColor: Float32Array.from(sunColor),
      u_skyColor: Float32Array.from(skyColor),
      u_waterColor: Float32Array.from(this.waterColor),
      u_foamColor: Float32Array.from(this.foamColor),
      u_mistTint: Float32Array.from(this.mistTint),
      u_volumeBounds: Float32Array.from([this.width, this.height, this.depth, this.flowSpeed]),
      u_volumetricFlags: Float32Array.from([
        this.volumetricMist ? 1 : 0,
        this.backlitSpray ? 1 : 0,
        this.shadowReceivers ? 1 : 0,
        this.depthSoftFade
      ]),
      u_scatterParams: Float32Array.from([
        this.mistDensity,
        this.backscatterAnisotropy,
        this.raymarchSteps,
        0.1
      ])
    };
  }
}
