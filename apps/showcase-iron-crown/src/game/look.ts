/**
 * IRON CROWN look table (GU47 WP-15 "The Royal Forge", PRD §3.2 item 2): one row per venue.
 *
 * Identity: a theatrical tournament fighter in black iron, molten gold and ember crimson, one accent per venue. Each row
 * owns its HDRI, time of day, key, fill, fog, post preset, grade, bloom and signature parameters, so no two stages share
 * a look (today three of them shared autumn_field at sun 48/35 and all six shared one post and light rig).
 *
 * Lighting contract (art direction `lighting`): one shadowed key per stage, fill from the environment only (no ambient
 * light, no fill light), at most four unshadowed practicals.
 * - Crown Arena: the key is one hard overhead follow-spot (PCSS) that tracks the pair; the look's sun is dropped.
 * - Outdoor venues: the look's sun is the key at its own elevation (Colosseum 72, Airstrip 10, Monastery 18, Dock 8 deg).
 * - Neo-Tokyo: a shadowed cool-neutral key (owner neutral-grade pass; the sodium colour lives in the flood shaft behind
 *   the lane), magenta/cyan rect panels, fill through the env intensity only (IC47-L2).
 * - Every stage: two back rims behind the fighters in each fighter's own emissive colour (IC47-L1), and no look rim
 *   (the pink `arena-fight` rim is removed with `rim: false`).
 *
 * Pure data plus pure node builders: tests read the table without an app.
 */
import {
  lights,
  looks,
  type AuraAssetRef,
  type AuraColor,
  type AuraHdriId,
  type AuraLocalShadowOptions,
  type AuraLookId,
  type AuraLookOverrides,
  type AuraPostPresetId,
  type AuraSceneNode,
  type AuraVec3
} from "@aura3d/engine";
import { assets } from "../aura-assets";
import type { StageId } from "./stages";

/** Core palette (PRD §6.1 G05): black iron, molten gold, ember crimson. */
export const BLACK_IRON = "#0e0b0d";
export const MOLTEN_GOLD = "#d9a441";
export const EMBER_CRIMSON = "#9e1b22";
export const CORE_PALETTE = [BLACK_IRON, MOLTEN_GOLD, EMBER_CRIMSON] as const;

/** Letterbox bar height (fraction of the viewport, each bar) for the intro, K.O. and win cinematics (signature). */
export const LETTERBOX_BAR = 0.11;

/**
 * Owner neutral-grade pass ("too much orange / sun-bright fade"): the frame output every venue shares. ACES keeps blacks
 * deep and restores contrast and saturation (AgX plus the `cinema-warm` LUT washed every venue into one brown-orange);
 * the strip LUT is the neutral `broadcast-crisp` S-curve, never a warm tint.
 */
export const IRON_CROWN_OUTPUT = {
  toneMapping: "aces",
  exposure: 1,
  lut: { preset: "broadcast-crisp", intensity: 0.2 }
} as const;

/** Bloom tint on every venue (the look's bloom was tinted by the venue accent: a gold or orange glow over the frame). */
export const NEUTRAL_BLOOM_TINT = "#fff8f0";

/**
 * Back edge of the fight lane (m, the fight plane is z = 0). Atmosphere (light shafts, ambient embers, motes and dust)
 * stays behind it so nothing hazes the fighters.
 */
export const FIGHT_LANE_BACK_Z = -1;

/** Largest z a light cone reaches: its apex or the rim of its far cap (a conservative bound). */
export function lightConeMaxZ(position: AuraVec3, direction: AuraVec3, length: number, coneAngle: number): number {
  const len = Math.hypot(direction[0], direction[1], direction[2]) || 1;
  const endZ = position[2] + (direction[2] / len) * length;
  return Math.max(position[2], endZ + length * Math.tan(coneAngle));
}

/** Lowest y a light cone reaches: its apex or the rim of its far cap (a conservative bound). */
export function lightConeMinY(position: AuraVec3, direction: AuraVec3, length: number, coneAngle: number): number {
  const len = Math.hypot(direction[0], direction[1], direction[2]) || 1;
  const endY = position[1] + (direction[1] / len) * length;
  return Math.min(position[1], endY - length * Math.tan(coneAngle));
}

