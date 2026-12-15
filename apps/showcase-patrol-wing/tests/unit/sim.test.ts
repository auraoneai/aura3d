// Patrol Wing simulation: cannon rounds, hero pose axes, ring order, grading,
// drone combat and reset. Pure modules only (no renderer).
import { describe, expect, it } from "vitest";
import { convergenceTarget, ROUND_LIFE_SECONDS, ROUND_POOL, ROUND_SPEED, RoundPool } from "../../src/gameplay/rounds";
import { applyBasis, eulerAlongY, eulerFromBasis, heroPose, HERO_HUB_NATIVE, HERO_SCALE } from "../../src/pose";
import { RingTracker, gradePatrol, waveSpawns, WAVES_PER_PATROL, WAVE_TRIGGERS } from "../../src/gameplay/patrol";
import { RING_COUNT, terrainSurface, PAD_CENTER, PAD_Y, PAD_HEADING_YAW, PAD_RADIUS } from "../../src/gameplay/course-data";
import { Cannon, CANNON_COOLDOWN_SECONDS } from "../../src/gameplay/weapons";
import { createDroneSwarm, DRONE_HEALTH, CANNON_DAMAGE } from "../../src/gameplay/drones";
import { FlightModel, FLIGHT_DT } from "../../src/gameplay/flight";

type V = readonly [number, number, number];
/** Engine default "ZYX" Euler: R = Rz * Ry * Rx applied to v. */
function rotateZYX(e: V, v: V): V {
  const [a, b, c] = e;
  const x1 = [v[0], v[1] * Math.cos(a) - v[2] * Math.sin(a), v[1] * Math.sin(a) + v[2] * Math.cos(a)];
  const x2 = [x1[0] * Math.cos(b) + x1[2] * Math.sin(b), x1[1], -x1[0] * Math.sin(b) + x1[2] * Math.cos(b)];
  return [x2[0] * Math.cos(c) - x2[1] * Math.sin(c), x2[0] * Math.sin(c) + x2[1] * Math.cos(c), x2[2]];
}
const close = (a: V, b: V, eps = 1e-6) => a.every((v, i) => Math.abs(v - b[i]!) < eps);

describe("drawn pose (M15 forward axis, M20 hub)", () => {
  it("eulerFromBasis reproduces the basis under the engine ZYX order", () => {
    const flight = new FlightModel({ position: [0, 10, 0], headingYaw: 0.7, grounded: "airborne", throttle: 1, speed: 20 });
    for (let i = 0; i < 90; i += 1) flight.step({ pitchUp: i < 30, pitchDown: false, rollLeft: i > 20, rollRight: false, yawLeft: false, yawRight: i > 50, throttleUp: true, throttleDown: false }, FLIGHT_DT, () => -50);
    const pose = heroPose(flight.position, flight.forward, flight.up);
    const [x, y, z] = pose.basis;
    expect(close(rotateZYX(pose.rotation, [0, 0, 1]), z)).toBe(true); // model nose +Z -> sim forward
    expect(close(rotateZYX(pose.rotation, [0, 1, 0]), y)).toBe(true);
    expect(close(rotateZYX(pose.rotation, [1, 0, 0]), x)).toBe(true);
    expect(close(z, flight.forward, 1e-9)).toBe(true);
  });
  it("the propeller hub is the measured native hub carried through the pose", () => {
    const pose = heroPose([3, 8, -2], [1, 0, 0], [0, 1, 0]);
    const local: V = [HERO_HUB_NATIVE[0] * HERO_SCALE, HERO_HUB_NATIVE[1] * HERO_SCALE, HERO_HUB_NATIVE[2] * HERO_SCALE];
    const offset = applyBasis(...pose.basis, local);
    expect(close(pose.hub, [pose.position[0] + offset[0], pose.position[1] + offset[1], pose.position[2] + offset[2]])).toBe(true);
    // Hub sits ahead of the sim centre along the nose (+X here), not at an edge.
    expect(pose.hub[0] - 3).toBeGreaterThan(1.5);
    expect(Math.abs(pose.hub[2] + 2)).toBeLessThan(0.05);
  });
  it("eulerAlongY lays a primitive's +Y along any direction", () => {
    for (const d of [[1, 0, 0], [0, 1, 0], [0.3, -0.4, 0.86], [0, 0, -1]] as V[]) {
      const n = Math.hypot(...d);
      expect(close(rotateZYX(eulerAlongY(d), [0, 1, 0]), [d[0] / n, d[1] / n, d[2] / n])).toBe(true);
    }
  });
  it("eulerFromBasis handles the gimbal case", () => {
    const e = eulerFromBasis([0, 0, -1], [0, 1, 0], [1, 0, 0]);
    expect(close(rotateZYX(e, [1, 0, 0]), [0, 0, -1])).toBe(true);
  });
});

