// Vault Breakers — fresh single-path scene builder (B4 port).
//
// One pure builder, shared headless and in the browser: it renders only the
// salvaged sim state (`sim.visuals` registrations + `kinematics()` /
// `poses()`), so the unit tests can construct the exact scene the browser
// mounts without a DOM. Geometry the sim does not register a visual for
// (felt, cabinet shell, bank lamps) is sized from the physics box the
// salvaged table builds: felt 5.7 x 8.3 m with its top at sim y=0, walls at
// x=±2.7 and z=±4.0, drain gap x in [-0.7, 0.7].
import {
  camera,
  effects,
  game,
  group,
  lights,
  looks,
  material,
  model,
  primitives,
  scene,
  type AuraMaterialSpec,
  type AuraNodeInput
} from "@aura3d/engine";
import { assets } from "./aura-assets.route";
import { BALL_RADIUS, quatToEuler, type Euler, type PropVisual, type TableSimulation } from "./gameplay/table";
import { blendBallPosition, type VaultFrameClock } from "./gameplay/frame-clock";

// §6.1: interior-warm (black lacquer, brushed brass, burgundy lanes, green bank lights).
export const LOOK_ID = "interior-warm" as const;

/**
 * Premium cabinet fit, measured from assets/idol/vaultPremiumTable.glb (raw
 * 1.49 x 3.08 x 2.80 m): the sunken bed is the plane y = 1.543 - 0.0525 z, the
 * inner rails sit at x = +-0.53 and the bed runs z = -0.75..1.05 (front, coin
 * door at +Z). Uniform scale 5.0 makes that interior +-2.65 x 9.0 m around the
 * sim's +-2.7 x 8 m box; a -3 degree pitch levels the bed under the flat felt.
 */
export const PREMIUM_TABLE_SCALE = 5.0;
export const PREMIUM_TABLE_PITCH = -Math.atan(0.0525);
/**
 * The cabinet's generated side walls and backbox carry 512 px textures that block up under the high-angle
 * table camera. The cabinet sinks this far below the felt so its walls end ~0.3 m above the playfield, where
 * the procedural lacquer-and-gold walls (cabinetWallNodes) cover them; the legs and body still ground the table.
 */
export const PREMIUM_TABLE_SINK = 1.25;
const PREMIUM_RAW_MAX_DIMENSION = 3.084;
const PREMIUM_BED_LOCAL: readonly [number, number] = [1.535 * PREMIUM_TABLE_SCALE, 0.15 * PREMIUM_TABLE_SCALE];
/** Where the premium cabinet's bed centre lands after the pitch (local y, z). */
export function premiumTablePlacement(): { readonly position: readonly [number, number, number]; readonly pitch: number } {
  const [y, z] = PREMIUM_BED_LOCAL;
  const c = Math.cos(PREMIUM_TABLE_PITCH);
  const sn = Math.sin(PREMIUM_TABLE_PITCH);
  const bedY = y * c - z * sn;
  const bedZ = y * sn + z * c;
  // Bed 2 cm under the felt top so the authored lacquer bed always wins.
  return { position: [0, VISUAL_Y_OFFSET - 0.02 - bedY - PREMIUM_TABLE_SINK, -bedZ], pitch: PREMIUM_TABLE_PITCH };
}

/** Vault door hinge (+X jamb) and swing: the 0.70 m wide door turns out toward the player. */
export const VAULT_DOOR_HEIGHT = 0.72;
export const VAULT_DOOR_HALF_WIDTH = 0.348;
export const VAULT_DOOR_HINGE: readonly [number, number] = [VAULT_DOOR_HALF_WIDTH, -3.3];
export const VAULT_DOOR_OPEN_YAW = 1.75;
export const VAULT_DOOR_SWING_SECONDS = 0.9;

/** Door swing progress after `dt` seconds of real time: 0 = shut, 1 = fully open; only advances once the vault has opened. */
export function advanceVaultDoor(open: number, opening: boolean, dt: number): number {
  return opening ? Math.min(1, open + Math.max(0, dt) / VAULT_DOOR_SWING_SECONDS) : open;
}

/** Flipper trim: raw plate 13.67 x 6.39 x 0.80 in XY, wide (pivot) end at -X like the bat. */
const FLIPPER_TRIM_LENGTH = 0.95;
const FLIPPER_TRIM_HALF_WIDTH = (6.391 / 13.667) * FLIPPER_TRIM_LENGTH * 0.5;

/** Visual plane offset: sim felt top is y=0; the rendered felt top sits at
 *  this height so the mechanisms assembly (centred at 0.34) rides on it. */
export const VISUAL_Y_OFFSET = 0.28;

/** Runtime ids of the two playfield practicals tableLamps() breathes. */
export const VAULT_PRACTICAL_ID = "vault chamber practical";
export const DECK_PRACTICAL_ID = "flipper deck practical";

/** Ball dressing heights above the felt top, and the halo torus scale (unit torus major radius 0.43 -> ~1.4 ball radii). */
const BALL_SHADOW_LIFT = 0.004;
const BALL_HALO_LIFT = 0.014;
const BALL_HALO_SCALE = 0.46;

/**
 * Vault arch crown bar and portal neon trim (centre, full size). Multiball releases its balls inside the mouth
 * at z = -3.5. With the old arch over the mouth (crown z -3.32, trim z -3.28), the new high-angle cameras look
 * straight through the bar at those balls, so both sit behind the release point (back edge of a released ball
 * -3.64), and the sight line stays clear from both table cameras (asserted in tests/unit/ball-readability.test.ts).
 */
