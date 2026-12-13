/**
 * R187-353/354/357/365/370/372 acceptance: box face slots, capsule body spans,
 * cylinder arcs and cap slots, XY plane layout, partial spheres and torus arcs
 * through the scene primitive factory and the public parameter guard.
 */
import { describe, expect, it } from "vitest";

import { createPrimitiveGeometry, type AuraParityPrimitiveParams } from "../../../packages/rendering/src/geometry/Primitives";
import type { Geometry } from "../../../packages/rendering/src/Geometry";
import { primitives } from "../../../packages/engine/src/agent-api/nodes/primitives";
import { createQrPrimitiveMesh } from "../../../packages/engine/src/agent-api/compiler/geometry";
import type { AuraPrimitiveParams } from "../../../packages/engine/src/agent-api/nodes/types";

const full = { primitiveSegments: "full" } as const;
type Vec3 = [number, number, number];

function build(kind: Parameters<typeof createPrimitiveGeometry>[0], params?: AuraParityPrimitiveParams, dims?: Vec3): Geometry {
  return createPrimitiveGeometry(kind, params, full, dims);
}
function attr(geometry: Geometry, index: number, semantic: "position" | "normal" | "uv" | "tangent"): number[] {
  return [...geometry.vertexBuffer.getAttribute(index, semantic)];
}
function triangles(geometry: Geometry): number[][] {
  const data = geometry.indexBuffer!.data;
  const out: number[][] = [];
  for (let i = 0; i < data.length; i += 3) out.push([data[i]!, data[i + 1]!, data[i + 2]!]);
  return out;
}
function faceNormal(geometry: Geometry, tri: readonly number[]): { normal: Vec3; area: number; centroid: Vec3 } {
  const [a, b, c] = tri.map((index) => attr(geometry, index, "position")) as [number[], number[], number[]];
  const ab = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!];
  const ac = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!];
  const n: Vec3 = [ab[1]! * ac[2]! - ab[2]! * ac[1]!, ab[2]! * ac[0]! - ab[0]! * ac[2]!, ab[0]! * ac[1]! - ab[1]! * ac[0]!];
  const centroid: Vec3 = [(a[0]! + b[0]! + c[0]!) / 3, (a[1]! + b[1]! + c[1]!) / 3, (a[2]! + b[2]! + c[2]!) / 3];
  return { normal: n, area: Math.hypot(...n) / 2, centroid };
}
function vertexCount(geometry: Geometry): number {
  return geometry.vertexBuffer.vertexCount;
}
function using<T>(geometries: Geometry[], body: () => T): T {
  try { return body(); } finally { for (const geometry of geometries) geometry.dispose(); }
}

describe("R187-370 SphereGeometry angular ranges", () => {
  it("a hemisphere leaves the lower half empty and emits no collapsed pole faces", () => {
    const hemi = build("sphere", { widthSegments: 16, heightSegments: 8, thetaLength: Math.PI / 2 });
    using([hemi], () => {
      expect(hemi.bounds.min[1]).toBeGreaterThan(-1e-6);
      expect(hemi.bounds.max[1]).toBeCloseTo(0.5, 6);
      const tris = triangles(hemi);
      // 16 pole fans + 7 full rows of 16 quads (the open equator row has both triangles).
      expect(tris.length).toBe(16 + 7 * 16 * 2);
      for (const tri of tris) {
        const { normal, area, centroid } = faceNormal(hemi, tri);
        expect(area).toBeGreaterThan(1e-9);
        expect(normal[0] * centroid[0] + normal[1] * centroid[1] + normal[2] * centroid[2]).toBeGreaterThan(0);
      }
      for (let i = 0; i < vertexCount(hemi); i += 1) {
        expect(attr(hemi, i, "tangent").every(Number.isFinite)).toBe(true);
      }
    });
  });

  it("adjacent phi wedges share endpoint positions within 1e-5 and key separately", () => {
    const first = build("sphere", { widthSegments: 8, heightSegments: 6, phiStart: 0, phiLength: Math.PI / 2 });
    const second = build("sphere", { widthSegments: 8, heightSegments: 6, phiStart: Math.PI / 2, phiLength: Math.PI / 2 });
    using([first, second], () => {
      const stride = 9;
      for (let row = 0; row <= 6; row += 1) {
        const end = attr(first, row * stride + 8, "position");
        const start = attr(second, row * stride, "position");
        end.forEach((value, axis) => expect(Math.abs(value - start[axis]!)).toBeLessThan(1e-5));
      }
      expect(first.bounds.max[0]).toBeLessThan(1e-6);
      expect(second.bounds.min[0]).toBeGreaterThan(-1e-6);
    });
  });

  it("unchanged nodes keep the legacy full sphere and the guard accepts the range keys", () => {
    const legacy = build("sphere", { widthSegments: 16, heightSegments: 8 });
    using([legacy], () => expect(triangles(legacy).length).toBe(16 * 8 * 2));
    expect(() => primitives.sphere({ params: { phiStart: 0, phiLength: 1, thetaStart: 0.2, thetaLength: 1 } })).not.toThrow();
  });
});

