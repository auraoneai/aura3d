/** Gap row 9 (`effects.voxelReflections`): voxel-traced reflections in the forward lighting, SSR first for on-screen hits. */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import type { RenderItem } from "../../../packages/rendering/src/contracts/renderItem";
import { advancedLightingItemBinding } from "../../../packages/rendering/src/lighting/AdvancedLightingBindings";
import { VOXEL_REFLECTIONS_FEATURE, voxelReflectionItemBinding, voxelReflectionUniforms } from "../../../packages/rendering/src/lighting/VoxelReflectionBindings";
import { SceneRadianceCache } from "../../../packages/rendering/src/lighting/SceneRadianceCache";
import { SceneRayTracer, traceMeshesFromRenderItems } from "../../../packages/rendering/src/lighting/SceneRayTracer";
import { generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import { createGeneratedPbrProgram } from "../../../packages/rendering/src/webgpu/GeneratedPbrProgram";
import { VOXEL_REFLECTION_GLSL } from "../../../packages/rendering/src/shaders/advanced-lighting/voxel-reflections";
import { effectsVoxelReflections, lightingRadianceCache } from "../../../packages/engine/src/agent-api/nodes/nextGenLighting";
import { effectsGlobalIllumination } from "../../../packages/engine/src/agent-api/nodes/stylizedAndLighting";
import { createSceneLightingDriver } from "../../../packages/engine/src/agent-api/compiler/sceneLightingDriver";
import { ADVANCED_LIGHTING_PREPARE_FRAME, type AdvancedLightingPrepareFrame } from "../../../packages/engine/src/agent-api/compiler/advancedLightingBridge";
import { sceneLightingDriverNeeded, voxelReflectionNodes } from "../../../packages/engine/src/agent-api/compiler/sceneLighting";
import { lowerEffectNode } from "../../../packages/engine/src/production-runtime/effects/EffectNodeLowering";
import type { AuraSceneNode } from "../../../packages/engine/src/agent-api/nodes/types";

const flags = { values: {}, on: () => true } as never;
const light = { kind: "point", color: [1, 1, 1], intensity: 20, position: [0, 2.5, 0], direction: [0, -1, 0], range: 0, spotAngle: 0, penumbra: 0, castsShadow: true } as never;

function scene(): RenderItem[] {
  const box = (color: [number, number, number], m: number[], roughness = 0.8): RenderItem => ({ geometry: Geometry.litCube(1), material: new PBRMaterial({ baseColor: [...color, 1], roughness }), modelMatrix: m });
  return [
    box([0.6, 0.6, 0.6], [4, 0, 0, 0, 0, 0.1, 0, 0, 0, 0, 4, 0, 0, -0.05, 0, 1], 0.05),     // glossy floor
    box([0.9, 0.05, 0.05], [0.5, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0.5, 0, 0, 0.5, 1.5, 1])        // red block (behind camera in the verify case)
  ];
}

describe("effects.voxelReflections node", () => {
  it("is the SSR node with voxel config by default and a standalone scene-lighting node without SSR", () => {
    const withSsr = effectsVoxelReflections().toJSON() as unknown as { effect: string };
    const voxelOnly = effectsVoxelReflections({ fallbackWithSsr: false }).toJSON() as unknown as { effect: string };
    expect(withSsr.effect).toBe("screen-space-reflections");
    expect(voxelOnly.effect).toBe("voxel-reflections");
    expect(lowerEffectNode(voxelOnly as never)).toMatchObject({ consumer: "scene-lighting" });
    expect(voxelReflectionNodes([withSsr as unknown as AuraSceneNode])).toHaveLength(1);
    expect(sceneLightingDriverNeeded([withSsr as unknown as AuraSceneNode])).toBe(true);
    expect(() => effectsVoxelReflections({ budgetMs: -1 })).toThrow(RangeError);
  });
});

describe("voxel reflection programs", () => {
  const variants = [
    { environment: "none", features: { "a3d.voxelReflections": true } },
    { environment: "pmrem-cube", features: { "prd02.ibl": true, "a3d.voxelReflections": true, "a3d.nativeDdgi": true } },
    { environment: "none", features: { "a3d.voxelReflections": true, "a3d.nativeBakedLightmap": "add-indirect", "a3d.nativeLightmapUv": 1 } }
  ] as const;

  it("adds the reflection only to its variants", () => {
    const plain = generateProgramImpl(normalizeProgramFeatures({ lighting: "lit", maps: {}, extensions: [], environment: "none", features: {} }), { flags });
    expect(plain.fragment).not.toContain("a3dVoxelReflection");
    const program = generateProgramImpl(normalizeProgramFeatures({ lighting: "lit", maps: {}, extensions: [], ...variants[0] } as never), { flags });
    expect(program.fragment).toContain("indirectSpecular = mix(indirectSpecular, a3dIndirectSpecular(a3dVoxelRefl.rgb");
    expect(createGeneratedPbrProgram(program.descriptor!).fragment).toContain("a3dVoxelReflection(u_a3dVoxelReflTextureTexture");
  });

  it.runIf(spawnSync("glslangValidator", ["--version"], { stdio: "ignore" }).status === 0)("compiles every GLSL variant", () => {
    const dir = mkdtempSync(join(tmpdir(), "aura3d-vr-glsl-"));
    try {
      for (const [i, v] of variants.entries()) {
        const program = generateProgramImpl(normalizeProgramFeatures({ lighting: "lit", maps: {}, extensions: [], ...v } as never), { flags });
        for (const [stage, source] of [["vert", program.vertex], ["frag", program.fragment]] as const) {
          const file = join(dir, `${i}.${stage}`);
          writeFileSync(file, source);
          const result = spawnSync("glslangValidator", ["-S", stage, file], { encoding: "utf8" });
          expect(result.status, result.stdout).toBe(0);
        }
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it.runIf(spawnSync("naga", ["--version"], { stdio: "ignore" }).status === 0)("validates every WGSL variant", () => {
    const dir = mkdtempSync(join(tmpdir(), "aura3d-vr-wgsl-"));
    try {
      for (const [i, v] of variants.entries()) {
        const program = createGeneratedPbrProgram(generateProgramImpl(normalizeProgramFeatures({ lighting: "lit", maps: {}, extensions: [], ...v } as never), { flags }).descriptor!);
        for (const [stage, source] of [["vertex", program.vertex], ["fragment", program.fragment]] as const) {
          const file = join(dir, `${i}-${stage}.wgsl`);
          writeFileSync(file, source);
          expect(() => execFileSync("naga", [file], { encoding: "utf8" })).not.toThrow();
        }
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

/** CPU mirror of the GLSL mirror (DDA) path, evaluated against a real cache volume. */
function cpuMirror(volume: SceneRadianceCache["volume"], world: number[], normal: number[], view: number[]): [number, number, number, number] {
  const data = volume.renderData();
  const u = voxelReflectionUniforms({ data, intensity: 1, mirrorRoughness: 0.12, maxDistance: 20, assertCurrent() {} });
  expect(VOXEL_REFLECTION_GLSL).toContain("bool mirror = roughness < minParams.w;");
  const min = data.bounds.min, max = data.bounds.max, res = data.resolution;
  const cell = [0, 1, 2].map((a) => (max[a]! - min[a]!) / res[a]!);
  const v = view.map((x) => x / Math.hypot(...view));
  const d0 = v.map((x, a) => -x + 2 * (v[0]! * normal[0]! + v[1]! * normal[1]! + v[2]! * normal[2]!) * normal[a]!);
  const dir = d0.map((x) => x / Math.hypot(...d0));
  const origin = world.map((x, a) => x + normal[a]! * Math.max(...cell) * 1.01);
  const base = 1 / Math.hypot(...dir.map((x, a) => x / cell[a]!));
  const level = data.texture.getMipLevel(0)!.data as Float32Array;
  let t = base * 0.5, trans = 1; const rad = [0, 0, 0];
  for (let s = 0; s < (u.u_a3dVoxelReflConfig as Float32Array)[0]! && trans > 0.01; s += 1) {
    const p = origin.map((x, a) => x + dir[a]! * t);
    if (p.some((x, a) => x < min[a]! || x > max[a]!)) break;
    const c = p.map((x, a) => Math.min(res[a]! - 1, Math.max(0, Math.floor((x - min[a]!) / cell[a]!))));
    const o = ((c[2]! * res[1]! + c[1]!) * res[0]! + c[0]!) * 4;
    for (let k = 0; k < 3; k += 1) rad[k]! += trans * level[o + k]!;
    trans *= 1 - level[o + 3]!;
    t += base;
  }
  const cov = 1 - trans;
  return [rad[0]! / Math.max(cov, 1e-4), rad[1]! / Math.max(cov, 1e-4), rad[2]! / Math.max(cov, 1e-4), cov];
}

describe("voxel reflection result", () => {
  it("a glossy floor reflects the red block through the voxel volume", () => {
    const items = scene();
    const meshes = traceMeshesFromRenderItems(items);
    const tracer = new SceneRayTracer(meshes);
    const cache = new SceneRadianceCache({ bounds: { min: [-2.4, -0.4, -2.4], max: [2.4, 3.4, 2.4] }, resolution: 32, bounces: 1, hysteresis: 0 });
    cache.rebuild(meshes);
    while (cache.completedPasses < 2) cache.update(tracer, [{ kind: "point", color: [1, 1, 1], intensity: 20, position: [0, 2.5, 0], direction: [0, -1, 0], range: 0, spotAngle: 0, penumbra: 0, castsShadow: true }], 1e9);
    // Floor point in front of the block, camera looking toward +z and down: the reflected ray hits the block.
    const hit = cpuMirror(cache.volume, [0, 0.0, 0.6], [0, 1, 0], [0, 0.5, -1]);
    expect(hit[3]).toBeGreaterThan(0.5);
    expect(hit[0]).toBeGreaterThan(hit[1] * 3);
    // Looking away from the block: the reflected ray leaves the volume (miss keeps the environment).
    const miss = cpuMirror(cache.volume, [0, 0.0, 0.6], [0, 1, 0], [0, 0.5, 1]);
    expect(miss[3]).toBeLessThan(0.05);
    cache.dispose();
  });
});

describe("driver", () => {
  it("stamps reflections on every lit draw, alongside the DDGI diffuse source, sharing a radiance cache when present", () => {
    const nodes = [
      effectsVoxelReflections({ bounds: { min: [-2.4, -0.4, -2.4], max: [2.4, 3.4, 2.4] }, resolution: 32 }).toJSON(),
      effectsGlobalIllumination({ model: "ddgi", probeGrid: { probeCount: [2, 2, 2] } }).toJSON(),
      lightingRadianceCache({ bounds: { min: [-2.4, -0.4, -2.4], max: [2.4, 3.4, 2.4] }, resolution: 32 }).toJSON()
    ] as unknown as AuraSceneNode[];
    const driver = createSceneLightingDriver({ nodes, tier: "high", eligible: () => true, warn() {} })!;
    const items = scene();
    const source = driver.wrapSource({ collectRenderItems: () => items, collectedLights: [light] });
    const prepare = (source as never as Record<symbol, AdvancedLightingPrepareFrame>)[ADVANCED_LIGHTING_PREPARE_FRAME];
    const device = new MockRenderDevice();
    const frame = { device, postScopeId: {}, viewId: "main", frameIndex: 1 };
    const out = prepare(items, frame, "before-batching");
    for (const item of out) {
      expect(voxelReflectionItemBinding(item, frame)).toHaveProperty("u_a3dVoxelReflTexture");
      expect(advancedLightingItemBinding(item, frame)?.kind).toBe("ddgi");
    }
    expect(() => voxelReflectionItemBinding(out[0]!, { ...frame, frameIndex: 2 })).toThrow(/FRAME_MISMATCH|frame/);
    expect(driver.report().voxelReflections).toMatchObject({ resolution: 32, sharedWithRadianceCache: true, stampedDraws: 2 });
    expect(VOXEL_REFLECTIONS_FEATURE).toBe("a3d.voxelReflections");
    driver.dispose(); device.dispose();
  });

  it("owns a reflection volume without a radiance cache and serves 128 as 64 with a warning", () => {
    const warnings: string[] = [];
    const nodes = [effectsVoxelReflections({ resolution: 128 }).toJSON()] as unknown as AuraSceneNode[];
    const driver = createSceneLightingDriver({ nodes, tier: "high", eligible: () => true, warn: (m) => warnings.push(m) })!;
    const items = scene();
    const prepare = (driver.wrapSource({ collectRenderItems: () => items, collectedLights: [light] }) as never as Record<symbol, AdvancedLightingPrepareFrame>)[ADVANCED_LIGHTING_PREPARE_FRAME];
    const device = new MockRenderDevice();
    const frame = { device, postScopeId: {}, viewId: "main", frameIndex: 0 };
    const out = prepare(items, frame, "before-batching");
    expect(voxelReflectionItemBinding(out[0]!, frame)).not.toBeNull();
    expect(advancedLightingItemBinding(out[0]!, frame)).toBeNull();
    expect(driver.report().voxelReflections).toMatchObject({ resolution: 64, sharedWithRadianceCache: false });
    expect(warnings.join("\n")).toMatch(/VOXEL_REFLECTIONS_RESOLUTION/);
    driver.dispose(); device.dispose();
  });
});
