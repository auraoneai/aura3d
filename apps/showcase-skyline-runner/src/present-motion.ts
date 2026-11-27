// 60 Hz sim drawn between its last two steps (M1): the runner and ghost
// positions blend by the leftover fraction; a respawn or reset (a jump over
// 2 m) shows the new step. Pure so the motion gate test drives the same blend.
import { createSnapshotInterpolator, mixNumber, type SnapshotInterpolator } from "@aura3d/engine/game";
import type { RunSim } from "./run-sim";

export interface Shown { readonly x: number; readonly y: number; readonly t: number }

export function shownOf(sim: RunSim): Shown {
  return { x: sim.state.player.x, y: sim.state.player.y, t: sim.state.time };
}

export function createRunnerPresenter(sim: RunSim): SnapshotInterpolator<Shown> {
  return createSnapshotInterpolator<Shown>({
    snapshot: () => shownOf(sim),
    blend: (a, b, t) => ({ x: mixNumber(a.x, b.x, t), y: mixNumber(a.y, b.y, t), t: mixNumber(a.t, b.t, t) }),
    snap: { distance: 2, position: (p) => [p.x, p.y, 0] }
  });
}
