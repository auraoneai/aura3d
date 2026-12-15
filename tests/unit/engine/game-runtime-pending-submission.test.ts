import { describe, expect, it } from "vitest";
import { createGameAppRuntime } from "../../../packages/engine/src/agent-api/GameAppRuntime";
import { registerFrameSubmissionPending } from "../../../packages/engine/src/agent-api/app/frameSubmissionState";
import type { AuraAppFrameCallback, AuraAppHandle } from "../../../packages/engine/src/agent-api/AuraAppHandle";

// 6.0.0 gate: Tidebound warms its rig with app.stepAsync() after game.start(). The game runtime's rAF loop then called
// app.advance() while that submission was pending, and advance() threw from the loop's frame emitter on every frame.
describe("game runtime loop frames while an app frame submission is pending", () => {
  function harness() {
    const state = { frame: 0, time: 0, paused: false, pending: false, advances: 0, steps: 0 };
    let callback: AuraAppFrameCallback | undefined;
    const guard = () => { if (state.pending) throw new Error("Aura3D frame submission is pending; await stepAsync() before synchronous mutation."); };
    const app = {
      runtime: state,
      onFrame(listener: AuraAppFrameCallback) { callback = listener; return () => { callback = undefined; }; },
      advance(dt: number) { guard(); state.advances += 1; state.time += dt; },
      step(dt: number) {
        guard(); state.steps += 1; state.time += dt; state.frame += 1;
        callback?.({ dt, fixedDt: 1 / 60, time: state.time, frame: state.frame, alpha: 0, paused: false, source: "manual", substep: 1, substeps: 1 });
      },
      pause() { state.paused = true; },
      resume() { state.paused = false; },
      evidence() { return {}; },
      dispose() {}
    } as unknown as AuraAppHandle;
    registerFrameSubmissionPending(app, () => state.pending);
    let raf: ((time: number) => void) | undefined;
    const runtime = createGameAppRuntime(app, {
      autoStart: false,
      loop: { fixedDt: 1 / 60, requestFrame: (cb) => { raf = cb; return 1; }, cancelFrame: () => { raf = undefined; } }
    });
    let now = 1000;
    const tick = () => { const cb = raf; raf = undefined; now += 1000 / 60; cb?.(now); };
    return { runtime, state, tick };
  }

  it("skips loop frames during a pending stepAsync and resumes once it settles", () => {
    const { runtime, state, tick } = harness();
    runtime.start();
    tick();
    tick();
    const presented = state.steps;
    expect(presented).toBeGreaterThan(0);
    state.pending = true;
    expect(() => { tick(); tick(); tick(); }).not.toThrow();
    expect(state.steps).toBe(presented);
    state.pending = false;
    tick();
    tick();
    expect(state.steps).toBeGreaterThan(presented);
    runtime.dispose();
  });
});