export const VAULT_ARCH_CROWN = { at: [0, VISUAL_Y_OFFSET + 0.58, -3.76], size: [1.86, 0.16, 0.24] } as const;
export const VAULT_PORTAL_TRIM = { at: [0, VISUAL_Y_OFFSET + 0.48, -3.7], size: [1.45, 0.08, 0.1] } as const;

/**
 * §6.1 camera: classic pinball high angle from above the flipper end looking up the playfield to the vault.
 * Landscape (62° pitch, fov 42) puts the vault mouth at ~12% and the flippers at ~85% of the frame height with
 * the felt spanning ~0.3..0.7 of the width; the cabinet backbox sits above the top edge. Portrait (390x844)
 * looks almost straight down (83°, fov 48) so the 5.4 m wide felt fits the narrow width.
 */
export const CAMERA_POSITION: readonly [number, number, number] = [0, 9.3, 5.3];
export const CAMERA_TARGET: readonly [number, number, number] = [0, VISUAL_Y_OFFSET, 0.5];
export const CAMERA_FOV = 42;
export const PORTRAIT_CAMERA_POSITION: readonly [number, number, number] = [0, 13.8, 2.0];
export const PORTRAIT_CAMERA_TARGET: readonly [number, number, number] = [0, VISUAL_Y_OFFSET, 0.3];
export const PORTRAIT_CAMERA_FOV = 48;
/** Small vertical follow: camera and target slide along the table by this fraction of the followed ball's z, clamped. */
export const CAMERA_FOLLOW_GAIN = 0.1;
export const CAMERA_FOLLOW_LIMIT = 0.35;

export interface TableCameraPose {
  readonly position: readonly [number, number, number];
  readonly target: readonly [number, number, number];
  readonly fov: number;
}

/** Table camera for a viewport aspect (width / height) and a followed table z (0 = centred, no follow). */
export function tableCameraPose(aspect: number, followZ = 0): TableCameraPose {
  const portrait = aspect < 1;
  const position = portrait ? PORTRAIT_CAMERA_POSITION : CAMERA_POSITION;
  const target = portrait ? PORTRAIT_CAMERA_TARGET : CAMERA_TARGET;
  const shift = Math.max(-CAMERA_FOLLOW_LIMIT, Math.min(CAMERA_FOLLOW_LIMIT, followZ * CAMERA_FOLLOW_GAIN));
  return {
    position: [position[0], position[1], position[2] + shift],
    target: [target[0], target[1], target[2] + shift],
    fov: portrait ? PORTRAIT_CAMERA_FOV : CAMERA_FOV
  };
}

/** Drawn z of the lowest active ball (closest to the flippers, largest z), or undefined with no ball on the table. */
export function lowestBallZ(transforms: readonly VaultPoseTransform[]): number | undefined {
  let best: number | undefined;
  for (const pose of transforms) {
    if (!pose.visible || !/^ball-\d+$/.test(pose.name)) continue;
    if (best === undefined || pose.position[2] > best) best = pose.position[2];
  }
  return best;
}

export const PLAYFIELD_BED = material.reflectiveFloor({
  name: "playfield lacquered bed",
  color: "#0b1120",
  roughness: 0.1,
  metallic: 0.42,
  clearcoat: 0.9,
  clearcoatRoughness: 0.04
});
export const CABINET_LACQUER = material.lacquer({
  name: "cabinet lacquer",
  color: "#1e1b4b",
  roughness: 0.22,
  clearcoat: 1
});
export const VAULT_BRASS_RAIL = material.brushedMetal({
  name: "vault brass rail",
  color: "#eab308",
  roughness: 0.22,
  anisotropy: 0.85
});
export const PINBALL_CHROME = material.chrome({
  name: "pinball mirror steel",
  color: "#f8fafc",
  roughness: 0.02
});
/**
 * §4.2.8 readability: the in-play ball is bright chrome with a cyan fresnel rim, so it reads against the dark
 * lacquer bed and the gold trim at catalog-card size. Drawn at the physics radius (BALL_RADIUS) unchanged.
 */
