import { describe, expect, it, vi } from "vitest";
import { DRIFT_SPACING, LANE_CLEAR, RUBBLE_BUDGETS, RUBBLE_NODE_IDS, RoadRubble } from "../../../examples/saiyan-snake-way-port/art/roadRubble";
import { buildRoadSamples, frameAt } from "../../../examples/saiyan-snake-way-port/road";
import { createAutoplay } from "../../../examples/saiyan-snake-way-port/autoplay";
import { ROLL_SECTIONS, STEP, createRun, qaSnapshot, stepRun, type RunState } from "../../../examples/saiyan-snake-way-port/sim";

const samples = buildRoadSamples();
function fakeApp() {
  const live = new Map<string, { updateAttribute: ReturnType<typeof vi.fn>; setInstanceMatrices: ReturnType<typeof vi.fn> }>();
  return {
    live,
    scene: {} as unknown,
    nodes: {
      has: (id: string) => live.has(id),
      add: (node: { toJSON(): { runtime?: { id?: string } } }) => {
        const handle = { updateAttribute: vi.fn(), setInstanceMatrices: vi.fn() };
        live.set(node.toJSON().runtime!.id!, handle);
        return handle;
      },
      remove: (id: string) => { live.delete(id); }
    }
  };
}
const make = (tier: "full" | "mobile" | "minimal" | "off" = "full", reduced = false) => {
  const app = fakeApp(), rubble = new RoadRubble(app as never, samples);
  rubble.mount(tier, reduced);
  return { app, rubble };
};
const run = (s: number, over: Partial<RunState> = {}): RunState => Object.assign(createRun(), { s, speed: 36, grounded: true, laneX: 0, ents: [] }, over);
/** Road coordinates of the placed drift stones. */
const places = (rubble: RoadRubble, near: number): { s: number; lat: number; up: number }[] => Array.from({ length: rubble.placed }, (_, i) => {
  const at = [rubble.drifts[i * 16 + 12]!, rubble.drifts[i * 16 + 13]!, rubble.drifts[i * 16 + 14]!];
  let best = { d: Infinity, s: 0, lat: 0, up: 0 };
  for (let s = near - 40; s < near + 420; s += 0.5) {
    const f = frameAt(samples, s), v = at.map((x, c) => x - f.p[c]!), along = Math.abs(v[0]! * f.F[0] + v[1]! * f.F[1] + v[2]! * f.F[2]), d = Math.hypot(...v);
    if (d < 12 && along < best.d) best = { d: along, s, lat: v[0]! * f.R[0] + v[1]! * f.R[1] + v[2]! * f.R[2], up: v[0]! * f.U[0] + v[1]! * f.U[1] + v[2]! * f.U[2] };
  }
  return best;
});

