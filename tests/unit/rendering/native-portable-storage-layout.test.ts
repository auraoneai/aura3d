import { createComputeContext } from "../../../packages/rendering/src/compute/ComputeContext";
import type { ComputeGPUDeviceLike, ComputeRenderOwner } from "../../../packages/rendering/src/compute/types";
import { tslCompute as tsl } from "../../../packages/engine/src/agent-api/nodes/tsl/compute";
import { describe, expect, it, vi } from "vitest";
import { WebGPUDevice, type WebGPUDeviceLike, type WebGPULike } from "../../../packages/rendering/src/WebGPUDevice";
import type { NativeShaderStorageLayout } from "../../../packages/rendering/src/RenderDevice";
import { ShaderLibrary } from "../../../packages/rendering/src/ShaderLibraryCore";
import { ShaderModule } from "../../../packages/rendering/src/ShaderModule";
import { Texture } from "../../../packages/rendering/src/Texture";
import { TextureBinding } from "../../../packages/rendering/src/TextureBinding";
import { Sampler } from "../../../packages/rendering/src/Sampler";
import { VertexFormat } from "../../../packages/rendering/src/VertexFormat";

interface Layout { readonly entries: readonly Record<string, unknown>[]; }

async function fixture(languageFeature = false, limits?: Readonly<Record<string, number>>) {
  let finish!: () => void;
  const fence = new Promise<void>(resolve => { finish = resolve; });
  let lose!: () => void;
  const lost = new Promise<{ reason: string }>(resolve => { lose = () => resolve({ reason: "destroyed" }); });
  const layouts: Layout[] = [];
  const groups: { readonly label?: string; readonly entries: readonly { readonly binding: number; readonly resource: unknown }[] }[] = [];
  const setGroups: number[] = [];
  const drawIndirect = vi.fn(), drawIndexedIndirect = vi.fn(), dispatchWorkgroups = vi.fn();
  const native = {
    lost,
    createComputePipeline: () => ({ getBindGroupLayout: () => ({}) }),
    limits,
    queue: { writeBuffer() {}, writeTexture() {}, submit: vi.fn(), onSubmittedWorkDone: () => fence },
    createBuffer: ({ size, usage }: { readonly size: number; readonly usage: number }) => ({ size, usage, destroy: vi.fn() }),
    createTexture: () => ({ createView: (descriptor?: unknown) => ({ descriptor }), destroy: vi.fn() }),
    createSampler: () => ({}),
    createShaderModule: (descriptor: unknown) => ({ descriptor }),
    createBindGroupLayout(descriptor: Layout) { layouts.push(descriptor); return descriptor; },
    createPipelineLayout(descriptor: { readonly bindGroupLayouts: readonly Layout[] }) { return descriptor; },
    createRenderPipeline(descriptor: { readonly layout: "auto" | { readonly bindGroupLayouts: readonly Layout[] } }) {
      return { getBindGroupLayout: (index: number) => descriptor.layout === "auto" ? {} : descriptor.layout.bindGroupLayouts[index] };
    },
    createBindGroup(descriptor: { readonly label?: string; readonly entries: readonly { readonly binding: number; readonly resource: unknown }[] }) { groups.push(descriptor); return {}; },
    createCommandEncoder: () => ({
      beginComputePass: () => ({ setPipeline() {}, setBindGroup() {}, dispatchWorkgroups, end() {} }),
      beginRenderPass: () => ({ drawIndirect, drawIndexedIndirect, setIndexBuffer() {}, drawIndexed() {}, setPipeline() {}, setBindGroup(index: number) { setGroups.push(index); }, setVertexBuffer() {}, draw() {}, end() {} }), finish: () => ({}) }),
    destroy() {}
  };
  const adapter = { requestDevice: async () => native as unknown as WebGPUDeviceLike };
  const gpu: WebGPULike = { requestAdapter: async () => adapter, wgslLanguageFeatures: new Set(languageFeature ? ["readonly_and_readwrite_storage_textures"] : []) };
  const device = await WebGPUDevice.create({ gpu, adapter });
  const sampled = new Texture({ width: 1, height: 1, format: "rgba32f", data: new Float32Array(4) });
  const storage = new Texture({ width: 2, height: 2, format: "rgba8", usage: ["storage", "copy-dst"] });
  const buffer = device.createBuffer("storage", 256);
  const vertices = device.createBuffer("vertex", 36);
  const target = device.createRenderTarget({ width: 2, height: 2, depth: false });
  const uniforms = new Map([["u_tex", new TextureBinding({ name: "u_tex", texture: sampled, sampler: new Sampler({ minFilter: "nearest", magFilter: "nearest" }) })]]);
  const bindings = [
    { name: "image", group: 1, binding: 0, kind: "storage-texture" as const, texture: storage },
    { name: "values", group: 2, binding: 1, kind: "storage-buffer" as const, buffer }
  ];
  const makeShader = (storageBindings?: readonly NativeShaderStorageLayout[]) => {
    const library = new ShaderLibrary();
    const readTexture = storageBindings?.some(binding => binding.kind === "storage-texture" && binding.access === "read") ?? false;
    const image = storageBindings?.find(binding => binding.kind === "storage-texture");
    const dim = image?.kind === "storage-texture" ? image.viewDimension ?? "2d" : "2d";
    const coords = dim === "3d" ? "vec3<i32>(0)" : dim === "2d-array" ? "vec2<i32>(0), 0" : "vec2<i32>(0)";
    const hasTexture = storageBindings === undefined || storageBindings.some(binding => binding.kind === "storage-texture");
    library.register({ name: "portable-storage", marker: "portable-storage", vertex: "// portable-storage\nlayout(location=0) in vec3 a_position; void main() {}",
      fragment: "// portable-storage\nuniform sampler2D u_tex; void main() {}", portableBindings: [{ name: "u_tex", kind: "texture2d" }],
      webgpu: { vertex: `// portable-storage
/* @aura3d-bindings */
@group(2) @binding(1) var<storage, read> values: array<u32>;
@vertex fn vs_main(@location(0) p: vec3<f32>) -> @builtin(position) vec4<f32> { return vec4<f32>(p + vec3<f32>(f32(values[0]) * 0.0), 1.0); }`,
        fragment: `// portable-storage
/* @aura3d-bindings */
${hasTexture ? `@group(1) @binding(0) var image: texture_storage_${dim.replace("-", "_")}<rgba8unorm, ${readTexture ? "read" : "write"}>;` : ""}
@fragment fn fs_main() -> @location(0) vec4<f32> { ${!hasTexture ? "let pixel = vec4<f32>(0.0);" : readTexture ? `let pixel = textureLoad(image, ${coords});` : "textureStore(image, vec2<i32>(0), vec4<f32>(1.0)); let pixel = vec4<f32>(0.0);"} return pixel + textureSampleLevel(u_texTexture, u_texSampler, vec2<f32>(0.5), 0.0); }`,
        ...(storageBindings === undefined ? {} : { storageBindings }) } });
    const module = ShaderModule.fromLibrary(library, "portable-storage");
    expect(module.source.webgpu?.storageBindings).toEqual(storageBindings);
    return module.compile(device);
  };
  const declarations: readonly NativeShaderStorageLayout[] = [
    { group: 1, binding: 0, visibility: "fragment", kind: "storage-texture", access: "write", format: "rgba8unorm" },
    { group: 2, binding: 1, visibility: "vertex", kind: "storage-buffer", access: "read" }
  ];
  const draw = (shader: ReturnType<typeof makeShader>, storageBindings = bindings) => device.draw({ topology: "triangles", vertexBuffer: vertices, vertexFormat: VertexFormat.P3,
    vertexCount: 3, shader, uniforms, nativeStorageBindings: storageBindings });
  device.beginFrame(2, 2); device.setRenderTarget(target);
  return { lose, drawIndirect, drawIndexedIndirect, dispatchWorkgroups, vertices, uniforms, device, native, layouts, groups, setGroups, sampled, storage, buffer, bindings, declarations, makeShader, draw, finish };
}

