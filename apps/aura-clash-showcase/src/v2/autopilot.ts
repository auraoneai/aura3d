// apps/aura-clash-showcase/src/v2/autopilot.ts — the ?autoplay=1 fighter policy (pure, no DOM).
// The bot stays game code and feeds the normal input path: boot.ts merges these wants into kit.input.
//
// It fights at a human pace in exchanges: a neutral phase of footwork just outside the rival's reach (shuffling in
// and out, guarding when the rival steps in), then a commit (step in, a one- or two-hit string), then a guard hold
// to take the return fire, then neutral again. Every exchange lands a few hits, so a 100 HP round runs ~35-50 s.
import type { FightingGameSnapshot } from "@aura3d/engine";

export const FIGHT_ACTIONS = ["moveLeft", "moveRight", "crouch", "jump", "dash", "guard", "light", "heavy", "special"] as const;
export type FightAction = (typeof FIGHT_ACTIONS)[number];

export type AutopilotPhase = "neutral" | "commit" | "string" | "cover";

export interface AuraClashAutopilotState {
  phase: AutopilotPhase;
  phaseFrames: number;
  /** Length (frames) of the current neutral phase. */
  neutralFrames: number;
  /** Attacks left in the current string, and frames until the next one. */
  stringLeft: number;
  stringGap: number;
  exchanges: number;
  /** Last frame's horizontal intent (-1/0/1); attacks only start after a step toward the rival (kit facing follows moves). */
  lastMove: number;
  /**
   * Neutral stride direction relative to the rival (+1 stepping in, -1 stepping out). A stride runs edge to edge of
   * the footwork band, so the feet commit to each step instead of flipping direction every frame.
   */
  stride: number;
  /** Frames left settling at the end of a stride. */
  strideSettle: number;
  rng: number;
}

/** Rival AI walks in above 1.05 m and swings below 0.82 m; neutral footwork lives between them. */
const NEUTRAL_NEAR = 0.98;
const NEUTRAL_FAR = 1.4;
const STRIKE_RANGE = 0.74;
/** Frames the feet settle at each end of a footwork stride before stepping back the other way. */
const STRIDE_SETTLE_FRAMES = 3;

export function createAuraClashAutopilot(seed = 0xc1a5): AuraClashAutopilotState {
  return { phase: "neutral", phaseFrames: 0, neutralFrames: 120, stringLeft: 0, stringGap: 0, exchanges: 0, lastMove: 0, stride: -1, strideSettle: 0, rng: seed >>> 0 };
}

export function resetAuraClashAutopilot(state: AuraClashAutopilotState, seed = 0xc1a5): void {
  Object.assign(state, createAuraClashAutopilot(seed));
}

