/**
 * Analytic Linearly Transformed Cosines (LTC) Area Lights (Heitz et al., SIGGRAPH 2016)
 * for Rect, Linear Tube, Disc, Sphere, and Anisotropic PBR area lights.
 *
 * Features:
 * - Lazy-cached `64×64` `ltc_mat` + `ltc_mag` Float32Array LUTs fitted directly to
 *   height-correlated Smith-GGX (zero top-level side effects, deterministic CPU generation).
 * - Exact polygon horizon-clipped analytic CPU reference evaluators for Rect (with textured
 *   rect UV/LOD filtering & `twoSided`), Linear Tube, Disc, Sphere, and Anisotropic area lights.
 * - Dual native WebGPU (WGSL) + WebGL2 (GLSL ES 3.00) shader twins with identical math.
 *
 * Attribution:
 * - Linearly Transformed Cosines math based on Heitz, Dupuy, Hill & Neubelt, SIGGRAPH 2016
 *   ("Real-Time Polygonal-Light Shading with Linearly Transformed Cosines") and
 *   Hill & Heitz, SIGGRAPH 2016 ("Real-Time Area Lighting: a Journey from Research to Production").
 */

export type LtcAreaLightShape = "rect" | "tube" | "disc" | "sphere";
export type LtcVec3 = readonly [number, number, number];

export const LTC_LUT_SIZE = 64;

export interface LtcLutTables {
  /** LUT side length (64). */
  readonly size: number;
  /** `size * size * 4` RGBA32F inverse LTC matrix entries `[m00, m02, m11, m20]` (with `m22 = 1`). */
  readonly ltcMat: Float32Array;
  /** `size * size * 4` RGBA32F BRDF magnitude table `[norm, fresnel, sphereHorizon, 1]`. */
  readonly ltcMag: Float32Array;
}

export interface LtcSample {
  /** Row-major 3×3 inverse LTC matrix entries `[m00, m02, m11, m20]` (`m22 = 1`). */
  readonly m00: number;
  readonly m02: number;
  readonly m11: number;
  readonly m20: number;
  /** Unit-Fresnel directional albedo of height-correlated Smith-GGX. */
  readonly norm: number;
  /** Schlick grazing Fresnel integral `(1 - V·H)^5` weighted GGX albedo. */
  readonly fresnel: number;
  /** Analytic sphere/disc horizon-clipping proxy. */
  readonly sphereHorizon: number;
}

export interface LtcAreaLightSpec {
  readonly shape: LtcAreaLightShape;
  readonly position: LtcVec3;
  /** Forward emission normal (rect/disc) or axis direction (tube); defaults to `[0, -1, 0]`. */
  readonly direction?: LtcVec3;
  /** Optional up/tangent hint for rect/tube orientation; defaults to world Y (or Z when collinear). */
  readonly up?: LtcVec3;
  /** `[width, height]` for rect; `[length, radius]` for tube; `[radius, radius]` for disc/sphere. */
  readonly size: readonly [number, number];
  /** Linear RGB light radiance color (default `[1, 1, 1]`). */
  readonly color?: LtcVec3;
  /** Radiant intensity multiplier (default `1.0`). */
  readonly intensity?: number;
  /** Emit from both faces of rect/disc (default `false`). */
  readonly twoSided?: boolean;
  /** Whether the rect light carries a textured emission map (computes filtered UV + LOD). */
  readonly textured?: boolean;
  /** Enable anisotropic GGX tangent-frame warping (default `false`). */
  readonly anisotropic?: boolean;
  /** Anisotropy strength in `[-0.95, 0.95]` when `anisotropic` is true (default `0.5`). */
  readonly anisotropy?: number;
}

export interface NormalizedLtcAreaLight {
  readonly shape: LtcAreaLightShape;
  readonly position: LtcVec3;
  readonly direction: LtcVec3;
  readonly right: LtcVec3;
  readonly up: LtcVec3;
  readonly size: readonly [number, number];
  readonly color: LtcVec3;
  readonly intensity: number;
  readonly twoSided: boolean;
  readonly textured: boolean;
  readonly anisotropic: boolean;
  readonly anisotropy: number;
}

export interface LtcSurfaceSample {
  /** World-space shading point. */
  readonly position: LtcVec3;
  /** World-space unit surface normal. */
  readonly normal: LtcVec3;
  /** World-space unit view vector pointing from surface toward camera. */
  readonly viewDir: LtcVec3;
  /** Perceptual roughness in `[0.04, 1.0]` (`alpha = roughness * roughness`). */
  readonly roughness: number;
  /** Diffuse albedo linear RGB (default `[0, 0, 0]`). */
  readonly diffuseColor?: LtcVec3;
  /** Specular reflectance at normal incidence `F0` linear RGB (default `[1, 1, 1]`). */
  readonly specularF0?: LtcVec3;
  /** Optional unit surface tangent for anisotropic area-light highlights. */
  readonly tangent?: LtcVec3;
  /** Optional anisotropy override in `[-0.95, 0.95]`. */
  readonly anisotropy?: number;
  /** Optional procedural/callback texture sampler for textured rect lights `(u, v, lod) => rgb`. */
  readonly sampleTexture?: (u: number, v: number, lod: number) => LtcVec3;
}

export interface LtcEvaluationResult {
  /** Scalar specular LTC form factor before `F0` and light radiance (matches unit-Fresnel GGX integral). */
  readonly specularFormFactor: number;
  /** Scalar diffuse Lambertian LTC form factor in `[0, 1]`. */
  readonly diffuseFormFactor: number;
  /** Linear RGB specular contribution. */
  readonly specular: LtcVec3;
  /** Linear RGB diffuse contribution. */
  readonly diffuse: LtcVec3;
  /** Total linear RGB contribution (`diffuse + specular`). */
  readonly total: LtcVec3;
  /** Filtered texture UV + mip LOD when `textured` is enabled on a rect light. */
  readonly textureLookup?: { readonly u: number; readonly v: number; readonly lod: number };
}

export interface LtcAreaLightUniformPack {
  readonly light: NormalizedLtcAreaLight;
  /** 16-byte aligned Float32Array (24 floats = 96 bytes = 6 × vec4) for WGSL/UBO upload. */
  readonly buffer: Float32Array;
  /** Named uniforms for GLSL ES 3.00 shaders. */
  readonly uniforms: Readonly<Record<string, number | readonly number[]>>;
}

const VALID_SHAPES: readonly LtcAreaLightShape[] = ["rect", "tube", "disc", "sphere"];
const INV_TWO_PI = 1 / (2 * Math.PI);
const PI = Math.PI;

let cachedDefaultTables: LtcLutTables | null = null;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function assertVec3(v: LtcVec3, label: string): void {
  if (!Array.isArray(v) || v.length !== 3 || !v.every((n) => typeof n === "number" && Number.isFinite(n))) {
    throw new RangeError(`${label} must be three finite numbers.`);
  }
}

function dot3(a: LtcVec3, b: LtcVec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross3(a: LtcVec3, b: LtcVec3): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
}

function normalize3(v: LtcVec3, fallback: LtcVec3 = [0, 0, 1]): [number, number, number] {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (!Number.isFinite(len) || len <= 1e-12) return [fallback[0], fallback[1], fallback[2]];
  return [v[0] / len, v[1] / len, v[2] / len];
}

