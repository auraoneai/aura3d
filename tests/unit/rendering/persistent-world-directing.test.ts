import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  BulletTimeController,
  IMPACT_CRUMPLE_GLSL_FRAG,
  IMPACT_CRUMPLE_GLSL_VERT,
  IMPACT_CRUMPLE_WGSL,
  ImpactCrumpleController,
  createImpactCrumpleShaderSpec,
  generateSplinterBurst
} from "../../../packages/rendering/src/vfx/ImpactCrumpleAndSplinters.js";
import {
  bakeDemNormalAndSlopeMaps,
  bootstrapDemTerrainParallel,
  buildDemAutoBiomeWiring,
  buildUsgs3DepExportUrl,
  decodeDemBin,
  encodeDemBin,
  encodeGeoTiffDem,
  parseDemElevationTile,
  parseGeoTiffDem,
  planInterleavedTerrainRows,
  resampleDemGrid,
  bakeDemRows,
  type DemElevationTile
} from "../../../packages/rendering/src/world/terrain/UsgsDemTerrainLoader.js";
import {
  ProceduralSoundscape,
  decodeStereoWavHeader,
  encodeStereoWav,
  type SoundscapeEvent
} from "../../../packages/rendering/src/audio/ProceduralSoundscape.js";
import {
  PersistentWorldController,
  StaticBufferResidencyTracker
} from "../../../packages/engine/src/agent-api/world/PersistentWorldTakes.js";
import {
  ARTICULATED_PREFAB_ARCHETYPES,
  BeveledGeometryForge,
  buildArticulatedPrefab
} from "../../../packages/engine/src/agent-api/nodes/prefabs/ArticulatedPrefabs.js";
import {
  audioSoundscape,
  cameraTakes,
  createPersistentWorldController,
  effectsMetalDent,
  effectsSplinterBurst,
  geometryImpactCrumple,
  prefabsArticulated,
  rendererResidency,
  timeBulletTime,
  worldLayers,
  worldResetDeformations,
  worldRestore,
  worldSnapshot,
  worldTerrainDem
} from "../../../packages/engine/src/agent-api/packs/directingPack.js";
import {
  accumulateLinearLightSubframes,
  buildFfmpegRenderArgs,
  computeShutterWeights,
  runRenderTakeCommand
} from "../../../packages/aura3d-cli/src/commands/renderTake.js";
import { runBuildStandaloneCommand } from "../../../packages/aura3d-cli/src/commands/buildStandalone.js";
import { runAssetsTerrainCommand } from "../../../packages/aura3d-cli/src/commands/assetsTerrain.js";
import {
  buildReferenceGridSvgAndPng,
  handleReferenceGridTool
} from "../../../packages/aura3d-mcp/src/referenceGrid.js";
import {
  handleCompareTakesTool,
  stitchSideBySideContactSheet
} from "../../../packages/aura3d-mcp/src/compareTakes.js";
import { TOOLS } from "../../../packages/aura3d-mcp/src/tools.js";
import { decodePng, encodeRgbPng, type RgbImage } from "../../../packages/aura3d-mcp/src/pngMetrics.js";
import { createServer } from "../../../packages/aura3d-mcp/src/protocol.js";
import { context, makeProject } from "../aura3d-mcp/helpers.js";

function buildGridPanelMesh(cols = 8, rows = 8, width = 2.0, height = 1.2): {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint16Array;
  colliderPositions: Float32Array;
} {
  const count = cols * rows;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = (r * cols + c) * 3;
      positions[idx] = (c / (cols - 1) - 0.5) * width;
      positions[idx + 1] = (r / (rows - 1) - 0.5) * height;
      positions[idx + 2] = 0;
      normals[idx] = 0;
      normals[idx + 1] = 0;
      normals[idx + 2] = 1;
    }
  }
  const indices: number[] = [];
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c;
      const b = a + 1;
      const d = a + cols;
      const e = d + 1;
      indices.push(a, b, e, a, e, d);
    }
  }
  return {
    positions,
    normals,
    indices: new Uint16Array(indices),
    colliderPositions: new Float32Array(positions)
  };
}

function makeSampleDemTile(width = 16, height = 16): DemElevationTile {
  const elevations = new Float32Array(width * height);
  let minE = Infinity;
  let maxE = -Infinity;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const nx = x / (width - 1);
      const ny = y / (height - 1);
      // Half mountainous ridge (top half), half flat valley (bottom half) to stress row scheduler.
      const mountainWeight = ny < 0.5 ? 1.0 : 0.08;
      const e =
        100 +
        mountainWeight *
          (220 * Math.sin(nx * Math.PI * 2.5) * Math.cos(ny * Math.PI * 3.0) +
            140 * Math.abs(Math.cos(nx * Math.PI * 4.0)));
      elevations[y * width + x] = e;
      if (e < minE) minE = e;
      if (e > maxE) maxE = e;
    }
  }
  return {
    width,
    height,
    elevations,
    minElevation: minE,
    maxElevation: maxE,
    boundsMeters: [1600, 1600],
    geoBounds: { minLon: -122.5, minLat: 47.5, maxLon: -122.3, maxLat: 47.7 },
    source: "unit-fixture"
  };
}

function makeSolidRgb(width: number, height: number, r: number, g: number, b: number): RgbImage {
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    rgb[i * 3] = r;
    rgb[i * 3 + 1] = g;
    rgb[i * 3 + 2] = b;
  }
  return { width, height, rgb };
}

