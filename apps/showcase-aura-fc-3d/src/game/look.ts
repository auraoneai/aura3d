// Aura FC 3D — GU47 look table (WP-19 "Floodlight football in weather"): one row per venue.
//
// Pure data (no engine imports beyond types), so unit tests and the art-direction audit read it without a renderer.
// Each row is the PRD 3.2 look-table contract for one variant (`?venue=<id>`, tests/browser/game-luma-targets.ts):
// look preset, sky or HDRI, sun / key, the main-stand flood, rim, fog, post preset, grade, bloom, vignette / grain /
// chromatic aberration, weather and the signature-effect parameters (rain streaks, haze shafts, wet turf).
//
// Lighting design (FC47-L1/L2/L3): the four night venues are lit by ONE shadowed key, the main-stand flood (PCSS
// spot on the far-right tower, back-lighting the rain toward the broadcast camera); the look's own key is a 0.4
// unshadowed front fill; a cool unshadowed rim sits opposite the camera; the other three towers are faked with one
// instanced light-pool batch (no extra lights: the art direction allows one shadowed light, and the Low tier caps
// lights per pixel). Night IBL is a low-intensity HDRI with `background: false` (the venue sky colour goes through
// the E-A look `background` override, so no studio HDRI paints the sky). The two day venues keep a cascaded sun.

import type { AuraHdriId, AuraPostPresetId } from "@aura3d/engine";
import type { VenueId } from "./types";

/** Look presets the venues use (FC47-L1: Munich, Kyoto, Favela on night-city; Glacier on polar-night). */
export type FcLookId = "night-city" | "polar-night" | "golden-hour" | "outdoor-day";
/** Weather per venue (FC47-S3): scene weather nodes, never `weather.precipitation` (up to 90 box streaks). */
export type FcWeather = "rain" | "drizzle" | "snow" | "dust" | "none";
/** Night IBL sources: night-2k (the qwantani night sky, served at /hdri/night-2k.hdr) or a catalogue HDRI. */
export type FcNightIbl = "night-2k" | Extract<AuraHdriId, "rooftop_night" | "cobblestone_street_night">;

export interface FcVenueLook {
  readonly look: FcLookId;
  /** Time of day shown on the identity sheet. */
  readonly timeOfDay: string;
  /** Venue sky colour: the scene background AND the look `background` override (E-A handoff, scene.ts). */
  readonly background: string;
  /** Catalogue HDRI drawn as the sky on day venues (background on); undefined = the look's own environment. */
  readonly skyHdri?: AuraHdriId;
  /** Night venues: low-intensity IBL with `background: false` (FC47-L1). */
  readonly nightIbl?: { readonly source: FcNightIbl; readonly intensity: number; readonly rotationDeg: number };
  /** Glacier: a real star sky (`sky.dayNight({ hour: 23, starLimit: 120 })`, sky node only), FC47-S1. */
  readonly starSky?: { readonly hour: number; readonly starLimit: number };
  readonly exposureEv: number;
  /** Look key direction: the sun on day venues, the 0.4 front fill on night venues. */
  readonly sun: { readonly elevationDeg: number; readonly azimuthDeg: number };
  readonly key: { readonly color: string; readonly intensity: number; readonly shadowed: boolean };
  /** Main-stand flood intensity (the night key when `floodShadow`; 0 = no flood light). */
  readonly flood: number;
  readonly floodColor: string;
  /** The main-stand flood casts the scene's one production shadow (PCSS 2048) on night venues. */
  readonly floodShadow: boolean;
  /** Cool unshadowed rim opposite the camera (FC47-L3); null = none. */
  readonly rim: { readonly color: string; readonly intensity: number; readonly azimuthDeg: number } | null;
  /** Look fog density scale (night-city / polar-night carry real fog, so this now does something). */
  readonly fog: number;
  readonly fogColor: string;
  /** Far-pushed stadium fog range (`near >= 95, far >= 380`) keeping emerald turf, touchlines & stands crisp. */
  readonly fogRange: { readonly near: number; readonly far: number };
  /** Output preset (FC47-P1); also rides on the look as its `output.preset` child. */
  readonly post: Extract<AuraPostPresetId, "arena-fight" | "neon-night" | "cinematic-film" | "daylight-outdoor">;
  readonly grade: { readonly contrast: number; readonly saturation: number; readonly temperature: number; readonly tint: number };
  readonly bloom: { readonly intensity: number; readonly threshold: number };
  readonly vignette: number;
  /** Film grain (FC47-P1: Favela only, 0 = none). */
  readonly grain: number;
  /** Chromatic aberration (FC47-P1: Kyoto only, 0 = none). */
  readonly chromaticAberration: number;
  readonly weather: FcWeather;
  /** Volumetric haze shafts at the main-stand tower (FC47-S2, god-ray density; 0 = off). */
  readonly shafts: number;
  /** Fake light-cone intensity under the towers (FC47-S2 "cones to 0.5"; 0 = no cones, day venues). */
  readonly cones: number;
  /** Turf roughness (FC47-M1: 0.35 wet on Munich and Kyoto). */
  readonly turfRoughness: number;
  /**
   * Pitch surface (FC47-M1): "grass" = the acg-grass005 set tiled 24x16 with normal and roughness maps under 30% mow
   * stripes; "ice" = clearcoat ice (Glacier); "plain" = today's flat colour (Favela dirt, Lagos sand, Uyuni salt).
   */
  readonly surface: "grass" | "ice" | "plain";
  /** FC47-M3: a planar mirror over the pitch under a thin water film (Uyuni); null = none. */
  readonly mirror: { readonly resolution: number; readonly tint: string } | null;
}

