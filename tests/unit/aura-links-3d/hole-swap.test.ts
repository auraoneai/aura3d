import { afterEach, describe, expect, it, vi } from "vitest";
import { COURSES, COURSE_ORDER, buildHoleTerrain } from "../../../apps/showcase-aura-links-3d/src/game/courses";
import { HOLE_NODE_ID, HoleSwap } from "../../../apps/showcase-aura-links-3d/src/game/holeSwap";
import { buildCourseRig } from "../../../apps/showcase-aura-links-3d/src/game/lookRig";
import { mountFakeScene } from "../../support/fakeWebGl2";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("Aura Links hole swap", () => {
  it("changes nine holes on the real engine without linking a program again, and frees the old holes", async () => {
    const holes = new HoleSwap();
    const { app, calls, frame, engine } = await mountFakeScene({ build: (e) => first(e) });
    function hole(e: typeof engine, n: number, release?: () => void) {
      const { camera, group, lights, material, primitives, scene } = e;
      const node = group(HOLE_NODE_ID, [
        primitives.box({ name: "turf", size: [4 + n, 0.2, 4], material: material.pbr({ color: "#4f8a3a" }) }).runtime({ id: "turf" }),
        primitives.sphere({ name: "ball", size: [0.4, 0.4, 0.4], material: material.pbr({ color: "#ffffff" }) }).position(n, 1, 0).runtime({ id: "ball" })
      ]).runtime({ id: HOLE_NODE_ID });
      return holes.record(scene().camera(camera.perspective({ position: [0, 4, 9], target: [0, 0, 0] })).add(lights.ambient({ color: "#ffffff", intensity: 1 })).add(node), { fixed: "course", hole: node, ...(release ? { release } : {}) });
    }
    function first(e: typeof engine) { const s = hole(e, 0); holes.mount(s, Promise.resolve()); return s; }
    await settled();
    for (let i = 0; i < 4; i++) frame();
    const links = calls.linkProgram, live: number[] = [], release = vi.fn();
    expect(links).toBeGreaterThan(0);
    for (let n = 1; n <= 9; n++) {
      const old = app.nodes.require("ball");
      expect(holes.swap(app, hole(engine, n, release))).toBe(true);
      for (let i = 0; i < 4; i++) frame();
      expect(app.nodes.require("ball")).not.toBe(old);
      expect(app.nodes.require("ball").getWorldPosition()[0]).toBeCloseTo(n);
      live.push(calls.createBuffer! - (calls.deleteBuffer ?? 0));
    }
    expect(calls.linkProgram).toBe(links);
    expect(app.diagnostics().errors).toEqual([]);
    expect(live.at(-1)).toBe(live[1]);
    // Each hole's own textures go when the next one has taken its place.
    expect(release).toHaveBeenCalledTimes(8);
    app.dispose();
  }, 60_000);

  it("leaves another course, an unready mount and a failed swap to setScene", async () => {
    const holes = new HoleSwap(), app = { nodes: { add: vi.fn() } }, node = {} as never;
    const a = holes.record({}, { fixed: "a", hole: node }), b = holes.record({}, { fixed: "b", hole: node }), a2 = holes.record({}, { fixed: "a", hole: node });
    holes.mount(a, new Promise(() => undefined));
    await settled();
    expect(holes.swap(app as never, a2)).toBe(false);
    holes.mount(a, Promise.resolve());
    await settled();
    expect([holes.swap(app as never, b), holes.swap(app as never, {}), app.nodes.add.mock.calls.length]).toEqual([false, false, 0]);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    app.nodes.add.mockImplementationOnce(() => { throw new Error("no"); });
    expect(holes.swap(app as never, a2)).toBe(false);
    expect(holes.swap(app as never, a2)).toBe(true);
  });

  it("finds the same lights, sky and post on every hole, except where lamps or lava stand on the hole", () => {
    const same = COURSE_ORDER.filter((id) => new Set(COURSES[id].holes.map((hole) => {
      const rig = buildCourseRig(COURSES[id], hole, buildHoleTerrain(COURSES[id], hole), { tier: "high", reducedMotion: false });
      return JSON.stringify([rig.before, rig.look, rig.nodes, rig.background]);
    })).size === 1);
    expect(same).toEqual(COURSE_ORDER.filter((id) => id !== "cinderRim" && id !== "neonBay"));
  }, 60_000);
});