function makeDeflateGeoTiffFloat32(tile: DemElevationTile): Uint8Array {
  const count = tile.width * tile.height;
  const raw = new Uint8Array(count * 4);
  const rawView = new DataView(raw.buffer);
  for (let i = 0; i < count; i++) rawView.setFloat32(i * 4, tile.elevations[i]!, true);
  const deflated = deflateSync(raw);

  const tagCount = 9;
  const ifdOffset = 8;
  const ifdBytes = 2 + tagCount * 12 + 4;
  const stripOffset = ifdOffset + ifdBytes;
  const out = new Uint8Array(stripOffset + deflated.byteLength);
  const view = new DataView(out.buffer);
  out[0] = 0x49;
  out[1] = 0x49;
  view.setUint16(2, 42, true);
  view.setUint32(4, ifdOffset, true);
  view.setUint16(ifdOffset, tagCount, true);
  let pos = ifdOffset + 2;
  const entry = (tag: number, type: number, cnt: number, val: number): void => {
    view.setUint16(pos, tag, true);
    view.setUint16(pos + 2, type, true);
    view.setUint32(pos + 4, cnt, true);
    if (type === 3 && cnt === 1) view.setUint16(pos + 8, val, true);
    else view.setUint32(pos + 8, val, true);
    pos += 12;
  };
  entry(256, 4, 1, tile.width);
  entry(257, 4, 1, tile.height);
  entry(258, 3, 1, 32);
  entry(259, 3, 1, 8); // Deflate compression
  entry(273, 4, 1, stripOffset);
  entry(277, 3, 1, 1);
  entry(278, 4, 1, tile.height);
  entry(279, 4, 1, deflated.byteLength);
  entry(339, 3, 1, 3); // IEEE float
  view.setUint32(pos, 0, true);
  out.set(deflated, stripOffset);
  return out;
}

describe("WP-20: ImpactCrumple, Anisotropic Splinters & Bullet-Time", () => {
  it("deforms vertices + synced collider, exposes paint scratch mask, ships dual WGSL+GLSL, and resets cleanly", () => {
    const mesh = buildGridPanelMesh(8, 8);
    const originalPositions = new Float32Array(mesh.positions);
    const originalNormals = new Float32Array(mesh.normals);

    const crumple = new ImpactCrumpleController(mesh, {
      stiffness: 1.2,
      creaseSharpness: 0.7,
      maxDepth: 0.4,
      paintScratchAmount: 0.85,
      syncCollider: true
    });

    expect(crumple.deformationEnergy).toBe(0);
    crumple.impact([0, 0, 0], [0, 0, -18], 0.75);

    expect(crumple.deformationEnergy).toBeGreaterThan(0);
    expect(crumple.impacts).toHaveLength(1);
    expect(crumple.colliderPositions).not.toBeNull();
    // Collider vertex positions must stay synced with deformed render positions.
    expect(Array.from(crumple.colliderPositions!)).toEqual(Array.from(crumple.deformedPositions));

    // At least one central vertex moved inward along -Z without exceeding maxDepth.
    let maxDisplacement = 0;
    let maxScratch = 0;
    for (let i = 0; i < mesh.positions.length / 3; i++) {
      const dx = crumple.deformedPositions[i * 3]! - originalPositions[i * 3]!;
      const dy = crumple.deformedPositions[i * 3 + 1]! - originalPositions[i * 3 + 1]!;
      const dz = crumple.deformedPositions[i * 3 + 2]! - originalPositions[i * 3 + 2]!;
      maxDisplacement = Math.max(maxDisplacement, Math.hypot(dx, dy, dz));
      maxScratch = Math.max(maxScratch, crumple.paintScratchMask[i]!);
    }
    expect(maxDisplacement).toBeGreaterThan(0.05);
    expect(maxDisplacement).toBeLessThanOrEqual(0.4001);
    expect(maxScratch).toBeGreaterThan(0.1);

    const uniformsA = crumple.getShaderUniforms();
    const uniformsB = crumple.getShaderUniforms();
    expect(uniformsA).toBe(uniformsB); // zero-allocation steady-frame uniform snapshot
    expect(uniformsA.impactCount).toBe(1);

    // Dual WGSL + GLSL ES 3.00 parity shaders present and well-formed.
    const shaderSpec = createImpactCrumpleShaderSpec();
    expect(shaderSpec.id).toBe("aura-impact-crumple");
    expect(IMPACT_CRUMPLE_WGSL).toContain("auraEvaluateImpactCrumple");
    expect(IMPACT_CRUMPLE_WGSL).toContain("auraApplyPaintScratchSurface");
    expect(IMPACT_CRUMPLE_GLSL_VERT).toContain("#version 300 es");
    expect(IMPACT_CRUMPLE_GLSL_FRAG).toContain("#version 300 es");

    // Non-destructive reset restores exact bit-for-bit original positions, normals, collider, and zero energy.
    crumple.reset();
    expect(crumple.deformationEnergy).toBe(0);
    expect(crumple.impacts).toHaveLength(0);
    expect(Array.from(crumple.deformedPositions)).toEqual(Array.from(originalPositions));
    expect(Array.from(crumple.deformedNormals)).toEqual(Array.from(originalNormals));
    expect(Array.from(crumple.colliderPositions!)).toEqual(Array.from(originalPositions));
    expect(crumple.paintScratchMask.every((v) => v === 0)).toBe(true);
  });

  it("generates deterministic anisotropic wood-grain splinter bursts aligned to grainAxis", () => {
    const burstA = generateSplinterBurst({
      origin: [1, 2, 3],
      direction: [0, 0.2, 1],
      grainAxis: [1, 0, 0],
      count: 36,
      bulletTimeScale: 0.25,
      seed: 99
    });
    const burstB = generateSplinterBurst({
      origin: [1, 2, 3],
      direction: [0, 0.2, 1],
      grainAxis: [1, 0, 0],
      count: 36,
      bulletTimeScale: 0.25,
      seed: 99
    });

    expect(burstA.shards).toHaveLength(36);
    expect(burstA.shards[0]!.velocity).toEqual(burstB.shards[0]!.velocity);
    for (const shard of burstA.shards) {
      // Every splinter inherits the 3D wood grain axis ([1, 0, 0]).
      const alignDot = Math.abs(shard.grainDirection[0]);
      expect(alignDot).toBeGreaterThan(0.85);
      // Strongly anisotropic: length along grain >> width > thickness.
      expect(shard.dimensions[0]).toBeGreaterThan(shard.dimensions[1] * 2.5);
      expect(shard.dimensions[1]).toBeGreaterThanOrEqual(shard.dimensions[2]);
    }

    const beforeZ = burstA.livePositions[2]!;
    burstA.step(0.1);
    expect(burstA.livePositions[2]!).not.toBe(beforeZ);
    burstA.reset();
    expect(burstA.livePositions[2]!).toBeCloseTo(beforeZ, 6);
  });

  it("ramps BulletTimeController smoothly with sub-step callbacks and audio pitch shift", () => {
    const bt = new BulletTimeController({ scale: 1.0, rampSeconds: 0.2, substepsPerFrame: 4, pitchShiftAudio: true });
    bt.setScale(0.1, 0.2);

    const scales: number[] = [];
    let substepCalls = 0;
    for (let i = 0; i < 10; i++) {
      const res = bt.step(0.02, () => {
        substepCalls++;
      });
      scales.push(res.effectiveScale);
    }

    expect(substepCalls).toBe(40);
    // Strictly decreasing smooth ramp from 1.0 down to 0.1 over 0.2 s.
    for (let i = 1; i < scales.length; i++) {
      expect(scales[i]!).toBeLessThanOrEqual(scales[i - 1]! + 1e-9);
    }
    expect(scales[scales.length - 1]!).toBeCloseTo(0.1, 5);
    expect(bt.audioPitchRatio).toBeLessThan(0.5);

    bt.reset();
    expect(bt.currentScale).toBe(1.0);
    expect(bt.audioPitchRatio).toBeCloseTo(1.0, 5);
  });
});

