import type { NativeDrawingScene } from "./DeferredPipeline";
import { buildMeshlets, meshletIntersectsFrustum, type MeshletOptions, type NativeMeshlet } from "./MeshletPipeline";

export interface MeshletCluster {
  readonly firstMeshlet: number;
  readonly meshletCount: number;
  readonly materialIndex: number;
  readonly center: readonly [number, number, number];
  readonly radius: number;
  readonly skipFrustumCulling: boolean;
  /** World-space upper bound on the distance to the first leaf as a proxy. */
  readonly geometricError: number;
  readonly children?: readonly [MeshletCluster, MeshletCluster];
}

export interface MeshletHierarchy {
  readonly meshlets: readonly NativeMeshlet[];
  /** One tree for each contiguous material run, preserving primitive IDs. */
  readonly roots: readonly MeshletCluster[];
  readonly nodeCount: number;
  /** Bytes for the GPU sphere records and indirect commands at full resolution. */
  readonly gpuStorageBytes: number;
}

export function buildMeshletHierarchy(scene: NativeDrawingScene,
  options: Pick<MeshletOptions, "maxVertices" | "maxTriangles"> = {}): MeshletHierarchy {
  const meshlets = buildMeshlets(scene, options);
  const roots: MeshletCluster[] = [];
  let nodeCount = 0;
  function cluster(first: number, end: number): MeshletCluster {
    nodeCount++;
    const leaf = meshlets[first]!;
    const range = { firstMeshlet: first, meshletCount: end - first, materialIndex: leaf.materialIndex };
    if (end === first + 1) return { ...range, center: leaf.center, radius: leaf.radius,
      skipFrustumCulling: leaf.skipFrustumCulling, geometricError: 0 };
    const middle = first + Math.floor((end - first) / 2);
    const a = cluster(first, middle), b = cluster(middle, end);
    const center = a.center.map((x, i) => (x + b.center[i]!) / 2) as [number, number, number];
    const extent = (child: MeshletCluster) => child.radius +
      Math.hypot(...child.center.map((x, i) => x - center[i]!));
    const radius = Math.max(extent(a), extent(b));
    // Every source point and every point of the proxy lie inside this sphere.
    // Its diameter bounds their distance even for disconnected triangles.
    return { ...range, center, radius, children: [a, b], geometricError: 2 * radius,
      skipFrustumCulling: a.skipFrustumCulling || b.skipFrustumCulling };
  }
  for (let start = 0; start < meshlets.length;) {
    let end = start + 1;
    while (end < meshlets.length && meshlets[end]!.materialIndex === meshlets[start]!.materialIndex) end++;
    roots.push(cluster(start, end));
    start = end;
  }
  return { meshlets, roots, nodeCount, gpuStorageBytes: meshlets.length * (32 + 16) };
}

/** Zero error always descends to original geometry, including coincident leaves. */
export function selectVisibleMeshlets(tree: MeshletHierarchy, viewProjection: ArrayLike<number>, maxError = 0) {
  if (!Number.isFinite(maxError) || maxError < 0) throw new RangeError("maxError must be finite and nonnegative");
  const start = performance.now();
  const visible: NativeMeshlet[] = [];
  let visitedNodes = 0;
  function visit(node: MeshletCluster): void {
    visitedNodes++;
    if (!meshletIntersectsFrustum(node, viewProjection)) return;
    if (node.children && (node.skipFrustumCulling || maxError === 0 || node.geometricError > maxError)) {
      visit(node.children[0]);
      visit(node.children[1]);
    } else {
      visible.push(tree.meshlets[node.firstMeshlet]!);
    }
  }
  tree.roots.forEach(visit);
  return { visible, visitedNodes, cullMilliseconds: performance.now() - start, gpuStorageBytes: visible.length * (32 + 16) };
}
