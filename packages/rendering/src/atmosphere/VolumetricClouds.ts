/**
 * Procedural 3D raymarched volumetric clouds, Beer Shadow Maps, and crepuscular
 * light shafts in dual GLSL 300 es + WGSL.
 *
 * Adapted from verified MIT-licensed volumetric cloud architectures:
 * - `patch.gg/patch/clouds` (procedural Perlin-Worley + Beer-Powder lighting)
 * - `nagoya0/webgpu-skyscape` (WGSL volumetric cloud raymarching & atmosphere coupling)
 * - `takram-design-engineering/three-geospatial` (planetary shell intersection & aerial perspective)
 * - `CK42BB/procedural-clouds-threejs` (procedural zero-texture 3D cloud synthesis & presets)
 *
 * Pure, tree-shakeable module with zero external texture downloads and zero top-level
 * side effects (0 B startup impact when unused).
 */

import type { NativeShaderStages, PortableShaderBinding } from "../RenderDevice";
import { SKY_STANDARD_CLIP_Z, skyClipZLiteral } from "./sky.glsl";
import { skyVertexWgsl } from "./sky.wgsl";

export type Vec3 = readonly [number, number, number];
export type VolumetricCloudStyle = "cumulus" | "stratus" | "anvil" | "stylised";

export interface VolumetricCloudPresetData {
  readonly style: VolumetricCloudStyle;
  readonly coverage: number;
  readonly altitude: number;
  readonly thickness: number;
  readonly density: number;
  readonly detailErosion: number;
  readonly anvilBias: number;
  readonly shapeScale: number;
  readonly detailScale: number;
  readonly silverLiningIntensity: number;
  readonly silverLiningSpread: number;
  readonly eccentricityForward: number;
  readonly eccentricityBack: number;
  readonly forwardLobeWeight: number;
  readonly powderStrength: number;
  readonly multiScatterOctaves: number;
  readonly shadowStrength: number;
  readonly ambientLift: number;
  readonly defaultWind: Vec3;
}

export interface VolumetricCloudsConfig {
  readonly style?: VolumetricCloudStyle;
  /** Cloud coverage in [0, 1] (0 = clear sky, 1 = overcast). */
  readonly coverage?: number;
  /** Cloud base altitude in meters above Y = 0. */
  readonly altitude?: number;
  /** Cloud layer thickness in meters. */
  readonly thickness?: number;
  /** Extinction density multiplier (m^-1 scaled). */
  readonly density?: number;
  /** High-frequency Worley erosion weight in [0, 1]. */
  readonly detailErosion?: number;
  /** Anvil top flare factor in [0, 1]. */
  readonly anvilBias?: number;
  readonly shapeScale?: number;
  readonly detailScale?: number;
  /** Wind velocity in m/s [x, y, z]. */
  readonly wind?: Vec3;
  readonly silverLiningIntensity?: number;
  readonly silverLiningSpread?: number;
  readonly eccentricityForward?: number;
  readonly eccentricityBack?: number;
  readonly forwardLobeWeight?: number;
  readonly powderStrength?: number;
  readonly shadowStrength?: number;
  readonly cloudShadows?: boolean;
  readonly lightShafts?: boolean;
  readonly aerialHaze?: boolean;
  readonly lightShaftIntensity?: number;
  readonly planetRadiusMeters?: number;
  readonly sunDirection?: Vec3;
  readonly sunColor?: Vec3;
  readonly skyZenithColor?: Vec3;
  readonly skyHorizonColor?: Vec3;
  readonly cloudTint?: Vec3;
}

export interface VolumetricCloudsFrame {
  readonly style: VolumetricCloudStyle;
  readonly styleIndex: number;
  readonly coverage: number;
  readonly altitude: number;
  readonly thickness: number;
  readonly density: number;
  readonly detailErosion: number;
  readonly anvilBias: number;
  readonly shapeScale: number;
  readonly detailScale: number;
  readonly wind: Vec3;
  readonly silverLiningIntensity: number;
  readonly silverLiningSpread: number;
  readonly eccentricityForward: number;
  readonly eccentricityBack: number;
  readonly forwardLobeWeight: number;
  readonly powderStrength: number;
  readonly shadowStrength: number;
  readonly cloudShadows: boolean;
  readonly lightShafts: boolean;
  readonly aerialHaze: boolean;
  readonly lightShaftIntensity: number;
  readonly planetRadiusMeters: number;
  readonly sunDirection: Vec3;
  readonly sunColor: Vec3;
  readonly skyZenithColor: Vec3;
  readonly skyHorizonColor: Vec3;
  readonly cloudTint: Vec3;
}

export interface VolumetricCloudsShaderOptions {
  readonly clipZ?: number;
  readonly marchSteps?: number;
  readonly lightSteps?: number;
  readonly lightShafts?: boolean;
  readonly aerialHaze?: boolean;
}

const PI = Math.PI;
const FOUR_PI = 4 * PI;
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const finiteOr = (x: number | undefined, fallback: number): number =>
  typeof x === "number" && Number.isFinite(x) ? x : fallback;

