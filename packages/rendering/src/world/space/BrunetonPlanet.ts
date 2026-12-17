/**
 * Aura3D 6.4.0 — Bruneton Precomputed Atmospheric Scattering Planets,
 * Cube-Sphere LOD Biomes, Cloud-Deck Shadows, Night-Side City Lights &
 * Shadowed Saturnian Ring Shaders (Dual GLSL ES 3.00 + WebGPU WGSL).
 *
 * Implements Eric Bruneton's ground-to-orbit Rayleigh / Mie / Ozone optical
 * depth transmittance LUT parameterization (`r`, `mu = cos(zenith)`) cleanly
 * from first principles with zero top-level side effects and zero Three.js.
 */

export type BrunetonPlanetPreset = "earth" | "mars" | "saturn" | "titan" | "exoplanet";

export type BrunetonAtmosphereMode = "bruneton" | "fresnel";

export type BrunetonUniformType = "f32" | "i32" | "u32" | "bool" | "vec2" | "vec3" | "vec4";

export interface BrunetonUniformSpec {
  readonly type: BrunetonUniformType;
  readonly value: number | boolean | readonly number[];
}

export interface BrunetonAtmosphereParams {
  /** Planetary surface radius in km (e.g. Earth = 6360 km). */
  readonly bottomRadiusKm: number;
  /** Top of atmosphere radius in km (e.g. Earth = 6420 km). */
  readonly topRadiusKm: number;
  /** Rayleigh scattering coefficients at sea level in km^-1 (RGB). */
  readonly rayleighScatteringKm: readonly [number, number, number];
  /** Rayleigh density scale height in km. */
  readonly rayleighScaleHeightKm: number;
  /** Mie scattering coefficients at sea level in km^-1 (RGB). */
  readonly mieScatteringKm: readonly [number, number, number];
  /** Mie extinction coefficients at sea level in km^-1 (RGB). */
  readonly mieExtinctionKm: readonly [number, number, number];
  /** Mie density scale height in km. */
  readonly mieScaleHeightKm: number;
  /** Cornette-Shanks / Henyey-Greenstein Mie asymmetry g in (-1, 1). */
  readonly miePhaseG: number;
  /** Ozone (absorption) extinction coefficients in km^-1 (RGB). */
  readonly ozoneAbsorptionKm: readonly [number, number, number];
  /** Altitude of peak ozone concentration in km. */
  readonly ozoneCenterKm: number;
  /** Half-width of triangular ozone tent layer in km. */
  readonly ozoneWidthKm: number;
  /** Solar irradiance multiplier. */
  readonly sunIntensity: number;
}

export interface BrunetonRingOptions {
  /** Inner ring radius as a multiple of planet radius (must be > 1.0). */
  readonly inner: number;
  /** Outer ring radius as a multiple of planet radius (must be > inner). */
  readonly outer: number;
  /** Number of major orbital resonance gaps (Cassini, Encke, etc., default 3). */
  readonly divisions?: number;
  /** Base linear RGB ring ice/dust albedo. */
  readonly tint?: readonly [number, number, number];
  /** Peak optical opacity in [0, 1] (default 0.85). */
  readonly opacity?: number;
}

export interface BrunetonPlanetPresetDescriptor {
  readonly preset: BrunetonPlanetPreset;
  readonly atmosphere: BrunetonAtmosphereParams;
  readonly oceanColor: readonly [number, number, number];
  readonly lowlandColor: readonly [number, number, number];
  readonly highlandColor: readonly [number, number, number];
  readonly polarColor: readonly [number, number, number];
  readonly cityLightColor: readonly [number, number, number];
  readonly cloudTint: readonly [number, number, number];
  readonly defaultClouds: number;
  readonly defaultCityLights: number;
  readonly seaLevel: number;
  readonly gasGiantBands: number;
  readonly defaultRings: BrunetonRingOptions | false;
}

export interface BrunetonPlanetOptions {
  readonly preset?: BrunetonPlanetPreset;
  /** World-space planet radius (must be finite and > 0). */
  readonly radius: number;
  /** Atmospheric model: `"bruneton"` (default) or lightweight `"fresnel"`. */
  readonly atmosphere?: BrunetonAtmosphereMode;
  /** Cloud deck coverage in [0, 1] (defaults to preset). */
  readonly clouds?: number;
  /** Night-side city lights intensity in [0, 2] (defaults to preset). */
  readonly cityLights?: number;
  /** Saturnian ring specification or `false` to disable rings. */
  readonly rings?: BrunetonRingOptions | false;
  /** Normalized sun direction vector pointing toward the star. */
  readonly sunDirection?: readonly [number, number, number];
  /** Optional planet center in world coordinates for ring shadow casting. */
  readonly center?: readonly [number, number, number];
}

export interface BrunetonTransmittanceLutOptions {
  /** Number of mu (cos zenith) texels (default 64, >= 4). */
  readonly width?: number;
  /** Number of altitude texels (default 32, >= 4). */
  readonly height?: number;
  /** Numerical quadrature steps along each ray (default 40, >= 8). */
  readonly integrationSteps?: number;
}

export interface BrunetonTransmittanceLut {
  readonly width: number;
  readonly height: number;
  /** RGBA Float32Array of length `width * height * 4` storing RGB transmittance in (0, 1] and alpha = 1. */
  readonly data: Float32Array;
  readonly params: BrunetonAtmosphereParams;
  /** Bilinear O(1) lookup of RGB atmospheric transmittance for `(altitudeKm, cosZenith)`. */
  sample(altitudeKm: number, cosZenith: number): [number, number, number];
}

export interface BrunetonShaderSpec {
  readonly id: "bruneton-planet" | "saturnian-rings";
  readonly glsl: {
    readonly vertex: string;
    readonly fragment: string;
  };
  readonly standaloneGlsl: {
    readonly vertex: string;
    readonly fragment: string;
  };
  readonly wgsl: {
    readonly vertex: string;
    readonly fragment: string;
  };
  readonly uniforms: Readonly<Record<string, BrunetonUniformSpec>>;
  readonly transparent: boolean;
  readonly depthWrite: boolean;
  readonly doubleSided: boolean;
  readonly metadata: Readonly<Record<string, unknown>>;
}

export interface PlanetBiomeSample {
  readonly elevation: number;
  readonly moisture: number;
  readonly latitude: number;
  readonly biome: "ocean" | "coastal" | "temperate" | "alpine" | "polar" | "desert" | "band";
  readonly albedo: readonly [number, number, number];
}

