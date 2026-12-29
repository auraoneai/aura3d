import { describe, expect, it, vi } from "vitest";
import type { AuraApp } from "@aura3d/engine";
import { CLODS_ID, GROUND_FX_BUDGETS, createGroundFx, riverDepth, riverEdge } from "../../../apps/showcase-ramayan/src/art/groundFx";
import { EmberbowAutopilot } from "../../../apps/showcase-ramayan/src/autopilot";
import { EmberbowSim, FIXED_DT } from "../../../apps/showcase-ramayan/src/sim";

function stage() {
  const node = { setInstanceMatrices: vi.fn(), setVisible: vi.fn(), setPosition: vi.fn(), updateAttribute: vi.fn() };
  return { node, app: { nodes: { get: () => node } } as unknown as AuraApp };
}

/** Plays the first `seconds` of the autoplay run. */
function play(tier: "full" | "small" | "minimal", seconds: number, each?: (t: number, fx: NonNullable<ReturnType<typeof createGroundFx>>) => void) {
  const sim = new EmberbowSim(7), pilot = new EmberbowAutopilot(), fx = createGroundFx("valley", tier)!, { app, node } = stage();
  for (let i = 0; i < seconds * 60; i++) {
    const events = sim.step(pilot.next(sim));
    if (sim.act !== "valley") break;
    fx.events(app, sim, events);
    fx.frame(app, sim, FIXED_DT);
    each?.(i / 60, fx);
  }
  return { sim, fx, app, node };
}

describe("ramayan ground effects", () => {
  it("throws water while the hero wades the river and earth where arrows land", () => {
    let sheets = 0, drops = 0, clods = 0;
    play("full", 16, (t, fx) => {
      if (t > 6.6 && t < 8.2) { sheets = Math.max(sheets, fx.river!.field.liveSheets); drops = Math.max(drops, fx.river!.field.liveDrops); }
      clods = Math.max(clods, fx.debris.live);
    });
    expect(sheets).toBeGreaterThanOrEqual(2);
    expect(drops).toBeGreaterThan(40);
    expect(clods).toBeGreaterThan(30);
  });

  it.each(["full", "small", "minimal"] as const)("stays inside the %s budget for the whole valley", (tier) => {
    const { clods, puffs, splash } = GROUND_FX_BUDGETS[tier];
    play(tier, 33, (_, { debris, dust, river }) => {
      if (debris.live > clods || dust.count > puffs || river!.field.liveDrops > splash.drops || river!.field.liveFoam > splash.foam || river!.field.liveSheets > splash.sheets) throw new Error("over budget");
    });
  });

  it("draws foam, sheets and dust after the blended river", () => {
    for (const node of createGroundFx("valley", "full")!.nodes) {
      const spec = ("toJSON" in node ? node.toJSON() : node) as { runtime?: { id?: string }; renderOrder?: number };
      const id = spec.runtime!.id!;
      expect(spec.renderOrder ?? 0, id).toBe(id === CLODS_ID || id.endsWith("-beads") ? 0 : 2);
    }
  });

  it("does not change the game", () => {
    const { sim } = play("full", 20), plain = new EmberbowSim(7), pilot = new EmberbowAutopilot();
    for (let i = 0; i < 20 * 60; i++) plain.step(pilot.next(plain));
    expect(sim.snapshot()).toEqual(plain.snapshot());
  });

  it("the fiend's slam throws earth, and a restart clears it", () => {
    const fx = createGroundFx("forest", "full")!, sim = new EmberbowSim(7), { app, node } = stage();
    sim.loadAct("forest", true);
    fx.events(app, sim, [{ kind: "bossSlam", x: 0, y: -2.5, z: 20, strength: 1 }]);
    fx.frame(app, sim, FIXED_DT);
    expect(fx.debris.live).toBeGreaterThanOrEqual(40);
    fx.reset();
    fx.frame(app, sim, FIXED_DT);
    expect(fx.debris.live + fx.dust.count).toBe(0);
    node.setInstanceMatrices.mockClear();
    node.updateAttribute.mockClear();
    for (let i = 0; i < 20; i++) fx.frame(app, sim, FIXED_DT);
    expect(node.setInstanceMatrices).not.toHaveBeenCalled();
    expect(node.updateAttribute).not.toHaveBeenCalled();
  });

  it("has no nodes in flight, no flying pieces on the lowest tier, and foam only in shallow water", () => {
    expect(createGroundFx("flight", "full")).toBeUndefined();
    expect(createGroundFx("crag", "minimal")!.nodes).toHaveLength(0);
    expect(JSON.stringify(createGroundFx("forest", "full")!.nodes.map((n) => ("toJSON" in n ? n.toJSON() : n)))).toContain(CLODS_ID);
    const edge = riverEdge();
    expect(edge.length).toBeGreaterThan(40);
    for (const [x, z] of edge) { expect(riverDepth(x, z)).toBeGreaterThan(0); expect(riverDepth(x, z)).toBeLessThan(0.2); }
  });
});
