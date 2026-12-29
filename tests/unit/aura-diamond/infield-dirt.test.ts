import { describe, expect, it } from "vitest";
import { BED, DIRT_BUDGETS, DIRT_NODE_IDS, GougeField, InfieldDirt, PlateBed, createPlateSim, fillPlate, groundAt } from "../../../apps/showcase-aura-diamond-3d/src/infieldDirt";

const CLAY = [0.33, 0.15, 0.07] as const, CHALK = [0.86, 0.78, 0.6] as const;
const PARK = { clay: "#9c6d4c", chalk: "#efe4cc", night: false, gravity: 9.8 };
const DT = 1 / 60;

function mockApp() {
  const live = new Map<string, { uploads: number }>();
  const app = {
    scene: {} as unknown,
    nodes: {
      has: (id: string) => live.has(id),
      remove: (id: string) => live.delete(id),
      add(node: { toJSON(): { runtime?: { id?: string } } }) {
        const state = { uploads: 0 };
        live.set(node.toJSON().runtime!.id!, state);
        const handle = {
          setVisible: () => handle,
          setInstanceMatrices() { state.uploads++; return handle; },
          updateAttribute(_name: string, update: { array: Float32Array }) { expect(update.array.every(Number.isFinite)).toBe(true); state.uploads++; return handle; }
        };
        return handle;
      }
    }
  };
  return { live, app: app as unknown as ConstructorParameters<typeof InfieldDirt>[0] & { scene: unknown } };
}

