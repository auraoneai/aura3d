/**
 * H47-A1 (GU47 wave 2): the spectators. Two standing fan models (`blacktopFanB`, `blacktopFanC`; the arms-out T-pose
 * fans A and D are not used) stand on the grounded bleachers of every court, one instanced draw per fan model, so the
 * standing crowd is at most 2 draws; six seated, animated fans add one skinned draw each. Layout is pure and deterministic (a local LCG: no RNG draw from the sim or cosmetic
 * streams), nothing collides, and only the new look mounts it (`?look=original` keeps the 4.6 bleachers empty).
 */
import { instances, type AuraAssetRef, type AuraColor, type AuraCustomGeometrySpec, type AuraMaterialSpec, type AuraNodeBuilder, type AuraSceneNode, type AuraVec3 } from "@aura3d/engine";
import {
  buildArticulatedSeatedFanNode,
  buildBatchedSeatedFanLowerNode,
  getArticulatedSpectatorSlots,
  standingCrowdBottomsMaterial,
  standingCrowdHeadwearMaterial,
  standingCrowdPbrMaterial,
  standingCrowdSkinMaterial,
  standingCrowdTrimMaterial
} from "./art/proceduralModels";
import { BLEACHER_ROWS, BLEACHER_STANDS } from "./courtRigs";
import { NIGHT_CROWD_LIGHT } from "./diegetic";

/** Fans per row across the 10 m riser (0.95 m apart), 3 stands x 5 rows = 150 slots. */
export const CROWD_SLOTS_PER_ROW = 10;
const SLOT_PITCH = 0.95;
/** Empty slots (spread by the LCG), so the crowd has gaps: 150 - 8 = 142 fans per court. */
const EMPTY_SLOTS = 8;
/**
 * Seated, skinned fans (blacktopFanA/C/DPoses, clips sitClap / sitCheer / sitPump) in the front row of the
 * far stand and the left stand, the two the chase and shot cameras face. Their slots are left empty in the standing
 * crowd. Slots 4-5 of the far stand sit behind the backboard, so they are not used.
 */
export const LIVE_FAN_SLOTS: readonly { readonly stand: number; readonly slot: number; readonly model: 0 | 1 | 2 }[] = [
  { stand: 0, slot: 1, model: 0 }, { stand: 0, slot: 3, model: 1 }, { stand: 0, slot: 7, model: 2 },
  { stand: 1, slot: 2, model: 1 }, { stand: 1, slot: 5, model: 2 }, { stand: 1, slot: 8, model: 0 }
];
export const LIVE_FAN_IDS: readonly string[] = LIVE_FAN_SLOTS.map((_, i) => `crowd-live-${i}`);
/** Idle loop per live fan (cheer on a make is `sitPump`) and a playback speed, so neighbours never move in step. */
export const LIVE_FAN_IDLE: readonly { readonly clip: "sitClap" | "sitCheer"; readonly speed: number }[] = [
  { clip: "sitClap", speed: 1.0 }, { clip: "sitCheer", speed: 0.88 }, { clip: "sitClap", speed: 1.12 },
  { clip: "sitCheer", speed: 1.06 }, { clip: "sitClap", speed: 0.9 }, { clip: "sitCheer", speed: 0.96 }
];
/** Seated pose geometry (CPU-skinned from the clips at 1.05x): seat underside height per model, hips over the riser top. */
const LIVE_FAN_SCALE = 1.05;
const LIVE_FAN_SEAT: readonly number[] = [0.4, 0.42, 0.4];
/** Rest (T-pose) heights of the three GLBs, so `targetHeight` with `scaleMode: "fit"` gives exactly LIVE_FAN_SCALE. */
const LIVE_FAN_REST_HEIGHT: readonly number[] = [1.78, 1.85, 1.66];
const RISER_TOP = 0.45;
/** Hips 0.15 m court-side of the row-0 riser centre (0.25 m in from its front edge): thighs out over the edge, feet on the ground. */
const LIVE_FAN_DEPTH = -0.15;

/** Standing fan height in metres (the fitted model height before the per-fan scale). */
export const FAN_HEIGHT = 1.7;

export interface FanTransform {
  readonly position: AuraVec3;
  readonly rotation: AuraVec3;
  readonly scale: number;
}
export interface CrowdLayout {
  readonly fanB: readonly FanTransform[];
  readonly fanC: readonly FanTransform[];
  readonly colorsB: readonly AuraColor[];
  readonly colorsC: readonly AuraColor[];
}

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

