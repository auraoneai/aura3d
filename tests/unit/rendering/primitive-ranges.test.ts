import { describe, expect, it } from "vitest";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { createPrimitiveGeometry, type AuraParityPrimitiveParams, type AuraPrimitiveKind } from "../../../packages/rendering/src/geometry/Primitives";
import { polyhedronParityMeshFromBase } from "../../../packages/rendering/src/geometry/Polyhedron";
import { parityMeshToGeometry } from "../../../packages/rendering/src/geometry/Support";

const build = (kind: AuraPrimitiveKind, params: AuraParityPrimitiveParams) =>
  createPrimitiveGeometry(kind, params, { primitiveSegments: "full" });
function check(g: Geometry, index: number, values: number[], attr: "position" | "normal" | "uv" | "tangent" = "position") {
  const actual = g.vertexBuffer.getAttribute(index, attr);
  values.forEach((value, i) => expect(actual[i]).toBeCloseTo(value, 5));
}

describe("primitive angular ranges, dimensions and material slots", () => {
  it("preserves box face directions and leaves a single range by default", () => {
    const params = { widthSegments: 2, heightSegments: 3, depthSegments: 4 };
    expect(build("box", params).groups).toBeUndefined();
    const box = build("box", { ...params, materialGroups: true });
    expect(box.groups).toHaveLength(6);
    const normals = [[1,0,0], [-1,0,0], [0,1,0], [0,-1,0], [0,0,1], [0,0,-1]];
    let offset = 0;
    for (const { start, count, materialIndex } of box.groups!) {
      expect(start).toBe(offset);
      expect(count).toBe([72,72,48,48,36,36][materialIndex!]);
      check(box, box.indexBuffer!.data[start]!, normals[materialIndex!]!, "normal");
      offset += count;
    }
    expect(offset).toBe(box.indexBuffer!.count);
  });

  it("interpolates four body spans with matching equator normals", () => {
    const params = { radius: 0.5, bodyHeight: 2, radialSegments: 8, capSegments: 2 };
    const capsule = build("capsule", { ...params, heightSegments: 4 });
    expect(capsule.bounds.max[1] - capsule.bounds.min[1]).toBe(3);
    expect(capsule.vertexBuffer.vertexCount - build("capsule", params).vertexBuffer.vertexCount).toBe(3 * 9);
    for (let i = 0; i <= 4; i++) {
      check(capsule, (i + 2) * 9, [0.5, 1 - i / 2, 0]);
      check(capsule, (i + 2) * 9, [1, 0, 0], "normal");
      check(capsule, (i + 2) * 9 + 8, [1, 0, 0], "normal");
    }
    expect(() => Geometry.capsule({ heightSegments: Infinity })).toThrow(/heightSegments/);
    expect(() => Geometry.capsule({ height: 2, bodyHeight: 2 })).toThrow(/bodyHeight/);
  });

  it("preserves the old cylinder seam and separates swept caps, arc endpoints and open sides", () => {
    check(build("cylinder", {}), 0, [0.5, -0.5, 0]);
    const params = { radialSegments: 8, thetaStart: Math.PI / 2, thetaLength: Math.PI };
    const cylinder = build("cylinder", params);
    check(cylinder, 0, [0.5, 0.5, 0]);
    check(cylinder, 8, [-0.5, 0.5, 0]);
    expect(cylinder.groups?.map(g => g.materialIndex)).toEqual([0, 1, 2]);
    check(build("cylinder", { ...params, thetaLength: Math.PI / 2 }), 8, [0, 0.5, -0.5]);
    const open = build("cylinder", { ...params, openEnded: true });
    expect(open.groups).toEqual([{ start: 0, count: 48, materialIndex: 0 }]);
    expect(open.indexBuffer!.count).toBe(48);
    expect(() => build("cylinder", { thetaLength: 0 })).toThrow(/thetaLength/);
  });

  it("revolves pairs and legacy triples about Y and diagnoses a discarded Z", () => {
    const params = { points: [[1,-1], [2,0,0], [1,1]], segments: 12 };
    const lathe = build("lathe", params);
    expect(lathe.vertexBuffer.vertexCount).toBe(39);
    check(lathe, 0, [0,-1,1]);
    check(lathe, 36, [0,-1,1]);
    check(build("lathe", { ...params, phiLength: Math.PI }), 36, [0,-1,-1]);
    expect(() => build("lathe", { points: [[1,0], [1,1,1]] })).toThrow(/Z = 0/);
  });

  it("keeps U to the right and tangent handedness consistent with V on both planes", () => {
    const wall = build("plane", { orientation: "xy" });
    const floor = build("plane", {});
    check(wall, 3, [0.5,0.5,0]);
    check(floor, 3, [0.5,0,0.5]);
    check(wall, 0, [0,0,1], "normal");
    check(floor, 0, [0,1,0], "normal");
    check(wall, 0, [1,0,0,1], "tangent");
    check(floor, 0, [1,0,0,-1], "tangent");
    expect([...wall.indexBuffer!.data]).toEqual([0,1,3,0,3,2]);
    expect([...floor.indexBuffer!.data]).toEqual([0,3,1,0,2,3]);
    for (const plane of [wall, floor]) for (let i = 0; i < 4; i++) check(plane, i, [i % 2, i >> 1], "uv");
  });

  it("bounds output vertex growth before subdividing a custom polyhedron", () => {
    const xyz = [1,1,1, -1,-1,1, -1,1,-1, 1,-1,-1];
    const indices = [0,2,1, 0,1,3, 0,3,2, 1,2,3];
    const mesh = polyhedronParityMeshFromBase(xyz, indices, 2, 2);
    expect(mesh.uvs!.every(Number.isFinite)).toBe(true);
    const geometry = parityMeshToGeometry(mesh);
    expect(geometry.vertexBuffer.vertexCount).toBe(36 * 3);
    for (let i = 0; i < 108; i++) expect(Math.hypot(...geometry.vertexBuffer.getAttribute(i, "position"))).toBeCloseTo(2);
    expect(() => polyhedronParityMeshFromBase(xyz, indices, 2, 1e9)).toThrow(/vertex limit/);
    expect(() => polyhedronParityMeshFromBase(xyz, [0,1,4])).toThrow(/index/);
  });

  it("centers pole UVs over noncollapsed triangles and joins independent adjacent sphere wedges", () => {
    const params = { widthSegments: 8, heightSegments: 4, phiLength: Math.PI, thetaLength: Math.PI / 2 };
    const north = build("sphere", params);
    const south = build("sphere", { ...params, thetaStart: Math.PI / 2 });
    const next = build("sphere", { ...params, phiStart: Math.PI });
    expect(north.bounds.min[1]).toBeGreaterThanOrEqual(0);
    expect(south.bounds.max[1]).toBeCloseTo(0);
    for (const g of [north, south]) {
      const data = g.indexBuffer!.data;
      expect(data.length).toBe(8 * 7 * 3);
      for (let i = 0; i < data.length; i += 3) {
        const poles = [...data.slice(i, i + 3)].filter(v => Math.abs(g.vertexBuffer.getAttribute(v, "position")[1]!) === 0.5);
        expect(poles.length).toBeLessThanOrEqual(1);
      }
    }
    for (let row = 0; row <= 4; row++) check(next, row * 9, [...north.vertexBuffer.getAttribute(row * 9 + 8, "position")]);
    check(north, 1, [1 / 16, 0], "uv");
    expect(() => build("sphere", { thetaLength: 4 })).toThrow(/polar range/);
  });

  it("keeps both torus boundaries open with independent major and tube angles", () => {
    const params = { radius: 2, tube: 0.25, arc: Math.PI, thetaStart: Math.PI / 2, thetaLength: Math.PI / 2,
      radialSegments: 8, tubularSegments: 4 };
    const ring = build("torus", params);
    expect(ring.indexBuffer!.count).toBe(8 * 4 * 6);
    check(ring, 0, [2,0,0.25]);
    check(ring, 4, [1.75,0,0]);
    check(ring, 40, [-2,0,0.25]);
    check(ring, 44, [-1.75,0,0]);
    check(ring, 0, [0,0], "uv");
    check(ring, 44, [1,1], "uv");
    check(build("torus", { ...params, arc: Math.PI / 2 }), 40, [0,2,0.25]);
    check(build("torus", { ...params, thetaLength: Math.PI }), 4, [2,0,-0.25]);
  });
});
