/**
 * Live-gameplay resource stability across RuntimeQualityGovernor step-downs:
 *
 * 1. Rung 1 (`defaultContactHardening: true -> false`): disables PCSS cost via zeroed
 *    receiver uniforms (`DISABLED_CONTACT_HARDENING_RECEIVER`) without dropping the
 *    compiled `a3d.shadowContactHardening` feature key — zero mid-session shader/pipeline
 *    recompiles while `prd02ShadowDiagnostics` still reports the fallback PCF filter.
 * 2. Rung 2 / Rung 3 (`maxPostTier` / `renderScale: 1.0 -> 0.85`): immediately evicts
 *    stale-resolution and unused pooled post/bloom scratch targets across both
 *    `PostResources` (WebGL2 v2 pool) and `WebGPUDevice` (`#postTargetPool` /
 *    `#bloomTargetPool`) instead of retaining both resolutions simultaneously.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import "../../../packages/rendering/src/lanes/prd02";
import "../../../packages/rendering/src/lanes/prd11";
import { PerspectiveCamera, identityMat4 } from "@aura3d/scene";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import {
  MockRenderDevice,
  type RenderShaderProgram,
  type RenderTarget,
  type UniformValue
} from "../../../packages/rendering/src/RenderDevice";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import type { CollectedLight } from "../../../packages/rendering/src/LightCollector";
import type { RenderItem } from "../../../packages/rendering/src/contracts/renderItem";
import { createTrustedQrFlags, type QrFlags } from "../../../packages/rendering/src/contracts/core";
import { applyForwardShadowMapUniforms } from "../../../packages/rendering/src/forward/Lighting";
import { prd11RenderTargetPoolFor } from "../../../packages/rendering/src/lanes/prd11";
import { PostResources } from "../../../packages/rendering/src/post/PostResources";
import {
  bindRuntimeQualityDevice,
  type RuntimeQualityCanvasState
} from "../../../packages/rendering/src/quality/RuntimeQualityGovernor";
import { setRendererQrFlags } from "../../../packages/rendering/src/renderer/FrameGraph";
import { rendererProgramCache } from "../../../packages/rendering/src/renderer/qrSubFlags";
import { DISABLED_CONTACT_HARDENING_RECEIVER } from "../../../packages/rendering/src/shadows/ContactHardening";
import { executePrd02BridgedShadowMap } from "../../../packages/rendering/src/shadows/Prd02ShadowBridge";
import { prd02ShadowDiagnostics } from "../../../packages/rendering/src/shadows/Prd02ShadowDiagnostics";
import type {
  WebGPUDevice,
  WebGPUDeviceLike,
  WebGPULike,
  WebGPURenderPassDescriptorLike,
  WebGPURenderPipelineDescriptorLike
} from "../../../packages/rendering/src/WebGPUDevice";

const GEN_LIGHTING_FLAGS: QrFlags = createTrustedQrFlags({
  A3D_QR_CORE: true,
  A3D_QR_CORE_GENERATOR: true,
  A3D_QR_CORE_OUTPUT: false,
  A3D_QR_LIGHTING: true
});
const TIER_FLAGS: QrFlags = createTrustedQrFlags({ A3D_QR_TIERS: true });
const BASE_FLAGS: QrFlags = createTrustedQrFlags({});

afterEach(() => {
  setRendererQrFlags(BASE_FLAGS);
});

const SUN_LIGHT = {
  kind: "directional",
  color: [1, 1, 1],
  intensity: 2,
  position: [6, 12, 4],
  direction: [-0.5, -0.7, -0.5],
  range: 0,
  spotAngle: 0,
  penumbra: 0,
  castsShadow: true,
  layerMask: 1,
  source: { id: "sun", name: "sun", visible: true }
} as unknown as CollectedLight;

function makeShadowConfig(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    enabled: true,
    mapSize: 1024,
    cascades: 1,
    maxDistance: 150,
    splitLambda: 0.75,
    blend: 0.1,
    filter: "pcf",
    strength: 1,
    bias: 0,
    normalBias: 1.5,
    sceneRadius: 20,
    fit: { center: [0, 0, 0], halfExtents: [8, 8], depth: 40 },
    ...extra
  };
}

function makeCamera(): PerspectiveCamera {
  const camera = new PerspectiveCamera({ fovYRadians: Math.PI / 3, aspect: 1, near: 0.1, far: 80 });
  camera.transform.setPosition(0, 12, 24);
  camera.updateCameraMatrices();
  return camera;
}

describe("governor rung 1: defaultContactHardening step-down compiles zero new shaders", () => {
  it("keeps the compiled shader variant stable across rung 0 -> rung 1 -> rung 0 while disabling PCSS uniforms", async () => {
    const renderer = await Renderer.create({
      backend: "mock",
      width: 128,
      height: 128,
      qrFlags: GEN_LIGHTING_FLAGS
    });
    const device = renderer.device;
    const geometry = Geometry.litCube();
    const material = new PBRMaterial({ baseColor: [0.7, 0.7, 0.7, 1], roughness: 0.5, metallic: 0.1 });
    const camera = makeCamera();
    const runtimeState: RuntimeQualityCanvasState = {
      rung: 0,
      postTier: "high",
      renderScale: 1,
      maxPixelRatioCap: Number.POSITIVE_INFINITY,
      defaultContactHardening: true,
      defaultAmbientOcclusion: true
    };
    bindRuntimeQualityDevice(device, runtimeState);
    const source = {
      renderItems: [{ geometry, material, modelMatrix: identityMat4(), castShadow: true, receiveShadow: true, label: "hero" }],
      collectedLights: [SUN_LIGHT],
      cameraPolicy: "require" as const,
      frustumCulling: false,
      shadow: {
        enabled: true,
        prd02Shadows: makeShadowConfig({
          contactHardening: { lightSize: 0.05, defaulted: true }
        })
      }
    };
    const compileSpy = vi.spyOn(device, "createShaderProgram");
    try {
      // Rung 0: defaulted contact hardening active.
      renderer.render(source as never, camera);
      const cache = rendererProgramCache(device, GEN_LIGHTING_FLAGS);
      const compiledAtRung0 = cache.stats().compiled;
      const programsAtRung0 = compileSpy.mock.calls.length;
      expect(compiledAtRung0).toBeGreaterThan(0);
      expect(prd02ShadowDiagnostics(device)?.shadows[0]?.filter).toBe("pcss");

      // Step down to Rung 1: defaultContactHardening -> false.
      runtimeState.rung = 1;
      runtimeState.defaultContactHardening = false;
      renderer.render(source as never, camera);
      expect(prd02ShadowDiagnostics(device)?.shadows[0]?.filter).toBe("pcf");
      expect(cache.stats().compiled).toBe(compiledAtRung0);
      expect(compileSpy.mock.calls.length).toBe(programsAtRung0);

      // Step back up to Rung 0: defaultContactHardening -> true.
      runtimeState.rung = 0;
      runtimeState.defaultContactHardening = true;
      renderer.render(source as never, camera);
      expect(prd02ShadowDiagnostics(device)?.shadows[0]?.filter).toBe("pcss");
      expect(cache.stats().compiled).toBe(compiledAtRung0);
      expect(compileSpy.mock.calls.length).toBe(programsAtRung0);
    } finally {
      renderer.dispose();
      geometry.dispose();
      material.dispose();
    }
  });

  it("emits zeroed PCSS receiver values on defaulted step-down (single & multi-cascade) while keeping authored PCSS active", () => {
    const device = new MockRenderDevice();
    const camera = makeCamera();
    const caster: RenderItem = {
      geometry: Geometry.triangle(),
      modelMatrix: identityMat4(),
      label: "caster"
    } as RenderItem;
    const runtimeState: RuntimeQualityCanvasState = {
      rung: 1,
      postTier: "high",
      renderScale: 1,
      maxPixelRatioCap: Number.POSITIVE_INFINITY,
      defaultContactHardening: false
    };
    bindRuntimeQualityDevice(device, runtimeState);

    const runBridge = (extra: Record<string, unknown>) => {
      device.beginFrame(128, 128);
      const map = executePrd02BridgedShadowMap({
        device,
        source: {
          shadow: { enabled: true, prd02Shadows: makeShadowConfig(extra) },
          collectedLights: [SUN_LIGHT]
        } as never,
        items: [caster],
        camera,
        flags: GEN_LIGHTING_FLAGS
      });
      device.endFrame();
      return map!;
    };

    try {
      // Stepped-down defaulted contact hardening: pcss stays defined (feature key stable) with radiusPerDepth === 0.
      const steppedSingle = runBridge({ contactHardening: { lightSize: 0.1, defaulted: true } });
      expect(steppedSingle.pcss).toEqual(DISABLED_CONTACT_HARDENING_RECEIVER);
      expect(prd02ShadowDiagnostics(device)?.shadows[0]?.filter).toBe("pcf");

      const shader = {
        reflection: {
          uniforms: new Map([
            "u_shadowMapTexture",
            "u_shadowMapEnabled",
            "u_shadowMapMatrix",
            "u_shadowMapStrength",
            "u_shadowMapBias",
            "u_shadowMapSlopeBias",
            "u_shadowMapTexelSize",
            "u_shadowPcfSampleCount",
            "u_shadowPcfSamples",
            "u_shadowPcss"
          ].map((name) => [name, {}]))
        }
      } as unknown as RenderShaderProgram;
      const uniforms = new Map<string, UniformValue>();
      setRendererQrFlags(GEN_LIGHTING_FLAGS);
      applyForwardShadowMapUniforms(steppedSingle, { label: "floor" } as RenderItem, shader, uniforms);
      expect(uniforms.get("u_shadowPcss")).toEqual([0, 0, 0, 0]);

      // Multi-cascade stepped-down defaulted PCSS: every cascade carries zeroed pcss receiver.
      const steppedMulti = runBridge({ fit: undefined, cascades: 2, contactHardening: { lightSize: 0.1, defaulted: true } });
      expect(steppedMulti.pcss).toEqual(DISABLED_CONTACT_HARDENING_RECEIVER);
      expect(steppedMulti.cascades).toHaveLength(2);
      for (const cascade of steppedMulti.cascades!) {
        expect(cascade.shadowMap.pcss).toEqual(DISABLED_CONTACT_HARDENING_RECEIVER);
      }

      // Authored contact hardening (defaulted !== true) is never stepped down.
      const authored = runBridge({ contactHardening: { lightSize: 0.1 } });
      expect(authored.pcss?.radiusPerDepth).toBeGreaterThan(0);
      expect(prd02ShadowDiagnostics(device)?.shadows[0]?.filter).toBe("pcss");

      // Scene without contact hardening keeps pcss undefined.
      const plain = runBridge({});
      expect(plain.pcss).toBeUndefined();
    } finally {
      caster.geometry.dispose();
      device.dispose();
    }
  });
});

describe("governor rung 2/3: stale-resolution post scratch targets are evicted immediately", () => {
  it("PostResources.evictStaleIdleTargets disposes stale 1.0x scratch targets on 0.85x renderScale step-down", () => {
    const device = new MockRenderDevice();
    const pool = prd11RenderTargetPoolFor(device);
    const resources = new PostResources(device, TIER_FLAGS);
    try {
      const full1x = resources.acquireLease({ width: 1280, height: 720, format: "rgba16f", samples: 1, depth: false });
      const half1x = resources.acquireLease({ width: 640, height: 360, format: "rgba8", samples: 1, depth: false });
      full1x.release();
      half1x.release();

      // An active lease at the new 0.85x size must not be disturbed.
      const active085x = resources.acquireLease({ width: 1088, height: 612, format: "rgba16f", samples: 1, depth: false });
      resources.evictStaleIdleTargets([
        { width: 1088, height: 612 },
        { width: 544, height: 306 }
      ]);

      expect(full1x.target.disposed).toBe(true);
      expect(half1x.target.disposed).toBe(true);
      expect(active085x.target.disposed).toBe(false);
      expect(pool.poolStats().idle).toBe(0);

      const half085x = resources.acquireLease({ width: 544, height: 306, format: "rgba8", samples: 1, depth: false });
      expect(pool.poolStats().inUse).toBe(2);
      expect(pool.poolStats().idle).toBe(0);
      half085x.release();
      active085x.release();
    } finally {
      resources.dispose();
      pool.dispose();
      device.dispose();
    }
  });

  it("PostResources.trim ages out unused idle targets while keeping actively reused targets pooled", () => {
    const device = new MockRenderDevice();
    const pool = prd11RenderTargetPoolFor(device);
    const resources = new PostResources(device, TIER_FLAGS);
    try {
      const activeKey = { width: 320, height: 180, format: "rgba16f", samples: 1, depth: false } as const;
      const idleKey = { width: 160, height: 90, format: "rgba8", samples: 1, depth: false } as const;
      const kept = resources.acquireLease(activeKey);
      const unused = resources.acquireLease(idleKey);
      kept.release();
      unused.release();

      for (let frame = 0; frame < 5; frame += 1) {
        const reused = resources.acquireLease(activeKey);
        expect(reused.target).toBe(kept.target);
        reused.release();
        resources.trim(3);
      }

      expect(resources.allocationCount).toBe(2);
      expect(kept.target.disposed).toBe(false);
      expect(unused.target.disposed).toBe(true);
    } finally {
      resources.dispose();
      pool.dispose();
      device.dispose();
    }
  });

  async function webgpuPostFixture(qrFlags: QrFlags = createTrustedQrFlags({
    A3D_QR_CORE: true,
    A3D_QR_CORE_GENERATOR: true,
    A3D_QR_CORE_OUTPUT: false
  })) {
    let liveNativeTextures = 0;
    let shaderModules = 0;
    let pipelines = 0;
    const texture = (descriptor: { readonly label?: string; readonly format?: string }) => {
      let destroyed = false;
      liveNativeTextures += 1;
      const resource = {
        label: descriptor.label,
        format: descriptor.format,
        createView(viewDescriptor?: object) { return { resource, viewDescriptor }; },
        destroy() {
          if (!destroyed) {
            destroyed = true;
            liveNativeTextures -= 1;
          }
        }
      };
      return resource;
    };
    const native = {
      features: new Set<string>(),
      limits: {
        maxColorAttachments: 4,
        maxColorAttachmentBytesPerSample: 32,
        maxTextureDimension2D: 2048,
        maxBufferSize: 8_000_000,
        maxVertexBuffers: 8
      },
      queue: {
        writeBuffer() {},
        writeTexture() {},
        submit() {},
        onSubmittedWorkDone: () => Promise.resolve()
      },
      createBuffer: () => ({ destroy() {} }),
      createTexture: texture,
      createShaderModule: (descriptor: object) => {
        shaderModules += 1;
        return descriptor;
      },
      createRenderPipeline: (descriptor: WebGPURenderPipelineDescriptorLike) => {
        pipelines += 1;
        return {
          descriptor,
          getBindGroupLayout: (index: number) => ({ index })
        };
      },
      createBindGroupLayout: (descriptor: object) => ({ descriptor }),
      createPipelineLayout: (descriptor: object) => ({ descriptor }),
      createBindGroup: (descriptor: object) => ({ descriptor }),
      createSampler: () => ({}),
      createCommandEncoder() {
        return {
          copyTextureToTexture() {},
          beginRenderPass(_descriptor: WebGPURenderPassDescriptorLike) {
            return {
              setPipeline() {},
              setBindGroup() {},
              setVertexBuffer() {},
              setIndexBuffer() {},
              setViewport() {},
              setScissorRect() {},
              setBlendConstant() {},
              setStencilReference() {},
              draw() {},
              drawIndexed() {},
              end() {}
            };
          },
          finish: () => ({})
        };
      },
      destroy() {}
    } as unknown as WebGPUDeviceLike;
    const gpu = { requestAdapter: async () => ({ requestDevice: async () => native }) } as WebGPULike;
    const context = {
      configure() {},
      getCurrentTexture: () => texture({ label: "canvas", format: "bgra8unorm" })
    };
    const canvas = { width: 64, height: 64, getContext: () => context } as unknown as HTMLCanvasElement;
    const renderer = await Renderer.create({
      backend: "webgpu",
      webgpu: gpu,
      canvas,
      width: 64,
      height: 64,
      qrFlags
    });
    const device = renderer.device as WebGPUDevice;
    const projection = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1.2, -1, 0, 0, -2.2, 0]);
    const aoCamera = { near: 1, far: 100, orthographic: false, projectionMatrix: projection };
    return {
      renderer,
      device,
      aoCamera,
      liveNativeTextures: () => liveNativeTextures,
      shaderModules: () => shaderModules,
      pipelines: () => pipelines,
      close() { renderer.dispose(); }
    };
  }

  it("WebGPUDevice compiles zero new shaderModules or pipelines across rung 0 -> rung 1 -> rung 0 contact-hardening step-down", async () => {
    const f = await webgpuPostFixture(GEN_LIGHTING_FLAGS);
    const geometry = Geometry.litCube();
    const material = new PBRMaterial({ baseColor: [0.7, 0.7, 0.7, 1], roughness: 0.5, metallic: 0.1 });
    const camera = makeCamera();
    const runtimeState: RuntimeQualityCanvasState = {
      rung: 0,
      postTier: "high",
      renderScale: 1,
      maxPixelRatioCap: Number.POSITIVE_INFINITY,
      defaultContactHardening: true,
      defaultAmbientOcclusion: true
    };
    bindRuntimeQualityDevice(f.device, runtimeState);
    const source = {
      renderItems: [{ geometry, material, modelMatrix: identityMat4(), castShadow: true, receiveShadow: true, label: "hero" }],
      collectedLights: [SUN_LIGHT],
      cameraPolicy: "require" as const,
      frustumCulling: false,
      shadow: {
        enabled: true,
        prd02Shadows: makeShadowConfig({
          contactHardening: { lightSize: 0.05, defaulted: true }
        })
      }
    };
    try {
      f.renderer.render(source as never, camera);
      const modulesAtRung0 = f.shaderModules();
      const pipelinesAtRung0 = f.pipelines();
      expect(modulesAtRung0).toBeGreaterThan(0);
      expect(pipelinesAtRung0).toBeGreaterThan(0);
      expect(prd02ShadowDiagnostics(f.device)?.shadows[0]?.filter).toBe("pcss");

      runtimeState.rung = 1;
      runtimeState.defaultContactHardening = false;
      f.renderer.render(source as never, camera);
      expect(prd02ShadowDiagnostics(f.device)?.shadows[0]?.filter).toBe("pcf");
      expect(f.shaderModules()).toBe(modulesAtRung0);
      expect(f.pipelines()).toBe(pipelinesAtRung0);

      runtimeState.rung = 0;
      runtimeState.defaultContactHardening = true;
      f.renderer.render(source as never, camera);
      expect(prd02ShadowDiagnostics(f.device)?.shadows[0]?.filter).toBe("pcss");
      expect(f.shaderModules()).toBe(modulesAtRung0);
      expect(f.pipelines()).toBe(pipelinesAtRung0);
    } finally {
      geometry.dispose();
      material.dispose();
      f.close();
    }
  });

  it("WebGPUDevice evicts stale 1.0x post & bloom targets on 0.85x renderScale step-down without target growth", async () => {
    const f = await webgpuPostFixture();
    const full = f.device.createRenderTarget({ width: 64, height: 64, format: "rgba16f", depth: "texture" });
    const scaled = f.device.createRenderTarget({ width: 54, height: 54, format: "rgba16f", depth: "texture" });
    const allocations = vi.spyOn(f.device, "createRenderTarget");
    const postOptions = {
      passes: [
        { name: "bloom" as const, options: { v2: true, quality: "cinematic", threshold: 0.8, intensity: 0.35 } },
        { name: "tone-mapping" as const, options: { operator: "aces" } }
      ],
      nativeAmbientOcclusion: { camera: f.aoCamera, options: { halfRes: true, directions: 2, steps: 4 } }
    };
    try {
      f.device.presentLdrPostprocess(full, postOptions);
      const targetsAt1x = allocations.mock.results.map((r) => r.value as RenderTarget);
      expect(targetsAt1x.length).toBeGreaterThan(0);
      const liveAfter1x = targetsAt1x.filter((t) => !t.disposed).length;

      // Step down to 0.85x renderScale (54x54): every 1.0x pooled post & bloom target must be disposed immediately.
      f.device.presentLdrPostprocess(scaled, postOptions);
      expect(targetsAt1x.every((t) => t.disposed)).toBe(true);

      const allAllocated = allocations.mock.results.map((r) => r.value as RenderTarget);
      const liveAfter085x = allAllocated.filter((t) => !t.disposed).length;
      expect(liveAfter085x).toBeLessThanOrEqual(liveAfter1x);
    } finally {
      full.dispose();
      scaled.dispose();
      f.close();
    }
  });

  it("WebGPUDevice evicts stale AO stage targets and unused bloom mips immediately on post-tier step-down at fixed root size", async () => {
    const f = await webgpuPostFixture();
    const source = f.device.createRenderTarget({ width: 64, height: 64, format: "rgba16f", depth: "texture" });
    const allocations = vi.spyOn(f.device, "createRenderTarget");
    try {
      // Rung 0/1 (ultra): full-res AO (halfRes: false) + cinematic bloom (5 mips).
      f.device.presentLdrPostprocess(source, {
        passes: [
          { name: "bloom", options: { v2: true, quality: "cinematic", threshold: 0.8, intensity: 0.35 } },
          { name: "tone-mapping", options: { operator: "aces" } }
        ],
        nativeAmbientOcclusion: { camera: f.aoCamera, options: { halfRes: false, directions: 4, steps: 6 } }
      });
      const initialTargets = allocations.mock.results.map((r) => r.value as RenderTarget);
      const fullResAo = initialTargets.filter(
        (t) => (t.label === "a3d-webgpu-ao-raw" || t.label === "a3d-webgpu-ao-denoise") && t.width === 64 && t.height === 64
      );
      const highBloomMips = initialTargets.filter(
        (t) => t.label?.includes("bloom-v2-mip3") || t.label?.includes("bloom-v2-mip4")
      );
      expect(fullResAo).toHaveLength(2);
      expect(highBloomMips.length).toBeGreaterThan(0);

      // Rung 2 (medium) at the SAME 64x64 root size: half-res AO + balanced bloom (3 mips).
      f.device.presentLdrPostprocess(source, {
        passes: [
          { name: "bloom", options: { v2: true, quality: "balanced", threshold: 0.8, intensity: 0.35 } },
          { name: "tone-mapping", options: { operator: "aces" } }
        ],
        nativeAmbientOcclusion: { camera: f.aoCamera, options: { halfRes: true, directions: 2, steps: 4 } }
      });
      expect(fullResAo.every((t) => t.disposed)).toBe(true);
      expect(highBloomMips.every((t) => t.disposed)).toBe(true);

      // Performance bloom drops pyramid mips completely; unused pyramid targets are disposed immediately.
      f.device.presentLdrPostprocess(source, {
        passes: [
          { name: "bloom", options: { v2: true, quality: "performance", threshold: 0.8, intensity: 0.35 } },
          { name: "tone-mapping", options: { operator: "aces" } }
        ]
      });
      const pyramidMips = allocations.mock.results
        .map((r) => r.value as RenderTarget)
        .filter((t) => t.label?.includes("bloom-v2-mip") || t.label === "a3d-webgpu-bloom-v2-sum");
      expect(pyramidMips.length).toBeGreaterThan(0);
      expect(pyramidMips.every((t) => t.disposed)).toBe(true);

      // Turning bloom off completely retires #bloomTargetPool after the 12-frame idle window.
      const perfBloom = allocations.mock.results
        .map((r) => r.value as RenderTarget)
        .filter((t) => t.label?.includes("bloom-v2-") && !t.disposed);
      expect(perfBloom.length).toBeGreaterThan(0);
      for (let frame = 0; frame < 12; frame += 1) {
        f.device.presentLdrPostprocess(source, {
          passes: [{ name: "tone-mapping", options: { operator: "aces" } }]
        });
      }
      expect(perfBloom.every((t) => t.disposed)).toBe(true);
    } finally {
      source.dispose();
      f.close();
    }
  });
});
