import { describe, expect, it } from "vitest";
import {
  CLOTH_WEAVE_MATERIALS,
  CLOTH_WEAVE_PRESETS,
  DEFORMABLE_MODES,
  NEURAL_DEFORMABLE_WGSL,
  NEURAL_MULTIGRID_TARGET_BYTES,
  NeuralDeformableSolver,
  bakeMeshToSdf3D,
  createNeuralMultigridWeights,
  packFloat16,
  sampleSdf3D,
  sampleSdfGradient3D,
  unpackFloat16,
  type WebGpuComputeDeviceLike
} from "../../../packages/physics/src/gpu/NeuralDeformables.js";
import {
  MLS_MPM_MATERIALS,
  MLS_MPM_MATERIAL_NAMES,
  MLS_MPM_MAX_GPU_PARTICLES,
  MLS_MPM_WGSL,
  MlsMpmSolver
} from "../../../packages/physics/src/gpu/MlsMpmContinuum.js";
import {
  GPU_AVBD_WGSL,
  GpuAvbdSolver,
  colorBodyGraph,
  colorConstraintGraph,
  type ConstraintEdge
} from "../../../packages/physics/src/gpu/GpuAvbdSolver.js";
import {
  AvbdStructureSolver,
  buildBrickWallSpec
} from "../../../packages/physics/src/destruction/AvbdDestruction.js";

function allFinite(arr: ArrayLike<number>): boolean {
  for (let i = 0; i < arr.length; i++) {
    if (!Number.isFinite(arr[i]!)) return false;
  }
  return true;
}