/**
 * Index (scene.ts tower list) of the main-stand flood: the far-right tower behind the main stand (-Z, opposite the
 * broadcast camera), so its shaft back-lights the rain toward the lens and its shadows fall toward the camera.
 */
export const MAIN_FLOOD_TOWER = 1;

export const VENUE_LOOKS: Readonly<Record<VenueId, FcVenueLook>> = {
  // Munich: storm navy night, cold-white floods, lime accent, rain slanting through the shafts.
  munich: {
    look: "night-city", timeOfDay: "21:30 storm night",
    background: "#0a1422", nightIbl: { source: "night-2k", intensity: 0.7, rotationDeg: 35 },
    exposureEv: 0.6, sun: { elevationDeg: 40, azimuthDeg: 15 }, key: { color: "#9fb4d6", intensity: 1.0, shadowed: false },
    flood: 3.8, floodColor: "#e4f0ff", floodShadow: true,
    rim: { color: "#bfd6ee", intensity: 0.30, azimuthDeg: 200 },
    fog: 0.16, fogColor: "#16243a", fogRange: { near: 195, far: 560 },
    post: "arena-fight", grade: { contrast: 1.12, saturation: 0.92, temperature: -0.18, tint: 0 },
    bloom: { intensity: 0.24, threshold: 0.8 }, vignette: 0.25, grain: 0, chromaticAberration: 0,
    weather: "rain", shafts: 0, cones: 0.28, turfRoughness: 0.35, surface: "grass", mirror: null
  },
  // Kyoto: lantern red and magenta in drizzle.
  kyoto: {
    look: "night-city", timeOfDay: "22:00 drizzle",
    background: "#120814", nightIbl: { source: "cobblestone_street_night", intensity: 0.65, rotationDeg: 210 },
    exposureEv: 0.6, sun: { elevationDeg: 45, azimuthDeg: 340 }, key: { color: "#d9a3c8", intensity: 1.0, shadowed: false },
    flood: 3.4, floodColor: "#ffe2d0", floodShadow: true,
    rim: { color: "#dfb4c4", intensity: 0.28, azimuthDeg: 160 },
    fog: 0.15, fogColor: "#2a1020", fogRange: { near: 190, far: 550 },
    post: "neon-night", grade: { contrast: 1.08, saturation: 1.12, temperature: 0.05, tint: 0.18 },
    bloom: { intensity: 0.3, threshold: 0.75 }, vignette: 0.25, grain: 0, chromaticAberration: 0.0015,
    weather: "drizzle", shafts: 0, cones: 0.26, turfRoughness: 0.35, surface: "grass", mirror: null
  },
  // Favela: sodium floods and dust in a walled cage.
  favela: {
    look: "night-city", timeOfDay: "20:45 dry heat",
    background: "#140d07", nightIbl: { source: "rooftop_night", intensity: 0.65, rotationDeg: 120 },
    exposureEv: 0.6, sun: { elevationDeg: 50, azimuthDeg: 30 }, key: { color: "#e0a868", intensity: 1.0, shadowed: false },
    flood: 3.5, floodColor: "#ffb066", floodShadow: true,
    rim: { color: "#e8ca9f", intensity: 0.28, azimuthDeg: 190 },
    fog: 0.14, fogColor: "#3a2814", fogRange: { near: 185, far: 540 },
    post: "arena-fight", grade: { contrast: 1.1, saturation: 1.05, temperature: 0.32, tint: -0.05 },
    bloom: { intensity: 0.22, threshold: 0.82 }, vignette: 0.25, grain: 0.05, chromaticAberration: 0,
    weather: "dust", shafts: 0, cones: 0.26, turfRoughness: 0.9, surface: "plain", mirror: null
  },
  // Lagos: low copper sun over the sea (golden-hour look, its own sky), cascaded sun shadow, soft floods.
  lagos: {
    look: "golden-hour", timeOfDay: "18:40 copper sunset",
    background: "#c27a4a",
    exposureEv: 1.35, sun: { elevationDeg: 16, azimuthDeg: 250 }, key: { color: "#ff9a52", intensity: 2.4, shadowed: true },
    flood: 0.9, floodColor: "#ffcf9e", floodShadow: false,
    rim: null,
    fog: 0.10, fogColor: "#c98a5a", fogRange: { near: 215, far: 620 },
    post: "cinematic-film", grade: { contrast: 1.08, saturation: 1.08, temperature: 0.3, tint: 0 },
    bloom: { intensity: 0.08, threshold: 0.96 }, vignette: 0.25, grain: 0, chromaticAberration: 0,
    weather: "none", shafts: 0, cones: 0, turfRoughness: 0.95, surface: "plain", mirror: null
  },
  // Uyuni: pale dawn on a mirror flat (spruit_sunrise drawn as the sky, low warm cascaded key). Phase 2: the PRD's
  // exposure -0.9 measured mean 29 on software WebGL2 (band 150-190), so the exposure is tuned from the capture.
  uyuni: {
    look: "outdoor-day", timeOfDay: "06:40 pale dawn",
    background: "#c9d4e0", skyHdri: "spruit_sunrise",
    exposureEv: 1.45, sun: { elevationDeg: 22, azimuthDeg: 100 }, key: { color: "#ffd0a0", intensity: 2.2, shadowed: true },
    flood: 0, floodColor: "#f4f8ff", floodShadow: false,
    rim: null,
    fog: 0.08, fogColor: "#d6dde6", fogRange: { near: 225, far: 650 },
    post: "daylight-outdoor", grade: { contrast: 1.0, saturation: 0.92, temperature: 0.12, tint: 0 },
    bloom: { intensity: 0.06, threshold: 0.97 }, vignette: 0.25, grain: 0, chromaticAberration: 0,
    weather: "none", shafts: 0, cones: 0, turfRoughness: 0.2, surface: "plain", mirror: { resolution: 256, tint: "#eef3f8" }
  },
  // Glacier: polar night under a live aurora, with snow; real star sky.
  glacier: {
    look: "polar-night", timeOfDay: "23:00 polar night",
    background: "#050b14", nightIbl: { source: "night-2k", intensity: 0.65, rotationDeg: 300 },
    starSky: { hour: 23, starLimit: 120 },
    exposureEv: 0.6, sun: { elevationDeg: 35, azimuthDeg: 10 }, key: { color: "#8fb0d8", intensity: 1.0, shadowed: false },
    flood: 3.6, floodColor: "#cfe8ff", floodShadow: true,
    rim: { color: "#aed6cc", intensity: 0.30, azimuthDeg: 170 },
    fog: 0.15, fogColor: "#0b1a26", fogRange: { near: 195, far: 560 },
    post: "cinematic-film", grade: { contrast: 1.06, saturation: 0.95, temperature: -0.22, tint: -0.04 },
    bloom: { intensity: 0.26, threshold: 0.78 }, vignette: 0.25, grain: 0, chromaticAberration: 0,
    weather: "snow", shafts: 0, cones: 0.28, turfRoughness: 0.3, surface: "ice", mirror: null
  }
};

