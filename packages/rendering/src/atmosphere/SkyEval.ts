// PRD-07 — unified sky evaluation: picks the model, evaluates on CPU, packs
// the uniform block the GPU sky program consumes.

import type { AuraSkySpecLike } from "../contracts/atmosphere";
import { preethamEvaluate, preethamFrame, sunDirection, type PreethamFrame, type PreethamSpec, type Vec3 } from "./PreethamSky";
import { gradientEvaluate, gradientFrame, type GradientFrame, type GradientSpec } from "./GradientSky";
import { starFrame, starVisibilityAtSunElevation, type StarFrame, type StarSpec } from "./StarField";
import { cloudFrame, type CloudFrame, type CloudSpec } from "./CloudLayer";
import {
  HILLAIRE_ATMOSPHERE_PRESETS,
  evaluateHillaireSky,
  hillaireAtmosphereFrame,
  type HillaireAtmosphereFrame,
  type HillaireAtmospherePreset,
  type HillaireAtmosphereSpec,
  type HillairePlanet
} from "./HillaireAtmosphere";

export type { StarSpec } from "./StarField";
export type { CloudSpec } from "./CloudLayer";

export type SkyModel = "preetham" | "gradient" | "hillaire" | "hdri" | "cubemap" | "color" | "none";

/** §8.5 moon spec (elevation/azimuth degrees + phase 0..1 illumination). */
export interface MoonSpec {
  readonly elevationDeg?: number;
  readonly azimuthDeg?: number;
  /** Lunar phase 0..1: 0 = new, 0.5 = full, 1 = new. */
  readonly phase?: number;
  readonly color?: string | Vec3;
  readonly intensity?: number;
  readonly size?: number;
}

export interface MoonFrame {
  readonly direction: Vec3;
  readonly phase: number;
  readonly color: Vec3;
  readonly intensity: number;
  readonly size: number;
}

export interface SkyFrame {
  readonly model: SkyModel;
  readonly preetham?: PreethamFrame;
  readonly gradient?: GradientFrame;
  /** `sky.hillaire(...)`: the resolved Hillaire (EGSR 2020) multi-scattering atmosphere. */
  readonly hillaire?: HillaireAtmosphereFrame;
  readonly color: Vec3;
  readonly intensity: number;
  readonly stars: StarFrame;
  readonly clouds: CloudFrame;
  readonly moon: MoonFrame | null;
  readonly showStars: boolean;
}

function hexToLinear(c: string): Vec3 {
  if (c.startsWith("#") && c.length === 7) {
    const lin = (v: number) => Math.pow(v / 255, 2.2);
    return [lin(parseInt(c.slice(1, 3), 16)), lin(parseInt(c.slice(3, 5), 16)), lin(parseInt(c.slice(5, 7), 16))];
  }
  return [1, 1, 1];
}

/** Resolve the optional `moon` spec field; null disables the disc. */
export function moonFrame(raw: unknown): MoonFrame | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as MoonSpec;
  const elevationDeg = o.elevationDeg ?? 0;
  const azimuthDeg = o.azimuthDeg ?? 0;
  const direction = sunDirection({ elevationDeg, azimuthDeg });
  const phase = Math.max(0, Math.min(1, o.phase ?? 0.5));
  const color = Array.isArray(o.color)
    ? [Number(o.color[0] ?? 1), Number(o.color[1] ?? 1), Number(o.color[2] ?? 1)] as Vec3
    : hexToLinear((o.color as string) ?? "#dbeafe");
  return {
    direction,
    phase,
    color,
    intensity: o.intensity ?? 0.8,
    size: o.size ?? 0.042 // radians — legacy moon disc angular radius
  };
}

const HILLAIRE_PLANETS: ReadonlySet<string> = new Set<HillairePlanet>(["earth", "mars", "titan"]);
/** Star count of `sky.hillaire({ stars: true })` (the builder default), which maps to the shader's default density. */
const HILLAIRE_DEFAULT_STAR_COUNT = 900;
const HILLAIRE_DEFAULT_STAR_DENSITY = 0.7;

/**
 * Map the engine's `sky.hillaire` spec (`{ model: "hillaire", planet, preset, sun: { elevationDeg, azimuthDeg },
 * turbidity, ozone, exposure, cameraAltitudeKm, groundAlbedo?, stars: { enabled, count, brightness } }`) onto the
 * rendering atmosphere spec. Unknown planets/presets fall back to Earth instead of reaching the preset table.
 */
export function hillaireSpecFromSky(s: Readonly<Record<string, unknown>>): HillaireAtmosphereSpec {
  const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
  const preset = typeof s.preset === "string" && Object.prototype.hasOwnProperty.call(HILLAIRE_ATMOSPHERE_PRESETS, s.preset)
    ? (s.preset as HillaireAtmospherePreset) : undefined;
  const planet = typeof s.planet === "string" && HILLAIRE_PLANETS.has(s.planet) ? (s.planet as HillairePlanet) : undefined;
  const sun = (s.sun && typeof s.sun === "object" ? s.sun : {}) as Readonly<Record<string, unknown>>;
  const rawStars = s.stars;
  let stars: HillaireAtmosphereSpec["stars"];
  if (typeof rawStars === "boolean") stars = rawStars;
  else if (rawStars && typeof rawStars === "object") {
    const o = rawStars as Readonly<Record<string, unknown>>;
    const count = num(o.count) ?? HILLAIRE_DEFAULT_STAR_COUNT;
    stars = o.enabled === false || count <= 0 ? false : {
      density: num(o.density) ?? (HILLAIRE_DEFAULT_STAR_DENSITY * count) / HILLAIRE_DEFAULT_STAR_COUNT,
      intensity: num(o.brightness) ?? num(o.intensity) ?? 1
    };
  }
  const spec: { -readonly [K in keyof HillaireAtmosphereSpec]: HillaireAtmosphereSpec[K] } = {};
  if (preset) spec.preset = preset;
  if (planet) spec.planet = planet;
  const elevation = num(sun.elevationDeg);
  const azimuth = num(sun.azimuthDeg);
  if (elevation !== undefined) spec.sunElevationDeg = elevation;
  if (azimuth !== undefined) spec.sunAzimuthDeg = azimuth;
  for (const key of ["turbidity", "ozone", "exposure", "cameraAltitudeKm"] as const) {
    const value = num(s[key]);
    if (value !== undefined) spec[key] = value;
  }
  if (typeof s.groundAlbedo === "string") spec.groundAlbedo = hexToLinear(s.groundAlbedo);
  if (stars !== undefined) spec.stars = stars;
  return spec;
}

