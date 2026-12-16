import { describe, expect, it } from "vitest";
import { identityMat4 } from "@aura3d/scene";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { IndexBuffer } from "../../../packages/rendering/src/IndexBuffer";
import { VertexBuffer } from "../../../packages/rendering/src/VertexBuffer";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { createLeanCoreShaderLibrary } from "../../../packages/rendering/src/ShaderLibraryCore";
import { StaticInstanceBatchCache } from "../../../packages/rendering/src/renderer/StaticInstanceBatch";
import { Prd02ShadowSystem } from "../../../packages/rendering/src/shadows/ShadowSystem";
import { prd02DepthWgsl } from "../../../packages/rendering/src/shadows/Prd02DepthShaderLibrary";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import { VertexFormat } from "../../../packages/rendering/src/VertexFormat";
import type { RenderItem } from "../../../packages/rendering/src/contracts/renderItem";
import type { QrFlags } from "../../../packages/rendering/src/contracts/core";
import type { AuraQualityTierSettings } from "../../../packages/rendering/src/contracts/quality";

interface CapturedPipeline {
  readonly label?: string;
  readonly vertexBuffers: readonly ({
    readonly arrayStride: number;
    readonly stepMode?: string;
    readonly attributes: readonly { readonly shaderLocation: number; readonly offset: number; readonly format: string }[];
  } | null)[];
  readonly vertexCode: string;
}

async function createWebGPUShadowFixture() {
  const shaderSources = new Map<object, string>();
  const pipelines: CapturedPipeline[] = [];
  const draws: Array<{ readonly count: number; readonly instanceCount: number; readonly indexed: boolean }> = [];

  const native = {
    queue: {
      submit() {},
      onSubmittedWorkDone: async () => {},
      writeTexture() {},
      writeBuffer() {}
    },
    createBuffer: ({ label, size }: { readonly label?: string; readonly size: number }) => ({ label, size, destroy() {} }),
    createTexture: () => ({ createView: () => ({}), destroy() {} }),
    createShaderModule: ({ code }: { readonly code: string }) => {
      const mod = { code };
      shaderSources.set(mod, code);
      return mod;
    },
    createSampler: () => ({}),
    createBindGroupLayout: (descriptor: unknown) => ({ descriptor }),
    createPipelineLayout: (descriptor: unknown) => ({ descriptor }),
    createRenderPipeline: (descriptor: {
      readonly label?: string;
      readonly vertex: {
        readonly module: object;
        readonly buffers?: readonly ({
          readonly arrayStride: number;
          readonly stepMode?: string;
          readonly attributes: readonly { readonly shaderLocation: number; readonly offset: number; readonly format: string }[];
        } | null)[];
      };
    }) => {
      pipelines.push({
        label: descriptor.label,
        vertexBuffers: descriptor.vertex.buffers ?? [],
        vertexCode: shaderSources.get(descriptor.vertex.module) ?? ""
      });
      return { getBindGroupLayout: (index: number) => ({ index }) };
    },
    createBindGroup: (descriptor: unknown) => ({ descriptor }),
    createCommandEncoder: () => ({
      beginRenderPass: () => ({
        setPipeline() {},
        setBindGroup() {},
        setVertexBuffer() {},
        setIndexBuffer() {},
        setViewport() {},
        setScissorRect() {},
        draw(vertexCount: number, instanceCount = 1) {
          draws.push({ count: vertexCount, instanceCount, indexed: false });
        },
        drawIndexed(indexCount: number, instanceCount = 1) {
          draws.push({ count: indexCount, instanceCount, indexed: true });
        },
        end() {}
      }),
      finish: () => ({})
    }),
    destroy() {}
  };

  const device = await WebGPUDevice.create({
    adapter: { requestDevice: async () => native as unknown as WebGPUDeviceLike },
    nativeDrawBatching: false
  });
  return { device, pipelines, draws };
}

function makeInstanceTransforms(count: number): Float32Array {
  const out = new Float32Array(count * 16);
  for (let i = 0; i < count; i += 1) {
    out.set(identityMat4(), i * 16);
    out[i * 16 + 12] = (i % 40) - 20;
    out[i * 16 + 13] = 0.5;
    out[i * 16 + 14] = Math.floor(i / 40) - 20;
  }
  return out;
}

