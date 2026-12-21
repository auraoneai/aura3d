import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  TREE_SEASONS,
  TREE_SPECIES,
  createBotanicalTreeMaterialSpecs,
  createProceduralTreeShaderSources,
  generateProceduralTree,
  type ProceduralTreeSubmesh
} from "../../../packages/rendering/src/world/vegetation/ProceduralTreeGenerator";
import {
  clearVegetationRecords,
  createTreeMaterials,
  worldForest,
  worldTree
} from "../../../packages/engine/src/agent-api/world/vegetation";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import {
  DepthPass,
  ForwardPass,
  Geometry,
  IndexBuffer,
  MockRenderDevice,
  VertexBuffer,
  VertexFormat,
  globalShaderSource
} from "../../../packages/rendering/src";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";

function hasGlslang(): boolean {
  try {
    execFileSync("glslangValidator", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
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

function buildGeometryFromSubmesh(submesh: ProceduralTreeSubmesh): Geometry {
  const format = new VertexFormat([
    { semantic: "position", components: 3, offset: 0 },
    { semantic: "normal", components: 3, offset: 12 },
    { semantic: "uv", components: 2, offset: 24 },
    { semantic: "color", components: 4, offset: 32 }
  ], 48);
  const vb = new VertexBuffer(format, submesh.vertexCount);
  for (let i = 0; i < submesh.vertexCount; i += 1) {
    vb.setAttribute(i, "position", [
      submesh.positions[i * 3]!,
      submesh.positions[i * 3 + 1]!,
      submesh.positions[i * 3 + 2]!
    ]);
    vb.setAttribute(i, "normal", [
      submesh.normals[i * 3]!,
      submesh.normals[i * 3 + 1]!,
      submesh.normals[i * 3 + 2]!
    ]);
    vb.setAttribute(i, "uv", [submesh.uvs[i * 2]!, submesh.uvs[i * 2 + 1]!]);
    vb.setAttribute(i, "color", [
      submesh.colors[i * 3]!,
      submesh.colors[i * 3 + 1]!,
      submesh.colors[i * 3 + 2]!,
      1.0
    ]);
  }
  const ib = new IndexBuffer(Array.from(submesh.indices), submesh.vertexCount);
  return new Geometry(vb, ib, "triangles");
}

function luminance(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function compileGlslFiles(stages: Readonly<Record<string, { readonly stage: "vert" | "frag"; readonly code: string }>>): string[] {
  const dir = mkdtempSync(join(tmpdir(), "aura3d-botanical-glsl-"));
  const failures: string[] = [];
  try {
    for (const [name, { stage, code }] of Object.entries(stages)) {
      const file = join(dir, `${name}.${stage}`);
      writeFileSync(file, code);
      try {
        execFileSync("glslangValidator", [file], { stdio: "pipe" });
      } catch (error) {
        failures.push(`${name}.${stage}: ${String((error as { stdout?: Buffer }).stdout ?? error).slice(0, 600)}`);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return failures;
}

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const LIGHT_VP = new Float32Array([0.08, 0, 0, 0, 0, 0.08, 0, 0, 0, 0, -0.04, 0, 0, 0, -0.5, 1]);

function translationMatrix(x: number, y: number, z: number): number[] {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
}

describe("ProceduralTreeGenerator — hemispherical crown normals, inner-crown AO & X-crossed twin sprays", () => {
  it("blends leaf vertex normals outward from the canopy crown center across all 7 species", () => {
    for (const species of TREE_SPECIES) {
      const tree = generateProceduralTree({ species, season: "summer", age: 1.0, seed: 101 });
      const { positions, normals, vertexCount } = tree.leaves;
      expect(vertexCount, `${species} leaf vertex count`).toBeGreaterThan(32);

      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (let i = 0; i < vertexCount; i += 1) {
        cx += positions[i * 3]!;
        cy += positions[i * 3 + 1]!;
        cz += positions[i * 3 + 2]!;
      }
      cx /= vertexCount;
      cy /= vertexCount;
      cz /= vertexCount;

      let minDot = Infinity;
      let dotSum = 0;
      let measured = 0;

      for (let i = 0; i < vertexCount; i += 1) {
        const nx = normals[i * 3]!;
        const ny = normals[i * 3 + 1]!;
        const nz = normals[i * 3 + 2]!;
        const nLen = Math.hypot(nx, ny, nz);
        expect(Math.abs(nLen - 1.0), `${species} unit normal`).toBeLessThan(1e-4);

        const dx = positions[i * 3]! - cx;
        const dy = positions[i * 3 + 1]! - cy;
        const dz = positions[i * 3 + 2]! - cz;
        const dist = Math.hypot(dx, dy, dz);
        if (dist > 1e-4) {
          const alignment = (nx * dx + ny * dy + nz * dz) / dist;
          if (alignment < minDot) minDot = alignment;
          dotSum += alignment;
          measured += 1;
        }
      }

      // 70% outward radial + 30% cupped card normal guarantees positive outward alignment >= 0.40 everywhere.
      expect(minDot, `${species} min outward normal dot`).toBeGreaterThanOrEqual(0.38);
      expect(dotSum / measured, `${species} mean outward normal dot`).toBeGreaterThan(0.78);
    }
  });

  it("bakes smooth radial inner-to-outer canopy AO (inner core darker than sunlit outer tips) + cluster hue variation", () => {
    for (const species of TREE_SPECIES) {
      const tree = generateProceduralTree({ species, season: "summer", age: 1.0, seed: 202 });
      const { positions, colors, windChannels, vertexCount } = tree.leaves;

      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (let i = 0; i < vertexCount; i += 1) {
        cx += positions[i * 3]!;
        cy += positions[i * 3 + 1]!;
        cz += positions[i * 3 + 2]!;
      }
      cx /= vertexCount;
      cy /= vertexCount;
      cz /= vertexCount;

      const samples: { dist: number; lum: number; ao: number; rgRatio: number }[] = [];
      for (let i = 0; i < vertexCount; i += 1) {
        const dist = Math.hypot(
          positions[i * 3]! - cx,
          positions[i * 3 + 1]! - cy,
          positions[i * 3 + 2]! - cz
        );
        const r = colors[i * 3]!;
        const g = colors[i * 3 + 1]!;
        const b = colors[i * 3 + 2]!;
        expect(r).toBeGreaterThanOrEqual(0);
        expect(g).toBeGreaterThanOrEqual(0);
        expect(b).toBeGreaterThanOrEqual(0);
        samples.push({
          dist,
          lum: luminance(r, g, b),
          ao: windChannels[i * 4 + 3]!,
          rgRatio: r / Math.max(g, 1e-4)
        });
      }

      samples.sort((a, b) => a.dist - b.dist);
      const q = Math.max(4, Math.floor(samples.length * 0.25));
      const innerSlice = samples.slice(0, q);
      const outerSlice = samples.slice(samples.length - q);

      const innerAvgLum = innerSlice.reduce((s, v) => s + v.lum, 0) / innerSlice.length;
      const outerAvgLum = outerSlice.reduce((s, v) => s + v.lum, 0) / outerSlice.length;
      const innerAvgAo = innerSlice.reduce((s, v) => s + v.ao, 0) / innerSlice.length;
      const outerAvgAo = outerSlice.reduce((s, v) => s + v.ao, 0) / outerSlice.length;

      expect(innerAvgLum, `${species} inner-crown luminance < outer-crown luminance`).toBeLessThan(outerAvgLum * 0.78);
      expect(innerAvgAo, `${species} inner-crown AO channel < outer-crown AO channel`).toBeLessThan(outerAvgAo);

      // Verify per-cluster hue variation (distinct R/G chromaticity spread across canopy).
      const ratios = samples.map((s) => s.rgRatio);
      const spread = Math.max(...ratios) - Math.min(...ratios);
      expect(spread, `${species} cluster hue variation`).toBeGreaterThan(0.03);
    }
  });

  it("emits orthogonal X-crossed twin leaf-spray card pairs for full 360-degree silhouettes", () => {
    for (const species of TREE_SPECIES) {
      const tree = generateProceduralTree({ species, season: "summer", age: 1.0, seed: 303 });
      const { positions, vertexCount } = tree.leaves;
      const cardCount = tree.stats.leafCardCount;
      expect(vertexCount).toBe(cardCount * 4);
      expect(cardCount % 2).toBe(0);

      let absDotSum = 0;
      const pairCount = cardCount / 2;

      const cardPlaneNormal = (cardIdx: number): [number, number, number] => {
        const b = cardIdx * 4 * 3;
        const ax = positions[b + 3]! - positions[b]!;
        const ay = positions[b + 4]! - positions[b + 1]!;
        const az = positions[b + 5]! - positions[b + 2]!;
        const bx = positions[b + 9]! - positions[b]!;
        const by = positions[b + 10]! - positions[b + 1]!;
        const bz = positions[b + 11]! - positions[b + 2]!;
        const cx = ay * bz - az * by;
        const cy = az * bx - ax * bz;
        const cz = ax * by - ay * bx;
        const len = Math.hypot(cx, cy, cz) || 1;
        return [cx / len, cy / len, cz / len];
      };

      for (let p = 0; p < pairCount; p += 1) {
        const nA = cardPlaneNormal(p * 2);
        const nB = cardPlaneNormal(p * 2 + 1);
        absDotSum += Math.abs(nA[0] * nB[0] + nA[1] * nB[1] + nA[2] * nB[2]);
      }

      // True X-crossed orthogonal twin cards have near-zero geometric plane normal dot product.
      expect(absDotSum / pairCount, `${species} X-crossed twin orthogonality`).toBeLessThan(0.2);
    }
  });
});

describe("Botanical Tree Material Specs & world.tree / world.forest Integration", () => {
  afterEach(() => clearVegetationRecords());

  it("supports all 7 species x 4 seasons with distinct species/season shader parameters and castShadow defaults", () => {
    const seenSpeciesCodes = new Set<number>();
    const seenSeasonCodes = new Set<number>();

    for (const species of TREE_SPECIES) {
      for (const season of TREE_SEASONS) {
        const specs = createBotanicalTreeMaterialSpecs(species, season);
        expect(specs.species).toBe(species);
        expect(specs.season).toBe(season);
        expect(specs.bark.id).toBe("botanical-tree-bark");
        expect(specs.leaves.id).toBe("botanical-tree-leaves");
        expect(specs.bark.doubleSided).toBe(false);
        expect(specs.leaves.doubleSided).toBe(true);
        expect(specs.bark.castShadow).toBe(true);
        expect(specs.leaves.castShadow).toBe(true);
        expect(specs.leaves.shadowDepth).toBeDefined();

        const leafParams = specs.leaves.uniforms.u_botanicalParams!.value as readonly number[];
        const barkParams = specs.bark.uniforms.u_barkParams!.value as readonly number[];
        seenSpeciesCodes.add(leafParams[0]!);
        seenSeasonCodes.add(leafParams[3]!);
        expect(barkParams[0]).toBe(leafParams[0]);
        expect(barkParams[3]).toBe(leafParams[3]);

        // WGSL contracts: bindings marker, entry points, distance-adaptive alpha cutoff, backlit SSS, double-sided flip.
        expect(specs.leaves.wgsl.vertex).toContain("/* @aura3d-bindings */");
        expect(specs.leaves.wgsl.vertex).toContain("@location(4) a_color: vec4<f32>");
        expect(specs.leaves.wgsl.vertex).toContain("@location(8) a_instanceMatrix0: vec4<f32>");
        expect(specs.leaves.wgsl.fragment).toContain("/* @aura3d-bindings */");
        expect(specs.leaves.wgsl.fragment).toContain("smoothstep(35.0, 180.0,");
        expect(specs.leaves.wgsl.fragment).toContain("pow(max(dot(-L, V), 0.0), 3.0)");
        expect(specs.leaves.wgsl.fragment).toContain("frontFacing");
        expect(specs.leaves.shadowDepth!.wgsl).toContain("/* @aura3d-bindings */");
        expect(specs.leaves.shadowDepth!.wgsl).toContain("discard");

        expect(specs.bark.wgsl.vertex).toContain("/* @aura3d-bindings */");
        expect(specs.bark.wgsl.fragment).toContain("/* @aura3d-bindings */");
        expect(specs.bark.wgsl.fragment).toContain("a3dBarkHeight");
        expect(specs.bark.wgsl.fragment).toContain("mossMask");
        expect(specs.bark.wgsl.fragment).toContain("rootDarken");

        // Engine-level material helper produces valid custom AuraMaterialSpec pairs.
        const mats = createTreeMaterials(species, season);
        expect(mats.bark.kind).toBe("custom");
        expect(mats.leaves.kind).toBe("custom");
        expect(mats.bark.custom?.castShadow).toBe(true);
        expect(mats.leaves.custom?.castShadow).toBe(true);
        expect(mats.leaves.custom?.side).toBe("double");
        expect(mats.leaves.custom?.shadowDepth).toBeDefined();
      }
    }

    expect(seenSpeciesCodes.size).toBe(TREE_SPECIES.length);
    expect(seenSeasonCodes.size).toBe(TREE_SEASONS.length);

    expect(() => createBotanicalTreeMaterialSpecs("sequoia" as never, "summer")).toThrow(RangeError);
    expect(() => createBotanicalTreeMaterialSpecs("oak", "monsoon" as never)).toThrow(RangeError);
  });

  it("exposes ready-to-mount materials and castShadow: true by default on world.tree and world.forest", () => {
    const oak = worldTree({ id: "hero-oak-botanical", species: "oak", season: "summer", seed: 77 });
    expect(oak.materials).toBe(oak.handle.materials);
    expect(oak.materials.bark.kind).toBe("custom");
    expect(oak.materials.leaves.kind).toBe("custom");
    expect(oak.handle.castShadow).toBe(true);
    expect(oak.sourceNode.castShadow).toBe(true);
    expect(oak.materials.leaves.custom?.castShadow).toBe(true);
    expect(oak.materials.leaves.custom?.shadowDepth).toBeDefined();
    expect(oak.materials.bark.custom?.castShadow).toBe(true);

    // Explicit opt-outs are respected cleanly.
    const staticNoShadow = worldTree({
      id: "static-pine",
      species: "pine",
      season: "winter",
      wind: false,
      castShadow: false
    });
    expect(staticNoShadow.handle.castShadow).toBe(false);
    expect(staticNoShadow.sourceNode.castShadow).toBe(false);
    expect(staticNoShadow.materials.leaves.custom?.castShadow).toBe(false);
    expect(staticNoShadow.materials.leaves.custom?.shadowDepth).toBeUndefined();
    const windVal = (staticNoShadow.materials.leaves.custom?.uniforms?.u_windParams as { value: readonly number[] }).value;
    expect(windVal[2]).toBe(0);

    // worldForest also exposes primary & per-species botanical materials with castShadow: true.
    const forest = worldForest({
      id: "botanical-forest",
      species: ["oak", "pine", "palm"],
      season: "autumn",
      count: 60,
      bounds: { min: [-40, -40], max: [40, 40] }
    });
    expect(forest.handle.castShadow).toBe(true);
    expect(forest.sourceNode.castShadow).toBe(true);
    expect(forest.materials).toBe(forest.handle.materials);
    expect(forest.handle.speciesMaterials.oak?.leaves.kind).toBe("custom");
    expect(forest.handle.speciesMaterials.pine?.leaves.kind).toBe("custom");
    expect(forest.handle.speciesMaterials.palm?.leaves.kind).toBe("custom");
  });

  it("compiles botanical leaf & bark custom materials cleanly, passes WebGPU, ForwardPass (single & instanced), and dappled DepthPass", async () => {
    const tree = worldTree({ species: "oak", season: "summer", seed: 42 });
    const leafMat = createCustomShaderMaterial(tree.materials.leaves.custom!, "botanical-oak-leaves");
    const barkMat = createCustomShaderMaterial(tree.materials.bark.custom!, "botanical-oak-bark");
    const leafGeom = buildGeometryFromSubmesh(tree.geometry.leaves);
    const barkGeom = buildGeometryFromSubmesh(tree.geometry.trunk);
    const mockDevice = new MockRenderDevice();
    const webgpuDevice = await createMockWebGPUDevice();

    try {
      // Zero unused uniforms or custom material warnings.
      expect(leafMat.customDiagnostics).toEqual([]);
      expect(barkMat.customDiagnostics).toEqual([]);
      expect(leafMat.customDepthShaderKey).toBeDefined();
      expect(barkMat.customDepthShaderKey).toBeDefined();

      // ForwardPass single draw + 1-draw instanced forest draw.
      const forestTransforms = new Float32Array([
        ...translationMatrix(-6, 0, -4),
        ...translationMatrix(0, 0, 0),
        ...translationMatrix(6, 0, 4)
      ]);
      mockDevice.beginFrame(128, 128);
      new ForwardPass({
        items: [
          { geometry: barkGeom, material: barkMat, modelMatrix: IDENTITY, label: "single-bark" },
          { geometry: leafGeom, material: leafMat, modelMatrix: IDENTITY, label: "single-leaves" },
          { geometry: barkGeom, material: barkMat, modelMatrix: IDENTITY, instanceTransforms: forestTransforms, label: "inst-bark" },
          { geometry: leafGeom, material: leafMat, modelMatrix: IDENTITY, instanceTransforms: forestTransforms, label: "inst-leaves" }
        ]
      }).execute({ device: mockDevice, width: 128, height: 128 });
      mockDevice.endFrame();

      const instLeafDraws = mockDevice.drawCommands.filter((c) => c.label?.startsWith("inst-leaves"));
      expect(instLeafDraws).toHaveLength(1);
      expect(instLeafDraws[0]!.instanceCount).toBe(3);
      expect(instLeafDraws[0]!.uniforms!.get("u_a3dInstancing")).toBe(1);

      // DepthPass executes custom alpha-cutout shadow depth shader for leaves + bark shadow caster.
      mockDevice.beginFrame(128, 128);
      new DepthPass({
        casters: [
          { geometry: barkGeom, material: barkMat, modelMatrix: IDENTITY, castShadow: true, label: "shadow-bark" },
          { geometry: leafGeom, material: leafMat, modelMatrix: IDENTITY, castShadow: true, label: "shadow-leaves" }
        ],
        viewProjectionMatrix: LIGHT_VP,
        cameraPosition: [0, 6, 18],
        timeSeconds: 1.5
      }).execute({ device: mockDevice, width: 128, height: 128 });
      mockDevice.endFrame();

      const leafShadow = mockDevice.drawCommands.find((c) => c.label === "shadow-leaves:custom-depth");
      expect(leafShadow).toBeDefined();
      expect(leafShadow!.uniforms!.get("u_time")).toBe(1.5);
      expect(leafShadow!.renderState?.cullMode).toBe("none");

      // WebGPUDevice compiles forward & shadow depth WGSL shader pairs cleanly.
      for (const key of [leafMat.shaderKey, leafMat.customDepthShaderKey!, barkMat.shaderKey, barkMat.customDepthShaderKey!]) {
        const pair = globalShaderSource(key)!;
        expect(pair).toBeDefined();
        expect(pair.webgpu?.vertex).toContain("/* @aura3d-bindings */");
        expect(pair.webgpu?.fragment).toContain("/* @aura3d-bindings */");
        expect(pair.portableBindings && pair.portableBindings.length).toBeGreaterThan(0);
        expect(() => webgpuDevice.createShaderProgram({
          label: key,
          marker: pair.marker,
          vertex: pair.vertex,
          fragment: pair.fragment,
          webgpu: pair.webgpu,
          portableBindings: pair.portableBindings
        })).not.toThrow();
      }
    } finally {
      leafGeom.dispose();
      barkGeom.dispose();
      leafMat.dispose();
      barkMat.dispose();
      webgpuDevice.dispose();
    }
  });

  it.skipIf(!hasGlslang())("compiles all botanical leaf, bark, shadow-depth, and upgraded tree GLSL ES 3.00 shaders cleanly via glslangValidator", () => {
    const specs = createBotanicalTreeMaterialSpecs("oak", "summer");
    const treeSources = createProceduralTreeShaderSources();
    const mats = createTreeMaterials("pine", "autumn");
    const leafMat = createCustomShaderMaterial(mats.leaves.custom!, "glslang-leaves");
    const barkMat = createCustomShaderMaterial(mats.bark.custom!, "glslang-bark");

    try {
      const leafForward = globalShaderSource(leafMat.shaderKey)!;
      const leafDepth = globalShaderSource(leafMat.customDepthShaderKey!)!;
      const barkForward = globalShaderSource(barkMat.shaderKey)!;
      const barkDepth = globalShaderSource(barkMat.customDepthShaderKey!)!;

      const failures = compileGlslFiles({
        standaloneLeafVert: { stage: "vert", code: specs.leaves.standaloneGlsl.vertex },
        standaloneLeafFrag: { stage: "frag", code: specs.leaves.standaloneGlsl.fragment },
        standaloneLeafShadowFrag: { stage: "frag", code: specs.leaves.shadowDepth!.standaloneGlsl },
        standaloneBarkVert: { stage: "vert", code: specs.bark.standaloneGlsl.vertex },
        standaloneBarkFrag: { stage: "frag", code: specs.bark.standaloneGlsl.fragment },
        proceduralTreeVert: { stage: "vert", code: treeSources.vertex },
        proceduralTreeFrag: { stage: "frag", code: treeSources.fragment },
        compiledLeafVert: { stage: "vert", code: leafForward.vertex },
        compiledLeafFrag: { stage: "frag", code: leafForward.fragment },
        compiledLeafDepthVert: { stage: "vert", code: leafDepth.vertex },
        compiledLeafDepthFrag: { stage: "frag", code: leafDepth.fragment },
        compiledBarkVert: { stage: "vert", code: barkForward.vertex },
        compiledBarkFrag: { stage: "frag", code: barkForward.fragment },
        compiledBarkDepthVert: { stage: "vert", code: barkDepth.vertex },
        compiledBarkDepthFrag: { stage: "frag", code: barkDepth.fragment }
      });

      expect(failures).toEqual([]);
    } finally {
      leafMat.dispose();
      barkMat.dispose();
    }
  });
});
