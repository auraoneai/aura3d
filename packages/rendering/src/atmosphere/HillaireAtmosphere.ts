/**
 * Physically-based multi-scattering sky atmosphere after Sébastien Hillaire,
 * "A Scalable and Production Ready Sky and Atmosphere Rendering Technique"
 * (EGSR 2020), adapted from MIT-licensed atmosphere implementations
 * (`pmndrs/sky`, `takram-design-engineering/three-geospatial`,
 * `nagoya0/webgpu-skyscape`).
 *
 * Pure, tree-shakeable module with zero top-level side effects (0 B impact on
 * scenes that do not import HillaireAtmosphere). Provides:
 * - Dual GLSL 300 es + WGSL sky & aerial-perspective shaders (`/* @aura3d-bindings *\/`)
 * - Rayleigh + Mie + Ozone (Chappuis tent) extinction & ground-to-orbit spherical raymarch
 * - Energy-conserving multi-scattering approximation (Hillaire §5.3.2)
 * - Henyey-Greenstein solar aureole, limb-darkened solar disc & twilight starfield
 * - Earth, Mars, Titan, Dusk, and Golden-Hour presets
 * - Fast CPU L2 spherical harmonics (9-band) + PMREM sun/zenith/horizon lighting probe
 */

import type { NativeShaderStages, PortableShaderBinding } from "../RenderDevice";
import { SKY_STANDARD_CLIP_Z, skyClipZLiteral } from "./sky.glsl";
import { GRADIENT_SKY_FOG_PORTABLE_BINDINGS, GRADIENT_SKY_PORTABLE_BINDINGS, SKY_FOG_WGSL, skyVertexWgsl } from "./sky.wgsl";
import { PRD07_VIEW_DEPTH_FOG_CHUNK_GLSL } from "./shaders/fog.glsl";

export type Vec3 = readonly [number, number, number];
export type HillairePlanet = "earth" | "mars" | "titan";
export type HillaireAtmospherePreset = "earth" | "mars" | "titan" | "dusk" | "golden-hour";

export interface HillaireAtmospherePresetData {
  readonly preset: HillaireAtmospherePreset;
  readonly planet: HillairePlanet;
  readonly planetRadiusKm: number;
  readonly atmosphereRadiusKm: number;
  /** Rayleigh scattering coefficient at sea level in km^-1 (RGB). */
  readonly rayleighScattering: Vec3;
  readonly rayleighScaleHeightKm: number;
  /** Mie scattering coefficient at sea level in km^-1 (RGB). */
  readonly mieScattering: Vec3;
  /** Mie absorption coefficient at sea level in km^-1 (RGB). */
  readonly mieAbsorption: Vec3;
  readonly mieScaleHeightKm: number;
  /** Henyey-Greenstein asymmetry parameter g in (-1, 1). */
  readonly miePhaseG: number;
  /** Ozone absorption coefficient at peak altitude in km^-1 (RGB). */
  readonly ozoneAbsorption: Vec3;
  readonly ozoneCenterAltitudeKm: number;
  readonly ozoneWidthKm: number;
  readonly groundAlbedo: Vec3;
  readonly solarIlluminance: Vec3;
  readonly multiScatteringFactor: number;
  readonly defaultSunElevationDeg: number;
  readonly defaultSunAzimuthDeg: number;
  readonly exposure: number;
  readonly starsEnabled: boolean;
}

export interface HillaireAtmosphereSpec {
  readonly preset?: HillaireAtmospherePreset;
  readonly planet?: HillairePlanet;
  readonly sunElevationDeg?: number;
  readonly sunAzimuthDeg?: number;
  /** Scalar aerosol turbidity multiplier (default 1.0; Earth hazy ~2..6). */
  readonly turbidity?: number;
  /** Scalar ozone optical weight multiplier (default 1.0). */
  readonly ozone?: number;
  readonly miePhaseG?: number;
  readonly multiScatteringFactor?: number;
  readonly exposure?: number;
  /** Camera altitude above planet surface in km (default 0.05 km = 50 m; supports orbit 100+ km). */
  readonly cameraAltitudeKm?: number;
  /** Angular diameter of the solar disc in radians (default ~0.00935 rad = 0.535 deg; 0 hides disc). */
  readonly sunDiscAngularDiameterRad?: number;
  readonly groundAlbedo?: Vec3;
  readonly solarIlluminance?: Vec3;
  readonly stars?: boolean | { readonly density?: number; readonly intensity?: number };
}

export interface HillaireAtmosphereFrame {
  readonly preset: HillaireAtmospherePreset;
  readonly planet: HillairePlanet;
  readonly planetRadiusKm: number;
  readonly atmosphereRadiusKm: number;
  readonly rayleighScattering: Vec3;
  readonly rayleighScaleHeightKm: number;
  readonly mieScattering: Vec3;
  readonly mieExtinction: Vec3;
  readonly mieScaleHeightKm: number;
  readonly miePhaseG: number;
  readonly ozoneAbsorption: Vec3;
  readonly ozoneCenterAltitudeKm: number;
  readonly ozoneWidthKm: number;
  readonly groundAlbedo: Vec3;
  readonly solarIlluminance: Vec3;
  readonly multiScatteringFactor: number;
  readonly sunDirection: Vec3;
  readonly sunElevationDeg: number;
  readonly sunAzimuthDeg: number;
  readonly cameraAltitudeKm: number;
  readonly exposure: number;
  readonly sunDiscCosHalfAngle: number;
  readonly showSunDisc: number;
  readonly starDensity: number;
  readonly starIntensity: number;
}

export interface AerialPerspectiveSample {
  readonly inscatter: Vec3;
  readonly transmittance: Vec3;
}

export interface HillaireLightingProbe {
  readonly sunDirection: Vec3;
  readonly sunTransmittance: Vec3;
  readonly sunRadiance: Vec3;
  readonly sunColorHex: string;
  readonly sunIntensity: number;
  readonly zenithRadiance: Vec3;
  readonly horizonRadiance: Vec3;
  readonly groundBounceRadiance: Vec3;
  readonly skyColorHex: string;
  readonly groundColorHex: string;
  /** 9-band L2 Spherical Harmonics irradiance coefficients (scene-linear RGB). */
  readonly shL2: readonly [Vec3, Vec3, Vec3, Vec3, Vec3, Vec3, Vec3, Vec3, Vec3];
  /** 5 roughness-level PMREM sky radiance proxies (roughness 0, 0.25, 0.5, 0.75, 1.0). */
  readonly pmremMipRadiance: readonly [Vec3, Vec3, Vec3, Vec3, Vec3];
}

export interface HillaireShaderOptions {
  readonly clipZ?: number;
  readonly steps?: number;
  readonly transmittanceSteps?: number;
  readonly stars?: boolean;
  /**
   * Apply the PRD-07 background fog at `u_fogBackgroundDistance` (the same §8.4 fog inputs the
   * Preetham/gradient sky programs bind), after exposure. Default `false`.
   */
  readonly fog?: boolean;
}

const PI = Math.PI;
const FOUR_PI = 4 * PI;
const THREE_OVER_SIXTEEN_PI = 3 / (16 * PI);
const ONE_OVER_FOUR_PI = 1 / FOUR_PI;

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const finiteOr = (x: number | undefined, fallback: number): number =>
  typeof x === "number" && Number.isFinite(x) ? x : fallback;

