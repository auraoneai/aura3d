/**
 * `effects.gpuParticles` depth collision on a frame without `aura.scene.depth.copy` (an explicit render target with no
 * depth attachment): the `prd07.particles.compute` pass draws a depth-only prepass of the frame's opaque items into an
 * internal single-sample depth texture before the step, and the WebGPU compute / WebGL2 transform-feedback step binds
 * that texture where the scene depth copy would be. Cached across frames, reallocated on resize, released when no
 * depth-colliding batch is alive; never drawn without a depth-colliding batch or when the frame has a depth copy.
 */
import { afterEach, describe, expect, it } from "vitest";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { Material } from "../../../packages/rendering/src/Material";
import { MockRenderDevice, type DrawCommand, type RenderBuffer, type RenderDevice, type RenderTarget } from "../../../packages/rendering/src/RenderDevice";
import { Texture } from "../../../packages/rendering/src/Texture";
import { RenderGraph } from "../../../packages/rendering/src/RenderGraph";
import { BaseRenderPass } from "../../../packages/rendering/src/RenderPass";
import type { FrameContributorContext } from "../../../packages/rendering/src/contracts/frameGraph";
import type { RenderItem } from "../../../packages/rendering/src/ForwardPass";
import { WebGPUResourceInterop } from "../../../packages/rendering/src/webgpu/ResourceInterop";
import { registerWebGL2DeviceHost } from "../../../packages/rendering/src/webgl2/Counters";
import type { WebGL2DeviceHost } from "../../../packages/rendering/src/webgl2/DeviceHost";
import { GpuComputeParticleSystem } from "../../../packages/rendering/src/vfx/GpuComputeParticles";
import { GpuComputeParticleRunner } from "../../../packages/rendering/src/vfx/GpuComputeParticleRunner";
import { particleComputeContributor, particlePassFor } from "../../../packages/rendering/src/vfx/contributors";
import {
  PARTICLE_DEPTH_PREPASS_FAILED_KEY,
  PARTICLE_DEPTH_PREPASS_KEY,
  particleDepthPrepassFor,
  particleDepthPrepassItems
} from "../../../packages/rendering/src/vfx/ParticleDepthPrepass";
import { GPU_PARTICLES_SCENE_COMPUTE_WGSL } from "../../../packages/rendering/src/vfx/GpuComputeParticleScene.wgsl";
import { GPU_PARTICLES_TF_VERTEX_DEPTH_GLSL } from "../../../packages/rendering/src/vfx/GpuParticleTransformFeedback.glsl";

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const cleanups: (() => void)[] = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

/** A MockRenderDevice presented as `kind` (webgpu / webgl2), recording which target each draw went to. */
function wrapMock(kind: "webgpu" | "webgl2", overrides: Record<string, unknown> = {}) {
  const mock = new MockRenderDevice();
  const log: { label: string; target: RenderTarget | null }[] = [];
  const draw = (command: DrawCommand) => { log.push({ label: command.label ?? "", target: mock.getRenderTarget() }); mock.draw(command); };
  const device = new Proxy(mock, {
    get(target, prop) {
      if (prop === "kind") return kind;
      if (prop === "draw" || prop === "drawChecked") return draw;
      if (prop in overrides) return overrides[prop as string];
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    }
  }) as unknown as RenderDevice;
  return { mock, device, log };
}

