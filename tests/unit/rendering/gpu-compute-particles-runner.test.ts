/**
 * `effects.gpuParticles` rendering side: GpuComputeParticleRunner (WebGPU compute with scene-depth collision, CPU
 * mirror fallback), the particle pass's `source: "compute"` batches, `atlasFilter: "nearest"`, and the scene WGSL
 * kernels (validated with naga when it is installed). No browser: the WebGPU path runs against a recording native
 * device that implements the compute render-owner contract.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MockRenderDevice, type RenderBuffer, type RenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { Texture } from "../../../packages/rendering/src/Texture";
import type { FrameContributorContext } from "../../../packages/rendering/src/contracts/frameGraph";
import type { ParticleBatchDescriptor, ParticleComputeSource } from "../../../packages/rendering/src/contracts/particles";
import { WebGPUResourceInterop } from "../../../packages/rendering/src/webgpu/ResourceInterop";
import { ParticleBatchPass, lastSceneDepthFor } from "../../../packages/rendering/src/vfx/ParticleBatchPass";
import { GpuComputeParticleSystem } from "../../../packages/rendering/src/vfx/GpuComputeParticles";
import { GpuComputeParticleRunner, packParticleInstances } from "../../../packages/rendering/src/vfx/GpuComputeParticleRunner";
import {
  GPU_PARTICLES_SCENE_COMPUTE_GROUND_WGSL,
  GPU_PARTICLES_SCENE_COMPUTE_WGSL
} from "../../../packages/rendering/src/vfx/GpuComputeParticleScene.wgsl";
import * as root from "../../../packages/rendering/src/index";
import { particleSceneDepthDemandCount, particleSceneDepthDemanded } from "../../../packages/rendering/src/vfx/ParticleDepthDemand";

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

function camera() {
  // Camera at z = 5 looking down -Z; view matrix translates by -5 in z.
  const view = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -5, 1]);
  return {
    viewMatrix: view, projectionMatrix: IDENTITY, viewProjectionMatrix: view, previousViewProjectionMatrix: null,
    near: 0.1, far: 100, projection: "perspective" as const, position: [0, 0, 5] as const
  };
}

function ctxFor(device: RenderDevice, frameIndex: number, timeSeconds: number, blackboard = new Map<string, unknown>()): FrameContributorContext {
  return {
    device, width: 64, height: 32, frameIndex, timeSeconds, camera: camera(), source: {}, items: [],
    tier: {}, flags: { values: {}, on: () => false },
    sceneDepth: { texture: null, available: false, linearize: { near: 0.1, far: 100, orthographic: false } },
    blackboard
  } as unknown as FrameContributorContext;
}

function descriptor(extra: Partial<ParticleBatchDescriptor> = {}): ParticleBatchDescriptor {
  return {
    key: "k", capacity: 4, source: "cpu", atlas: new Texture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) }),
    blend: "additive", shading: "unlit", softDepth: false, stretch: false, frameBlend: false, ...extra
  };
}

/** A recording WebGPU render device: native compute device + ComputeRenderOwner surface. */
function fakeWebGpu(options: { readonly failPipeline?: boolean } = {}) {
  const pipelines: { code: string; entryPoint: string }[] = [];
  const groups: { entries: { binding: number; resource: unknown }[] }[] = [];
  const dispatches: number[][] = [];
  const writes: { size: number; offset: number; bytes: number }[] = [];
  let mapAsyncCalls = 0;
  const queue = {
    submit() {}, writeBuffer(buffer: { size: number }, offset: number, data: ArrayBufferView) { writes.push({ size: buffer.size, offset, bytes: data.byteLength }); },
    onSubmittedWorkDone: async () => {}
  };
  const nativeBuffer = (size: number, usage: number) => ({
    size, usage, destroy() {}, mapAsync: async () => { mapAsyncCalls += 1; }, getMappedRange: () => new ArrayBuffer(size), unmap() {}
  });
  const native = {
    queue,
    createShaderModule: ({ code }: { code: string }) => ({ code }),
    createComputePipeline: (d: { compute: { module: { code: string }; entryPoint: string } }) => {
      if (options.failPipeline) throw new Error("pipeline rejected");
      pipelines.push({ code: d.compute.module.code, entryPoint: d.compute.entryPoint });
      return { getBindGroupLayout: () => ({}) };
    },
    createBuffer: ({ size, usage }: { size: number; usage: number }) => nativeBuffer(size, usage),
    createBindGroup: (d: { entries: { binding: number; resource: unknown }[] }) => { groups.push(d); return {}; },
    createCommandEncoder: () => ({
      beginComputePass: () => ({ setPipeline() {}, setBindGroup() {}, dispatchWorkgroups: (...g: number[]) => { dispatches.push(g); }, end() {} }),
      copyBufferToBuffer() {}, finish: () => ({})
    })
  };
  const generation = 1;
  const resourceInterop = new WebGPUResourceInterop(queue, generation);
  const buffers = new Map<RenderBuffer, ReturnType<typeof nativeBuffer>>();
  const textures = new Map<Texture, { createView(d?: object): unknown; destroy(): void }>();
  let id = 1;
  const device = {
    kind: "webgpu", nativeGpuDevice: native, generation, disposed: false, contextLost: false, resourceInterop,
    createBuffer(usage: string, byteLength: number) {
      // Like WebGPUDevice: vertex buffers carry STORAGE | COPY_SRC | COPY_DST too.
      const handle = nativeBuffer(byteLength, 0x20 | 0x80 | 0x04 | 0x08);
      resourceInterop.register(handle, () => handle.destroy());
      const buffer = { id: id++, usage, byteLength, disposed: false, dispose(this: { disposed: boolean }) { this.disposed = true; } } as unknown as RenderBuffer;
      buffers.set(buffer, handle);
      return buffer;
    },
    getNativeStorageBuffer(buffer: RenderBuffer) { return buffers.get(buffer)!; },
    getNativeTexture(texture: Texture) {
      let t = textures.get(texture);
      if (!t) {
        t = { createView: (d?: object) => ({ texture, d }), destroy() {} };
        resourceInterop.register(t, () => undefined);
        textures.set(texture, t);
      }
      return t;
    }
  } as unknown as RenderDevice;
  return { device, pipelines, groups, dispatches, writes, get mapAsyncCalls() { return mapAsyncCalls; } };
}