export const BRUNETON_PLANET_PRESETS: Readonly<Record<BrunetonPlanetPreset, BrunetonPlanetPresetDescriptor>> =
  Object.freeze({
    earth: Object.freeze({
      preset: "earth",
      atmosphere: Object.freeze({
        bottomRadiusKm: 6360,
        topRadiusKm: 6420,
        rayleighScatteringKm: Object.freeze([0.005802, 0.013558, 0.0331] as const),
        rayleighScaleHeightKm: 8.0,
        mieScatteringKm: Object.freeze([0.003996, 0.003996, 0.003996] as const),
        mieExtinctionKm: Object.freeze([0.00444, 0.00444, 0.00444] as const),
        mieScaleHeightKm: 1.2,
        miePhaseG: 0.8,
        ozoneAbsorptionKm: Object.freeze([0.00065, 0.001881, 0.000085] as const),
        ozoneCenterKm: 25.0,
        ozoneWidthKm: 15.0,
        sunIntensity: 1.0
      }),
      oceanColor: Object.freeze([0.028, 0.095, 0.24] as const),
      lowlandColor: Object.freeze([0.11, 0.26, 0.09] as const),
      highlandColor: Object.freeze([0.36, 0.31, 0.24] as const),
      polarColor: Object.freeze([0.86, 0.90, 0.94] as const),
      cityLightColor: Object.freeze([1.0, 0.72, 0.34] as const),
      cloudTint: Object.freeze([0.96, 0.97, 0.99] as const),
      defaultClouds: 0.52,
      defaultCityLights: 0.85,
      seaLevel: 0.48,
      gasGiantBands: 0,
      defaultRings: false
    }),
    mars: Object.freeze({
      preset: "mars",
      atmosphere: Object.freeze({
        bottomRadiusKm: 3389.5,
        topRadiusKm: 3440,
        rayleighScatteringKm: Object.freeze([0.0098, 0.0042, 0.0021] as const),
        rayleighScaleHeightKm: 11.1,
        mieScatteringKm: Object.freeze([0.0072, 0.0048, 0.0028] as const),
        mieExtinctionKm: Object.freeze([0.0085, 0.0056, 0.0034] as const),
        mieScaleHeightKm: 3.2,
        miePhaseG: 0.72,
        ozoneAbsorptionKm: Object.freeze([0.00005, 0.00012, 0.00002] as const),
        ozoneCenterKm: 20.0,
        ozoneWidthKm: 10.0,
        sunIntensity: 0.82
      }),
      oceanColor: Object.freeze([0.34, 0.14, 0.07] as const),
      lowlandColor: Object.freeze([0.52, 0.22, 0.11] as const),
      highlandColor: Object.freeze([0.66, 0.34, 0.19] as const),
      polarColor: Object.freeze([0.89, 0.85, 0.82] as const),
      cityLightColor: Object.freeze([1.0, 0.62, 0.28] as const),
      cloudTint: Object.freeze([0.86, 0.64, 0.48] as const),
      defaultClouds: 0.14,
      defaultCityLights: 0.0,
      seaLevel: 0.12,
      gasGiantBands: 0,
      defaultRings: false
    }),
    saturn: Object.freeze({
      preset: "saturn",
      atmosphere: Object.freeze({
        bottomRadiusKm: 58232,
        topRadiusKm: 58680,
        rayleighScatteringKm: Object.freeze([0.0042, 0.0058, 0.0094] as const),
        rayleighScaleHeightKm: 59.5,
        mieScatteringKm: Object.freeze([0.0055, 0.0049, 0.0036] as const),
        mieExtinctionKm: Object.freeze([0.0064, 0.0057, 0.0042] as const),
        mieScaleHeightKm: 18.0,
        miePhaseG: 0.68,
        ozoneAbsorptionKm: Object.freeze([0.00025, 0.00038, 0.00012] as const),
        ozoneCenterKm: 120.0,
        ozoneWidthKm: 60.0,
        sunIntensity: 0.72
      }),
      oceanColor: Object.freeze([0.64, 0.56, 0.40] as const),
      lowlandColor: Object.freeze([0.78, 0.70, 0.52] as const),
      highlandColor: Object.freeze([0.52, 0.45, 0.34] as const),
      polarColor: Object.freeze([0.46, 0.52, 0.56] as const),
      cityLightColor: Object.freeze([0.0, 0.0, 0.0] as const),
      cloudTint: Object.freeze([0.90, 0.84, 0.68] as const),
      defaultClouds: 0.65,
      defaultCityLights: 0.0,
      seaLevel: 0.0,
      gasGiantBands: 1.0,
      defaultRings: Object.freeze({
        inner: 1.24,
        outer: 2.32,
        divisions: 4,
        tint: Object.freeze([0.84, 0.78, 0.66] as const),
        opacity: 0.88
      })
    }),
    titan: Object.freeze({
      preset: "titan",
      atmosphere: Object.freeze({
        bottomRadiusKm: 2574.7,
        topRadiusKm: 2860,
        rayleighScatteringKm: Object.freeze([0.0085, 0.0072, 0.0045] as const),
        rayleighScaleHeightKm: 40.0,
        mieScatteringKm: Object.freeze([0.0115, 0.0088, 0.0038] as const),
        mieExtinctionKm: Object.freeze([0.0138, 0.0106, 0.0052] as const),
        mieScaleHeightKm: 24.0,
        miePhaseG: 0.76,
        ozoneAbsorptionKm: Object.freeze([0.0004, 0.0008, 0.0014] as const),
        ozoneCenterKm: 110.0,
        ozoneWidthKm: 65.0,
        sunIntensity: 0.78
      }),
      oceanColor: Object.freeze([0.16, 0.12, 0.08] as const),
      lowlandColor: Object.freeze([0.58, 0.39, 0.16] as const),
      highlandColor: Object.freeze([0.74, 0.52, 0.22] as const),
      polarColor: Object.freeze([0.68, 0.54, 0.30] as const),
      cityLightColor: Object.freeze([0.95, 0.72, 0.32] as const),
      cloudTint: Object.freeze([0.92, 0.68, 0.30] as const),
      defaultClouds: 0.72,
      defaultCityLights: 0.0,
      seaLevel: 0.34,
      gasGiantBands: 0.2,
      defaultRings: false
    }),
    exoplanet: Object.freeze({
      preset: "exoplanet",
      atmosphere: Object.freeze({
        bottomRadiusKm: 7600,
        topRadiusKm: 7690,
        rayleighScatteringKm: Object.freeze([0.0038, 0.0195, 0.029] as const),
        rayleighScaleHeightKm: 10.5,
        mieScatteringKm: Object.freeze([0.0036, 0.0048, 0.0052] as const),
        mieExtinctionKm: Object.freeze([0.0042, 0.0054, 0.0059] as const),
        mieScaleHeightKm: 2.0,
        miePhaseG: 0.82,
        ozoneAbsorptionKm: Object.freeze([0.0008, 0.0014, 0.00035] as const),
        ozoneCenterKm: 32.0,
        ozoneWidthKm: 18.0,
        sunIntensity: 1.1
      }),
      oceanColor: Object.freeze([0.03, 0.18, 0.24] as const),
      lowlandColor: Object.freeze([0.08, 0.34, 0.28] as const),
      highlandColor: Object.freeze([0.34, 0.22, 0.38] as const),
      polarColor: Object.freeze([0.78, 0.92, 0.96] as const),
      cityLightColor: Object.freeze([0.42, 0.92, 1.0] as const),
      cloudTint: Object.freeze([0.88, 0.96, 1.0] as const),
      defaultClouds: 0.44,
      defaultCityLights: 0.35,
      seaLevel: 0.54,
      gasGiantBands: 0.1,
      defaultRings: Object.freeze({
        inner: 1.35,
        outer: 2.05,
        divisions: 3,
        tint: Object.freeze([0.66, 0.82, 0.92] as const),
        opacity: 0.62
      })
    })
  });

const VALID_PLANET_PRESETS = new Set<string>(Object.keys(BRUNETON_PLANET_PRESETS));

