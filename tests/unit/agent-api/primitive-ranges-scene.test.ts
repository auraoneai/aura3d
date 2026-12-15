import { describe, expect, it } from "vitest";
import { primitives } from "../../../packages/engine/src/agent-api/nodes/primitives";
import { QrPrimitiveGeometryPool } from "../../../packages/engine/src/agent-api/compiler/geometry";
import {
  createProductionPrimitiveGeometry, primitiveGeometryBounds, qrPrimitiveGeometryFor
} from "../../../packages/engine/src/agent-api/compiler/primitives";

describe("authored primitive geometry in the scene compiler", () => {
  it("distinguishes every sphere angle in the mount pool and releases repeated leases", () => {
    const options = { core: true, pool: new QrPrimitiveGeometryPool() };
    const params = { widthSegments: 8, heightSegments: 4, phiStart: 0, phiLength: Math.PI, thetaStart: 0, thetaLength: Math.PI / 2 };
    const leases = [{}, { phiStart: 1 }, { phiLength: 1 }, { thetaStart: 1 }, { thetaLength: 1 }, {}].map(range =>
      qrPrimitiveGeometryFor(primitives.sphere({ params: { ...params, ...range } }).toJSON(), options)!.geometry);
    try {
      expect(options.pool.size).toBe(5);
      expect(leases[0]!.vertexBuffer).toBe(leases[5]!.vertexBuffer);
      expect(leases[0]!.bounds.min[1]).toBeGreaterThanOrEqual(0);
      expect(leases[3]!.bounds.min[1]).toBeLessThan(0);
    } finally {
      leases.forEach(geometry => geometry.dispose());
    }
    expect(options.pool.size).toBe(0);
  });

  it("preserves slots and bounds across fallback and pooled geometry", () => {
    const options = { core: true, pool: new QrPrimitiveGeometryPool() };
    for (const builder of [
      primitives.box({ size: [2,3,4], params: { materialGroups: true } }),
      primitives.cylinder({ params: { thetaLength: Math.PI / 2 } }),
      primitives.capsule({ params: { radius: 0.5, bodyHeight: 2, heightSegments: 4 } }),
      primitives.plane({ size: [2,3], params: { orientation: "xy" } }),
      primitives.torus({ params: { radius: 2, arc: Math.PI, thetaLength: Math.PI / 2 } }),
      primitives.lathe({ params: { points: [[1,-1],[2,0],[1,1]], segments: 12 } })
    ]) {
      const node = builder.toJSON();
      const pooled = qrPrimitiveGeometryFor(node, options)!.geometry;
      const fallback = createProductionPrimitiveGeometry(node);
      try {
        expect(fallback.bounds).toEqual(pooled.bounds);
        expect(primitiveGeometryBounds(node)).toEqual(pooled.bounds);
        expect(fallback.groups).toEqual(pooled.groups);
        expect(fallback.indexBuffer?.count).toBe(pooled.indexBuffer?.count);
        if (node.primitive === "box") expect(pooled.groups).toHaveLength(6);
        if (node.primitive === "cylinder") expect(pooled.groups).toHaveLength(3);
        if (node.primitive === "capsule") expect(pooled.bounds.max[1]).toBe(1.5);
        if (node.primitive === "lathe") expect(pooled.vertexBuffer.vertexCount).toBe(39);
      } finally {
        pooled.dispose();
        fallback.dispose();
      }
    }
    expect(options.pool.size).toBe(0);
  });
});
