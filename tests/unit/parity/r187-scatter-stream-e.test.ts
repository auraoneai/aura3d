import { expect, it } from "vitest";
import { createMeshSurfaceSampler } from "../../../packages/engine/src/public/geometry-tools";
import { scatterAlongPath, scatterTransforms } from "../../../packages/engine/src/agent-api/nodes/scatter";
import { composeWorldMatrix } from "../../../packages/engine/src/agent-api/sceneGraph";

it("R187-410 generates identical instance matrices without sampling an excluded group", () => {
  const surface = {
    kind: "aura-custom-geometry" as const,
    positions: [0, 0, 0, 0, 0, 1, 1, 0, 0, 100, 0, 0, 100, 0, 1, 101, 0, 0],
    indices: [0, 1, 2, 3, 4, 5],
    groups: [{ start: 0, count: 3 }, { start: 3, count: 3 }]
  };
  const run = (seed: number) => {
    const sampler = createMeshSurfaceSampler(surface, { seed, group: 0 });
    const faceIndices: number[] = [];
    const placements = scatterAlongPath({
      path: () => {
        const sample = sampler.sample();
        faceIndices.push(sample.faceIndex);
        return sample.position;
      },
      start: 0, end: 256, step: [1, 1], lateral: [0, 0],
      side: "right", scale: [0.5, 2], seed
    });
    return {
      faceIndices,
      matrices: scatterTransforms(placements).map(transform => composeWorldMatrix(null, transform, new Float32Array(16)))
    };
  };
  const actual = run(42);
  expect(actual.matrices).toHaveLength(256);
  expect(actual.matrices).toEqual(run(42).matrices);
  expect(actual.matrices).not.toEqual(run(43).matrices);
  expect(actual.faceIndices).toEqual(new Array<number>(256).fill(0));
  for (const matrix of actual.matrices) {
    expect(matrix[12]).toBeGreaterThanOrEqual(0);
    expect(matrix[14]).toBeGreaterThanOrEqual(0);
    expect(matrix[12] + matrix[14]).toBeLessThanOrEqual(1);
  }
});
