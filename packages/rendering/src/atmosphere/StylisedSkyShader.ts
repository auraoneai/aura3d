/**
 * Procedural 24-hour painted cumulus sky shader & texture bakers (dual WebGL2 GLSL ES 3.00 + WebGPU WGSL).
 *
 * Adapted from `patch/stylised-sky` (https://git.patch.gg/patch/stylised-sky.git), MIT License,
 * Copyright (c) 2026 Patch — sky model derived from Eanpa Sky (https://github.com/SkyeShark/Eanpa-Sky),
 * MIT License, Copyright (c) 2026 SkyeShark.
 *
 * Zero external textures or assets: includes 24-hour sun/moon arcs and time-of-day palette ramp,
 * 5 morphable weather states (`clear | fair | overcast | rain | storm`), curved-Earth cumulus raymarching
 * with Mie phase + Beer-Lambert + powder multi-scattering, high cirrus wisps, stars & phased moon,
 * deterministic CPU tiling weather/erosion bakers, and analytical ground cloud shadows.
 */

export const STYLISED_SKY_EARTH_RADIUS = 6371000;

export type StylisedSkyWeather = "clear" | "fair" | "overcast" | "rain" | "storm";

export const STYLISED_SKY_WEATHERS: readonly StylisedSkyWeather[] = [
  "clear",
  "fair",
  "overcast",
  "rain",
  "storm"
] as const;

export type StylisedSkyRgb = readonly [number, number, number];

export interface StylisedSkyTodStop {
  readonly el: number;
  readonly zen: StylisedSkyRgb;
  readonly hor: StylisedSkyRgb;
  readonly sun: StylisedSkyRgb;
  readonly int: number;
  readonly star: number;
}

export interface StylisedSkyPalette {
  readonly zen: StylisedSkyRgb;
  readonly hor: StylisedSkyRgb;
  readonly sun: StylisedSkyRgb;
  readonly int: number;
  readonly star: number;
}

/** Six elevation stops in degrees (Eanpa Sky / Patch 24-hour palette table). */
export const STYLISED_SKY_TOD_TABLE: readonly StylisedSkyTodStop[] = Object.freeze([
  Object.freeze<StylisedSkyTodStop>({ el: -18, zen: [0.01, 0.016, 0.055], hor: [0.03, 0.042, 0.1], sun: [0.55, 0.65, 0.95], int: 0.0, star: 1.0 }),
  Object.freeze<StylisedSkyTodStop>({ el: -6, zen: [0.022, 0.045, 0.115], hor: [0.19, 0.12, 0.19], sun: [1.0, 0.42, 0.22], int: 0.1, star: 0.85 }),
  Object.freeze<StylisedSkyTodStop>({ el: 0, zen: [0.07, 0.13, 0.3], hor: [0.92, 0.42, 0.2], sun: [1.0, 0.48, 0.23], int: 0.55, star: 0.25 }),
  Object.freeze<StylisedSkyTodStop>({ el: 8, zen: [0.14, 0.3, 0.66], hor: [1.0, 0.62, 0.36], sun: [1.0, 0.69, 0.41], int: 1.6, star: 0.0 }),
  Object.freeze<StylisedSkyTodStop>({ el: 30, zen: [0.15, 0.38, 0.82], hor: [0.62, 0.78, 0.92], sun: [1.0, 0.94, 0.86], int: 2.6, star: 0.0 }),
  Object.freeze<StylisedSkyTodStop>({ el: 70, zen: [0.11, 0.35, 0.8], hor: [0.6, 0.76, 0.9], sun: [1.0, 1.0, 1.0], int: 3.0, star: 0.0 })
]);

export interface StylisedSkyWeatherState {
  readonly weatherFloor: number;
  readonly largeA: number;
  readonly finalMul: number;
  readonly height: number;
  readonly start: number;
  readonly wispOn: number;
  readonly wispThreshold: number;
  readonly wispStrength: number;
  readonly wispOpacity: number;
  readonly wispFilament: number;
  readonly wispTint: StylisedSkyRgb;
  readonly sunDim: number;
  readonly cloudRadiance: number;
  readonly grey: number;
  readonly dark: number;
  readonly horMul: number;
  readonly celestial: number;
  readonly rain: number;
  readonly defaultCoverage: number;
}

/** All 5 morphable weather states (derived from Eanpa Sky / Patch weather table). */
export const STYLISED_SKY_WEATHER_PRESETS: Readonly<Record<StylisedSkyWeather, StylisedSkyWeatherState>> = Object.freeze({
  clear: Object.freeze<StylisedSkyWeatherState>({
    weatherFloor: 0,
    largeA: 3.0,
    finalMul: 0.2,
    height: 520,
    start: 700,
    wispOn: 0.3,
    wispThreshold: 0.5,
    wispStrength: 0.85,
    wispOpacity: 1.1,
    wispFilament: 0.92,
    wispTint: [1.02, 0.99, 0.94],
    sunDim: 1,
    cloudRadiance: 1,
    grey: 0,
    dark: 1,
    horMul: 1,
    celestial: 1,
    rain: 0,
    defaultCoverage: 0.14
  }),
  fair: Object.freeze<StylisedSkyWeatherState>({
    weatherFloor: 0,
    largeA: 3.0,
    finalMul: 0.2,
    height: 520,
    start: 700,
    wispOn: 0.2,
    wispThreshold: 0.5,
    wispStrength: 0.7,
    wispOpacity: 1.45,
    wispFilament: 0.18,
    wispTint: [1.0, 0.98, 0.94],
    sunDim: 1,
    cloudRadiance: 1,
    grey: 0,
    dark: 1,
    horMul: 1,
    celestial: 1,
    rain: 0,
    defaultCoverage: 0.42
  }),
  overcast: Object.freeze<StylisedSkyWeatherState>({
    weatherFloor: 0.04,
    largeA: 2.0,
    finalMul: 0.2,
    height: 300,
    start: 620,
    wispOn: 0.9,
    wispThreshold: 0.3,
    wispStrength: 0.9,
    wispOpacity: 0.96,
    wispFilament: 0.05,
    wispTint: [0.66, 0.74, 0.84],
    sunDim: 0.45,
    cloudRadiance: 0.5,
    grey: 0.6,
    dark: 0.62,
    horMul: 0.85,
    celestial: 0.3,
    rain: 0,
    defaultCoverage: 0.86
  }),
  rain: Object.freeze<StylisedSkyWeatherState>({
    weatherFloor: 0.08,
    largeA: 2.0,
    finalMul: 0.26,
    height: 320,
    start: 560,
    wispOn: 0.94,
    wispThreshold: 0.27,
    wispStrength: 0.96,
    wispOpacity: 1.0,
    wispFilament: 0.12,
    wispTint: [0.57, 0.66, 0.78],
    sunDim: 0.3,
    cloudRadiance: 0.65,
    grey: 0.75,
    dark: 0.55,
    horMul: 0.75,
    celestial: 0.15,
    rain: 0.7,
    defaultCoverage: 0.88
  }),
  storm: Object.freeze<StylisedSkyWeatherState>({
    weatherFloor: 0.24,
    largeA: 4.0,
    finalMul: 0.34,
    height: 950,
    start: 550,
    wispOn: 0.52,
    wispThreshold: 0.36,
    wispStrength: 0.88,
    wispOpacity: 1.05,
    wispFilament: 0.32,
    wispTint: [0.53, 0.6, 0.7],
    sunDim: 0.18,
    cloudRadiance: 0.45,
    grey: 0.8,
    dark: 0.42,
    horMul: 0.6,
    celestial: 0.1,
    rain: 1,
    defaultCoverage: 0.78
  })
});

export interface StylisedSkyOptions {
  /** Time of day in hours (0..24, wraps seamlessly). Default 12. */
  readonly hour?: number;
  /** Weather state preset. Default `"fair"`. */
  readonly weather?: StylisedSkyWeather;
  /** Cloud coverage in [0, 1]. Defaults to the selected weather state's `defaultCoverage`. */
  readonly coverage?: number;
  /** Cloud drift wind speed in metres/second. Default 18. */
  readonly windSpeed?: number;
  /** Wind heading in degrees. Default 0. */
  readonly windDirectionDeg?: number;
  /** Macro cloud scale factor (higher = smaller, more numerous puffs). Default 1. */
  readonly cloudScale?: number;
  /** Fine erosion detail scale factor. Default 1. */
  readonly detailScale?: number;
  /** Painterly cel-banding amount in [0, 1] (0 = smooth volumetric, 1 = full painted bands). Default 0.18. */
  readonly paint?: number;
  /** Solar arc azimuth base in radians. Default 1.9. */
  readonly azBase?: number;
  /** Peak noon sun elevation in degrees. Default 62. */
  readonly elMax?: number;
  /** Daylight azimuth span factor. Default 0.32. */
  readonly azSpan?: number;
  /** Optional pre-morphed weather state (overrides `weather` preset numbers). */
  readonly weatherState?: StylisedSkyWeatherState;
}

export interface StylisedSkyCelestialState {
  readonly hour: number;
  readonly sunElevationDeg: number;
  readonly sunDir: StylisedSkyRgb;
  readonly moonDir: StylisedSkyRgb;
  readonly lightDir: StylisedSkyRgb;
  readonly nightFactor: number;
  readonly palette: StylisedSkyPalette;
}

