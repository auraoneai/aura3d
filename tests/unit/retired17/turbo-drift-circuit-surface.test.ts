// The procedural circuit grounds the cars on the road the player sees
// (PRD §4.2.4: no floating or sinking). The drawn asphalt is the scene's own
// "circuit asphalt" custom-geometry node; its triangles are raycast here
// independently of src/track-surface.ts and compared with the drivable surface
// query along the centreline and across the asphalt, around the whole lap.
// The seeded autopilot race on this circuit still finishes in three laps.
import { describe, expect, it } from "vitest";
import { createMeshSurfaceQuery, createVehicleDriverAi, game, type DriverRoute, type GameRacingSnapshot } from "@aura3d/engine";
import { PLAYER_START, TURBO_KIT_OPTIONS, buildTurboScene, route } from "../../../apps/showcase-turbo-drift-circuit/src/scene";
import { ASPHALT_HALF, BANK_SLOPE, STATION_COUNT, TARGET_LAP_LENGTH, centrelineAt, isBendStation } from "../../../apps/showcase-turbo-drift-circuit/src/circuit";
import { sampleTrackAt } from "../../../apps/showcase-turbo-drift-circuit/src/track-surface";
import { stepPlayerCar } from "../../../apps/showcase-turbo-drift-circuit/src/race-sim";
import { HERO_CAR, SEPARATE_WHEELS, scaledSize } from "../../../apps/showcase-turbo-drift-circuit/src/car-assembly";

type Node = { name?: string; primitive?: string; position?: unknown; geometry?: { positions: readonly number[] | Float32Array; indices: readonly number[] | Uint32Array }; children?: Node[] };

const kit = game.racing({ ...TURBO_KIT_OPTIONS, startProgress: PLAYER_START });
const line = kit.surfaceQuery;
const nodes = (buildTurboScene({ racingLine: line, separateWheels: SEPARATE_WHEELS }).toJSON() as { nodes: Node[] }).nodes;
const drawnAsphalt = nodes.find((n) => n.name === "circuit asphalt")!;

describe("turbo-drift-circuit procedural circuit surface", () => {
  it("mounts no track GLB: the world is the procedural circuit drawn from the surface grid", () => {
    expect(JSON.stringify(nodes)).not.toContain("trackModel");
    expect(drawnAsphalt.primitive).toBe("custom");
    // Drawn untransformed, so its vertices are world positions.
    expect(drawnAsphalt.position).toBeUndefined();
    for (const name of ["circuit painted edge lines", "circuit kerbs red", "circuit kerbs white", "circuit dusty verge", "circuit gravel run-off", "start line chequer dark", "start line chequer light", "bend tyre walls", "first bend grandstand", "pit boxes"]) {
      expect(nodes.some((n) => n.name === name), name).toBe(true);
    }
  });

  it("the drivable surface height matches the drawn road along the centreline and across the asphalt (within 2 cm)", () => {
    const g = drawnAsphalt.geometry!;
    const drawn = createMeshSurfaceQuery({ positions: Float32Array.from(g.positions), indices: Uint32Array.from(g.indices) });
    let worst = 0;
    let samples = 0;
    for (let i = 0; i < 640; i += 1) {
      const p = centrelineAt((i / 640) * TARGET_LAP_LENGTH);
      for (const lateral of [0, -ASPHALT_HALF * 0.9, ASPHALT_HALF * 0.9, -1.2, 1.2]) {
        const x = p.x - Math.sin(p.heading) * lateral;
        const z = p.y + Math.cos(p.heading) * lateral;
        const road = drawn.sample(x, z);
        const ground = sampleTrackAt(x, z);
        expect(road.hit, `drawn road at lap ${(i / 640).toFixed(3)} lateral ${lateral}`).toBe(true);
        expect(ground.hit).toBe(true);
        worst = Math.max(worst, Math.abs(road.height - ground.height));
        samples += 1;
      }
    }
    console.log(`turbo surface match: ${samples} samples, worst |drawn - query| = ${(worst * 1000).toFixed(3)} mm`);
    expect(worst).toBeLessThan(0.02);
  });

  it("the racing kit's route is the drawn centreline: same lap length, every route point on the asphalt", () => {
    expect(Math.abs(line.length - TARGET_LAP_LENGTH)).toBeLessThan(0.1);
    for (const point of route.points) expect(sampleTrackAt(point.x, point.y).hit).toBe(true);
    for (let i = 0; i < 200; i += 1) {
      const s = line.sampleAt(i / 200);
      const q = kit.surfaceQuery.query({ x: s.x, y: s.y });
      expect(q.trackOffset).toBeLessThan(0.05);
    }
  });

  it("bends are banked and kerbed, straights are flat", () => {
    const bends = Array.from({ length: STATION_COUNT }, (_, i) => i).filter(isBendStation);
    expect(bends.length).toBeGreaterThan(STATION_COUNT * 0.3);
    expect(bends.length).toBeLessThan(STATION_COUNT * 0.8);
    expect(Math.max(...bends.map((i) => Math.abs(BANK_SLOPE[i]!)))).toBeGreaterThan(0.03);
    expect(Math.abs(BANK_SLOPE[4]!)).toBeLessThan(0.01);
  });

  it("the seeded autopilot race finishes three laps on the circuit with the car on the road", () => {
    const race = game.racing({ ...TURBO_KIT_OPTIONS, startProgress: PLAYER_START });
    const q = race.surfaceQuery;
    const driverRoute: DriverRoute = {
      length: q.length,
      halfWidth: () => q.roadHalfWidth,
      sample: (progress) => { const s = q.sampleAt(progress); return { x: s.x, y: s.y, heading: s.heading }; }
    };
    const driver = createVehicleDriverAi(driverRoute, {
      maxSpeed: 40, paceFraction: 0.96, lookAheadSeconds: 0.9, minLookAhead: Math.max(0.05, q.length * 0.01),
      corneringAcceleration: 12, aggression: "aggressive", reactionSeconds: 0.05, seed: 20260801
    });
    const autopilot = { throttle: false, brake: false, steer: 0, drift: false, boost: false, autopilot: true };
    let state: GameRacingSnapshot = race.snapshot();
    let steps = 0;
    let offRoad = 0;
    while (state.status !== "finished" && steps < 60 * 30) {
      state = stepPlayerCar(race, driver, q, state, autopilot, { bodyHalfWidth: scaledSize(HERO_CAR)[0] / 2, dt: 1 / 60 }).state;
      if (!sampleTrackAt(state.position.x, state.position.y).hit) offRoad += 1;
      steps += 1;
    }
    console.log(`turbo seeded race: finished=${state.status === "finished"} at ${(steps / 60).toFixed(3)} s, lap length ${q.length.toFixed(2)} m`);
    expect(state.status).toBe("finished");
    // The kit's lap counter moves past the last lap on the finish line.
    expect(state.lap).toBe(TURBO_KIT_OPTIONS.lapsToWin + 1);
    expect(offRoad).toBe(0);
    // The 5.5 s seeded finish the motion gate window (2.5..5 s) relies on.
    expect(steps / 60).toBeGreaterThan(5);
    expect(steps / 60).toBeLessThan(6);
  });
});