/**
 * Floor clearance for atmosphere (m): a light cone over the fight lane ends above the fighters' knees, so its glow never
 * pools on the floor at their feet (owner: Neo-Tokyo "floor steam" drifting over the fighters' feet) and the mirror floor
 * has no floor-level haze to reflect into the foreground. Neo-Tokyo's flood shaft now stops above head height.
 */
export const ATMOSPHERE_FLOOR_CLEAR_Y = 1.2;

/** Fight-lane shadow fit box (5.7.0 texel-locked ortho box across the combat plane so shadows never crawl). */
export const FIGHT_LANE_SHADOW_FIT = {
  center: [0, 1.5, 0] as AuraVec3,
  extent: [6, 3.2] as readonly [number, number],
  depth: 18
} as const;

export interface SunKey {
  readonly kind: "sun";
  readonly elevationDeg: number;
  readonly azimuthDeg: number;
  readonly color: AuraColor;
  readonly intensity: number;
  readonly filter: "pcf" | "pcss";
  readonly softness?: number;
}

/** The Crown's key: one spot from the rig above the ring, aimed at the pair's midpoint every frame. */
export interface FollowSpotKey {
  readonly kind: "follow-spot";
  readonly height: number;
  /** Metres toward the camera from the fight plane (the rig hangs slightly in front of the pair). */
  readonly forward: number;
  readonly color: AuraColor;
  readonly intensity: number;
  readonly angle: number;
  readonly penumbra: number;
  readonly distance: number;
  readonly decay: number;
  readonly shadow: AuraLocalShadowOptions;
}

export interface BackRim {
  readonly intensity: number;
  readonly height: number;
  /** Metres behind the fight plane. */
  readonly behind: number;
  readonly angle: number;
  readonly penumbra: number;
  readonly distance: number;
}

export interface RectPanel {
  readonly name: string;
  readonly color: AuraColor;
  readonly position: AuraVec3;
  readonly target: AuraVec3;
  readonly width: number;
  readonly height: number;
  readonly intensity: number;
}

/** A visible light shaft (light cone through smoke or dust). */
export interface LightShaft {
  readonly name: string;
  readonly position: AuraVec3;
  readonly direction: AuraVec3;
  readonly color: AuraColor;
  readonly intensity: number;
  readonly length: number;
  readonly coneAngle: number;
}

/** Hero floor finish (IC47-M1): the deck's base, plank, inlay and reflection parameters. */
export interface FloorFinish {
  readonly name: string;
  readonly base: AuraColor;
  readonly plank: AuraColor;
  readonly roughness: number;
  readonly metallic: number;
  readonly clearcoat: number;
  readonly inlay: AuraColor;
  readonly inlayGlow: number;
  /** Screen-space reflections at High and above (the mirror floor). */
  readonly mirror: boolean;
}