export interface StylisedSkyUniforms {
  /** `[zenithR, zenithG, zenithB, starFade]` */
  readonly skyZenith: readonly [number, number, number, number];
  /** `[horizonR, horizonG, horizonB, celestial]` */
  readonly skyHorizon: readonly [number, number, number, number];
  /** `[sunDirX, sunDirY, sunDirZ, sunDiscIntensity]` */
  readonly skySunDir: readonly [number, number, number, number];
  /** `[moonDirX, moonDirY, moonDirZ, moonNightK]` */
  readonly skyMoonDir: readonly [number, number, number, number];
  /** `[sunColorR, sunColorG, sunColorB, paintAmount]` */
  readonly skySunColor: readonly [number, number, number, number];
  /** `[lightDirX, lightDirY, lightDirZ, greyFactor]` */
  readonly skyLightDir: readonly [number, number, number, number];
  /** `[lightColorR, lightColorG, lightColorB, cloudRadiance]` */
  readonly skyLightColor: readonly [number, number, number, number];
  /** `[ambSkyR, ambSkyG, ambSkyB, lightK]` */
  readonly skyAmbSky: readonly [number, number, number, number];
  /** `[ambGroundR, ambGroundG, ambGroundB, lightMass]` */
  readonly skyAmbGround: readonly [number, number, number, number];
  /** `[largeT, largeA, weatherT, finalMul]` */
  readonly skyCloudA: readonly [number, number, number, number];
  /** `[start, height, wScale, dScale]` */
  readonly skyCloudB: readonly [number, number, number, number];
  /** `[windVelX, windVelZ, evolveRate, fadeDist]` */
  readonly skyWind: readonly [number, number, number, number];
  /** `[wispOn, wispThreshold, wispStrength, wispOpacity]` */
  readonly skyWispA: readonly [number, number, number, number];
  /** `[wispColorR, wispColorG, wispColorB, wispFilament]` */
  readonly skyWispB: readonly [number, number, number, number];
}

export interface StylisedSkyBuildResult {
  readonly weather: StylisedSkyWeather;
  readonly celestial: StylisedSkyCelestialState;
  readonly uniforms: StylisedSkyUniforms;
  readonly fogColor: StylisedSkyRgb;
  readonly rain: number;
  readonly coverage: number;
}

export interface StylisedSkyBakedMap2D {
  readonly width: number;
  readonly height: number;
  readonly format: "rgba8";
  readonly data: Uint8Array;
}

export interface StylisedSkyBakedVolume3D {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly format: "r8";
  readonly data: Uint8Array;
}

const lerp = (a: number, b: number, k: number): number => (k <= 0 ? a : k >= 1 ? b : a + (b - a) * k);
const saturate = (x: number): number => Math.max(0, Math.min(1, x));
const mixRgb = (a: StylisedSkyRgb, b: StylisedSkyRgb, k: number): StylisedSkyRgb => [
  lerp(a[0], b[0], k),
  lerp(a[1], b[1], k),
  lerp(a[2], b[2], k)
];

function normalize3(x: number, y: number, z: number): StylisedSkyRgb {
  const len = Math.hypot(x, y, z);
  return len > 1e-8 ? [x / len, y / len, z / len] : [0, 1, 0];
}

/** Evaluates the 6-stop Eanpa/Patch time-of-day palette at solar elevation `elevationDeg` (degrees). */
export function evaluateStylisedSkyPalette(elevationDeg: number): StylisedSkyPalette {
  const first = STYLISED_SKY_TOD_TABLE[0]!;
  const last = STYLISED_SKY_TOD_TABLE[STYLISED_SKY_TOD_TABLE.length - 1]!;
  if (elevationDeg <= first.el) {
    return { zen: [...first.zen], hor: [...first.hor], sun: [...first.sun], int: first.int, star: first.star };
  }
  if (elevationDeg >= last.el) {
    return { zen: [...last.zen], hor: [...last.hor], sun: [...last.sun], int: last.int, star: last.star };
  }
  for (let i = 0; i < STYLISED_SKY_TOD_TABLE.length - 1; i++) {
    const a = STYLISED_SKY_TOD_TABLE[i]!;
    const b = STYLISED_SKY_TOD_TABLE[i + 1]!;
    if (elevationDeg >= a.el && elevationDeg <= b.el) {
      const k = (elevationDeg - a.el) / (b.el - a.el);
      return {
        zen: mixRgb(a.zen, b.zen, k),
        hor: mixRgb(a.hor, b.hor, k),
        sun: mixRgb(a.sun, b.sun, k),
        int: lerp(a.int, b.int, k),
        star: lerp(a.star, b.star, k)
      };
    }
  }
  const mid = STYLISED_SKY_TOD_TABLE[2]!;
  return { zen: [...mid.zen], hor: [...mid.hor], sun: [...mid.sun], int: mid.int, star: mid.star };
}

function arcAzimuth(hour: number, span: number): number {
  const w = ((hour % 24) + 24) % 24;
  if (w >= 6 && w < 18) return ((w - 12) / 12) * span * Math.PI;
  const n = (w - 18 + 24) % 24;
  return span * Math.PI * 0.5 + (n / 12) * (2 - span) * Math.PI;
}

/** Computes sun/moon directions, elevation, night factor, and palette for any 24-hour clock value. */
export function computeStylisedSkyCelestial(
  hour: number,
  options: { readonly azBase?: number; readonly elMax?: number; readonly azSpan?: number } = {}
): StylisedSkyCelestialState {
  if (typeof hour !== "number" || !Number.isFinite(hour)) {
    throw new RangeError("Stylised sky hour must be a finite number.");
  }
  const h = ((hour % 24) + 24) % 24;
  const azBase = options.azBase ?? 1.9;
  const elMax = options.elMax ?? 62;
  const azSpan = options.azSpan ?? 0.32;

  const dayK = (h - 6) / 12;
  const sunElevationDeg = Math.sin(dayK * Math.PI) * elMax;
  const sunAz = azBase + arcAzimuth(h, azSpan);
  const sunElRad = (sunElevationDeg * Math.PI) / 180;
  const sunDir = normalize3(
    Math.cos(sunElRad) * Math.cos(sunAz),
    Math.sin(sunElRad),
    Math.cos(sunElRad) * Math.sin(sunAz)
  );

  const moonElRad = (Math.sin(((h + 6) / 12) * Math.PI) * 48 * Math.PI) / 180;
  const moonAz = azBase + arcAzimuth(h + 12, azSpan);
  const moonDir = normalize3(
    Math.cos(moonElRad) * Math.cos(moonAz),
    Math.sin(moonElRad),
    Math.cos(moonElRad) * Math.sin(moonAz)
  );

  const nightFactor = saturate((-sunElevationDeg - 2) / 8);
  const palette = evaluateStylisedSkyPalette(sunElevationDeg);
  const lightDir = nightFactor > 0.5 ? moonDir : sunDir;

  return { hour: h, sunElevationDeg, sunDir, moonDir, lightDir, nightFactor, palette };
}

function resolveWeatherState(input: StylisedSkyWeather | StylisedSkyWeatherState): StylisedSkyWeatherState {
  if (typeof input === "string") {
    const preset = STYLISED_SKY_WEATHER_PRESETS[input];
    if (!preset) {
      throw new RangeError(`Unsupported stylised sky weather "${input}"; expected one of ${STYLISED_SKY_WEATHERS.join(", ")}.`);
    }
    return preset;
  }
  return input;
}

/** Smoothly morphs between any two weather presets or states with `t` clamped to `[0, 1]`. */
export function morphStylisedSkyWeather(
  from: StylisedSkyWeather | StylisedSkyWeatherState,
  to: StylisedSkyWeather | StylisedSkyWeatherState,
  t: number
): StylisedSkyWeatherState {
  const a = resolveWeatherState(from);
  const b = resolveWeatherState(to);
  const k = saturate(t);
  return {
    weatherFloor: lerp(a.weatherFloor, b.weatherFloor, k),
    largeA: lerp(a.largeA, b.largeA, k),
    finalMul: lerp(a.finalMul, b.finalMul, k),
    height: lerp(a.height, b.height, k),
    start: lerp(a.start, b.start, k),
    wispOn: lerp(a.wispOn, b.wispOn, k),
    wispThreshold: lerp(a.wispThreshold, b.wispThreshold, k),
    wispStrength: lerp(a.wispStrength, b.wispStrength, k),
    wispOpacity: lerp(a.wispOpacity, b.wispOpacity, k),
    wispFilament: lerp(a.wispFilament, b.wispFilament, k),
    wispTint: mixRgb(a.wispTint, b.wispTint, k),
    sunDim: lerp(a.sunDim, b.sunDim, k),
    cloudRadiance: lerp(a.cloudRadiance, b.cloudRadiance, k),
    grey: lerp(a.grey, b.grey, k),
    dark: lerp(a.dark, b.dark, k),
    horMul: lerp(a.horMul, b.horMul, k),
    celestial: lerp(a.celestial, b.celestial, k),
    rain: lerp(a.rain, b.rain, k),
    defaultCoverage: lerp(a.defaultCoverage, b.defaultCoverage, k)
  };
}

