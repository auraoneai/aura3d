import { describe, expect, it } from "vitest";
import type { AuraApp } from "@aura3d/engine";
import { autoplayPilot } from "../../../examples/silt-and-signal-port/autopilot";
import { createSiltPresenter, viewOf } from "../../../examples/silt-and-signal-port/presentation";
import { STEP, createSim, stepSim } from "../../../examples/silt-and-signal-port/sim";
import { buildWorld, type SteadyPose } from "../../../examples/silt-and-signal-port/world";
import { MotionComfort, SHORT_SMEAR, screenSpeed, type ComfortPose } from "../../../examples/shared/motion-comfort";

/** Spots of the picture (u, v, depth) whose smear is watched. */
const SPOTS = [0.1, 0.3, 0.6, 0.7, 0.8, 0.9].flatMap((u) => [0.35, 0.45, 0.55, 0.65].flatMap((v) => [15, 25, 40, 80].map((z) => [u, v, z] as const)));
const smooth = (a: number, b: number, v: number): number => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Flies chapter 0 hands-free in the real runtime; returns the most often one spot's smear switched on or off within a second. */
function switches(dt: number) {
  const anything: unknown = new Proxy(function () { /* any call or property */ }, { get: (_t, k) => (k === Symbol.toPrimitive ? () => 0 : k === "then" ? undefined : anything), apply: () => anything });
  const handle = (): unknown => { const h: unknown = new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : k === "position" ? [0, 0, 0] : () => h) }); return h; };
  let shaken: ComfortPose | null = null, steady: SteadyPose | null = null, clock = 0, owed = 0;
  const app = { nodes: { require: handle, get: handle }, camera: { setPose: (p: ComfortPose) => { shaken = p; } }, effects: anything, post: anything } as unknown as AuraApp;
  const runtime = buildWorld(0, { look: "inked" }).bind(app), sim = createSim(0, 0), presenter = createSiltPresenter(() => sim);
  const smear = (pose: () => ComfortPose) => new MotionComfort({ camera: { presented: pose }, post: { addPostPass: () => () => undefined, setPassUniform: () => undefined } }, { strength: SHORT_SMEAR });
  const watched = [smear(() => shaken!), smear(() => steady!)].map((comfort) => ({ comfort, on: SPOTS.map(() => false), at: SPOTS.map(() => [] as number[]), most: 0 }));
  let apart = 0;
  for (; clock < 45 && !sim.state.completed && sim.state.pendingChapter === null; clock += dt) {
    for (owed += dt; owed >= STEP - 1e-9; owed -= STEP) { sim.state.scene = null; stepSim(sim, autoplayPilot(sim), STEP); presenter.afterStep(); }
    // hard knocks for two seconds: the boost no longer shakes the camera enough to test this
    if (clock >= 37 && clock < 39 && Math.floor(clock / 0.2) !== Math.floor((clock - dt) / 0.2)) runtime.shake(1);
    runtime.update(viewOf(sim, presenter.present(Math.min(1, Math.max(0, owed / STEP)), true)), dt, clock, 16 / 9);
    steady = runtime.steadyPose!();
    apart = Math.max(apart, Math.hypot(...shaken!.position.map((v, i) => v - steady!.position[i]!)));
    for (const w of watched) {
      w.comfort.update(dt, 16 / 9, null);
      SPOTS.forEach(([u, v, z], i) => {
        const fade = smooth(SHORT_SMEAR.from, SHORT_SMEAR.full, screenSpeed(w.comfort.uniforms, u, v, z));
        if (w.on[i] ? fade > 0.35 : fade < 0.65) return;
        w.on[i] = !w.on[i];
        const at = w.at[i]!;
        at.push(clock);
        while (at[0]! < clock - 1) at.shift();
        w.most = Math.max(w.most, at.length);
      });
    }
  }
  for (const w of watched) w.comfort.dispose();
  return { shaken: watched[0]!.most, steady: watched[1]!.most, apart };
}

describe("Duneglide motion smear under camera shake (flash safety)", () => {
  it.each([1 / 60, 1 / 53.3])("does not switch on and off with the shake (frame time %d s)", (dt) => {
    const most = switches(dt);
    console.log("SMEAR switches of one spot in a second: shaken pose", most.shaken, "steady pose", most.steady, "largest shake", most.apart.toFixed(2), "m");
    // the control: the knocks do shake hard enough to flip a smear that follows them
    expect(most.shaken).toBeGreaterThan(6);
    expect(most.steady).toBeLessThanOrEqual(3);
  }, 120_000);
});
