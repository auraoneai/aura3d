/**
 * `effects.gpuParticles` follow-ups:
 * - (b) depth-colliding compute runs after this frame's opaque depth copy: the `prd07.particles.compute` after-opaque
 *   pass reads `aura.scene.depth.copy` (ordered after the depth-copy pass, before the transparent pass), and the WebGPU
 *   dispatch inside it binds that frame's depth texture.
 * - (c) WebGL2 runs the full requested count through transform feedback: TF varyings (INTERLEAVED_ATTRIBS), ping-pong
 *   buffers, RASTERIZER_DISCARD, drawArrays(POINTS, 0, count) with count == requested (65536), and the particle draw
 *   reads the TF output buffer as instance attributes (offset 64, stride 128). GLSL compiles with glslangValidator.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MockRenderDevice, type RenderBuffer, type RenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { Texture } from "../../../packages/rendering/src/Texture";
import { RenderGraph } from "../../../packages/rendering/src/RenderGraph";
import { BaseRenderPass } from "../../../packages/rendering/src/RenderPass";
import type { FrameContributorContext } from "../../../packages/rendering/src/contracts/frameGraph";
import { WebGPUResourceInterop } from "../../../packages/rendering/src/webgpu/ResourceInterop";
import { registerWebGL2DeviceHost } from "../../../packages/rendering/src/webgl2/Counters";
import type { WebGL2DeviceHost } from "../../../packages/rendering/src/webgl2/DeviceHost";
import { ParticleBatchPass } from "../../../packages/rendering/src/vfx/ParticleBatchPass";
import { GpuComputeParticleSystem } from "../../../packages/rendering/src/vfx/GpuComputeParticles";
import { GpuComputeParticleRunner } from "../../../packages/rendering/src/vfx/GpuComputeParticleRunner";
import { particleComputeContributor, particlePassFor } from "../../../packages/rendering/src/vfx/contributors";
import {
  GPU_PARTICLES_TF_FRAGMENT_GLSL,
  GPU_PARTICLES_TF_VARYINGS,
  GPU_PARTICLES_TF_VERTEX_DEPTH_GLSL,
  GPU_PARTICLES_TF_VERTEX_GROUND_GLSL
} from "../../../packages/rendering/src/vfx/GpuParticleTransformFeedback.glsl";
import { particleFragmentSource, particleVertexSource } from "../../../packages/rendering/src/vfx/shaders/particle.glsl";
import { TransformFeedbackParticleSim } from "../../../packages/rendering/src/vfx/GpuParticleTransformFeedback";

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

function ctxFor(device: RenderDevice, frameIndex: number, timeSeconds: number, blackboard = new Map<string, unknown>(), source: unknown = {}): FrameContributorContext {
  const view = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -5, 1]);
  return {
    device, width: 64, height: 32, frameIndex, timeSeconds, source, items: [], tier: {},
    camera: { viewMatrix: view, projectionMatrix: IDENTITY, viewProjectionMatrix: view, previousViewProjectionMatrix: null, near: 0.1, far: 100, projection: "perspective", position: [0, 0, 5] },
    flags: { values: {}, on: (name: string) => name === "A3D_QR_CORE" || name === "A3D_QR_VFX" },
    sceneDepth: { texture: null, available: false, linearize: { near: 0.1, far: 100, orthographic: false } },
    blackboard
  } as unknown as FrameContributorContext;
}

/* --------------------------------- (b) ---------------------------------- */

