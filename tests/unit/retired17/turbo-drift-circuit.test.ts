// Turbo Drift Circuit simulation rules: the same racing kit, route and options
// the route mounts (apps/showcase-turbo-drift-circuit/src/scene.ts), driven
// headlessly by the engine's lane-keeping driver, plus the start lights,
// boost pads and the measured car assembly (wheel spin cap, hubs, surface).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createVehicleDriverAi, game, type DriverRoute, type GameRacingSnapshot } from "@aura3d/engine";
import {
  LAPS_TO_WIN,
  OPPONENT_START,
  PLAYER_START,
  TURBO_KIT_OPTIONS,
  chaseBoomLength,
  gantryPlacement,
  planBoostRings
} from "../../../apps/showcase-turbo-drift-circuit/src/scene";
import { clampToAsphaltCorridor } from "../../../apps/showcase-turbo-drift-circuit/src/race-sim";
import {
  BEND_CURVATURE_THRESHOLD,
  RIVAL_CONTACT_DISTANCE,
  bendCurvatureAt,
  createContactFeelState,
  inBend,
  rivalGapMetres,
  stepContactFeel
} from "../../../apps/showcase-turbo-drift-circuit/src/race-feel";
import { advanceStartLights, createStartLightsState, START_LIGHT_JUMP_PENALTY } from "../../../apps/showcase-turbo-drift-circuit/src/feel";
import { collectTurboBoostRing, createTurboBoostState, TURBO_BOOST_DURATION_SECONDS, updateTurboBoost } from "../../../apps/showcase-turbo-drift-circuit/src/boost-rings";
import {
  CAR_SCALE,
  HERO_CAR,
  MAX_DRAWN_WHEEL_SPIN,
  MAX_WHEEL_STEER,
  RIVAL_CAR,
  SEPARATE_WHEELS,
  advanceWheelAngle,
  carChassisGeometry,
  scaledSize,
  trackVehicleSurface,
  wheelRotation,
  wheelScale,
  type TurboCarAssembly,
  type Vec3
} from "../../../apps/showcase-turbo-drift-circuit/src/car-assembly";
import { buildTurboScene } from "../../../apps/showcase-turbo-drift-circuit/src/scene";

const DT = 1 / 60;

function makeDriver(kit: ReturnType<typeof game.racing>, seed: number, pace: number) {
  const line = kit.surfaceQuery;
  const route: DriverRoute = {
    length: line.length,
    halfWidth: () => line.roadHalfWidth,
    sample: (progress) => {
      const s = line.sampleAt(progress);
      return { x: s.x, y: s.y, heading: s.heading };
    }
  };
  return createVehicleDriverAi(route, {
    maxSpeed: 40,
    paceFraction: pace,
    lookAheadSeconds: 0.9,
    minLookAhead: Math.max(0.05, line.length * 0.01),
    corneringAcceleration: 10,
    aggression: "balanced",
    reactionSeconds: 0.05,
    seed
  });
}

function drive(kit: ReturnType<typeof game.racing>, driver: ReturnType<typeof makeDriver>, maxSeconds: number) {
  const events: string[] = [];
  let state: GameRacingSnapshot = kit.snapshot();
  for (let t = 0; t < maxSeconds && state.status !== "finished"; t += DT) {
    const decision = driver.decide(DT, {
      progress: state.progress,
      speed: state.speed,
      heading: state.heading,
      signedTrackOffset: state.signedTrackOffset,
      position: state.position,
      offTrack: state.offTrack
    });
    state = kit.step(DT, { throttle: true, brake: false, steer: decision.steer, drift: false, boost: false });
    // The route keeps the player inside the asphalt corridor every step (src/main.ts).
    state = clampToAsphaltCorridor(kit, kit.surfaceQuery, state, { bodyHalfWidth: scaledSize(HERO_CAR)[0] / 2, driftHeld: false, dt: DT });
    for (const event of state.events) events.push(event.type);
  }
  return { state, events };
}

