/**
 * Thermal Drift look table (GU47 WP-13, PRD §3.2 item 2): one row per circuit. Each circuit is a time of day of the
 * same foundry megacity: MEGACITY a rain-wet sodium night, DUSTFALL an ochre dust storm under a 9-degree burnt sun,
 * VESPER a violet pre-dawn lit from below by vents. Pure data (type-only imports), read by scene.ts, main.ts and the
 * unit tests; the art direction is `../art/direction.ts`.
 */
import type { AuraHdriId } from "@aura3d/engine";
import type { CircuitId } from "./data";

/** Foundry palette (art/direction.ts). Coolant cyan is reserved for pickups, shields and the cooling HUD. */
export const PALETTE = {
  soot: "#14110f",
  oxidisedIron: "#3a2a22",
  moltenAmber: "#ff8a1f",
  slagRed: "#d2361c",
  coolantCyan: "#35d6ff"
} as const;

export type WeatherKind = "rain" | "dust" | "embers";
/** The three E-A catalogue skies this game uses (aura-assets.ts `HDRI_BY_ID`). */
export type CircuitHdriId = Extract<AuraHdriId, "kloppenheim_02" | "industrial_sunset_puresky" | "spruit_sunrise">;

export interface KeyLightRow {
  readonly color: string;
  readonly elevationDeg: number;
  readonly azimuthDeg: number;
  readonly intensity: number;
}

export interface CircuitSkyDome {
  readonly zenith: string;
  readonly horizon: string;
  readonly ground: string;
  readonly mid: { readonly color: string; readonly blend: readonly [number, number] };
  readonly zenithBlend: readonly [number, number];
  readonly groundBlend: readonly [number, number];
  readonly haze: { readonly color: string; readonly intensity: number; readonly falloff: number };
  readonly sun: {
    readonly elevationDeg: number;
    readonly azimuthDeg: number;
    readonly color: string;
    readonly glow: readonly { readonly exponent: number; readonly intensity: number }[];
    readonly discIntensity: number;
  };
  readonly dither: true;
  readonly stars?: { readonly count: number; readonly brightness?: number };
  readonly clouds?: { readonly coverage: number; readonly speed?: number; readonly color?: string };
}