export function skyFrame(spec: AuraSkySpecLike | null | undefined): SkyFrame {
  const s = spec ?? {};
  const model = (s.model as SkyModel) ?? "none";
  const stars = starFrame(s.stars);
  const clouds = cloudFrame(s.clouds);
  const moon = moonFrame(s.moon);
  const base: SkyFrame = {
    model,
    color: [0, 0, 0],
    intensity: (s.intensity as number) ?? 1,
    stars,
    clouds,
    moon,
    showStars: stars.density > 0
  };
  switch (model) {
    case "preetham": {
      const preetham = preethamFrame(s as unknown as PreethamSpec);
      const sunElevationDeg = (Math.asin(Math.max(-1, Math.min(1, preetham.sunDirection[1]))) * 180) / Math.PI;
      // Stars dim as the sun approaches — fade law from StarField (0 above 6°).
      const visibility = starVisibilityAtSunElevation(sunElevationDeg);
      return { ...base, preetham, stars: { ...stars, intensity: stars.intensity * Math.max(0.0001, visibility) }, showStars: true };
    }
    case "gradient": {
      const gradient = gradientFrame(s as unknown as GradientSpec);
      const sunElevationDeg = gradient.sunDirection
        ? (Math.asin(Math.max(-1, Math.min(1, gradient.sunDirection[1]))) * 180) / Math.PI
        : -90;
      const visibility = starVisibilityAtSunElevation(sunElevationDeg);
      return { ...base, gradient, stars: { ...stars, intensity: stars.intensity * Math.max(0.0001, visibility) }, showStars: stars.density > 0 };
    }
    case "hillaire": {
      // Stars, the sun disc and twilight fade live inside the Hillaire program (u_discStars); the classic
      // star/cloud/moon layers of the Preetham/gradient program do not apply to this model.
      const hillaire = hillaireAtmosphereFrame(hillaireSpecFromSky(s as Readonly<Record<string, unknown>>));
      return { ...base, hillaire, showStars: hillaire.starDensity > 0 && hillaire.starIntensity > 0 };
    }
    case "color":
      return { ...base, color: ((s.color ?? s.value ?? [0, 0, 0]) as Vec3) };
    default:
      return base;
  }
}

/** CPU radiance along `dir` for horizonRadiance + tests. */
export function evaluateSky(frame: SkyFrame, dir: Vec3): Vec3 {
  switch (frame.model) {
    case "preetham":
      return frame.preetham ? preethamEvaluate(frame.preetham, dir) : [0, 0, 0];
    case "gradient":
      return frame.gradient ? gradientEvaluate(frame.gradient, dir) : [0, 0, 0];
    case "hillaire":
      return frame.hillaire ? evaluateHillaireSky(frame.hillaire, dir, { steps: 12, includeSunDisc: false }) : [0, 0, 0];
    case "color":
      return frame.color;
    default:
      return [0, 0, 0];
  }
}

/** GPU sky program defines — one program per (model, stars, clouds, moon) combo. */
export interface SkyProgramDefines {
  /** `STYLIZED`: a gradient sky on the 5.7.0 stylised profile (its own program; classic gradients keep `GRADIENT`). */
  readonly model: "PREETHAM" | "GRADIENT" | "STYLIZED" | "HILLAIRE" | "COLOR" | "NONE";
  readonly stars: boolean;
  readonly clouds: boolean;
  readonly sunDisc: boolean;
  readonly moon: boolean;
  /** P4-T7 — background fog: apply a3dApplyFog at backgroundDistance. */
  readonly fog: boolean;
}

export function skyProgramDefines(frame: SkyFrame, extra?: { readonly fog?: boolean }): SkyProgramDefines {
  return {
    model:
      frame.model === "preetham" ? "PREETHAM" :
      frame.model === "gradient" ? (frame.gradient?.stylized ? "STYLIZED" : "GRADIENT") :
      frame.model === "hillaire" && frame.hillaire ? "HILLAIRE" :
      frame.model === "color" ? "COLOR" : "NONE",
    stars: frame.showStars,
    // The Hillaire program has no 2D cloud deck or moon disc (its volumetric clouds are a separate system).
    clouds: frame.model !== "hillaire" && frame.clouds.coverage > 0,
    sunDisc: true,
    moon: frame.model !== "hillaire" && frame.moon !== null,
    fog: extra?.fog === true
  };
}

export function skyProgramKey(d: SkyProgramDefines): string {
  return `prd07.sky.${d.model}${d.stars ? ".stars" : ""}${d.clouds ? ".clouds" : ""}${d.sunDisc ? ".disc" : ""}${d.moon ? ".moon" : ""}${d.fog ? ".fog" : ""}`;
}
