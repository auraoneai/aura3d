import { afterEach, describe, expect, it, vi } from "vitest";
import { texture } from "../../../packages/engine/src/agent-api/nodes/texture.js";
import { material } from "../../../packages/engine/src/agent-api/nodes/material.js";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice.js";
import { TextureBinding } from "../../../packages/rendering/src/TextureBinding.js";

afterEach(() => vi.unstubAllGlobals());

describe("WP08 generated and live texture inputs", () => {
  it("filters deterministic tangent normals across odd mip sizes and binds car paint", () => {
    const options = { seed: 42, size: 31, density: 0.7, normalStrength: 2 };
    const handle = texture.flakes(options);
    const levels = handle.texture.mipLevels;
    expect(levels.map(level => level.width)).toEqual([31, 15, 7, 3, 1]);
    expect(texture.flakes(options).texture.mipLevels).toEqual(levels);
    expect(texture.flakes({ ...options, seed: 4 }).texture.mipLevels).not.toEqual(levels);
    for (const { data } of levels) for (let i = 0; i < data.length; i += 4) {
      const length = Math.hypot(data[i]! - 127.5, data[i+1]! - 127.5, data[i+2]! - 127.5) / 127.5;
      expect(Math.abs(length - 1)).toBeLessThan(0.01);
    }
    for (const { data } of texture.flakes({ size: 9, density: 0 }).texture.mipLevels) {
      expect(data.every((v, i) => v === (i % 4 < 2 ? 128 : 255))).toBe(true);
    }
    expect(() => texture.flakes({ size: 100000 })).toThrow();
    expect(material.carPaint({ flakes: options }).normal).toMatchObject({ texture: { mipLevels: levels } });
    expect(material.carPaint({ flakes: options, normal: handle }).normal).toBe(handle);
  });

  it("stages display-oriented sRGB images and retires owned frames once", () => {
    const context = { drawImage: vi.fn() };
    const getContext = vi.fn(() => context);
    vi.stubGlobal("OffscreenCanvas", class {
      getContext = getContext;
      constructor(public width: number, public height: number) {}
    });
    const frame = (timestamp: number) => ({ timestamp, displayWidth: timestamp, displayHeight: 4, close: vi.fn() }) as unknown as VideoFrame;
    const a = frame(4), b = frame(6), c = frame(8), d = frame(10);
    const handle = texture.videoFrame({ frame: a, ownership: "close", flipY: false });
    expect(getContext).toHaveBeenCalledWith("2d", { colorSpace: "srgb" });
    expect(context.drawImage).toHaveBeenCalledWith(a, 0, 0, 4, 4);
    expect(a.close).not.toHaveBeenCalled();
    handle.texture.acknowledgeUpload();
    handle.texture.acknowledgeUpload();
    expect(a.close).toHaveBeenCalledTimes(1);
    handle.setFrame(b, "borrow");
    expect([handle.timestamp, handle.displayWidth, handle.displayHeight, handle.flipY]).toEqual([6,6,4,false]);
    handle.setFrame(c);
    handle.setFrame(d);
    expect(c.close).toHaveBeenCalledTimes(1);
    expect(b.close).not.toHaveBeenCalled();
    handle.dispose();
    handle.dispose();
    expect(d.close).toHaveBeenCalledTimes(1);
    expect(() => handle.setFrame(b)).toThrow();
  });

  it("keeps an owned frame across upload failure and releases only on device acknowledgement", async () => {
    vi.stubGlobal("OffscreenCanvas", class {
      constructor(public width: number, public height: number) {}
      getContext() { return { drawImage() {} }; }
    });
    const frame = { timestamp: 0, displayWidth: 4, displayHeight: 8, close: vi.fn() } as unknown as VideoFrame;
    const copy = vi.fn().mockImplementationOnce(() => { throw new Error("copy failed"); });
    const gpu: WebGPUDeviceLike = {
      queue: { writeBuffer() {}, submit() {}, onSubmittedWorkDone: async () => {}, copyExternalImageToTexture: copy },
      createBuffer({ size, usage }) { return { size, usage, destroy() {} }; },
      createTexture() { return { createView: () => ({}), destroy() {} }; },
      destroy() {}
    };
    const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => gpu }, device: gpu });
    const handle = texture.videoFrame({ frame, ownership: "close" });
    try {
      expect(() => device.getNativeTexture(handle.texture)).toThrow(/copy failed/);
      expect(frame.close).not.toHaveBeenCalled();
      device.getNativeTexture(handle.texture);
      device.getNativeTexture(handle.texture);
      expect(copy).toHaveBeenCalledTimes(2);
      expect(copy.mock.calls[1]![2]).toMatchObject({ width: 4, height: 8 });
      expect(frame.close).toHaveBeenCalledTimes(1);
      const second = { ...frame, timestamp: 1, displayWidth: 8, close: vi.fn() } as VideoFrame;
      handle.setFrame(second);
      device.getNativeTexture(handle.texture);
      expect(copy.mock.calls[2]![2]).toMatchObject({ width: 8, height: 8 });
      expect(second.close).toHaveBeenCalledTimes(1);
    } finally {
      handle.dispose();
      device.dispose();
    }
  });

  it("listens for element paint, and detaches on removal or explicit disposal", () => {
    expect(() => texture.element({ element: { parentElement: null } as HTMLElement })).toThrow(/drawElementImage/);
    const disconnect = vi.fn(), drawElementImage = vi.fn();
    let mutation!: () => void;
    vi.stubGlobal("MutationObserver", class {
      constructor(callback: () => void) { mutation = callback; }
      observe() {}
      disconnect = disconnect;
    });
    const canvas = Object.assign(new EventTarget(), {
      width: 10, height: 10, isConnected: true, hasAttribute: () => true,
      requestPaint(this: EventTarget) { this.dispatchEvent(new Event("paint")); },
      getContext: () => ({ drawElementImage, clearRect() {} })
    });
    const element = { parentElement: canvas, textContent: "a" };
    const handle = texture.element({ element: element as unknown as HTMLElement });
    const revision = handle.texture.revision;
    for (const text of ["b", "c"]) {
      element.textContent = text;
      canvas.requestPaint();
    }
    expect(handle.texture.revision).toBe(revision + 2);
    canvas.isConnected = false;
    mutation();
    expect(handle.texture.disposed).toBe(true);
    canvas.requestPaint();
    expect(drawElementImage).toHaveBeenCalledTimes(3);
    expect(disconnect).toHaveBeenCalledTimes(1);
    canvas.isConnected = true;
    texture.element({ element: element as unknown as HTMLElement }).dispose();
    canvas.requestPaint();
    expect(drawElementImage).toHaveBeenCalledTimes(4);
    expect(disconnect).toHaveBeenCalledTimes(2);
  });

  it("coalesces presented video frames and cancels the live subscription on release", () => {
    const callbacks: VideoFrameRequestCallback[] = [];
    const video = {
      videoWidth: 2, videoHeight: 2, currentTime: 0, readyState: 4,
      requestVideoFrameCallback: vi.fn((fn: VideoFrameRequestCallback) => callbacks.push(fn) - 1),
      cancelVideoFrameCallback: vi.fn()
    };
    const handle = texture.video({ video });
    const backing = handle.texture;
    const poll = backing.pollContentRevision!;
    const initial = backing.revision;
    video.currentTime++;
    poll();
    expect(backing.revision).toBe(initial);
    const present = (n: number) => callbacks[n]!(0, { presentedFrames: n + 1 } as VideoFrameCallbackMetadata);
    present(0);
    present(1);
    poll();
    poll();
    expect(backing.revision).toBe(initial + 1);
    present(2);
    poll();
    expect(backing.revision).toBe(initial + 2);
    handle.dispose();
    expect(video.cancelVideoFrameCallback).toHaveBeenCalledWith(3);
    present(3);
    poll();
    expect(callbacks).toHaveLength(4);
    expect(backing.revision).toBe(initial + 2);
    expect(backing.source).toBeNull();
  });

  it("polls for available frames when video registration fails and ignores buffered readiness changes", () => {
    const video = {
      videoWidth: 1, videoHeight: 1, currentTime: 0, readyState: 1,
      requestVideoFrameCallback() { throw new Error("unsupported"); },
      cancelVideoFrameCallback: vi.fn()
    };
    const handle = texture.video({ video });
    const poll = handle.texture.pollContentRevision!;
    const initial = handle.texture.revision;
    poll();
    expect(handle.texture.revision).toBe(initial);
    video.readyState = 2;
    poll();
    video.readyState = 4;
    poll();
    expect(handle.texture.revision).toBe(initial + 1);
    video.currentTime = 1;
    poll();
    expect(handle.texture.revision).toBe(initial + 2);
    handle.dispose();
    expect(video.cancelVideoFrameCallback).not.toHaveBeenCalled();
  });

  it("borrows a native view, validates each generation, and imports video per call", async () => {
    const copy = vi.fn(), submit = vi.fn(), destroy = vi.fn(), importExternalTexture = vi.fn(() => ({}));
    const producerDevice: WebGPUDeviceLike = {
      queue: { writeBuffer() {}, submit, onSubmittedWorkDone: async () => {}, copyExternalImageToTexture: copy },
      createBuffer({ size, usage }) { return { size, usage, destroy() {} }; },
      createSampler() { return {}; }, importExternalTexture, destroy() {}
    };
    const create = () => WebGPUDevice.create({ adapter: { requestDevice: async () => producerDevice }, device: producerDevice });
    const device = await create(), other = await create();
    const view = { color: 1 };
    const native = { width: 8, height: 8, format: "rgba8unorm", sampleCount: 1, mipLevelCount: 1, dimension: "2d",
      depthOrArrayLayers: 1, usage: 4, createView: () => view, destroy };
    let generation = device.generation;
    const options = { device, producerDevice, native, generation, currentGeneration: () => generation };
    try {
      expect(() => texture.external({ ...options, producerDevice: {} })).toThrow(/Foreign/);
      expect(() => texture.external({ ...options, native: { ...native, usage: 2 } })).toThrow(/sampleable/);
      expect(() => texture.external({ ...options, generation: generation + 1 })).toThrow(/Stale/);
      let producerGeneration = generation;
      const rotating = { ...native, createView() { producerGeneration++; return view; } };
      expect(() => texture.external({ ...options, native: rotating, currentGeneration: () => producerGeneration })).toThrow(/Stale/);
      expect(() => device.resourceInterop.assertUsable(rotating)).toThrow();
      const sibling = texture.external(options);
      const handle = texture.external(options);
      sibling.dispose();
      expect(device.getNativeTexture(handle.texture)).toBe(native);
      const binding = new TextureBinding({ texture: handle.texture, name: "test" });
      const sample = () => device["createNativeSampledTextureBinding"](binding)?.view;
      expect(sample()).toBe(view);
      view.color = 42;
      expect(sample()).toEqual({ color: 42 });
      expect(device.getNativeTexture(handle.texture)).toBe(native);
      expect(() => other.getNativeTexture(handle.texture)).toThrow(/Foreign/);
      expect(() => device.resourceInterop.submit([], [{ resource: native, mode: "write" }])).toThrow(/READ_ONLY/);
      expect(copy).not.toHaveBeenCalled();
      expect(submit).not.toHaveBeenCalled();
      generation++;
      expect(sample).toThrow(/Stale/);
      handle.dispose();
      expect(() => device.resourceInterop.assertUsable(native)).toThrow();
      const video = {} as HTMLVideoElement;
      expect(device.importExternalTexture(video)).not.toBe(device.importExternalTexture(video));
      expect(importExternalTexture).toHaveBeenCalledTimes(2);
    } finally {
      other.dispose();
      device.dispose();
    }
    expect(destroy).not.toHaveBeenCalled();
  });
});
