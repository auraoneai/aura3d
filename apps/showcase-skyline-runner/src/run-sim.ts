// Skyline Runner run simulation: the platformer kit over the authored
// districts, flow scoring, the autoplay driver and the best-run ghost, in
// one pure fixed-step module. src/main.ts feeds it input and draws it; the
// unit tests drive it headlessly (tests/unit/retired17/skyline-runner.test.ts).
//
// The autoplay driver feeds the same kit input a player would. It reads the
// authored platforms ahead (no timer-based jumping): it jumps at the last
// safe step before a roof edge, holds the jump through long gaps, and
// waits for the bonus lift instead of guessing.
import { game, solvePlatformerMotion, type GamePlatformerSnapshot } from "@aura3d/engine";
import { createSkylineFlow, type SkylineFlowState } from "./flow";
import {
  buildSkylineLevel,
  SKYLINE_HAZARDS,
  SKYLINE_MOVING_PLATFORMS,
  SKYLINE_PLATFORMS,
  SKYLINE_PLAYER_HEIGHT,
  SKYLINE_PLAYER_SIZE
} from "./level";

export const FIXED_STEP = 1 / 60;

// Shared solver, intent first: a jump of 2.3 character heights with a snappy
// feel, run pace stated per character height.
export const MOTION = solvePlatformerMotion(SKYLINE_PLATFORMS, {
  feel: "snappy",
  characterHeight: SKYLINE_PLAYER_HEIGHT,
  jumpHeight: SKYLINE_PLAYER_HEIGHT * 2.3,
  runSpeedPerHeight: 4.5
});
export const LEVEL = buildSkylineLevel(MOTION);

/** The kit input fields this route drives (the shape of `game.platformer(...).step` input). */
export interface RunInput {
  readonly moveX: number;
  readonly jumpPressed: boolean;
  readonly jumpHeld: boolean;
  readonly dashPressed: boolean;
  readonly fastFall: boolean;
}
export const NO_INPUT: RunInput = { moveX: 0, jumpPressed: false, jumpHeld: false, dashPressed: false, fastFall: false };

export function movingPlatformCenterX(time: number): number {
  const platform = SKYLINE_MOVING_PLATFORMS[0];
  const offset = Math.sin((time / platform.period) * Math.PI * 2) * platform.amplitude;
  return platform.x + platform.width / 2 + (platform.axis === "x" ? offset : 0);
}

/** The authored roof the player stands on (by x), or null in a gap. */
export function platformUnder(x: number, y: number): (typeof SKYLINE_PLATFORMS)[number] | null {
  const half = SKYLINE_PLAYER_SIZE[0] / 2;
  for (const p of SKYLINE_PLATFORMS) {
    if (x + half > p.x && x - half < p.x + p.width && Math.abs(y - (p.y + p.height)) < 0.3) return p;
  }
  return null;
}

/** The next authored roof ahead of a roof, by x. */
export function nextPlatform(current: (typeof SKYLINE_PLATFORMS)[number]): (typeof SKYLINE_PLATFORMS)[number] | null {
  const ahead = SKYLINE_PLATFORMS.filter((p) => p.x > current.x).sort((a, b) => a.x - b.x);
  return ahead[0] ?? null;
}

/** Width of the gap from a roof to the next one (0 when they touch). */
export function gapAhead(current: (typeof SKYLINE_PLATFORMS)[number]): number {
  const next = nextPlatform(current);
  return next ? Math.max(0, next.x - (current.x + current.width)) : 0;
}

/**
 * Autoplay driver: run right; on a roof, jump when the leading edge of the
 * body is within `takeoff` of the roof's end (later for short gaps, earlier
 * for long ones), and hold jump for full height while the next roof is
 * higher or the gap is long. Never jumps on the last roof (the finish).
 */
export function autoplayInput(state: GamePlatformerSnapshot): RunInput {
  if (state.status === "completed") return NO_INPUT;
  const p = state.player;
  if (!p.grounded) {
    // Hold through the arc; release only to drop onto a lower roof that is already under us.
    return { moveX: 1, jumpPressed: false, jumpHeld: p.vy > 0, dashPressed: false, fastFall: false };
  }
  const roof = platformUnder(p.x, p.y);
  if (!roof) return { moveX: 1, jumpPressed: false, jumpHeld: false, dashPressed: false, fastFall: false };
  const next = nextPlatform(roof);
  if (!next) return { moveX: 1, jumpPressed: false, jumpHeld: false, dashPressed: false, fastFall: false };
  const gap = gapAhead(roof);
  const edge = roof.x + roof.width;
  const lead = p.x + SKYLINE_PLAYER_SIZE[0] / 2;
  const takeoff = 0.12 + Math.min(0.35, gap * 0.12);
  const jump = edge - lead < takeoff;
  return { moveX: 1, jumpPressed: jump, jumpHeld: jump, dashPressed: false, fastFall: false };
}