describe("WP-20: USGS 3DEP / GeoTIFF DEM Loader, Resampler & Interleaved Multi-Worker Bootstrap", () => {
  it("parses uncompressed float32/int16 & deflate GeoTIFF plus compact .dem.bin tiles and resamples bilinear/bicubic", () => {
    const tile = makeSampleDemTile(12, 12);

    // Float32 GeoTIFF round-trip (little-endian + big-endian)
    const tifF32 = encodeGeoTiffDem(tile, { sampleFormat: "float32", endian: "little" });
    const decodedF32 = parseDemElevationTile(tifF32);
    expect(decodedF32.width).toBe(12);
    expect(decodedF32.height).toBe(12);
    expect(decodedF32.geoBounds?.minLon).toBeCloseTo(-122.5, 4);
    expect(decodedF32.elevations[17]!).toBeCloseTo(tile.elevations[17]!, 3);

    const tifI16BE = encodeGeoTiffDem(tile, { sampleFormat: "int16", endian: "big" });
    const decodedI16 = parseGeoTiffDem(tifI16BE);
    expect(Math.abs(decodedI16.elevations[17]! - Math.round(tile.elevations[17]!))).toBeLessThanOrEqual(1);

    // Deflate-compressed GeoTIFF round-trip using pure-TS RFC 1950/1951 inflate
    const tifDeflate = makeDeflateGeoTiffFloat32(tile);
    const decodedDeflate = parseGeoTiffDem(tifDeflate);
    expect(decodedDeflate.elevations[50]!).toBeCloseTo(tile.elevations[50]!, 3);

    // .dem.bin f32 & u16 quantized round-trips
    const binF32 = encodeDemBin(tile, { precision: "f32" });
    const binU16 = encodeDemBin(tile, { precision: "u16" });
    expect(binU16.byteLength).toBeLessThan(binF32.byteLength);
    const decF32 = decodeDemBin(binF32);
    const decU16 = decodeDemBin(binU16);
    expect(decF32.elevations[25]!).toBeCloseTo(tile.elevations[25]!, 4);
    expect(Math.abs(decU16.elevations[25]! - tile.elevations[25]!)).toBeLessThan(0.05);

    // Bilinear & bicubic resampling
    const upBilinear = resampleDemGrid(tile, 24, 24, "bilinear");
    const upBicubic = resampleDemGrid(tile, 24, 24, "bicubic");
    expect(upBilinear.width).toBe(24);
    expect(upBicubic.height).toBe(24);
    expect(upBilinear.minElevation).toBeGreaterThanOrEqual(tile.minElevation - 1e-3);
    expect(upBilinear.maxElevation).toBeLessThanOrEqual(tile.maxElevation + 1e-3);
    expect(Number.isFinite(upBicubic.elevations[120]!)).toBe(true);

    // USGS 3DEP URL builder
    const url = buildUsgs3DepExportUrl(tile.geoBounds!, 257, 257);
    expect(url).toContain("3DEPElevation/ImageServer/exportImage");
    expect(url).toContain("size=257,257");
  });

  it("interleaves mountainous & flat rows across N workers with bit-identical main-thread fallback & autoBiome wiring", async () => {
    const tile = makeSampleDemTile(16, 16);
    const schedule = planInterleavedTerrainRows(tile, 4);
    expect(schedule).toHaveLength(4);
    const allRows = schedule.flatMap((s) => s.rowIndices).sort((a, b) => a - b);
    expect(allRows).toEqual(Array.from({ length: 16 }, (_, i) => i));
    // Every worker receives a balanced mix of rows.
    const costs = schedule.map((s) => s.estimatedComplexity);
    expect(Math.max(...costs) / Math.min(...costs)).toBeLessThan(1.5);

    const mainResult = await bootstrapDemTerrainParallel(tile, {
      workerCount: 4,
      verticalExaggeration: 1.5,
      autoBiome: "alpine"
    });
    expect(mainResult.fallbackToMainThread).toBe(true);
    expect(mainResult.biomeWiring.biome).toBe("alpine");
    expect(mainResult.biomeWiring.hexTiling.enabled).toBe(true);
    expect(mainResult.biomeWiring.surfaceCover.snowLineMeters).not.toBeNull();

    const workerResult = await bootstrapDemTerrainParallel(tile, {
      workerCount: 4,
      verticalExaggeration: 1.5,
      autoBiome: "alpine",
      workerFactory: () => ({
        processRows: async (msg) => bakeDemRows(msg)
      })
    });
    expect(workerResult.fallbackToMainThread).toBe(false);
    expect(workerResult.usedWorkers).toBe(4);
    expect(Array.from(workerResult.baked.normals)).toEqual(Array.from(mainResult.baked.normals));
    expect(Array.from(workerResult.baked.slopeMask)).toEqual(Array.from(mainResult.baked.slopeMask));

    // Direct bake parity + unit normals check
    const direct = bakeDemNormalAndSlopeMaps(tile, 1.5);
    expect(Array.from(direct.slopeDegrees)).toEqual(Array.from(mainResult.baked.slopeDegrees));
    for (let i = 0; i < direct.normals.length; i += 3) {
      const len = Math.hypot(direct.normals[i]!, direct.normals[i + 1]!, direct.normals[i + 2]!);
      expect(len).toBeCloseTo(1.0, 5);
    }

    const coastal = buildDemAutoBiomeWiring("coastal", tile);
    expect(coastal.surfaceCover.sandMaxElevationMeters).not.toBeNull();
  });
});

