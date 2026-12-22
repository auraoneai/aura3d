import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BladeSlashRibbon,
  CLOTH_PRESET_NAMES,
  ClothSimulation,
  DepthSoftVfxShaders,
  ELEMENTAL_SPELL_KINDS,
  createBladeSlashShaderSpec,
  createDepthSoftParticleShaderSpec,
  createElementalSpellShaderSpec
} from "../../../packages/rendering/src/vfx/ClothAndSlashVfx.js";
import {
  AVBD_MATERIALS,
  AvbdStructureSolver,
  buildBrickWallSpec,
  sliceMeshByPlane,
  type SliceableMeshData,
  type SlicedMeshHalf
} from "../../../packages/physics/src/destruction/AvbdDestruction.js";
import {
  PBF_FLUID_MODES,
  PbfFluidSolver
} from "../../../packages/physics/src/fluids/PbfParticleFluids.js";
import {
  effectsBladeSlash,
  effectsCloth,
  effectsSoftParticles,
  effectsSpell,
  geometrySliceSolid,
  physicsParticleFluids,
  worldDestructible
} from "../../../packages/engine/src/agent-api/packs/combatAndPhysicsFx.js";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial.js";
import { toSceneNode } from "../../../packages/engine/src/agent-api/nodes/builder.js";
import type { AuraCustomMaterialSpec, AuraPointsNode } from "../../../packages/engine/src/agent-api/nodes/types.js";

