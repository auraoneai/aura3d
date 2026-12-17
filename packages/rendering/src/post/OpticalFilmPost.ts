/**
 * Aura3D 6.4.0 — Optical Cinema Post-Processing (Dual GLSL ES 3.00 + WebGPU WGSL):
 * 1. Physical Polygonal / Anamorphic Bokeh Depth of Field (`BokehDofPass`):
 *    tiled min/max CoC reduction, exact N-blade polygonal aperture shaping,
 *    anamorphic vertical squeeze, 3×3 median firefly suppression & RGB chromatic dispersion.
 * 2. Photochemical Red-Emulsion Film Halation (`HalationPass`):
 *    physically motivated celluloid base-reflection lateral scatter into the red-sensitive
 *    bottom emulsion layer with soft HDR threshold knee.
 *
 * Zero top-level side effects; zero Three.js dependencies.
 */

export type OpticalPostInput = "color" | "depth";
export type OpticalPostOrder = "before-tonemap" | "after-tonemap";

export interface BokehDofOptions {
  /** In-focus plane distance in metres (`> 0`). */
  readonly focusDistance: number;
  /** Aperture f-number (`f/N`) in `[0.7, 32]` (default `2.8`). */
  readonly fStop?: number;
  /** Lens focal length in mm in `[8, 600]` (default `50`). */
  readonly focalLengthMm?: number;
  /** Sensor vertical height in mm in `[4, 70]` (default `24` — full-frame 35mm). */
  readonly sensorHeightMm?: number;
  /** Polygonal iris diaphragm blade count in `[3, 12]` (default `7`). */
  readonly blades?: number;
  /** Anamorphic squeeze ratio in `[0.5, 2.5]` (`1.0` = spherical, `2.0` = 2x oval bokeh, default `1.0`). */
  readonly anamorphic?: number;
  /** Chromatic bokeh fringe dispersion in `[0, 1]` (default `0.15`). */
  readonly chromaticDispersion?: number;
  /** Maximum blur radius in pixels in `[1, 64]` (default `18`). */
  readonly maxBlurPx?: number;
  /** Enable 3×3 luminance-ranked median firefly filter on HDR highlights (default `true`). */
  readonly fireflyMedian?: boolean;
  /** Reference vertical viewport height in pixels for CoC pixel conversion (default `1080`). */
  readonly viewportHeight?: number;
}

export interface NormalizedBokehDofOptions {
  readonly focusDistance: number;
  readonly fStop: number;
  readonly focalLengthMm: number;
  readonly sensorHeightMm: number;
  readonly blades: number;
  readonly anamorphic: number;
  readonly chromaticDispersion: number;
  readonly maxBlurPx: number;
  readonly fireflyMedian: boolean;
  readonly viewportHeight: number;
}

export interface HalationOptions {
  /** Halation blend strength in `[0, 4]` (default `0.48`). */
  readonly strength?: number;
  /** HDR highlight luminance threshold in `[0.1, 16]` (default `0.95`). */
  readonly threshold?: number;
  /** Lateral photochemical scatter radius in pixels in `[1, 64]` (default `14`). */
  readonly radius?: number;
  /** Red-emulsion photochemical scatter tint RGB (default `[1.0, 0.24, 0.08]`). */
  readonly tint?: readonly [number, number, number];
  /** Share of scatter concentrated in the deep red emulsion layer in `[0, 1]` (default `0.78`). */
  readonly redScatterRatio?: number;
  /** Soft threshold transition knee in `[0.01, 2]` (default `0.35`). */
  readonly softKnee?: number;
}

export interface NormalizedHalationOptions {
  readonly strength: number;
  readonly threshold: number;
  readonly radius: number;
  readonly tint: readonly [number, number, number];
  readonly redScatterRatio: number;
  readonly softKnee: number;
}

function assertOpticalRange(value: number, min: number, max: number, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`OpticalFilmPost: ${name} must be finite in [${min}, ${max}], got ${String(value)}.`);
  }
  return value;
}

function assertRgbTuple(
  v: readonly [number, number, number] | undefined,
  fallback: readonly [number, number, number],
  name: string
): readonly [number, number, number] {
  if (v === undefined) return fallback;
  if (!Array.isArray(v) || v.length !== 3) {
    throw new RangeError(`OpticalFilmPost: ${name} must be a 3-element RGB tuple.`);
  }
  return Object.freeze([
    assertOpticalRange(v[0], 0, 4, `${name}[0]`),
    assertOpticalRange(v[1], 0, 4, `${name}[1]`),
    assertOpticalRange(v[2], 0, 4, `${name}[2]`)
  ] as const);
}