/** Night venues: the main-stand flood is the shadowed key (FC47-L2). */
export function isNightVenue(id: VenueId): boolean {
  return VENUE_LOOKS[id].floodShadow;
}

/* ---------------- Phase 2 (PRD D11): the 4.6.2 look path, `?look=original` ---------------- */

/**
 * Look path of a page load: "gu47" = the WP-19 look table above; "original" = the shipped 4.6.2 look (one
 * interior-industrial / golden-hour / outdoor-day preset per venue with only its fog scale and exposure overridden, four
 * unshadowed tower spots with their cones, flat turf, no weather, flares, mirror, rim or venue post). PRD D11: a venue
 * whose GU47 frame cannot beat its 4.6.2 frame defaults to "original".
 */
export type FcLookMode = "gu47" | "original" | "hybrid";

/** The 4.6.2 venue looks (apps/showcase-aura-fc-3d/src/game/scene.ts at 4.6.2, VENUE_LOOKS). */
export interface FcOriginalLook {
  readonly look: "interior-industrial" | "golden-hour" | "outdoor-day";
  readonly background: string;
  readonly exposureEv: number;
  /** Intensity of each of the four tower spots. */
  readonly flood: number;
  readonly fog: number;
  readonly fogRange: { readonly near: number; readonly far: number };
  readonly bloom: { readonly intensity: number; readonly threshold: number };
}

