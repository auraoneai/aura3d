/**
 * Leftovers item 1: WebGPU physics FX draw from the solver's GPU buffers in the same frame.
 *
 * - each solver appends a display pack pass to its own step submit (after the solve passes, before any readback copy);
 * - RenderItem.gpuStreams makes the WebGPU forward pass bind the producer's buffer (no upload, no readback);
 * - on a shared queue the compute submit precedes the render submit of the same frame;
 * - drivers publish GPU streams on WebGPU and report renderedStep == solvedStep in the same frame;
 * - WebGL2 / non-producer devices ignore gpuStreams, and items without them are unchanged.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GpuAvbdSolver } from "../../../packages/physics/src/gpu/GpuAvbdSolver.js";
import { MlsMpmSolver } from "../../../packages/physics/src/gpu/MlsMpmContinuum.js";
import { NeuralDeformableSolver } from "../../../packages/physics/src/gpu/NeuralDeformables.js";
import {
  GPU_AVBD_DISPLAY_WGSL, GPU_DEFORMABLE_DISPLAY_WGSL, GPU_DISPLAY_BUFFER_USAGE, GPU_MPM_DISPLAY_WGSL, buildVertexTriangleTable
} from "../../../packages/physics/src/gpu/GpuDisplay.js";
import { buildBrickWallSpec } from "../../../packages/physics/src/destruction/AvbdDestruction.js";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice.js";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice.js";
import { ForwardPass } from "../../../packages/rendering/src/ForwardPass.js";
import { Geometry } from "../../../packages/rendering/src/Geometry.js";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial.js";
import { resolveItemGpuStreams } from "../../../packages/rendering/src/webgpu/GpuStreams.js";
import { setRendererQrFlags } from "../../../packages/rendering/src/renderer/FrameGraph.js";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core.js";
import { physics } from "@aura3d/engine";
import { toSceneNode } from "../../../packages/engine/src/agent-api/nodes/builder.js";
import { AURA_GPU_STREAMS, handleGpuStreams } from "../../../packages/engine/src/agent-api/physics/simDrivers.js";

const VERTEX = 0x0020;

type Event =
  | { readonly kind: "compute"; readonly label: string; readonly dispatches: readonly { pipeline: string; x: number }[] }
  | { readonly kind: "copy"; readonly src: string; readonly dst: string }
  | { readonly kind: "submit"; readonly passes: readonly string[] }
  | { readonly kind: "map"; readonly label: string }
  | { readonly kind: "setVertexBuffer"; readonly slot: number; readonly label: string };

/** One native GPUDevice used by both the solvers (compute) and the renderer (render passes); records everything in order. */
function sharedNativeDevice() {
  const events: Event[] = [];
  const buffers: { label: string; size: number; usage: number; data: Uint8Array; destroyed: boolean }[] = [];
  const native = {
    features: new Set<string>(["float32-filterable"]),
    limits: { maxColorAttachments: 4, maxColorAttachmentBytesPerSample: 32, maxTextureDimension2D: 2048, maxBufferSize: 64_000_000, maxVertexBuffers: 8, maxStorageBuffersPerShaderStage: 8 },
    queue: {
      writeBuffer(buffer: { data?: Uint8Array }, offset: number, data: ArrayBuffer | ArrayBufferView) {
        const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        if (buffer.data && offset + bytes.byteLength <= buffer.data.byteLength) buffer.data.set(bytes, offset);
      },
      writeTexture() {},
      submit(commands: readonly { readonly passes: readonly string[] }[]) { for (const c of commands) events.push({ kind: "submit", passes: c.passes ?? [] }); },
      onSubmittedWorkDone: async () => {}
    },
    createBuffer(descriptor: { label?: string; size: number; usage: number }) {
      const buffer = {
        label: descriptor.label ?? "buffer", size: descriptor.size, usage: descriptor.usage, data: new Uint8Array(descriptor.size), destroyed: false,
        destroy() { buffer.destroyed = true; },
        mapAsync(): Promise<void> { events.push({ kind: "map", label: buffer.label }); return new Promise(() => {}); },
        getMappedRange: () => buffer.data.buffer,
        unmap() {}
      };
      buffers.push(buffer);
      return buffer;
    },
    createTexture: (descriptor: { readonly label?: string }) => {
      const texture = { label: descriptor.label, createView: (view?: unknown) => ({ texture, view }), destroy() {} };
      return texture;
    },
    createSampler: (descriptor: unknown) => ({ sampler: descriptor }),
    createShaderModule(descriptor: { label?: string; code: string }) { return descriptor; },
    createBindGroupLayout: (descriptor: object) => descriptor,
    createPipelineLayout: (descriptor: object) => descriptor,
    createComputePipeline: (descriptor: { label?: string; compute: { entryPoint: string } }) => ({ label: descriptor.label ?? descriptor.compute.entryPoint, entryPoint: descriptor.compute.entryPoint }),
    createRenderPipeline(descriptor: object) { return { descriptor, getBindGroupLayout: () => ({}) }; },
    createBindGroup: (descriptor: object) => descriptor,
    createCommandEncoder(descriptor?: { label?: string }) {
      const passes: string[] = [];
      return {
        beginComputePass(pass?: { label?: string }) {
          const dispatches: { pipeline: string; x: number }[] = [];
          let pipeline = "";
          const label = pass?.label ?? "compute";
          passes.push(label);
          return {
            setPipeline(p: { label: string }) { pipeline = p.label; },
            setBindGroup() {},
            dispatchWorkgroups(x: number) { dispatches.push({ pipeline, x }); },
            end() { events.push({ kind: "compute", label, dispatches }); }
          };
        },
        beginRenderPass() {
          passes.push("render");
          return {
            setPipeline() {}, setBindGroup() {}, setIndexBuffer() {}, setViewport() {}, setScissorRect() {}, setBlendConstant() {}, setStencilReference() {},
            setVertexBuffer(slot: number, buffer: { label?: string }) { events.push({ kind: "setVertexBuffer", slot, label: buffer?.label ?? "?" }); },
            draw() {}, drawIndexed() {}, end() {}
          };
        },
        copyBufferToBuffer(src: { label: string }, _so: number, dst: { label: string }) { events.push({ kind: "copy", src: src.label, dst: dst.label }); },
        copyTextureToTexture() {}, copyBufferToTexture() {}, clearBuffer() {},
        finish: () => ({ passes, label: descriptor?.label })
      };
    },
    destroy() {}
  };
  return { native, events, buffers };
}

