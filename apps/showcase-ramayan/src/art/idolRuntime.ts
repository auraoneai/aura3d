/**
 * Ramayan — Idol (speridlabs/idol/max) 3D model registry & HY-Motion (fal-ai/hunyuan-motion)
 * skeletal animation runtime driver on `@aura3d/engine/animation`.
 *
 * Preloads all 4 rigged humanoid skeleton drivers (`rmHeroPrince`, `ebDemonSentry`, `rmDemonFootman`,
 * `ebAshFiendBoss`) before first frame so zero characters ever flash in a bind T-pose; drives every
 * humanoid via `createHumanoidAnimator(MOTION_CLIPS)` with distance-locked locomotion, upper-body
 * aim layering, and live palm-anchored held weapons (Recurve Bow, Demon Spear, Boss War Club).
 * `?idol=off` keeps the procedural fallback available for A/B comparison.
 */
import { model, type AuraAssetRef, type AuraRuntimeNodeHandle } from "@aura3d/engine";
import {
  createHumanoidAnimator,
  eulerZYX,
  humanoidLocomotionTime,
  layerHumanoidPose,
  loadIdolHumanoid,
  type HumanoidAnimator,
  type HumanoidDriver,
  type HumanoidMotionRequest,
  type HumanoidPoseInput,
  type HumanoidRole
} from "@aura3d/engine/animation";
import { assets } from "../aura-assets";
import { MOTION_CLIPS, type MotionClipName } from "./motion.generated";
import type { BossState, EnemyState, PlayerState, WildlifeState } from "../sim";
import { terrainHeight, type ActId } from "../terrain";

export type RamayanHumanoidKey =
  | "rmHeroPrince"
  | "ebDemonSentry"
  | "rmDemonFootman"
  | "ebAshFiendBoss";

export const HUMANOID_TARGET_HEIGHT: Readonly<Record<RamayanHumanoidKey, number>> = {
  rmHeroPrince: 1.78,
  ebDemonSentry: 1.88,
  rmDemonFootman: 2.05,
  ebAshFiendBoss: 3.45
};

const UPPER_BODY_ROLES: readonly HumanoidRole[] = [
  "spine",
  "chest",
  "neck",
  "head",
  "leftShoulder",
  "leftUpperArm",
  "leftLowerArm",
  "leftHand",
  "rightShoulder",
  "rightUpperArm",
  "rightLowerArm",
  "rightHand"
];

/** True unless the URL explicitly passes `?idol=off`. */
export function idolEnabled(search: string = typeof location === "undefined" ? "" : location.search): boolean {
  if (!search) return true;
  return new URLSearchParams(search).get("idol") !== "off";
}

/** Exact uniform scale so a rigged Idol GLB (which keeps scale 1 in the file) stands at `targetHeight` metres. */
export function riggedScaleFor(asset: AuraAssetRef<"model">, targetHeight: number): number {
  const b = (asset as { readonly bounds?: readonly number[] }).bounds;
  const h = b && b[1] && b[1] > 0.05 ? b[1] : 1;
  return targetHeight / h;
}

/** Mount a rigged or static Idol GLB at world-space metres (`scaleMode: "world"`). */
export function idolModelNode(
  asset: AuraAssetRef<"model">,
  id: string,
  opts: {
    readonly position?: readonly [number, number, number];
    readonly rotation?: readonly [number, number, number];
    readonly scale?: number;
    readonly castShadow?: boolean;
    readonly receiveShadow?: boolean;
    /** Multiplies the model's own colours. */
    readonly tint?: string;
  } = {}
) {
  const s = opts.scale ?? 1;
  return model(asset, {
    name: id,
    scaleMode: "world",
    position: opts.position ? [opts.position[0], opts.position[1], opts.position[2]] : [0, 0, 0],
    rotation: opts.rotation ? [opts.rotation[0], opts.rotation[1], opts.rotation[2]] : [0, 0, 0],
    scale: [s, s, s],
    castShadow: opts.castShadow ?? true,
    receiveShadow: opts.receiveShadow ?? true,
    ...(opts.tint ? { materialOverrides: [{ color: opts.tint, colorMode: "multiply" as const }] } : {})
  }).runtime({ id });
}

