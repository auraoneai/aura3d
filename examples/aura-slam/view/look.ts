/**
 * GU47 WP-11 (G01) "World Tour broadcast": the venue look table (PRD §3.2 item 2). One row per venue: its hour and climate,
 * HDRI, sun (elevation / azimuth / colour / intensity / PCSS light size) or floodlights, fog, output preset and grade, bloom
 * and the signature-effect parameters (surface-coloured ball marks and bounce puffs). Presentation only (PRD D8): nothing
 * here is read by the sim, physics, scoring, input or replay.
 *
 * Sun angles use the engine look basis (`agent-api/looks/looks.ts` sunPosition): azimuth 0 = +Z (toward the broadcast
 * camera), 90 = +X. `?look=original` keeps today's four-light rig, flat backdrop and post stack (the 4.6.1 frame).
 */
import type { AuraColor, AuraHdriId, AuraPostPresetId, AuraSkyGradientMidBand, AuraSkyGradientHaze, AuraSkyGradientSunSpec, AuraVec3 } from "@aura3d/engine";
import { VENUES, type VenueId } from "../contract/venues";
import type { VenueHdriKey } from "./assets";

/** The six venue HDRIs are E-A catalogue ids (compile-time check). */
type CatalogueHdri<K extends AuraHdriId> = K;
export type VenueHdri = CatalogueHdri<VenueHdriKey>;

export interface VenueSun {
  readonly elevationDeg: number;
  readonly azimuthDeg: number;
  readonly color: AuraColor;
  readonly intensity: number;
  /** PCSS penumbra light size (world units at the receiver; larger = softer). */
  readonly lightSize: number;
  /** Approximate correlated colour temperature, for the art direction and the identity sheet. */
  readonly colorTemperatureK: number;
}

export interface VenueFloodlight {
  readonly name: string;
  readonly position: AuraVec3;
  readonly target: AuraVec3;
  readonly color: AuraColor;
  readonly intensity: number;
  readonly angle: number;
  readonly penumbra: number;
  readonly distance: number;
  readonly shadow: boolean;
}

export interface VenueFog {
  readonly color: AuraColor;
  /** exp2 fallback density (per metre); linear near/far keeps the court & stadium bowl 100% crisp with zero haze washout. */
  readonly density: number;
  /** Linear fog start distance (>= 65 m, clear past the stadium bowl). */
  readonly near: number;
  /** Linear fog end distance (>= 260 m, soft horizon blend only). */
  readonly far: number;
  /**
   * Volumetric fog stage at High and above only (TT-E2). Phase 2: off on every venue; on software WebGL2 the stage only
   * added extinction (no shafts) and washed the desert court and players out.
   */
  readonly volumetricAtHigh: boolean;
  /** Visible floodlight cones (TT-E2: hard court, 4). */
  readonly lightCones: number;
}

export interface VenueGrade {
  readonly preset: AuraPostPresetId;
  /** Linear output exposure multiplier (1 = the preset's own). */
  readonly exposure: number;
  readonly contrast: number;
  readonly saturation: number;
  /** White balance, -1 (cool) .. 1 (warm). */
  readonly temperature: number;
  /** -1 (green) .. 1 (magenta). */
  readonly tint: number;
  readonly bloom: { readonly intensity: number; readonly threshold: number };
  readonly vignette: number;
  /** TT-P3: the venue's authored `.cube` (a `slamLutAssets` key in view/assets.ts; `null` = no LUT). */
  readonly lut: string | null;
  /** TT-P3: LUT blend, 0..1. */
  readonly lutIntensity: number;
}

export type VenueBurstKind = "clay-puff" | "grass-flick" | "hard-skid" | "regolith-drift";

export interface VenueSignature {
  /** Registered bounce-puff preset (view/vfx.ts). */
  readonly burst: VenueBurstKind;
  /** Puff colour: the contract's `VENUES[].particleColor` (TT-V1 acceptance: burst within 20 dE of it). */
  readonly burstColor: AuraColor;
  /** Ball-mark decal colour (a darker or lighter take on the surface). */
  readonly markColor: AuraColor;
  readonly markOpacity: number;
  /** Seconds a mark stays; clay marks last the set. */
  readonly markLifetime: number;
}

