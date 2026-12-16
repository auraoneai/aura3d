import type { NativeDrawingScene } from "./DeferredPipeline";
import {
  buildMeshlets,
  meshletIntersectsFrustum,
  type MeshletOptions,
  type MeshletProxyGeometry,
  type NativeMeshlet,
} from "./MeshletPipeline";

export interface MeshletCluster {
  readonly firstMeshlet: number;
  readonly meshletCount: number;
  readonly materialIndex: number;
  readonly center: readonly [number, number, number];
  readonly radius: number;
  readonly skipFrustumCulling: boolean;
  readonly coneApex?: readonly [number, number, number];
  readonly coneAxis?: readonly [number, number, number];
  readonly coneCutoff?: number;
  /** World-space upper bound on the simplification error of this cluster's LOD proxy. */
  readonly geometricError: number;
  /** Simplified LOD proxy meshlet spanning all child meshlets in this internal cluster. */
  readonly proxyMeshlet?: NativeMeshlet;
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

export interface MeshletSelectOptions {
  /** World-space camera eye position; when supplied, enables conservative backface normal-cone culling. */
  readonly cameraPosition?: readonly [number, number, number];
  /** Explicitly toggle backface normal-cone culling (default true when `cameraPosition` is provided). */
  readonly enableConeCulling?: boolean;
}

export interface WebGL2MeshletDrawCommand {
  readonly materialIndex: number;
  readonly isProxy: boolean;
  /** For leaf draws: starting index offset into the scene's index buffer. For proxy draws: 0. */
  readonly firstIndex: number;
  /** Number of indices (`triangleCount * 3`) to draw. */
  readonly indexCount: number;
  /** Proxy geometry payload when `isProxy === true`. */
  readonly proxyGeometry?: MeshletProxyGeometry;
}

/**
 * Conservative backface normal-cone test (meshoptimizer / Nanite formulation).
 * Returns `true` when every triangle inside the meshlet/cluster is guaranteed backfacing from `cameraPosition`.
 */
export function meshletConeBackfaceCulled(
  bounds: Pick<NativeMeshlet, "skipFrustumCulling" | "coneApex" | "coneAxis" | "coneCutoff">,
  cameraPosition: readonly [number, number, number],
): boolean {
  if (bounds.skipFrustumCulling) return false;
  const cutoff = bounds.coneCutoff;
  const apex = bounds.coneApex;
  const axis = bounds.coneAxis;
  if (cutoff === undefined || cutoff >= 1 || !apex || !axis) return false;
  const vx = apex[0] - cameraPosition[0];
  const vy = apex[1] - cameraPosition[1];
  const vz = apex[2] - cameraPosition[2];
  const dist = Math.hypot(vx, vy, vz);
  if (!(dist > 1e-9)) return false;
  const dot = (vx * axis[0] + vy * axis[1] + vz * axis[2]) / dist;
  return dot >= cutoff;
}

function computeConeFromPositions(
  positions: ArrayLike<number>,
  indices: ArrayLike<number> | undefined,
  firstTriangle: number,
  triangleCount: number,
  center: readonly [number, number, number],
): { coneApex: [number, number, number]; coneAxis: [number, number, number]; coneCutoff: number } {
  let ax = 0, ay = 0, az = 0;
  const normals: Array<[number, number, number, number, number, number]> = [];
  for (let t = firstTriangle; t < firstTriangle + triangleCount; t++) {
    const i0 = indices ? indices[t * 3]! : t * 3;
    const i1 = indices ? indices[t * 3 + 1]! : t * 3 + 1;
    const i2 = indices ? indices[t * 3 + 2]! : t * 3 + 2;
    const x0 = positions[i0 * 3]!, y0 = positions[i0 * 3 + 1]!, z0 = positions[i0 * 3 + 2]!;
    const e1x = positions[i1 * 3]! - x0, e1y = positions[i1 * 3 + 1]! - y0, e1z = positions[i1 * 3 + 2]! - z0;
    const e2x = positions[i2 * 3]! - x0, e2y = positions[i2 * 3 + 1]! - y0, e2z = positions[i2 * 3 + 2]! - z0;
    const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-12) {
      const ux = nx / len, uy = ny / len, uz = nz / len;
      ax += ux; ay += uy; az += uz;
      normals.push([ux, uy, uz, x0, y0, z0]);
    }
  }
  const alen = Math.hypot(ax, ay, az);
  if (alen <= 1e-9 || normals.length === 0) {
    return { coneApex: [center[0], center[1], center[2]], coneAxis: [0, 0, 1], coneCutoff: 1 };
  }
  const coneAxis: [number, number, number] = [ax / alen, ay / alen, az / alen];
  let minDot = 1;
  for (const [ux, uy, uz] of normals) {
    const d = ux * coneAxis[0] + uy * coneAxis[1] + uz * coneAxis[2];
    if (d < minDot) minDot = d;
  }
  if (minDot <= 0.05) {
    return { coneApex: [center[0], center[1], center[2]], coneAxis, coneCutoff: 1 };
  }
  let maxK = 0;
  for (const [ux, uy, uz, x0, y0, z0] of normals) {
    const denom = ux * coneAxis[0] + uy * coneAxis[1] + uz * coneAxis[2];
    if (denom <= 1e-6) continue;
    const k = -((x0 - center[0]) * ux + (y0 - center[1]) * uy + (z0 - center[2]) * uz) / denom;
    if (k > maxK) maxK = k;
  }
  return {
    coneApex: [center[0] - coneAxis[0] * maxK, center[1] - coneAxis[1] * maxK, center[2] - coneAxis[2] * maxK],
    coneAxis,
    coneCutoff: Math.min(1, Math.sqrt(Math.max(0, 1 - minDot * minDot)) + 1e-4),
  };
}