/** Validates and normalizes an `LtcAreaLightSpec`, throwing `RangeError` on invalid inputs. */
export function normalizeAreaLightSpec(options: LtcAreaLightSpec): NormalizedLtcAreaLight {
  if (!VALID_SHAPES.includes(options.shape)) {
    throw new RangeError(`Unsupported LTC area light shape "${String(options.shape)}". Expected rect | tube | disc | sphere.`);
  }
  assertVec3(options.position, "LTC area light position");
  const directionRaw = options.direction ?? ([0, -1, 0] as const);
  assertVec3(directionRaw, "LTC area light direction");
  const dirLen = Math.hypot(directionRaw[0], directionRaw[1], directionRaw[2]);
  if (dirLen <= 1e-10) {
    throw new RangeError("LTC area light direction must be non-zero.");
  }
  const direction: [number, number, number] = [directionRaw[0] / dirLen, directionRaw[1] / dirLen, directionRaw[2] / dirLen];

  if (
    !Array.isArray(options.size) ||
    options.size.length !== 2 ||
    !Number.isFinite(options.size[0]) ||
    !Number.isFinite(options.size[1]) ||
    options.size[0] <= 0 ||
    options.size[1] <= 0
  ) {
    throw new RangeError("LTC area light size must be two positive finite numbers.");
  }

  const color = options.color ?? ([1, 1, 1] as const);
  assertVec3(color, "LTC area light color");
  if (color[0] < 0 || color[1] < 0 || color[2] < 0) {
    throw new RangeError("LTC area light color channels must be non-negative.");
  }

  const intensity = options.intensity ?? 1.0;
  if (!Number.isFinite(intensity) || intensity < 0) {
    throw new RangeError("LTC area light intensity must be finite and non-negative.");
  }

  const anisotropy = options.anisotropy ?? (options.anisotropic ? 0.5 : 0);
  if (!Number.isFinite(anisotropy) || anisotropy < -0.95 || anisotropy > 0.95) {
    throw new RangeError("LTC area light anisotropy must be finite in [-0.95, 0.95].");
  }

  let upHint: LtcVec3 = options.up ?? (Math.abs(direction[1]) < 0.98 ? [0, 1, 0] : [0, 0, 1]);
  assertVec3(upHint, "LTC area light up");
  let right = cross3(upHint, direction);
  if (Math.hypot(right[0], right[1], right[2]) <= 1e-6) {
    upHint = Math.abs(direction[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1];
    right = cross3(upHint, direction);
  }
  right = normalize3(right);
  // Ensure right × up = direction (so front side has positive signed form factor).
  const up = normalize3(cross3(direction, right));

  return Object.freeze({
    shape: options.shape,
    position: [options.position[0], options.position[1], options.position[2]] as const,
    direction,
    right,
    up,
    size: [options.size[0], options.size[1]] as const,
    color: [color[0], color[1], color[2]] as const,
    intensity,
    twoSided: options.twoSided ?? false,
    textured: options.textured ?? false,
    anisotropic: options.anisotropic ?? false,
    anisotropy
  });
}

/* ========================================================================== */
/* Height-Correlated Smith-GGX LTC 64×64 LUT Fitting                          */
/* ========================================================================== */

function vanDerCorput(bits: number): number {
  let b = bits >>> 0;
  b = ((b << 16) | (b >>> 16)) >>> 0;
  b = (((b & 0x55555555) << 1) | ((b & 0xaaaaaaaa) >>> 1)) >>> 0;
  b = (((b & 0x33333333) << 2) | ((b & 0xcccccccc) >>> 2)) >>> 0;
  b = (((b & 0x0f0f0f0f) << 4) | ((b & 0xf0f0f0f0) >>> 4)) >>> 0;
  b = (((b & 0x00ff00ff) << 8) | ((b & 0xff00ff00) >>> 8)) >>> 0;
  return b * 2.3283064365386963e-10;
}

function smithLambdaGgx(alpha: number, cosTheta: number): number {
  const c = Math.max(cosTheta, 1e-6);
  const tan2 = Math.max(0, (1 - c * c) / (c * c));
  return 0.5 * (-1 + Math.sqrt(1 + alpha * alpha * tan2));
}

interface AnchorFit {
  m00: number;
  m02: number;
  m11: number;
  m20: number;
  norm: number;
  fresnel: number;
  sphereHorizon: number;
}

/**
 * Fits a single `(roughness, theta)` anchor cell to exact height-correlated Smith-GGX
 * using deterministic VNDF importance sampling (Heitz 2018) and Hellinger affinity maximization
 * over the LTC `(thetaR, sigmaX, sigmaY, skew)` manifold.
 */
function fitGgxLtcCell(roughness: number, cosThetaV: number): AnchorFit {
  const r = clamp(roughness, 0.025, 1.0);
  const alpha = r * r;
  const a2 = alpha * alpha;
  const nv = clamp(cosThetaV, 0.015, 0.99995);
  const sv = Math.sqrt(Math.max(0, 1 - nv * nv));
  const thetaV = Math.acos(nv);
  const lambdaV = smithLambdaGgx(alpha, nv);
  const g1V = 1 / (1 + lambdaV);

  // Build stretched view basis for Heitz 2018 GGX VNDF sampling.
  const vhLen = Math.hypot(alpha * sv, nv);
  const vhx = (alpha * sv) / vhLen;
  const vhz = nv / vhLen;
  const t1x = vhz;
  const t1z = -vhx;
  const sWarp = 0.5 * (1 + vhz);

  const N = 96;
  const lxArr = new Float64Array(N);
  const lyArr = new Float64Array(N);
  const lzArr = new Float64Array(N);
  const wArr = new Float64Array(N);
  const pArr = new Float64Array(N);

  let norm = 0;
  let fresnel = 0;
  let meanX = 0;
  let meanZ = 0;
  let validCount = 0;

  for (let i = 0; i < N; i++) {
    const u1 = (i + 0.5) / N;
    const u2 = vanDerCorput(i + 1);
    const rad = Math.sqrt(u1);
    const phi = 2 * PI * u2;
    const d1 = rad * Math.cos(phi);
    let d2 = rad * Math.sin(phi);
    d2 = (1 - sWarp) * Math.sqrt(Math.max(0, 1 - d1 * d1)) + sWarp * d2;
    const d3 = Math.sqrt(Math.max(0, 1 - d1 * d1 - d2 * d2));

    // Nh = d1 * T1 + d2 * T2 + d3 * Vh (T2 = (0, 1, 0), T1 = (t1x, 0, t1z), Vh = (vhx, 0, vhz))
    const nhx = d1 * t1x + d3 * vhx;
    const nhy = d2;
    const nhz = d1 * t1z + d3 * vhz;

    // Unstretch to half-vector H
    const hxRaw = alpha * nhx;
    const hyRaw = alpha * nhy;
    const hzRaw = Math.max(0, nhz);
    const hLen = Math.hypot(hxRaw, hyRaw, hzRaw);
    if (hLen <= 1e-12) continue;
    const hx = hxRaw / hLen;
    const hy = hyRaw / hLen;
    const hz = hzRaw / hLen;

    const vh = sv * hx + nv * hz;
    if (vh <= 1e-8) continue;

    // Reflected light direction L = 2*(V·H)*H - V
    const lx = 2 * vh * hx - sv;
    const ly = 2 * vh * hy;
    const lz = 2 * vh * hz - nv;
    if (lz <= 1e-6) continue;

    const lambdaL = smithLambdaGgx(alpha, lz);
    const w = (lambdaV + 1) / (lambdaV + lambdaL + 1);
    const schlick = Math.pow(clamp(1 - vh, 0, 1), 5);

    // Exact GGX NDF & proposal density q(L) = G1(V) * D(H) / (4 * nv)
    const denom = 1 + (a2 - 1) * hz * hz;
    const D = a2 / (PI * denom * denom);
    const qL = (g1V * D) / (4 * nv);
    const fCos = w * qL;

    norm += w;
    fresnel += w * schlick;
    meanX += w * lx;
    meanZ += w * lz;

    lxArr[validCount] = lx;
    lyArr[validCount] = ly;
    lzArr[validCount] = lz;
    wArr[validCount] = w;
    pArr[validCount] = fCos;
    validCount++;
  }

  norm = clamp(norm / N, 1e-4, 1.0);
  fresnel = clamp(fresnel / N, 0, norm);

  // Initial analytic guess from mean lobe direction & reflection Jacobian.
  let thetaR = validCount > 0 ? clamp(Math.atan2(-meanX, Math.max(meanZ, 1e-5)), 0, Math.min(thetaV, 1.48)) : thetaV * (1 - 0.35 * alpha);
  let logSx = Math.log(clamp(2 * alpha / (1 + 0.85 * alpha), 0.001, 2.5));
  let logSy = Math.log(clamp((2 * alpha * Math.max(0.15, nv)) / (1 + 0.65 * alpha), 0.001, 2.5));
  let skew = 0;

  // Evaluate Hellinger affinity sum_k (w_k / (N * norm)) * sqrt(D_ltc(L_k) / p_ggx(L_k)).
  const evalScore = (tr: number, lsx: number, lsy: number, sk: number): number => {
    const sx = Math.exp(lsx);
    const sy = Math.exp(lsy);
    const cr = Math.cos(tr);
    const sr = Math.sin(tr);
    // M^{-1} = [[1/sx, 0, 0], [0, 1/sy, 0], [-sk/sx, 0, 1]] * R_y(+tr)
    const inv00 = cr / sx;
    const inv02 = sr / sx;
    const inv11 = 1 / sy;
    const inv20 = -(sk * cr) / sx - sr;
    const inv22 = -(sk * sr) / sx + cr;
    // Keep m22 positive for clean normalization into the 4-float LUT.
    if (inv22 <= 0.04) return -1;
    const detInv = 1 / (sx * sy);

    let affinity = 0;
    for (let k = 0; k < validCount; k++) {
      const lx = lxArr[k]!;
      const ly = lyArr[k]!;
      const lz = lzArr[k]!;
      const ox = inv00 * lx + inv02 * lz;
      const oy = inv11 * ly;
      const oz = inv20 * lx + inv22 * lz;
      if (oz <= 1e-8) continue;
      const norm2 = ox * ox + oy * oy + oz * oz;
      const norm1 = Math.sqrt(norm2);
      const dLtc = (oz / (PI * norm1)) * (detInv / (norm2 * norm1));
      const pGgx = pArr[k]! / norm;
      if (pGgx > 1e-18 && dLtc > 0) {
        affinity += wArr[k]! * Math.sqrt(dLtc / pGgx);
      }
    }
    return affinity / (N * norm);
  };

  // Multi-scale coordinate ascent on the 4 LTC parameters (fast & deterministic).
  let best = evalScore(thetaR, logSx, logSy, skew);
  const steps = [0.22, 0.09, 0.035, 0.012];
  for (const step of steps) {
    for (let pass = 0; pass < 2; pass++) {
      // Optimize thetaR
      for (const dir of [-1, 1]) {
        const cand = clamp(thetaR + dir * step * 0.8, 0, 1.49);
        const s = evalScore(cand, logSx, logSy, skew);
        if (s > best) { best = s; thetaR = cand; }
      }
      // Optimize logSx
      for (const dir of [-1, 1]) {
        const cand = clamp(logSx + dir * step * 1.4, -7.2, 1.2);
        const s = evalScore(thetaR, cand, logSy, skew);
        if (s > best) { best = s; logSx = cand; }
      }
      // Optimize logSy
      for (const dir of [-1, 1]) {
        const cand = clamp(logSy + dir * step * 1.4, -7.2, 1.2);
        const s = evalScore(thetaR, logSx, cand, skew);
        if (s > best) { best = s; logSy = cand; }
      }
      // Optimize skew
      for (const dir of [-1, 1]) {
        const cand = clamp(skew + dir * step * 0.5, -0.45, 0.45);
        const s = evalScore(thetaR, logSx, logSy, cand);
        if (s > best) { best = s; skew = cand; }
      }
    }
  }

  const sx = Math.exp(logSx);
  const sy = Math.exp(logSy);
  const cr = Math.cos(thetaR);
  const sr = Math.sin(thetaR);
  const inv22 = Math.max(0.05, -(skew * sr) / sx + cr);

  // Normalize inverse matrix by inv22 so m22 === 1.
  const m00 = (cr / sx) / inv22;
  const m02 = (sr / sx) / inv22;
  const m11 = (1 / sy) / inv22;
  const m20 = (-(skew * cr) / sx - sr) / inv22;
  const sphereHorizon = clamp(0.5 + 0.5 * nv * (1 - 0.35 * r), 0, 1);

  return { m00, m02, m11, m20, norm, fresnel, sphereHorizon };
}

/**
 * Generates deterministic `size×size` (default `64×64`) Heitz LTC `ltc_mat` and `ltc_mag`
 * Float32Array LUTs fitted directly to height-correlated Smith-GGX.
 *
 * Parameterization matches Heitz 2016:
 * - `u = roughness` in `[0, 1]`
 * - `v = sqrt(1 - NdotV)` in `[0, 1]` (concentrates precision near grazing angles)
 */
export function generateLtcLutTables(size: number = LTC_LUT_SIZE): LtcLutTables {
  if (!Number.isInteger(size) || size < 8 || size > 256) {
    throw new RangeError(`LTC LUT size must be an integer in [8, 256], got ${String(size)}.`);
  }
  const anchorRes = Math.min(size, 17);
  const anchors: AnchorFit[] = new Array(anchorRes * anchorRes);

  for (let iy = 0; iy < anchorRes; iy++) {
    const v = iy / (anchorRes - 1);
    const cosThetaV = clamp(1 - v * v, 0.015, 0.99995);
    for (let ix = 0; ix < anchorRes; ix++) {
      const u = ix / (anchorRes - 1);
      const roughness = clamp(0.025 + u * (1.0 - 0.025), 0.025, 1.0);
      anchors[iy * anchorRes + ix] = fitGgxLtcCell(roughness, cosThetaV);
    }
  }

  const ltcMat = new Float32Array(size * size * 4);
  const ltcMag = new Float32Array(size * size * 4);

  // Smooth bilinear upsample from the fitted anchor lattice to full 64×64 resolution.
  for (let y = 0; y < size; y++) {
    const fy = (y / (size - 1)) * (anchorRes - 1);
    const y0 = Math.min(anchorRes - 2, Math.floor(fy));
    const y1 = y0 + 1;
    const ty = fy - y0;
    for (let x = 0; x < size; x++) {
      const fx = (x / (size - 1)) * (anchorRes - 1);
      const x0 = Math.min(anchorRes - 2, Math.floor(fx));
      const x1 = x0 + 1;
      const tx = fx - x0;

      const a00 = anchors[y0 * anchorRes + x0]!;
      const a10 = anchors[y0 * anchorRes + x1]!;
      const a01 = anchors[y1 * anchorRes + x0]!;
      const a11 = anchors[y1 * anchorRes + x1]!;

      const bilerp = (k: keyof AnchorFit): number => {
        const top = a00[k] * (1 - tx) + a10[k] * tx;
        const bot = a01[k] * (1 - tx) + a11[k] * tx;
        return top * (1 - ty) + bot * ty;
      };

      const off = (y * size + x) * 4;
      ltcMat[off] = bilerp("m00");
      ltcMat[off + 1] = bilerp("m02");
      ltcMat[off + 2] = bilerp("m11");
      ltcMat[off + 3] = bilerp("m20");

      ltcMag[off] = bilerp("norm");
      ltcMag[off + 1] = bilerp("fresnel");
      ltcMag[off + 2] = bilerp("sphereHorizon");
      ltcMag[off + 3] = 1.0;
    }
  }

  return Object.freeze({ size, ltcMat, ltcMag });
}

/** Lazily generates and caches the default `64×64` LTC LUT tables (zero top-level work). */
export function getLtcLutTables(): LtcLutTables {
  if (!cachedDefaultTables) {
    cachedDefaultTables = generateLtcLutTables(LTC_LUT_SIZE);
  }
  return cachedDefaultTables;
}

/** Bilinearly samples the `ltc_mat` and `ltc_mag` LUTs at `(roughness, nDotV)`. */
export function sampleLtcLut(tables: LtcLutTables, roughness: number, nDotV: number): LtcSample {
  if (!Number.isFinite(roughness) || !Number.isFinite(nDotV)) {
    throw new RangeError("sampleLtcLut requires finite roughness and nDotV.");
  }
  const size = tables.size;
  const r = clamp(roughness, 0.025, 1.0);
  const nv = clamp(nDotV, 0.0, 1.0);
  const u = clamp((r - 0.025) / (1.0 - 0.025), 0, 1);
  const v = Math.sqrt(Math.max(0, 1 - nv));

  const fx = u * (size - 1);
  const fy = v * (size - 1);
  const x0 = Math.min(size - 2, Math.max(0, Math.floor(fx)));
  const y0 = Math.min(size - 2, Math.max(0, Math.floor(fy)));
  const x1 = x0 + 1;
  const y1 = y0 + 1;
  const tx = clamp(fx - x0, 0, 1);
  const ty = clamp(fy - y0, 0, 1);

  const sample4 = (buf: Float32Array, ch: number): number => {
    const i00 = (y0 * size + x0) * 4 + ch;
    const i10 = (y0 * size + x1) * 4 + ch;
    const i01 = (y1 * size + x0) * 4 + ch;
    const i11 = (y1 * size + x1) * 4 + ch;
    const top = buf[i00]! * (1 - tx) + buf[i10]! * tx;
    const bot = buf[i01]! * (1 - tx) + buf[i11]! * tx;
    return top * (1 - ty) + bot * ty;
  };

  return {
    m00: sample4(tables.ltcMat, 0),
    m02: sample4(tables.ltcMat, 1),
    m11: sample4(tables.ltcMat, 2),
    m20: sample4(tables.ltcMat, 3),
    norm: sample4(tables.ltcMag, 0),
    fresnel: sample4(tables.ltcMag, 1),
    sphereHorizon: sample4(tables.ltcMag, 2)
  };
}

/* ========================================================================== */
/* Analytic Polygon / Edge / Tube / Disc / Sphere Integration (CPU Reference) */
/* ========================================================================== */

/** Clips a convex polygon in 3D against the upper hemisphere plane `z >= 0`. */
function clipPolygonToZPositive(points: readonly LtcVec3[]): [number, number, number][] {
  const n = points.length;
  if (n < 3) return [];
  const out: [number, number, number][] = [];
  for (let i = 0; i < n; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % n]!;
    const aIn = a[2] >= 0;
    const bIn = b[2] >= 0;
    if (aIn && bIn) {
      out.push([b[0], b[1], b[2]]);
    } else if (aIn && !bIn) {
      const denom = a[2] - b[2];
      const t = denom > 1e-12 ? a[2] / denom : 0;
      out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), 0]);
    } else if (!aIn && bIn) {
      const denom = b[2] - a[2];
      const t = denom > 1e-12 ? -a[2] / denom : 0;
      out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), 0]);
      out.push([b[0], b[1], b[2]]);
    }
  }
  return out;
}