function smoothstep(e0: number, e1: number, x: number): number {
  if (e0 === e1) return x < e0 ? 0 : 1;
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function normalize3(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (!Number.isFinite(len) || len <= 1e-12) return [0, 1, 0];
  return [v[0] / len, v[1] / len, v[2] / len];
}

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function linearToSrgbByte(x: number): number {
  const c = clamp(x, 0, 1);
  const s = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.round(clamp(s, 0, 1) * 255);
}

function radianceToHex(rgb: Vec3): string {
  const peak = Math.max(rgb[0], rgb[1], rgb[2], 1e-5);
  const scale = peak > 1 ? 1 / peak : 1;
  const r = linearToSrgbByte(rgb[0] * scale);
  const g = linearToSrgbByte(rgb[1] * scale);
  const b = linearToSrgbByte(rgb[2] * scale);
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
}

/** Sun direction unit vector from elevation and azimuth degrees (+Y up, 0° azimuth = +Z). */
export function hillaireSunDirection(elevationDeg: number, azimuthDeg: number): Vec3 {
  const el = (finiteOr(elevationDeg, 30) * PI) / 180;
  const az = (finiteOr(azimuthDeg, 0) * PI) / 180;
  const c = Math.cos(el);
  return [c * Math.sin(az), Math.sin(el), c * Math.cos(az)];
}

/**
 * Scale from the presets' radiance to the engine's scene-linear exposure model. The atmosphere integrates
 * `solarIlluminance` (about 20 per channel) in physical proportion; the preset `exposure` maps that into the
 * scene-linear range the output stage expects *before* its tone curve (ACES / AgX at exposure 1). The 5.x presets
 * (0.14–0.22) were tuned for radiance displayed without a tone curve, which under the engine's curve rendered every
 * preset about 1.3 EV dark (Earth noon zenith sRGB ~5,47,91 on a real GPU). 2.5x lands Earth noon at a zenith of about
 * (0.08, 0.15, 0.32) and a horizon of about (0.5, 0.8, 0.97) scene-linear, the same as the `sky.gradient` default, so
 * the default sky, its environment capture and the cloud lighting need no exposure tuning.
 */
export const HILLAIRE_EXPOSURE_CALIBRATION = 2.5;

/**
 * Physically calibrated optical presets for Earth, Mars, Titan, Dusk, and Golden Hour. `exposure` already includes
 * `HILLAIRE_EXPOSURE_CALIBRATION` (5.x value x 2.5).
 */
export const HILLAIRE_ATMOSPHERE_PRESETS: Readonly<Record<HillaireAtmospherePreset, HillaireAtmospherePresetData>> = {
  earth: {
    preset: "earth",
    planet: "earth",
    planetRadiusKm: 6360.0,
    atmosphereRadiusKm: 6460.0,
    rayleighScattering: [5.802e-3, 13.558e-3, 33.1e-3],
    rayleighScaleHeightKm: 8.0,
    mieScattering: [3.996e-3, 3.996e-3, 3.996e-3],
    mieAbsorption: [4.4e-3, 4.4e-3, 4.4e-3],
    mieScaleHeightKm: 1.2,
    miePhaseG: 0.8,
    ozoneAbsorption: [0.65e-3, 1.881e-3, 0.085e-3],
    ozoneCenterAltitudeKm: 25.0,
    ozoneWidthKm: 15.0,
    groundAlbedo: [0.28, 0.29, 0.31],
    solarIlluminance: [20.0, 19.7, 19.2],
    multiScatteringFactor: 1.0,
    defaultSunElevationDeg: 38.0,
    defaultSunAzimuthDeg: 30.0,
    exposure: 0.35,
    starsEnabled: false
  },
  mars: {
    preset: "mars",
    planet: "mars",
    planetRadiusKm: 3389.5,
    atmosphereRadiusKm: 3469.5,
    // Thin CO2 Rayleigh + suspended iron-oxide dust Mie (red/ochre forward scatter + strong blue absorption).
    rayleighScattering: [0.38e-3, 0.88e-3, 2.15e-3],
    rayleighScaleHeightKm: 11.1,
    // Blue absorption tuned on a real GPU under the default output curve: the 5.x value (13.6e-3) left no blue at
    // all (zenith sRGB 79,45,0); 2.8e-3 keeps the butterscotch zenith with a trace of blue and a pale-tan horizon.
    mieScattering: [16.8e-3, 10.4e-3, 5.6e-3],
    mieAbsorption: [1.5e-3, 3.7e-3, 2.8e-3],
    mieScaleHeightKm: 11.1,
    miePhaseG: 0.72,
    ozoneAbsorption: [0.0, 0.0, 0.0],
    ozoneCenterAltitudeKm: 25.0,
    ozoneWidthKm: 15.0,
    groundAlbedo: [0.42, 0.21, 0.12],
    solarIlluminance: [14.5, 13.8, 12.6],
    multiScatteringFactor: 1.05,
    defaultSunElevationDeg: 26.0,
    defaultSunAzimuthDeg: 40.0,
    exposure: 0.4,
    starsEnabled: false
  },
  titan: {
    preset: "titan",
    planet: "titan",
    planetRadiusKm: 2574.7,
    atmosphereRadiusKm: 2874.7,
    // Dense N2/CH4 atmosphere with high-altitude orange tholin organic haze.
    rayleighScattering: [1.2e-3, 2.8e-3, 6.8e-3],
    rayleighScaleHeightKm: 21.0,
    mieScattering: [12.6e-3, 7.2e-3, 1.7e-3],
    // Tholin blue absorption tuned on a real GPU (19.5e-3 rendered zenith and horizon with zero blue, 128,84,0).
    mieAbsorption: [0.6e-3, 2.4e-3, 5.0e-3],
    mieScaleHeightKm: 42.0,
    miePhaseG: 0.58,
    ozoneAbsorption: [0.0, 0.35e-3, 1.4e-3],
    ozoneCenterAltitudeKm: 120.0,
    ozoneWidthKm: 80.0,
    groundAlbedo: [0.32, 0.18, 0.07],
    solarIlluminance: [11.5, 10.8, 9.2],
    multiScatteringFactor: 1.15,
    defaultSunElevationDeg: 32.0,
    defaultSunAzimuthDeg: 20.0,
    exposure: 0.45,
    starsEnabled: false
  },
  dusk: {
    preset: "dusk",
    planet: "earth",
    planetRadiusKm: 6360.0,
    atmosphereRadiusKm: 6460.0,
    rayleighScattering: [5.802e-3, 13.558e-3, 33.1e-3],
    rayleighScaleHeightKm: 8.0,
    mieScattering: [6.4e-3, 6.0e-3, 5.6e-3],
    mieAbsorption: [5.2e-3, 5.2e-3, 5.2e-3],
    mieScaleHeightKm: 1.35,
    miePhaseG: 0.82,
    ozoneAbsorption: [0.88e-3, 2.54e-3, 0.115e-3],
    ozoneCenterAltitudeKm: 25.0,
    ozoneWidthKm: 15.0,
    groundAlbedo: [0.16, 0.18, 0.24],
    solarIlluminance: [20.0, 19.5, 18.8],
    multiScatteringFactor: 1.15,
    defaultSunElevationDeg: -1.5,
    defaultSunAzimuthDeg: 15.0,
    exposure: 0.55,
    starsEnabled: true
  },
  "golden-hour": {
    preset: "golden-hour",
    planet: "earth",
    planetRadiusKm: 6360.0,
    atmosphereRadiusKm: 6460.0,
    rayleighScattering: [5.802e-3, 13.558e-3, 33.1e-3],
    rayleighScaleHeightKm: 8.0,
    mieScattering: [6.6e-3, 6.2e-3, 5.7e-3],
    mieAbsorption: [5.0e-3, 5.0e-3, 5.0e-3],
    mieScaleHeightKm: 1.4,
    miePhaseG: 0.83,
    ozoneAbsorption: [0.75e-3, 2.16e-3, 0.098e-3],
    ozoneCenterAltitudeKm: 25.0,
    ozoneWidthKm: 15.0,
    groundAlbedo: [0.3, 0.26, 0.22],
    solarIlluminance: [21.0, 20.4, 19.5],
    multiScatteringFactor: 1.08,
    defaultSunElevationDeg: 7.0,
    defaultSunAzimuthDeg: 25.0,
    exposure: 0.4,
    starsEnabled: false
  }
};

/** Resolve a Hillaire atmosphere specification into a frame-ready uniform state. */
export function hillaireAtmosphereFrame(spec: HillaireAtmosphereSpec = {}): HillaireAtmosphereFrame {
  const presetKey: HillaireAtmospherePreset = spec.preset ?? spec.planet ?? "earth";
  const base = HILLAIRE_ATMOSPHERE_PRESETS[presetKey] ?? HILLAIRE_ATMOSPHERE_PRESETS.earth;
  const planet: HillairePlanet = spec.planet ?? base.planet;
  const planetBase = spec.planet && spec.planet !== base.planet ? HILLAIRE_ATMOSPHERE_PRESETS[spec.planet] : base;

  const turbidity = clamp(finiteOr(spec.turbidity, 1.0), 0.1, 10.0);
  const ozoneScale = clamp(finiteOr(spec.ozone, 1.0), 0.0, 5.0);
  const mieG = clamp(finiteOr(spec.miePhaseG, planetBase.miePhaseG), -0.95, 0.96);
  const multiScatter = clamp(finiteOr(spec.multiScatteringFactor, base.multiScatteringFactor), 0.0, 2.5);
  const sunElevationDeg = clamp(finiteOr(spec.sunElevationDeg, base.defaultSunElevationDeg), -89.9, 89.9);
  const sunAzimuthDeg = finiteOr(spec.sunAzimuthDeg, base.defaultSunAzimuthDeg);
  const sunDirection = hillaireSunDirection(sunElevationDeg, sunAzimuthDeg);
  const cameraAltitudeKm = clamp(finiteOr(spec.cameraAltitudeKm, 0.05), 0.001, 2000.0);
  const exposure = clamp(finiteOr(spec.exposure, base.exposure), 0.001, 10.0);

  const discDiam = clamp(finiteOr(spec.sunDiscAngularDiameterRad, 0.00935), 0.0, 0.25);
  const showSunDisc = discDiam > 0 ? 1 : 0;
  const sunDiscCosHalfAngle = Math.cos(discDiam * 0.5);

  const mieScattering: Vec3 = [
    planetBase.mieScattering[0] * turbidity,
    planetBase.mieScattering[1] * turbidity,
    planetBase.mieScattering[2] * turbidity
  ];
  const mieExtinction: Vec3 = [
    (planetBase.mieScattering[0] + planetBase.mieAbsorption[0]) * turbidity,
    (planetBase.mieScattering[1] + planetBase.mieAbsorption[1]) * turbidity,
    (planetBase.mieScattering[2] + planetBase.mieAbsorption[2]) * turbidity
  ];
  const ozoneAbsorption: Vec3 = [
    planetBase.ozoneAbsorption[0] * ozoneScale,
    planetBase.ozoneAbsorption[1] * ozoneScale,
    planetBase.ozoneAbsorption[2] * ozoneScale
  ];

  const starsOpt = spec.stars;
  const starsOn = starsOpt === undefined ? base.starsEnabled : starsOpt !== false;
  const rawStarDensity = typeof starsOpt === "object" && starsOpt !== null ? finiteOr(starsOpt.density, 0.7) : starsOn ? 0.7 : 0;
  const rawStarIntensity = typeof starsOpt === "object" && starsOpt !== null ? finiteOr(starsOpt.intensity, 1.0) : starsOn ? 1.0 : 0;
  // Stars emerge naturally as the sun drops below +6 deg elevation.
  const twilightVisibility = smoothstep(6.0, -4.0, sunElevationDeg);

  return {
    preset: presetKey,
    planet,
    planetRadiusKm: planetBase.planetRadiusKm,
    atmosphereRadiusKm: planetBase.atmosphereRadiusKm,
    rayleighScattering: planetBase.rayleighScattering,
    rayleighScaleHeightKm: planetBase.rayleighScaleHeightKm,
    mieScattering,
    mieExtinction,
    mieScaleHeightKm: planetBase.mieScaleHeightKm,
    miePhaseG: mieG,
    ozoneAbsorption,
    ozoneCenterAltitudeKm: planetBase.ozoneCenterAltitudeKm,
    ozoneWidthKm: planetBase.ozoneWidthKm,
    groundAlbedo: spec.groundAlbedo ?? planetBase.groundAlbedo,
    solarIlluminance: spec.solarIlluminance ?? planetBase.solarIlluminance,
    multiScatteringFactor: multiScatter,
    sunDirection,
    sunElevationDeg,
    sunAzimuthDeg,
    cameraAltitudeKm,
    exposure,
    sunDiscCosHalfAngle,
    showSunDisc,
    starDensity: starsOn ? clamp(rawStarDensity, 0, 4) : 0,
    starIntensity: starsOn ? Math.max(0, rawStarIntensity * twilightVisibility) : 0
  };
}

/** Rayleigh phase function P_R(cosTheta) = 3 / (16 * pi) * (1 + cosTheta^2). */
export function rayleighPhase(cosTheta: number): number {
  const c = clamp(cosTheta, -1, 1);
  return THREE_OVER_SIXTEEN_PI * (1 + c * c);
}

/** Henyey-Greenstein phase function P_HG(cosTheta, g), numerically stable near |g| -> 1. */
export function henyeyGreensteinPhase(cosTheta: number, g: number): number {
  const c = clamp(cosTheta, -1, 1);
  const gClamped = clamp(g, -0.99, 0.99);
  const g2 = gClamped * gClamped;
  const denom = Math.max(1e-4, 1 + g2 - 2 * gClamped * c);
  return ONE_OVER_FOUR_PI * ((1 - g2) / (denom * Math.sqrt(denom)));
}

/** Ray-sphere intersection from radial height `r` with zenith cosine `mu` against `radius`. */
export function raySphereDistance(r: number, mu: number, radius: number): readonly [number, number] {
  const disc = r * r * (mu * mu - 1) + radius * radius;
  if (disc < 0) return [-1, -1];
  const s = Math.sqrt(disc);
  return [-r * mu - s, -r * mu + s];
}

function mediumSample(altitudeKm: number, frame: HillaireAtmosphereFrame): {
  readonly sigmaS: Vec3;
  readonly sigmaT: Vec3;
  readonly rayleighS: Vec3;
  readonly mieS: Vec3;
} {
  const h = Math.max(0, altitudeKm);
  const rhoR = Math.exp(-h / frame.rayleighScaleHeightKm);
  const rhoM = Math.exp(-h / frame.mieScaleHeightKm);
  const rhoO = Math.max(0, 1 - Math.abs(h - frame.ozoneCenterAltitudeKm) / Math.max(1e-3, frame.ozoneWidthKm));

  const rR = frame.rayleighScattering[0] * rhoR;
  const rG = frame.rayleighScattering[1] * rhoR;
  const rB = frame.rayleighScattering[2] * rhoR;

  const mSR = frame.mieScattering[0] * rhoM;
  const mSG = frame.mieScattering[1] * rhoM;
  const mSB = frame.mieScattering[2] * rhoM;

  const mTR = frame.mieExtinction[0] * rhoM;
  const mTG = frame.mieExtinction[1] * rhoM;
  const mTB = frame.mieExtinction[2] * rhoM;

  const oR = frame.ozoneAbsorption[0] * rhoO;
  const oG = frame.ozoneAbsorption[1] * rhoO;
  const oB = frame.ozoneAbsorption[2] * rhoO;

  return {
    rayleighS: [rR, rG, rB],
    mieS: [mSR, mSG, mSB],
    sigmaS: [rR + mSR, rG + mSG, rB + mSB],
    sigmaT: [rR + mTR + oR, rG + mTG + oG, rB + mTB + oB]
  };
}

/**
 * Ground-to-orbit spherical raymarch transmittance T(altitudeKm, cosZenith) in [0, 1]^3.
 * Returns [0, 0, 0] if the ray intersects the opaque planet body before exiting the atmosphere.
 */
export function evaluateTransmittance(
  altitudeKm: number,
  cosZenith: number,
  frame: HillaireAtmosphereFrame,
  steps = 12
): Vec3 {
  const r = frame.planetRadiusKm + Math.max(0.001, altitudeKm);
  const mu = clamp(cosZenith, -1, 1);

  const [groundNear] = raySphereDistance(r, mu, frame.planetRadiusKm);
  if (mu < 0 && groundNear > 0) return [0, 0, 0];

  const [atmNear, atmFar] = raySphereDistance(r, mu, frame.atmosphereRadiusKm);
  if (atmFar <= 0) return [1, 1, 1];
  const tStart = Math.max(0, atmNear);
  const tEnd = atmFar;
  if (tEnd <= tStart) return [1, 1, 1];

  const n = Math.max(4, Math.min(64, Math.round(steps)));
  const ds = (tEnd - tStart) / n;
  let tauR = 0;
  let tauG = 0;
  let tauB = 0;

  for (let i = 0; i < n; i++) {
    const t = tStart + (i + 0.5) * ds;
    const sampleR = Math.sqrt(Math.max(frame.planetRadiusKm * frame.planetRadiusKm, r * r + t * t + 2 * r * t * mu));
    const h = sampleR - frame.planetRadiusKm;
    const m = mediumSample(h, frame);
    tauR += m.sigmaT[0] * ds;
    tauG += m.sigmaT[1] * ds;
    tauB += m.sigmaT[2] * ds;
  }

  return [Math.exp(-tauR), Math.exp(-tauG), Math.exp(-tauB)];
}

/**
 * Energy-conserving infinite multi-scattering transfer approximation (Hillaire EGSR 2020 §5.3.2):
 * computes L_ms = L_2nd / (1 - f_ms), bounded strictly so f_ms < 0.92.
 */
export function evaluateMultiScatterTransfer(
  altitudeKm: number,
  cosSunZenith: number,
  frame: HillaireAtmosphereFrame
): Vec3 {
  if (frame.multiScatteringFactor <= 0) return [0, 0, 0];
  const h = Math.max(0, altitudeKm);
  const m = mediumSample(h, frame);
  const sunT = evaluateTransmittance(h, Math.max(-0.18, cosSunZenith), frame, 8);
  const zenithT = evaluateTransmittance(h, 0.55, frame, 6);
  const nadirWeight = clamp(0.5 + 0.5 * cosSunZenith, 0.08, 1.0);

  const out: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const sigmaS = m.sigmaS[c]!;
    const sigmaT = Math.max(1e-7, m.sigmaT[c]!);
    const albedo = clamp(sigmaS / sigmaT, 0, 0.99);
    // Approximate hemispherical second-order transfer factor f_ms in [0, 0.9].
    const tauHemi = Math.max(0, -Math.log(Math.max(1e-5, zenithT[c]!)));
    const fMs = clamp(albedo * (1 - Math.exp(-tauHemi * 1.15)) * 0.78, 0, 0.9);
    const psiMs = 1 / (1 - fMs);
    const groundContribution = frame.groundAlbedo[c]! * ONE_OVER_FOUR_PI * Math.max(0, cosSunZenith) * sunT[c]!;
    const skyScatter = (sunT[c]! * nadirWeight * ONE_OVER_FOUR_PI + groundContribution) * albedo;
    out[c] = skyScatter * psiMs * frame.multiScatteringFactor;
  }
  return out;
}

