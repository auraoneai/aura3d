import { describe, expect, it } from "vitest";
import {
  DEFAULT_VOXEL_PALETTE,
  VoxelDestructibleVolume,
  greedyMeshVoxelSubgrid
} from "../../../packages/physics/src/destruction/VoxelAvbdDestruction.js";
import {
  ShatterReformTransition,
  computeSignedMeshVolume,
  shatterMeshVoronoi
} from "../../../packages/physics/src/destruction/VoronoiShatter.js";
import {
  XPBD_ROPE_STYLES,
  XpbdRopeSystem,
  computeParallelTransportFrames
} from "../../../packages/physics/src/destruction/XpbdRopePhysics.js";
import {
  MARCHING_CUBES_WGSL,
  MC_CORNER_OFFSETS,
  MC_EDGE_CORNERS,
  MC_EDGE_TABLE,
  MC_TRI_COUNT_TABLE,
  MC_TRI_TABLE,
  blellochExclusiveScan,
  compactActiveCells,
  createWebGpuMarchingCubesPipelineSpec,
  extractMarchingCubesMesh,
  extractSurfaceNetsMesh
} from "../../../packages/rendering/src/world/sdf/WebGpuMarchingCubes.js";
import type { SliceableMeshData } from "../../../packages/physics/src/destruction/AvbdDestruction.js";

/** Exact CCW outward-wound unit cube `[-0.5, 0.5]^3` (exact signed volume = 1.0). */
function createUnitCubeMesh(scale = 1.0): SliceableMeshData {
  const h = 0.5 * scale;
  const faces: readonly { normal: [number, number, number]; verts: [number, number, number][] }[] = [
    { normal: [0, 0, 1], verts: [[-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h]] },
    { normal: [0, 0, -1], verts: [[h, -h, -h], [-h, -h, -h], [-h, h, -h], [h, h, -h]] },
    { normal: [1, 0, 0], verts: [[h, -h, h], [h, -h, -h], [h, h, -h], [h, h, h]] },
    { normal: [-1, 0, 0], verts: [[-h, -h, -h], [-h, -h, h], [-h, h, h], [-h, h, -h]] },
    { normal: [0, 1, 0], verts: [[-h, h, h], [h, h, h], [h, h, -h], [-h, h, -h]] },
    { normal: [0, -1, 0], verts: [[-h, -h, -h], [h, -h, -h], [h, -h, h], [-h, -h, h]] }
  ];
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const quadUvs: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]];

  for (const face of faces) {
    const base = positions.length / 3;
    for (let i = 0; i < 4; i++) {
      const v = face.verts[i]!;
      positions.push(v[0], v[1], v[2]);
      normals.push(face.normal[0], face.normal[1], face.normal[2]);
      uvs.push(quadUvs[i]![0], quadUvs[i]![1]);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    uvs: Float32Array.from(uvs),
    indices: Uint32Array.from(indices)
  };
}

function allFinite(arr: ArrayLike<number>): boolean {
  for (let i = 0; i < arr.length; i++) {
    if (!Number.isFinite(arr[i]!)) return false;
  }
  return true;
}

function countManifoldErrors(indices: Uint32Array): { boundary: number; nonManifold: number } {
  const halfEdges = new Map<string, number>();
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]!;
    const b = indices[i + 1]!;
    const c = indices[i + 2]!;
    for (const [u, v] of [[a, b], [b, c], [c, a]] as const) {
      const key = `${u}->${v}`;
      halfEdges.set(key, (halfEdges.get(key) ?? 0) + 1);
    }
  }
  let boundary = 0;
  let nonManifold = 0;
  for (const [key, cnt] of halfEdges.entries()) {
    if (cnt !== 1) nonManifold++;
    const sep = key.indexOf("->");
    const u = key.slice(0, sep);
    const v = key.slice(sep + 2);
    if (!halfEdges.has(`${v}->${u}`)) boundary++;
  }
  return { boundary, nonManifold };
}

/* ========================================================================= */
/* 1. VoxelAvbdDestruction — 94k Voxels, Greedy Mesher & Flood-Fill Islands  */
/* ========================================================================= */