describe("WP-20: PersistentWorldController, Takes, Deformation Reset & Static Buffer Residency", () => {
  it("snapshots/restores world state, toggles scene layers, activates takes, and resets all deformations in 1 call", () => {
    const world = new PersistentWorldController({ initialLayers: ["hero", "foliage"] });
    let vehicleState = { x: 10, hp: 100 };
    world.registerStateProvider("vehicle", {
      capture: () => ({ ...vehicleState }),
      restore: (data) => {
        vehicleState = { ...(data as typeof vehicleState) };
      }
    });

    let dentResets = 0;
    let shatterResets = 0;
    let voxelResets = 0;
    let paintResets = 0;
    world.registerDeformationReset("car-dent", "impact-crumple", () => dentResets++);
    world.registerDeformationReset("glass-shatter", "voronoi-shatter", () => shatterResets++);
    world.registerDeformationReset("wall-crater", "voxel-crater", () => voxelResets++);
    world.registerDeformationReset("mud-splat", "uv-paint", () => paintResets++);

    world.registerTakes([
      { name: "dawn-wide", durationSeconds: 4, shot: "orbit-wide", lightingOverride: "golden-hour", layers: ["hero", "foliage"] },
      { name: "rain-close", durationSeconds: 3, shot: { position: [2, 1.4, 3], target: [0, 0.8, 0] }, weatherOverride: "rain", layers: ["hero", "rain-fx"] }
    ]);

    world.snapshot("clean-start");
    vehicleState.x = 42;
    vehicleState.hp = 15;
    world.layers({ enable: ["rain-fx"], disable: ["foliage"], toggle: "hero" });
    expect(world.isLayerEnabled("hero")).toBe(false);
    expect(world.isLayerEnabled("rain-fx")).toBe(true);

    world.activateTake("rain-close");
    expect(world.activeTake).toBe("rain-close");
    expect(world.isLayerEnabled("hero")).toBe(true);

    const resetReport = world.resetDeformations();
    expect(resetReport.resetCount).toBe(4);
    expect(dentResets).toBe(1);
    expect(shatterResets).toBe(1);
    expect(voxelResets).toBe(1);
    expect(paintResets).toBe(1);

    world.restore("clean-start");
    expect(vehicleState).toEqual({ x: 10, hp: 100 });
    expect(world.getEnabledLayers()).toEqual(["foliage", "hero"]);
    expect(world.activeTake).toBeNull();
  });

  it("reclaims static CPU typed-array heap bytes after GPU upload while preserving collider positions", () => {
    const tracker = new StaticBufferResidencyTracker({
      releaseCpuBuffersAfterUpload: true,
      preserveCollisionPositions: true
    });

    const staticDecor = {
      id: "statue-mesh",
      hasCollider: false,
      positions: new Float32Array(3000),
      normals: new Float32Array(3000),
      uvs: new Float32Array(2000),
      indices: new Uint32Array(3000)
    };
    const staticCollider = {
      id: "ground-mesh",
      hasCollider: true,
      positions: new Float32Array(3000),
      normals: new Float32Array(3000),
      uvs: new Float32Array(2000),
      indices: new Uint32Array(3000)
    };
    const dynamicMesh = {
      id: "deformable-car",
      isDynamic: true,
      positions: new Float32Array(300),
      normals: new Float32Array(300)
    };

    const rDecor = tracker.markUploaded(staticDecor);
    const rCol = tracker.markUploaded(staticCollider);
    const rDyn = tracker.markUploaded(dynamicMesh);

    expect(staticDecor.positions).toBeNull();
    expect(staticDecor.normals).toBeNull();
    expect(rDecor.reclaimedBytes).toBe(rDecor.uploadedBytes);

    expect(staticCollider.positions).not.toBeNull(); // preserved for physics raycasts
    expect(staticCollider.normals).toBeNull();
    expect(staticCollider.uvs).toBeNull();
    expect(rCol.preservedPositionCollider).toBe(true);
    expect(rCol.reclaimedBytes).toBeGreaterThan(rCol.uploadedBytes * 0.65);

    expect(dynamicMesh.positions).not.toBeNull();
    expect(rDyn.reclaimedBytes).toBe(0);

    const stats = tracker.getStats();
    expect(stats.trackedMeshes).toBe(3);
    expect(stats.releasedMeshes).toBe(2);
    expect(stats.reclaimedCpuBytes).toBeGreaterThan(60_000);
    expect(stats.reclaimedRatio).toBeGreaterThan(0.75);
  });
});

