// Moves the yard each frame: dozer, colliders, beds, pump. No DOM, so the same code runs headless in the unit tests.
import type { AuraApp } from "@aura3d/engine";
import { bladeThickness } from "./budgets";
import { SETTLE_SECONDS, bedsToStep, createDozer, stepDozer, type DozerState, type DriveInput } from "./drive";
import { basin, beds, type BedMaterial } from "./layout";
import { fillBed, type Yard } from "./stage";
import { TRACK, bladeEdge, colliderPoses, writeLinkMatrices } from "./tracks";

/** Seconds the water keeps moving after the pump stops; then it holds its last surface and costs nothing. */
const WATER_SETTLE = 5;

/** The water runs at a fixed 30 Hz, whatever the display does; its surface is rebuilt less often than that. */
const WATER_STEP = 1 / 30;
/** Particles a second and their speed at the spout: close enough together to stay one stream, which thins into drops. */
const POUR = { rate: 30, down: 2.2, along: 0.25 } as const;

/**
 * Recirculating pump: takes the deepest particles from the far end of the tank and sends them out of the spout in single
 * file, so the water level stays put however long the visitor pours. The solver's arrays are public.
 */
export function createPump(solver: Yard["water"]["solver"]) {
  let due = 0;
  return (dt: number): number => {
    due = Math.min(due + POUR.rate * dt, 4);
    let moved = 0;
    while (due >= 1) {
      due -= 1;
      const { positions, velocities, count } = solver;
      let intake = -1;
      for (let i = 0; i < count; i++) if (positions[i * 3]! > 0.05 && (intake < 0 || positions[i * 3 + 1]! < positions[intake * 3 + 1]!)) intake = i;
      if (intake < 0) break;
      // A particle that was due part-way through the step has already left the spout, which keeps the spacing even.
      const o = intake * 3, age = due / POUR.rate;
      positions[o] = basin.spout[0] + POUR.along * age;
      positions[o + 1] = basin.spout[1] - POUR.down * age;
      positions[o + 2] = basin.spout[2];
      velocities[o] = POUR.along;
      velocities[o + 1] = -POUR.down;
      velocities[o + 2] = 0;
      moved += 1;
    }
    return moved;
  };
}

