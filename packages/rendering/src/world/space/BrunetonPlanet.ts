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
      oceanColor: Object.freeze([0.012, 0.048, 0.145] as const),
      lowlandColor: Object.freeze([0.055, 0.135, 0.048] as const),
      highlandColor: Object.freeze([0.32, 0.26, 0.19] as const),
      polarColor: Object.freeze([0.84, 0.89, 0.95] as const),
      cityLightColor: Object.freeze([1.0, 0.72, 0.30] as const),
      cloudTint: Object.freeze([0.96, 0.98, 1.0] as const),
      defaultClouds: 0.48,
      defaultCityLights: 1.05,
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

float bpFbm6(vec3 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 6; i++) {
    s += a * bpNoise3(p);
    p = p * 2.07 + vec3(13.1, 7.7, 5.3);
    a *= 0.5;
  }
  return s / 0.984375;
}

float bpRidged4(vec3 p) {
  float s = 0.0;
  float a = 0.5;
  float weight = 1.0;
  for (int i = 0; i < 4; i++) {
    float n = 1.0 - abs(bpNoise3(p) * 2.0 - 1.0);
    n = n * n * weight;
    weight = clamp(n * 1.8, 0.25, 1.0);
    s += n * a;
    p = p * 2.12 + vec3(9.7, -6.3, 11.4);
    a *= 0.5;
  }
  return clamp(s * 1.15, 0.0, 1.0);
}