describe("R187-372 TorusGeometry arcs and radius", () => {
  it("half a ring with a quarter tube has independent boundary angles, UV endpoints and no closing faces", () => {
    const radial = 12;
    const tubular = 6;
    const torus = build("torus", { radius: 0.4, tube: 0.1, radialSegments: radial, tubularSegments: tubular, phiLength: Math.PI, thetaLength: Math.PI / 2 });
    using([torus], () => {
      const stride = tubular + 1;
      const startRing = attr(torus, 0, "position");
      const endRing = attr(torus, radial * stride, "position");
      expect(Math.atan2(startRing[1]!, startRing[0]!)).toBeCloseTo(0, 6);
      expect(Math.abs(Math.atan2(endRing[1]!, endRing[0]!))).toBeCloseTo(Math.PI, 6);
      const tubeEnd = attr(torus, tubular, "position");
      expect(Math.hypot(tubeEnd[0]!, tubeEnd[1]!)).toBeCloseTo(0.4, 6);
      expect(tubeEnd[2]).toBeCloseTo(0.1, 6);
      expect(startRing[0]).toBeCloseTo(0.5, 6);
      expect(attr(torus, 0, "uv")).toEqual([0, 0]);
      expect(attr(torus, radial * stride + tubular, "uv")).toEqual([1, 1]);
      expect(triangles(torus).length).toBe(radial * tubular * 2);
      for (const tri of triangles(torus)) {
        const rings = tri.map((index) => Math.floor(index / stride));
        const steps = tri.map((index) => index % stride);
        expect(Math.max(...rings) - Math.min(...rings)).toBeLessThanOrEqual(1);
        expect(Math.max(...steps) - Math.min(...steps)).toBeLessThanOrEqual(1);
      }
    });
  });

  it("keeps old defaults and keys, and the guard accepts radius and arcs", () => {
    const legacy = build("torus");
    const explicitDefault = build("torus", { radius: 0.43 });
    using([legacy, explicitDefault], () => {
      expect(legacy.bounds.max[0]).toBeCloseTo(0.475, 5);
      expect(explicitDefault.bounds.max[0]).toBeCloseTo(0.475, 5);
      expect(vertexCount(explicitDefault)).toBe(vertexCount(legacy));
    });
    expect(() => primitives.torus({ params: { radius: 0.3, phiLength: Math.PI, thetaStart: 0, thetaLength: 1 } })).not.toThrow();
  });
});