export interface VenueSkyGradient {
  readonly zenith: AuraColor;
  readonly horizon: AuraColor;
  readonly ground: AuraColor;
  readonly mid?: readonly AuraSkyGradientMidBand[];
  readonly zenithBlend?: readonly [number, number];
  readonly haze?: AuraSkyGradientHaze;
  readonly sun?: AuraSkyGradientSunSpec;
  readonly dither?: boolean;
}

export interface VenueLook {
  readonly id: VenueId;
  readonly city: string;
  readonly timeOfDay: string;
  readonly hdri: VenueHdri;
  /** The size the row asks for; 2k copies are an E-A handoff (only 1k ships today, `public/hdri/<id>_1k.hdr`). */
  readonly hdriSize: "1k" | "2k";
  readonly environmentIntensity: number;
  readonly environmentRotationDeg: number;
  /** Background where the sky shows: the HDRI itself, or a solid colour. */
  readonly background: "hdri" | AuraColor;
  /** 5.7.2 stylized sky.gradient backdrop layer (captureEnvironment: false, affectsFog: true) on hard/clay/beach. */
  readonly skyGradient?: VenueSkyGradient;
  /** R23 athlete back-rim directional tint & intensity for value separation against dark stands/court. */
  readonly rimLight: { readonly color: AuraColor; readonly intensity: number };
  /** The sun; `null` on the night court. */
  readonly sun: VenueSun | null;
  /**
   * Night court only: the shadowed directional key standing in for the floodlight bank. The engine selects shadowed spots
   * (E-B multi-caster), but the default forward path renders sun cascades only (`Prd02ShadowBridge` `localLights: []`), so
   * hiding the directional at night would leave the athletes without a cast shadow. Swap point (one line each): set
   * `shadow: true` on the two far FLOODLIGHTS rows and `nightKey: null` once local tiles render (E-B handoff).
   */
  readonly nightKey?: VenueSun | null;
  readonly floodlights: readonly VenueFloodlight[];
  readonly fog: VenueFog | null;
  readonly grade: VenueGrade;
  readonly signature: VenueSignature;
  /** Seated crowd present (GU47 phase 3: the Moon seats a lunar crowd too; `?look=original` keeps it empty). */
  readonly crowd: boolean;
  /** Wind on palms and planters (TT-AN2); 0 on the Moon. */
  readonly wind: number;
}

const particle = (id: VenueId): AuraColor => VENUES.find((v) => v.id === id)?.particleColor ?? "#ffffff";

/**
 * Hard court: four corner masts aimed at the court quadrants so the court lights evenly (TT-L1: no centre hotspot). TT-L1
 * asks for the two far ones shadowed; until the forward path renders local shadow tiles they stay unshadowed and the night
 * key below casts (see `VenueLook.nightKey`).
 */
const FLOOD_COLOR = "#e6eeff";
export const FLOODLIGHTS: readonly VenueFloodlight[] = [
  { name: "flood-far-left", position: [-12.5, 15, -14.5], target: [-3.2, 0, -4.5], color: FLOOD_COLOR, intensity: 260, angle: 0.62, penumbra: 0.55, distance: 52, shadow: false },
  { name: "flood-far-right", position: [12.5, 15, -14.5], target: [3.2, 0, -4.5], color: FLOOD_COLOR, intensity: 260, angle: 0.62, penumbra: 0.55, distance: 52, shadow: false },
  { name: "flood-near-left", position: [-12.5, 15, 14.5], target: [-3.2, 0, 4.5], color: FLOOD_COLOR, intensity: 230, angle: 0.62, penumbra: 0.55, distance: 52, shadow: false },
  { name: "flood-near-right", position: [12.5, 15, 14.5], target: [3.2, 0, 4.5], color: FLOOD_COLOR, intensity: 230, angle: 0.62, penumbra: 0.55, distance: 52, shadow: false }
];