/** Build an exact CCW outward-wound indexed unit cube centered at origin (`[-0.5, 0.5]^3`, volume = 1.0). */
function createUnitCubeMesh(): SliceableMeshData {
  const faces: readonly { normal: [number, number, number]; verts: [number, number, number][] }[] = [
    // +Z front
    { normal: [0, 0, 1], verts: [[-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]] },
    // -Z back
    { normal: [0, 0, -1], verts: [[0.5, -0.5, -0.5], [-0.5, -0.5, -0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5]] },
    // +X right
    { normal: [1, 0, 0], verts: [[0.5, -0.5, 0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5]] },
    // -X left
    { normal: [-1, 0, 0], verts: [[-0.5, -0.5, -0.5], [-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [-0.5, 0.5, -0.5]] },
    // +Y top
    { normal: [0, 1, 0], verts: [[-0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5]] },
    // -Y bottom
    { normal: [0, -1, 0], verts: [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [-0.5, -0.5, 0.5]] }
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

/** Exact signed volume of a closed CCW triangle mesh via divergence theorem sum `(v0 · (v1 × v2)) / 6`. */
function signedMeshVolume(mesh: Pick<SlicedMeshHalf, "positions" | "indices">): number {
  let vol6 = 0;
  const p = mesh.positions;
  const idx = mesh.indices;
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i]! * 3;
    const b = idx[i + 1]! * 3;
    const c = idx[i + 2]! * 3;
    const ax = p[a]!, ay = p[a + 1]!, az = p[a + 2]!;
    const bx = p[b]!, by = p[b + 1]!, bz = p[b + 2]!;
    const cx = p[c]!, cy = p[c + 1]!, cz = p[c + 2]!;
    vol6 += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
  }
  return vol6 / 6;
}

function allFinite(arr: ArrayLike<number>): boolean {
  for (let i = 0; i < arr.length; i++) {
    if (!Number.isFinite(arr[i]!)) return false;
  }
  return true;
}

describe("ClothSimulation (MIT three-simplecloth Verlet/XPBD)", () => {
  it("stays stable with zero NaNs, unit normals, and fixed pins across all 4 presets", () => {
    for (const preset of CLOTH_PRESET_NAMES) {
      const cloth = new ClothSimulation({ preset, segmentsX: 8, segmentsY: 8 });
      const initialPositions = cloth.positions.slice();
      const pinnedIndices: number[] = [];
      for (let i = 0; i < cloth.vertexCount; i++) {
        if (cloth.isPinned(i)) pinnedIndices.push(i);
      }
      expect(pinnedIndices.length, `${preset} must have pinned vertices`).toBeGreaterThan(0);

      for (let step = 0; step < 120; step++) {
        cloth.step(1 / 60);
      }

      expect(allFinite(cloth.positions), `${preset} positions finite`).toBe(true);
      expect(allFinite(cloth.normals), `${preset} normals finite`).toBe(true);

      // Verify pinned vertices never drifted
      for (const idx of pinnedIndices) {
        expect(cloth.positions[idx * 3]).toBeCloseTo(initialPositions[idx * 3]!, 6);
        expect(cloth.positions[idx * 3 + 1]).toBeCloseTo(initialPositions[idx * 3 + 1]!, 6);
        expect(cloth.positions[idx * 3 + 2]).toBeCloseTo(initialPositions[idx * 3 + 2]!, 6);
      }

      // Verify recomputed normals are unit-length
      for (let i = 0; i < cloth.vertexCount; i++) {
        const len = Math.hypot(cloth.normals[i * 3]!, cloth.normals[i * 3 + 1]!, cloth.normals[i * 3 + 2]!);
        expect(len).toBeCloseTo(1, 3);
      }
    }
  });

  it("deflects deterministically under wind and respects sphere & capsule colliders", () => {
    const runWindSim = () => {
      const c = new ClothSimulation({ preset: "flag", segmentsX: 10, segmentsY: 6, wind: [4, 0, 10] });
      for (let s = 0; s < 60; s++) c.step(1 / 60);
      return c;
    };
    const clothA = runWindSim();
    const clothB = runWindSim();
    expect(Array.from(clothA.positions)).toEqual(Array.from(clothB.positions));

    // Unpinned right-edge center vertex deflects along +Z wind
    const rightMid = Math.floor(clothA.rows / 2) * clothA.cols + (clothA.cols - 1);
    expect(clothA.positions[rightMid * 3 + 2]!).toBeGreaterThan(0.15);

    // Sphere & capsule colliders push cloth vertices cleanly outside radius
    const sphereCenter: [number, number, number] = [0, 0, 0.2];
    const sphereRadius = 0.45;
    const cape = new ClothSimulation({
      preset: "cape",
      segmentsX: 8,
      segmentsY: 8,
      wind: [0, 0, 8],
      colliders: [
        { kind: "sphere", center: sphereCenter, radius: sphereRadius },
        { kind: "capsule", start: [-0.3, -0.4, 0.25], end: [0.3, -0.4, 0.25], radius: 0.2 }
      ]
    });
    for (let s = 0; s < 50; s++) cape.step(1 / 60);
    expect(allFinite(cape.positions)).toBe(true);
    for (let i = 0; i < cape.vertexCount; i++) {
      if (cape.isPinned(i)) continue;
      const d = Math.hypot(
        cape.positions[i * 3]! - sphereCenter[0],
        cape.positions[i * 3 + 1]! - sphereCenter[1],
        cape.positions[i * 3 + 2]! - sphereCenter[2]
      );
      expect(d).toBeGreaterThanOrEqual(sphereRadius - 1e-3);
    }
  });

  it("supports cylindrical ring pinMode for hoop nets", () => {
    const net = new ClothSimulation({ preset: "net", pinMode: "ring", segmentsX: 12, segmentsY: 6, ringRadius: 0.24 });
    for (let c = 0; c < net.cols; c++) expect(net.isPinned(c)).toBe(true);
    for (let s = 0; s < 40; s++) net.step(1 / 60);
    expect(allFinite(net.positions)).toBe(true);
  });
});

describe("BladeSlashRibbon & DepthSoftVfxShaders (dual GLSL 300 es + WGSL)", () => {
  it("generates valid swept arc ribbon geometry, progresses cleanly, and emits deterministic hit sparks", () => {
    const slash = new BladeSlashRibbon({ arcDeg: 165, radius: 2.4, width: 0.7, segments: 32, duration: 0.3 });
    expect(slash.geometry.vertexCount).toBe(66);
    expect(slash.geometry.triangleCount).toBe(64);
    expect(allFinite(slash.geometry.positions)).toBe(true);
    expect(allFinite(slash.geometry.normals)).toBe(true);
    expect(allFinite(slash.geometry.uvs)).toBe(true);
    expect(slash.geometry.uvs[0]).toBeCloseTo(0, 6);
    expect(slash.geometry.uvs[slash.geometry.uvs.length - 2]).toBeCloseTo(1, 6);

    const spawned = slash.emitHitSparks([1.2, 1.0, 0], [0, 1, 0], 18, 42);
    expect(spawned).toBe(18);
    expect(slash.sparkCount).toBe(18);

    for (let i = 0; i < 12; i++) slash.update(1 / 60);
    expect(slash.progress).toBeGreaterThan(0.5);
    for (const sp of slash.getActiveSparks()) {
      expect(allFinite(sp.position)).toBe(true);
      expect(allFinite(sp.velocity)).toBe(true);
    }

    for (let i = 0; i < 30; i++) slash.update(1 / 60);
    expect(slash.progress).toBe(1);
    expect(slash.isActive).toBe(false);
    expect(slash.sparkCount).toBe(0);

    slash.trigger();
    expect(slash.progress).toBe(0);
    expect(slash.isActive).toBe(true);
  });

  it("provides paired GLSL 300 es + WGSL stages for blade slash, depth-soft particles, and all 8 elemental spells", () => {
    expect(ELEMENTAL_SPELL_KINDS).toEqual([
      "lightning-arc",
      "meteor",
      "ice-shard",
      "void-singularity",
      "plasma-burst",
      "energy-ring",
      "water-geyser",
      "wind-cyclone"
    ]);

    const pairs = [
      ["bladeSlash", DepthSoftVfxShaders.bladeSlash],
      ["softParticle", DepthSoftVfxShaders.softParticle],
      ...ELEMENTAL_SPELL_KINDS.map((kind) => [kind, DepthSoftVfxShaders.getSpellShaders(kind)] as const)
    ] as const;

    for (const [name, pair] of pairs) {
      expect(pair.glsl.vertex, `${name} glsl.vertex`).toContain("void main()");
      expect(pair.glsl.fragment, `${name} glsl.fragment`).toContain("out vec4 outColor;");
      expect(pair.wgsl.vertex, `${name} wgsl.vertex`).toContain("/* @aura3d-bindings */");
      expect(pair.wgsl.vertex, `${name} wgsl.vertex`).toContain("@vertex fn vs_main");
      expect(pair.wgsl.fragment, `${name} wgsl.fragment`).toContain("/* @aura3d-bindings */");
      expect(pair.wgsl.fragment, `${name} wgsl.fragment`).toContain("@fragment fn fs_main");
    }

    // Depth-soft particle shaders carry depth linearization & fade distance in both backends
    expect(DepthSoftVfxShaders.softParticle.glsl.fragment).toContain("u_softFadeDistance");
    expect(DepthSoftVfxShaders.softParticle.glsl.fragment).toContain("u_sceneDepth");
    expect(DepthSoftVfxShaders.softParticle.wgsl.fragment).toContain("aura.u_softFadeDistance");
    expect(DepthSoftVfxShaders.softParticle.wgsl.fragment).toContain("u_sceneDepthTexture");
  });

  const hasGlslang = spawnSync("glslangValidator", ["--version"]).status === 0;
  it.skipIf(!hasGlslang)("compiles blade slash, depth-soft particle, and all 8 elemental spell GLSL stages with glslangValidator", () => {
    const specs: [string, AuraCustomMaterialSpec][] = [
      ["blade-slash", createBladeSlashShaderSpec() as unknown as AuraCustomMaterialSpec],
      ["depth-soft-particles", createDepthSoftParticleShaderSpec({ depthEnabled: true }) as unknown as AuraCustomMaterialSpec],
      ...ELEMENTAL_SPELL_KINDS.map((kind) => [
        `spell-${kind}`,
        createElementalSpellShaderSpec(kind) as unknown as AuraCustomMaterialSpec
      ] as [string, AuraCustomMaterialSpec])
    ];

    for (const [name, spec] of specs) {
      const mat = createCustomShaderMaterial(spec, `p7-${name}`);
      try {
        const { vertex, fragment } = mat.sources.glsl;
        const dir = mkdtempSync(join(tmpdir(), "p7-glsl-"));
        try {
          writeFileSync(join(dir, "s.vert"), vertex);
          writeFileSync(join(dir, "s.frag"), fragment);
          const res = spawnSync("glslangValidator", [join(dir, "s.vert"), join(dir, "s.frag")], { encoding: "utf8" });
          expect(`${res.stdout}${res.stderr}`.trim(), `glslangValidator output for ${name}`).not.toMatch(/ERROR/);
          expect(res.status, `${name}: ${res.stdout}${res.stderr}`).toBe(0);
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      } finally {
        mat.dispose();
      }
    }
  });
});

describe("AvbdStructureSolver (MIT three-avbd) & sliceMeshByPlane (MIT slice-anything)", () => {
  it("holds static equilibrium on a brick wall under gravity and fractures progressively under lateral impulse", () => {
    expect(AVBD_MATERIALS.glass.yieldForce).toBeLessThan(AVBD_MATERIALS.timber.yieldForce);
    expect(AVBD_MATERIALS.timber.yieldForce).toBeLessThan(AVBD_MATERIALS.brick.yieldForce);
    expect(AVBD_MATERIALS.brick.yieldForce).toBeLessThan(AVBD_MATERIALS.concrete.yieldForce);

    const blocks = buildBrickWallSpec(4, 3, { material: "brick", staticBase: true });
    const solver = new AvbdStructureSolver({ material: "brick", groundY: 0 }).createStructure(blocks);
    expect(solver.bodies.length).toBe(12);
    expect(solver.welds.length).toBeGreaterThan(8);

    const topBlockIdx = solver.bodies.length - 2;
    const initialTopY = solver.bodies[topBlockIdx]!.position[1];

    // 1. Static equilibrium under gravity alone: zero fractures, minimal sag, zero NaNs
    for (let s = 0; s < 60; s++) {
      const stats = solver.step(1 / 60);
      expect(stats.brokenWelds).toBe(0);
    }
    expect(solver.brokenWeldCount).toBe(0);
    expect(Math.abs(solver.bodies[topBlockIdx]!.position[1] - initialTopY)).toBeLessThan(0.06);
    for (const b of solver.bodies) {
      expect(allFinite(b.position)).toBe(true);
      expect(allFinite(b.rotation)).toBe(true);
    }

    // 2. Strong lateral impact exceeds load-bearing yield stress and collapses structure
    solver.applyImpulse(topBlockIdx, [0, 0, 140]);
    let totalFractured = 0;
    for (let s = 0; s < 45; s++) {
      const stats = solver.step(1 / 60);
      totalFractured += stats.fracturedThisStep;
    }
    expect(totalFractured).toBeGreaterThan(0);
    expect(solver.brokenWeldCount).toBeGreaterThan(0);
    expect(solver.fractureEvents.length).toBe(solver.brokenWeldCount);
    expect(solver.bodies[topBlockIdx]!.position[2]).toBeGreaterThan(0.4);
    for (const b of solver.bodies) {
      expect(allFinite(b.position)).toBe(true);
      expect(allFinite(b.velocity)).toBe(true);
    }
  });

  it("splits a unit cube cleanly into two closed, ear-clipped capped halves preserving total volume", () => {
    const cube = createUnitCubeMesh();
    expect(signedMeshVolume(cube as unknown as SlicedMeshHalf)).toBeCloseTo(1.0, 6);

    const cuts: readonly { label: string; normal: [number, number, number]; offset: number; expectedPosVol?: number }[] = [
      { label: "horizontal midplane", normal: [0, 1, 0], offset: 0, expectedPosVol: 0.5 },
      { label: "offset X plane", normal: [1, 0, 0], offset: 0.2, expectedPosVol: 0.3 },
      { label: "oblique diagonal plane", normal: [1, 1, 0.5], offset: 0.1 }
    ];

    for (const cut of cuts) {
      const result = sliceMeshByPlane(cube, cut.normal, cut.offset, { capUvScale: 1.5 });
      expect(result.cutLoopCount, cut.label).toBe(1);

      for (const [sideName, half, sign] of [
        ["positive", result.positive, 1],
        ["negative", result.negative, -1]
      ] as const) {
        expect(half.outerTriangleCount, `${cut.label} ${sideName} outer tris`).toBeGreaterThan(0);
        expect(half.capTriangleCount, `${cut.label} ${sideName} cap tris`).toBeGreaterThanOrEqual(2);
        expect(half.groups.length, `${cut.label} ${sideName} groups`).toBe(2);
        expect(half.groups[1]!.materialIndex).toBe(1);
        expect(allFinite(half.positions)).toBe(true);
        expect(allFinite(half.normals)).toBe(true);
        expect(allFinite(half.uvs)).toBe(true);

        const vCount = half.positions.length / 3;
        for (let k = 0; k < half.indices.length; k++) {
          expect(half.indices[k]!).toBeGreaterThanOrEqual(0);
          expect(half.indices[k]!).toBeLessThan(vCount);
        }

        // Verify half-space containment of every vertex
        const [nx, ny, nz] = result.planeNormal;
        for (let i = 0; i < vCount; i++) {
          const d = nx * half.positions[i * 3]! + ny * half.positions[i * 3 + 1]! + nz * half.positions[i * 3 + 2]! - result.planeOffset;
          if (sign > 0) expect(d).toBeGreaterThanOrEqual(-1e-4);
          else expect(d).toBeLessThanOrEqual(1e-4);
        }
      }

      const posVol = signedMeshVolume(result.positive);
      const negVol = signedMeshVolume(result.negative);
      expect(posVol, `${cut.label} posVol > 0`).toBeGreaterThan(0.05);
      expect(negVol, `${cut.label} negVol > 0`).toBeGreaterThan(0.05);
      expect(posVol + negVol, `${cut.label} volume conserved`).toBeCloseTo(1.0, 3);
      if (cut.expectedPosVol !== undefined) {
        expect(posVol, `${cut.label} exact split volume`).toBeCloseTo(cut.expectedPosVol, 3);
      }
    }
  });
});

describe("PbfFluidSolver (MIT threejs-particle-fluids — liquid, jelly, smoke)", () => {
  const bounds = { min: [-2, 0, -2] as const, max: [2, 4, 2] as const };

  it("enforces bounds, stability, and mode-specific physics across liquid, jelly, and smoke", () => {
    expect(PBF_FLUID_MODES).toEqual(["liquid", "jelly", "smoke"]);

    // 1. Liquid: incompressible gravity settle within bounds
    const liquid = new PbfFluidSolver({ mode: "liquid", maxParticles: 64, bounds, smoothingRadius: 0.36 });
    const countL = liquid.emitBlock([0, 1.8, 0], [3, 3, 3], 0.2);
    expect(countL).toBe(27);
    let lastMetrics = liquid.step(1 / 60);
    for (let s = 0; s < 59; s++) lastMetrics = liquid.step(1 / 60);
    expect(lastMetrics.activeParticles).toBe(27);
    expect(lastMetrics.maxDensityRatio).toBeLessThan(2.0);
    expect(allFinite(liquid.positions.subarray(0, countL * 3))).toBe(true);
    let meanLiquidY = 0;
    for (let i = 0; i < countL; i++) {
      const px = liquid.positions[i * 3]!;
      const py = liquid.positions[i * 3 + 1]!;
      const pz = liquid.positions[i * 3 + 2]!;
      expect(px).toBeGreaterThanOrEqual(bounds.min[0]);
      expect(px).toBeLessThanOrEqual(bounds.max[0]);
      expect(py).toBeGreaterThanOrEqual(bounds.min[1]);
      expect(py).toBeLessThanOrEqual(bounds.max[1]);
      expect(pz).toBeGreaterThanOrEqual(bounds.min[2]);
      expect(pz).toBeLessThanOrEqual(bounds.max[2]);
      meanLiquidY += py;
    }
    meanLiquidY /= countL;
    expect(meanLiquidY).toBeLessThan(1.4); // fell under gravity toward floor

    // 2. Jelly: shape-matching soft body keeps cohesive radius after dropping
    const jelly = new PbfFluidSolver({ mode: "jelly", maxParticles: 64, bounds, smoothingRadius: 0.36, stiffness: 0.55 });
    const countJ = jelly.emitBlock([0, 1.6, 0], [3, 3, 3], 0.22);
    for (let s = 0; s < 50; s++) jelly.step(1 / 60);
    expect(allFinite(jelly.positions.subarray(0, countJ * 3))).toBe(true);
    let cmX = 0, cmY = 0, cmZ = 0;
    for (let i = 0; i < countJ; i++) {
      cmX += jelly.positions[i * 3]!;
      cmY += jelly.positions[i * 3 + 1]!;
      cmZ += jelly.positions[i * 3 + 2]!;
    }
    cmX /= countJ; cmY /= countJ; cmZ /= countJ;
    let maxDistFromCm = 0;
    for (let i = 0; i < countJ; i++) {
      const d = Math.hypot(jelly.positions[i * 3]! - cmX, jelly.positions[i * 3 + 1]! - cmY, jelly.positions[i * 3 + 2]! - cmZ);
      if (d > maxDistFromCm) maxDistFromCm = d;
    }
    // Rest diagonal half-extent is sqrt(3)*0.22 ≈ 0.381; cohesive jelly stays tight (< 0.75)
    expect(maxDistFromCm).toBeLessThan(0.75);

    // 3. Smoke: buoyant turbulent plume rises upward along +Y within bounds
    const smoke = new PbfFluidSolver({ mode: "smoke", maxParticles: 64, bounds, smoothingRadius: 0.36, buoyancy: 1.5, turbulence: 2.5 });
    const countS = smoke.emitBlock([0, 0.5, 0], [3, 3, 3], 0.2);
    for (let s = 0; s < 45; s++) smoke.step(1 / 60);
    expect(allFinite(smoke.positions.subarray(0, countS * 3))).toBe(true);
    let meanSmokeY = 0;
    for (let i = 0; i < countS; i++) {
      const py = smoke.positions[i * 3 + 1]!;
      expect(py).toBeGreaterThanOrEqual(bounds.min[1]);
      expect(py).toBeLessThanOrEqual(bounds.max[1]);
      meanSmokeY += py;
    }
    meanSmokeY /= countS;
    expect(meanSmokeY).toBeGreaterThan(1.3); // rose substantially from y=0.5 under buoyancy
  });
});

describe("1-line combatAndPhysicsFx builders", () => {
  it("constructs all 7 scene builders cleanly with valid Aura3D node JSON and live solvers", () => {
    // 1. effectsCloth
    const clothNode = effectsCloth({ preset: "cape", width: 1.2, height: 1.8, segmentsX: 6, segmentsY: 8, wind: [0, 0, -4], color: "#d42038" });
    clothNode.step(1 / 60);
    const clothJson = clothNode.position(0, 2, 0).toJSON();
    expect(clothJson.kind).toBe("primitive");
    expect(clothJson.primitive).toBe("custom");
    expect(clothJson.position).toEqual([0, 2, 0]);
    expect(clothJson.geometry?.positions).toBeInstanceOf(Float32Array);

    // 2. effectsBladeSlash
    const slashNode = effectsBladeSlash({ arcDeg: 140, radius: 2.0, color: "#38bdf8", coreColor: "#ffffff", duration: 0.28 });
    slashNode.update(0.1);
    const slashJson = slashNode.toJSON();
    expect(slashJson.kind).toBe("primitive");
    expect(slashJson.material?.kind).toBe("custom");
    expect(slashNode.shaders.glsl.fragment).toContain("outColor");
    expect(slashNode.shaders.wgsl.fragment).toContain("fs_main");

    // 3. effectsSpell (all 8 spells)
    for (const kind of ELEMENTAL_SPELL_KINDS) {
      const spellNode = effectsSpell(kind, { scale: 1.25 });
      const spellJson = spellNode.toJSON();
      expect(spellJson.kind, kind).toBe("primitive");
      expect(spellJson.material?.kind, kind).toBe("custom");
      expect(spellNode.spellKind).toBe(kind);
    }

    // 4. effectsSoftParticles
    const softNode = effectsSoftParticles({ count: 320, color: "#9ee8ff", size: 0.5, softFadeDistance: 0.8, blend: "additive" });
    const softJson = softNode.toJSON() as unknown as Record<string, unknown>;
    expect(softJson.kind).toBe("effect");
    expect(softJson.effect).toBe("particles");
    expect(softJson.particleCount).toBe(320);
    expect(softJson.softFadeDistance).toBe(0.8);
    expect(softNode.shaders.wgsl.fragment).toContain("u_sceneDepthTexture");

    // 5. worldDestructible
    const destrNode = worldDestructible({
      material: "timber",
      blocks: buildBrickWallSpec(3, 2, { material: "timber", staticBase: true }),
      breakThreshold: 1.0
    });
    const dStats = destrNode.step(1 / 60);
    expect(dStats.activeWelds).toBeGreaterThan(0);
    const destrJson = destrNode.toJSON();
    expect(destrJson.kind).toBe("group");
    // One instanced fragment batch per block material, one instance per block (audit row 12).
    const destrInstances = destrJson.children.reduce((sum, child) => sum + ((child as { instances?: unknown[] }).instances?.length ?? 0), 0);
    expect(destrInstances).toBe(6);

    // 6. geometrySliceSolid
    const sliced = geometrySliceSolid(createUnitCubeMesh(), [0, 1, 0], 0);
    expect(sliced.cutLoopCount).toBe(1);
    expect(sliced.positive.kind).toBe("aura-custom-geometry");
    expect(sliced.negative.kind).toBe("aura-custom-geometry");
    expect(sliced.positiveStats.capTriangles).toBeGreaterThanOrEqual(2);
    expect(sliced.negativeNode({ name: "bottom-half" }).toJSON().name).toBe("bottom-half");

    // 7. physicsParticleFluids
    const fluidNode = physicsParticleFluids({ mode: "liquid", maxParticles: 128, viscosity: 0.03 });
    expect(fluidNode.emitBlock([0, 1.5, 0], [2, 2, 2])).toBe(8);
    const fMetrics = fluidNode.step(1 / 60);
    expect(fMetrics.activeParticles).toBe(8);
    expect(fluidNode.toJSON()).toMatchObject({ kind: "effect", effect: "particles", particleCount: 128, materialMode: "additive-glow" });
    // Mounted as a `points.stream` the app loop writes the live particles into (audit row 12).
    const fluidJson = toSceneNode(fluidNode) as AuraPointsNode;
    expect(fluidJson.kind).toBe("points");
    expect(fluidJson.stream?.capacity).toBe(128);
  });
});