const naga = spawnSync("naga", ["--version"]).status === 0;
function validateWgsl(code: string, label: string): void {
  if (!naga) return;
  const dir = mkdtempSync(join(tmpdir(), "a3d-gpu-display-"));
  try {
    writeFileSync(join(dir, "m.wgsl"), code);
    const res = spawnSync("naga", [join(dir, "m.wgsl")], { encoding: "utf8" });
    expect(res.status, `${label}: ${res.stdout}${res.stderr}`).toBe(0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

describe("display pack WGSL", () => {
  it("every display kernel validates under naga", () => {
    validateWgsl(GPU_AVBD_DISPLAY_WGSL, "avbd display");
    validateWgsl(GPU_MPM_DISPLAY_WGSL, "mpm display");
    validateWgsl(GPU_DEFORMABLE_DISPLAY_WGSL, "deformable display");
  });

  it("builds the CSR vertex -> triangle table used for GPU normals", () => {
    const table = buildVertexTriangleTable(4, [0, 1, 2, 0, 2, 3]);
    expect(Array.from(table.subarray(0, 5))).toEqual([0, 2, 3, 5, 6]);
    expect(Array.from(table.subarray(5))).toEqual([0, 1, 0, 0, 1, 1]);
  });
});

describe("solvers pack same-frame display buffers into their step submit", () => {
  it("GpuAvbdSolver: pack pass after the solve, before the readback copy; buffers are VERTEX|STORAGE", () => {
    const { native, events } = sharedNativeDevice();
    const solver = new GpuAvbdSolver({ material: "brick" }).createStructure(buildBrickWallSpec(3, 2));
    expect(solver.enableGpuDisplay([[0, 1, 2], [3, 4, 5]])).toBe(false);
    expect(solver.gpuDisplayBuffers()).toBeUndefined();
    expect(solver.attachWebGpuDevice(native as never)).toBe(true);
    solver.step(1 / 60);
    const order = events.filter((e) => e.kind === "compute" || e.kind === "copy" || e.kind === "submit").map((e) => e.kind === "compute" ? e.label : e.kind);
    const pack = order.indexOf("aura3d-avbd-display-pack");
    expect(pack).toBeGreaterThan(0);
    expect(order.indexOf("copy")).toBeGreaterThan(pack);
    expect(order.indexOf("submit")).toBeGreaterThan(pack);
    const outputs = solver.gpuDisplayBuffers()!;
    expect(outputs).toHaveLength(2);
    for (const out of outputs) {
      expect((out.native as { usage: number }).usage & GPU_DISPLAY_BUFFER_USAGE).toBe(GPU_DISPLAY_BUFFER_USAGE);
      expect(out.byteLength).toBe(3 * 64);
      expect(out.producer).toBe(native);
    }
    expect(solver.gpuDisplayStep).toBe(1);
    const packDispatch = events.find((e) => e.kind === "compute" && e.label === "aura3d-avbd-display-pack") as Extract<Event, { kind: "compute" }>;
    expect(packDispatch.dispatches.map((d) => d.pipeline)).toEqual(["aura3d-avbd-display", "aura3d-avbd-display"]);
    solver.step(1 / 60);
    expect(solver.gpuDisplayStep).toBe(2);
    solver.detachWebGpuDevice();
    expect(solver.gpuDisplayBuffers()).toBeUndefined();
    expect((outputs[0]!.native as { destroyed: boolean }).destroyed).toBe(true);
  });

  it("physics.mpm: gives the GPU display one colour ramp per material", () => {
    const { native, buffers } = sharedNativeDevice();
    const node = physics.mpm({ material: "snow", color: "#ff0000", particles: 64, cpuParticleCap: 64, gridResolution: 16 });
    node.emitBlock([0, 1, 0], [2, 2, 2]);
    node.emitBlock([0.5, 1, 0], [2, 2, 2], undefined, undefined, "mud");
    expect(node.attachWebGpuDevice(native as never)).toBe(true);
    node.solver.step(1 / 60);
    const params = new Float32Array(buffers.find((b) => b.label === "aura3d-mpm-display-params")!.data.buffer);
    const base = (id: number): number[] => Array.from(params.subarray(8 + id * 8, 11 + id * 8));
    expect(base(0)).toEqual([1, 0, 0]); // `color` paints the node's own material
    expect(base(4)[0]).toBeGreaterThan(base(4)[2]!); // mud keeps its own brown
    expect(base(4)[0]).toBeLessThan(0.3);
  });

  it("MlsMpmSolver: packs every live particle's matrix and colour in the step submit", () => {
    const { native, events, buffers } = sharedNativeDevice();
    const solver = new MlsMpmSolver({ material: "snow", particles: 512, cpuParticleCap: 512, gridResolution: 16 });
    solver.emitBlock([0, 1, 0], [6, 6, 6]);
    solver.enableGpuDisplay({ diameter: 0.05, foamSpeed: 4, alpha: 1, base: [0.9, 0.9, 1], fast: [1, 1, 1] });
    expect(solver.attachWebGpuDevice(native as never)).toBe(true);
    solver.step(1 / 60);
    const labels = events.filter((e) => e.kind === "compute").map((e) => (e as { label: string }).label);
    expect(labels).toEqual(["aura3d-mls-mpm-substeps", "aura3d-mpm-display-pack"]);
    const display = solver.gpuDisplayBuffers()!;
    expect(display.count).toBe(216);
    expect(display.matrices.byteLength).toBeGreaterThanOrEqual(216 * 64);
    expect(display.colors.byteLength).toBeGreaterThanOrEqual(216 * 16);
    expect(solver.gpuDisplayStep).toBe(1);
    // Without a palette every material id gets the one ramp.
    const params = new Float32Array(buffers.find((b) => b.label === "aura3d-mpm-display-params")!.data.buffer);
    for (let id = 0; id < 6; id++) expect(Array.from(params.subarray(8 + id * 8, 16 + id * 8)), String(id)).toEqual([0.9, 0.9, 1, 0, 1, 1, 1, 0].map(Math.fround));
  });

  it("NeuralDeformableSolver: packs position/normal/uv records matching the node's custom-geometry layout", () => {
    const { native, events } = sharedNativeDevice();
    const solver = new NeuralDeformableSolver({ mode: "tearingCloth" });
    solver.enableGpuDisplay({ strideBytes: 32, uvOffsetBytes: 24 });
    expect(solver.attachWebGpuDevice(native as never)).toBe(true);
    solver.step(1 / 60);
    const labels = events.filter((e) => e.kind === "compute").map((e) => (e as { label: string }).label);
    expect(labels.at(-1)).toBe("aura3d-deformable-display-pack");
    expect(labels.indexOf("aura3d-deformable-step")).toBeLessThan(labels.indexOf("aura3d-deformable-display-pack"));
    const vertices = solver.gpuDisplayBuffers()!;
    expect(vertices.byteLength).toBe(solver.vertexCount * 32);
    expect(() => solver.enableGpuDisplay({ strideBytes: 20 })).not.toThrow();
  });
});

describe("the renderer binds gpuStreams instead of uploading", () => {
  it("resolves streams only on the producing WebGPU device", async () => {
    const shared = sharedNativeDevice();
    const other = sharedNativeDevice();
    const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => shared.native as unknown as WebGPUDeviceLike }, device: shared.native as unknown as WebGPUDeviceLike });
    try {
      const geometry = Geometry.litCube(1);
      const sim = shared.native.createBuffer({ label: "sim-matrices", size: 64 * 2, usage: VERTEX | 0x80 });
      const foreign = other.native.createBuffer({ label: "foreign", size: 64 * 2, usage: VERTEX | 0x80 });
      const item = { geometry, instanceTransforms: new Float32Array(32), gpuStreams: { instanceMatrices: { native: sim, byteLength: 128, producer: shared.native } } };
      const resolved = resolveItemGpuStreams(device, item)!;
      expect(resolved.instanceMatrices).toBeDefined();
      expect(resolveItemGpuStreams(device, item)!.instanceMatrices).toBe(resolved.instanceMatrices); // cached wrapper
      expect(resolveItemGpuStreams(device, { ...item, gpuStreams: { instanceMatrices: { native: foreign, byteLength: 128, producer: other.native } } })).toBeUndefined();
      expect(resolveItemGpuStreams(new MockRenderDevice(), item)).toBeUndefined();
      // Without VERTEX usage the borrow is refused.
      const storageOnly = shared.native.createBuffer({ label: "storage-only", size: 128, usage: 0x80 });
      expect(() => device.borrowNativeVertexBuffer(storageOnly, 128)).toThrow(/VERTEX/);
      // Disposing the wrapper never destroys the producer's buffer.
      resolved.instanceMatrices!.dispose();
      expect(sim.destroyed).toBe(false);
      geometry.dispose();
    } finally { device.dispose(); }
  });

  it("a frame: solver compute submit, then the render pass binds the solver's instance buffer (no readback in between)", async () => {
    const shared = sharedNativeDevice();
    const context = { configure() {}, getCurrentTexture: () => ({ createView: () => ({}) }) };
    const device = await WebGPUDevice.create({
      adapter: { requestDevice: async () => shared.native as unknown as WebGPUDeviceLike }, device: shared.native as unknown as WebGPUDeviceLike,
      canvas: { getContext: () => context } as unknown as HTMLCanvasElement
    });
    try {
      const solver = new GpuAvbdSolver({ material: "brick" }).createStructure(buildBrickWallSpec(2, 2));
      solver.enableGpuDisplay([[0, 1, 2, 3]]);
      expect(solver.attachWebGpuDevice(shared.native as never)).toBe(true);
      const geometry = Geometry.litCube(1);
      const material = new UnlitMaterial({ color: [1, 0.5, 0.2, 1] });
      shared.events.length = 0;
      // Frame N: app loop steps the solver (compute submit), then the renderer draws.
      solver.step(1 / 60);
      const display = solver.gpuDisplayBuffers()![0]!;
      let binds = 0;
      const item = {
        geometry, material, label: "fragments",
        instanceTransforms: new Float32Array(4 * 16),
        gpuStreams: { instanceMatrices: display, onBind: () => { binds += 1; } }
      };
      setRendererQrFlags(createTrustedQrFlags({ A3D_QR_CORE: true, A3D_QR_CORE_GENERATOR: true }), device);
      device.beginFrame(64, 64);
      new ForwardPass({ items: [item, { geometry, material, label: "plain" }] }).execute({ device, width: 64, height: 64 });
      device.endFrame();
      expect((device as unknown as { drawCalls: number }).drawCalls).toBe(2);
      const order = shared.events.map((e) => e.kind === "compute" ? `compute:${e.label}` : e.kind === "setVertexBuffer" ? `vb:${e.label}` : e.kind);
      const pack = order.indexOf("compute:aura3d-avbd-display-pack");
      const firstSubmit = order.indexOf("submit");
      const bound = order.indexOf(`vb:${(display.native as { label: string }).label}`);
      expect(pack).toBeGreaterThanOrEqual(0);
      expect(firstSubmit).toBeGreaterThan(pack);
      expect(bound).toBeGreaterThan(firstSubmit); // the draw binds the sim buffer after the compute submit, same frame
      expect(binds).toBe(1);
      expect(order.filter((e) => e === `vb:${(display.native as { label: string }).label}`)).toHaveLength(1); // the plain draw does not
      // No CPU instance buffer was created for the GPU-streamed draw (it would be an "aura3d-vertex-*" bind before the sim one).
      expect(order[bound - 1]).toMatch(/^vb:aura3d-vertex-/);
      // The display path never maps: the only map is the solver's own query readback staging.
      const maps = shared.events.filter((e) => e.kind === "map").map((e) => (e as { label: string }).label);
      expect(maps.every((label) => label.startsWith("aura3d-avbd-") && !label.includes("display"))).toBe(true);
      geometry.dispose(); material.dispose();
    } finally { device.dispose(); }
  });

  it("items without gpuStreams draw exactly as before (regression)", async () => {
    const draw = async (withStreams: boolean) => {
      const mock = new MockRenderDevice();
      const geometry = Geometry.litCube(1);
      const material = new UnlitMaterial({ color: [1, 1, 1, 1] });
      const transforms = new Float32Array(16 * 2); transforms[0] = transforms[5] = transforms[10] = transforms[15] = 1; transforms[16] = transforms[21] = transforms[26] = transforms[31] = 1;
      const item = { geometry, material, instanceTransforms: transforms, ...(withStreams ? { gpuStreams: { instanceMatrices: { native: {}, byteLength: 128, producer: {} } } } : {}) };
      mock.beginFrame(8, 8);
      new ForwardPass({ items: [item] }).execute({ device: mock, width: 8, height: 8 });
      mock.endFrame();
      const commands = mock.drawCommands.map((c) => ({ count: c.instanceCount, vertexCount: c.vertexCount, attrs: c.instanceAttributes?.map((a) => a.shaderName) }));
      geometry.dispose(); material.dispose();
      return commands;
    };
    // A non-WebGPU device ignores the streams entirely: identical draw commands.
    expect(await draw(true)).toEqual(await draw(false));
  });
});