describe("portable WebGPU textures with native storage groups", () => {
  it.each(["3d", "2d-array"] as const)("passes %s textures and indirect arguments from compute to render and defers destruction", async dimension => {
    const f = await fixture(true);
    const context = createComputeContext(f.native as unknown as ComputeGPUDeviceLike, f.device as unknown as ComputeRenderOwner);
    const volume = new Texture({ width: 2, height: 2, dimension, ...(dimension === "3d" ? { depth: 2 } : { layers: 2 }),
      format: "rgba8", usage: ["storage", "copy-dst"] });
    const graph = tsl.compute({
      resources: [tsl.storageTexture("volume", "rgba8unorm", dimension), tsl.storage("args", "u32")],
      nodes: [
        { id: "pos", type: "vec3", op: "constant", value: [0, 0, 1] },
        { id: "color", type: "vec4", op: "constant", value: [1, 0, 0, 1] },
        { id: "instances", type: "u32", op: "constant", value: 1 }
      ],
      statements: [tsl.textureStore("volume", "pos", "color"), tsl.storageStore("args", "instances", "instances")],
      workgroupSize: [1, 1, 1]
    });
    expect(graph.compute).toContain("texture_storage_" + dimension.replace("-", "_"));
    expect(() => context.createPipeline({ graph: { ...graph, bindings: [{ ...graph.bindings[0]!, viewDimension: "2d" }, graph.bindings[1]!] } })).toThrow(/disagrees/);
    const pipeline = context.createPipeline({ graph });
    const args = context.createBuffer({ size: 20, indirect: true, data: new Uint32Array([3, 0, 0, 0, 0]) });
    expect(() => pipeline.bindGraph({ volume: f.storage, args }).dispatch([1, 1, 1])).toThrow(/dimension/);
    const result = pipeline.bindGraph({ volume, args }).dispatch([1, 1, 1]);
    expect(f.dispatchWorkgroups).toHaveBeenCalledWith(1, 1, 1);
    const buffer = args.asRenderBuffer();
    const native = f.device.getNativeStorageBuffer(buffer);
    const shader = f.makeShader([{ group: 1, binding: 0, visibility: "fragment", kind: "storage-texture", access: "read", format: "rgba8unorm", viewDimension: dimension }, f.declarations[1]!]);
    const command = { topology: "triangles" as const, vertexBuffer: f.vertices, vertexFormat: VertexFormat.P3, vertexCount: 3, shader,
      uniforms: f.uniforms, nativeStorageBindings: [{ ...f.bindings[0]!, texture: volume }, f.bindings[1]!], indirect: { buffer } };
    expect(() => f.device.draw({ ...command, indirect: { buffer, offset: 8 } })).toThrow(/aligned/);
    const { shader: _shader, ...missingShader } = command;
    expect(() => f.device.draw(missingShader)).toThrow(/Indirect draw could not be submitted/);
    expect(() => f.device.draw({ ...command, indirect: { buffer, offset: 2 } })).toThrow(/aligned/);
    expect(() => f.device.draw({ ...command, indirect: { buffer: f.buffer } })).toThrow(/INDIRECT/);
    expect(f.drawIndirect).not.toHaveBeenCalled();
    f.device.draw({ ...command, indirect: { buffer, offset: 4 } });
    expect(f.drawIndirect).toHaveBeenCalledWith(native, 4);
    f.device.draw(command);
    expect(f.drawIndirect).toHaveBeenCalledWith(native, 0);
    const indexBuffer = f.device.createBuffer("index", 6, new Uint16Array([0, 1, 2]));
    expect(() => f.device.draw({ ...command, indexBuffer, indexCount: 3, indirect: { buffer, offset: 4 } })).toThrow(/aligned/);
    expect(f.drawIndexedIndirect).not.toHaveBeenCalled();
    f.device.draw({ ...command, indexBuffer, indexCount: 3 });
    expect(f.drawIndexedIndirect).toHaveBeenCalledWith(native, 0);
    const views = f.groups.flatMap(group => group.entries).filter(entry => (entry.resource as { descriptor?: { dimension?: string } }).descriptor?.dimension === dimension);
    expect(views.length).toBeGreaterThanOrEqual(2);
    expect(f.layouts[1]?.entries).toMatchObject([{ storageTexture: { viewDimension: dimension } }]);
    args.dispose();
    expect(native.destroy).not.toHaveBeenCalled();
    f.finish();
    await result.completion;
    await f.device.resourceInterop.whenRetired(native);
    expect(native.destroy).toHaveBeenCalledTimes(1);
    context.dispose(); f.device.endFrame(); f.device.dispose(); f.sampled.dispose(); f.storage.dispose(); volume.dispose();
  });

  it("reclaims a layered storage view and indirect arguments on confirmed loss before the fence", async () => {
    const f = await fixture(true);
    const context = createComputeContext(f.native as unknown as ComputeGPUDeviceLike, f.device as unknown as ComputeRenderOwner);
    const volume = new Texture({ width: 2, height: 2, dimension: "2d-array", layers: 3, format: "rgba8", usage: ["storage", "copy-dst"] });
    const args = context.createBuffer({ size: 20, indirect: true, data: new Uint32Array([3, 1, 0, 0, 0]) });
    const nativeArgs = f.device.getNativeStorageBuffer(args.asRenderBuffer());
    const nativeVolume = f.device.getNativeTexture(volume);
    expect(f.device.getDiagnostics().textureBytes).toBeGreaterThanOrEqual(volume.byteLength);
    args.dispose(); volume.dispose();
    expect(nativeArgs.destroy).not.toHaveBeenCalled();
    expect(nativeVolume.destroy).not.toHaveBeenCalled();
    f.lose();
    await f.native.lost;
    expect(f.device.contextLost).toBe(true);
    expect(f.device.resourceInterop.liveResources).toBe(0);
    expect(f.device.getDiagnostics().textureBytes).toBe(0);
    f.finish();
    await f.device.resourceInterop.whenRetired(nativeArgs);
    await f.device.resourceInterop.whenRetired(nativeVolume);
    expect(nativeArgs.destroy).toHaveBeenCalledTimes(1);
    expect(nativeVolume.destroy).toHaveBeenCalledTimes(1);
    context.dispose(); f.device.dispose(); f.sampled.dispose(); f.storage.dispose();
  });

  it("carries library metadata to an explicit multi-group layout and binds borrowed resources", async () => {
    const f = await fixture(); const shader = f.makeShader(f.declarations);
    f.draw(shader);
    expect(f.layouts.map(layout => layout.entries)).toEqual([
      [{ binding: 0, visibility: 3, buffer: { type: "uniform" } }, { binding: 1, visibility: 3, sampler: { type: "non-filtering" } },
        { binding: 2, visibility: 3, texture: { sampleType: "unfilterable-float", viewDimension: "2d" } }],
      [{ binding: 0, visibility: 2, storageTexture: { access: "write-only", format: "rgba8unorm", viewDimension: "2d" } }],
      [{ binding: 1, visibility: 1, buffer: { type: "read-only-storage" } }]
    ]);
    expect(f.setGroups).toEqual([0, 1, 2]);
    expect(f.native.queue.submit).toHaveBeenCalledTimes(1);
    expect(f.groups.filter(group => group.label?.includes("storage-")).map(group => group.entries.map(entry => entry.binding))).toEqual([[0], [1]]);
    expect(f.groups.find(group => group.label?.includes("storage-1"))?.entries[0]?.resource).toMatchObject({ descriptor: { dimension: "2d", baseMipLevel: 0, mipLevelCount: 1 } });
    expect(f.storage.disposed).toBe(false); expect(f.buffer.disposed).toBe(false);
    f.device.endFrame(); f.device.dispose(); f.sampled.dispose(); f.storage.dispose();
  });

  it("fails closed for missing, duplicate, incompatible, or undeclared storage metadata", async () => {
    const f = await fixture();
    expect(() => f.draw(f.makeShader())).toThrow(/storage metadata/i);
    expect(() => f.draw(f.makeShader(f.declarations), f.bindings.slice(0, 1))).toThrow(/does not match/i);
    expect(() => f.draw(f.makeShader([...f.declarations, f.declarations[0]!]))).toThrow(/duplicate/i);
    expect(() => f.draw(f.makeShader([{ ...f.declarations[0]!, format: "rgba16float" } as NativeShaderStorageLayout, f.declarations[1]!]))).toThrow(/format/i);
    expect(() => f.draw(f.makeShader([f.declarations[0]!, { group: 2, binding: 1, visibility: "vertex", kind: "storage-buffer", access: "read_write" }]))).toThrow(/writable storage buffers/i);
    expect(f.native.queue.submit).not.toHaveBeenCalled();
    f.device.endFrame(); f.device.dispose(); f.sampled.dispose(); f.storage.dispose();
  });

  it("requires the WGSL feature before exposing read-only storage textures", async () => {
    const f = await fixture();
    const read: readonly NativeShaderStorageLayout[] = [{ group: 1, binding: 0, visibility: "vertex-fragment", kind: "storage-texture", access: "read", format: "rgba8unorm" }, f.declarations[1]!];
    expect(() => f.draw(f.makeShader(read))).toThrow(/readonly_and_readwrite_storage_textures/i);
    expect(f.native.queue.submit).not.toHaveBeenCalled();
    f.device.endFrame(); f.device.dispose(); f.sampled.dispose(); f.storage.dispose();
    const supported = await fixture(true); supported.draw(supported.makeShader(read));
    expect(supported.layouts[1]?.entries).toEqual([{ binding: 0, visibility: 3, storageTexture: { access: "read-only", format: "rgba8unorm", viewDimension: "2d" } }]);
    supported.device.endFrame(); supported.device.dispose(); supported.sampled.dispose(); supported.storage.dispose();
  });

  it("includes empty layouts for sparse groups and enforces stage limits", async () => {
    const f = await fixture();
    f.draw(f.makeShader([f.declarations[1]!]), f.bindings.slice(1));
    expect(f.layouts[1]?.entries).toEqual([]);
    expect(f.setGroups).toEqual([0, 2]);
    f.device.endFrame(); f.device.dispose(); f.sampled.dispose(); f.storage.dispose();
    const limited = await fixture(false, { maxStorageTexturesPerShaderStage: 0 });
    expect(() => limited.draw(limited.makeShader(limited.declarations))).toThrow(/stage limits/i);
    expect(limited.native.queue.submit).not.toHaveBeenCalled();
    limited.device.endFrame(); limited.device.dispose(); limited.sampled.dispose(); limited.storage.dispose();
  });

  it("retains a borrowed storage texture until the submitted draw's queue fence", async () => {
    const f = await fixture();
    f.draw(f.makeShader(f.declarations));
    const handle = f.device.getNativeTexture(f.storage) as unknown as { readonly destroy: ReturnType<typeof vi.fn> };
    f.storage.dispose();
    expect(handle.destroy).not.toHaveBeenCalled();
    f.finish(); await Promise.resolve(); await Promise.resolve();
    expect(handle.destroy).toHaveBeenCalledOnce();
    f.device.endFrame(); f.device.dispose(); f.sampled.dispose();
  });
});