float bpCloudField(vec3 d, float timeSec) {
  float shear = sin(d.y * 5.2) * 0.24 + timeSec * 0.008;
  float cs = cos(shear);
  float sn = sin(shear);
  vec3 sheared = vec3(d.x * cs - d.z * sn, d.y, d.x * sn + d.z * cs);
  vec3 cw = vec3(
    bpFbm6(sheared * 2.4 + vec3(4.2, -2.7, 1.9)),
    bpFbm6(sheared * 2.4 + vec3(-3.1, 5.4, -2.3)),
    bpFbm6(sheared * 2.4 + vec3(2.8, 1.6, -5.1))
  ) - vec3(0.5);
  vec3 swirlP = sheared * 3.45 + cw * 1.45;
  float macroDeck = bpFbm6(swirlP);
  float wispy = bpRidged4(swirlP * 1.85 + vec3(11.3, -4.1, 7.2));
  float itcz = 0.035 * exp(-pow(abs(d.y) / 0.16, 2.0));
  float stormTrack = 0.045 * exp(-pow((abs(d.y) - 0.66) / 0.18, 2.0));
  return clamp(macroDeck * 0.72 + wispy * 0.28 + itcz + stormTrack, 0.0, 1.0);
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
  float isEarth = u_oceanColor.w;

  // 6-octave double-domain-warped tectonic coastlines, ridged alpine chains & multi-biome climate
  vec3 w1 = vec3(
    bpFbm6(dir * 2.1 + vec3(3.1, -1.7, 5.4)),
    bpFbm6(dir * 2.1 + vec3(-4.3, 2.9, -2.1)),
    bpFbm6(dir * 2.1 + vec3(1.5, 6.2, -3.8))
  ) - vec3(0.5);
  vec3 w2 = vec3(
    bpNoise3(dir * 6.4 + w1 * 2.2 + vec3(7.2, 1.1, -4.5)),
    bpNoise3(dir * 6.4 + w1 * 2.2 + vec3(-2.6, 8.3, 3.2)),
    bpNoise3(dir * 6.4 + w1 * 2.2 + vec3(4.9, -5.7, 2.8))
  ) - vec3(0.5);
  vec3 warpedDir = dir + w1 * 0.44 + w2 * 0.09;

  float continents = bpFbm6(warpedDir * 2.15 + vec3(1.8, -0.5, 2.4));
  float coastDetail = bpFbm6(dir * 9.8 + w1 * 1.45);
  float microDetail = bpNoise3(dir * 32.0 + w2 * 2.0);
  float ridge = bpRidged4(dir * 6.6 + w1 * 1.65);
  float elev = continents * 0.68 + coastDetail * 0.24 + microDetail * 0.08;

  float effSea = seaLevel + isEarth * 0.024;
  float isLand = smoothstep(effSea - 0.010, effSea + 0.014, elev);
  float landElev = clamp((elev - effSea) / 0.22, 0.0, 1.0);
  float moisture = bpFbm6(warpedDir * 2.9 + vec3(11.4, -4.2, 7.1));

  // Default rocky/alien preset surface
  vec3 genericLand = mix(u_lowlandColor.rgb, u_highlandColor.rgb, smoothstep(effSea + 0.04, 0.80, elev));
  vec3 surfaceAlbedo = mix(u_oceanColor.rgb, genericLand, isLand);
  float desertMask = 0.0;
  float topoRelief = 1.0;

  // NASA Blue Marble Earth biome synthesis (bathymetry, rainforest, temperate, boreal, Saharan desert belts, alpine snow)
  if (isEarth > 0.5 && gasBands < 0.05) {
    float oceanDepth = clamp((effSea - elev) / 0.14, 0.0, 1.0);
    float shelf = smoothstep(0.32, 0.0, oceanDepth) * (0.55 + 0.45 * coastDetail);
    vec3 abyssalOcean = vec3(0.007, 0.024, 0.084);
    vec3 midOcean = vec3(0.014, 0.056, 0.158);
    vec3 shallowShelf = vec3(0.028, 0.152, 0.222);
    vec3 earthOcean = mix(midOcean, abyssalOcean, smoothstep(0.16, 0.86, oceanDepth));
    earthOcean = mix(earthOcean, shallowShelf, shelf * 0.60);
    earthOcean *= 0.92 + 0.14 * bpNoise3(dir * 18.0);

    float rainforest = smoothstep(0.30, 0.04, lat) * smoothstep(0.42, 0.66, moisture);
    float boreal = smoothstep(0.44, 0.72, lat);
    float desertLat = exp(-pow((lat - 0.36) / 0.17, 2.0));
    desertMask = clamp(
      desertLat * smoothstep(0.34, 0.64, 1.0 - moisture + (microDetail - 0.5) * 0.18) +
      smoothstep(0.64, 0.82, 1.0 - moisture) * 0.45,
      0.0,
      1.0
    );

    vec3 temperateCol = mix(vec3(0.044, 0.112, 0.038), vec3(0.072, 0.145, 0.052), microDetail);
    vec3 jungleCol = vec3(0.020, 0.078, 0.026);
    vec3 borealCol = vec3(0.030, 0.064, 0.034);
    vec3 steppeCol = vec3(0.185, 0.148, 0.082);
    vec3 desertCol = mix(vec3(0.36, 0.24, 0.125), vec3(0.50, 0.36, 0.195), microDetail);
    vec3 rockCol = vec3(0.155, 0.138, 0.122);
    vec3 snowCol = vec3(0.78, 0.83, 0.90);

    vec3 earthLand = mix(temperateCol, jungleCol, rainforest);
    earthLand = mix(earthLand, borealCol, boreal * 0.76);
    earthLand = mix(earthLand, steppeCol, smoothstep(0.14, 0.50, desertMask) * 0.65);
    earthLand = mix(earthLand, desertCol, smoothstep(0.32, 0.74, desertMask));

    float mountainChain = smoothstep(0.45, 0.78, ridge * 0.62 + landElev * 0.58);
    earthLand = mix(earthLand, rockCol, mountainChain * 0.70);
    float alpineSnow = smoothstep(0.64, 0.86, ridge * 0.55 + landElev * 0.62 + lat * 0.22);
    earthLand = mix(earthLand, snowCol, alpineSnow * 0.88);

    float ridgeSun = bpRidged4(normalize(dir + L * 0.012) * 6.6 + w1 * 1.65);
    topoRelief = clamp(1.0 + (ridge - ridgeSun) * 2.1 * isLand * (0.35 + 0.65 * mountainChain), 0.76, 1.26);
    surfaceAlbedo = mix(earthOcean, earthLand, isLand);
  }

  if (gasBands > 0.01) {
    float bandWave = 0.5 + 0.5 * sin(dir.y * 20.0 + continents * 4.5 + sin(dir.x * 4.0) * 0.5);
    vec3 banded = mix(u_oceanColor.rgb, u_lowlandColor.rgb, bandWave);
    banded = mix(banded, u_highlandColor.rgb, smoothstep(0.65, 0.95, coastDetail) * 0.45);
    surfaceAlbedo = mix(surfaceAlbedo, banded, gasBands);
    isLand = 0.0;
  }

  // Crisp fractal-edged Arctic/Antarctic polar ice sheets
  float polarNoise = bpFbm6(dir * 7.8);
  float polarMask = smoothstep(0.79 - polarNoise * 0.12 - landElev * 0.05, 0.86 - polarNoise * 0.08, lat) * (1.0 - gasBands * 0.7);
  surfaceAlbedo = mix(surfaceAlbedo, u_polarColor.rgb, polarMask);

  // Swirling cyclone & trade-wind cloud deck + exact sun-offset cloud shadows on ocean & continents
  float cloudField = bpCloudField(dir, uTime);
  float cThresh = mix(0.68, 0.34, clamp(cloudCoverage, 0.0, 1.0));
  float cloudAlpha = smoothstep(cThresh, cThresh + 0.18, cloudField) * clamp(cloudCoverage * 1.75, 0.0, 1.0);
  vec3 shadowSampleDir = normalize(dir + L * 0.024);
  float shadowField = bpCloudField(shadowSampleDir, uTime);
  float shadowAlpha = smoothstep(cThresh, cThresh + 0.18, shadowField) * clamp(cloudCoverage * 1.65, 0.0, 1.0);
  float cloudShadow = 1.0 - shadowAlpha * 0.54;

  // Bruneton-inspired optical depth transmittance along solar ray + view limb
  float ndotl = dot(N, L);
  float ndotv = clamp(dot(N, V), 0.0, 1.0);
  float airmassSun = 1.0 / max(max(ndotl, 0.0) + 0.15 * pow(max(93.885 - acos(clamp(ndotl, -1.0, 1.0)) * 57.29578, 0.1), -1.253), 0.155);
  vec3 opticalDepth = (u_rayleighBeta.rgb * u_atmoScales.x + u_mieBeta.rgb * u_atmoScales.y + u_ozoneBeta.rgb * u_atmoScales.z) * airmassSun;
  vec3 sunTransmittance = exp(-clamp(opticalDepth, vec3(0.0), vec3(12.0)));

  // Crisp physical solar terminator (tight twilight falloff eliminates wide muddy terminator band)
  float terminator = smoothstep(-0.04, 0.09, ndotl) * clamp((ndotl + 0.025) / 1.025, 0.0, 1.0);
  float wrapSun = smoothstep(-0.04, 0.22, ndotl);
  float sunsetBand = exp(-pow((ndotl - 0.035) / 0.055, 2.0));

  // Realistic rough liquid-ocean sun glint (roughness ~0.48, micro-wave softened, zero plastic hotspot)
  vec3 H = normalize(L + V);
  float ndoth = max(dot(N, H), 0.0);
  float waveMicro = 0.72 + 0.28 * bpNoise3(dir * 96.0);
  float oceanSpec = (1.0 - isLand) * (1.0 - polarMask) * (1.0 - gasBands) *
    (pow(ndoth, 16.0) * 0.08 + pow(ndoth, 46.0) * 0.06 * waveMicro) * wrapSun * cloudShadow;

  vec3 dayLit = (surfaceAlbedo * topoRelief * terminator * cloudShadow + vec3(oceanSpec)) * sunTransmittance * u_atmoScales.w;
  vec3 sunsetTint = mix(vec3(1.0), vec3(1.18, 0.84, 0.62), sunsetBand * 0.35);
  float cloudTerm = smoothstep(-0.05, 0.11, ndotl) * clamp((ndotl + 0.045) / 1.045, 0.0, 1.0);
  vec3 cloudLit = u_cloudTint.rgb * sunsetTint * cloudTerm * sunTransmittance * u_atmoScales.w;
  vec3 planetColor = mix(dayLit, cloudLit, cloudAlpha * 0.90);

  // Crisp warm-amber coastal & metropolitan city-light clusters strictly on dark night hemisphere
  float nightMask = smoothstep(0.01, -0.10, ndotl);
  float urbanRegion = smoothstep(0.49, 0.66, bpFbm6(dir * 12.5 + w1 * 0.8));
  float metroCores = smoothstep(0.54, 0.84, bpNoise3(dir * 54.0));
  float townSparks = smoothstep(0.68, 0.94, bpNoise3(dir * 135.0));
  float cityPattern = urbanRegion * (metroCores * 0.85 + townSparks * 0.95);
  float coastalBoost = smoothstep(effSea, effSea + 0.08, elev) * (1.0 - smoothstep(effSea + 0.11, effSea + 0.24, elev));
  vec3 cities = u_cityLightColor.rgb * cityPattern * isLand * (0.45 + 0.95 * coastalBoost) *
    (1.0 - polarMask) * (1.0 - desertMask * 0.68) * nightMask * cityStrength * 2.3 * (1.0 - cloudAlpha * 0.68);

  // Luminous Bruneton sky-blue Rayleigh Fresnel horizon rim + delicate golden sunset limb scattering + Mie forward glow
  float cosTheta = dot(-V, L);
  float rayleighPhase = (3.0 / (16.0 * 3.14159265)) * (1.0 + cosTheta * cosTheta);
  float miePhase = bpCornetteShanks(cosTheta, u_mieBeta.w);
  float rayleighPeak = max(u_rayleighBeta.r, max(u_rayleighBeta.g, u_rayleighBeta.b));
  vec3 rayleighHue = u_rayleighBeta.rgb / max(rayleighPeak, 1e-4);
  vec3 rayleighSky = mix(rayleighHue, vec3(0.14, 0.58, 1.0), isEarth * 0.64);

  float sunLimb = smoothstep(-0.12, 0.34, ndotl);
  float limbBroad = pow(1.0 - ndotv, 2.4);
  float limbSharp = pow(1.0 - ndotv, 3.5);
  float limbCore = pow(1.0 - ndotv, 7.0);
  float atmoMode = u_sunDirection.w;

  vec3 aerialHaze = rayleighSky * limbBroad * 0.24 * sunLimb * (0.65 + 0.35 * isEarth);
  vec3 limbGlow = rayleighSky * (limbSharp * 1.05 + limbCore * 1.75) * (0.76 + 0.40 * rayleighPhase * 6.0) * sunLimb;
  vec3 mieGlow = (u_mieBeta.rgb / max(max(u_mieBeta.r, max(u_mieBeta.g, u_mieBeta.b)), 1e-4)) * miePhase * 0.14 * limbSharp * sunLimb;
  vec3 sunsetGlow = vec3(1.0, 0.50, 0.18) * sunsetBand * (0.012 + 0.34 * limbSharp) * (0.45 + 0.55 * isEarth);
  vec3 twilightRim = rayleighSky * pow(1.0 - ndotv, 5.2) * 0.14 * smoothstep(-0.58, 0.08, ndotl);

  vec3 brunetonAtmo = (aerialHaze + limbGlow + mieGlow + sunsetGlow + twilightRim) * u_atmoScales.w;
  vec3 fresnelRim = (rayleighSky * (limbSharp * 0.95 + limbCore * 0.65) * sunLimb + sunsetGlow * 0.5) * u_atmoScales.w;
  vec3 atmosphere = mix(fresnelRim, brunetonAtmo, atmoMode);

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

fn bpFbm6(p0: vec3<f32>) -> f32 {
  var p = p0;
  var s = 0.0;
  var a = 0.5;
  for (var i = 0; i < 6; i = i + 1) {
    s = s + a * bpNoise3(p);
    p = p * 2.07 + vec3<f32>(13.1, 7.7, 5.3);
    a = a * 0.5;
  }
  return s / 0.984375;
}

fn bpRidged4(p0: vec3<f32>) -> f32 {
  var p = p0;
  var s = 0.0;
  var a = 0.5;
  var weight = 1.0;
  for (var i = 0; i < 4; i = i + 1) {
    var n = 1.0 - abs(bpNoise3(p) * 2.0 - 1.0);
    n = n * n * weight;
    weight = clamp(n * 1.8, 0.25, 1.0);
    s = s + n * a;
    p = p * 2.12 + vec3<f32>(9.7, -6.3, 11.4);
    a = a * 0.5;
  }
  return clamp(s * 1.15, 0.0, 1.0);
}

fn bpCloudField(d: vec3<f32>, timeSec: f32) -> f32 {
  let shear = sin(d.y * 5.2) * 0.24 + timeSec * 0.008;
  let cs = cos(shear);
  let sn = sin(shear);
  let sheared = vec3<f32>(d.x * cs - d.z * sn, d.y, d.x * sn + d.z * cs);
  let cw = vec3<f32>(
    bpFbm6(sheared * 2.4 + vec3<f32>(4.2, -2.7, 1.9)),
    bpFbm6(sheared * 2.4 + vec3<f32>(-3.1, 5.4, -2.3)),
    bpFbm6(sheared * 2.4 + vec3<f32>(2.8, 1.6, -5.1))
  ) - vec3<f32>(0.5);
  let swirlP = sheared * 3.45 + cw * 1.45;
  let macroDeck = bpFbm6(swirlP);
  let wispy = bpRidged4(swirlP * 1.85 + vec3<f32>(11.3, -4.1, 7.2));
  let itczArg = abs(d.y) / 0.16;
  let stormArg = (abs(d.y) - 0.66) / 0.18;
  let itcz = 0.035 * exp(-(itczArg * itczArg));
  let stormTrack = 0.045 * exp(-(stormArg * stormArg));
  return clamp(macroDeck * 0.72 + wispy * 0.28 + itcz + stormTrack, 0.0, 1.0);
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
  let isEarth = aura.u_oceanColor.w;

  // 6-octave double-domain-warped tectonic coastlines, ridged alpine chains & multi-biome climate
  let w1 = vec3<f32>(
    bpFbm6(dir * 2.1 + vec3<f32>(3.1, -1.7, 5.4)),
    bpFbm6(dir * 2.1 + vec3<f32>(-4.3, 2.9, -2.1)),
    bpFbm6(dir * 2.1 + vec3<f32>(1.5, 6.2, -3.8))
  ) - vec3<f32>(0.5);
  let w2 = vec3<f32>(
    bpNoise3(dir * 6.4 + w1 * 2.2 + vec3<f32>(7.2, 1.1, -4.5)),
    bpNoise3(dir * 6.4 + w1 * 2.2 + vec3<f32>(-2.6, 8.3, 3.2)),
    bpNoise3(dir * 6.4 + w1 * 2.2 + vec3<f32>(4.9, -5.7, 2.8))
  ) - vec3<f32>(0.5);
  let warpedDir = dir + w1 * 0.44 + w2 * 0.09;

  let continents = bpFbm6(warpedDir * 2.15 + vec3<f32>(1.8, -0.5, 2.4));
  let coastDetail = bpFbm6(dir * 9.8 + w1 * 1.45);
  let microDetail = bpNoise3(dir * 32.0 + w2 * 2.0);
  let ridge = bpRidged4(dir * 6.6 + w1 * 1.65);
  let elev = continents * 0.68 + coastDetail * 0.24 + microDetail * 0.08;

  let effSea = seaLevel + isEarth * 0.024;
  var isLand = smoothstep(effSea - 0.010, effSea + 0.014, elev);
  let landElev = clamp((elev - effSea) / 0.22, 0.0, 1.0);
  let moisture = bpFbm6(warpedDir * 2.9 + vec3<f32>(11.4, -4.2, 7.1));

  let genericLand = mix(aura.u_lowlandColor.rgb, aura.u_highlandColor.rgb, smoothstep(effSea + 0.04, 0.80, elev));
  var surfaceAlbedo = mix(aura.u_oceanColor.rgb, genericLand, isLand);
  var desertMask = 0.0;
  var topoRelief = 1.0;

  if (isEarth > 0.5 && gasBands < 0.05) {
    let oceanDepth = clamp((effSea - elev) / 0.14, 0.0, 1.0);
    let shelf = smoothstep(0.32, 0.0, oceanDepth) * (0.55 + 0.45 * coastDetail);
    let abyssalOcean = vec3<f32>(0.007, 0.024, 0.084);
    let midOcean = vec3<f32>(0.014, 0.056, 0.158);
    let shallowShelf = vec3<f32>(0.028, 0.152, 0.222);
    var earthOcean = mix(midOcean, abyssalOcean, smoothstep(0.16, 0.86, oceanDepth));
    earthOcean = mix(earthOcean, shallowShelf, shelf * 0.60);
    earthOcean = earthOcean * (0.92 + 0.14 * bpNoise3(dir * 18.0));

    let rainforest = smoothstep(0.30, 0.04, lat) * smoothstep(0.42, 0.66, moisture);
    let boreal = smoothstep(0.44, 0.72, lat);
    let dLatArg = (lat - 0.36) / 0.17;
    let desertLat = exp(-(dLatArg * dLatArg));
    desertMask = clamp(
      desertLat * smoothstep(0.34, 0.64, 1.0 - moisture + (microDetail - 0.5) * 0.18) +
      smoothstep(0.64, 0.82, 1.0 - moisture) * 0.45,
      0.0,
      1.0
    );

    let temperateCol = mix(vec3<f32>(0.044, 0.112, 0.038), vec3<f32>(0.072, 0.145, 0.052), microDetail);
    let jungleCol = vec3<f32>(0.020, 0.078, 0.026);
    let borealCol = vec3<f32>(0.030, 0.064, 0.034);
    let steppeCol = vec3<f32>(0.185, 0.148, 0.082);
    let desertCol = mix(vec3<f32>(0.36, 0.24, 0.125), vec3<f32>(0.50, 0.36, 0.195), microDetail);
    let rockCol = vec3<f32>(0.155, 0.138, 0.122);
    let snowCol = vec3<f32>(0.78, 0.83, 0.90);

    var earthLand = mix(temperateCol, jungleCol, rainforest);
    earthLand = mix(earthLand, borealCol, boreal * 0.76);
    earthLand = mix(earthLand, steppeCol, smoothstep(0.14, 0.50, desertMask) * 0.65);
    earthLand = mix(earthLand, desertCol, smoothstep(0.32, 0.74, desertMask));

    let mountainChain = smoothstep(0.45, 0.78, ridge * 0.62 + landElev * 0.58);
    earthLand = mix(earthLand, rockCol, mountainChain * 0.70);
    let alpineSnow = smoothstep(0.64, 0.86, ridge * 0.55 + landElev * 0.62 + lat * 0.22);
    earthLand = mix(earthLand, snowCol, alpineSnow * 0.88);

    let ridgeSun = bpRidged4(normalize(dir + L * 0.012) * 6.6 + w1 * 1.65);
    topoRelief = clamp(1.0 + (ridge - ridgeSun) * 2.1 * isLand * (0.35 + 0.65 * mountainChain), 0.76, 1.26);
    surfaceAlbedo = mix(earthOcean, earthLand, isLand);
  }

  if (gasBands > 0.01) {
    let bandWave = 0.5 + 0.5 * sin(dir.y * 20.0 + continents * 4.5 + sin(dir.x * 4.0) * 0.5);
    var banded = mix(aura.u_oceanColor.rgb, aura.u_lowlandColor.rgb, bandWave);
    banded = mix(banded, aura.u_highlandColor.rgb, smoothstep(0.65, 0.95, coastDetail) * 0.45);
    surfaceAlbedo = mix(surfaceAlbedo, banded, gasBands);
    isLand = 0.0;
  }

  let polarNoise = bpFbm6(dir * 7.8);
  let polarMask = smoothstep(0.79 - polarNoise * 0.12 - landElev * 0.05, 0.86 - polarNoise * 0.08, lat) * (1.0 - gasBands * 0.7);
  surfaceAlbedo = mix(surfaceAlbedo, aura.u_polarColor.rgb, polarMask);

  let cloudField = bpCloudField(dir, aura.u_time);
  let cThresh = mix(0.68, 0.34, clamp(cloudCoverage, 0.0, 1.0));
  let cloudAlpha = smoothstep(cThresh, cThresh + 0.18, cloudField) * clamp(cloudCoverage * 1.75, 0.0, 1.0);
  let shadowSampleDir = normalize(dir + L * 0.024);
  let shadowField = bpCloudField(shadowSampleDir, aura.u_time);
  let shadowAlpha = smoothstep(cThresh, cThresh + 0.18, shadowField) * clamp(cloudCoverage * 1.65, 0.0, 1.0);
  let cloudShadow = 1.0 - shadowAlpha * 0.54;

  let ndotl = dot(N, L);
  let ndotv = clamp(dot(N, V), 0.0, 1.0);
  let zenithDeg = acos(clamp(ndotl, -1.0, 1.0)) * 57.29578;
  let airmassSun = 1.0 / max(max(ndotl, 0.0) + 0.15 * pow(max(93.885 - zenithDeg, 0.1), -1.253), 0.155);
  let opticalDepth = (aura.u_rayleighBeta.rgb * aura.u_atmoScales.x + aura.u_mieBeta.rgb * aura.u_atmoScales.y + aura.u_ozoneBeta.rgb * aura.u_atmoScales.z) * airmassSun;
  let sunTransmittance = exp(-clamp(opticalDepth, vec3<f32>(0.0), vec3<f32>(12.0)));

  let terminator = smoothstep(-0.04, 0.09, ndotl) * clamp((ndotl + 0.025) / 1.025, 0.0, 1.0);
  let wrapSun = smoothstep(-0.04, 0.22, ndotl);
  let sunsetArg = (ndotl - 0.035) / 0.055;
  let sunsetBand = exp(-(sunsetArg * sunsetArg));

  let H = normalize(L + V);
  let ndoth = max(dot(N, H), 0.0);
  let waveMicro = 0.72 + 0.28 * bpNoise3(dir * 96.0);
  let oceanSpec = (1.0 - isLand) * (1.0 - polarMask) * (1.0 - gasBands) *
    (pow(ndoth, 16.0) * 0.08 + pow(ndoth, 46.0) * 0.06 * waveMicro) * wrapSun * cloudShadow;

  let dayLit = (surfaceAlbedo * topoRelief * terminator * cloudShadow + vec3<f32>(oceanSpec)) * sunTransmittance * aura.u_atmoScales.w;
  let sunsetTint = mix(vec3<f32>(1.0), vec3<f32>(1.18, 0.84, 0.62), sunsetBand * 0.35);
  let cloudTerm = smoothstep(-0.05, 0.11, ndotl) * clamp((ndotl + 0.045) / 1.045, 0.0, 1.0);
  let cloudLit = aura.u_cloudTint.rgb * sunsetTint * cloudTerm * sunTransmittance * aura.u_atmoScales.w;
  let planetColor = mix(dayLit, cloudLit, cloudAlpha * 0.90);

  let nightMask = smoothstep(0.01, -0.10, ndotl);
  let urbanRegion = smoothstep(0.49, 0.66, bpFbm6(dir * 12.5 + w1 * 0.8));
  let metroCores = smoothstep(0.54, 0.84, bpNoise3(dir * 54.0));
  let townSparks = smoothstep(0.68, 0.94, bpNoise3(dir * 135.0));
  let cityPattern = urbanRegion * (metroCores * 0.85 + townSparks * 0.95);
  let coastalBoost = smoothstep(effSea, effSea + 0.08, elev) * (1.0 - smoothstep(effSea + 0.11, effSea + 0.24, elev));
  let cities = aura.u_cityLightColor.rgb * cityPattern * isLand * (0.45 + 0.95 * coastalBoost) *
    (1.0 - polarMask) * (1.0 - desertMask * 0.68) * nightMask * cityStrength * 2.3 * (1.0 - cloudAlpha * 0.68);

  let cosTheta = dot(-V, L);
  let rayleighPhase = (3.0 / (16.0 * 3.14159265)) * (1.0 + cosTheta * cosTheta);
  let miePhase = bpCornetteShanks(cosTheta, aura.u_mieBeta.w);
  let rayleighPeak = max(aura.u_rayleighBeta.r, max(aura.u_rayleighBeta.g, aura.u_rayleighBeta.b));
  let rayleighHue = aura.u_rayleighBeta.rgb / max(rayleighPeak, 1e-4);
  let rayleighSky = mix(rayleighHue, vec3<f32>(0.14, 0.58, 1.0), isEarth * 0.64);

  let sunLimb = smoothstep(-0.12, 0.34, ndotl);
  let limbBroad = pow(1.0 - ndotv, 2.4);
  let limbSharp = pow(1.0 - ndotv, 3.5);
  let limbCore = pow(1.0 - ndotv, 7.0);
  let atmoMode = aura.u_sunDirection.w;

  let aerialHaze = rayleighSky * limbBroad * 0.24 * sunLimb * (0.65 + 0.35 * isEarth);
  let limbGlow = rayleighSky * (limbSharp * 1.05 + limbCore * 1.75) * (0.76 + 0.40 * rayleighPhase * 6.0) * sunLimb;
  let miePeak = max(aura.u_mieBeta.r, max(aura.u_mieBeta.g, aura.u_mieBeta.b));
  let mieGlow = (aura.u_mieBeta.rgb / max(miePeak, 1e-4)) * miePhase * 0.14 * limbSharp * sunLimb;
  let sunsetGlow = vec3<f32>(1.0, 0.50, 0.18) * sunsetBand * (0.012 + 0.34 * limbSharp) * (0.45 + 0.55 * isEarth);
  let twilightRim = rayleighSky * pow(1.0 - ndotv, 5.2) * 0.14 * smoothstep(-0.58, 0.08, ndotl);

  let brunetonAtmo = (aerialHaze + limbGlow + mieGlow + sunsetGlow + twilightRim) * aura.u_atmoScales.w;
  let fresnelRim = (rayleighSky * (limbSharp * 0.95 + limbCore * 0.65) * sunLimb + sunsetGlow * 0.5) * aura.u_atmoScales.w;
  let atmosphere = mix(fresnelRim, brunetonAtmo, atmoMode);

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
    u_oceanColor: Object.freeze({ type: "vec4", value: [desc.oceanColor[0], desc.oceanColor[1], desc.oceanColor[2], preset === "earth" ? 1.0 : 0.0] }),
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