export interface StageLookRow {
  readonly stage: StageId;
  readonly timeOfDay: string;
  /** Look preset; its declared post preset must equal `post` (tests/unit/iron-crown/look.test.ts). */
  readonly look: AuraLookId;
  readonly post: AuraPostPresetId;
  readonly hdri: AuraHdriId;
  readonly environmentIntensity: number;
  readonly environmentRotationDeg: number;
  /** "look": the HDRI is the visible sky; a colour: an enclosed venue (the HDRI lights, it is not drawn). */
  readonly background: "look" | AuraColor;
  /** The venue's one accent. */
  readonly accent: AuraColor;
  readonly key: SunKey | FollowSpotKey;
  readonly backRim: BackRim;
  readonly panels: readonly RectPanel[];
  /**
   * Linear range fog (GU47 phase 2): clear inside `near`, ramping to `maxOpacity` at `far`, never over the sky. A bare
   * near/far override made the look emit a C-21 height fog at density 24/far with no opacity cap under the default-on
   * A3D_QR_VFX_FOG, which buried the fighters (74 % at 6 m on the Colosseum, 93 % black on the Crown).
   */
  readonly fog: { readonly color: AuraColor; readonly near: number; readonly far: number; readonly maxOpacity: number };
  readonly fogDensityScale: number;
  readonly exposureEv: number;
  /**
   * One grade per venue. `lut` (IC47-P2): a typed `.cube` asset written by `scripts/make-luts.mjs` (luminance-keeping
   * split tone) on the four open-air day/dusk venues; the Crown and Neo-Tokyo grade by the numbers only.
   */
  readonly grade: {
    readonly contrast: number;
    readonly saturation: number;
    readonly temperature: number;
    readonly tint: number;
    readonly lut?: AuraAssetRef<"lut">;
  };
  readonly bloom: { readonly intensity: number; readonly threshold: number; readonly knee: number; readonly scatter: number };
  readonly vignette: number;
  /** Film grain intensity, 0 = none (grain is the Crown's alone). */
  readonly grain: number;
  /**
   * Precipitation (IC47-E2). `particles` is the weather volume's live count (A3D_QR_VFX, default on; inside the
   * 2,000-particle budget); `streakLimit` caps the flag-off primitive streaks `weather.precipitation` also emits.
   */
  readonly weather?: {
    readonly type: "rain" | "snow";
    readonly streakLimit: number;
    readonly particles: number;
    readonly color: AuraColor;
    /** Volume alpha (0..1, the engine scales drop alpha and fall speed by it); default the weather state's. */
    readonly intensity?: number;
  };
  readonly shafts: readonly LightShaft[];
  readonly floor: FloorFinish;
}

const RIM: BackRim = { intensity: 16, height: 3.3, behind: 2.6, angle: 0.42, penumbra: 0.65, distance: 9 };

