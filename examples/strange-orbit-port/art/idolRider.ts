/**
 * Craterline GP moving-parts & fal.ai motion pass (Nov 2026):
 * - Armored MotoGP racers (`cgRiderMotoSol/Ciel/Ember`, fal.ai `speridlabs/idol/max`, T-pose) seated on muscular
 *   wide-bodied MotoGP superbikes (`cgBikeMotoSol/Cobalt/Crimson`), driven every frame through `@aura3d/engine/animation`.
 * - Real fal.ai `fal-ai/hunyuan-motion` clips (`MOTION_CLIPS`: `RideGridIdle`, `RideCruise`, `RideBoost`, `RideLeanLeft`
 *   and mirrored right-lean) supply organic breathing, torso balance, shoulder roll, and helmet glances, blended cleanly
 *   over the exact bike-seated racing tuck while two-bone IK locks both hands onto the clip-on handlebar grips.
 */
import {
  blendHumanoidPoses,
  createHumanoidAnimator,
  eulerZYX,
  quatAxisAngle,
  quatMul,
  type HumanoidAnimator,
  type HumanoidPoseInput,
  type Quat,
  type Vec3
} from "@aura3d/engine/animation";
import { MOTION_CLIPS, type MotionClipName } from "../../../apps/showcase-strange-orbit-port/src/motion.generated";

export type RiderKey = "cgRiderMotoSol" | "cgRiderMotoCiel" | "cgRiderMotoEmber";

/** Suit per bike livery (hero Sol / Ciel / Ember, plus rivals). */
export const RIDER_FOR_BIKE: Readonly<Record<string, RiderKey>> = {
  cgBikeMotoSol: "cgRiderMotoSol",
  cgBikeMotoCobalt: "cgRiderMotoCiel",
  cgBikeMotoCrimson: "cgRiderMotoEmber",
  cgBikeVioletNR: "cgRiderMotoCiel",
  cgBikeSandNR2: "cgRiderMotoSol",
  cgBikeTealNR: "cgRiderMotoCiel"
};

/** Rider standing height in rig metres (before the rig's own display scale). */
export const RIDER_HEIGHT = 1.66;
/** Seated hip joint height above the saddle top (rig metres). */
export const HIP_ABOVE_SADDLE = 0.08;

/** Where a rider sits on one bike, rig frame (x forward, y up, z = rider's right), from `bikeRiderFrame`. */
export interface RiderSeatFrame {
  readonly saddle: Vec3;
  readonly grips: { readonly left: Vec3; readonly right: Vec3 };
}
/** Rider node local turn: model +Z (facing) -> rig +X (forward). */
export const RIDER_LOCAL_YAW = Math.PI / 2;

export interface RiderPoseState {
  /** Sim lean (rad, the bike's own lean before the drawn gain); sign follows the bike's roll. */
  readonly lean: number;
  /** Heading offset from the track tangent (rad), for the head turn; 0 when unknown. */
  readonly steer?: number;
  readonly boosting: boolean;
  /** Forward speed (m/s). */
  readonly speed: number;
  /** Running clock (s). */
  readonly time: number;
  /** Grid / menu idle: sit up a little, no buzz. */
  readonly menu?: boolean;
}

const rx = (a: number): Quat => quatAxisAngle([1, 0, 0], a);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Rig-frame point -> rider model-space point, for a rider node at `node` (rig frame) with uniform `scale`. */
export function rigToRiderModel(p: Vec3, node: Vec3, scale: number): Vec3 {
  // node rotation Ry(+pi/2): model (x, y, z) -> rig (z, y, -x); inverse: rig (X, Y, Z) -> model (-Z, Y, X)
  const d: Vec3 = [(p[0] - node[0]) / scale, (p[1] - node[1]) / scale, (p[2] - node[2]) / scale];
  return [-d[2], d[1], d[0]];
}

/**
 * The rider's canonical joint pose for one frame. `hipHeight` is the Idol body's rest hip height (model units) and
 * `scale` the node scale (rig metres per model unit): they place the grip targets in model space.
 */
