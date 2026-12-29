import { describe, expect, it, vi } from "vitest";
import { material } from "../../../packages/engine/src/index";
import { CUMULUS_RIDGE } from "../../../examples/kid-goku-beyond-the-clouds-port/chapter";
import { at, frameAt } from "../../../examples/kid-goku-beyond-the-clouds-port/course";
import { isVoid } from "../../../examples/kid-goku-beyond-the-clouds-port/terrain";
import { TRACK_BUDGETS, TRACK_NODE_IDS, TrackMarks, grooveProfile, type MarkMesh } from "../../../examples/kid-goku-beyond-the-clouds-port/trackMarks";

const LOOK = { surface: material.pbr({ color: "#d9c4b4", roughness: 0.7 }), clod: "#b98a63", dust: [0.5, 0.3, 0.2] as const };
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
  const app = fakeApp(), marks = new TrackMarks(app as never, CUMULUS_RIDGE);
  marks.mount(LOOK, tier, reduced);
  return { app, marks };
};
/** Heights of the visible vertices above the road's own frame. */
const lifts = (mesh: MarkMesh): number[] => {
  const out: number[] = [];
  for (let v = 0; v < mesh.used * mesh.perSlot; v++) {
    const lat = mesh.uvs[v * 2]! * 5.5, s = mesh.uvs[v * 2 + 1]! * 5.5, p = at(s, lat, 0), up = frameAt(s).up;
    out.push((mesh.positions[v * 3]! - p[0]) * up[0] + (mesh.positions[v * 3 + 1]! - p[1]) * up[1] + (mesh.positions[v * 3 + 2]! - p[2]) * up[2]);
  }
  return out;
};

