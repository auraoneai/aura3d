import { describe, expect, it, vi } from "vitest";
import { CLOTH_BUDGETS, CLOTH_NODE_IDS, ClothMarks, SMUDGE_KEEP, TRACK_COVER, TRACK_KEEP, nearPuffSpec } from "../../src/clothMarks";
import { createBankSession } from "../../src/gameplay/session";
import { PLAY_HALF_X, PLAY_HALF_Z } from "../../src/gameplay/table";

function fakeApp() {
  const live = new Map<string, { updateAttribute: ReturnType<typeof vi.fn>; setInstanceMatrices: ReturnType<typeof vi.fn> }>();
  return {
    live,
    scene: {} as unknown,
    nodes: {
      has: (id: string) => live.has(id),
      add: (node: { toJSON?: () => { runtime?: { id?: string } } }) => {
        const handle = { updateAttribute: vi.fn(), setInstanceMatrices: vi.fn() };
        live.set(node.toJSON!().runtime!.id!, handle);
        return handle;
      },
      remove: (id: string) => { live.delete(id); }
    }
  };
}
const roll = (marks: ClothMarks, from: number, to: number, z = 0.2, number = 3): void => {
  for (let x = from; x <= to; x += 0.05) marks.update([{ number, live: true, x, z }], 1 / 60);
};

