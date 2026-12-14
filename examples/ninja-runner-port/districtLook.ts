/**
 * GU47 WP-30 "One evening, one run": the per-district look table. The time of day moves with distance: late-afternoon
 * gold in Lantern Village, vermilion sunset over Rooftop Run, dusk at the river, blue-hour mist in Whispering Forest,
 * first stars at Valley Gate. One row per district stop (the `?at=` luma targets, NR-22); between stops every value is
 * a smoothstep blend of its two neighbours, so the light never jumps across a district boundary (NR-02).
 *
 * Pure and DOM-free: `world.ts` reads `lookAtDistance(s)` every frame and pushes it to the sun (`setLight`), the
 * environment intensity, the fog (`app.atmosphere.setFog`), the sky dome and the lantern pool. `?look=original` keeps
 * the pre-GU47 midday look (`lookMode`).
 */
import { smooth } from "./course";
import { hexLinear, type Rgb } from "./palette";

export type DistrictId = "village" | "rooftops" | "river" | "forest" | "gate";
export type LookMode = "evening" | "original";

/** One look-table row (sRGB hex in the table; `lookAtDistance` returns linear RGB). */
export interface DistrictLookRow {
  readonly id: DistrictId;
  /** Course distance (m) the row is pinned to; also the `?at=` luma-target distance. */
  readonly at: number;
  readonly timeOfDay: string;
  /** Key light: the sun until the river, then a 25-degree moon key (still the one shadowed light). */
  readonly key: { readonly kind: "sun" | "moon"; readonly elevationDeg: number; readonly azimuthDeg: number; readonly color: string; readonly intensity: number };
  /** Image-based fill from the belfast_sunset_puresky 1k HDRI (NR-01 steps 1.0 / 0.85 / 0.6 / 0.35 / 0.3). */
  readonly environmentIntensity: number;
  readonly fog: { readonly color: string; readonly density: number };
  /** Sky dome: zenith and horizon colours, sun/moon glow tint, star strength and moon disc strength (NR-05). */
  readonly sky: { readonly zenith: string; readonly horizon: string; readonly glow: string; readonly cloud: string; readonly stars: number; readonly moon: number };
  /** Pooled lantern point lights: intensity scale (0 = off; on from the river, NR-03). */
  readonly lanterns: number;
  /** Indigo ink outline opacity (NR-09); stays on every tier. */
  readonly ink: number;
  /**
   * 6.0 filmic grade per district (pushed to the `grade` and `bloom` post stages with `app.post.setEffect`): white
   * balance (`temperature`/`tint`, -1..1), `vibrance`, and the cinematic bloom strength for that stretch of the evening.
   */
  readonly grade: { readonly temperature: number; readonly tint: number; readonly vibrance: number; readonly bloom: number };
}

/** Catalogue HDRI that lights the evening (IBL only; the visible sky is the authored dome). */
export const EVENING_HDRI = "belfast_sunset_puresky" as const;

/** Crisp dusk haze bounds (`near >= 180, far >= 550`) keeping foreground & midground sightlines 100% crystal-clear. */
export const EVENING_FOG_NEAR = 210;
export const EVENING_FOG_FAR = 620;

/** Signature palette (PRD §6.1 G20). */
export const PALETTE = {
  indigo: "#2b3550",
  persimmon: "#d4553a",
  mistPaper: "#e8e2d4",
  lanternAmber: "#ffb45e",
  spiritCyan: "#51dfff",
  ink: "#1b2236"
} as const;

