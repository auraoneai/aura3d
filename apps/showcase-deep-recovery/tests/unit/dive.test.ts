import { describe, expect, it } from "vitest";
import { Geometry } from "@aura3d/rendering";
import { WRECK_OBSTACLES } from "../../src/gameplay/reef";
import { CONTRACTS } from "../../src/gameplay/salvage";
import { SONAR_RING_HALF_WIDTH, SONAR_RING_MESH_RADIUS, SONAR_RING_MESH_TUBE, sonarRingScale } from "../../src/scene";
import {
  autopilotInput,
  createDive,
  drainDiveEvents,
  NO_DIVE_INPUT,
  resetDive,
  sonarReveal,
  sonarRingSpansWreck,
  stepDive,
  towMassKg,
  WINCH_SPEED,
  wrapAngle,
  type Dive
} from "../../src/dive";

const steps = (d: Dive, n: number, input = NO_DIVE_INPUT): void => { for (let i = 0; i < n; i += 1) stepDive(d, input); };

/** Best-case abyss setup: full tank, sub straight above a settled abyss crate. */
function aboveAbyssCrate(id: string): Dive {
  const d = createDive();
  const c = d.crates.find((x) => x.id === id)!;
  c.y = -61;
  d.sub.position = { x: c.x, y: -1.0, z: c.z };
  let n = 0;
  while (d.sub.position.y > c.y + 2 && n < 60 * 120) { stepDive(d, { ...NO_DIVE_INPUT, descend: 1 }); n += 1; }
  return d;
}

describe("deep recovery dive rules", () => {
  it("starts diving with full oxygen and hull and no value", () => {
    const d = createDive();
    expect(d.phase).toBe("diving");
    expect(d.oxygen.oxygen).toBe(100);
    expect(d.oxygen.hull).toBe(100);
    expect(d.totalValue).toBe(0);
  });

  it("oxygen drains faster with depth", () => {
    const shallow = createDive();
    const deep = createDive();
    deep.sub.position.y = -50;
    steps(shallow, 60);
    steps(deep, 60);
    expect(100 - deep.oxygen.oxygen).toBeGreaterThan(100 - shallow.oxygen.oxygen);
  });

  it("the sub can turn a full circle (yaw wraps; the salvaged controller clamped it to +-0.95 rad)", () => {
    const d = createDive();
    const start = d.sub.yaw;
    let turned = 0;
    let prev = d.sub.yaw;
    for (let i = 0; i < 60 * 8; i += 1) {
      stepDive(d, { ...NO_DIVE_INPUT, steer: 1 });
      turned += Math.abs(wrapAngle(d.sub.yaw - prev));
      prev = d.sub.yaw;
    }
    expect(turned).toBeGreaterThan(Math.PI * 2);
    expect(Math.abs(d.sub.yaw)).toBeLessThanOrEqual(Math.PI);
    void start;
  });

  it("grapple tethers a crate in range and towing it to the dock ring banks its value and completes contract 1 at 1200", () => {
    const d = createDive();
    const c = d.crates.find((x) => x.id === "crate-s1")!;
    d.sub.position = { x: c.x, y: c.y + 1, z: c.z + 1 };
    stepDive(d, { ...NO_DIVE_INPUT, grapple: true });
    expect(c.tethered).toBe(true);
    expect(towMassKg(d)).toBe(120);
    // Carry it home (teleport the sub to the dock; the spring tether drags the crate in).
    d.sub.position = { x: 0, y: -1.5, z: 0 };
    c.x = 0.5; c.y = -2.5; c.z = 0.5;
    steps(d, 5);
    expect(c.banked).toBe(true);
    expect(d.totalValue).toBe(400);
    expect(d.completedContracts).toEqual([]);
    d.totalValue = 1100;
    const c2 = d.crates.find((x) => x.id === "crate-s2")!;
    c2.tethered = true; c2.x = 0.5; c2.y = -2.5; c2.z = 0.5;
    steps(d, 3);
    expect(d.completedContracts).toEqual([1]);
  });

  it("a wreck hit above 3.5 m/s damages the hull", () => {
    const d = createDive();
    d.sub.position = { x: -7 + 3.6, y: -12, z: -13 };
    d.sub.velocity = { x: -6, y: 0, z: 0 };
    stepDive(d, NO_DIVE_INPUT);
    expect(d.oxygen.hull).toBeLessThan(100);
  });

  it("oxygen at zero is blackout and the run stops", () => {
    const d = createDive();
    d.oxygen = { ...d.oxygen, oxygen: 0.01 };
    d.sub.position.y = -50;
    steps(d, 5);
    expect(d.phase).toBe("blackout");
    const step = d.step;
    steps(d, 5);
    expect(d.step).toBe(step);
  });

  it("reset restores the dive in place and counts resets", () => {
    const d = createDive();
    steps(d, 30, { ...NO_DIVE_INPUT, throttle: 1 });
    const ref = d;
    resetDive(d);
    expect(d).toBe(ref);
    expect(d.step).toBe(0);
    expect(d.resets).toBe(1);
    expect(d.sub.position).toEqual({ x: 0.2, y: -4.6, z: -2.2 });
  });
});

