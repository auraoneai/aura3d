import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as GpuDecalModule from "../../../packages/rendering/src/vfx/GpuDecalSystem.js";
import * as UvMeshPaintModule from "../../../packages/rendering/src/vfx/UvMeshPaint.js";
import {
  GPU_DECAL_CLUSTERED_GLSL,
  GPU_DECAL_CLUSTERED_WGSL,
  GPU_DECAL_CLUSTER_CULL_WGSL,
  GPU_DECAL_DEFAULT_FADE_ANGLE_DEG,
  GPU_DECAL_INSTANCE_FLOATS,
  GPU_DECAL_SCREEN_SPACE_GLSL,
  GPU_DECAL_SCREEN_SPACE_RENDER_STATE,
  GPU_DECAL_SCREEN_SPACE_WGSL,
  GPU_DECAL_UNIT_CUBE,
  GpuDecalPool,
  binGpuDecalsToClusters,
  blendNormalsRnm,
  buildDecalObbMatrices,
  computeClusterSliceDepthRange,
  computeDecalAngleFade,
  computeExponentialZSlice,
  createGpuDecalDescriptor,
  getGpuDecalRenderState,
  multiplyMat4,
  projectWorldPointToDecalUv,
  transformPointMat4
} from "../../../packages/rendering/src/vfx/GpuDecalSystem.js";
import {
  UV_MESH_PAINT_COMPOSITE_GLSL,
  UV_MESH_PAINT_COMPOSITE_WGSL,
  UV_MESH_PAINT_SEAM_DILATE_WGSL,
  UV_MESH_PAINT_STAMP_GLSL,
  UV_MESH_PAINT_STAMP_WGSL,
  UV_PAINT_BRUSH_KINDS,
  UvMeshPaintSurface,
  buildUvPaintTriangleBvh,
  createUvMeshPaintSurface,
  type UvPaintMeshData
} from "../../../packages/rendering/src/vfx/UvMeshPaint.js";

/* ========================================================================= */
/* Shader Validation Helpers                                                 */
/* ========================================================================= */

function findGlslangValidator(): string | null {
  try {
    const bin = execFileSync("which", ["glslangValidator"], { encoding: "utf8" }).trim();
    return bin || null;
  } catch {
    return null;
  }
}