function fakeWebGpu() {
  const groups: { entries: { binding: number; resource: unknown }[] }[] = [];
  const events: string[] = [];
  const queue = { submit() {}, writeBuffer() {}, onSubmittedWorkDone: async () => {} };
  const nativeBuffer = (size: number, usage: number) => ({ size, usage, destroy() {}, mapAsync: async () => {}, getMappedRange: () => new ArrayBuffer(size), unmap() {} });
  const native = {
    queue,
    createShaderModule: ({ code }: { code: string }) => ({ code }),
    createComputePipeline: (d: { compute: { module: { code: string } } }) => { events.push(`pipeline:${d.compute.module.code === GPU_PARTICLES_SCENE_COMPUTE_WGSL ? "depth" : "ground"}`); return { getBindGroupLayout: () => ({}) }; },
    createBuffer: ({ size, usage }: { size: number; usage: number }) => nativeBuffer(size, usage),
    createBindGroup: (d: { entries: { binding: number; resource: unknown }[] }) => { groups.push(d); return {}; },
    createCommandEncoder: () => ({
      beginComputePass: () => ({ setPipeline() {}, setBindGroup() {}, dispatchWorkgroups: () => { events.push("dispatch"); }, end() {} }),
      copyBufferToBuffer() {}, finish: () => ({})
    })
  };
  const resourceInterop = new WebGPUResourceInterop(queue, 1);
  const natives = new WeakMap<RenderBuffer, ReturnType<typeof nativeBuffer>>();
  const wrapped = wrapMock("webgpu", {
    nativeGpuDevice: native,
    generation: 1,
    resourceInterop,
    getNativeStorageBuffer(buffer: RenderBuffer) {
      let handle = natives.get(buffer);
      if (!handle) {
        handle = nativeBuffer(buffer.byteLength, 0x20 | 0x80 | 0x04 | 0x08);
        resourceInterop.register(handle, () => undefined);
        natives.set(buffer, handle);
      }
      return handle;
    },
    getNativeTexture(texture: Texture) {
      const t = { createView: () => ({ texture }), destroy() {} };
      resourceInterop.register(t, () => undefined);
      return t;
    }
  });
  const draw = wrapped.log;
  // Interleave the compute events with the prepass draws.
  const originalPush = draw.push.bind(draw);
  draw.push = (...entries) => { for (const e of entries) events.push(`draw:${e.label}`); return originalPush(...entries); };
  return { ...wrapped, groups, events };
}

function opaqueItem(label: string): RenderItem {
  return { label, geometry: Geometry.triangle(), material: new Material({ shaderKey: "unlit", name: label }), modelMatrix: IDENTITY } as unknown as RenderItem;
}

function ctxFor(device: RenderDevice, frameIndex: number, items: readonly RenderItem[], options: { width?: number; height?: number; blackboard?: Map<string, unknown> } = {}): FrameContributorContext {
  const view = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -5, 1]);
  return {
    device, width: options.width ?? 64, height: options.height ?? 32, frameIndex, timeSeconds: frameIndex / 60,
    source: { vfx: { feed() {} } }, items, tier: {},
    camera: { viewMatrix: view, projectionMatrix: IDENTITY, viewProjectionMatrix: view, previousViewProjectionMatrix: null, near: 0.1, far: 100, projection: "perspective", position: [0, 0, 5] },
    flags: { values: {}, on: (name: string) => name === "A3D_QR_CORE" || name === "A3D_QR_VFX" },
    sceneDepth: { texture: null, available: false, linearize: { near: 0.1, far: 100, orthographic: false } },
    blackboard: options.blackboard ?? new Map<string, unknown>()
  } as unknown as FrameContributorContext;
}

const messages: string[] = [];
function addColliding(device: RenderDevice, key: string, count = 64) {
  const notes: string[] = [];
  const runner = new GpuComputeParticleRunner(new GpuComputeParticleSystem({ preset: "sparks", count, depthCollision: true }), { onNote: (c, m) => { notes.push(c); messages.push(m); } });
  const pass = particlePassFor(device);
  const handle = pass.upsertBatch({
    key, capacity: count, source: "compute", compute: runner,
    atlas: new Texture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) }),
    blend: "additive", shading: "unlit", softDepth: false, stretch: false, frameBlend: false
  });
  cleanups.push(() => { pass.removeBatch(handle); runner.dispose(); });
  return { runner, pass, notes };
}

class StubPass extends BaseRenderPass {
  constructor(name: string, reads: string[], writes: string[], private readonly run: () => void) { super(name, reads, writes); }
  execute(): void { this.run(); }
}

/** Plan + execute one frame's after-opaque particle compute in graph order behind a stub opaque pass. */
function runFrame(ctx: FrameContributorContext, device: RenderDevice) {
  const passes = particleComputeContributor.passes!("after-opaque", ctx);
  const graph = new RenderGraph();
  graph.addPass(new StubPass("prd01.opaque", [], ["aura.scene.color.opaque"], () => undefined));
  if (ctx.blackboard.has("aura.scene.depth.copy")) graph.addPass(new StubPass("prd01.scene-depth-copy", ["aura.scene.color.opaque"], ["aura.scene.depth.copy"], () => undefined));
  for (const p of passes) graph.addPass(p);
  for (const p of graph.compile()) p.execute({ device, width: ctx.width, height: ctx.height });
  return passes;
}