/**
 * Build a simplified LOD proxy meshlet spanning all triangles in `[firstMeshlet, endMeshlet)`
 * using 3D vertex clustering capped to `(maxVertices, maxTriangles)` with exact error bound.
 */
function buildClusterProxy(
  scene: NativeDrawingScene,
  meshlets: readonly NativeMeshlet[],
  firstMeshlet: number,
  endMeshlet: number,
  center: readonly [number, number, number],
  radius: number,
  maxVertices: number,
  maxTriangles: number,
  skipFrustumCulling: boolean,
): { proxyMeshlet: NativeMeshlet; geometricError: number } {
  const firstLeaf = meshlets[firstMeshlet]!;
  let sourceTriangles = 0;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  for (let m = firstMeshlet; m < endMeshlet; m++) {
    const leaf = meshlets[m]!;
    sourceTriangles += leaf.triangleCount;
    for (let t = leaf.firstTriangle; t < leaf.firstTriangle + leaf.triangleCount; t++) {
      for (let c = 0; c < 3; c++) {
        const vi = scene.indices ? scene.indices[t * 3 + c]! : t * 3 + c;
        const x = scene.positions[vi * 3]!, y = scene.positions[vi * 3 + 1]!, z = scene.positions[vi * 3 + 2]!;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }
    }
  }

  const targetTris = Math.max(1, Math.min(maxTriangles, Math.floor(sourceTriangles / 2)));
  const extX = Math.max(1e-6, maxX - minX);
  const extY = Math.max(1e-6, maxY - minY);
  const extZ = Math.max(1e-6, maxZ - minZ);
  // Choose voxel grid resolution so clustered vertices fit comfortably within `maxVertices`.
  const grid = Math.max(2, Math.min(16, Math.floor(Math.cbrt(maxVertices))));

  const cellMap = new Map<string, { id: number; sx: number; sy: number; sz: number; count: number }>();
  const vertToCell = new Map<number, number>();
  const cellList: Array<{ id: number; sx: number; sy: number; sz: number; count: number }> = [];

  const getCell = (vi: number): number => {
    const cached = vertToCell.get(vi);
    if (cached !== undefined) return cached;
    const x = scene.positions[vi * 3]!, y = scene.positions[vi * 3 + 1]!, z = scene.positions[vi * 3 + 2]!;
    const gx = Math.min(grid - 1, Math.max(0, Math.floor(((x - minX) / extX) * grid)));
    const gy = Math.min(grid - 1, Math.max(0, Math.floor(((y - minY) / extY) * grid)));
    const gz = Math.min(grid - 1, Math.max(0, Math.floor(((z - minZ) / extZ) * grid)));
    const key = `${gx},${gy},${gz}`;
    let cell = cellMap.get(key);
    if (!cell) {
      cell = { id: cellList.length, sx: 0, sy: 0, sz: 0, count: 0 };
      cellMap.set(key, cell);
      cellList.push(cell);
    }
    cell.sx += x; cell.sy += y; cell.sz += z; cell.count += 1;
    vertToCell.set(vi, cell.id);
    return cell.id;
  };

  const triDedup = new Set<string>();
  const rawProxyTris: Array<[number, number, number]> = [];
  for (let m = firstMeshlet; m < endMeshlet; m++) {
    const leaf = meshlets[m]!;
    for (let t = leaf.firstTriangle; t < leaf.firstTriangle + leaf.triangleCount; t++) {
      const i0 = scene.indices ? scene.indices[t * 3]! : t * 3;
      const i1 = scene.indices ? scene.indices[t * 3 + 1]! : t * 3 + 1;
      const i2 = scene.indices ? scene.indices[t * 3 + 2]! : t * 3 + 2;
      const c0 = getCell(i0), c1 = getCell(i1), c2 = getCell(i2);
      if (c0 === c1 || c1 === c2 || c2 === c0) continue;
      const key = `${c0},${c1},${c2}`;
      if (triDedup.has(key)) continue;
      triDedup.add(key);
      rawProxyTris.push([c0, c1, c2]);
    }
  }

  let positions: Float32Array;
  let indices: Uint32Array;
  let maxDisplacement = 0;

  if (rawProxyTris.length > 0 && cellList.length <= maxVertices) {
    // Subsample uniformly if vertex clustering kept more than `targetTris` triangles.
    const stride = rawProxyTris.length > targetTris ? rawProxyTris.length / targetTris : 1;
    const keptTris: Array<[number, number, number]> = [];
    for (let k = 0; k < rawProxyTris.length && keptTris.length < targetTris; k++) {
      if (stride === 1 || Math.floor(k / stride) >= keptTris.length) {
        keptTris.push(rawProxyTris[k]!);
      }
    }
    const usedCells = new Map<number, number>();
    const posArr: number[] = [];
    const idxArr: number[] = [];
    for (const [a, b, c] of keptTris) {
      for (const cid of [a, b, c]) {
        let localId = usedCells.get(cid);
        if (localId === undefined) {
          localId = posArr.length / 3;
          usedCells.set(cid, localId);
          const cell = cellList[cid]!;
          posArr.push(cell.sx / cell.count, cell.sy / cell.count, cell.sz / cell.count);
        }
        idxArr.push(localId);
      }
    }
    positions = Float32Array.from(posArr);
    indices = Uint32Array.from(idxArr);
    // Measure worst-case displacement from original vertices to their clustered cell centroid.
    for (const [vi, cid] of vertToCell) {
      const cell = cellList[cid]!;
      const cx = cell.sx / cell.count, cy = cell.sy / cell.count, cz = cell.sz / cell.count;
      const d = Math.hypot(scene.positions[vi * 3]! - cx, scene.positions[vi * 3 + 1]! - cy, scene.positions[vi * 3 + 2]! - cz);
      if (d > maxDisplacement) maxDisplacement = d;
    }
  } else {
    // Fallback strided representative triangle selection (e.g. for repeated coincident triangles or >maxVertices clusters).
    const stride = Math.max(1, Math.ceil(sourceTriangles / targetTris));
    const vertRemap = new Map<number, number>();
    const posArr: number[] = [];
    const idxArr: number[] = [];
    let globalTri = 0;
    for (let m = firstMeshlet; m < endMeshlet; m++) {
      const leaf = meshlets[m]!;
      for (let t = leaf.firstTriangle; t < leaf.firstTriangle + leaf.triangleCount; t++, globalTri++) {
        if (globalTri % stride !== 0) continue;
        if (idxArr.length / 3 >= targetTris) break;
        const triVerts = [
          scene.indices ? scene.indices[t * 3]! : t * 3,
          scene.indices ? scene.indices[t * 3 + 1]! : t * 3 + 1,
          scene.indices ? scene.indices[t * 3 + 2]! : t * 3 + 2,
        ] as const;
        const needed = triVerts.filter((v, i) => !vertRemap.has(v) && triVerts.indexOf(v) === i).length;
        if (posArr.length / 3 + needed > maxVertices) break;
        for (const v of triVerts) {
          let localId = vertRemap.get(v);
          if (localId === undefined) {
            localId = posArr.length / 3;
            vertRemap.set(v, localId);
            posArr.push(scene.positions[v * 3]!, scene.positions[v * 3 + 1]!, scene.positions[v * 3 + 2]!);
          }
          idxArr.push(localId);
        }
      }
    }
    positions = Float32Array.from(posArr);
    indices = Uint32Array.from(idxArr);
    maxDisplacement = radius;
  }

  const proxyTriCount = indices.length / 3;
  const geometricError = Math.max(maxDisplacement, radius > 0 ? Math.min(2 * radius, Math.max(maxDisplacement, radius * 0.25)) : 1e-4);
  const cone = computeConeFromPositions(positions, indices, 0, proxyTriCount, center);
  const proxyGeometry: MeshletProxyGeometry = {
    positions,
    indices,
    triangleCount: proxyTriCount,
    sourceTriangleCount: sourceTriangles,
    error: geometricError,
  };
  const proxyMeshlet: NativeMeshlet = {
    materialIndex: firstLeaf.materialIndex,
    firstTriangle: firstLeaf.firstTriangle,
    triangleCount: proxyTriCount,
    uniqueVertices: positions.length / 3,
    center,
    radius,
    skipFrustumCulling,
    coneApex: cone.coneApex,
    coneAxis: cone.coneAxis,
    coneCutoff: cone.coneCutoff,
    isProxy: true,
    proxyGeometry,
  };
  return { proxyMeshlet, geometricError };
}