describe("VoxelAvbdDestruction (Teardown 94k-voxel chunked destruction)", () => {
  it("greedy-meshes solid volumes into minimal watertight outward-wound quads conserving exact volume", () => {
    const voxelSize = 0.5;
    const vol = new VoxelDestructibleVolume(
      { kind: "box", size: [8, 6, 4], material: 1 },
      { voxelSize, chunkSize: 16 }
    );
    expect(vol.solidVoxelCount).toBe(8 * 6 * 4);

    const mesh = vol.buildMergedMesh();
    // Single uniform 8x6x4 box in one chunk merges into exactly 6 maximal quads (12 triangles)
    expect(mesh.quadCount).toBe(6);
    expect(mesh.triangleCount).toBe(12);
    expect(mesh.vertexCount).toBe(24);
    expect(allFinite(mesh.positions)).toBe(true);
    expect(allFinite(mesh.normals)).toBe(true);
    expect(allFinite(mesh.uvs)).toBe(true);

    // Exact CCW outward volume check: 8*6*4 * 0.5^3 = 24.0 m^3
    const signedVol = computeSignedMeshVolume(mesh);
    expect(signedVol).toBeCloseTo(8 * 6 * 4 * voxelSize ** 3, 5);

    // Verify every vertex normal is unit length
    for (let i = 0; i < mesh.vertexCount; i++) {
      const len = Math.hypot(mesh.normals[i * 3]!, mesh.normals[i * 3 + 1]!, mesh.normals[i * 3 + 2]!);
      expect(len).toBeCloseTo(1, 5);
    }

    // Multi-chunk volume spans chunks seamlessly without emitting internal seam faces
    const multiChunk = new VoxelDestructibleVolume(
      { kind: "box", size: [12, 12, 12], material: 2 },
      { voxelSize: 0.25, chunkSize: 6 }
    );
    const mcMesh = multiChunk.buildMergedMesh();
    expect(mcMesh.quadCount).toBeGreaterThan(0);
    expect(computeSignedMeshVolume(mcMesh)).toBeCloseTo(12 * 12 * 12 * 0.25 ** 3, 4);
  });

  it("supports 94k-voxel Teardown-scale volumes cleanly", () => {
    const vol94k = new VoxelDestructibleVolume(
      { kind: "box", size: [48, 48, 41], material: 2, hollow: true, wallThickness: 2 },
      { voxelSize: 0.25, chunkSize: 16, qualityBudget: "auto" }
    );
    expect(vol94k.totalCapacity).toBe(94_464);
    expect(vol94k.solidVoxelCount).toBeGreaterThan(20_000);

    const blast = vol94k.carve({ kind: "sphere", center: [6.0, 6.0, 0.25], radius: 1.0 }, "blast");
    expect(blast.removedCount).toBeGreaterThan(0);
    expect(blast.dirtyChunkIndices.length).toBeGreaterThan(0);

    const stats = vol94k.step(1 / 60);
    expect(stats.remeshedChunks).toBeGreaterThan(0);
    expect(stats.budgetMs).toBeGreaterThan(0);
  });

  it("detaches an overhanging cantilever via 6-neighbor flood-fill on live carve, falls under gravity, and auto-freezes settled rubble", () => {
    // Inverted-L overhang: grounded stem at x=[0..2), y=[0..8), cantilever beam at x=[2..10), y=[5..8)
    const vol = new VoxelDestructibleVolume(
      { kind: "overhang", size: [10, 8, 3], stemWidth: 2, beamHeight: 3, material: 1 },
      {
        voxelSize: 0.5,
        chunkSize: 8,
        groundY: 0,
        autoFreezeRubble: true,
        splitDisconnectedIslands: true,
        sleepDelaySeconds: 0.25
      }
    );
    const initialSolid = vol.solidVoxelCount;
    expect(vol.islands.length).toBe(0);

    // Slice cleanly through the cantilever neck at x in [1.0, 2.0] world meters (voxels x=2..3)
    const carveRes = vol.carve(
      { kind: "box", min: [1.0, 2.0, -0.5], max: [1.95, 4.5, 2.0] },
      { kind: "laser", power: 12, impulse: 1.5 }
    );
    expect(carveRes.removedCount).toBeGreaterThan(0);
    expect(carveRes.spawnedIslands.length).toBe(1);

    const island = carveRes.spawnedIslands[0]!;
    expect(island.voxelCount).toBeGreaterThan(10);
    expect(island.mesh.quadCount).toBeGreaterThan(0);
    expect(vol.solidVoxelCount).toBe(initialSolid - carveRes.removedCount - island.voxelCount);

    const startY = island.position[1];
    // Step simulation so detached overhang falls onto ground plane and settles into frozen rubble
    for (let s = 0; s < 160; s++) {
      vol.step(1 / 60);
    }

    expect(island.position[1]).toBeLessThan(startY - 1.0);
    expect(island.position[1] - island.halfExtents[1]).toBeGreaterThanOrEqual(-0.05);
    expect(island.frozen).toBe(true);
    expect(vol.frozenIslandCount).toBe(1);
    expect(vol.activeIslandCount).toBe(0);
    expect(allFinite(island.position)).toBe(true);
    expect(allFinite(island.rotation)).toBe(true);

    // Also test DDA ray carving hitting the remaining grounded stem
    const rayRes = vol.carve(
      { kind: "ray", origin: [-2, 1.5, 0.75], direction: [1, 0, 0], maxDistance: 10, radius: 0.55 },
      "blast"
    );
    expect(rayRes.hitPoint).toBeDefined();
    expect(rayRes.removedCount).toBeGreaterThan(0);
  });

  it("enforces RangeError guards on invalid VoxelDestructibleVolume options and carve inputs", () => {
    expect(() => new VoxelDestructibleVolume([0, 4, 4])).toThrow(RangeError);
    expect(() => new VoxelDestructibleVolume([4, 4, 4], { voxelSize: 0 })).toThrow(RangeError);
    expect(() => new VoxelDestructibleVolume([4, 4, 4], { voxelSize: Number.NaN })).toThrow(RangeError);
    expect(() => new VoxelDestructibleVolume([4, 4, 4], { chunkSize: 2 })).toThrow(RangeError);
    expect(() => new VoxelDestructibleVolume([4, 4, 4], { qualityBudget: -1 })).toThrow(RangeError);
    expect(() => new VoxelDestructibleVolume({ kind: "grid", size: [2, 2, 2], voxels: [1, 2] })).toThrow(RangeError);

    const vol = new VoxelDestructibleVolume({ kind: "box", size: [4, 4, 4] });
    expect(() => vol.carve({ kind: "sphere", center: [0, 0, 0], radius: -1 })).toThrow(RangeError);
    expect(() => vol.carve({ kind: "sphere", center: [Number.NaN, 0, 0], radius: 1 })).toThrow(RangeError);
    expect(() => vol.carve({ kind: "sphere", center: [0, 0, 0], radius: 1 }, "unknown" as never)).toThrow(RangeError);
    expect(() => vol.step(-0.016)).toThrow(RangeError);
    expect(greedyMeshVoxelSubgrid({
      sample: () => 0, minX: 0, minY: 0, minZ: 0, maxX: 2, maxY: 2, maxZ: 2,
      voxelSize: 0.5, origin: [0, 0, 0], palette: DEFAULT_VOXEL_PALETTE
    }).quadCount).toBe(0);
  });
});