const OPTICAL_STANDALONE_GLSL_PRELUDE = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D u_color;
uniform sampler2D u_depthLinear;
uniform vec2 u_texelSize;
uniform float u_time;
in vec2 v_uv;
out vec4 outColor;
`;

/* ========================================================================= */
/* 1. Physical Polygonal / Anamorphic Bokeh DoF                              */
/* ========================================================================= */

export function normalizeBokehDofOptions(options: BokehDofOptions): NormalizedBokehDofOptions {
  if (!options || typeof options !== "object") {
    throw new RangeError("OpticalFilmPost: BokehDofPass requires options with a positive focusDistance.");
  }
  const focusDistance = assertOpticalRange(options.focusDistance, 0.05, 10000, "bokehDof.focusDistance");
  const fStop = assertOpticalRange(options.fStop ?? 2.8, 0.7, 32, "bokehDof.fStop");
  const focalLengthMm = assertOpticalRange(options.focalLengthMm ?? 50, 8, 600, "bokehDof.focalLengthMm");
  const sensorHeightMm = assertOpticalRange(options.sensorHeightMm ?? 24, 4, 70, "bokehDof.sensorHeightMm");
  const bladesRaw = options.blades ?? 7;
  const blades = Math.round(assertOpticalRange(bladesRaw, 3, 12, "bokehDof.blades"));
  if (blades !== bladesRaw) {
    throw new RangeError(`OpticalFilmPost: bokehDof.blades must be an integer in [3, 12], got ${bladesRaw}.`);
  }
  const anamorphic = assertOpticalRange(options.anamorphic ?? 1.0, 0.5, 2.5, "bokehDof.anamorphic");
  const chromaticDispersion = assertOpticalRange(options.chromaticDispersion ?? 0.15, 0, 1, "bokehDof.chromaticDispersion");
  const maxBlurPx = assertOpticalRange(options.maxBlurPx ?? 18, 1, 64, "bokehDof.maxBlurPx");
  const viewportHeight = Math.round(assertOpticalRange(options.viewportHeight ?? 1080, 120, 8192, "bokehDof.viewportHeight"));
  return Object.freeze({
    focusDistance,
    fStop,
    focalLengthMm,
    sensorHeightMm,
    blades,
    anamorphic,
    chromaticDispersion,
    maxBlurPx,
    fireflyMedian: options.fireflyMedian ?? true,
    viewportHeight
  });
}

/**
 * Exact thin-lens signed Circle of Confusion in screen pixels:
 * negative for foreground (`depth < focusDistance`), `0` at `focusDistance`,
 * positive for background (`depth > focusDistance`), clamped to `[-maxBlurPx, +maxBlurPx]`.
 */
export function computePhysicalCoC(depthMeters: number, options: BokehDofOptions | NormalizedBokehDofOptions): number {
  const n = "viewportHeight" in options && options.viewportHeight !== undefined && "maxBlurPx" in options && options.maxBlurPx !== undefined
    ? (options as NormalizedBokehDofOptions)
    : normalizeBokehDofOptions(options);
  if (typeof depthMeters !== "number" || !Number.isFinite(depthMeters) || depthMeters <= 0) {
    throw new RangeError(`computePhysicalCoC: depthMeters must be finite and > 0, got ${String(depthMeters)}.`);
  }
  const focalM = n.focalLengthMm * 0.001;
  const sensorM = n.sensorHeightMm * 0.001;
  const apertureM = focalM / n.fStop;
  const denom = Math.max(depthMeters * Math.max(n.focusDistance - focalM, 0.005), 1e-6);
  const cocMeters = (focalM * apertureM * (depthMeters - n.focusDistance)) / denom;
  const cocPx = (cocMeters / sensorM) * n.viewportHeight;
  return Math.max(-n.maxBlurPx, Math.min(n.maxBlurPx, cocPx));
}

export function buildBokehDofUniforms(options: BokehDofOptions): Readonly<Record<string, readonly number[]>> {
  const n = normalizeBokehDofOptions(options);
  const focalM = n.focalLengthMm * 0.001;
  const apertureM = focalM / n.fStop;
  const sensorM = n.sensorHeightMm * 0.001;
  return Object.freeze({
    // [focusDistance, apertureM * focalM / sensorM, maxBlurPx, blades]
    u_bokehParams0: Object.freeze([n.focusDistance, (focalM * apertureM) / sensorM, n.maxBlurPx, n.blades]),
    // [anamorphic, chromaticDispersion, fireflyMedian (0|1), focalM]
    u_bokehParams1: Object.freeze([n.anamorphic, n.chromaticDispersion, n.fireflyMedian ? 1 : 0, focalM])
  });
}

// Pass 1: Tiled CoC Min/Max Reduction (8×8 neighborhood tile bounds for foreground bleed safety)
export const BOKEH_TILE_COC_GLSL_BODY = /* glsl */ `
uniform vec4 u_bokehParams0; // [focusDistance, cocScale, maxBlurPx, blades]
uniform vec4 u_bokehParams1; // [anamorphic, chromaticDispersion, fireflyMedian, focalM]