/** TT-E2: one visible haze cone per floodlight (night court only), from the lamp toward its aim point. */
export interface FloodCone { readonly id: string; readonly position: AuraVec3; readonly direction: AuraVec3; readonly length: number }
export const FLOOD_CONES: readonly FloodCone[] = FLOODLIGHTS.map((f, i) => {
  const d: AuraVec3 = [f.target[0] - f.position[0], f.target[1] - f.position[1], f.target[2] - f.position[2]];
  const len = Math.hypot(d[0], d[1], d[2]) || 1;
  return { id: `flood-cone-${i}`, position: f.position, direction: [d[0] / len, d[1] / len, d[2] / len], length: len * 0.92 };
});

/**
 * TT-E3: the Earth beyond the lunar court (sphere + `material.atmosphere` shell), 150 m from the broadcast eye (PRD).
 * With the TT-C1 v2 camera (eye [0, 15.5, 33.5], 26 degrees) the landscape frame's top edge is 10.9 degrees below the eye's
 * horizontal and the ground ends 13.9 degrees below it, so the starfield shows in that band; the Moon hides the
 * grandstand and the scoreboard gantry covers +-4 degrees of azimuth, so the Earth sits at azimuth -9, elevation -12.3
 * degrees: inside the 1280 x 720 frame (5.1% of its width) and the 390 x 844 one (8.3%). `classicPosition` is where the
 * 4.6.1 camera (`?cam=classic`) sees it on tall canvases (its landscape frame shows no sky).
 */
export const EARTH = {
  position: [-22.9, -16.5, -111.3] as AuraVec3,
  classicPosition: [-20, -18, -125] as AuraVec3,
  radius: 3.5,
  atmosphere: 1.07,
  ids: { planet: "moon-earth", shell: "moon-earth-atmosphere" }
} as const;

/** The night court's shadowed key: the far floodlight bank, high and cold, casting short shadows toward the camera. */
const NIGHT_KEY: VenueSun = { elevationDeg: 58, azimuthDeg: 180, color: FLOOD_COLOR, intensity: 2.4, lightSize: 1.4, colorTemperatureK: 6500 };

/**
 * GU47 phase 4 (rubric atmospheric_effects 3, "no haze, only a vague dark falloff"): every fogged venue runs its exp2 fog
 * near the 15%-at-45 m cap (the court stays clear; the far stands, gantry and HDRI horizon recede); desert stays densest.
 */