export interface CircuitLook {
  readonly circuit: CircuitId;
  readonly timeOfDay: string;
  /** E-A catalogue HDRI (`/hdri/<id>_1k.hdr`), used strictly for prefiltered specular/diffuse IBL (`background: false`). */
  readonly hdri: CircuitHdriId;
  /** Procedural night-industrial / cyber sky dome (`sky.gradient`) replacing the HDRI meadow background. */
  readonly sky: CircuitSkyDome;
  readonly environmentIntensity: number;
  readonly environmentRotationDeg: number;
  /** The one shadowed light: PCSS, 2 tight cascades (`maxDistance: 65`). */
  readonly key: KeyLightRow;
  /** Unshadowed coolant counter-rim opposite the key (HS-01). */
  readonly rim: { readonly color: string; readonly intensity: number };
  /** VESPER only: unshadowed vent light from below (HS-01). */
  readonly upFill?: { readonly color: string; readonly intensity: number };
  /** Scene fog colour and nominal density (rendered as crisp far-field linear fog in `scene.ts` / `sectors.ts`). */
  readonly fog: { readonly color: string; readonly density: number };
  /** DUSTFALL only: volumetric inscatter with god rays from the low sun (HS-05). */
  readonly volumetricFog?: { readonly color: string; readonly density: number; readonly intensity: number; readonly godRayDensity: number };
  readonly exposureEv: number;
  /** Colour grade (HS-12). temperature/tint are [-1, 1]. */
  readonly grade: { readonly contrast: number; readonly saturation: number; /** 6.0 uplift: vibrance lifts muted neon/sodium colours without clipping skin-tone-like oranges. */ readonly vibrance: number; readonly temperature: number; readonly tint: number };
  /** Strength (0..1) of the shared foundry display LUT (HS-12, `src/lut.ts`). */
  readonly lutIntensity: number;
  /** Warm bloom (HS-12). */
  readonly bloom: { readonly intensity: number; readonly threshold: number; readonly color: string };
  readonly vignette: number;
  /** Film grain intensity; 0 = no grain node (MEGACITY only, HS-12). */
  readonly grain: number;
  /** Motion blur while boosting, High tier only (HS-12). 6.0 uplift: 0.35 -> 0.55. */
  readonly boostMotionBlur: number;
  /**
   * 6.0 uplift: speed motion blur held at cruise (the chain's `motionBlur` node, mounted unless reduced motion); boosting
   * raises it to `boostMotionBlur`. The engine post tier still decides whether the stage runs.
   */
  readonly cruiseMotionBlur: number;
  /** One weather system per circuit (HS-06). */
  readonly weather: WeatherKind;
  /**
   * Road deck material (HS-07): the CC0 asphalt set tinted by `color`/`colorAlt` (multipliers of the map), at an
   * effective `roughness` (wet 0.15-0.25, DUSTFALL dusty 0.7).
   */
  readonly road: { readonly color: string; readonly colorAlt: string; readonly roughness: number; readonly metalness: number };
  /** Wet-track SSR strength (0 = no SSR node); live cubemap reflection probe retired for 60 fps sync WebGPU/WebGL2. */
  readonly reflections: { readonly probe: boolean; readonly ssr: number };
  /** Ground plane under the elevated road. */
  readonly ground: string;
  /** Road spine, wall chevrons and lane marks (warm; never coolant cyan). */
  readonly accents: { readonly primary: string; readonly secondary: string; readonly lanes: string };
  /** Signature heat haze parameters (HS-11): base refraction strength and the ambient shimmer of hot air. */
  readonly haze: { readonly strength: number; readonly ambient: number; readonly tint: string };
  /**
   * Skyline (HS-04): curtain-wall slate body, night-sky Fresnel sheen, seam glow, warm foundry foot glow, and dual-tone
   * parallax interior office bays (shaders.ts `skylineFacadeMaterial`).
   */
  readonly skyline: {
    readonly color: string;
    readonly skySheen: string;
    readonly glow: string;
    readonly foot: string;
    readonly windows: readonly [string, string];
    readonly lit: number;
    readonly windowGlow: number;
  };
  /** HS-15 molten shader (slag gutters along the walls, the pool under the lava curtain): vein colour, crust, HDR glow. */
  readonly molten: { readonly hot: string; readonly crust: string; readonly glow: number };
  /**
   * HS-02 local lights (unshadowed): the player drone's headlight spot, the sodium lamps on the start gantry, the two strip
   * lights in the tunnel ceilings (scene.ts `localLightSpecs`). `power`-free intensities (engine units per light kind).
   */
  readonly local: {
    readonly headlight: { readonly color: string; readonly intensity: number };
    readonly sodium: { readonly color: string; readonly intensity: number };
    readonly strip: { readonly color: string; readonly intensity: number };
  };
}

