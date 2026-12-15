/**
 * GU47 WP-21 look table (PRD §3.2 item 2): "Cold-War bunker lit by its own fixtures".
 *
 * One row per floor variant, the `?floor=` targets of `tests/browser/game-luma-targets.ts` (BUNKER_FLOORS): a buried
 * civil-defence bunker lit only by its own fixtures, one lamp colour per floor (F1 tungsten, F2 green-teal wet cellar,
 * F3 forge orange from the grates, F4 brass and wood, F5 cold fluorescent, F6 red alarm under a moonlit hatch, Kill
 * House white floods). Board-formed concrete, olive steel and rust; hazard yellow is the only saturated accent.
 *
 * No ambient, no hemisphere, no directional fill and no look preset (BZ-01): the scene's light is the per-floor rig in
 * `lightRig.ts` (one shadowed key spot, one fill spot, the player's carried lamp at 1.2 and a pool of fixture points),
 * the hangar_interior IBL at 0.05-0.12 (BZ-05, lowered in phase 2), fog at 30% of the lamp value (BZ-02) and the gunfire transient lights of the
 * VFX pack (`vfx.ts`, BZ-03). Every value here is presentation only: nothing feeds the simulation (PRD D8).
 */
import { CELL, FLOORS, KILL_HOUSE, SILO_H, WALL_H, type FloorDef } from "../maps";

/** The capture variants (`bunker-zero--<variant>`), in BUNKER_FLOORS order. */
export const BZ_VARIANTS = ["floor1", "floor2", "floor3", "floor4", "floor5", "floor6", "killhouse"] as const;
export type BunkerVariant = (typeof BZ_VARIANTS)[number];
/** `?floor=` values, same order (BZ-20). */
export const BZ_FLOOR_PARAMS = ["1", "2", "3", "4", "5", "6", "kh"] as const;
export type BunkerFloorParam = (typeof BZ_FLOOR_PARAMS)[number];

/** Identity palette (PRD WP-21 identity): concrete grey, olive steel, rust; hazard yellow-black the one saturated accent. */
export const BZ_PALETTE = {
  concrete: "#77756e",
  olive: "#4f5531",
  rust: "#7a3f22",
  hazard: "#e8b400",
  hazardBlack: "#16150f",
  /** The key and the elevator: the objective colour (brass key glint). */
  objective: "#ffb648"
} as const;

/** BZ-05: the one IBL, catalogue id of `public/hdri/<id>_1k.hdr` (E-A), never drawn as the background. */
export const BZ_HDRI = "hangar_interior" as const;
export const BZ_HDRI_URL = `/hdri/${BZ_HDRI}_1k.hdr` as const;
/**
 * GU47 phase 2: the IBL is fill only. At 0.35 the hangar_interior's bright overhead lit every floor and wall face evenly
 * (luma mean ~125, lifted blacks, no pools, remote recap2 frames); 0.05-0.12 per floor leaves the practicals doing the work.
 */
export const BZ_ENV_INTENSITY = 0.07;
/**
 * 5.9 D4: the per-floor IBL values above were graded while the malformed HDRI ref silently fell back to the engine's
 * neutral room, which lit vertical faces far more than the top-lit hangar_interior does. Now that the real HDRI loads,
 * the corridor dropped to ~half its 5.8.1 luminance and hostiles read as silhouettes. The mounted IBL scales every row
 * by this gain (floor changes keep the row ratios through `setEnvironmentIntensity`). Real GPU (Apple Metal, `?floor=`
 * reference views): 7 brings F1/F4 frame and centre-corridor luminance back to within ~10-15% of 5.8.1.
 */
export const BZ_HDRI_GAIN = 7;

/**
 * BZ-08 / WP-10 post: multi-bounce AO, anti-blowout warm cinematic bloom, AgX output tone mapping,
 * subterranean tactical contrast/saturation grade, vignette, and subtle film grain.
 */
export const BZ_POST = {
  // 6.0 at production strength (was AO 0.68 / 0.55, contrast 1.16, saturation 0.86, vignette 0.36): GTAO darkens the
  // wall-floor seams, door reveals, crate stacks and pilaster bases across a 3 m cell; the grade restores contrast the
  // HDRI fill flattened, and a deeper vignette closes the corridor around the crosshair.
  ao: { intensity: 1.45, radius: 0.85 },
  bloom: { threshold: 0.9, intensity: 0.3 },
  grade: { contrast: 1.26, saturation: 0.94 },
  vignette: 0.46,
  grain: 0.03,
  toneMapping: "agx"
} as const;