function fakeWebGpu() {
  const groups: { entries: { binding: number; resource: unknown }[] }[] = [];
  const events: string[] = [];
  const queue = { submit() { events.push("submit"); }, writeBuffer() {}, onSubmittedWorkDone: async () => {} };
  const nativeBuffer = (size: number, usage: number) => ({ size, usage, destroy() {}, mapAsync: async () => {}, getMappedRange: () => new ArrayBuffer(size), unmap() {} });
  const native = {
    queue,
    createShaderModule: ({ code }: { code: string }) => ({ code }),
    createComputePipeline: () => ({ getBindGroupLayout: () => ({}) }),
    createBuffer: ({ size, usage }: { size: number; usage: number }) => nativeBuffer(size, usage),
    createBindGroup: (d: { entries: { binding: number; resource: unknown }[] }) => { groups.push(d); return {}; },
    createCommandEncoder: () => ({
      beginComputePass: () => ({ setPipeline() {}, setBindGroup() {}, dispatchWorkgroups: () => { events.push("dispatch"); }, end() {} }),
      copyBufferToBuffer() {}, finish: () => ({})
    })
  };
  const resourceInterop = new WebGPUResourceInterop(queue, 1);
  const buffers = new Map<RenderBuffer, ReturnType<typeof nativeBuffer>>();
  let id = 1;
  const device = {
    kind: "webgpu", info: { capabilities: [] }, nativeGpuDevice: native, generation: 1, disposed: false, contextLost: false, resourceInterop,
    createBuffer(usage: string, byteLength: number) {
      const handle = nativeBuffer(byteLength, 0x20 | 0x80 | 0x04 | 0x08);
      resourceInterop.register(handle, () => handle.destroy());
      const buffer = { id: id++, usage, byteLength, disposed: false, dispose() {} } as unknown as RenderBuffer;
      buffers.set(buffer, handle);
      return buffer;
    },
    getNativeStorageBuffer(buffer: RenderBuffer) { return buffers.get(buffer)!; },
    getNativeTexture(texture: Texture) {
      const t = { createView: () => ({ texture }), destroy() {} };
      resourceInterop.register(t, () => undefined);
      return t;
    }
  } as unknown as RenderDevice;
  return { device, groups, events };
}

class StubPass extends BaseRenderPass {
  constructor(name: string, reads: string[], writes: string[], private readonly run: () => void) { super(name, reads, writes); }
  execute(): void { this.run(); }
}