export const PINBALL_HERO_CHROME = material.chrome({
  name: "pinball hero chrome",
  color: "#ffffff",
  roughness: 0.06,
  envMapIntensity: 2.6,
  rim: { color: "#7df9ff", power: 1.8, intensity: 2.6 }
});
/** Magenta under-glow halo riding the felt under each ball (lamp-lit insert ring, practical). */
const BALL_HALO_NEON = material.neon({
  name: "ball halo magenta neon",
  color: "#2a0a2e",
  emissive: "#ff3df0",
  emissiveIntensity: 2.2
});
/** Contact shadow disc pinned under each ball on the felt. */
const BALL_CONTACT_SHADOW = material.pbr({
  name: "ball contact shadow",
  color: "#000000",
  roughness: 1,
  alphaMode: "blend",
  opacity: 0.62,
  depthWrite: false
});
/** Procedural cabinet side walls (§7.8 multi-part, multi-material): black lacquer body, gold cap, bank-green inlay. */
const WALL_LACQUER = material.lacquer({
  name: "cabinet wall black lacquer",
  color: "#07060a",
  roughness: 0.16,
  clearcoat: 1
});
/** Polished gold (no procedural brushed maps: stretched along a 9 m wall they read as blotchy texels). */
const WALL_GOLD_CAP = material.metal({
  name: "cabinet wall gold trim",
  color: "#d4a017",
  roughness: 0.22
});
const WALL_GREEN_INLAY = material.neon({
  name: "cabinet wall bank-green inlay",
  color: "#06281a",
  emissive: "#1fd17a",
  emissiveIntensity: 0.9
});
export const FLIPPER_CAR_PAINT = material.carPaint({
  name: "flipper burgundy lacquer",
  color: "#8a1a32",
  clearcoat: 1
});
export const FLIPPER_TIP_RUBBER = material.blackRubber({
  name: "flipper tip rubber",
  color: "#111827",
  roughness: 0.92
});
export const GUIDE_RAMP_GLASS = material.frostedGlass({
  name: "guide ramp frosted glass",
  color: "#38bdf8",
  opacity: 0.42
});
const FELT = PLAYFIELD_BED;
const SHELL = CABINET_LACQUER;
const RAIL = VAULT_BRASS_RAIL;
const FLOOR = material.reflectiveFloor({
  name: "arcade floor",
  color: "#060913",
  roughness: 0.18,
  metallic: 0.3,
  clearcoat: 0.72,
  clearcoatRoughness: 0.06
});
const BUMPER_NEON_RING = material.neon({
  name: "bumper neon ring",
  color: "#1e1b4b",
  emissive: "#ffd24d",
  emissiveIntensity: 2.4
});
const SLING_NEON_ACCENT = material.neon({
  name: "slingshot neon accent",
  color: "#1e1b4b",
  emissive: "#ff6a00",
  emissiveIntensity: 2.1
});
const VAULT_PORTAL_NEON = material.neon({
  name: "vault portal neon",
  color: "#0b1120",
  emissive: "#38bdf8",
  emissiveIntensity: 2.3
});
export const TARGET_ON = material.emissive({ name: "target insert lit", color: "#ffb830", emissive: "#ff6a00", emissiveIntensity: 1.8 });
export const TARGET_DOWN = material.emissive({ name: "target insert down", color: "#1e1824", emissive: "#28f5cc", emissiveIntensity: 0.45 });
export const BANK_LAMP_ON = material.emissive({ name: "bank lamp on", color: "#0f5a2c", emissive: "#3ddc84", emissiveIntensity: 2.5 });
export const BANK_LAMP_OFF = material.emissive({ name: "bank lamp off", color: "#1e1824", emissive: "#805030", emissiveIntensity: 0.28 });

function box(
  name: string,
  mat: AuraMaterialSpec,
  at: readonly [number, number, number],
  size: readonly [number, number, number],
  rotY = 0
): AuraNodeInput {
  return primitives.box({ name, material: mat, castShadow: true, receiveShadow: true })
    .position(at[0], at[1], at[2])
    .rotate(0, rotY, 0)
    .scale([size[0], size[1], size[2]]);
}

function cylinder(
  name: string,
  mat: AuraMaterialSpec,
  at: readonly [number, number, number],
  size: readonly [number, number, number]
): AuraNodeInput {
  return primitives.cylinder({ name, material: mat, castShadow: true, receiveShadow: true })
    .position(at[0], at[1], at[2])
    .scale([size[0], size[1], size[2]]);
}

/** Tag a neon accent as a runtime lamp so main.ts can drive it from tableLamps(). */
function lamp(
  shape: "box" | "cylinder",
  name: string,
  mat: AuraMaterialSpec,
  at: readonly [number, number, number],
  size: readonly [number, number, number],
  rotY = 0
): AuraNodeInput {
  return primitives[shape]({ name, material: mat, castShadow: true, receiveShadow: true })
    .position(at[0], at[1], at[2])
    .rotate(0, rotY, 0)
    .scale([size[0], size[1], size[2]])
    .runtime(game.runtimeNode(name, { tags: ["table-lamp"] }))
    .toJSON();
}

/**
 * Procedural cabinet walls that replace the sunk generated walls in frame: per side a wide black-lacquer body
 * outside the brass rail (wide enough to fill the frame edge, so the sunk cabinet's 512 px walls never show),
 * two polished-gold trim lines and a bank-green inlay along its inner face; plus lacquer back and front walls
 * with a gold trim line. The felt spans |x| <= 2.85, z in [-4.15, 4.15].
 */
function cabinetWallNodes(): AuraNodeInput[] {
  const y = VISUAL_Y_OFFSET;
  const out: AuraNodeInput[] = [];
  for (const side of [-1, 1] as const) {
    const tag = side < 0 ? "left" : "right";
    out.push(
      box(`cabinet-wall-${tag}-body`, WALL_LACQUER, [side * 5.2, y + 0.12, -0.1], [4.5, 0.84, 11.4]),
      box(`cabinet-wall-${tag}-trim-inner`, WALL_GOLD_CAP, [side * 3.0, y + 0.56, -0.1], [0.12, 0.05, 9.42]),
      box(`cabinet-wall-${tag}-trim-outer`, WALL_GOLD_CAP, [side * 3.45, y + 0.56, -0.1], [0.1, 0.05, 9.42]),
      primitives.box({ name: `cabinet-wall-${tag}-inlay`, material: WALL_GREEN_INLAY, castShadow: false, receiveShadow: false })
        .position(side * 2.94, y + 0.47, -0.1)
        .scale([0.03, 0.05, 9.2])
    );
  }
  out.push(
    box("cabinet-wall-back-body", WALL_LACQUER, [0, y + 0.2, -5.4], [15, 1.0, 2.2]),
    box("cabinet-wall-back-trim", WALL_GOLD_CAP, [0, y + 0.72, -4.36], [6.1, 0.05, 0.12]),
    box("cabinet-wall-front-body", WALL_LACQUER, [0, y + 0.02, 5.4], [15, 0.5, 2.2]),
    box("cabinet-wall-front-trim", WALL_GOLD_CAP, [0, y + 0.29, 4.36], [6.1, 0.05, 0.1])
  );
  return out;
}

