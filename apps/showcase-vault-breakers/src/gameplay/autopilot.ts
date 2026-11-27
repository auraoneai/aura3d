/**
 * Vault Breakers computer player, shared by the route's `?autoplay=1` loop and
 * the headless unit tests.
 *
 * `autopilotFlipperInput` is the original reflex bot (hold the flipper on the
 * ball's side while it is in the lower flipper zone). `VaultAutopilot` is the
 * aiming bot the route drives: it picks the first target still standing in the
 * first unfinished bank (then the open vault mouth), works out the launch
 * heading that reaches it, and presses the flipper when the ball's contact
 * point along the bat matches that heading. Both only emit flipper button
 * state, which goes through the same FlipperController path as a player's keys.
 */
import { BANK_IDS, BANK_TARGET_POSITIONS, FLIPPER_PIVOT_X, FLIPPER_REST_YAW, type TableSimulation } from "./table";
import type { FlipperInputState } from "./flippers";

export const AUTOPILOT_SERVE_CHARGE = 0.68;
/**
 * Serve charge the aiming bot plunges with. Charges of 0.6 and up rebound off
 * the habitrail down the outer lanes and miss both bats (measured: zero
 * flippable approaches per ball); 0.5 drops the ball back through the
 * bumpers onto the flippers after clearing the right-top and right-mid banks.
 */
export const VAULT_AUTOPILOT_SERVE_CHARGE = 0.5;
/** Seeded per-serve charge variation (+/-), kept inside the 0.4-0.55 band that feeds the bats. */
const SERVE_CHARGE_SPREAD = 0.04;

export function autopilotFlipperInput(sim: TableSimulation): { leftHeld: boolean; rightHeld: boolean } {
  let leftHeld = false;
  let rightHeld = false;
  for (const ball of sim.kinematics()) {
    if (ball.state !== "play") continue;
    const [x, , z] = ball.position;
    const [, , vz] = ball.velocity;
    if (z > 1.15 && vz > -0.2) {
      if (x < 0) leftHeld = true;
      else rightHeld = true;
    }
  }
  return { leftHeld, rightHeld };
}

/** Flipper hinge z (table.ts makeFlipper pivot). */
const PIVOT_Z = 3.15;
/** Frames the button stays down per flip: the bat hits its stop in 3 frames, the rest lets the shot clear. */
const FLIP_HOLD_FRAMES = 14;
/** Frames the bat needs back at rest before the next flip (the return motor takes ~6). */
const FLIP_RECOVER_FRAMES = 8;
/** Last-chance band: a ball this close to the bat face is flipped regardless of aim (save). */
const SAVE_N = -0.25;
const VAULT_MOUTH: readonly [number, number] = [0, -3.5];
/** Lower mouth of the left orbit channel (between orbit-guide-left's low end and wall-left). */
const LEFT_ORBIT_MOUTH: readonly [number, number] = [-2.43, -2.0];
/** Measured best vault-entry launch heading in the left-flipper frame (see chooseShot). */
const VAULT_SHOT_HEADING = 0.5;

/**
 * Measured launch heading (radians from straight up-table, +X toward the
 * right) of a LEFT-flipper shot, indexed by the ball's position in the bat's
 * rest frame one step ahead of the button press: `u` along the bat from the
 * pivot (columns, CONTACT_U) and `n` off the bat face (rows, CONTACT_N;
 * negative = up-table of the face). NaN cells hit less than 70% of the time.
 *
 * Measured over 2,803 headless flips (drop x in [-0.9, 0.25], vz 1.2-3.4,
 * vx -1.5..1.5), 0.1 m cell means. The bat sweeps its 1.12 rad arc in 3
 * fixed steps (~22 rad/s), so the ball meets it partway through the swing:
 * pressing earlier (more negative `n`) or nearer the pivot meets a less
 * rotated bat and the shot leaves further left; pressing late near the tip
 * crosses right. The right flipper uses the same table mirrored.
 */
