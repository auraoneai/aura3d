/**
 * Grid Dispatch look table (GU47 WP-14 "Marine-layer dispatch feed", PRD §3.2 item 2): one row per sky.
 *
 * A remote operator's sensor feed over a cool bay-city avenue: a marine fog bank eats the tower tops while the street
 * stays clear, sodium #ffb15a lamps and lit bay windows against slate-teal fog #5f7f8c, red #b3262b and brass #b59449
 * cable cars, teal #3fd6c6 only for the objective and the sensor overlay. Signature: the marine layer plus a teal LiDAR
 * scan pulse. Each row names the IBL HDRI (E-A catalogue, `/hdri/<id>_1k.hdr`), the sky node, the shadowed key aligned
 * with the visible sun, the hemisphere, the height fog, the marine deck and scan pulse of the sensor pass, the output
 * (tone mapping, exposure), the post stack and the street practicals. Pure data: no DOM, no engine calls, so the unit
 * tests (tests/unit/teleoperator/look.test.ts) read it directly.
 *
 * Sky ids stay `noon | golden | fog | night` (the dock's `data-tod` values and the E-I luma targets click them);
 * `golden` is labelled "Marine dusk" and is the boot sky (GD-21), `night` is "Sodium night".
 */
import type { WeatherPreset } from "./rules";

export type SkyId = WeatherPreset;
export type HdriId = "belfast_sunset_puresky" | "outdoor-midday" | "autumn_field_puresky" | "cobblestone_street_night";

/** Sky order of the dock and the `T` key. Marine dusk first: it is the boot sky. */
export const SKY_ORDER: readonly SkyId[] = ["golden", "noon", "fog", "night"];
/** GD-21: Marine dusk is the boot sky. */
export const BOOT_SKY: SkyId = "golden";

export interface SkyRgbGrade {
  readonly contrast: number;
  readonly saturation: number;
  /** E-C white balance, [-1, 1], + warmer. */
  readonly temperature: number;
  /** E-C white balance, [-1, 1], + magenta. */
  readonly tint: number;
  readonly lift?: number;
  readonly gain?: number;
}

export type SkyNodeSpec =
  | {
      readonly model: "gradient";
      readonly style: "stylized";
      readonly zenith: string;
      readonly horizon: string;
      readonly ground: string;
      readonly mid: { readonly color: string; readonly blend: readonly [number, number] };
      readonly zenithBlend: readonly [number, number];
      readonly groundBlend: readonly [number, number];
      readonly haze: { readonly color: string; readonly intensity: number; readonly falloff: number };
      readonly sunGlow?: readonly { readonly exponent: number; readonly intensity: number }[];
      readonly sunDiscIntensity?: number;
      readonly dither: true;
      readonly bands?: readonly { readonly elevationDeg: number; readonly widthDeg: number; readonly color: string; readonly intensity: number }[];
      readonly stars?: { readonly count: number; readonly brightness: number };
    }
  | { readonly model: "preetham"; readonly turbidity: number; readonly rayleigh: number; readonly mieCoefficient: number; readonly mieDirectionalG: number; readonly groundColor: string };