/** Contact shadow + magenta halo per pre-registered ball slot, posed under the ball by vaultPoseTransforms. */
function ballDressingNodes(sim: TableSimulation): AuraNodeInput[] {
  const out: AuraNodeInput[] = [];
  for (const visual of sim.visuals) {
    if (!/^ball-\d+$/.test(visual.name)) continue;
    out.push(
      primitives.cylinder({ name: `${visual.name}-shadow`, material: BALL_CONTACT_SHADOW, castShadow: false, receiveShadow: false })
        .position(visual.position[0], VISUAL_Y_OFFSET + BALL_SHADOW_LIFT, visual.position[2])
        .scale([BALL_RADIUS * 2.5, 0.004, BALL_RADIUS * 2.5])
        .runtime(game.runtimeNode(`${visual.name}-shadow`, { tags: ["ball-dressing"] }))
        .toJSON(),
      primitives.torus({ name: `${visual.name}-halo`, material: BALL_HALO_NEON, castShadow: false, receiveShadow: false })
        .position(visual.position[0], VISUAL_Y_OFFSET + BALL_HALO_LIFT, visual.position[2])
        .rotate(Math.PI / 2, 0, 0)
        .scale([BALL_HALO_SCALE, BALL_HALO_SCALE, BALL_HALO_SCALE])
        .runtime(game.runtimeNode(`${visual.name}-halo`, { tags: ["ball-dressing"] }))
        .toJSON()
    );
  }
  return out;
}

/** Cabinet shell + lacquered reflective playfield bed + brass rails + frosted-glass guide ramps. */
function shellNodes(): AuraNodeInput[] {
  const y = VISUAL_Y_OFFSET;
  return [
    primitives.box({ name: "arcade-floor", material: FLOOR, castShadow: false, receiveShadow: true })
      .position(0, premiumTablePlacement().position[1] - 0.05, 0)
      .scale([30, 0.1, 30]),
    // Playfield bed: lacquered reflective surface under the mechanisms assembly.
    primitives.box({ name: "playfield-felt", material: FELT, castShadow: false, receiveShadow: true })
      .position(0, y - 0.06, 0)
      .scale([5.7, 0.12, 8.3]),
    // Brushed gold/brass cabinet rails & vault trim.
    box("cabinet-left-rail", RAIL, [-2.85, y + 0.22, 0], [0.3, 0.42, 8.6]),
    box("cabinet-right-rail", RAIL, [2.85, y + 0.22, 0], [0.3, 0.42, 8.6]),
    box("cabinet-back-rail", RAIL, [0, y + 0.24, -4.15], [6.0, 0.45, 0.32]),
    box("shooter-lane-rail", RAIL, [2.2, y + 0.16, 0.7], [0.14, 0.28, 6.5]),
    box("vault-arch-left", RAIL, [-0.85, y + 0.28, -3.55], [0.16, 0.52, 0.68]),
    box("vault-arch-right", RAIL, [0.85, y + 0.28, -3.55], [0.16, 0.52, 0.68]),
    box("vault-arch-crown", RAIL, VAULT_ARCH_CROWN.at, VAULT_ARCH_CROWN.size),
    lamp("box", "vault-portal-trim", VAULT_PORTAL_NEON, VAULT_PORTAL_TRIM.at, VAULT_PORTAL_TRIM.size),
    // Lacquered apron strip between the flipper deck and the cabinet front rail.
    box("cabinet-apron-left", SHELL, [-1.8, y + 0.12, 4.15], [2.2, 0.24, 0.34]),
    box("cabinet-apron-right", SHELL, [1.8, y + 0.12, 4.15], [2.2, 0.24, 0.34]),
    // Translucent frosted-glass habitrail & orbit/inlane guide ramps.
    box("guide-ramp-habitrail", GUIDE_RAMP_GLASS, [2.35, y + 0.22, -3.15], [1.5, 0.34, 0.18], -0.785),
    box("guide-ramp-orbit-left", GUIDE_RAMP_GLASS, [-1.85, y + 0.22, -2.8], [1.78, 0.34, 0.16], -2.03),
    box("guide-ramp-inlane-left", GUIDE_RAMP_GLASS, [-1.65, y + 0.2, 3.72], [1.62, 0.3, 0.14], -0.245),
    box("guide-ramp-inlane-right", GUIDE_RAMP_GLASS, [1.65, y + 0.2, 3.72], [1.62, 0.3, 0.14], 0.245),
    // Pop-bumper chrome crowns + neon bumper rings.
    cylinder("bumper-crown-left", PINBALL_CHROME, [-0.9, y + 0.18, -1.7], [0.52, 0.24, 0.52]),
    lamp("cylinder", "bumper-ring-left", BUMPER_NEON_RING, [-0.9, y + 0.31, -1.7], [0.58, 0.06, 0.58]),
    cylinder("bumper-crown-right", PINBALL_CHROME, [0.9, y + 0.18, -1.7], [0.52, 0.24, 0.52]),
    lamp("cylinder", "bumper-ring-right", BUMPER_NEON_RING, [0.9, y + 0.31, -1.7], [0.58, 0.06, 0.58]),
    cylinder("bumper-crown-center", PINBALL_CHROME, [0, y + 0.18, -0.7], [0.52, 0.24, 0.52]),
    lamp("cylinder", "bumper-ring-center", BUMPER_NEON_RING, [0, y + 0.31, -0.7], [0.58, 0.06, 0.58]),
    // Slingshot black-rubber rebound cushions + neon accent strips.
    box("sling-rubber-left", FLIPPER_TIP_RUBBER, [-1.2, y + 0.14, 2.1], [1.28, 0.22, 0.16], -0.67),
    lamp("box", "sling-neon-left", SLING_NEON_ACCENT, [-1.2, y + 0.27, 2.1], [1.22, 0.06, 0.12], -0.67),
    box("sling-rubber-right", FLIPPER_TIP_RUBBER, [1.2, y + 0.14, 2.1], [1.28, 0.22, 0.16], 0.67),
    lamp("box", "sling-neon-right", SLING_NEON_ACCENT, [1.2, y + 0.27, 2.1], [1.22, 0.06, 0.12], 0.67),
    // Black-rubber flipper tip cushions synced with left/right flipper bats.
    primitives.cylinder({ name: "flipper-left-tip", material: FLIPPER_TIP_RUBBER, castShadow: true, receiveShadow: true })
      .position(-0.2, y + 0.16, 2.68)
      .scale([0.18, 0.2, 0.18])
      .runtime(game.runtimeNode("flipper-left-tip", { tags: ["flipper-tip", "physics-synced"] }))
      .toJSON(),
    primitives.cylinder({ name: "flipper-right-tip", material: FLIPPER_TIP_RUBBER, castShadow: true, receiveShadow: true })
      .position(0.2, y + 0.16, 2.68)
      .scale([0.18, 0.2, 0.18])
      .runtime(game.runtimeNode("flipper-right-tip", { tags: ["flipper-tip", "physics-synced"] }))
      .toJSON()
  ];
}