describe("gpuParticles depth prepass on a target without sampleable depth (WebGPU)", () => {
  it("draws the opaque items into the internal depth texture before the dispatch and binds it", () => {
    const fake = fakeWebGpu();
    fake.mock.beginFrame(64, 32);
    const { notes } = addColliding(fake.device, "sparks");
    const items = [opaqueItem("shelf"), opaqueItem("floor")];
    const ctx = ctxFor(fake.device, 1, items);
    const passes = runFrame(ctx, fake.device);
    expect(passes.map((p) => p.name)).toEqual(["prd07.particles.compute"]);
    expect(passes[0]!.reads).not.toContain("aura.scene.depth.copy");

    const prepass = particleDepthPrepassFor(fake.device);
    const target = prepass.current!;
    expect(target.label).toBe("aura.scene.depth.copy");
    expect(target.sampleCount ?? 1).toBe(1);
    expect([target.width, target.height]).toEqual([64, 32]);
    expect(ctx.blackboard.get(PARTICLE_DEPTH_PREPASS_KEY)).toBe(target);
    // Both opaque items drew into the prepass target, then the depth kernel dispatched.
    const prepassDraws = fake.log.filter((d) => d.target === target);
    expect(prepassDraws).toHaveLength(2);
    const firstDispatch = fake.events.indexOf("dispatch");
    const lastDraw = fake.events.map((e, i) => (e.startsWith("draw:") ? i : -1)).filter((i) => i >= 0).at(-1)!;
    expect(lastDraw).toBeLessThan(firstDispatch);
    expect(fake.events).toContain("pipeline:depth");
    expect(fake.events).not.toContain("pipeline:ground");
    const entries = fake.groups.at(-1)!.entries;
    expect(entries.map((e) => e.binding)).toEqual([0, 1, 2, 3]);
    expect((entries[3]!.resource as { texture: Texture }).texture).toBe(target.depthTexture);
    // The caller's render target binding is restored.
    expect(fake.mock.getRenderTarget()).toBeNull();
    expect(notes).toEqual([]);
  });

  it("reuses the cached texture across frames, reallocates it on resize, and releases it when no batch collides", () => {
    const fake = fakeWebGpu();
    fake.mock.beginFrame(64, 32);
    const { pass } = addColliding(fake.device, "sparks");
    const items = [opaqueItem("shelf")];
    runFrame(ctxFor(fake.device, 1, items), fake.device);
    const prepass = particleDepthPrepassFor(fake.device);
    const first = prepass.current!;
    runFrame(ctxFor(fake.device, 2, items), fake.device);
    expect(prepass.current).toBe(first);
    expect(prepass.buildCount).toBe(2);
    runFrame(ctxFor(fake.device, 3, items, { width: 128, height: 72 }), fake.device);
    const resized = prepass.current!;
    expect(resized).not.toBe(first);
    expect(first.disposed).toBe(true);
    expect([resized.width, resized.height]).toEqual([128, 72]);
    expect((fake.groups.at(-1)!.entries[3]!.resource as { texture: Texture }).texture).toBe(resized.depthTexture);
    // Same frame index twice: the prepass is drawn once per frame.
    const ctx = ctxFor(fake.device, 4, items, { width: 128, height: 72 });
    pass.collectCompute(ctx, "depth");
    pass.collectCompute(ctx, "depth");
    expect(prepass.buildCount).toBe(4);
    // No depth-colliding batch left: nothing is emitted and the texture is freed.
    while (cleanups.length) cleanups.pop()!();
    expect(particleComputeContributor.passes!("after-opaque", ctxFor(fake.device, 5, items))).toEqual([]);
    expect(prepass.current).toBeNull();
    expect(resized.disposed).toBe(true);
  });

  it("regression: no prepass when the frame has a scene depth copy, or without a depth-colliding batch", () => {
    const fake = fakeWebGpu();
    fake.mock.beginFrame(64, 32);
    const items = [opaqueItem("shelf")];
    // No batch at all.
    expect(particleComputeContributor.passes!("after-opaque", ctxFor(fake.device, 1, items))).toEqual([]);
    // A non-colliding compute batch: still nothing in after-opaque and no prepass.
    const runner = new GpuComputeParticleRunner(new GpuComputeParticleSystem({ count: 16 }));
    const pass = particlePassFor(fake.device);
    const plain = pass.upsertBatch({ key: "plain", capacity: 16, source: "compute", compute: runner, atlas: new Texture({ width: 1, height: 1, data: new Uint8Array(4) }), blend: "additive", shading: "unlit", softDepth: false, stretch: false, frameBlend: false });
    cleanups.push(() => { pass.removeBatch(plain); runner.dispose(); });
    pass.collectCompute(ctxFor(fake.device, 1, items), "no-depth");
    expect(particleComputeContributor.passes!("after-opaque", ctxFor(fake.device, 1, items))).toEqual([]);
    expect(fake.log).toHaveLength(0);
    // A colliding batch on a frame with a depth copy reads the copy; no prepass draw.
    addColliding(fake.device, "sparks");
    const copy = new Texture({ width: 64, height: 32, format: "depth24", renderAttachment: true });
    const ctx = ctxFor(fake.device, 2, items, { blackboard: new Map<string, unknown>([["aura.scene.depth.copy", copy]]) });
    const passes = runFrame(ctx, fake.device);
    expect(passes[0]!.reads).toContain("aura.scene.depth.copy");
    expect(fake.log).toHaveLength(0);
    expect(ctx.blackboard.has(PARTICLE_DEPTH_PREPASS_KEY)).toBe(false);
    expect((fake.groups.at(-1)!.entries[3]!.resource as { texture: Texture }).texture).toBe(copy);
  });

  it("a failed prepass is reported once and that frame collides with the ground plane", () => {
    const fake = fakeWebGpu();
    fake.mock.beginFrame(64, 32);
    const { notes } = addColliding(fake.device, "sparks");
    const ctx = ctxFor(fake.device, 1, [opaqueItem("shelf")]);
    const prepass = particleDepthPrepassFor(fake.device);
    const original = prepass.build.bind(prepass);
    prepass.build = () => { throw new Error("device lost"); };
    try { runFrame(ctx, fake.device); } finally { prepass.build = original; }
    expect(ctx.blackboard.get(PARTICLE_DEPTH_PREPASS_FAILED_KEY)).toBe("device lost");
    expect(notes).toEqual(["GPU_PARTICLES_DEPTH_PREPASS_FAILED"]);
    expect(fake.events).toContain("pipeline:ground");
  });
});