it("binds shared portable fog and light buffers as a second WebGPU group", async () => {
  const { UniformsLib } = await import("../../../packages/rendering/src/UniformsGroup");
  const { PortableShaderMaterial } = await import("../../../packages/rendering/src/PortableShaderMaterial");
  const f = await fixture();
  const shaderLibrary = new ShaderLibrary();
  const fog = UniformsLib.fog.create();
  const lights = UniformsLib.lights.create();
  const material = new PortableShaderMaterial({
    shaderLibrary, name: "shared-fog-lights", uniformGroups: [fog, lights],
    sources: {
      glsl: {
        vertex: `#version 300 es
layout(location = 0) in vec3 a_position;
uniform mat4 u_modelViewProjection;
void main() { gl_Position = u_modelViewProjection * vec4(a_position, 1.0); }`,
        fragment: `#version 300 es
precision highp float;
out vec4 outColor;
void main() { outColor = vec4(fog.color + lights.sunColor, 1.0); }`
      },
      wgsl: {
        vertex: `/* @aura3d-bindings */
@vertex fn vs_main(@location(0) pos: vec3<f32>) -> @builtin(position) vec4<f32> {
  return aura.u_modelViewProjection * vec4<f32>(pos, 1.0);
}`,
        fragment: `/* @aura3d-bindings */
@fragment fn fs_main() -> @location(0) vec4<f32> { return vec4<f32>(fog.color + lights.sunColor, 1.0); }`
      }
    }
  });
  const shader = ShaderModule.fromLibrary(shaderLibrary, material.shaderKey).compile(f.device);
  const vertexBuffer = f.device.createBuffer("vertex", 36);
  const uniforms = new Map([["u_modelViewProjection", new Float32Array(16)]]);
  try {
    fog.bind(f.device, 0);
    lights.bind(f.device, 1);
    f.device.draw({ topology: "triangles", vertexBuffer, vertexFormat: VertexFormat.P3, vertexCount: 3, shader, uniforms });
    expect(f.layouts[1]?.entries).toEqual([0,1].map(binding => ({ binding, visibility: 3, buffer: { type: "uniform" } })));
    expect(f.setGroups).toEqual([0,1]);
    expect(f.groups.find(group => group.label?.endsWith("-shared-uniforms"))?.entries).toMatchObject([
      { binding: 0, resource: { buffer: { size: fog.definition.webgpu.byteLength } } },
      { binding: 1, resource: { buffer: { size: lights.definition.webgpu.byteLength } } }
    ]);
  } finally {
    material.dispose(); f.device.endFrame(); f.device.dispose(); f.sampled.dispose(); f.storage.dispose();
  }
});