export interface SkyLook {
  readonly id: SkyId;
  readonly label: string;
  readonly timeOfDay: string;
  /** Image-based fill (never the visible background: the sky node is). `rotationDeg` turns the HDRI sun towards the key. */
  readonly hdri: { readonly id: HdriId; readonly intensity: number; readonly rotationDeg: number };
  readonly sky: SkyNodeSpec;
  /** Visible sun or moon disc; the shadowed key light shines from exactly this direction (GD-01). */
  readonly sun: { readonly elevationDeg: number; readonly azimuthDeg: number; readonly color: string; readonly intensity: number; readonly discSize: number };
  readonly key: { readonly color: string; readonly intensity: number };
  readonly hemisphere: { readonly sky: string; readonly ground: string; readonly intensity: number };
  /**
   * Engine linear distance fog (GD-05): crisp distance haze (`near >= 150, far >= 520, maxOpacity <= 0.28`)
   * with zero `heightDensity` wash so the foreground and midground avenue stay 100% clear.
   * The aloft marine layer eating skyscraper tops above `marine.base` is drawn separately by `scanPulse.ts`.
   */
  readonly fog: {
    readonly mode: "linear";
    readonly color: string;
    readonly near: number;
    readonly far: number;
    readonly density: number;
    readonly heightDensity: number;
    readonly heightFalloff: number;
    readonly heightReference: number;
    readonly start: number;
    readonly maxOpacity: number;
    readonly sunInscatter: number;
  };
  /** Signature marine deck (sensor pass, GD-05/GD-09): fog by world height, `base`..`top` metres above the street. */
  readonly marine: { readonly base: number; readonly top: number; readonly color: string; readonly opacity: number; readonly reach: number };
  /** GD-08: set with app.setOutput after every setScene. `fallback` is the operator used when `toneMapping` is unavailable. */
  readonly output: { readonly toneMapping: "agx" | "aces"; readonly fallback: "aces"; readonly exposure: number };
  readonly bloom: { readonly intensity: number; readonly threshold: number; readonly radius: number };
  readonly grade: SkyRgbGrade;
  /** Aura3D 5.7.2 zero-asset strip grading LUT preset (`createGradingLut`) and blend strength per sky. */
  readonly lut: { readonly preset: "cinema-warm" | "broadcast-crisp"; readonly intensity: number };
  readonly vignette: number;
  /** GD-06: god rays down the avenue (dusk and fog only; High tier). */
  readonly godRays: { readonly density: number; readonly color: string; readonly intensity: number } | null;
  /** GU47 phase 3: sensor-feed grain (film-grain post stage), the feed noise of a remote camera. */
  readonly grain: number;
  /** Street practicals: lamp globe emissive, sodium point lights on the nearest lamps, window glow, headlights. */
  readonly street: {
    readonly lampEmissive: number;
    readonly sodiumPoints: number;
    readonly sodiumPower: number;
    readonly lightPools: number;
    readonly windowGlow: number;
    readonly headlights: number;
    readonly asphalt: { readonly color: string; readonly roughness: number };
    readonly ground: string;
    readonly water: string;
    readonly drizzle: boolean;
  };
  /** GD-09 LiDAR pulse strength multiplier for this sky (the ring reads stronger at night). */
  readonly scanStrength: number;
}

export const SODIUM = "#ffb15a";
export const MARINE_FOG = "#5f7f8c";
export const OBJECTIVE_TEAL = "#3fd6c6";
export const CABLE_RED = "#b3262b";
export const CABLE_BRASS = "#b59449";
export const BRAKE_RED = "#ff2a1f";

