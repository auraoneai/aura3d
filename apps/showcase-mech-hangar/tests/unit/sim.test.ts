import { describe, expect, it } from "vitest";
import {
  autopilotInput,
  createHangar,
  drainEvents,
  ENEMY_HULL,
  HERO_HULL,
  NO_INPUT,
  ratingFor,
  resetHangar,
  SEAT_SECONDS,
  SOCKET_ORDER,
  stepHangar,
  WALKOUT_SECONDS,
  type HangarState
} from "../../src/sim";

const runSteps = (s: HangarState, n: number, input = NO_INPUT): void => { for (let i = 0; i < n; i += 1) stepHangar(s, input); };
const confirm = { ...NO_INPUT, confirm: true };

function assemble(s: HangarState): void {
  while (s.seated.length < SOCKET_ORDER.length) {
    stepHangar(s, confirm);
    runSteps(s, Math.ceil(SEAT_SECONDS * 60) + 2);
  }
}

describe("mech hangar assembly", () => {
  it("seats sockets in order, one per confirm, after the crane lowers each part", () => {
    const s = createHangar();
    stepHangar(s, confirm);
    expect(s.seating?.socket).toBe("legs");
    stepHangar(s, confirm); // confirm while the crane is busy does nothing
    expect(s.seated).toEqual([]);
    runSteps(s, Math.ceil(SEAT_SECONDS * 60));
    expect(s.seated).toEqual(["legs"]);
    assemble(s);
    expect(s.seated).toEqual([...SOCKET_ORDER]);
    expect(s.phase).toBe("assemble");
    expect(s.events.map((e) => e.label)).toContain("assembled");
  });

  it("walks out and starts the duel after the final confirm", () => {
    const s = createHangar();
    assemble(s);
    stepHangar(s, confirm);
    expect(s.phase).toBe("walkout");
    runSteps(s, Math.ceil(WALKOUT_SECONDS * 60) + 2);
    expect(s.phase).toBe("duel");
  });
});

describe("mech hangar duel", () => {
  function inDuel(): HangarState {
    const s = createHangar();
    assemble(s);
    stepHangar(s, confirm);
    runSteps(s, Math.ceil(WALKOUT_SECONDS * 60) + 2);
    expect(s.phase).toBe("duel");
    drainEvents(s);
    return s;
  }

  it("hulls collide instead of passing through", () => {
    const s = inDuel();
    runSteps(s, 600, { ...NO_INPUT, right: true });
    expect(s.enemy.x - s.hero.x).toBeGreaterThanOrEqual(2.3 - 1e-9);
  });

  it("a strike in reach lands once per swing, a whiff does not", () => {
    const s = inDuel();
    stepHangar(s, { ...NO_INPUT, strike: true });
    runSteps(s, 60);
    expect(s.enemy.hull).toBe(ENEMY_HULL); // starts out of reach
    while (s.enemy.x - s.hero.x > 3.0) stepHangar(s, { ...NO_INPUT, right: true });
    const before = s.enemy.hull;
    s.enemyCooldown = 99;
    stepHangar(s, { ...NO_INPUT, strike: true });
    runSteps(s, 60);
    expect(before - s.enemy.hull).toBe(14);
  });

  it("guard reduces enemy damage", () => {
    const hit = (guard: boolean): number => {
      const s = inDuel();
      while (s.enemy.x - s.hero.x > 2.5) stepHangar(s, { ...NO_INPUT, right: true });
      s.enemyCooldown = 0;
      drainEvents(s);
      let landed = false;
      for (let i = 0; i < 120 && !landed; i += 1) {
        stepHangar(s, { ...NO_INPUT, guard });
        landed = drainEvents(s).some((e) => e.label.startsWith("enemy:"));
      }
      expect(landed).toBe(true);
      return HERO_HULL - s.hero.hull;
    };
    expect(hit(false)).toBe(11);
    expect(hit(true)).toBe(4);
  });

  it("losing all hull ends the duel as scrapped", () => {
    const s = inDuel();
    s.hero.hull = 1;
    while (s.phase === "duel") stepHangar(s, { ...NO_INPUT, right: true });
    expect(s.phase).toBe("rated");
    expect(s.rating).toBe("scrapped");
  });
});

describe("mech hangar rating, reset and autopilot", () => {
  it("rates by time and hull", () => {
    expect(ratingFor(20, 80)).toBe("S");
    expect(ratingFor(45, 40)).toBe("A");
    expect(ratingFor(70, 10)).toBe("B");
    expect(ratingFor(10, 0)).toBe("scrapped");
  });

  it("autopilot assembles, wins the duel and reaches results deterministically", () => {
    const run = () => {
      const s = createHangar();
      let n = 0;
      const events: string[] = [];
      while (s.phase !== "rated" && n < 20000) { stepHangar(s, autopilotInput(s)); n += 1; events.push(...drainEvents(s).map((e) => e.label)); }
      return { n, rating: s.rating, hero: s.hero.hull, enemy: s.enemy.hull, events };
    };
    const a = run();
    expect(a.rating).not.toBeNull();
    expect(a.enemy).toBe(0);
    expect(a.hero).toBeGreaterThan(0);
    expect(a.events).toContain("assembled");
    expect(a.events.filter((e) => e.startsWith("enemy:") && !e.includes("strike"))).not.toHaveLength(0); // the rival lands blows
    expect(a.n / 60).toBeLessThan(120); // a full round fits the autoplay budget
    expect(run()).toEqual(a);
  });

  it("reset restores an empty turntable in place and counts resets", () => {
    const s = createHangar();
    while (s.phase !== "rated") stepHangar(s, autopilotInput(s));
    const ref = s;
    resetHangar(s);
    expect(s).toBe(ref);
    expect(s.phase).toBe("assemble");
    expect(s.seated).toEqual([]);
    expect(s.hero.hull).toBe(HERO_HULL);
    expect(s.enemy.hull).toBe(ENEMY_HULL);
    expect(s.resets).toBe(1);
  });
});
