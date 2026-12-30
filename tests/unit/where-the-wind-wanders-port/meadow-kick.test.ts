import { describe, expect, it, vi } from "vitest";
import { createAutopilot } from "../../../examples/where-the-wind-wanders-port/autopilot";
import { GRASS, KICK_BUDGETS, KICK_ID, LIE_SECONDS, MeadowKick, PETALS } from "../../../examples/where-the-wind-wanders-port/meadowKick";
import { VIRTUAL_STEP_MS, createState, stepFrame } from "../../../examples/where-the-wind-wanders-port/sim";
import { STREAM_POINTS, terrainHeight } from "../../../examples/where-the-wind-wanders-port/terrain";
import { meadowFilm } from "./meadowFilm";

const mounted = () => { const node = { setInstanceMatrices: vi.fn(), setVisible: vi.fn() }; return { node, nodes: { get: (id: string) => (id === KICK_ID ? node : undefined) } as never }; };

describe("petals and grass at the keeper's feet", () => {
  it.each(["full", "small", "minimal"] as const)("keeps the %s tier inside its pool, and only the flying tiers throw", (tier) => {
    const kick = new MeadowKick(tier), { nodes } = mounted();
    let flew = 0;
    for (let i = 0; i < 600; i++) { if (i % 24 === 0) kick.kick(-12 + i * 0.02, 4, 0); kick.frame(nodes, 1 / 60); flew += kick.state.filter((s) => s === 1).length; }
    expect(kick.live).toBeGreaterThan(0);
    expect(kick.live).toBeLessThanOrEqual(KICK_BUDGETS[tier].pieces);
    expect(flew > 0).toBe(KICK_BUDGETS[tier].flying);
  });

  it("comes down in the grass, is taken away, and then costs nothing", () => {
    const kick = new MeadowKick("full"), { node, nodes } = mounted();
    kick.frame(nodes, 1 / 60);
    kick.kick(-12, 4, 0);
    for (let i = 0; i < 5 * 60; i++) kick.frame(nodes, 1 / 60);
    for (let i = 0; i < KICK_BUDGETS.full.perStep; i++) {
      const m = i * 16, over = kick.matrices[m + 13]! - terrainHeight(kick.matrices[m + 12]!, kick.matrices[m + 14]!);
      expect(kick.state[i]).toBe(2);
      expect(over).toBeGreaterThan(0.05);
      expect(over).toBeLessThan(0.22);
    }
    for (let i = 0; i < (LIE_SECONDS + 1) * 60; i++) kick.frame(nodes, 1 / 60);
    expect(kick.live).toBe(0);
    expect(node.setVisible).toHaveBeenLastCalledWith(false);
    const uploads = node.setInstanceMatrices.mock.calls.length;
    for (let i = 0; i < 60; i++) kick.frame(nodes, 1 / 60);
    expect(node.setInstanceMatrices).toHaveBeenCalledTimes(uploads);
  });

  it("throws nothing in the stream, and starts every walk alike", () => {
    const kick = new MeadowKick("full"), [x, z] = STREAM_POINTS[2]!;
    kick.kick(x, z, 0);
    expect(kick.live).toBe(0);
    kick.kick(-12, 4, 0);
    const first = kick.matrices.slice(0, 160);
    kick.reset();
    expect(kick.live).toBe(0);
    kick.kick(-12, 4, 0);
    expect(kick.matrices.slice(0, 160)).toEqual(first);
  });

  it("does not touch the walk", () => {
    const walk = (kicking: boolean): string => {
      const s = createState(), pilot = createAutopilot(), kick = new MeadowKick("full");
      for (let i = 0; i < 1200; i++) { stepFrame(s, pilot.next(s, VIRTUAL_STEP_MS / 1000), VIRTUAL_STEP_MS); if (kicking) { if (i % 24 === 0) kick.kick(s.pos.x, s.pos.z, 0); kick.step(1 / 60); } }
      return JSON.stringify(s);
    };
    expect(walk(true)).toBe(walk(false));
  });

  it("shows along the whole walk without flashing, in colours below a bright flicker", () => {
    for (const [r, g, b] of [...PETALS, GRASS]) expect((0.2126 * r + 0.7152 * g + 0.0722 * b) * 1.12).toBeLessThan(0.58);
    const { frames, spans, area } = meadowFilm(31);
    expect(spans).toEqual([]);
    expect(area).toBeLessThan(0.12);
    for (const frame of frames.filter(({ second }) => second > 6 && second < 16)) { expect(frame.cover).toBeGreaterThan(0.009); expect(frame.width).toBeGreaterThan(0.3); }
  }, 120_000);
});