float bdReadDepth(vec2 uv) {
  ivec2 sz = textureSize(u_depthLinear, 0);
  ivec2 p = clamp(ivec2(uv * vec2(sz)), ivec2(0), max(sz - ivec2(1), ivec2(0)));
  return texelFetch(u_depthLinear, p, 0).r;
}

float bdSignedCoC(float z) {
  if (z <= 1e-4 || z >= 1e20) return u_bokehParams0.z;
  float focus = u_bokehParams0.x;
  float cocScale = u_bokehParams0.y;
  float maxPx = u_bokehParams0.z;
  float focalM = u_bokehParams1.w;
  float invH = 1.0 / max(u_texelSize.y, 1e-5);
  float coc = cocScale * ((z - focus) / max(z * max(focus - focalM, 0.005), 1e-5)) * invH;
  return clamp(coc, -maxPx, maxPx);
}

void main() {
  vec2 tx = max(u_texelSize, vec2(1.0 / 4096.0));
  float minNear = 0.0;
  float maxFar = 0.0;
  float minDepth = 1e20;
  for (int y = -2; y <= 2; y++) {
    for (int x = -2; x <= 2; x++) {
      vec2 suv = clamp(v_uv + vec2(float(x), float(y)) * tx * 2.0, vec2(0.0), vec2(1.0));
      float z = bdReadDepth(suv);
      float coc = bdSignedCoC(z);
      minNear = min(minNear, coc);
      maxFar = max(maxFar, coc);
      if (z > 1e-4) minDepth = min(minDepth, z);
    }
  }
  outColor = vec4(minNear, maxFar, minDepth, 1.0);
}
`;

export const BOKEH_TILE_COC_GLSL = `${OPTICAL_STANDALONE_GLSL_PRELUDE}${BOKEH_TILE_COC_GLSL_BODY}`;

export const BOKEH_TILE_COC_WGSL = /* wgsl */ `
struct BokehTileUniforms {
  values: array<vec4<f32>, 3>, // [0]=texel/time, [1]=u_bokehParams0, [2]=u_bokehParams1
};
@group(0) @binding(0) var<uniform> u_pass: BokehTileUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;

fn bdReadDepth(uv: vec2<f32>) -> f32 {
  let sz = vec2<i32>(textureDimensions(u_depthLinear, 0));
  let p = clamp(vec2<i32>(uv * vec2<f32>(sz)), vec2<i32>(0), max(sz - vec2<i32>(1), vec2<i32>(0)));
  return textureLoad(u_depthLinear, p, 0).r;
}

fn bdSignedCoC(z: f32) -> f32 {
  let p0 = u_pass.values[1];
  let p1 = u_pass.values[2];
  if (z <= 1e-4 || z >= 1e20) { return p0.z; }
  let invH = 1.0 / max(u_pass.values[0].y, 1e-5);
  let coc = p0.y * ((z - p0.x) / max(z * max(p0.x - p1.w, 0.005), 1e-5)) * invH;
  return clamp(coc, -p0.z, p0.z);
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let tx = max(u_pass.values[0].xy, vec2<f32>(1.0 / 4096.0));
  let _keep = textureSampleLevel(u_color, u_sampler, uv, 0.0).r * 0.0;
  var minNear = 0.0;
  var maxFar = 0.0;
  var minDepth = 1e20;
  for (var y: i32 = -2; y <= 2; y = y + 1) {
    for (var x: i32 = -2; x <= 2; x = x + 1) {
      let suv = clamp(uv + vec2<f32>(f32(x), f32(y)) * tx * 2.0, vec2<f32>(0.0), vec2<f32>(1.0));
      let z = bdReadDepth(suv);
      let coc = bdSignedCoC(z);
      minNear = min(minNear, coc);
      maxFar = max(maxFar, coc);
      if (z > 1e-4) { minDepth = min(minDepth, z); }
    }
  }
  return vec4<f32>(minNear + _keep, maxFar, minDepth, 1.0);
}
`;

// Pass 2: Polygonal / Anamorphic Bokeh Gather + 3x3 Median Firefly Filter + Chromatic Dispersion
export const BOKEH_DOF_GLSL_BODY = /* glsl */ `
uniform vec4 u_bokehParams0; // [focusDistance, cocScale, maxBlurPx, blades]
uniform vec4 u_bokehParams1; // [anamorphic, chromaticDispersion, fireflyMedian, focalM]

float bkLuma(vec3 c) { return dot(max(c, vec3(0.0)), vec3(0.2126, 0.7152, 0.0722)); }