describe("Aura Diamond infield dirt", () => {
  it("presses a shoe into the plate bed: a dark hollow with a raised rim, and a level bed after raking", () => {
    const bed = new PlateBed(DIRT_BUDGETS.mobile.bed, CLAY, CHALK);
    const level = bed.heightAt(-0.8, 0.3);
    expect(bed.press(-0.8, 0.3, 0, 1, 0.02)).toBe(true);
    expect(level - bed.heightAt(-0.8, 0.3)).toBeGreaterThan(0.015);
    // never under the home circle's clay, which would cover it
    expect(Math.min(...bed.positions.filter((_, i) => i % 3 === 1).filter((y) => y > BED.rim + 0.02))).toBeGreaterThan(0.048);
    let rim = 0;
    for (let x = -1.1; x < -0.5; x += 0.02) rim = Math.max(rim, bed.heightAt(x, 0.3));
    expect(rim - level).toBeGreaterThan(0.015);
    expect(bed.press(-0.8, 0.3, 0, 1, 0.02)).toBe(false);
    bed.rake();
    expect(bed.heightAt(-0.8, 0.3)).toBeCloseTo(level, 6);
  });

  it("runs the same bed on the physics.mpm solver: it settles level, and a dragged shoe leaves a trench with a rim", { timeout: 120_000 }, () => {
    const plate = createPlateSim(26, 8192), bed = new PlateBed(DIRT_BUDGETS.full.bed, CLAY, CHALK), { solver } = plate.sim;
    const total = plate.counts[0] * plate.counts[1] * plate.counts[2];
    expect(total).toBeLessThanOrEqual(8192);
    expect(fillPlate(plate)).toBe(total);
    for (let i = 0; i < 30; i++) solver.step(DT);
    bed.gather(solver, plate.spacing);
    const level = bed.heightAt(-0.95, 0.3);
    expect(Math.abs(level - BED.rest)).toBeLessThan(0.025);
    // a front-foot stride: 30 cm across the box at 1.2 m/s, the sole 2 cm off the bottom
    for (let i = 0; i < 50; i++) {
      const x = -1.12 + Math.min(1, i / 15) * 0.3;
      solver.setColliders([{ shape: "capsule", position: [x, 0.091, 0.3], rotation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2], dimensions: [0.066, 0.1, 0], linearVelocity: [i < 15 ? 1.2 : 0, 0, 0], friction: 0.7 }]);
      solver.step(DT);
    }
    bed.gather(solver, plate.spacing);
    let rim = 0;
    for (let x = -1.3; x < -0.6; x += 0.02) for (let z = 0; z < 0.8; z += 0.04) rim = Math.max(rim, bed.heightAt(x, z));
    expect(level - bed.heightAt(-0.97, 0.3)).toBeGreaterThan(0.012);
    expect(rim - level).toBeGreaterThan(0.01);
    expect([...solver.positions.subarray(0, solver.count * 3)].every(Number.isFinite)).toBe(true);
  });

  it("keeps the full bed's particle budget at or under 16,000", () => {
    const { counts } = createPlateSim(DIRT_BUDGETS.full.mpm!.gridResolution);
    expect(counts[0] * counts[1] * counts[2]).toBeLessThanOrEqual(16_000);
    expect(DIRT_BUDGETS.mobile.mpm).toBeNull();
    expect(DIRT_BUDGETS.minimal.grains + DIRT_BUDGETS.minimal.puffs).toBe(0);
  });

  it("cuts gouges with a hollow, a rim and upward faces, and reuses its oldest slot", () => {
    const field = new GougeField(4, CLAY), slots = [0, 1, 2, 3, 4].map((i) => field.cut(i * 2, -14, 0.6, -0.8, 1.4, 0.8, 0.09));
    expect(slots).toEqual([0, 1, 2, 3, 0]);
    const ys = [...field.positions.subarray(0, field.perSlot * 3)].filter((_, i) => i % 3 === 1), ground = groundAt(8, -14).y;
    expect(Math.max(...ys) - ground).toBeGreaterThan(0.05);
    expect(Math.min(...ys)).toBeLessThan(ground);
    const { positions, indices } = field.geometry() as unknown as { positions: Float32Array; indices: Uint32Array };
    for (let t = 0; t < indices.length; t += 3) {
      const [a, b, c] = [indices[t]! * 3, indices[t + 1]! * 3, indices[t + 2]! * 3];
      expect((positions[b + 2]! - positions[a + 2]!) * (positions[c]! - positions[a]!) - (positions[b]! - positions[a]!) * (positions[c + 2]! - positions[a + 2]!)).toBeGreaterThan(0);
    }
  });

  it("knows the dirt from the grass", () => {
    for (const [x, z] of [[0, 0.4], [0, -16.5], [12.73, -12.73], [6.4, -6.4], [0, -20]] as const) expect(groundAt(x, z).dirt, `${x},${z}`).toBe(true);
    for (const [x, z] of [[-30, -52], [22, -10], [0, -60]] as const) expect(groundAt(x, z).dirt, `${x},${z}`).toBe(false);
  });

  it("reacts to a landing ball and to a player pulling up, but not to walking, waiting or a teleport", () => {
    const { live, app } = mockApp(), dirt = new InfieldDirt(app);
    dirt.mount(PARK, "mobile", false);
    expect([...live.keys()].sort()).toEqual(DIRT_NODE_IDS.filter((id) => id !== "diamond-dirt-sim" && id !== "diamond-dirt-flying").slice().sort());
    dirt.landing(3, -14, 4, -18, -12);
    expect(dirt.gouges.used).toBe(1);
    expect(dirt.clods.count).toBeGreaterThan(20);
    for (let i = 0; i < 60; i++) dirt.player("coach", 0.02 * i, -14, true, DT);
    dirt.player("runner-1", 12.73, -12.73, true, DT);
    dirt.player("runner-1", 0, -25.46, true, DT);
    expect(dirt.gouges.used).toBe(1);
    // first to second in 0.95 s with the game's own easing
    for (let i = 0; i <= 70; i++) { const t = Math.min(1, (i * DT) / 0.95), k = t * t * (3 - 2 * t); dirt.player("runner-0", 12.73 * (1 - k), -12.73 * (1 + k), true, DT); }
    expect(dirt.gouges.used).toBe(2);
    for (let i = 0; i < 900; i++) { dirt.update(DT); expect(dirt.clods.count).toBeLessThanOrEqual(DIRT_BUDGETS.mobile.grains); }
    const uploads = () => [...live.values()].reduce((n, s) => n + s.uploads, 0), idle = uploads();
    for (let i = 0; i < 60; i++) dirt.update(DT);
    expect(uploads()).toBe(idle);
  });

  it("stops touching its nodes the moment the park is replaced, and disposes them", () => {
    const { live, app } = mockApp(), dirt = new InfieldDirt(app);
    dirt.mount(PARK, "full", false);
    expect(live.size).toBe(DIRT_NODE_IDS.length);
    app.scene = {};
    const uploads = [...live.values()].reduce((n, s) => n + s.uploads, 0);
    dirt.landing(0, -14, 1, -5, -5);
    dirt.swing(-0.8, 0.3, 2);
    dirt.update(DT);
    expect([...live.values()].reduce((n, s) => n + s.uploads, 0)).toBe(uploads);
    dirt.mount(PARK, "off", false);
    expect(dirt.mounted).toBe(false);
    dirt.mount(PARK, "minimal", false);
    dirt.dispose();
    for (const id of ["diamond-dirt-bed", "diamond-dirt-gouges"]) expect(live.has(id)).toBe(false);
  });
});
