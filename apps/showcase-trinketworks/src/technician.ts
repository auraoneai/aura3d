import { COMMISSIONS, FAULT_RULES, faultOf } from "./commissions.js";
import type { InputCommand, WorkshopSimulation, WorkshopState } from "./simulation.js";

/**
 * A competent technician, not a privileged state manipulator. It reads only ordinary
 * state, queues one command at a time and waits a plausible tool-actuation interval.
 */
export class WorkshopTechnician {
  private cooldown = 0;
  public commandsIssued = 0;

  public constructor(private readonly simulation: WorkshopSimulation, private readonly actionFrames = 24) {}

  public step(): readonly InputCommand[] {
    if (this.cooldown > 0) { this.cooldown--; return []; }
    const state = this.simulation.state();
    const command = this.next(state);
    if (!command) return [];
    this.cooldown = this.actionFrames;
    this.commandsIssued++;
    return [command];
  }

  private next(state: WorkshopState): InputCommand | null {
    const spec = COMMISSIONS[state.commission]!;
    if (state.phase === "closed") return { type: "restartAll" };
    if (state.phase === "result") return { type: state.score?.passed ? "next" : "restart" };
    if (state.phase === "perform") return null;
    const uninspected = state.parts.findIndex((part) => !part.identified);
    if (uninspected >= 0) return { type: "inspect", part: uninspected };
    const part = state.parts.findIndex((candidate) => faultOf(candidate.damage) !== null);
    if (part >= 0) {
      const fault = faultOf(state.parts[part]!.damage)!;
      return { type: "tool", tool: FAULT_RULES[fault].tool, part };
    }
    if (state.finish === null) return { type: "finish", finish: spec.finish };
    if (state.phase === "restore") return { type: "fit" };
    const slot = state.gears.findIndex((gear) => gear.teeth === null);
    if (slot >= 0) return { type: "gear", slot, teeth: spec.solution[slot]! };
    const spacing = state.gears.findIndex((gear) => Math.abs(gear.spacingError) > 0.00001);
    if (spacing >= 0) return { type: "adjust", slot: spacing, control: "spacing", direction: state.gears[spacing]!.spacingError > 0 ? -1 : 1 };
    const alignment = state.gears.findIndex((gear) => Math.abs(gear.alignmentError) > 0.00001);
    if (alignment >= 0) return { type: "adjust", slot: alignment, control: "alignment", direction: state.gears[alignment]!.alignmentError > 0 ? -1 : 1 };
    if (state.wind < 0.8 - 1e-8) return { type: "wind" };
    return { type: "test" };
  }
}