const FLAGS_ON: QrFlags = { values: { A3D_QR_LIGHTING: true }, on: (name) => name === "A3D_QR_LIGHTING" };
const TIER = { id: "high" } as unknown as AuraQualityTierSettings;
const SUN = {
  kind: "directional" as const,
  color: [1, 1, 1] as const,
  intensity: 3,
  position: [3, 10, 2] as const,
  direction: [-0.3, -1, -0.2] as const,
  range: 0,
  spotAngle: 0,
  penumbra: 0,
  castsShadow: true,
  layerMask: 0xffffffff,
  source: { id: "sun", name: "sun" }
};
const CAMERA = {
  viewProjectionMatrix: Float32Array.from(identityMat4()),
  viewMatrix: Float32Array.from(identityMat4()),
  position: [0, 8, 25] as const,
  near: 0.1,
  far: 200
};

describe("WebGPU dense instanced shadow depth single-draw batching", () => {
  it("batches dense fixed-box directional shadow casters into 1 WebGPU draw per caster with matching WGSL locations", async () => {
    const f = await createWebGPUShadowFixture();
    const shaderLibrary = createLeanCoreShaderLibrary();
    const shadow = new Prd02ShadowSystem(f.device, {
      enabled: true,
      mapSize: 512,
      cascades: 1,
      maxDistance: 80,
      splitLambda: 0.6,
      filter: "pcf",
      strength: 1,
      bias: 0,
      normalBias: 1.5,
      fit: { center: [0, 0, 0], halfExtents: [45, 45], depth: 140 }
    }, shaderLibrary);
    const cube = Geometry.litCube(1);
    const mat = new PBRMaterial({ name: "forest-trunk" });
    const caster: RenderItem = {
      geometry: cube,
      material: mat,
      modelMatrix: Float32Array.from(identityMat4()),
      instanceTransforms: makeInstanceTransforms(2000),
      label: "forest-trunks",
      castShadow: true,
      receiveShadow: true
    };

    try {
      f.device.beginFrame(512, 512);
      shadow.update({
        casters: [caster],
        camera: CAMERA as never,
        sun: SUN as never,
        localLights: [],
        flags: FLAGS_ON,
        tier: TIER
      });
      f.device.endFrame();

      // 1 single draw call with instanceCount = 2000 (instead of ceil(2000 / 64) = 32 uniform batches).
      expect(f.draws).toHaveLength(1);
      expect(f.draws[0]!.instanceCount).toBe(2000);

      // Verify WGSL declares @location(8..11) instance0..3 and pipeline binds matching instance vertex buffer layout.
      expect(f.pipelines).toHaveLength(1);
      const pipe = f.pipelines[0]!;
      expect(pipe.vertexCode).toContain("@location(8) instance0: vec4<f32>");
      expect(pipe.vertexCode).toContain("@location(9) instance1: vec4<f32>");
      expect(pipe.vertexCode).toContain("@location(10) instance2: vec4<f32>");
      expect(pipe.vertexCode).toContain("@location(11) instance3: vec4<f32>");
      expect(pipe.vertexCode).toContain("if (aura.u_instanceAttributeMode > 0.5)");

      const instanceStream = pipe.vertexBuffers.find((layout) => layout?.stepMode === "instance");
      expect(instanceStream).toEqual({
        arrayStride: 64,
        stepMode: "instance",
        attributes: [
          { shaderLocation: 8, offset: 0, format: "float32x4" },
          { shaderLocation: 9, offset: 16, format: "float32x4" },
          { shaderLocation: 10, offset: 32, format: "float32x4" },
          { shaderLocation: 11, offset: 48, format: "float32x4" }
        ]
      });
    } finally {
      shadow.dispose();
      cube.dispose();
      mat.dispose();
      f.device.dispose();
    }
  });

  it("batches StaticInstanceBatch casters into 1 WebGPU shadow draw even without fixed directional box", async () => {
    const f = await createWebGPUShadowFixture();
    const shaderLibrary = createLeanCoreShaderLibrary();
    const shadow = new Prd02ShadowSystem(f.device, {
      enabled: true,
      mapSize: 512,
      cascades: 1,
      maxDistance: 80,
      splitLambda: 0.6,
      filter: "pcf",
      strength: 1,
      bias: 0,
      normalBias: 1.5
    }, shaderLibrary);
    const cache = new StaticInstanceBatchCache();
    const transforms = Array.from({ length: 2000 }, (_, i) => ({
      position: [(i % 40) - 20, 0.5, Math.floor(i / 40) - 20] as const,
      rotation: [0, 0, 0] as const,
      scale: 1
    }));
    const batch = cache.getOrCreate({ id: "forest-canopies" }, {
      batchId: "forest-canopies",
      sourceRevision: 1,
      transforms
    });
    const cube = Geometry.litCube(1);
    const mat = new PBRMaterial({ name: "forest-canopy" });
    const caster: RenderItem = {
      geometry: cube,
      material: mat,
      modelMatrix: Float32Array.from(identityMat4()),
      instanceTransforms: batch.matrices,
      label: "forest-canopies",
      castShadow: true,
      receiveShadow: true
    };

    try {
      f.device.beginFrame(512, 512);
      shadow.update({
        casters: [caster],
        camera: CAMERA as never,
        sun: SUN as never,
        localLights: [],
        flags: FLAGS_ON,
        tier: TIER
      });
      f.device.endFrame();

      expect(f.draws).toHaveLength(1);
      expect(f.draws[0]!.instanceCount).toBe(2000);
      expect(batch.uploadCount).toBe(1);
      const instanceStream = f.pipelines[0]!.vertexBuffers.find((layout) => layout?.stepMode === "instance");
      expect(instanceStream?.attributes.map((a) => a.shaderLocation)).toEqual([8, 9, 10, 11]);
    } finally {
      batch.dispose();
      shadow.dispose();
      cube.dispose();
      mat.dispose();
      f.device.dispose();
    }
  });

  it("falls back safely to uniform batches when geometry occupies shader locations 8..11", async () => {
    const f = await createWebGPUShadowFixture();
    const shaderLibrary = createLeanCoreShaderLibrary();
    const shadow = new Prd02ShadowSystem(f.device, {
      enabled: true,
      mapSize: 512,
      cascades: 1,
      maxDistance: 80,
      splitLambda: 0.6,
      filter: "pcf",
      strength: 1,
      bias: 0,
      normalBias: 1.5,
      fit: { center: [0, 0, 0], halfExtents: [45, 45], depth: 140 }
    }, shaderLibrary);
    const customFormat = new VertexFormat([
      { semantic: "position", shaderName: "a_position", shaderLocation: 0, components: 3, type: "float32", offset: 0, bufferSlot: 0 },
      { semantic: "custom:extra", shaderName: "a_extra", shaderLocation: 8, components: 4, type: "float32", offset: 12, bufferSlot: 0 }
    ], 28);
    const vb = new VertexBuffer(customFormat, 3);
    const geo = new Geometry(
      vb,
      new IndexBuffer([0, 1, 2], 3),
      "triangles",
      { min: [-1, -1, -1], max: [1, 1, 1] }
    );
    const mat = new PBRMaterial({ name: "custom-loc8" });
    const caster: RenderItem = {
      geometry: geo,
      material: mat,
      modelMatrix: Float32Array.from(identityMat4()),
      instanceTransforms: makeInstanceTransforms(1024),
      label: "custom-loc8-caster",
      castShadow: true,
      receiveShadow: true
    };

    try {
      f.device.beginFrame(512, 512);
      shadow.update({
        casters: [caster],
        camera: CAMERA as never,
        sun: SUN as never,
        localLights: [],
        flags: FLAGS_ON,
        tier: TIER
      });
      f.device.endFrame();

      // Safely falls back to uniform batches (1024 / 64 = 16 draws) instead of throwing DEPTH_VERTEX_FORMAT_INVALID.
      expect(f.draws).toHaveLength(16);
      expect(f.pipelines[0]!.vertexBuffers.some((layout) => layout?.stepMode === "instance")).toBe(false);
    } finally {
      shadow.dispose();
      geo.dispose();
      mat.dispose();
      f.device.dispose();
    }
  });

  it("generates valid WGSL with u_instanceAttributeMode and locations 8..11 for prd02.depthInstanceAttr", () => {
    const wgsl = prd02DepthWgsl({
      skinning: 0,
      skinningTexture: false,
      morphTargets: false,
      instanced: true,
      batched: true,
      alphaTest: false,
      alphaHash: false,
      doubleSided: false,
      features: { "prd02.depthInstancing": 1, "prd02.depthInstanceAttr": 1 }
    });
    expect(wgsl.portableBindings.some((b) => b.name === "u_instanceAttributeMode")).toBe(true);
    expect(wgsl.webgpu.vertex).toContain("@location(8) instance0: vec4<f32>");
    expect(wgsl.webgpu.vertex).toContain("@location(9) instance1: vec4<f32>");
    expect(wgsl.webgpu.vertex).toContain("@location(10) instance2: vec4<f32>");
    expect(wgsl.webgpu.vertex).toContain("@location(11) instance3: vec4<f32>");
    expect(wgsl.webgpu.vertex).toContain("mat4x4<f32>(instance0, instance1, instance2, instance3)");
  });
});