export const CIRCUIT_LOOKS: Readonly<Record<CircuitId, CircuitLook>> = {
  grand: {
    circuit: "grand",
    timeOfDay: "rain-wet sodium night",
    hdri: "kloppenheim_02",
    sky: {
      zenith: "#03050c",
      horizon: "#0d1528",
      ground: "#05070e",
      mid: { color: "#121c34", blend: [0.02, 0.24] },
      zenithBlend: [0.2, 0.62],
      groundBlend: [0.02, 0.24],
      haze: { color: "#1a243c", intensity: 0.26, falloff: 8.5 },
      sun: { elevationDeg: 14, azimuthDeg: 150, color: "#8eb4e8", glow: [{ exponent: 14, intensity: 0.1 }, { exponent: 48, intensity: 0.06 }], discIntensity: 0 },
      dither: true,
      stars: { count: 280, brightness: 0.82 },
      clouds: { coverage: 0.22, speed: 0.35, color: "#141a2c" }
    },
    environmentIntensity: 0.45,
    environmentRotationDeg: 0,
    key: { color: "#dce8ff", elevationDeg: 20, azimuthDeg: 150, intensity: 1.35 },
    rim: { color: PALETTE.coolantCyan, intensity: 0.55 },
    fog: { color: "#141b2c", density: 0.014 },
    exposureEv: -0.15,
    grade: { contrast: 1.22, saturation: 1.12, vibrance: 0.18, temperature: -0.04, tint: -0.01 },
    lutIntensity: 0.28,
    bloom: { intensity: 0.34, threshold: 1.35, color: "#f6f8ff" },
    vignette: 0.36,
    grain: 0.035,
    boostMotionBlur: 0.55,
    cruiseMotionBlur: 0.1,
    weather: "rain",
    road: { color: "#1d222e", colorAlt: "#171c26", roughness: 0.18, metalness: 0.26 },
    reflections: { probe: false, ssr: 0.85 },
    ground: "#05070d",
    accents: { primary: PALETTE.moltenAmber, secondary: PALETTE.slagRed, lanes: "#d9a066" },
    haze: { strength: 0.75, ambient: 0.08, tint: "#ffd6a8" },
    skyline: { color: "#0b101d", skySheen: "#35588a", glow: "#ff8a1f", foot: "#36180a", windows: ["#ffb46a", "#7dd3fc"], lit: 0.42, windowGlow: 3.2 },
    molten: { hot: PALETTE.moltenAmber, crust: "#1c1412", glow: 4.4 },
    local: { headlight: { color: "#e8f2ff", intensity: 26 }, sodium: { color: "#ffb060", intensity: 24 }, strip: { color: "#d6e4ff", intensity: 6 } }
  },
  dustfall: {
    circuit: "dustfall",
    timeOfDay: "ochre dust-storm sunset, 9-degree burnt sun",
    hdri: "industrial_sunset_puresky",
    sky: {
      zenith: "#090813",
      horizon: "#241928",
      ground: "#0b0912",
      mid: { color: "#4a2722", blend: [0.01, 0.22] },
      zenithBlend: [0.18, 0.56],
      groundBlend: [0.02, 0.22],
      haze: { color: "#5e3824", intensity: 0.36, falloff: 7.0 },
      sun: { elevationDeg: 9, azimuthDeg: 35, color: "#ff9c54", glow: [{ exponent: 12, intensity: 0.2 }, { exponent: 56, intensity: 0.16 }], discIntensity: 0.42 },
      dither: true,
      stars: { count: 140, brightness: 0.48 },
      clouds: { coverage: 0.32, speed: 0.55, color: "#3c2624" }
    },
    environmentIntensity: 0.75,
    environmentRotationDeg: 35,
    key: { color: "#ffbe82", elevationDeg: 9, azimuthDeg: 35, intensity: 1.65 },
    rim: { color: PALETTE.coolantCyan, intensity: 0.35 },
    fog: { color: "#5e4030", density: 0.016 },
    volumetricFog: { color: "#1a1628", density: 0.0008, intensity: 0.05, godRayDensity: 0.16 },
    exposureEv: -0.95,
    grade: { contrast: 1.2, saturation: 1.12, vibrance: 0.2, temperature: 0.06, tint: 0.01 },
    lutIntensity: 0.32,
    bloom: { intensity: 0.34, threshold: 1.35, color: "#fff0e0" },
    vignette: 0.36,
    grain: 0.03,
    boostMotionBlur: 0.55,
    cruiseMotionBlur: 0.1,
    weather: "dust",
    road: { color: "#3b3230", colorAlt: "#322a28", roughness: 0.7, metalness: 0.06 },
    reflections: { probe: false, ssr: 0 },
    ground: "#0d0b14",
    accents: { primary: PALETTE.moltenAmber, secondary: "#ffb347", lanes: "#e8c28a" },
    haze: { strength: 0.85, ambient: 0.16, tint: "#ffd098" },
    skyline: { color: "#14111d", skySheen: "#4a3340", glow: "#ff9a4a", foot: "#3b1e0e", windows: ["#ffb050", "#ffd8a0"], lit: 0.28, windowGlow: 3.0 },
    molten: { hot: "#ff9a2a", crust: "#241a18", glow: 4.2 },
    local: { headlight: { color: "#fff0d8", intensity: 24 }, sodium: { color: "#ffb25a", intensity: 20 }, strip: { color: "#ffc890", intensity: 6 } }
  },
  vesper: {
    circuit: "vesper",
    timeOfDay: "violet pre-dawn, lit from below by vents",
    hdri: "spruit_sunrise",
    sky: {
      zenith: "#04040e",
      horizon: "#171330",
      ground: "#070612",
      mid: { color: "#2c1d4c", blend: [0.02, 0.26] },
      zenithBlend: [0.22, 0.62],
      groundBlend: [0.02, 0.24],
      haze: { color: "#342442", intensity: 0.28, falloff: 8.0 },
      sun: { elevationDeg: 18, azimuthDeg: 300, color: "#b9a4ff", glow: [{ exponent: 14, intensity: 0.14 }, { exponent: 42, intensity: 0.1 }], discIntensity: 0 },
      dither: true,
      stars: { count: 260, brightness: 0.78 },
      clouds: { coverage: 0.2, speed: 0.3, color: "#241c3c" }
    },
    environmentIntensity: 0.48,
    environmentRotationDeg: 300,
    key: { color: "#b9a4ff", elevationDeg: 18, azimuthDeg: 300, intensity: 1.0 },
    rim: { color: PALETTE.coolantCyan, intensity: 0.35 },
    upFill: { color: "#ff7a2e", intensity: 0.35 },
    fog: { color: "#252242", density: 0.012 },
    exposureEv: -0.25,
    grade: { contrast: 1.18, saturation: 1.14, vibrance: 0.2, temperature: -0.08, tint: 0.06 },
    lutIntensity: 0.32,
    bloom: { intensity: 0.34, threshold: 1.35, color: "#f4ecff" },
    vignette: 0.36,
    grain: 0.03,
    boostMotionBlur: 0.55,
    cruiseMotionBlur: 0.1,
    weather: "embers",
    road: { color: "#222036", colorAlt: "#1b1a2e", roughness: 0.18, metalness: 0.26 },
    reflections: { probe: false, ssr: 0.75 },
    ground: "#070611",
    accents: { primary: "#b9a4ff", secondary: PALETTE.moltenAmber, lanes: "#c9b8ff" },
    haze: { strength: 0.75, ambient: 0.1, tint: "#d8b4ff" },
    skyline: { color: "#0e0c1f", skySheen: "#5a498c", glow: "#ff7a2e", foot: "#421c10", windows: ["#ff9a52", "#d8c4ff"], lit: 0.4, windowGlow: 3.4 },
    molten: { hot: "#ff6a26", crust: "#1a1218", glow: 4.5 },
    local: { headlight: { color: "#f2e6ff", intensity: 26 }, sodium: { color: "#ff9a52", intensity: 24 }, strip: { color: "#d8c4ff", intensity: 6 } }
  }
};