export const VENUE_LOOKS: Readonly<Record<VenueId, VenueLook>> = {
  hard: {
    id: "hard", city: "New York", timeOfDay: "floodlit night (21:30), cold-white floods on navy acrylic",
    hdri: "cobblestone_street_night", hdriSize: "1k", environmentIntensity: 0.5, environmentRotationDeg: 0, background: "hdri",
    skyGradient: {
      zenith: "#071022",
      horizon: "#1d3557",
      ground: "#081220",
      mid: [{ color: "#122442", blend: [0.02, 0.28] }],
      zenithBlend: [0.22, 0.78],
      haze: { color: "#2b4d7c", intensity: 0.36, falloff: 7 },
      dither: true
    },
    rimLight: { color: "#d6ebff", intensity: 0.54 },
    sun: null, nightKey: NIGHT_KEY,
    floodlights: FLOODLIGHTS,
    fog: { color: "#0b1426", density: 0.0024, near: 86, far: 320, volumetricAtHigh: false, lightCones: 4 },
    // 6.0 pass 2: exposure 1.22 -> 1.06 so the floodlit night court reads as night (the 6.0 AO, SSR and contact shadows
    // carried it to a flat daylight blue at 1.22), with a stronger floodlight bloom.
    grade: { preset: "arena-fight", exposure: 1.06, contrast: 1.34, saturation: 1.28, temperature: -0.08, tint: 0, bloom: { intensity: 0.45, threshold: 0.92 }, vignette: 0.34, lut: "slam-hard", lutIntensity: 0.7 },
    signature: { burst: "hard-skid", burstColor: particle("hard"), markColor: "#c9d6e3", markOpacity: 0.42, markLifetime: 9 },
    crowd: true, wind: 0
  },
  grass: {
    id: "grass", city: "London", timeOfDay: "late morning (11:00), soft sun on striped turf",
    hdri: "kloppenheim_02", hdriSize: "1k", environmentIntensity: 0.9, environmentRotationDeg: 0, background: "hdri",
    rimLight: { color: "#fff7e2", intensity: 0.48 },
    sun: { elevationDeg: 40, azimuthDeg: 120, color: "#fff1dc", intensity: 2.6, lightSize: 0.9, colorTemperatureK: 5600 },
    floodlights: [],
    fog: { color: "#cfdbe6", density: 0.0019, near: 92, far: 340, volumetricAtHigh: false, lightCones: 0 },
    grade: { preset: "daylight-outdoor", exposure: 1, contrast: 1.2, saturation: 1.14, temperature: 0.06, tint: -0.02, bloom: { intensity: 0.3, threshold: 0.9 }, vignette: 0.26, lut: "slam-grass", lutIntensity: 1 },
    signature: { burst: "grass-flick", burstColor: particle("grass"), markColor: "#cfe0b4", markOpacity: 0.32, markLifetime: 12 },
    crowd: true, wind: 0.35
  },
  clay: {
    id: "clay", city: "Paris", timeOfDay: "late afternoon (18:30), 18-degree golden raking light on terracotta",
    hdri: "venice_sunset", hdriSize: "1k", environmentIntensity: 0.8, environmentRotationDeg: 0, background: "hdri",
    skyGradient: {
      zenith: "#34517a",
      horizon: "#f2b87d",
      ground: "#73422b",
      mid: [{ color: "#b97f7c", blend: [0.04, 0.32] }],
      zenithBlend: [0.24, 0.82],
      haze: { color: "#f6c992", intensity: 0.32, falloff: 6.5 },
      sun: { elevationDeg: 18, azimuthDeg: 250, color: "#ffd9a0", glow: [{ exponent: 10, intensity: 0.26 }, { exponent: 48, intensity: 0.36 }], discIntensity: 1.6, discSoftness: 0.45 },
      dither: true
    },
    rimLight: { color: "#ffd29e", intensity: 0.52 },
    sun: { elevationDeg: 18, azimuthDeg: 250, color: "#ffc27a", intensity: 4.6, lightSize: 0.6, colorTemperatureK: 3400 },
    floodlights: [],
    fog: { color: "#e3a46a", density: 0.0026, near: 84, far: 310, volumetricAtHigh: false, lightCones: 0 },
    grade: { preset: "cinematic-film", exposure: 1.45, contrast: 1.3, saturation: 1.18, temperature: 0.18, tint: 0.02, bloom: { intensity: 0.36, threshold: 0.86 }, vignette: 0.32, lut: "slam-clay", lutIntensity: 1 },
    signature: { burst: "clay-puff", burstColor: particle("clay"), markColor: "#8e3e1f", markOpacity: 0.55, markLifetime: 900 },
    crowd: true, wind: 0.2
  },
  desert: {
    id: "desert", city: "Dubai", timeOfDay: "noon (12:30), white-hot sun through dust haze",
    hdri: "outdoor-midday", hdriSize: "2k", environmentIntensity: 0.75, environmentRotationDeg: 0, background: "hdri",
    rimLight: { color: "#fff2d6", intensity: 0.42 },
    // GU47 phase 4 (p4-r1 frame: the 72-degree sun behind the camera left the athletes without a visible shadow): a 52-degree
    // early-afternoon sun from beyond the far baseline throws short shadows toward the broadcast camera.
    sun: { elevationDeg: 52, azimuthDeg: 160, color: "#fffaf0", intensity: 4.6, lightSize: 0.4, colorTemperatureK: 6200 },
    floodlights: [],
    fog: { color: "#e8d2b0", density: 0.0032, near: 78, far: 288, volumetricAtHigh: false, lightCones: 0 },
    grade: { preset: "daylight-outdoor", exposure: 1.1, contrast: 1.28, saturation: 1.16, temperature: 0.1, tint: 0, bloom: { intensity: 0.28, threshold: 0.9 }, vignette: 0.24, lut: "slam-desert", lutIntensity: 1 },
    signature: { burst: "hard-skid", burstColor: particle("desert"), markColor: "#d7c19c", markOpacity: 0.4, markLifetime: 9 },
    crowd: true, wind: 0.5
  },
  beach: {
    id: "beach", city: "Tropical Beach", timeOfDay: "golden hour (18:00), warm sun on pale sand",
    hdri: "sunset-dramatic", hdriSize: "2k", environmentIntensity: 0.7, environmentRotationDeg: 0, background: "hdri",
    skyGradient: {
      zenith: "#1f6c8a",
      horizon: "#f5cfa1",
      ground: "#488f93",
      mid: [{ color: "#68b0b8", blend: [0.02, 0.26] }],
      zenithBlend: [0.22, 0.78],
      haze: { color: "#fae1bf", intensity: 0.34, falloff: 7 },
      sun: { elevationDeg: 22, azimuthDeg: 290, color: "#ffd8ab", glow: [{ exponent: 10, intensity: 0.24 }, { exponent: 54, intensity: 0.34 }], discIntensity: 1.5, discSoftness: 0.4 },
      dither: true
    },
    rimLight: { color: "#ffe0bd", intensity: 0.52 },
    sun: { elevationDeg: 22, azimuthDeg: 290, color: "#ffc596", intensity: 3.8, lightSize: 0.6, colorTemperatureK: 3600 },
    floodlights: [],
    fog: { color: "#f2dcc0", density: 0.0022, near: 88, far: 325, volumetricAtHigh: false, lightCones: 0 },
    grade: { preset: "cinematic-film", exposure: 1.2, contrast: 1.3, saturation: 1.2, temperature: 0.08, tint: 0, bloom: { intensity: 0.36, threshold: 0.86 }, vignette: 0.3, lut: "slam-beach", lutIntensity: 0.6 },
    signature: { burst: "hard-skid", burstColor: particle("beach"), markColor: "#b9e3df", markOpacity: 0.38, markLifetime: 9 },
    crowd: true, wind: 0.6
  },
  moon: {
    id: "moon", city: "The Moon", timeOfDay: "lunar day, one hard sun on grey regolith, Earth in view",
    hdri: "deep_space_starfield", hdriSize: "2k", environmentIntensity: 0.22, environmentRotationDeg: 0, background: "hdri",
    rimLight: { color: "#b6d8ff", intensity: 0.35 },
    sun: { elevationDeg: 25, azimuthDeg: 60, color: "#fff6e8", intensity: 7, lightSize: 0.05, colorTemperatureK: 5600 },
    floodlights: [],
    fog: null,
    // GU47 phase 3 (blind panel: grey, desaturated, muddy): a cleaner grade with the LUT at 0.55 so the cobalt court, the
    // crowd and the Earth keep their colour against the neutral regolith; contrast carries the hard lunar light.
    grade: { preset: "space", exposure: 1.2, contrast: 1.32, saturation: 1.08, temperature: -0.04, tint: 0, bloom: { intensity: 0.34, threshold: 0.86 }, vignette: 0.3, lut: "slam-moon", lutIntensity: 0.55 },
    signature: { burst: "regolith-drift", burstColor: particle("moon"), markColor: "#6f747a", markOpacity: 0.5, markLifetime: 30 },
    crowd: true, wind: 0
  }
};

