/**
 * Reduced-detail LOD1 meshes for procedural trees (`world.forest` mid band).
 *
 * - Trunk and branches: vertex clustering on a uniform grid of `cellSize` (merged vertices take the cell's mean
 *   position, renormalised mean normal, mean colour / wind data and the first uv), degenerate and duplicate
 *   triangles are dropped. Thin twigs collapse to nothing; trunk and major limbs keep their silhouette.
 * - Leaves: crossed leaf-card pairs (8 vertices / 4 triangles each, as emitted by the generator) are thinned to one
 *   pair in `keepEvery`, and each kept pair is scaled about its centre by `sqrt(keepEvery)` so the crown keeps its
 *   projected coverage and colour at mid distance.
 *
 * Deterministic: the same input mesh always yields the same LOD1 mesh.
 */
import type { ProceduralTreeGeometry, ProceduralTreeSubmesh } from "./ProceduralTreeGenerator.js";

export interface TreeLodOptions {
  /** Trunk clustering cell size in metres (default: 1/14 of the tree height, at least 0.06 m). */
  readonly cellSize?: number;
  /** Keep one crossed leaf pair in this many (default 3). */
  readonly keepEvery?: number;
}

function emptyLike(): ProceduralTreeSubmesh {
  return {
    positions: new Float32Array(0), normals: new Float32Array(0), uvs: new Float32Array(0), colors: new Float32Array(0),
    windWeights: new Float32Array(0), windChannels: new Float32Array(0), indices: new Uint32Array(0), vertexCount: 0, triangleCount: 0
  };
}

/** Vertex-clustering simplification of an indexed mesh (positions xyz, normals xyz, uvs uv, colours rgb(a), wind data). */
export function clusterSimplifySubmesh(mesh: ProceduralTreeSubmesh, cellSize: number): ProceduralTreeSubmesh {
  if (mesh.vertexCount === 0 || !(cellSize > 0)) return mesh;
  const colorStride = mesh.colors.length >= mesh.vertexCount * 4 ? 4 : 3;
  const windStride = mesh.windChannels.length >= mesh.vertexCount * 4 ? 4 : 0;
  const cellOf = new Int32Array(mesh.vertexCount);
  const keyToCell = new Map<string, number>();
  const sums: number[][] = [];
  const firstUv: [number, number][] = [];
  const inv = 1 / cellSize;
  for (let v = 0; v < mesh.vertexCount; v += 1) {
    const x = mesh.positions[v * 3]!, y = mesh.positions[v * 3 + 1]!, z = mesh.positions[v * 3 + 2]!;
    const key = `${Math.floor(x * inv)},${Math.floor(y * inv)},${Math.floor(z * inv)}`;
    let cell = keyToCell.get(key);
    if (cell === undefined) {
      cell = sums.length;
      keyToCell.set(key, cell);
      sums.push(new Array(3 + 3 + colorStride + 1 + windStride + 1).fill(0));
      firstUv.push([mesh.uvs[v * 2] ?? 0, mesh.uvs[v * 2 + 1] ?? 0]);
    }
    cellOf[v] = cell;
    const s = sums[cell]!;
    let o = 0;
    for (let k = 0; k < 3; k += 1) s[o++]! += mesh.positions[v * 3 + k]!;
    for (let k = 0; k < 3; k += 1) s[o++]! += mesh.normals[v * 3 + k]!;
    for (let k = 0; k < colorStride; k += 1) s[o++]! += mesh.colors[v * colorStride + k]!;
    s[o++]! += mesh.windWeights[v] ?? 0;
    for (let k = 0; k < windStride; k += 1) s[o++]! += mesh.windChannels[v * 4 + k]!;
    s[o]! += 1;
  }
  const seen = new Set<string>();
  const indices: number[] = [];
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const a = cellOf[mesh.indices[t]!]!, b = cellOf[mesh.indices[t + 1]!]!, c = cellOf[mesh.indices[t + 2]!]!;
    if (a === b || b === c || a === c) continue;
    const sorted = [a, b, c].sort((p, q) => p - q).join(",");
    if (seen.has(sorted)) continue;
    seen.add(sorted);
    indices.push(a, b, c);
  }
  // Compact to cells actually referenced by a surviving triangle.
  const remap = new Int32Array(sums.length).fill(-1);
  const used: number[] = [];
  for (const cell of indices) if (remap[cell] === -1) { remap[cell] = used.length; used.push(cell); }
  const n = used.length;
  const positions = new Float32Array(n * 3), normals = new Float32Array(n * 3), uvs = new Float32Array(n * 2);
  const colors = new Float32Array(n * colorStride), windWeights = new Float32Array(n), windChannels = new Float32Array(n * 4);
  used.forEach((cell, i) => {
    const s = sums[cell]!;
    const count = s[s.length - 1]!;
    let o = 0;
    for (let k = 0; k < 3; k += 1) positions[i * 3 + k] = s[o++]! / count;
    const nx = s[o++]!, ny = s[o++]!, nz = s[o++]!;
    const l = Math.hypot(nx, ny, nz) || 1;
    normals[i * 3] = nx / l; normals[i * 3 + 1] = ny / l; normals[i * 3 + 2] = nz / l;
    for (let k = 0; k < colorStride; k += 1) colors[i * colorStride + k] = s[o++]! / count;
    windWeights[i] = s[o++]! / count;
    for (let k = 0; k < windStride; k += 1) windChannels[i * 4 + k] = s[o++]! / count;
    uvs[i * 2] = firstUv[cell]![0]; uvs[i * 2 + 1] = firstUv[cell]![1];
  });
  const out = Uint32Array.from(indices, (cell) => remap[cell]!);
  return { positions, normals, uvs, colors, windWeights, windChannels, indices: out, vertexCount: n, triangleCount: out.length / 3 };
}