export function riderPose(s: RiderPoseState, hipHeight: number, scale: number, frame: RiderSeatFrame): HumanoidPoseInput {
  const l = clamp(s.lean / LEAN_FULL, -1, 1);
  const menu = Boolean(s.menu);
  const boost = s.boosting && !menu ? 1 : 0;
  const t = s.time;
  const buzz = menu ? 0 : riderBuzz(s.speed, t);
  const breath = 0.04 * Math.sin(t * 2.1);
  // Aggressive MotoGP race tuck: low chest over the broad tank, deeper crouch under boost
  const tuck = menu ? 0.62 : 0.92 + BOOST_TUCK * boost;
  const hipsPitch = 0.44 + (menu ? -0.1 : 0) + 0.14 * boost;
  const spinePitch = tuck * 0.46 + breath * 0.5;
  const chestPitch = tuck * 0.46 + breath + buzz;
  // Hang off into the corner: hips slide toward the inside, upper body rolls past the bike's lean
  const roll = -l * HANG_OFF_ROLL;
  const headYaw = clamp(-l * HEAD_TURN + (s.steer ?? 0) * 0.42, -0.78, 0.78) + 0.04 * Math.sin(t * 0.9);
  const headRoll = l * 0.32;
  const headPitch = -(hipsPitch + spinePitch + chestPitch) * 0.84 + (boost ? -0.18 : 0) + buzz * 0.5;
  // Thighs hug the sculpted tank cutouts, shins tucked cleanly back to the rearsets
  const thigh = -1.24 - hipsPitch, shin = 0.58 + 1.24;
  const knees = 0.09;
  const kneeOutL = Math.max(0, l) * KNEE_OUT, kneeOutR = Math.max(0, -l) * KNEE_OUT;
  const armPitch = -(hipsPitch + spinePitch + chestPitch) - 0.88;
  const elbowsOut = 0.22 + 0.22 * boost;
  const rotations: HumanoidPoseInput["rotations"] = {
    hips: quatMul(rx(hipsPitch), quatAxisAngle([0, 0, 1], roll * 0.3)),
    spine: quatMul(rx(spinePitch), quatAxisAngle([0, 0, 1], roll * 0.35)),
    chest: quatMul(rx(chestPitch), quatAxisAngle([0, 0, 1], roll * 0.35)),
    neck: eulerZYX(headPitch * 0.4, headYaw * 0.4, headRoll * 0.4),
    head: eulerZYX(headPitch * 0.6, headYaw * 0.6, headRoll * 0.6),
    leftUpperLeg: eulerZYX(thigh, 0, -knees + kneeOutL),
    rightUpperLeg: eulerZYX(thigh, 0, knees - kneeOutR),
    leftLowerLeg: rx(shin),
    rightLowerLeg: rx(shin),
    leftFoot: rx(-0.55),
    rightFoot: rx(-0.55),
    leftUpperArm: eulerZYX(armPitch, 0, elbowsOut),
    rightUpperArm: eulerZYX(armPitch, 0, -elbowsOut),
    leftLowerArm: rx(-0.52 - 0.5 * boost),
    rightLowerArm: rx(-0.52 - 0.5 * boost)
  };
  const node = riderNodePosition(hipHeight, scale, frame);
  return {
    rotations,
    hipsOffset: [l * HANG_OFF_SHIFT, -0.045 * boost, 0],
    handTargets: {
      left: rigToRiderModel(frame.grips.left, node, scale),
      right: rigToRiderModel(frame.grips.right, node, scale)
    }
  };
}

/** Rider chassis-buzz amplitude (rad, chest pitch) at top speed, its rate (rad/s, 2.4 Hz) and the speed it fades in from. */
export const RIDER_BUZZ_MAX = 0.012;
export const RIDER_BUZZ_RATE = 15;
export const RIDER_BUZZ_FROM = 12;
/** Chest-pitch buzz (rad) at `speed` m/s and time `t` s: zero below RIDER_BUZZ_FROM, smooth fade-in to 40 m/s. */
export function riderBuzz(speed: number, t: number): number {
  const u = clamp((speed - RIDER_BUZZ_FROM) / (40 - RIDER_BUZZ_FROM), 0, 1);
  return RIDER_BUZZ_MAX * u * u * (3 - 2 * u) * Math.sin(t * RIDER_BUZZ_RATE);
}

/** The sim lean (rad) that counts as a full-steer turn (race.ts clamps its lean target to +-0.24). */
export const LEAN_FULL = 0.24;
/** Upper-body roll (rad) past the bike at a full-steer turn, spread over hips, spine and chest. */
export const HANG_OFF_ROLL = 0.78;
/** Hips slide toward the inside at a full-steer turn (units of rest hip height). */
export const HANG_OFF_SHIFT = 0.15;
/** Head turn (rad) into a full-steer turn. */
export const HEAD_TURN = 0.62;
/** Inside-knee opening (rad) at a full-steer turn. */
export const KNEE_OUT = 0.54;
/** Extra torso tuck on boost. */
export const BOOST_TUCK = 0.48;

