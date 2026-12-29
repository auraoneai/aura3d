import { describe, expect, it, vi } from "vitest";
import { DEFAULT_POLICY, policyActions } from "../../../examples/ninja-runner-port/autopilot";
import { groundHeight, pathWidth } from "../../../examples/ninja-runner-port/course";
import { SIM_STEP, applyAction, createState, drainEvents, startRun, stepSim } from "../../../examples/ninja-runner-port/sim";
import { LoosePieces, PUDDLES, PUDDLES_ID, STREET_BUDGETS, createStreetFx, groundKind, puddleAt, type StreetFx } from "../../../examples/ninja-runner-port/streetFx";

const SKY = [0.2, 0.2, 0.4] as const;
function stage() {
  const node = { setInstanceMatrices: vi.fn(), setVisible: vi.fn(), setPosition: vi.fn(), setUniform: vi.fn(), updateAttribute: vi.fn() };
  return { node, nodes: { get: () => node as never } };
}
/** Plays the autoplay run to its end. */
function run(fx: StreetFx, each: (s: number) => void) {
  const state = createState(), { nodes } = stage();
  startRun(state);
  drainEvents(state);
  for (let t = 0; state.phase === "running" && t < 150; t += SIM_STEP) {
    for (const action of policyActions(state, DEFAULT_POLICY)) applyAction(state, action);
    stepSim(state, SIM_STEP);
    const before = JSON.stringify([state.s, state.x, state.y, state.score]);
    fx.update(nodes, state, drainEvents(state), SIM_STEP, t, SKY, SKY, SKY);
    if (JSON.stringify([state.s, state.x, state.y, state.score]) !== before) throw new Error("the effects changed the run");
    each(state.s);
  }
  return state;
}
const indexed = (node: unknown) => (node as { toJSON(): { geometry: { positions: ArrayLike<number>; indices: ArrayLike<number> } } }).toJSON();

describe("shadowstep street effects", () => {
  it("lays puddles only on level street, inside the path, and never three a second", () => {
    expect(PUDDLES.length).toBeGreaterThan(25);
    PUDDLES.forEach((p, i) => {
      expect(groundKind(p.s)).toBe("street");
      expect(Math.abs(p.lat)).toBeLessThan(pathWidth(p.s) / 2);
      expect(Math.abs(groundHeight(p.s + 1) - groundHeight(p.s - 1))).toBeLessThan(0.1);
      expect(puddleAt(p.s, p.lat)).toBe(i);
      // Both ends count as wet, and the sheet lies on the street between its corners.
      for (const end of [-0.8, 0.8]) expect(puddleAt(p.s + end * p.along, p.lat)).toBe(i);
      for (const half of [-1, 1]) expect(Math.abs(groundHeight(p.s + half * p.along * 0.25) - (groundHeight(p.s) + groundHeight(p.s + half * p.along * 0.5)) / 2)).toBeLessThan(0.015);
      if (i) expect(p.s - PUDDLES[i - 1]!.s).toBeGreaterThanOrEqual(13);
    });
  });

  it.each(["full", "small", "minimal"] as const)("splashes on the street, breaks tiles on the roofs and stays inside the %s budget", (tier) => {
    const fx = createStreetFx({ low: false, reducedMotion: false, tier }), { pieces, puffs, splash } = STREET_BUDGETS[tier];
    let wet = 0, roof = 0, forest = 0;
    const state = run(fx, (s) => {
      const f = fx.water.field;
      if (fx.pieces.live > pieces || fx.dust.count > puffs || f.liveDrops > splash.drops || f.liveSheets > splash.sheets) throw new Error("over budget");
      if (groundKind(s) === "street" && f.active) wet++;
      if (groundKind(s) === "roof") roof = Math.max(roof, fx.pieces.live);
      if (groundKind(s) === "forest") forest = Math.max(forest, fx.pieces.live);
    });
    expect(state.phase).toBe("won");
    expect(wet).toBeGreaterThan(100);
    if (tier === "full") { expect(roof).toBeGreaterThan(20); expect(forest).toBeGreaterThan(15); }
    if (tier === "minimal") expect(roof + forest).toBe(0);
  }, 60_000);

  it("throws a sheet of water on a landing only, never on a footfall", () => {
    const fx = createStreetFx({ low: false, reducedMotion: false, tier: "full" }), { nodes } = stage(), puddle = PUDDLES[3]!;
    const state = { ...createState(), phase: "running" as const, x: puddle.lat, speed: 25 };
    for (let s = puddle.s - 6; s < puddle.s + 3; s += 0.4) fx.update(nodes, { ...state, s }, [], 1 / 60, 0, SKY, SKY, SKY);
    expect(fx.water.field.liveDrops).toBeGreaterThan(0);
    expect(fx.water.field.liveSheets).toBe(0);
    fx.update(nodes, { ...state, s: puddle.s }, [{ type: "land" }], 1 / 60, 0, SKY, SKY, SKY);
    expect(fx.water.field.liveSheets).toBe(1);
  });

  it("a loose tile slides down the roof and drops off the eaves", () => {
    const pieces = new LoosePieces(1), s = 730, half = pathWidth(s) / 2;
    pieces.throw(s, 1, groundHeight(s) + 0.4, 2, 1.5, 1, 0.4, 3, 0.3, 4, [1, 1, 1]);
    const heights: number[] = [];
    for (let i = 0; i < 200 && pieces.live; i++) { pieces.step(1 / 60); heights.push(pieces.matrices[13]!); }
    const shown = heights.filter((y) => y > -800);
    expect(Math.max(...shown.slice(0, 20))).toBeGreaterThan(groundHeight(s) - half * 0.35 - 1);
    expect(Math.min(...shown)).toBeLessThan(groundHeight(s) - 6);
  });

  it("is still while idle, clears on a new run, and puddles face up", () => {
    const fx = createStreetFx({ low: false, reducedMotion: false, tier: "full" }), { node, nodes } = stage(), state = createState();
    fx.pieces.throw(700, 0, groundHeight(700) + 1, 1, 1, 1, 0, 1, 0.3, 2, [1, 1, 1]);
    fx.reset();
    expect(fx.pieces.live + fx.dust.count).toBe(0);
    for (let i = 0; i < 8; i++) fx.update(nodes, state, [], 1 / 60, 0, SKY, SKY, SKY);
    node.setInstanceMatrices.mockClear();
    node.updateAttribute.mockClear();
    for (let i = 0; i < 20; i++) fx.update(nodes, state, [], 1 / 60, 0, SKY, SKY, SKY);
    expect(node.setInstanceMatrices).not.toHaveBeenCalled();
    expect(node.updateAttribute).not.toHaveBeenCalled();

    const puddles = fx.nodes.map((n) => indexed("toJSON" in n ? n : { toJSON: () => n }) as never as { runtime: { id: string }; geometry: { positions: ArrayLike<number>; indices: ArrayLike<number> } }).find((n) => n.runtime.id === PUDDLES_ID)!;
    const { positions: P, indices } = puddles.geometry;
    let up = 0, down = 0;
    for (let t = 0; t < indices.length; t += 3) {
      const [a, b, c] = [indices[t]! * 3, indices[t + 1]! * 3, indices[t + 2]! * 3];
      if ((P[b + 2]! - P[a + 2]!) * (P[c]! - P[a]!) - (P[b]! - P[a]!) * (P[c + 2]! - P[a + 2]!) > 0) up++; else down++;
    }
    expect([up, down]).toEqual([indices.length / 3, 0]);
  });
});