/**
 * Evaluate linear HDR sky radiance along unit ray `dir` (scene-linear RGB, not tone-mapped).
 * Supports ground-level and orbital viewpoints (`frame.cameraAltitudeKm`).
 */
export function evaluateHillaireSky(
  frame: HillaireAtmosphereFrame,
  dir: Vec3,
  options: { readonly steps?: number; readonly includeSunDisc?: boolean } = {}
): Vec3 {
  const d = normalize3(dir);
  const r0 = frame.planetRadiusKm + frame.cameraAltitudeKm;
  const mu = clamp(d[1], -1, 1);
  const muSun = clamp(frame.sunDirection[1], -1, 1);
  const cosTheta = clamp(dot3(d, frame.sunDirection), -1, 1);

  const [atmNear, atmFar] = raySphereDistance(r0, mu, frame.atmosphereRadiusKm);
  if (atmFar <= 0) return [0, 0, 0];

  const [groundNear] = raySphereDistance(r0, mu, frame.planetRadiusKm);
  const hitsGround = mu < 0 && groundNear > 0;
  const tStart = Math.max(0, atmNear);
  const tEnd = hitsGround ? Math.min(groundNear, atmFar) : atmFar;
  if (tEnd <= tStart) return [0, 0, 0];

  const nSteps = Math.max(6, Math.min(64, Math.round(options.steps ?? 16)));
  const phaseR = rayleighPhase(cosTheta);
  const phaseM = henyeyGreensteinPhase(cosTheta, frame.miePhaseG);

  let lR = 0;
  let lG = 0;
  let lB = 0;
  let trR = 1;
  let trG = 1;
  let trB = 1;
  let prevT = tStart;

  for (let i = 1; i <= nSteps; i++) {
    // Non-linear step distribution concentrates samples near the denser lower atmosphere.
    const u = i / nSteps;
    const nextT = tStart + (tEnd - tStart) * (u * u);
    const ds = nextT - prevT;
    const tMid = prevT + ds * 0.5;
    prevT = nextT;

    const px = d[0] * tMid;
    const py = r0 + d[1] * tMid;
    const pz = d[2] * tMid;
    const sampleR = Math.hypot(px, py, pz);
    const h = Math.max(0, sampleR - frame.planetRadiusKm);
    const upX = px / sampleR;
    const upY = py / sampleR;
    const upZ = pz / sampleR;
    const localMuSun = clamp(upX * frame.sunDirection[0] + upY * frame.sunDirection[1] + upZ * frame.sunDirection[2], -1, 1);

    const m = mediumSample(h, frame);
    const sunT = evaluateTransmittance(h, localMuSun, frame, 8);
    const ms = evaluateMultiScatterTransfer(h, localMuSun, frame);

    const sR = (m.rayleighS[0] * phaseR + m.mieS[0] * phaseM) * sunT[0] + m.sigmaS[0] * ms[0];
    const sG = (m.rayleighS[1] * phaseR + m.mieS[1] * phaseM) * sunT[1] + m.sigmaS[1] * ms[1];
    const sB = (m.rayleighS[2] * phaseR + m.mieS[2] * phaseM) * sunT[2] + m.sigmaS[2] * ms[2];

    const stepTrR = Math.exp(-m.sigmaT[0] * ds);
    const stepTrG = Math.exp(-m.sigmaT[1] * ds);
    const stepTrB = Math.exp(-m.sigmaT[2] * ds);

    // Frostbite energy-conserving analytical step integral.
    const intR = m.sigmaT[0] > 1e-6 ? (sR - sR * stepTrR) / m.sigmaT[0] : sR * ds;
    const intG = m.sigmaT[1] > 1e-6 ? (sG - sG * stepTrG) / m.sigmaT[1] : sG * ds;
    const intB = m.sigmaT[2] > 1e-6 ? (sB - sB * stepTrB) / m.sigmaT[2] : sB * ds;

    lR += trR * intR;
    lG += trG * intG;
    lB += trB * intB;

    trR *= stepTrR;
    trG *= stepTrG;
    trB *= stepTrB;
  }

  let radR = lR * frame.solarIlluminance[0];
  let radG = lG * frame.solarIlluminance[1];
  let radB = lB * frame.solarIlluminance[2];

  if (hitsGround) {
    const gx = d[0] * tEnd;
    const gy = r0 + d[1] * tEnd;
    const gz = d[2] * tEnd;
    const gLen = Math.hypot(gx, gy, gz);
    const gMuSun = clamp((gx * frame.sunDirection[0] + gy * frame.sunDirection[1] + gz * frame.sunDirection[2]) / gLen, -1, 1);
    const gSunT = evaluateTransmittance(0.001, gMuSun, frame, 8);
    const ndl = Math.max(0, gMuSun);
    const ambientBounce = 0.045 * clamp(0.5 + 0.5 * muSun, 0.05, 1.0);
    radR += trR * (frame.groundAlbedo[0] / PI) * (ndl * gSunT[0] + ambientBounce) * frame.solarIlluminance[0];
    radG += trG * (frame.groundAlbedo[1] / PI) * (ndl * gSunT[1] + ambientBounce) * frame.solarIlluminance[1];
    radB += trB * (frame.groundAlbedo[2] / PI) * (ndl * gSunT[2] + ambientBounce) * frame.solarIlluminance[2];
  } else if (options.includeSunDisc !== false && frame.showSunDisc > 0.5 && cosTheta >= frame.sunDiscCosHalfAngle - 0.0005) {
    const disc = smoothstep(frame.sunDiscCosHalfAngle - 0.00025, frame.sunDiscCosHalfAngle + 0.00005, cosTheta);
    // Mild limb darkening across the solar disc.
    const limb = 0.65 + 0.35 * smoothstep(frame.sunDiscCosHalfAngle, 1.0, cosTheta);
    const discBoost = 120.0 * disc * limb;
    radR += trR * frame.solarIlluminance[0] * discBoost;
    radG += trG * frame.solarIlluminance[1] * discBoost;
    radB += trB * frame.solarIlluminance[2] * discBoost;
  }

  return [
    Math.max(0, radR * frame.exposure),
    Math.max(0, radG * frame.exposure),
    Math.max(0, radB * frame.exposure)
  ];
}

