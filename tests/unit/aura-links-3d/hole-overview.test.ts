import { expect, it } from "vitest";
import { holeOverview } from "../../../apps/showcase-aura-links-3d/src/game/broadcast";
import { COURSES, buildHoleTerrain } from "../../../apps/showcase-aura-links-3d/src/game/courses";

it.each([16 / 9, 4 / 3, 1, 9 / 16, 390 / 844])("warms the tee and green of every hole at aspect %s", aspect => {
  for (const course of Object.values(COURSES)) {
    for (const hole of course.holes) {
      const terrain = buildHoleTerrain(course, hole);
      const { position, target, up, fov } = holeOverview(terrain, aspect);
      expect(position[0]).toBe(target[0]);
      expect(position[2]).toBe(target[2]);
      expect(Math.hypot(...up)).toBe(1);
      expect(up[1]).toBe(0);
      const { minX, maxX, minZ, maxZ } = terrain.bounds;
      // Check the frustum at treetop height, including the dressing outside the fairway.
      const halfHeight = (position[1] - target[1] - 30) * Math.tan(fov * Math.PI / 360);
      for (const x of [minX, maxX]) {
        for (const z of [minZ, maxZ]) {
          const dx = x - target[0], dz = z - target[2];
          expect(Math.abs(dx * up[0] + dz * up[2])).toBeLessThan(halfHeight);
          expect(Math.abs(dx * up[2] - dz * up[0])).toBeLessThan(halfHeight * aspect);
        }
      }
    }
  }
});