function assertFiniteNumber(value: number, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number.`);
  }
  return value;
}

function assertPositiveFinite(value: number, name: string): number {
  assertFiniteNumber(value, name);
  if (value <= 0) {
    throw new RangeError(`${name} must be positive and finite (got ${value}).`);
  }
  return value;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function validateAtmosphereParams(p: BrunetonAtmosphereParams): void {
  assertPositiveFinite(p.bottomRadiusKm, "atmosphere.bottomRadiusKm");
  assertPositiveFinite(p.topRadiusKm, "atmosphere.topRadiusKm");
  if (p.topRadiusKm <= p.bottomRadiusKm) {
    throw new RangeError("atmosphere.topRadiusKm must exceed atmosphere.bottomRadiusKm.");
  }
  assertPositiveFinite(p.rayleighScaleHeightKm, "atmosphere.rayleighScaleHeightKm");
  assertPositiveFinite(p.mieScaleHeightKm, "atmosphere.mieScaleHeightKm");
  assertFiniteNumber(p.miePhaseG, "atmosphere.miePhaseG");
  if (p.miePhaseG <= -1 || p.miePhaseG >= 1) {
    throw new RangeError("atmosphere.miePhaseG must be strictly inside (-1, 1).");
  }
  assertPositiveFinite(p.ozoneWidthKm, "atmosphere.ozoneWidthKm");
}

function distanceToTopAtmosphereBoundary(r: number, mu: number, topRadius: number): number {
  const disc = Math.max(0, r * r * (mu * mu - 1) + topRadius * topRadius);
  return Math.max(0, -r * mu + Math.sqrt(disc));
}

function rayIntersectsGround(r: number, mu: number, bottomRadius: number): boolean {
  return mu < 0 && r * r * (mu * mu - 1) + bottomRadius * bottomRadius >= 0;
}

/**
 * Evaluates Bruneton ground-to-orbit RGB transmittance `T(r, mu)` via numerical
 * quadrature of Rayleigh, Mie extinction, and triangular Ozone absorption.
 */
export function evaluateBrunetonTransmittance(
  params: BrunetonAtmosphereParams,
  altitudeKm: number,
  cosZenith: number,
  integrationSteps = 40
): [number, number, number] {
  validateAtmosphereParams(params);
  assertFiniteNumber(altitudeKm, "altitudeKm");
  assertFiniteNumber(cosZenith, "cosZenith");
  if (!Number.isInteger(integrationSteps) || integrationSteps < 4) {
    throw new RangeError("integrationSteps must be an integer >= 4.");
  }

  const Rb = params.bottomRadiusKm;
  const Rt = params.topRadiusKm;
  const r = clamp(Rb + altitudeKm, Rb, Rt);
  const mu = clamp(cosZenith, -1, 1);

  if (rayIntersectsGround(r, mu, Rb)) {
    // Grazing below the geometric horizon is attenuated by dense lower limb path.
    const horizonMu = -Math.sqrt(Math.max(0, 1 - (Rb * Rb) / (r * r)));
    const below = clamp((horizonMu - mu) * 8.0, 0, 1);
    const grazing = evaluateBrunetonTransmittance(params, altitudeKm, Math.min(1, horizonMu + 1e-4), integrationSteps);
    const att = Math.exp(-below * 6.0);
    return [grazing[0] * att, grazing[1] * att, grazing[2] * att];
  }

  const dist = distanceToTopAtmosphereBoundary(r, mu, Rt);
  if (dist <= 1e-6) return [1, 1, 1];

  const ds = dist / integrationSteps;
  let odRayleigh = 0;
  let odMie = 0;
  let odOzone = 0;

  for (let i = 0; i < integrationSteps; i += 1) {
    const t = (i + 0.5) * ds;
    const rSample = Math.sqrt(Math.max(Rb * Rb, r * r + t * t + 2 * r * t * mu));
    const h = Math.max(0, rSample - Rb);
    odRayleigh += Math.exp(-h / params.rayleighScaleHeightKm) * ds;
    odMie += Math.exp(-h / params.mieScaleHeightKm) * ds;
    odOzone += Math.max(0, 1 - Math.abs(h - params.ozoneCenterKm) / params.ozoneWidthKm) * ds;
  }

  const out: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c += 1) {
    const tau =
      params.rayleighScatteringKm[c]! * odRayleigh +
      params.mieExtinctionKm[c]! * odMie +
      params.ozoneAbsorptionKm[c]! * odOzone;
    out[c] = clamp(Math.exp(-Math.max(0, tau)), 0, 1);
  }
  return out;
}

/**
 * Precomputes the Bruneton 2D `(mu, r)` ground-to-orbit transmittance LUT with
 * horizon-concentrated non-linear altitude and zenith mapping.
 */
export function bakeBrunetonTransmittanceLut(
  presetOrParams: BrunetonPlanetPreset | BrunetonAtmosphereParams = "earth",
  options: BrunetonTransmittanceLutOptions = {}
): BrunetonTransmittanceLut {
  let params: BrunetonAtmosphereParams;
  if (typeof presetOrParams === "string") {
    if (!VALID_PLANET_PRESETS.has(presetOrParams)) {
      throw new RangeError(
        `bakeBrunetonTransmittanceLut: unknown preset "${presetOrParams}". Expected earth | mars | saturn | titan | exoplanet.`
      );
    }
    params = BRUNETON_PLANET_PRESETS[presetOrParams].atmosphere;
  } else {
    validateAtmosphereParams(presetOrParams);
    params = presetOrParams;
  }

  const width = options.width ?? 64;
  const height = options.height ?? 32;
  const steps = options.integrationSteps ?? 40;
  if (!Number.isInteger(width) || width < 4 || !Number.isInteger(height) || height < 4) {
    throw new RangeError("bakeBrunetonTransmittanceLut: width and height must be integers >= 4.");
  }
  if (!Number.isInteger(steps) || steps < 4) {
    throw new RangeError("bakeBrunetonTransmittanceLut: integrationSteps must be an integer >= 4.");
  }

  const Rb = params.bottomRadiusKm;
  const Rt = params.topRadiusKm;
  const H = Math.sqrt(Math.max(1e-6, Rt * Rt - Rb * Rb));
  const data = new Float32Array(width * height * 4);

  const uvToRMu = (u: number, v: number): [number, number] => {
    const rho = H * v;
    const r = Math.sqrt(rho * rho + Rb * Rb);
    const dMin = Rt - r;
    const dMax = rho + H;
    const d = dMin + u * (dMax - dMin);
    const mu = d <= 1e-6 ? 1.0 : clamp((H * H - rho * rho - d * d) / (2 * r * d), -1, 1);
    return [r, mu];
  };

  const rMuToUv = (rIn: number, muIn: number): [number, number] => {
    const r = clamp(rIn, Rb, Rt);
    const mu = clamp(muIn, -1, 1);
    const rho = Math.sqrt(Math.max(0, r * r - Rb * Rb));
    const v = clamp(rho / H, 0, 1);
    const dMin = Rt - r;
    const dMax = rho + H;
    const d = distanceToTopAtmosphereBoundary(r, mu, Rt);
    const u = dMax > dMin ? clamp((d - dMin) / (dMax - dMin), 0, 1) : 0;
    return [u, v];
  };

  for (let y = 0; y < height; y += 1) {
    const v = (y + 0.5) / height;
    for (let x = 0; x < width; x += 1) {
      const u = (x + 0.5) / width;
      const [r, mu] = uvToRMu(u, v);
      const [tr, tg, tb] = evaluateBrunetonTransmittance(params, r - Rb, mu, steps);
      const idx = (y * width + x) * 4;
      data[idx] = tr;
      data[idx + 1] = tg;
      data[idx + 2] = tb;
      data[idx + 3] = 1.0;
    }
  }

  const sample = (altitudeKm: number, cosZenith: number): [number, number, number] => {
    assertFiniteNumber(altitudeKm, "altitudeKm");
    assertFiniteNumber(cosZenith, "cosZenith");
    const r = clamp(Rb + altitudeKm, Rb, Rt);
    const [u, v] = rMuToUv(r, cosZenith);
    const fx = clamp(u * width - 0.5, 0, width - 1);
    const fy = clamp(v * height - 0.5, 0, height - 1);
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const x1 = Math.min(width - 1, x0 + 1);
    const y1 = Math.min(height - 1, y0 + 1);
    const tx = fx - x0;
    const ty = fy - y0;

    const out: [number, number, number] = [0, 0, 0];
    for (let c = 0; c < 3; c += 1) {
      const i00 = (y0 * width + x0) * 4 + c;
      const i10 = (y0 * width + x1) * 4 + c;
      const i01 = (y1 * width + x0) * 4 + c;
      const i11 = (y1 * width + x1) * 4 + c;
      const top = data[i00]! * (1 - tx) + data[i10]! * tx;
      const bot = data[i01]! * (1 - tx) + data[i11]! * tx;
      out[c] = clamp(top * (1 - ty) + bot * ty, 0, 1);
    }
    return out;
  };

  return Object.freeze({ width, height, data, params, sample });
}

/**
 * Maps a cube-sphere face `(face in 0..5, u in [-1, 1], v in [-1, 1])` onto a
 * low-distortion spherified unit sphere scaled by `radius`.
 */
export function projectCubeFaceToSphere(
  face: 0 | 1 | 2 | 3 | 4 | 5,
  u: number,
  v: number,
  radius = 1
): [number, number, number] {
  if (!Number.isInteger(face) || face < 0 || face > 5) {
    throw new RangeError(`projectCubeFaceToSphere: face must be an integer in 0..5 (got ${face}).`);
  }
  assertFiniteNumber(u, "u");
  assertFiniteNumber(v, "v");
  assertPositiveFinite(radius, "radius");

  let x = 0;
  let y = 0;
  let z = 0;
  switch (face) {
    case 0: x = 1; y = v; z = -u; break;
    case 1: x = -1; y = v; z = u; break;
    case 2: x = u; y = 1; z = -v; break;
    case 3: x = u; y = -1; z = v; break;
    case 4: x = u; y = v; z = 1; break;
    case 5: x = -u; y = v; z = -1; break;
  }
  // Equal-area-approximating spherified cube projection
  const x2 = x * x;
  const y2 = y * y;
  const z2 = z * z;
  const sx = x * Math.sqrt(Math.max(0, 1 - y2 * 0.5 - z2 * 0.5 + (y2 * z2) / 3));
  const sy = y * Math.sqrt(Math.max(0, 1 - z2 * 0.5 - x2 * 0.5 + (z2 * x2) / 3));
  const sz = z * Math.sqrt(Math.max(0, 1 - x2 * 0.5 - y2 * 0.5 + (x2 * y2) / 3));
  const len = Math.hypot(sx, sy, sz) || 1;
  return [(sx / len) * radius, (sy / len) * radius, (sz / len) * radius];
}

function hash31(x: number, y: number, z: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123;
  return s - Math.floor(s);
}

function smoothNoise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const c000 = hash31(ix, iy, iz);
  const c100 = hash31(ix + 1, iy, iz);
  const c010 = hash31(ix, iy + 1, iz);
  const c110 = hash31(ix + 1, iy + 1, iz);
  const c001 = hash31(ix, iy, iz + 1);
  const c101 = hash31(ix + 1, iy, iz + 1);
  const c011 = hash31(ix, iy + 1, iz + 1);
  const c111 = hash31(ix + 1, iy + 1, iz + 1);
  return lerp(
    lerp(lerp(c000, c100, ux), lerp(c010, c110, ux), uy),
    lerp(lerp(c001, c101, ux), lerp(c011, c111, ux), uy),
    uz
  );
}

/** Evaluates CPU procedural planet biome classification & linear albedo at unit normal `dir`. */
export function evaluatePlanetBiome(
  dir: readonly [number, number, number],
  preset: BrunetonPlanetPreset = "earth"
): PlanetBiomeSample {
  if (!VALID_PLANET_PRESETS.has(preset)) {
    throw new RangeError(`evaluatePlanetBiome: unknown preset "${preset}".`);
  }
  const len = Math.hypot(dir[0], dir[1], dir[2]);
  if (!Number.isFinite(len) || len <= 1e-8) {
    throw new RangeError("evaluatePlanetBiome: direction vector must be finite and non-zero.");
  }
  const nx = dir[0] / len;
  const ny = dir[1] / len;
  const nz = dir[2] / len;
  const desc = BRUNETON_PLANET_PRESETS[preset];
  const lat = Math.abs(ny);

  let elev = 0;
  let amp = 0.5;
  let freq = 2.4;
  for (let i = 0; i < 4; i += 1) {
    elev += smoothNoise3(nx * freq, ny * freq, nz * freq) * amp;
    freq *= 2.05;
    amp *= 0.5;
  }
  const moisture = smoothNoise3(nx * 3.8 + 11.4, ny * 3.8 - 4.2, nz * 3.8 + 7.1);

  if (desc.gasGiantBands > 0.5) {
    const band = 0.5 + 0.5 * Math.sin(ny * 18.0 + elev * 3.5);
    const albedo: [number, number, number] = [
      desc.oceanColor[0] + (desc.lowlandColor[0] - desc.oceanColor[0]) * band,
      desc.oceanColor[1] + (desc.lowlandColor[1] - desc.oceanColor[1]) * band,
      desc.oceanColor[2] + (desc.lowlandColor[2] - desc.oceanColor[2]) * band
    ];
    return { elevation: elev, moisture, latitude: lat, biome: "band", albedo };
  }

  if (lat > 0.82 - elev * 0.08) {
    return { elevation: elev, moisture, latitude: lat, biome: "polar", albedo: desc.polarColor };
  }
  if (elev < desc.seaLevel) {
    return { elevation: elev, moisture, latitude: lat, biome: "ocean", albedo: desc.oceanColor };
  }
  if (elev < desc.seaLevel + 0.06) {
    return { elevation: elev, moisture, latitude: lat, biome: "coastal", albedo: desc.lowlandColor };
  }
  if (elev > 0.78) {
    return { elevation: elev, moisture, latitude: lat, biome: "alpine", albedo: desc.highlandColor };
  }
  if (moisture < 0.35 && preset === "mars") {
    return { elevation: elev, moisture, latitude: lat, biome: "desert", albedo: desc.highlandColor };
  }
  return { elevation: elev, moisture, latitude: lat, biome: "temperate", albedo: desc.lowlandColor };
}

function uniformTypeToGlsl(type: BrunetonUniformType): string {
  switch (type) {
    case "f32": return "float";
    case "i32": return "int";
    case "u32": return "uint";
    case "bool": return "bool";
    case "vec2": return "vec2";
    case "vec3": return "vec3";
    case "vec4": return "vec4";
  }
}

function wrapStandaloneGlsl(
  glsl: { readonly vertex: string; readonly fragment: string },
  uniforms: Readonly<Record<string, BrunetonUniformSpec>>
): { readonly vertex: string; readonly fragment: string } {
  const decls = Object.entries(uniforms)
    .map(([name, u]) => `uniform ${uniformTypeToGlsl(u.type)} ${name};`)
    .join("\n");
  const vertPrelude = `#version 300 es
precision highp float;
precision highp int;
in vec3 position;
in vec3 normal;
in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform float uTime;
${decls}
`;
  const fragPrelude = `#version 300 es
precision highp float;
precision highp int;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform float uTime;
${decls}
`;
  return Object.freeze({
    vertex: `${vertPrelude}${glsl.vertex}`,
    fragment: `${fragPrelude}${glsl.fragment}`
  });
}

const PLANET_VERTEX_GLSL = /* glsl */ `
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec3 vLocalDir;
out vec2 vUv;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vWorldNormal = normalize(normalMatrix * normal);
  vLocalDir = normalize(position);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const PLANET_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
struct BrunetonPlanetVertOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalDir: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> BrunetonPlanetVertOut {
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  var out: BrunetonPlanetVertOut;
  out.vWorldPos = world.xyz;
  out.vWorldNormal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.vLocalDir = normalize(a_position);
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}
`;

const PLANET_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalDir;
in vec2 vUv;
out vec4 outColor;

float bpHash31(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}

float bpNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(bpHash31(i + vec3(0.0, 0.0, 0.0)), bpHash31(i + vec3(1.0, 0.0, 0.0)), u.x),
      mix(bpHash31(i + vec3(0.0, 1.0, 0.0)), bpHash31(i + vec3(1.0, 1.0, 0.0)), u.x),
      u.y
    ),
    mix(
      mix(bpHash31(i + vec3(0.0, 0.0, 1.0)), bpHash31(i + vec3(1.0, 0.0, 1.0)), u.x),
      mix(bpHash31(i + vec3(0.0, 1.0, 1.0)), bpHash31(i + vec3(1.0, 1.0, 1.0)), u.x),
      u.y
    ),
    u.z
  );
}

float bpFbm3(vec3 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    s += a * bpNoise3(p);
    p = p * 2.04 + vec3(13.1, 7.7, 5.3);
    a *= 0.5;
  }
  return s;
}

float bpCornetteShanks(float cosTheta, float g) {
  float g2 = g * g;
  float num = 3.0 * (1.0 - g2) * (1.0 + cosTheta * cosTheta);
  float den = 8.0 * 3.14159265 * (2.0 + g2) * pow(max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4), 1.5);
  return num / den;
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(u_sunDirection.xyz);
  vec3 dir = normalize(vLocalDir);

  float lat = abs(dir.y);
  float seaLevel = u_surfaceParams.x;
  float cloudCoverage = u_surfaceParams.y;
  float cityStrength = u_surfaceParams.z;
  float gasBands = u_surfaceParams.w;

  // Procedural cube-sphere multi-biome height + gas giant banding
  float continents = bpFbm3(dir * 2.8);
  float detail = bpFbm3(dir * 11.5);
  float elev = mix(continents, continents * 0.78 + detail * 0.22, 0.75);

  vec3 landColor = mix(u_lowlandColor.rgb, u_highlandColor.rgb, smoothstep(seaLevel + 0.06, 0.84, elev));
  float isLand = smoothstep(seaLevel - 0.02, seaLevel + 0.025, elev);
  vec3 surfaceAlbedo = mix(u_oceanColor.rgb, landColor, isLand);

  if (gasBands > 0.01) {
    float bandWave = 0.5 + 0.5 * sin(dir.y * 20.0 + continents * 4.5 + sin(dir.x * 4.0) * 0.5);
    vec3 banded = mix(u_oceanColor.rgb, u_lowlandColor.rgb, bandWave);
    banded = mix(banded, u_highlandColor.rgb, smoothstep(0.65, 0.95, detail) * 0.45);
    surfaceAlbedo = mix(surfaceAlbedo, banded, gasBands);
    isLand = 0.0;
  }

  float polarMask = smoothstep(0.76 - elev * 0.08, 0.90 - elev * 0.05, lat) * (1.0 - gasBands * 0.7);
  surfaceAlbedo = mix(surfaceAlbedo, u_polarColor.rgb, polarMask);

  // Cloud deck + sun-offset cloud shadow projection onto planetary surface
  vec3 cloudCoord = dir * 4.2 + vec3(uTime * 0.008, 0.0, -uTime * 0.005);
  float cloudNoise = bpFbm3(cloudCoord + vec3(bpFbm3(dir * 2.1) * 0.65));
  float cloudAlpha = smoothstep(1.0 - cloudCoverage * 0.88, 1.0 - cloudCoverage * 0.25, cloudNoise) * clamp(cloudCoverage * 1.4, 0.0, 1.0);
  vec3 shadowSampleDir = normalize(dir + L * 0.024);
  float shadowNoise = bpFbm3(shadowSampleDir * 4.2 + vec3(uTime * 0.008, 0.0, -uTime * 0.005));
  float cloudShadow = 1.0 - smoothstep(1.0 - cloudCoverage * 0.85, 1.0 - cloudCoverage * 0.2, shadowNoise) * clamp(cloudCoverage, 0.0, 1.0) * 0.58;

  // Bruneton-inspired optical depth transmittance along solar ray + view limb
  float ndotl = dot(N, L);
  float ndotv = clamp(dot(N, V), 0.0, 1.0);
  float airmassSun = 1.0 / max(max(ndotl, 0.0) + 0.15 * pow(max(93.885 - acos(clamp(ndotl, -1.0, 1.0)) * 57.29578, 0.1), -1.253), 0.08);
  vec3 opticalDepth = (u_rayleighBeta.rgb * u_atmoScales.x + u_mieBeta.rgb * u_atmoScales.y + u_ozoneBeta.rgb * u_atmoScales.z) * airmassSun;
  vec3 sunTransmittance = exp(-clamp(opticalDepth, vec3(0.0), vec3(12.0)));

  float terminator = clamp((ndotl + 0.16) / 1.16, 0.0, 1.0);
  float wrapSun = smoothstep(-0.14, 0.22, ndotl);

  // Specular glint on liquid ocean
  vec3 H = normalize(L + V);
  float oceanSpec = (1.0 - isLand) * (1.0 - polarMask) * (1.0 - gasBands) * pow(max(dot(N, H), 0.0), 72.0) * wrapSun * 0.65;

  vec3 dayLit = (surfaceAlbedo * terminator * cloudShadow + vec3(oceanSpec)) * sunTransmittance * u_atmoScales.w;
  vec3 cloudLit = u_cloudTint.rgb * clamp((ndotl + 0.22) / 1.22, 0.0, 1.0) * sunTransmittance * u_atmoScales.w;
  vec3 planetColor = mix(dayLit, cloudLit, cloudAlpha * 0.92);

  // Night-side city lights (strictly on dark hemisphere landmass, attenuated by clouds)
  float nightMask = smoothstep(0.06, -0.18, ndotl);
  float cityPattern = smoothstep(0.62, 0.84, bpFbm3(dir * 26.0)) * smoothstep(0.45, 0.78, bpNoise3(dir * 82.0));
  float coastalBoost = smoothstep(seaLevel, seaLevel + 0.16, elev) * (1.0 - smoothstep(seaLevel + 0.20, 0.85, elev));
  vec3 cities = u_cityLightColor.rgb * cityPattern * isLand * (0.45 + 0.55 * coastalBoost) * (1.0 - polarMask) * nightMask * cityStrength * (1.0 - cloudAlpha * 0.7);

  // Bruneton single-scattering limb & Mie halo (or lightweight Fresnel mode)
  float cosTheta = dot(-V, L);
  float rayleighPhase = (3.0 / (16.0 * 3.14159265)) * (1.0 + cosTheta * cosTheta);
  float miePhase = bpCornetteShanks(cosTheta, u_mieBeta.w);
  float limb = pow(1.0 - ndotv, 3.2);
  float atmoMode = u_sunDirection.w;
  vec3 scatter = (u_rayleighBeta.rgb * rayleighPhase * 28.0 + u_mieBeta.rgb * miePhase * 4.5) * limb * clamp(ndotl + 0.35, 0.0, 1.0) * u_atmoScales.w;
  vec3 fresnelRim = normalize(u_rayleighBeta.rgb + vec3(1e-4)) * pow(1.0 - ndotv, 3.5) * clamp(ndotl + 0.32, 0.0, 1.0) * 0.95;
  vec3 atmosphere = mix(fresnelRim, scatter, atmoMode);

  outColor = vec4(max(planetColor + cities + atmosphere, vec3(0.0)), 1.0);
}
`;

const PLANET_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct BrunetonPlanetVertOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalDir: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};