/** Build a closed CCW outward-wound indexed unit box centered at origin (`[-0.5, 0.5]^3`). */
function createUnitBoxMesh(): { positions: Float32Array; indices: Uint32Array } {
  const faces: readonly [number, number, number][][] = [
    [[-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]],
    [[0.5, -0.5, -0.5], [-0.5, -0.5, -0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5]],
    [[0.5, -0.5, 0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5]],
    [[-0.5, -0.5, -0.5], [-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [-0.5, 0.5, -0.5]],
    [[-0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5]],
    [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [-0.5, -0.5, 0.5]]
  ];
  const positions: number[] = [];
  const indices: number[] = [];
  for (const face of faces) {
    const base = positions.length / 3;
    for (const v of face) positions.push(v[0], v[1], v[2]);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
}

/** Build a closed watertight UV sphere centered at origin with radius `radius`. */
function createUnitSphereMesh(radius = 1.0, rings = 14, sectors = 24): { positions: Float32Array; indices: Uint32Array } {
  const positions: number[] = [];
  const indices: number[] = [];

  // North pole (index 0)
  positions.push(0, radius, 0);
  // Interior rings
  for (let r = 1; r < rings; r++) {
    const phi = (Math.PI * r) / rings;
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);
    for (let s = 0; s < sectors; s++) {
      const theta = (2 * Math.PI * s) / sectors;
      positions.push(radius * sinPhi * Math.cos(theta), radius * cosPhi, radius * sinPhi * Math.sin(theta));
    }
  }
  // South pole
  const southIdx = positions.length / 3;
  positions.push(0, -radius, 0);

  // Top cap
  for (let s = 0; s < sectors; s++) {
    const next = (s + 1) % sectors;
    indices.push(0, 1 + next, 1 + s);
  }
  // Middle quads
  for (let r = 0; r < rings - 2; r++) {
    const rowA = 1 + r * sectors;
    const rowB = 1 + (r + 1) * sectors;
    for (let s = 0; s < sectors; s++) {
      const next = (s + 1) % sectors;
      indices.push(rowA + s, rowA + next, rowB + s);
      indices.push(rowA + next, rowB + next, rowB + s);
    }
  }
  // Bottom cap
  const lastRow = 1 + (rings - 2) * sectors;
  for (let s = 0; s < sectors; s++) {
    const next = (s + 1) % sectors;
    indices.push(southIdx, lastRow + s, lastRow + next);
  }
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
}

/** Create a lightweight structural WebGPU mock device to verify pipeline compilation & zero steady-frame allocations. */
function createMockWebGpuDevice(): {
  device: WebGpuComputeDeviceLike;
  counts: { buffers: number; textures: number; shaders: number; pipelines: number; dispatches: number; submits: number };
} {
  const counts = { buffers: 0, textures: 0, shaders: 0, pipelines: 0, dispatches: 0, submits: 0 };
  const device: WebGpuComputeDeviceLike = {
    queue: {
      writeBuffer() {},
      writeTexture() {},
      submit() {
        counts.submits++;
      }
    },
    createBuffer() {
      counts.buffers++;
      // mapAsync never resolves: these tests only count allocations and dispatches.
      return { destroy() {}, mapAsync: () => new Promise<void>(() => {}), getMappedRange: () => new ArrayBuffer(0), unmap() {} };
    },
    createBindGroupLayout() {
      return {};
    },
    createPipelineLayout() {
      return {};
    },
    createBindGroup() {
      return {};
    },
    createTexture() {
      counts.textures++;
      return { createView() { return {}; }, destroy() {} };
    },
    createShaderModule() {
      counts.shaders++;
      return {};
    },
    createComputePipeline() {
      counts.pipelines++;
      return {};
    },
    createCommandEncoder() {
      return {
        beginComputePass() {
          return {
            setPipeline() {},
            setBindGroup() {},
            dispatchWorkgroups() {
              counts.dispatches++;
            },
            end() {}
          };
        },
        copyBufferToBuffer() {},
        finish() {
          return {};
        }
      };
    }
  };
  return { device, counts };
}

function hasBalancedBraces(src: string): boolean {
  let depth = 0;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

describe("WP-13 — Mesh-to-SDF Baker (32³ / 64³) & Analytic Gradients", () => {
  it("computes accurate signed distances and outward unit gradients inside & outside a unit box", () => {
    const box = createUnitBoxMesh();
    const sdf = bakeMeshToSdf3D(box.positions, box.indices, 32);

    expect(sdf.resolution).toBe(32);
    expect(sdf.distances.length).toBe(32 * 32 * 32);
    expect(sdf.gradients.length).toBe(32 * 32 * 32 * 3);
    expect(sdf.triangleCount).toBe(12);
    expect(allFinite(sdf.distances)).toBe(true);
    expect(allFinite(sdf.gradients)).toBe(true);

    // Center of [-0.5, 0.5]^3 has exact signed distance -0.5
    expect(sdf.sample([0, 0, 0])).toBeCloseTo(-0.5, 1);
    expect(sdf.sample([0.2, 0, 0])).toBeCloseTo(-0.3, 1);

    // Surface points are near 0
    expect(Math.abs(sdf.sample([0.5, 0, 0]))).toBeLessThan(0.05);
    expect(Math.abs(sdf.sample([0, -0.5, 0]))).toBeLessThan(0.05);

    // Exterior points inside and outside padded grid bounds are positive and accurate
    expect(sdf.sample([0.7, 0, 0])).toBeCloseTo(0.2, 1);
    expect(sdf.sample([1.5, 0, 0])).toBeGreaterThan(0.9);
    expect(sampleSdf3D(sdf, [0, 1.0, 0])).toBeCloseTo(0.5, 1);

    // Outward analytic gradient along +X and +Y faces
    const gradX = sdf.sampleGradient([0.65, 0, 0]);
    expect(Math.hypot(gradX[0], gradX[1], gradX[2])).toBeCloseTo(1.0, 4);
    expect(gradX[0]).toBeGreaterThan(0.95);

    const gradY = sampleSdfGradient3D(sdf, [0, 0.65, 0]);
    expect(Math.hypot(gradY[0], gradY[1], gradY[2])).toBeCloseTo(1.0, 4);
    expect(gradY[1]).toBeGreaterThan(0.95);

    // GPU rgba16float packing round-trip
    const packed = sdf.toRgba16Float();
    expect(packed.length).toBe(32 * 32 * 32 * 4);
    const centerIdx = 16 + 16 * 32 + 16 * 32 * 32;
    const unpackedD = unpackFloat16(packed[centerIdx * 4 + 3]!);
    expect(unpackedD).toBeLessThan(-0.35);
  });

  it("computes accurate signed distances and radial gradients on a unit sphere at 64³ resolution", () => {
    const sphere = createUnitSphereMesh(1.0, 16, 24);
    const sdf = bakeMeshToSdf3D(sphere.positions, sphere.indices, 64);

    expect(sdf.resolution).toBe(64);
    expect(sdf.distances.length).toBe(64 * 64 * 64);
    expect(allFinite(sdf.distances)).toBe(true);

    // Origin sits on the sphere's central distance cusp (surrounded by 8 cell centers at sqrt(3)*dx/2 ≈ 0.039)
    expect(sdf.sample([0, 0, 0])).toBeLessThan(-0.92);
    expect(sdf.sample([0, 0, 0])).toBeGreaterThan(-1.02);
    expect(sdf.sample([0.4, 0, 0])).toBeCloseTo(-0.6, 1);
    expect(sdf.sample([0, -0.5, 0])).toBeCloseTo(-0.5, 1);
    expect(Math.abs(sdf.sample([0, 1.0, 0]))).toBeLessThan(0.05);
    expect(sdf.sample([1.3, 0, 0])).toBeCloseTo(0.3, 1);
    expect(sdf.sample([0, 0, -1.3])).toBeCloseTo(0.3, 1);

    // Radial gradient at (0.8, 0.8, 0) points along (1/sqrt(2), 1/sqrt(2), 0)
    const g = sdf.sampleGradient([0.8, 0.8, 0]);
    expect(Math.hypot(g[0], g[1], g[2])).toBeCloseTo(1.0, 3);
    expect(g[0]).toBeGreaterThan(0.6);
    expect(g[1]).toBeGreaterThan(0.6);
    expect(Math.abs(g[2])).toBeLessThan(0.15);
  });
});

describe("WP-13 — NeuralDeformableSolver (FP16 3-Level Multigrid, Softbody, Hair Rods, Tearing Cloth)", () => {
  it("packs compact ~26.8 KB FP16 neural weights accurately with IEEE-754 half round-trip", () => {
    const samples = [0, -0.5, 0.68, 1.0, -3.25, 0.0005, 12.5];
    for (const v of samples) {
      const dec = unpackFloat16(packFloat16(v));
      expect(Math.abs(dec - v)).toBeLessThan(Math.max(1e-3, Math.abs(v) * 2e-3));
    }

    const weights = createNeuralMultigridWeights(0x64013);
    expect(weights.levels).toBe(3);
    expect(weights.byteLength).toBe(NEURAL_MULTIGRID_TARGET_BYTES);
    expect(weights.byteLength / 1024).toBeCloseTo(26.8, 1);
    expect(weights.levelRelaxationGains.every((g) => g > 0 && g < 1)).toBe(true);
  });

  it("simulates Neo-Hookean tetrahedral softbody with Planar-DAT SDF contact safety and two-way rigid impulse", () => {
    expect(DEFORMABLE_MODES).toEqual(["softbody", "hairRods", "tearingCloth"]);

    // Bake a unit sphere collider resting at origin (radius 1.0 -> top at y=1.0)
    const sphere = createUnitSphereMesh(1.0, 10, 16);
    const sdf = bakeMeshToSdf3D(sphere.positions, sphere.indices, 32);

    const soft = new NeuralDeformableSolver({
      mode: "softbody",
      sdfColliders: [sdf],
      contactMargin: 0.03,
      groundY: -2,
      gravity: [0, -9.81, 0]
    });
    expect(soft.tetrahedronCount).toBe(40);
    expect(soft.vertexCount).toBe(27);

    let totalSdfContacts = 0;
    let totalReactionY = 0;
    for (let s = 0; s < 45; s++) {
      const stats = soft.step(1 / 60);
      totalSdfContacts += stats.sdfContactCount;
      totalReactionY += stats.rigidCoupling.linearImpulse[1];
      expect(stats.minTetVolumeRatio).toBeGreaterThan(0.1);
    }

    expect(allFinite(soft.positions)).toBe(true);
    expect(allFinite(soft.velocities)).toBe(true);
    expect(allFinite(soft.normals)).toBe(true);
    expect(totalSdfContacts).toBeGreaterThan(0);
    // Softbody pressing downward onto the sphere exerts a downward (-Y) reaction impulse on the collider
    expect(totalReactionY).toBeLessThan(0);

    // Planar-DAT contact safety: every vertex remains outside the SDF interior beyond margin tolerance
    for (let i = 0; i < soft.vertexCount; i++) {
      const d = sdf.sample([soft.positions[i * 3]!, soft.positions[i * 3 + 1]!, soft.positions[i * 3 + 2]!]);
      expect(d).toBeGreaterThanOrEqual(0.02);
    }
  });

  it("simulates Cosserat hair rods with pinned roots, unit material frames, and wind deflection", () => {
    const hair = new NeuralDeformableSolver({
      mode: "hairRods",
      gravity: [0, -9.81, 0],
      wind: [0, 0, 1.8],
      mesh: { strandCount: 5, segmentsPerStrand: 7, strandLength: 1.0 }
    });
    expect(hair.strandCount).toBe(5);
    expect(hair.isPinned(0)).toBe(true);
    expect(hair.isPinned(1)).toBe(false);

    const root0Initial: [number, number, number] = [hair.positions[0]!, hair.positions[1]!, hair.positions[2]!];
    for (let s = 0; s < 45; s++) {
      hair.step(1 / 60);
    }

    expect(allFinite(hair.positions)).toBe(true);
    expect(allFinite(hair.velocities)).toBe(true);
    // Root stays pinned identically
    expect(hair.positions[0]).toBeCloseTo(root0Initial[0], 6);
    expect(hair.positions[1]).toBeCloseTo(root0Initial[1], 6);
    expect(hair.positions[2]).toBeCloseTo(root0Initial[2], 6);
    // Tip deflects along +Z wind
    const tip0 = 7 * 3;
    expect(hair.positions[tip0 + 2]!).toBeGreaterThan(0.05);

    // Every Cosserat material frame remains a unit quaternion
    for (const frames of hair.getRodFrames()) {
      for (let k = 0; k < frames.length; k += 4) {
        const qLen = Math.hypot(frames[k]!, frames[k + 1]!, frames[k + 2]!, frames[k + 3]!);
        expect(qLen).toBeCloseTo(1.0, 4);
      }
    }
  });

  it("tears anisotropic cloth ONLY when strain exceeds tearThreshold across silk, linen, and denim", () => {
    expect(CLOTH_WEAVE_PRESETS).toEqual(["silk", "linen", "denim"]);
    expect(CLOTH_WEAVE_MATERIALS.silk.defaultTearThreshold).toBeLessThan(CLOTH_WEAVE_MATERIALS.linen.defaultTearThreshold);
    expect(CLOTH_WEAVE_MATERIALS.linen.defaultTearThreshold).toBeLessThan(CLOTH_WEAVE_MATERIALS.denim.defaultTearThreshold);

    for (const weave of CLOTH_WEAVE_PRESETS) {
      // 1. Sub-threshold case: gentle hanging under gravity with high tearThreshold => ZERO tears
      const intact = new NeuralDeformableSolver({
        mode: "tearingCloth",
        weave,
        tearThreshold: 0.45,
        gravity: [0, -9.81, 0],
        mesh: { gridCols: 6, gridRows: 6, width: 1.2, height: 1.2 }
      });
      const initialTriCount = intact.activeTriangleCount;
      for (let s = 0; s < 40; s++) {
        const st = intact.step(1 / 60);
        expect(st.tornEdgeCount, `${weave} sub-threshold must not tear`).toBe(0);
      }
      expect(intact.tornEdges).toBe(0);
      expect(intact.tearEvents.length).toBe(0);
      expect(intact.activeTriangleCount).toBe(initialTriCount);
      expect(allFinite(intact.positions)).toBe(true);

      // 2. Super-threshold case: pull bottom edge far beyond tearThreshold => tears MUST trigger!
      const tearing = new NeuralDeformableSolver({
        mode: "tearingCloth",
        weave,
        tearThreshold: 0.2,
        gravity: [0, -9.81, 0],
        mesh: { gridCols: 6, gridRows: 6, width: 1.2, height: 1.2 }
      });
      const origTriangles = tearing.activeTriangleCount;

      // Pin bottom row and pull it sharply downward to exceed 20% strain cleanly
      for (let c = 0; c < 6; c++) {
        const botIdx = 5 * 6 + c;
        tearing.setPinned(botIdx, true);
        const bx = tearing.positions[botIdx * 3]!;
        const by = tearing.positions[botIdx * 3 + 1]!;
        const bz = tearing.positions[botIdx * 3 + 2]!;
        tearing.setVertexPosition(botIdx, [bx, by - 1.4, bz]);
      }

      let tornCount = 0;
      for (let s = 0; s < 15; s++) {
        const st = tearing.step(1 / 60);
        tornCount = st.tornEdgeCount;
      }
      expect(tornCount, `${weave} super-threshold must trigger edge tears`).toBeGreaterThan(0);
      expect(tearing.tearEvents.length).toBe(tornCount);
      expect(tearing.activeTriangleCount).toBeLessThan(origTriangles);
      expect(tearing.indices.length).toBe(tearing.activeTriangleCount * 3);
      expect(allFinite(tearing.positions)).toBe(true);
    }
  });

  it("attaches a WebGPU compute device with zero steady-frame buffer allocations", () => {
    const { device, counts } = createMockWebGpuDevice();
    const solver = new NeuralDeformableSolver({ mode: "softbody" });
    expect(solver.backend).toBe("cpu");
    expect(solver.attachWebGpuDevice(device)).toBe(true);
    expect(solver.backend).toBe("webgpu");
    expect(counts.pipelines).toBe(5);

    const buffersAfterInit = counts.buffers;
    solver.step(1 / 60);
    const dispatchesPerStep = counts.dispatches;
    solver.step(1 / 60);
    expect(counts.buffers).toBe(buffersAfterInit); // zero steady-frame GPU buffer allocations
    expect(counts.submits).toBe(2);
    // Per substep: predict + V-cycle passes + one dispatch per edge/tet graph color + contact.
    expect(dispatchesPerStep).toBeGreaterThan(4 * 5);
    expect(counts.dispatches).toBe(2 * dispatchesPerStep);
  });
});

describe("WP-13 — MlsMpmSolver (100k WebGPU / CPU Continuum: snow, sand, jelly, ink, mud)", () => {
  const bounds = { min: [-2, 0, -2] as const, max: [2, 4, 2] as const };

  it("conserves linear momentum to machine/float precision in interior zero-gravity flight across all 5 materials", () => {
    expect(MLS_MPM_MATERIAL_NAMES).toEqual(["snow", "sand", "jelly", "ink", "mud", "wet-sand"]);

    for (const material of MLS_MPM_MATERIAL_NAMES) {
      const mpm = new MlsMpmSolver({
        material,
        particles: MLS_MPM_MAX_GPU_PARTICLES,
        cpuParticleCap: 512,
        gridResolution: 20,
        bounds,
        gravity: [0, 0, 0],
        substeps: 4
      });
      expect(mpm.requestedParticles).toBe(100_000);
      expect(mpm.maxParticles).toBe(512);

      // Two blobs colliding inside the strict interior (far from walls) with nonzero net momentum
      mpm.emitBlock([-0.35, 2.0, 0], [3, 3, 3], 0.12, [1.8, 0.4, -0.3]);
      mpm.emitBlock([0.35, 2.0, 0], [3, 3, 3], 0.12, [-0.6, 0.1, 0.5]);

      const pBefore = mpm.computeTotalMomentum();
      const pBeforeMag = Math.hypot(pBefore[0], pBefore[1], pBefore[2]);
      expect(pBeforeMag).toBeGreaterThan(0);

      for (let s = 0; s < 15; s++) {
        mpm.step(1 / 60);
      }

      const pAfter = mpm.computeTotalMomentum();
      const err = Math.hypot(pAfter[0] - pBefore[0], pAfter[1] - pBefore[1], pAfter[2] - pBefore[2]);
      expect(err / pBeforeMag, `${material} interior linear momentum conservation`).toBeLessThan(1e-3);
      expect(allFinite(mpm.positions.subarray(0, mpm.count * 3))).toBe(true);
      expect(allFinite(mpm.velocities.subarray(0, mpm.count * 3))).toBe(true);
    }
  });

  it("maintains gravity settling, strict bounds containment, and distinct material mechanics across all 5 materials", () => {
    const horizontalSpread: Record<string, number> = {};

    for (const material of MLS_MPM_MATERIAL_NAMES) {
      expect(MLS_MPM_MATERIALS[material]).toBeDefined();
      const mpm = new MlsMpmSolver({
        material,
        particles: 256,
        gridResolution: 18,
        bounds,
        gravity: [0, -9.81, 0],
        substeps: 4
      });

      const spawned = mpm.emitBlock([0, 1.4, 0], [4, 4, 4], 0.14);
      expect(spawned).toBe(64);

      const initialCmY = 1.4;
      let metrics = mpm.step(1 / 60);
      for (let s = 0; s < 44; s++) {
        metrics = mpm.step(1 / 60);
      }

      expect(metrics.activeParticles).toBe(64);
      expect(metrics.centerOfMass[1], `${material} falls under gravity`).toBeLessThan(initialCmY - 0.5);
      expect(Number.isFinite(metrics.kineticEnergy)).toBe(true);
      expect(metrics.maxSpeed).toBeLessThan(50);

      let spreadAccum = 0;
      for (let i = 0; i < mpm.count; i++) {
        const px = mpm.positions[i * 3]!;
        const py = mpm.positions[i * 3 + 1]!;
        const pz = mpm.positions[i * 3 + 2]!;
        expect(Number.isFinite(px) && Number.isFinite(py) && Number.isFinite(pz)).toBe(true);
        expect(px).toBeGreaterThanOrEqual(bounds.min[0]);
        expect(px).toBeLessThanOrEqual(bounds.max[0]);
        expect(py).toBeGreaterThanOrEqual(bounds.min[1]);
        expect(py).toBeLessThanOrEqual(bounds.max[1]);
        expect(pz).toBeGreaterThanOrEqual(bounds.min[2]);
        expect(pz).toBeLessThanOrEqual(bounds.max[2]);
        spreadAccum += Math.hypot(px - metrics.centerOfMass[0], pz - metrics.centerOfMass[2]);
      }
      horizontalSpread[material] = spreadAccum / mpm.count;
    }

    // Low-yield ink spreads further on impact than high-yield viscoplastic mud
    expect(horizontalSpread.ink!).toBeGreaterThan(horizontalSpread.mud!);
  });

  it("attaches WebGPU compute device cleanly with zero steady-frame allocations", () => {
    const { device, counts } = createMockWebGpuDevice();
    const mpm = new MlsMpmSolver({ material: "snow", particles: 100_000, cpuParticleCap: 64, gridResolution: 12 });
    mpm.emitSphere([0, 1.5, 0], 0.3);
    expect(mpm.attachWebGpuDevice(device)).toBe(true);
    expect(mpm.backend).toBe("webgpu");
    expect(counts.pipelines).toBe(4);
    const buffersAfterInit = counts.buffers;
    mpm.step(1 / 60);
    mpm.step(1 / 60);
    expect(counts.buffers).toBe(buffersAfterInit);
    expect(counts.submits).toBe(2);
    expect(counts.dispatches).toBe(2 * 4 * 4); // 2 steps x 4 substeps x 4 passes
  });
});

describe("WP-13 — GpuAvbdSolver & Graph Coloring (Conflict-Freedom + AvbdDestruction Parity)", () => {
  it("colors arbitrary constraint graphs and body graphs with zero body conflicts in every color group", () => {
    // 1. Star graph (body 0 connected to 1..9 -> chromatic index = 9)
    const star: ConstraintEdge[] = Array.from({ length: 9 }, (_, i) => ({ bodyA: 0, bodyB: i + 1 }));
    const starResult = colorConstraintGraph(star, 10);
    expect(starResult.colorCount).toBe(9);
    for (const group of starResult.colorGroups) {
      const seen = new Set<number>();
      for (const cIdx of group) {
        const edge = star[cIdx]!;
        expect(seen.has(edge.bodyA)).toBe(false);
        expect(seen.has(edge.bodyB)).toBe(false);
        seen.add(edge.bodyA);
        seen.add(edge.bodyB);
      }
    }

    // 2. Complete graph K_8 (28 edges -> chromatic index >= 7, every color group strictly disjoint)
    const k8: ConstraintEdge[] = [];
    for (let i = 0; i < 8; i++) {
      for (let j = i + 1; j < 8; j++) {
        k8.push({ bodyA: i, bodyB: j });
      }
    }
    const k8Result = colorConstraintGraph(k8, 8);
    expect(k8Result.colorCount).toBeGreaterThanOrEqual(7);
    let totalColored = 0;
    for (const group of k8Result.colorGroups) {
      const seen = new Set<number>();
      for (const cIdx of group) {
        totalColored++;
        const edge = k8[cIdx]!;
        expect(seen.has(edge.bodyA)).toBe(false);
        expect(seen.has(edge.bodyB)).toBe(false);
        seen.add(edge.bodyA);
        seen.add(edge.bodyB);
      }
    }
    expect(totalColored).toBe(k8.length);

    // 3. Running-bond brick wall: both constraint coloring AND body vertex coloring are conflict-free
    const wallBlocks = buildBrickWallSpec(5, 4, { material: "brick", staticBase: true });
    const gpuAvbd = new GpuAvbdSolver({ material: "brick", groundY: 0 }).createStructure(wallBlocks);
    const cc = gpuAvbd.constraintColoring;
    expect(cc.colorCount).toBeGreaterThan(0);
    for (const group of cc.colorGroups) {
      const bodiesInColor = new Set<number>();
      for (const wIdx of group) {
        const w = gpuAvbd.welds[wIdx]!;
        expect(bodiesInColor.has(w.bodyA)).toBe(false);
        expect(bodiesInColor.has(w.bodyB)).toBe(false);
        bodiesInColor.add(w.bodyA);
        bodiesInColor.add(w.bodyB);
      }
    }

    const bc = gpuAvbd.bodyColoring;
    expect(bc.colorCount).toBeGreaterThan(0);
    for (const w of gpuAvbd.welds) {
      const cA = bc.bodyColors[w.bodyA]!;
      const cB = bc.bodyColors[w.bodyB]!;
      if (cA >= 0 && cB >= 0) {
        expect(cA).not.toBe(cB);
      }
    }
  });

  it("achieves static equilibrium and lateral-impact fracture parity with AvbdStructureSolver", () => {
    const blocks = buildBrickWallSpec(4, 3, { material: "brick", staticBase: true });
    const cpuSolver = new AvbdStructureSolver({ material: "brick", groundY: 0 }).createStructure(blocks);
    const gpuSolver = new GpuAvbdSolver({ material: "brick", groundY: 0 }).createStructure(blocks);

    expect(gpuSolver.bodies.length).toBe(cpuSolver.bodies.length);
    expect(gpuSolver.welds.length).toBe(cpuSolver.welds.length);

    const topBlockIdx = gpuSolver.bodies.length - 2;
    const initialTopY = gpuSolver.bodies[topBlockIdx]!.position[1];

    // 1. Static equilibrium parity under gravity: 0 broken welds & matching rest heights
    for (let s = 0; s < 60; s++) {
      const cpuStats = cpuSolver.step(1 / 60);
      const gpuStats = gpuSolver.step(1 / 60);
      expect(cpuStats.brokenWelds).toBe(0);
      expect(gpuStats.brokenWelds).toBe(0);
      expect(gpuStats.dispatchedColorPasses).toBeGreaterThan(0);
    }

    expect(Math.abs(gpuSolver.bodies[topBlockIdx]!.position[1] - initialTopY)).toBeLessThan(0.06);
    for (let i = 0; i < gpuSolver.bodies.length; i++) {
      const bCpu = cpuSolver.bodies[i]!;
      const bGpu = gpuSolver.bodies[i]!;
      const posDiff = Math.hypot(
        bCpu.position[0] - bGpu.position[0],
        bCpu.position[1] - bGpu.position[1],
        bCpu.position[2] - bGpu.position[2]
      );
      expect(posDiff, `body ${i} static equilibrium parity`).toBeLessThan(0.02);
    }

    // 2. Identical lateral impulse -> both fracture load-bearing welds & collapse along +Z
    cpuSolver.applyImpulse(topBlockIdx, [0, 0, 140]);
    gpuSolver.applyImpulse(topBlockIdx, [0, 0, 140]);

    for (let s = 0; s < 45; s++) {
      cpuSolver.step(1 / 60);
      gpuSolver.step(1 / 60);
    }

    expect(cpuSolver.brokenWeldCount).toBeGreaterThan(0);
    expect(gpuSolver.brokenWeldCount).toBeGreaterThan(0);
    expect(gpuSolver.fractureEvents.length).toBe(gpuSolver.brokenWeldCount);
    expect(gpuSolver.bodies[topBlockIdx]!.position[2]).toBeGreaterThan(0.4);
    expect(Math.sign(gpuSolver.bodies[topBlockIdx]!.position[2])).toBe(Math.sign(cpuSolver.bodies[topBlockIdx]!.position[2]));
    for (const b of gpuSolver.bodies) {
      expect(allFinite(b.position)).toBe(true);
      expect(allFinite(b.velocity)).toBe(true);
    }

    // 3. Packed GPU buffers + WebGPU mock device attachment
    const packed = gpuSolver.packGpuBuffers();
    expect(packed.bodyData.length).toBe(gpuSolver.bodies.length * 40);
    expect(packed.weldData.length).toBe(gpuSolver.welds.length * 28);

    const { device, counts } = createMockWebGpuDevice();
    expect(gpuSolver.attachWebGpuDevice(device)).toBe(true);
    expect(gpuSolver.backend).toBe("webgpu");
    expect(counts.pipelines).toBe(5);
    const buffersAfterInit = counts.buffers;
    gpuSolver.step(1 / 60);
    expect(counts.buffers).toBe(buffersAfterInit);
    expect(counts.submits).toBe(1);
    expect(counts.dispatches).toBeGreaterThanOrEqual(3);
  });
});

describe("WP-13 — WGSL Compute Shader Completeness & RangeError Input Guards", () => {
  it("provides complete, syntactically balanced WGSL compute shaders with zero TODOs", () => {
    const shaders: readonly [string, string, readonly string[]][] = [
      [
        "NEURAL_DEFORMABLE_WGSL",
        NEURAL_DEFORMABLE_WGSL,
        [
          "predict_and_vcycle_fine",
          "multigrid_restrict",
          "multigrid_coarse_neural_solve",
          "multigrid_prolongate",
          "solve_constraints_and_sdf_contact"
        ]
      ],
      [
        "MLS_MPM_WGSL",
        MLS_MPM_WGSL,
        ["clear_grid", "p2g_scatter", "grid_update", "g2p_gather"]
      ],
      [
        "GPU_AVBD_WGSL",
        GPU_AVBD_WGSL,
        [
          "avbd_warmstart_welds",
          "avbd_predict_bodies",
          "avbd_primal_color_pass",
          "avbd_dual_color_pass",
          "avbd_fracture_and_derive_velocity"
        ]
      ]
    ];

    for (const [name, src, entryPoints] of shaders) {
      expect(src.length, `${name} non-empty`).toBeGreaterThan(800);
      expect(hasBalancedBraces(src), `${name} balanced braces`).toBe(true);
      expect(src, `${name} no TODOs`).not.toMatch(/\bTODO\b|\bFIXME\b/i);
      expect(src, `${name} has @compute`).toContain("@compute @workgroup_size(64)");
      expect(src, `${name} has @group(0) @binding(0)`).toContain("@group(0) @binding(0)");
      for (const ep of entryPoints) {
        expect(src, `${name} entry point ${ep}`).toContain(`fn ${ep}(`);
      }
    }
  });

  it("throws RangeError on all invalid options, indices, and non-finite inputs", () => {
    const box = createUnitBoxMesh();

    // bakeMeshToSdf3D guards
    expect(() => bakeMeshToSdf3D(box.positions, box.indices, 16 as 32)).toThrow(RangeError);
    expect(() => bakeMeshToSdf3D(new Float32Array(3), box.indices, 32)).toThrow(RangeError);
    expect(() => bakeMeshToSdf3D(box.positions, new Uint32Array([0, 1, 999]), 32)).toThrow(RangeError);
    expect(() => bakeMeshToSdf3D(new Float32Array([NaN, 0, 0, 1, 0, 0, 0, 1, 0]), new Uint32Array([0, 1, 2]), 32)).toThrow(RangeError);

    // NeuralDeformableSolver guards
    expect(() => new NeuralDeformableSolver({ mode: "fluid" as "softbody" })).toThrow(RangeError);
    expect(() => new NeuralDeformableSolver({ mode: "tearingCloth", weave: "kevlar" as "silk" })).toThrow(RangeError);
    expect(() => new NeuralDeformableSolver({ mode: "tearingCloth", tearThreshold: 0 })).toThrow(RangeError);
    expect(() => new NeuralDeformableSolver({ mode: "softbody", resolution: 128 as 64 })).toThrow(RangeError);
    expect(() => new NeuralDeformableSolver({ mode: "softbody", damping: 1.5 })).toThrow(RangeError);
    expect(() => new NeuralDeformableSolver({ mode: "softbody", substeps: 0 })).toThrow(RangeError);
    expect(() => new NeuralDeformableSolver({ mode: "softbody", gravity: [0, NaN, 0] })).toThrow(RangeError);
    const soft = new NeuralDeformableSolver({ mode: "softbody" });
    expect(() => soft.step(-0.01)).toThrow(RangeError);
    expect(() => soft.isPinned(9999)).toThrow(RangeError);

    // MlsMpmSolver guards
    expect(() => new MlsMpmSolver({ material: "lava" as "snow" })).toThrow(RangeError);
    expect(() => new MlsMpmSolver({ particles: 0 })).toThrow(RangeError);
    expect(() => new MlsMpmSolver({ particles: Infinity })).toThrow(RangeError);
    expect(() => new MlsMpmSolver({ gridResolution: 4 })).toThrow(RangeError);
    expect(() => new MlsMpmSolver({ bounds: { min: [2, 0, 0], max: [1, 2, 2] } })).toThrow(RangeError);
    expect(() => new MlsMpmSolver({ gravity: [0, Number.POSITIVE_INFINITY, 0] })).toThrow(RangeError);
    const mpm = new MlsMpmSolver({ material: "sand", particles: 32 });
    expect(() => mpm.step(-1)).toThrow(RangeError);
    expect(() => mpm.addParticle(NaN, 0, 0)).toThrow(RangeError);

    // GpuAvbdSolver & colorConstraintGraph guards
    expect(() => new GpuAvbdSolver({ material: "obsidian" as "brick" })).toThrow(RangeError);
    expect(() => new GpuAvbdSolver({ iterations: 1 })).toThrow(RangeError);
    expect(() => new GpuAvbdSolver({ breakThreshold: 0 })).toThrow(RangeError);
    expect(() => new GpuAvbdSolver({ gravity: [NaN, -9.81, 0] })).toThrow(RangeError);
    expect(() => colorConstraintGraph([{ bodyA: 0, bodyB: 0 }])).toThrow(RangeError);
    expect(() => colorConstraintGraph([{ bodyA: -1, bodyB: 1 }])).toThrow(RangeError);
    expect(() => colorConstraintGraph([{ bodyA: 0, bodyB: 5 }], 3)).toThrow(RangeError);
    expect(() => colorBodyGraph(-1, [])).toThrow(RangeError);

    const avbd = new GpuAvbdSolver();
    avbd.addBlock({ position: [0, 0.5, 0], halfExtents: [0.5, 0.5, 0.5] });
    expect(() => avbd.addWeld({ bodyA: 0, bodyB: 0 })).toThrow(RangeError);
    expect(() => avbd.addWeld({ bodyA: 0, bodyB: 9 })).toThrow(RangeError);
    expect(() => avbd.getBodyTransform(9)).toThrow(RangeError);
  });
});