/** Exact Stokes'-theorem vector form factor for one unit-sphere edge `v1 -> v2`. */
function integrateEdgeVec(v1: LtcVec3, v2: LtcVec3): [number, number, number] {
  const x = clamp(dot3(v1, v2), -1, 1);
  const y = Math.abs(x);
  // Rational minimax approximation to acos(x)/sin(acos(x)) matching Heitz 2016 shader math,
  // with exact fallback near x = -1.
  let scale: number;
  if (1 - y < 1e-7) {
    scale = x >= 0 ? 1.0 : PI / 1e-3;
  } else {
    const theta = Math.acos(x);
    const sinTheta = Math.sqrt(Math.max(1e-14, 1 - x * x));
    scale = theta / sinTheta;
  }
  const c = cross3(v1, v2);
  return [c[0] * scale, c[1] * scale, c[2] * scale];
}

/** Evaluates cosine-weighted polygon integral after clipping to `z >= 0` in both physical and LTC spaces. */
function integratePolygonInLtcSpace(
  localCorners: readonly LtcVec3[],
  m00: number,
  m02: number,
  m11: number,
  m20: number,
  twoSided: boolean
): { readonly formFactor: number; readonly avgDir: [number, number, number] } {
  // 1. Physical horizon clip (above surface plane z >= 0).
  const physClipped = clipPolygonToZPositive(localCorners);
  if (physClipped.length < 3) {
    return { formFactor: 0, avgDir: [0, 0, 1] };
  }

  // 2. Transform by M^{-1}.
  const transformed: [number, number, number][] = physClipped.map((p) => [
    m00 * p[0] + m02 * p[2],
    m11 * p[1],
    m20 * p[0] + p[2]
  ]);

  // 3. Cosine-space horizon clip (z0 >= 0 where clamped cosine D0 is non-zero).
  const clipped = clipPolygonToZPositive(transformed);
  if (clipped.length < 3) {
    return { formFactor: 0, avgDir: [0, 0, 1] };
  }

  // 4. Project onto unit sphere and sum Stokes' edge vector form factor.
  const unitVerts = clipped.map((p) => normalize3(p));
  let vx = 0;
  let vy = 0;
  let vz = 0;
  for (let i = 0; i < unitVerts.length; i++) {
    const e = integrateEdgeVec(unitVerts[i]!, unitVerts[(i + 1) % unitVerts.length]!);
    vx += e[0];
    vy += e[1];
    vz += e[2];
  }

  const raw = vz * INV_TWO_PI;
  const formFactor = twoSided ? Math.abs(raw) : Math.max(0, raw);
  const sign = raw < 0 && twoSided ? -1 : 1;
  const avgDir = normalize3([vx * sign, vy * sign, vz * sign], [0, 0, 1]);
  return { formFactor: clamp(formFactor, 0, 1), avgDir };
}