describe("deep recovery buoy winch (contract 3 design)", () => {
  it("pins the design: towing a best-case abyss crate up directly still blacks out", () => {
    for (const id of ["crate-h3", "crate-h4", "crate-h5"]) {
      const d = aboveAbyssCrate(id);
      stepDive(d, { ...NO_DIVE_INPUT, grapple: true });
      expect(towMassKg(d)).toBeGreaterThan(0);
      let n = 0;
      while (d.phase === "diving" && d.sub.position.y < -1.5 && n < 60 * 300) { stepDive(d, { ...NO_DIVE_INPUT, ascend: 1, sprint: true }); n += 1; }
      expect(d.phase).toBe("blackout");
    }
  });

  it("the winch banks a best-case abyss crate with oxygen left over, holding the sub on station meanwhile", () => {
    const d = aboveAbyssCrate("crate-h3");
    drainDiveEvents(d);
    stepDive(d, { ...NO_DIVE_INPUT, winch: true });
    expect(d.winch?.crateId).toBe("crate-h3");
    const held = { ...d.sub.position };
    let n = 0;
    while (d.winch && n < 60 * 60) { stepDive(d, { ...NO_DIVE_INPUT, throttle: 1, ascend: 1 }); n += 1; }
    expect(d.sub.position).toEqual(held); // the sub cannot move while the cable is latched
    expect(n / 60).toBeGreaterThan(61 / WINCH_SPEED); // real time: at least the hoist distance at WINCH_SPEED
    expect(d.crates.find((c) => c.id === "crate-h3")!.banked).toBe(true);
    expect(d.totalValue).toBe(1400);
    while (d.sub.position.y < -1.5 && d.phase === "diving") stepDive(d, { ...NO_DIVE_INPUT, ascend: 1 });
    expect(d.phase).toBe("diving");
    expect(d.oxygen.oxygen).toBeGreaterThan(0);
  });

  it("the winch drains oxygen while it holds (it is not free)", () => {
    const d = aboveAbyssCrate("crate-h4");
    const before = d.oxygen.oxygen;
    stepDive(d, { ...NO_DIVE_INPUT, winch: true });
    steps(d, 120);
    expect(before - d.oxygen.oxygen).toBeGreaterThan(2);
  });

  it("the winch only reaches crates within cable range of the buoy", () => {
    const d = createDive();
    const far = d.crates.find((c) => c.id === "crate-s3")!; // (9, -18, 31): 32 m from the buoy
    d.sub.position = { x: far.x, y: far.y + 1, z: far.z + 1 };
    stepDive(d, { ...NO_DIVE_INPUT, winch: true });
    expect(d.winch).toBeNull();
  });
});

describe("deep recovery autopilot", () => {
  it("wins all three contracts inside the 18000-frame autoplay budget, deterministically", () => {
    const run = () => {
      const d = createDive();
      let n = 0;
      const events: string[] = [];
      while (d.phase === "diving" && n < 18000) { stepDive(d, autopilotInput(d)); n += 1; events.push(...drainDiveEvents(d).map((e) => e.label)); }
      return { phase: d.phase, n, value: d.totalValue, contracts: [...d.completedContracts], events };
    };
    const a = run();
    expect(a.phase).toBe("won");
    expect(a.contracts).toEqual(CONTRACTS.map((c) => c.id));
    expect(a.n).toBeLessThan(18000);
    expect(a.events.some((e) => e.startsWith("winch-up:crate-h"))).toBe(true);
    expect(run()).toEqual(a);
  }, 120_000);
});