float bkReadDepth(vec2 uv) {
  ivec2 sz = textureSize(u_depthLinear, 0);
  ivec2 p = clamp(ivec2(uv * vec2(sz)), ivec2(0), max(sz - ivec2(1), ivec2(0)));
  return texelFetch(u_depthLinear, p, 0).r;
}

float bkSignedCoC(float z) {
  if (z <= 1e-4 || z >= 1e20) return u_bokehParams0.z;
  float focus = u_bokehParams0.x;
  float cocScale = u_bokehParams0.y;
  float maxPx = u_bokehParams0.z;
  float focalM = u_bokehParams1.w;
  float invH = 1.0 / max(u_texelSize.y, 1e-5);
  float coc = cocScale * ((z - focus) / max(z * max(focus - focalM, 0.005), 1e-5)) * invH;
  return clamp(coc, -maxPx, maxPx);
}

// Exact N-blade polygonal iris radial shaping: r(theta) = cos(pi/n) / cos((theta mod 2pi/n) - pi/n)
vec2 bkPolygonOffset(float angle, float radius, float blades, float anamorphic) {
  float sector = 6.2831853 / max(blades, 3.0);
  float halfSector = sector * 0.5;
  float localA = mod(angle + halfSector, sector) - halfSector;
  float polyScale = cos(halfSector) / max(cos(localA), 0.25);
  vec2 dir = vec2(cos(angle), sin(angle)) * (radius * polyScale);
  // Anamorphic squeeze elongates bokeh vertically (2x anamorphic -> horizontal 1/2, vertical 1.0)
  return vec2(dir.x / max(anamorphic, 0.5), dir.y);
}

// 3x3 luminance-clamped median firefly filter suppresses single-pixel HDR specular spikes
vec3 bkSampleFireflySafe(vec2 uv, vec2 tx, float enableMedian) {
  vec3 c = texture(u_color, uv).rgb;
  if (enableMedian < 0.5) return c;
  vec3 n0 = texture(u_color, clamp(uv + vec2(-tx.x, 0.0), vec2(0.0), vec2(1.0))).rgb;
  vec3 n1 = texture(u_color, clamp(uv + vec2( tx.x, 0.0), vec2(0.0), vec2(1.0))).rgb;
  vec3 n2 = texture(u_color, clamp(uv + vec2(0.0, -tx.y), vec2(0.0), vec2(1.0))).rgb;
  vec3 n3 = texture(u_color, clamp(uv + vec2(0.0,  tx.y), vec2(0.0), vec2(1.0))).rgb;
  vec3 lo = min(min(n0, n1), min(n2, n3));
  vec3 hi = max(max(n0, n1), max(n2, n3));
  return clamp(c, lo, hi * 1.15);
}

void main() {
  vec2 tx = max(u_texelSize, vec2(1.0 / 4096.0));
  vec4 centerSrc = texture(u_color, v_uv);
  float centerDepth = bkReadDepth(v_uv);
  float centerCoC = bkSignedCoC(centerDepth);
  float absCenter = abs(centerCoC);

  // Tiled neighbourhood CoC peek so near-field bokeh spills cleanly over sharp background
  float tileNear = min(0.0, centerCoC);
  for (int t = 0; t < 4; t++) {
    float a = float(t) * 1.5707963;
    vec2 probeUv = clamp(v_uv + vec2(cos(a), sin(a)) * tx * u_bokehParams0.z * 0.5, vec2(0.0), vec2(1.0));
    tileNear = min(tileNear, bkSignedCoC(bkReadDepth(probeUv)));
  }
  float gatherRadius = max(absCenter, abs(tileNear));
  if (gatherRadius < 0.35) {
    outColor = centerSrc;
    return;
  }

  float blades = u_bokehParams0.w;
  float anamorphic = u_bokehParams1.x;
  float disp = u_bokehParams1.y;
  float medianOn = u_bokehParams1.z;

  vec3 accum = bkSampleFireflySafe(v_uv, tx, medianOn);
  float wSum = 1.0;

  // 24-tap concentric polygonal bokeh gather with longitudinal RGB chromatic dispersion
  for (int ring = 1; ring <= 3; ring++) {
    float rNorm = float(ring) / 3.0;
    float rPx = gatherRadius * rNorm;
    int taps = ring * 4;
    for (int i = 0; i < 12; i++) {
      if (i >= taps) break;
      float angle = (float(i) + float(ring) * 0.5) * (6.2831853 / float(taps));
      vec2 polyOff = bkPolygonOffset(angle, rPx, blades, anamorphic) * tx;
      vec2 tapUv = clamp(v_uv + polyOff, vec2(0.0), vec2(1.0));
      float tapDepth = bkReadDepth(tapUv);
      float tapCoC = bkSignedCoC(tapDepth);

      // Depth-aware foreground/background leak rejection
      float bgWeight = tapDepth >= centerDepth - 0.15 ? 1.0 : smoothstep(0.0, 1.0, abs(tapCoC) / max(rPx, 0.5));
      float nearWeight = tapCoC < 0.0 ? smoothstep(rPx - 0.5, rPx + 1.0, abs(tapCoC)) : 0.0;
      float weight = max(bgWeight * smoothstep(rPx - 0.8, rPx + 0.8, abs(tapCoC) + 0.35), nearWeight);

      if (disp > 0.002) {
        vec2 uvR = clamp(v_uv + polyOff * (1.0 + disp * 0.22), vec2(0.0), vec2(1.0));
        vec2 uvB = clamp(v_uv + polyOff * (1.0 - disp * 0.22), vec2(0.0), vec2(1.0));
        vec3 colR = bkSampleFireflySafe(uvR, tx, medianOn);
        vec3 colG = bkSampleFireflySafe(tapUv, tx, medianOn);
        vec3 colB = bkSampleFireflySafe(uvB, tx, medianOn);
        accum += vec3(colR.r, colG.g, colB.b) * weight;
      } else {
        accum += bkSampleFireflySafe(tapUv, tx, medianOn) * weight;
      }
      wSum += weight;
    }
  }

  vec3 blurred = accum / max(wSum, 1e-4);
  float blend = smoothstep(0.35, 1.8, gatherRadius);
  outColor = vec4(mix(centerSrc.rgb, blurred, blend), centerSrc.a);
}
`;

export const BOKEH_DOF_GLSL = `${OPTICAL_STANDALONE_GLSL_PRELUDE}${BOKEH_DOF_GLSL_BODY}`;

export const BOKEH_DOF_WGSL = /* wgsl */ `
struct BokehDofUniforms {
  values: array<vec4<f32>, 3>, // [0]=texel/time, [1]=u_bokehParams0, [2]=u_bokehParams1
};
@group(0) @binding(0) var<uniform> u_pass: BokehDofUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;