/**
 * WP-10 / WP-11: AgX output exposure balanced so raking corridor fixtures carve moody emergency light pools
 * without bleaching damp board-formed concrete floors or whiting out center-corridor guard silhouettes.
 */
export const BZ_OUTPUT_EXPOSURE = 0.98;

/** WP-11: crisp dark-slate linear corridor fog (`near >= 140, far >= 360, maxOpacity <= 0.26`, zero milky washout). */
export const BZ_SLATE_FOG = {
  color: "#10151d",
  near: 148,
  far: 380,
  maxOpacity: 0.22
} as const;

/**
 * Lane 521: the floor-name stencil paint ("B-1 STONE GATEHOUSE"). 4.7.18's SDF text ignored material.color and drew every
 * label white (emissive 0.92); 5.x honours the colour, so the hazard-yellow stencil sat at the floor's own luma and
 * vanished. White reproduces the shipped 4.7.18 stencil.
 */
export const BZ_STENCIL_COLOR = "#ffffff";

/** GU47 phase 3: the first-person field of view (was 72; the rubric found the enemies too small in frame). Render only. */
export const BZ_FOV = 66;

/** BZ-01 / 5.7.2: lower carried lamp (1.2 -> 0.65) so practical ceiling fixtures carve dramatic light pools vs dark alcoves. */
export const BZ_PLAYER_LIGHT = { color: "#fff1d6", intensity: 0.65, distance: 14, decay: 2 } as const;

/**
 * Fixture points the rig keeps live per tier: the fixtures nearest the camera (weighted toward what it faces) get a
 * point each; the rest read as glowing bulbs in the dust (`lightRig.ts` rankFixtures). Four on Medium and up keeps the
 * art direction at six practicals (fill spot + player lamp + 4); Low tier has 4 lights per pixel (PRD §6.4), so 2.
 */
export const BZ_FIXTURE_LIGHTS = { low: 2, medium: 4, high: 4, ultra: 4 } as const;
/** Non-key lights live on any floor: the fill spot (or F5's tube, or F6's key spot turned beacon), the player lamp and the fixture pool. */
export const BZ_PRACTICALS = 2 + BZ_FIXTURE_LIGHTS.high;

export type FixtureKind = "caged-tungsten" | "mercury-vapour" | "forge-grate" | "brass-sconce" | "fluorescent-tube" | "alarm-beacon" | "flood";

export interface BunkerSpotRow {
  /** Grid cell the lamp hangs over and the cell it points at (cell centres, the floor's own grid). */
  readonly cell: readonly [number, number];
  readonly target: readonly [number, number];
  /** Metres below the ceiling. */
  readonly drop: number;
  readonly intensity: number;
  readonly distance: number;
  readonly angleDeg: number;
  readonly penumbra: number;
}

export interface BunkerLookRow {
  readonly variant: BunkerVariant;
  readonly floorParam: BunkerFloorParam;
  /** Floor slot in main.ts (0..5 descent floors, 6 the Kill House). */
  readonly slot: number;
  readonly fixture: FixtureKind;
  /** One lamp colour per floor (BZ-02); the HUD accent follows it (BZ-17). */
  readonly lamp: { readonly color: string; readonly temperatureK: number };
  /** The floor's one shadowed key (PCSS 1024) and its unshadowed fill spot (BZ-01). */
  readonly key: BunkerSpotRow;
  readonly fill: BunkerSpotRow;
  /** Fixture points (distance 8, BZ-01); `height` "grate" puts F3's lights at grate height, lit from below (BZ-02). */
  readonly fixtures: { readonly intensity: number; readonly distance: number; readonly height: "ceiling" | "grate"; readonly flicker: number };
  /** BZ-02 / WP-11: fog colour at 30% of the lamp value, plus tight dark-slate linear corridor bounds (`near >= 38, far >= 150`). */
  readonly fog: { readonly color: string; readonly density: number; readonly near: number; readonly far: number; readonly slateColor: string };
  readonly environmentIntensity: number;
  /**
   * Per-floor grade exposure (a linear multiplier on the colour grade, applied at boot and by every floor change) and the
   * grade's white balance per floor (E-C temperature / tint, [-1, 1]). 6.0 pass 2: the floors were not balanced under the
   * 6.0 AO and the darker slab: at each floor's reference view F6 measured ~45% under F1/F2/F5 and F3 ~20% under, so F6
   * and F3 carry the lift; the rest stay at 1.
   */
  readonly exposure: number;
  readonly grade: { readonly temperature: number; readonly tint: number };
  /** BZ-20: the fixed reference viewpoint `?floor=` boots at (cell centre, yaw in degrees; yaw 90 looks down +x). */
  readonly reference: { readonly cell: readonly [number, number]; readonly yawDeg: number; readonly pitchDeg: number };
  /** Signature (BZ-03): the muzzle transient light of this floor's gunfire. */
  readonly muzzle: { readonly color: string; readonly intensity: number; readonly range: number; readonly duration: number };
}