// ---------------------------------------------------------------------------
// Preloaded Humanoid Drivers (loaded once per rigged GLB URL)
// ---------------------------------------------------------------------------

const HUMANOID_ASSETS: Readonly<Record<RamayanHumanoidKey, AuraAssetRef<"model">>> = {
  rmHeroPrince: assets.rmHeroPrince,
  ebDemonSentry: assets.ebDemonSentry,
  rmDemonFootman: assets.rmDemonFootman,
  ebAshFiendBoss: assets.ebAshFiendBoss
};

const drivers = new Map<RamayanHumanoidKey, HumanoidDriver>();
const pending = new Set<RamayanHumanoidKey>();

export function getHumanoidDriver(key: RamayanHumanoidKey): HumanoidDriver | undefined {
  const hit = drivers.get(key);
  if (hit || pending.has(key)) return hit;
  if (typeof fetch === "undefined") return undefined;
  pending.add(key);
  loadIdolHumanoid(HUMANOID_ASSETS[key].url)
    .then((d) => {
      drivers.set(key, d);
    })
    .catch((err: unknown) => {
      pending.delete(key);
      console.warn(`[ramayan] humanoid driver load failed for ${key}`, err);
    });
  return undefined;
}

/** Preload all 4 rigged humanoid skeleton drivers before first render so characters never start in T-pose. */
export async function preloadRamayanDrivers(): Promise<void> {
  if (!idolEnabled() || typeof fetch === "undefined") return;
  const keys = Object.keys(HUMANOID_ASSETS) as RamayanHumanoidKey[];
  await Promise.all(
    keys.map((key) =>
      loadIdolHumanoid(HUMANOID_ASSETS[key].url).then(
        (d) => {
          drivers.set(key, d);
        },
        (err: unknown) => {
          console.warn(`[ramayan] preload failed for ${key}`, err);
        }
      )
    )
  );
}

/** Convert a model-space point into world coordinates for a character at `at`, facing `yaw`, with scale `s`. */
export function idolModelToWorld(
  p: readonly [number, number, number],
  at: readonly [number, number, number],
  yaw: number,
  s: number
): [number, number, number] {
  const c = Math.cos(yaw);
  const sn = Math.sin(yaw);
  return [
    at[0] + s * (c * p[0] + sn * p[2]),
    at[1] + s * p[1],
    at[2] + s * (-sn * p[0] + c * p[2])
  ];
}

// ---------------------------------------------------------------------------
// Per-Actor HY-Motion Animator Pool
// ---------------------------------------------------------------------------

interface ActorAnimSlot {
  readonly anim: HumanoidAnimator<MotionClipName>;
  readonly upperAnim: HumanoidAnimator<MotionClipName>;
  lastT: number;
  walked: number;
  lastX: number;
  lastZ: number;
  aimBlend: number;
  /** Seconds the drawn aim outlasts the bow, and the pull of the string as drawn. */
  aimHold: number;
  charge: number;
  airborne: boolean;
  seeded: boolean;
}

const actorSlots = new Map<string, ActorAnimSlot>();

function getSlot(id: string, x: number, z: number, t: number): ActorAnimSlot {
  let slot = actorSlots.get(id);
  if (!slot) {
    slot = {
      anim: createHumanoidAnimator(MOTION_CLIPS),
      upperAnim: createHumanoidAnimator(MOTION_CLIPS),
      lastT: t,
      walked: 0,
      lastX: x,
      lastZ: z,
      aimBlend: 0,
      aimHold: 0,
      charge: 0,
      airborne: false,
      seeded: true
    };
    actorSlots.set(id, slot);
    return slot;
  }
  const moved = Math.hypot(x - slot.lastX, z - slot.lastZ);
  if (moved < 4.0) slot.walked += moved;
  slot.lastX = x;
  slot.lastZ = z;
  return slot;
}

