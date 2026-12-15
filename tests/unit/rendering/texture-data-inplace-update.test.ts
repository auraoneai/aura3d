/**
 * three.js `DataTexture` parity: `texture.data({ data })` keeps the caller's
 * typed array by reference, so the canonical dynamic-texture loop
 * (mutate `data` in place -> `handle.needsUpdate = true`) re-uploads the NEW
 * bytes on both backends. Regression for Splat Turf, whose paint splat map was
 * written into its own array while the device kept re-uploading a construction
 * snapshot (paint never reached the GPU although coverage hit 100%).
 */

import { describe, expect, it } from "vitest";
import { texture } from "../../../packages/engine/src/agent-api/nodes/texture.js";
import { auraTextureRefTexture } from "../../../packages/engine/src/agent-api/nodes/texture.js";
import { WebGL2TextureRegistry } from "../../../packages/rendering/src/webgl2/TextureUpload";
import type { WebGL2DeviceHost } from "../../../packages/rendering/src/webgl2/DeviceHost";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";

function mockGl() {
  const uploads: { name: string; bytes: number[] }[] = [];
  const noop = () => undefined;
  const capture = (name: string, dataIndex: number) => (...params: unknown[]) => {
    const data = params[dataIndex] as ArrayBufferView | null | undefined;
    if (data && ArrayBuffer.isView(data)) uploads.push({ name, bytes: Array.from(new Uint8Array(data.buffer, data.byteOffset, data.byteLength)) });
  };
  const gl = {
    TEXTURE_2D: 0x0de1, TEXTURE_2D_ARRAY: 0x8c1a, TEXTURE_CUBE_MAP: 0x8513,
    RED: 0x1903, R8: 0x8229, R32UI: 0x8236, RED_INTEGER: 0x8d94, UNSIGNED_INT: 0x1405, TEXTURE_3D: 0x806f,
    RGBA32F: 0x8814, RGBA16F: 0x881a, RGBA8: 0x8058, RGBA: 0x1908, FLOAT: 0x1406, HALF_FLOAT: 0x140b, UNSIGNED_BYTE: 0x1401,
    NONE: 0, TEXTURE_BASE_LEVEL: 0x813c, TEXTURE_MAX_LEVEL: 0x813d, TEXTURE_MIN_FILTER: 0x2801, TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803, NEAREST: 0x2600, LINEAR: 0x2601, SRGB: 0x8c42, SRGB8_ALPHA8: 0x8c43,
    UNPACK_FLIP_Y_WEBGL: 0x9240, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241, UNPACK_COLORSPACE_CONVERSION_WEBGL: 0x9243,
    BROWSER_DEFAULT_WEBGL: 0x9244, SYNC_GPU_COMMANDS_COMPLETE: 0x9117, ALREADY_SIGNALED: 0x911a, TIMEOUT_EXPIRED: 0x911b,
    CONDITION_SATISFIED: 0x911c,
    createTexture: () => ({}), deleteTexture: noop, fenceSync: () => ({}), clientWaitSync: () => 0x911b, deleteSync: noop,
    flush: noop, bindTexture: noop, pixelStorei: noop, texParameteri: noop, generateMipmap: noop, compressedTexImage2D: noop,
    texStorage2D: noop, texStorage3D: noop, texImage3D: noop, texSubImage3D: capture("texSubImage3D", 10),
    texImage2D: capture("texImage2D", 8),
    texSubImage2D: capture("texSubImage2D", 8),
    getExtension: () => null,
    getParameter: () => 4096
  };
  return { gl: gl as unknown as WebGL2RenderingContext, uploads };
}

function registryFor(gl: WebGL2RenderingContext) {
  const host = {
    gl, device: {}, stateCache: { invalidate: () => undefined }, counters: { releasedTextureHandles: 0 },
    textureBudgetPolicy: undefined, lifecycle: { readError: () => null }
  } as unknown as WebGL2DeviceHost;
  return new WebGL2TextureRegistry(host);
}

async function mockWebGpu() {
  const writes: number[][] = [];
  const destinations: unknown[] = [];
  const native = {
    lost: new Promise(() => undefined),
    queue: {
      submit() {}, writeBuffer() {},
      writeTexture(_destination: unknown, data: ArrayBufferView) {
        destinations.push(_destination);
        writes.push(Array.from(new Uint8Array(data.buffer, data.byteOffset, data.byteLength)));
      },
      onSubmittedWorkDone: () => Promise.resolve()
    },
    createBuffer: () => ({ destroy() {} }),
    createSampler: () => ({}), createShaderModule: () => ({}),
    createRenderPipeline: () => ({ getBindGroupLayout: (index: number) => ({ index }) }),
    createBindGroup: (group: unknown) => group,
    createCommandEncoder: () => ({ beginRenderPass: () => ({ setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, draw() {}, end() {} }), finish: () => ({}) }),
    createTexture(descriptor: object) {
      const created = { ...descriptor, destroy() {}, createView() { return { texture: created }; } };
      return created;
    },
    destroy() {}
  };
  const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => native as unknown as WebGPUDeviceLike } });
  return { device, writes, destinations };
}