export const DISTRICT_LOOKS: readonly DistrictLookRow[] = [
  // Rich Sengoku woodblock color script across one evening: crisp cobalt-azure zenith over warm golden-apricot lantern
  // glow in Lantern Village -> fiery persimmon-vermilion sunset on Rooftop Run -> golden-hour amber river -> deep twilight
  // indigo & crimson dusk in Whispering Forest -> starlit midnight indigo & warm ember afterglow at Valley Gate.
  {
    id: "village", at: 100, timeOfDay: "golden afternoon",
    key: { kind: "sun", elevationDeg: 32, azimuthDeg: -70, color: "#ffd9a0", intensity: 3.3 },
    environmentIntensity: 1.0,
    fog: { color: "#e89c58", density: 0.00042 },
    sky: { zenith: "#164ea6", horizon: "#f59b4c", glow: "#ffb84d", cloud: "#ffdda8", stars: 0, moon: 0 },
    lanterns: 0, ink: 0.88,
    grade: { temperature: 0.14, tint: 0.02, vibrance: 0.22, bloom: 0.62 }
  },
  {
    id: "rooftops", at: 700, timeOfDay: "late afternoon, warm",
    key: { kind: "sun", elevationDeg: 24, azimuthDeg: -29, color: "#ffc98e", intensity: 3.4 },
    environmentIntensity: 1.1,
    fog: { color: "#df834e", density: 0.00048 },
    sky: { zenith: "#193e96", horizon: "#f27d42", glow: "#ffa048", cloud: "#ffc996", stars: 0, moon: 0 },
    lanterns: 0, ink: 0.92,
    grade: { temperature: 0.2, tint: 0.05, vibrance: 0.24, bloom: 0.66 }
  },
  {
    id: "river", at: 1300, timeOfDay: "golden hour",
    key: { kind: "sun", elevationDeg: 18, azimuthDeg: -62, color: "#ffba7c", intensity: 3.5 },
    environmentIntensity: 1.2,
    fog: { color: "#cf744c", density: 0.00052 },
    sky: { zenith: "#1a3380", horizon: "#ec6c3e", glow: "#ff8f44", cloud: "#ffba88", stars: 0, moon: 0 },
    lanterns: 0.45, ink: 0.96,
    grade: { temperature: 0.16, tint: 0.06, vibrance: 0.24, bloom: 0.72 }
  },
  {
    id: "forest", at: 1900, timeOfDay: "sunset",
    key: { kind: "sun", elevationDeg: 14, azimuthDeg: -98, color: "#ffaa6e", intensity: 3.4 },
    environmentIntensity: 1.3,
    fog: { color: "#7d5468", density: 0.00058 },
    sky: { zenith: "#132666", horizon: "#d95b44", glow: "#ff8248", cloud: "#eb9e7c", stars: 0.08, moon: 0.22 },
    lanterns: 0.85, ink: 1,
    grade: { temperature: -0.04, tint: 0.1, vibrance: 0.2, bloom: 0.8 }
  },
  {
    id: "gate", at: 2500, timeOfDay: "sunset afterglow",
    key: { kind: "sun", elevationDeg: 10, azimuthDeg: -90, color: "#ffa068", intensity: 3.3 },
    environmentIntensity: 1.35,
    fog: { color: "#68506b", density: 0.00060 },
    sky: { zenith: "#0d1c4d", horizon: "#cf6240", glow: "#ff944d", cloud: "#e6a47e", stars: 0.38, moon: 0.68 },
    lanterns: 1, ink: 1,
    grade: { temperature: -0.12, tint: 0.08, vibrance: 0.18, bloom: 0.86 }
  }
];

/** The look as resolved for one distance: linear RGB, unit vectors, ready for uniforms and light patches. */
export interface ResolvedLook {
  readonly district: DistrictId;
  /** Unit vector from the ground toward the key light (sun or moon). */
  readonly toKey: readonly [number, number, number];
  readonly keyColor: Rgb;
  readonly keyIntensity: number;
  readonly environmentIntensity: number;
  readonly fogColor: Rgb;
  readonly fogDensity: number;
  readonly skyZenith: Rgb;
  readonly skyHorizon: Rgb;
  readonly skyGlow: Rgb;
  readonly skyCloud: Rgb;
  readonly stars: number;
  readonly moon: number;
  readonly lanterns: number;
  readonly ink: number;
  /** 6.0 per-district filmic grade and bloom strength (see `DistrictLookRow.grade`). */
  readonly gradeTemperature: number;
  readonly gradeTint: number;
  readonly gradeVibrance: number;
  readonly bloomIntensity: number;
}