fn bpHash31(p0: vec3<f32>) -> f32 {
  var p = fract(p0 * vec3<f32>(0.1031, 0.1030, 0.0973));
  p = p + vec3<f32>(dot(p, p.yxz + vec3<f32>(33.33)));
  return fract((p.x + p.y) * p.z);
}

fn bpNoise3(p: vec3<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (vec3<f32>(3.0) - 2.0 * f);
  return mix(
    mix(
      mix(bpHash31(i + vec3<f32>(0.0, 0.0, 0.0)), bpHash31(i + vec3<f32>(1.0, 0.0, 0.0)), u.x),
      mix(bpHash31(i + vec3<f32>(0.0, 1.0, 0.0)), bpHash31(i + vec3<f32>(1.0, 1.0, 0.0)), u.x),
      u.y
    ),
    mix(
      mix(bpHash31(i + vec3<f32>(0.0, 0.0, 1.0)), bpHash31(i + vec3<f32>(1.0, 0.0, 1.0)), u.x),
      mix(bpHash31(i + vec3<f32>(0.0, 1.0, 1.0)), bpHash31(i + vec3<f32>(1.0, 1.0, 1.0)), u.x),
      u.y
    ),
    u.z
  );
}

fn bpFbm3(p0: vec3<f32>) -> f32 {
  var p = p0;
  var s = 0.0;
  var a = 0.5;
  for (var i = 0; i < 5; i = i + 1) {
    s = s + a * bpNoise3(p);
    p = p * 2.04 + vec3<f32>(13.1, 7.7, 5.3);
    a = a * 0.5;
  }
  return s;
}

