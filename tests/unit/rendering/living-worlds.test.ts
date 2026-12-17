import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ShaderSources } from "../../../packages/rendering/src/RenderDevice.js";

import {
  BOIDS_MAX_COUNT,
  BOID_PRESETS,
  FIREFLIES_MAX_COUNT,
  KuramotoFirefliesField,
  LEAVES_MAX_COUNT,
  LEAF_PRESETS,
  SpatialHashBoidsSystem,
  SwirlingLeavesField,
  computeExclusivePrefixSum,
  createBoidMeshGeometry,
  createBoidsComputeShaders,
  createBoidsRenderShaderSources,
  createFirefliesShaderSources,
  createSwirlingLeavesShaderSources
} from "../../../packages/rendering/src/world/living/GpuBoidsFlock.js";

import {
  CROWD_MAX_COUNT,
  CROWD_STANDARD_CLIPS,
  GpuCrowdController,
  bakeAnimatedCrowdImpostorAtlas,
  bakeVertexAnimationTexture,
  createCrowdImpostorShaderSources,
  createCrowdVatShaderSources,
  createSpectatorProxyMesh,
  createStandardCrowdClips,
  float16ToFloat32,
  float32ToFloat16,
  generateStadiumSeats,
  sampleVatVertexAtTime,
  unpackVatVertexFrame
} from "../../../packages/rendering/src/world/living/GpuCrowdVatImpostor.js";

import {
  BOTANICAL_SPECIES_38,
  BOTANICAL_SPECIES_38_MAP,
  BOTANICAL_SPECIES_IDS,
  BotanicalUnderstoryField,
  FoliageRustleField,
  LivingTreePhysicsController,
  OCTAHEDRAL_VIEW_COUNTS,
  OctahedralImpostorBaker,
  computeAlphaCoverage,
  computeDistanceAdaptiveAlphaCutoff,
  createOctahedralImpostorShaderSources,
  generateBotanicalTreeProxyMesh,
  generateCoveragePreservingMipChain,
  getBotanicalSpecies,
  octahedralDecode,
  octahedralEncode,
  sampleOctahedralTriplet,
  type BotanicalBiomeGroup,
  type BotanicalSpeciesId
} from "../../../packages/rendering/src/world/living/UniversalOctahedralImpostor.js";

function findGlslangValidator(): string | null {
  try {
    const bin = execFileSync("which", ["glslangValidator"], { encoding: "utf8" }).trim();
    return bin || null;
  } catch {
    return null;
  }
}

const GLSLANG_BIN = findGlslangValidator();

function assertBalancedDelimiters(source: string, label: string): void {
  let braces = 0;
  let parens = 0;
  let brackets = 0;
  for (const ch of source) {
    if (ch === "{") braces += 1;
    else if (ch === "}") braces -= 1;
    else if (ch === "(") parens += 1;
    else if (ch === ")") parens -= 1;
    else if (ch === "[") brackets += 1;
    else if (ch === "]") brackets -= 1;
    expect(braces, `${label}: negative brace depth`).toBeGreaterThanOrEqual(0);
    expect(parens, `${label}: negative paren depth`).toBeGreaterThanOrEqual(0);
    expect(brackets, `${label}: negative bracket depth`).toBeGreaterThanOrEqual(0);
  }
  expect(braces, `${label}: unbalanced braces`).toBe(0);
  expect(parens, `${label}: unbalanced parens`).toBe(0);
  expect(brackets, `${label}: unbalanced brackets`).toBe(0);
}

