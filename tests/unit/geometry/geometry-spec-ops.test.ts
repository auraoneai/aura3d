/**
 * Spec-level helpers added to the public `geometry` namespace: translate, scale, rotate, center, bounding sphere,
 * tangents, fromPoints, groups and draw range. Each returns a new spec and leaves its input alone.
 */
import { describe, expect, it } from "vitest";
import { geometry } from "../../../packages/engine/src/agent-api/nodes/geometry";
import { createProductionPrimitiveGeometry } from "../../../packages/engine/src/agent-api/compiler/primitives";
import { normalizeGeometryAttributes } from "../../../packages/engine/src/agent-api/RootGeometry";

const close = (actual: ArrayLike<number>, expected: readonly number[], digits = 5): void => {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i += 1) expect(actual[i]).toBeCloseTo(expected[i]!, digits);
};

const quad = () => geometry.define({
  positions: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]],
  normals: [[0, 0, 1], [0, 0, 1], [0, 0, 1], [0, 0, 1]],
  uvs: [[0, 0], [1, 0], [1, 1], [0, 1]],
  indices: [0, 1, 2, 0, 2, 3]
});
const positionsOf = (spec: Parameters<typeof normalizeGeometryAttributes>[0]) => normalizeGeometryAttributes(spec).positions;
const normalsOf = (spec: Parameters<typeof normalizeGeometryAttributes>[0]) => normalizeGeometryAttributes(spec).normals!;

describe("geometry namespace: transform helpers", () => {
  it("translate moves positions and leaves normals and the input alone", () => {
    const source = quad();
    const moved = geometry.translate(source, [2, -1, 3]);
    close(positionsOf(moved), [2, -1, 3, 3, -1, 3, 3, 0, 3, 2, 0, 3]);
    close(normalsOf(moved).slice(0, 3), [0, 0, 1]);
    close(positionsOf(source), [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
    expect(() => geometry.translate(source, [0, Number.NaN, 0])).toThrow(/finite/);
  });

  it("scale accepts one factor or one per axis", () => {
    close(positionsOf(geometry.scale(quad(), 3)).slice(6, 9), [3, 3, 0]);
    close(positionsOf(geometry.scale(quad(), [4, 0.5, 1])).slice(6, 9), [4, 0.5, 0]);
    close(normalsOf(geometry.scale(quad(), [4, 0.5, 2])).slice(0, 3), [0, 0, 1]);
  });

  it("rotate turns positions and normals about each axis", () => {
    const x = geometry.rotate(quad(), "x", Math.PI / 2); // +Y -> +Z, +Z -> -Y
    close(positionsOf(x).slice(6, 9), [1, 0, 1]);
    close(normalsOf(x).slice(0, 3), [0, -1, 0]);
    const y = geometry.rotate(quad(), "y", Math.PI / 2); // +X -> -Z, +Z -> +X
    close(positionsOf(y).slice(3, 6), [0, 0, -1]);
    close(normalsOf(y).slice(0, 3), [1, 0, 0]);
    const z = geometry.rotate(quad(), "z", Math.PI / 2); // +X -> +Y
    close(positionsOf(z).slice(3, 6), [0, 1, 0]);
    expect(() => geometry.rotate(quad(), "w" as never, 1)).toThrow(/axis/);
  });

  it("center moves the bounding box middle to the origin", () => {
    const offset = geometry.translate(quad(), [10, 4, -2]);
    const centred = geometry.center(offset);
    close(positionsOf(centred), [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]);
    expect(geometry.computeBounds(centred)).toEqual({ min: [-0.5, -0.5, 0], max: [0.5, 0.5, 0] });
  });

  it("computeBoundingSphere encloses every vertex", () => {
    const sphere = geometry.computeBoundingSphere({ positions: [[-1, 0, 0], [1, 0, 0], [0, 1, 0]] });
    close(sphere.center, [0, 0.5, 0]);
    expect(sphere.radius).toBeCloseTo(Math.hypot(1, 0.5), 5);
  });
});

describe("geometry namespace: tangents", () => {
  it("follows +U with handedness +1 and flips with mirrored UVs", () => {
    close(geometry.computeTangents(quad()), [1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1]);
    const mirrored = geometry.define({ ...quad(), uvs: [[1, 0], [0, 0], [0, 1], [1, 1]] });
    close(geometry.computeTangents(mirrored).slice(0, 4), [-1, 0, 0, -1]);
  });

  it("computes normals when the spec has none, and works without an index", () => {
    const flat = geometry.define({ positions: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], uvs: [[0, 0], [1, 0], [0, 1]], indices: [] });
    close(geometry.computeTangents(flat), [1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1]);
  });

  it("requires uvs and triangles", () => {
    expect(() => geometry.computeTangents(geometry.define({ positions: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], indices: [0, 1, 2] }))).toThrow(/uvs/);
    expect(() => geometry.computeTangents(geometry.fromPoints([[0, 0], [1, 0]], { topology: "lines" }))).toThrow(/triangle/);
  });

  it("the tangents can be carried on the geometry as a named attribute and reach the vertex buffer", () => {
    const source = quad();
    const spec = geometry.define({ ...source, attributes: { tangentFrame: { itemSize: 4, data: geometry.computeTangents(source) } } });
    const built = createProductionPrimitiveGeometry(geometry.custom(spec).toJSON());
    try {
      expect(built.hasAttribute("tangentFrame")).toBe(true);
      close(built.getAttribute("tangentFrame")!.toArray().slice(0, 4), [1, 0, 0, 1]);
    } finally { built.dispose(); }
  });
});