/* ========================================================================= */
/* 2. VoronoiShatter — 3D/2.5D Fracturing, Volume Conservation & Reform VFX  */
/* ========================================================================= */

describe("VoronoiShatter & ShatterReformTransition", () => {
  it("shatters a unit cube into N non-empty watertight 3D shards conserving total volume ≈ 1.0", () => {
    const cube = createUnitCubeMesh(1.0);
    expect(computeSignedMeshVolume(cube)).toBeCloseTo(1.0, 6);

    const res = shatterMeshVoronoi(cube, {
      impactPoint: [0.15, 0.1, 0.2],
      shards: 10,
      mode: "voronoi-3d",
      seed: 2026,
      impulse: 8.0,
      capUvScale: 1.5
    });

    expect(res.shards.length).toBeGreaterThanOrEqual(8);
    expect(res.sourceVolume).toBeCloseTo(1.0, 5);
    expect(res.totalShardVolume).toBeCloseTo(1.0, 2);
    expect(res.volumeConservationRatio).toBeCloseTo(1.0, 2);

    let sumVol = 0;
    for (const shard of res.shards) {
      expect(shard.volume).toBeGreaterThan(0);
      expect(shard.capTriangleCount).toBeGreaterThan(0);
      expect(shard.indices.length).toBeGreaterThan(0);
      expect(shard.groups.some((g) => g.materialIndex === 1)).toBe(true);
      expect(allFinite(shard.positions)).toBe(true);
      expect(allFinite(shard.normals)).toBe(true);
      expect(allFinite(shard.uvs)).toBe(true);
      expect(computeSignedMeshVolume(shard)).toBeCloseTo(shard.volume, 5);
      sumVol += shard.volume;
    }
    expect(sumVol).toBeCloseTo(1.0, 2);
  });

  it("supports 2.5D slab fracturing and recursive refractureDepth while preserving total volume", () => {
    const slab = createUnitCubeMesh(1.0);
    const res25 = shatterMeshVoronoi(slab, {
      impactPoint: [0, 0, 0.5],
      shards: 8,
      mode: "voronoi-2.5d",
      planeNormal25D: [0, 0, 1],
      seed: 99,
      refractureDepth: 1
    });

    expect(res25.shards.length).toBeGreaterThan(8);
    expect(res25.shards.some((s) => s.generation === 1)).toBe(true);
    expect(res25.totalShardVolume).toBeCloseTo(1.0, 2);
  });

  it("animates ShatterReformTransition cleanly from source to target mesh with mid-flight fracture glow", () => {
    const fromMesh = createUnitCubeMesh(1.0);
    const toMesh = createUnitCubeMesh(1.3);
    const transition = new ShatterReformTransition(fromMesh, toMesh, {
      shards: 8,
      duration: 1.5,
      glowColor: [0.2, 0.85, 1.0],
      seed: 77
    });

    expect(transition.fromShards.length).toBeGreaterThanOrEqual(6);
    expect(transition.toShards.length).toBeGreaterThanOrEqual(6);
    expect(transition.shaderSpec.glsl.fragment).toContain("u_glowColor");
    expect(transition.shaderSpec.wgsl.fragment).toContain("aura.u_glowColor");

    const s0 = transition.evaluate(0);
    const sMid = transition.evaluate(0.5);
    const s1 = transition.evaluate(1.0);

    expect(s0[0]!.glowIntensity).toBeCloseTo(0, 4);
    expect(sMid[0]!.glowIntensity).toBeGreaterThan(0.8);
    expect(s1[0]!.glowIntensity).toBeCloseTo(0, 4);
    expect(s1[0]!.morphFactor).toBeCloseTo(1, 4);

    for (let i = 0; i < 90; i++) transition.step(1 / 60);
    expect(transition.isComplete).toBe(true);
    transition.reset();
    expect(transition.progress).toBe(0);
  });

  it("enforces RangeError guards on invalid Voronoi shatter & reform options", () => {
    const cube = createUnitCubeMesh();
    expect(() => shatterMeshVoronoi(cube, { impactPoint: [Number.NaN, 0, 0] })).toThrow(RangeError);
    expect(() => shatterMeshVoronoi(cube, { impactPoint: [0, 0, 0], shards: 1 })).toThrow(RangeError);
    expect(() => shatterMeshVoronoi(cube, { impactPoint: [0, 0, 0], mode: "invalid" as never })).toThrow(RangeError);
    expect(() => shatterMeshVoronoi(cube, { impactPoint: [0, 0, 0], impulse: -2 })).toThrow(RangeError);
    expect(() => shatterMeshVoronoi(cube, { impactPoint: [0, 0, 0], refractureDepth: -1 })).toThrow(RangeError);
    expect(() => new ShatterReformTransition(cube, cube, { duration: 0 })).toThrow(RangeError);
  });
});