/** Blend a #rrggbb colour toward white by `t` (0 = white, 1 = the colour). */
export function softTint(hex: string, t: number): AuraColor {
  const n = parseInt(hex.slice(1), 16);
  const ch = (shift: number) => Math.round(255 - (255 - ((n >> shift) & 255)) * t);
  return `#${[16, 8, 0].map((s) => ch(s).toString(16).padStart(2, "0")).join("")}` as AuraColor;
}

/** Fans on the five rows of the three stands. `seat` is the court's seat-plank colour (one fan in five wears a hint of it). */
export function crowdLayout(seat: string, seed: number): CrowdLayout {
  const rnd = lcg(seed);
  const live = new Set(LIVE_FAN_SLOTS.map((l) => l.stand * BLEACHER_ROWS * CROWD_SLOTS_PER_ROW + l.slot));
  const empty = new Set<number>();
  while (empty.size < EMPTY_SLOTS) empty.add(Math.floor(rnd() * BLEACHER_STANDS.length * BLEACHER_ROWS * CROWD_SLOTS_PER_ROW));
  const accent = softTint(seat, 0.86);
  const streetWardrobe: AuraColor[] = [
    "#e85d1a",
    "#1f7ab8",
    "#eab308",
    "#d63649",
    "#1f9d6b",
    "#6d4aff",
    "#f97316",
    "#2a6f97"
  ];
  const fanB: FanTransform[] = [], fanC: FanTransform[] = [], colorsB: AuraColor[] = [], colorsC: AuraColor[] = [];
  let slot = 0;
  for (const [x, z, yaw] of BLEACHER_STANDS) {
    const bx = -Math.sin(yaw), bz = -Math.cos(yaw); // the stand's back, away from the court
    const lx = Math.cos(yaw), lz = -Math.sin(yaw); // along the riser
    for (let r = 0; r < BLEACHER_ROWS; r++) {
      const depth = 0.8 * r + 0.12; // the seat plank of row r
      const top = 0.45 * (r + 1) + 0.08;
      for (let i = 0; i < CROWD_SLOTS_PER_ROW; i++, slot++) {
        // every random draw is taken for every slot, so removing one slot never shifts the others
        const jx = (rnd() - 0.5) * 0.2, jy = (rnd() - 0.5) * 0.5, pickC = rnd() < 0.5, scale = 0.94 + rnd() * 0.12, tint = rnd(), wardrobeIdx = Math.floor(rnd() * streetWardrobe.length);
        if (empty.has(slot) || live.has(slot)) continue;
        const along = (i - (CROWD_SLOTS_PER_ROW - 1) / 2) * SLOT_PITCH + jx;
        const t: FanTransform = {
          position: [x + bx * depth + lx * along, top, z + bz * depth + lz * along],
          // face the court, a little turned toward the middle of the action
          rotation: [0, yaw + jy, 0],
          scale
        };
        const color = tint < 0.22 ? accent : streetWardrobe[wardrobeIdx]!;
        (pickC ? fanC : fanB).push(t);
        (pickC ? colorsC : colorsB).push(color);
      }
    }
  }
  return { fanB, fanC, colorsB, colorsC };
}

export interface CrowdAssets {
  /** Optional legacy parameter retained for API compatibility; live fans are procedural articulated nodes. */
  readonly live?: readonly AuraAssetRef<"model">[];
}

/** World transforms of the seated live fans (pure; the model origin is between the feet, facing +z before yaw). */
export function liveFanTransforms(): FanTransform[] {
  return LIVE_FAN_SLOTS.map(({ stand, slot, model: m }) => {
    const [x, z, yaw] = BLEACHER_STANDS[stand]!;
    const bx = -Math.sin(yaw), bz = -Math.cos(yaw);
    const lx = Math.cos(yaw), lz = -Math.sin(yaw);
    const along = (slot - (CROWD_SLOTS_PER_ROW - 1) / 2) * SLOT_PITCH;
    return {
      position: [x + bx * LIVE_FAN_DEPTH + lx * along, Math.max(0, RISER_TOP - LIVE_FAN_SEAT[m]! * LIVE_FAN_SCALE), z + bz * LIVE_FAN_DEPTH + lz * along],
      rotation: [0, yaw, 0],
      scale: LIVE_FAN_SCALE
    };
  });
}