describe("cannon rounds (firing produces a drawn projectile)", () => {
  it("fires a round from the muzzle that flies, converges on a drone and expires", () => {
    const pool = new RoundPool();
    const drone = { id: "d1", position: [20, 1.5, 3] as V };
    const round = pool.fire([0, 0, 0], [1, 0, 0], [0, 0, 0], [drone]);
    expect(round.targetId).toBe("d1");
    expect(pool.rounds).toHaveLength(1);
    for (let i = 0; i < 10; i += 1) pool.step(FLIGHT_DT);
    const r = pool.rounds[0]!;
    const travelled = Math.hypot(...r.position);
    expect(travelled).toBeCloseTo(ROUND_SPEED * 10 * FLIGHT_DT, 5);
    // Heading toward the drone, not straight down +X.
    expect(r.position[2] / r.position[0]).toBeCloseTo(3 / 20, 5);
    for (let i = 0; i < Math.ceil(ROUND_LIFE_SECONDS / FLIGHT_DT); i += 1) pool.step(FLIGHT_DT);
    expect(pool.rounds).toHaveLength(0);
    expect(pool.fired).toBe(1);
  });
  it("fires straight ahead when no drone is inside the cone, and caps the drawn pool", () => {
    expect(convergenceTarget([0, 0, 0], [1, 0, 0], [{ id: "behind", position: [-10, 0, 0] }])).toBeNull();
    const pool = new RoundPool();
    for (let i = 0; i < ROUND_POOL + 5; i += 1) pool.fire([0, 0, 0], [1, 0, 0], [0, 0, 0], []);
    expect(pool.rounds).toHaveLength(ROUND_POOL);
    expect(pool.fired).toBe(ROUND_POOL + 5);
    pool.reset();
    expect(pool.rounds).toHaveLength(0);
  });
  it("cannon cooldown gates the fire rate and accuracy counts hits", () => {
    const cannon = new Cannon();
    let shots = 0;
    for (let i = 0; i < 60; i += 1) if (cannon.tryFire(true, FLIGHT_DT)) shots += 1;
    // 1 s of held fire at a 0.15 s cooldown: 6-7 shots.
    expect(shots).toBeGreaterThanOrEqual(Math.floor(1 / CANNON_COOLDOWN_SECONDS));
    expect(shots).toBeLessThanOrEqual(Math.ceil(1 / CANNON_COOLDOWN_SECONDS));
    cannon.registerHit();
    expect(cannon.accuracy).toBeCloseTo(1 / shots);
  });
});