describe("effects.gpuParticles depth collision reads this frame's depth (b)", () => {
  it("schedules the compute after the depth copy and before the transparent pass, binding this frame's depth", () => {
    const fake = fakeWebGpu();
    const pass = particlePassFor(fake.device);
    const system = new GpuComputeParticleSystem({ preset: "sparks", count: 128, depthCollision: true });
    const runner = new GpuComputeParticleRunner(system);
    pass.upsertBatch({
      key: "sparks", capacity: 128, source: "compute", compute: runner,
      atlas: new Texture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) }),
      blend: "additive", shading: "unlit", softDepth: false, stretch: false, frameBlend: false
    });
    const depthThisFrame = new Texture({ width: 64, height: 32, format: "depth24", renderAttachment: true });
    const blackboard = new Map<string, unknown>([["aura.scene.depth.copy", depthThisFrame]]);
    const ctx = ctxFor(fake.device, 7, 0.1, blackboard, { vfx: { feed() {} } });

    // collect: the depth-colliding batch is NOT advanced yet.
    pass.collectCompute(ctx, "no-depth");
    expect(fake.events.filter((e) => e === "dispatch")).toHaveLength(0);

    const order: string[] = [];
    const graph = new RenderGraph();
    const contributed = particleComputeContributor.passes!("after-opaque", ctx);
    expect(contributed.map((p) => p.name)).toEqual(["prd07.particles.compute"]);
    expect(contributed[0]!.reads).toContain("aura.scene.depth.copy");
    // Insert in an adversarial order: the graph sorts by resources.
    graph.addPass(new StubPass("prd01.transparent", ["prd07.particles.compute", "aura.scene.color.opaque"], ["aura.scene.color"], () => {
      order.push("transparent");
      // Queue collection (drawing needs a full device); it must not advance the batch a second time.
      pass.transparentItems(ctx);
    }));
    graph.addPass({ ...contributed[0]!, execute: (c) => { order.push("compute"); contributed[0]!.execute(c); } });
    graph.addPass(new StubPass("prd01.scene-depth-copy", ["aura.scene.color.opaque"], ["aura.scene.depth.copy"], () => order.push("depth-copy")));
    graph.addPass(new StubPass("prd01.opaque", [], ["aura.scene.color.opaque"], () => order.push("opaque")));
    expect(graph.compile().map((p) => p.name)).toEqual(["prd01.opaque", "prd01.scene-depth-copy", "prd07.particles.compute", "prd01.transparent"]);
    for (const p of graph.compile()) p.execute({ device: fake.device, width: 64, height: 32 });
    expect(order).toEqual(["opaque", "depth-copy", "compute", "transparent"]);
    // Exactly one dispatch this frame (the transparent collection did not advance it again), bound to this frame's depth.
    expect(fake.events.filter((e) => e === "dispatch")).toHaveLength(1);
    const entries = fake.groups.at(-1)!.entries;
    expect(entries.map((e) => e.binding)).toEqual([0, 1, 2, 3]);
    expect((entries[3]!.resource as { texture: Texture }).texture).toBe(depthThisFrame);
    pass.removeBatch({ key: "sparks", liveCount: 0 });
    runner.dispose();
  });

  it("emits no after-opaque pass without a depth-colliding batch; without a depth copy it emits the prepass-backed compute", () => {
    const device = new MockRenderDevice();
    const pass = particlePassFor(device);
    const ctx = ctxFor(device, 1, 0, new Map(), { vfx: { feed() {} } });
    expect(particleComputeContributor.passes!("after-opaque", ctx)).toEqual([]);
    const runner = new GpuComputeParticleRunner(new GpuComputeParticleSystem({ count: 8, depthCollision: true }));
    const handle = pass.upsertBatch({ key: "d", capacity: 8, source: "compute", compute: runner, atlas: new Texture({ width: 1, height: 1, data: new Uint8Array(4) }), blend: "additive", shading: "unlit", softDepth: false, stretch: false, frameBlend: false });
    const passes = particleComputeContributor.passes!("after-opaque", ctx);
    expect(passes.map((p) => p.name)).toEqual(["prd07.particles.compute"]);
    expect(passes[0]!.reads).not.toContain("aura.scene.depth.copy");
    // Direct transmission takes no after-opaque contributor pass: the batch advances once in the transparent collection.
    const direct = ctxFor(device, 2, 1 / 60, new Map<string, unknown>([["prd01.transmissionCapturePlanned", true]]), { vfx: { feed() {} } });
    expect(particleComputeContributor.passes!("after-opaque", direct)).toEqual([]);
    device.beginFrame(64, 32);
    pass.transparentItems(direct);
    expect(runner.backend).toBe("cpu");
    pass.removeBatch(handle);
    runner.dispose();
  });

  it("regression: a non-colliding compute batch still advances in collect", () => {
    const fake = fakeWebGpu();
    const pass = new ParticleBatchPass(fake.device);
    const runner = new GpuComputeParticleRunner(new GpuComputeParticleSystem({ count: 64 }));
    pass.upsertBatch({ key: "n", capacity: 64, source: "compute", compute: runner, atlas: new Texture({ width: 1, height: 1, data: new Uint8Array(4) }), blend: "additive", shading: "unlit", softDepth: false, stretch: false, frameBlend: false });
    pass.collectCompute(ctxFor(fake.device, 1, 0), "no-depth");
    expect(fake.events.filter((e) => e === "dispatch")).toHaveLength(1);
    expect(pass.hasDepthComputeBatches()).toBe(false);
    runner.dispose();
  });
});

/* --------------------------------- (c) ---------------------------------- */