export function resetRamayanAnimators(): void {
  actorSlots.clear();
}

/**
 * Whether the hero is drawn in the air. Running downhill the simulation leaves and meets the ground up to 40 times a
 * second, a few centimetres each time; taking each of those for a jump made his body flicker between two places. He
 * leaves the ground on a jump or once he is clearly above it, and is back on it when he lands.
 */
export function drawnAirborne(before: boolean, p: Pick<PlayerState, "grounded" | "vy" | "x" | "y" | "z">, act: string): boolean {
  if (p.grounded) return false;
  return before || p.vy > 2 || p.y - terrainHeight(act as ActId, p.x, p.z) > 0.35;
}

/**
 * How long the hero stays in his aiming stance after the bow is let go. Between two arrows the game stops aiming for a single
 * step, and his arms, body and bow snapped out of the stance and back at every shot.
 */
export const AIM_HOLD_SECONDS = 0.25;

/** Multiplies the hero's colours. At full brightness his saffron clothes and the dark grass behind him change places too strongly. */
export const HERO_TINT = "#dcdcdc";

export interface HeroDriveResult {
  /** He is drawn in his aiming stance, so the bow belongs upright. */
  readonly aiming: boolean;
  readonly leftPalmWorld: [number, number, number];
  readonly rightPalmWorld: [number, number, number];
}

/** Clamp & damp vertical hipsOffset on ground poses so feet stay planted with zero bouncy snap. */
function groundPose(pose: HumanoidPoseInput, allowAir = false): HumanoidPoseInput {
  if (allowAir || !pose.hipsOffset) return pose;
  const hy = Math.max(-0.045, Math.min(0.006, pose.hipsOffset[1] * 0.45));
  return { ...pose, hipsOffset: [0, hy, 0] };
}

/** Smooth handcrafted heroic archery draw pose (left arm steady forward, right elbow back drawing string to cheek). */
function archerDrawUpperPose(charge: number, t: number): HumanoidPoseInput {
  const pull = Math.max(0, Math.min(1, charge));
  const breathe = Math.sin(t * 2.6) * 0.014;
  return {
    rotations: {
      spine: eulerZYX(0.02, -0.18 - pull * 0.14, 0),
      chest: eulerZYX(-0.02 + breathe, -0.22 - pull * 0.18, 0),
      neck: eulerZYX(0.02, 0.2 + pull * 0.16, 0),
      head: eulerZYX(0.0, 0.22 + pull * 0.16, 0),
      leftShoulder: eulerZYX(0, 0.14, 0.04),
      leftUpperArm: eulerZYX(-1.42 + breathe, 0.16, 0.08),
      leftLowerArm: eulerZYX(-0.14, 0.08, 0),
      leftHand: eulerZYX(0.04, 0, 0),
      rightShoulder: eulerZYX(0, -0.12 - pull * 0.12, 0.08),
      rightUpperArm: eulerZYX(-1.15 + pull * 0.38, -0.12 - pull * 0.18, 0.16 + pull * 0.1),
      rightLowerArm: eulerZYX(-1.48 - pull * 0.48, 0.25 + pull * 0.2, 0),
      rightHand: eulerZYX(0, 0, 0)
    }
  };
}

/** Blend two unit quaternions (slerp/nlerp shortest arc) for silky animation transitions with zero pop/flash. */
function mixQuat(
  a: readonly [number, number, number, number],
  b: readonly [number, number, number, number],
  w: number
): [number, number, number, number] {
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const sign = dot < 0 ? -1 : 1;
  const x = a[0] * (1 - w) + b[0] * sign * w;
  const y = a[1] * (1 - w) + b[1] * sign * w;
  const z = a[2] * (1 - w) + b[2] * sign * w;
  const rw = a[3] * (1 - w) + b[3] * sign * w;
  const len = Math.hypot(x, y, z, rw) || 1;
  return [x / len, y / len, z / len, rw / len];
}