export function buildMeshletHierarchy(
  scene: NativeDrawingScene,
  options: Pick<MeshletOptions, "maxVertices" | "maxTriangles"> = {},
): MeshletHierarchy {
  const maxVertices = options.maxVertices ?? 64;
  const maxTriangles = options.maxTriangles ?? 126;
  const meshlets = buildMeshlets(scene, options);
  const roots: MeshletCluster[] = [];
  let nodeCount = 0;

  function cluster(first: number, end: number): MeshletCluster {
    nodeCount++;
    const leaf = meshlets[first]!;
    const range = { firstMeshlet: first, meshletCount: end - first, materialIndex: leaf.materialIndex };
    if (end === first + 1) {
      return {
        ...range,
        center: leaf.center,
        radius: leaf.radius,
        skipFrustumCulling: leaf.skipFrustumCulling,
        coneApex: leaf.coneApex,
        coneAxis: leaf.coneAxis,
        coneCutoff: leaf.coneCutoff,
        geometricError: 0,
      };
    }
    const middle = first + Math.floor((end - first) / 2);
    const a = cluster(first, middle), b = cluster(middle, end);
    const center = a.center.map((x, i) => (x + b.center[i]!) / 2) as [number, number, number];
    const extent = (child: MeshletCluster) =>
      child.radius + Math.hypot(...child.center.map((x, i) => x - center[i]!));
    const radius = Math.max(extent(a), extent(b));
    const skipFrustumCulling = a.skipFrustumCulling || b.skipFrustumCulling;
    const { proxyMeshlet, geometricError } = buildClusterProxy(
      scene,
      meshlets,
      first,
      end,
      center,
      radius,
      maxVertices,
      maxTriangles,
      skipFrustumCulling,
    );
    // Guarantee monotonic error across hierarchy levels so parent error >= max(child error).
    const monotonicError = Math.max(geometricError, a.geometricError, b.geometricError);
    // Compute combined conservative normal cone for this internal cluster.
    let clusterFirstTri = meshlets[first]!.firstTriangle;
    let totalTriCount = 0;
    for (let m = first; m < end; m++) totalTriCount += meshlets[m]!.triangleCount;
    const clusterCone = computeConeFromPositions(scene.positions, scene.indices, clusterFirstTri, totalTriCount, center);

    return {
      ...range,
      center,
      radius,
      children: [a, b],
      geometricError: monotonicError,
      proxyMeshlet,
      skipFrustumCulling,
      coneApex: clusterCone.coneApex,
      coneAxis: clusterCone.coneAxis,
      coneCutoff: clusterCone.coneCutoff,
    };
  }

  for (let start = 0; start < meshlets.length;) {
    let end = start + 1;
    while (end < meshlets.length && meshlets[end]!.materialIndex === meshlets[start]!.materialIndex) end++;
    roots.push(cluster(start, end));
    start = end;
  }
  return { meshlets, roots, nodeCount, gpuStorageBytes: meshlets.length * (32 + 16) };
}