describe("R187-357 CylinderGeometry arcs and cap slots", () => {
  it("two unequal sweeps hit their theta endpoints with side/top/bottom slots 0/1/2", () => {
    const quarter = build("cylinder", { radialSegments: 8, thetaStart: 0, thetaLength: Math.PI / 2 });
    const wide = build("cylinder", { radialSegments: 8, thetaStart: Math.PI / 2, thetaLength: Math.PI });
    using([quarter, wide], () => {
      for (const [geometry, start, sweep] of [[quarter, 0, Math.PI / 2], [wide, Math.PI / 2, Math.PI]] as const) {
        const first = attr(geometry, 0, "position");
        const last = attr(geometry, 8, "position");
        expect(Math.atan2(first[0]!, first[2]!)).toBeCloseTo(Math.atan2(Math.sin(start), Math.cos(start)), 6);
        const end = start + sweep;
        expect(Math.atan2(last[0]!, last[2]!)).toBeCloseTo(Math.atan2(Math.sin(end), Math.cos(end)), 6);
        expect(Math.hypot(first[0]!, first[2]!)).toBeCloseTo(0.5, 6);
        expect(geometry.groups?.map((group) => group.materialIndex)).toEqual([0, 1, 2]);
      }
    });
  });

  it("openEnded removes both caps and keeps the side slot", () => {
    const open = build("cylinder", { radialSegments: 8, thetaLength: Math.PI, openEnded: true });
    using([open], () => {
      expect(open.groups?.map((group) => group.materialIndex)).toEqual([0]);
      expect(triangles(open).length).toBe(16);
    });
  });

  it("unchanged nodes keep the legacy seam without groups; the guard accepts arcs", () => {
    const legacy = build("cylinder", { radialSegments: 8 });
    using([legacy], () => {
      expect(legacy.groups).toBeUndefined();
      expect(attr(legacy, 0, "position")[0]).toBeCloseTo(0.5, 6);
    });
    expect(() => primitives.cylinder({ params: { thetaStart: 0, thetaLength: Math.PI } })).not.toThrow();
  });
});

describe("R187-354 CapsuleGeometry body spans", () => {
  it("radius .5, body height 2 and four spans give total height 3 and three interior body rings", () => {
    const radial = 12;
    const cap = 4;
    const capsule = build("capsule", { radialSegments: radial, capSegments: cap, heightSegments: 4 }, [1, 3, 1]);
    using([capsule], () => {
      expect(capsule.bounds.max[1] - capsule.bounds.min[1]).toBeCloseTo(3, 6);
      const stride = radial + 1;
      const ringYs: number[] = [];
      for (let ring = 0; ring < vertexCount(capsule) / stride; ring += 1) ringYs.push(attr(capsule, ring * stride, "position")[1]!);
      expect(ringYs.length).toBe(2 * (cap + 1) + 3);
      expect(ringYs[cap]).toBeCloseTo(1, 6);
      expect(ringYs[cap + 4]).toBeCloseTo(-1, 6);
      const bodyRings = ringYs.slice(cap + 1, cap + 4);
      expect(bodyRings.map((y) => Math.round(y * 1e6) / 1e6)).toEqual([0.5, 0, -0.5]);
      // Seam normals: body rings and both equators share horizontal unit normals.
      for (let ring = cap; ring <= cap + 4; ring += 1) {
        for (let segment = 0; segment <= radial; segment += 1) {
          const normal = attr(capsule, ring * stride + segment, "normal");
          expect(normal[1]).toBeCloseTo(0, 6);
          expect(Math.hypot(normal[0]!, normal[2]!)).toBeCloseTo(1, 6);
        }
        const first = attr(capsule, ring * stride, "normal");
        const last = attr(capsule, ring * stride + radial, "normal");
        first.forEach((value, axis) => expect(value).toBeCloseTo(last[axis]!, 6));
      }
    });
  });

  it("heightSegments 1 keeps the legacy capsule bytes and the engine fold keeps the size", () => {
    const legacy = build("capsule", { radialSegments: 12, capSegments: 4 }, [1, 3, 1]);
    const explicitOne = build("capsule", { radialSegments: 12, capSegments: 4, heightSegments: 1 }, [1, 3, 1]);
    using([legacy, explicitOne], () => {
      expect(Array.from(explicitOne.vertexBuffer.floats)).toEqual(Array.from(legacy.vertexBuffer.floats));
    });
    const mesh = createQrPrimitiveMesh("capsule", [1, 3, 1], { primitiveSegments: "full" } as never, { heightSegments: 4 } as AuraPrimitiveParams);
    expect(mesh.bounds.max[1] - mesh.bounds.min[1]).toBeCloseTo(1, 6);
    expect(() => primitives.capsule({ params: { heightSegments: 4 } })).not.toThrow();
  });
});