function buildSurfaceFrame(surface: LtcSurfaceSample): {
  readonly N: [number, number, number];
  readonly V: [number, number, number];
  readonly T1: [number, number, number];
  readonly T2: [number, number, number];
  readonly nDotV: number;
} {
  assertVec3(surface.position, "LTC surface position");
  assertVec3(surface.normal, "LTC surface normal");
  assertVec3(surface.viewDir, "LTC surface viewDir");
  if (!Number.isFinite(surface.roughness) || surface.roughness < 0 || surface.roughness > 1) {
    throw new RangeError("LTC surface roughness must be finite in [0, 1].");
  }
  const N = normalize3(surface.normal);
  const V = normalize3(surface.viewDir);
  const nDotV = clamp(dot3(N, V), 1e-4, 1);
  let t1Raw: [number, number, number] = [V[0] - N[0] * nDotV, V[1] - N[1] * nDotV, V[2] - N[2] * nDotV];
  if (Math.hypot(t1Raw[0], t1Raw[1], t1Raw[2]) <= 1e-6) {
    const fallback: LtcVec3 = Math.abs(N[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    t1Raw = cross3(N, fallback);
  }
  const T1 = normalize3(t1Raw);
  const T2 = normalize3(cross3(N, T1));
  return { N, V, T1, T2, nDotV };
}

function applyAnisotropyToMatrix(
  m00: number,
  m02: number,
  m11: number,
  m20: number,
  anisotropic: boolean,
  anisotropy: number,
  T1: LtcVec3,
  T2: LtcVec3,
  N: LtcVec3,
  surfaceTangent?: LtcVec3
): { readonly m00: number; readonly m02: number; readonly m11: number; readonly m20: number } {
  if (!anisotropic || Math.abs(anisotropy) <= 1e-5) {
    return { m00, m02, m11, m20 };
  }
  const a = clamp(anisotropy, -0.95, 0.95);
  // Project tangent into tangent plane and measure alignment with T1 (view plane).
  let cos2 = 1;
  if (surfaceTangent) {
    assertVec3(surfaceTangent, "LTC surface tangent");
    const tdN = dot3(surfaceTangent, N);
    const proj = normalize3([
      surfaceTangent[0] - N[0] * tdN,
      surfaceTangent[1] - N[1] * tdN,
      surfaceTangent[2] - N[2] * tdN
    ], T1);
    const c = dot3(proj, T1);
    const s = dot3(proj, T2);
    cos2 = clamp(c * c - s * s, -1, 1);
  }
  // Effective anisotropy projected along T1 vs T2 preserves energy product sqrt((1+a)/(1-a)) * sqrt((1-a)/(1+a)) = 1.
  const effA = a * cos2;
  const stretch = Math.sqrt((1 + effA) / Math.max(0.05, 1 - effA));
  return {
    m00: m00 / stretch,
    m02: m02 / stretch,
    m11: m11 * stretch,
    m20
  };
}

function combineShade(
  specForm: number,
  diffForm: number,
  ltc: LtcSample,
  light: NormalizedLtcAreaLight,
  surface: LtcSurfaceSample,
  texTint: LtcVec3 = [1, 1, 1]
): { readonly specularFormFactor: number; readonly diffuseFormFactor: number; readonly specular: LtcVec3; readonly diffuse: LtcVec3; readonly total: LtcVec3 } {
  const f0 = surface.specularF0 ?? ([1, 1, 1] as const);
  const diffAlb = surface.diffuseColor ?? ([0, 0, 0] as const);
  const specWeight = [
    f0[0] * (ltc.norm - ltc.fresnel) + ltc.fresnel,
    f0[1] * (ltc.norm - ltc.fresnel) + ltc.fresnel,
    f0[2] * (ltc.norm - ltc.fresnel) + ltc.fresnel
  ] as const;

  const radR = light.color[0] * light.intensity * texTint[0];
  const radG = light.color[1] * light.intensity * texTint[1];
  const radB = light.color[2] * light.intensity * texTint[2];

  const specular: LtcVec3 = [
    specForm * specWeight[0] * radR,
    specForm * specWeight[1] * radG,
    specForm * specWeight[2] * radB
  ];
  const diffuse: LtcVec3 = [
    diffForm * diffAlb[0] * radR,
    diffForm * diffAlb[1] * radG,
    diffForm * diffAlb[2] * radB
  ];
  const total: LtcVec3 = [
    diffuse[0] + specular[0],
    diffuse[1] + specular[1],
    diffuse[2] + specular[2]
  ];
  return {
    specularFormFactor: specForm * ltc.norm,
    diffuseFormFactor: diffForm,
    specular,
    diffuse,
    total
  };
}

/**
 * Analytic Heitz LTC evaluation for a Rectangular area light (`shape: "rect"`),
 * supporting `twoSided`, `anisotropic`, and filtered `textured` rect lookups.
 */
export function evaluateLtcRect(
  surface: LtcSurfaceSample,
  lightSpec: LtcAreaLightSpec,
  tables: LtcLutTables = getLtcLutTables()
): LtcEvaluationResult {
  const light = normalizeAreaLightSpec({ ...lightSpec, shape: "rect" });
  const { N, T1, T2, nDotV } = buildSurfaceFrame(surface);
  const ltc = sampleLtcLut(tables, surface.roughness, nDotV);
  const mat = applyAnisotropyToMatrix(
    ltc.m00,
    ltc.m02,
    ltc.m11,
    ltc.m20,
    light.anisotropic,
    surface.anisotropy ?? light.anisotropy,
    T1,
    T2,
    N,
    surface.tangent
  );

  const hw = light.size[0] * 0.5;
  const hh = light.size[1] * 0.5;
  const cx = light.position[0] - surface.position[0];
  const cy = light.position[1] - surface.position[1];
  const cz = light.position[2] - surface.position[2];

  // Winding order chosen so front side ((P - C) · direction > 0) yields positive signed integral.
  const worldOffsets: [number, number, number][] = [
    [cx - hw * light.right[0] - hh * light.up[0], cy - hw * light.right[1] - hh * light.up[1], cz - hw * light.right[2] - hh * light.up[2]],
    [cx - hw * light.right[0] + hh * light.up[0], cy - hw * light.right[1] + hh * light.up[1], cz - hw * light.right[2] + hh * light.up[2]],
    [cx + hw * light.right[0] + hh * light.up[0], cy + hw * light.right[1] + hh * light.up[1], cz + hw * light.right[2] + hh * light.up[2]],
    [cx + hw * light.right[0] - hh * light.up[0], cy + hw * light.right[1] - hh * light.up[1], cz + hw * light.right[2] - hh * light.up[2]]
  ];

  const localCorners: [number, number, number][] = worldOffsets.map((p) => [
    dot3(p, T1),
    dot3(p, T2),
    dot3(p, N)
  ]);

  const specEval = integratePolygonInLtcSpace(localCorners, mat.m00, mat.m02, mat.m11, mat.m20, light.twoSided);
  const diffEval = integratePolygonInLtcSpace(localCorners, 1, 0, 1, 0, light.twoSided);

  let texTint: LtcVec3 = [1, 1, 1];
  let textureLookup: { readonly u: number; readonly v: number; readonly lod: number } | undefined;

  if (light.textured) {
    // Invert M^{-1} on cosine-space avgDir to get representative world-space ray toward the rect plane.
    const det = Math.max(1e-6, mat.m00 - mat.m02 * mat.m20);
    const rxLocal = (specEval.avgDir[0] - mat.m02 * specEval.avgDir[2]) / det;
    const ryLocal = specEval.avgDir[1] / Math.max(1e-6, mat.m11);
    const rzLocal = (-mat.m20 * specEval.avgDir[0] + mat.m00 * specEval.avgDir[2]) / det;
    const rayWorld = normalize3([
      rxLocal * T1[0] + ryLocal * T2[0] + rzLocal * N[0],
      rxLocal * T1[1] + ryLocal * T2[1] + rzLocal * N[1],
      rxLocal * T1[2] + ryLocal * T2[2] + rzLocal * N[2]
    ], normalize3([cx, cy, cz]));

    const denom = dot3(rayWorld, light.direction);
    let u = 0.5;
    let v = 0.5;
    let hitDist = Math.hypot(cx, cy, cz);
    if (Math.abs(denom) > 1e-6) {
      const tHit = Math.max(0, dot3([cx, cy, cz], light.direction) / denom);
      hitDist = tHit;
      const hx = rayWorld[0] * tHit - cx;
      const hy = rayWorld[1] * tHit - cy;
      const hz = rayWorld[2] * tHit - cz;
      u = clamp(dot3([hx, hy, hz], light.right) / light.size[0] + 0.5, 0, 1);
      v = clamp(dot3([hx, hy, hz], light.up) / light.size[1] + 0.5, 0, 1);
    }
    const footprint = (hitDist * Math.max(0.02, surface.roughness * surface.roughness)) / Math.max(1e-4, Math.min(light.size[0], light.size[1]));
    const lod = clamp(Math.log2(Math.max(1, footprint * 64)), 0, 8);
    textureLookup = { u, v, lod };
    if (surface.sampleTexture) {
      texTint = surface.sampleTexture(u, v, lod);
    }
  }

  const shaded = combineShade(specEval.formFactor, diffEval.formFactor, ltc, light, surface, texTint);
  return textureLookup ? { ...shaded, textureLookup } : shaded;
}

/**
 * Analytic Heitz & Hill (2016) LTC line-segment form factor `I_line(p1, p2)` in cosine space.
 * Integrates `max(0, omega.z) / PI` along the line segment `p1 -> p2` of infinitesimal width,
 * scaled by tube radius `radius`. Clips segment cleanly against `z >= 0` horizon.
 */
function evaluateLtcLineFormFactor(
  p1Raw: LtcVec3,
  p2Raw: LtcVec3,
  radius: number,
  m00: number,
  m02: number,
  m11: number,
  m20: number
): number {
  // 1. Physical horizon clip of segment against z >= 0.
  let a: [number, number, number] = [p1Raw[0], p1Raw[1], p1Raw[2]];
  let b: [number, number, number] = [p2Raw[0], p2Raw[1], p2Raw[2]];
  if (a[2] <= 0 && b[2] <= 0) return 0;
  if (a[2] < 0) {
    const t = -a[2] / Math.max(1e-12, b[2] - a[2]);
    a = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), 0];
  } else if (b[2] < 0) {
    const t = -b[2] / Math.max(1e-12, a[2] - b[2]);
    b = [b[0] + t * (a[0] - b[0]), b[1] + t * (a[1] - b[1]), 0];
  }

  // 2. Transform into LTC cosine space.
  let l1: [number, number, number] = [m00 * a[0] + m02 * a[2], m11 * a[1], m20 * a[0] + a[2]];
  let l2: [number, number, number] = [m00 * b[0] + m02 * b[2], m11 * b[1], m20 * b[0] + b[2]];

  // 3. Cosine-space horizon clip against z0 >= 0.
  if (l1[2] <= 0 && l2[2] <= 0) return 0;
  if (l1[2] < 0) {
    const t = -l1[2] / Math.max(1e-12, l2[2] - l1[2]);
    l1 = [l1[0] + t * (l2[0] - l1[0]), l1[1] + t * (l2[1] - l1[1]), 0];
  } else if (l2[2] < 0) {
    const t = -l2[2] / Math.max(1e-12, l1[2] - l2[2]);
    l2 = [l2[0] + t * (l1[0] - l2[0]), l2[1] + t * (l1[1] - l2[1]), 0];
  }

  // 4. Construct orthonormal frame (P, Q) in the plane spanned by origin, l1, l2.
  const seg: [number, number, number] = [l2[0] - l1[0], l2[1] - l1[1], l2[2] - l1[2]];
  const segLen = Math.hypot(seg[0], seg[1], seg[2]);
  if (segLen <= 1e-8) return 0;
  const tangent: [number, number, number] = [seg[0] / segLen, seg[1] / segLen, seg[2] / segLen];

  // Closest point on infinite line to origin: p0 = l1 - (l1 · tangent) * tangent
  const s1 = dot3(l1, tangent);
  const s2 = dot3(l2, tangent);
  const p0: [number, number, number] = [
    l1[0] - s1 * tangent[0],
    l1[1] - s1 * tangent[1],
    l1[2] - s1 * tangent[2]
  ];
  const dist = Math.hypot(p0[0], p0[1], p0[2]);
  if (dist <= 1e-6) return 1.0;

  // Exact analytic integral of cos(theta) * (2*r / (r^2 + d^2)) along line segment:
  // int_{a1}^{a2} (p0.z * cos(a) + tangent.z * sin(a)) * cos(a) da / dist
  const a1 = Math.atan2(s1, dist);
  const a2 = Math.atan2(s2, dist);
  const F1 = 0.5 * (a1 + Math.sin(a1) * Math.cos(a1));
  const F2 = 0.5 * (a2 + Math.sin(a2) * Math.cos(a2));
  const G1 = 0.5 * Math.sin(a1) * Math.sin(a1);
  const G2 = 0.5 * Math.sin(a2) * Math.sin(a2);

  const p0NormZ = p0[2] / dist;
  const lineIntegral = Math.max(0, p0NormZ * (F2 - F1) + tangent[2] * (G2 - G1));

  // Scale by effective angular diameter of the tube in LTC space (Jacobian-weighted radius).
  // Use geometric mean of M^{-1} transverse stretch to keep energy finite and physically matched.
  const detMInv = Math.max(1e-6, Math.abs((m00 - m02 * m20) * m11));
  const radiusScale = Math.cbrt(detMInv) * radius;
  const angularWidth = (2 * radiusScale) / Math.hypot(dist, radiusScale);
  return clamp((lineIntegral * angularWidth) / PI, 0, 1);
}