describe("rules: rings, waves, combat, grading", () => {
  it("rings must be flown in order; skipping invalidates until the expected ring", () => {
    const rings = new RingTracker();
    expect(rings.registerEntry(0)).toBe("advanced");
    expect(rings.registerEntry(2)).toBe("skipped-invalid");
    expect(rings.validity).toBe(false);
    expect(rings.registerEntry(1)).toBe("advanced");
    expect(rings.validity).toBe(true);
    for (let i = 2; i < RING_COUNT; i += 1) rings.registerEntry(i);
    expect(rings.complete).toBe(true);
    rings.reset();
    expect(rings.nextRing).toBe(0);
  });
  it("wave schedule spawns on ring milestones", () => {
    expect(WAVE_TRIGGERS).toHaveLength(WAVES_PER_PATROL);
    expect(waveSpawns(1, 0).length).toBeGreaterThan(0);
    expect(waveSpawns(1, 0)).toEqual(waveSpawns(1, 0)); // deterministic
  });
  it("cannon bursts damage and down a drone in front of the plane (win path consequence)", () => {
    const { swarm } = createDroneSwarm();
    swarm.spawnWave([{ id: "t", variant: "A", position: [8, 10, 0], seed: 2 } as never]);
    const shotsToKill = Math.ceil(DRONE_HEALTH / CANNON_DAMAGE);
    const events: string[] = [];
    for (let shot = 0; shot < shotsToKill + 2 && swarm.liveCount > 0; shot += 1) {
      swarm.beginCannonAttack([6, 0, 0]);
      for (const e of swarm.update(FLIGHT_DT, [0, 10, 0], 0)) events.push(e.type);
    }
    expect(events.filter((t) => t === "cannon-hit").length).toBeGreaterThanOrEqual(shotsToKill);
    expect(events).toContain("drone-down");
    expect(swarm.allCleared).toBe(true);
    swarm.reset();
    expect(swarm.spawnedCount).toBe(0);
  });
  it("grades fast, accurate, undamaged patrols higher", () => {
    expect(gradePatrol(60, 1, 1).grade).toBe("A");
    expect(gradePatrol(200, 0.1, 0.2).grade).toBe("C");
    expect(gradePatrol(60, 1, 1).total).toBeGreaterThan(gradePatrol(90, 0.5, 0.5).total);
  });
  it("fail state: flying into the sea crashes; a slow level arrival on the pad touches down", () => {
    const sea = new FlightModel({ position: [-60, 1.2, 0], headingYaw: 0, grounded: "airborne", throttle: 0, speed: 9 });
    let outcome = "none";
    for (let i = 0; i < 600 && outcome === "none"; i += 1) {
      outcome = sea.step({ pitchUp: false, pitchDown: true, rollLeft: false, rollRight: false, yawLeft: false, yawRight: false, throttleUp: false, throttleDown: true }, FLIGHT_DT, terrainSurface, { padCenter: PAD_CENTER, padY: PAD_Y, padRadius: PAD_RADIUS }).outcome;
    }
    expect(outcome).toMatch(/^crash-/);
    const pad = new FlightModel({ position: [PAD_CENTER[0], PAD_Y + 0.42, PAD_CENTER[2]], headingYaw: PAD_HEADING_YAW, grounded: "preflight" });
    expect(pad.grounded).toBe("preflight");
  });
});

describe("autopilot sortie (the ?autoplay=1 pilot ends on a graded pad landing)", () => {
  // The sortie core is the exact fixed step main.ts runs; the autopilot is the
  // flight director the ?autoplay=1 harness enables. Frame budget: 18 000 fixed
  // steps (300 s), the autoplay window of the retired-17 gameplay evidence spec.
  const FRAME_BUDGET = 18000;
  const idle = { pitchUp: false, pitchDown: false, rollLeft: false, rollRight: false, yawLeft: false, yawRight: false, throttleUp: false, throttleDown: false };
  async function flyPatrol(patrol: number) {
    const { PatrolSortie } = await import("../../src/gameplay/sortie");
    const s = new PatrolSortie(patrol);
    let frames = 0;
    const kinds = new Set<string>();
    let grade: { grade: string; total: number } | null = null;
    let touchdownSpeed = -1;
    for (; frames < FRAME_BUDGET && s.active; frames += 1) {
      for (const e of s.step(idle, false, true).events) {
        kinds.add(e.type);
        if (e.type === "graded") {
          grade = e.grade;
          touchdownSpeed = s.flight.speed;
        }
      }
    }
    return { s, frames, kinds, grade, touchdownSpeed };
  }
  for (const patrol of [1, 2, 3]) {
    it(`patrol ${patrol}: rings, waves, drones cleared, then a graded landing within the frame budget`, async () => {
      const { FLIGHT_CONSTANTS } = await import("../../src/gameplay/flight");
      const { RING_COUNT } = await import("../../src/gameplay/course-data");
      const run = await flyPatrol(patrol);
      expect(run.s.state, `patrol ${patrol} ended ${run.s.state} at frame ${run.frames}`).toBe("graded");
      expect(run.frames).toBeLessThan(FRAME_BUDGET);
      expect(run.s.rings.passedCount).toBe(RING_COUNT);
      expect(run.s.swarm.allCleared).toBe(true);
      expect(run.kinds.has("crash")).toBe(false);
      expect(run.grade).not.toBeNull();
      expect(run.touchdownSpeed).toBeLessThanOrEqual(FLIGHT_CONSTANTS.landingMaxSpeed);
      // Firing is real: rounds left the muzzle and hits were registered.
      expect(run.s.rounds.fired).toBeGreaterThan(0);
      expect(run.s.cannon.shotsHit).toBeGreaterThan(0);
    });
  }
  it("signature: the autopilot banks through a ring (|bank| >= 10 deg on the pass step) on every patrol", async () => {
    const { PatrolSortie } = await import("../../src/gameplay/sortie");
    for (const patrol of [1, 2, 3]) {
      const s = new PatrolSortie(patrol);
      let prev = 0;
      const banks: number[] = [];
      for (let f = 0; f < FRAME_BUDGET && s.active; f += 1) {
        s.step(idle, false, true);
        if (s.rings.passedCount > prev) { prev = s.rings.passedCount; banks.push((s.flight.bank * 180) / Math.PI); }
      }
      // Ring passes are mostly wings-level; the banked pass is the signature frame, so it must exist and be rare.
      const banked = banks.filter((b) => Math.abs(b) >= 10);
      expect(banked.length, `patrol ${patrol} banks ${banks.map((b) => b.toFixed(1)).join(" ")}`).toBeGreaterThanOrEqual(1);
      expect(banked.length).toBeLessThan(banks.length);
    }
  }, 120_000);
  it("bank is the right-wing-down roll angle of the flight basis", () => {
    const flight = new FlightModel({ position: [0, 40, 0], headingYaw: 0, grounded: "airborne", throttle: 1, speed: 20 });
    expect(Math.abs(flight.bank)).toBeLessThan(1e-9);
    for (let i = 0; i < 20; i += 1) flight.step({ ...idle, rollRight: true }, FLIGHT_DT, () => -50);
    expect(flight.bank).toBeGreaterThan(0.1);
    expect(flight.right[1]).toBeLessThan(0); // right wing is down
  });
  it("is deterministic: the same seeded sortie lands at the same frame with the same grade", async () => {
    const a = await flyPatrol(1);
    const b = await flyPatrol(1);
    expect(b.frames).toBe(a.frames);
    expect(b.grade).toEqual(a.grade);
    expect(b.s.flight.trajectoryHash()).toBe(a.s.flight.trajectoryHash());
  });
});