/** A 2x2 RGBA8 map: transparent "base", then one texel painted saturated red, like a splat-map cell write. */
function paintedPixels(): { pixels: Uint8Array; paint(): void } {
  const pixels = new Uint8Array(2 * 2 * 4);
  for (let i = 0; i < pixels.length; i += 4) pixels.set([247, 244, 236, 0], i);
  return { pixels, paint: () => pixels.set([230, 20, 60, 255], 4) };
}

describe("texture.data in-place pixel updates reach the GPU (DataTexture parity)", () => {
  it("retains the caller's array so in-place writes are what the device uploads", () => {
    const { pixels, paint } = paintedPixels();
    const handle = texture.data({ width: 2, height: 2, data: pixels, colorSpace: "srgb" });
    const backing = auraTextureRefTexture(handle)!;
    paint();
    expect(Array.from(backing.getMipLevel(0)!.data as Uint8Array)).toEqual(Array.from(pixels));
  });

  it("WebGL2: mutate + needsUpdate re-uploads the painted bytes via texSubImage2D", () => {
    const { gl, uploads } = mockGl();
    const registry = registryFor(gl);
    const { pixels, paint } = paintedPixels();
    const handle = texture.data({ width: 2, height: 2, data: pixels, colorSpace: "srgb" });
    const backing = auraTextureRefTexture(handle)!;
    const glHandle = registry.getTextureHandle(backing);
    const firstUploads = uploads.length;
    expect(firstUploads).toBeGreaterThan(0);
    expect(uploads.at(-1)!.bytes.slice(4, 8)).toEqual([247, 244, 236, 0]);

    paint();
    handle.needsUpdate = true;
    expect(registry.getTextureHandle(backing)).toBe(glHandle);
    expect(uploads.length).toBe(firstUploads + 1);
    expect(uploads.at(-1)!.bytes.slice(4, 8)).toEqual([230, 20, 60, 255]);
    expect(handle.needsUpdate).toBe(false);
  });

  it("WebGPU: mutate + needsUpdate re-uploads the painted bytes via queue.writeTexture", async () => {
    const { device, writes } = await mockWebGpu();
    const { pixels, paint } = paintedPixels();
    const handle = texture.data({ width: 2, height: 2, data: pixels, colorSpace: "srgb" });
    const backing = auraTextureRefTexture(handle)!;
    const native = device.getNativeTexture(backing);
    const firstWrites = writes.length;
    expect(firstWrites).toBeGreaterThan(0);
    expect(writes.at(-1)!.slice(4, 8)).toEqual([247, 244, 236, 0]);

    paint();
    handle.needsUpdate = true;
    expect(device.getNativeTexture(backing)).toBe(native);
    expect(writes.length).toBe(firstWrites + 1);
    expect(writes.at(-1)!.slice(4, 8)).toEqual([230, 20, 60, 255]);
    expect(handle.needsUpdate).toBe(false);
  });
});