/** Height-exponential spherical aerial perspective over a finite distance `distanceKm`. */
export function evaluateAerialPerspective(
  frame: HillaireAtmosphereFrame,
  rayDir: Vec3,
  distanceKm: number,
  steps = 8
): AerialPerspectiveSample {
  const d = normalize3(rayDir);
  const dist = Math.max(0, finiteOr(distanceKm, 0));
  if (dist <= 1e-6) return { inscatter: [0, 0, 0], transmittance: [1, 1, 1] };

  const r0 = frame.planetRadiusKm + frame.cameraAltitudeKm;
  const cosTheta = clamp(dot3(d, frame.sunDirection), -1, 1);
  const phaseR = rayleighPhase(cosTheta);
  const phaseM = henyeyGreensteinPhase(cosTheta, frame.miePhaseG);
  const n = Math.max(4, Math.min(32, Math.round(steps)));
  const ds = dist / n;

  let lR = 0;
  let lG = 0;
  let lB = 0;
  let trR = 1;
  let trG = 1;
  let trB = 1;

  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) * ds;
    const px = d[0] * t;
    const py = r0 + d[1] * t;
    const pz = d[2] * t;
    const sampleR = Math.hypot(px, py, pz);
    const h = Math.max(0, sampleR - frame.planetRadiusKm);
    const localMuSun = clamp((px * frame.sunDirection[0] + py * frame.sunDirection[1] + pz * frame.sunDirection[2]) / sampleR, -1, 1);

    const m = mediumSample(h, frame);
    const sunT = evaluateTransmittance(h, localMuSun, frame, 6);
    const ms = evaluateMultiScatterTransfer(h, localMuSun, frame);

    const sR = (m.rayleighS[0] * phaseR + m.mieS[0] * phaseM) * sunT[0] + m.sigmaS[0] * ms[0];
    const sG = (m.rayleighS[1] * phaseR + m.mieS[1] * phaseM) * sunT[1] + m.sigmaS[1] * ms[1];
    const sB = (m.rayleighS[2] * phaseR + m.mieS[2] * phaseM) * sunT[2] + m.sigmaS[2] * ms[2];

    const stepTrR = Math.exp(-m.sigmaT[0] * ds);
    const stepTrG = Math.exp(-m.sigmaT[1] * ds);
    const stepTrB = Math.exp(-m.sigmaT[2] * ds);

    lR += trR * (m.sigmaT[0] > 1e-6 ? (sR - sR * stepTrR) / m.sigmaT[0] : sR * ds);
    lG += trG * (m.sigmaT[1] > 1e-6 ? (sG - sG * stepTrG) / m.sigmaT[1] : sG * ds);
    lB += trB * (m.sigmaT[2] > 1e-6 ? (sB - sB * stepTrB) / m.sigmaT[2] : sB * ds);

    trR *= stepTrR;
    trG *= stepTrG;
    trB *= stepTrB;
  }

  return {
    inscatter: [
      Math.max(0, lR * frame.solarIlluminance[0] * frame.exposure),
      Math.max(0, lG * frame.solarIlluminance[1] * frame.exposure),
      Math.max(0, lB * frame.solarIlluminance[2] * frame.exposure)
    ],
    transmittance: [clamp(trR, 0, 1), clamp(trG, 0, 1), clamp(trB, 0, 1)]
  };
}

/**
 * Fast Fibonacci-sphere L2 Spherical Harmonics (9 bands) irradiance evaluator for dynamic
 * time-of-day IBL updates without needing a GPU cube capture every frame.
 */
export function evaluateHillaireSkySH(
  frame: HillaireAtmosphereFrame,
  sampleCount = 32
): readonly [Vec3, Vec3, Vec3, Vec3, Vec3, Vec3, Vec3, Vec3, Vec3] {
  const n = Math.max(16, Math.min(128, Math.round(sampleCount)));
  const coeffs: [number, number, number][] = Array.from({ length: 9 }, () => [0, 0, 0]);
  const goldenAngle = PI * (3 - Math.sqrt(5));
  const weight = FOUR_PI / n;

  // Real L2 SH basis constants * Ramamoorthi-Hanrahan irradiance convolution (A_l / pi).
  const c0 = 0.28209479177387814; // Y00 * 1.0
  const c1 = 0.4886025119029199 * (2 / 3); // Y1m * 2/3
  const c2 = 1.0925484305920792 * (1 / 4); // Y2{-2,-1,1} * 1/4
  const c20 = 0.31539156525252005 * (1 / 4); // Y20 * 1/4
  const c22 = 0.5462742152960396 * (1 / 4); // Y22 * 1/4

  for (let i = 0; i < n; i++) {
    const y = 1 - ((i + 0.5) / n) * 2;
    const rad = Math.sqrt(Math.max(0, 1 - y * y));
    const phi = goldenAngle * i;
    const x = Math.cos(phi) * rad;
    const z = Math.sin(phi) * rad;
    // Exclude direct solar disc spike from diffuse SH to avoid ringing; directional sun light covers it.
    const rgb = evaluateHillaireSky(frame, [x, y, z], { steps: 10, includeSunDisc: false });
    const basis = [
      c0,
      c1 * y,
      c1 * z,
      c1 * x,
      c2 * x * y,
      c2 * y * z,
      c20 * (3 * z * z - 1),
      c2 * x * z,
      c22 * (x * x - y * y)
    ];
    for (let k = 0; k < 9; k++) {
      const w = basis[k]! * weight;
      coeffs[k]![0] += rgb[0] * w;
      coeffs[k]![1] += rgb[1] * w;
      coeffs[k]![2] += rgb[2] * w;
    }
  }

  return coeffs as unknown as readonly [Vec3, Vec3, Vec3, Vec3, Vec3, Vec3, Vec3, Vec3, Vec3];
}

/**
 * Evaluate dynamic sun/zenith/horizon radiance, L2 SH, and PMREM mip proxies so dynamic
 * time-of-day updates IBL & directional sun light smoothly every frame.
 */
