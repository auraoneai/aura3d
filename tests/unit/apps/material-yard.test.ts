/** Material Yard: layout, budgets, controls, scripted lap, bed surface, and the real scene run headless on the CPU. */
import { describe, expect, it } from "vitest";
import { createAuraApp } from "@aura3d/engine";
import { PbfFluidSolver } from "@aura3d/physics/solverless";
import { bedFill, bedParticles, bladeThickness, cellSize, chooseBudget, solidThickness } from "../../../apps/material-yard/src/budgets";
import { DOZER, bedsToStep, createDemo, createDozer, demoRoute, idleInput, keyAction, keyboardInput, steerTowards, stepDozer } from "../../../apps/material-yard/src/drive";
import { BED_DEPTH, BED_SIZE, basin, bedAt, bedBounds, beds, distanceToBed, driveArea, obstacles, start, type BedMaterial } from "../../../apps/material-yard/src/layout";
import { createPump, createYardRuntime } from "../../../apps/material-yard/src/runtime";
import { beveledBox, groundHeight, yardGround } from "../../../apps/material-yard/src/shapes";
import { BedSkin, materialColors } from "../../../apps/material-yard/src/skin";
import { buildYard } from "../../../apps/material-yard/src/stage";
import { TRACK, beltPoint, bladeEdge, colliderPoses, writeLinkMatrices } from "../../../apps/material-yard/src/tracks";
import { cameraFocus, framePose, groundUnderPointer } from "../../../apps/material-yard/src/view";

const full = chooseBudget({ webgpu: true, smallScreen: false }), mobile = chooseBudget({ webgpu: true, smallScreen: true }), fallback = chooseBudget({ webgpu: false, smallScreen: false });

describe("layout", () => {
  it("keeps the beds apart, inside the drive area, with tight simulation bounds", () => {
    expect(beds.map((bed) => bed.id)).toEqual(["sand", "wet-sand", "snow", "mud"]);
    for (const bed of beds) {
      const { min, max } = bedBounds(bed);
      expect(max[0] - min[0]).toBeCloseTo(BED_SIZE.x, 9);
      expect(max[2] - min[2]).toBeCloseTo(BED_SIZE.z, 9);
      expect(max[1] - min[1]).toBeLessThan(0.8);
      expect(min[0]).toBeGreaterThan(driveArea.minX);
      expect(max[0]).toBeLessThan(driveArea.maxX);
      for (const other of beds) if (other !== bed) expect(distanceToBed(other, bed.x, bed.z)).toBeGreaterThan(1.4);
    }
    expect(bedAt(start.x, start.z)).toBeUndefined();
  });

  it("cuts the bed pits out of flat ground and raises hills only outside the yard", () => {
    expect(groundHeight(0, 0)).toBe(0);
    expect(groundHeight(3, 3.3)).toBe(0);
    expect(groundHeight(4, -30)).toBeGreaterThan(1);
    const ground = yardGround(), p = ground.positions as Float32Array, index = ground.indices as Uint32Array;
    for (let t = 0; t < index.length; t += 3) {
      const x = (p[index[t]! * 3]! + p[index[t + 1]! * 3]! + p[index[t + 2]! * 3]!) / 3, z = (p[index[t]! * 3 + 2]! + p[index[t + 1]! * 3 + 2]! + p[index[t + 2]! * 3 + 2]!) / 3;
      expect(bedAt(x, z)).toBeUndefined();
    }
  });
});

