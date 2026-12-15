import { describe, expect, it } from "vitest";
import type { AuraCustomGeometrySpec } from "../../../packages/engine/src/agent-api/RootGeometry.js";
import {
  computeAuraCreasedNormals, deepCloneAuraAttribute, deinterleaveAuraAttributes, deinterleaveAuraGeometry,
  estimateAuraGeometryMemory, evaluateAuraDeformedAttributes, interleaveAuraAttributeViews,
  regroupAuraGeometryByMaterial, weldAuraGeometry
} from "../../../packages/engine/src/agent-api/geometry/GeometryUtilities.js";

const triangle: AuraCustomGeometrySpec = {
  kind: "aura-custom-geometry",
  positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
  indices: []
};

describe("geometry attribute transformations", () => {
  it("morphs before applying weighted joint transforms and never translates normals", () => {
    const spec = {
      ...triangle,
      normals: [1, 0, 0, 1, 0, 0, 1, 0, 0],
      morphTargets: [{ positions: [2, 0, 0, 2, 0, 0, 2, 0, 0], normals: [0, 2, 0, 0, 2, 0, 0, 2, 0] }]
    };
    const skin = {
      matrices: [
        0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 4, 0, 1, 1,
        1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1
      ],
      joints: [0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0],
      weights: [1, 0, 0, 0, 0.5, 0.5, 0, 0, 0, 0, 0, 0]
    };
    const result = evaluateAuraDeformedAttributes(spec, [0.5], { skin });
    expect(Array.from(result.positions)).toEqual([4, 1, 1, 3, 1, 0.5, 1, 1, 0]);
    expect(result.normals).toEqual(Float32Array.of(-Math.SQRT1_2, Math.SQRT1_2, 0, 0, 1, 0, Math.SQRT1_2, Math.SQRT1_2, 0));
    const absolute = evaluateAuraDeformedAttributes(spec, [0.5], { relative: false });
    expect(absolute.positions[3]).toBe(1.5);
    expect(absolute.normals![0]).toBeCloseTo(1 / Math.sqrt(5), 5);
    skin.joints[0] = 2;
    expect(() => evaluateAuraDeformedAttributes(spec, [0.5], { skin })).toThrow(/joint/);
  });

  it("regroups A B A with a reversible slot map and owned vertex streams", () => {
    const source = {
      ...triangle, indices: [0, 1, 2, 2, 0, 1, 1, 2, 0],
      groups: [2, 1, 2].map((materialIndex, i) => ({ materialIndex, start: i * 3, count: 3 })),
      morphTargets: [{ positions: new Float32Array(9), colors: new Float32Array(12) }]
    };
    const { geometry, oldToNew, newToOld } = regroupAuraGeometryByMaterial(source);
    expect(geometry.groups).toEqual([{ start: 0, count: 6, materialIndex: 2 }, { start: 6, count: 3, materialIndex: 1 }]);
    expect(Array.from(geometry.indices)).toEqual([0, 1, 2, 1, 2, 0, 2, 0, 1]);
    expect(newToOld.map((slot) => oldToNew[slot])).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(geometry.positions).not.toBe(source.positions);
    expect(geometry.morphTargets![0]!.colors).not.toBe(source.morphTargets[0]!.colors);
    expect(() => regroupAuraGeometryByMaterial({ ...source, groups: source.groups.slice(1) })).toThrow(/cover/);
    expect(() => regroupAuraGeometryByMaterial({ ...source, groups: [...source.groups, source.groups[0]!] })).toThrow(/overlap/);
  });

  it("aligns shared mixed-width lanes, copies individual attributes and deinterleaves the geometry", () => {
    const color = new Uint8Array([1, 2, 255, 5, 6, 7, 8, 9, 10]);
    const position = new Float32Array([0.25, -2, 3, 4, 5, 6, 7, 8, 9]);
    const packed = interleaveAuraAttributeViews({
      tint: { itemSize: 3, normalized: true, data: color },
      wind: { itemSize: 3, data: position }
    });
    const tint = packed.attributes.tint!, wind = packed.attributes.wind!;
    expect(tint.data.buffer).toBe(wind.data.buffer);
    expect([packed.byteStride, tint.stride, wind.stride, wind.offset]).toEqual([16, 16, 4, 1]);
    const clone = deepCloneAuraAttribute(tint);
    expect(deinterleaveAuraAttributes(packed).wind!.data).toEqual(position);
    expect(clone).toEqual({ itemSize: 3, normalized: true, data: color });
    tint.data[tint.stride + 1] = 33;
    const restored = deinterleaveAuraGeometry({ ...triangle, attributes: packed.attributes });
    expect(restored.indices).toEqual([]);
    expect(restored.attributes!.wind!.data).toEqual(position);
    expect(restored.attributes!.tint!.data).toEqual(Uint8Array.of(1, 2, 255, 5, 33, 7, 8, 9, 10));
    wind.data[wind.offset] = 8;
    expect(restored.attributes!.wind!.data[0]).toBe(0.25);
    expect(clone.data[4]).toBe(6);
    expect(() => interleaveAuraAttributeViews({ bad: { itemSize: 3, normalized: true, data: position } })).toThrow(/integer/);
  });

  it.each([3, 4])("preserves %i-component morph colors, UVs and custom seams across weld buckets", (size: number) => {
    const colors = new Float32Array(6 * size);
    colors[size * 3 - 1] = 1;
    const spec = {
      ...triangle, positions: [0.75, 1.25, 1.25, 1.25, 1.25, 3].flatMap((x) => [x, 0, 0]),
      attributes: { heat: { itemSize: 1 as const, data: [0, 0, 0, 1, 0, 0] } },
      uvs: [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0],
      morphTargets: [{ positions: new Float32Array(18), colors }]
    };
    const { geometry, oldToNew } = weldAuraGeometry(spec, 1);
    expect(oldToNew).toEqual([0, 0, 1, 2, 3, 4]);
    expect(geometry.morphTargets![0]!.colors).toEqual(colors.slice(size));
    expect(estimateAuraGeometryMemory(geometry).logicalUpload.morphBytes).toBe(5 * (3 + size) * 4);
  });

  it("smooths coincident perpendicular faces consistently while preserving UV splits", () => {
    const indexed = { ...triangle, positions: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 2], indices: [0, 1, 2, 1, 0, 3] };
    const split = {
      ...triangle, positions: [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 2],
      uvs: [0, 0, 1, 0, 0, 1, 1, 1, 0.5, 0, 0, 1]
    };
    const options = { adjacency: "position", weighting: "uniform" } as const;
    const smooth = computeAuraCreasedNormals(split, 2, options);
    expect(smooth.normals).toEqual(computeAuraCreasedNormals(indexed, 2, options).normals);
    expect(smooth.normals![1]).toBeCloseTo(Math.SQRT1_2, 5);
    expect(smooth.uvs).toEqual(Float32Array.from(split.uvs));
    expect(computeAuraCreasedNormals(split, 1, options).normals![1]).toBe(0);
    expect(computeAuraCreasedNormals(split, 2, { adjacency: "index" }).normals![1]).toBe(0);
    expect(computeAuraCreasedNormals(split, 2).normals![1]).toBeCloseTo(2 / Math.sqrt(5), 5);
    const singleCorner = { ...split, positions: [...split.positions] };
    singleCorner.positions[9] = 2;
    expect(computeAuraCreasedNormals(singleCorner, 2).normals![1]).toBe(0);
    expect(computeAuraCreasedNormals(singleCorner, 2, options).normals![1]).toBeCloseTo(Math.SQRT1_2, 5);
  });
});
