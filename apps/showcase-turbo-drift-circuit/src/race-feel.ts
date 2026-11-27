// Turbo Drift Circuit contact feel and signature reads: pure functions over
// the racing kit state, shared by src/main.ts (which turns each decision into
// a gameFeel trigger) and the unit tests (which prove when each one fires).
import type { RacingLine } from "./scene";

/** Heading change (rad per metre of road) above which the racing line is a bend. */
export const BEND_CURVATURE_THRESHOLD = 0.15;
/** Road distance (m) either side of the car that the bend measure spans. */
export const BEND_SPAN_METRES = 3;
/** Centre distance (m) under which the two cars touch (the drawn bodies overlap). */
export const RIVAL_CONTACT_DISTANCE = 2.2;

function wrap(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Curvature of the racing line at `progress`, measured from sampled road
 * positions (heading of the chord ahead minus the chord behind, per metre).
 * The kit's own `curvature` field is smoothed nearly flat on this route
 * (0.086 to 0.114 everywhere), so it cannot tell a bend from a straight.
 */
export function bendCurvatureAt(line: RacingLine, progress: number): number {
  const span = BEND_SPAN_METRES / line.length;
  const chord = (from: number, to: number): number => {
    const a = line.sampleAt(((from % 1) + 1) % 1);
    const b = line.sampleAt(((to % 1) + 1) % 1);
    return Math.atan2(b.y - a.y, b.x - a.x);
  };
  const behind = chord(progress - span, progress);
  const ahead = chord(progress, progress + span);
  return Math.abs(wrap(ahead - behind)) / BEND_SPAN_METRES;
}

export function inBend(line: RacingLine, progress: number): boolean {
  return bendCurvatureAt(line, progress) > BEND_CURVATURE_THRESHOLD;
}

/** Signed road gap in metres from the player to the rival (positive: rival ahead). */
export function rivalGapMetres(
  line: RacingLine,
  player: { readonly lap: number; readonly progress: number },
  rival: { readonly lap: number; readonly progress: number }
): number {
  return ((rival.lap - 1 + rival.progress) - (player.lap - 1 + player.progress)) * line.length;
}

export interface ContactFeelState {
  wallContact: boolean;
  rivalContact: boolean;
}

export function createContactFeelState(): ContactFeelState {
  return { wallContact: false, rivalContact: false };
}

export interface ContactFeelInput {
  /** True when the asphalt corridor clamp moved the car this step (it scraped the barrier line). */
  readonly wallClamped: boolean;
  readonly speed: number;
  readonly playerPosition: { readonly x: number; readonly y: number };
  readonly rivalPosition: { readonly x: number; readonly y: number };
}

/**
 * Edge-triggered contacts: one event when the car first scrapes the corridor
 * edge or first touches the rival, none while the contact is held, so a
 * long scrape gives one hit-stop instead of a frozen car.
 */
export function stepContactFeel(state: ContactFeelState, input: ContactFeelInput): { readonly wall: boolean; readonly rival: boolean } {
  const fast = Math.abs(input.speed) > 6;
  const wallNow = input.wallClamped && fast;
  const rivalNow = Math.hypot(input.playerPosition.x - input.rivalPosition.x, input.playerPosition.y - input.rivalPosition.y) < RIVAL_CONTACT_DISTANCE;
  const wall = wallNow && !state.wallContact;
  const rival = rivalNow && !state.rivalContact;
  state.wallContact = wallNow;
  state.rivalContact = rivalNow;
  return { wall, rival };
}