/** Key light position for an elevation/azimuth pair (same convention as the engine looks: +Z is azimuth 0). */
export function sunPosition(elevationDeg: number, azimuthDeg: number, distance = 60): [number, number, number] {
  const el = (elevationDeg * Math.PI) / 180;
  const az = (azimuthDeg * Math.PI) / 180;
  return [distance * Math.cos(el) * Math.sin(az), distance * Math.sin(el), distance * Math.cos(el) * Math.cos(az)];
}

/** Unit direction the light travels (from the light towards the scene) for E-B `setLight({ direction })`. */
export function sunDirection(elevationDeg: number, azimuthDeg: number): [number, number, number] {
  const [x, y, z] = sunPosition(elevationDeg, azimuthDeg, 1);
  return [-x, -y, -z];
}

/** The rim sits opposite the key, a little higher. */
export function rimPosition(look: CircuitLook): [number, number, number] {
  return sunPosition(Math.max(20, look.key.elevationDeg + 12), (look.key.azimuthDeg + 180) % 360);
}

/** `?circuit=grand|dustfall|vesper` (E-I variant param; tests/browser/game-luma-targets.ts HEATSINK_CIRCUITS). */
export function circuitFromParam(value: string | null | undefined): CircuitId | undefined {
  return value === "grand" || value === "dustfall" || value === "vesper" ? value : undefined;
}