describe("turbo-drift-circuit race rules", () => {
  it("starts both cars on the grid in countdown order, player behind the rival", () => {
    const player = game.racing({ ...TURBO_KIT_OPTIONS, startProgress: PLAYER_START });
    const rival = game.racing({ ...TURBO_KIT_OPTIONS, startProgress: OPPONENT_START });
    expect(player.snapshot().lap).toBe(1);
    expect(player.snapshot().lapsToWin).toBe(LAPS_TO_WIN);
    expect(player.snapshot().progress).toBeLessThan(rival.snapshot().progress);
  });

  it("an autopiloted player laps the circuit, passes every gate and finishes after 3 laps", () => {
    const kit = game.racing({ ...TURBO_KIT_OPTIONS, startProgress: PLAYER_START });
    const { state, events } = drive(kit, makeDriver(kit, 20260801, 0.9), 240);
    expect(state.status).toBe("finished");
    expect(events.filter((e) => e === "lap").length).toBeGreaterThanOrEqual(LAPS_TO_WIN - 1);
    expect(events.filter((e) => e === "checkpoint").length).toBeGreaterThanOrEqual(TURBO_KIT_OPTIONS.route.checkpoints.length * LAPS_TO_WIN - 1);
    expect(events).toContain("finish");
  }, 60_000);

  it("is deterministic: the same seed and inputs give the same finish frame", () => {
    const a = game.racing({ ...TURBO_KIT_OPTIONS, startProgress: PLAYER_START });
    const b = game.racing({ ...TURBO_KIT_OPTIONS, startProgress: PLAYER_START });
    const ra = drive(a, makeDriver(a, 7, 0.9), 240);
    const rb = drive(b, makeDriver(b, 7, 0.9), 240);
    expect(ra.state.frame).toBe(rb.state.frame);
    expect(ra.state.position).toEqual(rb.state.position);
  }, 60_000);

  it("reset returns a finished race to lap 1 at the grid slot", () => {
    const kit = game.racing({ ...TURBO_KIT_OPTIONS, startProgress: PLAYER_START });
    drive(kit, makeDriver(kit, 3, 0.9), 240);
    kit.reset(PLAYER_START);
    const s = kit.snapshot();
    expect(s.status).not.toBe("finished");
    expect(s.lap).toBe(1);
    expect(s.checkpoint).toBe(0);
    expect(s.progress).toBeCloseTo(PLAYER_START, 2);
  }, 60_000);
});

describe("turbo-drift-circuit start lights and boost pads", () => {
  it("counts 3-2-1-GO in one-second steps and flags a jump start", () => {
    let lights = createStartLightsState();
    for (let t = 0; t < 2.9; t += DT) lights = advanceStartLights(lights, DT, false);
    expect(lights.complete).toBe(false);
    for (let t = 0; t < 1.2; t += DT) lights = advanceStartLights(lights, DT, false);
    expect(lights.complete).toBe(true);
    const jumped = advanceStartLights(createStartLightsState(), DT, true);
    expect(jumped.jumpedLights).toBe(true);
    expect(jumped.penaltySeconds).toBe(START_LIGHT_JUMP_PENALTY);
  });

  it("plans up to three separated pads on the straights and credits each pad once per lap", () => {
    const kit = game.racing({ ...TURBO_KIT_OPTIONS, startProgress: PLAYER_START });
    const rings = planBoostRings(kit.surfaceQuery);
    expect(rings.length).toBeGreaterThanOrEqual(1);
    expect(rings.length).toBeLessThanOrEqual(3);
    for (const a of rings) for (const b of rings) {
      if (a === b) continue;
      const d = Math.abs(a.progress - b.progress);
      expect(Math.min(d, 1 - d)).toBeGreaterThanOrEqual(0.15);
    }
    let boost = createTurboBoostState(true);
    const first = collectTurboBoostRing(boost, rings[0]!.id, 1, 0);
    expect(first.collected).toBe(true);
    expect(first.state.remainingSeconds).toBe(TURBO_BOOST_DURATION_SECONDS);
    expect(collectTurboBoostRing(first.state, rings[0]!.id, 1, first.lastBoostLap).collected).toBe(false);
    expect(collectTurboBoostRing(first.state, rings[0]!.id, 2, first.lastBoostLap).collected).toBe(true);
    boost = updateTurboBoost(first.state, 5);
    expect(boost.remainingSeconds).toBe(0);
  });

  it("places the pit gantry across the start straight with the road inside its span", () => {
    const kit = game.racing({ ...TURBO_KIT_OPTIONS, startProgress: PLAYER_START });
    const g = gantryPlacement(kit.surfaceQuery);
    expect(g.halfSpan * 2).toBeGreaterThan(kit.surfaceQuery.roadHalfWidth * 2 * 0.76);
    expect(g.beamY).toBeGreaterThan(3);
  });
});

