import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  GRASS_BLADE_VERTS,
  INTERACTIVE_GRASS_MAX_BLADES,
  InteractiveGrassState,
  createInteractiveGrassShaderSources,
  grassBladeIndices,
  grassBladeVertices,
  planInteractiveGrassClipmap
} from "../../../packages/rendering/src/world/vegetation/InteractiveGrassField";
import {
  TREE_SEASONS,
  TREE_SPECIES,
  classifyForestLodBands,
  createForestImpostorShaderSources,
  createProceduralTreeShaderSources,
  generateForestPlacement,
  generateProceduralTree,
  type ProceduralTreeSubmesh
} from "../../../packages/rendering/src/world/vegetation/ProceduralTreeGenerator";
import {
  createTriplanarTerrainShaderSources,
  createWaterfallGeometry,
  createWaterfallShaderSources,
  erodeHeightfield,
  packErosionMapsRgba
} from "../../../packages/rendering/src/world/terrain/HydraulicErosion";
import {
  clearVegetationRecords,
  erodeHeightfield as engineErodeHeightfield,
  forestRecordFor,
  interactiveGrassRecordFor,
  treeRecordFor,
  waterfallRecordFor,
  worldForest,
  worldInteractiveGrass,
  worldTree,
  worldWaterfall
} from "../../../packages/engine/src/agent-api/world/vegetation";
import { toSceneNode } from "../../../packages/engine/src/agent-api/nodes/builder";
import type { AuraGroupNode } from "../../../packages/engine/src/agent-api/nodes/types";
import { reflectShaderSources } from "../../../packages/rendering/src/ShaderReflection";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import { Texture } from "../../../packages/rendering/src/Texture";
import { TextureBinding } from "../../../packages/rendering/src/TextureBinding";
import { VertexFormat } from "../../../packages/rendering/src/VertexFormat";
import type { ShaderSources, UniformValue } from "../../../packages/rendering/src/RenderDevice";

/** What `scene().add` mounts for a world builder; `toJSON()` is its descriptor. */
const drawnGroup = (builder: unknown) => toSceneNode(builder as never) as AuraGroupNode;