function blendUpperBody(base: HumanoidPoseInput, upper: HumanoidPoseInput, weight: number): HumanoidPoseInput {
  if (weight <= 0.001) return base;
  if (weight >= 0.999) return layerHumanoidPose(base, upper, UPPER_BODY_ROLES);
  const outRot: Partial<Record<HumanoidRole, readonly [number, number, number, number]>> = { ...base.rotations };
  for (const role of UPPER_BODY_ROLES) {
    const ur = upper.rotations?.[role];
    if (!ur) continue;
    const br = base.rotations?.[role] ?? ([0, 0, 0, 1] as const);
    outRot[role] = mixQuat(br, ur, weight);
  }
  return { ...base, rotations: outRot };
}

/**
 * Calm heroic prince standing pose: relaxed natural shoulders, left arm gently down holding the
 * recurve bow horizontally at hip level, upright athletic legs with gentle sunlit breathing sway.
 */
function nobleArcherIdlePose(t: number): HumanoidPoseInput {
  const breath = Math.sin(t * 2.0);
  return {
    rotations: {
      hips: eulerZYX(0.01, 0.05, 0),
      spine: eulerZYX(0.015 + breath * 0.012, -0.02, 0),
      chest: eulerZYX(-0.015 + breath * 0.018, -0.02, 0),
      head: eulerZYX(0.01, Math.sin(t * 0.6) * 0.055, 0),
      leftShoulder: eulerZYX(0, 0, -0.04),
      leftUpperArm: eulerZYX(-0.1 + breath * 0.015, 0.08, -0.14),
      leftLowerArm: eulerZYX(-0.22, 0.04, 0),
      leftHand: eulerZYX(0.06, 0, 0),
      rightShoulder: eulerZYX(0, 0, 0.04),
      rightUpperArm: eulerZYX(0.06 - breath * 0.015, -0.06, 0.14),
      rightLowerArm: eulerZYX(-0.16, 0, 0),
      rightHand: eulerZYX(0, 0, 0),
      leftUpperLeg: eulerZYX(-0.02, 0.03, -0.03),
      leftLowerLeg: eulerZYX(0.04, 0, 0),
      leftFoot: eulerZYX(-0.02, 0, 0),
      rightUpperLeg: eulerZYX(0.03, -0.03, 0.03),
      rightLowerLeg: eulerZYX(0.03, 0, 0),
      rightFoot: eulerZYX(-0.03, 0, 0)
    },
    hipsOffset: [0, -0.008, 0]
  };
}

