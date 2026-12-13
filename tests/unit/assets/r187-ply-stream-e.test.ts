import { expect, it } from "vitest";
import { exportPLY } from "../../../packages/assets/src/exporters/PLYExporter";
import { sceneFromRenderItems } from "../../../packages/assets/src/exporters/RenderItemExport";
import { parsePLY } from "../../../packages/assets/src/loaders/MeshFormatLoaders";
import { Geometry } from "../../../packages/rendering/src/Geometry";

const translate = (x: number, y: number, z: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const triples = (values: ArrayLike<number>): number[][] => Array.from({ length: values.length / 3 }, (_, i) => [values[i * 3]!, values[i * 3 + 1]!, values[i * 3 + 2]!]);

it.each(["ascii", "binary_little_endian", "binary_big_endian"] as const)("R187-502 PLY (%s) bakes RGBA and normals through instance expansion", (format) => {
  const triangle = Geometry.litTriangle();
  const lines = Geometry.lineSegments([[0, 0, 0], [2, 0, 0]], [[0.5, 1, 0.5, 0.5], [1, 0.5, 1, 1]]);
  const points = Geometry.points([[0, 3, 0]]);
  const rotated = [0, 0, -1, 0, 0, 2, 0, 0, 1, 0, 0, 0, 4, 0, 0, 1];
  try {
    const scene = sceneFromRenderItems([
      { geometry: triangle, instanceTransforms: [...translate(0, 0, 0), ...rotated], instanceColors: [1, 0, 0, 0.5, 0, 1, 0, 0.25] },
      { geometry: lines, instanceTransforms: translate(2, 0, 0), instanceColors: [0.5, 1, 0.5, 0.5] },
      { geometry: points }
    ], { instances: "expand", bakeInstanceColors: true });
    const result = exportPLY(scene, { format });
    if (!(result.data instanceof Uint8Array)) throw new Error("expected bytes");
    const parsed = parsePLY(result.data);
    expect(parsed.format).toBe(format);
    expect(parsed.elements.vertex?.count).toBe(9);
    expect(parsed.elements.face?.count).toBe(2);
    expect(parsed.elements.edge?.count).toBe(1);
    expect(parsed.elements.edge?.properties.vertex1).toMatchObject({ values: Uint32Array.of(6) });
    expect(parsed.elements.edge?.properties.vertex2).toMatchObject({ values: Uint32Array.of(7) });
    expect([...parsed.indices]).toEqual([0, 1, 2, 3, 4, 5]);
    expect(triples(parsed.positions)).toEqual([
      [-0.5, -0.5, 0], [0.5, -0.5, 0], [0, 0.5, 0],
      [4, -1, 0.5], [4, -1, -0.5], [4, 1, 0],
      [2, 0, 0], [4, 0, 0], [0, 3, 0]
    ]);
    expect(triples(parsed.normals!)).toEqual([
      [0, 0, 1], [0, 0, 1], [0, 0, 1], [1, 0, 0], [1, 0, 0], [1, 0, 0],
      [0, 0, 0], [0, 0, 0], [0, 0, 0]
    ]);
    expect([...parsed.colors!]).toEqual([
      1, 0, 0, 0.5, 1, 0, 0, 0.5, 1, 0, 0, 0.5,
      0, 1, 0, 0.25, 0, 1, 0, 0.25, 0, 1, 0, 0.25,
      0.25, 1, 0.25, 0.25, 0.5, 0.5, 0.5, 0.5, 1, 1, 1, 1
    ]);
    expect(result.warnings.map(warning => warning.code)).not.toContain("INSTANCE_COLOR_LOST");
  } finally {
    triangle.dispose(); lines.dispose(); points.dispose();
  }
});