const CONTACT_U = [-0.1, 0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9] as const;
const CONTACT_N = [-0.8, -0.7, -0.6, -0.5, -0.4, -0.3, -0.2] as const;
const HEADING_TABLE: readonly (readonly number[])[] = [
  [NaN, NaN, -0.44, -0.37, -0.27, -0.11, 0.22, NaN, NaN, NaN, NaN],
  [NaN, NaN, -0.4, -0.28, -0.18, -0.08, 0.0, 0.24, 0.63, NaN, NaN],
  [NaN, -0.49, -0.35, -0.21, -0.08, 0.02, 0.12, 0.18, 0.45, NaN, NaN],
  [NaN, -0.45, -0.28, -0.11, 0.03, 0.14, 0.17, 0.24, 0.29, 0.68, NaN],
  [NaN, -0.28, -0.04, 0.11, 0.21, 0.26, 0.39, 0.4, 0.42, 0.57, 0.91],
  [NaN, -0.1, 0.24, 0.35, 0.44, 0.49, 0.51, 0.52, 0.53, 0.55, 0.82],
  [NaN, NaN, 0.4, 0.42, 0.58, 0.51, 0.6, 0.52, 0.63, 0.62, 0.65]
];

/** Bilinear lookup of the left-flipper launch heading; NaN outside the reliable hit zone. */
export function predictedHeading(u: number, n: number): number {
  const fu = (u - CONTACT_U[0]) / 0.1;
  const fn = (n - CONTACT_N[0]) / 0.1;
  if (fu < 0 || fn < 0 || fu > CONTACT_U.length - 1 || fn > CONTACT_N.length - 1) return NaN;
  const iu = Math.min(CONTACT_U.length - 2, Math.floor(fu));
  const iN = Math.min(CONTACT_N.length - 2, Math.floor(fn));
  const tu = fu - iu;
  const tn = fn - iN;
  const h00 = HEADING_TABLE[iN]![iu]!;
  const h01 = HEADING_TABLE[iN]![iu + 1]!;
  const h10 = HEADING_TABLE[iN + 1]![iu]!;
  const h11 = HEADING_TABLE[iN + 1]![iu + 1]!;
  return (h00 * (1 - tu) + h01 * tu) * (1 - tn) + (h10 * (1 - tu) + h11 * tu) * tn;
}

/** Ball position in a flipper's rest frame: `u` along the bat, `n` off its face (negative = up-table side). */
export function batFrame(side: "left" | "right", x: number, z: number): { u: number; n: number } {
  const mx = side === "left" ? x : -x;
  const dx = mx + FLIPPER_PIVOT_X;
  const dz = z - PIVOT_Z;
  const c = Math.cos(FLIPPER_REST_YAW);
  const s = -Math.sin(FLIPPER_REST_YAW);
  return { u: dx * c + dz * s, n: -dx * s + dz * c };
}

export interface AutopilotAim {
  /** Target ids already down this game (`bank-x:tN`). */
  readonly downTargets: ReadonlySet<string>;
  readonly vaultOpen: boolean;
}

export interface AutopilotShot {
  readonly side: "left" | "right";
  readonly target: string;
  readonly heading: number;
  readonly frame: number;
}

/** Deterministic mulberry32 stream for the per-shot contact jitter. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Fixed seed for `?autoplay=1`. Measured over seeds 1-48 on this table: 3
 * clear all five banks and seed 41 also lands the vault shot (vault open at
 * frame 2919, multiball at 2962); typical seeds clear 2-4 banks.
 */
export const AUTOPILOT_DEFAULT_SEED = 41;

export class VaultAutopilot {
  private random: () => number;
  private frame = 0;
  private readonly held = { left: 0, right: 0 };
  private readonly recover = { left: 0, right: 0 };
  private readonly shotsValue: AutopilotShot[] = [];

  constructor(private readonly seed = AUTOPILOT_DEFAULT_SEED) {
    this.random = mulberry32(seed);
  }

  get shots(): readonly AutopilotShot[] {
    return this.shotsValue;
  }

  /**
   * Plunger charge for the next serve: the measured flipper-feeding charge
   * plus a small seeded variation, so each ball of a game takes a different
   * (but reproducible) path. Goes through the same `flow.serve(charge)` call
   * the player's hold-to-charge plunger uses.
   */
  serveCharge(): number {
    return VAULT_AUTOPILOT_SERVE_CHARGE + (this.random() - 0.5) * 2 * SERVE_CHARGE_SPREAD;
  }

  reset(): void {
    this.random = mulberry32(this.seed);
    this.frame = 0;
    this.held.left = this.held.right = 0;
    this.recover.left = this.recover.right = 0;
    this.shotsValue.length = 0;
  }