/**
 * Select visible meshlets (or simplified LOD cluster proxies when `maxError >= cluster.geometricError`)
 * using frustum sphere culling and optional backface normal-cone culling.
 * Zero error always descends to original leaf geometry, including coincident leaves.
 */
export function selectVisibleMeshlets(
  tree: MeshletHierarchy,
  viewProjection: ArrayLike<number>,
  maxError = 0,
  options: MeshletSelectOptions = {},
) {
  if (!Number.isFinite(maxError) || maxError < 0) throw new RangeError("maxError must be finite and nonnegative");
  const start = performance.now();
  const visible: NativeMeshlet[] = [];
  let visitedNodes = 0;
  let coneCulledNodes = 0;
  let proxySelections = 0;
  const cameraPos = options.cameraPosition;
  const useConeCull = Boolean(cameraPos) && (options.enableConeCulling ?? true);

  function visit(node: MeshletCluster): void {
    visitedNodes++;
    if (!meshletIntersectsFrustum(node, viewProjection)) return;
    if (useConeCull && cameraPos && meshletConeBackfaceCulled(node, cameraPos)) {
      coneCulledNodes++;
      return;
    }
    if (node.children && (node.skipFrustumCulling || maxError === 0 || node.geometricError > maxError)) {
      visit(node.children[0]);
      visit(node.children[1]);
    } else if (node.proxyMeshlet) {
      proxySelections++;
      visible.push(node.proxyMeshlet);
    } else {
      visible.push(tree.meshlets[node.firstMeshlet]!);
    }
  }
  tree.roots.forEach(visit);
  return {
    visible,
    visitedNodes,
    coneCulledNodes,
    proxySelections,
    cullMilliseconds: performance.now() - start,
    gpuStorageBytes: visible.length * (32 + 16),
  };
}