function greyedRgb(rgb: StylisedSkyRgb, scale: number, grey: number, dark: number): StylisedSkyRgb {
  const l = (rgb[0] * 0.35 + rgb[1] * 0.5 + rgb[2] * 0.15) * scale;
  return [
    (rgb[0] + (l - rgb[0]) * grey) * dark * scale,
    (rgb[1] + (l - rgb[1]) * grey) * dark * scale,
    (rgb[2] + (l - rgb[2]) * grey) * dark * scale
  ];
}

/** Builds all packed uniforms, celestial directions, and fog colour for `sky.stylised`. */
export function buildStylisedSkyUniforms(options: StylisedSkyOptions = {}): StylisedSkyBuildResult {
  const weather = options.weather ?? "fair";
  const preset = options.weatherState ?? resolveWeatherState(weather);
  const hour = options.hour ?? 12;
  const celestial = computeStylisedSkyCelestial(hour, {
    azBase: options.azBase,
    elMax: options.elMax,
    azSpan: options.azSpan
  });

  const coverageRaw = options.coverage ?? preset.defaultCoverage;
  if (typeof coverageRaw !== "number" || !Number.isFinite(coverageRaw)) {
    throw new RangeError("Stylised sky coverage must be a finite number in [0, 1].");
  }
  const coverage = saturate(coverageRaw);

  const windSpeed = options.windSpeed ?? 18;
  if (typeof windSpeed !== "number" || !Number.isFinite(windSpeed) || windSpeed < 0) {
    throw new RangeError("Stylised sky windSpeed must be a non-negative finite number.");
  }
  const windDirectionDeg = options.windDirectionDeg ?? 0;
  if (typeof windDirectionDeg !== "number" || !Number.isFinite(windDirectionDeg)) {
    throw new RangeError("Stylised sky windDirectionDeg must be finite.");
  }
  const cloudScale = options.cloudScale ?? 1;
  if (typeof cloudScale !== "number" || !Number.isFinite(cloudScale) || cloudScale <= 0) {
    throw new RangeError("Stylised sky cloudScale must be a positive finite number.");
  }
  const detailScale = options.detailScale ?? 1;
  if (typeof detailScale !== "number" || !Number.isFinite(detailScale) || detailScale <= 0) {
    throw new RangeError("Stylised sky detailScale must be a positive finite number.");
  }
  const paint = saturate(options.paint ?? 0.18);

  const pal = celestial.palette;
  const el = celestial.sunElevationDeg;
  const nightK = celestial.nightFactor;
  const g = preset.grey;
  const d = preset.dark;

  const zenith = greyedRgb(pal.zen, 1, g, d);
  const warm = saturate(1 - (el - 2) / 14) * saturate((el + 8) / 8);
  const horizon = greyedRgb(
    [pal.hor[0], pal.hor[1] * (1 - warm * 0.2), pal.hor[2] * (1 - warm * 0.42)],
    preset.horMul,
    g,
    d
  );

  const starFade = pal.star * (1 - saturate(coverage * 1.1 - 0.5)) * (1 - g);
  const sunDiscI = 48 * Math.max(0.02, 1 - g * 0.98);
  const moonUp = saturate(celestial.moonDir[1] / 0.12);
  const moonGain = 0.8 * nightK * moonUp * moonUp * (3 - 2 * moonUp);
  const sunGain = pal.int * 5.4 * (1 - nightK);
  const moonTint: StylisedSkyRgb = [0.45, 0.55, 0.85];
  const warmKey = 1 + warm * 0.9;
  const lightColor: StylisedSkyRgb = [
    Math.pow(pal.sun[0], warmKey) * sunGain + moonTint[0] * moonGain,
    Math.pow(pal.sun[1], warmKey) * sunGain + moonTint[1] * moonGain,
    Math.pow(pal.sun[2], warmKey) * sunGain + moonTint[2] * moonGain
  ];

  const ambDayScale = 0.34 * (0.25 + pal.int * 0.55);
  const ambSky: StylisedSkyRgb = mixRgb(
    [pal.zen[0] * ambDayScale, pal.zen[1] * ambDayScale, pal.zen[2] * ambDayScale],
    [0.04, 0.05, 0.09],
    nightK
  );
  const ambGroundScale = Math.max(0.008, pal.int * 0.05 * (1 - nightK));
  const ambGround: StylisedSkyRgb = [
    pal.hor[0] * ambGroundScale,
    pal.hor[1] * ambGroundScale,
    pal.hor[2] * ambGroundScale
  ];

  const pk = Math.max(pal.sun[0], pal.sun[1], pal.sun[2], 1e-4);
  const wispK = 0.22 + pal.int * 0.34;
  const wispColor: StylisedSkyRgb = [
    lerp(pal.sun[0], pal.sun[0] / pk, 0.62) * wispK * preset.wispTint[0],
    lerp(pal.sun[1], pal.sun[1] / pk, 0.62) * wispK * preset.wispTint[1],
    lerp(pal.sun[2], pal.sun[2] / pk, 0.62) * wispK * preset.wispTint[2]
  ];

  const largeT = 0.82 * (1 - coverage);
  const weatherT = Math.max(preset.weatherFloor, 0.36 * (1 - Math.pow(coverage, 2.5)));
  const some = saturate(coverage / 0.08);
  const finalMul = preset.finalMul * some;
  const wispOn = preset.wispOn * some;

  const windRad = (windDirectionDeg * Math.PI) / 180;
  const windVelX = Math.sin(windRad) * windSpeed;
  const windVelZ = Math.cos(windRad) * windSpeed;
  const evolveRate = windSpeed / 10.3;

  const fogScale = 0.5 + pal.int * 0.12;
  const fogColor: StylisedSkyRgb = [horizon[0] * fogScale, horizon[1] * fogScale, horizon[2] * fogScale];

  return {
    weather,
    celestial,
    fogColor,
    rain: preset.rain,
    coverage,
    uniforms: {
      skyZenith: [zenith[0], zenith[1], zenith[2], starFade],
      skyHorizon: [horizon[0], horizon[1], horizon[2], preset.celestial],
      skySunDir: [celestial.sunDir[0], celestial.sunDir[1], celestial.sunDir[2], sunDiscI],
      skyMoonDir: [celestial.moonDir[0], celestial.moonDir[1], celestial.moonDir[2], nightK],
      skySunColor: [pal.sun[0], pal.sun[1], pal.sun[2], paint],
      skyLightDir: [celestial.lightDir[0], celestial.lightDir[1], celestial.lightDir[2], g],
      skyLightColor: [lightColor[0], lightColor[1], lightColor[2], Math.max(0.1, preset.cloudRadiance)],
      skyAmbSky: [ambSky[0], ambSky[1], ambSky[2], 1.0],
      skyAmbGround: [ambGround[0], ambGround[1], ambGround[2], 0.4],
      skyCloudA: [largeT, preset.largeA, weatherT, finalMul],
      skyCloudB: [preset.start, preset.height, cloudScale, detailScale],
      skyWind: [windVelX, windVelZ, evolveRate, 26000],
      skyWispA: [wispOn, preset.wispThreshold, preset.wispStrength, preset.wispOpacity],
      skyWispB: [wispColor[0], wispColor[1], wispColor[2], preset.wispFilament]
    }
  };
}

/* ------------------------------------------------------------------------- */
/* Deterministic CPU Tiling Weather & Erosion Bakers (zero external assets)   */
/* ------------------------------------------------------------------------- */

function hash2dTile(i: number, j: number, seed: number): number {
  let n = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(seed, 2246822519)) >>> 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function fbm2dTile(u: number, v: number, seed: number, cellsU: number, cellsV = cellsU, octaves = 5): number {
  let val = 0;
  let amp = 0.5;
  let norm = 0;
  let cu = cellsU;
  let cv = cellsV;
  for (let o = 0; o < octaves; o++) {
    const x = u * cu;
    const y = v * cv;
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const sx = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
    const sy = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
    const x0 = ((xi % cu) + cu) % cu;
    const y0 = ((yi % cv) + cv) % cv;
    const x1 = (x0 + 1) % cu;
    const y1 = (y0 + 1) % cv;
    const a = hash2dTile(x0, y0, seed + o);
    const b = hash2dTile(x1, y0, seed + o);
    const c = hash2dTile(x0, y1, seed + o);
    const d = hash2dTile(x1, y1, seed + o);
    const n0 = a + (b - a) * sx;
    const n1 = c + (d - c) * sx;
    val += amp * (n0 + (n1 - n0) * sy);
    norm += amp;
    amp *= 0.55;
    cu *= 2;
    cv *= 2;
  }
  return saturate((val / norm - 0.5) * 1.9 + 0.5);
}

/**
 * Pure-CPU deterministic tiling 2D weather map baker adapted from `patch/stylised-sky`:
 * - `.r`: macro cloud coverage (5-octave tiling fBm, 8 cells)
 * - `.g`: cumulus puff field (5-octave tiling fBm, 32 cells)
 * - `.b`: anisotropic high cirrus streaks (4-octave tiling fBm, 4x48 cells)
 * - `.a`: detail erosion field (3-octave tiling fBm, 16 cells)
 */