describe("deep recovery sonar reveal (signature: pulse revealing the wreck in a ring of returns)", () => {
  it("counts a wreck return only once the wave front reaches it, and clears when the wave ends", () => {
    const d = createDive();
    const wreck = { x: -7, y: -12, z: -13 }; // wreck-mast-1 (reef.ts)
    d.sub.position = { x: wreck.x + 12, y: wreck.y, z: wreck.z };
    stepDive(d, { ...NO_DIVE_INPUT, sonar: true });
    const contact = d.sonar.contacts.find((c) => c.id === "wreck-mast-1")!;
    expect(contact.kind).toBe("wreck");
    expect(sonarReveal(d).wrecks).toBe(0); // the pulse has only just left the sub
    let n = 0;
    while (!sonarRingSpansWreck(d.sub.position, d.sonar.pulseWaveRadius, "wreck-mast-1") && n < 600) { stepDive(d, NO_DIVE_INPUT); n += 1; }
    expect(d.sonar.pulseWaveRadius).toBeGreaterThanOrEqual(Math.hypot(wreck.x - d.sub.position.x, wreck.z - d.sub.position.z));
    expect(sonarReveal(d).wrecks).toBeGreaterThanOrEqual(1);
    while (d.sonar.pulseWaveRadius > 0 && n < 600) { stepDive(d, NO_DIVE_INPUT); n += 1; }
    expect(sonarReveal(d)).toEqual({ wrecks: 0, crates: 0 });
  });
  it("revealedWrecks increments only once waveRadius >= the wreck's distance in the drawn ring's plane", () => {
    const d = createDive();
    stepDive(d, { ...NO_DIVE_INPUT, sonar: true });
    const latest = (): number => d.elapsed - d.sonar.lastPingTime + 1 / 60 + 1e-6;
    const pinged = () => d.sonar.contacts.filter((c) => c.kind === "wreck" && c.age <= latest());
    const ringDistance = (id: string): number => {
      const w = WRECK_OBSTACLES.find((x) => x.id === id)!;
      return Math.hypot(w.x - d.sub.position.x, w.z - d.sub.position.z);
    };
    const inPlane = (id: string): boolean => {
      const w = WRECK_OBSTACLES.find((x) => x.id === id)!;
      return Math.abs(d.sub.position.y - w.y) <= w.height / 2;
    };
    expect(pinged().length).toBeGreaterThanOrEqual(1);
    let prev = sonarReveal(d).wrecks;
    for (let n = 0; n < 600 && d.sonar.pulseWaveRadius > 0; n += 1) {
      stepDive(d, NO_DIVE_INPUT);
      const wave = d.sonar.pulseWaveRadius;
      if (wave <= 0) break;
      const now = sonarReveal(d).wrecks;
      // Exactly the pinged wrecks the drawn ring spans are counted.
      expect(now).toBe(pinged().filter((c) => inPlane(c.id) && ringDistance(c.id) <= wave).length);
      if (now > prev) expect(pinged().some((c) => inPlane(c.id) && ringDistance(c.id) <= wave)).toBe(true);
      prev = now;
    }
  });
  it("a wreck in sphere range but outside the ring plane is never counted (the opening-ping false positive)", () => {
    const d = createDive(); // spawn at y -4.6: wreck-mast-1 spans y -17..-7, so the opening ring never crosses it
    stepDive(d, { ...NO_DIVE_INPUT, sonar: true });
    expect(d.sonar.contacts.some((c) => c.id === "wreck-mast-1")).toBe(true);
    for (let n = 0; n < 120 && d.sonar.pulseWaveRadius > 0; n += 1) {
      stepDive(d, NO_DIVE_INPUT);
      expect(sonarReveal(d).wrecks).toBe(0);
    }
  });
  it("the drawn sonar ring's centreline radius equals waveRadius on the engine's torus mesh", () => {
    const mesh = Geometry.torus();
    const outer = mesh.bounds.max[0];
    // Unit mesh: outer edge = major radius + tube.
    expect(outer).toBeCloseTo(SONAR_RING_MESH_RADIUS + SONAR_RING_MESH_TUBE, 6);
    for (const wave of [0.1, 7.7, 14.9, 37.6]) {
      const [sx, sy, sz] = sonarRingScale(wave);
      expect(sx * SONAR_RING_MESH_RADIUS).toBeCloseTo(wave, 9);
      expect(sy).toBe(sx);
      expect(sz * SONAR_RING_MESH_TUBE).toBeCloseTo(SONAR_RING_HALF_WIDTH, 9);
    }
  });
  it("the autopilot run reveals a wreck together with crate returns on one pulse", () => {
    const d = createDive();
    let n = 0, prev = 0, hit = false;
    while (d.phase === "diving" && n < 18000 && !hit) {
      stepDive(d, autopilotInput(d)); n += 1;
      const r = sonarReveal(d);
      if (r.wrecks > prev && r.crates >= 1) hit = true;
      prev = r.wrecks;
    }
    expect(hit).toBe(true);
  }, 60_000);
});