describe("Bank Shot cloth marks", () => {
  it("mounts per tier and stays out of the way when off", () => {
    for (const [tier, nodes] of [["full", 4], ["mobile", 4], ["minimal", 2], ["off", 0]] as const) {
      const app = fakeApp(), marks = new ClothMarks(app as never);
      marks.mount(tier, false);
      expect(app.live.size, tier).toBe(nodes);
      if (tier !== "off") expect([marks.tracks!.slots, marks.smudges!.slots, marks.crumbs.capacity, marks.dust.capacity])
        .toEqual([CLOTH_BUDGETS[tier].tracks, CLOTH_BUDGETS[tier].smudges, CLOTH_BUDGETS[tier].crumbs, CLOTH_BUDGETS[tier].puffs]);
    }
  });

  it("draws a continuous soft-edged track behind a rolling ball and breaks it when the ball is placed elsewhere", () => {
    const app = fakeApp(), marks = new ClothMarks(app as never);
    marks.mount("full", false);
    roll(marks, -0.5, 0.5);
    const used = marks.tracks!.used, { positions, colors } = marks.tracks!;
    expect(used).toBeGreaterThan(15);
    for (let s = 1; s < used; s++) for (let k = 0; k < 4; k++) expect(positions[(s * 8 + k) * 3]).toBeCloseTo(positions[((s - 1) * 8 + 4 + k) * 3]!, 5);
    expect([colors[3], colors[15]]).toEqual([0, 0]);
    expect(colors[7]).toBeGreaterThanOrEqual(TRACK_COVER[0]);
    marks.update([{ number: 3, live: true, x: -0.9, z: -0.4 }], 1 / 60);
    expect(marks.tracks!.used).toBe(used);
  });

  it("leaves nothing for resting, potted or pocket-mouth balls", () => {
    const app = fakeApp(), marks = new ClothMarks(app as never);
    marks.mount("full", false);
    for (let i = 0; i < 60; i++) marks.update([{ number: 1, live: true, x: 0.1, z: 0.1 }, { number: 2, live: false, x: i * 0.01, z: 0 }], 1 / 60);
    for (let i = 0; i < 4; i++) marks.update([{ number: 4, live: true, x: PLAY_HALF_X - 0.02 - i * 0.01, z: PLAY_HALF_Z - 0.02 }], 1 / 60);
    expect(marks.tracks!.used).toBe(0);
    const track = app.live.get("cloth-tracks")!;
    expect(track.updateAttribute).not.toHaveBeenCalled();
  });

  it("reuses its oldest marks and uploads both ends of a wrapped run", () => {
    const app = fakeApp(), marks = new ClothMarks(app as never);
    marks.mount("minimal", false);
    for (let n = 0; n < 14; n++) roll(marks, -1.1, 1.1, -0.5 + n * 0.07, n);
    expect(marks.tracks!.used).toBe(CLOTH_BUDGETS.minimal.tracks);
    for (const [, data] of app.live.get("cloth-tracks")!.updateAttribute.mock.calls as [string, { offset: number; array: Float32Array }][]) expect(data.array.length).toBeGreaterThan(0);
  });

  it("puffs chalk off the tip, wears old marks, and is brushed clean for a new rack", () => {
    const app = fakeApp(), marks = new ClothMarks(app as never);
    marks.mount("full", false);
    roll(marks, -0.5, 0.5);
    const before = marks.tracks!.colors[7]!;
    marks.strike(-0.65, 0, 0, 0.9);
    expect(marks.tracks!.colors[7]).toBeCloseTo(before * TRACK_KEEP, 5);
    expect(marks.smudges!.used).toBe(1);
    expect(marks.dust.count).toBeGreaterThan(4);
    expect(marks.crumbs.count).toBeGreaterThan(10);
    marks.brush();
    expect([marks.tracks!.used, marks.smudges!.used, marks.dust.count, marks.crumbs.count]).toEqual([0, 0, 0, 0]);
    marks.update([], 1 / 60);
    const crumbs = app.live.get("cloth-crumbs")!, calls = crumbs.setInstanceMatrices.mock.calls.length;
    for (let i = 0; i < 10; i++) marks.update([], 1 / 60);
    expect(crumbs.setInstanceMatrices.mock.calls.length).toBe(calls);
  });

  it("stays a hint: tracks are faint, and three strokes later neither they nor an old smudge can be seen", () => {
    const app = fakeApp(), marks = new ClothMarks(app as never);
    marks.mount("full", false);
    expect(TRACK_COVER[1]).toBeLessThanOrEqual(0.22);
    expect(TRACK_COVER[1] * TRACK_KEEP ** 3).toBeLessThan(0.02);
    marks.strike(-0.65, 0, 0, 1);
    const fresh = marks.smudges!.colors[3]!;
    expect(fresh).toBeGreaterThan(0.6);
    for (let i = 0; i < 3; i++) marks.strike(0.3 * i, 0.3, 1, 1);
    expect(marks.smudges!.colors[3]).toBeCloseTo(fresh * SMUDGE_KEEP ** 3, 5);
    expect(marks.smudges!.colors[3]).toBeLessThan(0.08);
  });

  it("lets go of a replaced scene and removes its own nodes", () => {
    const app = fakeApp(), marks = new ClothMarks(app as never);
    marks.mount("full", false);
    const old = app.live.get("cloth-tracks")!;
    app.scene = {};
    roll(marks, -0.5, 0.5);
    marks.strike(0, 0, 0, 1);
    marks.impact(0, 0, 5);
    marks.brush();
    expect(old.updateAttribute).not.toHaveBeenCalled();
    marks.mount("full", false);
    expect([...app.live.keys()].sort()).toEqual([...CLOTH_NODE_IDS].sort());
    marks.dispose();
    expect(app.live.size).toBe(0);
  });

  it("keeps the dust visible at cue distance in both shader languages", () => {
    const spec = nearPuffSpec([1, 1, 1]);
    for (const source of [spec.glsl.vertex, spec.wgsl!.vertex]) {
      expect(source).toContain("smoothstep(0.25, 0.8,");
      expect(source).not.toContain("smoothstep(1.5, 5.0,");
    }
  });

  it("marks a real autopilot rack without changing it", () => {
    const play = (watch: boolean) => {
      const app = fakeApp(), marks = new ClothMarks(app as never);
      marks.mount("full", false);
      const session = createBankSession(watch ? { onStrike: (c) => { const cue = session.sim.ballInfos().find((b) => b.number === 0)!; marks.strike(cue.x, cue.z, c.angle, c.power); } } : {});
      for (let i = 0; i < 60 * 20; i++) {
        session.autopilotTick();
        session.stepFrame(1 / 60);
        if (watch) marks.update(session.sim.ballInfos(), 1 / 60);
      }
      return { hash: session.sim.poseHash(), tracks: marks.tracks!.used, smudges: marks.smudges!.used };
    };
    const seen = play(true);
    expect(seen.tracks).toBeGreaterThan(200);
    expect(seen.smudges).toBeGreaterThan(2);
    expect(seen.hash).toBe(play(false).hash);
  });
});