describe("turbo-drift-circuit car assembly (measured idol cars)", () => {
  it("both cars fit side by side on the road at CAR_SCALE", () => {
    const kit = game.racing({ ...TURBO_KIT_OPTIONS, startProgress: PLAYER_START });
    const road = kit.surfaceQuery.roadHalfWidth * 2;
    expect(scaledSize(HERO_CAR)[0] + scaledSize(RIVAL_CAR)[0]).toBeLessThan(road);
    // The idol body reads larger than the 1.64 m stand-in it replaces.
    expect(scaledSize(HERO_CAR)[0]).toBeGreaterThan(1.64);
  });

  it("chassis geometry comes from the measured hubs: front axle ahead of rear, wheels touch the ground", () => {
    const g = carChassisGeometry(HERO_CAR);
    expect(g.wheelbase).toBeGreaterThan(1);
    expect(g.trackWidth).toBeGreaterThan(1);
    // The drawn wheel (its GLB diameter, which includes the tyre bulge the
    // tread-circle fit stops short of, at this hub's scale) reaches the
    // contact plane y = 0: every wheel within 6.5 cm, and one wheel per axle
    // within 3 cm, since the generated body is not symmetric.
    for (const car of [HERO_CAR, RIVAL_CAR]) {
      const bottom = (h: TurboCarAssembly["hubs"][number]) => h.hub[1] - (car.wheelAsset.diameter / 2) * wheelScale(car, h)[1];
      for (const hub of car.hubs) expect(Math.abs(bottom(hub)), `${car.assetKey} ${hub.id}`).toBeLessThan(0.065);
      for (const steers of [true, false]) {
        expect(Math.min(...car.hubs.filter((h) => h.steers === steers).map((h) => Math.abs(bottom(h))))).toBeLessThan(0.03);
      }
    }
    expect(g.wheelRadius).toBeCloseTo(((0.5619 + 0.5086 + 0.4565 + 0.4381) / 4) * CAR_SCALE, 3);
  });

  // Source-GLB tyre centre -> levelled car frame, independently of the route:
  // R = Ry(e.y) * Rx(e.x) * Rz(e.z) (Euler "YXZ"), then + correctionOffset.
  function levelled(car: TurboCarAssembly, p: Vec3): Vec3 {
    const [ex, ey, ez] = car.correctionEuler;
    const z: Vec3 = [p[0] * Math.cos(ez) - p[1] * Math.sin(ez), p[0] * Math.sin(ez) + p[1] * Math.cos(ez), p[2]];
    const x: Vec3 = [z[0], z[1] * Math.cos(ex) - z[2] * Math.sin(ex), z[1] * Math.sin(ex) + z[2] * Math.cos(ex)];
    const y: Vec3 = [x[0] * Math.cos(ey) + x[2] * Math.sin(ey), x[1], -x[0] * Math.sin(ey) + x[2] * Math.cos(ey)];
    return [y[0] + car.correctionOffset[0], y[1] + car.correctionOffset[1], y[2] + car.correctionOffset[2]];
  }
  const idol = (file: string) => JSON.parse(readFileSync(new URL(`../../../apps/showcase-turbo-drift-circuit/assets/idol/${file}`, import.meta.url), "utf8"));

  it("every hub lies within 5 cm of its source tyre carried through the car's correction", () => {
    for (const car of [HERO_CAR, RIVAL_CAR]) {
      const wheels = idol(`${car.assetKey}.materials.json`).wheels as { id: string; center: Vec3; treadRadius: number; halfWidth: number }[];
      expect(car.hubs.map((h) => h.id).sort()).toEqual(wheels.map((w) => w.id).sort());
      for (const hub of car.hubs) {
        const source = wheels.find((w) => w.id === hub.id)!;
        const expected = levelled(car, source.center);
        const miss = Math.hypot(hub.hub[0] - expected[0], hub.hub[1] - expected[1], hub.hub[2] - expected[2]);
        expect(miss, `${car.assetKey} ${hub.id}`).toBeLessThan(0.05);
        expect(hub.source).toBe("measured");
        expect(hub.radius).toBeCloseTo(source.treadRadius, 3);
        expect(hub.width).toBeCloseTo(source.halfWidth * 2, 3);
        // Left (+x) and right (-x) hubs sit on their own side of the car.
        expect(Math.sign(hub.hub[0])).toBe(hub.id.endsWith("Left") ? 1 : -1);
      }
    }
  });

  // The 2026-11-26 audit: the earlier yaw had the wrong sign and put a
  // "frontRight" hub at mid-car (z -0.02) and a "rearRight" on the
  // centreline (x -0.25). With the source tyre centres carried through the
  // car's own correction, the four hubs must form an open-wheel layout whose
  // labels agree with geometry (front = larger z, left = +x). The generated
  // meshes are not symmetric at the rear (hero rearRight is 0.54 m inboard of
  // a mirrored rearLeft, rival rear tyres are 0.43 m staggered in z), so the
  // rear pair gets a wider, recorded tolerance than the front pair.
  it("measured hubs form a plausible open-wheel layout with geometry-true labels", () => {
    for (const car of [HERO_CAR, RIVAL_CAR]) {
      const wheels = idol(`${car.assetKey}.materials.json`).wheels as { id: string; center: Vec3 }[];
      const at = (id: string) => levelled(car, wheels.find((w) => w.id === id)!.center);
      const [fl, fr, rl, rr] = (["frontLeft", "frontRight", "rearLeft", "rearRight"] as const).map(at);
      const tag = car.assetKey;
      // Labels by geometry: both fronts ahead of both rears, lefts on +x.
      expect(Math.min(fl[2], fr[2]), tag).toBeGreaterThan(Math.max(rl[2], rr[2]) + 1.5);
      for (const left of [fl, rl]) expect(left[0], tag).toBeGreaterThan(0.6);
      for (const right of [fr, rr]) expect(right[0], tag).toBeLessThan(-0.6);
      // Wheelbase per side about 2.4 m.
      for (const base of [fl[2] - rl[2], fr[2] - rr[2]]) {
        expect(base, tag).toBeGreaterThan(2.0);
        expect(base, tag).toBeLessThan(2.7);
      }
      // Front axle: track 2.4-3.4 m, square to the car, mirrored within 0.3 m.
      expect(fl[0] - fr[0], tag).toBeGreaterThan(2.4);
      expect(fl[0] - fr[0], tag).toBeLessThan(3.4);
      expect(Math.abs(fl[2] - fr[2]), tag).toBeLessThan(0.3);
      expect(Math.abs(fl[0] + fr[0]), tag).toBeLessThan(0.3);
      // Rear axle: the generated asymmetry, bounded.
      expect(rl[0] - rr[0], tag).toBeGreaterThan(1.8);
      expect(rl[0] - rr[0], tag).toBeLessThan(3.4);
      expect(Math.abs(rl[2] - rr[2]), tag).toBeLessThan(0.5);
      expect(Math.abs(rl[0] + rr[0]), tag).toBeLessThan(0.6);
      // Both axle midpoints share one centreline, so the yaw is level.
      expect(Math.abs((fl[0] + fr[0]) / 2 - (rl[0] + rr[0]) / 2), tag).toBeLessThan(0.3);
      // Every hub sits inside the levelled body footprint.
      for (const hub of car.hubs) {
        expect(Math.abs(hub.hub[0]), `${tag} ${hub.id}`).toBeLessThan(car.levelledSize[0] / 2);
        expect(Math.abs(hub.hub[2]), `${tag} ${hub.id}`).toBeLessThan(car.levelledSize[2] / 2);
      }
    }
  });

  it("each car uses its own cut wheel at its measured size, and the same tyre draws at scale 1", () => {
    for (const car of [HERO_CAR, RIVAL_CAR]) {
      const cut = idol(`${car.wheelAssetKey}.cut.json`);
      expect(cut.wheelAsset.id).toBe(car.wheelAssetKey);
      expect(cut.wheelAsset.hubY).toBe(car.wheelAsset.hubY);
      expect(car.wheelAsset.diameter).toBeCloseTo(cut.wheelAsset.diameter, 4);
      expect(car.wheelAsset.width).toBeCloseTo(cut.wheelAsset.width, 4);
      expect(car.wheelAsset.treadRadius).toBeCloseTo(cut.wheelAsset.sourceWheel.treadRadius, 3);
      const source = car.hubs.find((h) => h.id === cut.wheelAsset.sourceWheel.id)!;
      for (const v of wheelScale(car, source)) expect(v).toBeCloseTo(1, 3);
    }
  });

  it("the route mounts body-only cars with four wheel nodes each, at the measured hubs", () => {
    expect(SEPARATE_WHEELS).toEqual({ player: true, rival: true });
    const kit = game.racing({ ...TURBO_KIT_OPTIONS, startProgress: PLAYER_START });
    type Node = { name?: string; assetKey?: string; asset?: { id?: string }; position?: Vec3; rotationOrder?: string; children?: Node[] };
    const all: Node[] = [];
    const walk = (n: Node) => { all.push(n); n.children?.forEach(walk); };
    (buildTurboScene({ racingLine: kit.surfaceQuery, separateWheels: SEPARATE_WHEELS }).toJSON() as { nodes: Node[] }).nodes.forEach(walk);
    const json = JSON.stringify(all.map((n) => ({ name: n.name, asset: n.assetKey ?? n.asset?.id })));
    for (const [label, car] of [["player", HERO_CAR], ["rival", RIVAL_CAR]] as const) {
      expect(json).toContain(car.bodyOnlyKey);
      const level = all.find((n) => n.name === `${label} body level`)!;
      expect(level.rotationOrder).toBe("YXZ");
      const hubs = all.filter((n) => n.name?.startsWith(`${label} wheel hub `));
      expect(hubs).toHaveLength(4);
      for (const hub of car.hubs) {
        const node = hubs.find((n) => n.name === `${label} wheel hub ${hub.id}`)!;
        expect(node.position).toEqual(hub.hub);
        expect(node.rotationOrder).toBe("YZX");
        expect(JSON.stringify(node.children)).toContain(car.wheelAssetKey);
      }
    }
  });

  it("front wheels steer and rear wheels do not; drawn spin stays under the strobe cap", () => {
    for (const car of [HERO_CAR, RIVAL_CAR]) {
      expect(car.hubs.filter((h) => h.steers).map((h) => h.id).sort()).toEqual(["frontLeft", "frontRight"]);
      for (const hub of car.hubs) {
        const straight = wheelRotation(hub, 0, 0);
        const locked = wheelRotation(hub, 0, 1);
        expect(locked[1] - straight[1]).toBeCloseTo(hub.steers ? -MAX_WHEEL_STEER : 0, 6);
        const radius = hub.radius * CAR_SCALE;
        const step = advanceWheelAngle(0, 80, radius, DT);
        expect(Math.abs(wheelRotation(hub, step, 0)[0]) / DT).toBeLessThanOrEqual(MAX_DRAWN_WHEEL_SPIN + 1e-9);
      }
    }
  });

  it("caps drawn wheel spin below strobe at any speed and keeps the angle bounded", () => {
    const radius = 0.3;
    const slow = advanceWheelAngle(0, 1, radius, DT);
    expect(slow).toBeCloseTo((1 / radius) * DT, 6);
    const fast = advanceWheelAngle(0, 80, radius, DT);
    expect(fast).toBeCloseTo(MAX_DRAWN_WHEEL_SPIN * DT, 6);
    // 4 rev/s at 60 Hz is 24 degrees a frame, under a five-spoke half-pitch of 36.
    expect((MAX_DRAWN_WHEEL_SPIN * DT * 180) / Math.PI).toBeLessThan(36);
    let angle = 0;
    for (let i = 0; i < 6000; i += 1) angle = advanceWheelAngle(angle, 40, radius, DT);
    expect(Math.abs(angle)).toBeLessThan(Math.PI * 2);
  });

  it("the track surface supports a tyre over a seam from its contact patch and is slippery off the mesh", () => {
    const hitAt = (x: number) => x > 0.2;
    const query = {
      sample: (x: number) => ({ height: hitAt(x) ? 1 : -5, normal: [0, 1, 0] as const, grip: 1, hit: hitAt(x) })
    };
    const surface = trackVehicleSurface(query, { contactPatchRadius: 0.4, offRoadGrip: 0.45 });
    expect(surface.sample(0, 0)).toMatchObject({ height: 1, hit: true, grip: 1 });
    expect(surface.sample(-2, 0)).toMatchObject({ hit: false, grip: 0.45 });
  });
});