/** Recording WebGL2 subset used by the transform-feedback simulation. */
function recordingGl() {
  let next = 1;
  const enabled = new Set<number>();
  const calls: { name: string; args: unknown[] }[] = [];
  const state: Record<string, unknown> = { program: null, vao: null, tf: null, unit: 0x84c0, arrayBuffer: null, tfActive: false };
  const C = {
    VERTEX_SHADER: 0x8b31, FRAGMENT_SHADER: 0x8b30, COMPILE_STATUS: 0x8b81, LINK_STATUS: 0x8b82, ARRAY_BUFFER: 0x8892,
    TRANSFORM_FEEDBACK: 0x8e22, TRANSFORM_FEEDBACK_BUFFER: 0x8c8e, RASTERIZER_DISCARD: 0x8c89, POINTS: 0, FLOAT: 0x1406,
    INTERLEAVED_ATTRIBS: 0x8c8c, CURRENT_PROGRAM: 0x8b8d, VERTEX_ARRAY_BINDING: 0x85b5, TRANSFORM_FEEDBACK_BINDING: 0x8e25,
    ACTIVE_TEXTURE: 0x84e0, ARRAY_BUFFER_BINDING: 0x8894, TEXTURE0: 0x84c0, TEXTURE_2D: 0x0de1, TEXTURE_BINDING_2D: 0x8069,
    SAMPLER_BINDING: 0x8919, TEXTURE_MIN_FILTER: 0x2801, TEXTURE_MAG_FILTER: 0x2800, NEAREST: 0x2600, TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803, CLAMP_TO_EDGE: 0x812f, TEXTURE_COMPARE_MODE: 0x884c, NONE: 0,
    MAX_TRANSFORM_FEEDBACK_INTERLEAVED_COMPONENTS: 0x8c8a, MAX_VERTEX_TEXTURE_IMAGE_UNITS: 0x8b4c
  };
  const rec = (name: string) => (...args: unknown[]) => { calls.push({ name, args }); };
  const gl = {
    ...C,
    createTransformFeedback: () => ({ tf: next++ }), deleteTransformFeedback: rec("deleteTransformFeedback"),
    createSampler: () => ({ sampler: next++ }), deleteSampler: rec("deleteSampler"), samplerParameteri: rec("samplerParameteri"),
    createVertexArray: () => ({ vao: next++ }), deleteVertexArray: rec("deleteVertexArray"),
    bindVertexArray: (v: unknown) => { state.vao = v; calls.push({ name: "bindVertexArray", args: [v] }); },
    bindBuffer: (t: number, b: unknown) => { if (t === C.ARRAY_BUFFER) state.arrayBuffer = b; calls.push({ name: "bindBuffer", args: [t, b] }); },
    enableVertexAttribArray: rec("enableVertexAttribArray"), vertexAttribPointer: rec("vertexAttribPointer"),
    createShader: (type: number) => ({ shader: next++, type }), shaderSource: rec("shaderSource"), compileShader: rec("compileShader"),
    getShaderParameter: () => true, getShaderInfoLog: () => "", deleteShader: rec("deleteShader"),
    createProgram: () => ({ program: next++ }), attachShader: rec("attachShader"), bindAttribLocation: rec("bindAttribLocation"),
    transformFeedbackVaryings: rec("transformFeedbackVaryings"), linkProgram: rec("linkProgram"), getProgramParameter: () => true,
    getProgramInfoLog: () => "", deleteProgram: rec("deleteProgram"),
    getUniformLocation: (_p: unknown, name: string) => ({ name }),
    useProgram: (p: unknown) => { state.program = p; calls.push({ name: "useProgram", args: [p] }); },
    uniform4fv: (loc: unknown, v: Float32Array) => calls.push({ name: "uniform4fv", args: [loc, Float32Array.from(v)] }),
    uniform1i: rec("uniform1i"),
    activeTexture: (u: number) => { state.unit = u; calls.push({ name: "activeTexture", args: [u] }); },
    bindTexture: rec("bindTexture"), bindSampler: rec("bindSampler"),
    bindTransformFeedback: (_t: number, f: unknown) => { state.tf = f; calls.push({ name: "bindTransformFeedback", args: [f] }); },
    bindBufferBase: rec("bindBufferBase"),
    enable: (c: number) => { enabled.add(c); calls.push({ name: "enable", args: [c] }); },
    disable: (c: number) => { enabled.delete(c); calls.push({ name: "disable", args: [c] }); },
    isEnabled: (c: number) => enabled.has(c),
    beginTransformFeedback: (mode: number) => { state.tfActive = true; calls.push({ name: "beginTransformFeedback", args: [mode] }); },
    endTransformFeedback: () => { state.tfActive = false; calls.push({ name: "endTransformFeedback", args: [] }); },
    drawArrays: (mode: number, first: number, count: number) => calls.push({ name: "drawArrays", args: [mode, first, count, enabled.has(C.RASTERIZER_DISCARD), state.tfActive, state.arrayBuffer] }),
    getParameter: (p: number) => {
      if (p === C.CURRENT_PROGRAM) return state.program;
      if (p === C.VERTEX_ARRAY_BINDING) return state.vao;
      if (p === C.TRANSFORM_FEEDBACK_BINDING) return state.tf;
      if (p === C.ACTIVE_TEXTURE) return state.unit;
      if (p === C.ARRAY_BUFFER_BINDING) return state.arrayBuffer;
      if (p === C.MAX_TRANSFORM_FEEDBACK_INTERLEAVED_COMPONENTS) return 64;
      if (p === C.MAX_VERTEX_TEXTURE_IMAGE_UNITS) return 16;
      return null;
    }
  };
  return { gl: gl as unknown as WebGL2RenderingContext, calls, enabled, state };
}