describe("drivers publish GPU streams and prove zero lag", () => {
  function driverFrame(builder: { driver: { frame(c: object): void } }, handle: object, nodes: Map<string, object>, backend: string, gpuDevice: unknown) {
    builder.driver.frame({ dt: 1 / 60, handle, nodes: { get: (id: string) => nodes.get(id) }, world: undefined, backend, gpuDevice, warn() {} });
  }
  const fakeHandle = () => {
    const calls: string[] = [];
    const handle = new Proxy({ calls } as Record<string | symbol, unknown>, {
      get(target, key) {
        if (key in target || typeof key === "symbol") return target[key as string];
        return (..._args: unknown[]) => { calls.push(String(key)); return handle; };
      }
    });
    return { handle, calls };
  };

  it("physics.gpuAvbd on WebGPU: batches carry gpuStreams; renderedStep == solvedStep in the bind frame", () => {
    const { native } = sharedNativeDevice();
    const wall = physics.gpuAvbd({ blocks: buildBrickWallSpec(2, 2) });
    const batches = (wall.driver as unknown as { batches: readonly { runtimeId: string }[] }).batches;
    const nodes = new Map<string, object>();
    const handles = batches.map((b) => { const h = fakeHandle(); nodes.set(b.runtimeId, h.handle); return h; });
    const root = fakeHandle();
    for (let frame = 1; frame <= 3; frame += 1) {
      driverFrame(wall as never, root.handle, nodes, "webgpu", native);
      const streams = handleGpuStreams(nodes.get(batches[0]!.runtimeId));
      expect(streams?.instanceMatrices?.producer).toBe(native);
      streams!.onBind!(); // the renderer binds in this frame
      const d = (wall.driver as unknown as { display: { mode: string; solvedStep: number; renderedStep: number; solvedFrame: number; renderedFrame: number } }).display;
      expect(d.mode).toBe("gpu");
      expect(d.renderedStep).toBe(d.solvedStep);
      expect(d.renderedFrame).toBe(d.solvedFrame);
      expect(d.solvedFrame).toBe(frame);
    }
    // CPU matrices are written only when a readback lands (none landed in this mock), not every frame.
    expect(handles.every((h) => h.calls.filter((c) => c === "setInstanceMatrices").length <= 1)).toBe(true);
  });

  it("physics.mpm and physics.deformable on WebGPU publish GPU streams; on WebGL2 they clear them and stream CPU data", () => {
    const { native } = sharedNativeDevice();
    for (const builder of [physics.mpm({ particles: 64, cpuParticleCap: 64 }), physics.deformable(null, { mode: "softbody" })]) {
      if ("emitBlock" in builder) (builder as unknown as { emitBlock(c: number[], n: number[]): number }).emitBlock([0, 1, 0], [4, 4, 4]);
      const h = fakeHandle();
      driverFrame(builder as never, h.handle, new Map(), "webgpu", native);
      const streams = handleGpuStreams(h.handle);
      expect(streams?.instanceMatrices ?? streams?.vertex).toBeDefined();
      const d = (builder.driver as unknown as { display: { mode: string } }).display;
      expect(d.mode).toBe("gpu");
      const cpu = fakeHandle();
      const fresh = "emitBlock" in builder ? physics.mpm({ particles: 64, cpuParticleCap: 64 }) : physics.deformable(null, { mode: "softbody" });
      driverFrame(fresh as never, cpu.handle, new Map(), "webgl2", undefined);
      expect((cpu.handle as Record<symbol, unknown>)[AURA_GPU_STREAMS]).toBeUndefined();
      expect((fresh.driver as unknown as { display: { mode: string; renderedStep: number; solvedStep: number } }).display).toMatchObject({ mode: "cpu" });
    }
  });
});