/** Drive the hero prince archer's rigged Idol skeleton from HY-Motion clips and return live palm anchors. */
export function driveHeroIdol(
  handle: AuraRuntimeNodeHandle | undefined,
  p: PlayerState,
  act: string,
  at: readonly [number, number, number],
  bodyYaw: number,
  t: number
): HeroDriveResult | undefined {
  const driver = getHumanoidDriver("rmHeroPrince");
  const s = riggedScaleFor(assets.rmHeroPrince, HUMANOID_TARGET_HEIGHT.rmHeroPrince);
  if (!handle || !driver) return undefined;

  const slot = getSlot("hero", at[0], at[2], t);
  const dt = Math.max(0, Math.min(0.1, t - slot.lastT));
  slot.lastT = t;
  slot.airborne = act !== "flight" && drawnAirborne(slot.airborne, p, act);
  const hipH = Math.max(0.45, driver.map.hipHeight * s);

  let req: HumanoidMotionRequest<MotionClipName>;
  let layerAim = false;
  let allowAir = false;

  if (act === "flight") {
    req = { clip: "ArcherHang", rate: 0.9, loop: true, fade: 0.16 };
    layerAim = p.drawing || p.aiming;
    allowAir = true;
  } else if (p.meleeTimer > 0) {
    const frac = Math.max(0, Math.min(1, (0.32 - p.meleeTimer) / 0.32));
    req = { clip: "ArcherMelee", time: frac * MOTION_CLIPS.ArcherMelee.duration, loop: false, fade: 0.06 };
  } else if (p.dodgeTimer > 0) {
    const frac = Math.max(0, Math.min(1, (0.46 - p.dodgeTimer) / 0.46));
    req = { clip: "ArcherRoll", time: frac * MOTION_CLIPS.ArcherRoll.duration, loop: false, fade: 0.08 };
  } else if (slot.airborne) {
    // The clip carries the body up to 2.3 m up by itself. The simulation already moves him, so that travel is dropped.
    req = { clip: "ArcherJump", rate: 1.0, loop: false, fade: 0.1 };
    layerAim = p.drawing || p.aiming;
  } else if (p.speedPlanar > 5.4) {
    req = {
      clip: "ArcherRun",
      time: humanoidLocomotionTime(MOTION_CLIPS.ArcherRun, slot.walked, hipH),
      loop: true,
      fade: 0.14
    };
    layerAim = p.drawing || p.aiming;
  } else if (p.speedPlanar > 0.3) {
    req = {
      clip: "ArcherWalk",
      time: humanoidLocomotionTime(MOTION_CLIPS.ArcherWalk, slot.walked, hipH),
      loop: true,
      fade: 0.14
    };
    layerAim = p.drawing || p.aiming;
  } else if (p.drawing || p.aiming) {
    req = { pose: nobleArcherIdlePose(t), key: "aim-base", fade: 0.14 };
    layerAim = true;
  } else {
    req = { pose: nobleArcherIdlePose(t), key: "noble-idle", fade: 0.18 };
  }

  // A strike or a roll takes his arms at once.
  if (layerAim) slot.aimHold = AIM_HOLD_SECONDS;
  else if (p.meleeTimer > 0 || p.dodgeTimer > 0) slot.aimHold = 0;
  else slot.aimHold = Math.max(0, slot.aimHold - dt);
  layerAim = slot.aimHold > 0;
  slot.charge = Math.max(p.drawCharge, slot.charge * Math.exp(-12 * dt));

  // Smooth aim weight ramp (0 <-> 1 over ~0.13s) prevents any snap/arm-flare flash on draw or release!
  const aimTarget = layerAim ? 1 : 0;
  slot.aimBlend += (aimTarget - slot.aimBlend) * (1 - Math.exp(-16 * Math.max(0.001, dt)));
  if (Math.abs(slot.aimBlend - aimTarget) < 0.005) slot.aimBlend = aimTarget;

  let pose: HumanoidPoseInput = groundPose(slot.anim.update(dt, req), allowAir);
  if (slot.aimBlend > 0.005) {
    const upper = archerDrawUpperPose(slot.charge, t);
    pose = blendUpperBody(pose, upper, slot.aimBlend);
  }

  handle.setScale?.([s, s, s]);
  handle.setAnimationPose?.(driver.pose(pose));
  const palms = driver.palmPoints(pose);
  return {
    aiming: layerAim,
    leftPalmWorld: idolModelToWorld(palms.left, at, bodyYaw, s),
    rightPalmWorld: idolModelToWorld(palms.right, at, bodyYaw, s)
  };
}

/** Subtle calm breathing sway on the seated cross-legged meditating Elder Sage. */
export function driveElderSageIdol(
  handle: AuraRuntimeNodeHandle | undefined,
  t: number
): void {
  if (!handle) return;
  const breath = 1 + Math.sin(t * 1.45) * 0.012;
  handle.setScale?.([1.0, breath, 1.0]);
}

