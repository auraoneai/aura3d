/**
 * three.js r187 parity (s11): forcing a context loss and its restoration on the public renderer
 * (three's `forceContextLoss` / `forceContextRestore`), on both back ends.
 */
import { describe, expect, it } from "vitest";
import { Renderer, RenderDeviceError, WebGL2Device, createRenderDevice } from "../../../packages/rendering/src";
import { contextLossSupport, forceDeviceContextLoss, forceDeviceContextRestore } from "../../../packages/rendering/src/renderer/ContextLossControl";
import { createProofWebGPU } from "./webgpu-rtt-mock";

/** A WebGL2 double whose WEBGL_lose_context extension dispatches the same canvas events a browser does. */
function webglDevice(options: { readonly loseContext?: boolean } = {}) {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const dispatch = (type: string): { defaultPrevented: boolean } => {
    const event = { type, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    for (const listener of [...(listeners.get(type) ?? [])]) listener(event);
    return event;
  };
  const calls: string[] = [];
  let lost = false;
  const extension = {
    loseContext() { calls.push("loseContext"); lost = true; dispatch("webglcontextlost"); },
    restoreContext() { calls.push("restoreContext"); lost = false; dispatch("webglcontextrestored"); }
  };
  const constants = new Map<string, number>();
  const constant = (name: string): number => constants.get(name) ?? (constants.set(name, 0x10000 + constants.size), constants.get(name)!);
  let nextId = 1;
  const overrides: Record<string, unknown> = {
    NO_ERROR: 0, NONE: 0,
    getError: () => 0,
    isContextLost: () => lost,
    getExtension: (name: string) => (name === "WEBGL_lose_context" && options.loseContext !== false ? extension : null),
    getParameter: (pname: number) => (pname === constant("ACTIVE_TEXTURE") ? constant("TEXTURE0") : null),
    checkFramebufferStatus: () => constant("FRAMEBUFFER_COMPLETE")
  };
  const gl = new Proxy({}, {
    get(_target, property) {
      const name = String(property);
      if (name in overrides) return overrides[name];
      if (/^[A-Z0-9_]+$/.test(name)) return constant(name);
      if (name.startsWith("create")) return () => ({ id: nextId++ });
      return () => undefined;
    }
  }) as unknown as WebGL2RenderingContext;
  const canvas = {
    getContext: (type: string) => (type === "webgl2" ? gl : null),
    addEventListener(type: string, listener: (event: unknown) => void) { (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(listener); },
    removeEventListener(type: string, listener: (event: unknown) => void) { listeners.get(type)?.delete(listener); }
  } as unknown as HTMLCanvasElement;
  return { device: WebGL2Device.create({ canvas }), calls, dispatch, loseNatively: () => { lost = true; dispatch("webglcontextlost"); }, restoreNatively: () => { lost = false; dispatch("webglcontextrestored"); } };
}

describe("forced context loss and restore: WebGL2", () => {
  it("loses the context through WEBGL_lose_context, notifies listeners, and restores it", () => {
    const { device, calls } = webglDevice();
    const events: string[] = [];
    device.onDeviceLost(() => events.push("lost"));
    device.onDeviceRestored(() => events.push("restored"));
    expect(contextLossSupport(device)).toEqual({ loss: true, restore: true, method: "WEBGL_lose_context" });

    expect(forceDeviceContextLoss(device)).toBe(true);
    expect(calls).toEqual(["loseContext"]);
    expect(events).toEqual(["lost"]);
    expect(device.isDeviceLost()).toBe(true);
    // Losing an already lost context does nothing and reports that.
    expect(forceDeviceContextLoss(device)).toBe(false);
    expect(calls).toEqual(["loseContext"]);

    expect(forceDeviceContextRestore(device)).toBe(true);
    expect(calls).toEqual(["loseContext", "restoreContext"]);
    expect(events).toEqual(["lost", "restored"]);
    expect(device.isDeviceLost()).toBe(false);
    // Restoring a live context does nothing and reports that.
    expect(forceDeviceContextRestore(device)).toBe(false);
    // The cycle can be repeated.
    expect(forceDeviceContextLoss(device)).toBe(true);
    expect(forceDeviceContextRestore(device)).toBe(true);
    expect(events).toEqual(["lost", "restored", "lost", "restored"]);
  });

  it("refuses to restore a loss it did not cause: the browser restores a real loss on its own schedule", () => {
    const { device, calls, loseNatively, restoreNatively } = webglDevice();
    loseNatively();
    expect(device.isDeviceLost()).toBe(true);
    expect(() => forceDeviceContextRestore(device)).toThrowError(expect.objectContaining({ code: "CONTEXT_RESTORE_NOT_FORCED" }));
    expect(calls).toEqual([]);
    restoreNatively();
    expect(device.isDeviceLost()).toBe(false);
  });

  it("reports a device without the extension as unsupported, with typed codes", () => {
    const { device } = webglDevice({ loseContext: false });
    expect(contextLossSupport(device)).toEqual({ loss: false, restore: false, method: "none" });
    expect(() => forceDeviceContextLoss(device)).toThrowError(expect.objectContaining({ code: "CONTEXT_LOSS_UNSUPPORTED" }));
    expect(() => forceDeviceContextRestore(device)).toThrowError(expect.objectContaining({ code: "CONTEXT_RESTORE_UNSUPPORTED" }));
  });

  it("refuses a disposed device", () => {
    const { device } = webglDevice();
    device.dispose();
    expect(contextLossSupport(device)).toEqual({ loss: false, restore: false, method: "none" });
    expect(() => forceDeviceContextLoss(device)).toThrowError(expect.objectContaining({ code: "DISPOSED_RESOURCE" }));
    expect(() => forceDeviceContextRestore(device)).toThrowError(expect.objectContaining({ code: "DISPOSED_RESOURCE" }));
  });
});

describe("forced context loss: WebGPU", () => {
  async function webgpuDevice() {
    const mock = createProofWebGPU();
    let resolveLost!: (info: { reason: string; message: string }) => void;
    const native = mock.native as unknown as { lost: Promise<unknown>; destroy(): void };
    native.lost = new Promise((resolve) => { resolveLost = resolve; });
    const destroy = native.destroy.bind(native);
    native.destroy = () => { destroy(); resolveLost({ reason: "destroyed", message: "forced" }); };
    return { device: await createRenderDevice({ backend: "webgpu", webgpu: mock.webgpu }), mock };
  }

  it("destroys the owned device, which resolves GPUDevice.lost and notifies listeners; it cannot be restored", async () => {
    const { device, mock } = await webgpuDevice();
    let lost = 0;
    device.onDeviceLost!(() => { lost += 1; });
    expect(contextLossSupport(device)).toEqual({ loss: true, restore: false, method: "GPUDevice.destroy" });
    expect(forceDeviceContextLoss(device)).toBe(true);
    expect(mock.events).toContain("device-destroy");
    await Promise.resolve(); await Promise.resolve();
    expect(lost).toBe(1);
    expect(device.contextLost).toBe(true);
    expect(forceDeviceContextLoss(device)).toBe(false);
    expect(contextLossSupport(device).loss).toBe(false);
    expect(() => forceDeviceContextRestore(device)).toThrowError(expect.objectContaining({ code: "CONTEXT_RESTORE_UNSUPPORTED" }));
    // The render device is lost, not disposed: its owner still disposes it.
    expect(device.disposed).toBe(false);
    device.dispose();
  });

  it("leaves a caller-owned native device alone", async () => {
    const mock = createProofWebGPU();
    const device = await createRenderDevice({ backend: "webgpu", webgpu: mock.webgpu });
    // An owner flag of false is how the device is told the native device belongs to the caller.
    (device as unknown as { options: { ownsDevice?: boolean } }).options.ownsDevice = false;
    expect(contextLossSupport(device)).toEqual({ loss: false, restore: false, method: "none" });
    expect(() => forceDeviceContextLoss(device)).toThrowError(expect.objectContaining({ code: "CONTEXT_LOSS_UNSUPPORTED" }));
    expect(mock.events).not.toContain("device-destroy");
  });
});

describe("Renderer.forceContextLoss / forceContextRestore / contextLossSupport", () => {
  it("delegates to its device and reports a device that cannot lose its context", async () => {
    const renderer = await Renderer.create({ backend: "mock" });
    expect(renderer.contextLossSupport()).toEqual({ loss: false, restore: false, method: "none" });
    expect(() => renderer.forceContextLoss()).toThrowError(RenderDeviceError);
    expect(() => renderer.forceContextLoss()).toThrowError(expect.objectContaining({ code: "CONTEXT_LOSS_UNSUPPORTED" }));
    expect(() => renderer.forceContextRestore()).toThrowError(expect.objectContaining({ code: "CONTEXT_RESTORE_UNSUPPORTED" }));
    renderer.dispose();
  });
});
