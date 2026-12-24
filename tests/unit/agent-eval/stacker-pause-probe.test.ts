import { describe, expect, it } from "vitest";
import { runProbe } from "../../../tools/agent-eval/c1/probes.mjs";

const W = 320;
const H = 180;
interface Game {
  /** Slab speed while paused, as a share of its normal speed. */
  readonly pausedSpeed?: number;
  /** The slab trembles in place while paused. */
  readonly tremble?: boolean;
  /** Every frame's pixels differ by a level or two, as with per-frame dithering. */
  readonly dither?: boolean;
  /** How long the screen lags behind the game's state, in ms. */
  readonly lag?: number;
  readonly overlay?: "fade" | "blink";
  /** A clock drawn over the picture above the slab, that also runs while paused. */
  readonly clock?: boolean;
  readonly hidden?: boolean;
  /** The picture gets a little brighter once, 2.5 s after the pause (a late quality step). */
  readonly lateRedraw?: boolean;
}

async function followup(game: Game, start = 0): Promise<{ checks: Record<string, boolean>; notes: Record<string, any> }> {
  let clock = 0;
  let paused = false;
  let canvasOnly = false;
  let shots = 0;
  let pausedAt = 0;
  let travelled = start;
  const path: [number, number][] = [[0, start]];
  const advance = (ms: number): void => {
    for (let left = ms; left > 0; left -= 5) {
      const step = Math.min(5, left);
      clock += step;
      travelled += step * (paused ? game.pausedSpeed ?? 0 : 1);
      path.push([clock, travelled]);
    }
  };
  const shown = (): number => { let at = path[0]![1]; for (const [t, p] of path) if (t <= clock - (game.lag ?? 0)) at = p; return at; };
  const page = {
    state: async () => ({ status: "playing", score: 0, height: 0, paused }),
    eval: async (code: string) => { canvasOnly = code.includes("createElement"); return true; },
    sleep: async (ms: number) => { advance(ms); },
    key: async (code: string) => { if (code === "KeyP") { paused = !paused; pausedAt = clock; } },
    clickCanvas: async () => true,
    clickText: async () => false,
    text: async () => (paused ? "Score 0 Paused" : "Score 0"),
    frame: async () => {
      advance(40);
      const data = new Uint8Array(W * H * 4).fill(40);
      const box = (cx: number, w: number, y0: number, h: number, v: number): void => {
        for (let y = y0; y < y0 + h; y += 1) for (let x = Math.max(0, Math.round(cx - w / 2)); x < Math.min(W, Math.round(cx + w / 2)); x += 1) data.fill(v, (y * W + x) * 4, (y * W + x) * 4 + 3);
      };
      box(W / 2, 90, 110, 30, 120);
      if (!game.hidden) box(W / 2 + 90 * Math.sin((shown() / 3000) * Math.PI * 2) + (paused && game.tremble ? 4 * Math.sin(clock / 130) : 0), 90, 80, 30, 220);
      if (game.clock && !canvasOnly) box(20 + ((clock / 50) % 12) * 6, 16, 4, 20, 250);
      if (paused && !canvasOnly && game.overlay === "blink" && Math.floor(clock / 400) % 2) box(W / 2, 100, 84, 22, 255);
      if (paused && !canvasOnly && game.overlay === "fade") { const k = 1 - 0.7 * Math.min(1, (clock - pausedAt) / 900); for (let i = 0; i < data.length; i += 1) data[i] = Math.round(data[i]! * k); }
      if (paused && game.lateRedraw && clock - pausedAt > 2500) for (let i = 0; i < data.length; i += 1) data[i] = Math.min(255, data[i]! + 14);
      shots += 1;
      if (game.dither) for (let i = 0; i < data.length; i += 1) data[i] = Math.min(255, data[i]! + ((i * 7 + shots * 13) % 3));
      return { width: W, height: H, data };
    },
    diff: () => 0
  };
  const realNow = Date.now;
  Date.now = () => clock;
  try { return (await runProbe("stacker-followup", page)) as any; } finally { Date.now = realNow; }
}

describe("stacker follow-up: pausedFreezesSlab", () => {
  it("passes a game that stands still, whatever else the picture does", async () => {
    for (const game of [{}, { dither: true }, { lag: 60 }, { overlay: "fade" }, { overlay: "blink" }, { clock: true }, { lateRedraw: true }, { lag: 60, clock: true, overlay: "fade" }] as Game[]) {
      for (let k = 0; k < 6; k += 1) expect((await followup(game, k * 500)).checks.pausedFreezesSlab, `${JSON.stringify(game)} start ${k}`).toBe(true);
    }
  });

  it("fails a game whose slab moves while paused, also slowly, trembling in place, under an overlay or beside a clock", async () => {
    for (const game of [{ pausedSpeed: 1 }, { pausedSpeed: 0.1 }, { tremble: true }, { tremble: true, dither: true, overlay: "blink" }, { pausedSpeed: 1, overlay: "fade" }, { pausedSpeed: 1, overlay: "blink" }, { pausedSpeed: 0.3, clock: true }] as Game[]) {
      for (let k = 0; k < 6; k += 1) expect((await followup(game, k * 500)).checks.pausedFreezesSlab, `${JSON.stringify(game)} start ${k}`).toBe(false);
    }
  });

  it("does not credit a slab it never saw sliding", async () => {
    expect((await followup({ hidden: true })).checks.pausedFreezesSlab).toBe(false);
  });
});