describe("shadow depth draws use the same GPU streams", () => {
  it("DepthPass binds the producer's instance matrices as the depth instance attribute buffer", async () => {
    await import("../../../packages/rendering/src/lanes/prd02");
    const { DepthPass } = await import("../../../packages/rendering/src/DepthPass");
    const { createLeanCoreShaderLibrary } = await import("../../../packages/rendering/src/ShaderLibraryCore");
    const { prd02DepthFeatures, ensurePrd02DepthFeatures, registerPrd02DepthShader } = await import("../../../packages/rendering/src/shadows/Prd02DepthShaderLibrary");
    ensurePrd02DepthFeatures();
    const library = createLeanCoreShaderLibrary();
    registerPrd02DepthShader(library);
    const producer = {};
    const device = new MockRenderDevice();
    const borrowed = device.createBuffer("vertex", 3 * 64);
    Object.defineProperty(device, "kind", { value: "webgpu" });
    Object.assign(device, { nativeGpuDevice: producer, borrowNativeVertexBuffer: () => borrowed });
    const transforms = new Float32Array(3 * 16);
    for (let i = 0; i < 3; i += 1) { transforms[i * 16] = transforms[i * 16 + 5] = transforms[i * 16 + 10] = transforms[i * 16 + 15] = 1; }
    const caster = { geometry: Geometry.litCube(1), instanceTransforms: transforms, label: "fragments", castShadow: true,
      gpuStreams: { instanceMatrices: { native: {}, byteLength: 3 * 64, producer } } };
    const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    device.beginFrame(16, 16);
    new DepthPass({
      casters: [caster], shaderLibrary: library, viewProjectionMatrix: identity,
      variantResolver: () => ({ instanced: true, skinning: 0, alphaTest: false, alphaHash: false, doubleSided: false, features: {} }) as never,
      depthVariantFeatures: prd02DepthFeatures()
    }).execute({ device, width: 16, height: 16 } as never);
    device.endFrame();
    const command = device.drawCommands.at(-1)!;
    expect(command.instanceCount).toBe(3);
    expect(command.instanceAttributes?.every((a) => a.buffer === borrowed)).toBe(true);
    caster.geometry.dispose();
  });
});