describe("WP-20: BeveledGeometryForge, ArticulatedPrefabs & directingPack Builders", () => {
  it("forges all 6 beveled primitives with smooth unit normals and LRU cache hits", () => {
    const forge = new BeveledGeometryForge(16);
    const rod = forge.rod({ radius: 0.15, length: 1.4, bevel: 0.03 });
    const ring = forge.ring({ majorRadius: 0.8, minorRadius: 0.12 });
    const vane = forge.vane({ length: 1.6, width: 0.45, thickness: 0.08 });
    const plate = forge.beveledPlate({ width: 2.0, height: 0.4, depth: 1.2, bevel: 0.06 });
    const collar = forge.collar({ innerRadius: 0.25, outerRadius: 0.45, height: 0.3 });
    const orb = forge.orb({ radius: 0.5 });

    for (const mesh of [rod, ring, vane, plate, collar, orb]) {
      expect(mesh.vertexCount).toBeGreaterThan(20);
      expect(mesh.triangleCount).toBeGreaterThan(16);
      expect(mesh.normals.length).toBe(mesh.positions.length);
      for (let i = 0; i < mesh.normals.length; i += 3) {
        const len = Math.hypot(mesh.normals[i]!, mesh.normals[i + 1]!, mesh.normals[i + 2]!);
        expect(len).toBeCloseTo(1.0, 4);
      }
    }

    expect(forge.cacheStats.misses).toBe(6);
    const rodCached = forge.rod({ radius: 0.15, length: 1.4, bevel: 0.03 });
    expect(rodCached).toBe(rod);
    expect(forge.cacheStats.hits).toBe(1);
  });

  it("builds all 7 articulated archetypes with part overrides, clamped joints, and mountable scene groups", () => {
    expect(ARTICULATED_PREFAB_ARCHETYPES).toEqual([
      "sedan",
      "truck",
      "ship",
      "bridge",
      "building",
      "aircraft",
      "mecha"
    ]);

    for (const archetype of ARTICULATED_PREFAB_ARCHETYPES) {
      const rig = buildArticulatedPrefab({ archetype, seed: 7 });
      expect(rig.partNames.length).toBeGreaterThanOrEqual(7);
      expect(rig.jointNames.length).toBeGreaterThanOrEqual(3);
      expect(rig.totalTriangles).toBeGreaterThan(200);
      const groupNode = rig.toSceneGroup();
      expect(groupNode.kind).toBe("group");
      expect(groupNode.children.length).toBe(rig.partNames.length);
    }

    const customSedan = buildArticulatedPrefab({
      archetype: "sedan",
      parts: {
        chassis: { color: "#1d4ed8", scale: [1.05, 1, 1.08] },
        spoiler: { offset: [0, 0.18, -0.05] }
      }
    });
    expect(customSedan.parts.chassis!.color).toBe("#1d4ed8");
    expect(customSedan.parts.chassis!.scale).toEqual([1.05, 1, 1.08]);
    const clampedSteer = customSedan.setJointAngle("steer_fl", 3.5);
    expect(clampedSteer).toBeCloseTo(0.6, 5);
  });

  it("exposes all directingPack pure builders coherently", async () => {
    const mesh = buildGridPanelMesh(6, 6);
    const crumpleHandle = geometryImpactCrumple(mesh, { stiffness: 1.0 });
    effectsMetalDent(crumpleHandle, [0, 0, 0], [0, 0, -12], { radius: 0.6 });
    expect(crumpleHandle.deformationEnergy).toBeGreaterThan(0);

    const splinters = effectsSplinterBurst({ origin: [0, 1, 0], direction: [0, 0, 1], count: 16 });
    expect(splinters.node.kind).toBe("group");
    expect(splinters.node.children).toHaveLength(16);

    const bt = timeBulletTime({ scale: 0.25, rampSeconds: 0.1 });
    expect(bt.currentScale).toBe(0.25);

    const ctrl = createPersistentWorldController({ initialLayers: ["base"] });
    const snap = worldSnapshot("s1", ctrl);
    expect(snap.record?.name).toBe("s1");
    worldLayers({ enable: ["fx"] }, ctrl);
    expect(ctrl.isLayerEnabled("fx")).toBe(true);
    worldRestore("s1", ctrl);
    expect(ctrl.isLayerEnabled("fx")).toBe(false);
    expect(worldResetDeformations({}, ctrl).report?.resetCount).toBe(0);

    const takes = cameraTakes(
      [{ name: "hero", durationSeconds: 2.5, shot: "orbit-hero" }],
      ctrl
    );
    expect(takes.names).toEqual(["hero"]);

    const mecha = prefabsArticulated({ archetype: "mecha" });
    expect(mecha.node.kind).toBe("group");
    expect(mecha.setJointAngle("head_yaw", 0.5)).toBeCloseTo(0.5, 5);

    const sound = audioSoundscape({ offlineClock: true, limiterDb: -14 });
    expect(sound.isAwake).toBe(true);

    const res = rendererResidency({ releaseCpuBuffersAfterUpload: true });
    expect(res.getStats().trackedMeshes).toBe(0);

    const tile = makeSampleDemTile(8, 8);
    const demSpec = worldTerrainDem({ dem: "test.dem.bin", autoBiome: "desert", targetResolution: [12, 12] });
    const loaded = await demSpec.loadFromBytes(encodeDemBin(tile));
    expect(loaded.tile.width).toBe(12);
    expect(loaded.biomeWiring.biome).toBe("desert");
  });
});