fn bpCornetteShanks(cosTheta: f32, g: f32) -> f32 {
  let g2 = g * g;
  let num = 3.0 * (1.0 - g2) * (1.0 + cosTheta * cosTheta);
  let den = 8.0 * 3.14159265 * (2.0 + g2) * pow(max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4), 1.5);
  return num / den;
}

@fragment fn fs_main(input: BrunetonPlanetVertOut) -> @location(0) vec4<f32> {
  let N = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);
  let L = normalize(aura.u_sunDirection.xyz);
  let dir = normalize(input.vLocalDir);

  let lat = abs(dir.y);
  let seaLevel = aura.u_surfaceParams.x;
  let cloudCoverage = aura.u_surfaceParams.y;
  let cityStrength = aura.u_surfaceParams.z;
  let gasBands = aura.u_surfaceParams.w;

  let continents = bpFbm3(dir * 2.8);
  let detail = bpFbm3(dir * 11.5);
  let elev = mix(continents, continents * 0.78 + detail * 0.22, 0.75);

  let landColor = mix(aura.u_lowlandColor.rgb, aura.u_highlandColor.rgb, smoothstep(seaLevel + 0.06, 0.84, elev));
  var isLand = smoothstep(seaLevel - 0.02, seaLevel + 0.025, elev);
  var surfaceAlbedo = mix(aura.u_oceanColor.rgb, landColor, isLand);

  if (gasBands > 0.01) {
    let bandWave = 0.5 + 0.5 * sin(dir.y * 20.0 + continents * 4.5 + sin(dir.x * 4.0) * 0.5);
    var banded = mix(aura.u_oceanColor.rgb, aura.u_lowlandColor.rgb, bandWave);
    banded = mix(banded, aura.u_highlandColor.rgb, smoothstep(0.65, 0.95, detail) * 0.45);
    surfaceAlbedo = mix(surfaceAlbedo, banded, gasBands);
    isLand = 0.0;
  }

  let polarMask = smoothstep(0.76 - elev * 0.08, 0.90 - elev * 0.05, lat) * (1.0 - gasBands * 0.7);
  surfaceAlbedo = mix(surfaceAlbedo, aura.u_polarColor.rgb, polarMask);

  let cloudCoord = dir * 4.2 + vec3<f32>(aura.u_time * 0.008, 0.0, -aura.u_time * 0.005);
  let cloudNoise = bpFbm3(cloudCoord + vec3<f32>(bpFbm3(dir * 2.1) * 0.65));
  let cloudAlpha = smoothstep(1.0 - cloudCoverage * 0.88, 1.0 - cloudCoverage * 0.25, cloudNoise) * clamp(cloudCoverage * 1.4, 0.0, 1.0);
  let shadowSampleDir = normalize(dir + L * 0.024);
  let shadowNoise = bpFbm3(shadowSampleDir * 4.2 + vec3<f32>(aura.u_time * 0.008, 0.0, -aura.u_time * 0.005));
  let cloudShadow = 1.0 - smoothstep(1.0 - cloudCoverage * 0.85, 1.0 - cloudCoverage * 0.2, shadowNoise) * clamp(cloudCoverage, 0.0, 1.0) * 0.58;

  let ndotl = dot(N, L);
  let ndotv = clamp(dot(N, V), 0.0, 1.0);
  let zenithDeg = acos(clamp(ndotl, -1.0, 1.0)) * 57.29578;
  let airmassSun = 1.0 / max(max(ndotl, 0.0) + 0.15 * pow(max(93.885 - zenithDeg, 0.1), -1.253), 0.08);
  let opticalDepth = (aura.u_rayleighBeta.rgb * aura.u_atmoScales.x + aura.u_mieBeta.rgb * aura.u_atmoScales.y + aura.u_ozoneBeta.rgb * aura.u_atmoScales.z) * airmassSun;
  let sunTransmittance = exp(-clamp(opticalDepth, vec3<f32>(0.0), vec3<f32>(12.0)));

  let terminator = clamp((ndotl + 0.16) / 1.16, 0.0, 1.0);
  let wrapSun = smoothstep(-0.14, 0.22, ndotl);

  let H = normalize(L + V);
  let oceanSpec = (1.0 - isLand) * (1.0 - polarMask) * (1.0 - gasBands) * pow(max(dot(N, H), 0.0), 72.0) * wrapSun * 0.65;

  let dayLit = (surfaceAlbedo * terminator * cloudShadow + vec3<f32>(oceanSpec)) * sunTransmittance * aura.u_atmoScales.w;
  let cloudLit = aura.u_cloudTint.rgb * clamp((ndotl + 0.22) / 1.22, 0.0, 1.0) * sunTransmittance * aura.u_atmoScales.w;
  let planetColor = mix(dayLit, cloudLit, cloudAlpha * 0.92);

  let nightMask = smoothstep(0.06, -0.18, ndotl);
  let cityPattern = smoothstep(0.62, 0.84, bpFbm3(dir * 26.0)) * smoothstep(0.45, 0.78, bpNoise3(dir * 82.0));
  let coastalBoost = smoothstep(seaLevel, seaLevel + 0.16, elev) * (1.0 - smoothstep(seaLevel + 0.20, 0.85, elev));
  let cities = aura.u_cityLightColor.rgb * cityPattern * isLand * (0.45 + 0.55 * coastalBoost) * (1.0 - polarMask) * nightMask * cityStrength * (1.0 - cloudAlpha * 0.7);

  let cosTheta = dot(-V, L);
  let rayleighPhase = (3.0 / (16.0 * 3.14159265)) * (1.0 + cosTheta * cosTheta);
  let miePhase = bpCornetteShanks(cosTheta, aura.u_mieBeta.w);
  let limb = pow(1.0 - ndotv, 3.2);
  let atmoMode = aura.u_sunDirection.w;
  let scatter = (aura.u_rayleighBeta.rgb * rayleighPhase * 28.0 + aura.u_mieBeta.rgb * miePhase * 4.5) * limb * clamp(ndotl + 0.35, 0.0, 1.0) * aura.u_atmoScales.w;
  let fresnelRim = normalize(aura.u_rayleighBeta.rgb + vec3<f32>(1e-4)) * pow(1.0 - ndotv, 3.5) * clamp(ndotl + 0.32, 0.0, 1.0) * 0.95;
  let atmosphere = mix(fresnelRim, scatter, atmoMode);

  return vec4<f32>(max(planetColor + cities + atmosphere, vec3<f32>(0.0)), 1.0);
}
`;

const RING_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalDir;
in vec2 vUv;
out vec4 outColor;

void main() {
  vec3 center = u_planetCenterRadius.xyz;
  float planetRadius = u_planetCenterRadius.w;
  float innerR = u_ringRadii.x;
  float outerR = u_ringRadii.y;
  float divisions = u_ringRadii.z;
  float baseOpacity = u_ringRadii.w;

  vec3 rel = vWorldPos - center;
  float radial = length(rel);
  float t = clamp((radial - innerR) / max(outerR - innerR, 1e-4), 0.0, 1.0);
  if (radial < innerR || radial > outerR) discard;

  // Radial optical-depth banding + Cassini / Encke orbital resonance divisions
  float fineBands = 0.65 + 0.25 * sin(t * 78.0) + 0.10 * sin(t * 210.0 + 1.3);
  float cassini = 1.0 - 0.88 * exp(-pow((t - 0.62) / 0.035, 2.0));
  float encke = 1.0 - 0.72 * exp(-pow((t - 0.87) / 0.012, 2.0));
  float divWave = 1.0 - 0.35 * smoothstep(0.86, 0.98, abs(sin(t * divisions * 3.14159265)));
  float edgeFade = smoothstep(0.0, 0.04, t) * (1.0 - smoothstep(0.95, 1.0, t));
  float alpha = clamp(fineBands * cassini * encke * divWave * edgeFade * baseOpacity, 0.0, 1.0);

  // Analytic planet-sphere shadow cone cast onto the ring plane
  vec3 L = normalize(u_sunDirection.xyz);
  float proj = dot(rel, L);
  float shadow = 1.0;
  if (proj < 0.0) {
    vec3 perp = rel - L * proj;
    float dPerp = length(perp);
    shadow = smoothstep(planetRadius * 0.96, planetRadius * 1.04, dPerp);
  }

  vec3 V = normalize(cameraPosition - vWorldPos);
  float phase = 0.65 + 0.35 * pow(max(dot(-V, L), 0.0), 3.0);
  vec3 ringTint = u_ringTint.rgb * mix(0.82, 1.15, 0.5 + 0.5 * sin(t * 29.0));
  vec3 color = ringTint * phase * (0.04 + 0.96 * shadow);
  outColor = vec4(color, alpha);
}
`;