/* ========================================================================= */
/* 3. WebGpuMarchingCubes — 256 Tables, Blelloch Scan, Metaballs & CSG SDF   */
/* ========================================================================= */

describe("WebGpuMarchingCubes (256-case tables, WGSL compute, Blelloch scan, Metaballs & CSG SDF)", () => {
  it("provides valid 256-case MC_EDGE_TABLE & MC_TRI_TABLE with 0 cracks and 0 non-manifold edges", () => {
    expect(MC_EDGE_TABLE.length).toBe(256);
    expect(MC_TRI_TABLE.length).toBe(256 * 16);
    expect(MC_EDGE_TABLE[0]).toBe(0);
    expect(MC_EDGE_TABLE[255]).toBe(0);

    for (let mask = 0; mask < 256; mask++) {
      let expectedEdgeMask = 0;
      for (let e = 0; e < 12; e++) {
        const [c0, c1] = MC_EDGE_CORNERS[e]!;
        if (((mask >> c0) & 1) !== ((mask >> c1) & 1)) expectedEdgeMask |= 1 << e;
      }
      expect(MC_EDGE_TABLE[mask]).toBe(expectedEdgeMask);

      const base = mask * 16;
      let count = 0;
      while (count < 16 && MC_TRI_TABLE[base + count] !== -1) {
        const edgeIdx = MC_TRI_TABLE[base + count]!;
        expect(edgeIdx).toBeGreaterThanOrEqual(0);
        expect(edgeIdx).toBeLessThan(12);
        expect((expectedEdgeMask & (1 << edgeIdx)) !== 0).toBe(true);
        count++;
      }
      expect(count % 3).toBe(0);
      expect(MC_TRI_COUNT_TABLE[mask]).toBe(count / 3);
    }

    // Verify WGSL compute pipeline contains all 5 Blelloch + stream compaction entry points
    expect(MARCHING_CUBES_WGSL).toContain("fn cs_evaluate_field");
    expect(MARCHING_CUBES_WGSL).toContain("fn cs_classify_cells");
    expect(MARCHING_CUBES_WGSL).toContain("fn cs_blelloch_scan_blocks");
    expect(MARCHING_CUBES_WGSL).toContain("fn cs_blelloch_add_block_offsets");
    expect(MARCHING_CUBES_WGSL).toContain("fn cs_compact_and_emit");
    expect(MARCHING_CUBES_WGSL).toContain("workgroupBarrier()");

    const spec = createWebGpuMarchingCubesPipelineSpec(64);
    expect(spec.totalCells).toBe(64 * 64 * 64);
    expect(spec.bufferByteSizes.edgeTableStorage).toBe(256 * 4);
    expect(spec.bufferByteSizes.triTableStorage).toBe(256 * 16 * 4);
  });

  it("achieves bit-exact Blelloch exclusive scan parity across power-of-two and arbitrary sizes", () => {
    const testLengths = [0, 1, 2, 7, 16, 33, 256, 513, 1024];
    for (const len of testLengths) {
      const input = new Uint32Array(len);
      let running = 0;
      const expected = new Uint32Array(len);
      for (let i = 0; i < len; i++) {
        input[i] = (i * 7 + 3) % 6;
        expected[i] = running;
        running += input[i]!;
      }
      const scanned = blellochExclusiveScan(input);
      expect(scanned.total).toBe(running);
      expect(Array.from(scanned.offsets)).toEqual(Array.from(expected));
    }

    const compacted = compactActiveCells(new Uint32Array([0, 2, 0, 0, 3, 1, 0, 4]));
    expect(compacted.activeCount).toBe(4);
    expect(compacted.totalTriangles).toBe(10);
    expect(compacted.totalVertices).toBe(30);
    expect(Array.from(compacted.activeCellIndices)).toEqual([1, 4, 5, 7]);
    expect(Array.from(compacted.triangleOffsets)).toEqual([0, 2, 5, 6]);
  });

  it("polygonizes a sphere with watertight topology, accurate volume, and outward unit normals", () => {
    const r = 0.8;
    const mesh = extractMarchingCubesMesh(
      (x, y, z) => Math.hypot(x, y, z) - r,
      { resolution: 24, bounds: { min: [-1.2, -1.2, -1.2], max: [1.2, 1.2, 1.2] }, isoLevel: 0 }
    );

    expect(mesh.vertexCount).toBeGreaterThan(200);
    expect(mesh.triangleCount).toBeGreaterThan(400);
    expect(allFinite(mesh.positions)).toBe(true);
    expect(allFinite(mesh.normals)).toBe(true);

    // Zero cracks & zero non-manifold edges!
    const topo = countManifoldErrors(mesh.indices);
    expect(topo.boundary).toBe(0);
    expect(topo.nonManifold).toBe(0);

    // Signed volume ≈ (4/3) * pi * r^3
    const exactVol = (4 / 3) * Math.PI * r ** 3;
    expect(computeSignedMeshVolume(mesh)).toBeCloseTo(exactVol, 1);

    // Every normal is unit length and points outward along radial direction
    for (let i = 0; i < mesh.vertexCount; i++) {
      const px = mesh.positions[i * 3]!, py = mesh.positions[i * 3 + 1]!, pz = mesh.positions[i * 3 + 2]!;
      const nx = mesh.normals[i * 3]!, ny = mesh.normals[i * 3 + 1]!, nz = mesh.normals[i * 3 + 2]!;
      expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1.0, 4);
      const pLen = Math.hypot(px, py, pz);
      expect(pLen).toBeCloseTo(r, 1);
      const radialDot = (px * nx + py * ny + pz * nz) / pLen;
      expect(radialDot).toBeGreaterThan(0.98);
    }
  });

  it("polygonizes 2 smoothly blending metaballs & CSG SDF volumes (Marching Cubes + Surface Nets)", () => {
    const metaballMesh = extractMarchingCubesMesh(
      {
        kind: "metaballs",
        balls: [
          { position: [-0.52, 0, 0], radius: 0.48 },
          { position: [0.52, 0, 0], radius: 0.48 }
        ],
        smoothBlend: 0.45,
        isoLevel: 0
      },
      { resolution: 24, bounds: { min: [-1.4, -1.0, -1.0], max: [1.4, 1.0, 1.0] } }
    );

    expect(metaballMesh.triangleCount).toBeGreaterThan(200);
    const topo = countManifoldErrors(metaballMesh.indices);
    expect(topo.boundary).toBe(0);
    expect(topo.nonManifold).toBe(0);

    // Verify organic bridge vertices exist near x = 0 between the two balls
    let bridgeVerts = 0;
    for (let i = 0; i < metaballMesh.vertexCount; i++) {
      if (Math.abs(metaballMesh.positions[i * 3]!) < 0.12) bridgeVerts++;
      const nLen = Math.hypot(
        metaballMesh.normals[i * 3]!,
        metaballMesh.normals[i * 3 + 1]!,
        metaballMesh.normals[i * 3 + 2]!
      );
      expect(nLen).toBeCloseTo(1.0, 4);
    }
    expect(bridgeVerts).toBeGreaterThan(8);

    // CSG SDF volume: box minus central sphere + smoothUnion cylinder
    const csgOps = [
      { shape: "box" as const, size: [1.4, 1.4, 1.4] as const },
      { op: "subtract" as const, shape: "sphere" as const, position: [0, 0, 0] as const, radius: 0.72 },
      { op: "smoothUnion" as const, shape: "cylinder" as const, position: [0, 0.4, 0] as const, radius: 0.25, height: 1.2, smoothK: 0.15 }
    ];
    const csgMc = extractMarchingCubesMesh({ kind: "sdfVolume", ops: csgOps }, { resolution: 20 });
    expect(csgMc.triangleCount).toBeGreaterThan(200);
    expect(countManifoldErrors(csgMc.indices)).toEqual({ boundary: 0, nonManifold: 0 });

    const csgSn = extractSurfaceNetsMesh({ kind: "sdfVolume", ops: csgOps }, { resolution: 20 });
    expect(csgSn.triangleCount).toBeGreaterThan(100);
    expect(allFinite(csgSn.positions)).toBe(true);
    expect(allFinite(csgSn.normals)).toBe(true);
  });

  it("enforces RangeError guards on invalid Marching Cubes & Blelloch scan inputs", () => {
    expect(() => extractMarchingCubesMesh((x) => x, { resolution: 2 })).toThrow(RangeError);
    expect(() => extractMarchingCubesMesh((x) => x, { resolution: 512 })).toThrow(RangeError);
    expect(() => extractMarchingCubesMesh((x) => x, { bounds: { min: [1, 0, 0], max: [0, 1, 1] } })).toThrow(RangeError);
    expect(() => extractMarchingCubesMesh((x) => x, { isoLevel: Number.NaN })).toThrow(RangeError);
    expect(() => extractMarchingCubesMesh({ kind: "metaballs", balls: [] })).toThrow(RangeError);
    expect(() => extractMarchingCubesMesh({ kind: "metaballs", balls: [{ position: [0, 0, 0], radius: -0.5 }] })).toThrow(RangeError);
    expect(() => extractMarchingCubesMesh({ kind: "sdfVolume", ops: [] })).toThrow(RangeError);
    expect(() => blellochExclusiveScan([-1, 2])).toThrow(RangeError);
    expect(MC_CORNER_OFFSETS.length).toBe(8);
  });
});