describe("R187-365 PlaneGeometry XY layout", () => {
  it("the XY layout faces +Z with upright V, +X tangents and positive front winding", () => {
    const wall = build("plane", { layout: "xy", widthSegments: 2, heightSegments: 2 });
    using([wall], () => {
      expect(wall.bounds.min).toEqual([-0.5, -0.5, 0]);
      expect(wall.bounds.max).toEqual([0.5, 0.5, 0]);
      for (let i = 0; i < vertexCount(wall); i += 1) {
        const [x, y] = attr(wall, i, "position");
        const [u, v] = attr(wall, i, "uv");
        expect(u).toBeCloseTo(x! + 0.5, 6);
        expect(v).toBeCloseTo(y! + 0.5, 6);
        expect(attr(wall, i, "normal")).toEqual([0, 0, 1]);
        const tangent = attr(wall, i, "tangent");
        expect(tangent[0]).toBeCloseTo(1, 6);
        expect(tangent[3]).toBe(1);
      }
      for (const tri of triangles(wall)) expect(faceNormal(wall, tri).normal[2]).toBeGreaterThan(0);
    });
  });

  it("the default XZ ground plane is unchanged and invalid layouts are rejected", () => {
    const ground = build("plane");
    const explicit = build("plane", { layout: "xz" });
    using([ground, explicit], () => {
      expect(Array.from(explicit.vertexBuffer.floats)).toEqual(Array.from(ground.vertexBuffer.floats));
      expect(attr(ground, 0, "normal")).toEqual([0, 1, 0]);
    });
    expect(() => build("plane", { layout: "yz" as never })).toThrowError(RangeError);
    expect(() => primitives.plane({ params: { layout: "xy" } })).not.toThrow();
  });
});

describe("R187-353 BoxGeometry face slots", () => {
  it("a 2x3x4 segmented box exposes six slots in three's face order on demand", () => {
    const box = build("box", { widthSegments: 2, heightSegments: 3, depthSegments: 4, materialGroups: true });
    using([box], () => {
      const groups = box.groups!;
      expect(groups).toHaveLength(6);
      expect([...groups].map((group) => group.materialIndex).sort()).toEqual([0, 1, 2, 3, 4, 5]);
      expect(groups.reduce((sum, group) => sum + group.count, 0)).toBe(box.indexBuffer!.count);
      const expectedNormal: Record<number, Vec3> = { 0: [1, 0, 0], 1: [-1, 0, 0], 2: [0, 1, 0], 3: [0, -1, 0], 4: [0, 0, 1], 5: [0, 0, -1] };
      const data = box.indexBuffer!.data;
      for (const group of groups) {
        for (let i = group.start; i < group.start + group.count; i += 3) {
          const normal = faceNormal(box, [data[i]!, data[i + 1]!, data[i + 2]!]).normal;
          const length = Math.hypot(...normal);
          expectedNormal[group.materialIndex!]!.forEach((value, axis) => expect(normal[axis]! / length).toBeCloseTo(value, 6));
        }
      }
    });
  });

  it("the default box stays ungrouped (single-material path) with identical vertex data", () => {
    const plain = build("box", { widthSegments: 2, heightSegments: 3, depthSegments: 4 });
    const grouped = build("box", { widthSegments: 2, heightSegments: 3, depthSegments: 4, materialGroups: true });
    using([plain, grouped], () => {
      expect(plain.groups).toBeUndefined();
      expect(Array.from(grouped.vertexBuffer.floats)).toEqual(Array.from(plain.vertexBuffer.floats));
    });
    expect(() => primitives.box({ params: { materialGroups: true } })).not.toThrow();
  });
});

describe("R187-365 default ground plane matches three's PlaneGeometry.rotateX(-PI/2)", () => {
  it("runs U toward +X and V toward -Z, so the UV frame is unmirrored seen from above", () => {
    const vertices = createPrimitiveGeometry("plane", undefined, { primitiveSegments: "full" }).vertexBuffer;
    for (let index = 0; index < vertices.vertexCount; index += 1) {
      const [x, , z] = vertices.getAttribute(index, "position");
      const [u, v] = vertices.getAttribute(index, "uv");
      expect(u).toBeCloseTo(x! + 0.5, 6);
      expect(v).toBeCloseTo(0.5 - z!, 6);
      // Bitangent = normal x tangent * w = (0,1,0) x (1,0,0) = (0,0,-1): V must increase toward -Z.
      expect(vertices.getAttribute(index, "tangent")).toEqual([1, 0, 0, 1]);
    }
  });
});