function hasGlslang(): boolean {
  try {
    execFileSync("glslangValidator", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function assertValidSubmesh(mesh: ProceduralTreeSubmesh, label: string): void {
  expect(mesh.positions.length, `${label} positions length`).toBe(mesh.vertexCount * 3);
  expect(mesh.normals.length, `${label} normals length`).toBe(mesh.vertexCount * 3);
  expect(mesh.uvs.length, `${label} uvs length`).toBe(mesh.vertexCount * 2);
  expect(mesh.colors.length, `${label} colors length`).toBe(mesh.vertexCount * 3);
  expect(mesh.windWeights.length, `${label} windWeights length`).toBe(mesh.vertexCount);
  expect(mesh.windChannels.length, `${label} windChannels length`).toBe(mesh.vertexCount * 4);
  expect(mesh.indices.length % 3, `${label} indices divisible by 3`).toBe(0);
  expect(mesh.triangleCount, `${label} triangleCount`).toBe(mesh.indices.length / 3);

  let nonFinitePos = 0;
  for (let i = 0; i < mesh.positions.length; i += 1) {
    if (!Number.isFinite(mesh.positions[i]!)) nonFinitePos += 1;
  }
  expect(nonFinitePos, `${label} non-finite positions`).toBe(0);

  let badNormals = 0;
  for (let i = 0; i < mesh.normals.length; i += 3) {
    const nx = mesh.normals[i]!;
    const ny = mesh.normals[i + 1]!;
    const nz = mesh.normals[i + 2]!;
    const len = Math.hypot(nx, ny, nz);
    if (!Number.isFinite(len) || Math.abs(len - 1.0) > 1e-3) badNormals += 1;
  }
  expect(badNormals, `${label} invalid normals`).toBe(0);

  let nonFiniteUv = 0;
  for (let i = 0; i < mesh.uvs.length; i += 1) {
    if (!Number.isFinite(mesh.uvs[i]!)) nonFiniteUv += 1;
  }
  expect(nonFiniteUv, `${label} non-finite UVs`).toBe(0);

  let badColors = 0;
  for (let i = 0; i < mesh.colors.length; i += 1) {
    const c = mesh.colors[i]!;
    if (!Number.isFinite(c) || c < 0) badColors += 1;
  }
  expect(badColors, `${label} invalid colors`).toBe(0);

  let badWindWeights = 0;
  for (let i = 0; i < mesh.windWeights.length; i += 1) {
    const w = mesh.windWeights[i]!;
    if (!Number.isFinite(w) || w < 0 || w > 1) badWindWeights += 1;
  }
  expect(badWindWeights, `${label} windWeights out of [0,1]`).toBe(0);

  let outOfBoundsIdx = 0;
  for (let i = 0; i < mesh.indices.length; i += 1) {
    const idx = mesh.indices[i]!;
    if (idx < 0 || idx >= mesh.vertexCount) outOfBoundsIdx += 1;
  }
  expect(outOfBoundsIdx, `${label} out-of-bounds indices`).toBe(0);
}

function createMockWebGPUDevice(): Promise<WebGPUDevice> {
  const native = {
    queue: { writeBuffer() {}, writeTexture() {}, submit() {}, onSubmittedWorkDone: () => Promise.resolve() },
    createBuffer: ({ size }: { readonly size: number }) => ({ size, destroy() {} }),
    createTexture: () => ({ createView: () => ({}), destroy() {} }),
    createSampler: () => ({}),
    createShaderModule: (descriptor: { readonly code: string }) => ({ descriptor }),
    createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
    createBindGroup: () => ({}),
    createBindGroupLayout: () => ({}),
    createPipelineLayout: () => ({}),
    createCommandEncoder: () => ({
      beginRenderPass: () => ({
        setPipeline() {},
        setBindGroup() {},
        setVertexBuffer() {},
        setIndexBuffer() {},
        draw() {},
        drawIndexed() {},
        end() {}
      }),
      finish: () => ({})
    }),
    destroy() {}
  };
  return WebGPUDevice.create({
    adapter: { requestDevice: async () => native as unknown as WebGPUDeviceLike },
    device: native as unknown as WebGPUDeviceLike
  });
}

function buildDummyUniforms(sources: ShaderSources, tex: Texture): Map<string, UniformValue> {
  const uniforms = new Map<string, UniformValue>();
  for (const b of sources.portableBindings ?? []) {
    if (b.kind === "texture2d") uniforms.set(b.name, new TextureBinding({ name: b.name, texture: tex }));
    else if (b.kind === "mat4") uniforms.set(b.name, new Float32Array(16));
    else if (b.kind === "vec4") uniforms.set(b.name, new Float32Array(4 * (b.arrayLength ?? 1)));
    else if (b.kind === "vec3") uniforms.set(b.name, new Float32Array(3));
    else if (b.kind === "vec2") uniforms.set(b.name, new Float32Array(2));
    else uniforms.set(b.name, 1.0);
  }
  return uniforms;
}

describe("InteractiveGrassState (RGBA8 toroidal ground memory & dirty-rect tracking)", () => {
  it("stamps directional trample footprints with tight dirty-rect bounds and springs back via regrow()", () => {
    const state = new InteractiveGrassState({ resolution: 64, worldExtent: 32, bendRecoveryRate: 0.5 });
    expect(state.data.length).toBe(64 * 64 * 4);
    expect(state.dirtyRect).toBeNull();

    state.stamp(4, 4, 1.5, 1, 0, 1.0);
    const rect = state.dirtyRect;
    expect(rect).not.toBeNull();
    expect(rect!.width).toBeGreaterThan(0);
    expect(rect!.height).toBeGreaterThan(0);
    // Localized stamp should not dirty the entire 64x64 grid.
    expect(rect!.width).toBeLessThan(16);
    expect(rect!.height).toBeLessThan(16);

    const sample = state.sample(4, 4);
    expect(sample.bendX).toBeGreaterThan(0.5);
    expect(Math.hypot(sample.bendX, sample.bendZ)).toBeLessThanOrEqual(1.0001);

    // Consuming dirty rect resets it cleanly.
    expect(state.consumeDirtyRect()).toEqual(rect);
    expect(state.dirtyRect).toBeNull();

    // Regrowth springs bend back upright and marks only affected texels dirty.
    state.regrow(0.5);
    const afterHalf = state.sample(4, 4);
    expect(afterHalf.bendX).toBeLessThan(sample.bendX);
    expect(state.dirtyRect).not.toBeNull();

    for (let i = 0; i < 10; i += 1) state.regrow(0.3);
    const recovered = state.sample(4, 4);
    expect(Math.hypot(recovered.bendX, recovered.bendZ)).toBeLessThan(0.02);
  });

  it("mows grass down to cutHeight without raising shorter grass and regrows gradually", () => {
    const state = new InteractiveGrassState({ resolution: 64, worldExtent: 32, heightRegrowRate: 0.25 });
    expect(state.sample(0, 0).cutHeight).toBeCloseTo(1.0, 5);

    state.mow(0, 0, 2.0, 0.2);
    expect(state.dirtyRect).not.toBeNull();
    const mowed = state.sample(0, 0);
    expect(mowed.cutHeight).toBeLessThanOrEqual(0.25);
    expect(mowed.cutHeight).toBeGreaterThanOrEqual(0.18);

    // Mowing with a higher cutHeight never raises already-shorter grass.
    state.mow(0, 0, 2.0, 0.7);
    expect(state.sample(0, 0).cutHeight).toBeCloseTo(mowed.cutHeight, 5);

    // Regrowth raises cutHeight back toward 1.0.
    state.consumeDirtyRect();
    state.regrow(0.4);
    expect(state.sample(0, 0).cutHeight).toBeGreaterThan(mowed.cutHeight);
    expect(state.dirtyRect).not.toBeNull();

    for (let i = 0; i < 20; i += 1) state.regrow(0.25);
    expect(state.sample(0, 0).cutHeight).toBeCloseTo(1.0, 2);
  });

  it("simulates cellular wind-advected wildfire via ignite() + regrow() and leaves scorched ash that recovers", () => {
    const state = new InteractiveGrassState({
      resolution: 64,
      worldExtent: 32,
      fireSpreadSpeed: 4.0,
      fireBurnRate: 0.5,
      scorchRecoveryRate: 0.2,
      heightRegrowRate: 0.15
    });

    state.ignite(0, 0, 1.2, 1.0);
    expect(state.activeFireCellCount).toBeGreaterThan(0);
    expect(state.sample(0, 0).burning).toBe(true);
    expect(state.dirtyRect).not.toBeNull();

    // Advance with strong +X wind: fire should spread farther downwind (+X) than upwind (-X).
    for (let i = 0; i < 12; i += 1) {
      state.regrow(0.15, [2.0, 0.0]);
    }
    let maxDownwindReach = 0;
    let maxUpwindReach = 0;
    for (let dist = 0.5; dist <= 12; dist += 0.5) {
      const dw = state.sample(dist, 0);
      if (dw.burning || dw.scorch > 0.15) maxDownwindReach = dist;
      const uw = state.sample(-dist, 0);
      if (uw.burning || uw.scorch > 0.15) maxUpwindReach = dist;
    }
    expect(maxDownwindReach).toBeGreaterThan(maxUpwindReach);
    expect(maxDownwindReach).toBeGreaterThanOrEqual(3.0);

    // Ignition origin should have consumed fuel and become heavily scorched.
    const origin = state.sample(0, 0);
    expect(origin.cutHeight).toBeLessThan(0.5);
    expect(origin.scorch).toBeGreaterThan(0.4);
  });

  it("supports toroidal recenter scrolling without corrupting interior footprints", () => {
    const state = new InteractiveGrassState({ resolution: 64, worldExtent: 32 });
    // Stamp both an interior point (6, 0) and a far-west point (-14, 0) that will be evicted on east scroll.
    state.stamp(6, 0, 1.2, 0, 1, 1.0);
    state.stamp(-14, 0, 1.2, 1, 0, 1.0);
    state.consumeDirtyRect();

    // Scroll camera along +X so (-14, 0) leaves the toroidal window (cleared -> dirtyRect non-null)
    // while interior (6, 0) remains intact.
    state.recenter(8, 0);
    expect(state.dirtyRect).not.toBeNull();
    expect(state.sample(6, 0).bendZ).toBeGreaterThan(0.5);

    // Toroidal wrap near +18 m (past half extent of initial origin) writes cleanly inside shifted window.
    state.stamp(18, 0, 1.0, 1, 0, 1.0);
    expect(state.sample(18, 0).bendX).toBeGreaterThan(0.4);
  });
});

describe("InteractiveGrassField clipmap & dual GLSL/WGSL shaders", () => {
  it("plans deterministic camera-snapped multi-ring clipmaps up to 200k blades in 1 instanced draw", () => {
    const plan = planInteractiveGrassClipmap({ cameraXZ: [12.3, -7.8], radius: 56, targetCount: 200_000 });
    expect(plan.totalBlades).toBeGreaterThan(150_000);
    expect(plan.totalBlades).toBeLessThanOrEqual(INTERACTIVE_GRASS_MAX_BLADES);
    expect(plan.rings.length).toBe(4);
    expect(grassBladeVertices().length).toBe(GRASS_BLADE_VERTS * 2);
    expect(grassBladeIndices().length).toBe(15);

    let sum = 0;
    for (let r = 0; r < plan.rings.length; r += 1) {
      const ring = plan.rings[r]!;
      expect(ring.instanceOffset).toBe(sum);
      expect(ring.instanceCount).toBe(4 * (ring.outerHalfCells ** 2 - ring.innerHalfCells ** 2));
      sum += ring.instanceCount;
      if (r > 0) {
        expect(ring.cellSize).toBeCloseTo(plan.rings[r - 1]!.cellSize * 2, 6);
      }
    }
    expect(sum).toBe(plan.totalBlades);

    // Sub-cell camera jitter inside the same snap cell keeps identical ring origin (zero shimmer).
    const r0 = plan.rings[0]!;
    const cellMidX = r0.snapOriginX + r0.cellSize;
    const cellMidZ = r0.snapOriginZ + r0.cellSize;
    const planA = planInteractiveGrassClipmap({ cameraXZ: [cellMidX - r0.cellSize * 0.25, cellMidZ - r0.cellSize * 0.25], radius: 56, targetCount: 200_000 });
    const planB = planInteractiveGrassClipmap({ cameraXZ: [cellMidX + r0.cellSize * 0.25, cellMidZ + r0.cellSize * 0.25], radius: 56, targetCount: 200_000 });
    expect(planB.rings[0]!.snapOriginX).toBe(planA.rings[0]!.snapOriginX);
    expect(planB.rings[0]!.snapOriginZ).toBe(planA.rings[0]!.snapOriginZ);
  });

  it("emits dual GLSL 300 es + WGSL shaders that reflect cleanly and draw on WebGPUDevice", async () => {
    const sources = createInteractiveGrassShaderSources();
    expect(sources.vertex).toContain("#version 300 es");
    expect(sources.fragment).toContain("#version 300 es");
    expect(sources.webgpu?.vertex).toContain("@aura3d-bindings");
    expect(sources.webgpu?.vertex).toContain("@builtin(instance_index)");
    expect(sources.webgpu?.fragment).toContain("@aura3d-bindings");

    const reflected = reflectShaderSources(sources);
    expect(reflected.attributes.has("a_bladeData")).toBe(true);
    expect(reflected.uniforms.has("u_grassState")).toBe(true);
    expect(reflected.uniforms.has("u_ringOrigins")).toBe(true);
    expect(reflected.uniforms.has("u_speciesParams")).toBe(true);

    const device = await createMockWebGPUDevice();
    const tex = new Texture({ width: 4, height: 4, colorSpace: "linear", data: new Uint8Array(64) });
    const format = new VertexFormat([
      { semantic: "uv", components: 2, offset: 0, shaderName: "a_bladeData" }
    ]);
    try {
      const shader = device.createShaderProgram(sources);
      const vb = device.createBuffer("vertex", 8 * 7);
      const target = device.createRenderTarget({ width: 4, height: 4, depth: true });
      device.beginFrame(4, 4);
      device.setRenderTarget(target);
      expect(() =>
        device.draw({
          label: "interactive-grass-webgpu-test",
          topology: "triangles",
          vertexBuffer: vb,
          vertexFormat: format,
          vertexCount: 7,
          instanceCount: 256,
          shader,
          renderState: { depthTest: true, depthWrite: true, depthCompare: "less-equal", cullMode: "none", blend: false },
          uniforms: buildDummyUniforms(sources, tex)
        })
      ).not.toThrow();
      device.endFrame();
    } finally {
      tex.dispose();
      device.dispose();
    }
  });
});

describe("ProceduralTreeGenerator (7 species × 4 seasons & forest placement)", () => {
  it("generates deterministic, valid, NaN-free geometry with wind weights across all 7 species", () => {
    for (const species of TREE_SPECIES) {
      const a = generateProceduralTree({ species, season: "summer", age: 1.0, seed: 777 });
      const b = generateProceduralTree({ species, season: "summer", age: 1.0, seed: 777 });
      const diffSeed = generateProceduralTree({ species, season: "summer", age: 1.0, seed: 888 });

      expect(a.species).toBe(species);
      expect(a.trunk.vertexCount).toBeGreaterThan(20);
      expect(a.trunk.triangleCount).toBeGreaterThan(20);
      expect(a.leaves.vertexCount).toBeGreaterThan(16);
      expect(a.leaves.triangleCount).toBeGreaterThan(8);
      expect(a.bounds.height).toBeGreaterThan(0.5);
      expect(a.bounds.crownRadius).toBeGreaterThan(0.2);

      // Exact determinism & seed sensitivity.
      expect(a.trunk.positions).toEqual(b.trunk.positions);
      expect(a.leaves.positions).toEqual(b.leaves.positions);
      expect(a.trunk.positions).not.toEqual(diffSeed.trunk.positions);

      assertValidSubmesh(a.trunk, `${species}/trunk`);
      assertValidSubmesh(a.leaves, `${species}/leaves`);

      // Leaf tips should carry higher average wind weight than the trunk root vertices.
      const leafAvgWind = a.leaves.windWeights.reduce((acc, v) => acc + v, 0) / a.leaves.windWeights.length;
      expect(leafAvgWind).toBeGreaterThan(a.trunk.windWeights[0]!);
    }
  });

  it("applies seasonal palettes across all 4 seasons and sheds deciduous winter foliage while keeping evergreens", () => {
    for (const season of TREE_SEASONS) {
      for (const species of TREE_SPECIES) {
        const tree = generateProceduralTree({ species, season, seed: 42 });
        assertValidSubmesh(tree.trunk, `${species}/${season}/trunk`);
        assertValidSubmesh(tree.leaves, `${species}/${season}/leaves`);
      }
    }

    const pineWinter = generateProceduralTree({ species: "pine", season: "winter", seed: 42 });
    const aspenWinter = generateProceduralTree({ species: "aspen", season: "winter", seed: 42 });
    const oakAutumn = generateProceduralTree({ species: "oak", season: "autumn", seed: 42 });
    const oakSummer = generateProceduralTree({ species: "oak", season: "summer", seed: 42 });
    const mangrove = generateProceduralTree({ species: "mangrove", season: "summer", seed: 42 });
    const bush = generateProceduralTree({ species: "bush", season: "summer", seed: 42 });

    expect(pineWinter.leaves.vertexCount).toBeGreaterThan(20);
    expect(aspenWinter.leaves.vertexCount).toBe(0);
    // Autumn oak foliage shifts warmer (higher red channel vs summer).
    expect(oakAutumn.foliageColor[0]).toBeGreaterThan(oakSummer.foliageColor[0]);
    // Mangrove prop roots descend below y = 0.
    expect(mangrove.bounds.min[1]).toBeLessThan(0);
    // Bush stays compact compared to pine.
    expect(bush.bounds.height).toBeLessThan(pineWinter.bounds.height * 0.5);
  });

  it("places deterministic slope-filtered Poisson/blue-noise forests with LOD & impostor bands", () => {
    // Half flat valley (x < 0), half sheer vertical cliff (x >= 0) -> trees must avoid the cliff!
    const heightAt = (x: number, z: number): number => (x > 5 ? (x - 5) * 3.0 : Math.sin(z * 0.05) * 0.5);

    const a = generateForestPlacement({
      count: 400,
      bounds: { minX: -120, maxX: 120, minZ: -120, maxZ: 120 },
      seed: 99,
      species: ["oak", "pine", "aspen"],
      minSpacing: 4.0,
      heightAt,
      maxSlopeDeg: 30,
      lodDistances: { lod0: 35, lod1: 80, impostor: 180, cull: 400 },
      cameraXZ: [-40, 0]
    });
    const b = generateForestPlacement({
      count: 400,
      bounds: { minX: -120, maxX: 120, minZ: -120, maxZ: 120 },
      seed: 99,
      species: ["oak", "pine", "aspen"],
      minSpacing: 4.0,
      heightAt,
      maxSlopeDeg: 30,
      lodDistances: { lod0: 35, lod1: 80, impostor: 180, cull: 400 },
      cameraXZ: [-40, 0]
    });

    expect(a.count).toBeGreaterThan(80);
    expect(a.positions).toEqual(b.positions);
    expect(a.matrices.length).toBe(a.count * 12);

    // Every accepted tree lies within bounds and outside the steep cliff.
    for (let i = 0; i < a.count; i += 1) {
      const x = a.positions[i * 3]!;
      const y = a.positions[i * 3 + 1]!;
      const z = a.positions[i * 3 + 2]!;
      expect(x).toBeGreaterThanOrEqual(-120);
      expect(x).toBeLessThanOrEqual(6.5);
      expect(z).toBeGreaterThanOrEqual(-120);
      expect(z).toBeLessThanOrEqual(120);
      expect(y).toBeCloseTo(heightAt(x, z), 5);
    }

    // Verify pairwise minimum spacing on placed trees.
    const checkN = Math.min(a.count, 120);
    for (let i = 0; i < checkN; i += 1) {
      for (let j = i + 1; j < checkN; j += 1) {
        const d = Math.hypot(
          a.positions[i * 3]! - a.positions[j * 3]!,
          a.positions[i * 3 + 2]! - a.positions[j * 3 + 2]!
        );
        expect(d).toBeGreaterThanOrEqual(3.99);
      }
    }

    // Verify LOD classification covers all placed trees exactly once.
    const lod = a.lod ?? classifyForestLodBands(a, [-40, 0]);
    expect(lod.counts.lod0 + lod.counts.lod1 + lod.counts.impostor + lod.counts.culled).toBe(a.count);
    expect(lod.counts.lod0).toBeGreaterThan(0);
    expect(lod.counts.impostor).toBeGreaterThan(0);

    // Verify O(N) large-horizon mode (30,000 trees) finishes cleanly with zero NaNs.
    const horizon = generateForestPlacement({
      count: 30_000,
      bounds: { minX: -2000, maxX: 2000, minZ: -2000, maxZ: 2000 },
      seed: 123,
      species: ["pine", "oak"]
    });
    expect(horizon.count).toBe(30_000);
    expect(Number.isFinite(horizon.positions[horizon.positions.length - 1]!)).toBe(true);
  });
});

describe("HydraulicErosion, Triplanar Terrain & Two-Curtain Waterfall", () => {
  it("erodes a sloped cone deterministically, carves flow gullies & rock exposure, and conserves interior mass", () => {
    const w = 48;
    const d = 48;
    const initial = new Float32Array(w * d);
    for (let z = 0; z < d; z += 1) {
      for (let x = 0; x < w; x += 1) {
        const nx = (x / (w - 1)) * 2 - 1;
        const nz = (z / (d - 1)) * 2 - 1;
        const r = Math.hypot(nx, nz);
        const ridge = Math.max(0, 1 - r) * 14 + Math.sin(nx * 5) * Math.cos(nz * 5) * 0.8;
        initial[z * w + x] = ridge;
      }
    }
    const snapshot = new Float32Array(initial);

    const resA = erodeHeightfield(initial, w, d, { seed: 2026, droplets: 4500 });
    const resB = erodeHeightfield(initial, w, d, { seed: 2026, droplets: 4500 });

    // Input must never be mutated.
    expect(initial).toEqual(snapshot);
    // Strict determinism.
    expect(resA.height).toEqual(resB.height);
    expect(resA.rock).toEqual(resB.rock);
    expect(resA.flow).toEqual(resB.flow);

    // Real carving and alluvial deposition occurred.
    expect(resA.stats.totalEroded).toBeGreaterThan(1);
    expect(resA.stats.totalDeposited).toBeGreaterThan(0.5);
    expect(resA.stats.maxFlow).toBeGreaterThan(1);

    let minDelta = Infinity;
    let maxDelta = -Infinity;
    let rockHits = 0;
    let flowHits = 0;
    for (let i = 0; i < w * d; i += 1) {
      expect(Number.isFinite(resA.height[i]!)).toBe(true);
      expect(resA.rock[i]!).toBeGreaterThanOrEqual(0);
      expect(resA.rock[i]!).toBeLessThanOrEqual(1);
      expect(resA.flow[i]!).toBeGreaterThanOrEqual(0);
      expect(resA.flow[i]!).toBeLessThanOrEqual(1);
      if (resA.sedimentDelta[i]! < minDelta) minDelta = resA.sedimentDelta[i]!;
      if (resA.sedimentDelta[i]! > maxDelta) maxDelta = resA.sedimentDelta[i]!;
      if (resA.rock[i]! > 0.35) rockHits += 1;
      if (resA.flow[i]! > 0.35) flowHits += 1;
    }
    expect(minDelta).toBeLessThan(-0.02);
    expect(maxDelta).toBeGreaterThan(0.01);
    expect(rockHits).toBeGreaterThan(20);
    expect(flowHits).toBeGreaterThan(20);

    // Mass balance: net loss cannot exceed total eroded (and with depositOnRest stays small).
    expect(Math.abs(resA.stats.netMassChange)).toBeLessThan(resA.stats.totalEroded * 0.5);

    const packed = packErosionMapsRgba(resA);
    expect(packed.length).toBe(w * d * 4);

    // Flat terrain remains completely untouched.
    const flat = new Float32Array(16 * 16).fill(5.0);
    const flatRes = erodeHeightfield(flat, 16, 16, { seed: 7, droplets: 500 });
    expect(flatRes.stats.totalEroded).toBe(0);
    expect(flatRes.height).toEqual(flat);
  });

  it("builds valid two-curtain waterfall + plunge-pool geometry and dual GLSL/WGSL shaders", async () => {
    const geom = createWaterfallGeometry({ width: 5, height: 10 });
    expect(geom.vertexCount).toBeGreaterThan(100);
    expect(geom.triangleCount).toBeGreaterThan(100);
    expect(geom.curtainLayers.length).toBe(geom.vertexCount);
    // Contains all 3 layers: inner curtain (0), outer spray curtain (1), plunge-pool foam (2).
    const layers = new Set(Array.from(geom.curtainLayers));
    expect(layers.has(0)).toBe(true);
    expect(layers.has(1)).toBe(true);
    expect(layers.has(2)).toBe(true);

    const terrainSources = createTriplanarTerrainShaderSources();
    const waterfallSources = createWaterfallShaderSources();
    const treeSources = createProceduralTreeShaderSources();
    const impostorSources = createForestImpostorShaderSources();

    const device = await createMockWebGPUDevice();
    const tex = new Texture({ width: 4, height: 4, colorSpace: "linear", data: new Uint8Array(64) });
    try {
      for (const sources of [terrainSources, waterfallSources, treeSources, impostorSources]) {
        expect(sources.vertex).toContain("#version 300 es");
        expect(sources.fragment).toContain("#version 300 es");
        expect(sources.webgpu?.vertex).toContain("@aura3d-bindings");
        expect(sources.webgpu?.fragment).toContain("@aura3d-bindings");
        const refl = reflectShaderSources(sources);
        expect(refl.attributes.size).toBeGreaterThan(0);
        expect(refl.uniforms.size).toBeGreaterThan(0);
        expect(() => device.createShaderProgram(sources)).not.toThrow();
      }
    } finally {
      tex.dispose();
      device.dispose();
    }
  });

  it.skipIf(!hasGlslang())("compiles all dual GLSL ES 3.00 shaders cleanly through glslangValidator", () => {
    const shaders: Record<string, ShaderSources> = {
      interactiveGrass: createInteractiveGrassShaderSources(),
      proceduralTree: createProceduralTreeShaderSources(),
      forestImpostor: createForestImpostorShaderSources(),
      triplanarTerrain: createTriplanarTerrainShaderSources(),
      waterfall: createWaterfallShaderSources()
    };

    const dir = mkdtempSync(join(tmpdir(), "aura3d-veg-glsl-"));
    const failures: string[] = [];
    try {
      for (const [name, src] of Object.entries(shaders)) {
        for (const [stage, code] of [["vert", src.vertex], ["frag", src.fragment]] as const) {
          const file = join(dir, `${name}.${stage}`);
          writeFileSync(file, code);
          try {
            execFileSync("glslangValidator", [file], { stdio: "pipe" });
          } catch (error) {
            failures.push(`${name}.${stage}: ${String((error as { stdout?: Buffer }).stdout ?? error).slice(0, 500)}`);
          }
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(failures).toEqual([]);
  });
});

describe("1-line world vegetation & waterfall builders (agent-api/world/vegetation)", () => {
  afterEach(() => clearVegetationRecords());

  it("wires worldInteractiveGrass with stamp/mow/ignite/step handle and feature guards", () => {
    const grass = worldInteractiveGrass({
      id: "meadow-grass",
      count: 150_000,
      radius: 40,
      bladeHeight: [0.2, 0.5],
      wind: { direction: [1, 0], strength: 0.8 },
      wildflowers: true,
      interactive: true,
      mowable: true,
      flammable: true,
      heightAt: (x, z) => x * 0.1 + z * 0.05
    });

    expect(grass.toJSON().kind).toBe("interactive-grass");
    expect(interactiveGrassRecordFor("meadow-grass")).not.toBeNull();
    expect(grass.handle.heightAt(10, 20)).toBeCloseTo(2.0, 5);

    // Works via direct builder methods AND via .handle.
    grass.stamp(2, 2, 1.2, 1, 0);
    expect(grass.handle.sample(2, 2).bendX).toBeGreaterThan(0.4);

    grass.mow(-4, 0, 1.5, 0.25);
    expect(grass.handle.sample(-4, 0).cutHeight).toBeLessThan(0.35);

    grass.ignite(6, 0, 1.0);
    expect(grass.handle.sample(6, 0).burning).toBe(true);

    const updatedClipmap = grass.step(0.1, [4, 2]);
    expect(updatedClipmap.totalBlades).toBeGreaterThan(100_000);

    // Respect opt-out guards.
    const staticGrass = worldInteractiveGrass({
      id: "static-grass",
      interactive: false,
      mowable: false,
      flammable: false
    });
    staticGrass.stamp(0, 0, 1, 1, 0);
    staticGrass.mow(0, 0, 1, 0.1);
    staticGrass.ignite(0, 0, 1);
    const s = staticGrass.handle.sample(0, 0);
    expect(s.bendX).toBe(0);
    expect(s.cutHeight).toBe(1);
    expect(s.burning).toBe(false);

    expect(() => worldInteractiveGrass({ count: INTERACTIVE_GRASS_MAX_BLADES + 1 })).toThrow(/count/);
    expect(() => worldInteractiveGrass({ radius: 0 })).toThrow(/radius/);
  });

  it("wires worldTree, worldForest, worldWaterfall, and erodeHeightfield re-export cleanly", () => {
    const tree = worldTree({
      id: "hero-oak",
      species: "oak",
      season: "autumn",
      age: 1.1,
      seed: 12,
      position: [4, 0, -3],
      scale: 1.2,
      wind: true
    });
    expect(tree.toJSON().kind).toBe("procedural-tree");
    expect(drawnGroup(tree).kind).toBe("group");
    expect(tree.toJSON().position).toEqual([4, 0, -3]);
    expect(drawnGroup(tree).position).toEqual([4, 0, -3]);
    expect(drawnGroup(tree).children.map((child) => (child as { readonly name?: string }).name)).toEqual(["hero-oak-bark", "hero-oak-leaves"]);
    expect(treeRecordFor("hero-oak")).toBe(tree.handle);
    expect(tree.geometry.species).toBe("oak");
    expect(tree.geometry.season).toBe("autumn");

    const forest = worldForest({
      id: "alpine-forest",
      species: ["pine", "aspen"],
      count: 300,
      bounds: { min: [-80, -80], max: [80, 80] },
      seed: 55,
      impostorDistance: 90,
      heightAt: () => 2.0,
      wind: 0.9
    });
    expect(forest.toJSON().kind).toBe("procedural-forest");
    expect(drawnGroup(forest).kind).toBe("group");
    expect(forestRecordFor("alpine-forest")).toBe(forest.handle);
    expect(forest.placement.count).toBeGreaterThan(50);
    expect(forest.handle.speciesTemplates.pine).toBeDefined();
    expect(forest.handle.speciesTemplates.aspen).toBeDefined();
    const lod = forest.handle.classifyLod([0, 0]);
    expect(lod.counts.lod0 + lod.counts.lod1 + lod.counts.impostor + lod.counts.culled).toBe(forest.placement.count);

    const falls = worldWaterfall({
      id: "cliff-falls",
      position: [0, 12, -20],
      width: 6,
      height: 12,
      flowSpeed: 1.8,
      mist: true
    });
    // The descriptor stays a waterfall; scene().add mounts it as a group (two-curtain transparent mesh).
    expect(falls.toJSON().kind).toBe("waterfall");
    expect(drawnGroup(falls).kind).toBe("group");
    expect(falls.toJSON().position).toEqual([0, 12, -20]);
    expect(waterfallRecordFor("cliff-falls")).toBe(falls.handle);
    const uniforms = falls.handle.uniformValues(3.5);
    expect(uniforms.u_time).toBe(3.5);
    expect((uniforms.u_waterfallParams as Float32Array)[3]).toBe(1.0);

    // Re-exported erodeHeightfield matches core module.
    const h = Float32Array.from([
      0, 1, 2, 1,
      1, 3, 4, 2,
      1, 2, 3, 1,
      0, 1, 1, 0
    ]);
    const e1 = engineErodeHeightfield(h, 4, 4, { seed: 9, droplets: 200 });
    const e2 = erodeHeightfield(h, 4, 4, { seed: 9, droplets: 200 });
    expect(e1.height).toEqual(e2.height);

    expect(() => worldWaterfall({ width: -1 })).toThrow(/width/);
    expect(() => worldWaterfall({ height: 0 })).toThrow(/height/);
    expect(() => worldWaterfall({ flowSpeed: 0 })).toThrow(/flowSpeed/);
  });
});