export const STAGE_LOOKS: Readonly<Record<StageId, StageLookRow>> = {
  "crown-arena": {
    stage: "crown-arena",
    timeOfDay: "forge-smoke night (enclosed)",
    look: "arena-fight",
    post: "arena-fight",
    hdri: "warm_bar",
    environmentIntensity: 0.55,
    environmentRotationDeg: 0,
    background: BLACK_IRON,
    accent: "#ff4d1f",
    key: {
      kind: "follow-spot",
      height: 7.4,
      forward: 0.6,
      color: "#ffe2b8",
      intensity: 34,
      angle: 0.37,
      penumbra: 0.34,
      distance: 16,
      decay: 1.3,
      shadow: { filter: "pcss", mapSize: 2048, lightSize: 0.32, softness: 1.2, bias: -0.0004, normalBias: 0.02 }
    },
    backRim: { ...RIM, intensity: 12 },
    panels: [],
    fog: { color: "#0c090e", near: 95, far: 300, maxOpacity: 0.16 },
    fogDensityScale: 0.15,
    exposureEv: 0,
    grade: { contrast: 1.24, saturation: 1.08, temperature: 0.06, tint: 0.01 },
    bloom: { intensity: 0.24, threshold: 1.24, knee: 0.5, scatter: 0.62 },
    vignette: 0.3,
    grain: 0.05,
    // Owner neutral-grade pass: every shaft stays behind the fight lane (the follow-spot shaft over the pair and the
    // forge shafts that reached z = +0.7 hazed the fighters); the overhead shaft now falls on the throne.
    shafts: [
      { name: "crown throne spot shaft", position: [0, 7.3, -3.1], direction: [0, -1, -0.05], color: "#ffe2bf", intensity: 0.1, length: 6, coneAngle: 0.2 },
      { name: "crown forge smoke shaft left", position: [-5.8, 6.2, -6.2], direction: [0.52, -0.62, 0.58], color: "#ff7a3a", intensity: 0.08, length: 6, coneAngle: 0.18 },
      { name: "crown forge smoke shaft right", position: [5.8, 6.2, -6.2], direction: [-0.52, -0.62, 0.58], color: "#ff7a3a", intensity: 0.08, length: 6, coneAngle: 0.18 }
    ],
    floor: { name: "obsidian with gold inlay", base: "#0a080d", plank: "#14111b", roughness: 0.07, metallic: 0.24, clearcoat: 1, inlay: MOLTEN_GOLD, inlayGlow: 0.26, mirror: true }
  },
  "neo-tokyo-rooftop": {
    stage: "neo-tokyo-rooftop",
    timeOfDay: "midnight rain",
    look: "night-city",
    post: "neon-night",
    hdri: "rooftop_night",
    environmentIntensity: 0.58,
    // The wet clearcoat floor mirrors the HDRI: at 140 deg the rooftop_night street lights reflected as a white blotchy
    // cloud on the floor around the fighters' feet and smears in the foreground (owner: "floor steam"). Real-GPU A/B
    // (environment off removed it; rotations 50 / 140 / 320 kept glare, 230 leaves the floor in front of the lane clean).
    environmentRotationDeg: 230,
    background: "look",
    accent: "#ff3fa4",
    // Owner neutral-grade pass: a cool-neutral key (the sodium #ffad5c key turned the fighters orange); the sodium stays
    // in the flood shaft and the street lamps behind the lane.
    key: { kind: "sun", elevationDeg: 52, azimuthDeg: 300, color: "#e6ecff", intensity: 2.8, filter: "pcf", softness: 1.6 },
    // The back rims' cone runs on past each fighter onto the wet floor in front of them, and its specular glare on
    // the clearcoat (plus its diffuse pool) read as white "floor steam" over the fighters' feet that moved with them.
    // A 5 m range (spot range window) ends the light just past the fighter; the intensity is raised so the rim on the
    // fighter's back stays what it was (window 0.958 at 9 m vs 0.606 at 5 m, 3.43 m from the light).
    backRim: { ...RIM, intensity: 28, distance: 5 },
    panels: [
      { name: "neo-tokyo magenta panel", color: "#ff3fa4", position: [-4.7, 2.6, -1.9], target: [-1.2, 1.1, 0], width: 1.1, height: 2.6, intensity: 7 },
      { name: "neo-tokyo cyan panel", color: "#3fe0ff", position: [4.7, 2.4, -1.9], target: [1.2, 1.1, 0], width: 1.1, height: 2.4, intensity: 6 }
    ],
    fog: { color: "#0b1020", near: 100, far: 320, maxOpacity: 0.16 },
    fogDensityScale: 0.15,
    exposureEv: 0.1,
    grade: { contrast: 1.22, saturation: 1.12, temperature: -0.1, tint: 0.02 },
    bloom: { intensity: 0.22, threshold: 1.4, knee: 0.5, scatter: 0.55 },
    vignette: 0.28,
    grain: 0,
    weather: { type: "rain", streakLimit: 60, particles: 560, color: "#8e9cc0", intensity: 0.4 },
    // The flood shaft ended on the floor between the fighters (a 4.8 m glowing pool: the "white floor steam" over their
    // legs), then on the floor behind the lane by the vending bank, where its glow (and its mirror-floor reflection) still
    // read as steam at the fighters' feet. It now stops above head height (2.4 m) over the vending bank.
    shafts: [
      { name: "neo-tokyo sodium flood shaft", position: [-5.2, 6.4, -3.4], direction: [0.446, -0.893, 0.06], color: "#ffad5c", intensity: 0.06, length: 3.6, coneAngle: 0.2 }
    ],
    floor: { name: "wet concrete", base: "#0b0e15", plank: "#141925", roughness: 0.16, metallic: 0.08, clearcoat: 0.72, inlay: "#ff3fa4", inlayGlow: 0.26, mirror: true }
  },
  "bangkok-dock": {
    stage: "bangkok-dock",
    timeOfDay: "dusk over water",
    look: "golden-hour",
    post: "cinematic-film",
    hdri: "venice_sunset",
    environmentIntensity: 0.72,
    environmentRotationDeg: 205,
    background: "look",
    accent: "#36c9a4",
    // Owner neutral-grade pass: a warm-neutral dusk key (was #ff9a52), a near-neutral grade and no dusk LUT (temperature
    // 0.3 plus the split-tone LUT washed the dock orange); the sunset stays in the drawn sky.
    key: { kind: "sun", elevationDeg: 8, azimuthDeg: 235, color: "#ffdcbf", intensity: 3.2, filter: "pcf", softness: 2.0 },
    backRim: { ...RIM, intensity: 18 },
    panels: [],
    fog: { color: "#c47a4e", near: 110, far: 360, maxOpacity: 0.16 },
    fogDensityScale: 0.15,
    exposureEv: 0,
    grade: { contrast: 1.22, saturation: 1.1, temperature: 0.04, tint: 0 },
    bloom: { intensity: 0.18, threshold: 1.45, knee: 0.5, scatter: 0.55 },
    vignette: 0.28,
    grain: 0,
    shafts: [],
    floor: { name: "oiled teak deck", base: "#24160d", plank: "#352013", roughness: 0.36, metallic: 0.04, clearcoat: 0.32, inlay: "#36c9a4", inlayGlow: 0.2, mirror: false }
  },
  "colosseum-ruins": {
    stage: "colosseum-ruins",
    timeOfDay: "harsh-noon dust",
    look: "outdoor-day",
    post: "daylight-outdoor",
    // GU47(E-A): the WP names outdoor-midday-2k; the catalogue ships the 1k copy (2k handoff in the lane report).
    hdri: "outdoor-midday",
    environmentIntensity: 1,
    environmentRotationDeg: 60,
    background: "look",
    accent: "#e3b04b",
    key: { kind: "sun", elevationDeg: 72, azimuthDeg: 25, color: "#fff4dc", intensity: 4.2, filter: "pcf", softness: 1.5 },
    backRim: { ...RIM, intensity: 9 },
    panels: [],
    fog: { color: "#c9a46a", near: 120, far: 380, maxOpacity: 0.16 },
    fogDensityScale: 0.15,
    exposureEv: 0,
    grade: { contrast: 1.2, saturation: 1.02, temperature: 0.06, tint: 0, lut: assets.ironcrownLutColosseumOchre },
    bloom: { intensity: 0.18, threshold: 1.4, knee: 0.45, scatter: 0.6 },
    vignette: 0.16,
    grain: 0,
    shafts: [],
    floor: { name: "packed sand with grit", base: "#a88a5e", plank: "#9a7c52", roughness: 0.9, metallic: 0, clearcoat: 0, inlay: "#e3b04b", inlayGlow: 0.12, mirror: false }
  },
  "desert-airbase": {
    stage: "desert-airbase",
    timeOfDay: "sunset heat haze",
    look: "golden-hour",
    post: "cinematic-film",
    hdri: "industrial_sunset_puresky",
    environmentIntensity: 1,
    environmentRotationDeg: 285,
    background: "look",
    accent: "#3f8cff",
    key: { kind: "sun", elevationDeg: 10, azimuthDeg: 255, color: "#ff8a4a", intensity: 3.2, filter: "pcf", softness: 2.1 },
    backRim: { ...RIM, intensity: 12 },
    panels: [],
    fog: { color: "#b8724a", near: 115, far: 360, maxOpacity: 0.16 },
    fogDensityScale: 0.15,
    exposureEv: 0,
    grade: { contrast: 1.16, saturation: 1.06, temperature: 0.24, tint: 0, lut: assets.ironcrownLutAirbaseHaze },
    bloom: { intensity: 0.28, threshold: 1.28, knee: 0.5, scatter: 0.64 },
    vignette: 0.2,
    grain: 0,
    shafts: [],
    floor: { name: "sun-baked tarmac", base: "#322c26", plank: "#423930", roughness: 0.76, metallic: 0.02, clearcoat: 0, inlay: "#ffd23f", inlayGlow: 0.14, mirror: false }
  },
  "himalayan-monastery": {
    stage: "himalayan-monastery",
    timeOfDay: "cold dawn snow",
    look: "alpine-snow",
    post: "daylight-outdoor",
    hdri: "spruit_sunrise",
    environmentIntensity: 1,
    environmentRotationDeg: 110,
    background: "look",
    accent: "#8fe3ff",
    key: { kind: "sun", elevationDeg: 18, azimuthDeg: 110, color: "#ffd2a6", intensity: 3, filter: "pcf", softness: 1.8 },
    backRim: { ...RIM, intensity: 6 },
    panels: [],
    fog: { color: "#b9c8d8", near: 105, far: 340, maxOpacity: 0.16 },
    fogDensityScale: 0.15,
    exposureEv: 0,
    grade: { contrast: 1.08, saturation: 0.94, temperature: -0.22, tint: 0, lut: assets.ironcrownLutMonasteryFrost },
    bloom: { intensity: 0.14, threshold: 1.6, knee: 0.4, scatter: 0.55 },
    vignette: 0.18,
    grain: 0,
    weather: { type: "snow", streakLimit: 70, particles: 600, color: "#eef4ff" },
    shafts: [],
    floor: { name: "frosted slate", base: "#4d5762", plank: "#5d6976", roughness: 0.76, metallic: 0.05, clearcoat: 0, inlay: "#8fe3ff", inlayGlow: 0.16, mirror: false }
  }
};

