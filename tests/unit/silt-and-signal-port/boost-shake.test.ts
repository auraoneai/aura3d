import { describe, expect, it } from "vitest";
import type { AuraApp } from "@aura3d/engine";
import { autoplayPilot } from "../../../examples/silt-and-signal-port/autopilot";
import { createSiltPresenter, viewOf } from "../../../examples/silt-and-signal-port/presentation";
import { STEP, createSim, stepSim, type Input } from "../../../examples/silt-and-signal-port/sim";
import { BOOST_REST, buildWorld } from "../../../examples/silt-and-signal-port/world";

/** Flies chapter 0 in the real runtime; `shake` is how far the shown camera is from the same camera without its shake, in metres. */
function fly(dt: number, aspect: number, seconds: number, pilot: (sim: ReturnType<typeof createSim>, clock: number) => Input) {
  const anything: unknown = new Proxy(function () { /* any call or property */ }, { get: (_t, k) => (k === Symbol.toPrimitive ? () => 0 : k === "then" ? undefined : anything), apply: () => anything });
  const handle = (): unknown => { const h: unknown = new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : k === "position" ? [0, 0, 0] : () => h) }); return h; };
  let shown: readonly number[] = [0, 0, 0], owed = 0, boosting = false;
  const app = { nodes: { require: handle, get: handle }, camera: { setPose: (p: { position: readonly number[] }) => { shown = p.position; } }, effects: anything, post: anything } as unknown as AuraApp;
  const runtime = buildWorld(0, { look: "inked" }).bind(app), sim = createSim(0, 0), presenter = createSiltPresenter(() => sim), frames: { at: number; shake: number }[] = [], starts: number[] = [];
  for (let clock = 0; clock < seconds && !sim.state.completed && sim.state.pendingChapter === null; clock += dt) {
    for (owed += dt; owed >= STEP - 1e-9; owed -= STEP) { sim.state.scene = null; stepSim(sim, pilot(sim, clock), STEP); presenter.afterStep(); }
    if (sim.flight.boosting && !boosting) starts.push(clock);
    boosting = sim.flight.boosting;
    runtime.update(viewOf(sim, presenter.present(Math.min(1, Math.max(0, owed / STEP)), true)), dt, clock, aspect);
    const calm = runtime.steadyPose!()!.position;
    frames.push({ at: clock, shake: Math.hypot(...shown.map((v, i) => v - calm[i]!)) });
  }
  return { frames, starts };
}
const most = (frames: readonly { shake: number }[]): number => Math.max(...frames.map((f) => f.shake));

describe("Duneglide boost shake (flash safety)", () => {
  it.each([["16:9", 1 / 56.3, 16 / 9], ["16:9", 1 / 60, 16 / 9], ["390x844", 1 / 60, 390 / 844]] as const)("does not pile up while the boost cuts in and out (%s, frame time %d s)", (_name, dt, aspect) => {
    const { frames, starts } = fly(dt, aspect, 45, autoplayPilot);
    const busiest = Math.max(...starts.map((at) => starts.filter((s) => s >= at && s < at + 1).length));
    console.log("BOOST starts", starts.length, "busiest second", busiest, "largest shake", most(frames).toFixed(3), "m");
    // the control: this flight does flutter, and reached 0.28 m when every start shook the camera
    expect(busiest).toBeGreaterThan(10);
    // a ring and a boost at the same moment add up to 0.034 m
    expect(most(frames)).toBeLessThan(0.04);
  }, 60_000);

  it("still shakes for a boost after a pause", () => {
    const boostFrom = 3, again = boostFrom + 1 + BOOST_REST + 0.5;
    const { frames, starts } = fly(1 / 60, 16 / 9, again + 1, (_sim, clock) => ({ throttle: 1, steer: 0, lift: 0, brake: false, interact: false, boost: (clock >= boostFrom && clock < boostFrom + 1) || clock >= again }));
    expect(starts).toHaveLength(2);
    for (const at of starts) expect(most(frames.filter((f) => f.at >= at && f.at < at + 0.2))).toBeGreaterThan(0.001);
  }, 60_000);
});
