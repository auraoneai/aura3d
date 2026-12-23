import { createAutoplayHarness } from "@aura3d/engine/game";
import { COMMISSIONS } from "./commissions";
import { CounterweightGame, FIXED_DT, STATIONS, type GameCommand, type GameSnapshot } from "./sim";

export interface BotFrame { readonly command: GameCommand | null }

/** Uses normal editing and launch commands, never a privileged simulation shortcut. */
export class CounterweightBot {
  private action = 0;
  private cooldown = 0;
  private commission = -1;
  public reset(): void { this.action = 0; this.cooldown = 0; }
  public step(state: GameSnapshot): BotFrame {
    if (this.commission !== state.commissionIndex) { this.commission = state.commissionIndex; this.reset(); }
    if (state.status === "running" || state.status === "won" || state.status.startsWith("failed")) return { command: null };
    this.cooldown += 1;
    if (this.cooldown < 18) return { command: null };
    this.cooldown = 0;
    const solution = state.commission.solution;
    const parts = STATIONS.flatMap((station) => {
      const solved = solution[station];
      const actions: GameCommand[] = [{ type: "place", station, piece: solved.piece, setting: 1 }];
      for (let notch = 2; notch <= solved.setting; notch += 1) actions.push({ type: "place", station, piece: solved.piece, setting: notch });
      return actions;
    });
    if (this.action < parts.length) {
      const command = parts[this.action]!;
      this.action += 1;
      return { command };
    }
    this.action += 1;
    return { command: { type: "launch" } };
  }
}

export interface AutoplayReport {
  readonly completed: readonly number[];
  readonly totalScore: number;
  readonly trials: number;
  readonly commands: number;
  readonly steps: number;
  readonly restarts: number;
  readonly trace: readonly string[];
  readonly campaignWon: boolean;
}

/** Headless proof of the same harness and command path mounted by main.ts. */
export function runAutoplay(maxSeconds = 150): AutoplayReport {
  let game = new CounterweightGame();
  const bot = new CounterweightBot();
  let commands = 0;
  let steps = 0;
  let victory: GameSnapshot | null = null;
  const trace: string[] = [];
  const harness = createAutoplayHarness<BotFrame>({
    bot: { step: () => bot.step(game.snapshot()) },
    isFinished: () => game.snapshot().campaignWon,
    restartDelay: 3,
    onRestart: () => { game = new CounterweightGame(); bot.reset(); }
  });
  const cap = Math.ceil(maxSeconds / FIXED_DT);
  for (; steps < cap && harness.diag().restarts === 0; steps += 1) {
    const frame = harness.step(FIXED_DT);
    if (frame?.command) { game.command(frame.command); commands += 1; }
    const before = game.snapshot();
    const after = game.step();
    if (after.status === "won" && before.status !== "won") trace.push(`${after.commissionIndex}:${after.trials}:${after.score}`);
    if (after.campaignWon && !victory) victory = after;
    if (after.status === "won" && after.commissionIndex < COMMISSIONS.length - 1) game.command({ type: "next" });
    harness.tick(FIXED_DT);
  }
  const state = victory ?? game.snapshot();
  return { completed: state.completed, totalScore: state.totalScore, trials: state.trials, commands, steps, restarts: harness.diag().restarts, trace, campaignWon: state.campaignWon };
}
