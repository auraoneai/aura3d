/**
 * Ray intersection maths for lines, points and sprites (SceneQueryGraphPrimitives): closest approach between a ray
 * and a segment checked against brute force, then line, points and sprite hits with thresholds.
 */
import { describe, expect, it } from "vitest";
import {
  closestRaySegment, intersectLineNode, intersectPointsNode, intersectSpriteNode
} from "../../../packages/engine/src/agent-api/SceneQueryGraphPrimitives";
import { lineSegmentPairs } from "../../../packages/engine/src/agent-api/LineSegmentPairs";

type V3 = readonly [number, number, number];
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const close = (actual: ArrayLike<number>, expected: readonly number[], digits = 5): void => {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i += 1) expect(actual[i]).toBeCloseTo(expected[i]!, digits);
};
const unit = (v: V3): V3 => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l]; };

/** Smallest distance between the ray and the segment by dense sampling of both. */
function bruteForce(origin: V3, direction: V3, a: V3, b: V3): number {
  let best = Infinity;
  // Coarse pass over both parameters, then a fine pass around the best cell.
  let bestT = 0, bestS = 0;
  const distance = (t: number, s: number): number => Math.hypot(
    origin[0] + direction[0] * t - (a[0] + (b[0] - a[0]) * s),
    origin[1] + direction[1] * t - (a[1] + (b[1] - a[1]) * s),
    origin[2] + direction[2] * t - (a[2] + (b[2] - a[2]) * s));
  for (let i = 0; i <= 400; i += 1) for (let j = 0; j <= 200; j += 1) {
    const t = i * 0.1, s = j / 200;
    const d = distance(t, s);
    if (d < best) { best = d; bestT = t; bestS = s; }
  }
  for (let i = -100; i <= 100; i += 1) for (let j = -100; j <= 100; j += 1) {
    const t = Math.max(0, bestT + i * 0.001), s = Math.min(1, Math.max(0, bestS + j * 0.00005));
    best = Math.min(best, distance(t, s));
  }
  return best;
}

