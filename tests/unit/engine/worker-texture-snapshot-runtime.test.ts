/**
 * Row 41: CPU-backed texture snapshots through the worker renderer with the
 * real default worker renderer factory (scene compiler + production Renderer
 * on a command-validating mock device), not a stub renderer. Messages cross a
 * structuredClone port as they do between a page and a module worker. The
 * drawn material must sample a worker-owned texture with the snapshot pixels.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAuraApp, material, primitives, scene, camera, lights } from "../../../packages/engine/src/public/index.js";
import { texture, TextureHandle } from "../../../packages/engine/src/agent-api/nodes/texture.js";
import { createWorkerRenderer, installWorkerRenderer } from "../../../packages/engine/src/agent-api/app/workerRuntime.js";
import type { AuraWorkerEndpoint, AuraWorkerHostEndpoint, AuraWorkerRequest, AuraWorkerResponse } from "../../../packages/engine/src/agent-api/app/workerProtocol.js";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice.js";
import { Renderer } from "../../../packages/rendering/src/Renderer.js";
import { TextureBinding } from "../../../packages/rendering/src/TextureBinding.js";

class FakeOffscreenCanvas {
  constructor(public width: number, public height: number) {}
  getContext() { return null; }
  addEventListener() {}
  removeEventListener() {}
}
class Canvas {
  width = 64; height = 32;
  transferControlToOffscreen(): OffscreenCanvas { return new FakeOffscreenCanvas(this.width, this.height) as unknown as OffscreenCanvas; }
}
class Port {
  peer?: Port;
  readonly listeners = new Map<string, Set<(event: any) => void>>();
  terminated = 0;
  postMessage(message: any, transfer: Transferable[] = []): void {
    // The offscreen canvas is the only transferable that cannot be cloned in Node; everything else is cloned for real.
    const canvas = message?.canvas;
    const cloned = canvas ? { ...structuredClone({ ...message, canvas: undefined }, { transfer: transfer.filter((t) => t !== canvas) }), canvas }
      : structuredClone(message, { transfer });
    queueMicrotask(() => { if (!this.terminated) for (const l of [...(this.peer?.listeners.get("message") ?? [])]) l({ data: cloned }); });
  }
  addEventListener(type: string, listener: (event: any) => void): void {
    const list = this.listeners.get(type) ?? new Set(); list.add(listener); this.listeners.set(type, list);
  }
  removeEventListener(type: string, listener: (event: any) => void): void { this.listeners.get(type)?.delete(listener); }
  terminate(): void { this.terminated++; }
}

// A worker realm has OffscreenCanvas; the core app mounts on nothing else there.
beforeEach(() => { vi.stubGlobal("OffscreenCanvas", FakeOffscreenCanvas); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** An HTML canvas as createAuraApp sees it, with a spied transferControlToOffscreen. */
class HostCanvas extends Canvas {
  clientWidth = 64; clientHeight = 32;
  style: Record<string, string> = {}; dataset: Record<string, string> = {}; parentElement = null;
  readonly offscreen = super.transferControlToOffscreen();
  readonly transfer = vi.fn(() => this.offscreen);
  override transferControlToOffscreen(): OffscreenCanvas { return this.transfer(); }
  getBoundingClientRect() { return { left: 0, top: 0, width: 64, height: 32 }; }
  hasAttribute() { return false; }
  getContext() { return null; }
  addEventListener() {}
  removeEventListener() {}
}

function mockDevices() {
  const devices: MockRenderDevice[] = [];
  const create = Renderer.create.bind(Renderer);
  vi.spyOn(Renderer, "create").mockImplementation(async (options) => {
    const renderer = await create({ ...options, canvas: undefined, backend: "mock", requiredFeatures: [] });
    const device = renderer.device as MockRenderDevice;
    Object.defineProperty(device, "kind", { value: "webgl2" });
    Object.defineProperty(device, "info", { value: { ...device.info, capabilities: [...(device.info.capabilities ?? []), "hdr-render-targets"] } });
    devices.push(device);
    return renderer;
  });
  return devices;
}

function checker(): TextureHandle {
  const size = 8, data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const on = ((x >> 1) + (y >> 1)) % 2 === 0, i = (y * size + x) * 4;
    data.set(on ? [250, 40, 30, 255] : [20, 30, 220, 255], i);
  }
  return texture.data({ width: size, height: size, data });
}

function boundTextures(device: MockRenderDevice) {
  const seen: { width: number; height: number; format: string; first: number[] }[] = [];
  for (const command of device.drawCommands) {
    for (const value of command.uniforms?.values?.() ?? []) {
      if (!(value instanceof TextureBinding)) continue;
      const tex = value.texture as unknown as { width: number; height: number; format: string; getMipLevel?(i: number): { data: ArrayBufferView } | null; label?: string };
      const level = tex?.getMipLevel?.(0);
      if (!level) continue;
      seen.push({ width: tex!.width, height: tex!.height, format: tex!.format, first: [...new Uint8Array(level.data.buffer, level.data.byteOffset, 4)] });
    }
  }
  return seen;
}