/** sRGB hex scaled by `k` per channel (0..1), rounded. */
export function scaleColor(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * k)));
  return `#${((c((n >> 16) & 255) << 16) | (c((n >> 8) & 255) << 8) | c(n & 255)).toString(16).padStart(6, "0")}`;
}

/** BZ-02: the fog colour of a floor is its lamp colour at 30% value. */
export const FOG_LAMP_FRACTION = 0.3;
export const fogFromLamp = (lamp: string): string => scaleColor(lamp, FOG_LAMP_FRACTION);

/** WP-11: dark-slate linear corridor fog spec (`near >= 38, far >= 150`) preserving crisp near/mid guard silhouettes. */
export function bunkerSceneFog(look: BunkerLookRow) {
  return {
    mode: "linear" as const,
    color: look.fog.slateColor,
    near: look.fog.near,
    far: look.fog.far,
    density: look.fog.density,
    maxOpacity: BZ_SLATE_FOG.maxOpacity
  };
}

/** HSV hue of an sRGB hex in degrees [0, 360). */
export function hueDeg(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d === 0) return 0;
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
}

/** Smallest angle between two hues, degrees. */
export function hueDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

const MUZZLE = { color: "#ffd59a", intensity: 3.6, range: 7.5, duration: 0.08 } as const;

function row(r: Omit<BunkerLookRow, "fog" | "muzzle"> & { readonly fogDensity: number; readonly muzzle?: BunkerLookRow["muzzle"] }): BunkerLookRow {
  const { fogDensity, muzzle, ...rest } = r;
  return {
    ...rest,
    fog: {
      color: fogFromLamp(r.lamp.color),
      density: fogDensity,
      near: BZ_SLATE_FOG.near,
      far: BZ_SLATE_FOG.far,
      slateColor: BZ_SLATE_FOG.color
    },
    muzzle: muzzle ?? MUZZLE
  };
}

