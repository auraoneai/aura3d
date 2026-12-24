import { describe, expect, it } from "vitest";
import { runProbe } from "../../../tools/agent-eval/c1/probes.mjs";

type Mode = "works" | "ignoresSpace" | "alwaysMisses" | "heightStuck" | "frozenSlab";
const W = 160;
const H = 90;
const SLAB = 40;

/** A stacker drawn into an RGBA frame: a slab slides over a tower at the centre; `start` is where in its swing it begins. */
function stackerPage(mode: Mode, start: number, period = 3000) {
  let clock = 0;
  let status = "playing";
  let height = 0;
  let score = 0;
  let width = SLAB;
  let tower = W / 2;
  const slabX = (): number => W / 2 + (mode === "frozenSlab" ? 55 : 55 * Math.sin(start + (clock / period) * Math.PI * 2));
  return {
    now: () => clock,
    state: async () => ({ status, score, height: mode === "heightStuck" ? 0 : height }),
    eval: async () => null,
    sleep: async (ms: number) => { clock += ms; },
    key: async (code: string) => {
      if (code === "KeyR") { status = "playing"; score = 0; height = 0; width = SLAB; tower = W / 2; }
      if (code !== "Space" || status !== "playing" || mode === "ignoresSpace") return;
      const overlap = mode === "alwaysMisses" ? 0 : width - Math.abs(slabX() - tower);
      if (overlap <= 0) { status = "lost"; return; }
      tower = (slabX() + tower) / 2;
      width = overlap;
      height += 1;
      score += 1;
    },
    clickCanvas: async () => true,
    clickText: async () => false,
    text: async () => `Score ${score}`,
    frame: async () => {
      clock += 40;
      const data = new Uint8Array(W * H * 4).fill(30);
      const box = (cx: number, w: number, y0: number, v: number): void => {
        for (let y = y0; y < y0 + 16; y += 1) for (let x = Math.max(0, Math.round(cx - w / 2)); x < Math.min(W, Math.round(cx + w / 2)); x += 1) data.fill(v, (y * W + x) * 4, (y * W + x) * 4 + 3);
      };
      box(tower, width, 60, 120);
      box(slabX(), width, 40, 220);
      return { width: W, height: H, data };
    },
    diff: () => 0
  };
}

async function dropStacks(mode: Mode, start: number, period?: number): Promise<{ checks: Record<string, boolean>; notes: Record<string, unknown> }> {
  const page = stackerPage(mode, start, period);
  const realNow = Date.now;
  Date.now = page.now;
  try {
    return (await runProbe("stacker", page)) as { checks: Record<string, boolean>; notes: Record<string, unknown> };
  } finally {
    Date.now = realNow;
  }
}

describe("stacker probe", () => {
  it("stacks a working game wherever in its swing the slab is when the probe starts", async () => {
    for (const period of [2000, 3000, 4500]) {
      for (let k = 0; k < 8; k += 1) expect((await dropStacks("works", (k / 8) * Math.PI * 2, period)).checks.dropStacks, `period ${period} start ${k}/8`).toBe(true);
    }
  });

  it("fails a game whose drop does nothing, always misses, never counts, or whose slab hangs beside the tower", async () => {
    for (const mode of ["ignoresSpace", "alwaysMisses", "heightStuck", "frozenSlab"] as const) expect((await dropStacks(mode, 0.7)).checks.dropStacks, mode).toBe(false);
  });
});