function smoothstep(e0: number, e1: number, x: number): number {
  if (e0 === e1) return x < e0 ? 0 : 1;
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function remap(v: number, inMin: number, inMax: number, outMin: number, outMax: number): number {
  if (Math.abs(inMax - inMin) < 1e-8) return outMin;
  return outMin + ((v - inMin) / (inMax - inMin)) * (outMax - outMin);
}

function normalize3(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (!Number.isFinite(len) || len <= 1e-12) return [0, 1, 0];
  return [v[0] / len, v[1] / len, v[2] / len];
}

function modPos(x: number, period: number): number {
  const m = x % period;
  return m < 0 ? m + period : m;
}

/** Style index encoding shared with GLSL/WGSL height shaping profiles. */
export const CLOUD_STYLE_INDEX: Readonly<Record<VolumetricCloudStyle, number>> = {
  cumulus: 0,
  stratus: 1,
  anvil: 2,
  stylised: 3
};

/** 4 physically tuned volumetric cloud presets (zero external textures required). */
export const VOLUMETRIC_CLOUD_PRESETS: Readonly<Record<VolumetricCloudStyle, VolumetricCloudPresetData>> = {
  cumulus: {
    style: "cumulus",
    coverage: 0.48,
    altitude: 1500,
    thickness: 1400,
    density: 0.048,
    detailErosion: 0.36,
    anvilBias: 0.0,
    shapeScale: 0.00024,
    detailScale: 0.0018,
    silverLiningIntensity: 0.85,
    silverLiningSpread: 0.72,
    eccentricityForward: 0.76,
    eccentricityBack: -0.28,
    forwardLobeWeight: 0.68,
    powderStrength: 0.85,
    multiScatterOctaves: 3,
    shadowStrength: 0.72,
    ambientLift: 0.28,
    defaultWind: [14, 0, 5]
  },
  stratus: {
    style: "stratus",
    coverage: 0.72,
    altitude: 900,
    thickness: 650,
    density: 0.032,
    detailErosion: 0.22,
    anvilBias: 0.15,
    shapeScale: 0.00018,
    detailScale: 0.0014,
    silverLiningIntensity: 0.45,
    silverLiningSpread: 0.55,
    eccentricityForward: 0.62,
    eccentricityBack: -0.2,
    forwardLobeWeight: 0.58,
    powderStrength: 0.45,
    multiScatterOctaves: 3,
    shadowStrength: 0.58,
    ambientLift: 0.35,
    defaultWind: [9, 0, 3]
  },
  anvil: {
    style: "anvil",
    coverage: 0.58,
    altitude: 1200,
    thickness: 3600,
    density: 0.068,
    detailErosion: 0.42,
    anvilBias: 0.85,
    shapeScale: 0.0002,
    detailScale: 0.0019,
    silverLiningIntensity: 1.15,
    silverLiningSpread: 0.8,
    eccentricityForward: 0.82,
    eccentricityBack: -0.35,
    forwardLobeWeight: 0.74,
    powderStrength: 1.0,
    multiScatterOctaves: 4,
    shadowStrength: 0.88,
    ambientLift: 0.22,
    defaultWind: [18, 0, -6]
  },
  stylised: {
    style: "stylised",
    coverage: 0.52,
    altitude: 1300,
    thickness: 1600,
    density: 0.056,
    detailErosion: 0.26,
    anvilBias: 0.1,
    shapeScale: 0.00028,
    detailScale: 0.0015,
    silverLiningIntensity: 1.05,
    silverLiningSpread: 0.78,
    eccentricityForward: 0.72,
    eccentricityBack: -0.22,
    forwardLobeWeight: 0.7,
    powderStrength: 0.9,
    multiScatterOctaves: 3,
    shadowStrength: 0.65,
    ambientLift: 0.34,
    defaultWind: [11, 0, 4]
  }
};

/** Resolve VolumetricCloudsConfig into a normalized VolumetricCloudsFrame. */
export function volumetricCloudsFrame(config: VolumetricCloudsConfig = {}): VolumetricCloudsFrame {
  const style: VolumetricCloudStyle = config.style && config.style in VOLUMETRIC_CLOUD_PRESETS ? config.style : "cumulus";
  const preset = VOLUMETRIC_CLOUD_PRESETS[style];
  const windIn = config.wind ?? preset.defaultWind;
  const wind: Vec3 = [
    finiteOr(windIn[0], preset.defaultWind[0]),
    finiteOr(windIn[1], preset.defaultWind[1]),
    finiteOr(windIn[2], preset.defaultWind[2])
  ];

  return {
    style,
    styleIndex: CLOUD_STYLE_INDEX[style],
    coverage: clamp(finiteOr(config.coverage, preset.coverage), 0, 1),
    altitude: clamp(finiteOr(config.altitude, preset.altitude), 50, 25000),
    thickness: clamp(finiteOr(config.thickness, preset.thickness), 50, 16000),
    density: clamp(finiteOr(config.density, preset.density), 0, 0.5),
    detailErosion: clamp(finiteOr(config.detailErosion, preset.detailErosion), 0, 1),
    anvilBias: clamp(finiteOr(config.anvilBias, preset.anvilBias), 0, 1),
    shapeScale: clamp(finiteOr(config.shapeScale, preset.shapeScale), 1e-6, 0.05),
    detailScale: clamp(finiteOr(config.detailScale, preset.detailScale), 1e-5, 0.1),
    wind,
    silverLiningIntensity: clamp(finiteOr(config.silverLiningIntensity, preset.silverLiningIntensity), 0, 3),
    silverLiningSpread: clamp(finiteOr(config.silverLiningSpread, preset.silverLiningSpread), 0.1, 2),
    eccentricityForward: clamp(finiteOr(config.eccentricityForward, preset.eccentricityForward), 0.05, 0.95),
    eccentricityBack: clamp(finiteOr(config.eccentricityBack, preset.eccentricityBack), -0.95, -0.02),
    forwardLobeWeight: clamp(finiteOr(config.forwardLobeWeight, preset.forwardLobeWeight), 0, 1),
    powderStrength: clamp(finiteOr(config.powderStrength, preset.powderStrength), 0, 1.5),
    shadowStrength: clamp(finiteOr(config.shadowStrength, preset.shadowStrength), 0, 1.5),
    cloudShadows: config.cloudShadows ?? true,
    lightShafts: config.lightShafts ?? true,
    aerialHaze: config.aerialHaze ?? true,
    lightShaftIntensity: clamp(finiteOr(config.lightShaftIntensity, 0.45), 0, 2),
    planetRadiusMeters: clamp(finiteOr(config.planetRadiusMeters, 6_360_000), 100_000, 100_000_000),
    sunDirection: normalize3(config.sunDirection ?? [0.35, 0.52, -0.78]),
    sunColor: config.sunColor ?? [1.0, 0.95, 0.86],
    skyZenithColor: config.skyZenithColor ?? [0.18, 0.36, 0.68],
    skyHorizonColor: config.skyHorizonColor ?? [0.68, 0.78, 0.9],
    cloudTint: config.cloudTint ?? [1.0, 1.0, 1.0]
  };
}

// ---------------------------------------------------------------------------
// Deterministic 3D tileable Perlin-Worley procedural cloud field (CPU twin)
// ---------------------------------------------------------------------------

function fract(x: number): number {
  return x - Math.floor(x);
}

function hash31(x: number, y: number, z: number): number {
  const px = fract(x * 0.1031);
  const py = fract(y * 0.103);
  const pz = fract(z * 0.0973);
  const d = px * (py + 33.33) + py * (pz + 33.33) + pz * (px + 33.33);
  return fract((px + d + py + d) * (pz + d));
}

function hash33(x: number, y: number, z: number): readonly [number, number, number] {
  let px = fract(x * 0.1031);
  let py = fract(y * 0.103);
  let pz = fract(z * 0.0973);
  const d = px * (py + 33.33) + py * (pz + 33.33) + pz * (px + 33.33);
  px += d;
  py += d;
  pz += d;
  return [fract((px + py) * pz), fract((px + pz) * py), fract((py + pz) * px)];
}

/** Tileable 3D value-Perlin noise with integer period `period`. */
export function tileableValueNoise3D(x: number, y: number, z: number, period: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const x0 = modPos(ix, period);
  const y0 = modPos(iy, period);
  const z0 = modPos(iz, period);
  const x1 = modPos(ix + 1, period);
  const y1 = modPos(iy + 1, period);
  const z1 = modPos(iz + 1, period);

  const c000 = hash31(x0, y0, z0);
  const c100 = hash31(x1, y0, z0);
  const c010 = hash31(x0, y1, z0);
  const c110 = hash31(x1, y1, z0);
  const c001 = hash31(x0, y0, z1);
  const c101 = hash31(x1, y0, z1);
  const c011 = hash31(x0, y1, z1);
  const c111 = hash31(x1, y1, z1);

  const x00 = mix(c000, c100, ux);
  const x10 = mix(c010, c110, ux);
  const x01 = mix(c001, c101, ux);
  const x11 = mix(c011, c111, ux);
  return mix(mix(x00, x10, uy), mix(x01, x11, uy), uz);
}

/** Tileable 3D Worley cellular billow noise (1 = cell center, 0 = cell boundary). */
export function tileableWorley3D(x: number, y: number, z: number, period: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  let minDist2 = 1.5;

  for (let dz = -1; dz <= 1; dz++) {
    const cz = modPos(iz + dz, period);
    for (let dy = -1; dy <= 1; dy++) {
      const cy = modPos(iy + dy, period);
      for (let dx = -1; dx <= 1; dx++) {
        const cx = modPos(ix + dx, period);
        const [ox, oy, oz] = hash33(cx, cy, cz);
        const rx = dx + ox - fx;
        const ry = dy + oy - fy;
        const rz = dz + oz - fz;
        const d2 = rx * rx + ry * ry + rz * rz;
        if (d2 < minDist2) minDist2 = d2;
      }
    }
  }
  return clamp(1 - Math.sqrt(minDist2), 0, 1);
}

/** Tileable 3D Perlin-Worley base cloud shape in [0, 1]. */
export function tileablePerlinWorley3D(x: number, y: number, z: number): number {
  const p0 = tileableValueNoise3D(x, y, z, 8);
  const p1 = tileableValueNoise3D(x * 2, y * 2, z * 2, 16);
  const p2 = tileableValueNoise3D(x * 4, y * 4, z * 4, 32);
  const perlin = p0 * 0.57 + p1 * 0.29 + p2 * 0.14;

  const w0 = tileableWorley3D(x, y, z, 8);
  const w1 = tileableWorley3D(x * 2, y * 2, z * 2, 16);
  const worley = w0 * 0.65 + w1 * 0.35;

  return clamp(remap(perlin, -(1 - worley) * 0.65, 1.0, 0.0, 1.0), 0, 1);
}

/** Vertical height shaping factor for each cloud style, h in [0, 1]. */
export function cloudHeightProfile(heightFraction: number, styleIndex: number, anvilBias: number): number {
  const h = clamp(heightFraction, 0, 1);
  if (styleIndex === 1) {
    // Stratus: low uniform deck
    return smoothstep(0.02, 0.14, h) * (1 - smoothstep(0.45, 0.88, h));
  }
  if (styleIndex === 2) {
    // Anvil cumulonimbus: dense lower tower + wide spreading upper anvil canopy
    const base = smoothstep(0.0, 0.12, h);
    const topCut = 1 - smoothstep(0.84, 1.0, h);
    const waist = mix(1.0, 0.72, smoothstep(0.25, 0.58, h) * (1 - smoothstep(0.58, 0.78, h)));
    const flare = mix(1.0, 1.28, smoothstep(0.64, 0.85, h) * anvilBias);
    return clamp(base * topCut * waist * flare, 0, 1);
  }
  if (styleIndex === 3) {
    // Stylised painterly cumulus: bold crisp bottom & bulbous upper crown
    return smoothstep(0.0, 0.1, h) * (1 - smoothstep(0.68, 0.98, h));
  }
  // Default cumulus
  return smoothstep(0.0, 0.16, h) * (1 - smoothstep(0.62, 1.0, h));
}

/** Dual-lobe Henyey-Greenstein phase function (crisp forward silver lining + soft back scatter). */
export function dualLobeHGPhase(
  cosTheta: number,
  gForward = 0.76,
  gBack = -0.28,
  forwardWeight = 0.68
): number {
  const c = clamp(cosTheta, -1, 1);
  const hg = (g: number): number => {
    const gc = clamp(g, -0.96, 0.96);
    const g2 = gc * gc;
    const d = Math.max(1e-4, 1 + g2 - 2 * gc * c);
    return (1 - g2) / (FOUR_PI * d * Math.sqrt(d));
  };
  return mix(hg(gBack), hg(gForward), clamp(forwardWeight, 0, 1));
}

/** Schneider Beer-Powder silver-lining attenuation term. */
export function beerPowderAttenuation(
  opticalDepth: number,
  cosTheta: number,
  powderStrength = 0.85,
  silverLiningIntensity = 0.85
): number {
  const tau = Math.max(0, opticalDepth);
  const beer = Math.exp(-tau);
  const powder = 1 - clamp(powderStrength, 0, 1) * Math.exp(-tau * 2.0);
  // Powder darkens deep interior toward the antisolar side while boosting luminous silver rims toward the sun.
  const sunAlign = clamp(cosTheta * 0.5 + 0.5, 0, 1);
  const powderMix = mix(powder, 1.0, sunAlign * 0.65);
  const silverBoost = Math.exp(-tau * 0.35) * Math.pow(clamp(cosTheta, 0, 1), 6.0) * silverLiningIntensity;
  return clamp(beer * powderMix * 1.65 + silverBoost * 0.25, 0, 4);
}

/** Jimenez 2014 Interleaved Gradient Noise (blue-noise jitter in [0, 1)). */
export function ignBlueNoise(pixelX: number, pixelY: number, frameIndex = 0): number {
  const jx = pixelX + 5.588238 * (frameIndex % 64);
  const jy = pixelY + 5.588238 * (frameIndex % 64);
  return fract(52.9829189 * fract(0.06711056 * jx + 0.00583715 * jy));
}

/**
 * Evaluate procedural 3D volumetric cloud density in [0, 1] at world position (x, y, z)
 * and time `timeSeconds`. CPU twin of the GLSL/WGSL raymarch density sampler.
 */
export function evaluateCloudDensity3D(
  x: number,
  y: number,
  z: number,
  timeSeconds: number,
  frame: VolumetricCloudsFrame
): number {
  if (frame.coverage <= 0 || frame.density <= 0) return 0;
  const hFrac = (y - frame.altitude) / Math.max(1, frame.thickness);
  if (hFrac <= 0 || hFrac >= 1) return 0;

  const t = finiteOr(timeSeconds, 0);
  const shear = hFrac * 180;
  const wx = x - frame.wind[0] * t - frame.wind[0] * 0.02 * shear;
  const wy = y - frame.wind[1] * t;
  const wz = z - frame.wind[2] * t - frame.wind[2] * 0.02 * shear;

  const baseNoise = tileablePerlinWorley3D(wx * frame.shapeScale, wy * frame.shapeScale * 1.35, wz * frame.shapeScale);
  const heightGrad = cloudHeightProfile(hFrac, frame.styleIndex, frame.anvilBias);
  let baseCloud = baseNoise * heightGrad;

  const coverageThreshold = 1 - frame.coverage;
  baseCloud = clamp(remap(baseCloud, coverageThreshold * 0.85, 1.0, 0.0, 1.0), 0, 1);
  if (baseCloud <= 1e-4) return 0;

  if (frame.detailErosion > 0) {
    const erode = tileableWorley3D(wx * frame.detailScale, wy * frame.detailScale, wz * frame.detailScale, 16);
    const heightMod = mix(erode, 1 - erode, clamp(hFrac * 1.35, 0, 1));
    const carved = remap(baseCloud, heightMod * frame.detailErosion * 0.45, 1.0, 0.0, 1.0);
    baseCloud = clamp(carved, 0, 1);
  }

  return baseCloud;
}

/**
 * Fast analytical CPU ground cloud-shadow factor (Beer Shadow Map twin) in [0, 1]:
 * `1.0` = full direct sunlight, lower values = cloud shadow cast onto world `(x, 0, z)`
 * along `sunDir`. Matches the exact procedural volumetric cloud field — zero shadow-map pass needed!
 */
export function sampleCloudShadowAt(
  x: number,
  z: number,
  time: number,
  sunDir: Vec3,
  config?: VolumetricCloudsConfig
): number {
  const frame = volumetricCloudsFrame(config);
  if (!frame.cloudShadows || frame.coverage <= 0 || frame.density <= 0 || frame.shadowStrength <= 0) {
    return 1.0;
  }
  const s = normalize3(sunDir);
  // Gracefully fade cloud shadows out as the sun drops to/below the horizon.
  const horizonFade = smoothstep(0.02, 0.16, s[1]);
  if (horizonFade <= 0) return 1.0;

  const invSin = 1 / Math.max(s[1], 0.18);
  const y1 = frame.altitude + frame.thickness * 0.3;
  const y2 = frame.altitude + frame.thickness * 0.65;

  const t1 = y1 * invSin;
  const t2 = y2 * invSin;

  const d1 = evaluateCloudDensity3D(x + s[0] * t1, y1, z + s[2] * t1, time, frame);
  const d2 = evaluateCloudDensity3D(x + s[0] * t2, y2, z + s[2] * t2, time, frame);
  const avgDensity = d1 * 0.62 + d2 * 0.38;

  // Beer-Lambert optical depth through cloud deck along slanted solar path.
  const opticalDepth = avgDensity * frame.thickness * frame.density * frame.shadowStrength * Math.min(invSin, 3.0) * 0.032;
  const transmittance = Math.exp(-Math.max(0, opticalDepth));
  return clamp(mix(1.0, transmittance, horizonFade), 0, 1);
}

// ---------------------------------------------------------------------------
// Drop-in Beer Cloud Shadow GLSL 300 es & WGSL shader snippets
// ---------------------------------------------------------------------------

/**
 * Reusable GLSL 300 es drop-in Beer Shadow Map snippet.
 * `cloudParams = vec4(altitudeMeters, thicknessMeters, coverage, density * shadowStrength)`
 */
export const CLOUD_SHADOW_GLSL = /* glsl */ `
float a3dCloudShadowHash3(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}

float a3dCloudShadowNoise3(vec3 p, float period) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec3 i0 = mod(mod(i, period) + period, period);
  vec3 i1 = mod(mod(i + 1.0, period) + period, period);
  float c000 = a3dCloudShadowHash3(vec3(i0.x, i0.y, i0.z));
  float c100 = a3dCloudShadowHash3(vec3(i1.x, i0.y, i0.z));
  float c010 = a3dCloudShadowHash3(vec3(i0.x, i1.y, i0.z));
  float c110 = a3dCloudShadowHash3(vec3(i1.x, i1.y, i0.z));
  float c001 = a3dCloudShadowHash3(vec3(i0.x, i0.y, i1.z));
  float c101 = a3dCloudShadowHash3(vec3(i1.x, i0.y, i1.z));
  float c011 = a3dCloudShadowHash3(vec3(i0.x, i1.y, i1.z));
  float c111 = a3dCloudShadowHash3(vec3(i1.x, i1.y, i1.z));
  return mix(
    mix(mix(c000, c100, f.x), mix(c010, c110, f.x), f.y),
    mix(mix(c001, c101, f.x), mix(c011, c111, f.x), f.y),
    f.z
  );
}

float a3dSampleCloudShadow(vec3 worldPos, vec3 sunDir, float time, vec4 cloudParams, vec3 wind) {
  float altitude = cloudParams.x;
  float thickness = max(cloudParams.y, 1.0);
  float coverage = clamp(cloudParams.z, 0.0, 1.0);
  float strength = max(cloudParams.w, 0.0);
  if (coverage <= 0.001 || strength <= 0.001) return 1.0;
  vec3 s = normalize(sunDir);
  float horizonFade = smoothstep(0.02, 0.16, s.y);
  if (horizonFade <= 0.001) return 1.0;
  float invSin = 1.0 / max(s.y, 0.18);
  float y1 = altitude + thickness * 0.30;
  float y2 = altitude + thickness * 0.65;
  vec3 p1 = worldPos + s * (max(y1 - worldPos.y, 0.0) * invSin) - wind * time;
  vec3 p2 = worldPos + s * (max(y2 - worldPos.y, 0.0) * invSin) - wind * time;
  float scale = 0.00024;
  float n1 = a3dCloudShadowNoise3(p1 * scale, 8.0) * 0.65 + a3dCloudShadowNoise3(p1 * scale * 2.0, 16.0) * 0.35;
  float n2 = a3dCloudShadowNoise3(p2 * scale, 8.0) * 0.65 + a3dCloudShadowNoise3(p2 * scale * 2.0, 16.0) * 0.35;
  float thresh = (1.0 - coverage) * 0.85;
  float d1 = clamp((n1 - thresh) / max(1.0 - thresh, 1e-4), 0.0, 1.0);
  float d2 = clamp((n2 - thresh) / max(1.0 - thresh, 1e-4), 0.0, 1.0);
  float tau = (d1 * 0.62 + d2 * 0.38) * thickness * strength * min(invSin, 3.0) * 0.032;
  return clamp(mix(1.0, exp(-tau), horizonFade), 0.0, 1.0);
}
`;

/**
 * Reusable WGSL drop-in Beer Shadow Map snippet (twin of CLOUD_SHADOW_GLSL).
 * `cloudParams = vec4<f32>(altitudeMeters, thicknessMeters, coverage, density * shadowStrength)`
 */
export const CLOUD_SHADOW_WGSL = /* wgsl */ `
fn a3dCloudShadowHash3(p0: vec3<f32>) -> f32 {
  var p = fract(p0 * vec3<f32>(0.1031, 0.1030, 0.0973));
  p += vec3<f32>(dot(p, p.yxz + vec3<f32>(33.33)));
  return fract((p.x + p.y) * p.z);
}

fn a3dCloudShadowMod3(v: vec3<f32>, period: f32) -> vec3<f32> {
  return v - period * floor(v / period);
}

fn a3dCloudShadowNoise3(p: vec3<f32>, period: f32) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (vec3<f32>(3.0) - 2.0 * f);
  let i0 = a3dCloudShadowMod3(i, period);
  let i1 = a3dCloudShadowMod3(i + vec3<f32>(1.0), period);
  let c000 = a3dCloudShadowHash3(vec3<f32>(i0.x, i0.y, i0.z));
  let c100 = a3dCloudShadowHash3(vec3<f32>(i1.x, i0.y, i0.z));
  let c010 = a3dCloudShadowHash3(vec3<f32>(i0.x, i1.y, i0.z));
  let c110 = a3dCloudShadowHash3(vec3<f32>(i1.x, i1.y, i0.z));
  let c001 = a3dCloudShadowHash3(vec3<f32>(i0.x, i0.y, i1.z));
  let c101 = a3dCloudShadowHash3(vec3<f32>(i1.x, i0.y, i1.z));
  let c011 = a3dCloudShadowHash3(vec3<f32>(i0.x, i1.y, i1.z));
  let c111 = a3dCloudShadowHash3(vec3<f32>(i1.x, i1.y, i1.z));
  return mix(
    mix(mix(c000, c100, f.x), mix(c010, c110, f.x), f.y),
    mix(mix(c001, c101, f.x), mix(c011, c111, f.x), f.y),
    f.z
  );
}

fn a3dSampleCloudShadow(worldPos: vec3<f32>, sunDir: vec3<f32>, time: f32, cloudParams: vec4<f32>, wind: vec3<f32>) -> f32 {
  let altitude = cloudParams.x;
  let thickness = max(cloudParams.y, 1.0);
  let coverage = clamp(cloudParams.z, 0.0, 1.0);
  let strength = max(cloudParams.w, 0.0);
  if (coverage <= 0.001 || strength <= 0.001) { return 1.0; }
  let s = normalize(sunDir);
  let horizonFade = smoothstep(0.02, 0.16, s.y);
  if (horizonFade <= 0.001) { return 1.0; }
  let invSin = 1.0 / max(s.y, 0.18);
  let y1 = altitude + thickness * 0.30;
  let y2 = altitude + thickness * 0.65;
  let p1 = worldPos + s * (max(y1 - worldPos.y, 0.0) * invSin) - wind * time;
  let p2 = worldPos + s * (max(y2 - worldPos.y, 0.0) * invSin) - wind * time;
  let scale = 0.00024;
  let n1 = a3dCloudShadowNoise3(p1 * scale, 8.0) * 0.65 + a3dCloudShadowNoise3(p1 * scale * 2.0, 16.0) * 0.35;
  let n2 = a3dCloudShadowNoise3(p2 * scale, 8.0) * 0.65 + a3dCloudShadowNoise3(p2 * scale * 2.0, 16.0) * 0.35;
  let thresh = (1.0 - coverage) * 0.85;
  let d1 = clamp((n1 - thresh) / max(1.0 - thresh, 1e-4), 0.0, 1.0);
  let d2 = clamp((n2 - thresh) / max(1.0 - thresh, 1e-4), 0.0, 1.0);
  let tau = (d1 * 0.62 + d2 * 0.38) * thickness * strength * min(invSin, 3.0) * 0.032;
  return clamp(mix(1.0, exp(-tau), horizonFade), 0.0, 1.0);
}
`;

// ---------------------------------------------------------------------------
// Full 3D Volumetric Cloud + Crepuscular Light Shaft Pass (GLSL 300 es + WGSL)
// ---------------------------------------------------------------------------

export const VOLUMETRIC_CLOUDS_SHADER_MARKER = "aura3d.volumetric.clouds";

export const VOLUMETRIC_CLOUDS_PORTABLE_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_invViewProj", kind: "mat4" },
  { name: "u_cameraPosition", kind: "vec3" },
  { name: "u_sunDirection", kind: "vec3" },
  { name: "u_sunColor", kind: "vec3" },
  { name: "u_skyZenith", kind: "vec3" },
  { name: "u_skyHorizon", kind: "vec3" },
  { name: "u_cloudTint", kind: "vec3" },
  { name: "u_wind", kind: "vec4" }, // xyz m/s, w timeSeconds
  { name: "u_cloudLayer", kind: "vec4" }, // x altitude, y thickness, z coverage, w density
  { name: "u_cloudShape", kind: "vec4" }, // x shapeScale, y detailScale, z detailErosion, w anvilBias
  { name: "u_cloudPhase", kind: "vec4" }, // x gForward, y gBack, z forwardWeight, w silverLiningIntensity
  { name: "u_cloudMisc", kind: "vec4" } // x styleIndex, y powderStrength, z lightShaftIntensity, w frameIndex
];

