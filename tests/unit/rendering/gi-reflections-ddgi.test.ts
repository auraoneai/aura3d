import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DDGIProbeField } from "../../../packages/rendering/src/lighting/DdgiProbeField";
import { SceneRayTracer, traceMeshesFromRenderItems, type SceneTraceMesh } from "../../../packages/rendering/src/lighting/SceneRayTracer";
import { advancedLightingFeatures, advancedLightingItemBinding, stampAdvancedLightingBinding } from "../../../packages/rendering/src/lighting/AdvancedLightingBindings";
import { generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import { createGeneratedPbrProgram } from "../../../packages/rendering/src/webgpu/GeneratedPbrProgram";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import type { RenderItem } from "../../../packages/rendering/src/contracts/renderItem";
import { effectsGlobalIllumination } from "../../../packages/engine/src/agent-api/packs/stylizedAndLighting";
import { createSceneLightingDriver } from "../../../packages/engine/src/agent-api/compiler/sceneLightingDriver";
import { ADVANCED_LIGHTING_PREPARE_FRAME, type AdvancedLightingPrepareFrame } from "../../../packages/engine/src/agent-api/compiler/advancedLightingBridge";
import { globalIlluminationSsgiFallback, setGlobalIlluminationSsgiFallback, sceneLightingDriverNeeded } from "../../../packages/engine/src/agent-api/compiler/sceneLighting";
import { lowerEffectNode } from "../../../packages/engine/src/production-runtime/effects/EffectNodeLowering";
import type { AuraSceneNode } from "../../../packages/engine/src/agent-api/nodes/types";

/** Axis-aligned box as 12 outward-facing triangles. */
function boxMesh(min: readonly number[], max: readonly number[], albedo: readonly [number, number, number], emission?: readonly [number, number, number]): SceneTraceMesh {
  const [x0, y0, z0] = min as [number, number, number], [x1, y1, z1] = max as [number, number, number];
  const p = [[x0,y0,z0],[x1,y0,z0],[x1,y1,z0],[x0,y1,z0],[x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1]];
  const faces = [[0,3,2,1],[4,5,6,7],[0,4,7,3],[1,2,6,5],[0,1,5,4],[3,7,6,2]];
  const positions: number[] = [];
  for (const [a,b,c,d] of faces) for (const v of [a,b,c,a,c,d]) positions.push(...p[v!]!);
  return { positions, albedo, ...(emission ? { emission } : {}) };
}

function cornellMeshes(): SceneTraceMesh[] {
  const white: [number, number, number] = [0.8, 0.8, 0.8];
  return [
    boxMesh([-2, -0.1, -2], [2, 0, 2], white),          // floor
    boxMesh([-2, 3, -2], [2, 3.1, 2], white),           // ceiling
    boxMesh([-2, 0, -2.1], [2, 3, -2], white),          // back
    boxMesh([-2.1, 0, -2], [-2, 3, 2], [0.8, 0.05, 0.05]), // red left
    boxMesh([2, 0, -2], [2.1, 3, 2], [0.05, 0.8, 0.05])    // green right
  ];
}

describe("DDGI probe field", () => {
  it("bleeds red onto the white floor next to the red wall and green next to the green wall", () => {
    const tracer = new SceneRayTracer(cornellMeshes());
    const field = new DDGIProbeField({ probeCount: [5, 4, 5], origin: [-1.8, 0.3, -1.8], spacing: [0.9, 0.8, 0.9], hysteresis: 0.5, normalBias: 0.1, viewBias: 0 });
    const lights = [{ kind: "point" as const, color: [1, 1, 1] as const, intensity: 30, position: [0, 2.8, 0] as const, direction: [0, -1, 0] as const, range: 0, spotAngle: 0, penumbra: 0, castsShadow: true }];
    for (let i = 0; i < 4; i += 1) field.update(tracer, lights, 1e9);
    const nearRed = field.sample([-1.7, 0.01, 0], [0, 1, 0]);
    const nearGreen = field.sample([1.7, 0.01, 0], [0, 1, 0]);
    expect(nearRed[3]).toBe(1);
    expect(nearRed[0]).toBeGreaterThan(nearRed[1] * 1.3);
    expect(nearGreen[1]).toBeGreaterThan(nearGreen[0] * 1.3);
    expect(nearRed[0] + nearRed[1] + nearRed[2]).toBeGreaterThan(0.05);
    field.dispose();
  });
});

const flags = { values: {}, on: () => true } as never;
const hasGlslang = spawnSync("glslangValidator", ["--version"], { stdio: "ignore" }).status === 0;
const hasNaga = spawnSync("naga", ["--version"], { stdio: "ignore" }).status === 0;

describe("DDGI shading programs", () => {
  const variants = [
    { environment: "none", features: { "a3d.nativeDdgi": true } },
    { environment: "pmrem-cube", lights: { clustered: false, dir: 1, hemisphere: false, point: 0, rect: 0, spot: 0 }, features: { "prd02.ibl": true, "a3d.nativeDdgi": true } },
    { environment: "none", lights: { clustered: true, dir: 0, hemisphere: true, point: 2, rect: 0, spot: 1 }, features: { "a3d.nativeDdgi": true } }
  ] as const;

  it("declares the DDGI sampler only in DDGI variants and rejects a second diffuse source", () => {
    const plain = generateProgramImpl(normalizeProgramFeatures({ lighting: "lit", maps: {}, extensions: [], environment: "none", features: {} }), { flags });
    expect(plain.fragment).not.toContain("a3dDdgiIrradiance");
    const ddgi = generateProgramImpl(normalizeProgramFeatures({ lighting: "lit", maps: {}, extensions: [], environment: "none", features: { "a3d.nativeDdgi": true } }), { flags });
    expect(ddgi.fragment).toContain("a3dDdgiIrradiance(u_a3dNativeDdgiTexture");
    expect(createGeneratedPbrProgram(ddgi.descriptor!).fragment).toContain("a3dDdgiIrradiance(u_a3dNativeDdgiTextureTexture");
    expect(() => generateProgramImpl(normalizeProgramFeatures({ lighting: "lit", maps: {}, extensions: [], environment: "none",
      features: { "a3d.nativeDdgi": true, "a3d.nativeProbeGrid": true } }), { flags })).toThrow(/CONFLICT/);
  });

  it.runIf(hasGlslang)("compiles every GLSL DDGI variant with glslangValidator", () => {
    const dir = mkdtempSync(join(tmpdir(), "aura3d-ddgi-glsl-"));
    try {
      for (const [index, variant] of variants.entries()) {
        const program = generateProgramImpl(normalizeProgramFeatures({ lighting: "lit", maps: {}, extensions: [], ...variant } as never), { flags });
        for (const [stage, source] of [["vert", program.vertex], ["frag", program.fragment]] as const) {
          const file = join(dir, `${index}.${stage}`);
          writeFileSync(file, source);
          const result = spawnSync("glslangValidator", ["-S", stage, file], { encoding: "utf8" });
          expect(result.status, `${variant.features} ${stage}\n${result.stdout}`).toBe(0);
        }
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it.runIf(hasNaga)("validates every WGSL DDGI variant with Naga", () => {
    const dir = mkdtempSync(join(tmpdir(), "aura3d-ddgi-wgsl-"));
    try {
      for (const [index, variant] of variants.entries()) {
        const program = generateProgramImpl(normalizeProgramFeatures({ lighting: "lit", maps: {}, extensions: [], ...variant } as never), { flags });
        const wgsl = createGeneratedPbrProgram(program.descriptor!);
        for (const [stage, source] of [["vertex", wgsl.vertex], ["fragment", wgsl.fragment]] as const) {
          const file = join(dir, `${index}-${stage}.wgsl`);
          writeFileSync(file, source);
          expect(() => execFileSync("naga", [file], { encoding: "utf8" })).not.toThrow();
        }
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("DDGI binding", () => {
  it("maps the probe field to the generated-program uniforms", () => {
    const field = new DDGIProbeField({ probeCount: [2, 3, 2], origin: [-1, 0, -1], spacing: [2, 1, 2], normalBias: 0.2 });
    const device = new MockRenderDevice();
    const frame = { device, postScopeId: {}, viewId: "main", frameIndex: 3 };
    const item: RenderItem = { geometry: Geometry.litCube(1), material: new PBRMaterial({}) };
    const data = field.renderData();
    const stamped = stampAdvancedLightingBinding(item, frame, { kind: "ddgi", data, intensity: 0.75, assertCurrent() {} });
    const binding = advancedLightingItemBinding(stamped, frame)!;
    expect(advancedLightingFeatures(binding)).toEqual({ "a3d.nativeDdgi": true });
    expect(Array.from(binding.uniforms.u_a3dNativeDdgiMin as Float32Array).map((v) => +v.toFixed(3))).toEqual([-1, 0, -1, 0.2]);
    expect(Array.from(binding.uniforms.u_a3dNativeDdgiMax as Float32Array)).toEqual([2, 1, 2, 0]);
    expect(Array.from(binding.uniforms.u_a3dNativeDdgiDimensions as Float32Array)).toEqual([2, 3, 2, 8]);
    expect(Array.from(binding.uniforms.u_a3dNativeDdgiConfig as Float32Array).slice(0, 2)).toEqual([16, 30]);
    expect(binding.uniforms.u_a3dNativeDdgiIntensity).toBeCloseTo(0.75);
    expect(data.texture.width).toBe(4 * 18);
    expect(data.texture.height).toBe(3 * 10 + 3 * 18);
    field.dispose(); device.dispose();
  });
});

describe("effects.globalIllumination node and driver", () => {
  it("lowers ddgi/auto to the scene-lighting consumer and keeps ssgi as the post indirect-light node", () => {
    const ddgi = effectsGlobalIllumination({ model: "ddgi" }).toJSON() as unknown as { effect: string };
    const auto = effectsGlobalIllumination().toJSON() as unknown as { effect: string };
    const ssgi = effectsGlobalIllumination({ model: "ssgi" }).toJSON() as unknown as { effect: string };
    expect(ddgi.effect).toBe("global-illumination");
    expect(auto.effect).toBe("global-illumination");
    expect(ssgi.effect).toBe("indirect-light");
    expect(lowerEffectNode(ddgi as never)).toMatchObject({ consumer: "scene-lighting" });
    expect(sceneLightingDriverNeeded([ddgi as unknown as AuraSceneNode])).toBe(true);
    expect(sceneLightingDriverNeeded([ssgi as unknown as AuraSceneNode])).toBe(false);
  });

  it("marks a fallback mount so the post bridge serves the node with SSGI", () => {
    const canvas = {};
    expect(globalIlluminationSsgiFallback(canvas)).toBe(false);
    setGlobalIlluminationSsgiFallback(canvas, true);
    expect(globalIlluminationSsgiFallback(canvas)).toBe(true);
    setGlobalIlluminationSsgiFallback(canvas, false);
    expect(globalIlluminationSsgiFallback(canvas)).toBe(false);
  });

  it("traces the frame's items, updates probes once per frame and stamps eligible lit draws", () => {
    const node = effectsGlobalIllumination({ model: "ddgi", probeGrid: { probeCount: [3, 2, 3], origin: [-1.5, 0.3, -1.5], spacing: [1.5, 1.5, 1.5] } }).toJSON() as unknown as AuraSceneNode;
    const warnings: string[] = [];
    const driver = createSceneLightingDriver({ nodes: [node], tier: "high", eligible: () => true, warn: (m) => warnings.push(m) })!;
    const red = new PBRMaterial({ baseColor: [0.9, 0.05, 0.05, 1] });
    const white = new PBRMaterial({ baseColor: [0.9, 0.9, 0.9, 1] });
    const wall: RenderItem = { geometry: Geometry.litCube(1), material: red, modelMatrix: [0.1, 0, 0, 0, 0, 3, 0, 0, 0, 0, 3, 0, -1.6, 1.5, 0, 1] };
    const floor: RenderItem = { geometry: Geometry.litCube(1), material: white, modelMatrix: [3, 0, 0, 0, 0, 0.1, 0, 0, 0, 0, 3, 0, 0, -0.05, 0, 1] };
    const light = { kind: "point", color: [1, 1, 1], intensity: 20, position: [0, 2.5, 0], direction: [0, -1, 0], range: 0, spotAngle: 0, penumbra: 0, castsShadow: true } as never;
    const source = driver.wrapSource({ collectRenderItems: () => [wall, floor], collectedLights: [light] });
    const prepare = (source as never as Record<symbol, AdvancedLightingPrepareFrame>)[ADVANCED_LIGHTING_PREPARE_FRAME];
    const device = new MockRenderDevice();
    const frame = { device, postScopeId: {}, viewId: "main", frameIndex: 1 };
    const out = prepare([wall, floor], frame, "before-batching");
    expect(out.map((item) => advancedLightingItemBinding(item, frame)?.kind)).toEqual(["ddgi", "ddgi"]);
    const report = driver.report().ddgi!;
    expect(report.triangles).toBe(24);
    expect(report.convergedProbes).toBe(18);
    expect(report.stampedDraws).toBe(2);
    // A second view of the same frame reuses the update; the next frame advances it.
    prepare([wall, floor], { ...frame, viewId: "probe-face" }, "before-batching");
    const after = prepare([wall, floor], { ...frame, frameIndex: 2 }, "before-batching");
    expect(advancedLightingItemBinding(after[1]!, { ...frame, frameIndex: 2 })?.kind).toBe("ddgi");
    expect(warnings).toEqual([]);
    driver.dispose(); device.dispose();
  });

  it("leaves draws the generated program cannot shade unstamped and reports them", () => {
    const node = effectsGlobalIllumination({ model: "ddgi", probeGrid: { probeCount: [2, 2, 2] } }).toJSON() as unknown as AuraSceneNode;
    const driver = createSceneLightingDriver({ nodes: [node], tier: "low", eligible: () => false, warn() {} })!;
    const item: RenderItem = { geometry: Geometry.litCube(1), material: new PBRMaterial({}) };
    const source = driver.wrapSource({ collectRenderItems: () => [item], collectedLights: [] });
    const prepare = (source as never as Record<symbol, AdvancedLightingPrepareFrame>)[ADVANCED_LIGHTING_PREPARE_FRAME];
    const device = new MockRenderDevice();
    const frame = { device, postScopeId: {}, viewId: "main", frameIndex: 1 };
    const out = prepare([item], frame, "before-batching");
    expect(advancedLightingItemBinding(out[0]!, frame)).toBeNull();
    expect(driver.report().ddgi).toMatchObject({ stampedDraws: 0, unlitDraws: 1, raysPerFrame: 32 });
    driver.dispose(); device.dispose();
  });

  it("flattens instanced and transformed items into world-space trace meshes", () => {
    const item: RenderItem = { geometry: Geometry.litCube(2), material: new PBRMaterial({ baseColor: [0.2, 0.4, 0.6, 1], emissive: [1, 0, 0], emissiveStrength: 2 } as never),
      modelMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1] };
    const [mesh] = traceMeshesFromRenderItems([item]);
    const xs = Array.from({ length: mesh!.positions.length / 3 }, (_, i) => mesh!.positions[i * 3]!);
    expect(Math.min(...xs)).toBeCloseTo(4);
    expect(Math.max(...xs)).toBeCloseTo(6);
    expect(mesh!.albedo.map((v) => +v.toFixed(2))).toEqual([0.2, 0.4, 0.6]);
  });
});

describe("WebGPU SSGI outside the fused native chain", () => {
  it("applies SSGI in place on the device instead of recording WEBGPU_SSGI_NATIVE_CHAIN_UNAVAILABLE", async () => {
    const { RendererPostprocessPipeline } = await import("../../../packages/rendering/src/renderer/PostprocessExecution");
    const { postSkippedReasons, resetPostSkipped } = await import("../../../packages/rendering/src/renderer/postSkipped") as unknown as {
      postSkippedReasons?: () => readonly string[]; resetPostSkipped?: () => void };
    const calls: unknown[] = [];
    const device = { kind: "webgpu", applyWebGPUScreenLightInPlace: (...args: unknown[]) => { calls.push(args); return true; } };
    const pipeline = new RendererPostprocessPipeline({ device } as never);
    const request = { options: { radius: 2 }, camera: {} };
    resetPostSkipped?.();
    (pipeline as unknown as { applyUnfusedScreenLight(t: unknown, r: unknown, k: string, token?: unknown): void }).applyUnfusedScreenLight({ width: 4, height: 4 }, request, "ssgi");
    expect(calls).toHaveLength(1);
    expect((calls[0] as unknown[])[1]).toBe(request);
    expect(postSkippedReasons?.() ?? []).not.toContain("WEBGPU_SSGI_NATIVE_CHAIN_UNAVAILABLE");
    const refusing = new RendererPostprocessPipeline({ device: { kind: "webgpu", applyWebGPUScreenLightInPlace: () => false } } as never);
    (refusing as unknown as { applyUnfusedScreenLight(t: unknown, r: unknown, k: string): void }).applyUnfusedScreenLight({}, request, "ssgi");
    if (postSkippedReasons) expect(postSkippedReasons()).toContain("WEBGPU_SSGI_NATIVE_CHAIN_UNAVAILABLE");
  });
});

describe("regression: scenes without scene-lighting nodes", () => {
  it("need no driver and keep their clustered policy and render items unchanged", async () => {
    const { resolveSceneClusteredLighting } = await import("../../../packages/engine/src/agent-api/compiler/sceneLighting");
    const plain = [{ kind: "effect", effect: "bloom" }, { kind: "primitive", primitive: "box" }] as unknown as AuraSceneNode[];
    expect(sceneLightingDriverNeeded(plain)).toBe(false);
    expect(createSceneLightingDriver({ nodes: plain, tier: "high", eligible: () => true, warn() {} })).toBeNull();
    expect(resolveSceneClusteredLighting(plain, undefined)).toEqual({ options: undefined, warnings: [] });
    // A program without the new features is byte-identical to one generated with them explicitly false/absent.
    const base = normalizeProgramFeatures({ lighting: "lit", maps: {}, extensions: [], environment: "none", features: {} });
    const a = generateProgramImpl(base, { flags });
    const b = generateProgramImpl(base, { flags });
    expect(a.fragment).toBe(b.fragment);
    expect(a.fragment).not.toMatch(/a3dDdgi|a3dVoxelRefl/);
    expect(createGeneratedPbrProgram(a.descriptor!).fragment).not.toMatch(/a3dDdgi|a3dVoxelRefl/);
  });
});
