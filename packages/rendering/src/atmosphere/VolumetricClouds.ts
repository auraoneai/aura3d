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
import { sampleCloudNoiseCpu } from "./CloudNoise";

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
    // Stratus: a flat sheet in the lower part of the layer
    return smoothstep(0.0, 0.18, h) * (1 - smoothstep(0.38, 0.9, h));
  }
  if (styleIndex === 2) {
    // Anvil cumulonimbus: dense lower tower + wide spreading upper anvil canopy
    const base = smoothstep(0.0, 0.08, h);
    const topCut = 1 - smoothstep(0.84, 1.0, h);
    const waist = mix(1.0, 0.72, smoothstep(0.25, 0.58, h) * (1 - smoothstep(0.58, 0.78, h)));
    const flare = mix(1.0, 1.28, smoothstep(0.64, 0.85, h) * anvilBias);
    return clamp(base * topCut * waist * flare, 0, 1);
  }
  if (styleIndex === 3) {
    // Stylised painterly cumulus: bold crisp bottom & bulbous upper crown
    return smoothstep(0.0, 0.06, h) * (1 - smoothstep(0.6, 0.98, h));
  }
  // Cumulus: flat dense base, rounded crown
  return smoothstep(0.0, 0.07, h) * (1 - smoothstep(0.45, 1.0, h));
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
 * Volumetric cloud density in [0, 1] at world position (x, y, z) and time `timeSeconds`: the CPU twin of
 * `a3dCloudSampleDensity` (same baked noise volume, coverage field, height profile and erosion). `sampleDetail`
 * false skips the detail erosion, like the light march's far samples.
 */