describe("geometry namespace: points, groups and draw range", () => {
  it("fromPoints builds a non-indexed point or line geometry", () => {
    const points = geometry.fromPoints([[0, 0], [1, 2, 3]]);
    expect(points.topology).toBe("points");
    close(positionsOf(points), [0, 0, 0, 1, 2, 3]);
    expect(normalizeGeometryAttributes(points).indices).toBeUndefined();
    expect(geometry.fromPoints([[0, 0], [1, 0]], { topology: "lines" }).topology).toBe("lines");
    expect(() => geometry.fromPoints([])).toThrow(/at least one/);
    expect(() => geometry.fromPoints([[0]])).toThrow(/finite x and y/);
  });

  it("addGroup appends validated groups, clearGroups removes them, and multiMaterial consumes them", () => {
    const split = geometry.addGroup(geometry.addGroup(quad(), 0, 3, 0), 3, 3, 1);
    expect(split.groups).toEqual([{ start: 0, count: 3, materialIndex: 0 }, { start: 3, count: 3, materialIndex: 1 }]);
    expect(geometry.splitGroups(split).map((slot) => slot.materialIndex)).toEqual([0, 1]);
    expect(() => geometry.addGroup(quad(), 3, 4)).toThrow(/outside the 6 drawn elements/);
    expect(() => geometry.addGroup(quad(), 0, 3, -1)).toThrow(/materialIndex/);
    const cleared = geometry.clearGroups(split);
    expect("groups" in cleared).toBe(false);
    expect(split.groups).toHaveLength(2);
  });

  it("setDrawRange clamps to the geometry and reaches the compiled geometry", () => {
    expect(geometry.setDrawRange(quad(), 3, 3).drawRange).toEqual({ start: 3, count: 3 });
    expect(geometry.setDrawRange(quad(), 3, Number.POSITIVE_INFINITY).drawRange).toEqual({ start: 3, count: 3 });
    expect(geometry.setDrawRange(quad(), 4, 100).drawRange).toEqual({ start: 4, count: 2 });
    expect(() => geometry.setDrawRange(quad(), -1, 3)).toThrow(/start/);
    const built = createProductionPrimitiveGeometry(geometry.custom(geometry.setDrawRange(quad(), 0, 3)).toJSON());
    try { expect(built.drawRange).toEqual({ start: 0, count: 3 }); } finally { built.dispose(); }
  });
});