/** Stage order of the venue select (index.html `#ic-venues`, boot stage last). */
export const STAGE_ORDER: readonly StageId[] = [
  "neo-tokyo-rooftop",
  "bangkok-dock",
  "colosseum-ruins",
  "desert-airbase",
  "himalayan-monastery",
  "crown-arena"
];

export function stageLook(id: StageId): StageLookRow {
  return STAGE_LOOKS[id];
}

/** The look override for a row (E-A keys): own HDRI, sun, key, no rim, fog, grade and bloom. */
export function stageLookOverrides(row: StageLookRow): AuraLookOverrides {
  const key = row.key;
  return {
    accent: row.accent,
    exposureEv: row.exposureEv,
    fogDensityScale: row.fogDensityScale,
    hdri: row.hdri,
    environmentIntensity: row.environmentIntensity,
    environmentRotationDeg: row.environmentRotationDeg,
    background: row.background,
    ...(key.kind === "sun"
      ? {
          sun: { elevationDeg: key.elevationDeg, azimuthDeg: key.azimuthDeg },
          key: {
            color: key.color,
            intensity: key.intensity,
            shadow: { filter: key.filter, mapSize: 2048, softness: key.softness ?? 1.8, fit: FIGHT_LANE_SHADOW_FIT }
          }
        }
      : {}),
    rim: false,
    fog: {
      color: row.fog.color,
      near: row.fog.near,
      far: row.fog.far,
      height: { mode: "linear", near: row.fog.near, far: row.fog.far, maxOpacity: row.fog.maxOpacity, affectsBackground: false }
    },
    grade: row.grade,
    post: { bloom: { ...row.bloom, color: NEUTRAL_BLOOM_TINT } }
  };
}

