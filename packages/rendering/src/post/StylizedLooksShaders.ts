/**
 * World-pinned stylized looks, optical bodycam lens, 360p Bayer retro dithering,
 * and Edinburgh 35mm analytic film stock + architectural shift-lens helper.
 *
 * Dual WebGL2 (GLSL ES 3.00) + WebGPU (WGSL) post-processing shaders with zero
 * eager allocations and 0 B minimal WebGL2 startup impact.
 *
 * MIT Attribution:
 * - `painted-valley`: adapted from `blendi/painted-valley` (MIT License)
 * - `oil-paint`: adapted from `blendi/oil-paint` (MIT License)
 * - `watercolour`: adapted from `blendi/watercolour` (MIT License)
 * - `bodycam`: adapted from `blendi/quarantine` (`src/lens.js`, MIT License)
 * - `retro-dither`: adapted from `blendi/meadow-blade` (`src/render/retro.ts`, MIT License)
 * - `after-rain-calton` & `film-stock` (`computeShiftProjectionMatrix`): adapted from
 *   `w1379/Edinburgh-Through-the-Lens` (`lens.py`, `shutter.c`, `lightprint.py`, MIT License)
 */

export type StylizedLookMode =
  | "painted-valley"
  | "oil-paint"
  | "watercolour"
  | "dither-ps1"
  | "after-rain-calton";

export type StylizedShaderId =
  | "painted-valley"
  | "oil-paint"
  | "watercolour"
  | "after-rain-calton"
  | "bodycam"
  | "retro-dither"
  | "film-stock";

export type FilmStockId = "edinburgh-35mm" | "kodak-2383" | "tungsten-500t";

export type StylizedPostInput = "color" | "depth";
export type StylizedPostOrder = "before-tonemap" | "after-tonemap";

export interface StylizedShaderBundle {
  readonly id: StylizedShaderId;
  /** Custom-pass fragment body for Aura3D's `effects.shaderPass` (`customPassFragmentSource` prepends prelude). */
  readonly fragmentBodyGlsl: string;
  /** Standalone GLSL ES 3.00 fragment shader (`#version 300 es`, valid directly in WebGL2 / glslangValidator). */
  readonly glsl: string;
  /** Native WebGPU WGSL fragment shader matching `runWebGPUFullscreenPass` (`@binding(0..3)`). */
  readonly wgsl: string;
  readonly inputs: readonly StylizedPostInput[];
  readonly order: StylizedPostOrder;
  readonly defaultUniforms: Readonly<Record<string, number | readonly number[]>>;
}

export interface PaintedValleyOptions {
  /** World-space brush scale in metres (default 0.65). */
  readonly brushScale?: number;
  /** Painterly brushwork strength in [0, 1] (default 0.78). */
  readonly brushStrength?: number;
  /** Tonal value quantization bands in [3, 16] (default 6). */
  readonly valueBands?: number;
  /** Atmospheric perspective colour linear RGB 0..1 (default [0.64, 0.77, 0.88]). */
  readonly atmosphereColor?: readonly [number, number, number];
  /** Distance in metres where flat-value atmospheric perspective begins (default 18). */
  readonly atmosphereStart?: number;
  /** Distance in metres where flat-value atmospheric perspective peaks (default 120). */
  readonly atmosphereEnd?: number;
  /** Cel ink outline colour RGB 0..1 (default [0.10, 0.08, 0.07]). */
  readonly inkColor?: readonly [number, number, number];
  /** Cel ink outline strength in [0, 1] (default 0.68). */
  readonly inkStrength?: number;
  /** Inverse-depth & luma edge threshold in [0.02, 0.5] (default 0.14). */
  readonly inkThreshold?: number;
  /** Camera world position used to pin multi-scale brushwork in world space (default [0, 0, 0]). */
  readonly cameraPos?: readonly [number, number, number];
  /** Camera right/up/forward basis vectors (packed column-major 4x4 invViewProj or identity fallback). */
  readonly invViewProj?: readonly number[];
}

export interface OilPaintOptions {
  /** Minimum screen-space bristle dab radius in pixels (default 1.5). */
  readonly minPx?: number;
  /** Maximum screen-space bristle dab radius in pixels (default 5.5). */
  readonly maxPx?: number;
  /** World-space dab size in metres before clamping to [minPx, maxPx] (default 0.18). */
  readonly worldDabSize?: number;
  /** Impasto bristle ridge relief strength in [0, 1] (default 0.32). */
  readonly impastoRelief?: number;
  /** Brush bristle streak anisotropy in [0, 1] (default 0.72). */
  readonly bristleStrength?: number;
  /** Depth glaze tint RGB 0..1 (default [0.16, 0.14, 0.20]). */
  readonly glazeColor?: readonly [number, number, number];
  /** Depth glaze strength in [0, 1] (default 0.28). */
  readonly glazeStrength?: number;
  /** Distance in metres where depth glazing reaches full blend (default 65). */
  readonly glazeDistance?: number;
  /** Camera world position for world-pinned dab cells (default [0, 0, 0]). */
  readonly cameraPos?: readonly [number, number, number];
  /** Inverse view-projection matrix (16 floats, column-major). */
  readonly invViewProj?: readonly number[];
}

export interface WatercolourOptions {
  /** Cold-press paper grain tooth amplitude in [0, 1] (default 0.36). */
  readonly paperTooth?: number;
  /** Warm cotton paper tint RGB 0..1 (default [0.97, 0.95, 0.90]). */
  readonly paperTint?: readonly [number, number, number];
  /** Wet-edge pigment pooling darkness in [0, 1] (default 0.52). */
  readonly wetEdge?: number;
  /** Wet wash bleed radius in pixels in [0.5, 6] (default 2.2). */
  readonly washBleed?: number;
  /** Dry-pencil shadow cross-hatching strength in [0, 1] (default 0.55). */
  readonly hatchStrength?: number;
  /** Pigment granulation / tonal separation in [0, 1] (default 0.42). */
  readonly granulation?: number;
}

export interface AfterRainCaltonOptions {
  /** Silver rain-clearing mist colour RGB 0..1 (default [0.58, 0.65, 0.71]). */
  readonly mistColor?: readonly [number, number, number];
  /** Atmospheric silver mist density in [0, 1] (default 0.42). */
  readonly mistDensity?: number;
  /** Distance in metres over which mist develops (default 85). */
  readonly mistDistance?: number;
  /** Wet-surface micro-contrast & damp darkening boost in [0, 1] (default 0.48). */
  readonly wetContrast?: number;
  /** Warm tungsten practical highlight tint RGB 0..1 (default [1.0, 0.76, 0.42]). */
  readonly tungstenColor?: readonly [number, number, number];
  /** Luminance threshold above which tungsten practical grade kicks in (default 0.62). */
  readonly tungstenThreshold?: number;
  /** Tungsten practical highlight grade strength in [0, 1] (default 0.65). */
  readonly tungstenStrength?: number;
  /** Dual-HDRI sun-break warmth ratio in [0, 1] (default 0.38). */
  readonly sunBreak?: number;
}

export interface BodycamOptions {
  /** Equidistant fisheye half-angle in degrees, [25, 89] (default 72). */
  readonly halfAngleDeg?: number;
  /** 7-tap radial chromatic fringe strength scaling with r², [0, 2] (default 0.42). */
  readonly fringe?: number;
  /** Peripheral optical smear strength scaling with r⁴, [0, 2] (default 0.35). */
  readonly smear?: number;
  /** Hunting auto-exposure oscillation amplitude, [0, 1] (default 0.18). */
  readonly autoExposureHunt?: number;
  /** CMOS temporal sensor noise amplitude, [0, 1] (default 0.12). */
  readonly noise?: number;
  /** Viewport aspect ratio width/height for circular lens projection (default 16/9). */
  readonly aspect?: number;
}

export interface RetroDitherOptions {
  /** Internal virtual raster vertical height in pixels, [60, 1080] (default 360). */
  readonly height?: number;
  /** Quantization levels per RGB channel, [2, 256] (default 32 — PS1 RGB555). */
  readonly levels?: number;
  /** Enable or scale 4x4 Bayer ordered dithering: boolean or [0, 1] strength (default true -> 1). */
  readonly bayer?: boolean | number;
  /** Soft anti-aliased pixel reconstruction upscale: boolean or [0, 1] softness (default true -> 0.55). */
  readonly softUpscale?: boolean | number;
  /** Viewport aspect ratio width/height (default 16/9). */
  readonly aspect?: number;
}

export interface FilmStockOptions {
  /** Film stock preset id (default `"edinburgh-35mm"`). */
  readonly stock?: FilmStockId;
  /** Luminance-bell silver halide grain amplitude in [0, 1] (default stock-specific). */
  readonly grain?: number;
  /** Mechanical rotary shutter angle in degrees, [1, 360] (default 180). */
  readonly shutterDeg?: number;
  /** Architectural vertical lens shift fraction in [-0.5, 0.5] (default 0). */
  readonly shiftY?: number;
  /** Architectural horizontal lens shift fraction in [-0.5, 0.5] (default 0). */
  readonly shiftX?: number;
}

/** Canonical 4×4 Bayer ordered dithering matrix in [0..15] (row-major). */
export const BAYER_4X4_MATRIX: readonly number[] = Object.freeze([
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5
]);

/** Exact bit-interleave 4×4 Bayer threshold in [0, 1) matching the GLSL & WGSL shaders. */
export function evaluateBayer4x4(px: number, py: number): number {
  const x = ((Math.floor(px) % 4) + 4) & 3;
  const y = ((Math.floor(py) % 4) + 4) & 3;
  const x0 = x & 1;
  const x1 = (x >> 1) & 1;
  const y0 = y & 1;
  const y1 = (y >> 1) & 1;
  const idx = ((x0 ^ y0) << 3) | (y0 << 2) | ((x1 ^ y1) << 1) | y1;
  return idx / 16;
}

/**
 * Equidistant fisheye inverse radial warp from `blendi/quarantine/src/lens.js`:
 * maps normalized screen radius `r` via `tan(r * halfAngle) / tan(halfAngle)`.
 */
export function evaluateEquidistantFisheyeRadius(r: number, halfAngleDeg: number): number {
  const halfRad = (Math.min(89, Math.max(1, halfAngleDeg)) * Math.PI) / 180;
  const denom = Math.tan(halfRad);
  if (!Number.isFinite(r) || r <= 0 || denom <= 1e-6) return 0;
  const clamped = Math.min(r, 1.0);
  return Math.tan(clamped * halfRad) / denom;
}

export interface FilmStockCurveParams {
  readonly id: FilmStockId;
  readonly toeFloor: number;
  readonly toeSlope: number;
  readonly shoulderKnee: number;
  readonly contrast: number;
  readonly cyanShadow: readonly [number, number, number];
  readonly highlightTint: readonly [number, number, number];
  readonly saturation: number;
  readonly defaultGrain: number;
}