describe("WP-20: ProceduralSoundscape Offline 48 kHz Stereo PCM & WAV Synthesis", () => {
  it("renders deterministic 48 kHz stereo PCM bounded by -14 dB limiter and encodes valid RIFF WAVE", () => {
    const sound = new ProceduralSoundscape({
      masterGain: 1.0,
      limiterDb: -14,
      spatialAmbience: true,
      generativeScale: "dorian",
      offlineClock: true,
      seed: 123
    });
    sound.setListener([0, 1.6, 0], [0, 0, -1]);

    const events: SoundscapeEvent[] = [
      { kind: "wind", timeSeconds: 0, durationSeconds: 1.0, gain: 0.6 },
      { kind: "waterfall", timeSeconds: 0, durationSeconds: 1.0, position: [6, 0, -2], gain: 0.9 },
      { kind: "footstep", timeSeconds: 0.2, material: "wood", position: [-1, 0, -1], gain: 0.8 },
      { kind: "impact-metal", timeSeconds: 0.4, position: [2, 1, -2], gain: 1.4 },
      ...sound.generateChordProgression(1.0, 90)
    ];

    const pcmA = sound.renderOfflinePcm(events, 1.0, 48000);
    const pcmB = sound.renderOfflinePcm(events, 1.0, 48000);

    expect(pcmA.sampleRate).toBe(48000);
    expect(pcmA.frameCount).toBe(48000);
    expect(pcmA.channels[0].length).toBe(48000);
    expect(pcmA.channels[1].length).toBe(48000);
    expect(pcmA.peakDb).toBeLessThanOrEqual(-13.99);
    expect(pcmA.rmsDb).toBeGreaterThan(-60);
    // Bit-exact deterministic offline clock output across calls.
    expect(pcmA.channels[0][12345]).toBe(pcmB.channels[0][12345]);
    // Spatial panning separates left and right stereo channels.
    expect(pcmA.channels[0][20000]).not.toBe(pcmA.channels[1][20000]);

    const wav = encodeStereoWav(pcmA.channels[0], pcmA.channels[1], 48000);
    const header = decodeStereoWavHeader(wav);
    expect(header.sampleRate).toBe(48000);
    expect(header.channels).toBe(2);
    expect(header.bitsPerSample).toBe(16);
    expect(header.durationSeconds).toBeCloseTo(1.0, 4);
    expect(wav.byteLength).toBe(44 + 48000 * 4);
  });
});

