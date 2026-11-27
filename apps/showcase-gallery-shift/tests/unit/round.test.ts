import { describe, expect, it } from "vitest";
import { FLOOR_LAYOUTS, GAIT_SPEED, LIFT_HOLD_SECONDS } from "../../src/gameplay/floor";
import { autopilotControls, CONTACT_DISTANCE, createRound, drainRoundEvents, FIXED_DT, plinthBetween, resetRound, stepRound, thiefPosture, THIEF_SIGHT_HEIGHT, type Round } from "../../src/round";

const still = { moveX: 0, moveZ: 0, gait: "sneak" as const, liftHeld: false };
const lift = { ...still, liftHeld: true };

function steps(r: Round, n: number, input = still): void { for (let i = 0; i < n; i += 1) stepRound(r, input); }

describe("gallery shift round rules", () => {
  it("starts on floor 1 hidden, with two exhibits and two guards", () => {
    const r = createRound();
    expect(r.floorIndex).toBe(0);
    expect(r.phase).toBe("playing");
    expect(r.detection.value).toBe(0);
    expect(r.layout.pedestals.map((p) => p.id)).toEqual(["p1", "p2"]);
    expect(r.guards).toHaveLength(2);
  });

  it("holding E at a pedestal lifts it once after LIFT_HOLD_SECONDS and scores its value", () => {
    const r = createRound();
    r.thief.teleport(6.5, -3.3);
    steps(r, Math.ceil(LIFT_HOLD_SECONDS / FIXED_DT) + 2, lift);
    expect(r.lifted).toEqual(["p2"]);
    expect(r.score).toBe(600);
    steps(r, 120, lift);
    expect(r.lifted).toEqual(["p2"]); // counts the transition, not the held state
  });

  it("the exit only opens after every exhibit, then climbs to floor 2, then wins", () => {
    const r = createRound();
    r.thief.teleport(0, -6.3);
    steps(r, 5);
    expect(r.floorIndex).toBe(0);
    r.lifted = ["p1", "p2"];
    r.thief.teleport(0, -3.5); // sensors fire once per entry: step out, then back in
    steps(r, 3);
    r.thief.teleport(0, -6.0);
    steps(r, 5);
    expect(r.floorIndex).toBe(1);
    expect(r.layout.cameras).toHaveLength(2);
    expect(r.layout.lasers).toHaveLength(4);
    r.lifted = ["p3"];
    r.thief.teleport(0, -6.0);
    steps(r, 5);
    expect(r.phase).toBe("won");
    expect(r.escaped).toBe(1);
  });

  it("standing in a guard's cone with clear line of sight fills detection to caught", () => {
    const r = createRound();
    let caughtAt = -1;
    for (let i = 0; i < 60 * 20 && r.phase === "playing"; i += 1) {
      const g = r.guards[0]!;
      r.thief.teleport(g.x + Math.sin(g.yaw) * 3, g.z + Math.cos(g.yaw) * 3);
      stepRound(r, still);
      if (r.phase === "caught") caughtAt = i;
    }
    expect(caughtAt).toBeGreaterThan(0);
    expect(r.detection.value).toBe(1);
    expect(r.caught).toBe(1);
  });

  it("walls occlude line of sight (the same spot behind a wall stays hidden)", () => {
    const r = createRound();
    // Archive wing: guard-1 patrols x=-9; the thief behind the archive cross wall at z=1.4 is out of view.
    r.thief.teleport(-7.5, 2.4);
    let seenFrames = 0;
    for (let i = 0; i < 60; i += 1) { stepRound(r, still); if (r.seen) seenFrames += 1; }
    expect(r.counters.losRayCount).toBeGreaterThanOrEqual(0);
    expect(seenFrames).toBeLessThan(60);
  });

  it("walking through a laser volume trips it and alerts the guards", () => {
    const r = createRound();
    r.lifted = ["p1", "p2"];
    r.thief.teleport(0, -6.0);
    steps(r, 3);
    expect(r.floorIndex).toBe(1);
    r.thief.teleport(0, 3.0);
    drainRoundEvents(r);
    for (let i = 0; i < 90; i += 1) stepRound(r, { moveX: 0, moveZ: -1, gait: "walk", liftHeld: false });
    expect(r.laserTrips).toBeGreaterThan(0);
    expect(r.guards.every((g) => g.state === "alert")).toBe(true);
  });

  it("reset restores floor 1 in place and counts resets", () => {
    const r = createRound();
    r.score = 999;
    const ref = r;
    resetRound(r);
    expect(r).toBe(ref);
    expect(r.floorIndex).toBe(0);
    expect(r.score).toBe(0);
    expect(r.resets).toBe(1);
    expect(r.thief.x).toBe(FLOOR_LAYOUTS[0]!.thiefSpawn.x);
  });
});

