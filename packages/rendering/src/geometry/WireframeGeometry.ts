// three.js r187 parity, step s04b: the geometry a material with `wireframe: true` is drawn with.
//
// three.js draws a wireframe material as lines along the triangle edges of the mesh it is on, with the same vertex
// data and the same program. This module builds that for an Aura3D `Geometry`: a second geometry that SHARES the
// vertex streams of the source (so positions, normals, UVs, skin weights and instance streams are the same buffers)
// and has an index buffer of its own that lists every triangle edge once, with the topology `"lines"`. Both back
// ends draw it as a line list. The result is cached on the source, rebuilt when the source's indices or its vertex
// streams change, and released with it.

import { Geometry, onGeometryDispose } from "../Geometry";
import { IndexBuffer } from "../IndexBuffer";

interface WireframeEntry {
  readonly geometry: Geometry;
  readonly vertexBuffer: object;
  readonly indexBuffer: object | null;
  readonly indexRevision: number;
  readonly vertexCount: number;
}

const wireframes = new WeakMap<Geometry, WireframeEntry>();

/** Number of wireframe geometries built so far; a steady frame builds none (read by tests as a counter). */
let wireframeBuilds = 0;

/** How many edge-line geometries have been built since the module loaded. */
export function wireframeGeometryBuildCount(): number {
  return wireframeBuilds;
}

/**
 * The line indices of the triangle list `corners` (or of `vertexCount` sequential vertices): each undirected edge
 * once, in first-encounter order. Edge identity is the pair of vertex indices, so two triangles that share an edge
 * through the same two vertices draw it once; a seam that duplicates its vertices draws it once per side, on top of
 * itself.
 */
export function wireframeLineIndices(corners: ArrayLike<number> | undefined, vertexCount: number): Uint32Array {
  const count = corners ? corners.length : vertexCount;
  const triangles = Math.floor(count / 3);
  const lines = new Uint32Array(triangles * 6);
  const seen = new Set<number>();
  let written = 0;
  for (let triangle = 0; triangle < triangles; triangle += 1) {
    const base = triangle * 3;
    const a = corners ? corners[base]! : base;
    const b = corners ? corners[base + 1]! : base + 1;
    const c = corners ? corners[base + 2]! : base + 2;
    for (const [from, to] of [[a, b], [b, c], [c, a]] as const) {
      if (from === to) continue;
      const low = from < to ? from : to;
      const high = from < to ? to : from;
      // Vertex counts are far below 2^26, so the pair fits a double exactly.
      const key = low * 0x4000000 + high;
      if (seen.has(key)) continue;
      seen.add(key);
      lines[written] = from;
      lines[written + 1] = to;
      written += 2;
    }
  }
  return written === lines.length ? lines : lines.slice(0, written);
}

/**
 * The edge-line geometry of `source`, or `undefined` when `source` has no triangles to outline (it is already
 * drawn as lines or points, or it is empty). The returned geometry shares the vertex streams of `source`.
 */
export function wireframeGeometryFor(source: Geometry): Geometry | undefined {
  if (source.topology !== "triangles" || source.disposed) return undefined;
  const vertexBuffer = source.vertexBuffer;
  const indexBuffer = source.indexBuffer;
  const indexRevision = indexBuffer?.revision ?? 0;
  const vertexCount = vertexBuffer.vertexCount;
  const cached = wireframes.get(source);
  if (cached && !cached.geometry.disposed && cached.vertexBuffer === vertexBuffer && cached.indexBuffer === indexBuffer
    && cached.indexRevision === indexRevision && cached.vertexCount === vertexCount) {
    return cached.geometry;
  }
  if (cached && !cached.geometry.disposed) cached.geometry.dispose();
  const lines = wireframeLineIndices(indexBuffer?.data, vertexCount);
  if (lines.length === 0) {
    wireframes.delete(source);
    return undefined;
  }
  const geometry = new Geometry(vertexBuffer, new IndexBuffer(lines, vertexCount), "lines", source.bounds, source.additionalVertexBuffers);
  if (source.morphTargets) geometry.morphTargets = source.morphTargets;
  wireframeBuilds += 1;
  wireframes.set(source, { geometry, vertexBuffer, indexBuffer, indexRevision, vertexCount });
  return geometry;
}

/** Releases the edge-line geometry built for `source`, if any. The shared vertex streams stay with `source`. */
export function releaseWireframeGeometry(source: Geometry): void {
  const cached = wireframes.get(source);
  if (!cached) return;
  wireframes.delete(source);
  if (!cached.geometry.disposed) cached.geometry.dispose();
}

// A source that is disposed takes its edge-line geometry with it.
onGeometryDispose(releaseWireframeGeometry);