export const ORIGINAL_LOOKS: Readonly<Record<VenueId, FcOriginalLook>> = {
  favela: { look: "interior-industrial", background: "#140f0b", exposureEv: 0.08, flood: 2.3, fog: 0.14, fogRange: { near: 185, far: 540 }, bloom: { intensity: 0.22, threshold: 0.82 } },
  munich: { look: "interior-industrial", background: "#0d1a24", exposureEv: 0.08, flood: 2.3, fog: 0.16, fogRange: { near: 195, far: 560 }, bloom: { intensity: 0.22, threshold: 0.82 } },
  lagos: { look: "golden-hour", background: "#c98a5a", exposureEv: -0.35, flood: 0.9, fog: 0.10, fogRange: { near: 215, far: 620 }, bloom: { intensity: 0.08, threshold: 0.96 } },
  kyoto: { look: "interior-industrial", background: "#0b0d1c", exposureEv: 0.08, flood: 2.3, fog: 0.15, fogRange: { near: 190, far: 550 }, bloom: { intensity: 0.22, threshold: 0.82 } },
  uyuni: { look: "outdoor-day", background: "#9db8cf", exposureEv: -0.5, flood: 0.5, fog: 0.08, fogRange: { near: 225, far: 650 }, bloom: { intensity: 0.06, threshold: 0.97 } },
  glacier: { look: "interior-industrial", background: "#08121c", exposureEv: 0.08, flood: 2.3, fog: 0.15, fogRange: { near: 195, far: 560 }, bloom: { intensity: 0.22, threshold: 0.82 } }
};

/** Default look path per venue (phase-2 verdict from the remote captures; see the g09 lane report). */
export const DEFAULT_LOOK_MODE: Readonly<Record<VenueId, FcLookMode>> = {
  munich: "hybrid", kyoto: "hybrid", favela: "hybrid", lagos: "hybrid", uyuni: "hybrid", glacier: "hybrid"
};

/** `?look=original` / `?look=gu47` / `?look=hybrid` override the venue default. */
export function fcLookMode(venue: VenueId, search: string = typeof location === "undefined" ? "" : location.search): FcLookMode {
  const q = new URLSearchParams(search).get("look");
  return q === "original" || q === "gu47" || q === "hybrid" ? q : DEFAULT_LOOK_MODE[venue];
}