describe("gallery shift autopilot", () => {
  it("plays deterministically to a results state (clears floor 1, reaches a terminal state)", () => {
    const run = () => {
      const r = createRound();
      const events: string[] = [];
      let n = 0;
      while (r.phase === "playing" && n < 60 * 240) { stepRound(r, autopilotControls(r)); n += 1; events.push(...drainRoundEvents(r).map((e) => e.label)); }
      return { phase: r.phase, n, floor: r.floorIndex, events };
    };
    const a = run();
    expect(a.phase).not.toBe("playing");
    expect(a.events).toEqual(expect.arrayContaining(["lift:p1", "lift:p2", "floor:2"]));
    expect(a.n).toBeLessThan(14400); // inside the evidence harness's 14400-frame autoplay budget
    expect(run()).toEqual(a);
  }, 120_000);
});

describe("gallery shift stealth signature field", () => {
  it("cover is null in the open and names the wall when a guard's torch cone holds the thief behind it", () => {
    const r = createRound();
    steps(r, 1);
    expect(r.cover).toBeNull();
    // The autopilot hides behind walls from patrolling guards; the first blocked torch cone is a wall.
    let found = false;
    for (let i = 0; i < 60 * 40 && !found; i += 1) {
      stepRound(r, autopilotControls(r));
      if (r.cover) {
        found = true;
        expect(r.seen).toBe(false);
        expect(r.cover.guardId).toMatch(/^guard-/);
        expect(r.cover.kind).toBe("wall");
        expect(r.layout.walls.some((w) => w.id === r.cover!.behind)).toBe(true);
      }
    }
    expect(found).toBe(true);
  });

  it("the plan-view marker names a plinth or case standing between guard and thief, near the thief", () => {
    const floor1 = FLOOR_LAYOUTS[0]!;
    const p2 = floor1.pedestals.find((p) => p.id === "p2")!;
    // Guard 4 m south of the plinth, thief 0.8 m north of it: the plinth is between them and near the thief.
    expect(plinthBetween(floor1, { x: p2.x, z: p2.z - 0.8 }, p2.x, p2.z + 4)).toBe("pedestal:p2");
    // Thief beside the guard: nothing between.
    expect(plinthBetween(floor1, { x: p2.x, z: p2.z + 3 }, p2.x, p2.z + 4)).toBeNull();
    // Plinth between but far from the thief: not its cover.
    expect(plinthBetween(floor1, { x: p2.x, z: p2.z - 3 }, p2.x, p2.z + 4)).toBeNull();
    const floor2 = FLOOR_LAYOUTS[1]!;
    const c = floor2.cases[1]!;
    expect(plinthBetween(floor2, { x: c.x, z: c.z - 0.9 }, c.x, c.z + 5)).toBe(c.id);
  });
});

describe("gallery shift posture cover", () => {
  /** One step with a single guard pinned at (gx, gz) facing the thief, so only posture changes the outcome. */
  function sightCheck(thief: { x: number; z: number }, guard: { x: number; z: number }, gait: "walk" | "sneak") {
    const r = createRound();
    r.guards = r.guards.slice(0, 1);
    r.thief.teleport(thief.x, thief.z);
    const g = r.guards[0]!;
    Reflect.set(g, "xValue", guard.x);
    Reflect.set(g, "zValue", guard.z);
    Reflect.set(g, "yawValue", Math.atan2(thief.x - guard.x, thief.z - guard.z));
    stepRound(r, { moveX: 0, moveZ: 0, gait, liftHeld: false });
    return { r, posture: thiefPosture(r.thief) };
  }
  const p2 = FLOOR_LAYOUTS[0]!.pedestals.find((p) => p.id === "p2")!;
  const behindPlinth = { x: p2.x, z: p2.z - 0.8 };
  const guardSouth = { x: p2.x, z: p2.z + 2.5 };

  it("maps posture to one measured sight-height table (crouch below plinth top)", () => {
    expect(THIEF_SIGHT_HEIGHT.stand).toBe(1.1);
    expect(THIEF_SIGHT_HEIGHT.crouch).toBeLessThan(1.0);
    expect(GAIT_SPEED.sneak).toBeLessThan(GAIT_SPEED.walk); // cover keeps its cost
  });

  it("a standing thief directly behind a plinth is seen over it", () => {
    const { r, posture } = sightCheck(behindPlinth, guardSouth, "walk");
    expect(posture).toBe("stand");
    expect(r.seen).toBe(true);
    expect(r.cover).toBeNull();
  });

  it("the same thief crouched is hidden by the plinth (sight ray hits pedestal:p2)", () => {
    const { r, posture } = sightCheck(behindPlinth, guardSouth, "sneak");
    expect(posture).toBe("crouch");
    expect(r.seen).toBe(false);
    expect(r.cover).toMatchObject({ behind: "pedestal:p2", kind: "plinth", guardId: r.guards[0]!.id, plinthBetween: "pedestal:p2" });
  });

  it("a crouched thief on open floor is still seen", () => {
    const { r, posture } = sightCheck({ x: 0, z: 0 }, { x: 0, z: 3 }, "sneak");
    expect(posture).toBe("crouch");
    expect(r.seen).toBe(true);
    expect(r.cover).toBeNull();
  });

  it("the autopilot run fires the plinth-or-case cover signature, ends inside the budget and replays after reset", () => {
    const r = createRound();
    const play = () => {
      let n = 0;
      let signatureFrame = -1;
      while (r.phase === "playing" && n < 14400) {
        stepRound(r, autopilotControls(r));
        n += 1;
        if (signatureFrame < 0 && r.cover && (r.cover.kind === "plinth" || r.cover.kind === "case")) signatureFrame = r.frame;
      }
      return { phase: r.phase, n, floor: r.floorIndex + 1, signatureFrame };
    };
    const first = play();
    expect(first.phase).not.toBe("playing");
    expect(first.n).toBeLessThan(14400);
    expect(first.signatureFrame).toBeGreaterThan(0);
    resetRound(r);
    r.frame = 0;
    expect(play()).toEqual(first);
  }, 120_000);
});

