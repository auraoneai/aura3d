import { describe, expect, it } from "vitest";
import { exportSTLFromRenderItems } from "../../../packages/assets/src/exporters/STLExporter";
import { parseSTL } from "../../../packages/assets/src/loaders/MeshFormatLoaders";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { IndexBuffer } from "../../../packages/rendering/src/IndexBuffer";
import { VertexBuffer } from "../../../packages/rendering/src/VertexBuffer";
import { VertexFormat } from "../../../packages/rendering/src/VertexFormat";

const transform = (xScale: number, x: number, z = 0) => [xScale, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, z, 1];

describe("R187-503 posed STL snapshots", () => {
  it.each([false, true])("reopens original and mirrored facets (binary=%s)", (binary) => {
    const vertices = new VertexBuffer(VertexFormat.P3J4W4, 3);
    const positions = [[0, 0, 0], [2, 0, 0], [0, 3, 0]];
    for (const [vertex, position] of positions.entries()) {
      vertices.setAttribute(vertex, "position", position);
      vertices.setAttribute(vertex, "joints", [0, 1, 0, 0]);
      vertices.setAttribute(vertex, "weights", [0.25, 0.75, 0, 0]);
    }
    const geometry = new Geometry(vertices, new IndexBuffer([0, 1, 2], 3));
    try {
      const result = exportSTLFromRenderItems([{
        geometry,
        instanceTransforms: Float32Array.from([...transform(1, 0), ...transform(-1, 10)]),
        modelMatrix: transform(1, 1),
        morphTargets: [{ positions: [[0, 0, 0], [2, 0, 0], [0, 2, 0]] }],
        morphWeights: [0.5],
        skinning: { jointCount: 2, matrices: Float32Array.from([...transform(1, 0), ...transform(1, 4, 4)]) }
      }], { binary, bakePositionPose: true, metersPerUnit: 0.01 });
      if (!(result.data instanceof Uint8Array)) throw new Error("expected STL bytes");
      const mesh = parseSTL(result.data);
      expect(mesh.indices.length / 3).toBe(2);
      const expected = [4, 0, 3, 7, 0, 3, 4, 4, 3, 8, 0, 3, 8, 4, 3, 5, 0, 3];
      Array.from(mesh.positions).forEach((value, index) => expect(Math.abs(value - expected[index]!)).toBeLessThanOrEqual(1e-5));
      expect(mesh.normals).toHaveLength(18);
      mesh.normals?.forEach((value, index) => expect(Math.abs(value - (index % 3 === 2 ? 1 : 0))).toBeLessThanOrEqual(1e-5));
      expect(result.warnings).toContainEqual(expect.objectContaining({ code: "UNITS_UNDECLARED", message: expect.stringContaining("0.01 metres per input unit") }));
      expect(result.warnings.map(warning => warning.code)).not.toContain("SKINNING_POSE_LOST");
      expect(vertices.getAttribute(1, "position")).toEqual(positions[1]);
    } finally {
      geometry.dispose();
    }
  });
});
