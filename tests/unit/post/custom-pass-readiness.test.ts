import { afterEach, describe, expect, it, vi } from "vitest";
import {
  customPostPassProgramsSettled, notifyCustomPassDeviceChange, prepareCustomPostPassPrograms, registerCustomPassPreparer, trackCustomPassProgramCheck
} from "../../../packages/rendering/src/post/CustomPassReadiness";
import { prepareTranslatedCustomPasses, resolveTranslatedCustomPass } from "../../../packages/rendering/src/webgpu/WebGPUCustomPassTranslation";
import { registerPostPass, registeredPostPasses, type PostPassDescriptor } from "../../../packages/rendering/src/contracts/post";
import { effects } from "../../../packages/engine/src/agent-api/nodes/effects.composite.js";
import { Prd03PostSurface } from "../../../packages/engine/src/agent-api/postBridge";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { setRendererQrFlags } from "../../../packages/rendering/src/renderer/FrameGraph";

/*
 * three.js r187 parity (s10): a GLSL-only custom pass is skipped on WebGPU until its generated WGSL has been
 * checked. These tests cover the signal an app waits on (`app.post.whenReady()`, which `app.ready()` also awaits):
 * it resolves only after every running check settles, starts the checks itself, and does not hang on a device that
 * was disposed mid-check.
 */

const releases: Array<() => void> = [];
/** Every slow device of the current test: its checks are finished afterwards so none leaks into the next test. */
const slowDevices: Array<() => void> = [];
afterEach(async () => {
  for (const finish of slowDevices.splice(0)) finish();
  while (releases.length) releases.pop()!();
  setRendererQrFlags({ on: () => false, any: () => false } as never);
  await customPostPassProgramsSettled();
});

const GLSL = (tag: string): string => `void main() { outColor = texture(u_color, v_uv) * ${tag}; }`;
const settled = async (promise: Promise<void>): Promise<boolean> => {
  let done = false;
  void promise.then(() => { done = true; });
  for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
  return done;
};
/** A device whose compilation check resolves only when the test says so. */
function slowDevice() {
  const resolvers: Array<(info: { messages: readonly { type: string; message: string }[] }) => void> = [];
  const device = { createShaderModule: vi.fn(() => ({ getCompilationInfo: () => new Promise<{ messages: readonly { type: string; message: string }[] }>((resolve) => { resolvers.push(resolve); }) })) };
  const finish = (messages: readonly { type: string; message: string }[] = []): void => { for (const resolve of resolvers.splice(0)) resolve({ messages }); };
  slowDevices.push(() => finish());
  return { device, finish };
}
function pass(id: string, glsl: string, wgsl?: string): PostPassDescriptor {
  const descriptor = { id, owner: "prd03", flag: "A3D_QR_POST", space: "display", insertAt: "after-tonemap", inputs: ["color"], fragment: { glsl, ...(wgsl ? { wgsl } : {}) }, gpuOnly: true } as PostPassDescriptor;
  releases.push(registerPostPass(descriptor));
  return descriptor;
}

describe("custom pass readiness", () => {
  it("ignores checks for shader variants outside the selected chain", async () => {
    const { device, finish } = slowDevice();
    const glsl = GLSL("0.991");
    resolveTranslatedCustomPass(device, device, glsl, "ready.other");
    expect(await settled(customPostPassProgramsSettled(100, new Set([GLSL("0.992")])))).toBe(true);
    const waits = customPostPassProgramsSettled(100, new Set([glsl]));
    expect(await settled(waits)).toBe(false);
    finish();
    await waits;
  });

  it("resolves at once when no check is running", async () => {
    expect(await settled(customPostPassProgramsSettled())).toBe(true);
  });

  it("stays pending until every running check settles, including one that rejects", async () => {
    let resolveFirst!: () => void, rejectSecond!: (error: Error) => void;
    trackCustomPassProgramCheck(new Promise<void>((resolve) => { resolveFirst = resolve; }));
    trackCustomPassProgramCheck(new Promise<void>((_resolve, reject) => { rejectSecond = reject; }));
    const ready = customPostPassProgramsSettled();
    expect(await settled(ready)).toBe(false);
    resolveFirst();
    expect(await settled(ready)).toBe(false);
    rejectSecond(new Error("lost"));
    expect(await settled(ready)).toBe(true);
  });

  it("also waits for a check that starts while it is waiting", async () => {
    let resolveFirst!: () => void, resolveLate!: () => void;
    trackCustomPassProgramCheck(new Promise<void>((resolve) => { resolveFirst = resolve; }));
    const ready = customPostPassProgramsSettled();
    trackCustomPassProgramCheck(new Promise<void>((resolve) => { resolveLate = resolve; }));
    resolveFirst();
    expect(await settled(ready)).toBe(false);
    resolveLate();
    expect(await settled(ready)).toBe(true);
  });

  it("stops waiting for a device that is disposed while its check is in flight", async () => {
    let alive = true;
    trackCustomPassProgramCheck(new Promise<void>(() => undefined), () => alive);
    const ready = customPostPassProgramsSettled();
    expect(await settled(ready)).toBe(false);
    alive = false;
    notifyCustomPassDeviceChange();
    expect(await settled(ready)).toBe(true);
    // A later wait does not see the abandoned check either.
    expect(await settled(customPostPassProgramsSettled())).toBe(true);
  });

  it("gives up after the cap when a live device never settles its check, and does not reject", async () => {
    let finish!: () => void;
    trackCustomPassProgramCheck(new Promise<void>((resolve) => { finish = resolve; }));
    const started = Date.now();
    await customPostPassProgramsSettled(30);
    expect(Date.now() - started).toBeGreaterThanOrEqual(25);
    // The check is still tracked: a later wait without a short cap waits for it again.
    const ready = customPostPassProgramsSettled();
    expect(await settled(ready)).toBe(false);
    finish();
    expect(await settled(ready)).toBe(true);
  });

  it("asks every registered device to start its checks, and survives a device that throws", async () => {
    const calls: string[] = [];
    releases.push(registerCustomPassPreparer(() => { calls.push("a"); }));
    releases.push(registerCustomPassPreparer(() => { throw new Error("device gone"); }));
    const stop = registerCustomPassPreparer(() => { calls.push("removed"); });
    stop();
    prepareCustomPostPassPrograms();
    expect(calls).toEqual(["a"]);
    await customPostPassProgramsSettled();
    expect(calls).toEqual(["a", "a"]);
  });
});