export function evaluateHillaireLightingProbe(frame: HillaireAtmosphereFrame): HillaireLightingProbe {
  const sunTransmittance = evaluateTransmittance(frame.cameraAltitudeKm, frame.sunDirection[1], frame, 12);
  const sunHorizonFade = smoothstep(-0.06, 0.04, frame.sunDirection[1]);
  const sunRadiance: Vec3 = [
    Math.max(0, frame.solarIlluminance[0] * sunTransmittance[0] * frame.exposure * sunHorizonFade),
    Math.max(0, frame.solarIlluminance[1] * sunTransmittance[1] * frame.exposure * sunHorizonFade),
    Math.max(0, frame.solarIlluminance[2] * sunTransmittance[2] * frame.exposure * sunHorizonFade)
  ];
  const zenithRadiance = evaluateHillaireSky(frame, [0, 1, 0], { steps: 12, includeSunDisc: false });
  const groundBounceRadiance = evaluateHillaireSky(frame, [0, -1, 0], { steps: 8, includeSunDisc: false });

  // Azimuth-averaged horizon radiance (8 samples at +2.5 deg above horizon).
  let hR = 0;
  let hG = 0;
  let hB = 0;
  const horizonSamples = 8;
  const elev = 0.0436;
  const horiz = Math.cos(elev);
  for (let i = 0; i < horizonSamples; i++) {
    const phi = (i / horizonSamples) * 2 * PI;
    const rgb = evaluateHillaireSky(frame, [Math.sin(phi) * horiz, Math.sin(elev), Math.cos(phi) * horiz], {
      steps: 10,
      includeSunDisc: false
    });
    hR += rgb[0];
    hG += rgb[1];
    hB += rgb[2];
  }
  const horizonRadiance: Vec3 = [hR / horizonSamples, hG / horizonSamples, hB / horizonSamples];

  const shL2 = evaluateHillaireSkySH(frame, 32);
  // 5 PMREM mip proxies blending from sharp sky/sun peak (mip 0) toward hemisphere mean (mip 4).
  const hemiMean: Vec3 = [
    (zenithRadiance[0] + horizonRadiance[0] * 2 + groundBounceRadiance[0]) * 0.25,
    (zenithRadiance[1] + horizonRadiance[1] * 2 + groundBounceRadiance[1]) * 0.25,
    (zenithRadiance[2] + horizonRadiance[2] * 2 + groundBounceRadiance[2]) * 0.25
  ];
  const sunSkyPeak = evaluateHillaireSky(frame, [frame.sunDirection[0], Math.max(0.05, frame.sunDirection[1]), frame.sunDirection[2]], {
    steps: 10,
    includeSunDisc: false
  });
  const pmremMipRadiance = [0, 0.25, 0.5, 0.75, 1.0].map((roughness): Vec3 => {
    const mixAmt = roughness * roughness;
    return [
      sunSkyPeak[0] * (1 - mixAmt) + hemiMean[0] * mixAmt,
      sunSkyPeak[1] * (1 - mixAmt) + hemiMean[1] * mixAmt,
      sunSkyPeak[2] * (1 - mixAmt) + hemiMean[2] * mixAmt
    ];
  }) as unknown as readonly [Vec3, Vec3, Vec3, Vec3, Vec3];

  const sunLuma = 0.2126 * sunRadiance[0] + 0.7152 * sunRadiance[1] + 0.0722 * sunRadiance[2];

  return {
    sunDirection: frame.sunDirection,
    sunTransmittance,
    sunRadiance,
    sunColorHex: radianceToHex(sunRadiance),
    sunIntensity: sunLuma,
    zenithRadiance,
    horizonRadiance,
    groundBounceRadiance,
    skyColorHex: radianceToHex(zenithRadiance),
    groundColorHex: radianceToHex(groundBounceRadiance),
    shL2,
    pmremMipRadiance
  };
}

/** Portable uniform bindings shared by WebGL2 and WebGPU Hillaire sky programs. */
export const HILLAIRE_SKY_PORTABLE_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_invViewProj", kind: "mat4" },
  { name: "u_sunDirection", kind: "vec3" },
  { name: "u_planetRadii", kind: "vec4" }, // planetRadiusKm, atmosphereRadiusKm, cameraAltitudeKm, exposure
  { name: "u_rayleigh", kind: "vec4" }, // rgb scattering (km^-1), w scaleHeightKm
  { name: "u_mieScatter", kind: "vec4" }, // rgb scattering (km^-1), w scaleHeightKm
  { name: "u_mieExtinct", kind: "vec4" }, // rgb extinction (km^-1), w phaseG
  { name: "u_ozone", kind: "vec4" }, // rgb absorption (km^-1), w centerAltitudeKm
  { name: "u_ozoneGround", kind: "vec4" }, // rgb groundAlbedo, w ozoneWidthKm
  { name: "u_solar", kind: "vec4" }, // rgb solarIlluminance, w multiScatteringFactor
  { name: "u_discStars", kind: "vec4" } // x discCosHalfAngle, y showSunDisc, z starDensity, w starIntensity
];

const GRADIENT_ONLY_BINDINGS = new Set(GRADIENT_SKY_PORTABLE_BINDINGS.map((binding) => binding.name));

/** The packed background-fog inputs (`u_fog*`, camera, sun colour, background distance) the fogged sky binds. */
export const HILLAIRE_SKY_FOG_PORTABLE_BINDINGS: readonly PortableShaderBinding[] = [
  ...HILLAIRE_SKY_PORTABLE_BINDINGS,
  ...GRADIENT_SKY_FOG_PORTABLE_BINDINGS.filter((binding) => !GRADIENT_ONLY_BINDINGS.has(binding.name))
];

/** Portable bindings of the Hillaire sky program variant (`fog` adds the background-fog inputs). */
export function hillaireSkyPortableBindings(fog = false): readonly PortableShaderBinding[] {
  return fog ? HILLAIRE_SKY_FOG_PORTABLE_BINDINGS : HILLAIRE_SKY_PORTABLE_BINDINGS;
}

export interface HillaireUniformBlock {
  readonly u_sunDirection: readonly [number, number, number];
  readonly u_planetRadii: readonly [number, number, number, number];
  readonly u_rayleigh: readonly [number, number, number, number];
  readonly u_mieScatter: readonly [number, number, number, number];
  readonly u_mieExtinct: readonly [number, number, number, number];
  readonly u_ozone: readonly [number, number, number, number];
  readonly u_ozoneGround: readonly [number, number, number, number];
  readonly u_solar: readonly [number, number, number, number];
  readonly u_discStars: readonly [number, number, number, number];
}

/** Pack a HillaireAtmosphereFrame into GPU uniform vectors for GLSL and WGSL. */
export function packHillaireUniforms(frame: HillaireAtmosphereFrame): HillaireUniformBlock {
  return {
    u_sunDirection: [frame.sunDirection[0], frame.sunDirection[1], frame.sunDirection[2]],
    u_planetRadii: [frame.planetRadiusKm, frame.atmosphereRadiusKm, frame.cameraAltitudeKm, frame.exposure],
    u_rayleigh: [frame.rayleighScattering[0], frame.rayleighScattering[1], frame.rayleighScattering[2], frame.rayleighScaleHeightKm],
    u_mieScatter: [frame.mieScattering[0], frame.mieScattering[1], frame.mieScattering[2], frame.mieScaleHeightKm],
    u_mieExtinct: [frame.mieExtinction[0], frame.mieExtinction[1], frame.mieExtinction[2], frame.miePhaseG],
    u_ozone: [frame.ozoneAbsorption[0], frame.ozoneAbsorption[1], frame.ozoneAbsorption[2], frame.ozoneCenterAltitudeKm],
    u_ozoneGround: [frame.groundAlbedo[0], frame.groundAlbedo[1], frame.groundAlbedo[2], frame.ozoneWidthKm],
    u_solar: [frame.solarIlluminance[0], frame.solarIlluminance[1], frame.solarIlluminance[2], frame.multiScatteringFactor],
    u_discStars: [frame.sunDiscCosHalfAngle, frame.showSunDisc, frame.starDensity, frame.starIntensity]
  };
}

export const HILLAIRE_SHADER_MARKER = "aura3d.hillaire.sky";