describe("Cumulus Dash track marks", () => {
  it("mounts the tier's nodes only", () => {
    for (const [tier, nodes] of [["full", 5], ["mobile", 5], ["minimal", 3], ["off", 0]] as const) {
      const { app, marks } = make(tier);
      expect(app.live.size, tier).toBe(nodes);
      if (tier !== "off") expect([marks.grooves!.slots, marks.prints!.slots, marks.craters!.slots, marks.clods.capacity, marks.dust.capacity]).toEqual(Object.values(TRACK_BUDGETS[tier]));
    }
  });

  it("rolls one unbroken groove behind the log, just above the road, with banks at both sides", () => {
    const { marks } = make();
    for (let s = 10; s < 60; s += 0.24) marks.log(s, 0.5);
    const { grooves } = marks;
    expect(grooves!.used).toBeGreaterThan(90);
    for (let k = 1; k < grooves!.used; k++) for (let i = 0; i < 15; i++) {
      const a = (k * 30 + i) * 3, b = ((k - 1) * 30 + 15 + i) * 3;
      for (let c = 0; c < 3; c++) expect(grooves!.positions[a + c]).toBeCloseTo(grooves!.positions[b + c]!, 4);
    }
    const h = lifts(grooves!);
    expect(Math.min(...h)).toBeGreaterThan(0.005);
    expect(Math.max(...h)).toBeGreaterThan(0.1);
    expect(Math.max(...h)).toBeLessThan(0.35);
    expect(grooveProfile(0, 0.5).shade).toBeLessThan(0.8);
    expect(grooveProfile(0.84, 0.5).shade).toBeGreaterThan(1.1);
    expect(grooveProfile(1, 0.5).alpha).toBe(0);
  });

  it("shows from the chase camera: a dark bed between pale banks, and prints over a metre long", () => {
    const { marks } = make();
    for (let s = 10; s < 30; s += 0.24) marks.log(s, 0);
    marks.step(30, 1, 14);
    const { grooves, prints } = marks, columns = grooves!.perSlot / 2;
    const shade = (i: number): number => grooves!.colors[i * 4]!;
    const row = Array.from({ length: columns }, (_, i) => shade(i));
    expect(row[(columns - 1) / 2]!).toBeLessThan(0.35);
    expect(Math.max(...row)).toBeGreaterThan(1.5);
    // The crest is on a column of its own: with even columns it fell between two and came out flat.
    expect(Math.max(...lifts(grooves!))).toBeGreaterThan(0.2);
    const ss = Array.from({ length: prints!.perSlot }, (_, v) => prints!.uvs[v * 2 + 1]! * 5.5);
    expect(Math.max(...ss) - Math.min(...ss)).toBeGreaterThan(1.1);
  });

  it("samples the road texture where the road does", () => {
    const { marks } = make();
    marks.step(30, 1.1, 14);
    const { positions, uvs, perSlot } = marks.prints!, mid = (perSlot - 1) / 2;
    expect(uvs[mid * 2]).toBeCloseTo(1.1 / 5.5, 2);
    expect(uvs[mid * 2 + 1]).toBeCloseTo(30 / 5.5, 2);
    expect(-positions[mid * 3 + 2]!).toBeCloseTo(-at(30, 1.1)[2], 1);
  });

  it("never marks a gap, the water or the verge", () => {
    const { marks } = make();
    const gap = CUMULUS_RIDGE.gaps[1]!, water = CUMULUS_RIDGE.waters[0]!;
    expect(isVoid(CUMULUS_RIDGE, gap.start + 2)).toBe(true);
    marks.step(gap.start + 2, 0, 14); marks.step(water.start + 5, 0, 14); marks.step(30, 6.4, 14); marks.land(gap.start + 2, 0, 9);
    for (let s = gap.start + 0.5; s < gap.end - 0.5; s += 0.3) marks.log(s, 0);
    expect([marks.prints!.used, marks.craters!.used, marks.grooves!.used]).toEqual([0, 0, 0]);
  });

  it("cuts a boulder's rut across the road and no further", () => {
    const { marks } = make();
    for (let lat = -16; lat < 16; lat += 0.12) marks.boulder(0, 215, lat);
    expect(marks.grooves!.used).toBeGreaterThan(20);
    const lats = Array.from({ length: marks.grooves!.used * marks.grooves!.perSlot }, (_, v) => Math.abs(marks.grooves!.uvs[v * 2]! * 5.5));
    expect(Math.max(...lats)).toBeLessThanOrEqual(6.2);
  });

  it("throws earth on landing, less with reduced motion, and settles to no uploads", () => {
    const { app, marks } = make(), calm = make("full", true).marks;
    marks.land(30, 0, 12); calm.land(30, 0, 12);
    expect(marks.clods.count).toBeGreaterThan(20);
    expect(calm.clods.count).toBeLessThan(marks.clods.count);
    for (let i = 0; i < 60 * 10; i++) marks.update(1 / 60);
    expect([marks.clods.active, marks.dust.active]).toEqual([false, false]);
    const clods = app.live.get("track-clods")!, prints = app.live.get("track-craters")!, before = clods.setInstanceMatrices.mock.calls.length, writes = prints.updateAttribute.mock.calls.length;
    for (let i = 0; i < 20; i++) marks.update(1 / 60);
    expect(clods.setInstanceMatrices.mock.calls.length).toBe(before);
    expect(prints.updateAttribute.mock.calls.length).toBe(writes);
  });

  it("keeps to its slots, clears for a new run and lets go of a replaced scene", () => {
    const { app, marks } = make("minimal");
    for (let s = 200; s < 420; s += 0.3) { marks.log(s, 0); marks.step(s, 1, 14); marks.update(1 / 60); }
    expect([marks.grooves!.used, marks.prints!.used]).toEqual([TRACK_BUDGETS.minimal.rows, TRACK_BUDGETS.minimal.prints]);
    marks.clear();
    expect([marks.grooves!.used, marks.prints!.used]).toEqual([0, 0]);
    marks.update(1 / 60);
    const old = app.live.get("track-prints")!, writes = old.updateAttribute.mock.calls.length;
    app.scene = {};
    marks.step(30, 0, 14); marks.log(30, 0); marks.land(30, 0, 9); marks.update(1 / 60);
    expect(old.updateAttribute.mock.calls.length).toBe(writes);
    marks.mount(LOOK, "full", false);
    expect([...app.live.keys()].sort()).toEqual([...TRACK_NODE_IDS].sort());
    marks.dispose();
    expect(app.live.size).toBe(0);
  });
});