function validateGlslStage(source: string, stage: "vert" | "frag", label: string): void {
  expect(source, `${label}: missing #version 300 es`).toContain("#version 300 es");
  expect(source, `${label}: missing main()`).toMatch(/void\s+main\s*\(\s*\)/);
  assertBalancedDelimiters(source, `${label}.${stage}`);
  if (!GLSLANG_BIN) return;

  const dir = mkdtempSync(join(tmpdir(), "aura3d-wp10-glsl-"));
  const filePath = join(dir, `${label}.${stage}`);
  try {
    writeFileSync(filePath, source, "utf8");
    execFileSync(GLSLANG_BIN, ["-S", stage, filePath], { encoding: "utf8", stdio: "pipe" });
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; message?: string };
    throw new Error(
      `glslangValidator failed for ${label}.${stage}:\n${err.stdout ?? ""}\n${err.stderr ?? ""}\n${err.message ?? ""}`
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function validateDualShaderSources(src: ShaderSources, label: string): void {
  validateGlslStage(src.vertex, "vert", label);
  validateGlslStage(src.fragment, "frag", label);
  expect(src.webgpu, `${label}: missing webgpu shaders`).toBeDefined();
  expect(src.webgpu!.vertex, `${label}: missing WGSL @vertex`).toContain("@vertex");
  expect(src.webgpu!.fragment, `${label}: missing WGSL @fragment`).toContain("@fragment");
  expect(src.webgpu!.vertex, `${label}: missing @aura3d-bindings`).toContain("@aura3d-bindings");
  expect(src.webgpu!.fragment, `${label}: missing @aura3d-bindings`).toContain("@aura3d-bindings");
  assertBalancedDelimiters(src.webgpu!.vertex, `${label}.wgsl.vert`);
  assertBalancedDelimiters(src.webgpu!.fragment, `${label}.wgsl.frag`);
  expect(src.portableBindings?.length ?? 0, `${label}: missing portableBindings`).toBeGreaterThan(0);
}

describe("WP-10 Living Worlds — Spatial-Hash Boids, Leaves & Kuramoto Fireflies", () => {
  it("computes exact exclusive prefix sums matching Blelloch layout", () => {
    const counts = new Uint32Array([3, 0, 5, 2, 0, 7, 1]);
    const offsets = computeExclusivePrefixSum(counts);
    expect(Array.from(offsets)).toEqual([0, 3, 3, 8, 10, 10, 17]);
    const reused = new Uint32Array(counts.length);
    const same = computeExclusivePrefixSum(counts, reused);
    expect(same).toBe(reused);
    expect(Array.from(same)).toEqual([0, 3, 3, 8, 10, 10, 17]);
  });

  it("simulates spatial-hash boids deterministically with valid cell permutation across all presets", () => {
    for (const preset of BOID_PRESETS) {
      const a = new SpatialHashBoidsSystem({ preset, count: 64, seed: 777, bounds: [16, 10, 16] });
      const b = new SpatialHashBoidsSystem({ preset, count: 64, seed: 777, bounds: [16, 10, 16] });
      let idxA = a.step(1 / 60);
      let idxB = b.step(1 / 60);
      for (let s = 0; s < 5; s += 1) {
        idxA = a.step(1 / 60);
        idxB = b.step(1 / 60);
      }

      expect(a.positions).toEqual(b.positions);
      expect(a.velocities).toEqual(b.velocities);
      expect(idxA.sortedIndices).toEqual(idxB.sortedIndices);
      expect(idxA.cellCounts).toEqual(idxB.cellCounts);
      expect(idxA.cellOffsets).toEqual(idxB.cellOffsets);

      // Sum of cell counts equals total boids, and sortedIndices is an exact permutation of 0..count-1.
      let totalCounted = 0;
      for (let c = 0; c < idxA.cellCounts.length; c += 1) totalCounted += idxA.cellCounts[c]!;
      expect(totalCounted).toBe(64);
      const seen = new Set(idxA.sortedIndices);
      expect(seen.size).toBe(64);

      const metrics = a.getMetrics();
      expect(metrics.count).toBe(64);
      expect(metrics.meanSpeed).toBeGreaterThan(0);
      expect(metrics.polarization).toBeGreaterThanOrEqual(0);
      expect(metrics.polarization).toBeLessThanOrEqual(1.0001);

      const mesh = createBoidMeshGeometry(preset);
      expect(mesh.vertexCount).toBeGreaterThan(3);
      expect(mesh.triangleCount).toBeGreaterThan(1);
      expect(mesh.wingMasks.length).toBe(mesh.vertexCount);
    }
  });

  it("steers boids away from sphere and box colliders", () => {
    const flock = new SpatialHashBoidsSystem({
      preset: "birds",
      count: 48,
      seed: 1234,
      bounds: [8, 6, 8],
      avoidColliders: true,
      colliders: [
        { kind: "sphere", center: [0, 0, 0], radius: 3.5 },
        { kind: "box", min: [3, -2, -2], max: [5, 2, 2] }
      ]
    });
    for (let i = 0; i < 15; i += 1) flock.step(1 / 60);
    expect(flock.getMetrics().colliderAvoidanceEvents).toBeGreaterThan(0);
    const packed = flock.packInstanceBuffer();
    expect(packed.length).toBe(48 * 8);
    expect(packed.every((v) => Number.isFinite(v))).toBe(true);
  });

  it("simulates swirling sakura, autumn, and confetti leaves deterministically", () => {
    for (const preset of LEAF_PRESETS) {
      const l1 = new SwirlingLeavesField({ preset, count: 40, seed: 303, windTurbulence: 1.5, swirlRadius: 12 });
      const l2 = new SwirlingLeavesField({ preset, count: 40, seed: 303, windTurbulence: 1.5, swirlRadius: 12 });
      for (let i = 0; i < 6; i += 1) {
        l1.step(1 / 30);
        l2.step(1 / 30);
      }
      expect(l1.positions).toEqual(l2.positions);
      expect(l1.rotations).toEqual(l2.rotations);
      const buf = l1.packInstanceBuffer();
      expect(buf.length).toBe(40 * 8);
      expect(buf.every((v) => Number.isFinite(v))).toBe(true);
    }
  });

  it("synchronizes Kuramoto firefly phases under coupling (r increases toward 1)", () => {
    const uncoupled = new KuramotoFirefliesField({ count: 96, syncPulse: 0, frequencySpread: 0.4, seed: 42 });
    const coupled = new KuramotoFirefliesField({ count: 96, syncPulse: 3.6, frequencySpread: 0.25, seed: 42 });
    const coupledClone = new KuramotoFirefliesField({ count: 96, syncPulse: 3.6, frequencySpread: 0.25, seed: 42 });

    const initialR = coupled.computeOrderParameter().r;
    let rUncoupled = uncoupled.computeOrderParameter().r;
    let rCoupled = initialR;
    for (let i = 0; i < 240; i += 1) {
      rUncoupled = uncoupled.step(0.05).r;
      rCoupled = coupled.step(0.05).r;
      coupledClone.step(0.05);
    }

    expect(coupled.phases).toEqual(coupledClone.phases);
    expect(rCoupled).toBeGreaterThan(0.85);
    expect(rCoupled).toBeGreaterThan(initialR + 0.4);
    expect(rCoupled).toBeGreaterThan(rUncoupled + 0.4);
    for (let i = 0; i < coupled.intensities.length; i += 1) {
      expect(coupled.intensities[i]!).toBeGreaterThanOrEqual(0);
      expect(coupled.intensities[i]!).toBeLessThanOrEqual(1);
    }
    expect(coupled.packInstanceBuffer().length).toBe(96 * 6);
  });
});

describe("WP-10 Living Worlds — GPU VAT Crowd Baker & Animated Impostors", () => {
  it("round-trips IEEE-754 half-floats accurately and clamps infinities", () => {
    const samples = [0, -0, 1, -1, 0.5, 3.140625, -12.75, 0.0001220703125, 1024];
    for (const val of samples) {
      const h = float32ToFloat16(val);
      const dec = float16ToFloat32(h);
      expect(Math.abs(dec - val)).toBeLessThan(Math.max(1e-3, Math.abs(val) * 1e-3));
    }
    expect(Number.isNaN(float16ToFloat32(float32ToFloat16(Number.NaN)))).toBe(true);
    expect(Math.abs(float16ToFloat32(float32ToFloat16(1e9)))).toBeLessThanOrEqual(65504);
  });

  it("bakes RGBA16F and RGBA32F VAT atlases and unpacks animated frames accurately", () => {
    const mesh = createSpectatorProxyMesh();
    const clips = createStandardCrowdClips(["idle", "cheer", "wave"]);
    const vat16 = bakeVertexAnimationTexture(mesh, clips, { fps: 12, format: "rgba16f" });
    const vat32 = bakeVertexAnimationTexture(mesh, clips, { fps: 12, format: "rgba32f" });

    expect(vat16.vertexCount).toBe(mesh.positions.length / 3);
    expect(vat16.clips.length).toBe(3);
    expect(vat16.totalFrames).toBe(vat32.totalFrames);
    expect(vat16.positionData).toBeInstanceOf(Uint16Array);
    expect(vat32.positionData).toBeInstanceOf(Float32Array);

    const cheerRange = vat16.clips.find((c) => c.name === "cheer")!;
    const midLocalFrame = Math.floor(cheerRange.frameCount / 2);
    const vMid16 = unpackVatVertexFrame(vat16, "cheer", 0, midLocalFrame);
    const vMid32 = unpackVatVertexFrame(vat32, "cheer", 0, midLocalFrame);
    for (let k = 0; k < 3; k += 1) {
      expect(Math.abs(vMid16.position[k]! - vMid32.position[k]!)).toBeLessThan(0.01);
      expect(Math.abs(vMid16.normal[k]! - vMid32.normal[k]!)).toBeLessThan(0.02);
    }

    const sampled = sampleVatVertexAtTime(vat32, "wave", 0, 0.35);
    expect(sampled.position.every((n) => Number.isFinite(n))).toBe(true);
    const nLen = Math.hypot(sampled.normal[0], sampled.normal[1], sampled.normal[2]);
    expect(Math.abs(nLen - 1)).toBeLessThan(1e-3);

    const crowdImp = bakeAnimatedCrowdImpostorAtlas(mesh, vat16, {
      viewGridDim: 6,
      poseFramesPerClip: 2,
      tileResolution: 8
    });
    expect(crowdImp.atlasWidth).toBe(48);
    expect(crowdImp.atlasHeight).toBe(48 * 6);
    expect(computeAlphaCoverage(crowdImp.albedoAtlas, 0.5)).toBeGreaterThan(0.05);
  });

  it("partitions stadium crowd LOD bands and propagates Mexican wave animations", () => {
    const seats = generateStadiumSeats({ count: 300, innerRadius: 15 });
    expect(seats.positions.length).toBe(900);

    const crowd = new GpuCrowdController({
      count: 300,
      clips: CROWD_STANDARD_CLIPS,
      mode: "hybrid",
      lodImpostorDistance: 24,
      cullDistance: 80,
      excitement: 0.4,
      seed: 99
    });
    crowd.triggerStadiumWave(0, 1.5, 0.9);
    crowd.step(0.25);

    const lod = crowd.classifyLod([20, 2, 0]);
    expect(lod.vatCount + lod.impostorCount + lod.culledCount).toBe(300);
    expect(lod.vatCount).toBeGreaterThan(0);
    expect(lod.impostorCount).toBeGreaterThan(0);

    const waveIdx = crowd.clips.indexOf("wave");
    let wavingCount = 0;
    for (let i = 0; i < crowd.count; i += 1) {
      if (crowd.clipB[i] === waveIdx) wavingCount += 1;
    }
    expect(wavingCount).toBeGreaterThan(0);
    expect(crowd.packInstanceBuffer(lod.vatIndices).length).toBe(lod.vatCount * 12);
  });
});

describe("WP-10 Living Worlds — Universal Octahedral Impostors, Alpha Preservation, Understory, Rustle & 38 Species", () => {
  it("round-trips hemi-octahedral UV encode/decode with error < 1e-4 across the upper hemisphere", () => {
    let maxErr = 0;
    for (let elevDeg = 0; elevDeg <= 90; elevDeg += 10) {
      const elev = (elevDeg * Math.PI) / 180;
      const y = Math.sin(elev);
      const r = Math.cos(elev);
      for (let azDeg = 0; azDeg < 360; azDeg += 15) {
        const az = (azDeg * Math.PI) / 180;
        const dir = [Math.cos(az) * r, y, Math.sin(az) * r] as const;
        const [u, v] = octahedralEncode(dir);
        expect(u).toBeGreaterThanOrEqual(-1e-9);
        expect(u).toBeLessThanOrEqual(1 + 1e-9);
        expect(v).toBeGreaterThanOrEqual(-1e-9);
        expect(v).toBeLessThanOrEqual(1 + 1e-9);
        const dec = octahedralDecode(u, v);
        const err = Math.hypot(dec[0] - dir[0], dec[1] - dir[1], dec[2] - dir[2]);
        if (err > maxErr) maxErr = err;
      }
    }
    expect(maxErr).toBeLessThan(1e-4);

    const triplet = sampleOctahedralTriplet([0.4, 0.7, -0.55], 12);
    const wSum = triplet.weights[0] + triplet.weights[1] + triplet.weights[2];
    expect(Math.abs(wSum - 1)).toBeLessThan(1e-6);
    for (const w of triplet.weights) {
      expect(w).toBeGreaterThanOrEqual(0);
      expect(w).toBeLessThanOrEqual(1);
    }
  });

  it("bakes 64-view and 144-view octahedral impostor atlases with coverage-preserving mips & parallax sampling", async () => {
    const mesh = generateBotanicalTreeProxyMesh("oak", 17);
    for (const views of OCTAHEDRAL_VIEW_COUNTS) {
      const baker = new OctahedralImpostorBaker({
        views,
        tileResolution: 8,
        parallax: true,
        coverageMips: true,
        mipLevels: 3
      });
      const atlas = baker.bake(mesh);
      const atlasAsync = await baker.bakeAsync(mesh);
      expect(atlas.views).toBe(views);
      expect(atlas.gridDim).toBe(views === 64 ? 8 : 12);
      expect(atlas.atlasWidth).toBe(atlas.gridDim * 8);
      expect(atlas.albedoAtlas).toEqual(atlasAsync.albedoAtlas);
      expect(atlas.mipChain.length).toBe(3);

      const mip0Cov = atlas.mipChain[0]!.coverage;
      expect(mip0Cov).toBeGreaterThan(0.15);
      // Compare coverage-preserving mip1 vs naive mip1 without coverage scaling.
      const naiveChain = generateCoveragePreservingMipChain(
        atlas.albedoAtlas,
        atlas.normalDepthAtlas,
        atlas.atlasWidth,
        atlas.atlasHeight,
        3,
        0.5,
        false
      );
      expect(Math.abs(atlas.mipChain[1]!.coverage - mip0Cov)).toBeLessThanOrEqual(
        Math.abs(naiveChain[1]!.coverage - mip0Cov) + 0.05
      );

      const sample = baker.sampleParallaxView(atlas, [0.5, 0.65, 0.57], [0.5, 0.5]);
      expect(sample.alpha).toBeGreaterThan(0.5);
      expect(Math.abs(Math.hypot(sample.normal[0], sample.normal[1], sample.normal[2]) - 1)).toBeLessThan(1e-3);

      const workerJob = baker.createWorkerJobPayload(mesh);
      expect(workerJob.jobType).toBe("aura3d.octahedral-impostor-bake.v1");
      expect(workerJob.options.views).toBe(views);
    }
  });

  it("enforces distance-adaptive canopy alpha cutoff monotonicity", () => {
    const distances = [0, 5, 12, 24, 48, 80, 110, 140, 220, 400];
    const cutoffs = distances.map((d) => computeDistanceAdaptiveAlphaCutoff(d));
    for (let i = 1; i < cutoffs.length; i += 1) {
      expect(cutoffs[i]!).toBeLessThanOrEqual(cutoffs[i - 1]!);
    }
    expect(cutoffs[0]).toBeCloseTo(0.5, 6);
    expect(cutoffs[cutoffs.length - 1]!).toBeCloseTo(0.18, 6);
    expect(cutoffs[5]!).toBeLessThan(cutoffs[2]!);
  });

  it("simulates layered botanical understory with hanging ivy and proximity foliage rustle", () => {
    const u1 = new BotanicalUnderstoryField({
      ferns: 45,
      shrubs: 20,
      hangingIvy: true,
      ivyTendrils: 16,
      distanceAlphaPreservation: true,
      seed: 55
    });
    const u2 = new BotanicalUnderstoryField({
      ferns: 45,
      shrubs: 20,
      hangingIvy: true,
      ivyTendrils: 16,
      distanceAlphaPreservation: true,
      seed: 55
    });
    expect(u1.ferns.length).toBe(45);
    expect(u1.shrubs.length).toBe(20);
    expect(u1.ivyTendrils.length).toBe(16);
    u1.step(0.4, 1.5, 0.5);
    u2.step(0.4, 1.5, 0.5);
    expect(u1.packInstanceBuffer()).toEqual(u2.packInstanceBuffer());
    expect(u1.packInstanceBuffer().length).toBe((45 + 20 + 16) * 8);
    expect(Math.hypot(u1.ivyTendrils[0]!.swayOffset[0], u1.ivyTendrils[0]!.swayOffset[1])).toBeGreaterThan(0);

    const noPres = new BotanicalUnderstoryField({ ferns: 4, shrubs: 2, hangingIvy: false, distanceAlphaPreservation: false });
    expect(noPres.ivyTendrils.length).toBe(0);
    expect(u1.computeAlphaCutoff(120)).toBeLessThan(noPres.computeAlphaCutoff(120));

    const rustle = new FoliageRustleField({ bendRadius: 2.5, windGust: 0.4, springReturn: 10 });
    rustle.setInteractors([{ id: "hero", position: [-0.8, 0, 0], velocity: [3.2, 0, 0], radius: 0.5 }]);
    let pushed = rustle.step(0.05, [0, 0, 0], [0, 0]);
    for (let i = 0; i < 8; i += 1) pushed = rustle.step(0.05, [0, 0, 0], [0, 0]);
    expect(pushed.activeInteractors).toBe(1);
    expect(pushed.bend[0]).toBeGreaterThan(0.1);
    expect(pushed.rustleIntensity).toBeGreaterThan(0.3);
    expect(rustle.packUniformBuffer()[3]).toBeCloseTo(3.0, 5);

    // Interactor leaves -> spring returns toward rest.
    rustle.setInteractors([]);
    let relaxed = pushed;
    for (let i = 0; i < 40; i += 1) relaxed = rustle.step(0.05, [0, 0, 0], [0, 0]);
    expect(Math.abs(relaxed.bend[0])).toBeLessThan(Math.abs(pushed.bend[0]) * 0.4);
  });

  it("drives 3-tier hierarchical living tree bending (trunk -> primary branches -> twig/leaf contact)", () => {
    const stiff = new LivingTreePhysicsController({ species: "redwood", trunkStiffness: 2.2, branchFlex: 0.35, leafContact: true });
    const flexible = new LivingTreePhysicsController({ species: "willow", trunkStiffness: 0.7, branchFlex: 1.2, leafContact: true });
    const noContact = new LivingTreePhysicsController({ species: "willow", trunkStiffness: 0.7, branchFlex: 1.2, leafContact: false });

    const hero = [{ id: "player", position: [1.0, 3.2, 0.2] as const, radius: 0.8 }];
    let sStiff = stiff.getState();
    let sFlex = flexible.getState();
    let sNoContact = noContact.getState();
    for (let i = 0; i < 30; i += 1) {
      sStiff = stiff.step(0.04, [4.5, 1.2], hero);
      sFlex = flexible.step(0.04, [4.5, 1.2], hero);
      sNoContact = noContact.step(0.04, [4.5, 1.2], hero);
    }

    const stiffTrunkMag = Math.hypot(sStiff.trunkBend[0], sStiff.trunkBend[1]);
    const flexTrunkMag = Math.hypot(sFlex.trunkBend[0], sFlex.trunkBend[1]);
    expect(stiffTrunkMag).toBeGreaterThan(0);
    expect(flexTrunkMag).toBeGreaterThan(stiffTrunkMag * 1.5);
    expect(Math.abs(sFlex.twigFlutter)).toBeGreaterThan(0);
    expect(sFlex.totalTipDisplacement).toBeGreaterThan(flexTrunkMag);

    const flexContactMag = Math.hypot(...sFlex.leafContactDisplacement);
    const noContactMag = Math.hypot(...sNoContact.leafContactDisplacement);
    expect(flexContactMag).toBeGreaterThan(0.05);
    expect(noContactMag).toBe(0);

    const rootDisp = flexible.evaluateVertexDisplacement(0, 0, 0);
    const tipDisp = flexible.evaluateVertexDisplacement(1, 0, 1);
    expect(Math.hypot(...rootDisp)).toBe(0);
    expect(Math.hypot(...tipDisp)).toBeGreaterThan(0.2);
  });

  it("exposes all 38 distinct botanical species across all 6 biome groups with valid proxy meshes", () => {
    expect(BOTANICAL_SPECIES_38.length).toBe(38);
    expect(BOTANICAL_SPECIES_IDS.length).toBe(38);
    expect(new Set(BOTANICAL_SPECIES_IDS).size).toBe(38);

    // Original 7 species + signature PRD species present.
    const required: readonly BotanicalSpeciesId[] = [
      "oak", "pine", "aspen", "ash", "mangrove", "palm", "bush",
      "banyan", "sakura", "redwood", "joshua-tree", "coconut-palm", "saguaro", "agave", "aloe-tree"
    ];
    for (const id of required) {
      expect(BOTANICAL_SPECIES_38_MAP[id]).toBeDefined();
    }

    const biomesSeen = new Set<BotanicalBiomeGroup>();
    for (const sp of BOTANICAL_SPECIES_38) {
      biomesSeen.add(sp.biome);
      expect(getBotanicalSpecies(sp.id)).toBe(sp);
      expect(sp.trunkHeight).toBeGreaterThan(0);
      expect(sp.trunkRadius).toBeGreaterThan(0);
      expect(sp.canopySpread).toBeGreaterThan(0);
      expect(sp.trunkStiffness).toBeGreaterThan(0);
      expect(sp.branchFlex).toBeGreaterThan(0);
      for (const rgb of [sp.barkColor, sp.foliageColor, sp.autumnColor]) {
        expect(rgb.every((c) => c >= 0 && c <= 1)).toBe(true);
      }
      const mesh = generateBotanicalTreeProxyMesh(sp.id, 7);
      expect(mesh.positions.length).toBeGreaterThanOrEqual(24);
      expect(mesh.indices.length).toBeGreaterThanOrEqual(36);
    }
    expect(Array.from(biomesSeen).sort()).toEqual([
      "alpine", "desert", "palm", "succulent", "temperate", "tropical"
    ]);
  });
});

describe("WP-10 Living Worlds — Dual WGSL + GLSL ES 3.00 Shaders & RangeError Guards", () => {
  it("validates all dual WGSL + GLSL ES 3.00 shaders and WebGPU compute passes", () => {
    const compute = createBoidsComputeShaders();
    for (const [name, wgsl] of [
      ["countCells", compute.countCellsWgsl],
      ["prefixSum", compute.prefixSumWgsl],
      ["scatterSort", compute.scatterSortWgsl],
      ["simulate", compute.simulateBoidsWgsl]
    ] as const) {
      expect(wgsl, `boids.${name}: missing @compute`).toContain("@compute");
      assertBalancedDelimiters(wgsl, `boids.${name}`);
    }

    validateDualShaderSources(createBoidsRenderShaderSources(), "boids-render");
    validateDualShaderSources(createSwirlingLeavesShaderSources(), "swirling-leaves");
    validateDualShaderSources(createFirefliesShaderSources(), "kuramoto-fireflies");
    validateDualShaderSources(createCrowdVatShaderSources(), "crowd-vat");
    validateDualShaderSources(createCrowdImpostorShaderSources(), "crowd-impostor");
    validateDualShaderSources(createOctahedralImpostorShaderSources(), "universal-octahedral-impostor");
  });

  it("throws RangeError on invalid inputs across all WP-10 modules", () => {
    expect(() => new SpatialHashBoidsSystem({ preset: "dragons" as never })).toThrow(RangeError);
    expect(() => new SpatialHashBoidsSystem({ count: 0 })).toThrow(RangeError);
    expect(() => new SpatialHashBoidsSystem({ count: BOIDS_MAX_COUNT + 1 })).toThrow(RangeError);
    expect(() => new SpatialHashBoidsSystem({ bounds: [-1, 5, 5] })).toThrow(RangeError);
    expect(() => new SpatialHashBoidsSystem({ count: 4 }).step(-0.1)).toThrow(RangeError);

    expect(() => new SwirlingLeavesField({ preset: "snow" as never })).toThrow(RangeError);
    expect(() => new SwirlingLeavesField({ count: LEAVES_MAX_COUNT + 1 })).toThrow(RangeError);
    expect(() => new SwirlingLeavesField({ swirlRadius: 0 })).toThrow(RangeError);

    expect(() => new KuramotoFirefliesField({ count: FIREFLIES_MAX_COUNT + 1 })).toThrow(RangeError);
    expect(() => new KuramotoFirefliesField({ syncPulse: -1 })).toThrow(RangeError);
    expect(() => new KuramotoFirefliesField({ area: [10, 0, 10] })).toThrow(RangeError);

    expect(() => generateStadiumSeats({ count: CROWD_MAX_COUNT + 1 })).toThrow(RangeError);
    expect(() => new GpuCrowdController({ mode: "meshlets" as never })).toThrow(RangeError);
    expect(() => new GpuCrowdController({ excitement: 1.5 })).toThrow(RangeError);
    expect(() => new GpuCrowdController({ count: 10 }).triggerStadiumWave(0, 1, 0)).toThrow(RangeError);

    expect(() => octahedralEncode([Number.NaN, 1, 0])).toThrow(RangeError);
    expect(() => octahedralDecode(Number.POSITIVE_INFINITY, 0.5)).toThrow(RangeError);
    expect(() => sampleOctahedralTriplet([0, 1, 0], 1)).toThrow(RangeError);
    expect(() => new OctahedralImpostorBaker({ views: 32 as never })).toThrow(RangeError);
    expect(() => new OctahedralImpostorBaker({ tileResolution: 2 })).toThrow(RangeError);
    expect(() => new OctahedralImpostorBaker({ views: 64 }).bake({
      positions: new Float32Array([0, 0, 0]),
      indices: new Uint16Array([0, 1, 2])
    })).toThrow(RangeError);
    expect(() => computeDistanceAdaptiveAlphaCutoff(-1)).toThrow(RangeError);
    expect(() => computeDistanceAdaptiveAlphaCutoff(10, { baseCutoff: 0.4, minCutoff: 0.6 })).toThrow(RangeError);
    expect(() => computeDistanceAdaptiveAlphaCutoff(10, { nearDistance: 50, farDistance: 20 })).toThrow(RangeError);
    expect(() => new BotanicalUnderstoryField({ ferns: -5 })).toThrow(RangeError);
    expect(() => new FoliageRustleField({ bendRadius: 0 })).toThrow(RangeError);
    expect(() => new FoliageRustleField({ springReturn: -2 })).toThrow(RangeError);
    expect(() => new LivingTreePhysicsController({ trunkStiffness: 0 })).toThrow(RangeError);
    expect(() => getBotanicalSpecies("mystery-tree" as BotanicalSpeciesId)).toThrow(RangeError);
  });
});