const nagaAvailable = spawnSync("naga", ["--version"]).status === 0;

describe("effects.gpuParticles scene compute kernels", () => {
  it.each([
    ["depth", GPU_PARTICLES_SCENE_COMPUTE_WGSL],
    ["ground", GPU_PARTICLES_SCENE_COMPUTE_GROUND_WGSL]
  ])("the %s kernel is valid WGSL (naga) and writes the instance layout", (label, wgsl) => {
    expect(wgsl).toMatch(/@compute @workgroup_size\(64\)\s*fn cs_main/);
    expect(wgsl).toContain("instances[idx] = inst;");
    expect(wgsl.includes("texture_depth_2d")).toBe(label === "depth");
    if (!nagaAvailable) return;
    const dir = mkdtempSync(join(tmpdir(), "a3d-gpu-particles-"));
    try {
      const file = join(dir, `${label}.wgsl`);
      writeFileSync(file, wgsl);
      const res = spawnSync("naga", [file], { encoding: "utf8" });
      expect(res.status, `${res.stdout}${res.stderr}`).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("is exported from the rendering package root", () => {
    expect(root.GpuComputeParticleRunner).toBe(GpuComputeParticleRunner);
    expect(root.lastSceneDepthFor).toBe(lastSceneDepthFor);
    expect(root.GPU_PARTICLES_SCENE_COMPUTE_WGSL).toBe(GPU_PARTICLES_SCENE_COMPUTE_WGSL);
  });
});

describe("GpuComputeParticleRunner CPU fallback", () => {
  it("simulates on the CPU, writes 16-float instances with diameter sizes, and notes the fallback once", () => {
    const notes: string[] = [];
    const system = new GpuComputeParticleSystem({ preset: "sparks", count: 64, seed: 7 });
    const runner = new GpuComputeParticleRunner(system, { onNote: (code) => notes.push(code) });
    const device = new MockRenderDevice();
    const frame = runner.prepare(ctxFor(device, 1, 0), device)!;
    expect(runner.backend).toBe("cpu");
    expect(frame.kind).toBe("cpu");
    if (frame.kind !== "cpu") return;
    expect(frame.count).toBe(64);
    const s = system.storageBuffer;
    expect(frame.data[3]).toBeCloseTo(s[12]! * 2, 6);
    expect([frame.data[8], frame.data[9], frame.data[10], frame.data[11]].map((v) => Number(v!.toFixed(5))))
      .toEqual([s[8], s[9], s[10], s[11]].map((v) => Number(v!.toFixed(5))));
    runner.prepare(ctxFor(device, 2, 1 / 60), device);
    expect(notes).toEqual(["GPU_PARTICLES_CPU_FALLBACK"]);
    // Same frame index returns the same frame without stepping again.
    const before = system.getStats().stepCount;
    runner.prepare(ctxFor(device, 2, 1 / 60), device);
    expect(system.getStats().stepCount).toBe(before);
  });

  it("caps simulated and drawn slots at cpuSlotCap and says so", () => {
    const notes: string[] = [];
    const system = new GpuComputeParticleSystem({ preset: "sparks", count: 100 });
    const runner = new GpuComputeParticleRunner(system, { cpuSlotCap: 10, onNote: (code) => notes.push(code) });
    const device = new MockRenderDevice();
    const frame = runner.prepare(ctxFor(device, 1, 0), device)!;
    expect(frame.count).toBeLessThanOrEqual(10);
    expect(runner.capacity).toBe(10);
    expect(notes).toContain("GPU_PARTICLES_CPU_CAPPED");
  });

  it("bounces particles off the ground plane when depth collision is on", () => {
    const system = new GpuComputeParticleSystem({ preset: "sparks", count: 1, looping: false, depthCollision: { groundY: 0, bounce: 0.5, friction: 0 }, curlNoise: 0, drag: 0 });
    system.setParticleState(0, [0, 0.01, 0], [0, -3, 0], 5, 0.1);
    const runner = new GpuComputeParticleRunner(system);
    const device = new MockRenderDevice();
    runner.prepare(ctxFor(device, 1, 0), device);
    const state = system.getParticleState(0);
    expect(state.bounced).toBe(true);
    expect(state.position[1]).toBeGreaterThanOrEqual(0);
    expect(state.velocity[1]).toBeGreaterThan(0);
  });

  it("setOrigin moves CPU respawns and the GPU uniforms; config.origin stays the authored default", () => {
    const system = new GpuComputeParticleSystem({ preset: "sparks", count: 4, origin: [1, 2, 3], lifetimeRange: [0.01, 0.01] });
    const revision = system.revision;
    system.setOrigin([10, 0, -4]);
    expect(system.revision).toBe(revision + 1);
    expect(system.config.origin).toEqual([1, 2, 3]);
    expect(() => system.setOrigin([Number.NaN, 0, 0])).toThrow(RangeError);
    system.step(0.02);
    system.step(0.0);
    expect(system.getParticleState(0).position).toEqual([10, 0, -4]);
    expect(Array.from(system.getUniformData(0.016).subarray(16, 19))).toEqual([10, 0, -4]);
  });

  it("packParticleInstances skips dead slots", () => {
    const storage = new Float32Array(32);
    storage[15] = 1; storage[12] = 0.25; storage[31] = 0;
    const out = new Float32Array(32);
    expect(packParticleInstances(storage, 2, out)).toBe(1);
    expect(out[3]).toBe(0.5);
  });
});

describe("GpuComputeParticleRunner WebGPU compute", () => {
  it("dispatches the ground kernel into a renderer-owned instance buffer when no depth copy exists, with no readback", () => {
    const fake = fakeWebGpu();
    const system = new GpuComputeParticleSystem({ preset: "magic", count: 130 });
    const runner = new GpuComputeParticleRunner(system);
    const frame = runner.prepare(ctxFor(fake.device, 1, 0), fake.device)!;
    expect(runner.backend).toBe("webgpu-compute");
    expect(frame.kind).toBe("gpu");
    if (frame.kind !== "gpu") return;
    expect(frame.count).toBe(130);
    expect(frame.buffer.usage).toBe("vertex");
    expect(frame.buffer.byteLength).toBe(130 * 64);
    expect(fake.pipelines.map((p) => p.code)).toEqual([GPU_PARTICLES_SCENE_COMPUTE_GROUND_WGSL]);
    expect(fake.dispatches).toEqual([[3, 1, 1]]);
    expect(fake.groups.at(-1)!.entries.map((e) => e.binding)).toEqual([0, 1, 2]);
    // The CPU state is uploaded once; the next frame only writes params.
    const stateWrites = fake.writes.filter((w) => w.size === 130 * 64);
    runner.prepare(ctxFor(fake.device, 2, 1 / 60), fake.device);
    expect(fake.writes.filter((w) => w.size === 130 * 64)).toHaveLength(stateWrites.length);
    system.emitBurst(4);
    runner.prepare(ctxFor(fake.device, 3, 2 / 60), fake.device);
    const burst = fake.writes.filter((w) => w.size === 130 * 64).at(-1)!;
    expect(burst.bytes).toBe(4 * 64);
    expect(fake.dispatches).toHaveLength(3);
    expect(fake.mapAsyncCalls).toBe(0);
  });

  it("binds this frame's scene depth copy (not the previous frame's) at dispatch", () => {
    const fake = fakeWebGpu();
    const system = new GpuComputeParticleSystem({ preset: "sparks", count: 64, depthCollision: true });
    const runner = new GpuComputeParticleRunner(system);
    expect(runner.needsSceneDepth).toBe(true);
    const frame1 = new Texture({ width: 64, height: 32, format: "depth24", renderAttachment: true });
    const frame2 = new Texture({ width: 64, height: 32, format: "depth24", renderAttachment: true });
    runner.prepare(ctxFor(fake.device, 1, 0, new Map([["aura.scene.depth.copy", frame1]])), fake.device);
    expect(fake.pipelines.map((p) => p.code)).toEqual([GPU_PARTICLES_SCENE_COMPUTE_WGSL]);
    expect(fake.groups.at(-1)!.entries.map((e) => e.binding)).toEqual([0, 1, 2, 3]);
    expect((fake.groups.at(-1)!.entries[3]!.resource as { texture: Texture }).texture).toBe(frame1);
    runner.prepare(ctxFor(fake.device, 2, 1 / 60, new Map([["aura.scene.depth.copy", frame2]])), fake.device);
    expect((fake.groups.at(-1)!.entries[3]!.resource as { texture: Texture }).texture).toBe(frame2);
    runner.dispose();
  });

  it("a direct step without depth (no prepass ran) binds no depth and reports nothing; a failed prepass is reported", () => {
    const fake = fakeWebGpu();
    const notes: string[] = [];
    const runner = new GpuComputeParticleRunner(new GpuComputeParticleSystem({ preset: "sparks", count: 64, depthCollision: true }), { onNote: (c) => notes.push(c) });
    runner.prepare(ctxFor(fake.device, 1, 0), fake.device);
    expect(fake.pipelines.map((p) => p.code)).toEqual([GPU_PARTICLES_SCENE_COMPUTE_GROUND_WGSL]);
    expect(notes).toEqual([]);
    runner.prepare(ctxFor(fake.device, 2, 1 / 60, new Map([["prd07.particles.depth.failed", "device lost"]])), fake.device);
    expect(notes).toEqual(["GPU_PARTICLES_DEPTH_PREPASS_FAILED"]);
    runner.dispose();
  });

  it("asks the renderer for a sampleable depth texture while a depth-colliding runner lives", () => {
    const fake = fakeWebGpu();
    const before = particleSceneDepthDemandCount();
    const plain = new GpuComputeParticleRunner(new GpuComputeParticleSystem({ count: 8 }));
    plain.prepare(ctxFor(fake.device, 1, 0), fake.device);
    expect(particleSceneDepthDemandCount()).toBe(before);
    const colliding = new GpuComputeParticleRunner(new GpuComputeParticleSystem({ count: 8, depthCollision: true }));
    colliding.prepare(ctxFor(fake.device, 1, 0), fake.device);
    expect(particleSceneDepthDemandCount()).toBe(before + 1);
    expect(particleSceneDepthDemanded()).toBe(true);
    colliding.dispose();
    colliding.dispose();
    plain.dispose();
    expect(particleSceneDepthDemandCount()).toBe(before);
  });

  it("falls back to the CPU simulation permanently when the compute pipeline fails", () => {
    const fake = fakeWebGpu({ failPipeline: true });
    const notes: string[] = [];
    const runner = new GpuComputeParticleRunner(new GpuComputeParticleSystem({ count: 16 }), { onNote: (code) => notes.push(code) });
    const frame = runner.prepare(ctxFor(fake.device, 1, 0), fake.device)!;
    expect(frame.kind).toBe("cpu");
    expect(runner.backend).toBe("cpu");
    expect(notes).toContain("GPU_PARTICLES_COMPUTE_FAILED");
    runner.prepare(ctxFor(fake.device, 2, 0.016), fake.device);
    expect(notes.filter((n) => n === "GPU_PARTICLES_COMPUTE_FAILED")).toHaveLength(1);
  });
});

function framedDevice(): MockRenderDevice {
  const device = new MockRenderDevice();
  device.beginFrame(64, 32);
  return device;
}

describe("ParticleBatchPass compute batches", () => {
  it("draws a gpu compute frame straight from its buffer and counts it", () => {
    const device = framedDevice();
    const pass = new ParticleBatchPass(device);
    const buffer = device.createBuffer("vertex", 8 * 64);
    let prepared = 0;
    const compute: ParticleComputeSource = { capacity: 8, prepare: () => { prepared += 1; return { kind: "gpu", buffer, count: 8 }; } };
    pass.upsertBatch(descriptor({ source: "compute", compute }));
    const ctx = ctxFor(device, 1, 0);
    pass.collectCompute(ctx);
    const items = pass.transparentItems(ctx);
    expect(items).toHaveLength(1);
    items[0]!.draw(ctx);
    expect(prepared).toBe(1);
    const draw = device.drawCommands.at(-1)!;
    expect(draw.instanceCount).toBe(8);
    expect(draw.instanceAttributes![0]!.buffer).toBe(buffer);
    expect(pass.diagnostics.instancesDrawn).toBe(8);
  });

  it("uploads a cpu compute frame through the instance ring when it draws", () => {
    const device = framedDevice();
    const pass = new ParticleBatchPass(device);
    const data = new Float32Array(2 * 16).fill(0.5);
    pass.upsertBatch(descriptor({ source: "compute", compute: { capacity: 2, prepare: () => ({ kind: "cpu", data, count: 2 }) } }));
    const ctx = ctxFor(device, 1, 0);
    const items = pass.transparentItems(ctx);
    items[0]!.draw(ctx);
    expect(device.drawCommands.at(-1)!.instanceCount).toBe(2);
    expect(pass.diagnostics.drawCalls).toBe(1);
  });

  it("samples the atlas with a nearest sampler when atlasFilter is nearest", () => {
    const device = framedDevice();
    const pass = new ParticleBatchPass(device);
    const h = pass.upsertBatch(descriptor({ atlasFilter: "nearest" }));
    pass.writeInstances(h, new Float32Array(16).fill(1), 1);
    const ctx = ctxFor(device, 1, 0);
    pass.transparentItems(ctx)[0]!.draw(ctx);
    const atlas = device.drawCommands.at(-1)!.uniforms!.get("u_atlas") as { sampler: { minFilter: string; magFilter: string } };
    expect(atlas.sampler.minFilter).toBe("nearest");
    expect(atlas.sampler.magFilter).toBe("nearest");
  });

  it("regression: a pass without compute batches draws exactly as before", () => {
    const run = (withCollect: boolean) => {
      const device = framedDevice();
      const pass = new ParticleBatchPass(device);
      const h = pass.upsertBatch(descriptor());
      pass.writeInstances(h, new Float32Array(32).fill(0.25), 2);
      const ctx = ctxFor(device, 1, 0);
      if (withCollect) pass.collectCompute(ctx);
      for (const item of pass.transparentItems(ctx)) item.draw(ctx);
      const draw = device.drawCommands.at(-1)!;
      const atlas = draw.uniforms!.get("u_atlas") as { sampler: { minFilter: string } };
      return { count: device.drawCommands.length, instances: draw.instanceCount, label: draw.label, minFilter: atlas.sampler.minFilter, diag: pass.diagnostics.drawCalls };
    };
    expect(run(true)).toEqual(run(false));
    expect(run(false).minFilter).not.toBe("nearest");
  });
});