describe("WP-20: CLI Commands (renderTake, buildStandalone, assetsTerrain)", () => {
  it("normalizes physical shutter weights to sum === 1, accumulates linear light, and builds ffmpeg args + audio WAV", async () => {
    for (const samples of [1, 4, 8, 12, 16]) {
      const curve = computeShutterWeights(samples, 170);
      expect(curve.weights).toHaveLength(samples);
      expect(curve.offsets).toHaveLength(samples);
      const sum = curve.weights.reduce((acc, w) => acc + w, 0);
      expect(sum).toBeCloseTo(1.0, 12);
      expect(curve.weights.every((w) => w > 0)).toBe(true);
    }

    const curve4 = computeShutterWeights(4, 180);
    const subframes = curve4.weights.map((_, i) => new Float32Array([i + 1, 2 * (i + 1), 0.5]));
    const accum = accumulateLinearLightSubframes(subframes, curve4.weights);
    expect(accum[2]!).toBeCloseTo(0.5, 6);
    expect(accum[0]!).toBeGreaterThan(1.5);
    expect(accum[0]!).toBeLessThan(3.5);

    const ffArgs = buildFfmpegRenderArgs({
      framePattern: "frames/frame-%06d.png",
      outputPath: "out/cinema.mp4",
      fps: 60,
      width: 1920,
      height: 1080,
      audioWavPath: "out/cinema.mp4.audio.wav",
      codec: "h264"
    });
    expect(ffArgs).toContain("libx264");
    expect(ffArgs).toContain("48000");
    expect(ffArgs).toContain("-shortest");

    const dir = mkdtempSync(join(tmpdir(), "aura3d-render-take-"));
    try {
      const report = await runRenderTakeCommand([
        "apps/ember-courier",
        "--take",
        "low-sun",
        "--mp4",
        join(dir, "low-sun.mp4"),
        "--fps",
        "60",
        "--res",
        "1920x1080",
        "--shutter-samples",
        "8",
        "--shutter-angle",
        "170",
        "--duration",
        "0.5",
        "--audio",
        "--path-trace",
        "--hush",
        "--dry-run"
      ]);
      expect(report.ok).toBe(true);
      expect(report.totalFrames).toBe(30);
      expect(report.totalSubframes).toBe(240);
      expect(report.audio.enabled).toBe(true);
      expect(report.audio.sampleRate).toBe(48000);
      expect(report.audio.wavBytes).toBe(44 + 24000 * 4);
      expect(report.pathTrace).toBe(true);
      expect(report.hush).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("packages a dist directory into one self-contained file://-playable HTML standalone bundle", () => {
    const dir = mkdtempSync(join(tmpdir(), "aura3d-standalone-"));
    try {
      const dist = join(dir, "dist");
      mkdirSync(join(dist, "assets"), { recursive: true });
      writeFileSync(
        join(dist, "index.html"),
        `<!doctype html><html><head><title>Demo</title><link rel="stylesheet" href="./style.css"></head><body><canvas id="c"></canvas><script type="module" src="./main.js"></script></body></html>`
      );
      writeFileSync(
        join(dist, "style.css"),
        `@font-face { font-family: "TestFont"; src: url("./assets/font.woff2"); } body { margin: 0; }`
      );
      writeFileSync(join(dist, "main.js"), `console.log("hello </script> world");`);
      writeFileSync(join(dist, "assets", "font.woff2"), Buffer.from("wOF2-mock-font-payload"));
      writeFileSync(join(dist, "assets", "hero.glb"), Buffer.alloc(512, 0x42));

      const outHtml = join(dir, "game.html");
      const report = runBuildStandaloneCommand([
        "--dist",
        dist,
        "--out",
        outHtml,
        "--title",
        "Standalone Test Game"
      ]);

      expect(report.ok).toBe(true);
      expect(report.inlinedScripts).toBe(1);
      expect(report.inlinedStyles).toBe(1);
      expect(report.licenseEmbedded).toBe(true);
      expect(report.fileProtocolReady).toBe(true);
      expect(report.embeddedAssets.some((a) => a.path === "assets/hero.glb" && a.compressed)).toBe(true);
      expect(existsSync(outHtml)).toBe(true);

      const html = readFileSync(outHtml, "utf8");
      expect(html).toContain("MIT License");
      expect(html).toContain("<title>Standalone Test Game</title>");
      expect(html).toContain("window.__AURA3D_STANDALONE_VFS__");
      expect(html).toContain("data:font/woff2;base64,");
      expect(html).toContain("hello <\\/script> world");
      expect(html).not.toContain('src="./main.js"');
      expect(html).not.toContain('href="./style.css"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("downloads/resamples terrain elevation into manifest-admitted .dem.bin with SHA-256", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aura3d-terrain-cli-"));
    try {
      const tile = makeSampleDemTile(10, 10);
      const tifPath = join(dir, "input.tif");
      writeFileSync(tifPath, encodeGeoTiffDem(tile, { sampleFormat: "float32" }));

      const outBin = join(dir, "mt-rainier.dem.bin");
      const report = await runAssetsTerrainCommand([
        "--bbox",
        "-122.5,47.5,-122.3,47.7",
        "--source",
        "geotiff-file",
        "--input",
        tifPath,
        "--size",
        "17x17",
        "--resample",
        "bicubic",
        "--precision",
        "u16",
        "--biome",
        "alpine",
        "--out",
        outBin
      ]);

      expect(report.ok).toBe(true);
      expect(report.width).toBe(17);
      expect(report.height).toBe(17);
      expect(report.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(report.manifestEntry.format).toBe("dem.bin");
      expect(report.manifestEntry.autoBiome).toBe("alpine");
      expect(existsSync(outBin)).toBe(true);

      const reloaded = decodeDemBin(readFileSync(outBin));
      expect(reloaded.width).toBe(17);
      expect(reloaded.height).toBe(17);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("WP-20: @aura3d/mcp reference_grid & compare_takes Tools", () => {
  it("overlays calibrated X/Y/Z metric grid SVG+PNG with silhouette bounds & vanishing point", () => {
    const dir = mkdtempSync(join(tmpdir(), "aura3d-refgrid-"));
    try {
      // Create a 120x80 image with a distinct centered subject silhouette.
      const img = makeSolidRgb(120, 80, 15, 20, 30);
      for (let y = 20; y < 60; y++) {
        for (let x = 30; x < 90; x++) {
          const i = (y * 120 + x) * 3;
          img.rgb[i] = 220;
          img.rgb[i + 1] = 80;
          img.rgb[i + 2] = 60;
        }
      }
      const inPng = join(dir, "concept.png");
      writeFileSync(inPng, encodeRgbPng(img));

      const outPng = join(dir, "grid.png");
      const outSvg = join(dir, "grid.svg");
      const result = buildReferenceGridSvgAndPng({
        imagePath: inPng,
        axisExtentsMeters: [4.5, 2.0, 1.9],
        divisions: 10,
        perspectiveVanishing: [0.5, 0.45],
        outPngPath: outPng,
        outSvgPath: outSvg,
        projectDir: dir
      });

      expect(result.ok).toBe(true);
      expect(result.width).toBe(120);
      expect(result.height).toBe(80);
      expect(result.proportionSummary.widthToHeightRatio).toBeCloseTo(2.25, 4);
      expect(result.proportionSummary.vanishingPointNormalized).toEqual([0.5, 0.45]);
      expect(result.proportionSummary.silhouetteBoundsNormalized?.estimatedWidthMeters).toBeGreaterThan(1.8);
      expect(result.svg).toContain("<svg");
      expect(result.svg).toContain("X:4.5m Y:2m Z:1.9m");
      expect(decodePng(result.pngBuffer).width).toBe(120);
      expect(existsSync(outPng)).toBe(true);
      expect(existsSync(outSvg)).toBe(true);

      const summary = handleReferenceGridTool({ axisExtentsMeters: [2, 2], divisions: 8 }, dir);
      expect(summary.ok).toBe(true);
      expect(summary.proportionSummary.cellWidthMeters).toBeCloseTo(0.25, 4);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("compares multiple takes with contact sheet PNG, frame-time delta, luminance diff & MCP JSON-RPC calls", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aura3d-compare-takes-"));
    try {
      const morning = encodeRgbPng(makeSolidRgb(40, 30, 160, 150, 130));
      const dusk = encodeRgbPng(makeSolidRgb(40, 30, 60, 70, 95));
      const blown = encodeRgbPng(makeSolidRgb(40, 30, 255, 255, 255));
      const p1 = join(dir, "morning.png");
      const p2 = join(dir, "dusk.png");
      const p3 = join(dir, "blown.png");
      writeFileSync(p1, morning);
      writeFileSync(p2, dusk);
      writeFileSync(p3, blown);

      const sheetOut = join(dir, "contact-sheet.png");
      const report = handleCompareTakesTool({
        url: "http://localhost:5173/",
        takes: [
          { name: "morning", pngPath: p1, frameTimeMs: 8.2, drawCalls: 42 },
          { name: "dusk", pngPath: p2, frameTimeMs: 11.4, drawCalls: 64 },
          { name: "blown", pngPath: p3, frameTimeMs: 9.0, drawCalls: 48 }
        ],
        frameTimes: [0, 1.5, 3.0],
        outContactSheetPath: sheetOut,
        projectDir: dir
      });

      expect(report.ok).toBe(true);
      expect(report.takeCount).toBe(3);
      expect(report.diffs).toHaveLength(2);
      expect(report.diffs[0]!.frameTimeDeltaMs).toBeCloseTo(3.2, 3);
      expect(report.diffs[0]!.luminanceDelta!).toBeLessThan(0);
      expect(report.diffs[1]!.clippingRegression).toBe(true);
      expect(report.summary.fastestTake).toBe("morning");
      expect(report.summary.slowestTake).toBe("dusk");
      expect(report.summary.brightestTake).toBe("blown");
      expect(report.summary.darkestTake).toBe("dusk");
      expect(report.summary.anyClippingRegression).toBe(true);
      expect(report.contactSheet?.width).toBe(40 * 3 + 6 * 2);
      expect(report.contactSheet?.height).toBe(30);
      expect(existsSync(sheetOut)).toBe(true);
      expect(decodePng(readFileSync(sheetOut)).width).toBe(132);

      // Direct contact sheet stitcher check
      const stitched = stitchSideBySideContactSheet([makeSolidRgb(10, 12, 100, 100, 100), makeSolidRgb(14, 8, 200, 50, 50)], 4);
      expect(stitched.width).toBe(28);
      expect(stitched.height).toBe(12);

      // End-to-end MCP server JSON-RPC invocation for both newly registered tools
      expect(TOOLS.some((t) => t.name === "reference_grid")).toBe(true);
      expect(TOOLS.some((t) => t.name === "compare_takes")).toBe(true);

      const project = makeProject();
      const server = createServer(context(project));

      const gridRpc = await server.handle({
        jsonrpc: "2.0",
        id: 101,
        method: "tools/call",
        params: { name: "reference_grid", arguments: { axisExtentsMeters: [4, 2, 2], divisions: 8, projectDir: dir } }
      });
      expect(gridRpc?.error).toBeUndefined();
      const gridText = ((gridRpc?.result as { content: Array<{ text: string }> }).content[0]!).text;
      expect(JSON.parse(gridText)).toMatchObject({ ok: true, divisions: 8 });

      const takesRpc = await server.handle({
        jsonrpc: "2.0",
        id: 102,
        method: "tools/call",
        params: {
          name: "compare_takes",
          arguments: {
            takes: [
              { name: "t1", frameTimeMs: 10 },
              { name: "t2", frameTimeMs: 12 }
            ],
            projectDir: dir
          }
        }
      });
      expect(takesRpc?.error).toBeUndefined();
      const takesText = ((takesRpc?.result as { content: Array<{ text: string }> }).content[0]!).text;
      expect(JSON.parse(takesText)).toMatchObject({ ok: true, takeCount: 2 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("WP-20: RangeError Input Validation Guards", () => {
  it("rejects out-of-range parameters cleanly with RangeError across all subsystems", () => {
    const mesh = buildGridPanelMesh(4, 4);
    expect(() => new ImpactCrumpleController(mesh, { stiffness: 0.01 })).toThrow(RangeError);
    expect(() => new ImpactCrumpleController(mesh, { creaseSharpness: 1.5 })).toThrow(RangeError);
    expect(() => new ImpactCrumpleController(mesh, { maxDepth: 0 })).toThrow(RangeError);
    const okCrumple = new ImpactCrumpleController(mesh);
    expect(() => okCrumple.impact([0, 0, 0], [0, 0, -5], -1)).toThrow(RangeError);

    expect(() => generateSplinterBurst({ origin: [0, 0, 0], direction: [0, 0, 1], count: 0 })).toThrow(RangeError);
    expect(() => generateSplinterBurst({ origin: [0, 0, 0], direction: [0, 0, 1], bulletTimeScale: 0.001 })).toThrow(RangeError);

    expect(() => new BulletTimeController({ scale: 0.005 })).toThrow(RangeError);
    expect(() => new BulletTimeController({ scale: 8.0 })).toThrow(RangeError);
    expect(() => new BulletTimeController({ scale: 1.0, rampSeconds: -0.1 })).toThrow(RangeError);

    expect(() => buildUsgs3DepExportUrl({ minLon: 10, minLat: 10, maxLon: 5, maxLat: 20 })).toThrow(RangeError);
    expect(() => decodeDemBin(new Uint8Array(12))).toThrow(RangeError);
    expect(() => resampleDemGrid(makeSampleDemTile(4, 4), 1, 8, "bicubic")).toThrow(RangeError);

    expect(() => new ProceduralSoundscape({ limiterDb: 6 })).toThrow(RangeError);
    expect(() => new ProceduralSoundscape({ generativeScale: "nonexistent-scale" })).toThrow(RangeError);
    expect(() => new ProceduralSoundscape().renderOfflinePcm([], 0, 48000)).toThrow(RangeError);

    expect(() => computeShutterWeights(0, 170)).toThrow(RangeError);
    expect(() => computeShutterWeights(8, 0)).toThrow(RangeError);
    expect(() => computeShutterWeights(8, 400)).toThrow(RangeError);

    const world = new PersistentWorldController();
    expect(() => world.restore("missing-snapshot")).toThrow(RangeError);
    expect(() => world.registerTakes([{ name: "bad", durationSeconds: 0, shot: "a" }])).toThrow(RangeError);
    expect(() =>
      world.registerTakes([
        { name: "dup", durationSeconds: 1, shot: "a" },
        { name: "dup", durationSeconds: 2, shot: "b" }
      ])
    ).toThrow(RangeError);

    expect(() => buildArticulatedPrefab({ archetype: "submarine" as never })).toThrow(RangeError);
    expect(() => buildArticulatedPrefab({ archetype: "sedan", dimensions: [-1, 2, 3] })).toThrow(RangeError);
    expect(() => buildArticulatedPrefab({ archetype: "sedan" }).setJointAngle("missing_joint", 0.2)).toThrow(RangeError);

    expect(() => buildReferenceGridSvgAndPng({ axisExtentsMeters: [0, 2] })).toThrow(RangeError);
    expect(() => buildReferenceGridSvgAndPng({ axisExtentsMeters: [2, 2], divisions: 1 })).toThrow(RangeError);
    expect(() => handleCompareTakesTool({ takes: ["only-one"] })).toThrow(RangeError);
  });
});