/** True when the look path keeps the 4.6.2 base (lighting rig, camera, no rail): "original" and "hybrid". */
export function usesOriginalBase(mode: FcLookMode): boolean {
  return mode !== "gu47";
}

/* ---------------- Phase 2, second pass: the hybrid look path, `?look=hybrid` ---------------- */

/**
 * The hybrid path keeps everything the 4.6.2 frame got right (its look preset with the IBL and the cascaded key, the
 * four unshadowed tower spots, the 9.5 m broadcast camera, the stands and bowl) and layers the GU47 upgrades that
 * survived the phase-2 captures on top: a real night sky instead of the studio HDRI painted as the sky (the HDRI still
 * lights the bowl), the venue grade, a rim on the night venues, textured turf, weather, lens flares on the far banks,
 * the venue vignette / grain / chromatic aberration, and no Glacier dome cutting through the far touchline.
 */
export interface FcSkyGradient {
  readonly zenith: string;
  readonly mid?: { readonly color: string; readonly blend: readonly [number, number] };
  readonly horizon: string;
  readonly ground: string;
  readonly zenithBlend?: readonly [number, number];
  readonly haze?: { readonly color: string; readonly intensity: number; readonly falloff: number };
}

export interface FcHybridLayer {
  /** Sky colour that replaces the look's drawn HDRI sky (the HDRI keeps lighting the scene); undefined = the look sky. */
  readonly background?: string;
  /** Aura3D 5.7.2 stylized sky.gradient for night venues (replaces flat solid hex sky; HDRI keeps lighting the bowl). */
  readonly skyGradient?: FcSkyGradient;
  /** Aura3D 5.7.2 zero-asset grading LUT preset (`createGradingLut`, enabled by default). */
  readonly lutPreset: "cinema-warm" | "broadcast-crisp" | "cyber-neon";
  readonly exposureEv: number;
  /** Multiplier on the 4.6.2 tower-spot intensity. */
  readonly floodScale: number;
  readonly grade: { readonly contrast: number; readonly saturation: number; readonly temperature: number; readonly tint: number };
  readonly rim: { readonly color: string; readonly intensity: number; readonly azimuthDeg: number } | null;
  readonly flares: boolean;
  readonly weather: FcWeather;
  readonly surface: "grass" | "ice" | "plain" | "dirt";
  readonly turfRoughness: number;
  /** Phase 3: pitch colour on this path only (the venue colour stays for the 4.6.2 path); undefined = the venue's. */
  readonly pitchColor?: string;
  /** Phase 3: additive flood-pool strength on the turf under all four towers (0 = none), for flood falloff at night. */
  readonly pools: number;
  /** Phase 3: flood light-cone intensity (4.6.2: 0.3), the haze shafts under the lamp heads at night. */
  readonly coneIntensity: number;
  readonly mirror: { readonly resolution: number; readonly tint: string } | null;
  readonly bloom: { readonly intensity: number; readonly threshold: number };
  readonly vignette: number;
  readonly grain: number;
  readonly chromaticAberration: number;
  /**
   * Glacier dome: true hides it. The 4.6.2 scale cut through the far touchline; a 2.4x enclosing dome (round 1)
   * filled the space above the stands with jagged ice facets, so the hybrid frame drops it for the night sky.
   */
  readonly hideDome?: boolean;
  /**
   * Phase 4 (4.7.2): the look key as a readable shadowed key. elevation/azimuth move the look's key (night: the
   * main-stand flood bank direction, back-right, so shadows fall toward the broadcast lens), intensity raises it over
   * the IBL fill, and the cascades are fitted to the bowl (`fit`) so every player and goal frame casts a crisp shadow.
   */
  readonly key?: { readonly elevationDeg?: number; readonly azimuthDeg?: number; readonly intensity: number; readonly softness: number };
  /** Phase 4: look fog density scale on this path (undefined = the 4.6.2 scale). */
  readonly fogScale?: number;
  /** Far-pushed linear stadium fog bounds (`near >= 95, far >= 380` both authored and post-`fogScale`). */
  readonly fogRange: { readonly near: number; readonly far: number };
  /** Phase 4: look HDRI intensity (undefined = the preset's). */
  readonly environmentIntensity?: number;
  /** Phase 4: screen-space reflections on the wet / glazed / ice pitch (High+ tier; null = none). */
  readonly ssr?: { readonly intensity: number; readonly roughness: number; readonly maxDistance: number } | null;
}