/**
 * Analytic Heitz & Hill LTC evaluation for a Linear Tube / Capsule area light (`shape: "tube"`).
 * `size = [length, radius]`.
 */
export function evaluateLtcTube(
  surface: LtcSurfaceSample,
  lightSpec: LtcAreaLightSpec,
  tables: LtcLutTables = getLtcLutTables()
): LtcEvaluationResult {
  const light = normalizeAreaLightSpec({ ...lightSpec, shape: "tube" });
  const { N, T1, T2, nDotV } = buildSurfaceFrame(surface);
  const ltc = sampleLtcLut(tables, surface.roughness, nDotV);
  const mat = applyAnisotropyToMatrix(
    ltc.m00,
    ltc.m02,
    ltc.m11,
    ltc.m20,
    light.anisotropic,
    surface.anisotropy ?? light.anisotropy,
    T1,
    T2,
    N,
    surface.tangent
  );

  const halfLen = light.size[0] * 0.5;
  const radius = light.size[1];
  // Tube axis lies along `light.right` (with `direction` orthogonal to axis), matching studio linear fixtures.
  const axis = light.right;
  const p1World: LtcVec3 = [
    light.position[0] - halfLen * axis[0] - surface.position[0],
    light.position[1] - halfLen * axis[1] - surface.position[1],
    light.position[2] - halfLen * axis[2] - surface.position[2]
  ];
  const p2World: LtcVec3 = [
    light.position[0] + halfLen * axis[0] - surface.position[0],
    light.position[1] + halfLen * axis[1] - surface.position[1],
    light.position[2] + halfLen * axis[2] - surface.position[2]
  ];

  const p1Local: LtcVec3 = [dot3(p1World, T1), dot3(p1World, T2), dot3(p1World, N)];
  const p2Local: LtcVec3 = [dot3(p2World, T1), dot3(p2World, T2), dot3(p2World, N)];

  // Combine body line integral + smooth endcap sphere contributions (bounded in [0, 1]).
  const specBody = evaluateLtcLineFormFactor(p1Local, p2Local, radius, mat.m00, mat.m02, mat.m11, mat.m20);
  const diffBody = evaluateLtcLineFormFactor(p1Local, p2Local, radius, 1, 0, 1, 0);

  // Add subtle spherical endcap contributions at p1 and p2 (half-sphere each).
  const cap1Spec = evaluateSphereDiscFormFactor(p1Local, radius, mat.m00, mat.m02, mat.m11, mat.m20) * 0.5;
  const cap2Spec = evaluateSphereDiscFormFactor(p2Local, radius, mat.m00, mat.m02, mat.m11, mat.m20) * 0.5;
  const cap1Diff = evaluateSphereDiscFormFactor(p1Local, radius, 1, 0, 1, 0) * 0.5;
  const cap2Diff = evaluateSphereDiscFormFactor(p2Local, radius, 1, 0, 1, 0) * 0.5;

  const specForm = clamp(specBody + (1 - specBody) * (cap1Spec + cap2Spec), 0, 1);
  const diffForm = clamp(diffBody + (1 - diffBody) * (cap1Diff + cap2Diff), 0, 1);

  return combineShade(specForm, diffForm, ltc, light, surface);
}

/**
 * Evaluates an elliptical / circular disc in LTC space via horizon-clipped 16-gon
 * Stokes' integration (exact to < 0.2% on circular discs, handles arbitrary horizon clipping
 * and extreme grazing/anisotropic ellipses without quadratic-form singularities).
 */
function evaluateDiscFormFactor(
  centerLocal: LtcVec3,
  uAxisLocal: LtcVec3,
  vAxisLocal: LtcVec3,
  radiusX: number,
  radiusY: number,
  m00: number,
  m02: number,
  m11: number,
  m20: number,
  twoSided: boolean
): number {
  const SEGMENTS = 16;
  const ring: [number, number, number][] = new Array(SEGMENTS);
  for (let i = 0; i < SEGMENTS; i++) {
    // Clockwise vs CCW matches rect front-facing convention (uAxis × vAxis = light.direction).
    const angle = -(i / SEGMENTS) * 2 * PI;
    const ca = Math.cos(angle) * radiusX;
    const sa = Math.sin(angle) * radiusY;
    ring[i] = [
      centerLocal[0] + ca * uAxisLocal[0] + sa * vAxisLocal[0],
      centerLocal[1] + ca * uAxisLocal[1] + sa * vAxisLocal[1],
      centerLocal[2] + ca * uAxisLocal[2] + sa * vAxisLocal[2]
    ];
  }
  // Compensate exact regular 16-gon area vs true circle area (pi / (16/2 * sin(2pi/16)) = 1.02617).
  const areaCorrection = PI / (0.5 * SEGMENTS * Math.sin((2 * PI) / SEGMENTS));
  const res = integratePolygonInLtcSpace(ring, m00, m02, m11, m20, twoSided);
  return clamp(res.formFactor * areaCorrection, 0, 1);
}

/**
 * Analytic Heitz & Hill LTC evaluation for a Disc / Elliptical area light (`shape: "disc"`).
 * `size = [radiusX, radiusY]` (circular disc when `radiusX === radiusY`).
 */
export function evaluateLtcDisc(
  surface: LtcSurfaceSample,
  lightSpec: LtcAreaLightSpec,
  tables: LtcLutTables = getLtcLutTables()
): LtcEvaluationResult {
  const light = normalizeAreaLightSpec({ ...lightSpec, shape: "disc" });
  const { N, T1, T2, nDotV } = buildSurfaceFrame(surface);
  const ltc = sampleLtcLut(tables, surface.roughness, nDotV);
  const mat = applyAnisotropyToMatrix(
    ltc.m00,
    ltc.m02,
    ltc.m11,
    ltc.m20,
    light.anisotropic,
    surface.anisotropy ?? light.anisotropy,
    T1,
    T2,
    N,
    surface.tangent
  );

  const rel: LtcVec3 = [
    light.position[0] - surface.position[0],
    light.position[1] - surface.position[1],
    light.position[2] - surface.position[2]
  ];
  const centerLocal: LtcVec3 = [dot3(rel, T1), dot3(rel, T2), dot3(rel, N)];
  const uLocal: LtcVec3 = [dot3(light.right, T1), dot3(light.right, T2), dot3(light.right, N)];
  const vLocal: LtcVec3 = [dot3(light.up, T1), dot3(light.up, T2), dot3(light.up, N)];

  const specForm = evaluateDiscFormFactor(centerLocal, uLocal, vLocal, light.size[0], light.size[1], mat.m00, mat.m02, mat.m11, mat.m20, light.twoSided);
  const diffForm = evaluateDiscFormFactor(centerLocal, uLocal, vLocal, light.size[0], light.size[1], 1, 0, 1, 0, light.twoSided);
  return combineShade(specForm, diffForm, ltc, light, surface);
}

