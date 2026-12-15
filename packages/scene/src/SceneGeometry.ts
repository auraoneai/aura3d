import { ConvexHull, Matrix4, Octree, Triangle, Vector3 } from "@aura3d/math";
import { toMathMat4, type Mat4 } from "./MathTypes.js";
import type { SceneNode } from "./SceneNode.js";

/** Packed local xyz positions and optional triangle indices from a render library. */
export interface SceneGeometrySource {
  readonly positions: ArrayLike<number>;
  readonly indices?: ArrayLike<number>;
}

export type SceneGeometryResolver = (geometry: string, node: SceneNode) => SceneGeometrySource;

function visitGeometry(
  root: SceneNode, resolve: SceneGeometryResolver, layerMask: number,
  visit: (vertices: Vector3[], indices: ArrayLike<number> | undefined, node: SceneNode, instance: number) => void,
  visibleOnly = false
): void {
  let ancestor = root;
  while (ancestor.parent) ancestor = ancestor.parent;
  ancestor.updateWorldTransform(true);
  const collect = (node: SceneNode) => {
    const draw = node.renderable;
    if (!draw || !(node.layerMask & layerMask)) return;
    const { positions, indices } = resolve(draw.geometry, node);
    if (positions.length % 3) throw new RangeError("Expected packed xyz positions");
    const vertices: Vector3[] = [];
    for (let i = 0; i < positions.length; i += 3) {
      const x = positions[i]!, y = positions[i + 1]!, z = positions[i + 2]!;
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) throw new RangeError("Expected finite positions");
      vertices.push(new Vector3(x, y, z));
    }
    const world = toMathMat4(node.transform.worldMatrix);
    const instances = draw.instanceTransforms;
    if (!instances) visit(vertices.map(p => world.transformPoint(p)), indices, node, 0);
    else for (let i = 0; i < instances.length; i += 16) {
      const matrix = world.multiply(new Matrix4(Array.from(instances.subarray(i, i + 16)) as Mat4));
      visit(vertices.map(p => matrix.transformPoint(p)), indices, node, i / 16);
    }
  };
  if (visibleOnly) root.traverseVisible(collect);
  else root.traverse(collect);
}

/** Reduce each stored vertex once per instance in world space, independent of index reuse. */
export function reduceVertices<T>(
  root: SceneNode, resolve: SceneGeometryResolver,
  reducer: (value: T, vertex: Vector3, node: SceneNode, index: number, instance: number) => T,
  initial: T, options: { readonly layerMask?: number; readonly visibleOnly?: boolean } = {}
): T {
  let value = initial;
  visitGeometry(root, resolve, options.layerMask ?? -1, (vertices, _indices, node, instance) => {
    vertices.forEach((vertex, index) => { value = reducer(value, vertex, node, index, instance); });
  }, options.visibleOnly);
  return value;
}

/** Snapshot all descendant renderable vertices in world coordinates, filtered by SceneNode layers. */
export function convexHullFromScene(root: SceneNode, resolve: SceneGeometryResolver, layerMask = -1): ConvexHull {
  const points: Vector3[] = [];
  visitGeometry(root, resolve, layerMask, vertices => {
    for (const vertex of vertices) points.push(vertex);
  });
  return ConvexHull.fromPoints(points);
}

/**
 * Build a world-space triangle snapshot. Pass the previous tree as target to
 * rebuild it after reparenting, geometry edits, instance edits or layer changes.
 * Visibility does not affect collision membership. The mask selects node layers.
 */
export function octreeFromScene(root: SceneNode, resolve: SceneGeometryResolver, layerMask = -1, target = new Octree()): Octree {
  const triangles: Triangle[] = [];
  visitGeometry(root, resolve, layerMask, (vertices, indices) => {
    const count = indices?.length ?? vertices.length;
    if (count % 3) throw new RangeError("Expected complete triangles");
    const point = (i: number) => {
      const vertex = vertices[indices ? indices[i]! : i];
      if (!vertex) throw new RangeError("Invalid triangle index");
      return vertex;
    };
    for (let i = 0; i < count; i += 3) triangles.push(new Triangle(point(i), point(i + 1), point(i + 2)));
  });
  target.clear();
  return triangles.length ? target.fromTriangles(triangles) : target;
}
