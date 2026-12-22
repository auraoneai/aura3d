import { describe, expect, it } from "vitest";
import { instancedItemNeedsPerInstanceCullState } from "../../../packages/rendering/src/ForwardPass";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";

const instance = (sx: number, x = 0): number[] => [sx, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1];
const item = (model: number, instances: readonly number[]) => ({
  geometry: Geometry.box(), material: new PBRMaterial(), modelMatrix: new Float32Array(instance(model)),
  instanceTransforms: new Float32Array(instances.flatMap((sx, i) => instance(sx, i)))
});

describe("per-instance cull state", () => {
  it("splits a draw only when its instances disagree with the model's winding", () => {
    expect(instancedItemNeedsPerInstanceCullState(item(1, [1, 1]), false)).toBe(false);
    expect(instancedItemNeedsPerInstanceCullState(item(1, [1, -1]), false)).toBe(true);
    // One flipped cull state covers the whole batch: a split-out mirrored instance (mirrored model, identity instance)
    // must not split again.
    expect(instancedItemNeedsPerInstanceCullState(item(-1, [1]), false)).toBe(false);
    expect(instancedItemNeedsPerInstanceCullState(item(-1, [1, -1]), false)).toBe(true);
  });
});