function validateGlslStage(source: string, stage: "vert" | "frag", label: string): void {
  expect(source, `${label}: missing #version 300 es`).toContain("#version 300 es");
  expect(source, `${label}: missing void main()`).toMatch(/void\s+main\s*\(\s*\)/);
  assertBalancedDelimiters(source, label);

  const validator = findGlslangValidator();
  if (!validator) return;

  const dir = mkdtempSync(join(tmpdir(), "aura3d-wp04-glsl-"));
  const filePath = join(dir, `${label}.${stage}`);
  try {
    writeFileSync(filePath, source, "utf8");
    execFileSync(validator, ["-S", stage, filePath], { encoding: "utf8", stdio: "pipe" });
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; message?: string };
    throw new Error(
      `glslangValidator failed for ${label}.${stage}:\n${err.stdout ?? ""}\n${err.stderr ?? ""}\n${err.message ?? ""}`
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function assertBalancedDelimiters(source: string, label: string): void {
  let braces = 0;
  let parens = 0;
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

function assertValidWgslStage(
  source: string,
  kind: "vertex" | "fragment" | "compute",
  label: string
): void {
  assertBalancedDelimiters(source, label);
  // Zero leaked GLSL tokens
  expect(source, `${label}: leaked #version`).not.toContain("#version");
  expect(source, `${label}: leaked sampler2D`).not.toContain("sampler2D");
  expect(source, `${label}: leaked gl_Position`).not.toContain("gl_Position");
  expect(source, `${label}: leaked dFdx`).not.toContain("dFdx");
  expect(source, `${label}: leaked dFdy`).not.toContain("dFdy");
  expect(source, `${label}: leaked inversesqrt`).not.toContain("inversesqrt");
  expect(source, `${label}: leaked atan(`).not.toMatch(/\batan\s*\(/);
  expect(source, `${label}: leaked mod(`).not.toMatch(/\bmod\s*\(/);

  if (kind === "vertex") {
    expect(source).toMatch(/@vertex\s+fn\s+vs_main\s*\(/);
    expect(source).toContain("@builtin(position)");
  } else if (kind === "fragment") {
    expect(source).toMatch(/@fragment\s+fn\s+fs_main\s*\(/);
    expect(source).toContain("@location(0)");
  } else {
    expect(source).toMatch(/@compute\s+@workgroup_size\(/);
    expect(source).toContain("@builtin(global_invocation_id)");
  }
}

/* ========================================================================= */
/* Geometry & Camera Helpers                                                 */
/* ========================================================================= */

function createGridPlaneMesh(width: number, depth: number, segsX: number, segsZ: number): UvPaintMeshData {
  const cols = segsX + 1;
  const rows = segsZ + 1;
  const positions = new Float32Array(cols * rows * 3);
  const normals = new Float32Array(cols * rows * 3);
  const uvs = new Float32Array(cols * rows * 2);
  const indices = new Uint32Array(segsX * segsZ * 6);

  let vi = 0;
  for (let iz = 0; iz <= segsZ; iz += 1) {
    const v = iz / segsZ;
    const z = (v - 0.5) * depth;
    for (let ix = 0; ix <= segsX; ix += 1) {
      const u = ix / segsX;
      const x = (u - 0.5) * width;
      positions[vi * 3] = x;
      positions[vi * 3 + 1] = 0;
      positions[vi * 3 + 2] = z;
      normals[vi * 3] = 0;
      normals[vi * 3 + 1] = 1;
      normals[vi * 3 + 2] = 0;
      uvs[vi * 2] = u;
      uvs[vi * 2 + 1] = v;
      vi += 1;
    }
  }

  let ii = 0;
  for (let iz = 0; iz < segsZ; iz += 1) {
    for (let ix = 0; ix < segsX; ix += 1) {
      const a = iz * cols + ix;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      // CCW winding facing +Y
      indices[ii++] = a;
      indices[ii++] = c;
      indices[ii++] = b;
      indices[ii++] = b;
      indices[ii++] = c;
      indices[ii++] = d;
    }
  }

  return { positions, normals, uvs, indices };
}

function createPerspectiveMat4(fovYRad: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1 / Math.tan(fovYRad * 0.5);
  const nf = 1 / (near - far);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) * nf;
  m[11] = -1;
  m[14] = 2 * far * near * nf;
  return m;
}

function createIdentityMat4(): Float32Array {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
}

/* ========================================================================= */
/* 1. GPU Decal System — OBB Math, Grazing Fade, RNM, Pool & Forward+        */
/* ========================================================================= */

describe("WP-04: GPU Screen-Space & Forward+ Clustered Decals (GpuDecalSystem)", () => {
  it("computes exact analytic worldToDecal inverse matrices across oblique normals, rotations, and non-uniform OBBs", () => {
    const cases: readonly {
      position: readonly [number, number, number];
      normal: readonly [number, number, number];
      size: readonly [number, number, number];
      rotation: number;
    }[] = [
      { position: [0, 0, 0], normal: [0, 0, 1], size: [2, 3, 0.5], rotation: 0 },
      { position: [3.5, -2.25, 7.1], normal: [0, 1, 0], size: [4.2, 1.8, 0.6], rotation: Math.PI / 3 },
      { position: [-8.4, 1.2, -3.7], normal: [0, -1, 0], size: [1.5, 2.5, 0.9], rotation: -0.75 },
      { position: [12.0, 4.5, -6.2], normal: [1, 2, -1.5], size: [3.1, 0.85, 1.4], rotation: 1.234 },
      { position: [-1.1, 0.4, 5.5], normal: [1, 0, 0], size: [0.5, 0.5, 0.2], rotation: Math.PI * 0.75 }
    ];

    for (const c of cases) {
      const { basis, decalToWorld, worldToDecal } = buildDecalObbMatrices(
        c.position,
        c.normal,
        c.size,
        c.rotation
      );

      // Orthonormal right-handed basis check
      const [rx, ry, rz] = basis.right;
      const [ux, uy, uz] = basis.up;
      const [nx, ny, nz] = basis.normal;
      expect(Math.hypot(rx, ry, rz)).toBeCloseTo(1, 6);
      expect(Math.hypot(ux, uy, uz)).toBeCloseTo(1, 6);
      expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 6);
      expect(rx * ux + ry * uy + rz * uz).toBeCloseTo(0, 6);
      expect(rx * nx + ry * ny + rz * nz).toBeCloseTo(0, 6);
      expect(ux * nx + uy * ny + uz * nz).toBeCloseTo(0, 6);
      const crossDotN = (ry * uz - rz * uy) * nx + (rz * ux - rx * uz) * ny + (rx * uy - ry * ux) * nz;
      expect(crossDotN).toBeCloseTo(1, 6);

      // worldToDecal * decalToWorld == I and decalToWorld * worldToDecal == I
      const prodA = multiplyMat4(worldToDecal, decalToWorld);
      const prodB = multiplyMat4(decalToWorld, worldToDecal);
      for (let row = 0; row < 4; row += 1) {
        for (let col = 0; col < 4; col += 1) {
          const expected = row === col ? 1 : 0;
          expect(prodA[col * 4 + row]).toBeCloseTo(expected, 5);
          expect(prodB[col * 4 + row]).toBeCloseTo(expected, 5);
        }
      }

      // Projection round-trip on center, inside corner, and outside point
      const desc = createGpuDecalDescriptor({
        texture: "/textures/scorch.png",
        position: c.position,
        normal: c.normal,
        size: c.size,
        rotation: c.rotation
      });
      const centerSample = projectWorldPointToDecalUv(desc, c.position);
      expect(centerSample.inside).toBe(true);
      expect(centerSample.uv[0]).toBeCloseTo(0.5, 5);
      expect(centerSample.uv[1]).toBeCloseTo(0.5, 5);

      const cornerWorld = transformPointMat4(decalToWorld, [0.49, -0.49, 0.49]);
      const cornerSample = projectWorldPointToDecalUv(desc, cornerWorld);
      expect(cornerSample.inside).toBe(true);
      expect(cornerSample.uv[0]).toBeCloseTo(0.99, 4);
      expect(cornerSample.uv[1]).toBeCloseTo(0.99, 4);

      const outsideWorld = transformPointMat4(decalToWorld, [0.6, 0, 0]);
      expect(projectWorldPointToDecalUv(desc, outsideWorld).inside).toBe(false);
    }
  });

  it("exposes camera-inside-box safe back-face OBB cube and inverse depth state", () => {
    expect(GPU_DECAL_UNIT_CUBE.vertexCount).toBe(8);
    expect(GPU_DECAL_UNIT_CUBE.indexCount).toBe(36);
    expect(GPU_DECAL_UNIT_CUBE.positions.length).toBe(24);
    expect(GPU_DECAL_UNIT_CUBE.indices.length).toBe(36);

    expect(GPU_DECAL_SCREEN_SPACE_RENDER_STATE.cullMode).toBe("front");
    expect(GPU_DECAL_SCREEN_SPACE_RENDER_STATE.depthTest).toBe(true);
    expect(GPU_DECAL_SCREEN_SPACE_RENDER_STATE.depthWrite).toBe(false);
    expect(GPU_DECAL_SCREEN_SPACE_RENDER_STATE.depthCompare).toBe("greater-equal");

    const reversedState = getGpuDecalRenderState(true);
    expect(reversedState.cullMode).toBe("front");
    expect(reversedState.depthWrite).toBe(false);
    expect(reversedState.depthCompare).toBe("less-equal");
  });

  it("enforces grazing-angle fade cutoff (default 65 deg) and Reoriented Normal Mapping (RNM)", () => {
    expect(GPU_DECAL_DEFAULT_FADE_ANGLE_DEG).toBe(65);
    const decalNormal = [0, 1, 0] as const;

    // Head-on (0 deg) and well inside cone (30 deg) -> full 1.0
    expect(computeDecalAngleFade([0, 1, 0], decalNormal)).toBeCloseTo(1, 6);
    const rad30 = (30 * Math.PI) / 180;
    expect(computeDecalAngleFade([Math.sin(rad30), Math.cos(rad30), 0], decalNormal)).toBeCloseTo(1, 6);

    // Inside smooth transition band (58 deg) -> strictly between 0 and 1
    const rad58 = (58 * Math.PI) / 180;
    const midFade = computeDecalAngleFade([Math.sin(rad58), Math.cos(rad58), 0], decalNormal);
    expect(midFade).toBeGreaterThan(0);
    expect(midFade).toBeLessThan(1);

    // At & past cutoff (65 deg, 75 deg, 90 deg, back-facing 135 deg) -> exact 0
    for (const deg of [65, 75, 90, 135]) {
      const r = (deg * Math.PI) / 180;
      expect(computeDecalAngleFade([Math.sin(r), Math.cos(r), 0], decalNormal)).toBe(0);
    }

    // Custom 45 deg cutoff
    const rad45 = (45 * Math.PI) / 180;
    expect(computeDecalAngleFade([Math.sin(rad45), Math.cos(rad45), 0], decalNormal, 45)).toBe(0);

    // RNM normal blending invariants
    const tiltedBase = [0.3, -0.2, Math.sqrt(1 - 0.09 - 0.04)] as const;
    const rnmIdentityDetail = blendNormalsRnm(tiltedBase, [0, 0, 1]);
    expect(rnmIdentityDetail[0]).toBeCloseTo(tiltedBase[0], 5);
    expect(rnmIdentityDetail[1]).toBeCloseTo(tiltedBase[1], 5);
    expect(rnmIdentityDetail[2]).toBeCloseTo(tiltedBase[2], 5);

    const detail = [0.4, 0.3, Math.sqrt(1 - 0.16 - 0.09)] as const;
    const rnmIdentityBase = blendNormalsRnm([0, 0, 1], detail);
    expect(rnmIdentityBase[0]).toBeCloseTo(detail[0], 5);
    expect(rnmIdentityBase[1]).toBeCloseTo(detail[1], 5);
    expect(rnmIdentityBase[2]).toBeCloseTo(detail[2], 5);

    const combined = blendNormalsRnm(tiltedBase, detail, 1);
    expect(Math.hypot(combined[0], combined[1], combined[2])).toBeCloseTo(1, 5);
    expect(combined[0]).toBeGreaterThan(tiltedBase[0]); // adds +X detail slope

    const zeroWeight = blendNormalsRnm(tiltedBase, detail, 0);
    expect(zeroWeight[0]).toBeCloseTo(tiltedBase[0], 6);
    expect(zeroWeight[1]).toBeCloseTo(tiltedBase[1], 6);
    expect(zeroWeight[2]).toBeCloseTo(tiltedBase[2], 6);
  });

  it("evicts deterministically via FIFO ring buffer on overflow and TTL expiration in step(dt)", () => {
    const pool = new GpuDecalPool({ maxDecals: 4 });
    const baseSpec = {
      texture: "/textures/bullet.png",
      normalMap: "/textures/bullet-n.png",
      roughnessMap: "/textures/bullet-r.png",
      normal: [0, 1, 0] as const,
      size: [0.5, 0.5, 0.2] as const,
      channels: { albedo: 0.9, normal: 0.8, roughness: 0.7, metallic: 0.25, emissive: 0.4 }
    };

    const e1 = pool.add({ ...baseSpec, position: [0, 0, 0], ttlSeconds: 1.5 });
    const e2 = pool.add({ ...baseSpec, position: [1, 0, 0], ttlSeconds: 3.0, fadeOutSeconds: 1.0 });
    const e3 = pool.add({ ...baseSpec, position: [2, 0, 0] }); // permanent
    const e4 = pool.add({ ...baseSpec, position: [3, 0, 0], ttlSeconds: 5.0 });
    expect(pool.size).toBe(4);
    expect(pool.evictedCount).toBe(0);

    // Overflow: e1 (oldest) must be deterministically evicted
    const e5 = pool.add({ ...baseSpec, position: [4, 0, 0], ttlSeconds: 1.2 });
    expect(pool.size).toBe(4);
    expect(pool.evictedCount).toBe(1);
    expect(pool.has(e1.id)).toBe(false);
    expect(pool.entries().map((e) => e.id)).toEqual([e2.id, e3.id, e4.id, e5.id]);

    // Instance buffer packing & zero-allocation buffer reuse
    const pack1 = pool.packInstanceBuffer();
    expect(pack1.count).toBe(4);
    expect(pack1.strideFloats).toBe(GPU_DECAL_INSTANCE_FLOATS);
    expect(pack1.data[32]).toBeCloseTo(0.9, 5); // albedo mask
    expect(pack1.data[33]).toBeCloseTo(0.8, 5); // normal mask
    expect(pack1.data[34]).toBeCloseTo(0.7, 5); // roughness mask
    expect(pack1.data[35]).toBeCloseTo(0.25, 5); // metallic mask
    expect(pack1.data[36]).toBeCloseTo(0.4, 5); // emissive mask

    // TTL step progression
    const s1 = pool.step(1.0);
    expect(s1.expiredIds).toEqual([]);
    expect(s1.liveCount).toBe(4);

    // e5 (ttl 1.2) expires at t=1.5
    const s2 = pool.step(0.5);
    expect(s2.expiredIds).toEqual([e5.id]);
    expect(s2.liveCount).toBe(3);
    expect(pool.expiredCount).toBe(1);

    // At t=2.5, e2 (ttl 3.0, fadeOut 1.0) has 0.5s remaining -> effectiveOpacity == 0.5
    pool.step(1.0);
    expect(pool.get(e2.id)?.effectiveOpacity).toBeCloseTo(0.5, 5);

    // At t=3.1, e2 expires; e3 (permanent) and e4 (ttl 5.0) remain
    const s3 = pool.step(0.6);
    expect(s3.expiredIds).toEqual([e2.id]);
    expect(pool.has(e3.id)).toBe(true);
    expect(pool.has(e4.id)).toBe(true);

    // Reuses exact backing ArrayBuffer on steady frames (zero heap allocations)
    const pack2 = pool.packInstanceBuffer();
    expect(pack2.data.buffer).toBe(pack1.data.buffer);
    expect(pack2.count).toBe(2);

    pool.clear();
    expect(pool.size).toBe(0);
  });

  it("bins 1,200+ decals into Forward+ exponential-Z frustum clusters accurately and culls off-frustum OBBs", () => {
    const near = 0.25;
    const far = 128;
    const depthSlices = 24;

    // Exponential-Z monotonicity & exact round-trip
    let prevZ = near;
    for (let k = 0; k < depthSlices; k += 1) {
      const [z0, z1] = computeClusterSliceDepthRange(k, near, far, depthSlices);
      expect(z0).toBeCloseTo(prevZ, 5);
      expect(z1).toBeGreaterThan(z0);
      const midZ = Math.sqrt(z0 * z1); // geometric midpoint of exponential slice
      expect(computeExponentialZSlice(midZ, near, far, depthSlices)).toBe(k);
      prevZ = z1;
    }
    expect(prevZ).toBeCloseTo(far, 4);

    // Build pool with 1,200 decals: 1,000 visible inside frustum, 199 behind camera / off-screen, 1 camera-inside-box
    const pool = new GpuDecalPool({ maxDecals: 1500, defaultMode: "clustered-wgsl" });

    // Decal 0: dead-center at z = -10
    pool.add({
      texture: "/textures/center.png",
      position: [0, 0, -10],
      normal: [0, 0, 1],
      size: [1.0, 1.0, 0.5]
    });

    // Decal 1: camera-inside-OBB straddling the near plane at origin
    pool.add({
      texture: "/textures/near-straddle.png",
      position: [0, 0, -0.2],
      normal: [0, 0, 1],
      size: [2.0, 2.0, 2.0]
    });

    // 999 visible decals distributed across depth [2..90] inside frustum
    for (let i = 0; i < 999; i += 1) {
      const depth = 2 + ((i * 73) % 88);
      const spread = depth * 0.25;
      const x = (((i * 37) % 100) / 100 - 0.5) * 2 * spread;
      const y = (((i * 53) % 100) / 100 - 0.5) * 2 * spread * 0.5625;
      pool.add({
        texture: "/textures/mark.png",
        position: [x, y, -depth],
        normal: [0, 0, 1],
        size: [0.8, 0.8, 0.4]
      });
    }

    // 199 culled decals (behind camera at +z or beyond far plane at -200)
    for (let i = 0; i < 199; i += 1) {
      const behind = i % 2 === 0;
      pool.add({
        texture: "/textures/culled.png",
        position: [0, 0, behind ? 15 + i : -(far + 20 + i)],
        normal: [0, 0, 1],
        size: [1, 1, 1]
      });
    }

    expect(pool.size).toBe(1200);

    const viewMatrix = createIdentityMat4();
    const projectionMatrix = createPerspectiveMat4(Math.PI / 3, 1280 / 720, near, far);
    const grid = pool.binToClusters({
      viewportWidth: 1280,
      viewportHeight: 720,
      viewMatrix,
      projectionMatrix,
      near,
      far,
      tileSize: 64,
      depthSlices
    });

    expect(grid.totalDecals).toBe(1200);
    expect(grid.culledDecals).toBe(199);
    expect(grid.visibleDecals).toBe(1001);
    expect(grid.gridWidth).toBe(20);
    expect(grid.gridHeight).toBe(12);
    expect(grid.clusterCount).toBe(20 * 12 * 24);
    expect(grid.totalReferences).toBeGreaterThan(1000);

    // Verify Decal 0 at (0, 0, -10) landed in center screen tile at slice(10)
    const centerTx = Math.floor(grid.gridWidth / 2);
    const centerTy = Math.floor(grid.gridHeight / 2);
    const slice10 = computeExponentialZSlice(10, near, far, depthSlices);
    const centerCluster = Array.from(grid.getClusterDecals(centerTx, centerTy, slice10));
    expect(centerCluster).toContain(0);

    // Verify Decal 1 (straddling camera/near plane) was NOT culled and binned into front slice 0
    const frontCluster = Array.from(grid.getClusterDecals(0, 0, 0));
    expect(frontCluster).toContain(1);
  });
});

/* ========================================================================= */
/* 2. O(1) UV-Space Mesh Painting — BVH, Brushes, Coverage & Clear           */
/* ========================================================================= */

describe("WP-04: Persistent O(1) UV-Space Mesh Painting (UvMeshPaint)", () => {
  it("builds a hierarchical Triangle BVH and accelerates world-space brush -> UV contact queries", () => {
    const mesh = createGridPlaneMesh(10, 10, 16, 16); // 512 triangles
    const bvh = buildUvPaintTriangleBvh(mesh);
    expect(bvh.triangleCount).toBe(512);
    expect(bvh.nodeCount).toBeGreaterThan(100);

    // Small brush at center touches only a local subset of triangles and prunes most of the BVH
    const footprint = bvh.querySphere([0, 0, 0], 0.5, [0, 1, 0]);
    expect(footprint.contacts.length).toBeGreaterThan(0);
    expect(footprint.contacts.length).toBeLessThan(32);
    expect(footprint.visitedNodes).toBeLessThan(bvh.nodeCount * 0.25);
    expect(footprint.hitUv).not.toBeNull();
    expect(footprint.hitUv![0]).toBeCloseTo(0.5, 2);
    expect(footprint.hitUv![1]).toBeCloseTo(0.5, 2);
    expect(footprint.uvBounds).not.toBeNull();

    // Far-away brush misses cleanly
    const miss = bvh.querySphere([50, 0, 0], 0.5, [0, 1, 0]);
    expect(miss.contacts.length).toBe(0);
    expect(miss.hitUv).toBeNull();
    expect(miss.uvBounds).toBeNull();
  });

  it("grows .coverage() accurately on splats across all 5 brushes, maintains O(1) draw calls, and resets on .clear()", () => {
    const mesh = createGridPlaneMesh(2, 2, 8, 8); // 2m x 2m plane (area = 4 m^2), UVs [0, 1]^2
    const surface = createUvMeshPaintSurface(mesh, {
      resolution: 1024,
      channels: ["albedo", "roughness", "normal", "emissive"],
      mode: "uv-bake"
    });

    expect(surface.coverage()).toBe(0);
    expect(surface.stats().steadyStateDrawCalls).toBe(1);

    // Render target descriptors reflect requested resolution & all 4 PBR channels
    const rts = surface.getRenderTargetDescriptors();
    expect(rts.length).toBe(4);
    for (const rt of rts) {
      expect(rt.width).toBe(1024);
      expect(rt.height).toBe(1024);
    }

    // 1) Crisp paint splat of radius 0.5 at center (0, 0, 0)
    // Analytic circle area = pi * 0.5^2 / 4.0 ~= 0.1963
    surface.splat([0, 0, 0], [0, 1, 0], {
      kind: "paint",
      radius: 0.5,
      color: [0.9, 0.1, 0.2],
      hardness: 0.95,
      wetness: 0.5
    });
    const cov1 = surface.coverage();
    expect(cov1).toBeGreaterThan(0.14);
    expect(cov1).toBeLessThan(0.24);

    const centerSample = surface.sampleAtUv(0.5, 0.5);
    expect(centerSample.coverage).toBeGreaterThan(0.95);
    expect(centerSample.albedo[0]).toBeGreaterThan(0.8);

    // 2) Second non-overlapping mud splat at (-0.65, 0, -0.65) -> coverage strictly increases
    surface.splat([-0.65, 0, -0.65], [0, 1, 0], {
      kind: "mud",
      radius: 0.3,
      hardness: 0.6,
      wetness: 0.1
    });
    const cov2 = surface.coverage();
    expect(cov2).toBeGreaterThan(cov1 + 0.02);

    // 3) Burn brush at (0.65, 0, 0.65) writes ember glow into emissive channel
    surface.splat([0.65, 0, 0.65], [0, 1, 0], {
      kind: "burn",
      radius: 0.3,
      hardness: 0.5
    });
    const cov3 = surface.coverage();
    expect(cov3).toBeGreaterThan(cov2);
    // Sample along the burn ember ring (approx 0.55 * radius from center = UV offset ~0.0825)
    const burnRimSample = surface.sampleAtUv(0.825 + 0.08, 0.825);
    expect(burnRimSample.emissive[0]).toBeGreaterThan(0.05);

    // 4) Blood (wet low roughness) and scratch brushes
    surface.splat([0.65, 0, -0.65], [0, 1, 0], { kind: "blood", radius: 0.25, wetness: 0.95, hardness: 0.9 });
    const bloodSample = surface.sampleAtUv(0.825, 0.175);
    expect(bloodSample.roughness).toBeLessThan(0.15);

    surface.splat([-0.65, 0, 0.65], [0, 1, 0], { kind: "scratch", radius: 0.25, hardness: 0.95 });
    const cov5 = surface.coverage();
    expect(cov5).toBeGreaterThan(cov3);
    expect(cov5).toBeLessThanOrEqual(1);

    // Steady-state draw calls remain O(1) after 5 splats, and GPU stamp queue captures all 5
    const st = surface.stats();
    expect(st.splatCount).toBe(5);
    expect(st.pendingGpuStamps).toBe(5);
    expect(st.steadyStateDrawCalls).toBe(1);

    const drained = surface.consumePendingStamps();
    expect(drained.clearFirst).toBe(true);
    expect(drained.stamps.length).toBe(5);
    expect(drained.stamps.map((s) => s.kind)).toEqual([...UV_PAINT_BRUSH_KINDS]);
    expect(surface.consumePendingStamps().stamps.length).toBe(0);

    // Full-surface splat saturates coverage to ~1.0 without exceeding 1.0
    surface.splat([0, 0, 0], [0, 1, 0], { kind: "paint", radius: 2.5, hardness: 1.0 });
    expect(surface.coverage()).toBeGreaterThan(0.98);
    expect(surface.coverage()).toBeLessThanOrEqual(1);

    // .clear() resets coverage to exact 0 and clears sparse tiles
    surface.clear();
    expect(surface.coverage()).toBe(0);
    expect(surface.splatCount).toBe(0);
    expect(surface.stats().touchedTiles).toBe(0);
    expect(surface.needsGpuClear).toBe(true);
    expect(surface.sampleAtUv(0.5, 0.5).coverage).toBe(0);
  });
});

/* ========================================================================= */
/* 3. Dual WGSL + GLSL ES 3.00 Shader Parity & Compilation Checks            */
/* ========================================================================= */

describe("WP-04: Dual GLSL ES 3.00 & WGSL Shaders", () => {
  it("compiles all 4 GLSL ES 3.00 shader pairs with glslangValidator and validates all paired WGSL stages", () => {
    // 1. Screen-space instanced OBB decals
    validateGlslStage(GPU_DECAL_SCREEN_SPACE_GLSL.vertex, "vert", "gpu-decal-screenspace");
    validateGlslStage(GPU_DECAL_SCREEN_SPACE_GLSL.fragment, "frag", "gpu-decal-screenspace");
    assertValidWgslStage(GPU_DECAL_SCREEN_SPACE_WGSL.vertex, "vertex", "gpu-decal-screenspace.vs.wgsl");
    assertValidWgslStage(GPU_DECAL_SCREEN_SPACE_WGSL.fragment, "fragment", "gpu-decal-screenspace.fs.wgsl");
    expect(GPU_DECAL_SCREEN_SPACE_GLSL.fragment).toContain("a3dBlendNormalsRnm");
    expect(GPU_DECAL_SCREEN_SPACE_WGSL.fragment).toContain("a3dBlendNormalsRnm");
    expect(GPU_DECAL_SCREEN_SPACE_GLSL.fragment).toContain("a3dReconstructWorldPos");
    expect(GPU_DECAL_SCREEN_SPACE_WGSL.fragment).toContain("a3dReconstructWorldPos");

    // 2. Forward+ clustered decals (compute culler + dual fragment)
    assertValidWgslStage(GPU_DECAL_CLUSTER_CULL_WGSL, "compute", "gpu-decal-cluster-cull.cs.wgsl");
    expect(GPU_DECAL_CLUSTER_CULL_WGSL).toContain("pow(fOverN");
    validateGlslStage(GPU_DECAL_CLUSTERED_GLSL.vertex, "vert", "gpu-decal-clustered");
    validateGlslStage(GPU_DECAL_CLUSTERED_GLSL.fragment, "frag", "gpu-decal-clustered");
    assertValidWgslStage(GPU_DECAL_CLUSTERED_WGSL.vertex, "vertex", "gpu-decal-clustered.vs.wgsl");
    assertValidWgslStage(GPU_DECAL_CLUSTERED_WGSL.fragment, "fragment", "gpu-decal-clustered.fs.wgsl");
    expect(GPU_DECAL_CLUSTERED_GLSL.fragment).toContain("texelFetch");
    expect(GPU_DECAL_CLUSTERED_WGSL.fragment).toContain("a3dBlendNormalsRnm");

    // 3. UV-space mesh paint rasterizer stamp pass + WGSL seam dilation compute
    validateGlslStage(UV_MESH_PAINT_STAMP_GLSL.vertex, "vert", "uv-mesh-paint-stamp");
    validateGlslStage(UV_MESH_PAINT_STAMP_GLSL.fragment, "frag", "uv-mesh-paint-stamp");
    assertValidWgslStage(UV_MESH_PAINT_STAMP_WGSL.vertex, "vertex", "uv-mesh-paint-stamp.vs.wgsl");
    assertValidWgslStage(UV_MESH_PAINT_STAMP_WGSL.fragment, "fragment", "uv-mesh-paint-stamp.fs.wgsl");
    assertValidWgslStage(UV_MESH_PAINT_SEAM_DILATE_WGSL, "compute", "uv-mesh-paint-seam-dilate.cs.wgsl");
    expect(UV_MESH_PAINT_STAMP_GLSL.vertex).toContain("gl_Position = vec4(a_uv * 2.0 - 1.0, 0.0, 1.0);");
    expect(UV_MESH_PAINT_STAMP_WGSL.vertex).toContain("a_uv * 2.0 - vec2<f32>(1.0)");

    // 4. O(1) UV-space paint composite material shader
    validateGlslStage(UV_MESH_PAINT_COMPOSITE_GLSL.vertex, "vert", "uv-mesh-paint-composite");
    validateGlslStage(UV_MESH_PAINT_COMPOSITE_GLSL.fragment, "frag", "uv-mesh-paint-composite");
    assertValidWgslStage(UV_MESH_PAINT_COMPOSITE_WGSL.vertex, "vertex", "uv-mesh-paint-composite.vs.wgsl");
    assertValidWgslStage(UV_MESH_PAINT_COMPOSITE_WGSL.fragment, "fragment", "uv-mesh-paint-composite.fs.wgsl");
  });

  it("ensures every value symbol imported from @aura3d/rendering by gpuDecalsAndPaint.ts exists in WP-04 core modules", () => {
    // invariant: the pack's value imports from @aura3d/rendering are only resolved when a bundler builds it; reading the
    // import list and checking each name against the real module exports catches a renamed/removed export in unit time.
    const builderSource = readFileSync(
      new URL("../../../packages/engine/src/agent-api/packs/gpuDecalsAndPaint.ts", import.meta.url),
      "utf8"
    );
    const importMatch = /import\s*\{([\s\S]*?)\}\s*from\s*["']@aura3d\/rendering["']/.exec(builderSource);
    expect(importMatch).not.toBeNull();
    const specifiers = importMatch![1]!
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && !s.startsWith("type "));
    expect(specifiers.length).toBeGreaterThan(15);
    const combinedExports = new Set([
      ...Object.keys(GpuDecalModule),
      ...Object.keys(UvMeshPaintModule)
    ]);
    for (const sym of specifiers) {
      expect(combinedExports.has(sym), `missing @aura3d/rendering export "${sym}"`).toBe(true);
    }
  });
});

/* ========================================================================= */
/* 4. Strict RangeError Validation Guards                                    */
/* ========================================================================= */

describe("WP-04: RangeError Validation Guards", () => {
  it("throws RangeError on invalid GpuDecalSpec, GpuDecalPool, and cluster parameters", () => {
    const valid = {
      texture: "/textures/ok.png",
      position: [0, 0, 0] as const,
      normal: [0, 1, 0] as const,
      size: [1, 1, 0.5] as const
    };

    expect(() => createGpuDecalDescriptor({ ...valid, texture: "" })).toThrow(RangeError);
    expect(() => createGpuDecalDescriptor({ ...valid, position: [NaN, 0, 0] })).toThrow(RangeError);
    expect(() => createGpuDecalDescriptor({ ...valid, normal: [0, 0, 0] })).toThrow(RangeError);
    expect(() => createGpuDecalDescriptor({ ...valid, size: [1, 0, 1] })).toThrow(RangeError);
    expect(() => createGpuDecalDescriptor({ ...valid, size: [-1, 1, 1] })).toThrow(RangeError);
    expect(() => createGpuDecalDescriptor({ ...valid, rotation: Number.POSITIVE_INFINITY })).toThrow(RangeError);
    expect(() => createGpuDecalDescriptor({ ...valid, fadeAngleDeg: 0 })).toThrow(RangeError);
    expect(() => createGpuDecalDescriptor({ ...valid, fadeAngleDeg: 95 })).toThrow(RangeError);
    expect(() => createGpuDecalDescriptor({ ...valid, ttlSeconds: 0 })).toThrow(RangeError);
    expect(() => createGpuDecalDescriptor({ ...valid, ttlSeconds: -2 })).toThrow(RangeError);
    expect(() => createGpuDecalDescriptor({ ...valid, opacity: 0 })).toThrow(RangeError);
    expect(() => createGpuDecalDescriptor({ ...valid, opacity: 1.5 })).toThrow(RangeError);
    expect(() => createGpuDecalDescriptor({ ...valid, channels: { albedo: 1.2 } })).toThrow(RangeError);
    expect(() => createGpuDecalDescriptor({ ...valid, channels: { normal: -0.1 } })).toThrow(RangeError);
    expect(() =>
      createGpuDecalDescriptor({ ...valid, mode: "invalid-mode" as unknown as "auto" })
    ).toThrow(RangeError);

    expect(() => new GpuDecalPool(0)).toThrow(RangeError);
    expect(() => new GpuDecalPool(-5)).toThrow(RangeError);
    expect(() => new GpuDecalPool(1.5)).toThrow(RangeError);
    expect(() => new GpuDecalPool(100_000)).toThrow(RangeError);

    const pool = new GpuDecalPool(8);
    expect(() => pool.step(-0.1)).toThrow(RangeError);
    expect(() => pool.step(Number.NaN)).toThrow(RangeError);

    const identity = createIdentityMat4();
    expect(() =>
      binGpuDecalsToClusters([], {
        viewportWidth: 0,
        viewportHeight: 720,
        viewMatrix: identity,
        projectionMatrix: identity,
        near: 0.1,
        far: 100
      })
    ).toThrow(RangeError);
    expect(() =>
      binGpuDecalsToClusters([], {
        viewportWidth: 1280,
        viewportHeight: 720,
        viewMatrix: identity,
        projectionMatrix: identity,
        near: 10,
        far: 5
      })
    ).toThrow(RangeError);
    expect(() =>
      binGpuDecalsToClusters([], {
        viewportWidth: 1280,
        viewportHeight: 720,
        viewMatrix: identity,
        projectionMatrix: identity,
        near: 0.1,
        far: 100,
        tileSize: 48 as unknown as 64
      })
    ).toThrow(RangeError);
  });

  it("throws RangeError on invalid UvMeshPaintSurface options, mesh data, and brush inputs", () => {
    const mesh = createGridPlaneMesh(2, 2, 2, 2);

    expect(() => new UvMeshPaintSurface(mesh, { resolution: 256 as unknown as 512 })).toThrow(RangeError);
    expect(() => new UvMeshPaintSurface(mesh, { channels: [] })).toThrow(RangeError);
    expect(() =>
      new UvMeshPaintSurface(mesh, { channels: ["albedo", "invalid" as unknown as "normal"] })
    ).toThrow(RangeError);
    expect(() => new UvMeshPaintSurface(mesh, { mode: "bad" as unknown as "uv-bake" })).toThrow(RangeError);
    expect(() => new UvMeshPaintSurface({ positions: [], uvs: [] })).toThrow(RangeError);
    expect(() =>
      new UvMeshPaintSurface({
        positions: [0, 0, 0, 1, 0, 0, 0, 0, 1],
        uvs: [0, 0, 1, 0] // mismatched length
      })
    ).toThrow(RangeError);
    expect(() =>
      new UvMeshPaintSurface({
        positions: [0, 0, 0, 1, 0, 0, 0, 0, 1],
        uvs: [0, 0, 1, 0, 0, 1],
        indices: [0, 1, 9] // out-of-range index
      })
    ).toThrow(RangeError);

    const surface = new UvMeshPaintSurface(mesh);
    expect(() =>
      surface.splat([Number.NaN, 0, 0], [0, 1, 0], { kind: "paint", radius: 0.2 })
    ).toThrow(RangeError);
    expect(() =>
      surface.splat([0, 0, 0], [0, 0, 0], { kind: "paint", radius: 0.2 })
    ).toThrow(RangeError);
    expect(() =>
      surface.splat([0, 0, 0], [0, 1, 0], { kind: "lava" as unknown as "burn", radius: 0.2 })
    ).toThrow(RangeError);
    expect(() =>
      surface.splat([0, 0, 0], [0, 1, 0], { kind: "paint", radius: 0 })
    ).toThrow(RangeError);
    expect(() =>
      surface.splat([0, 0, 0], [0, 1, 0], { kind: "paint", radius: 0.2, hardness: 1.5 })
    ).toThrow(RangeError);
    expect(() =>
      surface.splat([0, 0, 0], [0, 1, 0], { kind: "paint", radius: 0.2, wetness: -0.2 })
    ).toThrow(RangeError);
    expect(() => surface.sampleAtUv(Number.NaN, 0.5)).toThrow(RangeError);
  });
});