describe("turbo-drift-circuit launch reads on screen (keyboard probe)", () => {
  // The browser probe holds KeyW for about 27 stepped frames after begin()
  // (lights skipped). Throttle must move the car and pull the chase boom back
  // so the frame visibly changes relative to the start grid.
  it("KeyW for 30 fixed steps from the grid moves the car more than 1 m and lengthens the chase boom", () => {
    const kit = game.racing({ ...TURBO_KIT_OPTIONS, startProgress: PLAYER_START });
    const start = kit.snapshot();
    let state = start;
    for (let i = 0; i < 30; i += 1) {
      state = kit.step(DT, { throttle: true, brake: false, steer: 0, drift: false, boost: false });
    }
    const moved = Math.hypot(state.position.x - start.position.x, state.position.y - start.position.y);
    expect(moved).toBeGreaterThan(1);
    expect(chaseBoomLength(state.speed) - chaseBoomLength(start.speed)).toBeGreaterThan(0.3);
    expect(chaseBoomLength(1000)).toBeLessThanOrEqual(8.8);
  });
});

describe("turbo-drift-circuit contact feel and signature fields", () => {
  const line = game.racing({ ...TURBO_KIT_OPTIONS, startProgress: PLAYER_START }).surfaceQuery;

  it("the bend field is off on the start straight and on at a corner of the drawn route", () => {
    expect(inBend(line, 0.08)).toBe(false);
    // Route corners sit between straights; at least four distinct bends exist around the lap.
    let bends = 0;
    let previous = inBend(line, 0);
    for (let p = 0.002; p < 1; p += 0.002) {
      const now = inBend(line, p);
      if (now && !previous) bends += 1;
      previous = now;
    }
    expect(bends).toBeGreaterThanOrEqual(4);
    expect(bendCurvatureAt(line, 0.08)).toBeLessThan(BEND_CURVATURE_THRESHOLD);
  });

  it("the rival gap is signed road metres: positive with the rival ahead on the grid", () => {
    const gap = rivalGapMetres(line, { lap: 1, progress: PLAYER_START }, { lap: 1, progress: OPPONENT_START });
    expect(gap).toBeCloseTo((OPPONENT_START - PLAYER_START) * line.length, 6);
    expect(gap).toBeGreaterThan(0);
    expect(rivalGapMetres(line, { lap: 2, progress: 0.01 }, { lap: 1, progress: 0.99 })).toBeLessThan(0);
  });

  it("contacts are edge-triggered: one wall event per scrape, one rival event per touch", () => {
    const state = createContactFeelState();
    const far = { x: 100, y: 100 };
    const at = { x: 0, y: 0 };
    const wall = (wallClamped: boolean, speed = 20) => stepContactFeel(state, { wallClamped, speed, playerPosition: at, rivalPosition: far });
    expect(wall(true).wall).toBe(true);
    expect(wall(true).wall).toBe(false);
    expect(wall(false).wall).toBe(false);
    expect(wall(true).wall).toBe(true);
    expect(wall(false).wall).toBe(false);
    expect(wall(true, 3).wall).toBe(false); // a crawl along the edge is not a hit
    const near = { x: RIVAL_CONTACT_DISTANCE * 0.5, y: 0 };
    expect(stepContactFeel(state, { wallClamped: false, speed: 20, playerPosition: at, rivalPosition: near }).rival).toBe(true);
    expect(stepContactFeel(state, { wallClamped: false, speed: 20, playerPosition: at, rivalPosition: near }).rival).toBe(false);
  });
});