export const VENUE_LOOK_ORDER: readonly VenueId[] = ["hard", "grass", "clay", "desert", "beach", "moon"];

/** The row for a venue id (unknown ids fall back to the hard court, like `venueKey`). */
export function venueLook(venue: string | null | undefined): VenueLook {
  return (venue && (VENUE_LOOKS as Record<string, VenueLook>)[venue]) || VENUE_LOOKS.hard;
}

/** Directional key position from the row's sun angles (engine look basis). */
export function sunPosition(sun: Pick<VenueSun, "elevationDeg" | "azimuthDeg">, distance = 40): AuraVec3 {
  const el = (sun.elevationDeg * Math.PI) / 180;
  const az = (sun.azimuthDeg * Math.PI) / 180;
  return [distance * Math.cos(el) * Math.sin(az), distance * Math.sin(el), distance * Math.cos(el) * Math.cos(az)];
}

/** Served path of a catalogue HDRI (E-A ships one 1k copy per id; 2k copies are requested in the lane report). */
export function venueHdriUrl(look: Pick<VenueLook, "hdri">): string {
  return `/hdri/${look.hdri}_1k.hdr`;
}

/** `?look=original` keeps today's look (the 4.6.1 frame); see ui/lookMode.ts for the per-venue fallback. */
export { lookMode } from "../ui/lookMode";