/** mulberry32 on the bot's own state (deterministic per seed). */
function rand(state: AuraClashAutopilotState): number {
  state.rng = (state.rng + 0x6d2b79f5) >>> 0;
  let t = state.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function enter(state: AuraClashAutopilotState, phase: AutopilotPhase): void {
  state.phase = phase;
  state.phaseFrames = 0;
}

/** Held actions for one autopilot frame (60 Hz). Mutates the bot state. */
export function auraClashAutopilotWants(snapshot: FightingGameSnapshot, state: AuraClashAutopilotState): Record<FightAction, boolean> {
  state.phaseFrames += 1;
  const px = snapshot.player.position[0];
  const ox = snapshot.opponent.position[0];
  const toward = ox > px ? 1 : -1;
  const distance = Math.abs(ox - px);
  const stunned = snapshot.states.player === "hitstun";
  /** Room behind the player before the stage edge (kit stage width 6.8 m: x in [-3.4, 3.4]). */
  const roomBehind = toward > 0 ? px + 3.4 : 3.4 - px;
  const rivalAttacking = snapshot.states.opponent === "light" || snapshot.states.opponent === "heavy" || snapshot.states.opponent === "special";
  let move = 0;
  let guard = false;
  let light = false;
  let heavy = false;
  let special = false;
  let dash = false;

  if (snapshot.combat.roundLocked) {
    state.lastMove = 0;
    return wants(0, false, false, false, false, false, false);
  }

  switch (state.phase) {
    case "neutral": {
      // Footwork: stride across the gap band, in to NEUTRAL_NEAR and out to NEUTRAL_FAR, settling briefly at each
      // end, the way a fighter keeps light on the feet. Stepping out past 1.05 m draws the rival's walk-in, so both
      // bodies move. A stride is only turned at its end, so the feet never flip direction frame to frame. Backed
      // toward the wall (under 1.6 m behind), the in-stride runs deeper, to just outside the rival's swing range,
      // so a cornered fighter still has a full stride between the wall and the rival.
      const nearEdge = roomBehind < 1.6 ? STRIKE_RANGE + 0.12 : NEUTRAL_NEAR;
      const reachedEdge = state.stride > 0 ? distance <= nearEdge + 0.02 : distance >= NEUTRAL_FAR - 0.02 || roomBehind < 0.4;
      if (state.strideSettle > 0) {
        state.strideSettle -= 1;
        move = 0;
      } else if (reachedEdge) {
        state.stride = -state.stride;
        // Cornered strides are short (wall to swing range), so they turn straight round instead of settling: a
        // settle there would leave both bodies near-still for most of the shuffle while the rival waits in range.
        if (roomBehind >= 1.6) {
          state.strideSettle = STRIDE_SETTLE_FRAMES;
          move = 0;
        } else {
          move = state.stride * toward;
        }
      } else {
        move = state.stride * toward;
      }
      // Read the rival's swing: guard for it (footwork resumes once it is done).
      if (rivalAttacking) { guard = true; move = 0; }
      if (state.phaseFrames >= state.neutralFrames) enter(state, "commit");
      break;
    }
    case "commit": {
      // Step in; one in three commits opens with a dash.
      move = toward;
      if (state.phaseFrames === 1 && rand(state) < 0.33 && distance > 1.1) dash = true;
      if (distance <= STRIKE_RANGE && state.lastMove === toward) {
        state.stringLeft = 1 + Math.floor(rand(state) * 2);
        state.stringGap = 0;
        enter(state, "string");
      } else if (state.phaseFrames > 90) {
        enter(state, "cover");
      }
      break;
    }
    case "string": {
      // Keep facing the rival (a tiny forward hold) and throw the string at a readable cadence.
      move = distance > STRIKE_RANGE ? toward : 0;
      state.stringGap -= 1;
      if (state.stringGap <= 0 && state.stringLeft > 0 && !stunned && state.lastMove !== -toward) {
        const r = rand(state);
        if (state.stringLeft === 1 && r < 0.22) special = true;
        else if (state.stringLeft === 1 && r < 0.6) heavy = true;
        else light = true;
        state.stringLeft -= 1;
        state.stringGap = special ? 50 : heavy ? 36 : 24;
      }
      if (state.stringLeft === 0 && state.stringGap <= 0) enter(state, "cover");
      break;
    }
    case "cover": {
      // Take the return fire on guard, then back out to neutral range.
      guard = state.phaseFrames < 40;
      if (!guard && distance < NEUTRAL_NEAR + 0.1) move = -toward;
      if (state.phaseFrames > 40 && distance >= NEUTRAL_NEAR) {
        state.exchanges += 1;
        state.neutralFrames = 150 + Math.floor(rand(state) * 110);
        enter(state, "neutral");
      } else if (state.phaseFrames > 100) {
        state.exchanges += 1;
        state.neutralFrames = 150 + Math.floor(rand(state) * 110);
        enter(state, "neutral");
      }
      break;
    }
  }

  if (stunned) { light = false; heavy = false; special = false; }
  // Never back into the stage edge: hold ground (guard if the rival is close) instead of walking into the wall.
  if (move === -toward && roomBehind < 0.35) { move = 0; if (distance < NEUTRAL_NEAR) guard = true; }
  if (move !== 0) state.lastMove = move;
  return wants(move, guard, light, heavy, special, dash, false);
}

function wants(move: number, guard: boolean, light: boolean, heavy: boolean, special: boolean, dash: boolean, jump: boolean): Record<FightAction, boolean> {
  return {
    moveLeft: move < 0,
    moveRight: move > 0,
    crouch: false,
    jump,
    dash,
    guard,
    light,
    heavy,
    special
  };
}