export function bakeStylisedSkyWeatherMap(size = 256): StylisedSkyBakedMap2D {
  if (!Number.isInteger(size) || size < 8 || size > 1024) {
    throw new RangeError("Stylised sky weather map size must be an integer in [8, 1024].");
  }
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const k = (y * size + x) * 4;
      data[k] = Math.round(fbm2dTile(u, v, 11, 8, 8, 5) * 255);
      data[k + 1] = Math.round(fbm2dTile(u, v, 137, 32, 32, 5) * 255);
      data[k + 2] = Math.round(fbm2dTile(u, v, 311, 4, 48, 4) * 255);
      data[k + 3] = Math.round(fbm2dTile(u, v, 523, 16, 16, 3) * 255);
    }
  }
  return { width: size, height: size, format: "rgba8", data };
}

/**
 * Pure-CPU deterministic tiling 3D cloud erosion volume baker (3-octave value noise)
 * adapted from `patch/stylised-sky`'s `bakeErosion`.
 */
export function bakeStylisedSkyErosionVolume(size = 32): StylisedSkyBakedVolume3D {
  if (!Number.isInteger(size) || size < 8 || size > 128) {
    throw new RangeError("Stylised sky erosion volume size must be an integer in [8, 128].");
  }
  const lattice = (cells: number, seed: number): Float32Array => {
    const t = new Float32Array(cells * cells * cells);
    let s = seed >>> 0;
    for (let i = 0; i < t.length; i++) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      t[i] = s / 4294967296;
    }
    return t;
  };
  const octaves = [
    { cells: 8, amp: 0.5, t: lattice(8, 987654321) },
    { cells: 16, amp: 0.25, t: lattice(16, 123456789) },
    { cells: 32, amp: 0.125, t: lattice(32, 555555555) }
  ];
  const data = new Uint8Array(size * size * size);
  let k = 0;
  for (let z = 0; z < size; z++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let f = 0;
        for (const { cells, amp, t } of octaves) {
          const fx = (x / size) * cells;
          const fy = (y / size) * cells;
          const fz = (z / size) * cells;
          const ix = Math.floor(fx);
          const iy = Math.floor(fy);
          const iz = Math.floor(fz);
          const dx = fx - ix;
          const dy = fy - iy;
          const dz = fz - iz;
          const sx = dx * dx * (3 - 2 * dx);
          const sy = dy * dy * (3 - 2 * dy);
          const sz = dz * dz * (3 - 2 * dz);
          const x0 = ix % cells;
          const y0 = iy % cells;
          const z0 = iz % cells;
          const x1 = (x0 + 1) % cells;
          const y1 = (y0 + 1) % cells;
          const z1 = (z0 + 1) % cells;
          const at = (a: number, b: number, c: number): number => t[a + cells * (b + cells * c)]!;
          const n00 = at(x0, y0, z0) + (at(x1, y0, z0) - at(x0, y0, z0)) * sx;
          const n10 = at(x0, y1, z0) + (at(x1, y1, z0) - at(x0, y1, z0)) * sx;
          const n01 = at(x0, y0, z1) + (at(x1, y0, z1) - at(x0, y0, z1)) * sx;
          const n11 = at(x0, y1, z1) + (at(x1, y1, z1) - at(x0, y1, z1)) * sx;
          const n0 = n00 + (n10 - n00) * sy;
          const n1 = n01 + (n11 - n01) * sy;
          f += amp * (n0 + (n1 - n0) * sz);
        }
        data[k++] = Math.min(255, Math.round(f * 255));
      }
    }
  }
  return { width: size, height: size, depth: size, format: "r8", data };
}

/* ------------------------------------------------------------------------- */
/* Analytical Ground Cloud Shadow Sampler (CPU + reusable GLSL/WGSL)          */
/* ------------------------------------------------------------------------- */