/** Sim visual registration -> scene node. Model ids map onto the fresh
 *  typed assets; the salvaged flipper id renders the FlipperReal GLB (the
 *  tuned bat the table's 0.95 m target dimension was authored against). */
function flipperTrimNode(side: "left" | "right", v: PropVisual): AuraNodeInput {
  // Group carries the bat pose every frame; the plate lies flat on the bat top.
  return group(`flipper-${side}-trim`, [
    model(assets.vaultFlipperTrim, {
      name: `flipper-${side}-trim-plate`,
      role: "setDressing",
      scaleMode: "fit",
      targetMaxDimension: FLIPPER_TRIM_LENGTH,
      castShadow: true,
      receiveShadow: true
    })
      .position(0, 0.11, FLIPPER_TRIM_HALF_WIDTH)
      .rotate(-Math.PI / 2, 0, 0)
  ], { position: [v.position[0], v.position[1] + VISUAL_Y_OFFSET, v.position[2]], rotation: [v.rotation.x, v.rotation.y, v.rotation.z] })
    .runtime(game.runtimeNode(`flipper-${side}-trim`, { tags: ["flipper-trim", "physics-synced"] }))
    .toJSON();
}

function visualNode(v: PropVisual): AuraNodeInput {
  const y = v.position[1] + VISUAL_Y_OFFSET;
  if (v.source === "model" && v.typedAsset === "vaultBreakersVaultDoor") {
    // The massive vault door stands on the felt at the chamber mouth, closed.
    return model(assets.vaultDoorMassive, {
      name: v.name,
      role: "setDressing",
      scaleMode: "fit",
      targetMaxDimension: VAULT_DOOR_HEIGHT,
      castShadow: true,
      receiveShadow: true
    })
      .position(0, VISUAL_Y_OFFSET, VAULT_DOOR_HINGE[1])
      .runtime(game.runtimeNode(v.name, { tags: ["typed-asset", "vault-door"] })).toJSON();
  }
  if (v.source === "model") {
    const isFlipper = v.typedAsset === "vaultBreakersFlipper";
    const asset = isFlipper ? assets.vaultBreakersFlipperReal : assets.vaultBreakersBall;
    const mat = isFlipper ? FLIPPER_CAR_PAINT : PINBALL_HERO_CHROME;
    return model(asset, {
      name: v.name,
      role: v.typedAsset === "vaultBreakersBall" ? "primaryCharacter" : "setDressing",
      scaleMode: "fit",
      targetMaxDimension: v.targetMaxDimension ?? 1,
      material: mat,
      castShadow: true,
      receiveShadow: true
    })
      .position(v.position[0], y, v.position[2])
      .rotate(v.rotation.x, v.rotation.y, v.rotation.z)
      .runtime(game.runtimeNode(v.name, { tags: ["typed-asset", "physics-synced"] })).toJSON();
  }
  // The sim registers target inserts as 0.01 m handle placeholders (the
  // mechanisms GLB carries their faces); the fresh scene authors a visible
  // insert at the same sim position so target-down state reads in-world.
  return primitives.box({ name: v.name, material: TARGET_ON, castShadow: true, receiveShadow: true })
    .position(v.position[0], y, v.position[2])
    .rotate(v.rotation.x, v.rotation.y, v.rotation.z)
    .scale([0.26, 0.34, 0.07])
    .runtime(game.runtimeNode(v.name, { tags: ["target-insert"] })).toJSON();
}

