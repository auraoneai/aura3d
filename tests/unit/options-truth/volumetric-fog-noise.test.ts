/**
 * Audit row 31 (c): `atmosphere.volumetric.noise`.
 * spec (effects.fog / effects.volumetricFog / setFog `noise`) → LiveAtmosphere render snapshot → prd07.fog blackboard
 * → prd07.volumetric contributor → VolumetricFogPass inject uniforms (u_noiseScale/Strength/Speed/Wind), on the WebGL2
 * mock device and the WebGPU device path; GLSL inject compiled with glslangValidator, WGSL validated with naga.
 * Regression: a fog without `noise` binds strength 0 (the old uniform medium). Analytic tiers render the noise in the
 * analytic fog integral (see analytic-fog-noise.test.ts) and note VOLUMETRIC_NOISE_ANALYTIC.
 */
import { describe, expect, it } from "vitest";
import { resolveVolumetricNoise, volumetricValueNoise } from "../../../packages/rendering/src/VolumetricFog";
import { VolumetricFogPass, type VolumetricFogPassInput } from "../../../packages/rendering/src/atmosphere/VolumetricFogPass";
import { volumetricInjectFragmentSource, volumetricInjectVertexSource } from "../../../packages/rendering/src/atmosphere/shaders/volumetric-inject.glsl";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { registerPrd07Contributors } from "../../../packages/rendering/src/vfx/contributors";
import { FRAME_RESOURCES, frameContributors, type FrameContributorContext } from "../../../packages/rendering/src/contracts/frameGraph";
import { Texture } from "../../../packages/rendering/src/Texture";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { LiveAtmosphere } from "../../../packages/engine/src/production-runtime/effects/LiveAtmosphere";
import { effects } from "../../../packages/engine/src/agent-api/nodes/effects.composite";
import { validatePostEffectNode } from "../../../packages/engine/src/agent-api/postBridge";
import { recordingWebGpu, validateGlsl, validateWgsl } from "./helpers/recordingWebGpu";

const I = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const GRID = { tileWidth: 4, tileHeight: 4, slices: 4, tilesX: 2, tilesY: 2, atlasWidth: 8, atlasHeight: 8, near: 0.5, far: 32, temporal: false, note: null };
const MEDIUM: VolumetricFogPassInput = {
  fog: { fogA: [0.05, 0, 0, 0], fogB: [0, 1, 0, 0.6], fogColor: [1, 1, 1], fogAbsorption: [0, 0, 0], fogMode: 1, fogNear: 0, fogFar: 0 },
  fogColor: [1, 1, 1], volumes: [], sunDirection: [0, 1, 0], sunColor: [1, 1, 1], ambientColor: [0.1, 0.1, 0.1],
  sceneDepth: null, depthLinearize: [0.1, 64, 0, 0]
};
const ctxFor = (device: unknown): FrameContributorContext => ({
  device, width: 8, height: 8, frameIndex: 0, timeSeconds: 2, viewId: "v",
  camera: { viewMatrix: I, projectionMatrix: I, viewProjectionMatrix: I, projection: "perspective", previousViewProjectionMatrix: null, position: [0, 1, 0] }
}) as unknown as FrameContributorContext;

describe("volumetric fog noise: spec → uniforms", () => {
  it("clamps the authored spec and treats absent / zero strength as no noise", () => {
    expect(resolveVolumetricNoise(undefined)).toBeNull();
    expect(resolveVolumetricNoise(false)).toBeNull();
    expect(resolveVolumetricNoise({ strength: 0 })).toBeNull();
    expect(resolveVolumetricNoise(true)).toEqual({ noiseScale: 0.15, noiseStrength: 0.5, noiseSpeed: 0.6, noiseWind: [1, 0, 0] });
    // A number is the strength: 6.4 typed this option as `number`.
    expect(resolveVolumetricNoise(0.8)).toEqual({ noiseScale: 0.15, noiseStrength: 0.8, noiseSpeed: 0.6, noiseWind: [1, 0, 0] });
    expect(resolveVolumetricNoise(0)).toBeNull();
    const r = resolveVolumetricNoise({ scale: 99, strength: 3, speed: -1, wind: [0, 0, 2] })!;
    expect(r).toEqual({ noiseScale: 4, noiseStrength: 1, noiseSpeed: 0, noiseWind: [0, 0, 1] });
  });

  it("CPU noise mirror is a smooth [0, 1] value noise (the inject's a3dVolNoise)", () => {
    const samples = Array.from({ length: 200 }, (_, i) => volumetricValueNoise(i * 0.37, i * 0.11, i * 0.53));
    expect(Math.min(...samples)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...samples)).toBeLessThanOrEqual(1);
    expect(Math.max(...samples) - Math.min(...samples)).toBeGreaterThan(0.4);
    expect(Math.abs(volumetricValueNoise(1.5, 2.5, 3.5) - volumetricValueNoise(1.5001, 2.5, 3.5))).toBeLessThan(0.01);
  });

  it("binds the noise uniforms on the WebGL2 path and strength 0 without noise", () => {
    for (const noise of [resolveVolumetricNoise({ scale: 0.3, strength: 0.8, speed: 2, wind: [0, 0, -1] })!, null]) {
      const device = new MockRenderDevice();
      device.beginFrame(8, 8);
      const pass = new VolumetricFogPass(device, GRID);
      pass.update({ ...MEDIUM, ...(noise ?? {}) }, ctxFor(device));
      const inject = device.drawCommands.find((d) => d.uniforms?.has("u_noiseStrength"))!;
      expect(inject.uniforms!.get("u_noiseStrength")).toBe(noise ? 0.8 : 0);
      expect(inject.uniforms!.get("u_noiseScale")).toBe(noise ? 0.3 : 0);
      expect(inject.uniforms!.get("u_noiseSpeed")).toBe(noise ? 2 : 0);
      expect(inject.uniforms!.get("u_noiseWind")).toEqual(noise ? [0, 0, -1] : [0, 0, 1]);
      device.endFrame();
      pass.dispose();
      device.dispose();
    }
  });

  it("compiles the GLSL inject and emits a valid WGSL twin on the WebGPU device path", async () => {
    validateGlsl(volumetricInjectFragmentSource(), "volumetric inject", volumetricInjectVertexSource());
    expect(volumetricInjectFragmentSource()).toContain("sigma *= max(0.0, 1.0 + (a3dVolNoise((p - u_noiseWind");
    const f = await recordingWebGpu();
    try {
      f.device.beginFrame(8, 8);
      const pass = new VolumetricFogPass(f.device, GRID);
      pass.update({ ...MEDIUM, ...resolveVolumetricNoise(true)! }, ctxFor(f.device));
      f.device.endFrame();
      const inject = f.modules.find((m) => m.code.includes("a3dVolNoise((p - aura.u_noiseWind"));
      expect(inject, f.modules.map((m) => m.label).join(",")).toBeDefined();
      expect(inject!.code).toContain("u_noiseWind: vec3<f32>");
      validateWgsl(inject!.code, "volumetric inject wgsl");
      pass.dispose();
    } finally { f.device.dispose(); }
  });
});

