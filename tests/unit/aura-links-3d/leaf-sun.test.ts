import { describe, expect, it } from "vitest";
import { COURSES, buildHoleTerrain } from "../../../apps/showcase-aura-links-3d/src/game/courses";
import { makeRng } from "../../../apps/showcase-aura-links-3d/src/game/sim";
import { courseTreeSpots } from "../../../apps/showcase-aura-links-3d/src/game/treeSpots";
import type { CourseId } from "../../../apps/showcase-aura-links-3d/src/game/types";
import { LEAF_SUN, buildBotanicalCorridorTreeBatches, buildCoursePerimeterTreeNodes } from "../../../apps/showcase-aura-links-3d/src/game/wave3Turf";

interface Batch { name: string; material: { custom: { glsl: { fragment: string }; uniforms: Record<string, { value: number[] }> } } }
function trees(id: CourseId): Batch[] {
  const course = COURSES[id], hole = course.holes[1]!, terrain = buildHoleTerrain(course, hole), spots = courseTreeSpots(course, hole, terrain, makeRng(hole.number * 7919 + id.length * 131));
  return [...buildBotanicalCorridorTreeBatches(course, terrain, spots, false), ...buildCoursePerimeterTreeNodes(course, hole, terrain, false)].map((node) => node.toJSON() as unknown as Batch);
}
const sun = (batch: Batch) => batch.material.custom.uniforms.u_sunColor!.value;

describe("Aura Links leaf sunlight (flash safety of the chase camera)", () => {
  it("softens the leaves of St Auroras and leaves its trunks alone", () => {
    const list = trees("stAuroras"), trunk = list.find((b) => b.name.endsWith("-trunk"))!, leaves = list.filter((b) => b.name.endsWith("-leaves"));
    // On the recorded clip a share of 0.6 left 0.12 to 0.15 of the window flashing, 0.8 about 0.22 (limit 0.25).
    expect(LEAF_SUN.stAuroras).toBeLessThanOrEqual(0.65);
    expect(leaves.length).toBeGreaterThan(3);
    for (const batch of leaves) sun(batch).forEach((v, k) => expect(v, batch.name).toBeCloseTo(sun(trunk)[k]! * LEAF_SUN.stAuroras!, 9));
  });

  it("changes no other course", () => {
    for (const id of ["mapleHollow", "cloudTerrace"] as const) {
      const list = trees(id), trunk = list.find((b) => b.name.endsWith("-trunk"))!;
      for (const batch of list.filter((b) => b.name.endsWith("-leaves"))) expect(sun(batch), id + " " + batch.name).toEqual(sun(trunk));
    }
  });
});