export const SKY_LOOKS: Readonly<Record<SkyId, SkyLook>> = {
  golden: {
    id: "golden",
    label: "Marine dusk",
    timeOfDay: "dusk, sun 9 deg above the bay",
    hdri: { id: "belfast_sunset_puresky", intensity: 0.2, rotationDeg: 145 },
    sky: {
      model: "gradient",
      style: "stylized",
      zenith: "#2b3a55",
      horizon: "#f2a65e",
      ground: "#1d222b",
      mid: { color: "#687b92", blend: [0.04, 0.28] },
      zenithBlend: [0.22, 0.72],
      groundBlend: [0.02, 0.22],
      haze: { color: MARINE_FOG, intensity: 0.42, falloff: 6.5 },
      sunGlow: [{ exponent: 10, intensity: 0.34 }, { exponent: 48, intensity: 0.32 }],
      sunDiscIntensity: 2.4,
      dither: true
    },
    sun: { elevationDeg: 9, azimuthDeg: 145, color: "#ffb070", intensity: 1.2, discSize: 0.035 },
    key: { color: "#ffb070", intensity: 5.5 },
    // 6.0 pass 2: fill 0.22 -> 0.16 so the low sun carves the street (the 6.0 AO and contact shadows carry the shade).
    hemisphere: { sky: "#6a7488", ground: "#3a2c22", intensity: 0.16 },
    // Crisp linear distance fog (`near: 150, far: 520, maxOpacity <= 0.28`) eliminates uniform 0m height-fog wash.
    fog: { mode: "linear", color: MARINE_FOG, near: 150, far: 520, density: 0, heightDensity: 0, heightFalloff: 0, heightReference: 28, start: 150, maxOpacity: 0.24, sunInscatter: 0.03 },
    marine: { base: 30, top: 48, color: "#4d6672", opacity: 0.84, reach: 260 },
    output: { toneMapping: "agx", fallback: "aces", exposure: 1.24 },
    // 6.0 pass 2: threshold above the dusk sky (0.78 bloomed the whole sunset into a veil now that 6.0 stops capping the
    // bloom input); the 4.2 lamp globes, windows and headlights still glow. Firmer contrast for the sunset street.
    bloom: { intensity: 0.85, threshold: 1.0, radius: 0.6 },
    grade: { contrast: 1.3, saturation: 1.2, temperature: 0.18, tint: -0.02 },
    lut: { preset: "cinema-warm", intensity: 0.26 },
    vignette: 0.3,
    // 6.0 pass 2: sunset shafts down the avenue strong enough to read (0.06 was invisible behind the grade).
    godRays: { density: 0.08, color: "#ffb878", intensity: 0.16 },
    grain: 0.03,
    street: { lampEmissive: 4.2, sodiumPoints: 2, sodiumPower: 980, lightPools: 0.42, windowGlow: 0.6, headlights: 0.45, asphalt: { color: "#181c24", roughness: 0.2 }, ground: "#201b20", water: "#1b3658", drizzle: false },
    scanStrength: 0.78
  },
  noon: {
    id: "noon",
    label: "Sunny noon",
    timeOfDay: "noon, sun 62 deg over the west side, marine layer burnt off to a high haze",
    hdri: { id: "outdoor-midday", intensity: 0.25, rotationDeg: 215 },
    sky: { model: "preetham", turbidity: 3, rayleigh: 1.2, mieCoefficient: 0.005, mieDirectionalG: 0.8, groundColor: "#3a4654" },
    sun: { elevationDeg: 62, azimuthDeg: 215, color: "#fff4e2", intensity: 1, discSize: 0.03 },
    key: { color: "#fff4e2", intensity: 7.5 },
    hemisphere: { sky: "#9cc8ec", ground: "#3a3f46", intensity: 0.22 },
    fog: { mode: "linear", color: "#7ca2c4", near: 175, far: 560, density: 0, heightDensity: 0, heightFalloff: 0, heightReference: 72, start: 175, maxOpacity: 0.14, sunInscatter: 0.02 },
    marine: { base: 72, top: 112, color: "#9ebcd2", opacity: 0.22, reach: 340 },
    output: { toneMapping: "aces", fallback: "aces", exposure: 1.14 },
    // GD-08: threshold 0.95 keeps the white pod out of the bloom (no halo).
    bloom: { intensity: 0.34, threshold: 0.95, radius: 0.45 },
    grade: { contrast: 1.15, saturation: 1.08, temperature: 0.02, tint: 0 },
    lut: { preset: "broadcast-crisp", intensity: 0.22 },
    vignette: 0.18,
    godRays: null,
    grain: 0.025,
    street: { lampEmissive: 0.25, sodiumPoints: 0, sodiumPower: 0, lightPools: 0, windowGlow: 0, headlights: 0, asphalt: { color: "#353d48", roughness: 0.78 }, ground: "#1e293b", water: "#0c4a6e", drizzle: false },
    scanStrength: 0.75
  },
  fog: {
    id: "fog",
    label: "Marine fog",
    timeOfDay: "grey morning under a low marine layer",
    hdri: { id: "autumn_field_puresky", intensity: 0.6, rotationDeg: 170 },
    sky: {
      model: "gradient",
      style: "stylized",
      zenith: "#8193a0",
      horizon: "#b3c0c6",
      ground: "#59686f",
      mid: { color: "#98aab5", blend: [0.04, 0.35] },
      zenithBlend: [0.28, 0.82],
      groundBlend: [0.02, 0.25],
      haze: { color: "#8fa2ae", intensity: 0.62, falloff: 5.0 },
      dither: true
    },
    sun: { elevationDeg: 38, azimuthDeg: 170, color: "#dfe8ee", intensity: 0, discSize: 0.03 },
    key: { color: "#dfe8ee", intensity: 0.8 },
    hemisphere: { sky: "#b8c6ce", ground: "#4a565d", intensity: 0.55 },
    fog: { mode: "linear", color: "#8fa2ae", near: 150, far: 520, density: 0, heightDensity: 0, heightFalloff: 0, heightReference: 12, start: 150, maxOpacity: 0.28, sunInscatter: 0.03 },
    marine: { base: 12, top: 26, color: "#6c8794", opacity: 0.94, reach: 200 },
    output: { toneMapping: "aces", fallback: "aces", exposure: 1.08 },
    bloom: { intensity: 0.32, threshold: 0.85, radius: 0.55 },
    grade: { contrast: 1.06, saturation: 0.88, temperature: -0.06, tint: 0 },
    lut: { preset: "broadcast-crisp", intensity: 0.18 },
    vignette: 0.2,
    godRays: { density: 0.08, color: "#dfe8ee", intensity: 0.11 },
    grain: 0.04,
    street: { lampEmissive: 2.8, sodiumPoints: 2, sodiumPower: 600, lightPools: 0.2, windowGlow: 0.55, headlights: 1, asphalt: { color: "#272c33", roughness: 0.7 }, ground: "#334155", water: "#3b5266", drizzle: false },
    scanStrength: 0.9
  },
  night: {
    id: "night",
    label: "Sodium night",
    timeOfDay: "night, moon behind a thin marine layer lit sodium from below",
    hdri: { id: "cobblestone_street_night", intensity: 0.45, rotationDeg: 210 },
    sky: {
      model: "gradient",
      style: "stylized",
      zenith: "#060a14",
      horizon: "#1b2638",
      ground: "#0b0e14",
      mid: { color: "#111b2c", blend: [0.03, 0.28] },
      zenithBlend: [0.22, 0.68],
      groundBlend: [0.02, 0.22],
      haze: { color: "#2e3542", intensity: 0.46, falloff: 7.5 },
      sunGlow: [{ exponent: 18, intensity: 0.16 }],
      sunDiscIntensity: 0.9,
      dither: true,
      bands: [{ elevationDeg: 2, widthDeg: 6, color: SODIUM, intensity: 0.35 }],
      stars: { count: 220, brightness: 0.7 }
    },
    sun: { elevationDeg: 40, azimuthDeg: 210, color: "#9db4e0", intensity: 0.4, discSize: 0.02 },
    key: { color: "#9db4e0", intensity: 0.25 },
    hemisphere: { sky: "#22324a", ground: "#3a2a1c", intensity: 0.3 },
    fog: { mode: "linear", color: "#283440", near: 160, far: 540, density: 0, heightDensity: 0, heightFalloff: 0, heightReference: 36, start: 160, maxOpacity: 0.2, sunInscatter: 0 },
    marine: { base: 36, top: 60, color: "#3d3833", opacity: 0.55, reach: 240 },
    output: { toneMapping: "aces", fallback: "aces", exposure: 1.16 },
    bloom: { intensity: 0.92, threshold: 0.66, radius: 0.68 },
    grade: { contrast: 1.18, saturation: 1.08, temperature: 0.08, tint: 0 },
    lut: { preset: "cinema-warm", intensity: 0.28 },
    vignette: 0.22,
    godRays: null,
    grain: 0.055,
    street: { lampEmissive: 4.6, sodiumPoints: 3, sodiumPower: 1400, lightPools: 0.6, windowGlow: 1.3, headlights: 1.8, asphalt: { color: "#15191f", roughness: 0.22 }, ground: "#0b0f19", water: "#081c2e", drizzle: true },
    scanStrength: 1.25
  }
};