/** Keep one crossed leaf-card pair (8 vertices) in `keepEvery`, scaled by `sqrt(keepEvery)` about its centre. */
export function thinLeafCards(mesh: ProceduralTreeSubmesh, keepEvery: number): ProceduralTreeSubmesh {
  const k = Math.max(1, Math.floor(keepEvery));
  const PAIR = 8;
  if (k === 1 || mesh.vertexCount === 0) return mesh;
  if (mesh.vertexCount % PAIR !== 0) {
    // Not the generator's card layout (e.g. palm fronds mixed in): fall back to clustering at card scale.
    let minY = Infinity, maxY = -Infinity;
    for (let v = 0; v < mesh.vertexCount; v += 1) { minY = Math.min(minY, mesh.positions[v * 3 + 1]!); maxY = Math.max(maxY, mesh.positions[v * 3 + 1]!); }
    return clusterSimplifySubmesh(mesh, Math.max(0.05, (maxY - minY) / 18));
  }
  const pairs = mesh.vertexCount / PAIR;
  const kept: number[] = [];
  for (let p = 0; p < pairs; p += k) kept.push(p);
  if (kept.length === 0) return emptyLike();
  const n = kept.length * PAIR;
  const colorStride = mesh.colors.length >= mesh.vertexCount * 4 ? 4 : 3;
  const positions = new Float32Array(n * 3), normals = new Float32Array(n * 3), uvs = new Float32Array(n * 2);
  const colors = new Float32Array(n * colorStride), windWeights = new Float32Array(n), windChannels = new Float32Array(n * 4);
  const indices: number[] = [];
  const grow = Math.sqrt(k);
  kept.forEach((pair, slot) => {
    const base = pair * PAIR;
    let cx = 0, cy = 0, cz = 0;
    for (let v = 0; v < PAIR; v += 1) { cx += mesh.positions[(base + v) * 3]!; cy += mesh.positions[(base + v) * 3 + 1]!; cz += mesh.positions[(base + v) * 3 + 2]!; }
    cx /= PAIR; cy /= PAIR; cz /= PAIR;
    for (let v = 0; v < PAIR; v += 1) {
      const src = base + v, dst = slot * PAIR + v;
      positions[dst * 3] = cx + (mesh.positions[src * 3]! - cx) * grow;
      positions[dst * 3 + 1] = cy + (mesh.positions[src * 3 + 1]! - cy) * grow;
      positions[dst * 3 + 2] = cz + (mesh.positions[src * 3 + 2]! - cz) * grow;
      for (let c = 0; c < 3; c += 1) normals[dst * 3 + c] = mesh.normals[src * 3 + c]!;
      uvs[dst * 2] = mesh.uvs[src * 2]!; uvs[dst * 2 + 1] = mesh.uvs[src * 2 + 1]!;
      for (let c = 0; c < colorStride; c += 1) colors[dst * colorStride + c] = mesh.colors[src * colorStride + c]!;
      windWeights[dst] = mesh.windWeights[src] ?? 0;
      for (let c = 0; c < 4; c += 1) windChannels[dst * 4 + c] = mesh.windChannels[src * 4 + c] ?? 0;
    }
  });
  // Re-emit the source triangles of each kept pair with remapped vertex ids.
  const keptSet = new Map<number, number>(kept.map((pair, slot) => [pair, slot]));
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const a = mesh.indices[t]!, pair = Math.floor(a / PAIR);
    const slot = keptSet.get(pair);
    if (slot === undefined) continue;
    const b = mesh.indices[t + 1]!, c = mesh.indices[t + 2]!;
    if (Math.floor(b / PAIR) !== pair || Math.floor(c / PAIR) !== pair) continue;
    indices.push(slot * PAIR + (a - pair * PAIR), slot * PAIR + (b - pair * PAIR), slot * PAIR + (c - pair * PAIR));
  }
  const out = Uint32Array.from(indices);
  return { positions, normals, uvs, colors, windWeights, windChannels, indices: out, vertexCount: n, triangleCount: out.length / 3 };
}

/** LOD1 version of a procedural tree: clustered trunk and thinned, enlarged leaf cards (same bounds and colours). */
export function simplifyProceduralTreeForLod(tree: ProceduralTreeGeometry, options: TreeLodOptions = {}): ProceduralTreeGeometry {
  const cell = options.cellSize ?? Math.max(0.06, tree.bounds.height / 14);
  const trunk = clusterSimplifySubmesh(tree.trunk, cell);
  const leaves = thinLeafCards(tree.leaves, options.keepEvery ?? 3);
  return {
    ...tree,
    trunk,
    leaves,
    stats: {
      ...tree.stats,
      leafCardCount: Math.round(leaves.vertexCount / 4),
      totalVertices: trunk.vertexCount + leaves.vertexCount,
      totalTriangles: trunk.triangleCount + leaves.triangleCount
    }
  };
}