describe("volumetric fog noise: authoring → renderer", () => {
  it("effects.fog({ noise }) and setFog({ noise }) ride the render snapshot; a volumetric-fog node lends its noise", () => {
    const atmosphere = new LiveAtmosphere();
    atmosphere.trackFogNodes([effects.fog({ density: 0.04, noise: { strength: 0.7, scale: 0.2 } }).toJSON() as never]);
    expect(atmosphere.renderSnapshot()!.fog!.noise).toEqual({ strength: 0.7, scale: 0.2 });
    const b = new LiveAtmosphere();
    b.trackFogNodes([
      effects.fog({ density: 0.04 }).toJSON() as never,
      effects.volumetricFog({ noise: { strength: 0.4, wind: [0, 0, 1] } }).toJSON() as never
    ]);
    expect(b.renderSnapshot()!.fog!.noise).toEqual({ strength: 0.4, wind: [0, 0, 1] });
    const strengthOnly = new LiveAtmosphere();
    strengthOnly.trackFogNodes([effects.fog({ density: 0.04 }).toJSON() as never, effects.volumetricFog({ noise: 0.6 }).toJSON() as never]);
    expect(strengthOnly.renderSnapshot()!.fog!.noise).toBe(0.6);
    const c = new LiveAtmosphere();
    c.setFog({ density: 0.02, noise: true });
    expect(c.renderSnapshot()!.fog!.noise).toBe(true);
    // Regression: no noise authored → the snapshot has no noise field.
    const d = new LiveAtmosphere();
    d.trackFogNodes([effects.fog({ density: 0.04 }).toJSON() as never]);
    expect(d.renderSnapshot()!.fog).not.toHaveProperty("noise");
  });

  it("the post field allowlist accepts volumetricFog noise", () => {
    expect((validatePostEffectNode(effects.volumetricFog({ noise: true }).toJSON() as never) ?? []).filter((d) => d.code === "POST_FIELD_UNSUPPORTED")).toEqual([]);
  });

  it("the prd07.volumetric contributor feeds the noise to the inject on froxel tiers and notes the analytic method on analytic tiers", () => {
    registerPrd07Contributors();
    const flags = resolveQrFlags({ options: ["vfx", "vfx.sky", "vfx.fog", "vfx.volumetric", "core"] });
    const volume = frameContributors(flags).find((c) => c.id === "prd07.volumetric")!;
    const fogC = frameContributors(flags).find((c) => c.id === "prd07.fog")!;
    for (const tier of ["froxel-medium", "analytic"] as const) {
      const device = new MockRenderDevice();
      device.beginFrame(16, 16);
      const depth = new Texture({ width: 16, height: 16, format: "rgba8", data: new Uint8Array(1024) });
      const blackboard = new Map<string, unknown>([[FRAME_RESOURCES.sceneDepthCopy, depth]]);
      const atmosphere = new LiveAtmosphere();
      atmosphere.setFog({ mode: "height", density: 0.03, heightDensity: 0.05, noise: { strength: 0.9, scale: 0.25 } });
      const ctx = {
        device, width: 16, height: 16, frameIndex: 0, timeSeconds: 1, blackboard, flags,
        camera: { viewMatrix: I, projectionMatrix: I, viewProjectionMatrix: I, position: [0, 0, 0] },
        sceneDepth: { linearize: { near: 0.1, far: 64, orthographic: false } },
        source: { atmosphere: { resolveFog: () => atmosphere.resolveFog(), sky: null } }, tier: { volumetricFog: tier }
      } as unknown as FrameContributorContext;
      fogC.collect!([], ctx);
      const passes = volume.passes!("after-opaque", ctx);
      if (tier === "analytic") {
        expect(passes).toEqual([]);
        expect(blackboard.get("prd07.volumetric.diagnostics")).toMatchObject({ mode: "analytic", notes: ["VOLUMETRIC_NOISE_ANALYTIC"] });
      } else {
        passes[0]!.execute(ctx);
        const inject = device.drawCommands.find((d) => d.uniforms?.has("u_noiseStrength"))!;
        expect(inject.uniforms!.get("u_noiseStrength")).toBe(0.9);
        expect(inject.uniforms!.get("u_noiseScale")).toBe(0.25);
      }
      device.endFrame();
      device.dispose();
      depth.dispose();
    }
  });
});
