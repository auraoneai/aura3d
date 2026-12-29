import { describe, expect, it, vi } from "vitest";
import { createSim } from "../../../apps/showcase-aura-fc-3d/src/game/sim";
import { SCAR_BUDGETS, SCAR_NODE_IDS, ScarField, TurfScars, VENUE_GROUND } from "../../../apps/showcase-aura-fc-3d/src/game/turfScars";
import { VENUE_ORDER } from "../../../apps/showcase-aura-fc-3d/src/game/content";
import { fireFcVfx } from "../../../apps/showcase-aura-fc-3d/src/game/vfx";
import type { PlayerState } from "../../../apps/showcase-aura-fc-3d/src/game/types";

function fakeApp() {
  const live = new Map<string, { updateAttribute: ReturnType<typeof vi.fn>; setInstanceMatrices: ReturnType<typeof vi.fn> }>();
  return {
    live,
    scene: {} as unknown,
    nodes: {
      has: (id: string) => live.has(id),
      add: (node: { runtime?: { id?: string }; toJSON?: () => { runtime?: { id?: string } } }) => {
        const id = (node.toJSON?.() ?? node).runtime!.id!;
        const handle = { updateAttribute: vi.fn(), setInstanceMatrices: vi.fn() };
        live.set(id, handle);
        return handle;
      },
      remove: (id: string) => { live.delete(id); }
    }
  };
}
const slider = (x: number, slideT: number): Pick<PlayerState, "id" | "x" | "z" | "vx" | "vz" | "slideT" | "slideDir"> => ({ id: "p", x, z: 2, vx: 8, vz: 0, slideT, slideDir: [1, 0] });
const lowest = (field: ScarField, slot: number): number => {
  let y = Infinity;
  for (let v = slot * field.perSlot; v < (slot + 1) * field.perSlot; v++) y = Math.min(y, field.positions[v * 3 + 1]!);
  return y;
};