export interface VolumetricCloudsUniformBlock {
  readonly u_sunDirection: readonly [number, number, number];
  readonly u_sunColor: readonly [number, number, number];
  readonly u_skyZenith: readonly [number, number, number];
  readonly u_skyHorizon: readonly [number, number, number];
  readonly u_cloudTint: readonly [number, number, number];
  readonly u_wind: readonly [number, number, number, number];
  readonly u_cloudLayer: readonly [number, number, number, number];
  readonly u_cloudShape: readonly [number, number, number, number];
  readonly u_cloudPhase: readonly [number, number, number, number];
  readonly u_cloudMisc: readonly [number, number, number, number];
}

export function packVolumetricCloudsUniforms(
  frame: VolumetricCloudsFrame,
  timeSeconds = 0,
  frameIndex = 0
): VolumetricCloudsUniformBlock {
  return {
    u_sunDirection: [frame.sunDirection[0], frame.sunDirection[1], frame.sunDirection[2]],
    u_sunColor: [frame.sunColor[0], frame.sunColor[1], frame.sunColor[2]],
    u_skyZenith: [frame.skyZenithColor[0], frame.skyZenithColor[1], frame.skyZenithColor[2]],
    u_skyHorizon: [frame.skyHorizonColor[0], frame.skyHorizonColor[1], frame.skyHorizonColor[2]],
    u_cloudTint: [frame.cloudTint[0], frame.cloudTint[1], frame.cloudTint[2]],
    u_wind: [frame.wind[0], frame.wind[1], frame.wind[2], finiteOr(timeSeconds, 0)],
    u_cloudLayer: [frame.altitude, frame.thickness, frame.coverage, frame.density],
    u_cloudShape: [frame.shapeScale, frame.detailScale, frame.detailErosion, frame.anvilBias],
    u_cloudPhase: [frame.eccentricityForward, frame.eccentricityBack, frame.forwardLobeWeight, frame.silverLiningIntensity],
    u_cloudMisc: [frame.styleIndex, frame.powderStrength, frame.lightShafts ? frame.lightShaftIntensity : 0, frameIndex % 64]
  };
}