const SKIN_TONES: readonly AuraColor[] = ["#ecc09c", "#d89c70", "#b6774d", "#8d5534", "#6b3d24"];
const TRIM_TONES: readonly AuraColor[] = ["#fbbf24", "#38bdf8", "#fb7185", "#34d399", "#f59e0b", "#a78bfa"];
const HEADWEAR_TONES: readonly AuraColor[] = ["#1d4ed8", "#b91c1c", "#d97706", "#0f766e", "#292524", "#4338ca", "#4d3124", "#18181b"];
const BOTTOM_TONES: readonly AuraColor[] = ["#1e293b", "#27272a", "#334155", "#1f2937", "#3b302a", "#1e3a5f"];

function pickPaletteColors(count: number, palette: readonly AuraColor[], salt: number): AuraColor[] {
  const out: AuraColor[] = [];
  for (let i = 0; i < count; i++) {
    const h = Math.imul((i + 1) ^ salt, 2654435761) >>> 0;
    out.push(palette[h % palette.length]!);
  }
  return out;
}

/** The crowd of one court: 5 `articulatedFolkSlots` hardware-instanced `instances.custom` batches (`material.pbr`, `clearcoat: 0`) plus the six procedural articulated seated live fans. */
export function courtCrowdNodes(
  courtId: string,
  seat: string,
  _refs?: CrowdAssets,
  runtimeFactory?: (nodeId: string) => unknown
): AuraNodeBuilder<AuraSceneNode>[] {
  const seed = 0x6f4a ^ [...courtId].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const layout = crowdLayout(seat, seed);
  const light = courtId === "rucker" ? NIGHT_CROWD_LIGHT : 1;
  const folk = getArticulatedSpectatorSlots();
  const trsB = layout.fanB.map((t) => ({ position: t.position, rotation: t.rotation, scale: t.scale }));
  const trsC = layout.fanC.map((t) => ({ position: t.position, rotation: t.rotation, scale: t.scale }));
  const trsAll = [...trsB, ...trsC];
  const coatColorsAll: readonly AuraColor[] = [...layout.colorsB, ...layout.colorsC];

  const batch = (
    spec: AuraCustomGeometrySpec,
    name: string,
    transforms: typeof trsAll,
    colors: readonly AuraColor[],
    mat: AuraMaterialSpec
  ) => {
    const node = instances.custom(spec, {
      name,
      castShadow: false,
      receiveShadow: true,
      material: mat,
      transforms,
      colors
    });
    return (runtimeFactory ? (node as any).runtime(runtimeFactory(name)) : node) as unknown as AuraNodeBuilder<AuraSceneNode>;
  };

  // Seated live fans: static lower bodies batched into 1 draw + 6 articulated cheering upper bodies.
  const liveTrs = liveFanTransforms();
  const liveLower = buildBatchedSeatedFanLowerNode(liveTrs);
  const live = liveTrs.map((t, i) =>
    buildArticulatedSeatedFanNode({
      id: LIVE_FAN_IDS[i]!,
      index: i,
      variant: LIVE_FAN_SLOTS[i]!.model,
      position: t.position,
      rotation: t.rotation,
      scale: t.scale,
      omitLowerBody: true,
      runtimeFactory
    })
  );

  return [
    batch(folk.coat, "crowd-folk-coat", trsAll, coatColorsAll, standingCrowdPbrMaterial(light)),
    batch(folk.trim, "crowd-folk-trim", trsAll, pickPaletteColors(trsAll.length, TRIM_TONES, seed ^ 0x41c3), standingCrowdTrimMaterial(light)),
    batch(folk.skin, "crowd-folk-skin", trsAll, pickPaletteColors(trsAll.length, SKIN_TONES, seed ^ 0x1357), standingCrowdSkinMaterial(light)),
    batch(folk.headwear, "crowd-folk-headwear", trsAll, pickPaletteColors(trsAll.length, HEADWEAR_TONES, seed ^ 0x7b2d), standingCrowdHeadwearMaterial(light)),
    batch(folk.trousers, "crowd-folk-trousers", trsAll, pickPaletteColors(trsAll.length, BOTTOM_TONES, seed ^ 0x9abc), standingCrowdBottomsMaterial(light)),
    liveLower,
    ...live
  ];
}
