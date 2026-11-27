// The duel reads as a fight and stays alive between strikes: the autopilot duel is a series of exchanges with
// footwork between them, and the drawn mech pose (idle servo over the interpolated sim clock) advances with dt while
// both mechs stand between strikes.
import { describe, expect, it } from "vitest";
import { createHangarPresenter, idleServo, pitCraneX } from "../../src/present-motion";
import { autopilotInput, createHangar, drainEvents, stepHangar, type HangarState } from "../../src/sim";

function toDuel(): HangarState {
  const s = createHangar();
  while (s.phase !== "duel") stepHangar(s, autopilotInput(s));
  drainEvents(s);
  return s;
}

describe("mech hangar duel exchanges", () => {
  it("the autopilot duel (deterministic) is several exchanges with footwork between them", () => {
    const run = () => {
      const s = toDuel();
      const labels: string[] = [];
      let backSteps = 0;
      let prevHero = s.hero.x;
      while (s.phase === "duel") {
        stepHangar(s, autopilotInput(s));
        labels.push(...drainEvents(s).map((e) => e.label));
        if (s.hero.x < prevHero - 1e-6 && s.hero.sinceHit > 0.3) backSteps += 1;
        prevHero = s.hero.x;
      }
      return { labels, backSteps, duel: s.duelTime };
    };
    const a = run();
    const heroStrikes = a.labels.filter((l) => l === "hero:strike").length;
    const enemyStrikes = a.labels.filter((l) => l === "enemy:strike").length;
    expect(heroStrikes).toBeGreaterThanOrEqual(6);
    expect(enemyStrikes).toBeGreaterThanOrEqual(5);
    expect(a.backSteps).toBeGreaterThan(30); // the hero gives ground between swings (frames stepping back)
    expect(a.duel).toBeGreaterThan(8);
    expect(run()).toEqual(a);
  });
});

describe("mech hangar presentation between strikes", () => {
  it("the drawn mech pose advances with dt while both mechs stand between strikes", () => {
    const s = toDuel();
    const presenter = createHangarPresenter(s);
    // Advance to a beat between strikes: neither mech is winding up, swinging or recovering.
    let guard = 0;
    for (;;) {
      stepHangar(s, autopilotInput(s));
      presenter.afterStep();
      if (s.hero.stage === "idle" && s.enemy.stage === "idle" && s.duelTime > 1) break;
      if (++guard > 6000) throw new Error("no beat between strikes in the duel");
    }
    // No new sim step: drawing across the step interval still moves the pose with the blended clock.
    const a = presenter.present(0);
    const b = presenter.present(1);
    expect(b.time - a.time).toBeCloseTo(1 / 60, 6);
    const sa = idleServo(a.time, 0);
    const sb = idleServo(b.time, 0);
    const delta = Math.abs(sb.torsoYaw - sa.torsoYaw) + Math.abs(sb.armPitch - sa.armPitch) + Math.abs(sb.shiftX - sa.shiftX);
    expect(delta).toBeGreaterThan(1e-4);
    // Over a 50 ms burst interval the servo and the pit crane both travel visibly but stay restrained (§4.2.7).
    let maxYaw = 0;
    let maxShift = 0;
    for (let t = 0; t < 20; t += 0.05) {
      const p = idleServo(t, 0);
      maxYaw = Math.max(maxYaw, Math.abs(p.torsoYaw));
      maxShift = Math.max(maxShift, Math.abs(p.shiftX), Math.abs(p.settleY));
      expect(Math.abs(idleServo(t + 0.05, 0).armPitch - p.armPitch) + Math.abs(pitCraneX(t + 0.05, 0, 3.6) - pitCraneX(t, 0, 3.6))).toBeGreaterThan(1e-3);
    }
    expect(maxYaw).toBeLessThan((4 * Math.PI) / 180);
    expect(maxShift).toBeLessThanOrEqual(0.03 + 1e-9);
  });
});