describe("resident mip revisions", () => {
  it("uploads 256 bytes independently on both devices and none on an unchanged bind", async () => {
    const { gl, uploads } = mockGl();
    const registry = registryFor(gl);
    const { device, writes, destinations } = await mockWebGpu();
    const heat = texture.data({ width: 64, height: 64, format: "r8", expand: false, data: new Uint8Array(4096) });
    const a = registry.getTextureHandle(heat.texture);
    const b = device.getNativeTexture(heat.texture);
    uploads.length = writes.length = 0;
    heat.updateMip(0, new Uint8Array(256).fill(55), { region: { x: 17, y: 5, width: 16, height: 16 } });
    for (let i = 0; i < 2; i++) {
      expect(registry.getTextureHandle(heat.texture)).toBe(a);
      expect(device.getNativeTexture(heat.texture)).toBe(b);
    }
    expect(uploads).toEqual([{ name: "texSubImage2D", bytes: Array(256).fill(55) }]);
    expect(writes).toEqual([Array(256).fill(55)]);
    expect(destinations.at(-1)).toMatchObject({ mipLevel: 0, origin: { x: 17, y: 5, z: 0 } });
    expect(heat.texture.getMipLevel(0)!.data.filter(v => v === 0)).toHaveLength(3840);
    heat.update(new Uint8Array(256).fill(22), { x: 0, y: 0, width: 16, height: 16 });
    device.getNativeTexture(heat.texture);
    registry.getTextureHandle(heat.texture);
    expect(writes.at(-1)).toEqual(Array(256).fill(22));
    expect(uploads.at(-1)?.bytes).toEqual(Array(256).fill(22));
  });

  it("keeps integer layers exact, separates disjoint edits and rejects bad batches atomically", async () => {
    const { device, writes, destinations } = await mockWebGpu();
    const handle = texture.dataArray({ width: 1, height: 1, depth: 3, format: "r32ui", wrapR: "mirror", data: new Uint32Array([0, 4000000000, 0]) });
    expect([handle.minFilter, handle.magFilter, handle.wrapR]).toEqual(["nearest", "nearest", "mirror"]);
    device.getNativeTexture(handle.texture);
    writes.length = 0;
    const first = { layer: 0, data: new Uint32Array([1]) };
    expect(() => handle.updateLayers([first, { ...first, layer: 3 }])).toThrow(/layer/);
    expect(handle.texture.revision).toBe(0);
    handle.updateLayers([first, { layer: 2, data: new Uint32Array([5]) }]);
    device.getNativeTexture(handle.texture);
    expect(destinations.slice(-2)).toMatchObject([{ origin: { z: 0 } }, { origin: { z: 2 } }]);
    expect(writes.map(data => data.length)).toEqual([4, 4]);
    expect(handle.texture.getMipLevel(0)!.data).toEqual(new Uint32Array([1, 4000000000, 5]));
    expect(() => { handle.colorSpace = "srgb"; }).toThrow(/linear/);
    expect(() => texture.dataArray({ width: 1, height: 1, depth: 1, format: "rgba8-srgb", colorSpace: "linear", data: new Uint8Array(4) })).toThrow(/srgb/);
  });

  it("sends a single integer volume texel to each queue and leaves mip one intact", async () => {
    const { gl, uploads } = mockGl();
    const registry = registryFor(gl);
    const { device, writes, destinations } = await mockWebGpu();
    const volume = texture.data3d({ width: 2, height: 2, depth: 2, format: "r32ui", wrapR: "repeat", mipmaps: [
      { width: 2, height: 2, depth: 2, data: new Uint32Array(8) },
      { width: 1, height: 1, depth: 1, data: new Uint32Array([8]) }
    ] });
    expect([volume.minFilter, volume.magFilter, volume.wrapR]).toEqual(["nearest", "nearest", "repeat"]);
    registry.getTextureHandle(volume.texture);
    device.getNativeTexture(volume.texture);
    uploads.length = writes.length = 0;
    volume.updateMip(0, new Uint32Array([4000000000]), { region: { x: 1, y: 0, z: 1, width: 1, height: 1, depth: 1 } });
    device.getNativeTexture(volume.texture);
    registry.getTextureHandle(volume.texture);
    const bytes = Array.from(new Uint8Array(new Uint32Array([4000000000]).buffer));
    expect(writes).toEqual([bytes]);
    expect(destinations.at(-1)).toMatchObject({ origin: { x: 1, y: 0, z: 1 } });
    expect(uploads).toEqual([{ name: "texSubImage3D", bytes }]);
    expect(volume.texture.getMipLevel(0)!.data).toEqual(new Uint32Array([0, 0, 0, 0, 0, 4000000000, 0, 0]));
    expect(volume.texture.getMipLevel(1)!.data).toEqual(new Uint32Array([8]));
  });

  it("merges overlapping changes and falls back after history eviction or a full mark", () => {
    const handle = texture.data({ width: 4, height: 1, format: "r8", expand: false, data: new Uint8Array(4) });
    const patch = (x: number, value: number) => handle.updateMip(0, new Uint8Array([value, value]), { region: { x, y: 0, width: 2, height: 1 } });
    patch(0, 1);
    patch(1, 2);
    expect(handle.texture.getMipPatches(0, 0)).toMatchObject([{ x: 0, width: 3, data: new Uint8Array([1, 2, 2]) }]);
    expect(handle.texture.getMipPatches(0, 1)).toMatchObject([{ x: 1, width: 2 }]);
    for (let i = 0; i < 64; i++) patch(1, i);
    expect(handle.texture.getMipPatches(0, 1)).toBeNull();
    expect(handle.texture.getMipPatches(0, 2)).toHaveLength(1);
    handle.needsUpdate = true;
    patch(1, 7);
    expect(handle.texture.getMipPatches(0, 66)).toBeNull();
  });

  it("re-expands padded R8 input on a dirty mark and rejects conflicting options", () => {
    const options = { width: 1, height: 2, bytesPerRow: 2, format: "r8" as const, data: new Uint8Array([22, 9, 32]) };
    const expanded = texture.data(options);
    const native = texture.data({ ...options, expand: false });
    options.data[0] = 55;
    expanded.needsUpdate = native.needsUpdate = true;
    expect(expanded.texture.getMipLevel(0)!.data).toEqual(new Uint8Array([55, 55, 55, 255, 32, 32, 32, 255]));
    expect(native.texture.getMipLevel(0)!.data).toEqual(new Uint8Array([55, 32]));
    expect(() => texture.data({ ...options, format: "rgb8", expand: false })).toThrow(/expand/);
    expect(() => texture.data({ ...options, format: "r32ui", expand: true })).toThrow(/expand/);
    expect(() => texture.data({ ...options, bytesPerRow: 0 })).toThrow(/bytesPerRow/);
  });
});