describe("closestRaySegment", () => {
  it("handles the plain cases exactly", () => {
    // Ray along +X at height 1 above a segment on the X axis from 2 to 6: closest at the segment start.
    const above = closestRaySegment([0, 1, 0], [1, 0, 0], [2, 0, 0], [6, 0, 0]);
    expect(above.distance).toBeCloseTo(1, 6);
    // Ray along +X crossing a vertical segment at x = 5.
    const crossing = closestRaySegment([0, 0, 0], [1, 0, 0], [5, -1, 0], [5, 1, 0]);
    expect(crossing.distance).toBeCloseTo(0, 6);
    expect(crossing.t).toBeCloseTo(5, 6);
    close(crossing.onSegment, [5, 0, 0]);
    // Skew: ray along +X, segment along Z at x = 3, 2 units up.
    const skew = closestRaySegment([0, 0, 0], [1, 0, 0], [3, 2, -4], [3, 2, 4]);
    expect(skew.distance).toBeCloseTo(2, 6);
    expect(skew.t).toBeCloseTo(3, 6);
    close(skew.onSegment, [3, 2, 0]);
    // Beyond the end of the segment: the closest point is the endpoint.
    const pastEnd = closestRaySegment([0, 0, 0], [1, 0, 0], [3, 1, 1], [3, 1, 5]);
    close(pastEnd.onSegment, [3, 1, 1]);
    expect(pastEnd.distance).toBeCloseTo(Math.SQRT2, 6);
    // Segment entirely behind the ray origin: the ray stays at its origin.
    const behind = closestRaySegment([0, 0, 0], [1, 0, 0], [-5, 1, 0], [-2, 1, 0]);
    expect(behind.t).toBe(0);
    close(behind.onSegment, [-2, 1, 0]);
    expect(behind.distance).toBeCloseTo(Math.hypot(2, 1), 6);
    // A zero-length segment is a point.
    const point = closestRaySegment([0, 0, 0], [0, 0, 1], [0.3, 0, 7], [0.3, 0, 7]);
    expect(point.t).toBeCloseTo(7, 6);
    expect(point.distance).toBeCloseTo(0.3, 6);
  });

  it("agrees with brute force on random rays and segments, including parallel ones", () => {
    let seed = 12345;
    const random = (): number => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const vec = (scale: number): V3 => [(random() - 0.5) * scale, (random() - 0.5) * scale, (random() - 0.5) * scale];
    for (let trial = 0; trial < 60; trial += 1) {
      const origin = vec(8);
      const direction = unit(vec(2));
      const a = vec(16);
      // Every sixth segment is parallel to the ray.
      const b: V3 = trial % 6 === 0
        ? [a[0] + direction[0] * 3, a[1] + direction[1] * 3, a[2] + direction[2] * 3]
        : vec(16);
      const result = closestRaySegment(origin, direction, a, b);
      const reference = bruteForce(origin, direction, a, b);
      // The analytic distance can only be smaller or equal (brute force is sampled), and never much smaller.
      expect(result.distance, `trial ${trial}`).toBeLessThanOrEqual(reference + 1e-6);
      expect(result.distance, `trial ${trial}`).toBeGreaterThan(reference - 5e-3);
      expect(result.t).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("line raycast with a threshold", () => {
  const line = (mode: "line" | "loop" | "segments", positions: readonly V3[]) => ({ line: mode, positions });

  it("pairs vertices as a strip, a closed loop or separate segments", () => {
    expect(lineSegmentPairs("line", 4)).toEqual([[0, 1], [1, 2], [2, 3]]);
    expect(lineSegmentPairs("loop", 4)).toEqual([[0, 1], [1, 2], [2, 3], [3, 0]]);
    expect(lineSegmentPairs("segments", 4)).toEqual([[0, 1], [2, 3]]);
    expect(lineSegmentPairs("fat", 3)).toEqual([[0, 1], [1, 2]]);
    expect(lineSegmentPairs("loop", 2)).toEqual([[0, 1]]);
    expect(lineSegmentPairs("segments", 3)).toEqual([[0, 1]]);
  });

  it("hits a segment only when the ray passes within the threshold", () => {
    // A horizontal line at z = -5. The ray goes down -Z, 0.2 above it.
    const node = line("line", [[-2, 0, -5], [2, 0, -5]]);
    const cast = (threshold: number) => intersectLineNode(node, IDENTITY, [0, 0.2, 0], [0, 0, -1], 0, Infinity, threshold);
    expect(cast(0.1)).toEqual([]);
    const [hit] = cast(0.25);
    expect(hit!.distance).toBeCloseTo(5, 6);
    expect(hit!.distanceToRay).toBeCloseTo(0.2, 6);
    close(hit!.point, [0, 0.2, -5]);
    close(hit!.pointOnPrimitive!, [0, 0, -5]);
    expect(hit!.index).toBe(0);
    close(hit!.normal, [0, 0, 1]);
  });

  it("reports the segment index, and the closing edge of a loop", () => {
    const square: readonly V3[] = [[0, 0, -5], [4, 0, -5], [4, 4, -5], [0, 4, -5]];
    // Aimed at the middle of the left edge (x = 0), which only the loop has.
    const cast = (mode: "line" | "loop") => intersectLineNode(line(mode, square), IDENTITY, [0.05, 2, 0], [0, 0, -1], 0, Infinity, 0.1);
    expect(cast("line")).toEqual([]);
    expect(cast("loop").map((hit) => hit.index)).toEqual([3]);
    // Aimed at the middle of the top edge: segment 2 in both.
    const top = intersectLineNode(line("line", square), IDENTITY, [2, 4.05, 0], [0, 0, -1], 0, Infinity, 0.1);
    expect(top.map((hit) => hit.index)).toEqual([2]);
    // "segments" joins 0-1 and 2-3 only, so the right edge (1-2) is not there.
    const right = (mode: "line" | "segments") => intersectLineNode(line(mode, square), IDENTITY, [4.05, 2, 0], [0, 0, -1], 0, Infinity, 0.1);
    expect(right("line").map((hit) => hit.index)).toEqual([1]);
    expect(right("segments")).toEqual([]);
  });

  it("applies the node's world matrix, near and far", () => {
    const node = line("line", [[-1, 0, 0], [1, 0, 0]]);
    // Move the line to z = -10 and scale it 3x.
    const world = [3, 0, 0, 0, 0, 3, 0, 0, 0, 0, 3, 0, 0, 0, -10, 1];
    const cast = (x: number, near = 0, far = Infinity) => intersectLineNode(node, world, [x, 0, 0], [0, 0, -1], near, far, 0.05);
    expect(cast(2.9)).toHaveLength(1); // inside the scaled half-length of 3
    expect(cast(3.2)).toEqual([]);
    expect(cast(0, 11)).toEqual([]);
    expect(cast(0, 0, 9)).toEqual([]);
    expect(cast(0, 9, 11)[0]!.distance).toBeCloseTo(10, 6);
    // Flat and typed position arrays are accepted like tuples.
    expect(intersectLineNode({ line: "line", positions: new Float32Array([-1, 0, -5, 1, 0, -5]) }, IDENTITY, [0, 0, 0], [0, 0, -1], 0, Infinity, 0.01)).toHaveLength(1);
    expect(intersectLineNode({ line: "line", positions: [-1, 0, -5, 1, 0, -5] }, IDENTITY, [0, 0, 0], [0, 0, -1], 0, Infinity, 0.01)).toHaveLength(1);
  });
});

describe("points raycast with a threshold", () => {
  it("hits each point within the threshold and reports its index and miss distance", () => {
    const node = { positions: [[0, 0, -4], [0.3, 0, -8], [2, 0, -6], [0, 0, 5]] as readonly V3[] };
    const cast = (threshold: number) => intersectPointsNode(node, IDENTITY, [0, 0, 0], [0, 0, -1], 0, Infinity, threshold);
    expect(cast(0.1).map((hit) => hit.index)).toEqual([0]);
    const wide = cast(0.5);
    expect(wide.map((hit) => hit.index)).toEqual([0, 1]); // index 3 is behind the origin, index 2 is 2 units off
    expect(wide[1]!.distance).toBeCloseTo(8, 6);
    expect(wide[1]!.distanceToRay).toBeCloseTo(0.3, 6);
    close(wide[1]!.point, [0, 0, -8]);
    close(wide[1]!.pointOnPrimitive!, [0.3, 0, -8]);
    expect(cast(2.5).map((hit) => hit.index)).toEqual([0, 1, 2]);
  });

  it("respects near, far, the world matrix and a stream's draw count", () => {
    const node = { positions: new Float32Array([0, 0, -4, 0, 0, -8, 0, 0, -12]) };
    const cast = (near: number, far: number, drawCount?: number) =>
      intersectPointsNode(node, IDENTITY, [0, 0, 0], [0, 0, -1], near, far, 0.01, drawCount).map((hit) => hit.index);
    expect(cast(0, Infinity)).toEqual([0, 1, 2]);
    expect(cast(5, 10)).toEqual([1]);
    expect(cast(0, Infinity, 2)).toEqual([0, 1]);
    const moved = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1];
    expect(intersectPointsNode(node, moved, [0, 0, 0], [0, 0, -1], 0, Infinity, 0.01)).toEqual([]);
    expect(intersectPointsNode(node, moved, [5, 0, 0], [0, 0, -1], 0, Infinity, 0.01)).toHaveLength(3);
  });
});

describe("sprite raycast", () => {
  // Camera at the origin looking down -Z: right is +X, up is +Y.
  const camera = { position: [0, 0, 0] as V3, right: [1, 0, 0] as V3, up: [0, 1, 0] as V3, perspective: true };
  const at = (x: number, y: number, z: number, scale = 1): number[] => [scale, 0, 0, 0, 0, scale, 0, 0, 0, 0, 1, 0, x, y, z, 1];
  const toward = (x: number, y: number, z: number): V3 => unit([x, y, z]);

  it("hits inside the unit quad and misses outside it", () => {
    const world = at(0, 0, -10);
    const cast = (x: number, y: number) => intersectSpriteNode({}, world, [0, 0, 0], toward(x, y, -10), 0, Infinity, camera);
    const [center] = cast(0, 0);
    expect(center!.distance).toBeCloseTo(10, 6);
    close(center!.uv!, [0.5, 0.5]);
    close(center!.normal, [0, 0, 1]);
    close(cast(0.4, -0.4)[0]!.uv!, [0.9, 0.1]);
    expect(cast(0.6, 0)).toEqual([]);
    expect(cast(0, 0.6)).toEqual([]);
  });

  it("uses the node's world scale, anchor and screen-plane rotation", () => {
    const cast = (node: Parameters<typeof intersectSpriteNode>[0], world: number[], x: number, y: number) =>
      intersectSpriteNode(node, world, [0, 0, 0], toward(x, y, -10), 0, Infinity, camera);
    // Scale 4: the quad spans -2..2.
    expect(cast({}, at(0, 0, -10, 4), 1.9, 0)).toHaveLength(1);
    expect(cast({}, at(0, 0, -10, 4), 2.1, 0)).toEqual([]);
    // Anchor at the bottom-left corner: the quad spans 0..1 from the node position.
    const anchored = { center: [0, 0] as const };
    expect(cast(anchored, at(0, 0, -10), 0.9, 0.9)).toHaveLength(1);
    expect(cast(anchored, at(0, 0, -10), -0.1, 0.5)).toEqual([]);
    close(cast(anchored, at(0, 0, -10), 0.25, 0.75)[0]!.uv!, [0.25, 0.75]);
    // A wide sprite (2 x 0.5) turned a quarter: it is now tall.
    const wide = [2, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 1, 0, 0, 0, -10, 1];
    expect(cast({}, wide, 0.9, 0)).toHaveLength(1);
    expect(cast({}, wide, 0, 0.9)).toEqual([]);
    const turned = { spriteRotation: Math.PI / 2 };
    expect(cast(turned, wide, 0.9, 0)).toEqual([]);
    expect(cast(turned, wide, 0, 0.9)).toHaveLength(1);
  });

  it("scales a sprite without size attenuation by its view depth, under perspective only", () => {
    // 0.1 of the view depth: at depth 10 the quad is 1 unit across, at depth 40 it is 4.
    const node = { sizeAttenuation: false };
    const cast = (depth: number, x: number, perspective = true) =>
      intersectSpriteNode(node, at(0, 0, -depth, 0.1), [0, 0, 0], toward(x, 0, -depth), 0, Infinity, { ...camera, perspective });
    expect(cast(10, 0.45)).toHaveLength(1);
    expect(cast(10, 0.55)).toEqual([]);
    expect(cast(40, 1.9)).toHaveLength(1);
    expect(cast(40, 2.1)).toEqual([]);
    // Orthographic: no depth scaling, the quad stays 0.1 across.
    expect(cast(10, 0.04, false)).toHaveLength(1);
    expect(cast(10, 0.06, false)).toEqual([]);
  });

  it("faces the camera wherever it is, and respects near and far", () => {
    // Camera to the side, looking along -X: right is -Z, up is +Y.
    const side = { position: [10, 0, 0] as V3, right: [0, 0, -1] as V3, up: [0, 1, 0] as V3, perspective: true };
    const world = at(0, 0, 0, 2);
    const cast = (z: number, near = 0, far = Infinity) => intersectSpriteNode({}, world, [10, 0, 0], toward(-10, 0, z), near, far, side);
    expect(cast(0.9)).toHaveLength(1);
    expect(cast(1.1)).toEqual([]);
    close(cast(0.5)[0]!.uv!, [0.25, 0.5]); // +Z is the camera's left
    expect(cast(0, 11)).toEqual([]);
    expect(cast(0, 0, 9)).toEqual([]);
    // A ray parallel to the quad's plane never hits it.
    expect(intersectSpriteNode({}, world, [10, 0, 0], [0, 1, 0], 0, Infinity, side)).toEqual([]);
  });
});
