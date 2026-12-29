import { describe, expect, it } from "vitest";
import { createAuraApp, scene } from "@aura3d/engine";
import { LANDING_BUDGETS, LANDING_REARM, SparkPool, createLandingFx } from "../../../apps/showcase-roadster-rush/src/render/landingFx";

const DT = 1 / 60, SPEED = 55, LENS = 5.2;

function recorder() {
  const writes: string[] = [], shown = new Map<string, boolean>(), matrices = new Map<string, Float32Array>();
  const nodes = { get: (id: string) => ({
    setVisible: (on: boolean) => { shown.set(id, on); writes.push(id); },
    setPosition: () => { writes.push(id); },
    setInstanceMatrices: (m: Float32Array) => { matrices.set(id, m.slice()); writes.push(id); },
    updateAttribute: () => { writes.push(id); }
  }) } as never;
  return { nodes, writes, shown, matrices };
}
/** Runs the camera forward (-z) with the car for `seconds`. */
function run(fx: ReturnType<typeof createLandingFx>, nodes: never, seconds: number, from = 0, speed = SPEED): number {
  let z = from;
  for (let t = 0; t < seconds; t += DT) { z -= speed * DT; fx.frame(nodes, { dt: DT, speed, offset: [0, 0, -z], lensZ: LENS }); }
  return z;
}
const visible = (m: Float32Array): number[][] => Array.from({ length: m.length / 16 }, (_, i) => [...m.slice(i * 16, i * 16 + 16)]).filter((r) => r[13]! > -100 && Math.hypot(r[8]!, r[9]!, r[10]!) > 0.02);

describe("Apex Overdrive landings", () => {
  it("throws sparks that stay in front of the chase camera at road speed for a quarter of a second", () => {
    const fx = createLandingFx("full"), r = recorder();
    expect(fx.land(0, 0, -1.15, SPEED, 1)).toBe(true);
    run(fx, r.nodes, 0.25);
    const streaks = visible(r.matrices.get("apex-landing-sparks")!), chips = visible(r.matrices.get("apex-landing-chips")!);
    expect(streaks.filter((m) => m[14]! < LENS - 1.5).length).toBeGreaterThan(40);
    expect(chips.filter((m) => m[14]! < LENS).length).toBeGreaterThan(8);
    // wider than the car (1.9 m), and never a streak at the lens
    expect(Math.max(...streaks.map((m) => m[12]!)) - Math.min(...streaks.map((m) => m[12]!))).toBeGreaterThan(3);
    for (const m of streaks) if (m[14]! > LENS - 1.2) expect(Math.hypot(m[0]!, m[2]!)).toBeLessThan(0.001);
  });

  it("bursts at most twice a second however often the car touches down", () => {
    const fx = createLandingFx("full"), r = recorder();
    let z = 0;
    const at: number[] = [];
    // time read from the distance driven, so it is the time the effect saw
    while (z > -6 * SPEED) { if (fx.land(0, 0, z, SPEED, 0.3)) at.push(-z / SPEED); z = run(fx, r.nodes, 0.1, z); }
    expect(at.length).toBeGreaterThan(6);
    for (const t of at) expect(at.filter((u) => u >= t && u < t + 1).length).toBeLessThanOrEqual(2);
    expect(LANDING_REARM).toBeGreaterThan(1 / 3);
  });

  it("chips come to rest on the road inside the barriers when the car stops, then go", () => {
    const fx = createLandingFx("full"), r = recorder();
    fx.wreck(7.2, 0, 0, 20);
    for (let t = 0; t < 2.2; t += DT) fx.frame(r.nodes, { dt: DT, speed: 0, offset: [0, 0, 0], lensZ: LENS });
    const rest = visible(r.matrices.get("apex-landing-chips")!);
    expect(rest.length).toBeGreaterThan(8);
    for (const m of rest) { expect(m[13]!).toBeLessThan(0.4); expect(m[13]!).toBeGreaterThan(-0.01); expect(Math.abs(m[12]!)).toBeLessThan(10.6); }
    for (let t = 0; t < 4; t += DT) fx.frame(r.nodes, { dt: DT, speed: 0, offset: [0, 0, 0], lensZ: LENS });
    expect(fx.active).toBe(false);
    expect([...r.shown.values()]).toEqual([false, false, false]);
    r.writes.length = 0;
    run(fx, r.nodes, 0.2);
    expect(r.writes).toEqual([]);
  });

  it("repeats after clear, throws nothing on the minimal tier, at a zero share or after dispose", () => {
    const shot = (fx: ReturnType<typeof createLandingFx>) => { const r = recorder(); fx.land(0, 0, 0, SPEED, 1); run(fx, r.nodes, 0.1); return [...r.matrices.get("apex-landing-sparks")!]; };
    const fx = createLandingFx("full"), first = shot(fx);
    fx.clear();
    expect(fx.active).toBe(false);
    expect(shot(fx)).toEqual(first);
    const low = createLandingFx("minimal");
    expect([low.nodes.length, low.land(0, 0, 0, SPEED, 1), low.bursts]).toEqual([0, false, 0]);
    const off = createLandingFx("full", () => 0);
    off.land(0, 0, 0, SPEED, 1);
    expect(off.active).toBe(false);
    fx.dispose();
    expect([fx.land(0, 0, 0, SPEED, 1), fx.active]).toEqual([false, false]);
    expect(LANDING_BUDGETS.small.sparks).toBeLessThan(LANDING_BUDGETS.full.sparks);
  });

  it("keeps each streak a right-handed box along its flight and never outgrows its pool", () => {
    const pool = new SparkPool(4);
    for (let i = 0; i < 9; i++) pool.emit(i, 1, -5, 3, 2, -10, 0.5, 0, 0.03);
    expect(pool.count).toBe(4);
    pool.step(DT, -30, 0, 0, 0, LENS);
    const m = visible(pool.matrices)[0]!, det = m[0]! * (m[5]! * m[10]! - m[6]! * m[9]!) - m[4]! * (m[1]! * m[10]! - m[2]! * m[9]!) + m[8]! * (m[1]! * m[6]! - m[2]! * m[5]!);
    expect(det).toBeGreaterThan(0);
    expect(m[0]! * m[8]! + m[1]! * m[9]! + m[2]! * m[10]!).toBeCloseTo(0, 6);
  });

  it("mounts and draws in a real scene", () => {
    const fx = createLandingFx("full"), app = createAuraApp(undefined, { scene: scene().addMany([...fx.nodes]), autoStart: false });
    try {
      fx.land(0, 0, 0, SPEED, 1);
      expect(() => run(fx, app.nodes as never, 0.3)).not.toThrow();
      for (const id of ["apex-landing-sparks", "apex-landing-chips", "apex-landing-dust"]) expect(app.nodes.has(id)).toBe(true);
    } finally {
      app.dispose?.();
    }
  });
});