describe("budgets", () => {
  it("spends less on phones and least on the CPU", () => {
    expect([full.id, mobile.id, fallback.id, chooseBudget({ webgpu: false, smallScreen: true }).id]).toEqual(["full", "mobile", "fallback", "fallback"]);
    const totals = [full, mobile, fallback].map(bedParticles);
    expect(totals[0]).toBeGreaterThan(totals[1]!);
    expect(totals[1]).toBeGreaterThan(totals[2]!);
    expect(totals[0]! * beds.length).toBeLessThanOrEqual(100_000);
    // A CPU step of one bed has to fit a frame: about 10 ms was measured for 2,200 particles.
    expect(totals[2]).toBeLessThan(2600);
    expect(fallback.bedsPerFrame).toBe(1);
  });

  it.each([full, mobile, fallback])("fills $id beds inside their bounds and keeps every collider thick enough for the grid", (budget) => {
    const { counts, spacing } = bedFill(budget);
    expect(counts[0] * spacing).toBeLessThanOrEqual(BED_SIZE.x + 1e-9);
    expect(counts[2] * spacing).toBeLessThanOrEqual(BED_SIZE.z + 1e-9);
    expect(Math.abs(counts[1] * spacing - BED_DEPTH)).toBeLessThan(spacing);
    expect(Math.min(bladeThickness(budget), solidThickness(budget, TRACK.width))).toBeGreaterThan(1.5 * cellSize(budget));
    // The two track boxes still leave a gap between them.
    expect(solidThickness(budget, TRACK.width)).toBeLessThan(DOZER.gauge);
  });
});

describe("controls", () => {
  it("maps keys, and ignores the rest", () => {
    expect(["KeyW", "ArrowUp", "KeyA", "Space", "KeyE", "KeyR"].map(keyAction)).toEqual(["forward", "forward", "left", "pour", "blade", "reset"]);
    expect(keyAction("Tab")).toBeUndefined();
    expect(keyAction("toString")).toBeUndefined();
    expect(keyboardInput(new Set(["forward", "left"]))).toEqual({ throttle: 1, steer: 1 });
    expect(keyboardInput(new Set(["forward", "back"]))).toEqual({ throttle: 0, steer: 0 });
  });

  it("picks the ground point under a pointer", () => {
    for (const aspect of [0.5, 1.78]) {
      const pose = framePose(aspect, { x: 1, z: 1 }, false), centre = groundUnderPointer(pose, aspect, 0, 0)!;
      expect(centre.x).toBeCloseTo(pose.target[0], 6);
      expect(centre.z).toBeCloseTo(pose.target[2], 6);
      expect(groundUnderPointer(pose, aspect, 0.4, 0)!.x).toBeGreaterThan(centre.x);
      expect(groundUnderPointer(pose, aspect, 0, -0.4)!.z).toBeGreaterThan(centre.z);
    }
  });

  it("keeps the dozer and the whole tank in a phone frame while it pours", () => {
    const aspect = 390 / 796, dozer = { x: 3, z: 0 }, focus = cameraFocus(dozer, true), pose = framePose(aspect, focus, false);
    const left = groundUnderPointer(pose, aspect, -1, 0)!, right = groundUnderPointer(pose, aspect, 1, 0)!;
    expect(left.x).toBeLessThan(dozer.x - 0.5);
    expect(right.x).toBeGreaterThan(basin.origin[0] + basin.bounds.max[0]);
    expect(cameraFocus(dozer, false)).toEqual(dozer);
    expect(cameraFocus({ x: -2, z: 1 }, true)).toEqual({ x: -2, z: 1 });
  });

  it("holds the landscape camera still when motion is reduced", () => {
    expect(framePose(1.78, { x: -3, z: 2 }, true)).toEqual(framePose(1.78, { x: 4, z: -2 }, true));
    expect(framePose(1.78, { x: -3, z: 2 }, false)).not.toEqual(framePose(1.78, { x: 4, z: -2 }, false));
  });
});