describe("Aura FC turf scars", () => {
  it("mounts its nodes per tier and nothing when off", () => {
    for (const [tier, nodes] of [["full", 3], ["mobile", 3], ["minimal", 1], ["off", 0]] as const) {
      const app = fakeApp(), scars = new TurfScars(app as never);
      scars.mount("munich", tier, false);
      expect(app.live.size, tier).toBe(nodes);
      expect(scars.mounted, tier).toBe(tier !== "off");
      if (tier !== "off") expect([scars.field!.slots, scars.sods.capacity, scars.puffs.capacity]).toEqual([SCAR_BUDGETS[tier].scars, SCAR_BUDGETS[tier].sods, SCAR_BUDGETS[tier].puffs]);
    }
  });

  it("lengthens one scar while a player slides and starts a new one for the next slide", () => {
    const app = fakeApp(), scars = new TurfScars(app as never);
    scars.mount("munich", "full", false);
    for (let i = 0; i <= 30; i++) scars.player(slider(i * 0.13, 0.5));
    expect(scars.field!.used).toBe(1);
    const xs = Array.from({ length: scars.field!.perSlot }, (_, v) => scars.field!.positions[v * 3]!);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(3.5);
    expect(scars.sods.count).toBeGreaterThan(40);
    scars.player(slider(4, 0));
    for (let i = 0; i < 6; i++) scars.player(slider(4 + i * 0.13, 0.5));
    expect(scars.field!.used).toBe(2);
  });

  it("raises a rim above the lines and sinks the skirt under the pitch", () => {
    const field = new ScarField(2, [0.1, 0.1, 0.1], [0.4, 0.3, 0.2], [0.1, 0.4, 0.1]);
    field.cut(field.open(), 0, 0, 0, 1, 1.4, 0.7, 0.09);
    let top = -Infinity;
    for (let v = 0; v < field.perSlot; v++) {
      top = Math.max(top, field.positions[v * 3 + 1]!);
      expect(Math.hypot(field.normals[v * 3]!, field.normals[v * 3 + 1]!, field.normals[v * 3 + 2]!)).toBeCloseTo(1, 4);
    }
    expect(top).toBeGreaterThan(0.06);
    expect(top).toBeLessThan(0.25);
    expect(lowest(field, 0)).toBeLessThan(0);
  });

  it("reuses the oldest scar and never grows past its slots", () => {
    const app = fakeApp(), scars = new TurfScars(app as never);
    scars.mount("glacier", "minimal", false);
    for (let i = 0; i < 40; i++) scars.kick(i * 0.5 - 10, 3, 12, 1, 1);
    expect(scars.field!.used).toBe(SCAR_BUDGETS.minimal.scars);
    expect(scars.sods.active).toBe(false);
  });

  it("clears for a new match, costs nothing at rest, and lets go of a replaced scene", () => {
    const app = fakeApp(), scars = new TurfScars(app as never);
    scars.mount("lagos", "full", false);
    scars.kick(0, 0, 20, 0, 1);
    scars.update(1 / 60);
    scars.repair();
    expect(scars.field!.used).toBe(0);
    expect(lowest(scars.field!, 0)).toBeLessThan(-10);
    scars.update(1 / 60); scars.update(1 / 60);
    const sods = app.live.get("fc-sods")!, uploads = sods.setInstanceMatrices.mock.calls.length;
    for (let i = 0; i < 20; i++) scars.update(1 / 60);
    expect(sods.setInstanceMatrices.mock.calls.length).toBe(uploads);
    const old = app.live.get("fc-scars")!, writes = old.updateAttribute.mock.calls.length;
    app.scene = {};
    expect(scars.mounted).toBe(false);
    scars.kick(0, 0, 20, 0, 1);
    scars.player(slider(1, 0.5));
    scars.update(1 / 60);
    scars.dispose();
    expect(old.updateAttribute.mock.calls.length).toBe(writes);
    scars.mount("uyuni", "full", false);
    expect([...app.live.keys()].sort()).toEqual([...SCAR_NODE_IDS].sort());
    scars.dispose();
    expect(app.live.size).toBe(0);
  });

  it("throws less with reduced motion and covers every venue", () => {
    const thrown = (reduced: boolean): number => { const app = fakeApp(), scars = new TurfScars(app as never); scars.mount("favela", "full", reduced); scars.kick(0, 0, 20, 0, 1); return scars.sods.count; };
    expect(thrown(true)).toBeLessThan(thrown(false) * 0.5);
    for (const venue of VENUE_ORDER) expect(VENUE_GROUND[venue]).toBeDefined();
  });

  it("is fed by a real match: a minute of autopilot leaves scars and the simulation is the same without them", () => {
    const play = (watch: boolean) => {
      const sim = createSim(), app = fakeApp(), scars = new TurfScars(app as never);
      scars.mount("munich", "full", false);
      sim.setAutopilot(true);
      sim.startMatch({ mode: "quick", venue: "munich", homeClub: "aurora", awayClub: "iron", userTeam: null, difficulty: 0.65, goldenGoal: false, shootoutOnTie: false });
      let first = -1;
      for (let i = 0; i < 60 * 60; i++) {
        const events = sim.step(1 / 60, { move: [0, 0], sprint: false, passShort: false, passDriven: false, shootHeld: false, shootReleased: false, skillStepover: false, skillChop: false, switchPlayer: false, pause: false });
        if (!watch) continue;
        for (const e of events) if (e.type === "shot" || e.type === "pass") scars.kick(e.position![0], e.position![2], sim.state.ball.vx, sim.state.ball.vz, 0.7);
        for (const p of sim.state.players) scars.player(p);
        scars.update(1 / 60);
        if (first < 0 && scars.field!.used > 0) first = i / 60;
      }
      return { first, used: scars.field!.used, ball: [sim.state.ball.x, sim.state.ball.z], score: [...sim.state.score] };
    };
    const a = play(true), b = play(false);
    console.log("FC_SCARS", JSON.stringify(a));
    expect(a.used).toBeGreaterThan(5);
    expect(a.first).toBeLessThan(15);
    expect(a.ball).toEqual(b.ball);
    expect(a.score).toEqual(b.score);
  });

  it("drops the flat divot decal while the pitch draws its own", () => {
    const burst = vi.fn();
    fireFcVfx({ burst }, "kick", [0, 0, 0], "munich", { scars: true });
    expect(burst.mock.calls.map((c) => c[0])).toEqual(["fc-wet-splash"]);
    burst.mockClear();
    fireFcVfx({ burst }, "kick", [0, 0, 0], "munich");
    expect(burst.mock.calls.map((c) => c[0])).toContain("fc-turf-divot");
  });
});