describe("WebGPU program checks are started before the first frame that draws a pass", () => {
  it("prepareTranslatedCustomPasses checks both generated and authored WGSL once per module", () => {
    const { device } = slowDevice();
    const passes = [pass("ready.glsl-a", GLSL("0.11")), pass("ready.glsl-b", GLSL("0.12")), pass("ready.wgsl", GLSL("0.13"), "@fragment fn fs_main() -> @location(0) vec4<f32> { return vec4<f32>(1.0); }")];
    prepareTranslatedCustomPasses(device, passes);
    expect(device.createShaderModule).toHaveBeenCalledTimes(3);
    prepareTranslatedCustomPasses(device, passes);
    expect(device.createShaderModule).toHaveBeenCalledTimes(3);
  });

  it("a pass is pending until its check settles, and readiness resolves exactly then", async () => {
    const { device, finish } = slowDevice();
    const glsl = GLSL("0.21");
    releases.push(registerCustomPassPreparer(() => prepareTranslatedCustomPasses(device, registeredPostPasses())));
    pass("ready.pending", glsl);
    const ready = customPostPassProgramsSettled();
    expect(resolveTranslatedCustomPass(device, device, glsl, "ready.pending").status).toBe("pending");
    expect(await settled(ready)).toBe(false);
    finish();
    expect(await settled(ready)).toBe(true);
    expect(resolveTranslatedCustomPass(device, device, glsl, "ready.pending").status).toBe("ready");
  });

  it("readiness also resolves when the check reports a compile error; the pass is then reported as having no program", async () => {
    const { device, finish } = slowDevice();
    const glsl = GLSL("0.31");
    releases.push(registerCustomPassPreparer(() => prepareTranslatedCustomPasses(device, registeredPostPasses())));
    pass("ready.broken", glsl);
    const ready = customPostPassProgramsSettled();
    finish([{ type: "error", message: "bad" }]);
    expect(await settled(ready)).toBe(true);
    expect(resolveTranslatedCustomPass(device, device, glsl, "ready.broken").status).toBe("failed");
  });
});

describe("app.post.whenReady", () => {
  const flagsOn = (): void => setRendererQrFlags({ on: (name: string) => name === "A3D_QR_POST", any: () => false } as never);

  it("resolves at once for an app that added no pass", async () => {
    flagsOn();
    const { device } = slowDevice();
    // Another app's pass is still being checked; this app has none, so it does not wait.
    releases.push(registerCustomPassPreparer(() => prepareTranslatedCustomPasses(device, registeredPostPasses())));
    pass("ready.other-app", GLSL("0.41"));
    prepareCustomPostPassPrograms();
    expect(await settled(new Prd03PostSurface(resolveQrFlags({ options: ["post"] })).whenReady())).toBe(true);
  });

  it("addPostPass starts the pass's check, and whenReady waits for it", async () => {
    flagsOn();
    const { device, finish } = slowDevice();
    releases.push(registerCustomPassPreparer(() => prepareTranslatedCustomPasses(device, registeredPostPasses())));
    const surface = new Prd03PostSurface(resolveQrFlags({ options: ["post"] }));
    releases.push(surface.addPostPass(effects.shaderPass({ name: "s10-ready", glsl: GLSL("0.51") })));
    // Started by addPostPass itself: no frame has been drawn.
    expect(device.createShaderModule).toHaveBeenCalledTimes(1);
    const ready = surface.whenReady();
    for (let turn = 0; turn < 40; turn += 1) await Promise.resolve();
    expect(await settled(ready)).toBe(false);
    finish();
    await ready;
    expect(resolveTranslatedCustomPass(device, device, GLSL("0.51"), "prd03.custom.s10-ready").status).toBe("ready");
  });

  it("covers every pass of a chain", async () => {
    flagsOn();
    const { device, finish } = slowDevice();
    releases.push(registerCustomPassPreparer(() => prepareTranslatedCustomPasses(device, registeredPostPasses())));
    const surface = new Prd03PostSurface(resolveQrFlags({ options: ["post"] }));
    const chain = surface.addChain(effects.chain({ name: "s10-ready-chain", passes: [effects.shaderPass({ name: "a", glsl: GLSL("0.61") }), effects.shaderPass({ name: "b", glsl: GLSL("0.62") })] }));
    releases.push(() => chain.dispose());
    expect(device.createShaderModule).toHaveBeenCalledTimes(2);
    const ready = surface.whenReady();
    for (let turn = 0; turn < 40; turn += 1) await Promise.resolve();
    expect(await settled(ready)).toBe(false);
    finish();
    await ready;
  });
});