describe("Serpentine road rubble", () => {
  it("mounts per tier, with every buffer sized once", () => {
    for (const [tier, nodes] of [["full", 3], ["mobile", 3], ["minimal", 1], ["off", 0]] as const) {
      const { app, rubble } = make(tier);
      expect(app.live.size, tier).toBe(nodes);
      if (tier === "off") continue;
      const b = RUBBLE_BUDGETS[tier];
      expect([rubble.drifts.length / 16, rubble.stones.capacity, rubble.dust.capacity]).toEqual([b.perDrift * b.drifts, b.stones, b.puffs]);
    }
  });

  it("banks the drifts on the road's back outside the lanes, alternating sides, also where the road is upside down", () => {
    for (const s of [400, ROLL_SECTIONS[0]!.from + ROLL_SECTIONS[0]!.len / 2]) {
      const { rubble } = make();
      rubble.update(run(s), 1 / 60);
      const all = places(rubble, s);
      expect(all.length).toBeGreaterThan(150);
      for (const p of all) {
        expect(Math.abs(p.lat)).toBeGreaterThan(LANE_CLEAR - 0.05);
        expect(Math.abs(p.lat)).toBeLessThan(5);
        expect(p.up).toBeGreaterThan(0);
        expect(p.up).toBeLessThan(2);
      }
      expect(all.some((p) => p.lat > 0) && all.some((p) => p.lat < 0)).toBe(true);
    }
  });

  it("never brings more than two drifts a second past one side of the camera", () => {
    for (const speed of [36, 70, 130, 180]) {
      const { rubble } = make();
      for (let i = 0; i < 180; i++) rubble.update(run(1500 + i * 0.001, { speed }), 1 / 60);
      const right = new Set(places(rubble, 1500).filter((p) => p.lat > 0).map((p) => Math.round(p.s / DRIFT_SPACING)));
      const ahead = RUBBLE_BUDGETS.full.drifts * DRIFT_SPACING;
      // One drift of slack: the window cuts the row at both ends.
      expect(((right.size - 1) / ahead) * speed, String(speed)).toBeLessThanOrEqual(2);
    }
  });

  it("uploads the drifts only when one falls behind, and nothing else at rest", () => {
    const { app, rubble } = make();
    for (let i = 0; i < 60; i++) rubble.update(run(500), 1 / 60);
    expect(app.live.get("serpent-rubble")!.setInstanceMatrices).toHaveBeenCalledTimes(1);
    expect(app.live.get("serpent-stones")!.setInstanceMatrices).not.toHaveBeenCalled();
    expect(app.live.get("serpent-dust")!.updateAttribute).not.toHaveBeenCalled();
  });

  it("breaks a barrier once, and throws less with reduced motion", () => {
    const thrown = (reduced: boolean): number => {
      const { rubble } = make("full", reduced), barrier = { type: "barrier", s: 600, hit: true, dead: false };
      rubble.update(run(599, { grounded: false }), 1 / 60);
      rubble.update(run(599.6, { grounded: false, ents: [barrier] as never }), 1 / 60);
      const first = rubble.stones.count;
      rubble.update(run(600.2, { grounded: false, ents: [barrier] as never }), 1 / 60);
      expect(rubble.stones.count).toBeLessThanOrEqual(first);
      return first;
    };
    const full = thrown(false);
    expect(full).toBeGreaterThan(25);
    expect(thrown(true)).toBeLessThan(full * 0.5);
  });

  it("writes finite matrices through a minute of autopilot and does not change the run", () => {
    const play = (watch: boolean) => {
      const S = createRun(), pilot = createAutoplay(), { app, rubble } = make();
      let first = -1, most = 0;
      for (let i = 0; i < 60 * 60; i++) {
        stepRun(S, pilot.next(S), STEP);
        if (!watch) continue;
        rubble.update(S, STEP);
        most = Math.max(most, rubble.stones.count);
        if (first < 0 && rubble.stones.count > 0) first = i / 60;
      }
      const upload = app.live.get("serpent-stones")!.setInstanceMatrices.mock.calls.at(-1)?.[0] as Float32Array | undefined;
      return { state: JSON.stringify(qaSnapshot(S, 0)), first, most, finite: upload ? upload.every(Number.isFinite) : true };
    };
    const seen = play(true);
    console.log("RUBBLE", JSON.stringify({ first: seen.first, most: seen.most }));
    expect(seen.finite).toBe(true);
    expect(seen.most).toBeGreaterThan(20);
    expect(seen.state).toBe(play(false).state);
  });

  it("never lets a thrown stone look large from the chase camera, and drops it before it passes", () => {
    const { app, rubble } = make(), S = createRun(), pilot = createAutoplay();
    let drawn = 0;
    for (let i = 0; i < 60 * 30; i++) {
      stepRun(S, pilot.next(S), STEP);
      rubble.update(S, STEP);
      const m = app.live.get("serpent-stones")!.setInstanceMatrices.mock.calls.at(-1)?.[0] as Float32Array | undefined;
      if (!m || i % 6 !== 0) continue;
      const f = frameAt(samples, S.s);
      for (let o = 0; o < m.length; o += 16) {
        const size = Math.hypot(m[o]!, m[o + 1]!, m[o + 2]!);
        if (size < 0.01) continue;
        drawn++;
        const ahead = (m[o + 12]! - f.p[0]) * f.F[0] + (m[o + 13]! - f.p[1]) * f.F[1] + (m[o + 14]! - f.p[2]) * f.F[2];
        expect(ahead).toBeGreaterThan(-4);
        if (ahead < 30) expect(size / Math.max(1, ahead + 6)).toBeLessThan(0.04);
      }
    }
    expect(drawn).toBeGreaterThan(500);
  });

  it("starts clean on a restart and lets go of a replaced scene", () => {
    const { app, rubble } = make();
    rubble.update(run(700), 1 / 60);
    rubble.update(run(703), 1 / 60);
    expect(rubble.stones.count).toBeGreaterThan(0);
    rubble.update(run(-46), 1 / 60);
    expect(rubble.stones.count).toBe(0);
    const old = app.live.get("serpent-rubble")!, calls = old.setInstanceMatrices.mock.calls.length;
    app.scene = {};
    rubble.update(run(900), 1 / 60);
    expect(old.setInstanceMatrices.mock.calls.length).toBe(calls);
    rubble.mount("full", false);
    expect([...app.live.keys()].sort()).toEqual([...RUBBLE_NODE_IDS].sort());
    rubble.dispose();
    expect(app.live.size).toBe(0);
  });
});