export function evaluateCloudDensity3D(
  x: number,
  y: number,
  z: number,
  timeSeconds: number,
  frame: VolumetricCloudsFrame,
  sampleDetail = true
): number {
  if (frame.coverage <= 0.001 || frame.density <= 0) return 0;
  const h = (y - frame.altitude) / Math.max(1, frame.thickness);
  if (h <= 0 || h >= 1) return 0;
  const t = finiteOr(timeSeconds, 0);
  const ax = x - frame.wind[0] * t - frame.wind[0] * h * CLOUD_WIND_SHEAR_SECONDS;
  const ay = y - frame.wind[1] * t;
  const az = z - frame.wind[2] * t - frame.wind[2] * h * CLOUD_WIND_SHEAR_SECONDS;
  const s = frame.shapeScale * CLOUD_SHAPE_TILE;
  const weather = sampleCloudNoiseCpu(ax * s * CLOUD_WEATHER_SCALE, 0.23, az * s * CLOUD_WEATHER_SCALE)[0];
  const localCoverage = clamp(frame.coverage + (weather - 0.5) * CLOUD_WEATHER_SPREAD, 0, 1);
  const sheet = frame.styleIndex === 1 ? 1 : 0;
  const hs = mix(1, STRATUS_HORIZONTAL_STRETCH, sheet);
  const shape = sampleCloudNoiseCpu(ax * s * hs, ay * s * mix(CLOUD_VERTICAL_STRETCH, STRATUS_VERTICAL_STRETCH, sheet), az * s * hs)[0];
  const prof = cloudHeightProfile(h, frame.styleIndex, frame.anvilBias);
  const dens = clamp(remap(shape * prof, 1 - localCoverage * (CLOUD_COVERAGE_GAIN + STRATUS_COVERAGE_BOOST * sheet), 1, 0, 1), 0, 1);
  if (dens <= 0 || !sampleDetail || frame.detailErosion <= 0.001) return dens;
  const k = frame.detailScale * CLOUD_DETAIL_TILE;
  const d = sampleCloudNoiseCpu(ax * k, ay * k, az * k);
  const hf = d[1] * 0.625 + d[2] * 0.25 + d[3] * 0.125;
  const hm = mix(1 - hf, hf, clamp(h * 5, 0, 1));
  return clamp(remap(dens, hm * frame.detailErosion * CLOUD_EROSION_GAIN, 1, 0, 1), 0, 1);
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

/**
 * Scale on the sun-ward optical depth of the light march. The 6-step light march samples a cone of the deck far
 * coarser than the ~20 m mean free path of cumulus extinction, and single-path Beer transmittance through it ignores
 * the forward-peaked multiple scattering that carries sunlight into the deck; 0.25 keeps sunlit tops and faces bright
 * and 1–2 km-thick bases dark (CPU twin `marchVolumetricCloudsCpu`, real-GPU look in `examples/sky-clouds-verify`).
 */
export const CLOUD_LIGHT_EXTINCTION = 0.25;
/** Path length (m) over which the powder term reads local density: edges thinner than this darken away from the sun. */
export const CLOUD_POWDER_DEPTH = 40;

/** Result of `marchVolumetricCloudsCpu`: premultiplied in-scattered radiance and coverage along one view ray. */
export interface CloudMarchSample {
  readonly radiance: Vec3;
  readonly opacity: number;
}

/**
 * CPU reference of the GPU raymarch lighting (same step integration, light march, 3-octave multi-scattering,
 * Beer-Powder and ambient terms as `volumetricCloudsFragmentGlsl`, without light shafts and aerial haze), for tests
 * and lighting calibration. `origin` is the camera position in world metres; `dir` is a unit view direction.
 * Uses the flat-deck slab bounds (no planet curvature), which is exact for near-zenith rays.
 */
export function marchVolumetricCloudsCpu(
  frame: VolumetricCloudsFrame,
  origin: Vec3,
  dir: Vec3,
  timeSeconds = 0,
  options: { readonly marchSteps?: number; readonly lightSteps?: number; readonly lightExtinction?: number } = {}
): CloudMarchSample {
  const d = normalize3(dir);
  const steps = Math.max(8, Math.round(options.marchSteps ?? 44));
  const lightSteps = Math.max(2, Math.round(options.lightSteps ?? 6));
  const base = frame.altitude;
  const top = frame.altitude + frame.thickness;
  if (Math.abs(d[1]) < 1e-4) return { radiance: [0, 0, 0], opacity: 0 };
  const t0 = (base - origin[1]) / d[1];
  const t1 = (top - origin[1]) / d[1];
  const tStart = Math.max(0, Math.min(t0, t1));
  const tEnd = Math.min(Math.max(t0, t1), tStart + 36000);
  if (tEnd <= tStart) return { radiance: [0, 0, 0], opacity: 0 };
  const sun = frame.sunDirection;
  const cosTheta = clamp(d[0] * sun[0] + d[1] * sun[1] + d[2] * sun[2], -1, 1);
  const phase = dualLobeHGPhase(cosTheta, frame.eccentricityForward, frame.eccentricityBack, frame.forwardLobeWeight);
  const ds = (tEnd - tStart) / steps;
  let transmittance = 1;
  const out: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < steps; i++) {
    const t = tStart + (i + 0.5) * ds;
    const px = origin[0] + d[0] * t, py = origin[1] + d[1] * t, pz = origin[2] + d[2] * t;
    const dens = evaluateCloudDensity3D(px, py, pz, timeSeconds, frame);
    if (dens <= 0.003) continue;
    const sigmaT = dens * frame.density;
    const lightStep = (frame.thickness * 0.6) / lightSteps;
    let lightDepth = 0;
    for (let l = 0; l < lightSteps; l++) {
      const lt = (l + 0.5) * lightStep;
      lightDepth += evaluateCloudDensity3D(px + sun[0] * lt, py + sun[1] * lt, pz + sun[2] * lt, timeSeconds, frame, l < 2) * frame.density * lightStep;
    }
    lightDepth *= options.lightExtinction ?? CLOUD_LIGHT_EXTINCTION;
    // Powder (dark-edge) term on the local density, so thin edges darken away from the sun while sunlit faces stay bright.
    const powder = 1 - frame.powderStrength * Math.exp(-sigmaT * CLOUD_POWDER_DEPTH * 2);
    let ms = 0;
    let a = 1, b = 1, c = 1;
    for (let o = 0; o < 3; o++) {
      const beer = Math.exp(-lightDepth * b);
      const pMix = mix(powder, 1, clamp(cosTheta * 0.5 + 0.5, 0, 1) * 0.65);
      ms += a * beer * pMix * mix(0.07957747, phase, c);
      a *= 0.52; b *= 0.45; c *= 0.55;
    }
    const silver = Math.exp(-lightDepth * 0.35) * Math.pow(Math.max(cosTheta, 0), 6) * frame.silverLiningIntensity * 0.22;
    const hFrac = clamp((py - frame.altitude) / Math.max(frame.thickness, 1), 0, 1);
    const stepTrans = Math.exp(-sigmaT * ds);
    for (let k = 0; k < 3; k++) {
      const ambient = mix(frame.skyHorizonColor[k]! * 0.5, (frame.skyZenithColor[k]! + frame.skyHorizonColor[k]!) * 0.62, hFrac);
      const lum = (frame.sunColor[k]! * (ms * 3.8 + silver) + ambient * 0.5) * frame.cloudTint[k]!;
      out[k] += transmittance * (1 - stepTrans) * lum;
    }
    transmittance *= stepTrans;
    if (transmittance < 0.01) break;
  }
  return { radiance: out, opacity: clamp(1 - transmittance, 0, 1) };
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

/** Noise-volume tiles per metre = shapeScale x this (cumulus: one 64^3 tile spans ~5.2 km, base cells ~1.3 km). */
export const CLOUD_SHAPE_TILE = 0.8;
/** Coverage field frequency relative to the shape tile (clusters and clear gaps several km across). */
export const CLOUD_WEATHER_SCALE = 0.17;
/** How far the coverage field moves local coverage around the authored value. */
export const CLOUD_WEATHER_SPREAD = 1.1;
/** Vertical compression of the shape noise inside the deck. */
export const CLOUD_VERTICAL_STRETCH = 1.6;
/** Coverage -> shape threshold gain (coverage 1 keeps every cell, 0.5 about the upper half of the shape noise). */
export const CLOUD_COVERAGE_GAIN = 0.55;
/** Detail erosion depth at detailErosion 1. */
export const CLOUD_EROSION_GAIN = 0.9;
/** Detail-noise tiles per metre = detailScale x this (cumulus: 32-cell octave ~50 m, 8-cell ~200 m). */
export const CLOUD_DETAIL_TILE = 0.35;
/** Stratus (style 1): horizontal stretch of the shape noise, vertical compression and extra coverage, for a sheet. */
export const STRATUS_HORIZONTAL_STRETCH = 0.6;
export const STRATUS_VERTICAL_STRETCH = 3.2;
export const STRATUS_COVERAGE_BOOST = 0.08;
/** Distance (m) at which the deck starts to fade into the horizon haze. */
export const CLOUD_FADE_START = 16000;
/** Distance (m) beyond which no cloud is drawn (fully faded). */
export const CLOUD_FADE_END = 36000;
/** Extinction of the cloud-to-camera haze per metre (about 60% haze at 20 km). */
export const CLOUD_HAZE_PER_METRE = 4.6e-5;
/** Seconds of wind lead at the deck top relative to its base (wind shear tilts towers downwind). */
export const CLOUD_WIND_SHEAR_SECONDS = 40;

/**
 * Procedural cloud density field shared by the raymarch pass and the ground cloud-shadow apply pass (GLSL 300 es):
 * `a3dCloudSampleDensity(worldPos, sampleDetail)` reads `u_wind`, `u_cloudLayer`, `u_cloudShape` and `u_cloudMisc`
 * (layout in `VOLUMETRIC_CLOUDS_PORTABLE_BINDINGS`) and samples the baked noise volume `u_cloudNoise` (CloudNoise.ts).
 */
export const VOLUMETRIC_CLOUD_DENSITY_GLSL = /* glsl */ `
precision highp sampler3D;
uniform highp sampler3D u_cloudNoise;

float a3dCloudRemap(float v, float inLo, float inHi, float outLo, float outHi) {
  return outLo + ((v - inLo) / max(inHi - inLo, 1e-5)) * (outHi - outLo);
}

float a3dCloudHeightProfile(float h, float styleIdx, float anvilBias) {
  if (styleIdx > 0.5 && styleIdx < 1.5) {
    return smoothstep(0.0, 0.18, h) * (1.0 - smoothstep(0.38, 0.9, h));
  }
  if (styleIdx >= 1.5 && styleIdx < 2.5) {
    float base = smoothstep(0.0, 0.08, h);
    float topCut = 1.0 - smoothstep(0.84, 1.0, h);
    float waist = mix(1.0, 0.72, smoothstep(0.25, 0.58, h) * (1.0 - smoothstep(0.58, 0.78, h)));
    float flare = mix(1.0, 1.28, smoothstep(0.64, 0.85, h) * anvilBias);
    return clamp(base * topCut * waist * flare, 0.0, 1.0);
  }
  if (styleIdx >= 2.5) {
    return smoothstep(0.0, 0.06, h) * (1.0 - smoothstep(0.6, 0.98, h));
  }
  return smoothstep(0.0, 0.07, h) * (1.0 - smoothstep(0.45, 1.0, h));
}

// Density in [0, 1]: a low-frequency coverage field and the Perlin-Worley base shape from the baked noise volume
// (CloudNoise.ts), shaped by the style's height profile, then eroded by the high-frequency Worley octaves
// (wispy bases, billowy tops) when sampleDetail is set.
float a3dCloudSampleDensity(vec3 pos, bool sampleDetail) {
  float thickness = max(u_cloudLayer.y, 1.0);
  float h = (pos.y - u_cloudLayer.x) / thickness;
  if (h <= 0.0 || h >= 1.0 || u_cloudLayer.z <= 0.001) return 0.0;
  vec3 adv = pos - u_wind.xyz * u_wind.w;
  adv.xz -= u_wind.xz * (h * ${CLOUD_WIND_SHEAR_SECONDS.toFixed(1)});
  float s = u_cloudShape.x * ${CLOUD_SHAPE_TILE.toFixed(3)};
  float weather = texture(u_cloudNoise, vec3(adv.x * s * ${CLOUD_WEATHER_SCALE.toFixed(3)}, 0.23, adv.z * s * ${CLOUD_WEATHER_SCALE.toFixed(3)})).r;
  float localCoverage = clamp(u_cloudLayer.z + (weather - 0.5) * ${CLOUD_WEATHER_SPREAD.toFixed(3)}, 0.0, 1.0);
  float sheet = u_cloudMisc.x > 0.5 && u_cloudMisc.x < 1.5 ? 1.0 : 0.0;
  float hs = mix(1.0, ${STRATUS_HORIZONTAL_STRETCH.toFixed(3)}, sheet);
  float shape = texture(u_cloudNoise, adv * s * vec3(hs, mix(${CLOUD_VERTICAL_STRETCH.toFixed(3)}, ${STRATUS_VERTICAL_STRETCH.toFixed(3)}, sheet), hs)).r;
  float prof = a3dCloudHeightProfile(h, u_cloudMisc.x, u_cloudShape.w);
  float dens = clamp(a3dCloudRemap(shape * prof, 1.0 - localCoverage * (${CLOUD_COVERAGE_GAIN.toFixed(3)} + ${STRATUS_COVERAGE_BOOST.toFixed(3)} * sheet), 1.0, 0.0, 1.0), 0.0, 1.0);
  if (dens <= 0.0 || !sampleDetail || u_cloudShape.z <= 0.001) return dens;
  vec4 d = texture(u_cloudNoise, adv * u_cloudShape.y * ${CLOUD_DETAIL_TILE.toFixed(3)});
  float hf = d.g * 0.625 + d.b * 0.25 + d.a * 0.125;
  float hm = mix(1.0 - hf, hf, clamp(h * 5.0, 0.0, 1.0));
  return clamp(a3dCloudRemap(dens, hm * u_cloudShape.z * ${CLOUD_EROSION_GAIN.toFixed(3)}, 1.0, 0.0, 1.0), 0.0, 1.0);
}
`;

/** WGSL twin of `VOLUMETRIC_CLOUD_DENSITY_GLSL` (reads the same uniforms through the portable `aura` block). */
export const VOLUMETRIC_CLOUD_DENSITY_WGSL = /* wgsl */ `
fn a3dCloudRemap(v: f32, inLo: f32, inHi: f32, outLo: f32, outHi: f32) -> f32 {
  return outLo + ((v - inLo) / max(inHi - inLo, 1e-5)) * (outHi - outLo);
}

fn a3dCloudHeightProfile(h: f32, styleIdx: f32, anvilBias: f32) -> f32 {
  if (styleIdx > 0.5 && styleIdx < 1.5) {
    return smoothstep(0.0, 0.18, h) * (1.0 - smoothstep(0.38, 0.9, h));
  }
  if (styleIdx >= 1.5 && styleIdx < 2.5) {
    let base = smoothstep(0.0, 0.08, h);
    let topCut = 1.0 - smoothstep(0.84, 1.0, h);
    let waist = mix(1.0, 0.72, smoothstep(0.25, 0.58, h) * (1.0 - smoothstep(0.58, 0.78, h)));
    let flare = mix(1.0, 1.28, smoothstep(0.64, 0.85, h) * anvilBias);
    return clamp(base * topCut * waist * flare, 0.0, 1.0);
  }
  if (styleIdx >= 2.5) {
    return smoothstep(0.0, 0.06, h) * (1.0 - smoothstep(0.6, 0.98, h));
  }
  return smoothstep(0.0, 0.07, h) * (1.0 - smoothstep(0.45, 1.0, h));
}

fn a3dCloudNoise(uvw: vec3<f32>) -> vec4<f32> {
  return textureSampleLevel(u_cloudNoiseTexture, u_cloudNoiseSampler, uvw, 0.0);
}

fn a3dCloudSampleDensity(pos: vec3<f32>, sampleDetail: bool) -> f32 {
  let thickness = max(aura.u_cloudLayer.y, 1.0);
  let h = (pos.y - aura.u_cloudLayer.x) / thickness;
  if (h <= 0.0 || h >= 1.0 || aura.u_cloudLayer.z <= 0.001) { return 0.0; }
  var adv = pos - aura.u_wind.xyz * aura.u_wind.w;
  adv = vec3<f32>(adv.x - aura.u_wind.x * h * ${CLOUD_WIND_SHEAR_SECONDS.toFixed(1)}, adv.y, adv.z - aura.u_wind.z * h * ${CLOUD_WIND_SHEAR_SECONDS.toFixed(1)});
  let s = aura.u_cloudShape.x * ${CLOUD_SHAPE_TILE.toFixed(3)};
  let weather = a3dCloudNoise(vec3<f32>(adv.x * s * ${CLOUD_WEATHER_SCALE.toFixed(3)}, 0.23, adv.z * s * ${CLOUD_WEATHER_SCALE.toFixed(3)})).r;
  let localCoverage = clamp(aura.u_cloudLayer.z + (weather - 0.5) * ${CLOUD_WEATHER_SPREAD.toFixed(3)}, 0.0, 1.0);
  let sheet = select(0.0, 1.0, aura.u_cloudMisc.x > 0.5 && aura.u_cloudMisc.x < 1.5);
  let hs = mix(1.0, ${STRATUS_HORIZONTAL_STRETCH.toFixed(3)}, sheet);
  let shape = a3dCloudNoise(adv * s * vec3<f32>(hs, mix(${CLOUD_VERTICAL_STRETCH.toFixed(3)}, ${STRATUS_VERTICAL_STRETCH.toFixed(3)}, sheet), hs)).r;
  let prof = a3dCloudHeightProfile(h, aura.u_cloudMisc.x, aura.u_cloudShape.w);
  let dens = clamp(a3dCloudRemap(shape * prof, 1.0 - localCoverage * (${CLOUD_COVERAGE_GAIN.toFixed(3)} + ${STRATUS_COVERAGE_BOOST.toFixed(3)} * sheet), 1.0, 0.0, 1.0), 0.0, 1.0);
  if (dens <= 0.0 || !sampleDetail || aura.u_cloudShape.z <= 0.001) { return dens; }
  let d = a3dCloudNoise(adv * aura.u_cloudShape.y * ${CLOUD_DETAIL_TILE.toFixed(3)});
  let hf = d.g * 0.625 + d.b * 0.25 + d.a * 0.125;
  let hm = mix(1.0 - hf, hf, clamp(h * 5.0, 0.0, 1.0));
  return clamp(a3dCloudRemap(dens, hm * aura.u_cloudShape.z * ${CLOUD_EROSION_GAIN.toFixed(3)}, 1.0, 0.0, 1.0), 0.0, 1.0);
}
`;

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
  { name: "u_cloudMisc", kind: "vec4" }, // x styleIndex, y powderStrength, z lightShaftIntensity, w frameIndex
  { name: "u_cloudNoise", kind: "texture3d", required: true } // baked noise volume (CloudNoise.ts), repeat-addressed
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

/**
 * Shared sun-visibility term (GLSL): Beer transmittance of the sun path from `p` up through the deck, marching the
 * same density field the clouds draw (detail erosion included, so shadows match the visible cloud edges). Ground cloud shadows and the light-shaft term use it.
 */
export const CLOUD_SUN_TRANSMITTANCE_GLSL = /* glsl */ `
float a3dCloudSunTransmittance(vec3 p, vec3 s) {
  float top = u_cloudLayer.x + max(u_cloudLayer.y, 1.0);
  if (s.y < 0.02 || p.y >= top || u_cloudLayer.z <= 0.001) return 1.0;
  float t0 = max(0.0, (u_cloudLayer.x - p.y) / s.y);
  float t1 = (top - p.y) / s.y;
  float seg = (t1 - t0) * 0.25;
  float tau = 0.0;
  for (int i = 0; i < 4; i++) tau += a3dCloudSampleDensity(p + s * (t0 + (float(i) + 0.5) * seg), true);
  return exp(-tau * seg * u_cloudLayer.w * ${CLOUD_LIGHT_EXTINCTION.toFixed(4)});
}
`;

/** WGSL twin of `CLOUD_SUN_TRANSMITTANCE_GLSL`. */
export const CLOUD_SUN_TRANSMITTANCE_WGSL = /* wgsl */ `
fn a3dCloudSunTransmittance(p: vec3<f32>, s: vec3<f32>) -> f32 {
  let top = aura.u_cloudLayer.x + max(aura.u_cloudLayer.y, 1.0);
  if (s.y < 0.02 || p.y >= top || aura.u_cloudLayer.z <= 0.001) { return 1.0; }
  let t0 = max(0.0, (aura.u_cloudLayer.x - p.y) / s.y);
  let t1 = (top - p.y) / s.y;
  let seg = (t1 - t0) * 0.25;
  var tau = 0.0;
  for (var i = 0; i < 4; i += 1) { tau += a3dCloudSampleDensity(p + s * (t0 + (f32(i) + 0.5) * seg), true); }
  return exp(-tau * seg * aura.u_cloudLayer.w * ${CLOUD_LIGHT_EXTINCTION.toFixed(4)});
}
`;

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

interface MarchDialect {
  readonly u: string; // uniform prefix ("" or "aura.")
  readonly v3: string; readonly v4: string; readonly f: string;
  readonly letv: string; // immutable binding keyword
  readonly varv: string; // mutable binding keyword
  readonly decl: (kw: string, name: string, type: string) => string;
}

const GLSL_DIALECT: MarchDialect = { u: "", v3: "vec3", v4: "vec4", f: "float", letv: "", varv: "", decl: (_kw, name, type) => `${type} ${name}` };
const WGSL_DIALECT: MarchDialect = { u: "aura.", v3: "vec3<f32>", v4: "vec4<f32>", f: "f32", letv: "let", varv: "var", decl: (kw, name) => `${kw} ${name}` };

/**
 * The raymarch body shared by the GLSL and WGSL stages. Inputs: `dir` (unit view ray), `fragXY` (pixel). Output:
 * `outColor` (premultiplied scattered radiance, coverage).
 */
function marchBody(d: MarchDialect, marchSteps: number, lightSteps: number, enableShafts: boolean, enableHaze: boolean): string {
  const U = d.u, V3 = d.v3, F = d.f;
  const L = (name: string, type: string): string => d.decl(d.letv, name, type);
  const M = (name: string, type: string): string => d.decl(d.varv, name, type);
  const loop = (i: string, n: string | number): string => d === GLSL_DIALECT ? `for (int ${i} = 0; ${i} < ${n}; ${i}++)` : `for (var ${i} = 0; ${i} < ${n}; ${i} += 1)`;
  const fi = (i: string): string => d === GLSL_DIALECT ? `float(${i})` : `f32(${i})`;
  return `
  ${L("sunDir", V3)} = normalize(${U}u_sunDirection);
  ${L("rInner", F)} = A3D_CLD_PLANET_R + ${U}u_cloudLayer.x;
  ${L("rOuter", F)} = rInner + max(${U}u_cloudLayer.y, 1.0);
  ${L("hitInner", d === GLSL_DIALECT ? "vec2" : "vec2<f32>")} = a3dCloudShellHit(${U}u_cameraPosition.y, dir.y, rInner);
  ${L("hitOuter", d === GLSL_DIALECT ? "vec2" : "vec2<f32>")} = a3dCloudShellHit(${U}u_cameraPosition.y, dir.y, rOuter);
  ${M("tStart", F)} = 0.0;
  ${M("tEnd", F)} = -1.0;
  if (${U}u_cameraPosition.y < ${U}u_cloudLayer.x) {
    if (dir.y > -0.02 && hitInner.y > 0.0) { tStart = max(0.0, hitInner.y); tEnd = max(tStart, hitOuter.y); }
  } else if (${U}u_cameraPosition.y > ${U}u_cloudLayer.x + ${U}u_cloudLayer.y) {
    if (hitOuter.y > 0.0) { tStart = max(0.0, hitOuter.x); tEnd = select3(hitOuter.y, min(hitInner.x, hitOuter.y), hitInner.x > 0.0); }
  } else {
    tEnd = select3(hitOuter.y, hitInner.x, dir.y < 0.0 && hitInner.x > 0.0);
  }
  // The deck fades out between CLOUD_FADE_START and CLOUD_FADE_END metres (it sinks into the horizon haze there), so
  // nothing past the fade end is marched and no hard cut-off line appears.
  tEnd = min(tEnd, min(tStart + 20000.0, ${CLOUD_FADE_END.toFixed(1)}));
  ${L("raySpan", F)} = tEnd - tStart;
  ${M("scattered", V3)} = ${V3}(0.0);
  ${M("transmittance", F)} = 1.0;
  ${M("shaftDim", F)} = 0.0;
  ${M("avgDist", F)} = tStart;
  ${L("jitter", F)} = a3dCloudBlueNoise(fragXY, ${U}u_cloudMisc.w);
  ${L("cosTheta", F)} = clamp(dot(dir, sunDir), -1.0, 1.0);
  if (raySpan > 1.0 && ${U}u_cloudLayer.z > 0.001 && ${U}u_cloudLayer.w > 0.0) {
    // Fine step: the budget over the ray, with up to twice the budget on long grazing rays (towards the horizon).
    // Empty air is crossed at twice the fine step; the first sample that lands in cloud backs up one fine step and
    // the march continues fine until several empty samples in a row, so cloud edges are sampled at the fine step
    // (no stair-stepped or dithered silhouettes) while clear sky costs half.
    ${L("stepCount", F)} = floor(${marchSteps.toFixed(1)} * (1.0 + smoothstep(4000.0, 16000.0, raySpan)));
    ${L("ds", F)} = raySpan / stepCount;
    ${M("t", F)} = tStart + ds * jitter;
    ${M("fine", F)} = 0.0;
    ${M("emptyRun", F)} = 0.0;
    ${L("phase", F)} = a3dCloudDualPhase(cosTheta);
    ${L("lightStep", F)} = (${U}u_cloudLayer.y * 0.6) / ${lightSteps.toFixed(1)};
    ${M("weightedDist", F)} = 0.0;
    ${M("distWeight", F)} = 0.0;
    ${loop("i", marchSteps * 2 + 8)} {
      if (t >= tEnd) { break; }
      ${L("p", V3)} = ${U}u_cameraPosition + dir * t;
      ${L("dens", F)} = a3dCloudSampleDensity(p, true) * (1.0 - smoothstep(${CLOUD_FADE_START.toFixed(1)}, ${CLOUD_FADE_END.toFixed(1)}, t));
      if (dens > 0.003 && fine < 0.5) {
        // Coarse step hit cloud: back up and resample at the fine step.
        fine = 1.0;
        emptyRun = 0.0;
        t = max(tStart, t - ds);
        continue;
      }
      if (dens > 0.003) {
        emptyRun = 0.0;
        ${L("sigmaT", F)} = dens * ${U}u_cloudLayer.w;
        ${M("lightOpticalDepth", F)} = 0.0;
        ${loop("l", lightSteps)} {
          lightOpticalDepth += a3dCloudSampleDensity(p + sunDir * ((${fi("l")} + 0.5) * lightStep), l < 2);
        }
        lightOpticalDepth *= ${U}u_cloudLayer.w * lightStep * ${CLOUD_LIGHT_EXTINCTION.toFixed(4)};
        ${L("powder", F)} = 1.0 - ${U}u_cloudMisc.y * exp(-sigmaT * ${(CLOUD_POWDER_DEPTH * 2).toFixed(1)});
        ${L("pMix", F)} = mix(powder, 1.0, clamp(cosTheta * 0.5 + 0.5, 0.0, 1.0) * 0.65);
        // Three-octave multiple-scattering approximation (Wrenninge): each octave scatters less, sees less extinction
        // and a more isotropic phase.
        ${M("msEnergy", F)} = 0.0;
        ${M("aOct", F)} = 1.0;
        ${M("bOct", F)} = 1.0;
        ${M("cOct", F)} = 1.0;
        ${loop("o", 3)} {
          msEnergy += aOct * exp(-lightOpticalDepth * bOct) * pMix * mix(0.07957747, phase, cOct);
          aOct *= 0.52; bOct *= 0.45; cOct *= 0.55;
        }
        ${L("silver", F)} = exp(-lightOpticalDepth * 0.35) * pow(max(cosTheta, 1e-4), 6.0) * ${U}u_cloudPhase.w * 0.22;
        ${L("hFrac", F)} = clamp((p.y - ${U}u_cloudLayer.x) / max(${U}u_cloudLayer.y, 1.0), 0.0, 1.0);
        ${L("ambient", V3)} = mix(${U}u_skyHorizon * 0.5, (${U}u_skyZenith + ${U}u_skyHorizon) * 0.62, hFrac);
        ${L("luminance", V3)} = (${U}u_sunColor * (msEnergy * 3.8 + silver) + ambient * 0.5) * ${U}u_cloudTint;
        // Energy-conserving step integration (Hillaire 2015): S * (1 - exp(-sigma ds)) with S = luminance (albedo 1).
        ${L("stepTrans", F)} = exp(-sigmaT * ds);
        scattered += transmittance * (1.0 - stepTrans) * luminance;
        ${L("stepAlpha", F)} = transmittance * (1.0 - stepTrans);
        weightedDist += t * stepAlpha;
        distWeight += stepAlpha;
        transmittance *= stepTrans;
        if (transmittance < 0.01) { break; }
      } else if (fine > 0.5) {
        emptyRun += 1.0;
        if (emptyRun >= 4.0) { fine = 0.0; }
      }
      t += ds * (2.0 - fine);
    }
    if (distWeight > 1e-4) { avgDist = weightedDist / distWeight; }
  }
${enableShafts ? `
  // Light shafts: the haze between the camera and the deck is lit only where the sun reaches it, so the cloud
  // shadows in that haze read as darker beams around the sun. Drawn as extra coverage (darkening) over the sky.
  if (${U}u_cloudMisc.z > 0.001 && cosTheta > 0.0 && sunDir.y > 0.03) {
    ${L("span", F)} = min(select3(6000.0, tStart, tStart > 1.0), 6000.0);
    ${M("vis", F)} = 0.0;
    ${loop("k", 5)} {
      vis += a3dCloudSunTransmittance(${U}u_cameraPosition + dir * ((${fi("k")} + jitter) * span * 0.2), sunDir);
    }
    ${L("forward", F)} = pow(cosTheta, 8.0);
    shaftDim = (1.0 - vis * 0.2) * forward * ${U}u_cloudMisc.z * 0.55 * (1.0 - exp(-span * 0.0003));
  }` : ""}
  ${M("opacity", F)} = clamp(1.0 - transmittance, 0.0, 1.0);
${enableHaze ? `
  // Distance haze: far cloud blends toward the horizon colour (the Hillaire aerial term in miniature).
  ${L("aerial", F)} = clamp((1.0 - exp(-avgDist * ${CLOUD_HAZE_PER_METRE.toExponential(2)})) * 0.95, 0.0, 0.95);
  ${L("hazeColor", V3)} = mix(${U}u_skyHorizon, ${U}u_sunColor * 0.25, pow(max(cosTheta, 0.0), 8.0) * 0.4);
  scattered = mix(scattered, hazeColor * opacity, aerial);` : ""}
  opacity = 1.0 - (1.0 - opacity) * (1.0 - clamp(shaftDim, 0.0, 0.6));
  outColor = ${d.v4}(max(${V3}(0.0), scattered), opacity);`;
}

const MARCH_HELPERS = (d: MarchDialect): string => d === GLSL_DIALECT ? `
float a3dCloudHG(float cosTheta, float g) {
  float g2 = g * g;
  float d = max(1e-4, 1.0 + g2 - 2.0 * g * cosTheta);
  return (1.0 - g2) / (4.0 * A3D_CLD_PI * d * sqrt(d));
}
float a3dCloudDualPhase(float cosTheta) {
  return mix(a3dCloudHG(cosTheta, u_cloudPhase.y), a3dCloudHG(cosTheta, u_cloudPhase.x), u_cloudPhase.z);
}
float a3dCloudBlueNoise(vec2 fragCoord, float frameIdx) {
  vec2 p = floor(fragCoord) + vec2(5.588238 * frameIdx);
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
float select3(float f, float t, bool c) { return c ? t : f; }
` : `
fn a3dCloudHG(cosTheta: f32, g: f32) -> f32 {
  let g2 = g * g;
  let d = max(1e-4, 1.0 + g2 - 2.0 * g * cosTheta);
  return (1.0 - g2) / (4.0 * A3D_CLD_PI * d * sqrt(d));
}
fn a3dCloudDualPhase(cosTheta: f32) -> f32 {
  return mix(a3dCloudHG(cosTheta, aura.u_cloudPhase.y), a3dCloudHG(cosTheta, aura.u_cloudPhase.x), aura.u_cloudPhase.z);
}
fn a3dCloudBlueNoise(fragCoord: vec2<f32>, frameIdx: f32) -> f32 {
  let p = floor(fragCoord) + vec2<f32>(5.588238 * frameIdx);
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
fn select3(f: f32, t: f32, c: bool) -> f32 { return select(f, t, c); }
`;

function clampSteps(options: VolumetricCloudsShaderOptions): { marchSteps: number; lightSteps: number } {
  return {
    marchSteps: Math.max(16, Math.min(96, Math.round(options.marchSteps ?? 44))),
    lightSteps: Math.max(3, Math.min(10, Math.round(options.lightSteps ?? 6)))
  };
}

/** Raymarched volumetric cloud + light-shaft fragment shader (GLSL 300 es). */
export function volumetricCloudsFragmentGlsl(options: VolumetricCloudsShaderOptions = {}): string {
  const { marchSteps, lightSteps } = clampSteps(options);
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

${VOLUMETRIC_CLOUD_DENSITY_GLSL}
${CLOUD_SUN_TRANSMITTANCE_GLSL}
${MARCH_HELPERS(GLSL_DIALECT)}
void main() {
  vec4 farW = u_invViewProj * vec4(v_clip, 1.0, 1.0);
  vec4 nearW = u_invViewProj * vec4(v_clip, 0.0, 1.0);
  vec3 dir = normalize(farW.xyz / farW.w - nearW.xyz / nearW.w);
  vec2 fragXY = gl_FragCoord.xy;
  vec4 outColor;
${marchBody(GLSL_DIALECT, marchSteps, lightSteps, options.lightShafts !== false, options.aerialHaze !== false)}
  o_color = outColor;
}
`;
}

/** Native WebGPU (WGSL) twin of `volumetricCloudsFragmentGlsl`. */
export function volumetricCloudsWgsl(options: VolumetricCloudsShaderOptions = {}): NativeShaderStages {
  const clipZ = skyClipZLiteral(options.clipZ ?? SKY_STANDARD_CLIP_Z);
  const { marchSteps, lightSteps } = clampSteps(options);
  const fragment = /* wgsl */ `
// ${VOLUMETRIC_CLOUDS_SHADER_MARKER} fragment
/* @aura3d-bindings */
const A3D_CLD_PI: f32 = 3.141592653589793;
const A3D_CLD_PLANET_R: f32 = 6360000.0;

${VOLUMETRIC_CLOUD_DENSITY_WGSL}
${CLOUD_SUN_TRANSMITTANCE_WGSL}
${MARCH_HELPERS(WGSL_DIALECT)}
@fragment fn fs_main(@builtin(position) fragCoord: vec4<f32>, @location(0) clip: vec2<f32>) -> @location(0) vec4<f32> {
  let farW = aura.u_invViewProj * vec4<f32>(clip, 1.0, 1.0);
  let nearW = aura.u_invViewProj * vec4<f32>(clip, 0.0, 1.0);
  let dir = normalize(farW.xyz / farW.w - nearW.xyz / nearW.w);
  let fragXY = fragCoord.xy;
  var outColor: vec4<f32>;
${marchBody(WGSL_DIALECT, marchSteps, lightSteps, options.lightShafts !== false, options.aerialHaze !== false)}
  return outColor;
}
`;
  return { vertex: skyVertexWgsl(clipZ), fragment };
}