export const FILM_STOCK_PRESETS: Readonly<Record<FilmStockId, FilmStockCurveParams>> = Object.freeze({
  "edinburgh-35mm": Object.freeze({
    id: "edinburgh-35mm",
    toeFloor: 0.014,
    toeSlope: 1.08,
    shoulderKnee: 0.72,
    contrast: 1.12,
    cyanShadow: Object.freeze([-0.018, 0.008, 0.024] as const),
    highlightTint: Object.freeze([1.02, 1.005, 0.975] as const),
    saturation: 0.94,
    defaultGrain: 0.075
  }),
  "kodak-2383": Object.freeze({
    id: "kodak-2383",
    toeFloor: 0.010,
    toeSlope: 1.18,
    shoulderKnee: 0.68,
    contrast: 1.24,
    cyanShadow: Object.freeze([-0.022, 0.006, 0.018] as const),
    highlightTint: Object.freeze([1.045, 1.01, 0.945] as const),
    saturation: 1.08,
    defaultGrain: 0.06
  }),
  "tungsten-500t": Object.freeze({
    id: "tungsten-500t",
    toeFloor: 0.018,
    toeSlope: 1.12,
    shoulderKnee: 0.66,
    contrast: 1.16,
    cyanShadow: Object.freeze([-0.024, 0.002, 0.032] as const),
    highlightTint: Object.freeze([1.06, 0.985, 0.91] as const),
    saturation: 1.02,
    defaultGrain: 0.115
  })
});

/**
 * Analytic film stock density & shoulder curve (CPU reference matching GLSL/WGSL).
 * Preserves neutral-black toe, cyan shadows, and smooth highlight roll-off in [0, 1].
 */
export function evaluateFilmStockCurve(
  rgb: readonly [number, number, number],
  stock: FilmStockId = "edinburgh-35mm"
): [number, number, number] {
  const p = FILM_STOCK_PRESETS[stock];
  const luma = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  const shadowWeight = Math.max(0, Math.min(1, 1 - luma * 2.4)) ** 2;
  const hiWeight = Math.max(0, Math.min(1, (luma - 0.45) / 0.55));
  const out: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < 3; i += 1) {
    const x = Math.max(0, rgb[i]!);
    const sat = luma + (x - luma) * p.saturation;
    const pivoted = Math.max(0, (sat - 0.18) * p.contrast + 0.18);
    // Analytic rational shoulder: linear below knee, asymptotic roll-off above knee
    const k = p.shoulderKnee;
    const curved = pivoted <= k
      ? pivoted
      : k + ((1 - k) * (pivoted - k)) / ((1 - k) + (pivoted - k) * p.toeSlope);
    const withToe = p.toeFloor + curved * (1 - p.toeFloor);
    const graded =
      withToe * (1 + (p.highlightTint[i]! - 1) * hiWeight) +
      p.cyanShadow[i]! * shadowWeight;
    out[i] = Math.max(0, Math.min(1, graded));
  }
  return out;
}

/**
 * Architectural perspective-control vertical/horizontal shift-lens projection matrix helper
 * (adapted from MIT `w1379/Edinburgh-Through-the-Lens/lens.py`).
 *
 * Applies an off-axis frustum shift `(shiftX, shiftY)` (fraction of full frame width/height)
 * to a column-major 4×4 perspective or orthographic projection matrix without mutating `proj`.
 * Shifting the lens vertically (`shiftY`) raises or lowers the horizon while keeping vertical
 * architectural lines strictly parallel (`dx_ndc / dy_world == 0`).
 */
export function computeShiftProjectionMatrix(
  proj: ArrayLike<number>,
  shiftX: number,
  shiftY: number
): Float32Array {
  if (!proj || proj.length < 16) {
    throw new RangeError("computeShiftProjectionMatrix requires a 16-element column-major 4x4 projection matrix.");
  }
  if (!Number.isFinite(shiftX) || !Number.isFinite(shiftY)) {
    throw new RangeError("computeShiftProjectionMatrix shiftX and shiftY must be finite numbers.");
  }
  const out = new Float32Array(16);
  for (let i = 0; i < 16; i += 1) {
    const v = proj[i]!;
    if (!Number.isFinite(v)) {
      throw new RangeError(`computeShiftProjectionMatrix received non-finite entry at index ${i}.`);
    }
    out[i] = v;
  }
  // Column-major perspective matrices store frustum asymmetry in column 2 (indices 8, 9)
  // while orthographic matrices store frustum translation in column 3 (indices 12, 13).
  const isPerspective = Math.abs(out[11]!) > 1e-6 || Math.abs(out[15]!) < 0.5;
  if (isPerspective) {
    out[8] = out[8]! + shiftX * 2.0;
    out[9] = out[9]! + shiftY * 2.0;
  } else {
    out[12] = out[12]! - shiftX * 2.0;
    out[13] = out[13]! - shiftY * 2.0;
  }
  return out;
}

const IDENTITY_MAT4: readonly number[] = Object.freeze([
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1
]);

/** Exact Aura3D custom-pass GLSL ES 3.00 prelude for standalone compilation. */
export const STYLIZED_STANDALONE_GLSL_PRELUDE = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler3D;
uniform sampler2D u_color;
uniform sampler2D u_depthLinear;
uniform highp sampler2D u_velocity;
uniform highp sampler2D u_previousDepth;
uniform vec2 u_texelSize;
uniform float u_time;
in vec2 v_uv;
out vec4 outColor;
`;

function clamp(v: number, min: number, max: number): number {
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min;
}

function vec3Tuple(
  v: readonly [number, number, number] | undefined,
  fallback: readonly [number, number, number]
): [number, number, number] {
  if (!v) return [fallback[0], fallback[1], fallback[2]];
  return [clamp(v[0], 0, 4), clamp(v[1], 0, 4), clamp(v[2], 0, 4)];
}

function mat4Array(m: readonly number[] | undefined): number[] {
  if (!m || m.length !== 16 || !m.every(Number.isFinite)) return [...IDENTITY_MAT4];
  return [...m];
}

/* ========================================================================== */
/* 1. PAINTED VALLEY — Ghibli world-anchored brushwork + flat-value atmo+ink  */
/* ========================================================================== */

const PAINTED_VALLEY_GLSL_BODY = /* glsl */ `
uniform vec4 u_pvBrush;       // x: brushScale, y: brushStrength, z: valueBands, w: inkThreshold
uniform vec4 u_pvAtmo;        // xyz: atmoColor, w: atmoStart
uniform vec4 u_pvInk;         // xyz: inkColor, w: inkStrength
uniform vec4 u_pvCamera;      // xyz: cameraPos, w: atmoEnd
uniform mat4 u_pvInvViewProj; // world reconstruction for non-swimming brush anchoring

float pvLuma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

float pvHash31(vec3 p) {
  vec3 q = fract(p * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float pvNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = pvHash31(i + vec3(0.0, 0.0, 0.0));
  float n100 = pvHash31(i + vec3(1.0, 0.0, 0.0));
  float n010 = pvHash31(i + vec3(0.0, 1.0, 0.0));
  float n110 = pvHash31(i + vec3(1.0, 1.0, 0.0));
  float n001 = pvHash31(i + vec3(0.0, 0.0, 1.0));
  float n101 = pvHash31(i + vec3(1.0, 0.0, 1.0));
  float n011 = pvHash31(i + vec3(0.0, 1.0, 1.0));
  float n111 = pvHash31(i + vec3(1.0, 1.0, 1.0));
  float nx00 = mix(n000, n100, f.x);
  float nx10 = mix(n010, n110, f.x);
  float nx01 = mix(n001, n101, f.x);
  float nx11 = mix(n011, n111, f.x);
  return mix(mix(nx00, nx10, f.y), mix(nx01, nx11, f.y), f.z);
}

float pvReadDepth(vec2 uv) {
  ivec2 sz = textureSize(u_depthLinear, 0);
  ivec2 p = clamp(ivec2(uv * vec2(sz)), ivec2(0), max(sz - ivec2(1), ivec2(0)));
  return texelFetch(u_depthLinear, p, 0).r;
}

vec3 pvWorldAnchor(vec2 uv, float depth) {
  vec4 clip = u_pvInvViewProj * vec4(uv * 2.0 - 1.0, 0.0, 1.0);
  vec3 ray = normalize(clip.xyz / max(abs(clip.w), 1e-4) - u_pvCamera.xyz);
  return u_pvCamera.xyz + ray * min(depth, 240.0);
}

void main() {
  vec4 src = texture(u_color, v_uv);
  float zc = pvReadDepth(v_uv);
  bool hasDepth = zc > 0.0001 && zc < 1e30;

  // Luminance structure gradient for flow-aligned gouache strokes
  vec2 tx = u_texelSize;
  float lL = pvLuma(texture(u_color, v_uv - vec2(tx.x, 0.0)).rgb);
  float lR = pvLuma(texture(u_color, v_uv + vec2(tx.x, 0.0)).rgb);
  float lB = pvLuma(texture(u_color, v_uv - vec2(0.0, tx.y)).rgb);
  float lT = pvLuma(texture(u_color, v_uv + vec2(0.0, tx.y)).rgb);
  vec2 grad = vec2(lR - lL, lT - lB);
  float gradMag = length(grad);
  vec2 tangent = gradMag > 1e-4 ? vec2(-grad.y, grad.x) / gradMag : vec2(0.866, 0.5);

  // World-anchored multi-scale brushwork (falls back gracefully when depth is absent)
  vec3 anchor = hasDepth ? pvWorldAnchor(v_uv, zc) : vec3(v_uv * 16.0, 0.0);
  float invScale = 1.0 / max(u_pvBrush.x, 0.05);
  float coarseStroke = pvNoise3(anchor * invScale * 0.85);
  float medStroke = pvNoise3(anchor * invScale * 2.4 + vec3(7.1, 3.7, 11.3));
  float fineFleck = pvNoise3(anchor * invScale * 6.5 + vec3(19.3, 5.2, 2.9));
  float brushField = coarseStroke * 0.52 + medStroke * 0.33 + fineFleck * 0.15;

  // Oriented 5-tap painterly wash along local brush tangent
  float angleShift = (coarseStroke - 0.5) * 0.7;
  float ca = cos(angleShift);
  float sa = sin(angleShift);
  vec2 flow = vec2(ca * tangent.x - sa * tangent.y, sa * tangent.x + ca * tangent.y);
  float spanPx = mix(1.4, 3.8, coarseStroke);
  vec3 wash = src.rgb * 0.36;
  wash += texture(u_color, clamp(v_uv + flow * tx * spanPx, vec2(0.0), vec2(1.0))).rgb * 0.22;
  wash += texture(u_color, clamp(v_uv - flow * tx * spanPx, vec2(0.0), vec2(1.0))).rgb * 0.22;
  wash += texture(u_color, clamp(v_uv + flow * tx * spanPx * 1.9, vec2(0.0), vec2(1.0))).rgb * 0.10;
  wash += texture(u_color, clamp(v_uv - flow * tx * spanPx * 1.9, vec2(0.0), vec2(1.0))).rgb * 0.10;

  // Ghibli painterly tonal value banding + subtle pigment warmth variation
  float bands = max(u_pvBrush.z, 2.0);
  float wl = pvLuma(wash);
  float qLum = (floor(wl * bands + (brushField - 0.5) * 0.65) + 0.5) / bands;
  vec3 painted = wash * (mix(wl, qLum, 0.55) / max(wl, 0.02));
  painted *= mix(vec3(0.95, 0.96, 1.02), vec3(1.05, 1.02, 0.95), brushField);
  vec3 color = mix(src.rgb, painted, clamp(u_pvBrush.y, 0.0, 1.0));

  // Flat-value atmospheric perspective over distance
  if (hasDepth) {
    float atmoFactor = smoothstep(u_pvAtmo.w, max(u_pvCamera.w, u_pvAtmo.w + 1.0), zc);
    float flatVal = mix(pvLuma(color), pvLuma(u_pvAtmo.rgb), 0.65);
    vec3 flattened = mix(color, vec3(flatVal), 0.45) * 0.35 + u_pvAtmo.rgb * 0.65;
    color = mix(color, flattened, atmoFactor * 0.85);
  }

  // Crisp cel ink outline (inverse-depth Laplacian + luma Sobel)
  float edgeLuma = smoothstep(u_pvBrush.w, u_pvBrush.w * 2.4, gradMag * 1.8);
  float edgeDepth = 0.0;
  if (hasDepth) {
    float wc = 1.0 / max(zc, 0.001);
    float wlZ = 1.0 / max(pvReadDepth(v_uv - vec2(tx.x, 0.0)), 0.001);
    float wrZ = 1.0 / max(pvReadDepth(v_uv + vec2(tx.x, 0.0)), 0.001);
    float wbZ = 1.0 / max(pvReadDepth(v_uv - vec2(0.0, tx.y)), 0.001);
    float wtZ = 1.0 / max(pvReadDepth(v_uv + vec2(0.0, tx.y)), 0.001);
    float lap = max(abs(wlZ + wrZ - 2.0 * wc), abs(wbZ + wtZ - 2.0 * wc)) / wc;
    edgeDepth = smoothstep(0.045, 0.14, lap) * (1.0 - smoothstep(u_pvAtmo.w * 0.8, max(u_pvCamera.w, u_pvAtmo.w + 1.0), zc));
  }
  float inkMask = max(edgeLuma * 0.65, edgeDepth) * clamp(u_pvInk.w, 0.0, 1.0);
  outColor = vec4(mix(color, u_pvInk.rgb, inkMask), src.a);
}
`;

const PAINTED_VALLEY_WGSL = /* wgsl */ `
struct PaintedValleyUniforms {
  values: array<vec4<f32>, 9>, // [0]=texel/time, [1]=brush, [2]=atmo, [3]=ink, [4]=camera, [5..8]=invViewProj cols
};
@group(0) @binding(0) var<uniform> u_pass: PaintedValleyUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;

fn pv_luma(c: vec3<f32>) -> f32 { return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722)); }

