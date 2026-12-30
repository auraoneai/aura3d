import { readFileSync } from "node:fs";
import { createAuraApp, primitives, scene } from "@aura3d/engine";
import { describe, expect, it, vi } from "vitest";
import { buildGalleryRopeAndSpectatorBatches } from "../../../apps/showcase-aura-links-3d/src/art/proceduralModels";
import { COURSES, COURSE_ORDER, buildHoleTerrain } from "../../../apps/showcase-aura-links-3d/src/game/courses";
import { HIDDEN_SCALE, hideMarker } from "../../../apps/showcase-aura-links-3d/src/game/hiddenMarker";
import { makeRng } from "../../../apps/showcase-aura-links-3d/src/game/sim";

const main = readFileSync(new URL("../../../apps/showcase-aura-links-3d/src/main.ts", import.meta.url), "utf8");

describe("Aura Links hole change and hidden markers", () => {
  it("leaves the replaced crowd out without moving the ropes or posts on any course", () => {
    for (const id of COURSE_ORDER) {
      const course = COURSES[id], hole = course.holes[0]!, terrain = buildHoleTerrain(course, hole);
      const build = (spectators: boolean) => buildGalleryRopeAndSpectatorBatches(terrain.cup[0], terrain.cup[2], hole.layout.greenRadius, terrain, makeRng(1), spectators).map((node) => node.toJSON() as { name: string });
      const full = build(true), lean = build(false);
      expect(full.map((n) => n.name)).toContain("gallery-spectators");
      expect(JSON.stringify(lean)).toBe(JSON.stringify(full.filter((n) => n.name !== "gallery-spectators")));
    }
  }, 30_000);

  it("draws nothing from the scene rng after the gallery", () => {
    const after = (call: string, end: string): string => main.slice(main.indexOf(call) + call.length, main.indexOf(end, main.indexOf(call)));
    const dressing = after("buildGalleryRopeAndSpectatorBatches(cx, cz, hole.layout.greenRadius, terrain, rng", "function buildHoleScene("), rest = after("nodes.push(...buildDressingNodes(course, hole, terrain, rng", "function holeOpeningCamera(");
    expect(dressing).toContain("buildIdolGallerySpectatorsNode");
    expect(rest).toContain("buildCourseRig(");
    expect(dressing + rest).not.toMatch(/\brng\b/);
  });

  it("writes a hidden marker once, and hides it again after it was shown", () => {
    const app = createAuraApp(undefined, { scene: scene().add(primitives.box({ name: "dot", size: [1, 1, 1] }).runtime({ id: "dot", mutable: true })) });
    const dot = app.nodes.require("dot"), scale = vi.spyOn(dot, "setScale");
    for (let i = 0; i < 5; i++) hideMarker(dot as never);
    expect([dot.visible, scale.mock.calls]).toEqual([false, [[HIDDEN_SCALE]]]);
    dot.setScale(1).setVisible(true);
    hideMarker(dot as never);
    expect([dot.visible, scale.mock.calls.length]).toEqual([false, 3]);
    app.dispose();
  });
});