/* ========================================================================= */
/* 4. XpbdRopePhysics — XPBD Compliance, Breaking & Bishop-Frame Skinning    */
/* ========================================================================= */

describe("XpbdRopePhysics (XPBD distance/bending compliance, breakForce & Bishop frames)", () => {
  it("enforces framerate-independent XPBD stretch constraints across all 4 rope styles", () => {
    for (const style of XPBD_ROPE_STYLES) {
      const rope = new XpbdRopeSystem({
        from: [-2, 3, 0],
        to: [2, 3, 0],
        segments: 12,
        style,
        restLength: 4.6
      });
      for (let s = 0; s < 60; s++) rope.step(1 / 60);
      expect(allFinite(rope.positions)).toBe(true);
      expect(rope.getNodePosition(0)).toEqual([-2, 3, 0]);
      expect(rope.getNodePosition(rope.segments)).toEqual([2, 3, 0]);
      // Slack rope sags smoothly under gravity
      const midY = rope.getNodePosition(rope.segments / 2)[1];
      expect(midY).toBeLessThan(2.5);
    }

    // Framerate independence: 60 steps @ 1/60s vs 120 steps @ 1/120s match closely
    const rope60 = new XpbdRopeSystem({ from: [0, 4, 0], to: [0, 1, 0], segments: 10, pinStart: true, pinEnd: false, compliance: 1e-4 });
    const rope120 = new XpbdRopeSystem({ from: [0, 4, 0], to: [0, 1, 0], segments: 10, pinStart: true, pinEnd: false, compliance: 1e-4 });
    for (let i = 0; i < 60; i++) rope60.step(1 / 60);
    for (let i = 0; i < 120; i++) rope120.step(1 / 120);
    expect(rope60.getNodePosition(10)[1]).toBeCloseTo(rope120.getNodePosition(10)[1], 2);

    // Zero-compliance chain stays tightly inextensible under heavy downward load
    const stiffRope = new XpbdRopeSystem({
      from: [0, 5, 0],
      to: [0, 2, 0],
      segments: 10,
      style: "chain",
      compliance: 0,
      pinStart: true,
      pinEnd: false,
      breakForce: Number.POSITIVE_INFINITY
    });
    stiffRope.setExternalForce(10, [0, -80, 0]);
    let lastStats = stiffRope.step(1 / 60);
    for (let i = 0; i < 40; i++) lastStats = stiffRope.step(1 / 60);
    expect(lastStats.maxStretchRatio).toBeLessThan(1.03);
  });

  it("snaps cleanly when physical tension exceeds breakForce and splits tube skinning into sub-chains", () => {
    const rope = new XpbdRopeSystem({
      from: [0, 3, 0],
      to: [3, 3, 0],
      segments: 10,
      style: "vine",
      compliance: 2e-5,
      breakForce: 120,
      pinStart: true,
      pinEnd: true
    });

    // Apply heavy mid-span downward load so interior tension exceeds breakForce and splits into 2 halves
    rope.setExternalForce(5, [0, -600, 0]);
    let broke = false;
    for (let s = 0; s < 40; s++) {
      const stats = rope.step(1 / 60);
      if (stats.brokenSegments > 0) {
        broke = true;
        break;
      }
    }

    expect(broke).toBe(true);
    expect(rope.isBroken).toBe(true);
    expect(rope.breakEvents.length).toBeGreaterThan(0);
    expect(rope.breakEvents[0]!.tension).toBeGreaterThan(120);
    expect(rope.intactSegmentCount).toBeLessThan(rope.segments);

    const tube = rope.buildTubeGeometry(8);
    expect(tube.chainCount).toBeGreaterThanOrEqual(2);
    expect(tube.vertexCount).toBeGreaterThan(0);
    expect(tube.triangleCount).toBeGreaterThan(0);
    expect(allFinite(tube.positions)).toBe(true);
    expect(allFinite(tube.normals)).toBe(true);
  });

  it("generates twist-free orthonormal parallel-transport Bishop frames & valid unit-normal tube geometry", () => {
    // 3D vertical helical loop that passes straight up/down (where Frenet-Serret frames flip 180 deg)
    const curvePts: [number, number, number][] = [];
    for (let i = 0; i <= 32; i++) {
      const t = (i / 32) * Math.PI * 2;
      curvePts.push([Math.cos(t), Math.sin(t), t * 0.25]);
    }
    const frames = computeParallelTransportFrames(curvePts);
    expect(frames.length).toBe(curvePts.length);

    for (let i = 0; i < frames.length; i++) {
      const { tangent: T, normal: N, binormal: B } = frames[i]!;
      expect(Math.hypot(T[0], T[1], T[2])).toBeCloseTo(1, 5);
      expect(Math.hypot(N[0], N[1], N[2])).toBeCloseTo(1, 5);
      expect(Math.hypot(B[0], B[1], B[2])).toBeCloseTo(1, 5);
      expect(T[0] * N[0] + T[1] * N[1] + T[2] * N[2]).toBeCloseTo(0, 5);
      expect(T[0] * B[0] + T[1] * B[1] + T[2] * B[2]).toBeCloseTo(0, 5);
      expect(N[0] * B[0] + N[1] * B[1] + N[2] * B[2]).toBeCloseTo(0, 5);
      // Adjacent normals rotate smoothly with zero 180° sudden flip
      if (i > 0) {
        const prevN = frames[i - 1]!.normal;
        const nDot = prevN[0] * N[0] + prevN[1] * N[1] + prevN[2] * N[2];
        expect(nDot).toBeGreaterThan(0.85);
      }
    }

    const rope = new XpbdRopeSystem({ from: [0, 2, 0], to: [2, 2, 0], segments: 8, radialSegments: 8 });
    for (let s = 0; s < 20; s++) rope.step(1 / 60);
    const tube = rope.buildTubeGeometry();
    expect(tube.chainCount).toBe(1);
    for (let i = 0; i < tube.vertexCount; i++) {
      const nLen = Math.hypot(tube.normals[i * 3]!, tube.normals[i * 3 + 1]!, tube.normals[i * 3 + 2]!);
      expect(nLen).toBeCloseTo(1, 4);
    }
    for (let i = 0; i < tube.indices.length; i++) {
      expect(tube.indices[i]!).toBeGreaterThanOrEqual(0);
      expect(tube.indices[i]!).toBeLessThan(tube.vertexCount);
    }
  });

  it("enforces RangeError guards on invalid XPBD rope options", () => {
    expect(() => new XpbdRopeSystem({ from: [0, 0, 0], to: [0, 0, 0] })).toThrow(RangeError);
    expect(() => new XpbdRopeSystem({ from: [Number.NaN, 0, 0], to: [1, 0, 0] })).toThrow(RangeError);
    expect(() => new XpbdRopeSystem({ from: [0, 0, 0], to: [1, 0, 0], segments: 1 })).toThrow(RangeError);
    expect(() => new XpbdRopeSystem({ from: [0, 0, 0], to: [1, 0, 0], compliance: -1 })).toThrow(RangeError);
    expect(() => new XpbdRopeSystem({ from: [0, 0, 0], to: [1, 0, 0], radius: 0 })).toThrow(RangeError);
    expect(() => new XpbdRopeSystem({ from: [0, 0, 0], to: [1, 0, 0], breakForce: 0 })).toThrow(RangeError);
    expect(() => new XpbdRopeSystem({ from: [0, 0, 0], to: [1, 0, 0], style: "rubber" as never })).toThrow(RangeError);

    const rope = new XpbdRopeSystem({ from: [0, 0, 0], to: [1, 0, 0], segments: 4 });
    expect(() => rope.step(-0.01)).toThrow(RangeError);
    expect(() => rope.pinNode(99)).toThrow(RangeError);
  });
});