const RING_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct BrunetonPlanetVertOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalDir: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};

@fragment fn fs_main(input: BrunetonPlanetVertOut) -> @location(0) vec4<f32> {
  let center = aura.u_planetCenterRadius.xyz;
  let planetRadius = aura.u_planetCenterRadius.w;
  let innerR = aura.u_ringRadii.x;
  let outerR = aura.u_ringRadii.y;
  let divisions = aura.u_ringRadii.z;
  let baseOpacity = aura.u_ringRadii.w;

  let rel = input.vWorldPos - center;
  let radial = length(rel);
  if (radial < innerR || radial > outerR) {
    discard;
  }
  let t = clamp((radial - innerR) / max(outerR - innerR, 1e-4), 0.0, 1.0);

  let fineBands = 0.65 + 0.25 * sin(t * 78.0) + 0.10 * sin(t * 210.0 + 1.3);
  let dc = (t - 0.62) / 0.035;
  let de = (t - 0.87) / 0.012;
  let cassini = 1.0 - 0.88 * exp(-(dc * dc));
  let encke = 1.0 - 0.72 * exp(-(de * de));
  let divWave = 1.0 - 0.35 * smoothstep(0.86, 0.98, abs(sin(t * divisions * 3.14159265)));
  let edgeFade = smoothstep(0.0, 0.04, t) * (1.0 - smoothstep(0.95, 1.0, t));
  let alpha = clamp(fineBands * cassini * encke * divWave * edgeFade * baseOpacity, 0.0, 1.0);

  let L = normalize(aura.u_sunDirection.xyz);
  let proj = dot(rel, L);
  var shadow = 1.0;
  if (proj < 0.0) {
    let perp = rel - L * proj;
    shadow = smoothstep(planetRadius * 0.96, planetRadius * 1.04, length(perp));
  }

  let V = normalize(aura.u_cameraPosition - input.vWorldPos);
  let phase = 0.65 + 0.35 * pow(max(dot(-V, L), 0.0), 3.0);
  let ringTint = aura.u_ringTint.rgb * mix(0.82, 1.15, 0.5 + 0.5 * sin(t * 29.0));
  let color = ringTint * phase * (0.04 + 0.96 * shadow);
  return vec4<f32>(color, alpha);
}
`;

function normalizeVec3(v: readonly [number, number, number] | undefined, fallback: readonly [number, number, number], label: string): [number, number, number] {
  const src = v ?? fallback;
  assertFiniteNumber(src[0], `${label}[0]`);
  assertFiniteNumber(src[1], `${label}[1]`);
  assertFiniteNumber(src[2], `${label}[2]`);
  const len = Math.hypot(src[0], src[1], src[2]);
  if (len <= 1e-8) {
    throw new RangeError(`${label} must be a non-zero vector.`);
  }
  return [src[0] / len, src[1] / len, src[2] / len];
}

/**
 * Builds the dual GLSL ES 3.00 + WebGPU WGSL shader specification for a Bruneton
 * scattering planet with cube-sphere biomes, cloud shadows, and night city lights.
 */
export function createBrunetonPlanetShaderSpec(options: BrunetonPlanetOptions): BrunetonShaderSpec {
  const preset = options.preset ?? "earth";
  if (!VALID_PLANET_PRESETS.has(preset)) {
    throw new RangeError(
      `createBrunetonPlanetShaderSpec: unknown preset "${String(preset)}". Expected earth | mars | saturn | titan | exoplanet.`
    );
  }
  const radius = assertPositiveFinite(options.radius, "radius");
  const atmoMode: BrunetonAtmosphereMode = options.atmosphere ?? "bruneton";
  if (atmoMode !== "bruneton" && atmoMode !== "fresnel") {
    throw new RangeError(`createBrunetonPlanetShaderSpec: unknown atmosphere "${String(atmoMode)}". Expected bruneton | fresnel.`);
  }

  const desc = BRUNETON_PLANET_PRESETS[preset];
  const clouds = options.clouds === undefined ? desc.defaultClouds : assertFiniteNumber(options.clouds, "clouds");
  const cityLights = options.cityLights === undefined ? desc.defaultCityLights : assertFiniteNumber(options.cityLights, "cityLights");
  if (clouds < 0 || clouds > 1) {
    throw new RangeError(`createBrunetonPlanetShaderSpec: clouds must be in [0, 1] (got ${clouds}).`);
  }
  if (cityLights < 0 || cityLights > 4) {
    throw new RangeError(`createBrunetonPlanetShaderSpec: cityLights must be in [0, 4] (got ${cityLights}).`);
  }
  const sunDir = normalizeVec3(options.sunDirection, [0.72, 0.36, 0.59], "sunDirection");
  const a = desc.atmosphere;

  const uniforms: Readonly<Record<string, BrunetonUniformSpec>> = Object.freeze({
    u_sunDirection: Object.freeze({ type: "vec4", value: [sunDir[0], sunDir[1], sunDir[2], atmoMode === "bruneton" ? 1.0 : 0.0] }),
    u_surfaceParams: Object.freeze({ type: "vec4", value: [desc.seaLevel, clouds, cityLights, desc.gasGiantBands] }),
    u_oceanColor: Object.freeze({ type: "vec4", value: [desc.oceanColor[0], desc.oceanColor[1], desc.oceanColor[2], 1.0] }),
    u_lowlandColor: Object.freeze({ type: "vec4", value: [desc.lowlandColor[0], desc.lowlandColor[1], desc.lowlandColor[2], 1.0] }),
    u_highlandColor: Object.freeze({ type: "vec4", value: [desc.highlandColor[0], desc.highlandColor[1], desc.highlandColor[2], 1.0] }),
    u_polarColor: Object.freeze({ type: "vec4", value: [desc.polarColor[0], desc.polarColor[1], desc.polarColor[2], 1.0] }),
    u_cloudTint: Object.freeze({ type: "vec4", value: [desc.cloudTint[0], desc.cloudTint[1], desc.cloudTint[2], 1.0] }),
    u_cityLightColor: Object.freeze({ type: "vec4", value: [desc.cityLightColor[0], desc.cityLightColor[1], desc.cityLightColor[2], 1.0] }),
    u_rayleighBeta: Object.freeze({ type: "vec4", value: [a.rayleighScatteringKm[0], a.rayleighScatteringKm[1], a.rayleighScatteringKm[2], 1.0] }),
    u_mieBeta: Object.freeze({ type: "vec4", value: [a.mieExtinctionKm[0], a.mieExtinctionKm[1], a.mieExtinctionKm[2], a.miePhaseG] }),
    u_ozoneBeta: Object.freeze({ type: "vec4", value: [a.ozoneAbsorptionKm[0], a.ozoneAbsorptionKm[1], a.ozoneAbsorptionKm[2], 1.0] }),
    u_atmoScales: Object.freeze({ type: "vec4", value: [a.rayleighScaleHeightKm, a.mieScaleHeightKm, a.ozoneWidthKm, a.sunIntensity] })
  });

  const glsl = Object.freeze({ vertex: PLANET_VERTEX_GLSL, fragment: PLANET_FRAGMENT_GLSL });
  const standaloneGlsl = wrapStandaloneGlsl(glsl, uniforms);
  const wgsl = Object.freeze({ vertex: PLANET_VERTEX_WGSL, fragment: PLANET_FRAGMENT_WGSL });

  return Object.freeze({
    id: "bruneton-planet",
    glsl,
    standaloneGlsl,
    wgsl,
    uniforms,
    transparent: false,
    depthWrite: true,
    doubleSided: false,
    metadata: Object.freeze({ preset, radius, atmosphere: atmoMode, clouds, cityLights })
  });
}

/**
 * Builds the dual GLSL ES 3.00 + WebGPU WGSL shader specification for shadowed
 * Saturnian planetary rings with Cassini/Encke divisions and analytic planet shadow cone.
 */
export function createSaturnianRingShaderSpec(options: {
  readonly planetRadius: number;
  readonly inner: number;
  readonly outer: number;
  readonly divisions?: number;
  readonly tint?: readonly [number, number, number];
  readonly opacity?: number;
  readonly sunDirection?: readonly [number, number, number];
  readonly planetCenter?: readonly [number, number, number];
}): BrunetonShaderSpec {
  const planetRadius = assertPositiveFinite(options.planetRadius, "planetRadius");
  const inner = assertPositiveFinite(options.inner, "rings.inner");
  const outer = assertPositiveFinite(options.outer, "rings.outer");
  if (outer <= inner) {
    throw new RangeError(`createSaturnianRingShaderSpec: rings.outer (${outer}) must exceed rings.inner (${inner}).`);
  }
  const divisions = options.divisions ?? 4;
  assertFiniteNumber(divisions, "rings.divisions");
  if (divisions < 0) {
    throw new RangeError("createSaturnianRingShaderSpec: rings.divisions must be non-negative.");
  }
  const opacity = options.opacity ?? 0.85;
  assertFiniteNumber(opacity, "rings.opacity");
  if (opacity < 0 || opacity > 1) {
    throw new RangeError("createSaturnianRingShaderSpec: rings.opacity must be in [0, 1].");
  }
  const sunDir = normalizeVec3(options.sunDirection, [0.72, 0.36, 0.59], "sunDirection");
  const center = options.planetCenter ?? [0, 0, 0];
  assertFiniteNumber(center[0], "planetCenter[0]");
  assertFiniteNumber(center[1], "planetCenter[1]");
  assertFiniteNumber(center[2], "planetCenter[2]");
  const tint = options.tint ?? [0.84, 0.78, 0.66];

  const uniforms: Readonly<Record<string, BrunetonUniformSpec>> = Object.freeze({
    u_planetCenterRadius: Object.freeze({ type: "vec4", value: [center[0], center[1], center[2], planetRadius] }),
    u_ringRadii: Object.freeze({ type: "vec4", value: [inner * planetRadius, outer * planetRadius, divisions, opacity] }),
    u_sunDirection: Object.freeze({ type: "vec4", value: [sunDir[0], sunDir[1], sunDir[2], 0.0] }),
    u_ringTint: Object.freeze({ type: "vec4", value: [tint[0], tint[1], tint[2], 1.0] })
  });

  const glsl = Object.freeze({ vertex: PLANET_VERTEX_GLSL, fragment: RING_FRAGMENT_GLSL });
  const standaloneGlsl = wrapStandaloneGlsl(glsl, uniforms);
  const wgsl = Object.freeze({ vertex: PLANET_VERTEX_WGSL, fragment: RING_FRAGMENT_WGSL });

  return Object.freeze({
    id: "saturnian-rings",
    glsl,
    standaloneGlsl,
    wgsl,
    uniforms,
    transparent: true,
    depthWrite: false,
    doubleSided: true,
    metadata: Object.freeze({
      planetRadius,
      innerRadiusWorld: inner * planetRadius,
      outerRadiusWorld: outer * planetRadius,
      divisions,
      opacity
    })
  });
}