export function buildVaultScene(sim: TableSimulation) {
  const table = premiumTablePlacement();
  const flipperVisuals = sim.visuals.filter((v) => v.name === "flipper-left" || v.name === "flipper-right");
  const nodes: AuraNodeInput[] = [
    ...shellNodes(),
    ...cabinetWallNodes(),
    // Premium generated cabinet (legs, brass trim, backbox) wraps the physics box.
    model(assets.vaultPremiumTable, {
      name: "vault-premium-cabinet",
      role: "primaryWorld",
      scaleMode: "fit",
      targetMaxDimension: PREMIUM_RAW_MAX_DIMENSION * PREMIUM_TABLE_SCALE,
      castShadow: true,
      receiveShadow: true
    }).position(table.position[0], table.position[1], table.position[2]).rotate(table.pitch, 0, 0),
    ...flipperVisuals.map((v) => flipperTrimNode(v.name === "flipper-left" ? "left" : "right", v)),
    model(assets.vaultTargetBank, {
      name: "generated-vault-target-bank",
      role: "setDressing",
      scaleMode: "fit",
      targetMaxDimension: 1.5,
      castShadow: true,
      receiveShadow: true
    }).position(0, 1.12, -4.02),
    model(assets.vaultMechanism, {
      name: "generated-vault-lock-mechanism",
      role: "setDressing",
      scaleMode: "fit",
      targetMaxDimension: 0.78,
      castShadow: true,
      receiveShadow: true
    }).position(-1.55, 0.78, -2.9).rotate(0, 0.45, 0),
    model(assets.vaultGoldBars, {
      name: "generated-vault-gold-bars",
      role: "setDressing",
      scaleMode: "fit",
      targetMaxDimension: 0.48,
      castShadow: true,
      receiveShadow: true
    }).position(0.2, VISUAL_Y_OFFSET, -3.72),
    // Typed mechanism assembly (bumpers, slings, lane guides, target faces)
    // at the placement tuned against this physics box.
    model(assets.vaultBreakersMechanisms, {
      name: "vault-mechanisms",
      role: "primaryWorld",
      scaleMode: "fit",
      targetMaxDimension: 5.05,
      castShadow: true,
      receiveShadow: true
    }).position(0, 0.34, 0),
    // The next ball waiting in the shooter lane: shown only while a serve is
    // awaited (captiveBallVisible), so it never sits frozen beside a live ball.
    model(assets.vaultBreakersBall, {
      name: "plunger-captive-ball",
      role: "setDressing",
      scaleMode: "fit",
      targetMaxDimension: 0.3,
      material: PINBALL_CHROME,
      castShadow: true,
      receiveShadow: true
    }).position(2.44, VISUAL_Y_OFFSET + 0.15, 3.25)
      .runtime(game.runtimeNode("plunger-captive-ball", { tags: ["waiting-ball"] })),
    ...sim.visuals.map(visualNode),
    ...ballDressingNodes(sim),
    // Five bank lamps over the backbox rail (runtime: banksDown swaps them).
    ...Array.from({ length: 5 }, (_, index) =>
      primitives.box({ name: `bank-status-${index}`, material: BANK_LAMP_OFF })
        .position(-1.4 + index * 0.7, 1.5, -4.2)
        .scale([0.3, 0.18, 0.14])
        .runtime(game.runtimeNode(`bank-status-${index}`, { tags: ["mission-progress", "bank-lamp"] })).toJSON()
    ),
    // Playfield practical lights (looks.preset(LOOK_ID) provides the 1 shadowed key;
    // these 3 unshadowed practicals stay within art/direction.ts practicals: 4).
    lights.spot({
      name: "playfield key spot",
      color: "#ffe2b8",
      intensity: 520,
      position: [0, 6.2, 0.6],
      target: [0, 0, -0.4],
      angle: 0.82,
      penumbra: 0.55,
      decay: 1.7,
      shadow: false
    }).toJSON(),
    lights.point({
      name: VAULT_PRACTICAL_ID,
      color: "#38bdf8",
      intensity: 26,
      position: [0, 1.4, -2.9],
      distance: 5.5,
      decay: 1.6,
      shadow: false
    }).runtime({ id: VAULT_PRACTICAL_ID }).toJSON(),
    lights.point({
      name: DECK_PRACTICAL_ID,
      color: "#ffd24d",
      intensity: 22,
      position: [0, 1.3, 2.75],
      distance: 5.0,
      decay: 1.6,
      shadow: false
    }).runtime({ id: DECK_PRACTICAL_ID }).toJSON()
  ];
  return scene()
    .background("#0b0806")
    .add(looks.preset(LOOK_ID, {
      // Key shadow pinned to the cabinet (playfield +-2.9 x +-4.6 m plus backbox).
      key: { shadow: { softness: 2, filter: "pcf", fit: { center: [0, VISUAL_Y_OFFSET, -0.6], extent: [4.2, 6.2], depth: 24 } } },
      post: { bloom: { intensity: 0.32, threshold: 0.88 } }
    }))
    .add(effects.bloom({ intensity: 0.28, threshold: 0.9, radius: 0.32 }))
    .addMany(nodes)
    .camera(camera.perspective({ position: CAMERA_POSITION, target: CAMERA_TARGET, fov: CAMERA_FOV }));
}