  /** First standing target of the first unfinished bank; the vault mouth once it is open. */
  aimPoint(aim: AutopilotAim): { readonly id: string; readonly point: readonly [number, number] } {
    return this.aimPoints(aim)[0]!;
  }

  /**
   * Every aim point still worth hitting, in bank order (BANK_IDS): one per
   * unfinished bank (its first standing target), or just the vault mouth
   * once the vault is open.
   */
  aimPoints(aim: AutopilotAim): readonly { readonly id: string; readonly point: readonly [number, number] }[] {
    const out: { id: string; point: readonly [number, number] }[] = [];
    if (!aim.vaultOpen) {
      for (const bank of BANK_IDS) {
        const positions = BANK_TARGET_POSITIONS[bank];
        for (let index = 0; index < positions.length; index += 1) {
          const id = `${bank}:t${index}`;
          if (aim.downTargets.has(id)) continue;
          // The left-top bank sits inside the left orbit channel behind
          // orbit-guide-left; the only straight line in is the channel's
          // lower mouth, so shots for it aim there and ride up the channel.
          out.push({ id, point: bank === "bank-left-top" ? LEFT_ORBIT_MOUTH : positions[index]! });
          break;
        }
      }
    }
    if (out.length === 0) out.push({ id: "vault", point: VAULT_MOUTH });
    return out;
  }

  /** One fixed-step decision; call once per simulation frame before `flow.update(1)`. */
  update(sim: TableSimulation, aim: AutopilotAim): FlipperInputState {
    this.frame += 1;
    const balls = sim.kinematics().filter((ball) => ball.state === "play");
    const out = { left: false, right: false };
    for (const side of ["left", "right"] as const) {
      if (this.held[side] > 0) {
        this.held[side] -= 1;
        out[side] = true;
        if (this.held[side] === 0) this.recover[side] = FLIP_RECOVER_FRAMES;
        continue;
      }
      if (this.recover[side] > 0) {
        this.recover[side] -= 1;
        continue;
      }
      const shot = this.chooseShot(side, balls, aim);
      if (shot) {
        this.held[side] = FLIP_HOLD_FRAMES - 1;
        out[side] = true;
        this.shotsValue.push(shot);
      }
    }
    return { leftHeld: out.left, rightHeld: out.right };
  }

  private chooseShot(
    side: "left" | "right",
    balls: readonly { position: readonly number[]; velocity: readonly number[] }[],
    aim: AutopilotAim
  ): AutopilotShot | null {
    const sign = side === "left" ? 1 : -1;
    for (const ball of balls) {
      const x = ball.position[0]!;
      const z = ball.position[2]!;
      const vx = ball.velocity[0]!;
      const vz = ball.velocity[2]!;
      if (z < 2.2 || sign * x > 0.35) continue;
      // The motor starts the swing on the next step: judge the ball one step
      // ahead (the table's index) and again a step after that.
      const next = batFrame(side, x + vx / 60, z + vz / 60);
      const later = batFrame(side, x + (2 * vx) / 60, z + (2 * vz) / 60);
      const now = predictedHeading(next.u, next.n);
      if (Number.isNaN(now)) continue;
      const after = predictedHeading(later.u, later.n);
      const tolerance = 0.06 + this.random() * 0.04;
      // Pick the unfinished bank this flip phase can reach: the first one (in
      // bank order) whose heading is on target now and will not get closer by
      // waiting a step. Heading is from the ball to the aim point, mirrored
      // into the left-flipper frame. The vault mouth is the exception: a
      // straight shot at it meets the centre bank and the orbit-pass lip first
      // (2-5% entry over 2,798 headless flips), while a cross-table shot at
      // 0.45-0.55 rad rides the far wall into the mouth (~25%).
      let best: { id: string; error: number } | null = null;
      for (const { id, point } of this.aimPoints(aim)) {
        const wanted = id === "vault" ? VAULT_SHOT_HEADING : Math.atan2(sign * (point[0] - x), z - point[1]);
        const error = Math.abs(now - wanted);
        const improving = !Number.isNaN(after) && Math.abs(after - wanted) < error;
        if (error <= tolerance && !improving) {
          best = { id, error };
          break;
        }
      }
      // Waiting one more step would lose the ball: flip anyway as a save.
      const lastChance = Number.isNaN(after) || next.n > SAVE_N;
      if (best || lastChance) {
        return { side, target: best?.id ?? "save", heading: sign * now, frame: this.frame };
      }
    }
    return null;
  }
}