/** The table: one row per variant, BZ_VARIANTS order. */
// GU47 phase 4 / WP-11: on F1-F5 the shadowed key sits just ahead of the reference view and rakes 5 cells down the corridor at a
// 30 degree cone with tamed spot/fixture intensities so center-corridor guard armor, visors and rifles never white out.
export const BZ_LOOK: readonly BunkerLookRow[] = [
  row({
    variant: "floor1", floorParam: "1", slot: 0, fixture: "caged-tungsten",
    lamp: { color: "#ffad5c", temperatureK: 2700 },
    key: { cell: [3, 2], target: [8, 2], drop: 0.25, intensity: 24, distance: 18, angleDeg: 30, penumbra: 0.45 },
    fill: { cell: [18, 14], target: [19, 14], drop: 0.25, intensity: 11, distance: 11, angleDeg: 42, penumbra: 0.6 },
    fixtures: { intensity: 2.4, distance: 7.5, height: "ceiling", flicker: 0 },
    fogDensity: 0.009, environmentIntensity: 0.07, exposure: 1, grade: { temperature: 0.12, tint: 0 },
    reference: { cell: [1, 1], yawDeg: 90, pitchDeg: -2 }
  }),
  row({
    variant: "floor2", floorParam: "2", slot: 1, fixture: "mercury-vapour",
    lamp: { color: "#6fe3c0", temperatureK: 5200 },
    key: { cell: [11, 2], target: [16, 2], drop: 0.25, intensity: 22, distance: 18, angleDeg: 30, penumbra: 0.45 },
    fill: { cell: [18, 14], target: [19, 14], drop: 0.25, intensity: 10, distance: 11, angleDeg: 42, penumbra: 0.6 },
    fixtures: { intensity: 2.2, distance: 7.5, height: "ceiling", flicker: 0 },
    fogDensity: 0.01, environmentIntensity: 0.09, exposure: 1, grade: { temperature: -0.08, tint: -0.04 },
    reference: { cell: [8, 2], yawDeg: 90, pitchDeg: -6 }
  }),
  row({
    variant: "floor3", floorParam: "3", slot: 2, fixture: "forge-grate",
    lamp: { color: "#ff6a24", temperatureK: 1900 },
    key: { cell: [3, 2], target: [8, 2], drop: 0.25, intensity: 23, distance: 18, angleDeg: 30, penumbra: 0.45 },
    fill: { cell: [17, 14], target: [17, 13], drop: 0.25, intensity: 10, distance: 11, angleDeg: 42, penumbra: 0.6 },
    fixtures: { intensity: 2.6, distance: 7.5, height: "grate", flicker: 0.12 },
    fogDensity: 0.0095, environmentIntensity: 0.05, exposure: 1.2, grade: { temperature: 0.18, tint: 0.02 },
    reference: { cell: [1, 1], yawDeg: 90, pitchDeg: -4 }
  }),
  row({
    variant: "floor4", floorParam: "4", slot: 3, fixture: "brass-sconce",
    lamp: { color: "#e9cf62", temperatureK: 3200 },
    key: { cell: [3, 1], target: [8, 2], drop: 0.25, intensity: 22, distance: 17, angleDeg: 30, penumbra: 0.45 },
    fill: { cell: [17, 14], target: [18, 14], drop: 0.25, intensity: 10, distance: 11, angleDeg: 42, penumbra: 0.6 },
    fixtures: { intensity: 2.2, distance: 7.5, height: "ceiling", flicker: 0 },
    fogDensity: 0.0085, environmentIntensity: 0.08, exposure: 1, grade: { temperature: 0.1, tint: 0.03 },
    reference: { cell: [1, 1], yawDeg: 90, pitchDeg: -2 }
  }),
  row({
    variant: "floor5", floorParam: "5", slot: 4, fixture: "fluorescent-tube",
    lamp: { color: "#cfe8ff", temperatureK: 6500 },
    key: { cell: [3, 2], target: [7, 2], drop: 0.25, intensity: 21, distance: 17, angleDeg: 30, penumbra: 0.45 },
    fill: { cell: [17, 14], target: [17, 13], drop: 0.1, intensity: 9.5, distance: 10, angleDeg: 42, penumbra: 0.6 },
    fixtures: { intensity: 2.2, distance: 7.5, height: "ceiling", flicker: 0.35 },
    fogDensity: 0.009, environmentIntensity: 0.1, exposure: 1, grade: { temperature: -0.16, tint: 0 },
    reference: { cell: [1, 1], yawDeg: 90, pitchDeg: -2 }
  }),
  row({
    variant: "floor6", floorParam: "6", slot: 5, fixture: "alarm-beacon",
    // Blind-panel fix pass: the red alarm lamp read as a muddy maroon cast; F6 now shares F1's warm work-light family.
    lamp: { color: "#ffb870", temperatureK: 2900 },
    // F6's key is the moon through the hatch: the key spot hung in the shaft 2.2 m above the ceiling line (under the night
    // backdrop), aimed straight down in the moon's colour (lightRig.ts BZ_MOON). The runtime cannot retune a spot's cone,
    // so it keeps every floor's 30 degrees, which at 7.6 m covers the 9 m opening. The fill spot is the sweeping alarm beacon.
    key: { cell: [11, 9], target: [11, 9], drop: -2.2, intensity: 180, distance: 14, angleDeg: 30, penumbra: 0.45 },
    fill: { cell: [20, 14], target: [20, 13], drop: 0.3, intensity: 9.5, distance: 11, angleDeg: 42, penumbra: 0.6 },
    fixtures: { intensity: 2.1, distance: 7.5, height: "ceiling", flicker: 0 },
    fogDensity: 0.009, environmentIntensity: 0.09, exposure: 1.65, grade: { temperature: 0.1, tint: 0 },
    // The barrel-and-crate hall under the first lamps, looking -x past the gunner (was the empty cell [12, 13] pitched up).
    reference: { cell: [13, 3], yawDeg: 270, pitchDeg: -3 }
  }),
  row({
    variant: "killhouse", floorParam: "kh", slot: 6, fixture: "flood",
    lamp: { color: "#f2f5ff", temperatureK: 5600 },
    key: { cell: [11, 7], target: [11, 8], drop: 0.2, intensity: 23, distance: 15, angleDeg: 46, penumbra: 0.45 },
    fill: { cell: [2, 5], target: [2, 6], drop: 0.2, intensity: 11, distance: 12, angleDeg: 44, penumbra: 0.5 },
    fixtures: { intensity: 2.4, distance: 7.5, height: "ceiling", flicker: 0 },
    fogDensity: 0.008, environmentIntensity: 0.11, exposure: 1, grade: { temperature: -0.04, tint: 0 },
    reference: { cell: [1, 1], yawDeg: 90, pitchDeg: -2 }
  })
];