describe("dozer", () => {
  it("drives forward, turns left for a positive steer, slows in mud and stops at the tank", () => {
    const run = (x: number, z: number, heading: number, seconds: number, steer = 0) => {
      const state = Object.assign(createDozer(), { x, z, heading });
      for (let i = 0; i < seconds * 60; i++) stepDozer(state, { ...idleInput, throttle: 1, steer }, 1 / 60);
      return state;
    };
    const straight = run(-3, 0, Math.PI / 2, 1);
    expect(straight.x).toBeGreaterThan(-2.3);
    expect(straight.z).toBeCloseTo(0, 6);
    // Facing +x, left is -z.
    expect(run(-3, 0, Math.PI / 2, 1, 1).z).toBeLessThan(-0.1);
    const mud = beds.find((bed) => bed.id === "mud")!;
    const stuck = run(mud.x - 1, mud.z, Math.PI / 2, 1);
    expect(stuck.speed).toBeLessThan(straight.speed * 0.75);
    expect(stuck.height).toBeLessThan(-0.07);
    const parked = run(0, 0, Math.PI / 2, 12);
    expect(Math.hypot(parked.x - obstacles[0]!.x, parked.z - obstacles[0]!.z)).toBeGreaterThanOrEqual(obstacles[0]!.radius + DOZER.radius - 1e-6);
  });

  it("keeps links that touch the ground still while the dozer drives straight", () => {
    const before = beltPoint(TRACK.straight + Math.PI * TRACK.radius + 0.2), after = beltPoint(TRACK.straight + Math.PI * TRACK.radius + 0.25);
    expect(before.y).toBe(0);
    expect(after.z - before.z).toBeCloseTo(-0.05, 9);
    const state = createDozer(), a = new Float32Array(TRACK.links * 32), b = new Float32Array(TRACK.links * 32);
    writeLinkMatrices(state, a);
    for (let i = 0; i < 4; i++) stepDozer(state, { ...idleInput, throttle: 1 }, 1 / 60);
    writeLinkMatrices(state, b);
    let grounded = 0;
    // Flat on the ground in both frames; a link rounding the end of the belt is already lifting.
    const flat = (links: Float32Array, i: number): boolean => Math.abs(links[i * 16 + 13]! - TRACK.thickness / 2) < 1e-6;
    for (let i = 0; i < TRACK.links * 2; i++) if (flat(a, i) && flat(b, i)) {
      grounded += 1;
      expect(b[i * 16 + 12]).toBeCloseTo(a[i * 16 + 12]!, 5);
    }
    expect(grounded).toBeGreaterThan(8);
  });

  it("lowers the blade into a bed but keeps it above the kerbs and the yard", () => {
    expect(bladeEdge({ blade: 0, cut: 1 })).toBeLessThan(-0.05);
    expect(bladeEdge({ blade: 0, cut: 0 })).toBeGreaterThan(0.02);
    expect(bladeEdge({ blade: 1, cut: 1 })).toBeGreaterThan(0.15);
    expect(colliderPoses(createDozer(), 0.14)).toHaveLength(3);
  });

  it("turns towards a target behind it before driving", () => {
    expect(steerTowards({ x: 0, z: 0, heading: 0 }, { x: 0.5, z: -3 }).throttle).toBe(0);
    expect(steerTowards({ x: 0, z: 0, heading: 0 }, { x: 0, z: 3 })).toMatchObject({ throttle: 1, steer: 0 });
    expect(steerTowards({ x: 0, z: 0, heading: 0 }, { x: 0.1, z: 0 })).toEqual({ throttle: 0, steer: 0 });
  });
});

describe("demo", () => {
  it("visits every bed, pours and laps, at 60 and at 20 frames per second", () => {
    for (const fps of [60, 20]) {
      const demo = createDemo(), state = createDozer();
      let seconds = 0;
      while (demo.laps < 1 && seconds < 120) {
        stepDozer(state, demo.input(state, 1 / fps), 1 / fps);
        seconds += 1 / fps;
      }
      expect(demo.laps, `${fps} fps, stuck at stop ${demo.stop} of ${demoRoute.length}`).toBe(1);
      expect([...demo.visited].sort()).toEqual(["mud", "sand", "snow", "wet-sand"]);
      expect(demo.pouredSeconds).toBeGreaterThan(8);
      expect(seconds).toBeLessThan(75);
    }
  });
});

describe("bed scheduling", () => {
  it("steps the nearest beds within the limit, lets waiting beds settle later, then sleeps", () => {
    const awake = new Map<BedMaterial, number>();
    const at = { x: 0, z: 1.4 };
    expect(bedsToStep(at, awake, 1 / 60, 1)).toHaveLength(1);
    expect(bedsToStep(at, awake, 1 / 60, 2).map((bed) => bed.id).sort()).toEqual(["sand", "wet-sand"]);
    const away = { x: -3.75, z: 0 };
    awake.clear();
    awake.set("mud", 0.5).set("wet-sand", 0.5);
    let steps = 0;
    while (bedsToStep({ x: 0, z: 0 }, awake, 0.1, 4).length > 0 && steps < 5) steps += 1;
    awake.clear();
    awake.set("mud", 0.45);
    let settled = 0;
    while (bedsToStep(away, awake, 0.1, 3).some((bed) => bed.id === "mud") && settled < 100) settled += 1;
    expect(settled).toBe(5);
    expect(bedsToStep({ x: 5, z: 3.3 }, new Map(), 1 / 60, 3)).toEqual([]);
  });
});