/**
 * The look group for a row. On a follow-spot stage the look's sun is dropped: the follow-spot is the one shadowed key
 * and the warm_bar HDRI is the fill (a colour background keeps it undrawn).
 */
export function stageLookNode(row: StageLookRow): AuraSceneNode {
  const group = looks.preset(row.look, stageLookOverrides(row)).toJSON();
  const dropKey = row.key.kind !== "sun";
  return {
    ...group,
    children: group.children.filter((child) => {
      if ((child as { effect?: string }).effect === "depth-of-field") return false;
      if (dropKey && child.kind === "light" && child.name === "look key light") return false;
      return true;
    })
  };
}

/** Runtime ids of the presentation lights main.ts moves every frame (E-B `setLight`). */
export const FOLLOW_SPOT_ID = "ic-follow-spot";
export const RIM_IDS = { p1: "ic-rim-p1", p2: "ic-rim-p2" } as const;
/** Runtime id of a row's rect panel (IC47-AN2: Neo-Tokyo's signs flicker through `setLight({ intensity })`). */
export const panelLightId = (index: number): string => `ic-panel-${index}`;

export interface SpotPose {
  readonly position: AuraVec3;
  readonly target: AuraVec3;
}

/** Follow-spot pose for the pair's midpoint (x only; the fight plane is z = 0). */
export function followSpotPose(key: FollowSpotKey, midX: number): SpotPose {
  return { position: [midX * 0.85, key.height, key.forward], target: [midX, 0.85, 0] };
}