/**
 * The GU47 evening is the default (also `?look=evening`); `?look=original` keeps the 4.6.2 midday look. GU47 phase 3
 * booted `?at=` pages in the gate band to the 4.6.2 look (blind panel g20p3r4: a floating quad over the falls and a
 * flat pink ground); phase 6 fixed those defects and every view, the gate included, opens the evening again.
 */
export function lookMode(search: string | URLSearchParams): LookMode {
  const params = typeof search === "string" ? new URLSearchParams(search) : search;
  const look = params.get("look");
  return look === "original" ? "original" : "evening";
}

/** Course distance (m) where the Valley Gate band starts (`districtIdAt`). */
export const GATE_BAND_START = 2260;

/** District band a distance belongs to (the five stops; the Backstreets share the village row). */
export function districtIdAt(s: number): DistrictId {
  return s < 470 ? "village" : s < 1120 ? "rooftops" : s < 1510 ? "river" : s < GATE_BAND_START ? "forest" : "gate";
}

/** Unit vector toward a light at `elevationDeg` above the horizon and `azimuthDeg` (0 = +Z, 90 = +X). */
export function directionFromAngles(elevationDeg: number, azimuthDeg: number): [number, number, number] {
  const e = (elevationDeg * Math.PI) / 180, a = (azimuthDeg * Math.PI) / 180;
  return [Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a)];
}

const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const normalize = (v: readonly [number, number, number]): [number, number, number] => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

/** The two rows around `s` and the smoothstep weight of the second. */
export function bracket(s: number): { readonly a: DistrictLookRow; readonly b: DistrictLookRow; readonly t: number } {
  const rows = DISTRICT_LOOKS;
  if (s <= rows[0]!.at) return { a: rows[0]!, b: rows[0]!, t: 0 };
  for (let i = 1; i < rows.length; i++) {
    const b = rows[i]!;
    if (s <= b.at) {
      const a = rows[i - 1]!;
      // The village row holds through the Backstreets (to 300 m), then the sun sinks toward the rooftops.
      const from = a.id === "village" ? 300 : a.at;
      return { a, b, t: smooth(from, b.at, s) };
    }
  }
  const last = rows[rows.length - 1]!;
  return { a: last, b: last, t: 0 };
}

/** The evening look at course distance `s` (m). */
export function lookAtDistance(s: number): ResolvedLook {
  const { a, b, t } = bracket(s);
  // The key crosses from sun to moon at the river-forest boundary: blend the direction, never the kind, so the
  // single shadowed key keeps moving smoothly (the sun has set by then and its intensity is already low).
  const toKey = normalize(mixDir(directionFromAngles(a.key.elevationDeg, a.key.azimuthDeg), directionFromAngles(b.key.elevationDeg, b.key.azimuthDeg), t));
  return {
    district: districtIdAt(s),
    toKey,
    keyColor: mixRgb(hexLinear(a.key.color), hexLinear(b.key.color), t),
    keyIntensity: keyIntensityAt(a, b, t),
    environmentIntensity: mix(a.environmentIntensity, b.environmentIntensity, t),
    fogColor: mixRgb(hexLinear(a.fog.color), hexLinear(b.fog.color), t),
    fogDensity: mix(a.fog.density, b.fog.density, t),
    skyZenith: mixRgb(hexLinear(a.sky.zenith), hexLinear(b.sky.zenith), t),
    skyHorizon: mixRgb(hexLinear(a.sky.horizon), hexLinear(b.sky.horizon), t),
    skyGlow: mixRgb(hexLinear(a.sky.glow), hexLinear(b.sky.glow), t),
    skyCloud: mixRgb(hexLinear(a.sky.cloud), hexLinear(b.sky.cloud), t),
    stars: mix(a.sky.stars, b.sky.stars, t),
    moon: mix(a.sky.moon, b.sky.moon, t),
    lanterns: mix(a.lanterns, b.lanterns, t),
    ink: mix(a.ink, b.ink, t),
    gradeTemperature: mix(a.grade.temperature, b.grade.temperature, t),
    gradeTint: mix(a.grade.tint, b.grade.tint, t),
    gradeVibrance: mix(a.grade.vibrance, b.grade.vibrance, t),
    bloomIntensity: mix(a.grade.bloom, b.grade.bloom, t)
  };
}