/** Rig-frame position of the rider node so its rest hip joint sits just above the saddle. */
export function riderNodePosition(hipHeight: number, scale: number, frame: RiderSeatFrame): Vec3 {
  return [frame.saddle[0], frame.saddle[1] + HIP_ABOVE_SADDLE - hipHeight * scale, frame.saddle[2]];
}

/** Picks the fal.ai `hunyuan-motion` clip and mirror flag matching the rider's current racing state. */
export function riderMotionClipFor(s: RiderPoseState): { readonly clip: MotionClipName; readonly mirror: boolean; readonly blendWeight: number } {
  if (s.menu) return { clip: "RideGridIdle", mirror: false, blendWeight: 0.26 };
  const l = clamp(s.lean / LEAN_FULL, -1, 1);
  if (Math.abs(l) > 0.35) {
    return { clip: "RideLeanLeft", mirror: l < 0, blendWeight: 0.22 };
  }
  if (s.boosting) return { clip: "RideBoost", mirror: false, blendWeight: 0.22 };
  return { clip: "RideCruise", mirror: false, blendWeight: 0.24 };
}

/**
 * Stateful `@aura3d/engine/animation` humanoid animator for one seated MotoGP racer:
 * plays fal.ai `hunyuan-motion` clips (`MOTION_CLIPS`) with smooth cross-fades and layers their organic upper-body
 * breathing, corner balance, and helmet motion onto the bike-locked racing posture while preserving exact grip IK.
 */
export function createIdolRiderAnimator(): { update(dt: number, s: RiderPoseState, hipHeight: number, scale: number, frame: RiderSeatFrame): HumanoidPoseInput } {
  const clipAnim: HumanoidAnimator<MotionClipName> = createHumanoidAnimator(MOTION_CLIPS);
  const poseAnim: HumanoidAnimator<never> = createHumanoidAnimator({} as Readonly<Record<never, never>>);
  return {
    update(dt, s, hipHeight, scale, frame) {
      const base = riderPose(s, hipHeight, scale, frame);
      const { clip, mirror, blendWeight } = riderMotionClipFor(s);
      const sampled = clipAnim.update(dt, { clip, mirror, rate: s.menu ? 0.75 : 1, fade: 0.24 });
      // Layer organic upper-body / shoulder / spine / head motion from fal.ai hunyuan-motion onto the bike-seated pose
      // while keeping hips seated on the saddle, legs wrapped around the tank, and palms locked via two-bone grip IK.
      const upperOnly: HumanoidPoseInput = {
        rotations: {
          spine: sampled.rotations.spine,
          chest: sampled.rotations.chest,
          neck: sampled.rotations.neck,
          head: sampled.rotations.head,
          leftShoulder: sampled.rotations.leftShoulder,
          rightShoulder: sampled.rotations.rightShoulder,
          leftUpperArm: sampled.rotations.leftUpperArm,
          rightUpperArm: sampled.rotations.rightUpperArm,
          leftLowerArm: sampled.rotations.leftLowerArm,
          rightLowerArm: sampled.rotations.rightLowerArm
        }
      };
      const layered = blendHumanoidPoses(base, upperOnly, blendWeight);
      const combined: HumanoidPoseInput = {
        rotations: {
          ...base.rotations,
          spine: layered.rotations.spine ?? base.rotations.spine,
          chest: layered.rotations.chest ?? base.rotations.chest,
          neck: layered.rotations.neck ?? base.rotations.neck,
          head: layered.rotations.head ?? base.rotations.head,
          ...(layered.rotations.leftShoulder ? { leftShoulder: layered.rotations.leftShoulder } : {}),
          ...(layered.rotations.rightShoulder ? { rightShoulder: layered.rotations.rightShoulder } : {}),
          leftUpperArm: layered.rotations.leftUpperArm ?? base.rotations.leftUpperArm,
          rightUpperArm: layered.rotations.rightUpperArm ?? base.rotations.rightUpperArm,
          leftLowerArm: layered.rotations.leftLowerArm ?? base.rotations.leftLowerArm,
          rightLowerArm: layered.rotations.rightLowerArm ?? base.rotations.rightLowerArm
        },
        hipsOffset: base.hipsOffset,
        handTargets: base.handTargets
      };
      const key = s.menu ? "menu" : s.boosting ? "boost" : "cruise";
      return poseAnim.update(dt, { pose: combined, key, fade: 0.14 });
    }
  };
}