/** A fake WebGL2 render device registered with a device host, backed by the recording GL. */
function fakeWebGl2Device() {
  const rec = recordingGl();
  const natives = new Map<RenderBuffer, { handle: object }>();
  const uploads: { buffer: RenderBuffer; offset: number; bytes: number }[] = [];
  let id = 1;
  let invalidations = 0;
  const device = {
    kind: "webgl2",
    createBuffer(usage: string, byteLength: number) {
      const buffer = { id: id++, usage, byteLength, disposed: false, dispose(this: { disposed: boolean }) { this.disposed = true; } } as unknown as RenderBuffer;
      natives.set(buffer, { handle: { glBuffer: buffer.id } });
      return buffer;
    },
    updateBuffer(buffer: RenderBuffer, offset: number, data: ArrayBufferView) { uploads.push({ buffer, offset, bytes: data.byteLength }); }
  } as unknown as RenderDevice;
  const depthHandles = new Map<Texture, object>();
  registerWebGL2DeviceHost({
    gl: rec.gl,
    device,
    stateCache: { invalidate: () => { invalidations += 1; } },
    drawBinder: { requireBuffer: (b: RenderBuffer) => natives.get(b)! },
    textureRegistry: { getTextureHandle: (t: Texture) => { let h = depthHandles.get(t); if (!h) depthHandles.set(t, h = { glTexture: t.label }); return h; } }
  } as unknown as WebGL2DeviceHost);
  return { device, rec, natives, uploads, depthHandles, get invalidations() { return invalidations; } };
}

const glslangAvailable = spawnSync("glslangValidator", ["--version"]).status === 0;