/** Served URL of a catalogue HDRI (E-A: `/hdri/<id>_1k.hdr`). 2k copies are a handoff to E-A (EXECUTION.md). */
export const hdriUrl = (id: HdriId): string => `/hdri/${id}_1k.hdr`;

/**
 * Unit direction towards the sun, in the sky's own convention (`packages/rendering/src/atmosphere/PreethamSky.ts`
 * `sunDirection`: x = cos(el) sin(az), y = sin(el), z = cos(el) cos(az)). The scene camera looks down -z, so an azimuth
 * near 180 deg puts the sun in frame. The key light sits on this ray, so it is aligned with the visible disc (GD-01).
 */
export function sunDirection(elevationDeg: number, azimuthDeg: number): [number, number, number] {
  const el = (elevationDeg * Math.PI) / 180;
  const az = (azimuthDeg * Math.PI) / 180;
  return [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)];
}

/** Key light position on the sun ray (the light shines from here towards the origin). */
export function keyLightPosition(look: SkyLook, distance = 140): [number, number, number] {
  const d = sunDirection(look.sun.elevationDeg, look.sun.azimuthDeg);
  return [d[0] * distance, d[1] * distance, d[2] * distance];
}

/**
 * CPU mirror of the engine linear distance fog (`look.fog.mode === "linear"`): haze opacity between the camera and a
 * point `distance` metres away (`0` inside `near`, linearly ramping to `maxOpacity` at `far`).
 */
