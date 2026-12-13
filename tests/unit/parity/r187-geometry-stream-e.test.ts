import { describe, expect, it } from "vitest";
import { createPrimitiveGeometry, wireframeParityMesh } from "@aura3d/rendering";
import {
  convertAuraTriangleTopology, createMeshSurfaceSampler, dequantizeAuraGeometry,
  quantizeAuraGeometry, simplifyAuraMesh, splitAuraMeshEdges, tessellateAuraMesh, weldAuraGeometry
} from "../../../packages/engine/src/public/geometry-tools";
import { mergeAuraGeometries } from "../../../packages/engine/src/agent-api/RootGeometry";

describe("R187 geometry stream E", () => {
  it("R187-399: simplifies a grid by half and reports an unreachable locked boundary", () => {
    const positions = Array.from({ length: 9 }, (_, i) => [i % 3, Math.floor(i / 3), 0]).flat();
    const indices = [0, 1, 3, 4].flatMap(i => [i, i + 1, i + 4, i, i + 4, i + 3]);
    const grid = { kind: "aura-custom-geometry" as const, positions, indices };
    const reduced = simplifyAuraMesh(grid, { targetTriangleCount: 4 });
    expect(reduced.stats).toMatchObject({ inputTriangles: 8, outputTriangles: 4 });
    const budget = simplifyAuraMesh(grid, { targetTriangleCount: 4, maxOperations: 0 });
    expect(budget.diagnostics).toEqual(expect.arrayContaining([expect.objectContaining({ code: "operation-limit" })]));
    const lockedGrid = simplifyAuraMesh(grid, { targetTriangleCount: 4, lockBoundary: true });
    expect(lockedGrid.stats.outputTriangles).toBe(8);
    const triangle = { kind: grid.kind, positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2] };
    const locked = simplifyAuraMesh(triangle, { targetTriangleCount: 0, lockBoundary: true });
    expect(locked.stats.outputTriangles).toBe(1);
    expect(locked.geometry.positions).toEqual(Float32Array.from(triangle.positions));
    expect(locked.diagnostics).toEqual(expect.arrayContaining([expect.objectContaining({ code: "target-unreachable" })]));
  });

  it("R187-374: converts a 64 by 8 closed knot without changing counts or seam normals", () => {
    const closedKnot = {
      getPoint(t: number) {
        const a = 2 * Math.PI * t;
        const radius = 2 + Math.cos(3 * a);
        return { x: radius * Math.cos(2 * a), y: radius * Math.sin(2 * a), z: Math.sin(3 * a) };
      }
    };
    const tier = { primitiveSegments: "full" } as const;
    const tube = createPrimitiveGeometry("tube", { path: closedKnot, tubularSegments: 64, radialSegments: 8, radius: 0.1, closed: true }, tier);
    expect(tube.indexBuffer?.data).toHaveLength(1024 * 3);
    expect(tube.vertexBuffer.vertexCount).toBe(65 * 9);
    const normal = tube.getAttribute("normal")!;
    for (let i = 0; i <= 8; i++) {
      expect([normal.getX(i), normal.getY(i), normal.getZ(i)])
        .toEqual([normal.getX(64 * 9 + i), normal.getY(64 * 9 + i), normal.getZ(64 * 9 + i)]);
    }
    const other = createPrimitiveGeometry("tube", { path: closedKnot, tubularSegments: 14, radialSegments: 5, radius: 0.1, closed: true }, tier);
    expect(other.indexBuffer?.data).toHaveLength(14 * 5 * 6);
  });

  it("R187-375: retains five thin edges when the shared vertices are duplicated across a seam", () => {
    const joined = { positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], indices: [0, 1, 2, 0, 2, 3] };
    const seam = {
      positions: [...joined.positions, 0, 0, 0, 1, 1, 0],
      indices: [0, 1, 2, 4, 5, 3],
      groups: [{ start: 0, count: 3 }, { start: 3, count: 3 }]
    };
    const expected = [
      0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 0, 0, 0,
      1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0
    ];
    expect(wireframeParityMesh(joined).positions).toEqual(expected);
    expect(wireframeParityMesh(seam).positions).toEqual(expected);
  });

  it("R187-382: converts strips and fans without changing geometry channels", () => {
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]);
    const uvs = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);
    const input = { kind: "aura-custom-geometry" as const, positions, uvs, indices: [0, 1, 2, 3] };
    for (const [topology, indices] of [
      ["triangle-strip", [0, 1, 2, 2, 1, 3]], ["triangle-fan", [0, 1, 2, 0, 2, 3]]
    ] as const) {
      const result = convertAuraTriangleTopology(input, topology);
      expect(Array.from(result.indices)).toEqual(indices);
      expect(result.positions).toEqual(positions);
      expect(result.uvs).toEqual(uvs);
      expect(() => convertAuraTriangleTopology({ ...input, drawRange: { start: 1, count: 3 } }, topology)).toThrow(/draw range|segmentation/i);
    }
  });

  it("R187-379: keeps large merged indices, group offsets and morph channels", () => {
    const left = {
      kind: "aura-custom-geometry" as const,
      positions: new Float32Array(65_536 * 3),
      indices: new Uint16Array([0, 65_534, 65_535]),
      groups: [{ start: 0, count: 3, materialIndex: 1 }],
      morphTargets: [{ name: "lift", positions: new Float32Array(65_536 * 3).fill(0.25) }]
    };
    const right = {
      kind: left.kind,
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: new Uint16Array([0, 1, 2]),
      groups: [{ start: 0, count: 3, materialIndex: 2 }],
      morphTargets: [{ name: "lift", positions: new Float32Array([0, 0, 1, 0, 0, 2, 0, 0, 3]) }]
    };
    const merged = mergeAuraGeometries([left, right]);
    expect(merged.indices).toEqual(new Uint32Array([0, 65_534, 65_535, 65_536, 65_537, 65_538]));
    expect(merged.groups).toEqual([left.groups[0], { start: 3, count: 3, materialIndex: 2 }]);
    const morph = merged.morphTargets![0]!.positions;
    expect(morph.slice(65_535 * 3)).toEqual(new Float32Array([0.25, 0.25, 0.25, ...right.morphTargets[0]!.positions]));
  });

  it("R187-380: welds across buckets at half tolerance but retains UV, custom and morph seams", () => {
    const input = {
      kind: "aura-custom-geometry" as const,
      positions: [0.75, 0, 0, 1.25, 0, 0, 1.25, 0, 0, 1.25, 0, 0, 1.25, 0, 0],
      indices: [0, 1, 2, 0, 3, 4],
      uvs: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0],
      attributes: { mask: { itemSize: 1 as const, data: [0, 0, 0, 1, 0] } },
      morphTargets: [{ positions: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1] }]
    };
    expect(Array.from(weldAuraGeometry(input, 1).oldToNew)).toEqual([0, 0, 1, 2, 3]);
  });

  it("R187-388: splits a right-angle fold below 90 degrees and preserves corner UVs", () => {
    const input = {
      kind: "aura-custom-geometry" as const,
      positions: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1],
      indices: [0, 1, 2, 0, 3, 1],
      uvs: [0, 0, 1, 0, 0, 1, 1, 1]
    };
    for (const [creaseAngle, vertices] of [[Math.PI / 3, 6], [2 * Math.PI / 3, 4]] as const) {
      const output = splitAuraMeshEdges(input, { creaseAngle });
      expect(output.stats.outputVertices).toBe(vertices);
      const cornerUVs = (indices: ArrayLike<number>, uvs: ArrayLike<number>): number[] =>
        Array.from(indices).flatMap((i) => [uvs[i * 2]!, uvs[i * 2 + 1]!]);
      expect(cornerUVs(output.geometry.indices, output.geometry.uvs as Float32Array)).toEqual(cornerUVs(input.indices, input.uvs));
    }
  });

  it("R187-390: retains per-stream bits and a position error below one step", () => {
    const input = {
      kind: "aura-custom-geometry" as const,
      positions: new Float32Array([0, 0, 0, 1, 4, 2, 0.72, 0.13, 1.57]),
      normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
      uvs: [0, 0, 1, 1, 0.25, 0.75],
      indices: [0, 1, 2],
      attributes: { mask: { itemSize: 1 as const, data: new Uint8Array([0, 1, 5]) } }
    };
    const packed = quantizeAuraGeometry(input, { positionBits: 16, uvBits: 16, normalBits: 12 });
    expect([packed.positions.bits, packed.uvs!.bits, packed.normals!.bits]).toEqual([16, 16, 12]);
    expect(packed.bytes.after).toBe(54);
    const result = dequantizeAuraGeometry(packed);
    expect(result.attributes?.mask?.data).toEqual(input.attributes.mask.data);
    input.positions.forEach((value, i) => {
      expect(Math.abs(value - (result.positions as Float32Array)[i]!)).toBeLessThan(packed.positions.scale[i % 3]!);
    });
  });

  it("R187-393: samples a 1:3 area ratio within two percentage points and rejects zero mass", () => {
    const input = {
      kind: "aura-custom-geometry" as const,
      positions: [0, 0, 0, 1, 0, 0, 0, 2, 0, 4, 0, 0, 7, 0, 0, 4, 2, 0],
      indices: [0, 1, 2, 3, 4, 5]
    };
    const sampler = createMeshSurfaceSampler(input, { seed: 187 });
    const samples = sampler.sampleMany(10_000);
    expect(Math.abs(samples.filter((sample) => sample.faceIndex === 1).length / samples.length - 0.75)).toBeLessThanOrEqual(0.02);
    sampler.reset();
    expect(sampler.sample()).toEqual(samples[0]);
    expect(() => createMeshSurfaceSampler(input, { weightAttribute: "mass" })).toThrow(/mass/);
    expect(() => createMeshSurfaceSampler({
      ...input,
      attributes: { mass: { itemSize: 1, data: [0, 0, 0, 0, 0, 0] } }
    }, { weightAttribute: "mass" })).toThrow(/mass|weight/i);
  });

  it("R187-402: refines a two-triangle rectangle without T-junctions and reports caps", () => {
    const input = {
      kind: "aura-custom-geometry" as const,
      positions: [0, 0, 0, 2, 0, 0, 2, 1, 0, 0, 1, 0],
      uvs: [0, 0, 1, 0, 1, 1, 0, 1],
      indices: [0, 1, 2, 0, 2, 3]
    };
    const maxEdgeLength = 0.6;
    const { geometry } = tessellateAuraMesh(input, { maxEdgeLength, maxTriangles: 128 });
    const positions = geometry.positions as Float32Array;
    const uvs = geometry.uvs!;
    const indices = Array.from(geometry.indices);
    expect(indices.length).toBeGreaterThan(6);
    for (let i = 0; i < positions.length / 3; i++) {
      expect(uvs[i * 2]).toEqual(positions[i * 3]! / 2);
      expect(uvs[i * 2 + 1]).toEqual(positions[i * 3 + 1]);
    }
    for (let i = 0; i < indices.length; i++) {
      const a = indices[i]!;
      const b = indices[i % 3 === 2 ? i - 2 : i + 1]!;
      const ax = positions[a * 3]!, ay = positions[a * 3 + 1]!;
      const dx = positions[b * 3]! - ax, dy = positions[b * 3 + 1]! - ay;
      const edgeLength = Math.hypot(dx, dy);
      expect(edgeLength).toBeLessThanOrEqual(maxEdgeLength);
      for (let p = 0; p < positions.length / 3; p++) {
        const x = positions[p * 3]! - ax, y = positions[p * 3 + 1]! - ay;
        const interior = x * dx + y * dy;
        expect(x * dy === y * dx && interior > 0 && interior < dx * dx + dy * dy).toBe(false);
      }
    }
    expect(() => tessellateAuraMesh(input, { maxEdgeLength, maxTriangles: 2 })).toThrow(/would exceed maxTriangles/);
    expect(tessellateAuraMesh(input, { maxEdgeLength, maxOperations: 0 }).diagnostics.map((entry) => entry.code)).toContain("operation-limit");
  });
});