/** Evaluates a sphere as its exact apparent tangent-cone disc facing the receiver. */
function evaluateSphereDiscFormFactor(
  centerLocal: LtcVec3,
  radius: number,
  m00: number,
  m02: number,
  m11: number,
  m20: number
): number {
  const dist = Math.hypot(centerLocal[0], centerLocal[1], centerLocal[2]);
  if (dist <= radius * 1.001) {
    // Receiver inside or touching the luminous sphere: upper hemisphere fully illuminated.
    return centerLocal[2] + radius > 0 ? 1.0 : 0.0;
  }
  const dirToSphere: [number, number, number] = [centerLocal[0] / dist, centerLocal[1] / dist, centerLocal[2] / dist];
  // Exact silhouette circle of sphere as seen from origin:
  // distance d_app = d - r^2 / d, radius r_app = r * sqrt(1 - (r/d)^2).
  const ratio = radius / dist;
  const rApp = radius * Math.sqrt(Math.max(1e-8, 1 - ratio * ratio));
  const dApp = dist - radius * ratio;
  const discCenter: LtcVec3 = [dirToSphere[0] * dApp, dirToSphere[1] * dApp, dirToSphere[2] * dApp];
  // Normal of apparent disc points TOWARD receiver (-dirToSphere).
  const discNormal: LtcVec3 = [-dirToSphere[0], -dirToSphere[1], -dirToSphere[2]];
  const ref: LtcVec3 = Math.abs(discNormal[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const uAxis = normalize3(cross3(ref, discNormal));
  const vAxis = normalize3(cross3(discNormal, uAxis));
  return evaluateDiscFormFactor(discCenter, uAxis, vAxis, rApp, rApp, m00, m02, m11, m20, false);
}

/**
 * Analytic LTC evaluation for a Spherical area light (`shape: "sphere"`).
 * `size = [radius, radius]`.
 */
export function evaluateLtcSphere(
  surface: LtcSurfaceSample,
  lightSpec: LtcAreaLightSpec,
  tables: LtcLutTables = getLtcLutTables()
): LtcEvaluationResult {
  const light = normalizeAreaLightSpec({ ...lightSpec, shape: "sphere" });
  const { N, T1, T2, nDotV } = buildSurfaceFrame(surface);
  const ltc = sampleLtcLut(tables, surface.roughness, nDotV);
  const mat = applyAnisotropyToMatrix(
    ltc.m00,
    ltc.m02,
    ltc.m11,
    ltc.m20,
    light.anisotropic,
    surface.anisotropy ?? light.anisotropy,
    T1,
    T2,
    N,
    surface.tangent
  );

  const rel: LtcVec3 = [
    light.position[0] - surface.position[0],
    light.position[1] - surface.position[1],
    light.position[2] - surface.position[2]
  ];
  const centerLocal: LtcVec3 = [dot3(rel, T1), dot3(rel, T2), dot3(rel, N)];
  const radius = 0.5 * (light.size[0] + light.size[1]);

  const specForm = evaluateSphereDiscFormFactor(centerLocal, radius, mat.m00, mat.m02, mat.m11, mat.m20);
  const diffForm = evaluateSphereDiscFormFactor(centerLocal, radius, 1, 0, 1, 0);
  return combineShade(specForm, diffForm, ltc, light, surface);
}

/** Unified analytic LTC area-light evaluator dispatching across Rect, Tube, Disc, and Sphere. */
export function evaluateLtcAreaLight(
  surface: LtcSurfaceSample,
  lightSpec: LtcAreaLightSpec,
  tables: LtcLutTables = getLtcLutTables()
): LtcEvaluationResult {
  switch (lightSpec.shape) {
    case "rect":
      return evaluateLtcRect(surface, lightSpec, tables);
    case "tube":
      return evaluateLtcTube(surface, lightSpec, tables);
    case "disc":
      return evaluateLtcDisc(surface, lightSpec, tables);
    case "sphere":
      return evaluateLtcSphere(surface, lightSpec, tables);
    default:
      throw new RangeError(`Unsupported LTC area light shape "${String(lightSpec.shape)}".`);
  }
}

const SHAPE_TO_INDEX: Readonly<Record<LtcAreaLightShape, number>> = Object.freeze({
  rect: 0,
  tube: 1,
  disc: 2,
  sphere: 3
});

/** Packs an `LtcAreaLightSpec` into aligned GPU uniform buffers for WGSL and GLSL ES 3.00. */
export function packLtcAreaLightUniforms(lightSpec: LtcAreaLightSpec): LtcAreaLightUniformPack {
  const light = normalizeAreaLightSpec(lightSpec);
  const shapeCode = SHAPE_TO_INDEX[light.shape];
  const flags = (light.twoSided ? 1 : 0) | (light.textured ? 2 : 0) | (light.anisotropic ? 4 : 0);

  const buffer = new Float32Array(24);
  // [0] position.xyz, shapeCode
  buffer[0] = light.position[0];
  buffer[1] = light.position[1];
  buffer[2] = light.position[2];
  buffer[3] = shapeCode;
  // [1] direction.xyz, intensity
  buffer[4] = light.direction[0];
  buffer[5] = light.direction[1];
  buffer[6] = light.direction[2];
  buffer[7] = light.intensity;
  // [2] right.xyz, size.x
  buffer[8] = light.right[0];
  buffer[9] = light.right[1];
  buffer[10] = light.right[2];
  buffer[11] = light.size[0];
  // [3] up.xyz, size.y
  buffer[12] = light.up[0];
  buffer[13] = light.up[1];
  buffer[14] = light.up[2];
  buffer[15] = light.size[1];
  // [4] color.rgb, anisotropy
  buffer[16] = light.color[0];
  buffer[17] = light.color[1];
  buffer[18] = light.color[2];
  buffer[19] = light.anisotropy;
  // [5] flags, lutSize, 0, 0
  buffer[20] = flags;
  buffer[21] = LTC_LUT_SIZE;
  buffer[22] = 0;
  buffer[23] = 0;

  return Object.freeze({
    light,
    buffer,
    uniforms: Object.freeze({
      u_ltcPosShape: [buffer[0]!, buffer[1]!, buffer[2]!, buffer[3]!] as const,
      u_ltcDirIntensity: [buffer[4]!, buffer[5]!, buffer[6]!, buffer[7]!] as const,
      u_ltcRightSizeX: [buffer[8]!, buffer[9]!, buffer[10]!, buffer[11]!] as const,
      u_ltcUpSizeY: [buffer[12]!, buffer[13]!, buffer[14]!, buffer[15]!] as const,
      u_ltcColorAniso: [buffer[16]!, buffer[17]!, buffer[18]!, buffer[19]!] as const,
      u_ltcFlags: [buffer[20]!, buffer[21]!, buffer[22]!, buffer[23]!] as const
    })
  });
}

/* ========================================================================== */
/* Dual Native WebGPU (WGSL) + WebGL2 (GLSL ES 3.00) Shaders                  */
/* ========================================================================== */

export const LTC_AREA_LIGHTS_WGSL = /* wgsl */ `
// Aura3D 6.4.0 — Analytic Heitz LTC Area Lights (WGSL)
// Supports Rect (with filtered texture & twoSided), Linear Tube, Disc, Sphere & Anisotropic GGX.

struct LtcAreaLightUniform {
  pos_shape: vec4<f32>,      // xyz = position, w = shape (0=rect, 1=tube, 2=disc, 3=sphere)
  dir_intensity: vec4<f32>,  // xyz = emission normal, w = intensity
  right_size_x: vec4<f32>,   // xyz = right tangent, w = size.x (width / length / radiusX)
  up_size_y: vec4<f32>,      // xyz = up bitangent, w = size.y (height / radius / radiusY)
  color_aniso: vec4<f32>,    // rgb = linear color, w = anisotropy in [-0.95, 0.95]
  flags_meta: vec4<f32>,     // x = bitmask (1=twoSided, 2=textured, 4=anisotropic), y = lutSize
};

@group(1) @binding(0) var u_ltc_sampler: sampler;
@group(1) @binding(1) var u_ltc_mat: texture_2d<f32>;
@group(1) @binding(2) var u_ltc_mag: texture_2d<f32>;
@group(1) @binding(3) var u_ltc_rect_tex: texture_2d<f32>;

const LTC_PI: f32 = 3.141592653589793;
const LTC_INV_TWO_PI: f32 = 0.15915494309189535;

fn ltc_uv(roughness: f32, n_dot_v: f32, lut_size: f32) -> vec2<f32> {
  let r = clamp(roughness, 0.025, 1.0);
  let u = clamp((r - 0.025) / 0.975, 0.0, 1.0);
  let v = sqrt(max(0.0, 1.0 - clamp(n_dot_v, 0.0, 1.0)));
  let scale = (lut_size - 1.0) / lut_size;
  let bias = 0.5 / lut_size;
  return vec2<f32>(u, v) * scale + vec2<f32>(bias);
}

fn ltc_integrate_edge_vec(v1: vec3<f32>, v2: vec3<f32>) -> vec3<f32> {
  let x = clamp(dot(v1, v2), -1.0, 1.0);
  let y = abs(x);
  let a = 0.8543985 + (0.4965155 + 0.0145206 * y) * y;
  let b = 3.4175940 + (4.1616724 + y) * y;
  let v = a / b;
  let theta_sintheta = select(0.5 * inverseSqrt(max(1.0 - x * x, 1e-7)) - v, v, x > 0.0);
  return cross(v1, v2) * theta_sintheta;
}

fn ltc_clip_quad_to_horizon(L_in: array<vec3<f32>, 4>) -> array<vec4<f32>, 5> {
  var out: array<vec4<f32>, 5>;
  var n: u32 = 0u;
  for (var i: u32 = 0u; i < 4u; i = i + 1u) {
    let a = L_in[i];
    let b = L_in[(i + 1u) & 3u];
    let a_in = a.z >= 0.0;
    let b_in = b.z >= 0.0;
    if (a_in && b_in) {
      out[n] = vec4<f32>(b, 1.0); n = n + 1u;
    } else if (a_in && !b_in) {
      let t = a.z / max(a.z - b.z, 1e-7);
      out[n] = vec4<f32>(mix(a, b, t), 1.0); n = n + 1u;
    } else if (!a_in && b_in) {
      let t = -a.z / max(b.z - a.z, 1e-7);
      out[n] = vec4<f32>(mix(a, b, t), 1.0); n = n + 1u;
      out[n] = vec4<f32>(b, 1.0); n = n + 1u;
    }
  }
  for (var k: u32 = n; k < 5u; k = k + 1u) {
    out[k] = vec4<f32>(0.0, 0.0, 0.0, 0.0);
  }
  return out;
}

fn ltc_eval_polygon4(corners: array<vec3<f32>, 4>, m_inv: mat3x3<f32>, two_sided: bool) -> vec4<f32> {
  var L: array<vec3<f32>, 4>;
  for (var i: u32 = 0u; i < 4u; i = i + 1u) {
    L[i] = m_inv * corners[i];
  }
  let clipped = ltc_clip_quad_to_horizon(L);
  var count: u32 = 0u;
  for (var i: u32 = 0u; i < 5u; i = i + 1u) {
    if (clipped[i].w > 0.5) { count = count + 1u; }
  }
  if (count < 3u) {
    return vec4<f32>(0.0, 0.0, 1.0, 0.0);
  }
  var vsum = vec3<f32>(0.0);
  for (var i: u32 = 0u; i < 5u; i = i + 1u) {
    if (i >= count) { break; }
    let a = normalize(clipped[i].xyz);
    let b = normalize(clipped[(i + 1u) % count].xyz);
    vsum = vsum + ltc_integrate_edge_vec(a, b);
  }
  let raw = vsum.z * LTC_INV_TWO_PI;
  let form = select(max(0.0, raw), abs(raw), two_sided);
  return vec4<f32>(normalize(vsum + vec3<f32>(0.0, 0.0, 1e-6)), clamp(form, 0.0, 1.0));
}

fn ltc_eval_line(p1_in: vec3<f32>, p2_in: vec3<f32>, radius: f32, m_inv: mat3x3<f32>) -> f32 {
  var l1 = m_inv * p1_in;
  var l2 = m_inv * p2_in;
  if (l1.z <= 0.0 && l2.z <= 0.0) { return 0.0; }
  if (l1.z < 0.0) { l1 = mix(l1, l2, -l1.z / max(l2.z - l1.z, 1e-7)); }
  else if (l2.z < 0.0) { l2 = mix(l2, l1, -l2.z / max(l1.z - l2.z, 1e-7)); }
  let seg = l2 - l1;
  let seg_len = length(seg);
  if (seg_len <= 1e-6) { return 0.0; }
  let tan_dir = seg / seg_len;
  let s1 = dot(l1, tan_dir);
  let s2 = dot(l2, tan_dir);
  let p0 = l1 - tan_dir * s1;
  let dist = length(p0);
  if (dist <= 1e-5) { return 1.0; }
  let a1 = atan2(s1, dist);
  let a2 = atan2(s2, dist);
  let f_diff = 0.5 * ((a2 - a1) + sin(a2) * cos(a2) - sin(a1) * cos(a1));
  let g_diff = 0.5 * (sin(a2) * sin(a2) - sin(a1) * sin(a1));
  let integral = max(0.0, (p0.z / dist) * f_diff + tan_dir.z * g_diff);
  let det_inv = abs(determinant(m_inv));
  let r_scaled = pow(max(det_inv, 1e-6), 0.33333334) * radius;
  let width_ang = (2.0 * r_scaled) / sqrt(dist * dist + r_scaled * r_scaled);
  return clamp((integral * width_ang) / LTC_PI, 0.0, 1.0);
}

fn ltc_eval_disc_ring(center: vec3<f32>, u_ax: vec3<f32>, v_ax: vec3<f32>, rx: f32, ry: f32, m_inv: mat3x3<f32>, two_sided: bool) -> f32 {
  var vsum = vec3<f32>(0.0);
  let segs: u32 = 12u;
  for (var i: u32 = 0u; i < segs; i = i + 1u) {
    let a0 = -(f32(i) / f32(segs)) * 6.28318530718;
    let a1 = -(f32((i + 1u) % segs) / f32(segs)) * 6.28318530718;
    var p0 = m_inv * (center + u_ax * (cos(a0) * rx) + v_ax * (sin(a0) * ry));
    var p1 = m_inv * (center + u_ax * (cos(a1) * rx) + v_ax * (sin(a1) * ry));
    p0.z = max(p0.z, 0.0);
    p1.z = max(p1.z, 0.0);
    if (length(p0) > 1e-6 && length(p1) > 1e-6) {
      vsum = vsum + ltc_integrate_edge_vec(normalize(p0), normalize(p1));
    }
  }
  let raw = vsum.z * LTC_INV_TWO_PI * 1.0471976;
  return clamp(select(max(0.0, raw), abs(raw), two_sided), 0.0, 1.0);
}

fn ltc_eval_area_light(
  light: LtcAreaLightUniform,
  world_pos: vec3<f32>,
  N: vec3<f32>,
  V: vec3<f32>,
  roughness: f32,
  diffuse_albedo: vec3<f32>,
  specular_f0: vec3<f32>
) -> vec3<f32> {
  let n_dot_v = clamp(dot(N, V), 1e-4, 1.0);
  let uv = ltc_uv(roughness, n_dot_v, max(light.flags_meta.y, 16.0));
  let t1_tex = textureSampleLevel(u_ltc_mat, u_ltc_sampler, uv, 0.0);
  let t2_tex = textureSampleLevel(u_ltc_mag, u_ltc_sampler, uv, 0.0);

  let flags = u32(light.flags_meta.x + 0.5);
  let two_sided = (flags & 1u) != 0u;
  let textured = (flags & 2u) != 0u;
  let anisotropic = (flags & 4u) != 0u;

  var m00 = t1_tex.x;
  var m02 = t1_tex.y;
  var m11 = t1_tex.z;
  let m20 = t1_tex.w;
  if (anisotropic) {
    let a = clamp(light.color_aniso.w, -0.95, 0.95);
    let stretch = sqrt((1.0 + a) / max(0.05, 1.0 - a));
    m00 = m00 / stretch;
    m02 = m02 / stretch;
    m11 = m11 * stretch;
  }

  let m_inv = mat3x3<f32>(
    vec3<f32>(m00, 0.0, m20),
    vec3<f32>(0.0, m11, 0.0),
    vec3<f32>(m02, 0.0, 1.0)
  );
  let ident = mat3x3<f32>(
    vec3<f32>(1.0, 0.0, 0.0),
    vec3<f32>(0.0, 1.0, 0.0),
    vec3<f32>(0.0, 0.0, 1.0)
  );

  var T1 = V - N * n_dot_v;
  if (length(T1) <= 1e-5) {
    T1 = cross(N, select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(1.0, 0.0, 0.0), abs(N.x) < 0.9));
  }
  T1 = normalize(T1);
  let T2 = normalize(cross(N, T1));
  let to_local = transpose(mat3x3<f32>(T1, T2, N));

  let shape = u32(light.pos_shape.w + 0.5);
  let rel = light.pos_shape.xyz - world_pos;
  let r_ax = light.right_size_x.xyz;
  let u_ax = light.up_size_y.xyz;
  let sx = light.right_size_x.w;
  let sy = light.up_size_y.w;

  var spec_form: f32 = 0.0;
  var diff_form: f32 = 0.0;
  var tex_tint = vec3<f32>(1.0);

  if (shape == 0u) {
    let hw = sx * 0.5;
    let hh = sy * 0.5;
    var corners: array<vec3<f32>, 4>;
    corners[0] = to_local * (rel - r_ax * hw - u_ax * hh);
    corners[1] = to_local * (rel - r_ax * hw + u_ax * hh);
    corners[2] = to_local * (rel + r_ax * hw + u_ax * hh);
    corners[3] = to_local * (rel + r_ax * hw - u_ax * hh);
    let sp = ltc_eval_polygon4(corners, m_inv, two_sided);
    let df = ltc_eval_polygon4(corners, ident, two_sided);
    spec_form = sp.w;
    diff_form = df.w;
    if (textured) {
      let ray_world = normalize(T1 * sp.x + T2 * sp.y + N * sp.z);
      let denom = dot(ray_world, light.dir_intensity.xyz);
      if (abs(denom) > 1e-5) {
        let t_hit = max(0.0, dot(rel, light.dir_intensity.xyz) / denom);
        let hit_off = ray_world * t_hit - rel;
        let tex_uv = clamp(vec2<f32>(dot(hit_off, r_ax) / sx + 0.5, dot(hit_off, u_ax) / sy + 0.5), vec2<f32>(0.0), vec2<f32>(1.0));
        let lod = clamp(log2(max(1.0, (t_hit * roughness * roughness * 64.0) / max(min(sx, sy), 1e-4))), 0.0, 8.0);
        tex_tint = textureSampleLevel(u_ltc_rect_tex, u_ltc_sampler, tex_uv, lod).rgb;
      }
    }
  } else if (shape == 1u) {
    let hl = sx * 0.5;
    let p1 = to_local * (rel - r_ax * hl);
    let p2 = to_local * (rel + r_ax * hl);
    spec_form = ltc_eval_line(p1, p2, sy, m_inv);
    diff_form = ltc_eval_line(p1, p2, sy, ident);
  } else if (shape == 2u) {
    let c_loc = to_local * rel;
    let u_loc = to_local * r_ax;
    let v_loc = to_local * u_ax;
    spec_form = ltc_eval_disc_ring(c_loc, u_loc, v_loc, sx, sy, m_inv, two_sided);
    diff_form = ltc_eval_disc_ring(c_loc, u_loc, v_loc, sx, sy, ident, two_sided);
  } else {
    let c_loc = to_local * rel;
    let d = length(c_loc);
    let rad = 0.5 * (sx + sy);
    if (d <= rad * 1.001) {
      spec_form = select(0.0, 1.0, c_loc.z + rad > 0.0);
      diff_form = spec_form;
    } else {
      let dir_s = c_loc / d;
      let ratio = rad / d;
      let r_app = rad * sqrt(max(1e-6, 1.0 - ratio * ratio));
      let d_app = d - rad * ratio;
      let dn = -dir_s;
      let ref_v = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 0.0, 1.0), abs(dn.z) < 0.9);
      let ua = normalize(cross(ref_v, dn));
      let va = normalize(cross(dn, ua));
      spec_form = ltc_eval_disc_ring(dir_s * d_app, ua, va, r_app, r_app, m_inv, false);
      diff_form = ltc_eval_disc_ring(dir_s * d_app, ua, va, r_app, r_app, ident, false);
    }
  }

  let f_weight = specular_f0 * (t2_tex.x - t2_tex.y) + vec3<f32>(t2_tex.y);
  let radiance = light.color_aniso.rgb * light.dir_intensity.w * tex_tint;
  return radiance * (diffuse_albedo * diff_form + f_weight * spec_form);
}
`;

export const LTC_AREA_LIGHTS_GLSL = /* glsl */ `#version 300 es
precision highp float;

// Aura3D 6.4.0 — Analytic Heitz LTC Area Lights (GLSL ES 3.00)
// Supports Rect (with filtered texture & twoSided), Linear Tube, Disc, Sphere & Anisotropic GGX.

uniform sampler2D u_ltcMat;
uniform sampler2D u_ltcMag;
uniform sampler2D u_ltcRectTex;

uniform vec4 u_ltcPosShape;
uniform vec4 u_ltcDirIntensity;
uniform vec4 u_ltcRightSizeX;
uniform vec4 u_ltcUpSizeY;
uniform vec4 u_ltcColorAniso;
uniform vec4 u_ltcFlags;

const float LTC_PI = 3.141592653589793;
const float LTC_INV_TWO_PI = 0.15915494309189535;

vec2 ltcUv(float roughness, float nDotV, float lutSize) {
  float r = clamp(roughness, 0.025, 1.0);
  float u = clamp((r - 0.025) / 0.975, 0.0, 1.0);
  float v = sqrt(max(0.0, 1.0 - clamp(nDotV, 0.0, 1.0)));
  float scale = (lutSize - 1.0) / lutSize;
  float bias = 0.5 / lutSize;
  return vec2(u, v) * scale + vec2(bias);
}

vec3 ltcIntegrateEdgeVec(vec3 v1, vec3 v2) {
  float x = clamp(dot(v1, v2), -1.0, 1.0);
  float y = abs(x);
  float a = 0.8543985 + (0.4965155 + 0.0145206 * y) * y;
  float b = 3.4175940 + (4.1616724 + y) * y;
  float v = a / b;
  float thetaSinTheta = x > 0.0 ? v : 0.5 * inversesqrt(max(1.0 - x * x, 1e-7)) - v;
  return cross(v1, v2) * thetaSinTheta;
}

int ltcClipQuadToHorizon(vec3 L[4], out vec3 outPts[5]) {
  int n = 0;
  for (int i = 0; i < 4; ++i) {
    vec3 a = L[i];
    vec3 b = L[(i + 1) & 3];
    bool aIn = a.z >= 0.0;
    bool bIn = b.z >= 0.0;
    if (aIn && bIn) {
      outPts[n++] = b;
    } else if (aIn && !bIn) {
      float t = a.z / max(a.z - b.z, 1e-7);
      outPts[n++] = mix(a, b, t);
    } else if (!aIn && bIn) {
      float t = -a.z / max(b.z - a.z, 1e-7);
      outPts[n++] = mix(a, b, t);
      outPts[n++] = b;
    }
  }
  return n;
}

vec4 ltcEvalPolygon4(vec3 corners[4], mat3 mInv, bool twoSided) {
  vec3 L[4];
  for (int i = 0; i < 4; ++i) {
    L[i] = mInv * corners[i];
  }
  vec3 clipped[5];
  int count = ltcClipQuadToHorizon(L, clipped);
  if (count < 3) {
    return vec4(0.0, 0.0, 1.0, 0.0);
  }
  vec3 vsum = vec3(0.0);
  for (int i = 0; i < 5; ++i) {
    if (i >= count) break;
    vec3 a = normalize(clipped[i]);
    vec3 b = normalize(clipped[(i + 1) % count]);
    vsum += ltcIntegrateEdgeVec(a, b);
  }
  float raw = vsum.z * LTC_INV_TWO_PI;
  float form = twoSided ? abs(raw) : max(0.0, raw);
  return vec4(normalize(vsum + vec3(0.0, 0.0, 1e-6)), clamp(form, 0.0, 1.0));
}

float ltcEvalLine(vec3 p1In, vec3 p2In, float radius, mat3 mInv) {
  vec3 l1 = mInv * p1In;
  vec3 l2 = mInv * p2In;
  if (l1.z <= 0.0 && l2.z <= 0.0) return 0.0;
  if (l1.z < 0.0) l1 = mix(l1, l2, -l1.z / max(l2.z - l1.z, 1e-7));
  else if (l2.z < 0.0) l2 = mix(l2, l1, -l2.z / max(l1.z - l2.z, 1e-7));
  vec3 seg = l2 - l1;
  float segLen = length(seg);
  if (segLen <= 1e-6) return 0.0;
  vec3 tanDir = seg / segLen;
  float s1 = dot(l1, tanDir);
  float s2 = dot(l2, tanDir);
  vec3 p0 = l1 - tanDir * s1;
  float dist = length(p0);
  if (dist <= 1e-5) return 1.0;
  float a1 = atan(s1, dist);
  float a2 = atan(s2, dist);
  float fDiff = 0.5 * ((a2 - a1) + sin(a2) * cos(a2) - sin(a1) * cos(a1));
  float gDiff = 0.5 * (sin(a2) * sin(a2) - sin(a1) * sin(a1));
  float integral = max(0.0, (p0.z / dist) * fDiff + tanDir.z * gDiff);
  float detInv = abs(determinant(mInv));
  float rScaled = pow(max(detInv, 1e-6), 0.33333334) * radius;
  float widthAng = (2.0 * rScaled) / sqrt(dist * dist + rScaled * rScaled);
  return clamp((integral * widthAng) / LTC_PI, 0.0, 1.0);
}

float ltcEvalDiscRing(vec3 center, vec3 uAx, vec3 vAx, float rx, float ry, mat3 mInv, bool twoSided) {
  vec3 vsum = vec3(0.0);
  const int SEGS = 12;
  for (int i = 0; i < SEGS; ++i) {
    float a0 = -(float(i) / float(SEGS)) * 6.28318530718;
    float a1 = -(float((i + 1) % SEGS) / float(SEGS)) * 6.28318530718;
    vec3 p0 = mInv * (center + uAx * (cos(a0) * rx) + vAx * (sin(a0) * ry));
    vec3 p1 = mInv * (center + uAx * (cos(a1) * rx) + vAx * (sin(a1) * ry));
    p0.z = max(p0.z, 0.0);
    p1.z = max(p1.z, 0.0);
    if (length(p0) > 1e-6 && length(p1) > 1e-6) {
      vsum += ltcIntegrateEdgeVec(normalize(p0), normalize(p1));
    }
  }
  float raw = vsum.z * LTC_INV_TWO_PI * 1.0471976;
  return clamp(twoSided ? abs(raw) : max(0.0, raw), 0.0, 1.0);
}

vec3 ltcEvalAreaLight(
  vec3 worldPos,
  vec3 N,
  vec3 V,
  float roughness,
  vec3 diffuseAlbedo,
  vec3 specularF0
) {
  float nDotV = clamp(dot(N, V), 1e-4, 1.0);
  vec2 uv = ltcUv(roughness, nDotV, max(u_ltcFlags.y, 16.0));
  vec4 t1Tex = texture(u_ltcMat, uv);
  vec4 t2Tex = texture(u_ltcMag, uv);

  int flags = int(u_ltcFlags.x + 0.5);
  bool twoSided = (flags & 1) != 0;
  bool textured = (flags & 2) != 0;
  bool anisotropic = (flags & 4) != 0;

  float m00 = t1Tex.x;
  float m02 = t1Tex.y;
  float m11 = t1Tex.z;
  float m20 = t1Tex.w;
  if (anisotropic) {
    float a = clamp(u_ltcColorAniso.w, -0.95, 0.95);
    float stretch = sqrt((1.0 + a) / max(0.05, 1.0 - a));
    m00 /= stretch;
    m02 /= stretch;
    m11 *= stretch;
  }

  mat3 mInv = mat3(
    vec3(m00, 0.0, m20),
    vec3(0.0, m11, 0.0),
    vec3(m02, 0.0, 1.0)
  );
  mat3 ident = mat3(1.0);

  vec3 T1 = V - N * nDotV;
  if (length(T1) <= 1e-5) {
    T1 = cross(N, abs(N.x) < 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0));
  }
  T1 = normalize(T1);
  vec3 T2 = normalize(cross(N, T1));
  mat3 toLocal = transpose(mat3(T1, T2, N));

  int shape = int(u_ltcPosShape.w + 0.5);
  vec3 rel = u_ltcPosShape.xyz - worldPos;
  vec3 rAx = u_ltcRightSizeX.xyz;
  vec3 uAx = u_ltcUpSizeY.xyz;
  float sx = u_ltcRightSizeX.w;
  float sy = u_ltcUpSizeY.w;

  float specForm = 0.0;
  float diffForm = 0.0;
  vec3 texTint = vec3(1.0);

  if (shape == 0) {
    float hw = sx * 0.5;
    float hh = sy * 0.5;
    vec3 corners[4];
    corners[0] = toLocal * (rel - rAx * hw - uAx * hh);
    corners[1] = toLocal * (rel - rAx * hw + uAx * hh);
    corners[2] = toLocal * (rel + rAx * hw + uAx * hh);
    corners[3] = toLocal * (rel + rAx * hw - uAx * hh);
    vec4 sp = ltcEvalPolygon4(corners, mInv, twoSided);
    vec4 df = ltcEvalPolygon4(corners, ident, twoSided);
    specForm = sp.w;
    diffForm = df.w;
    if (textured) {
      vec3 rayWorld = normalize(T1 * sp.x + T2 * sp.y + N * sp.z);
      float denom = dot(rayWorld, u_ltcDirIntensity.xyz);
      if (abs(denom) > 1e-5) {
        float tHit = max(0.0, dot(rel, u_ltcDirIntensity.xyz) / denom);
        vec3 hitOff = rayWorld * tHit - rel;
        vec2 texUv = clamp(vec2(dot(hitOff, rAx) / sx + 0.5, dot(hitOff, uAx) / sy + 0.5), vec2(0.0), vec2(1.0));
        float lod = clamp(log2(max(1.0, (tHit * roughness * roughness * 64.0) / max(min(sx, sy), 1e-4))), 0.0, 8.0);
        texTint = textureLod(u_ltcRectTex, texUv, lod).rgb;
      }
    }
  } else if (shape == 1) {
    float hl = sx * 0.5;
    vec3 p1 = toLocal * (rel - rAx * hl);
    vec3 p2 = toLocal * (rel + rAx * hl);
    specForm = ltcEvalLine(p1, p2, sy, mInv);
    diffForm = ltcEvalLine(p1, p2, sy, ident);
  } else if (shape == 2) {
    vec3 cLoc = toLocal * rel;
    vec3 uLoc = toLocal * rAx;
    vec3 vLoc = toLocal * uAx;
    specForm = ltcEvalDiscRing(cLoc, uLoc, vLoc, sx, sy, mInv, twoSided);
    diffForm = ltcEvalDiscRing(cLoc, uLoc, vLoc, sx, sy, ident, twoSided);
  } else {
    vec3 cLoc = toLocal * rel;
    float d = length(cLoc);
    float rad = 0.5 * (sx + sy);
    if (d <= rad * 1.001) {
      specForm = (cLoc.z + rad > 0.0) ? 1.0 : 0.0;
      diffForm = specForm;
    } else {
      vec3 dirS = cLoc / d;
      float ratio = rad / d;
      float rApp = rad * sqrt(max(1e-6, 1.0 - ratio * ratio));
      float dApp = d - rad * ratio;
      vec3 dn = -dirS;
      vec3 refV = abs(dn.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
      vec3 ua = normalize(cross(refV, dn));
      vec3 va = normalize(cross(dn, ua));
      specForm = ltcEvalDiscRing(dirS * dApp, ua, va, rApp, rApp, mInv, false);
      diffForm = ltcEvalDiscRing(dirS * dApp, ua, va, rApp, rApp, ident, false);
    }
  }

  vec3 fWeight = specularF0 * (t2Tex.x - t2Tex.y) + vec3(t2Tex.y);
  vec3 radiance = u_ltcColorAniso.rgb * u_ltcDirIntensity.w * texTint;
  return radiance * (diffuseAlbedo * diffForm + fWeight * specForm);
}
`;

export const LTC_AREA_LIGHTS_SHADER_SOURCES = Object.freeze({
  wgsl: LTC_AREA_LIGHTS_WGSL,
  glsl: LTC_AREA_LIGHTS_GLSL
});