/** Sun-to-moon handover dips the key through its lowest point instead of fading two lights at once. */
function keyIntensityAt(a: DistrictLookRow, b: DistrictLookRow, t: number): number {
  if (a.key.kind === b.key.kind) return mix(a.key.intensity, b.key.intensity, t);
  const low = Math.min(a.key.intensity, b.key.intensity) * 0.5;
  return t < 0.5 ? mix(a.key.intensity, low, t * 2) : mix(low, b.key.intensity, (t - 0.5) * 2);
}

function mixDir(a: readonly [number, number, number], b: readonly [number, number, number], t: number): [number, number, number] {
  return [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
}

/** sRGB hex of a linear colour (for engine APIs that take hex: light patches and fog). */
export function linearToHex(c: Rgb): string {
  const enc = (v: number): number => {
    const x = Math.max(0, Math.min(1, v));
    return Math.round((x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055) * 255);
  };
  return `#${[enc(c[0]), enc(c[1]), enc(c[2])].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Sky-dome uniforms of the pre-GU47 look (`?look=original`): the shader's former constants, so the original sky
 * renders unchanged through the new uniform-driven program.
 */
export const ORIGINAL_SKY = {
  skyZenith: [0.065, 0.28, 0.54] as Rgb,
  skyHorizon: [0.44, 0.67, 0.8] as Rgb,
  skyGlow: [1.0, 0.8, 0.5] as Rgb,
  skyCloud: [0.94, 0.95, 0.89] as Rgb,
  stars: 0,
  moon: 0,
  sunDirection: [-0.45, 0.68, -0.4] as const
};

/**
 * GU47 phase 2: the evening HDRI (a sunset pure sky) is a dim fill; the district table keeps its relative steps and the
 * rig multiplies them by this gain. GU47 phase 3: 0.9 (2.2 with a 3.8 sun washed the title frame to a milky mean 137
 * against the 4.6.2 frame's 121, software WebGL2, g20p3-r1; 1.3 still lifted the blacks to 46 against 34 and halved the
 * saturation, and the blind panel called it a grey haze 3/0, g20p3r2). The key carries the frame, the fill stays low.
 */
export const ENVIRONMENT_GAIN = 0.42;
/** Rich azure-to-meadow hemisphere fill under the HDRI, times the district's environment intensity. */
export const EVENING_FILL = { sky: "#9ec4f2", ground: "#486934", intensity: 0.22 } as const;
/**
 * Balanced directional sun/moon key gain: keeps crisp cast shadows while preventing AgX highlight desaturation on
 * grass verges, warm plaster walls, and sandstone cobbles.
 */
export const KEY_GAIN = 1.22;
/**
 * Balanced AgX output exposure (`~1.0`) so sky gradients, crimson lacquer, and emerald foliage retain full saturation.
 */
export const EVENING_EXPOSURE = 0.98;

/** Post settings of the woodblock grade (NR-08); Low drops grain (PRD §6.4). */
export const WOODBLOCK_POST = {
  toneMapping: "agx" as const,
  // WP-23: AgX highlight roll-off + cinematicBloom thresholded so warm paper lanterns and spirit flames glow cleanly.
  // 6.0 uplift: production-strength bloom (district rows push 0.62-0.86), a filmic split grade with warm highlights
  // over cool lifted shadows, and a heavier woodblock vignette that frames the runner.
  bloom: { intensity: 0.62, threshold: 0.8, radius: 0.52 },
  grade: { contrast: 1.26, saturation: 1.24, vibrance: 0.22, temperature: 0.14, tint: 0.02, lift: [0.0, 0.004, 0.02] as [number, number, number], gain: [1.05, 1.0, 0.95] as [number, number, number] },
  vignette: { intensity: 0.36, smoothness: 2 },
  grain: { intensity: 0.016 },
  outline: { color: PALETTE.ink, width: 1, threshold: 0.6 }
};

/** Pooled lantern lights (NR-03 within the C-35 cap of 6 practicals): amber lantern points plus cyan spirit points. */
export const LANTERN_POOL = {
  high: { amber: 3, cyan: 2 },
  low: { amber: 2, cyan: 1 },
  amberColor: PALETTE.lanternAmber,
  cyanColor: PALETTE.spiritCyan,
  /** Peak intensity and range of one pooled point at `lanterns = 1`. */
  amberIntensity: 6,
  cyanIntensity: 3,
  range: 14,
  /** Only lanterns this far ahead of (or 8 m behind) the runner take a pooled light. */
  ahead: 70
} as const;

/** Picks the `count` lanterns nearest to `s` in the window [s - 8, s + ahead], nearest first; allocation-light. */
export function nearestLanterns(sorted: readonly { readonly s: number }[], s: number, count: number, ahead: number = LANTERN_POOL.ahead): number[] {
  const out: number[] = [];
  if (count <= 0 || sorted.length === 0) return out;
  // Binary search for the first lantern at or past s - 8.
  let lo = 0, hi = sorted.length;
  const from = s - 8;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid]!.s < from) lo = mid + 1; else hi = mid; }
  const window: { i: number; d: number }[] = [];
  for (let i = lo; i < sorted.length && sorted[i]!.s <= s + ahead; i++) window.push({ i, d: Math.abs(sorted[i]!.s - s) });
  window.sort((p, q) => p.d - q.d || p.i - q.i);
  for (let k = 0; k < Math.min(count, window.length); k++) out.push(window[k]!.i);
  return out;
}

/**
 * NR-11 evening surfaces: clearcoat lacquer on the tiled roofs, hips and tower caps (the low sun and the lanterns catch
 * a sharp highlight on top of the tile map), damp stones (lower roughness and a thin coat on the rocks, evening dew).
 * Material patches only: the same instanced layers draw them (+0 draws). `?look=original` keeps the old specs.
 */
export const EVENING_SURFACES: Readonly<Record<string, { readonly roughness: number; readonly clearcoat: number; readonly clearcoatRoughness: number }>> = {
  roofs: { roughness: 0.22, clearcoat: 0.88, clearcoatRoughness: 0.08 },
  hips: { roughness: 0.22, clearcoat: 0.88, clearcoatRoughness: 0.08 },
  capcones: { roughness: 0.24, clearcoat: 0.85, clearcoatRoughness: 0.09 },
  trim: { roughness: 0.34, clearcoat: 0.72, clearcoatRoughness: 0.12 },
  rocks: { roughness: 0.48, clearcoat: 0.42, clearcoatRoughness: 0.22 }
};

/**
 * NR-11 lantern emissive per district: the lantern layer splits into three static groups by where each lantern stands
 * (+2 draws, the row's cap). Unlit paper glows faintly in the daylit village and rooftops, the lanterns come on at the
 * river and burn brightest in the blue-hour forest and at the gate, matching the pooled lights (NR-03).
 */
export type LanternGlow = "day" | "dusk" | "night";
export const LANTERN_GLOW: Readonly<Record<LanternGlow, { readonly emissive: string; readonly intensity: number }>> = {
  day: { emissive: "#e89c54", intensity: 0.55 },
  dusk: { emissive: PALETTE.lanternAmber, intensity: 1.55 },
  night: { emissive: PALETTE.lanternAmber, intensity: 2.55 }
};

/** Glow group of a lantern standing at course distance `s`. */
export function lanternGlowAt(s: number): LanternGlow {
  const d = districtIdAt(s);
  return d === "village" || d === "rooftops" ? "day" : d === "river" ? "dusk" : "night";
}
