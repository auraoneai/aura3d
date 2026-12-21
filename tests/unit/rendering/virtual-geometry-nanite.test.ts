import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import * as VirtualGeometryMod from "../../../packages/rendering/src/virtualgeometry/VirtualGeometryMeshlets.js";
import * as VirtualGeometryNodesMod from "../../../packages/engine/src/agent-api/packs/virtualGeometry.js";

const {
  CLUSTER_DAG_CULL_WGSL,
  GPU_CLUSTER_STRIDE_FLOATS,
  HIZ_BUILD_4MIP_WGSL,
  HIZ_MIPS_PER_PASS,
  INDIRECT_DRAW_BUCKET_COUNT,
  MESHLET_MAX_TRIANGLES,
  MESHLET_MAX_VERTICES,
  MICRO_INDEX_STRIDE_BYTES,
  QUANTIZED_VERTEX_STRIDE_BYTES,
  QUANTIZED_VERTEX_STRIDE_WORDS,
  VIRTUAL_GEOMETRY_GLSL_FRAG,
  VIRTUAL_GEOMETRY_GLSL_VERT,
  VIRTUAL_GEOMETRY_MAX_STORAGE_BUFFERS,
  buildClusterLodDag,
  buildHiZPyramid4Mip,
  buildMeshlets,
  buildWebGl2MultiDrawBatches,
  computeClusterProjectedErrorPx,
  computeMeshletNormalCone,
  isMeshletConeCulled,
  packClusterBoundsTexture,
  sampleHiZRectDepth,
  selectClusterDagCut,
  unpackQuantizedMeshletVertex
} = VirtualGeometryMod;

// Provide Pillar 1 rendering exports via `@aura3d/rendering` for testing `virtualGeometry.ts` before WP-18 barrel wiring
vi.mock("@aura3d/rendering", async () => {
  const mod = await import("../../../packages/rendering/src/virtualgeometry/VirtualGeometryMeshlets.js");
  return { ...mod };
});

function findGlslangValidator(): string | null {
  try {
    const bin = execFileSync("which", ["glslangValidator"], { encoding: "utf8" }).trim();
    return bin || null;
  } catch {
    return null;
  }
}

const GLSLANG = findGlslangValidator();