export interface VaultPoseTransform {
  readonly name: string;
  readonly position: readonly [number, number, number];
  readonly rotation: Euler;
  readonly visible: boolean;
}

/**
 * Per-frame render transforms from sim state. Balls pose from
 * `kinematics()` — the solver's real quaternion — because `poses()`
 * reports identity rotation for balls and a chrome ball posed from it
 * would never visibly roll. Flippers and the vault door pose from their
 * solver bodies. Pure: the same transforms are asserted headless.
 */
export function vaultPoseTransforms(sim: TableSimulation, doorOpen = 0, clock?: VaultFrameClock): VaultPoseTransform[] {
  const out: VaultPoseTransform[] = [];
  for (const pose of sim.poses()) {
    if (pose.name.startsWith("ball-")) continue; // balls come from kinematics below
    const euler = quatToEuler(pose.rotation);
    out.push({
      name: pose.name,
      position: [pose.position[0], pose.position[1] + VISUAL_Y_OFFSET, pose.position[2]],
      rotation: euler,
      visible: true
    });
    if (pose.name === "flipper-left" || pose.name === "flipper-right") {
      out.push({
        name: `${pose.name}-trim`,
        position: [pose.position[0], pose.position[1] + VISUAL_Y_OFFSET, pose.position[2]],
        rotation: euler,
        visible: true
      });
      const tipX = pose.position[0] + Math.cos(euler.y) * 0.38;
      const tipZ = pose.position[2] - Math.sin(euler.y) * 0.38;
      out.push({
        name: `${pose.name}-tip`,
        position: [tipX, pose.position[1] + VISUAL_Y_OFFSET, tipZ],
        rotation: euler,
        visible: true
      });
    }
  }
  // All eight pre-registered ball nodes get a transform every frame: solver
  // balls pose from kinematics(), and indices the sim has not created yet
  // (balls are made on serve) are explicitly hidden at their mount pose —
  // otherwise the mount-time nodes would sit visible on the felt.
  const liveBalls = new Map(sim.kinematics().map((ball) => [ball.index, ball]));
  for (const visual of sim.visuals) {
    if (!visual.name.startsWith("ball-")) continue;
    const index = Number(visual.name.slice("ball-".length));
    const ball = liveBalls.get(index);
    if (!ball) {
      out.push({
        name: visual.name,
        position: [visual.position[0], visual.position[1] + VISUAL_Y_OFFSET, visual.position[2]],
        rotation: visual.rotation,
        visible: false
      });
      pushBallDressing(out, visual.name, visual.position, false);
      continue;
    }
    // The salvaged kinematics() implementation returns the solver quaternion
    // (`rotation: readBallRotation(...)`) but its declared type omits the
    // field; read it defensively rather than editing the salvaged surface.
    const rotation = (ball as { readonly rotation?: readonly number[] }).rotation ?? [0, 0, 0, 1];
    // Drawn between the last two table steps when the route passes its frame clock (M1).
    const position = clock ? blendBallPosition(clock.previous.get(index), ball.position, clock.alpha) : ball.position;
    const visible = ball.state !== "drained";
    out.push({
      name: visual.name,
      position: [position[0], position[1] + VISUAL_Y_OFFSET, position[2]],
      rotation: quatToEuler(rotation),
      visible
    });
    pushBallDressing(out, visual.name, position, visible);
  }
  // Vault door swings about its +X jamb hinge (the seal body is parked by the
  // sim on open; the swing is the authored payoff, eased over doorOpen 0..1).
  const t = Math.max(0, Math.min(1, doorOpen));
  const eased = 1 - (1 - t) * (1 - t) * (1 - t);
  const yaw = VAULT_DOOR_OPEN_YAW * eased; // +yaw swings the free edge toward the player (+Z)
  const [hx, hz] = VAULT_DOOR_HINGE;
  out.push({
    name: "vault-door-visual",
    position: [hx - Math.cos(yaw) * VAULT_DOOR_HALF_WIDTH, VISUAL_Y_OFFSET, hz + Math.sin(yaw) * VAULT_DOOR_HALF_WIDTH],
    rotation: { x: 0, y: yaw, z: 0 },
    visible: true
  });
  return out;
}

/** Contact shadow and halo follow the ball across the felt (felt-level y, never the ball's own height). */
function pushBallDressing(out: VaultPoseTransform[], ball: string, at: readonly [number, number, number], visible: boolean): void {
  out.push(
    { name: `${ball}-shadow`, position: [at[0], VISUAL_Y_OFFSET + BALL_SHADOW_LIFT, at[2]], rotation: { x: 0, y: 0, z: 0 }, visible },
    { name: `${ball}-halo`, position: [at[0], VISUAL_Y_OFFSET + BALL_HALO_LIFT, at[2]], rotation: { x: Math.PI / 2, y: 0, z: 0 }, visible }
  );
}