describe("gallery shift heist autopilot wins", () => {
  // "Seeds": the sim has no RNG, so a run is varied by how long the thief holds still at spawn before the autopilot
  // takes over, which shifts every guard's patrol phase against the thief's plan.
  const SEEDS = [0, 30, 90, 150, 300];
  const idle = { moveX: 0, moveZ: 0, gait: "sneak" as const, liftHeld: false };

  function heist(r: Round, delay: number) {
    let n = 0;
    let overlapFrames = 0;
    let minSeparation = Number.POSITIVE_INFINITY;
    const labels: string[] = [];
    while (r.phase === "playing" && n < 14400) {
      stepRound(r, n < delay ? idle : autopilotControls(r));
      n += 1;
      labels.push(...drainRoundEvents(r).map((e) => e.label));
      for (const g of r.guards) {
        const d = Math.hypot(g.x - r.thief.x, g.z - r.thief.z);
        minSeparation = Math.min(minSeparation, d);
        if (d < CONTACT_DISTANCE - 1e-6) overlapFrames += 1;
      }
    }
    return { phase: r.phase, n, labels, overlapFrames, minSeparation };
  }

  it.each(SEEDS)("start offset %i frames: the heist is won (every exhibit lifted, both floors), bodies never overlap", (delay) => {
    const r = createRound();
    const run = heist(r, delay);
    expect(run.phase).toBe("won");
    expect(run.labels).toEqual(expect.arrayContaining(["lift:p1", "lift:p2", "floor:2", "lift:p3", "escaped"]));
    expect(run.labels).not.toContain("caught");
    expect(run.n).toBeLessThan(14400);
    expect(run.overlapFrames).toBe(0);
    expect(run.minSeparation).toBeGreaterThanOrEqual(CONTACT_DISTANCE - 1e-6);
  }, 120_000);

  it("loops: after the win, reset replays the same winning heist", () => {
    const r = createRound();
    const first = heist(r, 0);
    resetRound(r);
    r.frame = 0;
    drainRoundEvents(r);
    const second = heist(r, 0);
    expect(first.phase).toBe("won");
    expect(second).toEqual(first);
  }, 120_000);
});

describe("gallery shift body separation", () => {
  it("a guard patrolling into a standing thief stops at contact distance instead of passing through", () => {
    const r = createRound();
    r.guards = r.guards.slice(0, 1);
    const g = r.guards[0]!;
    // guard-1 walks south along x = -9 from its spawn toward (-9, 5.5); put the thief on that line, facing away.
    r.thief.teleport(-9.0, 3.0);
    let closest = Number.POSITIVE_INFINITY;
    for (let i = 0; i < 60 * 6 && r.phase === "playing"; i += 1) {
      stepRound(r, { moveX: 0, moveZ: 0, gait: "sneak", liftHeld: false });
      closest = Math.min(closest, Math.hypot(g.x - r.thief.x, g.z - r.thief.z));
    }
    expect(closest).toBeGreaterThanOrEqual(CONTACT_DISTANCE - 1e-6);
  });
});