describe("bed surface", () => {
  const spacing = 0.05;
  const lattice = (omit: (x: number, y: number, z: number) => boolean = () => false) => {
    const positions: number[] = [];
    for (let x = -1.375; x < 1.4; x += spacing) for (let z = -0.975; z < 1; z += spacing) for (let y = -0.215; y < 0; y += spacing) if (!omit(x, y, z)) positions.push(x, y, z);
    return { positions: Float32Array.from(positions), materialIds: new Uint8Array(positions.length / 3).fill(1), count: positions.length / 3 };
  };
  const make = () => new BedSkin({ x: 0, z: 0, size: [57, 41], spacing, colorOf: () => materialColors.sand, baseId: 1, otherId: 1 });

  it("is flat over a full bed, ignores one stray grain and shows a rut", () => {
    const skin = make();
    skin.update(lattice());
    for (let j = 2; j < 39; j++) for (let i = 2; i < 55; i++) expect(Math.abs(skin.heightAt(i, j) - skin.heightAt(28, 20))).toBeLessThan(1e-3);
    expect(Math.abs(skin.heightAt(28, 20))).toBeLessThan(0.03);
    expect(skin.normals[(20 * 57 + 28) * 3 + 1]).toBeCloseTo(1, 4);
    const full = lattice(), stray = { positions: Float32Array.from([...full.positions, 0, 0.4, 0]), materialIds: new Uint8Array(full.count + 1).fill(1), count: full.count + 1 };
    skin.update(stray);
    expect(skin.heightAt(28, 20)).toBeLessThan(0.03);
    skin.update(lattice((x, y) => Math.abs(x) < 0.2 && y > -0.12));
    expect(skin.heightAt(28, 20)).toBeLessThan(skin.heightAt(6, 20) - 0.07);
    expect(skin.colors[(20 * 57 + 28) * 4]).toBeLessThan(skin.colors[(20 * 57 + 6) * 4]!);
    expect(skin.normals[(20 * 57 + 24) * 3]).not.toBeCloseTo(0, 2);
  });

  it("stays level with the timber at the edge, however high the material piles up against it", () => {
    const skin = make(), high = lattice();
    for (let i = 0; i < high.count; i++) high.positions[i * 3 + 1] = high.positions[i * 3 + 1]! + 0.2;
    for (let n = 0; n < 4; n++) skin.update(high);
    expect(skin.heightAt(28, 20)).toBeGreaterThan(0.15);
    for (let i = 0; i < 57; i++) for (const j of [0, 40]) expect(skin.heightAt(i, j)).toBeLessThan(0.02);
    for (let j = 0; j < 41; j++) for (const i of [0, 56]) expect(skin.heightAt(i, j)).toBeLessThan(0.02);
  });

  it("does not show the particle lattice on the coarse CPU budget", () => {
    const { spacing: s, counts } = bedFill(fallback), positions: number[] = [];
    for (let i = 0; i < counts[0]; i++) for (let k = 0; k < counts[2]; k++) for (let j = 0; j < counts[1]; j++) {
      // Disturbed the way a driven bed is: every particle a little off its place.
      const wobble = (n: number): number => ((Math.imul(i * 73 + k * 151 + j * 283 + n, 0x9e3779b1) >>> 0) / 4294967296 - 0.5) * s * 0.4;
      positions.push(-1.4 + (i + 0.5) * s + wobble(1), -0.24 + (j + 0.5) * s + wobble(2) * 0.4, -1 + (k + 0.5) * s + wobble(3));
    }
    const skin = new BedSkin({ x: 0, z: 0, size: fallback.skin, spacing: s, colorOf: () => materialColors.sand, baseId: 1, otherId: 1 });
    const particles = { positions: Float32Array.from(positions), materialIds: new Uint8Array(positions.length / 3).fill(1), count: positions.length / 3 };
    for (let n = 0; n < 3; n++) skin.update(particles);
    let step = 0;
    for (let j = 6; j < 35; j++) for (let i = 6; i < 50; i++) step = Math.max(step, Math.abs(skin.heightAt(i, j) - skin.heightAt(i + 1, j)));
    // A dropped row would be a step of about half a spacing, 0.047 m.
    expect(step).toBeLessThan(0.012);
  });

  it("draws thrown grains first and never exceeds the buffer", () => {
    const skin = make(), bed = lattice();
    skin.update(bed);
    const thrown = { positions: new Float32Array([0, 0.3, 0]), materialIds: new Uint8Array([1]), count: 1 };
    const matrices = new Float32Array(16 * 8), colors = new Float32Array(4 * 8);
    expect(skin.writeGrains(thrown, matrices, colors, 8)).toBe(1);
    expect([...matrices.slice(12, 15)].map((v) => Number(v.toFixed(3)))).toEqual([0, 0.3, 0]);
    expect(skin.writeGrains(bed, matrices, colors, 8)).toBe(8);
  });
});