/** Reusable GLSL 300 es Hillaire atmosphere core functions (transmittance, multi-scatter, aerial perspective, sky). */
export const HILLAIRE_ATMOSPHERE_GLSL = /* glsl */ `
const float A3D_HIL_PI = 3.141592653589793;
const float A3D_HIL_3_OVER_16PI = 0.05968310365946075;
const float A3D_HIL_1_OVER_4PI = 0.07957747154594767;

float a3dHillaireRayleighPhase(float cosTheta) {
  return A3D_HIL_3_OVER_16PI * (1.0 + cosTheta * cosTheta);
}

float a3dHillaireMiePhase(float cosTheta, float g) {
  float g2 = g * g;
  float denom = max(1e-4, 1.0 + g2 - 2.0 * g * cosTheta);
  return A3D_HIL_1_OVER_4PI * ((1.0 - g2) / (denom * sqrt(denom)));
}

vec2 a3dHillaireRaySphere(float r, float mu, float radius) {
  float disc = r * r * (mu * mu - 1.0) + radius * radius;
  if (disc < 0.0) return vec2(-1.0);
  float s = sqrt(disc);
  return vec2(-r * mu - s, -r * mu + s);
}

void a3dHillaireMedium(
  float h,
  vec4 rayleigh,
  vec4 mieScatter,
  vec4 mieExtinct,
  vec4 ozone,
  float ozoneWidth,
  out vec3 sigmaS,
  out vec3 sigmaT,
  out vec3 rayleighS,
  out vec3 mieS
) {
  float hc = max(h, 0.0);
  float rhoR = exp(-hc / max(rayleigh.w, 1e-3));
  float rhoM = exp(-hc / max(mieScatter.w, 1e-3));
  float rhoO = max(0.0, 1.0 - abs(hc - ozone.w) / max(ozoneWidth, 1e-3));
  rayleighS = rayleigh.xyz * rhoR;
  mieS = mieScatter.xyz * rhoM;
  sigmaS = rayleighS + mieS;
  sigmaT = rayleighS + mieExtinct.xyz * rhoM + ozone.xyz * rhoO;
}

vec3 a3dHillaireTransmittance(
  float altitudeKm,
  float cosZenith,
  vec4 planetRadii,
  vec4 rayleigh,
  vec4 mieScatter,
  vec4 mieExtinct,
  vec4 ozone,
  float ozoneWidth,
  int steps
) {
  float rPlanet = planetRadii.x;
  float rAtm = planetRadii.y;
  float r = rPlanet + max(altitudeKm, 0.001);
  float mu = clamp(cosZenith, -1.0, 1.0);
  vec2 hitGround = a3dHillaireRaySphere(r, mu, rPlanet);
  if (mu < 0.0 && hitGround.x > 0.0) return vec3(0.0);
  vec2 hitAtm = a3dHillaireRaySphere(r, mu, rAtm);
  if (hitAtm.y <= 0.0) return vec3(1.0);
  float tStart = max(0.0, hitAtm.x);
  float tEnd = hitAtm.y;
  float ds = (tEnd - tStart) / float(steps);
  vec3 tau = vec3(0.0);
  for (int i = 0; i < 32; i++) {
    if (i >= steps) break;
    float t = tStart + (float(i) + 0.5) * ds;
    float sr = sqrt(max(rPlanet * rPlanet, r * r + t * t + 2.0 * r * t * mu));
    vec3 sS; vec3 sT; vec3 rS; vec3 mS;
    a3dHillaireMedium(sr - rPlanet, rayleigh, mieScatter, mieExtinct, ozone, ozoneWidth, sS, sT, rS, mS);
    tau += sT * ds;
  }
  return exp(-tau);
}

vec3 a3dHillaireMultiScatter(
  float h,
  float localMuSun,
  vec3 sigmaS,
  vec3 sigmaT,
  vec3 sunT,
  vec3 groundAlbedo,
  float msFactor,
  vec4 planetRadii,
  vec4 rayleigh,
  vec4 mieScatter,
  vec4 mieExtinct,
  vec4 ozone,
  float ozoneWidth
) {
  if (msFactor <= 0.0) return vec3(0.0);
  vec3 albedo = clamp(sigmaS / max(sigmaT, vec3(1e-7)), vec3(0.0), vec3(0.99));
  vec3 zenithT = a3dHillaireTransmittance(h, 0.55, planetRadii, rayleigh, mieScatter, mieExtinct, ozone, ozoneWidth, 6);
  vec3 tauHemi = max(vec3(0.0), -log(max(zenithT, vec3(1e-5))));
  vec3 fMs = clamp(albedo * (vec3(1.0) - exp(-tauHemi * 1.15)) * 0.78, vec3(0.0), vec3(0.9));
  vec3 psiMs = vec3(1.0) / (vec3(1.0) - fMs);
  float nadirW = clamp(0.5 + 0.5 * localMuSun, 0.08, 1.0);
  vec3 groundBounce = groundAlbedo * A3D_HIL_1_OVER_4PI * max(localMuSun, 0.0) * sunT;
  return (sunT * nadirW * A3D_HIL_1_OVER_4PI + groundBounce) * albedo * psiMs * msFactor;
}

void a3dHillaireAerialPerspective(
  vec3 rayDir,
  float distanceKm,
  vec3 sunDir,
  vec4 planetRadii,
  vec4 rayleigh,
  vec4 mieScatter,
  vec4 mieExtinct,
  vec4 ozone,
  vec4 ozoneGround,
  vec4 solar,
  out vec3 outInscatter,
  out vec3 outTransmittance
) {
  vec3 d = normalize(rayDir);
  float r0 = planetRadii.x + planetRadii.z;
  float cosTheta = clamp(dot(d, sunDir), -1.0, 1.0);
  float phaseR = a3dHillaireRayleighPhase(cosTheta);
  float phaseM = a3dHillaireMiePhase(cosTheta, mieExtinct.w);
  float ds = max(distanceKm, 0.0) / 8.0;
  vec3 L = vec3(0.0);
  vec3 tr = vec3(1.0);
  for (int i = 0; i < 8; i++) {
    float t = (float(i) + 0.5) * ds;
    vec3 pos = vec3(d.x * t, r0 + d.y * t, d.z * t);
    float sr = length(pos);
    float h = max(0.0, sr - planetRadii.x);
    float localMuSun = clamp(dot(pos / sr, sunDir), -1.0, 1.0);
    vec3 sS; vec3 sT; vec3 rS; vec3 mS;
    a3dHillaireMedium(h, rayleigh, mieScatter, mieExtinct, ozone, ozoneGround.w, sS, sT, rS, mS);
    vec3 sunT = a3dHillaireTransmittance(h, localMuSun, planetRadii, rayleigh, mieScatter, mieExtinct, ozone, ozoneGround.w, 6);
    vec3 ms = a3dHillaireMultiScatter(h, localMuSun, sS, sT, sunT, ozoneGround.xyz, solar.w, planetRadii, rayleigh, mieScatter, mieExtinct, ozone, ozoneGround.w);
    vec3 S = (rS * phaseR + mS * phaseM) * sunT + sS * ms;
    vec3 stepTr = exp(-sT * ds);
    vec3 SInt = (S - S * stepTr) / max(sT, vec3(1e-6));
    L += tr * SInt;
    tr *= stepTr;
  }
  outInscatter = max(vec3(0.0), L * solar.xyz * planetRadii.w);
  outTransmittance = clamp(tr, vec3(0.0), vec3(1.0));
}

float a3dHillaireStarHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

vec3 a3dHillaireStarfield(vec3 dir, float density, float intensity) {
  if (density <= 0.0 || intensity <= 0.0 || dir.y < 0.0) return vec3(0.0);
  float theta = acos(clamp(dir.y, -1.0, 1.0));
  float phi = atan(dir.z, dir.x);
  vec2 uv = vec2(phi / (2.0 * A3D_HIL_PI) + 0.5, theta / A3D_HIL_PI) * 512.0;
  vec2 cell = floor(uv);
  float h = a3dHillaireStarHash(cell);
  if (h > density * 0.01) return vec3(0.0);
  float d = length((uv - (cell + 0.5)) * 2.0);
  float star = smoothstep(0.55, 0.05, d);
  float mag = 0.25 + 0.75 * a3dHillaireStarHash(cell + 17.0);
  float temp = a3dHillaireStarHash(cell + 53.0);
  vec3 tint = mix(vec3(0.76, 0.86, 1.0), vec3(1.0, 0.91, 0.78), temp);
  return tint * (star * mag * intensity * smoothstep(0.0, 0.18, dir.y));
}
`;