fn pv_hash31(p: vec3<f32>) -> f32 {
  var q = fract(p * vec3<f32>(0.1031, 0.1030, 0.0973));
  q = q + vec3<f32>(dot(q, q.yzx + vec3<f32>(33.33)));
  return fract((q.x + q.y) * q.z);
}

fn pv_noise3(p: vec3<f32>) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (vec3<f32>(3.0) - 2.0 * f);
  let n000 = pv_hash31(i + vec3<f32>(0.0, 0.0, 0.0));
  let n100 = pv_hash31(i + vec3<f32>(1.0, 0.0, 0.0));
  let n010 = pv_hash31(i + vec3<f32>(0.0, 1.0, 0.0));
  let n110 = pv_hash31(i + vec3<f32>(1.0, 1.0, 0.0));
  let n001 = pv_hash31(i + vec3<f32>(0.0, 0.0, 1.0));
  let n101 = pv_hash31(i + vec3<f32>(1.0, 0.0, 1.0));
  let n011 = pv_hash31(i + vec3<f32>(0.0, 1.0, 1.0));
  let n111 = pv_hash31(i + vec3<f32>(1.0, 1.0, 1.0));
  let nx00 = mix(n000, n100, f.x);
  let nx10 = mix(n010, n110, f.x);
  let nx01 = mix(n001, n101, f.x);
  let nx11 = mix(n011, n111, f.x);
  return mix(mix(nx00, nx10, f.y), mix(nx01, nx11, f.y), f.z);
}

fn pv_read_depth(uv: vec2<f32>) -> f32 {
  let sz = vec2<i32>(textureDimensions(u_depthLinear, 0));
  let p = clamp(vec2<i32>(uv * vec2<f32>(sz)), vec2<i32>(0), max(sz - vec2<i32>(1), vec2<i32>(0)));
  return textureLoad(u_depthLinear, p, 0).r;
}