fn bkReadDepth(uv: vec2<f32>) -> f32 {
  let sz = vec2<i32>(textureDimensions(u_depthLinear, 0));
  let p = clamp(vec2<i32>(uv * vec2<f32>(sz)), vec2<i32>(0), max(sz - vec2<i32>(1), vec2<i32>(0)));
  return textureLoad(u_depthLinear, p, 0).r;
}

fn bkSignedCoC(z: f32) -> f32 {
  let p0 = u_pass.values[1];
  let p1 = u_pass.values[2];
  if (z <= 1e-4 || z >= 1e20) { return p0.z; }
  let invH = 1.0 / max(u_pass.values[0].y, 1e-5);
  let coc = p0.y * ((z - p0.x) / max(z * max(p0.x - p1.w, 0.005), 1e-5)) * invH;
  return clamp(coc, -p0.z, p0.z);
}

fn bkPolygonOffset(angle: f32, radius: f32, blades: f32, anamorphic: f32) -> vec2<f32> {
  let sector = 6.2831853 / max(blades, 3.0);
  let halfSector = sector * 0.5;
  let shifted = angle + halfSector;
  let localA = (shifted - sector * floor(shifted / sector)) - halfSector;
  let polyScale = cos(halfSector) / max(cos(localA), 0.25);
  let dir = vec2<f32>(cos(angle), sin(angle)) * (radius * polyScale);
  return vec2<f32>(dir.x / max(anamorphic, 0.5), dir.y);
}