/** Reusable WGSL Hillaire atmosphere core functions (twin of HILLAIRE_ATMOSPHERE_GLSL). */
export const HILLAIRE_ATMOSPHERE_WGSL = /* wgsl */ `
const A3D_HIL_PI: f32 = 3.141592653589793;
const A3D_HIL_3_OVER_16PI: f32 = 0.05968310365946075;
const A3D_HIL_1_OVER_4PI: f32 = 0.07957747154594767;

struct A3dHillaireMediumSample {
  sigmaS: vec3<f32>,
  sigmaT: vec3<f32>,
  rayleighS: vec3<f32>,
  mieS: vec3<f32>,
};

struct A3dAerialPerspective {
  inscatter: vec3<f32>,
  transmittance: vec3<f32>,
};

fn a3dHillaireRayleighPhase(cosTheta: f32) -> f32 {
  return A3D_HIL_3_OVER_16PI * (1.0 + cosTheta * cosTheta);
}

fn a3dHillaireMiePhase(cosTheta: f32, g: f32) -> f32 {
  let g2 = g * g;
  let denom = max(1e-4, 1.0 + g2 - 2.0 * g * cosTheta);
  return A3D_HIL_1_OVER_4PI * ((1.0 - g2) / (denom * sqrt(denom)));
}

fn a3dHillaireRaySphere(r: f32, mu: f32, radius: f32) -> vec2<f32> {
  let disc = r * r * (mu * mu - 1.0) + radius * radius;
  if (disc < 0.0) { return vec2<f32>(-1.0); }
  let s = sqrt(disc);
  return vec2<f32>(-r * mu - s, -r * mu + s);
}

fn a3dHillaireMedium(
  h: f32,
  rayleigh: vec4<f32>,
  mieScatter: vec4<f32>,
  mieExtinct: vec4<f32>,
  ozone: vec4<f32>,
  ozoneWidth: f32
) -> A3dHillaireMediumSample {
  let hc = max(h, 0.0);
  let rhoR = exp(-hc / max(rayleigh.w, 1e-3));
  let rhoM = exp(-hc / max(mieScatter.w, 1e-3));
  let rhoO = max(0.0, 1.0 - abs(hc - ozone.w) / max(ozoneWidth, 1e-3));
  let rS = rayleigh.xyz * rhoR;
  let mS = mieScatter.xyz * rhoM;
  return A3dHillaireMediumSample(rS + mS, rS + mieExtinct.xyz * rhoM + ozone.xyz * rhoO, rS, mS);
}

fn a3dHillaireTransmittance(
  altitudeKm: f32,
  cosZenith: f32,
  planetRadii: vec4<f32>,
  rayleigh: vec4<f32>,
  mieScatter: vec4<f32>,
  mieExtinct: vec4<f32>,
  ozone: vec4<f32>,
  ozoneWidth: f32,
  steps: i32
) -> vec3<f32> {
  let rPlanet = planetRadii.x;
  let rAtm = planetRadii.y;
  let r = rPlanet + max(altitudeKm, 0.001);
  let mu = clamp(cosZenith, -1.0, 1.0);
  let hitGround = a3dHillaireRaySphere(r, mu, rPlanet);
  if (mu < 0.0 && hitGround.x > 0.0) { return vec3<f32>(0.0); }
  let hitAtm = a3dHillaireRaySphere(r, mu, rAtm);
  if (hitAtm.y <= 0.0) { return vec3<f32>(1.0); }
  let tStart = max(0.0, hitAtm.x);
  let tEnd = hitAtm.y;
  let ds = (tEnd - tStart) / f32(steps);
  var tau = vec3<f32>(0.0);
  for (var i = 0; i < 32; i += 1) {
    if (i >= steps) { break; }
    let t = tStart + (f32(i) + 0.5) * ds;
    let sr = sqrt(max(rPlanet * rPlanet, r * r + t * t + 2.0 * r * t * mu));
    let m = a3dHillaireMedium(sr - rPlanet, rayleigh, mieScatter, mieExtinct, ozone, ozoneWidth);
    tau += m.sigmaT * ds;
  }
  return exp(-tau);
}

fn a3dHillaireMultiScatter(
  h: f32,
  localMuSun: f32,
  sigmaS: vec3<f32>,
  sigmaT: vec3<f32>,
  sunT: vec3<f32>,
  groundAlbedo: vec3<f32>,
  msFactor: f32,
  planetRadii: vec4<f32>,
  rayleigh: vec4<f32>,
  mieScatter: vec4<f32>,
  mieExtinct: vec4<f32>,
  ozone: vec4<f32>,
  ozoneWidth: f32
) -> vec3<f32> {
  if (msFactor <= 0.0) { return vec3<f32>(0.0); }
  let albedo = clamp(sigmaS / max(sigmaT, vec3<f32>(1e-7)), vec3<f32>(0.0), vec3<f32>(0.99));
  let zenithT = a3dHillaireTransmittance(h, 0.55, planetRadii, rayleigh, mieScatter, mieExtinct, ozone, ozoneWidth, 6);
  let tauHemi = max(vec3<f32>(0.0), -log(max(zenithT, vec3<f32>(1e-5))));
  let fMs = clamp(albedo * (vec3<f32>(1.0) - exp(-tauHemi * 1.15)) * 0.78, vec3<f32>(0.0), vec3<f32>(0.9));
  let psiMs = vec3<f32>(1.0) / (vec3<f32>(1.0) - fMs);
  let nadirW = clamp(0.5 + 0.5 * localMuSun, 0.08, 1.0);
  let groundBounce = groundAlbedo * A3D_HIL_1_OVER_4PI * max(localMuSun, 0.0) * sunT;
  return (sunT * nadirW * A3D_HIL_1_OVER_4PI + groundBounce) * albedo * psiMs * msFactor;
}

fn a3dHillaireAerialPerspective(
  rayDir: vec3<f32>,
  distanceKm: f32,
  sunDir: vec3<f32>,
  planetRadii: vec4<f32>,
  rayleigh: vec4<f32>,
  mieScatter: vec4<f32>,
  mieExtinct: vec4<f32>,
  ozone: vec4<f32>,
  ozoneGround: vec4<f32>,
  solar: vec4<f32>
) -> A3dAerialPerspective {
  let d = normalize(rayDir);
  let r0 = planetRadii.x + planetRadii.z;
  let cosTheta = clamp(dot(d, sunDir), -1.0, 1.0);
  let phaseR = a3dHillaireRayleighPhase(cosTheta);
  let phaseM = a3dHillaireMiePhase(cosTheta, mieExtinct.w);
  let ds = max(distanceKm, 0.0) / 8.0;
  var L = vec3<f32>(0.0);
  var tr = vec3<f32>(1.0);
  for (var i = 0; i < 8; i += 1) {
    let t = (f32(i) + 0.5) * ds;
    let pos = vec3<f32>(d.x * t, r0 + d.y * t, d.z * t);
    let sr = length(pos);
    let h = max(0.0, sr - planetRadii.x);
    let localMuSun = clamp(dot(pos / sr, sunDir), -1.0, 1.0);
    let m = a3dHillaireMedium(h, rayleigh, mieScatter, mieExtinct, ozone, ozoneGround.w);
    let sunT = a3dHillaireTransmittance(h, localMuSun, planetRadii, rayleigh, mieScatter, mieExtinct, ozone, ozoneGround.w, 6);
    let ms = a3dHillaireMultiScatter(h, localMuSun, m.sigmaS, m.sigmaT, sunT, ozoneGround.xyz, solar.w, planetRadii, rayleigh, mieScatter, mieExtinct, ozone, ozoneGround.w);
    let S = (m.rayleighS * phaseR + m.mieS * phaseM) * sunT + m.sigmaS * ms;
    let stepTr = exp(-m.sigmaT * ds);
    let SInt = (S - S * stepTr) / max(m.sigmaT, vec3<f32>(1e-6));
    L += tr * SInt;
    tr *= stepTr;
  }
  return A3dAerialPerspective(max(vec3<f32>(0.0), L * solar.xyz * planetRadii.w), clamp(tr, vec3<f32>(0.0), vec3<f32>(1.0)));
}

fn a3dHillaireStarHash(p: vec2<f32>) -> f32 {
  return fract(sin(dot(p, vec2<f32>(127.1, 311.7))) * 43758.5453123);
}

fn a3dHillaireStarfield(dir: vec3<f32>, density: f32, intensity: f32) -> vec3<f32> {
  if (density <= 0.0 || intensity <= 0.0 || dir.y < 0.0) { return vec3<f32>(0.0); }
  let theta = acos(clamp(dir.y, -1.0, 1.0));
  let phi = atan2(dir.z, dir.x);
  let uv = vec2<f32>(phi / (2.0 * A3D_HIL_PI) + 0.5, theta / A3D_HIL_PI) * 512.0;
  let cell = floor(uv);
  let h = a3dHillaireStarHash(cell);
  if (h > density * 0.01) { return vec3<f32>(0.0); }
  let d = length((uv - (cell + vec2<f32>(0.5))) * 2.0);
  // Ordered edges for WGSL smoothstep safety.
  let star = 1.0 - smoothstep(0.05, 0.55, d);
  let mag = 0.25 + 0.75 * a3dHillaireStarHash(cell + vec2<f32>(17.0));
  let temp = a3dHillaireStarHash(cell + vec2<f32>(53.0));
  let tint = mix(vec3<f32>(0.76, 0.86, 1.0), vec3<f32>(1.0, 0.91, 0.78), temp);
  return tint * (star * mag * intensity * smoothstep(0.0, 0.18, dir.y));
}
`;

/** Fullscreen far-plane vertex shader for Hillaire sky (GLSL 300 es). */
export function hillaireSkyVertexGlsl(clipZ: number = SKY_STANDARD_CLIP_Z): string {
  return `#version 300 es
// ${HILLAIRE_SHADER_MARKER} vertex
in vec2 a_pos;
out vec2 v_clip;
void main() {
  v_clip = a_pos;
  gl_Position = vec4(a_pos, ${skyClipZLiteral(clipZ)}, 1.0);
}
`;
}