describe("gpuParticles depth prepass on a target without sampleable depth (WebGL2 transform feedback)", () => {
  function recordingGl() {
    const calls: { name: string; args: unknown[] }[] = [];
    const enabled = new Set<number>();
    let next = 1;
    const C = {
      VERTEX_SHADER: 0x8b31, FRAGMENT_SHADER: 0x8b30, ARRAY_BUFFER: 0x8892, TRANSFORM_FEEDBACK: 0x8e22, TRANSFORM_FEEDBACK_BUFFER: 0x8c8e,
      RASTERIZER_DISCARD: 0x8c89, POINTS: 0, FLOAT: 0x1406, INTERLEAVED_ATTRIBS: 0x8c8c, CURRENT_PROGRAM: 0x8b8d, VERTEX_ARRAY_BINDING: 0x85b5,
      TRANSFORM_FEEDBACK_BINDING: 0x8e25, ACTIVE_TEXTURE: 0x84e0, ARRAY_BUFFER_BINDING: 0x8894, TEXTURE0: 0x84c0, TEXTURE_2D: 0x0de1,
      TEXTURE_BINDING_2D: 0x8069, SAMPLER_BINDING: 0x8919, TEXTURE_MIN_FILTER: 0x2801, TEXTURE_MAG_FILTER: 0x2800, NEAREST: 0x2600,
      TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803, CLAMP_TO_EDGE: 0x812f, TEXTURE_COMPARE_MODE: 0x884c, NONE: 0,
      MAX_TRANSFORM_FEEDBACK_INTERLEAVED_COMPONENTS: 0x8c8a, MAX_VERTEX_TEXTURE_IMAGE_UNITS: 0x8b4c
    };
    const rec = (name: string) => (...args: unknown[]) => { calls.push({ name, args }); };
    const gl = new Proxy({ ...C } as Record<string, unknown>, {
      get(target, prop: string) {
        if (prop in target) return target[prop];
        if (prop.startsWith("create")) return () => ({ id: next++ });
        if (prop === "getShaderParameter" || prop === "getProgramParameter") return () => true;
        if (prop === "getShaderInfoLog" || prop === "getProgramInfoLog") return () => "";
        if (prop === "getUniformLocation") return (_p: unknown, name: string) => ({ name });
        if (prop === "getParameter") return (p: number) => (p === C.MAX_TRANSFORM_FEEDBACK_INTERLEAVED_COMPONENTS ? 64 : p === C.MAX_VERTEX_TEXTURE_IMAGE_UNITS ? 16 : null);
        if (prop === "enable") return (c: number) => { enabled.add(c); };
        if (prop === "disable") return (c: number) => { enabled.delete(c); };
        if (prop === "isEnabled") return (c: number) => enabled.has(c);
        return rec(prop);
      }
    });
    return { gl: gl as unknown as WebGL2RenderingContext, calls };
  }

  it("draws the prepass before the transform-feedback step and samples it in the TF vertex shader", () => {
    const glRec = recordingGl();
    const wrapped = wrapMock("webgl2");
    const events: string[] = [];
    const handles = new Map<Texture, object>();
    const natives = new WeakMap<RenderBuffer, object>();
    const logPush = wrapped.log.push.bind(wrapped.log);
    wrapped.log.push = (...entries) => { for (const e of entries) events.push(`draw:${e.label}`); return logPush(...entries); };
    const originalDrawArrays = (glRec.gl as unknown as { drawArrays: (...a: unknown[]) => void }).drawArrays;
    registerWebGL2DeviceHost({
      gl: new Proxy(glRec.gl as object, { get(t, p) { if (p === "drawArrays") return (...a: unknown[]) => { events.push("tf-step"); originalDrawArrays(...a); }; return Reflect.get(t, p); } }),
      device: wrapped.device,
      stateCache: { invalidate: () => undefined },
      buffers: { has: () => true },
      drawBinder: { requireBuffer: (b: RenderBuffer) => { let h = natives.get(b); if (!h) natives.set(b, h = { glBuffer: b.id }); return { handle: h }; } },
      textureRegistry: { getTextureHandle: (t: Texture) => { let h = handles.get(t); if (!h) handles.set(t, h = { glTexture: t.label ?? "depth" }); return h; } }
    } as unknown as WebGL2DeviceHost);
    wrapped.mock.beginFrame(64, 32);
    const { runner, notes } = addColliding(wrapped.device, "sparks", 128);
    const ctx = ctxFor(wrapped.device, 1, [opaqueItem("shelf")]);
    runFrame(ctx, wrapped.device);
    expect(runner.backend).toBe("webgl2-transform-feedback");
    const target = particleDepthPrepassFor(wrapped.device).current!;
    expect(target.depthTexture).toBeDefined();
    expect(wrapped.log.filter((d) => d.target === target)).toHaveLength(1);
    expect(events.indexOf("tf-step")).toBeGreaterThan(events.findIndex((e) => e.startsWith("draw:")));
    const sources = glRec.calls.filter((c) => c.name === "shaderSource").map((c) => c.args[1] as string);
    expect(sources).toContain(GPU_PARTICLES_TF_VERTEX_DEPTH_GLSL);
    const bound = glRec.calls.filter((c) => c.name === "bindTexture" && c.args[1] !== null).map((c) => c.args[1]);
    expect(bound).toContain(handles.get(target.depthTexture!));
    const params = glRec.calls.filter((c) => c.name === "uniform4fv").at(-1)!.args[1] as Float32Array;
    expect(params[15]).toBe(1); // collisionCfg.w: depth texture in use
    expect(notes).toEqual([]);
  });
});

describe("particleDepthPrepassItems", () => {
  it("keeps opaque and alpha-masked depth writers and drops blended or depth-write-off items", () => {
    const opaque = opaqueItem("opaque");
    const masked = { ...opaqueItem("masked"), material: new Material({ shaderKey: "unlit", name: "masked", parameters: { u_alphaCutoff: 0.5 } }) } as unknown as RenderItem;
    const blended = { ...opaqueItem("glass"), material: new Material({ shaderKey: "unlit", name: "glass", renderState: { blend: true, depthWrite: false } }) } as unknown as RenderItem;
    const noDepth = { ...opaqueItem("overlay"), material: new Material({ shaderKey: "unlit", name: "overlay", renderState: { depthWrite: false } }) } as unknown as RenderItem;
    const withProxy = { ...opaqueItem("proxy"), shadowGeometry: Geometry.triangle() } as unknown as RenderItem;
    const out = particleDepthPrepassItems([opaque, masked, blended, noDepth, withProxy]);
    expect(out.map((i) => i.label)).toEqual(["opaque", "masked", "proxy"]);
    expect(out[2]!.shadowGeometry).toBeUndefined();
  });
});