/** Back-rim pose for one fighter: above and behind, aimed at the shoulders so the rim lands on the silhouette edge. */
export function backRimPose(rim: BackRim, fighterX: number, fighterY = 0): SpotPose {
  return { position: [fighterX, rim.height + fighterY, -rim.behind], target: [fighterX, 1.25 + fighterY, 0.15] };
}

/** Unit direction from a pose (the `setLight` patch takes a direction). */
export function poseDirection(pose: SpotPose): AuraVec3 {
  const d: [number, number, number] = [pose.target[0] - pose.position[0], pose.target[1] - pose.position[1], pose.target[2] - pose.position[2]];
  const len = Math.hypot(d[0], d[1], d[2]) || 1;
  return [d[0] / len, d[1] / len, d[2] / len];
}

/**
 * Back-rim tone for both fighters. The owner neutral-grade pass (a58cacf242) replaced the per-fighter emissive rims
 * with one warm-neutral rim at 0.48x the row intensity so the rims stop tinting the marble set.
 */
export const BACK_RIM_TONE: AuraColor = "#ffecd0";

/**
 * The stage's own lights (beyond the look's sun): the follow-spot key on the Crown, two back rims in
 * {@link BACK_RIM_TONE} and the rect panels. Each light carries a runtime id so main.ts can patch it (E-B `setLight`).
 * `rimColors` is accepted for call-site compatibility but no longer colours the rims (owner neutral-grade pass).
 */
export function stageLightNodes(
  row: StageLookRow,
  rimColors: { readonly p1: AuraColor; readonly p2: AuraColor },
  starts: { readonly p1: number; readonly p2: number }
): AuraSceneNode[] {
  const nodes: AuraSceneNode[] = [];
  const key = row.key;
  if (key.kind === "follow-spot") {
    const pose = followSpotPose(key, (starts.p1 + starts.p2) / 2);
    nodes.push(
      lights
        .spot({
          name: "crown follow-spot",
          position: pose.position,
          target: pose.target,
          angle: key.angle,
          penumbra: key.penumbra,
          distance: key.distance,
          decay: key.decay,
          intensity: key.intensity,
          color: key.color,
          shadow: key.shadow
        })
        .runtime({ id: FOLLOW_SPOT_ID })
        .toJSON()
    );
  }
  for (const side of ["p1", "p2"] as const) {
    const pose = backRimPose(row.backRim, starts[side]);
    nodes.push(
      lights
        .spot({
          name: `fighter back rim ${side}`,
          position: pose.position,
          target: pose.target,
          angle: row.backRim.angle,
          penumbra: row.backRim.penumbra,
          distance: row.backRim.distance,
          decay: 1.3,
          intensity: row.backRim.intensity * 0.48,
          color: BACK_RIM_TONE
        })
        .runtime({ id: RIM_IDS[side] })
        .toJSON()
    );
  }
  row.panels.forEach((panel, index) => {
    nodes.push(
      lights
        .rect({ name: panel.name, position: panel.position, target: panel.target, width: panel.width, height: panel.height, intensity: panel.intensity, color: panel.color })
        .runtime({ id: panelLightId(index) })
        .toJSON()
    );
  });
  return nodes;
}

/** PRD §6.3: precipitation streaks halve on reduced motion (IC47-E2). */
export function streakLimitFor(row: StageLookRow, reducedMotion: boolean): number {
  const limit = row.weather?.streakLimit ?? 0;
  return reducedMotion ? Math.floor(limit / 2) : limit;
}

/** Weather volume particles: halved on reduced motion (PRD §6.3) and again on Low (PRD §6.4). */
export function weatherParticlesFor(row: StageLookRow, reducedMotion: boolean, lowTier = false): number {
  const count = row.weather?.particles ?? 0;
  return Math.round(count * (reducedMotion ? 0.5 : 1) * (lowTier ? 0.5 : 1));
}