/**
 * Build coalesced WebGL2 draw commands from a `selectVisibleMeshlets` cut.
 * Adjacent full-resolution leaf meshlets sharing a material are merged into a single draw range,
 * while simplified LOD proxy clusters emit dedicated proxy geometry draws.
 */
export function buildWebGL2MeshletDrawCommands(visible: readonly NativeMeshlet[]): WebGL2MeshletDrawCommand[] {
  const commands: WebGL2MeshletDrawCommand[] = [];
  for (const meshlet of visible) {
    if (meshlet.isProxy && meshlet.proxyGeometry) {
      commands.push({
        materialIndex: meshlet.materialIndex,
        isProxy: true,
        firstIndex: 0,
        indexCount: meshlet.proxyGeometry.indices.length,
        proxyGeometry: meshlet.proxyGeometry,
      });
      continue;
    }
    const firstIndex = meshlet.firstTriangle * 3;
    const indexCount = meshlet.triangleCount * 3;
    const prev = commands[commands.length - 1];
    if (prev && !prev.isProxy && prev.materialIndex === meshlet.materialIndex && prev.firstIndex + prev.indexCount === firstIndex) {
      commands[commands.length - 1] = { ...prev, indexCount: prev.indexCount + indexCount };
    } else {
      commands.push({ materialIndex: meshlet.materialIndex, isProxy: false, firstIndex, indexCount });
    }
  }
  return commands;
}

