import { describe, expect, it } from "vitest";
import type { AuraApp } from "@aura3d/engine";
import { LiveRuts, MOON_GRAVITY, MoonGrains, REGOLITH_BUDGETS, RUT_COLUMNS, RUT_RIDERS, createRegolith, wornLane, wornRuts, type RegolithRider } from "../../../apps/showcase-strange-orbit-port/src/art/regolith";
import { COURSE_LENGTH, OPAL, SPLIT } from "../../../examples/strange-orbit-port/course";

const up = { x: 0, y: 1, z: 0 }, forward = { x: 1, y: 0, z: 0 };
const rider = (x: number, extra: Partial<RegolithRider> = {}): RegolithRider => ({ at: { x, y: 0, z: 0 }, up, forward, grounded: true, speed: 30, lean: 0, boosting: false, ...extra });
const fakeApp = (backend = "webgpu") => {
  const calls: string[] = [];
  const node = (id: string) => ({ setVisible: (on: boolean) => calls.push(id + (on ? ":on" : ":off")), setInstanceMatrices: () => calls.push(id + ":matrices"), updateAttribute: (name: string) => calls.push(id + ":" + name) });
  return { calls, app: { backend, nodes: { get: node } } as unknown as AuraApp };
};

describe("Craterline regolith", () => {
  it("keeps the worn ruts finite, inside the road and inside the split's narrow ribbon", () => {
    const mesh = wornRuts(4, 1.45);
    expect(mesh.positions.every(Number.isFinite)).toBe(true);
    expect(mesh.indices.length / 3).toBeLessThan(45_000);
    for (let s = 0; s <= COURSE_LENGTH; s += 2) for (let i = 0; i < 4; i++) {
      expect(Math.abs(wornLane(i, s))).toBeLessThan(s > SPLIT.start && s < SPLIT.end ? 3.8 : 9.5);
      expect(Math.abs(wornLane(i, s))).toBeGreaterThan(0.6);
    }
  });

  it("draws no worn rut over the opal steps, where the main road is missing", () => {
    const rows = Math.ceil(COURSE_LENGTH / 1.45) + 1, mesh = wornRuts(1, 1.45);
    for (let r = 0; r < rows; r++) {
      const s = (COURSE_LENGTH * r) / (rows - 1);
      if (s < OPAL.start || s > OPAL.end) continue;
      const a = r * RUT_COLUMNS * 3, b = a + (RUT_COLUMNS - 1) * 3;
      expect(Math.hypot(mesh.positions[a]! - mesh.positions[b]!, mesh.positions[a + 2]! - mesh.positions[b + 2]!)).toBeLessThan(1e-3);
    }
  });

  it("raises ridges above the bed and starts a new rut after a jump", () => {
    const ruts = new LiveRuts(32);
    for (let x = 0; x < 30; x += 2) ruts.add(0, { x, y: 0, z: 0 }, up, forward);
    const mid = 12 * RUT_COLUMNS * 3;
    expect(ruts.mesh.positions[mid + 4]!).toBeGreaterThan(0.06);
    expect(ruts.mesh.positions[mid + 7]!).toBeLessThan(0.04);
    ruts.lift(0);
    ruts.add(0, { x: 36, y: 0, z: 0 }, up, forward);
    const folded = Array.from({ length: 32 }, (_, r) => ruts.mesh.positions[r * RUT_COLUMNS * 3 + 1]!).filter((y) => Math.abs(y + 0.2) < 1e-6);
    expect(folded.length).toBeGreaterThanOrEqual(1);
    ruts.clear();
    expect(ruts.active).toBe(false);
    expect(ruts.mesh.positions.every((v) => v === 0)).toBe(true);
  });

  it("throws grains on moon-gravity arcs along the track's own up, and lets them rest", () => {
    const grains = new MoonGrains(4), side = { x: 0, y: 0, z: 1 };
    grains.emit({ x: 0, y: 0, z: 0 }, side, 0, 0, 2, 0.1, 1);
    let peak = 0, seconds = 0;
    while (grains.active && seconds < 10) { grains.step(1 / 60); peak = Math.max(peak, grains.matrices[14]!); seconds += 1 / 60; }
    expect(peak).toBeCloseTo(0.12 + 4 / (2 * MOON_GRAVITY), 1);
    expect(seconds).toBeGreaterThan(3);
    expect(grains.step(1 / 60)).toBe(true);
    expect(grains.step(1 / 60)).toBe(false);
  });

  it("stays within its budget, repeats for the same input and is silent when idle", () => {
    const play = () => {
      const { app, calls } = fakeApp(), fx = createRegolith({ high: true, reducedMotion: false });
      let most = 0;
      for (let f = 0; f < 300; f++) { fx.update(app, Array.from({ length: 6 }, (_, i) => rider(f * 0.5 + i * 9, { lean: 0.2 })), true, 1 / 60); most = Math.max(most, fx.grains.count); }
      return { fx, app, calls, most };
    };
    const a = play(), b = play();
    expect(a.most).toBeGreaterThan(60);
    expect(a.most).toBeLessThanOrEqual(REGOLITH_BUDGETS.full.grains);
    expect([...a.fx.grains.matrices]).toEqual([...b.fx.grains.matrices]);
    a.fx.reset();
    a.fx.update(a.app, [], false, 1 / 60);
    a.fx.update(a.app, [], false, 1 / 60);
    a.calls.length = 0;
    a.fx.update(a.app, [], false, 1 / 60);
    expect(a.calls).toEqual([]);
  });

  it("throws less on WebGL2 and under reduced motion, and answers a landing", () => {
    const thrown = (backend: string, reducedMotion: boolean) => {
      const { app } = fakeApp(backend), fx = createRegolith({ high: true, reducedMotion });
      for (let f = 0; f < 60; f++) fx.update(app, [rider(f * 0.5)], true, 1 / 60);
      const before = fx.grains.count;
      fx.land(rider(30));
      return { before, burst: fx.grains.count - before };
    };
    const full = thrown("webgpu", false), small = thrown("webgl2", false), calm = thrown("webgpu", true);
    expect(full.burst).toBeGreaterThan(20);
    expect(small.before).toBeLessThan(full.before);
    expect(calm.before).toBeLessThan(full.before);
    expect(RUT_RIDERS).toBe(6);
  });
});