describe("compiler: nodes carry the driver's GPU streams onto their render items", () => {
  it("a points.stream with GPU streams draws instanced spheres from them on WebGPU, plain points elsewhere", async () => {
    const { pointsNodeHandler } = await import("../../../packages/engine/src/agent-api/compiler/lines.js");
    const { resolveQrFlags } = await import("../../../packages/engine/src/contracts/flags.js");
    const ctx = (kind: string) => ({
      canvas: { width: 400, height: 300, clientWidth: 400 }, flags: resolveQrFlags({ options: "A3D_PARITY_LINES" }),
      strict: false, quality: { tier: "high" }, renderer: { device: { kind } }, assets: null, degrade: () => undefined
    }) as never;
    const sink = () => { const items: Record<string, unknown>[] = []; return { items, addItems(next: readonly Record<string, unknown>[]) { items.push(...next); }, feature() {}, set() {}, addLights() {} }; };
    const node = toSceneNode(physics.mpm({ particles: 32, cpuParticleCap: 32 }));
    const matrices = { native: {}, byteLength: 32 * 64, producer: {} }, colors = { native: {}, byteLength: 32 * 16, producer: {} };
    const handle = { [AURA_GPU_STREAMS]: { instanceMatrices: matrices, instanceColors: colors, instanceCount: 20 } } as unknown as object;
    for (const kind of ["webgpu", "webgl2"]) {
      const out = sink();
      pointsNodeHandler.compile(node as never, ctx(kind), out as never);
      // A stream with no CPU points yet still draws the GPU particles on WebGPU.
      pointsNodeHandler.update!(node as never, handle as never, ctx(kind), out as never, 0);
      if (kind === "webgpu") {
        expect(out.items).toHaveLength(1);
        const item = out.items[0]!;
        expect((item.gpuStreams as { instanceMatrices: unknown }).instanceMatrices).toBe(matrices);
        expect((item.instanceTransforms as Float32Array).length).toBe(20 * 16);
        expect((item.instanceColors as Float32Array).length).toBe(20 * 4);
        expect(item.frustumCulled).toBe(false);
        expect((item.geometry as Geometry).topology).toBe("triangles");
      } else {
        // WebGL2 never sees gpuStreams: the CPU stream path (0 committed points -> nothing drawn).
        expect(out.items.every((item) => item.gpuStreams === undefined)).toBe(true);
      }
      pointsNodeHandler.dispose!(node as never);
    }
  });
});
