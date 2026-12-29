import { describe, expect, it } from "vitest";
import { PaintTrail, TRAIL_COLUMNS, TRAIL_HEIGHT, TRAIL_ROWS, TRAIL_STEP, paintTrailMesh, trailHalfWidth } from "../../../examples/splat-rush-port/paintTrail";
import { buildCarnivalInkHazardMesh } from "../../../examples/splat-rush-port/art/proceduralModels";
import { GATE_GONE, carnivalToonFragment } from "../../../examples/splat-rush-port/shaders";
import { carnivalToonFragmentWgsl } from "../../../examples/splat-rush-port/shaders-wgsl";
import { SHOCKWAVE_STRENGTH, SPLATTER_ON_RIBBON } from "../../../examples/splat-rush-port/world";

const RED = [0.8, 0.05, 0.04] as const;
const rowZ = (trail: PaintTrail, row: number): number => trail.positions[row * TRAIL_COLUMNS * 3 + 2]!;

describe("splat rush paint ribbon", () => {
  it("leaves no bare road between the ball and the camera at top speed", () => {
    const trail = new PaintTrail();
    let road = 0;
    for (let i = 0; i < 300; i++) trail.step(road += 30 / 60, Math.sin(i / 40) * 2, RED);
    trail.write();
    for (let row = 1; row < TRAIL_ROWS; row++) {
      const gap = rowZ(trail, row) - rowZ(trail, row - 1);
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThanOrEqual(2 * TRAIL_STEP);
    }
    expect(rowZ(trail, TRAIL_ROWS - 1) - rowZ(trail, 0)).toBeGreaterThan(12);
  });

  it("is raised, and its edge moves too slowly to flicker", () => {
    const trail = new PaintTrail();
    for (let i = 0; i < 60; i++) trail.step(i * 0.5, 0, RED);
    trail.write();
    const heights = Array.from(trail.positions).filter((_, k) => k % 3 === 1);
    expect(Math.max(...heights)).toBeGreaterThan(TRAIL_HEIGHT * 0.9);
    for (let road = 0; road < 100; road += 0.5) expect(Math.abs(trailHalfWidth(road + 0.5) - trailHalfWidth(road))).toBeLessThan(0.05);
    expect(SHOCKWAVE_STRENGTH).toBeLessThanOrEqual(0.5);
  });

  it("carries every drop of a splatter, so none of them passes the camera on bare deck", () => {
    const { positions } = buildCarnivalInkHazardMesh();
    let reach = 0, narrowest = Infinity;
    for (let i = 0; i < positions.length; i += 3) reach = Math.max(reach, Math.hypot(positions[i]!, positions[i + 2]!));
    for (let road = 0; road < 400; road += 0.25) narrowest = Math.min(narrowest, trailHalfWidth(road));
    expect(reach * SPLATTER_ON_RIBBON).toBeLessThanOrEqual(narrowest);
  });

  it("passed gates fade out where they stand, over the same stretch on both backends", () => {
    const range = `smoothstep(${GATE_GONE.from.toFixed(1)}, ${GATE_GONE.gone.toFixed(1)}, vWorld.z)`;
    expect(GATE_GONE.from).toBeGreaterThanOrEqual(0); // solid until the ball is through
    expect(GATE_GONE.gone).toBeLessThanOrEqual(2); // gone well before the camera at 9 m
    expect(carnivalToonFragment(false, true, false, true)).toContain(range);
    expect(carnivalToonFragmentWgsl(false, true, false, true)).toContain(range);
    expect(carnivalToonFragment(false, true)).not.toContain("discard");
  });

  it("starts again after a restart and never allocates new buffers", () => {
    const trail = new PaintTrail(), buffer = trail.positions;
    for (let i = 0; i < 80; i++) trail.step(i, 1, RED);
    trail.step(0, 0, RED);
    expect(trail.active).toBe(false);
    trail.step(0.2, 0, RED);
    trail.write();
    expect(Math.min(...Array.from({ length: TRAIL_ROWS }, (_, r) => rowZ(trail, r)))).toBeGreaterThan(-1);
    trail.clear();
    expect(trail.active).toBe(false);
    expect(trail.positions).toBe(buffer);
    expect(paintTrailMesh().positions).toHaveLength(buffer.length);
  });
});