export interface TableLampInput {
  /** Seconds of real time (lamps keep breathing through hit-stop). */
  readonly time: number;
  readonly phase: "attract" | "await-serve" | "play" | "game-over";
  readonly banksDown: number;
  readonly vaultOpen: boolean;
  readonly multiball: boolean;
  /** Seconds since the last bumper hit / sling kick (Infinity when none yet). */
  readonly sinceBumper: number;
  readonly sinceSling: number;
  readonly reducedMotion: boolean;
}

export interface TableLampState {
  /** Emissive intensity per runtime lamp node (bumper rings, sling neon, vault portal). */
  readonly emissive: Readonly<Record<string, number>>;
  /** Bank-status lamp intensities, index 0..4 (lit banks steady; the next bank to clear pulses). */
  readonly banks: readonly number[];
  /** Point-light intensities for the two playfield practicals. */
  readonly practicals: Readonly<Record<string, number>>;
  /** Insert chase for the standing targets of the next bank to clear (index 0..2): the "shoot here" lamps. */
  readonly nextBankInserts: readonly number[];
}

const BUMPER_RINGS = ["bumper-ring-left", "bumper-ring-right", "bumper-ring-center"] as const;

/** Authored material of every runtime lamp node; tableLamps() only changes its emissiveIntensity. */
export const LAMP_MATERIALS: Readonly<Record<string, AuraMaterialSpec>> = {
  "bumper-ring-left": BUMPER_NEON_RING,
  "bumper-ring-right": BUMPER_NEON_RING,
  "bumper-ring-center": BUMPER_NEON_RING,
  "sling-neon-left": SLING_NEON_ACCENT,
  "sling-neon-right": SLING_NEON_ACCENT,
  "vault-portal-trim": VAULT_PORTAL_NEON
};

/**
 * Table lighting from game state (§4.2.7: restrained, no flashing noise).
 * - Bumper rings flash on a real hit and decay over 0.25 s; between hits they
 *   run a slow 3-lamp chase (attract mode) or a gentle breath (play).
 * - Sling neon flashes on a kick.
 * - The next bank to clear pulses; cleared banks hold steady green.
 * - The vault portal pulses once the vault is open, faster in multiball.
 * - The two practicals breathe +-8% so the table reads as lit, not frozen.
 * Reduced motion holds every lamp at its steady level and keeps only the
 * state changes (bank lit, vault open).
 */
export function tableLamps(input: TableLampInput): TableLampState {
  const still = input.reducedMotion;
  const t = input.time;
  const attract = input.phase === "attract" || input.phase === "game-over" || input.phase === "await-serve";
  const hit = (since: number): number => (still || !Number.isFinite(since) ? 0 : Math.max(0, 1 - since / 0.25));
  const bumperHit = hit(input.sinceBumper);
  const emissive: Record<string, number> = {};
  // Lamp chase: one bright crest travels round the three bumper rings (1.6
  // turns/s in attract, 1.1 in play), the way a real table's chase lamps
  // run. Smooth crest, never a whole-table blink.
  const chaseRate = attract ? 1.6 : 1.1;
  BUMPER_RINGS.forEach((name, index) => {
    const phase = t * chaseRate * Math.PI * 2 - (index * 2 * Math.PI) / 3;
    const crest = Math.pow(0.5 + 0.5 * Math.cos(phase), 2);
    emissive[name] = (still ? 2.4 : 0.7 + 4.1 * crest) + 3.2 * bumperHit;
  });
  const slingHit = hit(input.sinceSling);
  emissive["sling-neon-left"] = (still ? 2.1 : 1.3 + 1.6 * (0.5 + 0.5 * Math.sin(t * 5.2))) + 2.6 * slingHit;
  emissive["sling-neon-right"] = (still ? 2.1 : 1.3 + 1.6 * (0.5 + 0.5 * Math.sin(t * 5.2 + Math.PI))) + 2.6 * slingHit;
  const portalRate = input.multiball ? 9 : 4.5;
  emissive["vault-portal-trim"] = input.vaultOpen
    ? (still ? 3.2 : 1.6 + 3 * (0.5 + 0.5 * Math.sin(t * portalRate)))
    : (still ? 2.3 : 1.5 + 1.4 * (0.5 + 0.5 * Math.sin(t * 2.2)));
  const banks = Array.from({ length: 5 }, (_, index) => {
    if (index < input.banksDown) return 2.5;
    if (index === input.banksDown && !still) return 0.28 + 2.2 * Math.pow(0.5 + 0.5 * Math.sin(t * 6.3), 2);
    return 0.28;
  });
  const breath = still ? 1 : 1 + 0.08 * Math.sin(t * 1.3);
  const practicals = {
    [VAULT_PRACTICAL_ID]: 26 * (input.vaultOpen ? 1.25 : 1) * breath,
    [DECK_PRACTICAL_ID]: 22 * (still ? 1 : 1 + 0.08 * Math.sin(t * 1.3 + Math.PI / 2))
  };
  // Real tables chase the inserts of the shot they want next: a crest runs
  // up the bank's three targets (2 passes/s), a travelling wave, not a strobe.
  const nextBankInserts = [0, 1, 2].map((index) =>
    still || input.phase !== "play" ? 1.8 : 0.5 + 3.6 * Math.pow(0.5 + 0.5 * Math.cos(t * 2 * Math.PI * 2 - index * 2.1), 2)
  );
  return { emissive, banks, practicals, nextBankInserts };
}