/** Fullscreen Hillaire multi-scattering atmosphere fragment shader (GLSL 300 es). */
export function hillaireSkyFragmentGlsl(options: HillaireShaderOptions = {}): string {
  const steps = Math.max(8, Math.min(48, Math.round(options.steps ?? 16)));
  const tSteps = Math.max(4, Math.min(24, Math.round(options.transmittanceSteps ?? 8)));
  const stars = options.stars !== false;
  const fog = options.fog === true;
  return `#version 300 es
// ${HILLAIRE_SHADER_MARKER} fragment
${fog ? "#define A3D_PRD07_FOG_ENV_UNIFORMS 1\n" : ""}precision highp float;

uniform mat4 u_invViewProj;
uniform vec3 u_sunDirection;
uniform vec4 u_planetRadii;
uniform vec4 u_rayleigh;
uniform vec4 u_mieScatter;
uniform vec4 u_mieExtinct;
uniform vec4 u_ozone;
uniform vec4 u_ozoneGround;
uniform vec4 u_solar;
uniform vec4 u_discStars;

in vec2 v_clip;
layout(location=0) out vec4 o_color;
${fog ? `
// Background fog (PRD-07 §8.4) at u_fogBackgroundDistance; the chunk reuses this program's u_sunDirection.
uniform vec3 u_cameraPosition;
uniform vec3 u_sunColor;
uniform float u_fogBackgroundDistance;
${PRD07_VIEW_DEPTH_FOG_CHUNK_GLSL}` : ""}
${HILLAIRE_ATMOSPHERE_GLSL}

void main() {
  vec4 farW = u_invViewProj * vec4(v_clip, 1.0, 1.0);
  vec4 nearW = u_invViewProj * vec4(v_clip, 0.0, 1.0);
  vec3 d = normalize(farW.xyz / farW.w - nearW.xyz / nearW.w);
  vec3 sunDir = normalize(u_sunDirection);

  float rPlanet = u_planetRadii.x;
  float rAtm = u_planetRadii.y;
  float r0 = rPlanet + u_planetRadii.z;
  float mu = clamp(d.y, -1.0, 1.0);
  float cosTheta = clamp(dot(d, sunDir), -1.0, 1.0);

  vec2 hitAtm = a3dHillaireRaySphere(r0, mu, rAtm);
  if (hitAtm.y <= 0.0) {
    o_color = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  vec2 hitGround = a3dHillaireRaySphere(r0, mu, rPlanet);
  bool hitsGround = mu < 0.0 && hitGround.x > 0.0;
  float tStart = max(0.0, hitAtm.x);
  float tEnd = hitsGround ? min(hitGround.x, hitAtm.y) : hitAtm.y;

  float phaseR = a3dHillaireRayleighPhase(cosTheta);
  float phaseM = a3dHillaireMiePhase(cosTheta, u_mieExtinct.w);

  vec3 L = vec3(0.0);
  vec3 tr = vec3(1.0);
  float prevT = tStart;
  for (int i = 1; i <= ${steps}; i++) {
    float u = float(i) / float(${steps});
    float nextT = tStart + (tEnd - tStart) * (u * u);
    float ds = nextT - prevT;
    float tMid = prevT + ds * 0.5;
    prevT = nextT;

    vec3 pos = vec3(d.x * tMid, r0 + d.y * tMid, d.z * tMid);
    float sr = length(pos);
    float h = max(0.0, sr - rPlanet);
    float localMuSun = clamp(dot(pos / sr, sunDir), -1.0, 1.0);

    vec3 sS; vec3 sT; vec3 rS; vec3 mS;
    a3dHillaireMedium(h, u_rayleigh, u_mieScatter, u_mieExtinct, u_ozone, u_ozoneGround.w, sS, sT, rS, mS);
    vec3 sunT = a3dHillaireTransmittance(h, localMuSun, u_planetRadii, u_rayleigh, u_mieScatter, u_mieExtinct, u_ozone, u_ozoneGround.w, ${tSteps});
    vec3 ms = a3dHillaireMultiScatter(h, localMuSun, sS, sT, sunT, u_ozoneGround.xyz, u_solar.w, u_planetRadii, u_rayleigh, u_mieScatter, u_mieExtinct, u_ozone, u_ozoneGround.w);
    vec3 S = (rS * phaseR + mS * phaseM) * sunT + sS * ms;
    vec3 stepTr = exp(-sT * ds);
    vec3 SInt = (S - S * stepTr) / max(sT, vec3(1e-6));
    L += tr * SInt;
    tr *= stepTr;
  }

  vec3 color = L * u_solar.xyz;
  if (hitsGround) {
    vec3 gp = vec3(d.x * tEnd, r0 + d.y * tEnd, d.z * tEnd);
    float gMuSun = clamp(dot(normalize(gp), sunDir), -1.0, 1.0);
    vec3 gSunT = a3dHillaireTransmittance(0.001, gMuSun, u_planetRadii, u_rayleigh, u_mieScatter, u_mieExtinct, u_ozone, u_ozoneGround.w, ${tSteps});
    float amb = 0.045 * clamp(0.5 + 0.5 * sunDir.y, 0.05, 1.0);
    color += tr * (u_ozoneGround.xyz / A3D_HIL_PI) * (max(gMuSun, 0.0) * gSunT + vec3(amb)) * u_solar.xyz;
  } else {
    if (u_discStars.y > 0.5) {
      float disc = smoothstep(u_discStars.x - 0.00025, u_discStars.x + 0.00005, cosTheta);
      float limb = 0.65 + 0.35 * smoothstep(u_discStars.x, 1.0, cosTheta);
      color += tr * u_solar.xyz * (120.0 * disc * limb);
    }
    ${stars ? "color += tr * a3dHillaireStarfield(d, u_discStars.z, u_discStars.w) / max(u_planetRadii.w, 1e-4);" : ""}
  }

  vec3 exposed = max(vec3(0.0), color * u_planetRadii.w);
${fog ? "  exposed = a3dApplyFog(exposed, u_cameraPosition + d * u_fogBackgroundDistance);\n" : ""}  o_color = vec4(exposed, 1.0);
}
`;
}

/** Native WebGPU (WGSL) Hillaire multi-scattering atmosphere stages (twin of GLSL). */
export function hillaireSkyWgsl(options: HillaireShaderOptions = {}): NativeShaderStages {
  const clipZ = skyClipZLiteral(options.clipZ ?? SKY_STANDARD_CLIP_Z);
  const steps = Math.max(8, Math.min(48, Math.round(options.steps ?? 16)));
  const tSteps = Math.max(4, Math.min(24, Math.round(options.transmittanceSteps ?? 8)));
  const stars = options.stars !== false;
  const fog = options.fog === true;
  const fragment = /* wgsl */ `
// ${HILLAIRE_SHADER_MARKER} fragment
/* @aura3d-bindings */
${HILLAIRE_ATMOSPHERE_WGSL}
${fog ? SKY_FOG_WGSL : ""}

@fragment fn fs_main(@location(0) clip: vec2<f32>) -> @location(0) vec4<f32> {
  let farW = aura.u_invViewProj * vec4<f32>(clip, 1.0, 1.0);
  let nearW = aura.u_invViewProj * vec4<f32>(clip, 0.0, 1.0);
  let d = normalize(farW.xyz / farW.w - nearW.xyz / nearW.w);
  let sunDir = normalize(aura.u_sunDirection);

  let rPlanet = aura.u_planetRadii.x;
  let rAtm = aura.u_planetRadii.y;
  let r0 = rPlanet + aura.u_planetRadii.z;
  let mu = clamp(d.y, -1.0, 1.0);
  let cosTheta = clamp(dot(d, sunDir), -1.0, 1.0);

  let hitAtm = a3dHillaireRaySphere(r0, mu, rAtm);
  if (hitAtm.y <= 0.0) {
    return vec4<f32>(0.0, 0.0, 0.0, 1.0);
  }
  let hitGround = a3dHillaireRaySphere(r0, mu, rPlanet);
  let hitsGround = mu < 0.0 && hitGround.x > 0.0;
  let tStart = max(0.0, hitAtm.x);
  let tEnd = select(hitAtm.y, min(hitGround.x, hitAtm.y), hitsGround);

  let phaseR = a3dHillaireRayleighPhase(cosTheta);
  let phaseM = a3dHillaireMiePhase(cosTheta, aura.u_mieExtinct.w);

  var L = vec3<f32>(0.0);
  var tr = vec3<f32>(1.0);
  var prevT = tStart;
  for (var i = 1; i <= ${steps}; i += 1) {
    let u = f32(i) / f32(${steps});
    let nextT = tStart + (tEnd - tStart) * (u * u);
    let ds = nextT - prevT;
    let tMid = prevT + ds * 0.5;
    prevT = nextT;

    let pos = vec3<f32>(d.x * tMid, r0 + d.y * tMid, d.z * tMid);
    let sr = length(pos);
    let h = max(0.0, sr - rPlanet);
    let localMuSun = clamp(dot(pos / sr, sunDir), -1.0, 1.0);

    let m = a3dHillaireMedium(h, aura.u_rayleigh, aura.u_mieScatter, aura.u_mieExtinct, aura.u_ozone, aura.u_ozoneGround.w);
    let sunT = a3dHillaireTransmittance(h, localMuSun, aura.u_planetRadii, aura.u_rayleigh, aura.u_mieScatter, aura.u_mieExtinct, aura.u_ozone, aura.u_ozoneGround.w, ${tSteps});
    let ms = a3dHillaireMultiScatter(h, localMuSun, m.sigmaS, m.sigmaT, sunT, aura.u_ozoneGround.xyz, aura.u_solar.w, aura.u_planetRadii, aura.u_rayleigh, aura.u_mieScatter, aura.u_mieExtinct, aura.u_ozone, aura.u_ozoneGround.w);
    let S = (m.rayleighS * phaseR + m.mieS * phaseM) * sunT + m.sigmaS * ms;
    let stepTr = exp(-m.sigmaT * ds);
    let SInt = (S - S * stepTr) / max(m.sigmaT, vec3<f32>(1e-6));
    L += tr * SInt;
    tr *= stepTr;
  }

  var color = L * aura.u_solar.xyz;
  if (hitsGround) {
    let gp = vec3<f32>(d.x * tEnd, r0 + d.y * tEnd, d.z * tEnd);
    let gMuSun = clamp(dot(normalize(gp), sunDir), -1.0, 1.0);
    let gSunT = a3dHillaireTransmittance(0.001, gMuSun, aura.u_planetRadii, aura.u_rayleigh, aura.u_mieScatter, aura.u_mieExtinct, aura.u_ozone, aura.u_ozoneGround.w, ${tSteps});
    let amb = 0.045 * clamp(0.5 + 0.5 * sunDir.y, 0.05, 1.0);
    color += tr * (aura.u_ozoneGround.xyz / A3D_HIL_PI) * (max(gMuSun, 0.0) * gSunT + vec3<f32>(amb)) * aura.u_solar.xyz;
  } else {
    if (aura.u_discStars.y > 0.5) {
      let disc = smoothstep(aura.u_discStars.x - 0.00025, aura.u_discStars.x + 0.00005, cosTheta);
      let limb = 0.65 + 0.35 * smoothstep(aura.u_discStars.x, 1.0, cosTheta);
      color += tr * aura.u_solar.xyz * (120.0 * disc * limb);
    }
    ${stars ? "color += tr * a3dHillaireStarfield(d, aura.u_discStars.z, aura.u_discStars.w) / max(aura.u_planetRadii.w, 1e-4);" : ""}
  }

  let exposed = max(vec3<f32>(0.0), color * aura.u_planetRadii.w);
  ${fog ? "return vec4<f32>(skyApplyFog(exposed, d), 1.0);" : "return vec4<f32>(exposed, 1.0);"}
}
`;
  return {
    vertex: skyVertexWgsl(clipZ),
    fragment
  };
}