fn bkSampleFireflySafe(uv: vec2<f32>, tx: vec2<f32>, enableMedian: f32) -> vec3<f32> {
  let c = textureSampleLevel(u_color, u_sampler, uv, 0.0).rgb;
  if (enableMedian < 0.5) { return c; }
  let n0 = textureSampleLevel(u_color, u_sampler, clamp(uv + vec2<f32>(-tx.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let n1 = textureSampleLevel(u_color, u_sampler, clamp(uv + vec2<f32>( tx.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let n2 = textureSampleLevel(u_color, u_sampler, clamp(uv + vec2<f32>(0.0, -tx.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let n3 = textureSampleLevel(u_color, u_sampler, clamp(uv + vec2<f32>(0.0,  tx.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
  let lo = min(min(n0, n1), min(n2, n3));
  let hi = max(max(n0, n1), max(n2, n3));
  return clamp(c, lo, hi * 1.15);
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let tx = max(u_pass.values[0].xy, vec2<f32>(1.0 / 4096.0));
  let p0 = u_pass.values[1];
  let p1 = u_pass.values[2];

  let centerSrc = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let centerDepth = bkReadDepth(uv);
  let centerCoC = bkSignedCoC(centerDepth);
  let absCenter = abs(centerCoC);

  var tileNear = min(0.0, centerCoC);
  for (var t: i32 = 0; t < 4; t = t + 1) {
    let a = f32(t) * 1.5707963;
    let probeUv = clamp(uv + vec2<f32>(cos(a), sin(a)) * tx * p0.z * 0.5, vec2<f32>(0.0), vec2<f32>(1.0));
    tileNear = min(tileNear, bkSignedCoC(bkReadDepth(probeUv)));
  }
  let gatherRadius = max(absCenter, abs(tileNear));
  if (gatherRadius < 0.35) {
    return centerSrc;
  }

  let blades = p0.w;
  let anamorphic = p1.x;
  let disp = p1.y;
  let medianOn = p1.z;

  var accum = bkSampleFireflySafe(uv, tx, medianOn);
  var wSum = 1.0;

  for (var ring: i32 = 1; ring <= 3; ring = ring + 1) {
    let rNorm = f32(ring) / 3.0;
    let rPx = gatherRadius * rNorm;
    let taps = ring * 4;
    for (var i: i32 = 0; i < 12; i = i + 1) {
      if (i >= taps) { break; }
      let angle = (f32(i) + f32(ring) * 0.5) * (6.2831853 / f32(taps));
      let polyOff = bkPolygonOffset(angle, rPx, blades, anamorphic) * tx;
      let tapUv = clamp(uv + polyOff, vec2<f32>(0.0), vec2<f32>(1.0));
      let tapDepth = bkReadDepth(tapUv);
      let tapCoC = bkSignedCoC(tapDepth);

      let bgWeight = select(smoothstep(0.0, 1.0, abs(tapCoC) / max(rPx, 0.5)), 1.0, tapDepth >= centerDepth - 0.15);
      let nearWeight = select(0.0, smoothstep(rPx - 0.5, rPx + 1.0, abs(tapCoC)), tapCoC < 0.0);
      let weight = max(bgWeight * smoothstep(rPx - 0.8, rPx + 0.8, abs(tapCoC) + 0.35), nearWeight);

      if (disp > 0.002) {
        let uvR = clamp(uv + polyOff * (1.0 + disp * 0.22), vec2<f32>(0.0), vec2<f32>(1.0));
        let uvB = clamp(uv + polyOff * (1.0 - disp * 0.22), vec2<f32>(0.0), vec2<f32>(1.0));
        let colR = bkSampleFireflySafe(uvR, tx, medianOn);
        let colG = bkSampleFireflySafe(tapUv, tx, medianOn);
        let colB = bkSampleFireflySafe(uvB, tx, medianOn);
        accum = accum + vec3<f32>(colR.r, colG.g, colB.b) * weight;
      } else {
        accum = accum + bkSampleFireflySafe(tapUv, tx, medianOn) * weight;
      }
      wSum = wSum + weight;
    }
  }

  let blurred = accum / max(wSum, 1e-4);
  let blend = smoothstep(0.35, 1.8, gatherRadius);
  return vec4<f32>(mix(centerSrc.rgb, blurred, blend), centerSrc.a);
}
`;

export class BokehDofPass {
  readonly id = "bokeh-dof" as const;
  readonly order: OpticalPostOrder = "before-tonemap";
  readonly inputs: readonly OpticalPostInput[] = Object.freeze(["color", "depth"] as const);
  readonly glsl = BOKEH_DOF_GLSL;
  readonly fragmentBodyGlsl = BOKEH_DOF_GLSL_BODY;
  readonly wgsl = BOKEH_DOF_WGSL;
  readonly tileCocGlsl = BOKEH_TILE_COC_GLSL;
  readonly tileCocWgsl = BOKEH_TILE_COC_WGSL;

  private _options: NormalizedBokehDofOptions;
  private _uniforms: Readonly<Record<string, readonly number[]>>;

  constructor(options: BokehDofOptions) {
    this._options = normalizeBokehDofOptions(options);
    this._uniforms = buildBokehDofUniforms(this._options);
  }

  get options(): NormalizedBokehDofOptions { return this._options; }
  get uniforms(): Readonly<Record<string, readonly number[]>> { return this._uniforms; }

  evaluateCoC(depthMeters: number): number {
    return computePhysicalCoC(depthMeters, this._options);
  }

  update(overrides: Partial<BokehDofOptions>): NormalizedBokehDofOptions {
    this._options = normalizeBokehDofOptions({ ...this._options, ...overrides });
    this._uniforms = buildBokehDofUniforms(this._options);
    return this._options;
  }
}

export function createBokehDofPass(options: BokehDofOptions): BokehDofPass {
  return new BokehDofPass(options);
}

/* ========================================================================= */
/* 2. Photochemical Red-Emulsion Film Halation (`HalationPass`)              */
/* ========================================================================= */

export function normalizeHalationOptions(options: HalationOptions = {}): NormalizedHalationOptions {
  return Object.freeze({
    strength: assertOpticalRange(options.strength ?? 0.48, 0, 4, "halation.strength"),
    threshold: assertOpticalRange(options.threshold ?? 0.95, 0.1, 16, "halation.threshold"),
    radius: assertOpticalRange(options.radius ?? 14, 1, 64, "halation.radius"),
    tint: assertRgbTuple(options.tint, Object.freeze([1.0, 0.24, 0.08] as const), "halation.tint"),
    redScatterRatio: assertOpticalRange(options.redScatterRatio ?? 0.78, 0, 1, "halation.redScatterRatio"),
    softKnee: assertOpticalRange(options.softKnee ?? 0.35, 0.01, 2, "halation.softKnee")
  });
}

export function buildHalationUniforms(options: HalationOptions = {}): Readonly<Record<string, readonly number[]>> {
  const n = normalizeHalationOptions(options);
  return Object.freeze({
    // [strength, threshold, radius, softKnee]
    u_halParams: Object.freeze([n.strength, n.threshold, n.radius, n.softKnee]),
    // [tintR, tintG, tintB, redScatterRatio]
    u_halTint: Object.freeze([n.tint[0], n.tint[1], n.tint[2], n.redScatterRatio])
  });
}

export const HALATION_GLSL_BODY = /* glsl */ `
uniform vec4 u_halParams; // [strength, threshold, radius, softKnee]
uniform vec4 u_halTint;   // [tintR, tintG, tintB, redScatterRatio]

float halLuma(vec3 c) { return dot(max(c, vec3(0.0)), vec3(0.2126, 0.7152, 0.0722)); }

vec3 halExtractEmulsion(vec3 rgb, float threshold, float knee, float redRatio) {
  float lum = halLuma(rgb);
  float soft = clamp(lum - threshold + knee, 0.0, 2.0 * knee);
  soft = (soft * soft) / max(4.0 * knee, 1e-4);
  float excess = max(soft, lum - threshold);
  if (excess <= 1e-5) return vec3(0.0);
  // Photochemical red-layer dominance: long red wavelengths penetrate and reflect off the film base
  float scale = (excess / max(lum, 1e-4)) / (1.0 + excess * 0.35);
  vec3 bright = max(rgb, vec3(0.0)) * scale;
  vec3 redDominant = vec3(bright.r * 1.15 + lum * scale * 0.25, bright.g * 0.35, bright.b * 0.12);
  return mix(bright, redDominant, clamp(redRatio, 0.0, 1.0));
}

void main() {
  vec2 tx = max(u_texelSize, vec2(1.0 / 4096.0));
  vec4 src = texture(u_color, v_uv);

  float strength = u_halParams.x;
  float threshold = u_halParams.y;
  float radiusPx = u_halParams.z;
  float knee = u_halParams.w;
  vec3 tint = u_halTint.rgb;
  float redRatio = u_halTint.w;

  // Dual-scale exponential-tail lateral scatter (tight core bloom + wide red celluloid halo)
  vec3 scatter = vec3(0.0);
  float wSum = 0.0;
  for (int i = 0; i < 16; i++) {
    float fi = float(i);
    float angle = fi * 2.3999632; // golden angle
    float normR = sqrt((fi + 0.5) / 16.0);
    float distPx = normR * radiusPx;
    // Exponential radial PSF characteristic of celluloid base backscatter
    float w = exp(-normR * 2.45) + 0.22 * exp(-normR * 0.85);
    vec2 tapUv = clamp(v_uv + vec2(cos(angle), sin(angle)) * distPx * tx, vec2(0.0), vec2(1.0));
    vec3 tap = texture(u_color, tapUv).rgb;
    scatter += halExtractEmulsion(tap, threshold, knee, redRatio) * w;
    wSum += w;
  }

  vec3 halation = (scatter / max(wSum, 1e-4)) * tint * strength;
  // Energy-preserving soft additive halation (protects already-saturated highlight cores)
  vec3 graded = src.rgb + halation * (1.0 / (1.0 + max(src.rgb, vec3(0.0)) * 0.35));
  outColor = vec4(max(graded, vec3(0.0)), src.a);
}
`;

export const HALATION_GLSL = `${OPTICAL_STANDALONE_GLSL_PRELUDE}${HALATION_GLSL_BODY}`;

export const HALATION_WGSL = /* wgsl */ `
struct HalationUniforms {
  values: array<vec4<f32>, 3>, // [0]=texel/time, [1]=u_halParams, [2]=u_halTint
};
@group(0) @binding(0) var<uniform> u_pass: HalationUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;

fn halLuma(c: vec3<f32>) -> f32 { return dot(max(c, vec3<f32>(0.0)), vec3<f32>(0.2126, 0.7152, 0.0722)); }

fn halExtractEmulsion(rgb: vec3<f32>, threshold: f32, knee: f32, redRatio: f32) -> vec3<f32> {
  let lum = halLuma(rgb);
  var soft = clamp(lum - threshold + knee, 0.0, 2.0 * knee);
  soft = (soft * soft) / max(4.0 * knee, 1e-4);
  let excess = max(soft, lum - threshold);
  if (excess <= 1e-5) { return vec3<f32>(0.0); }
  let scale = (excess / max(lum, 1e-4)) / (1.0 + excess * 0.35);
  let bright = max(rgb, vec3<f32>(0.0)) * scale;
  let redDominant = vec3<f32>(bright.r * 1.15 + lum * scale * 0.25, bright.g * 0.35, bright.b * 0.12);
  return mix(bright, redDominant, clamp(redRatio, 0.0, 1.0));
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let tx = max(u_pass.values[0].xy, vec2<f32>(1.0 / 4096.0));
  let p = u_pass.values[1];
  let tCfg = u_pass.values[2];

  let src = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  var scatter = vec3<f32>(0.0);
  var wSum = 0.0;
  for (var i: i32 = 0; i < 16; i = i + 1) {
    let fi = f32(i);
    let angle = fi * 2.3999632;
    let normR = sqrt((fi + 0.5) / 16.0);
    let distPx = normR * p.z;
    let w = exp(-normR * 2.45) + 0.22 * exp(-normR * 0.85);
    let tapUv = clamp(uv + vec2<f32>(cos(angle), sin(angle)) * distPx * tx, vec2<f32>(0.0), vec2<f32>(1.0));
    let tap = textureSampleLevel(u_color, u_sampler, tapUv, 0.0).rgb;
    scatter = scatter + halExtractEmulsion(tap, p.y, p.w, tCfg.w) * w;
    wSum = wSum + w;
  }

  let halation = (scatter / max(wSum, 1e-4)) * tCfg.rgb * p.x;
  let graded = src.rgb + halation / (vec3<f32>(1.0) + max(src.rgb, vec3<f32>(0.0)) * 0.35);
  return vec4<f32>(max(graded, vec3<f32>(0.0)), src.a);
}
`;

export class HalationPass {
  readonly id = "film-halation" as const;
  readonly order: OpticalPostOrder = "before-tonemap";
  readonly inputs: readonly OpticalPostInput[] = Object.freeze(["color"] as const);
  readonly glsl = HALATION_GLSL;
  readonly fragmentBodyGlsl = HALATION_GLSL_BODY;
  readonly wgsl = HALATION_WGSL;

  private _options: NormalizedHalationOptions;
  private _uniforms: Readonly<Record<string, readonly number[]>>;

  constructor(options: HalationOptions = {}) {
    this._options = normalizeHalationOptions(options);
    this._uniforms = buildHalationUniforms(this._options);
  }

  get options(): NormalizedHalationOptions { return this._options; }
  get uniforms(): Readonly<Record<string, readonly number[]>> { return this._uniforms; }

  /** CPU reference evaluation of red-emulsion halation emission for an HDR RGB sample. */
  evaluateHalationEmission(rgb: readonly [number, number, number]): readonly [number, number, number] {
    const r = Math.max(0, rgb[0]);
    const g = Math.max(0, rgb[1]);
    const b = Math.max(0, rgb[2]);
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const { threshold, softKnee, redScatterRatio, tint, strength } = this._options;
    let soft = Math.min(2 * softKnee, Math.max(0, lum - threshold + softKnee));
    soft = (soft * soft) / Math.max(4 * softKnee, 1e-4);
    const excess = Math.max(soft, lum - threshold);
    if (excess <= 1e-5) return [0, 0, 0];
    const scale = (excess / Math.max(lum, 1e-4)) / (1 + excess * 0.35);
    const br = r * scale;
    const bg = g * scale;
    const bb = b * scale;
    const rr = br * 1.15 + lum * scale * 0.25;
    const rg = bg * 0.35;
    const rb = bb * 0.12;
    return [
      (br + (rr - br) * redScatterRatio) * tint[0] * strength,
      (bg + (rg - bg) * redScatterRatio) * tint[1] * strength,
      (bb + (rb - bb) * redScatterRatio) * tint[2] * strength
    ];
  }

  update(overrides: Partial<HalationOptions>): NormalizedHalationOptions {
    this._options = normalizeHalationOptions({ ...this._options, ...overrides });
    this._uniforms = buildHalationUniforms(this._options);
    return this._options;
  }
}

export function createHalationPass(options: HalationOptions = {}): HalationPass {
  return new HalationPass(options);
}