function validateGlslStage(source: string, stage: "vert" | "frag", label: string): void {
  expect(source, `${label}: missing #version 300 es`).toContain("#version 300 es");
  expect(source, `${label}: missing void main()`).toMatch(/void\s+main\s*\(\s*\)/);
  if (!GLSLANG) return;
  const dir = mkdtempSync(join(tmpdir(), "aura3d-nanite-glsl-"));
  const filePath = join(dir, `${label}.${stage}`);
  try {
    writeFileSync(filePath, source, "utf8");
    execFileSync(GLSLANG, ["-S", stage, filePath], { encoding: "utf8", stdio: "pipe" });
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; message?: string };
    throw new Error(`glslangValidator failed for ${label}.${stage}:\n${err.stdout ?? ""}\n${err.stderr ?? ""}\n${err.message ?? ""}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function assertBalancedDelimiters(source: string, label: string): void {
  let braces = 0, parens = 0;
  for (const ch of source) {
    if (ch === "{") braces += 1;
    else if (ch === "}") braces -= 1;
    else if (ch === "(") parens += 1;
    else if (ch === ")") parens -= 1;
    expect(braces, `${label}: negative brace depth`).toBeGreaterThanOrEqual(0);
    expect(parens, `${label}: negative paren depth`).toBeGreaterThanOrEqual(0);
  }
  expect(braces, `${label}: unbalanced braces`).toBe(0);
  expect(parens, `${label}: unbalanced parens`).toBe(0);
}

function countWgslStorageBuffers(source: string): number {
  const matches = source.match(/var<\s*storage\b/g);
  return matches ? matches.length : 0;
}

/** Build a deterministic subdivided terrain grid facing +Z with gentle sinusoidal relief. */
function makeSubdividedGrid(cellsX: number, cellsY: number, size = 10, relief = 0.35, buckets = 1) {
  const cols = cellsX + 1, rows = cellsY + 1;
  const positions = new Float32Array(cols * rows * 3);
  const uvs = new Float32Array(cols * rows * 2);
  for (let y = 0; y < rows; y += 1) {
    const v = y / cellsY;
    for (let x = 0; x < cols; x += 1) {
      const u = x / cellsX;
      const idx = y * cols + x;
      const px = (u - 0.5) * size;
      const py = (v - 0.5) * size;
      const pz = relief * Math.sin(u * Math.PI * 3) * Math.cos(v * Math.PI * 2);
      positions[idx * 3] = px;
      positions[idx * 3 + 1] = py;
      positions[idx * 3 + 2] = pz;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;
    }
  }
  const triCount = cellsX * cellsY * 2;
  const indices = new Uint32Array(triCount * 3);
  const materialIds = new Uint32Array(triCount);
  let t = 0;
  for (let y = 0; y < cellsY; y += 1) {
    for (let x = 0; x < cellsX; x += 1) {
      const i00 = y * cols + x, i10 = i00 + 1, i01 = i00 + cols, i11 = i01 + 1;
      const mat = ((Math.floor((x * buckets) / cellsX) + Math.floor((y * buckets) / cellsY)) % buckets) >>> 0;
      indices[t * 3] = i00; indices[t * 3 + 1] = i10; indices[t * 3 + 2] = i11; materialIds[t] = mat; t += 1;
      indices[t * 3] = i00; indices[t * 3 + 1] = i11; indices[t * 3 + 2] = i01; materialIds[t] = mat; t += 1;
    }
  }
  return { positions, uvs, indices, materialIds };
}

/** Build a closed outward-facing UV sphere centered at the origin. */
function makeUvSphere(segLon: number, segLat: number, radius = 3) {
  const cols = segLon + 1, rows = segLat + 1;
  const positions = new Float32Array(cols * rows * 3);
  const normals = new Float32Array(cols * rows * 3);
  const uvs = new Float32Array(cols * rows * 2);
  for (let lat = 0; lat <= segLat; lat += 1) {
    const v = lat / segLat;
    const theta = v * Math.PI;
    const sinT = Math.sin(theta), cosT = Math.cos(theta);
    for (let lon = 0; lon <= segLon; lon += 1) {
      const u = lon / segLon;
      const phi = u * Math.PI * 2;
      const nx = sinT * Math.cos(phi), ny = cosT, nz = sinT * Math.sin(phi);
      const idx = lat * cols + lon;
      positions[idx * 3] = nx * radius; positions[idx * 3 + 1] = ny * radius; positions[idx * 3 + 2] = nz * radius;
      normals[idx * 3] = nx; normals[idx * 3 + 1] = ny; normals[idx * 3 + 2] = nz;
      uvs[idx * 2] = u; uvs[idx * 2 + 1] = v;
    }
  }
  const idxList: number[] = [];
  for (let lat = 0; lat < segLat; lat += 1) {
    for (let lon = 0; lon < segLon; lon += 1) {
      const a = lat * cols + lon, b = a + 1, c = a + cols, d = c + 1;
      if (lat > 0) idxList.push(a, b, d);
      if (lat < segLat - 1) idxList.push(a, d, c);
    }
  }
  return { positions, normals, uvs, indices: Uint32Array.from(idxList) };
}

/** Build a WebGPU [0, 1] column-major perspective view-projection matrix looking at origin from (0, 0, camZ). */
function makePerspectiveViewProjZ(camZ: number, fovYRad: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1 / Math.tan(fovYRad * 0.5);
  const nf = 1 / (near - far);
  // Camera at (0,0,camZ) looking down -Z: view translates z by -camZ
  // Clip: x' = (f/aspect)*x, y' = f*y, z' = (far*nf)*(z - camZ) + far*near*nf, w' = -(z - camZ) = camZ - z
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = far * nf;
  m[11] = -1;
  m[14] = -camZ * far * nf + far * near * nf;
  m[15] = camZ;
  return m;
}

describe("Aura3D 6.4.0 UE5 Pillar 1 — Browser Nanite Virtual Geometry", () => {
  describe("1. Deterministic Greedy Meshlet Builder & 16-Byte Quantized Packing", () => {
    it("preserves every single triangle exactly once, enforces 64v/128t bounds, and is deterministic", () => {
      const grid = makeSubdividedGrid(20, 20, 12, 0.4, 4);
      const triCount = grid.indices.length / 3;
      const runA = buildMeshlets(grid);
      const runB = buildMeshlets(grid);

      expect(runA.meshlets.length).toBeGreaterThan(6);
      expect(runA.totalTriangles).toBe(triCount);
      expect(runA.quantizedVertices.byteLength).toBe(runA.totalVertices * QUANTIZED_VERTEX_STRIDE_BYTES);
      expect(runA.microIndices.byteLength).toBe(triCount * MICRO_INDEX_STRIDE_BYTES);
      expect(runA.globalIndices.length).toBe(triCount * 3);

      // Exact determinism
      expect(Array.from(runA.quantizedVertices)).toEqual(Array.from(runB.quantizedVertices));
      expect(Array.from(runA.microIndices)).toEqual(Array.from(runB.microIndices));
      expect(Array.from(runA.globalIndices)).toEqual(Array.from(runB.globalIndices));

      // Exact bijection of all source triangles [0..triCount-1]
      const seen = new Uint8Array(triCount);
      for (const m of runA.meshlets) {
        expect(m.vertexCount).toBeGreaterThanOrEqual(3);
        expect(m.vertexCount).toBeLessThanOrEqual(MESHLET_MAX_VERTICES);
        expect(m.triangleCount).toBeGreaterThanOrEqual(1);
        expect(m.triangleCount).toBeLessThanOrEqual(MESHLET_MAX_TRIANGLES);
        expect(m.sourceTriangles.length).toBe(m.triangleCount);

        for (const t of m.sourceTriangles) {
          expect(seen[t]).toBe(0);
          seen[t] = 1;
        }
        for (let i = 0; i < m.triangleCount * 3; i += 1) {
          const micro = runA.microIndices[m.microIndexOffset + i]!;
          expect(micro).toBeLessThan(m.vertexCount);
          expect(runA.globalIndices[m.firstGlobalIndex + i]).toBe(m.vertexOffset + micro);
        }
        // Verify 16-byte quantized vertex round-trip against meshlet AABB and bounding sphere
        for (let v = 0; v < m.vertexCount; v += 1) {
          const u = unpackQuantizedMeshletVertex(
            runA.quantizedVertices,
            (m.vertexOffset + v) * QUANTIZED_VERTEX_STRIDE_WORDS,
            m.aabbMin,
            m.aabbMax
          );
          expect(u.clusterId).toBe(m.id);
          expect(u.bucket).toBe(m.bucket);
          expect(Math.hypot(u.normal[0], u.normal[1], u.normal[2])).toBeCloseTo(1, 3);
          const distToCenter = Math.hypot(
            u.position[0] - m.boundingSphere.center[0],
            u.position[1] - m.boundingSphere.center[1],
            u.position[2] - m.boundingSphere.center[2]
          );
          expect(distToCenter).toBeLessThanOrEqual(m.boundingSphere.radius + 1e-3);
        }
      }
      expect(seen.every((v) => v === 1)).toBe(true);
    });

    it("honors custom smaller maxVertices / maxTriangles budgets", () => {
      const sphere = makeUvSphere(16, 12, 2);
      const res = buildMeshlets(sphere, { maxVertices: 24, maxTriangles: 32 });
      expect(res.totalTriangles).toBe(sphere.indices.length / 3);
      for (const m of res.meshlets) {
        expect(m.vertexCount).toBeLessThanOrEqual(24);
        expect(m.triangleCount).toBeLessThanOrEqual(32);
      }
    });
  });

  describe("2. Normal-Cone Computation & Backface Cone Culling", () => {
    it("culls backfacing flat & gently curved clusters while keeping frontfacing and interior-camera views", () => {
      // Flat quad facing +Z (CCW winding: (0,0,0), (1,0,0), (1,1,0), (0,1,0))
      const positions = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]);
      const indices = new Uint32Array([0, 1, 2, 0, 2, 3]);
      const sphere = { center: [0, 0, 0] as const, radius: Math.SQRT2 };
      const cone = computeMeshletNormalCone(positions, indices, sphere);

      expect(cone.canCull).toBe(true);
      expect(cone.axis[0]).toBeCloseTo(0, 5);
      expect(cone.axis[1]).toBeCloseTo(0, 5);
      expect(cone.axis[2]).toBeCloseTo(1, 5);
      expect(cone.cutoff).toBeCloseTo(0, 5);

      // Camera in front (+Z) -> frontfacing -> NOT culled
      expect(isMeshletConeCulled(cone, sphere, [0, 0, 10])).toBe(false);
      // Camera behind (-Z) -> backfacing -> CULLED
      expect(isMeshletConeCulled(cone, sphere, [0, 0, -10])).toBe(true);
      // Camera inside bounding sphere -> NEVER culled
      expect(isMeshletConeCulled(cone, sphere, [0, 0, -0.5])).toBe(false);
    });

    it("marks closed omni-directional meshlets un-cullable and culls rear hemisphere of a subdivided sphere", () => {
      // Closed tetrahedron -> normals cover all directions -> cannot backface-cull as one cluster
      const tetPos = new Float32Array([1, 1, 1, -1, -1, 1, -1, 1, -1, 1, -1, -1]);
      const tetIdx = new Uint32Array([0, 1, 2, 0, 3, 1, 0, 2, 3, 1, 3, 2]);
      const tetSphere = { center: [0, 0, 0] as const, radius: Math.sqrt(3) };
      const tetCone = computeMeshletNormalCone(tetPos, tetIdx, tetSphere);
      expect(tetCone.canCull).toBe(false);
      expect(tetCone.cutoff).toBe(1);
      expect(isMeshletConeCulled(tetCone, tetSphere, [0, 0, 20])).toBe(false);
      expect(isMeshletConeCulled(tetCone, tetSphere, [0, 0, -20])).toBe(false);

      // High-res sphere with many tight local meshlets: front clusters kept, back clusters culled
      const sphereMesh = makeUvSphere(24, 16, 3);
      const dag = buildClusterLodDag(sphereMesh, { maxVertices: 32, maxTriangles: 48 });
      const cam = { position: [0, 0, 18] as const, fovYRad: Math.PI / 3, viewportHeightPx: 1080 };
      const culledCut = selectClusterDagCut(dag, cam, 0.25, { frustumCull: false, coneCull: true });
      const doubleSidedCut = selectClusterDagCut(dag, cam, 0.25, { frustumCull: false, coneCull: true, doubleSided: true });

      expect(culledCut.culledCone).toBeGreaterThan(0);
      expect(culledCut.visibleClusterIds.length).toBeGreaterThan(0);
      expect(culledCut.visibleClusterIds.length).toBeLessThan(doubleSidedCut.visibleClusterIds.length);
      expect(doubleSidedCut.culledCone).toBe(0);
    });
  });

  describe("3. Cluster LOD DAG Monotonicity, Watertight Residency Cut, Frustum & Two-Phase Hi-Z", () => {
    /** Verify mathematically that EVERY leaf-to-root lineage crosses `cutIds` at EXACLY ONE cluster. */
    function assertWatertightCut(dag: ReturnType<typeof buildClusterLodDag>, cutClusterIds: readonly number[]) {
      const cutSet = new Set(cutClusterIds);
      expect(cutSet.size).toBe(cutClusterIds.length);

      // Build map from clusterId -> parentClusterIds (via parentGroupId)
      const parentOf = (cid: number): readonly number[] => {
        const pg = dag.clusters[cid]!.parentGroupId;
        return pg >= 0 ? dag.groups[pg]!.parentClusterIds : [];
      };

      // Walk every leaf up every ancestor path; every path must hit cutSet EXACTLY ONCE
      const verifyPath = (cid: number, hitsSoFar: number): void => {
        const hits = hitsSoFar + (cutSet.has(cid) ? 1 : 0);
        const parents = parentOf(cid);
        if (parents.length === 0) {
          expect(hits, `Leaf-to-root path ending at root ${cid} must hit cut exactly once`).toBe(1);
          return;
        }
        for (const p of parents) verifyPath(p, hits);
      };
      for (const leafId of dag.leafClusterIds) verifyPath(leafId, 0);
    }

    it("builds monotonic multi-level DAG, selects finer clusters near & coarser far with watertight coverage", () => {
      const grid = makeSubdividedGrid(24, 24, 16, 0.5, 1);
      const dag = buildClusterLodDag(grid, { maxVertices: 48, maxTriangles: 64, maxLodLevels: 6, groupSize: 4 });

      expect(dag.lodLevelCount).toBeGreaterThanOrEqual(3);
      expect(dag.rootClusterIds.length).toBeGreaterThanOrEqual(1);
      expect(dag.leafClusterIds.length).toBeGreaterThan(dag.rootClusterIds.length);
      expect(dag.gpuClusterBuffer.length).toBe(dag.clusters.length * GPU_CLUSTER_STRIDE_FLOATS);

      // Monotonic error & enclosing sphere invariant on every group edge
      for (const g of dag.groups) {
        for (const cid of g.childClusterIds) {
          const ch = dag.clusters[cid]!;
          expect(g.error).toBeGreaterThan(ch.ownError);
          expect(ch.parentError).toBe(g.error);
          const dist = Math.hypot(
            g.bounds.center[0] - ch.lodBounds.center[0],
            g.bounds.center[1] - ch.lodBounds.center[1],
            g.bounds.center[2] - ch.lodBounds.center[2]
          );
          expect(dist + ch.lodBounds.radius).toBeLessThanOrEqual(g.bounds.radius + 1e-4);
        }
      }

      const nearCam = { position: [0, 0, 2.5] as const, fovYRad: Math.PI / 3, viewportHeightPx: 1080 };
      const midCam = { position: [0, 0, 120] as const, fovYRad: Math.PI / 3, viewportHeightPx: 1080 };
      const farCam = { position: [0, 0, 800] as const, fovYRad: Math.PI / 3, viewportHeightPx: 1080 };
      const horizonCam = { position: [0, 0, 5000] as const, fovYRad: Math.PI / 3, viewportHeightPx: 1080 };

      const nearCut = selectClusterDagCut(dag, nearCam, 1.0, { frustumCull: false, coneCull: false });
      const midCut = selectClusterDagCut(dag, midCam, 1.0, { frustumCull: false, coneCull: false });
      const farCut = selectClusterDagCut(dag, farCam, 1.0, { frustumCull: false, coneCull: false });
      const horizonCut = selectClusterDagCut(dag, horizonCam, 1.0, { frustumCull: false, coneCull: false });

      assertWatertightCut(dag, nearCut.cutClusterIds);
      assertWatertightCut(dag, midCut.cutClusterIds);
      assertWatertightCut(dag, farCut.cutClusterIds);
      assertWatertightCut(dag, horizonCut.cutClusterIds);

      // Check watertightness across varied thresholds too
      for (const thr of [0.25, 2.0, 8.0, 64.0]) {
        assertWatertightCut(dag, selectClusterDagCut(dag, midCam, thr, { frustumCull: false, coneCull: false }).cutClusterIds);
      }

      const avgLod = (ids: readonly number[]) =>
        ids.reduce((s, id) => s + dag.clusters[id]!.lodLevel, 0) / Math.max(ids.length, 1);

      expect(avgLod(nearCut.cutClusterIds)).toBeLessThan(avgLod(farCut.cutClusterIds));
      expect(avgLod(farCut.cutClusterIds)).toBeLessThanOrEqual(avgLod(horizonCut.cutClusterIds));
      expect(nearCut.totalCutTriangles).toBeGreaterThan(farCut.totalCutTriangles);
      expect(horizonCut.cutClusterIds).toEqual(dag.rootClusterIds);
    });

    it("applies frustum culling and two-phase Hi-Z occlusion with Phase-2 disocclusion rescue", () => {
      const grid = makeSubdividedGrid(16, 16, 8, 0.2, 1);
      const dag = buildClusterLodDag(grid, { maxVertices: 48, maxTriangles: 64 });
      const fov = Math.PI / 3;
      const vpInView = makePerspectiveViewProjZ(15, fov, 16 / 9, 0.5, 100);
      const camInView = { position: [0, 0, 15] as const, fovYRad: fov, viewportHeightPx: 720, viewProj: vpInView };

      // Move camera far off-axis so mesh at origin is outside frustum (translate viewProj X by +50)
      const vpOffFrustum = new Float32Array(vpInView);
      vpOffFrustum[12] = 50;
      const camOffFrustum = { ...camInView, viewProj: vpOffFrustum };
      const frustumCut = selectClusterDagCut(dag, camOffFrustum, 1.0, { frustumCull: true, coneCull: false });
      expect(frustumCut.culledFrustum).toBe(frustumCut.cutClusterIds.length);
      expect(frustumCut.visibleClusterIds.length).toBe(0);

      // Two-phase Hi-Z: prev frame had a wall at depth 0.1 (occluding everything at depth ~0.94),
      // current frame cleared wall to depth 1.0 -> Phase-1 pushes to retry list, Phase-2 rescues all!
      const prevHiZ = buildHiZPyramid4Mip(new Float32Array(16 * 16).fill(0.1), 16, 16);
      const currHiZ = buildHiZPyramid4Mip(new Float32Array(16 * 16).fill(1.0), 16, 16);
      const twoPhaseCut = selectClusterDagCut(dag, camInView, 1.0, {
        frustumCull: true,
        coneCull: false,
        twoPhaseHiZ: { prevHiZ, currentHiZ: currHiZ }
      });
      expect(twoPhaseCut.phase1RetryClusterIds.length).toBeGreaterThan(0);
      expect(twoPhaseCut.phase2RescuedClusterIds).toEqual(twoPhaseCut.phase1RetryClusterIds);
      expect(twoPhaseCut.culledHiZ).toBe(0);
      expect(twoPhaseCut.visibleClusterIds.length).toBe(twoPhaseCut.cutClusterIds.length);

      // If current frame ALSO has occluder at 0.1, clusters remain conservatively culled
      const stillOccluded = selectClusterDagCut(dag, camInView, 1.0, {
        frustumCull: true,
        coneCull: false,
        twoPhaseHiZ: { prevHiZ, currentHiZ: prevHiZ }
      });
      expect(stillOccluded.culledHiZ).toBe(stillOccluded.phase1RetryClusterIds.length);
      expect(stillOccluded.phase2RescuedClusterIds.length).toBe(0);
    });
  });

  describe("4. Conservative 4-Mip Hi-Z Pyramid Math & Odd-Dimension end_cell Safety", () => {
    it("conservatively propagates max depth (and reversed-Z min depth) across odd dimensions", () => {
      for (const [w, h] of [[19, 13], [33, 17], [9, 7], [32, 32]] as const) {
        const depth = new Float32Array(w * h).fill(0.25);
        // Place farthest depth spike on the trailing odd right/bottom corner (w-1, h-1)
        depth[(h - 1) * w + (w - 1)] = 0.985;
        // Also place spikes on trailing edge (w-1, 0) and (0, h-1)
        depth[w - 1] = 0.88;
        depth[(h - 1) * w] = 0.77;

        const pyramid = buildHiZPyramid4Mip(depth, w, h);
        const top = pyramid.mips[pyramid.mips.length - 1]!;
        expect(top.width).toBe(1);
        expect(top.height).toBe(1);
        expect(top.data[0]).toBeCloseTo(0.985, 6);
        expect(pyramid.passCount).toBe(Math.ceil((pyramid.mips.length - 1) / HIZ_MIPS_PER_PASS));

        // Verify full-screen UV sample returns conservative max depth
        expect(sampleHiZRectDepth(pyramid, 0, 0, 1, 1)).toBeCloseTo(0.985, 6);

        // Verify reversed-Z uses conservative min depth
        const revDepth = new Float32Array(w * h).fill(0.8);
        revDepth[(h - 1) * w + (w - 1)] = 0.03;
        const revPyr = buildHiZPyramid4Mip(revDepth, w, h, { reversedZ: true });
        expect(revPyr.mips[revPyr.mips.length - 1]!.data[0]).toBeCloseTo(0.03, 6);
        expect(sampleHiZRectDepth(revPyr, 0, 0, 1, 1)).toBeCloseTo(0.03, 6);
      }
    });
  });

  describe("5. WebGL2 WEBGL_multi_draw Batching & Cluster Bounds Texture", () => {
    it("emits exact per-bucket multi_draw batches and draw-elements fallback from the same binary DAG", () => {
      const grid = makeSubdividedGrid(16, 16, 10, 0.25, 4);
      const dag = buildClusterLodDag(grid, { maxVertices: 32, maxTriangles: 48 });
      const cam = { position: [0, 0, 5] as const, fovYRad: Math.PI / 3, viewportHeightPx: 1080 };
      const cut = selectClusterDagCut(dag, cam, 0.5, { frustumCull: false, coneCull: false });

      const multiBatches = buildWebGl2MultiDrawBatches(dag, cut, { supportsMultiDraw: true, indexType: "uint32" });
      expect(multiBatches.length).toBeGreaterThanOrEqual(2);
      expect(multiBatches.length).toBeLessThanOrEqual(INDIRECT_DRAW_BUCKET_COUNT);

      let totalTris = 0;
      for (const batch of multiBatches) {
        expect(batch.mode).toBe("multi-draw");
        expect(batch.indexType).toBe("uint32");
        expect(batch.counts.length).toBe(batch.drawCount);
        expect(batch.offsets.length).toBe(batch.drawCount);
        for (let i = 0; i < batch.drawCount; i += 1) {
          const c = dag.clusters[batch.clusterIds[i]!]!;
          expect(c.bucket).toBe(batch.bucket);
          expect(batch.counts[i]).toBe(c.triangleCount * 3);
          expect(batch.offsets[i]).toBe(c.firstGlobalIndex * 4);
        }
        totalTris += batch.totalTriangles;
      }
      expect(totalTris).toBe(cut.totalVisibleTriangles);

      // Verify uint16 stride, draw-elements fallback, and maxDrawsPerBatch chunking
      const fallbackBatches = buildWebGl2MultiDrawBatches(dag, cut, {
        supportsMultiDraw: false,
        indexType: "uint16",
        maxDrawsPerBatch: 2
      });
      for (const batch of fallbackBatches) {
        expect(batch.mode).toBe("draw-elements-fallback");
        expect(batch.drawCount).toBeLessThanOrEqual(2);
        const c0 = dag.clusters[batch.clusterIds[0]!]!;
        expect(batch.offsets[0]).toBe(c0.firstGlobalIndex * 2);
      }

      // Verify cluster bounds texture matches DAG clusters
      const tex = packClusterBoundsTexture(dag);
      expect(tex.width).toBe(2);
      expect(tex.height).toBe(dag.clusters.length);
      expect(tex.data.length).toBe(dag.clusters.length * 8);
      const c0 = dag.clusters[0]!;
      expect(tex.data[0]).toBeCloseTo(c0.aabbMin[0], 5);
      expect(tex.data[4]).toBeCloseTo(c0.aabbMax[0] - c0.aabbMin[0], 5);
    });
  });

  describe("6. Native WebGPU WGSL & WebGL2 GLSL ES 3.00 Shader Validation", () => {
    it("validates HIZ_BUILD_4MIP_WGSL & CLUSTER_DAG_CULL_WGSL syntax and <= 8 storage buffers/stage", () => {
      for (const [label, wgsl] of [
        ["HIZ_BUILD_4MIP_WGSL", HIZ_BUILD_4MIP_WGSL],
        ["CLUSTER_DAG_CULL_WGSL", CLUSTER_DAG_CULL_WGSL]
      ] as const) {
        assertBalancedDelimiters(wgsl, label);
        expect(wgsl).not.toContain("#version");
        expect(wgsl).not.toContain("sampler2D");
        expect(wgsl).not.toContain("gl_Position");
        expect(wgsl).not.toContain("inversesqrt");
        expect(countWgslStorageBuffers(wgsl), `${label} exceeded WebGPU 8 storage buffer baseline`).toBeLessThanOrEqual(
          VIRTUAL_GEOMETRY_MAX_STORAGE_BUFFERS
        );
      }

      expect(HIZ_BUILD_4MIP_WGSL).toContain("@workgroup_size(16, 16, 1)");
      expect(HIZ_BUILD_4MIP_WGSL).toContain("var<workgroup> lds_depth");
      expect(HIZ_BUILD_4MIP_WGSL).toContain("workgroupBarrier()");
      expect(HIZ_BUILD_4MIP_WGSL).toContain("end_cell_x");
      expect(HIZ_BUILD_4MIP_WGSL).toContain("dst_mip4");
      expect(countWgslStorageBuffers(HIZ_BUILD_4MIP_WGSL)).toBe(0);

      expect(CLUSTER_DAG_CULL_WGSL).toContain("@workgroup_size(64, 1, 1)");
      expect(CLUSTER_DAG_CULL_WGSL).toContain("DrawIndexedIndirectArgs");
      expect(CLUSTER_DAG_CULL_WGSL).toContain("retry_ids");
      expect(CLUSTER_DAG_CULL_WGSL).toContain("bucket_counts: array<atomic<u32>, 4>");
      expect(CLUSTER_DAG_CULL_WGSL).toContain("phase == 1u");
      expect(countWgslStorageBuffers(CLUSTER_DAG_CULL_WGSL)).toBe(5);
    });

    it("validates VIRTUAL_GEOMETRY_GLSL_VERT & VIRTUAL_GEOMETRY_GLSL_FRAG with glslangValidator", () => {
      assertBalancedDelimiters(VIRTUAL_GEOMETRY_GLSL_VERT, "VIRTUAL_GEOMETRY_GLSL_VERT");
      assertBalancedDelimiters(VIRTUAL_GEOMETRY_GLSL_FRAG, "VIRTUAL_GEOMETRY_GLSL_FRAG");
      validateGlslStage(VIRTUAL_GEOMETRY_GLSL_VERT, "vert", "virtual-geometry");
      validateGlslStage(VIRTUAL_GEOMETRY_GLSL_FRAG, "frag", "virtual-geometry");
    });
  });

  describe("7. Strict RangeError Input Guards", () => {
    const validMesh = {
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: new Uint32Array([0, 1, 2])
    };
    const validCam = { position: [0, 0, 5] as const, fovYRad: Math.PI / 3, viewportHeightPx: 720 };

    it("throws RangeError on malformed geometry, meshlet budgets, DAG options, Hi-Z, cut & batch inputs", () => {
      expect(() => buildMeshlets({ positions: new Float32Array([0, 0, 0, 1, 0, 0]) })).toThrow(RangeError);
      expect(() => buildMeshlets({ positions: new Float32Array([0, 0, NaN, 1, 0, 0, 0, 1, 0]) })).toThrow(RangeError);
      expect(() => buildMeshlets({ positions: validMesh.positions, indices: new Uint32Array([0, 1, 9]) })).toThrow(RangeError);
      expect(() => buildMeshlets({ positions: validMesh.positions, indices: new Uint32Array([0, 1]) })).toThrow(RangeError);
      expect(() => buildMeshlets({ ...validMesh, normals: new Float32Array([0, 0, 1]) })).toThrow(RangeError);
      expect(() => buildMeshlets({ ...validMesh, uvs: new Float32Array([0, 0]) })).toThrow(RangeError);
      expect(() => buildMeshlets({ ...validMesh, materialIds: new Uint32Array([0, 1]) })).toThrow(RangeError);
      expect(() => buildMeshlets(validMesh, { maxVertices: 2 })).toThrow(RangeError);
      expect(() => buildMeshlets(validMesh, { maxVertices: 65 })).toThrow(RangeError);
      expect(() => buildMeshlets(validMesh, { maxTriangles: 0 })).toThrow(RangeError);
      expect(() => buildMeshlets(validMesh, { maxTriangles: 129 })).toThrow(RangeError);

      expect(() => buildClusterLodDag(validMesh, { maxLodLevels: 0 })).toThrow(RangeError);
      expect(() => buildClusterLodDag(validMesh, { groupSize: 1 })).toThrow(RangeError);
      expect(() => computeMeshletNormalCone(validMesh.positions, new Uint32Array([]), { center: [0, 0, 0], radius: 1 })).toThrow(RangeError);

      const dag = buildClusterLodDag(validMesh);
      expect(() => selectClusterDagCut(dag, validCam, 0)).toThrow(RangeError);
      expect(() => selectClusterDagCut(dag, validCam, Number.NaN)).toThrow(RangeError);
      expect(() => selectClusterDagCut(dag, { ...validCam, fovYRad: 0 }, 1)).toThrow(RangeError);
      expect(() => selectClusterDagCut(dag, { ...validCam, viewportHeightPx: -10 }, 1)).toThrow(RangeError);
      expect(() => selectClusterDagCut(dag, { ...validCam, position: [0, Infinity, 5] }, 1)).toThrow(RangeError);

      expect(() => buildHiZPyramid4Mip(new Float32Array(4), 0, 4)).toThrow(RangeError);
      expect(() => buildHiZPyramid4Mip(new Float32Array(5), 2, 2)).toThrow(RangeError);
      expect(() => buildHiZPyramid4Mip(new Float32Array([0.5, NaN, 0.5, 0.5]), 2, 2)).toThrow(RangeError);

      const cut = selectClusterDagCut(dag, validCam, 1);
      expect(() => buildWebGl2MultiDrawBatches(dag, cut, { maxDrawsPerBatch: 0 })).toThrow(RangeError);
      expect(() =>
        buildWebGl2MultiDrawBatches(dag, cut, { indexType: "uint8" as unknown as "uint32" })
      ).toThrow(RangeError);
      expect(computeClusterProjectedErrorPx({ center: [0, 0, 0], radius: 1 }, 0, validCam)).toBe(0);
    });
  });

  describe("8. Public Engine Builders (`rendererVirtualGeometry` & `lodMeshlets`)", () => {
    it("constructs rendererVirtualGeometry and lodMeshlets cleanly with full dual-backend planning", () => {
      const vg = VirtualGeometryNodesMod.rendererVirtualGeometry({
        backend: "auto",
        errorThresholdPx: 1.5,
        twoPhaseOcclusion: true,
        debugView: "clusters"
      });
      expect(vg.kind).toBe("aura-virtual-geometry-renderer");
      expect(vg.config.debugModeIndex).toBe(1);
      expect(vg.limits.maxStorageBuffersPerStage).toBe(8);
      expect(vg.shaders.hizBuild4MipWgsl).toBe(HIZ_BUILD_4MIP_WGSL);
      expect(vg.shaders.clusterDagCullWgsl).toBe(CLUSTER_DAG_CULL_WGSL);
      expect(vg.shaders.webgl2VertexGlsl).toBe(VIRTUAL_GEOMETRY_GLSL_VERT);
      expect(vg.shaders.webgl2FragmentGlsl).toBe(VIRTUAL_GEOMETRY_GLSL_FRAG);

      const grid = makeSubdividedGrid(16, 16, 10, 0.3, 2);
      const nodeBuilder = VirtualGeometryNodesMod.lodMeshlets(grid, {
        name: "nanite-cliff",
        maxVertices: 48,
        maxTriangles: 64,
        color: "#94a3b8",
        position: [1, 2, 3]
      });
      const singleObjBuilder = VirtualGeometryNodesMod.lodMeshlets({ mesh: grid, name: "nanite-cliff-obj" });
      expect(singleObjBuilder.getSummary().totalLeafTriangles).toBe(grid.indices.length / 3);

      const json = nodeBuilder.toJSON();
      expect(json.kind).toBe("group");
      expect(json.name).toBe("nanite-cliff");
      expect(json.position).toEqual([1, 2, 3]);
      expect(json.children.length).toBe(1);
      expect(json.userData?.auraVirtualGeometry).toBeDefined();

      const cam = { position: [0, 0, 12] as const, fovYRad: Math.PI / 3, viewportHeightPx: 1080 };
      const gpuPlan = vg.evaluateFrame(nodeBuilder.dag, cam, { webgpuAvailable: true });
      const glMultiPlan = vg.evaluateFrame(nodeBuilder.dag, cam, { webgpuAvailable: false, supportsMultiDraw: true });
      const glFallbackPlan = vg.evaluateFrame(nodeBuilder.dag, cam, { webgpuAvailable: false, supportsMultiDraw: false });

      expect(gpuPlan.activePath).toBe("webgpu-indirect");
      expect(glMultiPlan.activePath).toBe("webgl2-multi-draw");
      expect(glFallbackPlan.activePath).toBe("webgl2-draw-elements");
      expect(glMultiPlan.webgl2Batches.length).toBeGreaterThan(0);

      // Materialize cut back to standard AuraCustomGeometrySpec
      const cutSpec = nodeBuilder.toCutGeometrySpec(gpuPlan.cut);
      expect(cutSpec.kind).toBe("aura-custom-geometry");
      expect(nodeBuilder.buildWebGl2Batches(cam).length).toBeGreaterThan(0);

      // Builder RangeError guards
      expect(() =>
        VirtualGeometryNodesMod.rendererVirtualGeometry({ errorThresholdPx: -1 })
      ).toThrow(RangeError);
      expect(() =>
        VirtualGeometryNodesMod.rendererVirtualGeometry({ backend: "vulkan" as unknown as "auto" })
      ).toThrow(RangeError);
      expect(() =>
        VirtualGeometryNodesMod.lodMeshlets(grid, { errorThresholdPx: 0 })
      ).toThrow(RangeError);
    });
  });
});