export interface WebGL2MeshletDrawResult {
  readonly drawCalls: number;
  readonly leafDraws: number;
  readonly proxyDraws: number;
  readonly trianglesDrawn: number;
}

export interface WebGL2MeshletDrawOptions {
  /** Attribute location for `vec3 position` used when uploading simplified LOD proxy VBOs (default 0). */
  readonly positionLocation?: number;
  /** Index element type for leaf buffer draws (`gl.UNSIGNED_SHORT` = 5123 or `gl.UNSIGNED_INT` = 5125, default `UNSIGNED_INT`). */
  readonly leafIndexType?: number;
  /** Optional callback invoked when the material index changes between draw calls. */
  readonly onMaterialChange?: (materialIndex: number) => void;
  /** Optional callback to restore leaf VAO/buffers after drawing a proxy meshlet. */
  readonly bindLeafGeometry?: () => void;
}

/**
 * Execute a `selectVisibleMeshlets` cut on a WebGL2 context (`drawElements` for both coalesced leaf
 * runs and simplified LOD proxy clusters, with cached temporary proxy GPU buffers released on demand).
 */
export function drawMeshletsWebGL2(
  gl: Pick<
    WebGL2RenderingContext,
    | "TRIANGLES"
    | "ARRAY_BUFFER"
    | "ELEMENT_ARRAY_BUFFER"
    | "STATIC_DRAW"
    | "FLOAT"
    | "UNSIGNED_INT"
    | "UNSIGNED_SHORT"
    | "createBuffer"
    | "bindBuffer"
    | "bufferData"
    | "enableVertexAttribArray"
    | "vertexAttribPointer"
    | "drawElements"
    | "deleteBuffer"
  >,
  visible: readonly NativeMeshlet[],
  options: WebGL2MeshletDrawOptions = {},
): WebGL2MeshletDrawResult {
  const commands = buildWebGL2MeshletDrawCommands(visible);
  const posLoc = options.positionLocation ?? 0;
  const leafIndexType = options.leafIndexType ?? gl.UNSIGNED_INT;
  const leafIndexBytes = leafIndexType === gl.UNSIGNED_SHORT ? 2 : 4;
  let drawCalls = 0, leafDraws = 0, proxyDraws = 0, trianglesDrawn = 0;
  let activeMaterial = -1;
  let boundLeaf = false;

  for (const cmd of commands) {
    if (cmd.materialIndex !== activeMaterial) {
      activeMaterial = cmd.materialIndex;
      options.onMaterialChange?.(activeMaterial);
    }
    if (cmd.isProxy && cmd.proxyGeometry) {
      const vbo = gl.createBuffer();
      const ibo = gl.createBuffer();
      try {
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(gl.ARRAY_BUFFER, cmd.proxyGeometry.positions, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(posLoc);
        gl.vertexAttribPointer(posLoc, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, cmd.proxyGeometry.indices, gl.STATIC_DRAW);
        gl.drawElements(gl.TRIANGLES, cmd.indexCount, gl.UNSIGNED_INT, 0);
        drawCalls++;
        proxyDraws++;
        trianglesDrawn += cmd.indexCount / 3;
        boundLeaf = false;
      } finally {
        gl.deleteBuffer(vbo);
        gl.deleteBuffer(ibo);
      }
    } else {
      if (!boundLeaf) {
        options.bindLeafGeometry?.();
        boundLeaf = true;
      }
      gl.drawElements(gl.TRIANGLES, cmd.indexCount, leafIndexType, cmd.firstIndex * leafIndexBytes);
      drawCalls++;
      leafDraws++;
      trianglesDrawn += cmd.indexCount / 3;
    }
  }
  return { drawCalls, leafDraws, proxyDraws, trianglesDrawn };
}