export interface SkylineGap {
  /** `<from roof id>-<to roof id>`. */
  readonly id: string;
  /** World x of the near roof edge and the far roof edge. */
  readonly fromX: number;
  readonly toX: number;
  readonly width: number;
}

/** Every gap between consecutive authored roofs (touching roofs leave no gap). */
export const SKYLINE_GAPS: readonly SkylineGap[] = [...SKYLINE_PLATFORMS]
  .sort((a, b) => a.x - b.x)
  .flatMap((roof, i, roofs) => {
    const next = roofs[i + 1];
    if (!next) return [];
    const fromX = roof.x + roof.width;
    const width = next.x - fromX;
    return width > 1e-6 ? [{ id: `${roof.id}-${next.id}`, fromX, toX: next.x, width: Math.round(width * 1000) / 1000 }] : [];
  });

/** The widest gap on the relay (the §6.1 signature leap). */
export const LONGEST_GAP: SkylineGap = SKYLINE_GAPS.reduce((a, b) => (b.width > a.width ? b : a));

/**
 * The gap the runner is leaping across right now: airborne with the body
 * centre between the two roof edges. Null on a roof or after a fall below
 * the roofline (a runner dropping into a gap is not mid-leap).
 */
export function gapLeapAt(player: { readonly x: number; readonly y: number; readonly grounded: boolean }): SkylineGap | null {
  if (player.grounded) return null;
  const gap = SKYLINE_GAPS.find((g) => player.x > g.fromX && player.x < g.toX);
  if (!gap) return null;
  const lowRoof = Math.min(...SKYLINE_PLATFORMS.filter((p) => p.x + p.width === gap.fromX || p.x === gap.toX).map((p) => p.y + p.height));
  return player.y >= lowRoof - 0.05 ? gap : null;
}

export interface GhostSample {
  readonly t: number;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly grounded: boolean;
}

/** Best-run ghost: samples the player each step; a finished run that beats the stored time replaces it. */
export function createRunGhost(sampleEvery = 2) {
  let current: GhostSample[] = [];
  let best: { readonly time: number; readonly samples: readonly GhostSample[] } | null = null;
  let tick = 0;
  return {
    record(state: GamePlatformerSnapshot): void {
      if (tick++ % sampleEvery !== 0) return;
      current.push({ t: state.time, x: state.player.x, y: state.player.y, vx: state.player.vx, vy: state.player.vy, grounded: state.player.grounded });
    },
    finish(time: number): boolean {
      const improved = best === null || time < best.time;
      if (improved) best = { time, samples: current };
      current = [];
      tick = 0;
      return improved;
    },
    restart(): void {
      current = [];
      tick = 0;
    },
    /** Ghost pose at run time `t` (linear between samples), or null with no best run. */
    at(t: number): GhostSample | null {
      if (!best || best.samples.length === 0) return null;
      const s = best.samples;
      if (t <= s[0]!.t) return s[0]!;
      if (t >= s[s.length - 1]!.t) return s[s.length - 1]!;
      let lo = 0;
      let hi = s.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (s[mid]!.t <= t) lo = mid;
        else hi = mid;
      }
      const a = s[lo]!;
      const b = s[hi]!;
      const u = (t - a.t) / Math.max(1e-6, b.t - a.t);
      return { t, x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, vx: a.vx, vy: a.vy, grounded: a.grounded };
    },
    get bestTime(): number | null {
      return best?.time ?? null;
    },
    get hasBest(): boolean {
      return best !== null;
    }
  };
}

export function createRunSim() {
  const kit = game.platformer(LEVEL);
  const flow = createSkylineFlow();
  const ghost = createRunGhost();
  let previous = kit.snapshot();
  let completedAt: number | null = null;

  return {
    /** One fixed step. Returns the new snapshot; its `events` are this step's events. */
    step(input: RunInput, dt = FIXED_STEP): GamePlatformerSnapshot {
      const next = kit.step(dt, input);
      flow.step(dt, previous, next);
      if (next.status !== "completed") ghost.record(next);
      if (completedAt === null && next.status === "completed") {
        completedAt = flow.snapshot().elapsedSeconds;
        ghost.finish(completedAt);
      }
      previous = next;
      return next;
    },
    reset(): GamePlatformerSnapshot {
      const state = kit.reset();
      flow.reset();
      ghost.restart();
      previous = state;
      completedAt = null;
      return state;
    },
    get state(): GamePlatformerSnapshot {
      return previous;
    },
    get flow(): SkylineFlowState {
      return flow.snapshot();
    },
    get completedAt(): number | null {
      return completedAt;
    },
    ghost
  };
}

export type RunSim = ReturnType<typeof createRunSim>;
export const HAZARD_IDS = SKYLINE_HAZARDS.map((h) => h.id);
