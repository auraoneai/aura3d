import { describe, expect, it } from "vitest";
import { mergeLDrawObject } from "../../../packages/assets/src/importers";
import { estimateAuraGeometryMemory } from "../../../packages/engine/src/agent-api/geometry/GeometryUtilities";
import { quantizeAuraGeometry, dequantizeAuraGeometry } from "../../../packages/engine/src/agent-api/geometry/MeshCompression";
import { hilbertCurve2D, hilbertCurve3D, gosperCurve, orientPath2D, randomPointInTriangle } from "../../../packages/engine/src/agent-api/procedural/spaceFilling";
import { seededRandom } from "../../../packages/engine/src/agent-api/procedural/random";
import {
  gaussianSplatBaseColor, gaussianSplatOpacity, gaussianSplatCovariance, packGaussianSplatBands, unpackGaussianSplatBands
} from "../../../packages/rendering/src/GaussianSplatUtils";

describe("Gaussian splat utilities", () => {
  it("interleaves every PLY channel in degree order and round-trips the coefficient data", () => {
    for (const degree of [0, 1, 2, 3, 4] as const) {
      const n = (degree + 1) ** 2 - 1;
      const source = Float32Array.from({ length: 3 * n }, (_, i) => i - 25);
      const packed = packGaussianSplatBands(degree, source);
      for (let k = 0; k < n; k++) {
        expect([...packed.slice(k * 3, k * 3 + 3)]).toEqual([k - 25, n + k - 25, 2 * n + k - 25]);
      }
      expect(unpackGaussianSplatBands(degree, packed)).toEqual(source);
    }
    expect(() => packGaussianSplatBands(1, [1])).toThrow(/count/);
    expect(() => unpackGaussianSplatBands(1, Array(9).fill(NaN))).toThrow(/finite/);
  });

  it("preserves unclamped DC and maps logits to bounded opacity", () => {
    expect(gaussianSplatBaseColor([-2, 0, 2])).toEqual([0.5 - 1 / Math.sqrt(Math.PI), 0.5, 0.5 + 1 / Math.sqrt(Math.PI)]);
    expect([-1000, 0, 1000].map(gaussianSplatOpacity)).toEqual([0, 0.5, 1]);
  });

  it("rotates anisotropic variances by 45 degrees around Z with a non-unit quaternion", () => {
    const actual = gaussianSplatCovariance([3, 1, 2], [0, 0, 2 * Math.sin(Math.PI / 8), 2 * Math.cos(Math.PI / 8)]);
    [5, 4, 0, 4, 5, 0, 0, 0, 4].forEach((expected, i) => expect(actual[i]).toBeCloseTo(expected, 5));
    expect(() => gaussianSplatCovariance([1, 1, 1], [0, 0, 0, 0])).toThrow(/nonzero/);
  });
});

it("separates packed streams from padded staging and morph data at 16/12/16 bits", () => {
  const spec = {
    kind: "aura-custom-geometry" as const, positions: [0, 0, 0, 1, 0.2, 0, 0.322, 1, 0],
    normals: [0, 0, 1, 0, 0, 1, 0, 0, 1], uvs: [0, 0, 1, 0, 0, 1], indices: [0, 1, 2],
    colors: Array(9).fill(1), tangents: Array(12).fill(1),
    attributes: { blendFactor: { data: new Uint8Array(6), normalized: true, itemSize: 2 as const } },
    sourceParts: [{ sourceId: "tile", start: 0, count: 3, vertexStart: 0, vertexCount: 3 }],
    morphTargets: [{ positions: new Float32Array(9), colors: new Float32Array(12) }]
  };
  const packed = quantizeAuraGeometry(spec, { positionBits: 16, normalBits: 12, uvBits: 16 });
  expect([packed.positions.bits, packed.normals!.bits, packed.uvs!.bits]).toEqual([16, 12, 16]);
  expect(packed.bytes.packed).toBe(24 * 2 + 6);
  expect(packed.bytes.totalUpload).toBe(68 * 3 + 6 + 21 * 4);
  const decoded = dequantizeAuraGeometry(packed);
  expect(packed.bytes.totalUpload).toBe(estimateAuraGeometryMemory(decoded).logicalUpload.totalBytes);
  expect(decoded.sourceParts).toEqual(spec.sourceParts);
  expect(decoded.sourceParts![0]).not.toBe(spec.sourceParts[0]);
  expect(decoded.morphTargets![0]!.colors).not.toBe(spec.morphTargets[0]!.colors);
  spec.positions.forEach((v, i) => expect(Math.abs((decoded.positions as Float32Array)[i]! - v)).toBeLessThan(1 / 65535));
});

it("keeps imported path order across XY and XZ and traverses 64 unit-adjacent cells", () => {
  for (const path of [hilbertCurve2D({ order: 2 }), gosperCurve({ order: 2 })]) {
    expect(orientPath2D(path, "xz", 2)).toEqual(path.map(([x, y]) => [x, 2, y]));
    expect(orientPath2D(path, "xy")).toEqual(path.map(([x, y]) => [x, y, 0]));
  }
  const cells = hilbertCurve3D({ order: 2, size: 4 });
  expect(new Set(cells.map(String)).size).toBe(64);
  cells.slice(1).forEach((cell, i) => expect(Math.hypot(...cell.map((v, k) => v - cells[i]![k]!))).toBe(1));
  const random = seededRandom(19);
  for (let i = 0; i < 100; i++) {
    const weights = randomPointInTriangle([1, 0, 0], [0, 1, 0], [0, 0, 1], random);
    expect(weights.every(v => v >= 0 && v <= 1)).toBe(true);
    expect(weights.reduce((a, b) => a + b)).toBeCloseTo(1, 12);
  }
});

it("merges rotated LDraw subfiles into one indexed mesh and retains conditional controls", async () => {
  const document = `0 FILE scene.ldr
1 4 10 20 30 0 -1 0 1 0 0 0 0 1 part.dat
0 FILE part.dat
2 24 0 0 0 1 0 0
3 16 0 0 0 1 0 0 0 1 0
4 2 0 0 0 1 0 0 1 1 0 0 1 0
5 16 0 0 0 1 0 0 0 1 0 0 0 1`;
  const { mesh, lines, conditionalEdges } = await mergeLDrawObject(document);
  expect([...mesh.indices]).toEqual([0, 1, 2, 3, 4, 5, 3, 5, 6]);
  expect(mesh.groups).toEqual([{ colorCode: "4", start: 0, count: 3 }, { colorCode: "2", start: 3, count: 6 }]);
  expect(lines).toHaveLength(1);
  expect(conditionalEdges).toHaveLength(1);
  expect(conditionalEdges[0]!.colorCode).toBe("4");
  expect(conditionalEdges[0]!.points).toEqual(lines[0]!.points);
  expect(mesh.positions.slice(0, 6)).toEqual(Float32Array.from(lines[0]!.points.flat()));
  const expected = [10, -20, -30, 10, -21, -30, 9, -20, -30, 10, -20, -31];
  [...conditionalEdges[0]!.points, ...conditionalEdges[0]!.controls].flat()
    .forEach((v, i) => expect(v).toBeCloseTo(expected[i]! * 0.0004, 10));
  await expect(mergeLDrawObject(document, { maxVertices: 12 })).rejects.toThrow(/LIMIT/);
});