function compileGlsl(label: string, stages: Record<string, string>): void {
  if (!glslangAvailable) return;
  const dir = mkdtempSync(join(tmpdir(), "a3d-tf-particles-"));
  try {
    const files = Object.entries(stages).map(([ext, src]) => { const f = join(dir, `${label}.${ext}`); writeFileSync(f, src); return f; });
    const res = spawnSync("glslangValidator", files, { encoding: "utf8" });
    expect(res.status, `${res.stdout}${res.stderr}`).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("effects.gpuParticles WebGL2 transform feedback (c)", () => {
  it("TF vertex shaders (depth + ground) and the particle draw program compile (glslangValidator)", () => {
    for (const [label, vertex] of [["depth", GPU_PARTICLES_TF_VERTEX_DEPTH_GLSL], ["ground", GPU_PARTICLES_TF_VERTEX_GROUND_GLSL]] as const) {
      expect(vertex.startsWith("#version 300 es")).toBe(true);
      for (const name of GPU_PARTICLES_TF_VARYINGS) expect(vertex).toContain(`out vec4 ${name};`);
      expect(vertex.includes("texelFetch(u_sceneDepth")).toBe(label === "depth");
      compileGlsl(`tf-${label}`, { vert: vertex, frag: GPU_PARTICLES_TF_FRAGMENT_GLSL });
    }
    const defines = { stretch: false, frameBlend: false, softParticles: false, blendAdditive: true, blendAdditiveFallback: false, unpremultiplyOutput: false, proceduralSoftDot: true, fogAnalytic: false };
    compileGlsl("draw", { vert: particleVertexSource(defines as never), frag: particleFragmentSource(defines as never) });
  });

  it("runs every requested slot (65536) on the GPU with interleaved varyings, ping-pong buffers and rasterizer discard", () => {
    const fake = fakeWebGl2Device();
    const notes: string[] = [];
    const count = 65536;
    const system = new GpuComputeParticleSystem({ preset: "sparks", count, seed: 3 });
    const runner = new GpuComputeParticleRunner(system, { onNote: (c) => notes.push(c) });
    const f1 = runner.prepare(ctxFor(fake.device, 1, 0), fake.device)!;
    expect(runner.backend).toBe("webgl2-transform-feedback");
    expect(runner.capacity).toBe(count);
    expect(notes).toEqual([]);
    expect(f1.kind).toBe("gpu");
    if (f1.kind !== "gpu") return;
    expect(f1.count).toBe(count);
    expect([f1.offset, f1.stride]).toEqual([64, 128]);
    expect(f1.buffer.byteLength).toBe(count * 128);

    const varyings = fake.rec.calls.find((c) => c.name === "transformFeedbackVaryings")!;
    expect(varyings.args[1]).toEqual(GPU_PARTICLES_TF_VARYINGS);
    expect(varyings.args[2]).toBe(fake.rec.gl.INTERLEAVED_ATTRIBS);
    const draws = fake.rec.calls.filter((c) => c.name === "drawArrays");
    expect(draws).toHaveLength(1);
    // mode POINTS, first 0, count, rasterizer discard on, TF active, no ARRAY_BUFFER aliasing the TF target.
    expect(draws[0]!.args).toEqual([fake.rec.gl.POINTS, 0, count, true, true, null]);
    expect(fake.rec.enabled.has(fake.rec.gl.RASTERIZER_DISCARD)).toBe(false);

    // Ping-pong: frame 2 writes into the other buffer and the draw reads the fresh one.
    const tfTargets = () => fake.rec.calls.filter((c) => c.name === "bindBufferBase" && c.args[2] !== null).map((c) => c.args[2]);
    const f2 = runner.prepare(ctxFor(fake.device, 2, 1 / 60), fake.device)!;
    if (f2.kind !== "gpu") throw new Error("expected gpu frame");
    expect(f2.buffer).not.toBe(f1.buffer);
    expect(tfTargets()).toEqual([fake.natives.get(f1.buffer)!.handle, fake.natives.get(f2.buffer)!.handle]);
    expect(fake.uploads).toHaveLength(0);
    // An emitBurst uploads only the touched slots into the current records.
    system.emitBurst(4);
    runner.prepare(ctxFor(fake.device, 3, 2 / 60), fake.device);
    expect(fake.uploads).toHaveLength(1);
    expect(fake.uploads[0]!.bytes).toBe(4 * 128);
    expect(fake.uploads[0]!.buffer).toBe(f2.buffer);
    expect(fake.invalidations).toBeGreaterThan(0);
    runner.dispose();
  });

  it("collides against this frame's depth copy in the TF vertex shader", () => {
    const fake = fakeWebGl2Device();
    const runner = new GpuComputeParticleRunner(new GpuComputeParticleSystem({ preset: "sparks", count: 256, depthCollision: true }));
    expect(runner.needsSceneDepth).toBe(true);
    const depth = new Texture({ width: 64, height: 32, format: "depth24", renderAttachment: true, label: "depth-frame-1" });
    runner.prepare(ctxFor(fake.device, 1, 0, new Map([["aura.scene.depth.copy", depth]])), fake.device);
    const sources = fake.rec.calls.filter((c) => c.name === "shaderSource").map((c) => c.args[1] as string);
    expect(sources).toContain(GPU_PARTICLES_TF_VERTEX_DEPTH_GLSL);
    const bound = fake.rec.calls.filter((c) => c.name === "bindTexture" && c.args[1] !== null).map((c) => c.args[1]);
    expect(bound).toContain(fake.depthHandles.get(depth));
    const params = fake.rec.calls.filter((c) => c.name === "uniform4fv").at(-1)!.args[1] as Float32Array;
    expect(params.length).toBe(84);
    expect(params[15]).toBe(1); // collisionCfg.w: depth texture in use
    runner.dispose();
  });

  it("the particle pass draws the TF output buffer as instance attributes (offset 64, stride 128)", () => {
    const device = new MockRenderDevice();
    device.beginFrame(64, 32);
    const pass = new ParticleBatchPass(device);
    const buffer = device.createBuffer("vertex", 16 * 128);
    pass.upsertBatch({ key: "tf", capacity: 16, source: "compute", compute: { capacity: 16, prepare: () => ({ kind: "gpu", buffer, count: 16, offset: 64, stride: 128 }) }, atlas: new Texture({ width: 1, height: 1, data: new Uint8Array(4) }), blend: "additive", shading: "unlit", softDepth: false, stretch: false, frameBlend: false });
    const ctx = ctxFor(device, 1, 0);
    for (const item of pass.transparentItems(ctx)) item.draw(ctx);
    const attrs = device.drawCommands.at(-1)!.instanceAttributes!;
    expect(device.drawCommands.at(-1)!.instanceCount).toBe(16);
    expect(attrs.map((a) => [a.shaderName, a.offset, a.stride, a.buffer === buffer])).toEqual([
      ["a_posSize", 64, 128, true], ["a_velStretch", 80, 128, true], ["a_color", 96, 128, true], ["a_rotFrameMisc", 112, 128, true]
    ]);
  });

  it("keeps the CPU path only for a context without transform feedback, and says so", () => {
    const fake = fakeWebGl2Device();
    (fake.rec.gl as unknown as { createTransformFeedback?: unknown }).createTransformFeedback = undefined;
    const notes: string[] = [];
    const runner = new GpuComputeParticleRunner(new GpuComputeParticleSystem({ count: 32 }), { onNote: (c) => notes.push(c) });
    runner.prepare(ctxFor(fake.device, 1, 0), fake.device);
    expect(runner.backend).toBe("cpu");
    expect(notes).toEqual(["GPU_PARTICLES_CPU_FALLBACK"]);
    runner.dispose();
  });

  it("TransformFeedbackParticleSim restores the GL bindings it touches", () => {
    const fake = fakeWebGl2Device();
    const sentinelProgram = { program: "app" };
    fake.rec.gl.useProgram(sentinelProgram as unknown as WebGLProgram);
    const sim = new TransformFeedbackParticleSim({
      gl: fake.rec.gl,
      createBuffer: (n, d) => fake.device.createBuffer("vertex", n, d),
      updateBuffer: () => {},
      nativeBuffer: (b) => fake.natives.get(b)!.handle as WebGLBuffer,
      nativeTexture: () => ({}) as WebGLTexture,
      invalidateState: () => {}
    }, 8, new Float32Array(8 * 16));
    sim.step(new Float32Array(84), null);
    expect(fake.rec.state.program).toBe(sentinelProgram);
    expect(fake.rec.state.tfActive).toBe(false);
    sim.dispose();
  });
});
