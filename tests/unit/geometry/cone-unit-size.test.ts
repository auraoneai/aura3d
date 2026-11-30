/**
 * The cone primitive is unit-sized like the cylinder and the sphere: base radius 0.5, height 1. It was radius 1
 * (twice as wide as its `size`). These tests pin the size on every path that builds a cone (the rendering factory,
 * the engine's plain and instanced primitive meshes, batched and `instances.mesh` geometry) and check that the code
 * which already assumed a unit cone (framing bounds, derived colliders) now agrees with the mesh. `params.radius: 1`
 * is the documented way to get the former size.
 */
import { describe, expect, it } from "vitest";

import { createPrimitiveGeometry } from "../../../packages/rendering/src/geometry/Primitives";
import { batched, instances, primitives, resolveNodePhysicsShape } from "../../../packages/engine/src/agent-api/index";
import { BatchedMeshState } from "../../../packages/engine/src/agent-api/nodes/batchedState";
import { createProductionPrimitiveGeometry, primitiveGeometryBounds, qrPrimitiveMeshFor } from "../../../packages/engine/src/agent-api/compiler/primitives";
import { worldBoundsOfNodes } from "../../../packages/engine/src/agent-api/camera/frameNodes";
import { raycastSceneTargets, sceneQueryTargets } from "../../../packages/engine/src/agent-api/SceneQueries";
import { objectiveMarker } from "../../../packages/engine/src/agent-api/nodes/prefabs/objectiveMarker";
import type { AuraPrimitiveNode } from "../../../packages/engine/src/agent-api/nodes/types";

const full = { primitiveSegments: "full" } as const;
const qr = { core: true, primitiveSegments: "full" } as never;

function expectBounds(bounds: { readonly min: readonly number[]; readonly max: readonly number[] }, min: readonly number[], max: readonly number[]): void {
  for (let axis = 0; axis < 3; axis += 1) {
    expect(bounds.min[axis]).toBeCloseTo(min[axis]!, 5);
    expect(bounds.max[axis]).toBeCloseTo(max[axis]!, 5);
  }
}

/** Extent of a mesh's positions on each axis. */
function span(positions: ArrayLike<number>): [number, number, number] {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      lo[axis] = Math.min(lo[axis]!, positions[i + axis]!);
      hi[axis] = Math.max(hi[axis]!, positions[i + axis]!);
    }
  }
  return [hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!];
}