/** Fullscreen vertex shader for the volumetric cloud pass (GLSL 300 es). */
export function volumetricCloudsVertexGlsl(clipZ: number = SKY_STANDARD_CLIP_Z): string {
  return `#version 300 es
// ${VOLUMETRIC_CLOUDS_SHADER_MARKER} vertex
in vec2 a_pos;
out vec2 v_clip;
void main() {
  v_clip = a_pos;
  gl_Position = vec4(a_pos, ${skyClipZLiteral(clipZ)}, 1.0);
}
`;
}

/** Full 3D raymarched volumetric cloud + crepuscular shaft fragment shader (GLSL 300 es). */
export function volumetricCloudsFragmentGlsl(options: VolumetricCloudsShaderOptions = {}): string {
  const marchSteps = Math.max(16, Math.min(96, Math.round(options.marchSteps ?? 44)));
  const lightSteps = Math.max(3, Math.min(10, Math.round(options.lightSteps ?? 6)));
  const enableShafts = options.lightShafts !== false;
  const enableHaze = options.aerialHaze !== false;
  return `#version 300 es
// ${VOLUMETRIC_CLOUDS_SHADER_MARKER} fragment
precision highp float;

uniform mat4 u_invViewProj;
uniform vec3 u_cameraPosition;
uniform vec3 u_sunDirection;
uniform vec3 u_sunColor;
uniform vec3 u_skyZenith;
uniform vec3 u_skyHorizon;
uniform vec3 u_cloudTint;
uniform vec4 u_wind;
uniform vec4 u_cloudLayer;
uniform vec4 u_cloudShape;
uniform vec4 u_cloudPhase;
uniform vec4 u_cloudMisc;

in vec2 v_clip;
layout(location=0) out vec4 o_color;

const float A3D_CLD_PI = 3.141592653589793;
const float A3D_CLD_PLANET_R = 6360000.0;

${CLOUD_SHADOW_GLSL}

vec3 a3dCloudHash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}

float a3dCloudWorley3(vec3 p, float period) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  float minD2 = 1.5;
  for (int dz = -1; dz <= 1; dz++) {
    for (int dy = -1; dy <= 1; dy++) {
      for (int dx = -1; dx <= 1; dx++) {
        vec3 off = vec3(float(dx), float(dy), float(dz));
        vec3 cell = mod(mod(i + off, period) + period, period);
        vec3 jitter = a3dCloudHash33(cell);
        vec3 r = off + jitter - f;
        minD2 = min(minD2, dot(r, r));
      }
    }
  }
  return clamp(1.0 - sqrt(minD2), 0.0, 1.0);
}

float a3dCloudRemap(float v, float inLo, float inHi, float outLo, float outHi) {
  return outLo + ((v - inLo) / max(inHi - inLo, 1e-5)) * (outHi - outLo);
}

float a3dCloudHeightProfile(float h, float styleIdx, float anvilBias) {
  if (styleIdx > 0.5 && styleIdx < 1.5) {
    return smoothstep(0.02, 0.14, h) * (1.0 - smoothstep(0.45, 0.88, h));
  }
  if (styleIdx >= 1.5 && styleIdx < 2.5) {
    float base = smoothstep(0.0, 0.12, h);
    float topCut = 1.0 - smoothstep(0.84, 1.0, h);
    float waist = mix(1.0, 0.72, smoothstep(0.25, 0.58, h) * (1.0 - smoothstep(0.58, 0.78, h)));
    float flare = mix(1.0, 1.28, smoothstep(0.64, 0.85, h) * anvilBias);
    return clamp(base * topCut * waist * flare, 0.0, 1.0);
  }
  if (styleIdx >= 2.5) {
    return smoothstep(0.0, 0.10, h) * (1.0 - smoothstep(0.68, 0.98, h));
  }
  return smoothstep(0.0, 0.16, h) * (1.0 - smoothstep(0.62, 1.0, h));
}

float a3dCloudSampleDensity(vec3 pos, bool sampleDetail) {
  float altitude = u_cloudLayer.x;
  float thickness = max(u_cloudLayer.y, 1.0);
  float coverage = u_cloudLayer.z;
  float h = (pos.y - altitude) / thickness;
  if (h <= 0.0 || h >= 1.0 || coverage <= 0.001) return 0.0;

  vec3 adv = pos - u_wind.xyz * u_wind.w - u_wind.xyz * (h * 3.6);
  vec3 sp = adv * vec3(u_cloudShape.x, u_cloudShape.x * 1.35, u_cloudShape.x);
  float perlin = a3dCloudShadowNoise3(sp, 8.0) * 0.57
               + a3dCloudShadowNoise3(sp * 2.0, 16.0) * 0.29
               + a3dCloudShadowNoise3(sp * 4.0, 32.0) * 0.14;
  float worley = a3dCloudWorley3(sp, 8.0) * 0.65 + a3dCloudWorley3(sp * 2.0, 16.0) * 0.35;
  float pw = clamp(a3dCloudRemap(perlin, -(1.0 - worley) * 0.65, 1.0, 0.0, 1.0), 0.0, 1.0);

  float prof = a3dCloudHeightProfile(h, u_cloudMisc.x, u_cloudShape.w);
  float baseCloud = clamp(a3dCloudRemap(pw * prof, (1.0 - coverage) * 0.85, 1.0, 0.0, 1.0), 0.0, 1.0);
  if (baseCloud <= 0.001) return 0.0;

  if (sampleDetail && u_cloudShape.z > 0.001) {
    float erode = a3dCloudWorley3(adv * u_cloudShape.y, 16.0);
    float hm = mix(erode, 1.0 - erode, clamp(h * 1.35, 0.0, 1.0));
    baseCloud = clamp(a3dCloudRemap(baseCloud, hm * u_cloudShape.z * 0.45, 1.0, 0.0, 1.0), 0.0, 1.0);
  }
  return baseCloud;
}

float a3dCloudHG(float cosTheta, float g) {
  float g2 = g * g;
  float d = max(1e-4, 1.0 + g2 - 2.0 * g * cosTheta);
  return (1.0 - g2) / (4.0 * A3D_CLD_PI * d * sqrt(d));
}

float a3dCloudDualPhase(float cosTheta) {
  return mix(a3dCloudHG(cosTheta, u_cloudPhase.y), a3dCloudHG(cosTheta, u_cloudPhase.x), u_cloudPhase.z);
}

float a3dCloudBlueNoise(vec2 fragCoord, float frameIdx) {
  vec2 p = fragCoord + vec2(5.588238 * frameIdx);
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

vec2 a3dCloudShellHit(float y0, float dy, float radius) {
  float r = A3D_CLD_PLANET_R + y0;
  float b = r * dy;
  float c = r * r - radius * radius;
  float disc = b * b - c;
  if (disc < 0.0) return vec2(-1.0);
  float s = sqrt(disc);
  return vec2(-b - s, -b + s);
}

void main() {
  vec4 farW = u_invViewProj * vec4(v_clip, 1.0, 1.0);
  vec4 nearW = u_invViewProj * vec4(v_clip, 0.0, 1.0);
  vec3 dir = normalize(farW.xyz / farW.w - nearW.xyz / nearW.w);
  vec3 sunDir = normalize(u_sunDirection);

  float rInner = A3D_CLD_PLANET_R + u_cloudLayer.x;
  float rOuter = rInner + max(u_cloudLayer.y, 1.0);
  vec2 hitInner = a3dCloudShellHit(u_cameraPosition.y, dir.y, rInner);
  vec2 hitOuter = a3dCloudShellHit(u_cameraPosition.y, dir.y, rOuter);

  float tStart = 0.0;
  float tEnd = 0.0;
  if (u_cameraPosition.y < u_cloudLayer.x) {
    if (dir.y < -0.02 || hitInner.y <= 0.0) {
      o_color = vec4(0.0, 0.0, 0.0, 0.0);
      return;
    }
    tStart = max(0.0, hitInner.y);
    tEnd = max(tStart, hitOuter.y);
  } else if (u_cameraPosition.y > u_cloudLayer.x + u_cloudLayer.y) {
    if (hitOuter.y <= 0.0) {
      o_color = vec4(0.0, 0.0, 0.0, 0.0);
      return;
    }
    tStart = max(0.0, hitOuter.x);
    tEnd = hitInner.x > 0.0 ? min(hitInner.x, hitOuter.y) : hitOuter.y;
  } else {
    tStart = 0.0;
    tEnd = dir.y < 0.0 && hitInner.x > 0.0 ? hitInner.x : hitOuter.y;
  }

  tEnd = min(tEnd, tStart + 36000.0);
  float raySpan = tEnd - tStart;
  if (raySpan <= 1.0 || u_cloudLayer.z <= 0.001 || u_cloudLayer.w <= 0.0) {
    o_color = vec4(0.0, 0.0, 0.0, 0.0);
    return;
  }

  float jitter = a3dCloudBlueNoise(gl_FragCoord.xy, u_cloudMisc.w);
  float ds = raySpan / float(${marchSteps});
  float t = tStart + ds * jitter;
  float cosTheta = clamp(dot(dir, sunDir), -1.0, 1.0);
  float phase = a3dCloudDualPhase(cosTheta);

  vec3 scattered = vec3(0.0);
  float transmittance = 1.0;
  float weightedDist = 0.0;
  float distWeight = 0.0;

  for (int i = 0; i < ${marchSteps}; i++) {
    vec3 p = u_cameraPosition + dir * t;
    float dens = a3dCloudSampleDensity(p, true);
    if (dens > 0.002) {
      float sigmaT = dens * u_cloudLayer.w;
      float lightStep = (u_cloudLayer.y * 0.65) / float(${lightSteps});
      float lightOpticalDepth = 0.0;
      for (int l = 0; l < ${lightSteps}; l++) {
        float lt = (float(l) + 0.5) * lightStep;
        float ld = a3dCloudSampleDensity(p + sunDir * lt, l < 2);
        lightOpticalDepth += ld * u_cloudLayer.w * lightStep;
      }

      // Multi-scattering 3-octave approximation + Beer-Powder silver lining.
      float msEnergy = 0.0;
      float aOct = 1.0;
      float bOct = 1.0;
      float cOct = 1.0;
      for (int o = 0; o < 3; o++) {
        float beer = exp(-lightOpticalDepth * bOct);
        float powder = 1.0 - u_cloudMisc.y * exp(-lightOpticalDepth * 2.0 * bOct);
        float pMix = mix(powder, 1.0, clamp(cosTheta * 0.5 + 0.5, 0.0, 1.0) * 0.65);
        float phOct = mix(0.07957747, phase, cOct);
        msEnergy += aOct * beer * pMix * phOct;
        aOct *= 0.52;
        bOct *= 0.45;
        cOct *= 0.55;
      }
      float silver = exp(-lightOpticalDepth * 0.35) * pow(max(cosTheta, 0.0), 6.0) * u_cloudPhase.w * 0.22;
      float hFrac = clamp((p.y - u_cloudLayer.x) / max(u_cloudLayer.y, 1.0), 0.0, 1.0);
      vec3 ambient = mix(u_skyHorizon * 0.55, u_skyZenith * 0.9 + vec3(0.18), hFrac);
      vec3 direct = u_sunColor * (msEnergy * 3.8 + silver);
      vec3 luminance = (direct + ambient * 0.42) * u_cloudTint * sigmaT;

      // Frostbite energy-conserving step integration.
      float stepTrans = exp(-sigmaT * ds);
      vec3 integ = (luminance - luminance * stepTrans) / max(sigmaT, 1e-5);
      scattered += transmittance * integ;
      float stepAlpha = transmittance * (1.0 - stepTrans);
      weightedDist += t * stepAlpha;
      distWeight += stepAlpha;
      transmittance *= stepTrans;
      if (transmittance < 0.015) break;
    }
    t += ds;
  }

  ${enableShafts ? `
  if (u_cloudMisc.z > 0.001 && cosTheta > 0.05 && sunDir.y > 0.02) {
    float shaftSpan = min(tStart, 6500.0);
    float shaftDs = shaftSpan / 6.0;
    vec4 shadowParams = vec4(u_cloudLayer.x, u_cloudLayer.y, u_cloudLayer.z, u_cloudLayer.w);
    float shaftAcc = 0.0;
    for (int sIdx = 0; sIdx < 6; sIdx++) {
      float st = (float(sIdx) + jitter) * shaftDs;
      vec3 sp = u_cameraPosition + dir * st;
      float lit = a3dSampleCloudShadow(sp, sunDir, u_wind.w, shadowParams, u_wind.xyz);
      shaftAcc += lit * exp(-st * 0.00022);
    }
    float beam = (shaftAcc / 6.0) * pow(max(cosTheta, 0.0), 4.0) * u_cloudMisc.z;
    scattered += u_sunColor * beam * (0.35 + 0.65 * transmittance);
  }` : ""}

  float opacity = clamp(1.0 - transmittance, 0.0, 1.0);
  ${enableHaze ? `
  float avgDist = distWeight > 1e-4 ? weightedDist / distWeight : tStart;
  float aerial = 1.0 - exp(-avgDist * 0.000038);
  vec3 hazeColor = mix(u_skyHorizon, u_sunColor, pow(max(cosTheta, 0.0), 6.0) * 0.35);
  scattered = mix(scattered, hazeColor * opacity, clamp(aerial * 0.85, 0.0, 0.9));
  ` : ""}

  o_color = vec4(max(vec3(0.0), scattered), opacity);
}
`;
}

