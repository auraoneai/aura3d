// Vault Breakers aiming autopilot (?autoplay=1): on a fixed seed the bot,
// driving only the flipper buttons and the plunger serve, clears all five
// banks, opens the vault and starts multiball inside the browser harness frame
// budget, deterministically, and the game still ends and loops.
import { describe, expect, it } from "vitest";
import { createTableSimulation } from "../../src/gameplay/table";
import { FlipperController } from "../../src/gameplay/flippers";
import { VaultFlow, type VaultGameEvent } from "../../src/gameplay/ball-flow";
import { AUTOPILOT_DEFAULT_SEED, VaultAutopilot } from "../../src/gameplay/autopilot";

/** tests/browser/retired17-gameplay-evidence.spec.ts maxFrames for vault-breakers. */
const HARNESS_FRAME_BUDGET = 14_400;

interface GameRun {
  readonly frame: number;
  readonly vaultOpenFrame: number;
  readonly multiballFrame: number;
  readonly gameOverFrame: number;
  readonly banks: number;
  readonly score: number;
  readonly shots: number;
  readonly types: ReadonlySet<string>;
}

/** Mirrors main.ts stepFrames: serve, autopilot flipper buttons, one fixed step. */
function playGame(flow: VaultFlow, flippers: FlipperController, bot: VaultAutopilot, sim: ReturnType<typeof createTableSimulation>): GameRun {
  const downTargets = new Set<string>();
  const types = new Set<string>();
  let vaultOpenFrame = -1;
  let multiballFrame = -1;
  let gameOverFrame = -1;
  let frame = 0;
  const record = (events: readonly VaultGameEvent[]): void => {
    for (const event of events) {
      types.add(event.type);
      if (event.type === "target-down") downTargets.add(event.id);
      if (event.type === "vault-open" && vaultOpenFrame < 0) vaultOpenFrame = frame;
      if (event.type === "multiball-start" && multiballFrame < 0) multiballFrame = frame;
      if (event.type === "game-over") gameOverFrame = frame;
    }
  };
  for (; frame < HARNESS_FRAME_BUDGET && flow.phase !== "game-over"; frame += 1) {
    if (flow.phase === "attract" || flow.phase === "await-serve") flow.serve(bot.serveCharge());
    record(flow.drainEvents());
    flippers.update(bot.update(sim, { downTargets, vaultOpen: flow.snapshot().vaultOpen }));
    record(flow.update(1));
  }
  const snap = flow.snapshot();
  return { frame, vaultOpenFrame, multiballFrame, gameOverFrame, banks: snap.banksDown, score: snap.score, shots: bot.shots.length, types };
}

function runSeeded(seed = AUTOPILOT_DEFAULT_SEED) {
  const sim = createTableSimulation();
  const flippers = new FlipperController(sim.flippers);
  const flow = new VaultFlow(flippers, sim);
  const bot = new VaultAutopilot(seed);
  return { sim, flippers, flow, bot, run: playGame(flow, flippers, bot, sim) };
}

describe("vault-breakers aiming autopilot reaches the signature moment", () => {
  it("opens the vault and starts multiball under the harness budget, deterministically, then ends and loops", () => {
    const first = runSeeded();
    const { run } = first;
    console.info(
      `[vault-breakers] aim autopilot: vault open at frame ${run.vaultOpenFrame}, multiball at frame ${run.multiballFrame}, ` +
        `game over at frame ${run.gameOverFrame} (budget ${HARNESS_FRAME_BUDGET}), banks ${run.banks}, shots ${run.shots}, score ${run.score}`
    );
    expect(run.banks).toBe(5);
    expect(run.vaultOpenFrame).toBeGreaterThan(0);
    expect(run.multiballFrame).toBeGreaterThan(run.vaultOpenFrame);
    expect(run.multiballFrame).toBeLessThan(HARNESS_FRAME_BUDGET);
    expect(run.types.has("jackpot")).toBe(true);
    // Aimed flipper shots, not a lucky serve alone.
    expect(run.shots).toBeGreaterThan(0);
    expect(first.flippers.activationCount).toBeGreaterThan(0);
    // The game still finishes inside the budget.
    expect(run.gameOverFrame).toBeGreaterThan(run.multiballFrame);
    expect(run.gameOverFrame).toBeLessThan(HARNESS_FRAME_BUDGET);

    // Deterministic: a fresh run on the same seed lands on the same frames and score.
    const again = runSeeded().run;
    expect(again.vaultOpenFrame).toBe(run.vaultOpenFrame);
    expect(again.multiballFrame).toBe(run.multiballFrame);
    expect(again.gameOverFrame).toBe(run.gameOverFrame);
    expect(again.score).toBe(run.score);

    // Loops: reset (as the autoplay harness restart does) and play a second game to game over.
    first.flow.reset();
    first.bot.reset();
    expect(first.flow.drainEvents().find((e) => e.type === "reset")).toEqual({ type: "reset", hashMatch: true });
    expect(first.flow.phase).toBe("attract");
    const loop = playGame(first.flow, first.flippers, first.bot, first.sim);
    console.info(`[vault-breakers] aim autopilot loop game: game over at frame ${loop.gameOverFrame}, banks ${loop.banks}, vault open ${loop.vaultOpenFrame}`);
    expect(loop.types.has("serve")).toBe(true);
    expect(loop.gameOverFrame).toBeGreaterThan(0);
    expect(loop.gameOverFrame).toBeLessThan(HARNESS_FRAME_BUDGET);
  });
});