/** Phase 4 + 5.7.2: the night key (one direction for the four flood venues: the far-right main-stand bank). */
// The interior-industrial key sits at azimuth 20 (camera side), so its shadows fell behind the players and never read;
// azimuth 125 puts it on the far-right flood bank (look basis: x = sin az, z = cos az, camera on +z).
const NIGHT_KEY = { elevationDeg: 32, azimuthDeg: 125, intensity: 3.2, softness: 1.5 } as const;

// 6.0 uplift: broadcast-strength grade (contrast ~1.2, saturation ~1.1) and stadium bloom (0.5-0.6 at threshold 0.8-0.82,
// so flood heads, LED boards and the scoreboard glow) on the night venues; the day venues keep their calibrated bloom.
export const HYBRID_LAYERS: Readonly<Record<VenueId, FcHybridLayer>> = {
  munich: {
    // phase 4 + 5.7.2 floodlight AgX calibration (crisp far-pushed linear stadium fog, stylized storm-navy sky, wet turf)
    key: NIGHT_KEY, fogScale: 0.16, fogRange: { near: 195, far: 560 }, ssr: null, // 6.0 GPU round 1: no SSR on grass (sparkle)
    background: "#0a1422",
    skyGradient: {
      zenith: "#07101f",
      mid: { color: "#12243e", blend: [0.02, 0.22] },
      horizon: "#233c5e",
      ground: "#09111c",
      zenithBlend: [0.16, 0.56],
      haze: { color: "#3b5f8c", intensity: 0.28, falloff: 7.5 }
    },
    lutPreset: "broadcast-crisp",
    exposureEv: 0.12, floodScale: 1.34,
    grade: { contrast: 1.22, saturation: 1.1, temperature: -0.04, tint: 0 },
    rim: { color: "#bfd6ee", intensity: 0.30, azimuthDeg: 200 }, flares: true, weather: "rain",
    surface: "grass", turfRoughness: 0.32, pools: 0.18, coneIntensity: 0.3, mirror: null,
    bloom: { intensity: 0.6, threshold: 0.82 }, vignette: 0.28, grain: 0, chromaticAberration: 0
  },
  kyoto: {
    // phase 4 + 5.7.2 plum-indigo lantern night calibration (wet turf roughness 0.32, SSR <= 0.10)
    key: NIGHT_KEY, fogScale: 0.15, fogRange: { near: 190, far: 550 }, ssr: null, // 6.0 GPU round 1: no SSR on grass (sparkle)
    background: "#120814",
    skyGradient: {
      zenith: "#0e0618",
      mid: { color: "#281338", blend: [0.02, 0.22] },
      horizon: "#4a1e4b",
      ground: "#100814",
      zenithBlend: [0.16, 0.54],
      haze: { color: "#7a3062", intensity: 0.3, falloff: 7.0 }
    },
    lutPreset: "cyber-neon",
    exposureEv: 0.12, floodScale: 1.34,
    grade: { contrast: 1.2, saturation: 1.14, temperature: 0.05, tint: 0.1 },
    rim: { color: "#dfb4c4", intensity: 0.28, azimuthDeg: 160 }, flares: true, weather: "drizzle",
    surface: "grass", turfRoughness: 0.32, pools: 0.16, coneIntensity: 0.28, mirror: null,
    bloom: { intensity: 0.58, threshold: 0.8 }, vignette: 0.28, grain: 0, chromaticAberration: 0.0015
  },
  favela: {
    // phase 4 + 5.7.2 sodium cage calibration (warm dusk-amber sky gradient)
    key: NIGHT_KEY, fogScale: 0.14, fogRange: { near: 185, far: 540 }, ssr: null,
    background: "#140d07",
    skyGradient: {
      zenith: "#100a0a",
      mid: { color: "#2b1912", blend: [0.02, 0.22] },
      horizon: "#522f1c",
      ground: "#140c08",
      zenithBlend: [0.16, 0.54],
      haze: { color: "#8c5328", intensity: 0.26, falloff: 7.5 }
    },
    lutPreset: "cinema-warm",
    exposureEv: 0.1, floodScale: 1.32,
    grade: { contrast: 1.2, saturation: 1.1, temperature: 0.25, tint: -0.05 },
    rim: { color: "#e8ca9f", intensity: 0.28, azimuthDeg: 190 }, flares: true, weather: "dust",
    surface: "dirt", turfRoughness: 0.88, pools: 0.18, coneIntensity: 0.28, mirror: null,
    bloom: { intensity: 0.52, threshold: 0.82 }, vignette: 0.28, grain: 0.05, chromaticAberration: 0
  },
  lagos: {
    // phase 4 + 5.7.2
    key: { intensity: 3.0, softness: 1.5 }, fogScale: 0.10, fogRange: { near: 215, far: 620 }, ssr: null,
    lutPreset: "cinema-warm",
    background: "#d08a55", exposureEv: -0.45, floodScale: 1,
    grade: { contrast: 1.26, saturation: 1.06, temperature: 0.12, tint: 0 },
    rim: null, flares: false, weather: "none",
    surface: "plain", turfRoughness: 0.95, pools: 0, coneIntensity: 0.18, mirror: null,
    bloom: { intensity: 0.08, threshold: 0.96 }, vignette: 0.24, grain: 0, chromaticAberration: 0
  },
  // Round 1: the 1024 mirror drew a broken reflection (upside-down gantry, an oversized player at the wrong place, the
  // lower half of the frame only), so the hybrid Uyuni is a pale-dawn grade on the salt instead.
  uyuni: {
    // phase 4 + 5.7.2 (subtle glazed crust SSR <= 0.10 so pitch lines never bleed onto kits)
    key: { elevationDeg: 26, azimuthDeg: 115, intensity: 3.2, softness: 1.5 }, fogScale: 0.08, fogRange: { near: 225, far: 650 }, ssr: { intensity: 0.10, roughness: 0.30, maxDistance: 24 },
    lutPreset: "broadcast-crisp",
    background: "#d9b8b8", exposureEv: -0.66, floodScale: 1,
    grade: { contrast: 1.3, saturation: 1.15, temperature: 0.16, tint: 0.04 },
    rim: null, flares: false, weather: "none",
    // phase 3: a glazed salt crust (clearcoat over a cool lilac-grey) so the dawn sky reflects in the flat, and the
    // dark pitch lines read; the 4.6.2 white flat measured mean 227
    surface: "ice", turfRoughness: 0.34, pitchColor: "#c4c6d1", pools: 0, coneIntensity: 0.16, mirror: null,
    bloom: { intensity: 0.06, threshold: 0.97 }, vignette: 0.28, grain: 0, chromaticAberration: 0
  },
  glacier: {
    // phase 4 + 5.7.2 polar aurora-teal night calibration (SSR <= 0.10)
    key: NIGHT_KEY, fogScale: 0.15, fogRange: { near: 195, far: 560 }, ssr: { intensity: 0.10, roughness: 0.30, maxDistance: 24 },
    background: "#050b14",
    skyGradient: {
      zenith: "#040b18",
      mid: { color: "#0b2434", blend: [0.02, 0.24] },
      horizon: "#164652",
      ground: "#071018",
      zenithBlend: [0.18, 0.56],
      haze: { color: "#369492", intensity: 0.28, falloff: 7.5 }
    },
    lutPreset: "cyber-neon",
    exposureEv: 0.1, floodScale: 1.15,
    grade: { contrast: 1.18, saturation: 1.06, temperature: -0.18, tint: -0.03 },
    rim: { color: "#aed6cc", intensity: 0.30, azimuthDeg: 170 }, flares: true, weather: "snow",
    surface: "ice", turfRoughness: 0.3, pools: 0.08, coneIntensity: 0.28, mirror: null,
    bloom: { intensity: 0.5, threshold: 0.82 }, vignette: 0.28, grain: 0, chromaticAberration: 0,
    hideDome: true
  }
};