describe("unit cone size", () => {
  it("the rendering factory builds a cone that fills the unit box, like the cylinder", () => {
    const cone = createPrimitiveGeometry("cone", undefined, full);
    const cylinder = createPrimitiveGeometry("cylinder", undefined, full);
    try {
      expectBounds(cone.bounds, [-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]);
      expectBounds(cone.bounds, cylinder.bounds.min, cylinder.bounds.max);
    } finally {
      cone.dispose();
      cylinder.dispose();
    }
  });

  it("params.radius 1 gives the former double-width cone; an explicit radius is used as written", () => {
    const former = createPrimitiveGeometry("cone", { radius: 1 }, full);
    const explicit = createPrimitiveGeometry("cone", { radius: 2.15, height: 6 }, full);
    const viaBottom = createPrimitiveGeometry("cone", { radiusBottom: 0.75 }, full);
    try {
      expectBounds(former.bounds, [-1, -0.5, -1], [1, 0.5, 1]);
      expectBounds(explicit.bounds, [-2.15, -3, -2.15], [2.15, 3, 2.15]);
      expectBounds(viaBottom.bounds, [-0.75, -0.5, -0.75], [0.75, 0.5, 0.75]);
    } finally {
      former.dispose();
      explicit.dispose();
      viaBottom.dispose();
    }
  });

  it("the side normal follows the new slope (rise 0.5 over height 1)", () => {
    const cone = createPrimitiveGeometry("cone", { radialSegments: 8 }, full);
    try {
      const normal = cone.vertexBuffer.getAttribute(0, "normal");
      expect(normal[1]).toBeCloseTo(0.5 / Math.hypot(1, 0.5), 5);
      expect(Math.hypot(normal[0]!, normal[1]!, normal[2]!)).toBeCloseTo(1, 5);
    } finally {
      cone.dispose();
    }
  });

  it("primitives.cone: the engine mesh and its bounds span the node size", () => {
    const node = primitives.cone({ name: "roof", size: [2, 3, 2] }).toJSON() as AuraPrimitiveNode;
    expectBounds(primitiveGeometryBounds(node), [-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]);
    expectBounds(primitiveGeometryBounds("cone"), [-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]);
    const mesh = qrPrimitiveMeshFor(node, qr)!;
    const [x, y, z] = span(mesh.positions);
    expect([x * 2, y * 3, z * 2].map((v) => Math.round(v * 1e5) / 1e5)).toEqual([2, 3, 2]);
    const legacy = createProductionPrimitiveGeometry(node);
    try {
      expectBounds(legacy.bounds, [-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]);
    } finally {
      legacy.dispose();
    }
  });

  it("primitives.cone with params.radius 1 keeps the former size", () => {
    const node = primitives.cone({ name: "wide roof", size: [2, 3, 2], params: { radius: 1 } }).toJSON() as AuraPrimitiveNode;
    expectBounds(primitiveGeometryBounds(node), [-1, -0.5, -1], [1, 0.5, 1]);
    const [x] = span(qrPrimitiveMeshFor(node, qr)!.positions);
    expect(x * 2).toBeCloseTo(4, 5);
  });

  it("instances.cone: the instanced mesh spans the node size, and params.radius 1 doubles it", () => {
    const transforms = new Array(100).fill({ position: [0, 0, 0] });
    const node = instances.cone({ name: "canopies", size: [1.8, 2.2, 1.8], transforms }).toJSON() as AuraPrimitiveNode;
    const former = instances.cone({ name: "wide canopies", size: [1.8, 2.2, 1.8], params: { radius: 1 }, transforms }).toJSON() as AuraPrimitiveNode;
    const [x, y, z] = span(qrPrimitiveMeshFor(node, qr)!.positions);
    expect(x * 1.8).toBeCloseTo(1.8, 5);
    expect(y * 2.2).toBeCloseTo(2.2, 5);
    expect(z * 1.8).toBeCloseTo(1.8, 5);
    expect(span(qrPrimitiveMeshFor(former, qr)!.positions)[0] * 1.8).toBeCloseTo(3.6, 5);
  });

  it("batched.mesh and instances.mesh: the builtin cone is unit-sized, and a primitive with params reaches the former size", () => {
    const mesh = batched.mesh({ maxInstances: 4 });
    const cone = mesh.addGeometry("cone");
    mesh.addInstance(cone);
    expectBounds(mesh.state.boundingBox(), [-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]);

    const wide = batched.mesh({ maxInstances: 4 });
    wide.addInstance(wide.addGeometry({ primitive: "cone", params: { radius: 1 } }));
    expectBounds(wide.state.boundingBox(), [-1, -0.5, -1], [1, 0.5, 1]);

    const instanced = instances.mesh("cone", undefined, 1);
    expectBounds(instanced.state.boundingBox(), [-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]);
    const wideInstanced = instances.mesh({ primitive: "cone", params: { radius: 1 } }, undefined, 1);
    expectBounds(wideInstanced.state.boundingBox(), [-1, -0.5, -1], [1, 0.5, 1]);
  });

  it("a batched primitive-with-params geometry survives the worker snapshot round trip", () => {
    const mesh = batched.mesh({ maxInstances: 2 });
    // Eight sides put a vertex on each of the X and Z axes, so the bounds equal the radius on both.
    mesh.addInstance(mesh.addGeometry({ primitive: "cone", params: { radius: 1, radialSegments: 8 } }));
    const snapshot = mesh.state.toWorkerSnapshot()!;
    expect(snapshot.geometries).toEqual([{ primitive: "cone", params: { radius: 1, radialSegments: 8 } }]);
    const rebuilt = BatchedMeshState.fromWorkerSnapshot({ ...snapshot, id: `${snapshot.id}-copy` });
    try {
      expectBounds(rebuilt.boundingBox(), [-1, -0.5, -1], [1, 0.5, 1]);
    } finally {
      rebuilt.dispose();
    }
  });

  it("framing bounds and the derived collider match what the cone mesh draws", () => {
    const builder = primitives.cone({ name: "roof", size: [2, 3, 2] }).position(4, 1.5, -2);
    const node = builder.toJSON() as AuraPrimitiveNode;
    const [x, y, z] = span(qrPrimitiveMeshFor(node, qr)!.positions);
    const drawn = [x * 2, y * 3, z * 2];

    const framed = worldBoundsOfNodes(builder)!;
    expect(framed.max[0] - framed.min[0]).toBeCloseTo(drawn[0]!, 5);
    expect(framed.max[1] - framed.min[1]).toBeCloseTo(drawn[1]!, 5);
    expect(framed.max[2] - framed.min[2]).toBeCloseTo(drawn[2]!, 5);

    const physicsNode = builder.physics({ type: "static" }).toJSON() as Parameters<typeof resolveNodePhysicsShape>[0];
    const shape = resolveNodePhysicsShape(physicsNode, physicsNode.physics!) as { kind: string; halfExtents: readonly number[] };
    expect(shape.kind).toBe("box");
    expect(shape.halfExtents.map((half) => half * 2)).toEqual(drawn.map((v) => Math.round(v * 1e5) / 1e5));
  });

  it("the ray query bounds of a cone end where the drawn cone ends", () => {
    const node = primitives.cone({ name: "roof", size: [2, 3, 2] }).toJSON() as AuraPrimitiveNode;
    const halfWidth = span(qrPrimitiveMeshFor(node, qr)!.positions)[0] * 2 / 2;
    const targets = sceneQueryTargets([node]);
    const down = (x: number) => raycastSceneTargets(targets, { origin: [x, 10, 0], direction: [0, -1, 0] });
    expect(down(halfWidth * 0.95)?.nodeName).toBe("roof");
    expect(down(halfWidth * 1.05)).toBeUndefined();
  });

  it("the objective marker arrow keeps its width (it pins the former radius)", () => {
    const d = 4;
    const arrow = objectiveMarker({ diameter: d, arrow: true }).find((node) => (node as { name?: string }).name === "objective-arrow") as AuraPrimitiveNode;
    expect(arrow.params).toEqual({ radius: 1 });
    const [x, y] = span(qrPrimitiveMeshFor(arrow, qr)!.positions);
    expect(x * d * 0.18).toBeCloseTo(d * 0.36, 5);
    expect(y * d * 0.3).toBeCloseTo(d * 0.3, 5);
  });
});