/** Native WebGPU (WGSL) 3D volumetric cloud + crepuscular shaft stages (twin of GLSL). */
export function volumetricCloudsWgsl(options: VolumetricCloudsShaderOptions = {}): NativeShaderStages {
  const clipZ = skyClipZLiteral(options.clipZ ?? SKY_STANDARD_CLIP_Z);
  const marchSteps = Math.max(16, Math.min(96, Math.round(options.marchSteps ?? 44)));
  const lightSteps = Math.max(3, Math.min(10, Math.round(options.lightSteps ?? 6)));
  const enableShafts = options.lightShafts !== false;
  const enableHaze = options.aerialHaze !== false;

  const fragment = /* wgsl */ `
// ${VOLUMETRIC_CLOUDS_SHADER_MARKER} fragment
/* @aura3d-bindings */
const A3D_CLD_PI: f32 = 3.141592653589793;
const A3D_CLD_PLANET_R: f32 = 6360000.0;

${CLOUD_SHADOW_WGSL}

fn a3dCloudHash33(p0: vec3<f32>) -> vec3<f32> {
  var p = fract(p0 * vec3<f32>(0.1031, 0.1030, 0.0973));
  p += vec3<f32>(dot(p, p.yxz + vec3<f32>(33.33)));
  return fract((p.xxy + p.yxx) * p.zyx);
}

fn a3dCloudWorley3(p: vec3<f32>, period: f32) -> f32 {
  let i = floor(p);
  let f = fract(p);
  var minD2 = 1.5;
  for (var dz = -1; dz <= 1; dz += 1) {
    for (var dy = -1; dy <= 1; dy += 1) {
      for (var dx = -1; dx <= 1; dx += 1) {
        let off = vec3<f32>(f32(dx), f32(dy), f32(dz));
        let cell = a3dCloudShadowMod3(i + off, period);
        let jitter = a3dCloudHash33(cell);
        let r = off + jitter - f;
        minD2 = min(minD2, dot(r, r));
      }
    }
  }
  return clamp(1.0 - sqrt(minD2), 0.0, 1.0);
}

fn a3dCloudRemap(v: f32, inLo: f32, inHi: f32, outLo: f32, outHi: f32) -> f32 {
  return outLo + ((v - inLo) / max(inHi - inLo, 1e-5)) * (outHi - outLo);
}

fn a3dCloudHeightProfile(h: f32, styleIdx: f32, anvilBias: f32) -> f32 {
  if (styleIdx > 0.5 && styleIdx < 1.5) {
    return smoothstep(0.02, 0.14, h) * (1.0 - smoothstep(0.45, 0.88, h));
  }
  if (styleIdx >= 1.5 && styleIdx < 2.5) {
    let base = smoothstep(0.0, 0.12, h);
    let topCut = 1.0 - smoothstep(0.84, 1.0, h);
    let waist = mix(1.0, 0.72, smoothstep(0.25, 0.58, h) * (1.0 - smoothstep(0.58, 0.78, h)));
    let flare = mix(1.0, 1.28, smoothstep(0.64, 0.85, h) * anvilBias);
    return clamp(base * topCut * waist * flare, 0.0, 1.0);
  }
  if (styleIdx >= 2.5) {
    return smoothstep(0.0, 0.10, h) * (1.0 - smoothstep(0.68, 0.98, h));
  }
  return smoothstep(0.0, 0.16, h) * (1.0 - smoothstep(0.62, 1.0, h));
}

fn a3dCloudSampleDensity(pos: vec3<f32>, sampleDetail: bool) -> f32 {
  let altitude = aura.u_cloudLayer.x;
  let thickness = max(aura.u_cloudLayer.y, 1.0);
  let coverage = aura.u_cloudLayer.z;
  let h = (pos.y - altitude) / thickness;
  if (h <= 0.0 || h >= 1.0 || coverage <= 0.001) { return 0.0; }

  let adv = pos - aura.u_wind.xyz * aura.u_wind.w - aura.u_wind.xyz * (h * 3.6);
  let sp = adv * vec3<f32>(aura.u_cloudShape.x, aura.u_cloudShape.x * 1.35, aura.u_cloudShape.x);
  let perlin = a3dCloudShadowNoise3(sp, 8.0) * 0.57
             + a3dCloudShadowNoise3(sp * 2.0, 16.0) * 0.29
             + a3dCloudShadowNoise3(sp * 4.0, 32.0) * 0.14;
  let worley = a3dCloudWorley3(sp, 8.0) * 0.65 + a3dCloudWorley3(sp * 2.0, 16.0) * 0.35;
  let pw = clamp(a3dCloudRemap(perlin, -(1.0 - worley) * 0.65, 1.0, 0.0, 1.0), 0.0, 1.0);

  let prof = a3dCloudHeightProfile(h, aura.u_cloudMisc.x, aura.u_cloudShape.w);
  var baseCloud = clamp(a3dCloudRemap(pw * prof, (1.0 - coverage) * 0.85, 1.0, 0.0, 1.0), 0.0, 1.0);
  if (baseCloud <= 0.001) { return 0.0; }

  if (sampleDetail && aura.u_cloudShape.z > 0.001) {
    let erode = a3dCloudWorley3(adv * aura.u_cloudShape.y, 16.0);
    let hm = mix(erode, 1.0 - erode, clamp(h * 1.35, 0.0, 1.0));
    baseCloud = clamp(a3dCloudRemap(baseCloud, hm * aura.u_cloudShape.z * 0.45, 1.0, 0.0, 1.0), 0.0, 1.0);
  }
  return baseCloud;
}

fn a3dCloudHG(cosTheta: f32, g: f32) -> f32 {
  let g2 = g * g;
  let d = max(1e-4, 1.0 + g2 - 2.0 * g * cosTheta);
  return (1.0 - g2) / (4.0 * A3D_CLD_PI * d * sqrt(d));
}

fn a3dCloudDualPhase(cosTheta: f32) -> f32 {
  return mix(a3dCloudHG(cosTheta, aura.u_cloudPhase.y), a3dCloudHG(cosTheta, aura.u_cloudPhase.x), aura.u_cloudPhase.z);
}

fn a3dCloudBlueNoise(fragCoord: vec2<f32>, frameIdx: f32) -> f32 {
  let p = fragCoord + vec2<f32>(5.588238 * frameIdx);
  return fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715))));
}

fn a3dCloudShellHit(y0: f32, dy: f32, radius: f32) -> vec2<f32> {
  let r = A3D_CLD_PLANET_R + y0;
  let b = r * dy;
  let c = r * r - radius * radius;
  let disc = b * b - c;
  if (disc < 0.0) { return vec2<f32>(-1.0); }
  let s = sqrt(disc);
  return vec2<f32>(-b - s, -b + s);
}

@fragment fn fs_main(@builtin(position) fragCoord: vec4<f32>, @location(0) clip: vec2<f32>) -> @location(0) vec4<f32> {
  let farW = aura.u_invViewProj * vec4<f32>(clip, 1.0, 1.0);
  let nearW = aura.u_invViewProj * vec4<f32>(clip, 0.0, 1.0);
  let dir = normalize(farW.xyz / farW.w - nearW.xyz / nearW.w);
  let sunDir = normalize(aura.u_sunDirection);

  let rInner = A3D_CLD_PLANET_R + aura.u_cloudLayer.x;
  let rOuter = rInner + max(aura.u_cloudLayer.y, 1.0);
  let hitInner = a3dCloudShellHit(aura.u_cameraPosition.y, dir.y, rInner);
  let hitOuter = a3dCloudShellHit(aura.u_cameraPosition.y, dir.y, rOuter);

  var tStart = 0.0;
  var tEnd = 0.0;
  if (aura.u_cameraPosition.y < aura.u_cloudLayer.x) {
    if (dir.y < -0.02 || hitInner.y <= 0.0) {
      return vec4<f32>(0.0, 0.0, 0.0, 0.0);
    }
    tStart = max(0.0, hitInner.y);
    tEnd = max(tStart, hitOuter.y);
  } else if (aura.u_cameraPosition.y > aura.u_cloudLayer.x + aura.u_cloudLayer.y) {
    if (hitOuter.y <= 0.0) {
      return vec4<f32>(0.0, 0.0, 0.0, 0.0);
    }
    tStart = max(0.0, hitOuter.x);
    tEnd = select(hitOuter.y, min(hitInner.x, hitOuter.y), hitInner.x > 0.0);
  } else {
    tStart = 0.0;
    tEnd = select(hitOuter.y, hitInner.x, dir.y < 0.0 && hitInner.x > 0.0);
  }

  tEnd = min(tEnd, tStart + 36000.0);
  let raySpan = tEnd - tStart;
  if (raySpan <= 1.0 || aura.u_cloudLayer.z <= 0.001 || aura.u_cloudLayer.w <= 0.0) {
    return vec4<f32>(0.0, 0.0, 0.0, 0.0);
  }

  let jitter = a3dCloudBlueNoise(fragCoord.xy, aura.u_cloudMisc.w);
  let ds = raySpan / f32(${marchSteps});
  var t = tStart + ds * jitter;
  let cosTheta = clamp(dot(dir, sunDir), -1.0, 1.0);
  let phase = a3dCloudDualPhase(cosTheta);

  var scattered = vec3<f32>(0.0);
  var transmittance = 1.0;
  var weightedDist = 0.0;
  var distWeight = 0.0;

  for (var i = 0; i < ${marchSteps}; i += 1) {
    let p = aura.u_cameraPosition + dir * t;
    let dens = a3dCloudSampleDensity(p, true);
    if (dens > 0.002) {
      let sigmaT = dens * aura.u_cloudLayer.w;
      let lightStep = (aura.u_cloudLayer.y * 0.65) / f32(${lightSteps});
      var lightOpticalDepth = 0.0;
      for (var l = 0; l < ${lightSteps}; l += 1) {
        let lt = (f32(l) + 0.5) * lightStep;
        let ld = a3dCloudSampleDensity(p + sunDir * lt, l < 2);
        lightOpticalDepth += ld * aura.u_cloudLayer.w * lightStep;
      }

      var msEnergy = 0.0;
      var aOct = 1.0;
      var bOct = 1.0;
      var cOct = 1.0;
      for (var o = 0; o < 3; o += 1) {
        let beer = exp(-lightOpticalDepth * bOct);
        let powder = 1.0 - aura.u_cloudMisc.y * exp(-lightOpticalDepth * 2.0 * bOct);
        let pMix = mix(powder, 1.0, clamp(cosTheta * 0.5 + 0.5, 0.0, 1.0) * 0.65);
        let phOct = mix(0.07957747, phase, cOct);
        msEnergy += aOct * beer * pMix * phOct;
        aOct *= 0.52;
        bOct *= 0.45;
        cOct *= 0.55;
      }
      let silver = exp(-lightOpticalDepth * 0.35) * pow(max(cosTheta, 1e-6), 6.0) * aura.u_cloudPhase.w * 0.22;
      let hFrac = clamp((p.y - aura.u_cloudLayer.x) / max(aura.u_cloudLayer.y, 1.0), 0.0, 1.0);
      let ambient = mix(aura.u_skyHorizon * 0.55, aura.u_skyZenith * 0.9 + vec3<f32>(0.18), hFrac);
      let direct = aura.u_sunColor * (msEnergy * 3.8 + silver);
      let luminance = (direct + ambient * 0.42) * aura.u_cloudTint * sigmaT;

      let stepTrans = exp(-sigmaT * ds);
      let integ = (luminance - luminance * stepTrans) / max(sigmaT, 1e-5);
      scattered += transmittance * integ;
      let stepAlpha = transmittance * (1.0 - stepTrans);
      weightedDist += t * stepAlpha;
      distWeight += stepAlpha;
      transmittance *= stepTrans;
      if (transmittance < 0.015) { break; }
    }
    t += ds;
  }

  ${enableShafts ? `
  if (aura.u_cloudMisc.z > 0.001 && cosTheta > 0.05 && sunDir.y > 0.02) {
    let shaftSpan = min(tStart, 6500.0);
    let shaftDs = shaftSpan / 6.0;
    let shadowParams = vec4<f32>(aura.u_cloudLayer.x, aura.u_cloudLayer.y, aura.u_cloudLayer.z, aura.u_cloudLayer.w);
    var shaftAcc = 0.0;
    for (var sIdx = 0; sIdx < 6; sIdx += 1) {
      let st = (f32(sIdx) + jitter) * shaftDs;
      let sp = aura.u_cameraPosition + dir * st;
      let lit = a3dSampleCloudShadow(sp, sunDir, aura.u_wind.w, shadowParams, aura.u_wind.xyz);
      shaftAcc += lit * exp(-st * 0.00022);
    }
    let beam = (shaftAcc / 6.0) * pow(max(cosTheta, 1e-6), 4.0) * aura.u_cloudMisc.z;
    scattered += aura.u_sunColor * beam * (0.35 + 0.65 * transmittance);
  }` : ""}

  let opacity = clamp(1.0 - transmittance, 0.0, 1.0);
  ${enableHaze ? `
  let avgDist = select(tStart, weightedDist / distWeight, distWeight > 1e-4);
  let aerial = 1.0 - exp(-avgDist * 0.000038);
  let hazeColor = mix(aura.u_skyHorizon, aura.u_sunColor, pow(max(cosTheta, 1e-6), 6.0) * 0.35);
  scattered = mix(scattered, hazeColor * opacity, clamp(aerial * 0.85, 0.0, 0.9));
  ` : ""}

  return vec4<f32>(max(vec3<f32>(0.0), scattered), opacity);
}
`;

  return {
    vertex: skyVertexWgsl(clipZ),
    fragment
  };
}
