/** Pure timing logic for shot transitions and beat punch (no React). */
import type { EditorialSoundEvent, PlateShotEntry, TransitionStyleId } from "../../types";

export type ShotTransitionStyle = "flash" | "whip-pan" | "paper-tear" | "ink-wipe" | "glitch" | "iris" | "push-slide";

export const SHOT_TRANSITION_STYLES: readonly ShotTransitionStyle[] = [
  "flash",
  "whip-pan",
  "paper-tear",
  "ink-wipe",
  "glitch",
  "iris",
  "push-slide",
];

/** WCAG 2.3.1-safe flash limits. */
export const FLASH_MAX_WHITE_OPACITY = 0.6;
export const FLASH_MAX_PER_SECOND = 2;

export function isShotTransitionStyle(style: TransitionStyleId | undefined): style is ShotTransitionStyle {
  return typeof style === "string" && (SHOT_TRANSITION_STYLES as readonly string[]).includes(style);
}

/** Transition length in frames: ~0.28 s clamped to 6–10 frames. */
export function transitionFrames(fps: number): number {
  return Math.max(6, Math.min(10, Math.round(fps * 0.28)));
}

/**
 * Cut frames from shot boundaries (first shot at t≈0 is not a cut), sorted and de-duplicated.
 * Flash-like styles (`flash`, `glitch`) drop cuts so that no 1-second window holds more than
 * FLASH_MAX_PER_SECOND events (min spacing 1/FLASH_MAX_PER_SECOND s).
 */
export function transitionCutFrames(
  shots: readonly Pick<PlateShotEntry, "startSec">[],
  fps: number,
  style: ShotTransitionStyle,
  durationFrames = Number.POSITIVE_INFINITY
): number[] {
  const raw = Array.from(
    new Set(
      shots
        .map((s) => Math.round(s.startSec * fps))
        .filter((f) => Number.isFinite(f) && f > 0 && f < durationFrames)
    )
  ).sort((a, b) => a - b);
  if (style !== "flash" && style !== "glitch") return raw;
  const minGap = Math.ceil(fps / FLASH_MAX_PER_SECOND);
  const out: number[] = [];
  for (const f of raw) {
    if (out.length === 0 || f - out[out.length - 1] >= minGap) out.push(f);
  }
  return out;
}

/** Decorative transitions sit at least this far apart; the cuts between them are plain. */
export const SIGNATURE_TRANSITION_GAP_SEC = 8;

/**
 * Shots whose opening cut earns the pack's decorative transition. A wipe marks a change of
 * subject: with chapters, only chapter starts; without, one every SIGNATURE_TRANSITION_GAP_SEC.
 */
export function signatureTransitionShots<T extends Pick<PlateShotEntry, "startSec" | "chapterTitle">>(shots: readonly T[]): T[] {
  const sorted = [...shots].sort((a, b) => a.startSec - b.startSec);
  const hasChapters = sorted.some((s) => s.startSec > 0 && s.chapterTitle);
  const out: T[] = [];
  let last = 0;
  for (const s of sorted) {
    if (s.startSec <= 0 || (hasChapters && !s.chapterTitle)) continue;
    if (s.startSec - last < SIGNATURE_TRANSITION_GAP_SEC) continue;
    out.push(s);
    last = s.startSec;
  }
  return out;
}

export interface ActiveTransition {
  readonly cutFrame: number;
  /** -1 at window start → 0 at the cut → +1 at window end. */
  readonly phase: number;
  /** 0..1 progress through the window. */
  readonly t: number;
  readonly index: number;
}

/** Transition window is centered on the cut: [cut - floor(n/2), cut + ceil(n/2)). */
export function activeTransitionAt(frame: number, cutFrames: readonly number[], frames: number): ActiveTransition | null {
  const before = Math.floor(frames / 2);
  const after = frames - before;
  for (let i = 0; i < cutFrames.length; i += 1) {
    const cut = cutFrames[i];
    if (frame >= cut - before && frame < cut + after) {
      const t = (frame - (cut - before)) / Math.max(1, frames - 1);
      const phase = frame < cut ? (frame - cut) / Math.max(1, before) : (frame - cut) / Math.max(1, after);
      return { cutFrame: cut, phase: Math.max(-1, Math.min(1, phase)), t: Math.max(0, Math.min(1, t)), index: i };
    }
  }
  return null;
}

/** White flash opacity for a transition phase; peaks at the cut and never exceeds the cap. */
export function flashOpacity(phase: number): number {
  const k = 1 - Math.min(1, Math.abs(phase));
  return Math.min(FLASH_MAX_WHITE_OPACITY, FLASH_MAX_WHITE_OPACITY * k ** 1.9);
}

/** Punch frames from sound events flagged `punch`, sorted & unique. */
export function punchFrames(events: readonly EditorialSoundEvent[] | undefined, fps: number): number[] {
  return Array.from(
    new Set((events ?? []).filter((e) => e.punch && Number.isFinite(e.t) && e.t >= 0).map((e) => Math.round(e.t * fps)))
  ).sort((a, b) => a - b);
}

/**
 * Beat punch scale at `frame`: 1 → `peak` → 1 over `frames` frames after each punch
 * (fast attack over the first 25 %, eased release). Overlapping punches take the max.
 */
export function beatPunchScale(frame: number, punches: readonly number[], peak = 1.035, frames = 8): number {
  const span = Math.max(2, Math.round(frames));
  const attack = Math.max(1, Math.round(span * 0.25));
  let amount = 0;
  for (const p of punches) {
    const d = frame - p;
    if (d < 0 || d >= span) continue;
    let k: number;
    if (d <= attack) {
      k = d / attack;
    } else {
      const r = (d - attack) / (span - attack);
      k = 1 - r * r * (3 - 2 * r);
    }
    amount = Math.max(amount, Math.max(0, Math.min(1, k)));
  }
  return 1 + (peak - 1) * amount;
}