/** Drive a Demon Sentry, Armored Footman, or Canyon Giant with HY-Motion clips and return right palm anchor. */
export function driveEnemyIdol(
  handle: AuraRuntimeNodeHandle | undefined,
  e: EnemyState,
  t: number
): [number, number, number] | undefined {
  const key: RamayanHumanoidKey = e.kind === "sentry" ? "ebDemonSentry" : "rmDemonFootman";
  const driver = getHumanoidDriver(key);
  if (!handle || !driver) return undefined;

  const targetH = e.kind === "giant" ? 3.25 : HUMANOID_TARGET_HEIGHT[key];
  const s = riggedScaleFor(HUMANOID_ASSETS[key], targetH);
  const slot = getSlot(e.id, e.x, e.z, t);
  const dt = Math.max(0, Math.min(0.1, t - slot.lastT));
  slot.lastT = t;

  let req: HumanoidMotionRequest<MotionClipName>;
  if (e.state === "windup" || e.state === "striking") {
    const prog = e.state === "windup" ? 0.35 : 0.72;
    req = { clip: "DemonAttack", time: prog * MOTION_CLIPS.DemonAttack.duration, loop: false, fade: 0.1 };
  } else if (e.state === "closing") {
    const hipH = Math.max(0.5, driver.map.hipHeight * s);
    req = { clip: "DemonRun", time: humanoidLocomotionTime(MOTION_CLIPS.DemonRun, slot.walked, hipH), loop: true, fade: 0.14 };
  } else {
    const phase = (e.homeX * 0.37 + e.homeZ * 0.19) % MOTION_CLIPS.DemonIdle.duration;
    req = { clip: "DemonIdle", time: ((t * 0.9 + Math.abs(phase)) % MOTION_CLIPS.DemonIdle.duration), loop: true, fade: 0.2 };
  }

  const pose = slot.anim.update(dt, req);
  handle.setScale?.([s, s, s]);
  handle.setAnimationPose?.(driver.pose(pose));
  const palms = driver.palmPoints(pose);
  return idolModelToWorld(palms.right, [e.x, e.y, e.z], e.yaw, s);
}

/** Drive the 3.45 m Ash-Club Fiend Boss with HY-Motion clips and return right-hand war club anchor. */
export function driveBossIdol(
  handle: AuraRuntimeNodeHandle | undefined,
  boss: BossState,
  at: readonly [number, number, number],
  yaw: number,
  t: number
): [number, number, number] | undefined {
  const driver = getHumanoidDriver("ebAshFiendBoss");
  if (!handle || !driver) return undefined;

  const s = riggedScaleFor(assets.ebAshFiendBoss, HUMANOID_TARGET_HEIGHT.ebAshFiendBoss);
  const slot = getSlot("boss-fiend", at[0], at[2], t);
  const dt = Math.max(0, Math.min(0.1, t - slot.lastT));
  slot.lastT = t;

  let req: HumanoidMotionRequest<MotionClipName>;
  if (boss.phase === "windup") {
    const u = Math.max(0, Math.min(1, 1 - boss.phaseTimer / 0.85));
    req = { clip: "BossSmash", time: u * (MOTION_CLIPS.BossSmash.duration * 0.48), loop: false, fade: 0.1 };
  } else if (boss.phase === "striking") {
    req = { clip: "BossSmash", time: MOTION_CLIPS.BossSmash.duration * 0.68, loop: false, fade: 0.06 };
  } else if (boss.phase === "stalking") {
    req = { clip: "DemonRun", rate: boss.enraged ? 0.95 : 0.72, loop: true, fade: 0.16 };
  } else {
    req = { clip: "DemonIdle", rate: boss.phase === "roaring" ? 1.25 : 0.75, loop: true, fade: 0.2 };
  }

  const pose = slot.anim.update(dt, req);
  handle.setScale?.([s, s, s]);
  handle.setAnimationPose?.(driver.pose(pose));
  const palms = driver.palmPoints(pose);
  return idolModelToWorld(palms.right, at, yaw, s);
}

/** Drive native `speridlabs/idol/max` skeletal clips on wildlife (Spotted Deer, Golden Deer, Peacock). */
const wildlifeClipCache = new Map<string, string>();

export function driveWildlifeIdol(
  handle: AuraRuntimeNodeHandle | undefined,
  w: WildlifeState
): void {
  if (!handle?.setAnimation) return;
  const clip = w.kind === "peacock" ? "idle" : "walk";
  if (wildlifeClipCache.get(w.id) === clip) return;
  wildlifeClipCache.set(w.id, clip);
  handle.setAnimation({ clip, loop: true, speed: w.kind === "peacock" ? 0.85 : 0.65 });
}

export function resetWildlifeClipCache(): void {
  wildlifeClipCache.clear();
}