export function hazeAt(look: SkyLook, distance: number): number {
  const span = Math.max(1, look.fog.far - look.fog.near);
  const t = Math.max(0, Math.min(1, (distance - look.fog.near) / span));
  return t * look.fog.maxOpacity;
}

/** GD-01: one shadowed key on every sky, 2048 map, 3 cascades, PCSS. */
/** GU47 phase 3 round 3: softness 1 -> 0.6 (crisper building shadow edges on the street). */
/**
 * GU47 phase 4 round 5: pcss -> pcf. Once the key carried the street (r3/r4), PCSS drew a checkerboard of coarse blocker
 * texels around the pod on the software WebGL2 runner; the PCF kernel keeps the edge soft without it.
 */
/** GU47 phase 4: maxDistance 120 -> 90 and split lambda 0.85 put more texels near the car (the pod's shadow drew in blocky texels). */
/** Aura3D 5.7.2: texel-locked road-ahead ortho fit + calibrated softness 1.4 eliminates mid-road shadow cascade seam. */
export const KEY_SHADOW = {
  mapSize: 2048,
  cascades: 3,
  filter: "pcf",
  maxDistance: 90,
  splitLambda: 0.85,
  softness: 1.4,
  fit: { center: [0, 0, -28] as const, extent: [28, 18] as const, depth: 56 }
} as const;

/** Next sky in the `T` key cycle. */
export const nextSky = (sky: SkyId): SkyId => SKY_ORDER[(SKY_ORDER.indexOf(sky) + 1) % SKY_ORDER.length]!;

/** `?sky=` URL param (also accepts `dusk`); anything else boots Marine dusk. */
export function skyFromParam(value: string | null | undefined): SkyId {
  const v = (value ?? "").trim().toLowerCase();
  if (v === "dusk" || v === "golden") return "golden";
  if (v === "noon" || v === "fog" || v === "night") return v;
  return BOOT_SKY;
}
