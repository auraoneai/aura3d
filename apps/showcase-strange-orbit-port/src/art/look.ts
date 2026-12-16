/**
 * GU47 WP-25 (lane g15) look table for Craterline GP: "Gouache on the crater rim".
 *
 * One row per variant (PRD §3.2 item 2). `gouache` is the default; `?look=original` keeps the 4.6.1 look (same rig
 * positions, colours and post values as before GU47) so before/after captures can run on one build.
 * Sector rows (SO47-L3) retint the key and the haze per PALETTE_STOP colour family; `sectorAt(s)` picks one.
 * Pure data plus small helpers: no engine calls, so unit tests import it without a renderer.
 */
import { PALETTE_STOPS } from "../../../../examples/strange-orbit-port/palette";

export type OrbitLook = "gouache" | "original";
export type SectorId = "warm" | "violet" | "jade" | "opal";
export type Vec3 = readonly [number, number, number];

/** `?look=original` (today's look) or the default gouache look. */
export function lookFromSearch(search: string | null | undefined): OrbitLook {
  const raw = search ? new URLSearchParams(search).get("look") : null;
  return raw === "original" ? "original" : "gouache";
}

export interface DirectionalRow {
  /** World position of the light (it aims at the origin, the centre of the orbit ring). */
  readonly position: Vec3;
  readonly color: string;
  readonly intensity: number;
}

export interface LookRow {
  readonly id: OrbitLook;
  readonly timeOfDay: string;
  readonly sky: string;
  readonly key: DirectionalRow & { readonly elevationDeg: number; readonly azimuthDeg: number; readonly cascades: 2 | 3; readonly filter: "pcf" | "pcss"; readonly maxDistance: number; readonly softness: number };
  readonly fill: DirectionalRow | null;
  /** SO47-L2: warm unshadowed directional from the gas giant. */
  readonly planetshine: DirectionalRow | null;
  readonly hemisphere: { readonly sky: string; readonly ground: string; readonly intensity: number };
  /** Environment: the captured nebula/planet probe (SO47-E1) or the neutral room. */
  readonly environment: { readonly kind: "capture" | "neutral"; readonly intensity: number };
  /** Scene fog the custom shaders read through `u_a3dFogColor` / `u_a3dFogDensity` (exp2) and procedural nodes get from the engine. */
  readonly fog: { readonly color: string; readonly density: number; readonly maxOpacity: number; readonly heightMist: number } | null;
  readonly post: {
    readonly bloom: { readonly intensity: number; readonly threshold: number; readonly radius: number };
    readonly grade: { readonly contrast: number; readonly saturation: number; readonly vibrance?: number };
    readonly vignette: { readonly intensity: number; readonly smoothness: number };
    readonly grain: { readonly intensity: number; readonly size: number } | null;
  };
  readonly camera: { readonly baseFov: number; readonly boostKick: number; readonly landingKick: number; readonly leanRollDeg: number };
  readonly planet: { readonly position: Vec3; readonly size: number; readonly ring: boolean; readonly moon: boolean };
  /** Output exposure in EV (pre-tone-map `output.exposure = 2^ev`); 0 keeps the 4.6.1 exposure. */
  readonly exposureEV: number;
  /** Signature-effect parameters: gouache brush scale and split-tone strength in the custom shaders (0 = off). */
  readonly signature: { readonly brush: number; readonly splitTone: number };
}

const DEG = Math.PI / 180;

/** Light position `distance` metres away at `elevationDeg` above the horizon and `azimuthDeg` from +X toward +Z. */
export function lightPosition(elevationDeg: number, azimuthDeg: number, distance = 600): Vec3 {
  const e = elevationDeg * DEG;
  const a = azimuthDeg * DEG;
  return [Math.cos(e) * Math.cos(a) * distance, Math.sin(e) * distance, Math.cos(e) * Math.sin(a) * distance];
}

/**
 * Gas giant placement (SO47-E2): outside the orbit ring on -X, so at the start grid (riders face +Z, left is +X) it
 * fills the right of the sky while the 18-degree key comes from the left.
 */
export const GIANT_POSITION: Vec3 = [-880, 70, 120];

export const GOUACHE_SKY_GRADIENT = {
  name: "lunar-sky-gradient",
  zenith: "#01030b",
  horizon: "#091b33",
  ground: "#02040a",
  mid: [
    { color: "#051126", blend: [-0.04, 0.12] },
    { color: "#0c1c3e", blend: [0.05, 0.28] },
    { color: "#191538", blend: [0.16, 0.44] }
  ],
  zenithBlend: [0.22, 0.85],
  groundBlend: [0, 0.18],
  horizonHeight: -0.015,
  horizonSharpness: 1.35,
  haze: { color: "#0c2240", intensity: 0.08, falloff: 10 },
  dither: true,
  sun: {
    elevationDeg: 22,
    azimuthDeg: 90,
    color: "#fff3dc",
    intensity: 1.15,
    glow: [
      { exponent: 12, intensity: 0.14 },
      { exponent: 64, intensity: 0.34 }
    ],
    discIntensity: 0.35,
    discSoftness: 0.38,
    discBlend: "replace"
  },
  captureEnvironment: false,
  affectsFog: false
} as const;

/** Sunlit crescent Earthrise sphere suspended above the forward-east crater rim. */
export const EARTHRISE_POSITION: Vec3 = [540, 152, 490];