function smoothstepCpu(edge0: number, edge1: number, x: number): number {
  const t = saturate((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Evaluates the analytical ground cloud shadow multiplier in `[0, 1]` at a world position
 * (`1` = clear sky / direct sun, `< 1` = under cloud cover) with zero shadow-map cost.
 */
export function sampleStylisedSkyCloudShadow(
  worldPosition: readonly [number, number, number],
  uniforms: StylisedSkyUniforms,
  timeSeconds = 0,
  shadowStrength = 1
): number {
  const [lx, ly, lz] = uniforms.skyLightDir;
  const [largeT, largeA, weatherT, finalMul] = uniforms.skyCloudA;
  const [start, height, wScale] = uniforms.skyCloudB;
  const [windX, windZ] = uniforms.skyWind;

  const daylight = smoothstepCpu(-0.005, 0.012, ly);
  if (daylight <= 0 || finalMul <= 1e-4 || shadowStrength <= 0) return 1;

  const dy = Math.max(ly, 0.05);
  const midH = start + height * 0.5;
  const rayT = (midH - worldPosition[1]) / dy;
  const qx = worldPosition[0] + lx * rayT - windX * timeSeconds;
  const qz = worldPosition[2] + lz * rayT - windZ * timeSeconds;

  const uv1x = ((qz * wScale * -0.00005) % 1 + 1) % 1;
  const uv1y = ((qx * wScale * -0.00005) % 1 + 1) % 1;
  const lw = Math.min(2, Math.max(0, (fbm2dTile(uv1x, uv1y, 11, 8, 8, 4) - largeT) * largeA));
  if (lw <= 0) return 1;

  const p2x = qx - windZ * timeSeconds * 0.4;
  const p2z = qz + windX * timeSeconds * 0.4;
  const uv2x = (((p2z * wScale * 0.00005 + 0.37) % 1) + 1) % 1;
  const uv2y = (((p2x * wScale * 0.00005 + 0.11) % 1) + 1) % 1;
  const w2 = Math.max(0, fbm2dTile(uv2x, uv2y, 137, 32, 32, 3) - weatherT) / 0.72;
  const ch = 0.5;
  const weather = lw * w2 * smoothstepCpu(0, 0.5, ch) * (1 - smoothstepCpu(0.5, 1, ch));
  const shape = Math.pow(Math.max(weather, 1e-6), 0.3 + 1.5 * smoothstepCpu(0.2, 0.5, ch));
  const mass = lw * finalMul * Math.min(shape * 3.5, 1);
  const od = mass * ((height * 0.75) / dy);
  return 1 - (1 - Math.exp(-od)) * saturate(shadowStrength) * daylight;
}

/** Shared procedural noise + analytical ground cloud shadow chunk for GLSL ES 3.00 materials. */
export const STYLISED_SKY_SHADOW_GLSL = /* glsl */ `
float a3dSkyHash2(vec2 p, float seed) {
  vec3 p3 = fract(vec3(p.xyx + seed * 0.131) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float a3dSkyValue2(vec2 p, float seed) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = a3dSkyHash2(i, seed);
  float b = a3dSkyHash2(i + vec2(1.0, 0.0), seed);
  float c = a3dSkyHash2(i + vec2(0.0, 1.0), seed);
  float d = a3dSkyHash2(i + vec2(1.0, 1.0), seed);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float a3dSkyFbm2(vec2 uv, float seed, vec2 cells, int octaves) {
  float val = 0.0;
  float amp = 0.5;
  float norm = 0.0;
  vec2 p = uv * cells;
  for (int o = 0; o < 5; o++) {
    if (o >= octaves) break;
    val += amp * a3dSkyValue2(p, seed + float(o) * 19.3);
    norm += amp;
    amp *= 0.55;
    p *= 2.0;
  }
  return clamp((val / max(norm, 1e-4) - 0.5) * 1.9 + 0.5, 0.0, 1.0);
}

float a3dStylisedCloudShadow(vec3 worldPos, vec3 lightDir, vec4 cloudA, vec4 cloudB, vec2 windDisp, float strength) {
  float daylight = smoothstep(-0.005, 0.012, lightDir.y);
  if (daylight <= 0.0 || cloudA.w <= 1e-4 || strength <= 0.0) return 1.0;
  float dy = max(lightDir.y, 0.05);
  float midH = cloudB.x + cloudB.y * 0.5;
  vec3 q = worldPos + lightDir * ((midH - worldPos.y) / dy);
  vec2 p1 = q.xz - windDisp;
  float lw = clamp((a3dSkyFbm2(vec2(p1.y, p1.x) * (cloudB.z * -0.00005), 11.0, vec2(8.0), 4) - cloudA.x) * cloudA.y, 0.0, 2.0);
  if (lw <= 0.0) return 1.0;
  vec2 p2 = p1 + vec2(-windDisp.y * 0.4, windDisp.x * 0.4);
  float w2 = max(a3dSkyFbm2(vec2(p2.y, p2.x) * (cloudB.z * 0.00005) + vec2(0.37, 0.11), 137.0, vec2(32.0), 3) - cloudA.z, 0.0) / 0.72;
  float weather = lw * w2 * 0.5;
  float shape = pow(max(weather, 1e-6), 1.8);
  float mass = lw * cloudA.w * min(shape * 3.5, 1.0);
  float od = mass * (cloudB.y * 0.75 / dy);
  return 1.0 - (1.0 - exp(-od)) * clamp(strength, 0.0, 1.0) * daylight;
}
`;

/** Shared procedural noise + analytical ground cloud shadow chunk for WebGPU WGSL materials. */
export const STYLISED_SKY_SHADOW_WGSL = /* wgsl */ `
fn a3dSkyHash2(p: vec2<f32>, seed: f32) -> f32 {
  var p3 = fract(vec3<f32>(p.x + seed * 0.131, p.y + seed * 0.131, p.x + seed * 0.131) * vec3<f32>(0.1031, 0.1030, 0.0973));
  p3 = p3 + dot(p3, p3.yzx + vec3<f32>(33.33));
  return fract((p3.x + p3.y) * p3.z);
}

fn a3dSkyValue2(p: vec2<f32>, seed: f32) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * f * (f * (f * 6.0 - vec2<f32>(15.0)) + vec2<f32>(10.0));
  let a = a3dSkyHash2(i, seed);
  let b = a3dSkyHash2(i + vec2<f32>(1.0, 0.0), seed);
  let c = a3dSkyHash2(i + vec2<f32>(0.0, 1.0), seed);
  let d = a3dSkyHash2(i + vec2<f32>(1.0, 1.0), seed);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn a3dSkyFbm2(uv: vec2<f32>, seed: f32, cells: vec2<f32>, octaves: i32) -> f32 {
  var val = 0.0;
  var amp = 0.5;
  var norm = 0.0;
  var p = uv * cells;
  for (var o = 0; o < 5; o = o + 1) {
    if (o >= octaves) { break; }
    val = val + amp * a3dSkyValue2(p, seed + f32(o) * 19.3);
    norm = norm + amp;
    amp = amp * 0.55;
    p = p * 2.0;
  }
  return clamp((val / max(norm, 1e-4) - 0.5) * 1.9 + 0.5, 0.0, 1.0);
}

fn a3dStylisedCloudShadow(worldPos: vec3<f32>, lightDir: vec3<f32>, cloudA: vec4<f32>, cloudB: vec4<f32>, windDisp: vec2<f32>, strength: f32) -> f32 {
  let daylight = smoothstep(-0.005, 0.012, lightDir.y);
  if (daylight <= 0.0 || cloudA.w <= 1e-4 || strength <= 0.0) { return 1.0; }
  let dy = max(lightDir.y, 0.05);
  let midH = cloudB.x + cloudB.y * 0.5;
  let q = worldPos + lightDir * ((midH - worldPos.y) / dy);
  let p1 = q.xz - windDisp;
  let lw = clamp((a3dSkyFbm2(vec2<f32>(p1.y, p1.x) * (cloudB.z * -0.00005), 11.0, vec2<f32>(8.0), 4) - cloudA.x) * cloudA.y, 0.0, 2.0);
  if (lw <= 0.0) { return 1.0; }
  let p2 = p1 + vec2<f32>(-windDisp.y * 0.4, windDisp.x * 0.4);
  let w2 = max(a3dSkyFbm2(vec2<f32>(p2.y, p2.x) * (cloudB.z * 0.00005) + vec2<f32>(0.37, 0.11), 137.0, vec2<f32>(32.0), 3) - cloudA.z, 0.0) / 0.72;
  let weather = lw * w2 * 0.5;
  let shape = pow(max(weather, 1e-6), 1.8);
  let mass = lw * cloudA.w * min(shape * 3.5, 1.0);
  let od = mass * (cloudB.y * 0.75 / dy);
  return 1.0 - (1.0 - exp(-od)) * clamp(strength, 0.0, 1.0) * daylight;
}
`;

/* ------------------------------------------------------------------------- */
/* Dual WebGL2 GLSL ES 3.00 + WebGPU WGSL Sky Dome Shaders                    */
/* ------------------------------------------------------------------------- */

/** GLSL ES 3.00 vertex stage: infinitely camera-centered sky dome pinned to far plane. */
export const STYLISED_SKY_VERTEX_GLSL = /* glsl */ `
out vec3 vSkyDir;

void main() {
  vec3 dir = normalize(position);
  vSkyDir = dir;
  vec3 viewDir = mat3(viewMatrix) * dir;
  vec4 clip = projectionMatrix * vec4(viewDir, 1.0);
  float farZ = projectionMatrix[2][2] >= 0.0 ? 1e-6 : 0.999999;
  gl_Position = vec4(clip.xy, clip.w * farZ, clip.w);
}
`;

/** GLSL ES 3.00 fragment stage: painted 24h cumulus sky (MIT patch/stylised-sky & Eanpa Sky). */
export const STYLISED_SKY_FRAGMENT_GLSL = /* glsl */ `
in vec3 vSkyDir;
out vec4 outColor;

const float R_EARTH = 6371000.0;

${STYLISED_SKY_SHADOW_GLSL}

float a3dSkyHash3(vec3 p) {
  vec3 q = fract(p * 0.1031);
  q += dot(q, q.zyx + 31.32);
  return fract((q.x + q.y) * q.z);
}

float a3dSkyValue3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float n000 = a3dSkyHash3(i);
  float n100 = a3dSkyHash3(i + vec3(1.0, 0.0, 0.0));
  float n010 = a3dSkyHash3(i + vec3(0.0, 1.0, 0.0));
  float n110 = a3dSkyHash3(i + vec3(1.0, 1.0, 0.0));
  float n001 = a3dSkyHash3(i + vec3(0.0, 0.0, 1.0));
  float n101 = a3dSkyHash3(i + vec3(1.0, 0.0, 1.0));
  float n011 = a3dSkyHash3(i + vec3(0.0, 1.0, 1.0));
  float n111 = a3dSkyHash3(i + vec3(1.0, 1.0, 1.0));
  return mix(
    mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
    mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
    u.z
  );
}

float a3dSkyErosion(vec3 p) {
  return 0.5 * a3dSkyValue3(p) + 0.25 * a3dSkyValue3(p * 2.0) + 0.125 * a3dSkyValue3(p * 4.0);
}

float a3dAtmoHeight(vec3 p) {
  return (p.y * (p.y + 2.0 * R_EARTH) + p.x * p.x + p.z * p.z) / (length(vec3(p.x, p.y + R_EARTH, p.z)) + R_EARTH);
}

float a3dShellFar(vec3 org, vec3 dir, float s) {
  float ocy = org.y + R_EARTH;
  float b = dot(dir, vec3(org.x, ocy, org.z)) * 2.0;
  float c = org.x * org.x + org.z * org.z + (org.y - s) * (org.y + s + 2.0 * R_EARTH);
  float disc = max(b * b - c * 4.0, 0.0);
  return (-2.0 * c) / max(b + sqrt(disc), 1e-4);
}

float a3dPhaseMie(float c) {
  float p1 = c + 0.8194068;
  return exp(c * -65.0 - 55.0) * 9.805233e-6
    + exp(p1 * p1 * -83.70334) * 0.1388198
    + exp(c * 7.810083) * 2.054747e-3
    + exp(c * -4.552125e-12) * 2.600563e-2;
}

float a3dCloudMass(vec3 p, float h, vec2 disp) {
  float ch = clamp((h - skyCloudB.x) / max(skyCloudB.y, 1.0), 0.0, 1.0);
  vec2 p1 = p.xz - disp;
  float lw = clamp((a3dSkyFbm2(vec2(p1.y, p1.x) * (skyCloudB.z * -0.00005), 11.0, vec2(8.0), 4) - skyCloudA.x) * skyCloudA.y, 0.0, 2.0);
  if (lw <= 0.0) return 0.0;
  vec2 p2 = p1 + vec2(-disp.y * 0.4, disp.x * 0.4);
  float w2 = max(a3dSkyFbm2(vec2(p2.y, p2.x) * (skyCloudB.z * 0.00005) + vec2(0.37, 0.11), 137.0, vec2(32.0), 3) - skyCloudA.z, 0.0) / 0.72;
  float weather = lw * w2 * smoothstep(0.0, 0.5, ch) * (1.0 - smoothstep(0.5, 1.0, ch));
  float shape = pow(max(weather, 1e-6), 0.3 + 1.5 * smoothstep(0.2, 0.5, ch));
  return lw * skyCloudA.w * min(shape * 3.5, 1.0);
}

vec3 a3dSkyBackground(vec3 dir, float evolve) {
  float upK = pow(clamp(dir.y * 1.35 + 0.02, 0.0, 1.0), 0.82);
  vec3 col = mix(skyHorizon.rgb, skyZenith.rgb, upK);
  if (dir.y < 0.0) {
    col = mix(col, col * 0.45 + skyAmbGround.rgb * 0.85, smoothstep(0.0, -0.35, dir.y));
  }
  vec3 sunDir = normalize(skySunDir.xyz);
  float mu = dot(dir, sunDir);
  col += skySunColor.rgb * pow(max(mu, 0.0), 6.0) * 0.35 * (1.0 - upK);

  if (skyZenith.w > 0.002 && dir.y > 0.0) {
    float ra = evolve * 0.004;
    float cs = cos(ra), sn = sin(ra);
    vec3 d = vec3(dir.x * cs - dir.z * sn, dir.y, dir.x * sn + dir.z * cs) * 190.0;
    vec3 cell = floor(d);
    vec3 f = fract(d) - 0.5;
    vec3 hv = fract(cell * vec3(0.1031, 0.1030, 0.0973));
    hv += dot(hv, vec3(hv.y, hv.z, hv.x) + 33.33);
    float rnd = fract((hv.x + hv.y) * hv.z);
    float bright = smoothstep(0.93, 1.0, rnd) * smoothstep(0.42, 0.0, length(f));
    col += vec3(0.85, 0.92, 1.0) * (bright * bright) * skyZenith.w * 1.8 * smoothstep(0.0, 0.12, dir.y);
  }

  vec3 moonDir = normalize(skyMoonDir.xyz);
  if (moonDir.y > -0.05) {
    float cosA = dot(dir, moonDir);
    if (cosA > 0.9992) {
      float disc = smoothstep(0.99925, 0.99935, cosA);
      vec3 rightAxis = normalize(vec3(moonDir.z, 0.0, -moonDir.x));
      vec3 upAxis = cross(moonDir, rightAxis);
      float lx = dot(dir, rightAxis) / 0.0375;
      float ly = dot(dir, upAxis) / 0.0375;
      float nz = sqrt(max(1.0 - lx * lx - ly * ly, 0.0));
      float seas = a3dSkyFbm2(vec2(lx, ly) * 0.07 + vec2(0.2, 0.6), 11.0, vec2(8.0), 3);
      vec3 n = rightAxis * lx + upAxis * ly - moonDir * nz;
      float lit = max(dot(n, sunDir), 0.04);
      col += vec3(0.82, 0.86, 0.95) * mix(0.55, 1.1, seas) * lit * disc * mix(0.5, 1.15, skyMoonDir.w) * skyHorizon.w;
    }
  }

  float sunDisc = smoothstep(0.99995, 0.999985, mu);
  col += skySunColor.rgb * sunDisc * skySunDir.w * skyHorizon.w;
  col += skySunColor.rgb * pow(max(mu, 0.0), 900.0) * 3.0 * skyHorizon.w;
  col += skySunColor.rgb * pow(max(mu, 0.0), 60.0) * 0.22 * skyHorizon.w;
  return col;
}

void main() {
  vec3 dir = normalize(vSkyDir);
  float evolve = uTime * skyWind.z;
  vec2 disp = skyWind.xy * uTime;
  vec3 bg = a3dSkyBackground(dir, evolve);

  vec4 cloud = vec4(0.0);
  if (dir.y > 0.008) {
    vec3 org = vec3(cameraPosition.x, max(cameraPosition.y, 2.0), cameraPosition.z);
    float fadeDist = skyWind.w;
    float t0 = a3dShellFar(org, dir, skyCloudB.x);
    float t1 = min(a3dShellFar(org, dir, skyCloudB.x + skyCloudB.y), fadeDist * 1.1);
    vec3 col = vec3(0.0);
    float Tr = 1.0;

    if (t0 < fadeDist && skyCloudA.w > 0.0001) {
      const int STEPS = 20;
      const int LIGHT_STEPS = 3;
      float stepS = max(t1 - t0, 0.0) / float(STEPS);
      vec3 lightDir = normalize(skyLightDir.xyz);
      float mu = dot(lightDir, dir);
      float phaseF = a3dPhaseMie(mu);
      float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      float jit = fract(ign + fract(uTime * 0.61803399));
      float t = t0 + stepS * jit;
      vec3 p = org + dir * t;
      float stepL = clamp(skyCloudB.y * 2.2, 380.0, 700.0) / float(LIGHT_STEPS);
      float scatter = mix(0.09, 1.0, 1.0 - smoothstep(0.0, 0.96, mu));
      float peakLight = max(max(skyLightColor.r, skyLightColor.g), max(skyLightColor.b, 0.0001));
      vec3 keyChroma = skyLightColor.rgb / peakLight;

      for (int i = 0; i < STEPS; i++) {
        if (Tr <= 0.01) break;
        float h = a3dAtmoHeight(p);
        float ch = clamp((h - skyCloudB.x) / max(skyCloudB.y, 1.0), 0.0, 1.0);
        vec2 p1 = p.xz - disp;
        float lw = clamp((a3dSkyFbm2(vec2(p1.y, p1.x) * (skyCloudB.z * -0.00005), 11.0, vec2(8.0), 4) - skyCloudA.x) * skyCloudA.y, 0.0, 2.0);
        float density = 0.0;
        if (lw > 0.0) {
          vec2 p2 = p1 + vec2(-disp.y * 0.4, disp.x * 0.4);
          float w2 = max(a3dSkyFbm2(vec2(p2.y, p2.x) * (skyCloudB.z * 0.00005) + vec2(0.37, 0.11), 137.0, vec2(32.0), 3) - skyCloudA.z, 0.0) / 0.72;
          float weather = lw * w2 * smoothstep(0.0, 0.5, ch) * (1.0 - smoothstep(0.5, 1.0, ch));
          if (weather > 0.0005) {
            float shape = pow(max(weather, 1e-6), 0.3 + 1.5 * smoothstep(0.2, 0.5, ch));
            vec3 p3 = vec3(p2.x + evolve * 12.3, p.y, p2.y);
            float den1 = max(shape - a3dSkyErosion(p3 * (skyCloudB.w * 0.006)) * 0.7, 0.0);
            if (den1 > 0.0) {
              float nearK = 1.0 - smoothstep(5000.0, 16000.0, t);
              float fine = mix(0.4375, a3dSkyErosion((p3 + vec3(0.0, evolve * 15.2, 0.0)) * (skyCloudB.w * 0.025)), nearK);
              density = lw * skyCloudA.w * min(max(den1 - fine * 0.2, 0.0) * 5.0, 1.0);
            }
          }
        }
        if (density > 0.0) {
          float od = 0.0;
          for (int li = 0; li < LIGHT_STEPS; li++) {
            vec3 q = p + lightDir * (stepL * (float(li) + 0.5));
            od += a3dCloudMass(q, q.y, disp);
          }
          float tau = stepL * od * skyAmbGround.w;
          float beers = exp(-tau) + exp(-tau * 0.1) * scatter * 0.5 + exp(-tau * 0.02) * scatter * 0.4;
          float powdered = 0.05 + pow(max(min(density * 8.5, 1.0), 1e-6), 0.3 + ch * 5.5) * 1.5;
          float lit = mix(powdered, 1.0, clamp(od * skyAmbGround.w * 0.4, 0.0, 1.0));
          float directGain = beers * phaseF * mix(1.0, lit, skyAmbSky.w);
          vec3 clearAmb = skyAmbSky.rgb * (0.5 + ch * 0.6) + skyAmbGround.rgb * max(1.0 - ch * 2.0, 0.0);
          vec3 ambFlat = mix(clearAmb, vec3(dot(clearAmb, vec3(0.2126, 0.7152, 0.0722))) * keyChroma, skyLightDir.w);
          vec3 amb = ambFlat * mix(1.0, exp(-od * skyAmbGround.w * skyCloudB.y * 0.0042) * 3.4 + 0.3, skyLightDir.w);
          vec3 radiance = (amb + skyLightColor.rgb * directGain * skyHorizon.w) * skyLightColor.w * density;
          float trStep = exp(-density * stepS);
          col += Tr * (radiance - radiance * trStep) / max(density, 1e-6);
          Tr *= trStep;
        }
        p += dir * stepS;
        t += stepS;
      }
    }

    float wispA = 0.0;
    if (skyWispA.x > 0.0001) {
      float hitT = a3dShellFar(org, dir, skyCloudB.x + skyCloudB.y + 1000.0);
      float rangeFade = 1.0 - smoothstep(fadeDist * 0.55, fadeDist * 1.25, hitT);
      vec2 wPos = (org + dir * hitT).xz - disp;
      vec2 warpUv = wPos * 0.000031;
      float warpA = a3dSkyFbm2(warpUv, 11.0, vec2(8.0), 3);
      float warpB = a3dSkyFbm2(warpUv + vec2(0.31, 0.17), 137.0, vec2(8.0), 3);
      vec2 wuv = wPos * 0.00011 + (vec2(warpA, warpB) - 0.45) * 0.07;
      float sheetR = a3dSkyFbm2(wuv, 11.0, vec2(8.0), 3);
      float sheetG = a3dSkyFbm2(wuv, 137.0, vec2(16.0), 3);
      float sheetB = a3dSkyFbm2(wuv, 311.0, vec2(4.0, 48.0), 3);
      float patchMask = a3dSkyFbm2(vec2(wPos.y, wPos.x) * 0.000023 + vec2(0.31, 0.77), 11.0, vec2(8.0), 3);
      float sheet = smoothstep(skyWispA.y, skyWispA.y + 0.34, sheetR * 0.6 + sheetG * 0.4) * smoothstep(0.3, 0.62, patchMask);
      float fibres = smoothstep(0.36, 0.92, sheetB) * smoothstep(0.26, 0.6, patchMask);
      float shapeW = mix(sheet, fibres, smoothstep(0.35, 0.85, skyWispB.w));
      wispA = min(shapeW * skyWispA.x * skyWispA.z * skyWispA.w, 0.88) * rangeFade;
      col += Tr * skyWispB.rgb * wispA * skyLightColor.w;
    }

    float distFade = 1.0 - smoothstep(fadeDist * 0.35, fadeDist, t0);
    float fade = distFade * smoothstep(0.008, 0.06, dir.y);
    float cover = 1.0 - Tr * (1.0 - wispA);
    cloud = vec4(col * fade, cover * fade);
  }

  vec3 cloudRgb = cloud.rgb;
  if (skySunColor.w > 0.001 && cloud.a > 0.001) {
    float l = max(dot(cloudRgb, vec3(0.2126, 0.7152, 0.0722)), 1e-4);
    float bands = floor(pow(l, 0.5) * 7.0 + 0.5) / 7.0;
    cloudRgb = mix(cloudRgb, cloudRgb * ((bands * bands) / l), skySunColor.w);
  }
  outColor = vec4(bg * (1.0 - cloud.a) + cloudRgb, 1.0);
}
`;

/** WebGPU WGSL vertex stage (100% parity twin of `STYLISED_SKY_VERTEX_GLSL`). */
export const STYLISED_SKY_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct SkyVertexOutput {
  @builtin(position) clip: vec4<f32>,
  @location(0) vSkyDir: vec3<f32>,
};

@vertex fn vs_main(@location(0) pos: vec3<f32>) -> SkyVertexOutput {
  let dir = normalize(pos);
  let viewDir = (aura.u_viewMatrix * vec4<f32>(dir, 0.0)).xyz;
  let clip = aura.u_projectionMatrix * vec4<f32>(viewDir, 1.0);
  let depth = select(clip.w * 0.999999, clip.w * 1e-6, a3dZeroToOneProjection);
  var outData: SkyVertexOutput;
  outData.clip = vec4<f32>(clip.xy, depth, clip.w);
  outData.vSkyDir = dir;
  return outData;
}
`;

/** WebGPU WGSL fragment stage (100% parity twin of `STYLISED_SKY_FRAGMENT_GLSL`). */
export const STYLISED_SKY_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
const R_EARTH: f32 = 6371000.0;

${STYLISED_SKY_SHADOW_WGSL}

fn a3dSkyPow(x: f32, y: f32) -> f32 {
  return pow(max(x, 1e-6), y);
}

fn a3dSkyHash3(p: vec3<f32>) -> f32 {
  var q = fract(p * 0.1031);
  q = q + dot(q, q.zyx + vec3<f32>(31.32));
  return fract((q.x + q.y) * q.z);
}

fn a3dSkyValue3(p: vec3<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec3<f32>(3.0) - 2.0 * f);
  let n000 = a3dSkyHash3(i);
  let n100 = a3dSkyHash3(i + vec3<f32>(1.0, 0.0, 0.0));
  let n010 = a3dSkyHash3(i + vec3<f32>(0.0, 1.0, 0.0));
  let n110 = a3dSkyHash3(i + vec3<f32>(1.0, 1.0, 0.0));
  let n001 = a3dSkyHash3(i + vec3<f32>(0.0, 0.0, 1.0));
  let n101 = a3dSkyHash3(i + vec3<f32>(1.0, 0.0, 1.0));
  let n011 = a3dSkyHash3(i + vec3<f32>(0.0, 1.0, 1.0));
  let n111 = a3dSkyHash3(i + vec3<f32>(1.0, 1.0, 1.0));
  return mix(
    mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
    mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
    u.z
  );
}

fn a3dSkyErosion(p: vec3<f32>) -> f32 {
  return 0.5 * a3dSkyValue3(p) + 0.25 * a3dSkyValue3(p * 2.0) + 0.125 * a3dSkyValue3(p * 4.0);
}

fn a3dAtmoHeight(p: vec3<f32>) -> f32 {
  return (p.y * (p.y + 2.0 * R_EARTH) + p.x * p.x + p.z * p.z) / (length(vec3<f32>(p.x, p.y + R_EARTH, p.z)) + R_EARTH);
}

fn a3dShellFar(org: vec3<f32>, dir: vec3<f32>, s: f32) -> f32 {
  let ocy = org.y + R_EARTH;
  let b = dot(dir, vec3<f32>(org.x, ocy, org.z)) * 2.0;
  let c = org.x * org.x + org.z * org.z + (org.y - s) * (org.y + s + 2.0 * R_EARTH);
  let disc = max(b * b - c * 4.0, 0.0);
  return (-2.0 * c) / max(b + sqrt(disc), 1e-4);
}

fn a3dPhaseMie(c: f32) -> f32 {
  let p1 = c + 0.8194068;
  return exp(c * -65.0 - 55.0) * 9.805233e-6
    + exp(p1 * p1 * -83.70334) * 0.1388198
    + exp(c * 7.810083) * 2.054747e-3
    + exp(c * -4.552125e-12) * 2.600563e-2;
}

fn a3dCloudMass(p: vec3<f32>, h: f32, disp: vec2<f32>) -> f32 {
  let ch = clamp((h - aura.u_skyCloudB.x) / max(aura.u_skyCloudB.y, 1.0), 0.0, 1.0);
  let p1 = p.xz - disp;
  let lw = clamp((a3dSkyFbm2(vec2<f32>(p1.y, p1.x) * (aura.u_skyCloudB.z * -0.00005), 11.0, vec2<f32>(8.0), 4) - aura.u_skyCloudA.x) * aura.u_skyCloudA.y, 0.0, 2.0);
  if (lw <= 0.0) { return 0.0; }
  let p2 = p1 + vec2<f32>(-disp.y * 0.4, disp.x * 0.4);
  let w2 = max(a3dSkyFbm2(vec2<f32>(p2.y, p2.x) * (aura.u_skyCloudB.z * 0.00005) + vec2<f32>(0.37, 0.11), 137.0, vec2<f32>(32.0), 3) - aura.u_skyCloudA.z, 0.0) / 0.72;
  let weather = lw * w2 * smoothstep(0.0, 0.5, ch) * (1.0 - smoothstep(0.5, 1.0, ch));
  let shape = a3dSkyPow(weather, 0.3 + 1.5 * smoothstep(0.2, 0.5, ch));
  return lw * aura.u_skyCloudA.w * min(shape * 3.5, 1.0);
}

fn a3dSkyBackground(dir: vec3<f32>, evolve: f32) -> vec3<f32> {
  let upK = a3dSkyPow(clamp(dir.y * 1.35 + 0.02, 0.0, 1.0), 0.82);
  var col = mix(aura.u_skyHorizon.rgb, aura.u_skyZenith.rgb, upK);
  if (dir.y < 0.0) {
    col = mix(col, col * 0.45 + aura.u_skyAmbGround.rgb * 0.85, smoothstep(0.0, -0.35, dir.y));
  }
  let sunDir = normalize(aura.u_skySunDir.xyz);
  let mu = dot(dir, sunDir);
  col = col + aura.u_skySunColor.rgb * a3dSkyPow(max(mu, 0.0), 6.0) * 0.35 * (1.0 - upK);

  if (aura.u_skyZenith.w > 0.002 && dir.y > 0.0) {
    let ra = evolve * 0.004;
    let cs = cos(ra);
    let sn = sin(ra);
    let d = vec3<f32>(dir.x * cs - dir.z * sn, dir.y, dir.x * sn + dir.z * cs) * 190.0;
    let cell = floor(d);
    let f = fract(d) - vec3<f32>(0.5);
    var hv = fract(cell * vec3<f32>(0.1031, 0.1030, 0.0973));
    hv = hv + dot(hv, vec3<f32>(hv.y, hv.z, hv.x) + vec3<f32>(33.33));
    let rnd = fract((hv.x + hv.y) * hv.z);
    let bright = smoothstep(0.93, 1.0, rnd) * smoothstep(0.42, 0.0, length(f));
    col = col + vec3<f32>(0.85, 0.92, 1.0) * (bright * bright) * aura.u_skyZenith.w * 1.8 * smoothstep(0.0, 0.12, dir.y);
  }

  let moonDir = normalize(aura.u_skyMoonDir.xyz);
  if (moonDir.y > -0.05) {
    let cosA = dot(dir, moonDir);
    if (cosA > 0.9992) {
      let disc = smoothstep(0.99925, 0.99935, cosA);
      let rightAxis = normalize(vec3<f32>(moonDir.z, 0.0, -moonDir.x));
      let upAxis = cross(moonDir, rightAxis);
      let lx = dot(dir, rightAxis) / 0.0375;
      let ly = dot(dir, upAxis) / 0.0375;
      let nz = sqrt(max(1.0 - lx * lx - ly * ly, 0.0));
      let seas = a3dSkyFbm2(vec2<f32>(lx, ly) * 0.07 + vec2<f32>(0.2, 0.6), 11.0, vec2<f32>(8.0), 3);
      let n = rightAxis * lx + upAxis * ly - moonDir * nz;
      let lit = max(dot(n, sunDir), 0.04);
      col = col + vec3<f32>(0.82, 0.86, 0.95) * mix(0.55, 1.1, seas) * lit * disc * mix(0.5, 1.15, aura.u_skyMoonDir.w) * aura.u_skyHorizon.w;
    }
  }

  let sunDisc = smoothstep(0.99995, 0.999985, mu);
  col = col + aura.u_skySunColor.rgb * sunDisc * aura.u_skySunDir.w * aura.u_skyHorizon.w;
  col = col + aura.u_skySunColor.rgb * a3dSkyPow(max(mu, 0.0), 900.0) * 3.0 * aura.u_skyHorizon.w;
  col = col + aura.u_skySunColor.rgb * a3dSkyPow(max(mu, 0.0), 60.0) * 0.22 * aura.u_skyHorizon.w;
  return col;
}

@fragment fn fs_main(
  @builtin(position) fragCoord: vec4<f32>,
  @location(0) vSkyDir: vec3<f32>
) -> @location(0) vec4<f32> {
  let dir = normalize(vSkyDir);
  let evolve = aura.u_time * aura.u_skyWind.z;
  let disp = aura.u_skyWind.xy * aura.u_time;
  let bg = a3dSkyBackground(dir, evolve);

  var cloud = vec4<f32>(0.0);
  if (dir.y > 0.008) {
    let org = vec3<f32>(aura.u_cameraPosition.x, max(aura.u_cameraPosition.y, 2.0), aura.u_cameraPosition.z);
    let fadeDist = aura.u_skyWind.w;
    let t0 = a3dShellFar(org, dir, aura.u_skyCloudB.x);
    let t1 = min(a3dShellFar(org, dir, aura.u_skyCloudB.x + aura.u_skyCloudB.y), fadeDist * 1.1);
    var col = vec3<f32>(0.0);
    var Tr = 1.0;

    if (t0 < fadeDist && aura.u_skyCloudA.w > 0.0001) {
      let stepS = max(t1 - t0, 0.0) / 20.0;
      let lightDir = normalize(aura.u_skyLightDir.xyz);
      let mu = dot(lightDir, dir);
      let phaseF = a3dPhaseMie(mu);
      let ign = fract(52.9829189 * fract(dot(fragCoord.xy, vec2<f32>(0.06711056, 0.00583715))));
      let jit = fract(ign + fract(aura.u_time * 0.61803399));
      var t = t0 + stepS * jit;
      var p = org + dir * t;
      let stepL = clamp(aura.u_skyCloudB.y * 2.2, 380.0, 700.0) / 3.0;
      let scatter = mix(0.09, 1.0, 1.0 - smoothstep(0.0, 0.96, mu));
      let peakLight = max(max(aura.u_skyLightColor.r, aura.u_skyLightColor.g), max(aura.u_skyLightColor.b, 0.0001));
      let keyChroma = aura.u_skyLightColor.rgb / peakLight;

      for (var i = 0; i < 20; i = i + 1) {
        if (Tr <= 0.01) { break; }
        let h = a3dAtmoHeight(p);
        let ch = clamp((h - aura.u_skyCloudB.x) / max(aura.u_skyCloudB.y, 1.0), 0.0, 1.0);
        let p1 = p.xz - disp;
        let lw = clamp((a3dSkyFbm2(vec2<f32>(p1.y, p1.x) * (aura.u_skyCloudB.z * -0.00005), 11.0, vec2<f32>(8.0), 4) - aura.u_skyCloudA.x) * aura.u_skyCloudA.y, 0.0, 2.0);
        var density = 0.0;
        if (lw > 0.0) {
          let p2 = p1 + vec2<f32>(-disp.y * 0.4, disp.x * 0.4);
          let w2 = max(a3dSkyFbm2(vec2<f32>(p2.y, p2.x) * (aura.u_skyCloudB.z * 0.00005) + vec2<f32>(0.37, 0.11), 137.0, vec2<f32>(32.0), 3) - aura.u_skyCloudA.z, 0.0) / 0.72;
          let weather = lw * w2 * smoothstep(0.0, 0.5, ch) * (1.0 - smoothstep(0.5, 1.0, ch));
          if (weather > 0.0005) {
            let shape = a3dSkyPow(weather, 0.3 + 1.5 * smoothstep(0.2, 0.5, ch));
            let p3 = vec3<f32>(p2.x + evolve * 12.3, p.y, p2.y);
            let den1 = max(shape - a3dSkyErosion(p3 * (aura.u_skyCloudB.w * 0.006)) * 0.7, 0.0);
            if (den1 > 0.0) {
              let nearK = 1.0 - smoothstep(5000.0, 16000.0, t);
              let fine = mix(0.4375, a3dSkyErosion((p3 + vec3<f32>(0.0, evolve * 15.2, 0.0)) * (aura.u_skyCloudB.w * 0.025)), nearK);
              density = lw * aura.u_skyCloudA.w * min(max(den1 - fine * 0.2, 0.0) * 5.0, 1.0);
            }
          }
        }
        if (density > 0.0) {
          var od = 0.0;
          for (var li = 0; li < 3; li = li + 1) {
            let q = p + lightDir * (stepL * (f32(li) + 0.5));
            od = od + a3dCloudMass(q, q.y, disp);
          }
          let tau = stepL * od * aura.u_skyAmbGround.w;
          let beers = exp(-tau) + exp(-tau * 0.1) * scatter * 0.5 + exp(-tau * 0.02) * scatter * 0.4;
          let powdered = 0.05 + a3dSkyPow(min(density * 8.5, 1.0), 0.3 + ch * 5.5) * 1.5;
          let lit = mix(powdered, 1.0, clamp(od * aura.u_skyAmbGround.w * 0.4, 0.0, 1.0));
          let directGain = beers * phaseF * mix(1.0, lit, aura.u_skyAmbSky.w);
          let clearAmb = aura.u_skyAmbSky.rgb * (0.5 + ch * 0.6) + aura.u_skyAmbGround.rgb * max(1.0 - ch * 2.0, 0.0);
          let ambFlat = mix(clearAmb, vec3<f32>(dot(clearAmb, vec3<f32>(0.2126, 0.7152, 0.0722))) * keyChroma, aura.u_skyLightDir.w);
          let amb = ambFlat * mix(1.0, exp(-od * aura.u_skyAmbGround.w * aura.u_skyCloudB.y * 0.0042) * 3.4 + 0.3, aura.u_skyLightDir.w);
          let radiance = (amb + aura.u_skyLightColor.rgb * directGain * aura.u_skyHorizon.w) * aura.u_skyLightColor.w * density;
          let trStep = exp(-density * stepS);
          col = col + Tr * (radiance - radiance * trStep) / max(density, 1e-6);
          Tr = Tr * trStep;
        }
        p = p + dir * stepS;
        t = t + stepS;
      }
    }

    var wispA = 0.0;
    if (aura.u_skyWispA.x > 0.0001) {
      let hitT = a3dShellFar(org, dir, aura.u_skyCloudB.x + aura.u_skyCloudB.y + 1000.0);
      let rangeFade = 1.0 - smoothstep(fadeDist * 0.55, fadeDist * 1.25, hitT);
      let wPos = (org + dir * hitT).xz - disp;
      let warpUv = wPos * 0.000031;
      let warpA = a3dSkyFbm2(warpUv, 11.0, vec2<f32>(8.0), 3);
      let warpB = a3dSkyFbm2(warpUv + vec2<f32>(0.31, 0.17), 137.0, vec2<f32>(8.0), 3);
      let wuv = wPos * 0.00011 + (vec2<f32>(warpA, warpB) - vec2<f32>(0.45)) * 0.07;
      let sheetR = a3dSkyFbm2(wuv, 11.0, vec2<f32>(8.0), 3);
      let sheetG = a3dSkyFbm2(wuv, 137.0, vec2<f32>(16.0), 3);
      let sheetB = a3dSkyFbm2(wuv, 311.0, vec2<f32>(4.0, 48.0), 3);
      let patchMask = a3dSkyFbm2(vec2<f32>(wPos.y, wPos.x) * 0.000023 + vec2<f32>(0.31, 0.77), 11.0, vec2<f32>(8.0), 3);
      let sheet = smoothstep(aura.u_skyWispA.y, aura.u_skyWispA.y + 0.34, sheetR * 0.6 + sheetG * 0.4) * smoothstep(0.3, 0.62, patchMask);
      let fibres = smoothstep(0.36, 0.92, sheetB) * smoothstep(0.26, 0.6, patchMask);
      let shapeW = mix(sheet, fibres, smoothstep(0.35, 0.85, aura.u_skyWispB.w));
      wispA = min(shapeW * aura.u_skyWispA.x * aura.u_skyWispA.z * aura.u_skyWispA.w, 0.88) * rangeFade;
      col = col + Tr * aura.u_skyWispB.rgb * wispA * aura.u_skyLightColor.w;
    }

    let distFade = 1.0 - smoothstep(fadeDist * 0.35, fadeDist, t0);
    let fade = distFade * smoothstep(0.008, 0.06, dir.y);
    let cover = 1.0 - Tr * (1.0 - wispA);
    cloud = vec4<f32>(col * fade, cover * fade);
  }

  var cloudRgb = cloud.rgb;
  if (aura.u_skySunColor.w > 0.001 && cloud.a > 0.001) {
    let l = max(dot(cloudRgb, vec3<f32>(0.2126, 0.7152, 0.0722)), 1e-4);
    let bands = floor(a3dSkyPow(l, 0.5) * 7.0 + 0.5) / 7.0;
    cloudRgb = mix(cloudRgb, cloudRgb * ((bands * bands) / l), aura.u_skySunColor.w);
  }
  return vec4<f32>(bg * (1.0 - cloud.a) + cloudRgb, 1.0);
}
`;

export const STYLISED_SKY_SHADER_SOURCES = Object.freeze({
  glsl: Object.freeze({
    vertex: STYLISED_SKY_VERTEX_GLSL,
    fragment: STYLISED_SKY_FRAGMENT_GLSL
  }),
  wgsl: Object.freeze({
    vertex: STYLISED_SKY_VERTEX_WGSL,
    fragment: STYLISED_SKY_FRAGMENT_WGSL
  })
});