export function createYardRuntime(app: AuraApp, yard: Yard) {
  const { budget, water, spray } = yard;
  const depth = bladeThickness(budget);
  const links = new Float32Array(TRACK.links * 2 * 16);
  const grains = { matrices: new Float32Array(budget.grains * 16), colors: new Float32Array(budget.grains * 4) };
  const awake = new Map<BedMaterial, number>();
  const landed = new Map<BedMaterial, number>();
  const stats = yard.beds.map(({ bed }) => ({ id: bed.id, substeps: 0, steps: 0 }));
  let dozer = createDozer(), pump = createPump(water.solver), waterAwake = 0, waterClock = 0, filled = false;
  /** Beds whose particles changed since their surface was drawn, longest waiting first. */
  const stale: Yard["beds"][number][] = [];
  let drawSkipped = false;

  for (const { bed } of yard.beds) app.nodes.require(`sim-${bed.id}`).setVisible(false);
  for (const { id } of colliderPoses(dozer, depth)) app.nodes.require(id).setVisible(false);

  function drawBed(entry: Yard["beds"][number], blend: number): void {
    const { bed, sim, skin } = entry;
    skin.update(sim.solver, blend);
    const surface = app.nodes.require(`skin-${bed.id}`);
    surface.updateAttribute?.("position", { array: skin.positions, skipBoundsRefresh: true });
    surface.updateAttribute?.("normal", { array: skin.normals, skipBoundsRefresh: true });
    surface.updateAttribute?.("color", { array: skin.colors, skipBoundsRefresh: true });
    const count = skin.writeGrains(sim.solver, grains.matrices, grains.colors, budget.grains);
    if (count > 0) app.nodes.require(`grains-${bed.id}`).setInstanceMatrices(grains.matrices, count, grains.colors);
  }

  /** Put the nodes where the dozer is, then copy the hidden collider boxes to their physics bodies. */
  function pose(dt: number): void {
    const body = app.nodes.require("dozer");
    body.setPosition(dozer.x, dozer.height, dozer.z);
    body.setRotation(0, dozer.heading, 0);
    app.nodes.require("blade").setPosition(0, bladeEdge(dozer) - dozer.height, 0);
    writeLinkMatrices(dozer, links);
    app.nodes.require("links").setInstanceMatrices(links, TRACK.links * 2);
    for (const { id, position } of colliderPoses(dozer, depth)) {
      const node = app.nodes.require(id);
      node.setPosition(...position);
      node.setRotation(0, dozer.heading, 0);
    }
    app.physics.step(dt > 0 ? dt : 1 / 60);
  }

  function reset(): void {
    dozer = createDozer();
    pump = createPump(water.solver);
    yard.beds.forEach((entry, i) => {
      entry.sim.solver.clear();
      // A bed that lost the GPU runs on the CPU, which cannot afford the GPU's step count.
      entry.sim.solver.setSolverBudget({ substeps: entry.sim.solver.backend === "webgpu" ? budget.substeps : Math.min(3, budget.substeps) });
      fillBed(entry.bed, entry.sim, budget);
      awake.set(entry.bed.id, SETTLE_SECONDS);
      landed.set(entry.bed.id, entry.sim.solver.gpuReadbacksLanded);
      stats[i] = { id: entry.bed.id, substeps: 0, steps: 0 };
      drawBed(entry, 1);
    });
    stale.length = 0;
    const { min, max } = basin.bounds, spacing = budget.water.smoothingRadius * 0.55;
    const nx = Math.floor((max[0] - min[0]) / spacing) - 1, nz = Math.floor((max[2] - min[2]) / spacing) - 1;
    water.solver.clear();
    spray.solver.clear();
    const ny = Math.ceil(budget.water.particles / (nx * nz));
    water.emitBlock([0, (ny * spacing) / 2 + 0.02, 0], [nx, ny, nz], spacing);
    waterAwake = WATER_SETTLE;
    waterClock = 0;
    filled = true;
    pose(0);
  }

  function step(input: DriveInput, dt: number): void {
    if (!filled || dt <= 0) return;
    stepDozer(dozer, input, dt);
    pose(dt);
    const chosen = bedsToStep(dozer, awake, dt, budget.bedsPerFrame);
    yard.beds.forEach((entry, i) => {
      const { bed, sim } = entry, { solver } = sim;
      const stepping = chosen.includes(bed);
      if (stepping) {
        const metrics = sim.step(dt);
        stats[i] = { id: bed.id, substeps: metrics.substeps, steps: metrics.step };
      }
      // On the GPU the particles come back a frame or two later, also after a bed's last step.
      const fresh = solver.backend === "webgpu" ? solver.gpuReadbacksLanded !== landed.get(bed.id) : stepping;
      if (!fresh) return;
      landed.set(bed.id, solver.gpuReadbacksLanded);
      if (!stale.includes(entry)) stale.push(entry);
    });
    waterAwake = input.pour ? WATER_SETTLE : Math.max(0, waterAwake - dt);
    waterClock = waterAwake > 0 ? Math.min(waterClock + dt, 2 * WATER_STEP) : 0;
    const waterDue = waterClock >= WATER_STEP - 1e-6;
    if (waterDue) {
      waterClock -= WATER_STEP;
      if (input.pour) pump(WATER_STEP);
      water.step(WATER_STEP);
    }
    // One bed surface a frame, and none in a frame that also moved the water unless the last one was skipped too.
    drawSkipped = waterDue && !drawSkipped;
    const next = drawSkipped ? undefined : stale.shift();
    if (next) drawBed(next, 0.75);
  }

  return {
    get dozer(): DozerState { return dozer; },
    get filled(): boolean { return filled; },
    /** True once every bed has come to rest after a fill, or is only moving because of the dozer. */
    get settled(): boolean { return filled && beds.every((bed) => (awake.get(bed.id) ?? 0) <= 0 || stats.find((s) => s.id === bed.id)!.steps > 60); },
    reset,
    step,
    report() {
      return {
        beds: yard.beds.map(({ bed, sim: { solver } }, i) => ({
          id: bed.id, particles: solver.count, capacity: solver.particleCapacity, solverBackend: solver.backend,
          substeps: stats[i]!.substeps, steps: stats[i]!.steps, awake: (awake.get(bed.id) ?? 0) > 0,
          gridDims: solver.gridDims, readbacks: solver.gpuReadbacksLanded, fallbackReason: solver.gpuFallbackReason ?? null
        })),
        water: { particles: water.solver.count, solverBackend: "cpu" as const, awake: waterAwake > 0 },
        spray: { particles: spray.solver.count, capacity: spray.solver.maxParticles, solverBackend: "cpu" as const }
      };
    }
  };
}
export type YardRuntime = ReturnType<typeof createYardRuntime>;