describe("pump", () => {
  it("recirculates from the far end to the spout and keeps the volume", () => {
    const solver = new PbfFluidSolver({ mode: "liquid", maxParticles: 300, smoothingRadius: 0.23, bounds: basin.bounds });
    solver.emitBlock([0, 0.2, 0], [11, 3, 8]);
    const count = solver.count, pump = createPump(solver);
    let moved = 0;
    for (let i = 0; i < 30; i++) { moved += pump(1 / 60); solver.step(1 / 60); }
    expect(moved).toBe(15);
    expect(solver.count).toBe(count);
    let high = 0;
    for (let i = 0; i < count; i++) if (solver.positions[i * 3 + 1]! > 0.55) high += 1;
    expect(high).toBeGreaterThan(2);
  });
});

describe("scene", () => {
  it("bevels its props", () => {
    expect((beveledBox([1, 0.4, 0.6], 0.03).indices as Uint32Array).length / 3).toBeGreaterThan(12);
  });

  it("runs headless: the dozer's boxes turn with it, cut the sand, and the pump throws spray", async () => {
    const yard = buildYard(fallback, { reducedMotion: false });
    const app = createAuraApp(undefined as never, { scene: yard.world, physics: { bindNodes: true } });
    try {
      await app.ready();
      const runtime = createYardRuntime(app, yard);
      runtime.reset();
      for (const { sim } of yard.beds) expect(sim.solver.count).toBeGreaterThan(1500);
      const sand = yard.beds[0]!;
      const demo = createDemo();
      let input = () => demo.input(runtime.dozer, 1 / 60);
      // The app loop hands the colliders and their motion to the solvers and steps the spray, as on the page.
      app.onFrame(({ dt }) => runtime.step(input(), dt));
      for (let i = 0; i < 260; i++) app.step(1 / 60);
      const blade = app.physics.bodies.require("collider-blade"), [pose] = colliderPoses(runtime.dozer, bladeThickness(fallback));
      pose!.position.forEach((v, c) => expect(blade.position()[c]).toBeCloseTo(v, 3));
      expect(bedAt(runtime.dozer.x, runtime.dozer.z)?.id).toBe("sand");
      // Behind the blade the sand is lower than the untouched edge of the bed.
      expect(sand.skin.surfaceAt(-2.6, 1.4)).toBeLessThan(sand.skin.surfaceAt(-1.75, 0.5) - 0.03);
      const report = runtime.report();
      expect(report.beds.map((bed) => bed.solverBackend)).toEqual(["cpu", "cpu", "cpu", "cpu"]);
      expect(report.beds[0]!.steps).toBeGreaterThan(100);
      let foam = 0;
      input = () => ({ ...idleInput, bladeUp: true, pour: true });
      for (let i = 0; i < 150; i++) {
        app.step(1 / 60);
        foam = Math.max(foam, yard.spray.solver.count);
      }
      expect(foam).toBeGreaterThan(20);
      expect(app.diagnostics().errors).toEqual([]);
      expect(app.diagnostics().warnings.filter((warning) => warning.includes("use an effect node"))).toEqual([]);
      expect(yard.beds.every(({ sim }) => sim.solver.solverBudget.substeps === fallback.substeps)).toBe(true);
    } finally { app.dispose(); }
  }, 60_000);
});