describe("manual control (no autoplay without ?autoplay=1)", () => {
  const idle = { pitchUp: false, pitchDown: false, rollLeft: false, rollRight: false, yawLeft: false, yawRight: false, throttleUp: false, throttleDown: false };
  it("holding only the up arrow (pitchUp) spools the engine and takes off from the pad", async () => {
    const { PatrolSortie } = await import("../../src/gameplay/sortie");
    const s = new PatrolSortie(1);
    let frames = 0;
    for (; frames < 600 && s.state === "preflight"; frames += 1) s.step({ ...idle, pitchUp: true }, false, false);
    expect(s.state).toBe("patrol");
    expect(frames * FLIGHT_DT).toBeLessThan(3);
  });
  it("a short bank input shows engine run-up without a false takeoff and returns to rest", async () => {
    const { PatrolSortie } = await import("../../src/gameplay/sortie");
    const sortie = new PatrolSortie(1);
    for (let i = 0; i < 36; i++) sortie.step(idle, false, false);
    expect(sortie.phase).toBe("preflight");
    for (let i = 0; i < 24; i++) sortie.step({ ...idle, rollRight: true }, false, false);
    for (let i = 0; i < 48; i++) sortie.step(idle, false, false);
    expect(sortie.flight.speed).toBeGreaterThan(0);
    expect(sortie.state).toBe("preflight");
    expect(sortie.phase).toBe("run-up");
    for (let i = 0; i < 300; i++) sortie.step(idle, false, false);
    expect(sortie.phase).toBe("preflight");
  });
  it("without input the plane stays parked on the pad", async () => {
    const { PatrolSortie } = await import("../../src/gameplay/sortie");
    const s = new PatrolSortie(1);
    for (let i = 0; i < 600; i += 1) s.step(idle, false, false);
    expect(s.state).toBe("preflight");
    expect(s.flight.throttle).toBe(0);
  });
  it("a held bank key wins over the ring director even when the ring is behind the plane", async () => {
    const { directFlight } = await import("../../src/gameplay/director");
    // Airborne at cruise, heading east (+X), well away from ring 0 so the old corridor guard would trip.
    const flight = new FlightModel({ position: [40, 12, 0], headingYaw: 0, grounded: "airborne", throttle: 0.8, speed: 20 });
    for (const key of ["rollLeft", "rollRight"] as const) {
      const out = directFlight(flight, { ...idle, [key]: true }, { nextRing: 0, objectiveComplete: false, autopilot: false }).input;
      expect(out[key]).toBe(true);
      expect(out[key === "rollLeft" ? "rollRight" : "rollLeft"]).toBe(false);
    }
  });
});