describe("worker texture snapshots with the default worker renderer", () => {
  it("draws a primitive whose material samples the snapshot pixels in the worker", async () => {
    const devices = mockDevices();
    const host = new Port(), remote = new Port(); host.peer = remote; remote.peer = host;
    const stop = installWorkerRenderer(remote as unknown as AuraWorkerEndpoint<AuraWorkerRequest, AuraWorkerResponse>);
    const handle = checker();
    // rgba16f half-float 1.0 (0x3c00) everywhere: an HDR data texture crossing the worker boundary as raw bytes.
    const hdr = texture.data({ width: 4, height: 1, data: new Uint16Array(16).fill(0x3c00), format: "rgba16f", colorSpace: "linear" });
    const snapshot = scene()
      .add(lights.sun({ elevationDeg: 45, azimuthDeg: 20, intensity: 2 }))
      .add(primitives.box({ name: "checker-box", material: material.pbr({ texture: handle } as never) }))
      .add(primitives.box({ name: "hdr-box", position: [1.5, 0, 0], material: material.pbr({ texture: hdr } as never) }))
      .camera(camera.perspective({ position: [0, 1, 3], target: [0, 0, 0] }))
      .toJSON();
    const app = createWorkerRenderer({ canvas: new Canvas() as unknown as HTMLCanvasElement, worker: host as unknown as AuraWorkerHostEndpoint,
      scene: snapshot, autoStart: false, bridgeEvents: false, size: { width: 64, height: 32, pixelRatio: 1 },
      flags: { qualityRebuild: { A3D_QR_POST: false, A3D_QR_CORE_OUTPUT: false } } as never });
    try {
      await app.ready;
      let found: ReturnType<typeof boundTextures> = [];
      for (let i = 0; i < 8 && !(found.some((t) => t.width === 8) && found.some((t) => t.width === 4 && t.height === 1)); i++) {
        await app.step(1 / 60);
        found = boundTextures(devices.at(-1)!);
      }
      const checkerBinding = found.find((t) => t.width === 8 && t.height === 8);
      expect(checkerBinding, JSON.stringify(found.slice(0, 6))).toBeDefined();
      expect(checkerBinding!.format).toBe("rgba8");
      expect(checkerBinding!.first).toEqual([250, 40, 30, 255]);
      const hdrBinding = found.find((t) => t.width === 4 && t.height === 1);
      expect(hdrBinding?.format).toBe("rgba16f");
      expect(hdrBinding?.first).toEqual([0x00, 0x3c, 0x00, 0x3c]);
      expect(app.backend).toBe("webgl2");
    } finally { await app.dispose(); await stop(); handle.dispose(); hdr.dispose(); }
  });

  it("createAuraApp({ worker }) transfers the canvas with transferControlToOffscreen and the worker presents the snapshot", async () => {
    vi.stubGlobal("HTMLCanvasElement", HostCanvas);
    vi.stubGlobal("window", { innerWidth: 64, innerHeight: 32, devicePixelRatio: 1, location: { search: "", href: "http://localhost/" }, addEventListener() {}, removeEventListener() {} });
    const devices = mockDevices();
    const host = new Port(), remote = new Port(); host.peer = remote; remote.peer = host;
    const sent: { type?: string; canvas?: unknown; transfer: Transferable[] }[] = [];
    const post = host.postMessage.bind(host);
    host.postMessage = (message: any, transfer: Transferable[] = []) => { sent.push({ type: message?.type, canvas: message?.canvas, transfer }); post(message, transfer); };
    const stop = installWorkerRenderer(remote as unknown as AuraWorkerEndpoint<AuraWorkerRequest, AuraWorkerResponse>);
    const handle = checker();
    const canvas = new HostCanvas();
    const app = createAuraApp(canvas as unknown as HTMLCanvasElement, {
      scene: scene().add(lights.sun({ elevationDeg: 45, azimuthDeg: 20, intensity: 2 }))
        .add(primitives.box({ name: "checker-box", material: material.pbr({ texture: handle } as never) }))
        .camera(camera.perspective({ position: [0, 1, 3], target: [0, 0, 0] })),
      autoStart: false, resize: false,
      qualityRebuild: { flags: { A3D_QR_POST: false, A3D_QR_CORE_OUTPUT: false } },
      worker: { createWorker: () => host as unknown as Worker, fallback: "error" }
    } as never);
    try {
      await app.ready();
      expect(app.execution?.active).toBe("worker");
      expect(canvas.transfer).toHaveBeenCalledTimes(1);
      const init = sent.find((message) => message.type === "init");
      expect(init?.canvas).toBe(canvas.offscreen);
      expect(init?.transfer).toContain(canvas.offscreen);
      await (app as unknown as { stepAsync(dt: number): Promise<unknown> }).stepAsync(1 / 60);
      const outcome = await app.readiness({ stage: "first-frame" });
      expect(outcome.state).toBe("ready");
      const found = boundTextures(devices.at(-1)!);
      expect(found.find((t) => t.width === 8 && t.height === 8)?.first).toEqual([250, 40, 30, 255]);
    } finally { app.dispose(); await stop(); handle.dispose(); }
  });
});