export const LOOKS: Readonly<Record<OrbitLook, LookRow>> = {
  gouache: {
    id: "gouache",
    timeOfDay: "deep velvety cosmos with dramatic solar key and cool cerulean Earthshine bounce",
    sky: "velvety deep-space cosmos with subtle sapphire/gold nebula band, banded gas giant, and luminous crescent Earthrise",
    key: { elevationDeg: 24, azimuthDeg: -38, position: lightPosition(24, -38), color: "#fff1d4", intensity: 4.4, cascades: 3, filter: "pcss", maxDistance: 210, softness: 1.2 },
    fill: null,
    // Cool planetary Earthshine bounce rim opposite the golden solar key so spacecraft hulls gleam warm-gold vs cool-blue.
    planetshine: { position: [EARTHRISE_POSITION[0], EARTHRISE_POSITION[1] + 90, EARTHRISE_POSITION[2]], color: "#4cb8ff", intensity: 1.1 },
    hemisphere: { sky: "#68b0ff", ground: "#221a28", intensity: 0.68 },
    environment: { kind: "capture", intensity: 1.25 },
    fog: { color: "#030610", density: 0.00022, maxOpacity: 0.22, heightMist: 0.12 },
    post: {
      // Lush HDR bloom on thruster plumes, orbital rings, lamps and energy beacons without blowing out the hulls.
      bloom: { intensity: 0.64, threshold: 0.96, radius: 0.52 },
      grade: { contrast: 1.2, saturation: 1.24, vibrance: 0.26 },
      vignette: { intensity: 0.28, smoothness: 0.64 },
      grain: { intensity: 0.018, size: 1.4 }
    },
    camera: { baseFov: 64, boostKick: 11, landingKick: 5, leanRollDeg: 2.2 },
    planet: { position: GIANT_POSITION, size: 520, ring: true, moon: true },
    // Clean exposure so metallic/clearcoat spacecraft gleam razor-sharp without clipping to solid white.
    exposureEV: 0.28,
    signature: { brush: 1, splitTone: 1 }
  },
  original: {
    id: "original",
    timeOfDay: "4.6.1 look: high warm key, cool fill",
    sky: "nebula dome + small planet overhead, neutral room environment",
    key: { elevationDeg: 52.7, azimuthDeg: -45, position: [150, 280, -150], color: "#ffd09a", intensity: 2.6, cascades: 2, filter: "pcf", maxDistance: 160, softness: 0.8 },
    fill: { position: [-140, 80, 210], color: "#8195bc", intensity: 1.0 },
    planetshine: null,
    hemisphere: { sky: "#f8d4a0", ground: "#2f3957", intensity: 1.1 },
    environment: { kind: "neutral", intensity: 0.9 },
    fog: { color: "#090d1a", density: 0.00024, maxOpacity: 0.28, heightMist: 0 },
    post: {
      bloom: { intensity: 0.5, threshold: 0.78, radius: 0.55 },
      grade: { contrast: 1.06, saturation: 1.14 },
      vignette: { intensity: 0.22, smoothness: 0.7 },
      grain: null
    },
    camera: { baseFov: 72, boostKick: 0, landingKick: 0, leanRollDeg: 0 },
    planet: { position: [-17, 83, 48], size: 300, ring: false, moon: false },
    exposureEV: 0,
    signature: { brush: 0, splitTone: 0 }
  }
};

/** Linear output exposure multiplier for a look (`output.exposure`). */
export function lookExposure(look: OrbitLook, search?: string | null): number {
  // `?ev=<n>` overrides the EV for calibration captures on the software-WebGL2 runner (debug only, -2..4).
  const raw = search ? new URLSearchParams(search).get("ev") : null;
  const ev = raw === null ? Number.NaN : Number(raw);
  return 2 ** (Number.isFinite(ev) && ev >= -2 && ev <= 4 ? ev : LOOKS[look].exposureEV);
}

export interface SectorRow {
  readonly id: SectorId;
  readonly keyColor: string;
  readonly keyIntensity: number;
  readonly fogColor: string;
  readonly fogDensity: number;
  /** Hue rotation of the nebula dome in turns (SO47-E2 "nebula shifts per sector"). */
  readonly nebulaShift: number;
}

/** SO47-L3: key tint and haze per painted sector (warm, violet, jade, opal). */
export const SECTORS: Readonly<Record<SectorId, SectorRow>> = {
  warm: { id: "warm", keyColor: "#fff0d2", keyIntensity: 4.4, fogColor: "#040712", fogDensity: 0.00022, nebulaShift: 0 },
  violet: { id: "violet", keyColor: "#eee4ff", keyIntensity: 4.1, fogColor: "#060616", fogDensity: 0.00024, nebulaShift: 0.08 },
  jade: { id: "jade", keyColor: "#e4fff5", keyIntensity: 4.2, fogColor: "#030b14", fogDensity: 0.00023, nebulaShift: -0.1 },
  opal: { id: "opal", keyColor: "#fff0f4", keyIntensity: 4.3, fogColor: "#050814", fogDensity: 0.00021, nebulaShift: 0.16 }
};

/** Seconds the key and haze take to move to a new sector (SO47-L3). */
export const SECTOR_LERP_SECONDS = 1.5;

/** The painted sector at course distance `s`: the PALETTE_STOP the rider is in (the unused `night` palette maps to violet). */
export function sectorAt(s: number): SectorId {
  const lap = PALETTE_STOPS[PALETTE_STOPS.length - 1]![0];
  const t = ((s % lap) + lap) % lap;
  let name = PALETTE_STOPS[0]![1];
  for (const [at, palette] of PALETTE_STOPS) {
    if (t >= at) name = palette;
    else break;
  }
  return name === "jade" || name === "opal" || name === "violet" ? name : name === "night" ? "violet" : "warm";
}

/** Reduced motion (PRD §6.3): FOV kicks and lean roll drop to 0, particle emission halves. */
export const REDUCED_MOTION_LOOK = { fovKick: 0, roll: 0, emission: 0.5 } as const;
