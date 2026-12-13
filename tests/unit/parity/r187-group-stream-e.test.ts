import { expect, it } from "vitest";
import { Matrix4, Vector3 } from "@aura3d/math";
import { group } from "../../../packages/engine/src/agent-api/nodes/groups.js";
import { flattenSceneNodesV2, worldTransformOf } from "../../../packages/engine/src/agent-api/compiler/sceneGraph.js";

it("R187-430 preserves the full matrix of nested rotated, scaled groups with pivots", () => {
  const point = [1, 2, 3] as const;
  const leaf = { kind: "primitive", primitive: "box", position: point } as const;
  const inner = group("inner", [leaf], {
    position: [2, 0, 0], pivot: [1, 0, 0], rotation: [0, 0, -Math.PI / 2], scale: [1, 3, 1]
  });
  const outer = group("outer", [inner], {
    position: [4, 5, 6], pivot: [0, 1, 0], rotation: [0, 0, Math.PI / 2], scale: [2, 1, 4]
  });
  const [flat] = flattenSceneNodesV2([outer.toJSON()]);
  const actual = worldTransformOf(flat)?.matrix;
  expect(actual).toBeDefined();
  // Exact quarter-turn matrices with the pivot translations already expanded.
  const outerMatrix = new Matrix4([0, 2, 0, 0, -1, 0, 0, 0, 0, 0, 4, 0, 5, 6, 6, 1]);
  const innerMatrix = new Matrix4([0, -1, 0, 0, 3, 0, 0, 0, 0, 0, 1, 0, 3, 1, 0, 1]);
  const expected = outerMatrix.multiply(innerMatrix).multiply(Matrix4.translation(new Vector3(...point)));
  for (const [index, component] of expected.elements.entries()) {
    expect(Math.abs(actual![index]! - component)).toBeLessThanOrEqual(1e-5);
  }
});