/** Floor definition of a slot (0..5 FLOORS, 6 the Kill House). */
export const floorDefOfSlot = (slot: number): FloorDef => (slot === 6 ? KILL_HOUSE : FLOORS[slot]!);
/** Wall height of a slot (floor 6 is the tall silo). */
export const wallHeightOfSlot = (slot: number): number => (slot === 5 ? SILO_H : WALL_H);
/** The look row of a slot. */
export const lookOfSlot = (slot: number): BunkerLookRow => BZ_LOOK[Math.max(0, Math.min(BZ_LOOK.length - 1, slot))]!;

/** World position of a cell centre at height `y` (all floors share the origin). */
export const cellWorld = (cell: readonly [number, number], y: number): [number, number, number] => [(cell[0] + 0.5) * CELL, y, (cell[1] + 0.5) * CELL];

/** BZ-20: `?floor=1..6|kh` → the slot it boots (and the sim mode), or null when absent or unknown. */
export function parseFloorParam(search: string | URLSearchParams): { readonly slot: number; readonly mode: "descent" | "killhouse"; readonly floorIdx: number } | null {
  const params = typeof search === "string" ? new URLSearchParams(search) : search;
  const raw = params.get("floor");
  if (raw === null) return null;
  const value = raw.trim().toLowerCase();
  const slot = (BZ_FLOOR_PARAMS as readonly string[]).indexOf(value);
  if (slot < 0) return null;
  return slot === 6 ? { slot, mode: "killhouse", floorIdx: 0 } : { slot, mode: "descent", floorIdx: slot };
}

/** BZ-07: the F6 ceiling hatch over the Warden arena, inclusive grid cells (3x3 cells, 9 m square). */
export const BZ_HATCH_CELLS = { min: [10, 8] as const, max: [12, 10] as const } as const;
/** FloorDef id of the floor with the hatch (floor 6, the silo). */
export const BZ_HATCH_FLOOR_ID = 5;
/** True when grid cell (x, z) of `def` lies under the open hatch (no ceiling, so no ceiling fixture). */
export function underHatch(def: FloorDef, x: number, z: number): boolean {
  const { min, max } = BZ_HATCH_CELLS;
  return def.id === BZ_HATCH_FLOOR_ID && x >= min[0] && x <= max[0] && z >= min[1] && z <= max[1];
}

/** Grid cells that carry a ceiling fixture (the work-light rule the scene has always used: every ninth open cell; none under the F6 hatch). */
export function fixtureCells(def: FloorDef): readonly (readonly [number, number])[] {
  const out: (readonly [number, number])[] = [];
  def.rows.forEach((r, z) => {
    for (let x = 0; x < r.length; x++) {
      const ch = r[x]!;
      if (ch !== "#" && ch !== "%" && ch !== " " && ch !== "P" && (x * 7 + z * 13) % 9 === 0 && !underHatch(def, x, z)) out.push([x, z] as const);
    }
  });
  return out;
}
