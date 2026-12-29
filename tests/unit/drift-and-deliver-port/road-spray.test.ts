import { describe, expect, it } from "vitest";
import { createAutopilot } from "../../../examples/drift-and-deliver-port/autopilot";
import { buildFurniture, furnitureSolids } from "../../../examples/drift-and-deliver-port/city";
import { createShift, stepShift } from "../../../examples/drift-and-deliver-port/shift";
import { createCar, stepCar, type Solid } from "../../../examples/drift-and-deliver-port/sim";
import { ASPHALT_HALF, TILE_M } from "../../../examples/drift-and-deliver-port/textures";
import { WET, paintWetRoughness, puddleAt } from "../../../examples/drift-and-deliver-port/wet";
import { STREET_LINES, buildBlocks, buildBuildings, buildPickups, buildTraffic, buildingSolids, clearPickups, collectPickups, stepTraffic, trafficContact } from "../../../examples/drift-and-deliver-port/world";
import { createRoadSpray } from "../../../apps/showcase-teleoperator/src/roadSpray";

const STEP = 1 / 60, FOOT = { halfW: 0.9954, halfD: 2.142 };
const nodes = { get: () => ({ setVisible() {}, setPosition() {}, setInstanceMatrices() {}, updateAttribute() {} }) } as never;

/** Puddle ellipses as the roughness painter draws them, in tile metres. */
function painted(): readonly number[][] {
  const out: number[][] = [];
  let last: number[] = [];
  const wet = Math.round(WET.puddle * 255);
  const g = { fillStyle: "", globalAlpha: 1, globalCompositeOperation: "source-over", fillRect() {}, beginPath() {}, ellipse: (...a: number[]) => { last = a; }, fill: () => { if (g.fillStyle === `rgb(${wet},${wet},${wet})`) out.push(last); } };
  paintWetRoughness(g as never, TILE_M);
  return out;
}

describe("Gridlock Courier tyre spray", () => {
  it("finds a puddle where the road texture shows one, on every tile", () => {
    const ellipses = painted();
    expect(ellipses.length).toBeGreaterThan(10);
    let checked = 0;
    for (const [x, z] of ellipses as [number, number][]) {
      if (x < 0 || z < 0 || x >= TILE_M || z >= TILE_M) continue;
      checked++;
      // canvas texture rows are flipped on upload: tile (x, z) shows at world (x - 30, z - 30)
      for (const tile of [-240, 0, 300]) expect(puddleAt(x - 30 + tile, z - 30 + tile)).toBe(true);
    }
    expect(checked).toBeGreaterThan(5);
    // only on streets: every puddle centre is within the asphalt of some street line
    for (let x = -30; x < 30; x += 0.5) for (let z = -30; z < 30; z += 0.5) {
      if (puddleAt(x, z)) expect(Math.min(...STREET_LINES.flatMap((line) => [Math.abs(x - line), Math.abs(z - line)]))).toBeLessThan(ASPHALT_HALF + 0.6);
    }
  });

  it("throws water on a hands-free shift, under three splashes a second, without touching the drive", () => {
    const run = (withSpray: boolean) => {
      const blocks = buildBlocks(), solids: Solid[] = [...buildingSolids(buildBuildings(blocks)), ...furnitureSolids(buildFurniture(blocks))];
      const pickups = buildPickups(), traffic = buildTraffic(), car = createCar(), shift = createShift(180), pilot = createAutopilot();
      clearPickups(pickups, solids, 1.5);
      const state = { collected: 0, score: 0, combo: 0, comboTimer: 0, boost: car.boost };
      const spray = createRoadSpray({ id: "s", tier: "full", vehicles: 1, inPuddle: puddleAt, mist: [0.4, 0.4, 0.4], drag: 0.3, rearm: 0.45 });
      const at: number[] = [];
      for (let i = 0; i < 45 * 60; i++) {
        stepCar(car, STEP, pilot.step(car, { job: shift.job, pickups, traffic }, STEP), solids.filter((s) => Math.abs(s.x - car.x) < 30 + s.hw && Math.abs(s.z - car.z) < 30 + s.hd), FOOT);
        stepTraffic(traffic, STEP);
        trafficContact(traffic, car);
        collectPickups(pickups, car, state);
        stepShift(shift, STEP, car, { combo: 0, collected: state.collected, total: pickups.length });
        if (!withSpray) continue;
        const before = spray.splashes;
        spray.vehicle(0, STEP, car.x, car.z, Math.sin(car.heading), Math.cos(car.heading), car.speed, 2, 4.3);
        spray.frame(nodes, STEP);
        if (spray.splashes > before) at.push(i * STEP);
      }
      return { x: car.x, z: car.z, at };
    };
    const wet = run(true), dry = run(false);
    if (process.env.SPRAY_TRACE) console.log("splashes", wet.at.map((t) => t.toFixed(1)).join(" "));
    expect([wet.x, wet.z]).toEqual([dry.x, dry.z]);
    expect(wet.at.length).toBeGreaterThan(4);
    for (const t of wet.at) expect(wet.at.filter((u) => u >= t && u < t + 1).length).toBeLessThanOrEqual(3);
  }, 60_000);
});