fn pv_world_anchor(uv: vec2<f32>, depth: f32) -> vec3<f32> {
  let inv_vp = mat4x4<f32>(u_pass.values[5], u_pass.values[6], u_pass.values[7], u_pass.values[8]);
  let ndc = vec2<f32>(uv.x * 2.0 - 1.0, (1.0 - uv.y) * 2.0 - 1.0);
  let clip = inv_vp * vec4<f32>(ndc, 0.0, 1.0);
  let cam = u_pass.values[4].xyz;
  let ray = normalize(clip.xyz / max(abs(clip.w), 1e-4) - cam);
  return cam + ray * min(depth, 240.0);
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let tx = u_pass.values[0].xy;
  let brush = u_pass.values[1];
  let atmo = u_pass.values[2];
  let ink = u_pass.values[3];
  let cam = u_pass.values[4];

  let src = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let zc = pv_read_depth(uv);
  let has_depth = zc > 0.0001 && zc < 1e30;

  let l_l = pv_luma(textureSampleLevel(u_color, u_sampler, uv - vec2<f32>(tx.x, 0.0), 0.0).rgb);
  let l_r = pv_luma(textureSampleLevel(u_color, u_sampler, uv + vec2<f32>(tx.x, 0.0), 0.0).rgb);
  let l_b = pv_luma(textureSampleLevel(u_color, u_sampler, uv - vec2<f32>(0.0, tx.y), 0.0).rgb);
  let l_t = pv_luma(textureSampleLevel(u_color, u_sampler, uv + vec2<f32>(0.0, tx.y), 0.0).rgb);
  let grad = vec2<f32>(l_r - l_l, l_t - l_b);
  let grad_mag = length(grad);
  let tangent = select(vec2<f32>(0.866, 0.5), vec2<f32>(-grad.y, grad.x) / max(grad_mag, 1e-5), grad_mag > 1e-4);

  let anchor = select(vec3<f32>(uv * 16.0, 0.0), pv_world_anchor(uv, zc), has_depth);
  let inv_scale = 1.0 / max(brush.x, 0.05);
  let coarse = pv_noise3(anchor * inv_scale * 0.85);
  let med = pv_noise3(anchor * inv_scale * 2.4 + vec3<f32>(7.1, 3.7, 11.3));
  let fine = pv_noise3(anchor * inv_scale * 6.5 + vec3<f32>(19.3, 5.2, 2.9));
  let brush_field = coarse * 0.52 + med * 0.33 + fine * 0.15;

  let angle_shift = (coarse - 0.5) * 0.7;
  let ca = cos(angle_shift);
  let sa = sin(angle_shift);
  let flow = vec2<f32>(ca * tangent.x - sa * tangent.y, sa * tangent.x + ca * tangent.y);
  let span_px = mix(1.4, 3.8, coarse);
  var wash = src.rgb * 0.36;
  wash = wash + textureSampleLevel(u_color, u_sampler, clamp(uv + flow * tx * span_px, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * 0.22;
  wash = wash + textureSampleLevel(u_color, u_sampler, clamp(uv - flow * tx * span_px, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * 0.22;
  wash = wash + textureSampleLevel(u_color, u_sampler, clamp(uv + flow * tx * span_px * 1.9, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * 0.10;
  wash = wash + textureSampleLevel(u_color, u_sampler, clamp(uv - flow * tx * span_px * 1.9, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb * 0.10;

  let bands = max(brush.z, 2.0);
  let wl = pv_luma(wash);
  let q_lum = (floor(wl * bands + (brush_field - 0.5) * 0.65) + 0.5) / bands;
  var painted = wash * (mix(wl, q_lum, 0.55) / max(wl, 0.02));
  painted = painted * mix(vec3<f32>(0.95, 0.96, 1.02), vec3<f32>(1.05, 1.02, 0.95), brush_field);
  var color = mix(src.rgb, painted, clamp(brush.y, 0.0, 1.0));

  if (has_depth) {
    let atmo_factor = smoothstep(atmo.w, max(cam.w, atmo.w + 1.0), zc);
    let flat_val = mix(pv_luma(color), pv_luma(atmo.rgb), 0.65);
    let flattened = mix(color, vec3<f32>(flat_val), 0.45) * 0.35 + atmo.rgb * 0.65;
    color = mix(color, flattened, atmo_factor * 0.85);
  }

  let edge_luma = smoothstep(brush.w, brush.w * 2.4, grad_mag * 1.8);
  var edge_depth = 0.0;
  if (has_depth) {
    let wc = 1.0 / max(zc, 0.001);
    let wl_z = 1.0 / max(pv_read_depth(uv - vec2<f32>(tx.x, 0.0)), 0.001);
    let wr_z = 1.0 / max(pv_read_depth(uv + vec2<f32>(tx.x, 0.0)), 0.001);
    let wb_z = 1.0 / max(pv_read_depth(uv - vec2<f32>(0.0, tx.y)), 0.001);
    let wt_z = 1.0 / max(pv_read_depth(uv + vec2<f32>(0.0, tx.y)), 0.001);
    let lap = max(abs(wl_z + wr_z - 2.0 * wc), abs(wb_z + wt_z - 2.0 * wc)) / wc;
    edge_depth = smoothstep(0.045, 0.14, lap) * (1.0 - smoothstep(atmo.w * 0.8, max(cam.w, atmo.w + 1.0), zc));
  }
  let ink_mask = max(edge_luma * 0.65, edge_depth) * clamp(ink.w, 0.0, 1.0);
  return vec4<f32>(mix(color, ink.rgb, ink_mask), src.a);
}
`;

export function buildPaintedValleyUniforms(options: PaintedValleyOptions = {}): Record<string, number | readonly number[]> {
  return {
    u_pvBrush: [
      clamp(options.brushScale ?? 0.65, 0.05, 16),
      clamp(options.brushStrength ?? 0.78, 0, 1),
      clamp(options.valueBands ?? 6, 3, 16),
      clamp(options.inkThreshold ?? 0.14, 0.02, 0.5)
    ],
    u_pvAtmo: [
      ...vec3Tuple(options.atmosphereColor, [0.64, 0.77, 0.88]),
      clamp(options.atmosphereStart ?? 18, 0.1, 10000)
    ],
    u_pvInk: [
      ...vec3Tuple(options.inkColor, [0.10, 0.08, 0.07]),
      clamp(options.inkStrength ?? 0.68, 0, 1)
    ],
    u_pvCamera: [
      ...(options.cameraPos ?? [0, 0, 0]),
      clamp(options.atmosphereEnd ?? 120, 1, 50000)
    ],
    u_pvInvViewProj: mat4Array(options.invViewProj)
  };
}

/* ========================================================================== */
/* 2. OIL PAINT — World-pinned impasto bristle dabs clamped [minPx, maxPx]    */
/* ========================================================================== */

const OIL_PAINT_GLSL_BODY = /* glsl */ `
uniform vec4 u_opDab;         // x: minPx, y: maxPx, z: worldDabSize, w: impastoRelief
uniform vec4 u_opGlaze;       // xyz: glazeColor, w: glazeStrength
uniform vec4 u_opCamera;      // xyz: cameraPos, w: glazeDistance
uniform vec4 u_opBristle;     // x: bristleStrength, yzw: reserved
uniform mat4 u_opInvViewProj;

float opLuma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

float opHash31(vec3 p) {
  vec3 q = fract(p * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float opReadDepth(vec2 uv) {
  ivec2 sz = textureSize(u_depthLinear, 0);
  ivec2 p = clamp(ivec2(uv * vec2(sz)), ivec2(0), max(sz - ivec2(1), ivec2(0)));
  return texelFetch(u_depthLinear, p, 0).r;
}

vec3 opWorldPos(vec2 uv, float depth) {
  vec4 clip = u_opInvViewProj * vec4(uv * 2.0 - 1.0, 0.0, 1.0);
  vec3 ray = normalize(clip.xyz / max(abs(clip.w), 1e-4) - u_opCamera.xyz);
  return u_opCamera.xyz + ray * min(depth, 240.0);
}

void main() {
  vec4 src = texture(u_color, v_uv);
  float zc = opReadDepth(v_uv);
  bool hasDepth = zc > 0.0001 && zc < 1e30;
  vec2 tx = u_texelSize;

  // World-space dab size projected to screen pixels and clamped to [minPx, maxPx]
  float projPx = hasDepth ? (u_opDab.z / max(zc * tx.y, 1e-4)) * 0.45 : mix(u_opDab.x, u_opDab.y, 0.5);
  float dabPx = clamp(projPx, u_opDab.x, max(u_opDab.y, u_opDab.x));

  // World-pinned bristle orientation hash so dabs do not swim on camera rotation
  vec3 worldPos = hasDepth ? opWorldPos(v_uv, zc) : vec3(v_uv * 24.0, 0.0);
  vec3 cell = floor(worldPos / max(u_opDab.z, 0.02));
  vec3 cellFrac = fract(worldPos / max(u_opDab.z, 0.02));
  float cellAngle = opHash31(cell) * 3.14159265;

  // Blend deterministic world-cell angle with local edge tangent
  float gx = opLuma(texture(u_color, v_uv + vec2(tx.x, 0.0)).rgb) - opLuma(texture(u_color, v_uv - vec2(tx.x, 0.0)).rgb);
  float gy = opLuma(texture(u_color, v_uv + vec2(0.0, tx.y)).rgb) - opLuma(texture(u_color, v_uv - vec2(0.0, tx.y)).rgb);
  float gLen = length(vec2(gx, gy));
  vec2 strokeDir = gLen > 0.015 ? vec2(-gy, gx) / gLen : vec2(cos(cellAngle), sin(cellAngle));
  vec2 strokePerp = vec2(-strokeDir.y, strokeDir.x);

  // 4-sector anisotropic Kuwahara dab kernel (preserves crisp painterly edges)
  vec3 bestMean = src.rgb;
  float bestVar = 1e9;
  for (int q = 0; q < 4; ++q) {
    float sx = (q == 0 || q == 2) ? -1.0 : 1.0;
    float sy = (q < 2) ? -1.0 : 1.0;
    vec3 m1 = vec3(0.0);
    vec3 m2 = vec3(0.0);
    for (int i = 0; i < 3; ++i) {
      float along = (float(i) + 0.5) / 3.0 * sx * dabPx;
      float across = 0.42 * sy * dabPx;
      vec2 offset = (strokeDir * along + strokePerp * across) * tx;
      vec3 c = texture(u_color, clamp(v_uv + offset, vec2(0.0), vec2(1.0))).rgb;
      m1 += c;
      m2 += c * c;
    }
    vec3 mean = m1 * (1.0 / 3.0);
    vec3 varVec = max(m2 * (1.0 / 3.0) - mean * mean, vec3(0.0));
    float variance = varVec.r + varVec.g + varVec.b;
    if (variance < bestVar) {
      bestVar = variance;
      bestMean = mean;
    }
  }

  // World-pinned bristle furrow streaks & impasto bevel specular relief
  float bristleCoord = dot(cellFrac.xz + cellFrac.xy * 0.5, strokePerp * 7.0 + vec2(3.1));
  float bristle = sin(bristleCoord * 6.2831853) * 0.5 + 0.5;
  float bristleDelta = (bristle - 0.5) * u_opBristle.x;
  vec3 impasto = bestMean * (1.0 + bristleDelta * 0.14);
  float ridgeHighlight = pow(max(bristle, 0.0), 4.0) * u_opDab.w * 0.12;
  impasto += vec3(ridgeHighlight) * (0.4 + 0.6 * opLuma(bestMean));

  // Optical depth glazing (deepens cool/warm background separation)
  if (hasDepth) {
    float glazeT = smoothstep(2.0, max(u_opCamera.w, 3.0), zc) * clamp(u_opGlaze.w, 0.0, 1.0);
    vec3 glazed = mix(impasto, impasto * (0.65 + 0.7 * u_opGlaze.rgb) + u_opGlaze.rgb * 0.25, glazeT);
    impasto = glazed;
  }
  outColor = vec4(impasto, src.a);
}
`;

const OIL_PAINT_WGSL = /* wgsl */ `
struct OilPaintUniforms {
  values: array<vec4<f32>, 9>, // [0]=texel/time, [1]=dab, [2]=glaze, [3]=camera, [4]=bristle, [5..8]=invViewProj
};
@group(0) @binding(0) var<uniform> u_pass: OilPaintUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;

fn op_luma(c: vec3<f32>) -> f32 { return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722)); }

fn op_hash31(p: vec3<f32>) -> f32 {
  var q = fract(p * vec3<f32>(0.1031, 0.1030, 0.0973));
  q = q + vec3<f32>(dot(q, q.yzx + vec3<f32>(33.33)));
  return fract((q.x + q.y) * q.z);
}

fn op_read_depth(uv: vec2<f32>) -> f32 {
  let sz = vec2<i32>(textureDimensions(u_depthLinear, 0));
  let p = clamp(vec2<i32>(uv * vec2<f32>(sz)), vec2<i32>(0), max(sz - vec2<i32>(1), vec2<i32>(0)));
  return textureLoad(u_depthLinear, p, 0).r;
}

fn op_world_pos(uv: vec2<f32>, depth: f32) -> vec3<f32> {
  let inv_vp = mat4x4<f32>(u_pass.values[5], u_pass.values[6], u_pass.values[7], u_pass.values[8]);
  let ndc = vec2<f32>(uv.x * 2.0 - 1.0, (1.0 - uv.y) * 2.0 - 1.0);
  let clip = inv_vp * vec4<f32>(ndc, 0.0, 1.0);
  let cam = u_pass.values[3].xyz;
  let ray = normalize(clip.xyz / max(abs(clip.w), 1e-4) - cam);
  return cam + ray * min(depth, 240.0);
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let tx = u_pass.values[0].xy;
  let dab = u_pass.values[1];
  let glaze = u_pass.values[2];
  let cam = u_pass.values[3];
  let bristle_cfg = u_pass.values[4];

  let src = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let zc = op_read_depth(uv);
  let has_depth = zc > 0.0001 && zc < 1e30;

  let proj_px = select(mix(dab.x, dab.y, 0.5), (dab.z / max(zc * tx.y, 1e-4)) * 0.45, has_depth);
  let dab_px = clamp(proj_px, dab.x, max(dab.y, dab.x));

  let world_pos = select(vec3<f32>(uv * 24.0, 0.0), op_world_pos(uv, zc), has_depth);
  let cell_size = max(dab.z, 0.02);
  let cell = floor(world_pos / cell_size);
  let cell_frac = fract(world_pos / cell_size);
  let cell_angle = op_hash31(cell) * 3.14159265;

  let gx = op_luma(textureSampleLevel(u_color, u_sampler, uv + vec2<f32>(tx.x, 0.0), 0.0).rgb) -
           op_luma(textureSampleLevel(u_color, u_sampler, uv - vec2<f32>(tx.x, 0.0), 0.0).rgb);
  let gy = op_luma(textureSampleLevel(u_color, u_sampler, uv + vec2<f32>(0.0, tx.y), 0.0).rgb) -
           op_luma(textureSampleLevel(u_color, u_sampler, uv - vec2<f32>(0.0, tx.y), 0.0).rgb);
  let g_len = length(vec2<f32>(gx, gy));
  let stroke_dir = select(vec2<f32>(cos(cell_angle), sin(cell_angle)), vec2<f32>(-gy, gx) / max(g_len, 1e-5), g_len > 0.015);
  let stroke_perp = vec2<f32>(-stroke_dir.y, stroke_dir.x);

  var best_mean = src.rgb;
  var best_var = 1e9;
  for (var q: i32 = 0; q < 4; q = q + 1) {
    let sx = select(1.0, -1.0, q == 0 || q == 2);
    let sy = select(1.0, -1.0, q < 2);
    var m1 = vec3<f32>(0.0);
    var m2 = vec3<f32>(0.0);
    for (var i: i32 = 0; i < 3; i = i + 1) {
      let along = (f32(i) + 0.5) / 3.0 * sx * dab_px;
      let across = 0.42 * sy * dab_px;
      let offset = (stroke_dir * along + stroke_perp * across) * tx;
      let c = textureSampleLevel(u_color, u_sampler, clamp(uv + offset, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
      m1 = m1 + c;
      m2 = m2 + c * c;
    }
    let mean = m1 * (1.0 / 3.0);
    let var_vec = max(m2 * (1.0 / 3.0) - mean * mean, vec3<f32>(0.0));
    let variance = var_vec.r + var_vec.g + var_vec.b;
    if (variance < best_var) {
      best_var = variance;
      best_mean = mean;
    }
  }

  let bristle_coord = dot(cell_frac.xz + cell_frac.xy * 0.5, stroke_perp * 7.0 + vec2<f32>(3.1));
  let bristle = sin(bristle_coord * 6.2831853) * 0.5 + 0.5;
  let bristle_delta = (bristle - 0.5) * bristle_cfg.x;
  var impasto = best_mean * (1.0 + bristle_delta * 0.14);
  let ridge_hi = pow(max(bristle, 0.0), 4.0) * dab.w * 0.12;
  impasto = impasto + vec3<f32>(ridge_hi) * (0.4 + 0.6 * op_luma(best_mean));

  if (has_depth) {
    let glaze_t = smoothstep(2.0, max(cam.w, 3.0), zc) * clamp(glaze.w, 0.0, 1.0);
    impasto = mix(impasto, impasto * (0.65 + 0.7 * glaze.rgb) + glaze.rgb * 0.25, glaze_t);
  }
  return vec4<f32>(impasto, src.a);
}
`;

export function buildOilPaintUniforms(options: OilPaintOptions = {}): Record<string, number | readonly number[]> {
  const minPx = clamp(options.minPx ?? 1.5, 0.5, 16);
  const maxPx = clamp(options.maxPx ?? 5.5, minPx, 24);
  return {
    u_opDab: [
      minPx,
      maxPx,
      clamp(options.worldDabSize ?? 0.18, 0.02, 4),
      clamp(options.impastoRelief ?? 0.32, 0, 1)
    ],
    u_opGlaze: [
      ...vec3Tuple(options.glazeColor, [0.16, 0.14, 0.20]),
      clamp(options.glazeStrength ?? 0.28, 0, 1)
    ],
    u_opCamera: [
      ...(options.cameraPos ?? [0, 0, 0]),
      clamp(options.glazeDistance ?? 65, 2, 10000)
    ],
    u_opBristle: [clamp(options.bristleStrength ?? 0.72, 0, 1), 0, 0, 0],
    u_opInvViewProj: mat4Array(options.invViewProj)
  };
}

/* ========================================================================== */
/* 3. WATERCOLOUR — Dry-pencil cross-hatching → wet-edge bleeding + tooth     */
/* ========================================================================== */

const WATERCOLOUR_GLSL_BODY = /* glsl */ `
uniform vec4 u_wcPaper;  // xyz: paperTint, w: paperTooth
uniform vec4 u_wcWash;   // x: wetEdge, y: washBleed, z: hatchStrength, w: granulation

float wcLuma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

float wcHash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float wcNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(wcHash21(i), wcHash21(i + vec2(1.0, 0.0)), f.x),
    mix(wcHash21(i + vec2(0.0, 1.0)), wcHash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

void main() {
  vec2 px = v_uv / max(u_texelSize, vec2(1e-5));
  // Cold-press cotton paper tooth (multi-octave fibre grain)
  float tooth = wcNoise(px * 0.18) * 0.55 + wcNoise(px * 0.52 + vec2(13.7, 5.1)) * 0.30 + wcNoise(px * 1.15 + vec2(4.2, 19.8)) * 0.15;
  vec2 jitter = (vec2(wcNoise(px * 0.09), wcNoise(px * 0.09 + vec2(31.4, 17.2))) - 0.5) * u_wcWash.y * u_texelSize;

  // Wet pigment bleed wash (5-tap organic capillary spread)
  vec4 center = texture(u_color, clamp(v_uv + jitter, vec2(0.0), vec2(1.0)));
  vec2 bleedStep = u_texelSize * u_wcWash.y;
  vec3 c1 = texture(u_color, clamp(v_uv + jitter + vec2(bleedStep.x, 0.0), vec2(0.0), vec2(1.0))).rgb;
  vec3 c2 = texture(u_color, clamp(v_uv + jitter - vec2(bleedStep.x, 0.0), vec2(0.0), vec2(1.0))).rgb;
  vec3 c3 = texture(u_color, clamp(v_uv + jitter + vec2(0.0, bleedStep.y), vec2(0.0), vec2(1.0))).rgb;
  vec3 c4 = texture(u_color, clamp(v_uv + jitter - vec2(0.0, bleedStep.y), vec2(0.0), vec2(1.0))).rgb;
  vec3 wash = center.rgb * 0.44 + (c1 + c2 + c3 + c4) * 0.14;

  // Wet-edge backrun darkening (pigment pools along wash colour/luma boundaries)
  float grad = length(c1 - c2) + length(c3 - c4);
  float wetPool = smoothstep(0.06, 0.45, grad) * u_wcWash.x;
  vec3 pooled = wash * (1.0 - wetPool * 0.42);

  // Pigment granulation & paper-tooth absorption
  float gran = (tooth - 0.5) * u_wcWash.w;
  pooled = clamp(pooled * (1.0 + gran * 0.28), vec3(0.0), vec3(1.0));
  float lum = wcLuma(pooled);

  // Progressive dry-pencil cross-hatching in mid-shadows and deep shadows
  float diagA = sin((px.x + px.y) * 0.85 + tooth * 2.2) * 0.5 + 0.5;
  float diagB = sin((px.x - px.y) * 0.85 - tooth * 2.2) * 0.5 + 0.5;
  float hatchMid = smoothstep(0.58, 0.22, lum) * smoothstep(0.62, 0.92, diagA);
  float hatchDeep = smoothstep(0.32, 0.06, lum) * smoothstep(0.64, 0.94, diagB);
  float pencil = clamp((hatchMid * 0.55 + hatchDeep * 0.75) * u_wcWash.z, 0.0, 0.85);
  vec3 graphite = vec3(0.16, 0.15, 0.17);
  vec3 result = mix(pooled, pooled * 0.45 + graphite * 0.55, pencil);

  // Lift bright highlights toward warm cotton paper & apply paper tooth texture
  float paperLift = smoothstep(0.76, 0.99, lum);
  result = mix(result, u_wcPaper.rgb, paperLift * 0.48);
  result *= mix(vec3(1.0), u_wcPaper.rgb * (0.91 + tooth * 0.18), u_wcPaper.w);

  outColor = vec4(result, center.a);
}
`;

const WATERCOLOUR_WGSL = /* wgsl */ `
struct WatercolourUniforms {
  values: array<vec4<f32>, 3>, // [0]=texel/time, [1]=paper, [2]=wash
};
@group(0) @binding(0) var<uniform> u_pass: WatercolourUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;

fn wc_luma(c: vec3<f32>) -> f32 { return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722)); }

fn wc_hash21(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.x + p3.y) * p3.z);
}

fn wc_noise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(
    mix(wc_hash21(i), wc_hash21(i + vec2<f32>(1.0, 0.0)), f.x),
    mix(wc_hash21(i + vec2<f32>(0.0, 1.0)), wc_hash21(i + vec2<f32>(1.0, 1.0)), f.x),
    f.y
  );
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let tx = u_pass.values[0].xy;
  let paper = u_pass.values[1];
  let wash_cfg = u_pass.values[2];

  let px = uv / max(tx, vec2<f32>(1e-5));
  let tooth = wc_noise(px * 0.18) * 0.55 + wc_noise(px * 0.52 + vec2<f32>(13.7, 5.1)) * 0.30 + wc_noise(px * 1.15 + vec2<f32>(4.2, 19.8)) * 0.15;
  let jitter = (vec2<f32>(wc_noise(px * 0.09), wc_noise(px * 0.09 + vec2<f32>(31.4, 17.2))) - vec2<f32>(0.5)) * wash_cfg.y * tx;

  let center = textureSampleLevel(u_color, u_sampler, clamp(uv + jitter, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0);
  let bleed_step = tx * wash_cfg.y;
  let c1 = textureSampleLevel(u_color, u_sampler, clamp(uv + jitter + vec2<f32>(bleed_step.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let c2 = textureSampleLevel(u_color, u_sampler, clamp(uv + jitter - vec2<f32>(bleed_step.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let c3 = textureSampleLevel(u_color, u_sampler, clamp(uv + jitter + vec2<f32>(0.0, bleed_step.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let c4 = textureSampleLevel(u_color, u_sampler, clamp(uv + jitter - vec2<f32>(0.0, bleed_step.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let wash = center.rgb * 0.44 + (c1 + c2 + c3 + c4) * 0.14;

  let grad = length(c1 - c2) + length(c3 - c4);
  let wet_pool = smoothstep(0.06, 0.45, grad) * wash_cfg.x;
  var pooled = wash * (1.0 - wet_pool * 0.42);

  let gran = (tooth - 0.5) * wash_cfg.w;
  pooled = clamp(pooled * (1.0 + gran * 0.28), vec3<f32>(0.0), vec3<f32>(1.0));
  let lum = wc_luma(pooled);

  let diag_a = sin((px.x + px.y) * 0.85 + tooth * 2.2) * 0.5 + 0.5;
  let diag_b = sin((px.x - px.y) * 0.85 - tooth * 2.2) * 0.5 + 0.5;
  let hatch_mid = smoothstep(0.58, 0.22, lum) * smoothstep(0.62, 0.92, diag_a);
  let hatch_deep = smoothstep(0.32, 0.06, lum) * smoothstep(0.64, 0.94, diag_b);
  let pencil = clamp((hatch_mid * 0.55 + hatch_deep * 0.75) * wash_cfg.z, 0.0, 0.85);
  let graphite = vec3<f32>(0.16, 0.15, 0.17);
  var result = mix(pooled, pooled * 0.45 + graphite * 0.55, pencil);

  let paper_lift = smoothstep(0.76, 0.99, lum);
  result = mix(result, paper.rgb, paper_lift * 0.48);
  result = result * mix(vec3<f32>(1.0), paper.rgb * (0.91 + tooth * 0.18), paper.w);

  return vec4<f32>(result, center.a);
}
`;

export function buildWatercolourUniforms(options: WatercolourOptions = {}): Record<string, number | readonly number[]> {
  return {
    u_wcPaper: [
      ...vec3Tuple(options.paperTint, [0.97, 0.95, 0.90]),
      clamp(options.paperTooth ?? 0.36, 0, 1)
    ],
    u_wcWash: [
      clamp(options.wetEdge ?? 0.52, 0, 1),
      clamp(options.washBleed ?? 2.2, 0.5, 6),
      clamp(options.hatchStrength ?? 0.55, 0, 1),
      clamp(options.granulation ?? 0.42, 0, 1)
    ]
  };
}

/* ========================================================================== */
/* 4. AFTER-RAIN CALTON — Edinburgh dual-HDRI silver mist + wet + tungsten    */
/* ========================================================================== */

const AFTER_RAIN_CALTON_GLSL_BODY = /* glsl */ `
uniform vec4 u_arcMist;      // xyz: mistColor, w: mistDensity
uniform vec4 u_arcWet;       // x: mistDistance, y: wetContrast, z: sunBreak, w: reserved
uniform vec4 u_arcTungsten;  // xyz: tungstenColor, w: tungstenStrength
uniform vec4 u_arcThresh;    // x: tungstenThreshold, yzw: reserved

float arcLuma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

float arcReadDepth(vec2 uv) {
  ivec2 sz = textureSize(u_depthLinear, 0);
  ivec2 p = clamp(ivec2(uv * vec2(sz)), ivec2(0), max(sz - ivec2(1), ivec2(0)));
  return texelFetch(u_depthLinear, p, 0).r;
}

void main() {
  vec4 src = texture(u_color, v_uv);
  float zc = arcReadDepth(v_uv);
  bool hasDepth = zc > 0.0001 && zc < 1e30;

  // Wet-surface micro-contrast: deepen damp slate mid-darks while sharpening specular sheen
  vec2 tx = u_texelSize;
  vec3 blur = (
    texture(u_color, v_uv + vec2(tx.x, 0.0)).rgb +
    texture(u_color, v_uv - vec2(tx.x, 0.0)).rgb +
    texture(u_color, v_uv + vec2(0.0, tx.y)).rgb +
    texture(u_color, v_uv - vec2(0.0, tx.y)).rgb
  ) * 0.25;
  vec3 micro = src.rgb + (src.rgb - blur) * (0.45 * u_arcWet.y);
  float lum = arcLuma(micro);
  float dampDarken = mix(1.0, 0.86, smoothstep(0.55, 0.08, lum) * u_arcWet.y);
  float sheenPop = 1.0 + smoothstep(0.42, 0.92, lum) * 0.22 * u_arcWet.y;
  vec3 graded = max(micro * dampDarken * sheenPop, vec3(0.0));

  // Cool North Sea slate-silver midtone/shadow balance + horizon sun-break warmth
  vec3 coolSilver = vec3(0.93, 0.98, 1.05);
  vec3 warmBreak = vec3(1.06, 1.00, 0.92);
  float horizonBand = exp(-pow((v_uv.y - 0.52) / 0.28, 2.0)) * u_arcWet.z;
  graded *= mix(coolSilver, warmBreak, horizonBand);

  // Tungsten practical highlight grade (Edinburgh 2800K streetlamps & windows)
  float practicalMask = smoothstep(u_arcThresh.x, u_arcThresh.x + 0.35, arcLuma(graded));
  vec3 tungstenBoost = mix(graded, graded * u_arcTungsten.rgb * 1.18 + u_arcTungsten.rgb * 0.06, practicalMask * u_arcTungsten.w);

  // Dual-HDRI silver rain-clearing mist veil over linear depth
  vec3 result = tungstenBoost;
  if (hasDepth) {
    float distT = 1.0 - exp(-zc / max(u_arcWet.x, 1.0));
    float mistAmt = clamp(distT * u_arcMist.w, 0.0, 0.92);
    vec3 mistTint = mix(u_arcMist.rgb, u_arcMist.rgb * warmBreak, horizonBand * 0.65);
    result = mix(result, mistTint, mistAmt);
  }
  outColor = vec4(result, src.a);
}
`;

const AFTER_RAIN_CALTON_WGSL = /* wgsl */ `
struct AfterRainCaltonUniforms {
  values: array<vec4<f32>, 5>, // [0]=texel/time, [1]=mist, [2]=wet, [3]=tungsten, [4]=thresh
};
@group(0) @binding(0) var<uniform> u_pass: AfterRainCaltonUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;

fn arc_luma(c: vec3<f32>) -> f32 { return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722)); }

fn arc_read_depth(uv: vec2<f32>) -> f32 {
  let sz = vec2<i32>(textureDimensions(u_depthLinear, 0));
  let p = clamp(vec2<i32>(uv * vec2<f32>(sz)), vec2<i32>(0), max(sz - vec2<i32>(1), vec2<i32>(0)));
  return textureLoad(u_depthLinear, p, 0).r;
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let tx = u_pass.values[0].xy;
  let mist = u_pass.values[1];
  let wet = u_pass.values[2];
  let tungsten = u_pass.values[3];
  let thresh = u_pass.values[4];

  let src = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let zc = arc_read_depth(uv);
  let has_depth = zc > 0.0001 && zc < 1e30;

  let blur = (
    textureSampleLevel(u_color, u_sampler, uv + vec2<f32>(tx.x, 0.0), 0.0).rgb +
    textureSampleLevel(u_color, u_sampler, uv - vec2<f32>(tx.x, 0.0), 0.0).rgb +
    textureSampleLevel(u_color, u_sampler, uv + vec2<f32>(0.0, tx.y), 0.0).rgb +
    textureSampleLevel(u_color, u_sampler, uv - vec2<f32>(0.0, tx.y), 0.0).rgb
  ) * 0.25;
  let micro = src.rgb + (src.rgb - blur) * (0.45 * wet.y);
  let lum = arc_luma(micro);
  let damp_darken = mix(1.0, 0.86, smoothstep(0.55, 0.08, lum) * wet.y);
  let sheen_pop = 1.0 + smoothstep(0.42, 0.92, lum) * 0.22 * wet.y;
  var graded = max(micro * damp_darken * sheen_pop, vec3<f32>(0.0));

  let cool_silver = vec3<f32>(0.93, 0.98, 1.05);
  let warm_break = vec3<f32>(1.06, 1.00, 0.92);
  let horizon_y = 1.0 - uv.y;
  let dy = (horizon_y - 0.52) / 0.28;
  let horizon_band = exp(-(dy * dy)) * wet.z;
  graded = graded * mix(cool_silver, warm_break, horizon_band);

  let practical_mask = smoothstep(thresh.x, thresh.x + 0.35, arc_luma(graded));
  var result = mix(graded, graded * tungsten.rgb * 1.18 + tungsten.rgb * 0.06, practical_mask * tungsten.w);

  if (has_depth) {
    let dist_t = 1.0 - exp(-zc / max(wet.x, 1.0));
    let mist_amt = clamp(dist_t * mist.w, 0.0, 0.92);
    let mist_tint = mix(mist.rgb, mist.rgb * warm_break, horizon_band * 0.65);
    result = mix(result, mist_tint, mist_amt);
  }
  return vec4<f32>(result, src.a);
}
`;

export function buildAfterRainCaltonUniforms(options: AfterRainCaltonOptions = {}): Record<string, number | readonly number[]> {
  return {
    u_arcMist: [
      ...vec3Tuple(options.mistColor, [0.58, 0.65, 0.71]),
      clamp(options.mistDensity ?? 0.42, 0, 1)
    ],
    u_arcWet: [
      clamp(options.mistDistance ?? 85, 2, 10000),
      clamp(options.wetContrast ?? 0.48, 0, 1),
      clamp(options.sunBreak ?? 0.38, 0, 1),
      0
    ],
    u_arcTungsten: [
      ...vec3Tuple(options.tungstenColor, [1.0, 0.76, 0.42]),
      clamp(options.tungstenStrength ?? 0.65, 0, 1)
    ],
    u_arcThresh: [clamp(options.tungstenThreshold ?? 0.62, 0.1, 4), 0, 0, 0]
  };
}

/* ========================================================================== */
/* 5. BODYCAM — Equidistant fisheye tan(r*halfAngle), 7-tap r² fringe, r⁴     */
/*    smear, hunting auto-exposure, sensor highlight clipping & CMOS grain    */
/* ========================================================================== */

const BODYCAM_GLSL_BODY = /* glsl */ `
uniform vec4 u_bcOptics; // x: halfAngleRad, y: fringe, z: smear, w: aspect
uniform vec4 u_bcSensor; // x: autoExposureHunt, y: noise, z: tanHalfAngle, w: reserved

uvec2 bcPcg2d(uvec2 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * 1664525u;
  v.y += v.x * 1664525u;
  v ^= v >> 16u;
  v.x += v.y * 1664525u;
  v.y += v.x * 1664525u;
  v ^= v >> 16u;
  return v;
}

vec2 bcFisheyeUv(vec2 uv, float halfAngle, float tanHalf, float aspect, out float outR, out float inBounds) {
  vec2 centered = (uv * 2.0 - 1.0) * vec2(aspect, 1.0);
  float maxR = length(vec2(aspect, 1.0));
  float r = length(centered) / maxR;
  outR = r;
  if (r < 1e-5) {
    inBounds = 1.0;
    return uv;
  }
  // Equidistant fisheye projection: r_src = tan(r * halfAngle) / tan(halfAngle)
  float rWarped = tan(min(r, 0.999) * halfAngle) / max(tanHalf, 1e-4);
  vec2 dir = centered / length(centered);
  vec2 warped = dir * (rWarped * maxR) / vec2(aspect, 1.0);
  vec2 sampleUv = warped * 0.5 + 0.5;
  inBounds = step(0.0, sampleUv.x) * step(sampleUv.x, 1.0) * step(0.0, sampleUv.y) * step(sampleUv.y, 1.0);
  return clamp(sampleUv, vec2(0.0005), vec2(0.9995));
}

void main() {
  float halfAngle = u_bcOptics.x;
  float fringe = u_bcOptics.y;
  float smear = u_bcOptics.z;
  float aspect = max(u_bcOptics.w, 0.25);
  float tanHalf = max(u_bcSensor.z, 1e-4);

  float r = 0.0;
  float inBounds = 1.0;
  vec2 baseUv = bcFisheyeUv(v_uv, halfAngle, tanHalf, aspect, r, inBounds);
  vec2 radial = baseUv - vec2(0.5);
  float r2 = r * r;
  float r4 = r2 * r2;

  // 7-tap radial chromatic fringe proportional to r² + peripheral optical smear proportional to r⁴
  vec3 spectralWeights[7];
  spectralWeights[0] = vec3(1.00, 0.08, 0.00);
  spectralWeights[1] = vec3(0.86, 0.36, 0.00);
  spectralWeights[2] = vec3(0.45, 0.85, 0.05);
  spectralWeights[3] = vec3(0.14, 1.00, 0.14);
  spectralWeights[4] = vec3(0.04, 0.82, 0.52);
  spectralWeights[5] = vec3(0.00, 0.32, 0.88);
  spectralWeights[6] = vec3(0.00, 0.06, 1.00);

  vec3 accum = vec3(0.0);
  vec3 normSum = vec3(0.0);
  vec2 tang = vec2(-radial.y, radial.x);
  float fringeAmp = r2 * fringe * 0.032;
  float smearAmp = r4 * smear * 0.045;

  for (int i = 0; i < 7; ++i) {
    float t = (float(i) / 3.0) - 1.0; // [-1 .. +1]
    vec2 tapUv = clamp(baseUv + radial * (t * fringeAmp) + tang * (t * smearAmp), vec2(0.0005), vec2(0.9995));
    vec3 tap = texture(u_color, tapUv).rgb;
    vec3 w = spectralWeights[i];
    accum += tap * w;
    normSum += w;
  }
  vec3 col = accum / max(normSum, vec3(1e-4));

  // Hunting auto-exposure oscillator (emulates cheap bodycam AGC gain hunt)
  float huntWave = sin(u_time * 1.35) * 0.55 + sin(u_time * 2.91 + 1.2) * 0.30 + sin(u_time * 0.57 + 2.6) * 0.15;
  float exposureGain = exp2(huntWave * u_bcSensor.x * 0.85);
  col *= exposureGain;

  // CMOS sensor highlight clipping (hard well saturation + slight green/white clip bloom)
  float clipKnee = 0.88;
  vec3 excess = max(col - vec3(clipKnee), vec3(0.0));
  float excessLuma = dot(excess, vec3(0.35, 0.45, 0.20));
  col = min(col + vec3(excessLuma * 0.55), vec3(1.0));

  // CMOS temporal grain + subtle horizontal scanline readout shimmer
  uvec2 pix = uvec2(v_uv / max(u_texelSize, vec2(1e-5)));
  uint frameSeed = uint(floor(u_time * 30.0)) * 747796405u;
  vec2 rnd = vec2(bcPcg2d(pix + uvec2(frameSeed, frameSeed >> 3u))) / 4294967296.0;
  float rowNoise = float(bcPcg2d(uvec2(pix.y, frameSeed)).x) / 4294967296.0 - 0.5;
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float sensorGain = mix(1.25, 0.45, clamp(luma, 0.0, 1.0));
  float grain = ((rnd.x + rnd.y - 1.0) * 0.85 + rowNoise * 0.18) * u_bcSensor.y * sensorGain;
  col = clamp(col + vec3(grain), vec3(0.0), vec3(1.0));

  // Barrel housing vignette
  float barrelVig = smoothstep(1.12, 0.52, r);
  col *= mix(0.22, 1.0, barrelVig) * inBounds;
  outColor = vec4(col, 1.0);
}
`;

const BODYCAM_WGSL = /* wgsl */ `
struct BodycamUniforms {
  values: array<vec4<f32>, 3>, // [0]=texel/time, [1]=optics(halfAngleRad,fringe,smear,aspect), [2]=sensor(hunt,noise,tanHalf,0)
};
@group(0) @binding(0) var<uniform> u_pass: BodycamUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;

fn bc_pcg2d(v_in: vec2<u32>) -> vec2<u32> {
  var v = v_in * vec2<u32>(1664525u) + vec2<u32>(1013904223u);
  v.x = v.x + v.y * 1664525u;
  v.y = v.y + v.x * 1664525u;
  v = v ^ (v >> vec2<u32>(16u));
  v.x = v.x + v.y * 1664525u;
  v.y = v.y + v.x * 1664525u;
  v = v ^ (v >> vec2<u32>(16u));
  return v;
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let tx = u_pass.values[0].xy;
  let time_s = u_pass.values[0].z;
  let half_angle = u_pass.values[1].x;
  let fringe = u_pass.values[1].y;
  let smear = u_pass.values[1].z;
  let aspect = max(u_pass.values[1].w, 0.25);
  let hunt = u_pass.values[2].x;
  let noise_amp = u_pass.values[2].y;
  let tan_half = max(u_pass.values[2].z, 1e-4);

  let centered = (uv * 2.0 - vec2<f32>(1.0)) * vec2<f32>(aspect, 1.0);
  let max_r = length(vec2<f32>(aspect, 1.0));
  let r = length(centered) / max_r;
  var base_uv = uv;
  var in_bounds = 1.0;
  if (r >= 1e-5) {
    let r_warped = tan(min(r, 0.999) * half_angle) / tan_half;
    let dir = centered / length(centered);
    let warped = dir * (r_warped * max_r) / vec2<f32>(aspect, 1.0);
    let sample_uv = warped * 0.5 + vec2<f32>(0.5);
    in_bounds = select(0.0, 1.0, sample_uv.x >= 0.0 && sample_uv.x <= 1.0 && sample_uv.y >= 0.0 && sample_uv.y <= 1.0);
    base_uv = clamp(sample_uv, vec2<f32>(0.0005), vec2<f32>(0.9995));
  }

  let radial = base_uv - vec2<f32>(0.5);
  let tang = vec2<f32>(-radial.y, radial.x);
  let r2 = r * r;
  let r4 = r2 * r2;
  let fringe_amp = r2 * fringe * 0.032;
  let smear_amp = r4 * smear * 0.045;

  var weights = array<vec3<f32>, 7>(
    vec3<f32>(1.00, 0.08, 0.00),
    vec3<f32>(0.86, 0.36, 0.00),
    vec3<f32>(0.45, 0.85, 0.05),
    vec3<f32>(0.14, 1.00, 0.14),
    vec3<f32>(0.04, 0.82, 0.52),
    vec3<f32>(0.00, 0.32, 0.88),
    vec3<f32>(0.00, 0.06, 1.00)
  );

  var accum = vec3<f32>(0.0);
  var norm_sum = vec3<f32>(0.0);
  for (var i: i32 = 0; i < 7; i = i + 1) {
    let t = (f32(i) / 3.0) - 1.0;
    let tap_uv = clamp(base_uv + radial * (t * fringe_amp) + tang * (t * smear_amp), vec2<f32>(0.0005), vec2<f32>(0.9995));
    let tap = textureSampleLevel(u_color, u_sampler, tap_uv, 0.0).rgb;
    let w = weights[i];
    accum = accum + tap * w;
    norm_sum = norm_sum + w;
  }
  var col = accum / max(norm_sum, vec3<f32>(1e-4));

  let hunt_wave = sin(time_s * 1.35) * 0.55 + sin(time_s * 2.91 + 1.2) * 0.30 + sin(time_s * 0.57 + 2.6) * 0.15;
  col = col * exp2(hunt_wave * hunt * 0.85);

  let excess = max(col - vec3<f32>(0.88), vec3<f32>(0.0));
  let excess_luma = dot(excess, vec3<f32>(0.35, 0.45, 0.20));
  col = min(col + vec3<f32>(excess_luma * 0.55), vec3<f32>(1.0));

  let pix = vec2<u32>(uv / max(tx, vec2<f32>(1e-5)));
  let frame_seed = u32(floor(max(time_s, 0.0) * 30.0)) * 747796405u;
  let rnd = vec2<f32>(bc_pcg2d(pix + vec2<u32>(frame_seed, frame_seed >> 3u))) / 4294967296.0;
  let row_noise = f32(bc_pcg2d(vec2<u32>(pix.y, frame_seed)).x) / 4294967296.0 - 0.5;
  let luma = dot(col, vec3<f32>(0.2126, 0.7152, 0.0722));
  let sensor_gain = mix(1.25, 0.45, clamp(luma, 0.0, 1.0));
  let grain = ((rnd.x + rnd.y - 1.0) * 0.85 + row_noise * 0.18) * noise_amp * sensor_gain;
  col = clamp(col + vec3<f32>(grain), vec3<f32>(0.0), vec3<f32>(1.0));

  let barrel_vig = smoothstep(1.12, 0.52, r);
  col = col * mix(0.22, 1.0, barrel_vig) * in_bounds;
  return vec4<f32>(col, 1.0);
}
`;

export function buildBodycamUniforms(options: BodycamOptions = {}): Record<string, number | readonly number[]> {
  const halfAngleDeg = clamp(options.halfAngleDeg ?? 72, 25, 89);
  const halfAngleRad = (halfAngleDeg * Math.PI) / 180;
  return {
    u_bcOptics: [
      halfAngleRad,
      clamp(options.fringe ?? 0.42, 0, 2),
      clamp(options.smear ?? 0.35, 0, 2),
      clamp(options.aspect ?? 16 / 9, 0.25, 4)
    ],
    u_bcSensor: [
      clamp(options.autoExposureHunt ?? 0.18, 0, 1),
      clamp(options.noise ?? 0.12, 0, 1),
      Math.tan(halfAngleRad),
      0
    ]
  };
}

/* ========================================================================== */
/* 6. RETRO DITHER — 360p quantization + 4×4 Bayer ordered dither + soft up   */
/* ========================================================================== */

const RETRO_DITHER_GLSL_BODY = /* glsl */ `
uniform vec4 u_rdParams; // x: virtualWidth, y: virtualHeight, z: levels, w: bayerStrength
uniform vec4 u_rdFilter; // x: softUpscale, yzw: reserved

float rdBayer4x4(ivec2 p) {
  uint x = uint(p.x) & 3u;
  uint y = uint(p.y) & 3u;
  uint x0 = x & 1u;
  uint x1 = (x >> 1u) & 1u;
  uint y0 = y & 1u;
  uint y1 = (y >> 1u) & 1u;
  uint idx = ((x0 ^ y0) << 3u) | (y0 << 2u) | ((x1 ^ y1) << 1u) | y1;
  return (float(idx) + 0.5) / 16.0 - 0.5;
}

void main() {
  vec2 vRes = max(u_rdParams.xy, vec2(16.0));
  vec2 vPos = v_uv * vRes;
  vec2 vCell = floor(vPos);
  vec2 vFrac = fract(vPos);

  // Soft pixel reconstruction upscale (sharp-bilinear sub-pixel anti-aliasing)
  float soft = clamp(u_rdFilter.x, 0.0, 1.0);
  vec2 reconUv;
  if (soft > 0.001) {
    vec2 edge = max(vec2(0.05), vec2(soft * 0.45));
    vec2 smoothF = clamp((vFrac - (0.5 - edge)) / max(2.0 * edge, vec2(1e-4)), vec2(0.0), vec2(1.0));
    reconUv = (vCell + 0.5 + (smoothF - 0.5) * soft) / vRes;
  } else {
    reconUv = (vCell + 0.5) / vRes;
  }

  vec4 src = texture(u_color, clamp(reconUv, vec2(0.0005), vec2(0.9995)));
  float levels = max(u_rdParams.z, 2.0);
  float steps = levels - 1.0;
  float bayer = rdBayer4x4(ivec2(vCell)) * clamp(u_rdParams.w, 0.0, 1.0);
  vec3 quantized = floor(clamp(src.rgb + vec3(bayer / steps), vec3(0.0), vec3(1.0)) * steps + 0.5) / steps;
  outColor = vec4(quantized, src.a);
}
`;

const RETRO_DITHER_WGSL = /* wgsl */ `
struct RetroDitherUniforms {
  values: array<vec4<f32>, 3>, // [0]=texel/time, [1]=params(vW,vH,levels,bayer), [2]=filter(softUpscale,0,0,0)
};
@group(0) @binding(0) var<uniform> u_pass: RetroDitherUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;

fn rd_bayer4x4(p: vec2<i32>) -> f32 {
  let x = u32(p.x) & 3u;
  let y = u32(p.y) & 3u;
  let x0 = x & 1u;
  let x1 = (x >> 1u) & 1u;
  let y0 = y & 1u;
  let y1 = (y >> 1u) & 1u;
  let idx = ((x0 ^ y0) << 3u) | (y0 << 2u) | ((x1 ^ y1) << 1u) | y1;
  return (f32(idx) + 0.5) / 16.0 - 0.5;
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let params = u_pass.values[1];
  let filt = u_pass.values[2];
  let v_res = max(params.xy, vec2<f32>(16.0));
  let v_pos = uv * v_res;
  let v_cell = floor(v_pos);
  let v_frac = fract(v_pos);

  let soft = clamp(filt.x, 0.0, 1.0);
  var recon_uv = (v_cell + vec2<f32>(0.5)) / v_res;
  if (soft > 0.001) {
    let edge = max(vec2<f32>(0.05), vec2<f32>(soft * 0.45));
    let smooth_f = clamp((v_frac - (vec2<f32>(0.5) - edge)) / max(2.0 * edge, vec2<f32>(1e-4)), vec2<f32>(0.0), vec2<f32>(1.0));
    recon_uv = (v_cell + vec2<f32>(0.5) + (smooth_f - vec2<f32>(0.5)) * soft) / v_res;
  }

  let src = textureSampleLevel(u_color, u_sampler, clamp(recon_uv, vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0);
  let levels = max(params.z, 2.0);
  let steps = levels - 1.0;
  let bayer = rd_bayer4x4(vec2<i32>(v_cell)) * clamp(params.w, 0.0, 1.0);
  let quantized = floor(clamp(src.rgb + vec3<f32>(bayer / steps), vec3<f32>(0.0), vec3<f32>(1.0)) * steps + vec3<f32>(0.5)) / steps;
  return vec4<f32>(quantized, src.a);
}
`;

export function buildRetroDitherUniforms(options: RetroDitherOptions = {}): Record<string, number | readonly number[]> {
  const height = Math.round(clamp(options.height ?? 360, 60, 1080));
  const aspect = clamp(options.aspect ?? 16 / 9, 0.25, 4);
  const width = Math.max(16, Math.round(height * aspect));
  const levels = Math.round(clamp(options.levels ?? 32, 2, 256));
  const bayer = typeof options.bayer === "boolean" ? (options.bayer ? 1 : 0) : clamp(options.bayer ?? 1, 0, 1);
  const softUpscale = typeof options.softUpscale === "boolean"
    ? (options.softUpscale ? 0.55 : 0)
    : clamp(options.softUpscale ?? 0.55, 0, 1);
  return {
    u_rdParams: [width, height, levels, bayer],
    u_rdFilter: [softUpscale, 0, 0, 0]
  };
}

/* ========================================================================== */
/* 7. FILM STOCK — Edinburgh 35mm analytic neutral-black / cyan-shadow /      */
/*    highlight-shoulder curve + luminance-bell silver-halide grain           */
/* ========================================================================== */

const FILM_STOCK_GLSL_BODY = /* glsl */ `
uniform vec4 u_fsCurve;     // x: toeFloor, y: toeSlope, z: shoulderKnee, w: contrast
uniform vec4 u_fsShadow;    // xyz: cyanShadow, w: saturation
uniform vec4 u_fsHighlight; // xyz: highlightTint, w: grain
uniform vec4 u_fsCamera;    // x: shutterDeg, y: shiftX, z: shiftY, w: reserved

uvec2 fsPcg2d(uvec2 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * 1664525u;
  v.y += v.x * 1664525u;
  v ^= v >> 16u;
  v.x += v.y * 1664525u;
  v.y += v.x * 1664525u;
  v ^= v >> 16u;
  return v;
}

float fsShoulder(float x, float k, float slope) {
  if (x <= k) return x;
  float span = max(1.0 - k, 1e-4);
  return k + (span * (x - k)) / (span + (x - k) * slope);
}

void main() {
  vec4 src = texture(u_color, v_uv);
  vec3 c = max(src.rgb, vec3(0.0));
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float shadowWeight = pow(clamp(1.0 - luma * 2.4, 0.0, 1.0), 2.0);
  float hiWeight = clamp((luma - 0.45) / 0.55, 0.0, 1.0);

  // Saturation + contrast pivot + analytic highlight shoulder + neutral-black toe
  vec3 sat = vec3(luma) + (c - vec3(luma)) * u_fsShadow.w;
  vec3 piv = max((sat - vec3(0.18)) * u_fsCurve.w + vec3(0.18), vec3(0.0));
  vec3 curved = vec3(
    fsShoulder(piv.r, u_fsCurve.z, u_fsCurve.y),
    fsShoulder(piv.g, u_fsCurve.z, u_fsCurve.y),
    fsShoulder(piv.b, u_fsCurve.z, u_fsCurve.y)
  );
  vec3 withToe = vec3(u_fsCurve.x) + curved * (1.0 - u_fsCurve.x);
  vec3 graded = withToe * mix(vec3(1.0), u_fsHighlight.rgb, hiWeight) + u_fsShadow.rgb * shadowWeight;

  // Luminance-bell silver halide grain (peaks in midtones, quiet in blacks & speculars)
  float gLum = dot(graded, vec3(0.2126, 0.7152, 0.0722));
  float bell = exp(-pow((gLum - 0.45) / 0.32, 2.0));
  float cadence = clamp(u_fsCamera.x / 180.0, 0.25, 2.0);
  uvec2 pix = uvec2(v_uv / max(u_texelSize, vec2(1e-5)));
  uint frameSeed = uint(floor(max(u_time, 0.0) * 24.0)) * 747796405u;
  vec2 rnd = vec2(fsPcg2d(pix + uvec2(frameSeed, frameSeed >> 2u))) / 4294967296.0;
  float grain = (rnd.x + rnd.y - 1.0) * u_fsHighlight.w * bell * sqrt(cadence);

  outColor = vec4(clamp(graded + vec3(grain), vec3(0.0), vec3(1.0)), src.a);
}
`;

const FILM_STOCK_WGSL = /* wgsl */ `
struct FilmStockUniforms {
  values: array<vec4<f32>, 5>, // [0]=texel/time, [1]=curve, [2]=shadow, [3]=highlight, [4]=camera
};
@group(0) @binding(0) var<uniform> u_pass: FilmStockUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;

fn fs_pcg2d(v_in: vec2<u32>) -> vec2<u32> {
  var v = v_in * vec2<u32>(1664525u) + vec2<u32>(1013904223u);
  v.x = v.x + v.y * 1664525u;
  v.y = v.y + v.x * 1664525u;
  v = v ^ (v >> vec2<u32>(16u));
  v.x = v.x + v.y * 1664525u;
  v.y = v.y + v.x * 1664525u;
  v = v ^ (v >> vec2<u32>(16u));
  return v;
}

fn fs_shoulder(x: f32, k: f32, slope: f32) -> f32 {
  if (x <= k) { return x; }
  let span = max(1.0 - k, 1e-4);
  return k + (span * (x - k)) / (span + (x - k) * slope);
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let tx = u_pass.values[0].xy;
  let time_s = u_pass.values[0].z;
  let curve = u_pass.values[1];
  let shadow_cfg = u_pass.values[2];
  let hi_cfg = u_pass.values[3];
  let cam = u_pass.values[4];

  let src = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let c = max(src.rgb, vec3<f32>(0.0));
  let luma = dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
  let s_base = clamp(1.0 - luma * 2.4, 0.0, 1.0);
  let shadow_weight = s_base * s_base;
  let hi_weight = clamp((luma - 0.45) / 0.55, 0.0, 1.0);

  let sat = vec3<f32>(luma) + (c - vec3<f32>(luma)) * shadow_cfg.w;
  let piv = max((sat - vec3<f32>(0.18)) * curve.w + vec3<f32>(0.18), vec3<f32>(0.0));
  let curved = vec3<f32>(
    fs_shoulder(piv.r, curve.z, curve.y),
    fs_shoulder(piv.g, curve.z, curve.y),
    fs_shoulder(piv.b, curve.z, curve.y)
  );
  let with_toe = vec3<f32>(curve.x) + curved * (1.0 - curve.x);
  let graded = with_toe * mix(vec3<f32>(1.0), hi_cfg.rgb, hi_weight) + shadow_cfg.rgb * shadow_weight;

  let g_lum = dot(graded, vec3<f32>(0.2126, 0.7152, 0.0722));
  let d_bell = (g_lum - 0.45) / 0.32;
  let bell = exp(-(d_bell * d_bell));
  let cadence = clamp(cam.x / 180.0, 0.25, 2.0);
  let pix = vec2<u32>(uv / max(tx, vec2<f32>(1e-5)));
  let frame_seed = u32(floor(max(time_s, 0.0) * 24.0)) * 747796405u;
  let rnd = vec2<f32>(fs_pcg2d(pix + vec2<u32>(frame_seed, frame_seed >> 2u))) / 4294967296.0;
  let grain = (rnd.x + rnd.y - 1.0) * hi_cfg.w * bell * sqrt(cadence);

  return vec4<f32>(clamp(graded + vec3<f32>(grain), vec3<f32>(0.0), vec3<f32>(1.0)), src.a);
}
`;

export function buildFilmStockUniforms(options: FilmStockOptions = {}): Record<string, number | readonly number[]> {
  const stockId = options.stock ?? "edinburgh-35mm";
  const preset = FILM_STOCK_PRESETS[stockId];
  if (!preset) {
    throw new RangeError(`Unknown film stock "${String(stockId)}". Expected edinburgh-35mm | kodak-2383 | tungsten-500t.`);
  }
  return {
    u_fsCurve: [preset.toeFloor, preset.toeSlope, preset.shoulderKnee, preset.contrast],
    u_fsShadow: [...preset.cyanShadow, preset.saturation],
    u_fsHighlight: [...preset.highlightTint, clamp(options.grain ?? preset.defaultGrain, 0, 1)],
    u_fsCamera: [
      clamp(options.shutterDeg ?? 180, 1, 360),
      clamp(options.shiftX ?? 0, -0.5, 0.5),
      clamp(options.shiftY ?? 0, -0.5, 0.5),
      0
    ]
  };
}

function makeBundle(
  id: StylizedShaderId,
  fragmentBodyGlsl: string,
  wgsl: string,
  inputs: readonly StylizedPostInput[],
  order: StylizedPostOrder,
  defaultUniforms: Readonly<Record<string, number | readonly number[]>>
): StylizedShaderBundle {
  return Object.freeze({
    id,
    fragmentBodyGlsl,
    glsl: `${STYLIZED_STANDALONE_GLSL_PRELUDE}${fragmentBodyGlsl}`,
    wgsl,
    inputs,
    order,
    defaultUniforms: Object.freeze({ ...defaultUniforms })
  });
}

/** Complete registry of all 7 dual GLSL ES 3.00 + WGSL stylized & optical shader bundles. */
export const STYLIZED_LOOK_SHADERS: Readonly<Record<StylizedShaderId, StylizedShaderBundle>> = Object.freeze({
  "painted-valley": makeBundle(
    "painted-valley",
    PAINTED_VALLEY_GLSL_BODY,
    PAINTED_VALLEY_WGSL,
    ["color", "depth"],
    "after-tonemap",
    buildPaintedValleyUniforms()
  ),
  "oil-paint": makeBundle(
    "oil-paint",
    OIL_PAINT_GLSL_BODY,
    OIL_PAINT_WGSL,
    ["color", "depth"],
    "after-tonemap",
    buildOilPaintUniforms()
  ),
  watercolour: makeBundle(
    "watercolour",
    WATERCOLOUR_GLSL_BODY,
    WATERCOLOUR_WGSL,
    ["color"],
    "after-tonemap",
    buildWatercolourUniforms()
  ),
  "after-rain-calton": makeBundle(
    "after-rain-calton",
    AFTER_RAIN_CALTON_GLSL_BODY,
    AFTER_RAIN_CALTON_WGSL,
    ["color", "depth"],
    "after-tonemap",
    buildAfterRainCaltonUniforms()
  ),
  bodycam: makeBundle(
    "bodycam",
    BODYCAM_GLSL_BODY,
    BODYCAM_WGSL,
    ["color"],
    "after-tonemap",
    buildBodycamUniforms()
  ),
  "retro-dither": makeBundle(
    "retro-dither",
    RETRO_DITHER_GLSL_BODY,
    RETRO_DITHER_WGSL,
    ["color"],
    "after-tonemap",
    buildRetroDitherUniforms()
  ),
  "film-stock": makeBundle(
    "film-stock",
    FILM_STOCK_GLSL_BODY,
    FILM_STOCK_WGSL,
    ["color"],
    "after-tonemap",
    buildFilmStockUniforms()
  )
});

export interface StylizedLookPresetDescriptor {
  readonly mode: StylizedLookMode;
  readonly shaderId: StylizedShaderId;
  readonly label: string;
  readonly background: string;
  readonly keyColor: string;
  readonly keyIntensity: number;
  readonly fillPreset: "neutral" | "studio" | "night";
  readonly fillIntensity: number;
  readonly fogColor: string;
  readonly fogDensity: number;
  readonly grade: { readonly contrast: number; readonly saturation: number; readonly temperature: number };
  readonly attribution: string;
}

/** Authored stylized look presets pairing world lighting/fog balance with dual shaders. */
export const STYLIZED_LOOK_PRESETS: Readonly<Record<StylizedLookMode, StylizedLookPresetDescriptor>> = Object.freeze({
  "painted-valley": Object.freeze({
    mode: "painted-valley",
    shaderId: "painted-valley",
    label: "Painted Valley (Ghibli Hand-Painted)",
    background: "#8ebce0",
    keyColor: "#fff1d0",
    keyIntensity: 2.4,
    fillPreset: "neutral",
    fillIntensity: 0.72,
    fogColor: "#a6c7e2",
    fogDensity: 0.0085,
    grade: Object.freeze({ contrast: 1.06, saturation: 1.14, temperature: 0.08 }),
    attribution: "blendi/painted-valley (MIT)"
  }),
  "oil-paint": Object.freeze({
    mode: "oil-paint",
    shaderId: "oil-paint",
    label: "Oil Paint (World-Pinned Impasto)",
    background: "#26232e",
    keyColor: "#ffdfb4",
    keyIntensity: 2.2,
    fillPreset: "studio",
    fillIntensity: 0.55,
    fogColor: "#2c2838",
    fogDensity: 0.011,
    grade: Object.freeze({ contrast: 1.14, saturation: 1.12, temperature: 0.05 }),
    attribution: "blendi/oil-paint (MIT)"
  }),
  watercolour: Object.freeze({
    mode: "watercolour",
    shaderId: "watercolour",
    label: "Watercolour (Dry-Pencil & Wet Wash)",
    background: "#ebe6da",
    keyColor: "#fff7e8",
    keyIntensity: 2.0,
    fillPreset: "neutral",
    fillIntensity: 0.85,
    fogColor: "#efeae0",
    fogDensity: 0.006,
    grade: Object.freeze({ contrast: 0.96, saturation: 0.92, temperature: 0.04 }),
    attribution: "blendi/watercolour (MIT)"
  }),
  "dither-ps1": Object.freeze({
    mode: "dither-ps1",
    shaderId: "retro-dither",
    label: "Retro 360p Bayer Dither (PS1)",
    background: "#1c202c",
    keyColor: "#ffe9c6",
    keyIntensity: 1.9,
    fillPreset: "neutral",
    fillIntensity: 0.48,
    fogColor: "#202636",
    fogDensity: 0.022,
    grade: Object.freeze({ contrast: 1.12, saturation: 1.05, temperature: -0.02 }),
    attribution: "blendi/meadow-blade (MIT)"
  }),
  "after-rain-calton": Object.freeze({
    mode: "after-rain-calton",
    shaderId: "after-rain-calton",
    label: "After Rain Calton (Edinburgh Silver Mist)",
    background: "#50606e",
    keyColor: "#e6eef8",
    keyIntensity: 1.85,
    fillPreset: "neutral",
    fillIntensity: 0.62,
    fogColor: "#7a8996",
    fogDensity: 0.012,
    grade: Object.freeze({ contrast: 1.15, saturation: 0.94, temperature: -0.06 }),
    attribution: "w1379/Edinburgh-Through-the-Lens (MIT)"
  })
});

/** Resolves a `StylizedShaderId` or `StylizedLookMode` (including `"dither-ps1"`) to its dual shader bundle. */
export function getStylizedShaderSources(id: StylizedShaderId | StylizedLookMode): StylizedShaderBundle {
  const mapped: StylizedShaderId = id === "dither-ps1" ? "retro-dither" : id;
  const bundle = STYLIZED_LOOK_SHADERS[mapped];
  if (!bundle) {
    throw new RangeError(`Unknown stylized shader "${String(id)}".`);
  }
  return bundle;
}
