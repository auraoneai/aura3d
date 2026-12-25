import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { camera, createAuraApp, lights, material, primitives, scene } from "../../../packages/engine/src/index.js";
import { installWorkerRenderer, workerPatchHolds } from "../../../packages/engine/src/agent-api/app/workerRuntime.js";
import { applyWorkerNodePatch, createWorkerNodeMirror } from "../../../packages/engine/src/agent-api/app/workerNodes.js";
import { collectWorkerPatchTransferables, packWorkerInstances, unpackWorkerInstances } from "../../../packages/engine/src/agent-api/app/workerPatch.js";
import { createProductionInstanceColors } from "../../../packages/engine/src/agent-api/compiler/primitives.js";
import { createAuraRuntimeNodeRegistry } from "../../../packages/engine/src/agent-api/app/runtimeNodes.js";
import { normalizeSceneSnapshot } from "../../../packages/engine/src/agent-api/sceneMath.js";
import { sprite } from "../../../packages/engine/src/agent-api/nodes/sprites.js";
import { instances } from "../../../packages/engine/src/agent-api/nodes/instances.js";
import { nodeHandleExtensionFor, registerNodeHandleExtension } from "../../../packages/engine/src/contracts/runtimeNodes.js";
import { instanceTransformsExtension } from "../../../packages/engine/src/agent-api/nodes/game/instanceTransforms.js";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags.js";
import type { AuraWorkerEndpoint, AuraWorkerRequest, AuraWorkerResponse } from "../../../packages/engine/src/agent-api/app/workerProtocol.js";
import type { AuraRuntimeNodeRegistry, AuraSceneSnapshot, WebGLSceneRenderer } from "../../../packages/engine/src/agent-api/nodes/types.js";

vi.mock("../../../packages/engine/src/agent-api/app/frameLoop.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../packages/engine/src/agent-api/app/frameLoop.js")>();
  return {
    ...actual,
    startProductionRender: (...args: any[]) => {
      const controller = { render: vi.fn(), renderAsync: vi.fn(async () => {}), dispose: vi.fn(), deviceLost: () => false, pause: vi.fn(), resume: vi.fn() };
      args[12].onRendererReady("webgl2", controller);
      args[12].onFirstFrame("webgl2");
      return Promise.resolve(controller);
    }
  };
});

class Target {
  readonly listeners = new Map<string, Set<(event: any) => void>>();
  addEventListener(type: string, listener: (event: any) => void) {
    const listeners = this.listeners.get(type) ?? new Set();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }
  removeEventListener(type: string, listener: (event: any) => void) { this.listeners.get(type)?.delete(listener); }
  emit(type: string, values: Record<string, unknown> = {}) {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener({ ...values, type });
  }
}

class Port extends Target {
  peer?: Port;
  sent: Array<AuraWorkerRequest | AuraWorkerResponse> = [];
  terminated = 0;
  postMessage(message: AuraWorkerRequest | AuraWorkerResponse) {
    this.sent.push(message);
    queueMicrotask(() => { if (!this.terminated) this.peer?.emit("message", { data: message }); });
  }
  terminate() { this.terminated += 1; }
}

class Canvas extends Target {
  width = 200;
  height = 100;
  clientWidth = 200;
  clientHeight = 100;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  parentElement = null;
  offscreen = { width: 200, height: 100, convertToBlob: vi.fn(async () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" })) };
  transferControlToOffscreen() { return this.offscreen as unknown as OffscreenCanvas; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 200, height: 100 }; }
  hasAttribute() { return true; }
  getContext() { return null; }
}

const boxScene = () => scene()
  .camera(camera.perspective({ position: [0, 0, 10], target: [0, 0, 0], fov: 50 }))
  .add(primitives.box({ name: "mover" }).runtime({ id: "mover" }))
  .add(primitives.box({ name: "other" }).position(30, 0, 0).runtime({ id: "other" }));

async function flush() { for (let i = 0; i < 40; i += 1) await Promise.resolve(); }

function workerFixture() {
  const host = new Port();
  const remote = new Port();
  host.peer = remote;
  remote.peer = host;
  const canvas = new Canvas();
  const mounted: { scene?: AuraSceneSnapshot; nodes?: AuraRuntimeNodeRegistry } = {};
  const render = vi.fn((_time: number) => 1);
  const stop = installWorkerRenderer(remote as unknown as AuraWorkerEndpoint<AuraWorkerRequest, AuraWorkerResponse>, {
    // A browser-shaped stand-in for the production renderer: it exposes the
    // registry it reads, the same contract the default factory uses.
    createRenderer: async (_canvas, snapshot) => {
      mounted.scene = snapshot;
      mounted.nodes = createAuraRuntimeNodeRegistry(snapshot);
      return {
        backend: "webgl2", diagnostics: {}, render, resize: vi.fn(), resetTemporalHistory: vi.fn(),
        deviceLost: () => false, viewProjection: () => new Float32Array(16), dispose: vi.fn(),
        runtimeNodes: mounted.nodes
      } as unknown as WebGLSceneRenderer;
    }
  });
  return { host, canvas, mounted, render, stop, createWorker: () => host as unknown as Worker };
}

beforeEach(() => {
  vi.stubGlobal("HTMLCanvasElement", Canvas);
  vi.stubGlobal("window", Object.assign(new Target(), { innerWidth: 200, innerHeight: 100, devicePixelRatio: 1, location: { search: "", href: "http://localhost/" } }));
});
afterEach(() => vi.unstubAllGlobals());

describe("worker node mirror (K1)", () => {
  it("applies writes locally, records replayable ops and coalesces absolute writes", () => {
    const mirror = createWorkerNodeMirror(normalizeSceneSnapshot(boxScene()));
    const node = mirror.nodes.require("mover");
    expect(node.setPosition(1, 2, 3)).toBe(node);
    node.translate(1, 0, 0);
    node.setPosition(4, 5, 6);
    node.visible = false;
    node.setMaterial({ color: "#ff0000" } as never);
    expect(node.position).toEqual([4, 5, 6]);
    expect(mirror.pending).toBe(4);
    expect(mirror.drain()).toEqual([
      { id: "mover", call: "translate", args: [1, 0, 0] },
      { id: "mover", call: "setPosition", args: [4, 5, 6] },
      { id: "mover", set: "visible", value: false },
      { id: "mover", call: "setMaterial", args: [{ color: "#ff0000" }] }
    ]);
    expect(mirror.pending).toBe(0);
  });

  it("replays sprite center and angle independently of three-axis rotation", () => {
    const snapshot = () => normalizeSceneSnapshot(scene().add(sprite({ runtime: { id: "marker" } })));
    const mirror = createWorkerNodeMirror(snapshot());
    const marker = mirror.nodes.require("marker");
    marker.setCenter(0, 0).setRotation(0.1).setCenter(0.25, 0.75).setRotation(0.5).setRotation(1, 2, 3);
    expect(() => marker.setCenter(2, 0)).toThrow(RangeError);
    const ops = structuredClone(mirror.drain());
    expect(ops).toHaveLength(3);
    const workerScene = snapshot();
    const registry = createAuraRuntimeNodeRegistry(workerScene);
    expect(applyWorkerNodePatch(registry, workerScene, ops)).toBe(3);
    expect(workerScene.nodes[0]).toMatchObject({ center: [0.25, 0.75], spriteRotation: 0.5 });
    expect(registry.require("marker").rotation).toEqual([1, 2, 3]);
    registry.dispose();
  });

  it("rejects effects that cannot be replayed in the worker", () => {
    const mirror = createWorkerNodeMirror(normalizeSceneSnapshot(boxScene()));
    const node = mirror.nodes.require("mover");
    expect(() => node.attach(mirror.nodes.require("other"))).toThrow(expect.objectContaining({ code: "worker-unsupported" }));
    expect(() => node.setUniform?.("u", (() => 1) as never)).toThrow(expect.objectContaining({ code: "worker-unsupported" }));
    expect(mirror.pending).toBe(0);
  });

  it("replays ops and camera specs on the worker registry", () => {
    const snapshot = normalizeSceneSnapshot(boxScene());
    const registry = createAuraRuntimeNodeRegistry(snapshot);
    const applied = applyWorkerNodePatch(registry, snapshot, [
      { id: "mover", call: "setPosition", args: [7, 8, 9] },
      { id: "mover", set: "rotation", value: [0, 1, 0] },
      { camera: { ...snapshot.camera, position: [1, 1, 1] } }
    ]);
    expect(applied).toBe(3);
    expect(registry.require("mover").position).toEqual([7, 8, 9]);
    expect(registry.require("mover").rotation).toEqual([0, 1, 0]);
    expect(snapshot.camera.position).toEqual([1, 1, 1]);
    expect(() => applyWorkerNodePatch(registry, snapshot, [
      { id: "missing", call: "setPosition", args: [0, 0, 0] },
      { id: "mover", call: "setPosition", args: [1, 2, 3] }
    ])).toThrow(expect.objectContaining({ code: "invalid-patch", severity: "recoverable" }));
    // The valid op after a bad one still ran.
    expect(registry.require("mover").position).toEqual([1, 2, 3]);
  });

  it("records and replays setInstanceTransforms (the extension finds its instanced node through the mirror scene)", () => {
    if (!nodeHandleExtensionFor("setInstanceTransforms")) registerNodeHandleExtension(instanceTransformsExtension);
    const flags = resolveQrFlags({ options: { A3D_QR_GAME: true } });
    const pooled = () => normalizeSceneSnapshot(scene().add(instances.box({ name: "pool", size: [1, 1, 1],
      transforms: [{ position: [0, -999, 0] }, { position: [0, -999, 0] }] }).runtime({ id: "pool" })));
    const mirror = createWorkerNodeMirror(pooled(), flags);
    const matrices = new Float32Array(32);
    matrices.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 4, 5, 1]);
    (mirror.nodes.require("pool") as unknown as { setInstanceTransforms(m: Float32Array, n: number): void }).setInstanceTransforms(matrices, 1);
    const ops = mirror.drain();
    expect(ops).toEqual([{ id: "pool", call: "setInstanceTransforms", args: [matrices, 1] }]);
    const workerScene = pooled();
    const registry = createAuraRuntimeNodeRegistry(workerScene, { flags, app: { scene: workerScene } as never });
    expect(applyWorkerNodePatch(registry, workerScene, ops)).toBe(1);
  });

  it("sends a crowd's setInstances as transferred numbers and gives the worker the same transforms and colours", () => {
    const pooled = () => normalizeSceneSnapshot(scene().add(instances.box({ name: "pool", size: [1, 1, 1],
      transforms: [{ position: [0, -999, 0] }, { position: [0, -999, 0] }] }).runtime({ id: "pool" })));
    const mirror = createWorkerNodeMirror(pooled());
    const transforms = [
      { position: [1.1, 2, 3], rotation: [0.1, 0, 0], scale: [1, 2, 1] },
      { position: [4, 5, 6], rotation: [0, 0.2, 0], scale: [0.5, 0.5, 0.5] }
    ] as { position: [number, number, number]; rotation: [number, number, number]; scale: [number, number, number] }[];
    const colors = ["#Ff8000", "#0a0b0c"];
    mirror.nodes.require("pool").setInstances!(transforms, colors);
    const ops = mirror.drain();
    // A later write on the page must not reach the queued patch.
    transforms[0]!.position[0] = 99;
    expect(collectWorkerPatchTransferables(ops)).toHaveLength(2);
    const workerScene = pooled();
    const registry = createAuraRuntimeNodeRegistry(workerScene);
    expect(applyWorkerNodePatch(registry, workerScene, structuredClone(ops))).toBe(1);
    const drawn = registry.require("pool").snapshot() as unknown as { instances: unknown; instanceColors: never };
    expect(drawn.instances).toMatchObject([{ position: [1.1, 2, 3], rotation: [0.1, 0, 0], scale: [1, 2, 1] }, { position: [4, 5, 6], rotation: [0, 0.2, 0], scale: [0.5, 0.5, 0.5] }]);
    expect(createProductionInstanceColors(drawn.instanceColors, 2)).toEqual(createProductionInstanceColors(colors, 2));
  });

  it("sends instance lists with other members or other colour forms as they are", () => {
    const full = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
    expect(packWorkerInstances([[{ ...full, quaternion: [0, 0, 0, 1] }]])).toBeUndefined();
    expect(packWorkerInstances([[{ position: [0, 0, 0] }]])).toBeUndefined();
    expect(packWorkerInstances([[{ ...full, scale: 2 }]])).toBeUndefined();
    expect(packWorkerInstances([[full], ["red"]])).toBeUndefined();
    expect(packWorkerInstances([[full], ["#fff"]])).toBeUndefined();
    expect(packWorkerInstances([[]])).toBeUndefined();
    expect(unpackWorkerInstances(packWorkerInstances([[full]])!)).toEqual([[full]]);
    const args = [[full], ["red"]];
    expect(unpackWorkerInstances(args)).toBe(args);
  });

  it("finds textures and uniform sets in patch arguments without copying them", () => {
    expect(workerPatchHolds([{ id: "a", call: "setInstances", args: [[{ position: [0, 0, 0] }], ["#fff"]] }])).toEqual({ textures: false, uniforms: false });
    expect(workerPatchHolds([{ id: "a", call: "setMaterial", args: [{ map: { kind: "aura-worker-texture-id", id: "t" } }] }])).toEqual({ textures: true, uniforms: false });
    expect(workerPatchHolds([{ id: "a", call: "setMaterial", args: [{ map: { kind: "aura-worker-cpu-texture/2", id: "t" } }] }]).textures).toBe(true);
    expect(workerPatchHolds([{ id: "a", call: "setMaterial", args: [{ workerUniforms: 3, uniforms: {} }] }])).toEqual({ textures: false, uniforms: true });
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(workerPatchHolds([loop])).toEqual({ textures: true, uniforms: true });
    expect(workerPatchHolds([new Map()])).toEqual({ textures: true, uniforms: true });
  });

  it("replays updateAttribute and keeps no undrained attribute writes on the host mirror", () => {
    const mirror = createWorkerNodeMirror(normalizeSceneSnapshot(boxScene()));
    const node = mirror.nodes.require("mover");
    node.updateAttribute!("position", { array: new Float32Array([0, 1, 0]), offset: 0 });
    const ops = mirror.drain();
    expect(ops).toEqual([{ id: "mover", call: "updateAttribute", args: ["position", { array: new Float32Array([0, 1, 0]), offset: 0 }] }]);
    expect((mirror.registry.require("mover") as unknown as { __parityL2AttributeUpdates?: unknown[] }).__parityL2AttributeUpdates).toEqual([]);
    const snapshot = normalizeSceneSnapshot(boxScene());
    const registry = createAuraRuntimeNodeRegistry(snapshot);
    expect(applyWorkerNodePatch(registry, snapshot, ops)).toBe(1);
    expect((registry.require("mover") as unknown as { __parityL2AttributeUpdates?: unknown[] }).__parityL2AttributeUpdates).toHaveLength(1);
  });

  it("sends a transform or visibility only when it differs from what the worker has", () => {
    const mirror = createWorkerNodeMirror(normalizeSceneSnapshot(boxScene()));
    const node = mirror.nodes.require("mover");
    const calls = (): string[] => mirror.drain().map((op) => (op as { call?: string; set?: string }).call ?? "other");
    const frame = (x: number): void => { node.setVisible(true); node.setPosition(x, 0, 0); node.setRotation(0, 0.5, 0); node.setScale(2); };
    frame(1);
    expect(calls()).toEqual(["setVisible", "setPosition", "setRotation", "setScale"]);
    frame(1);
    expect(mirror.pending).toBe(0);
    frame(2);
    expect(calls()).toEqual(["setPosition"]);
    expect(node.position).toEqual([2, 0, 0]);
    // Within one frame the last value counts, also when it returns to the one sent before.
    node.setPosition(3, 0, 0);
    node.setPosition(2, 0, 0);
    expect(mirror.drain()).toEqual([{ id: "mover", call: "setPosition", args: [2, 0, 0] }]);
    // A call that can move or show the node, a changed node list and a worker that lost its state start afresh.
    node.translate(1, 0, 0);
    frame(2);
    expect(calls()).toEqual(["translate", "setVisible", "setPosition", "setRotation", "setScale"]);
    mirror.nodes.remove!("other");
    frame(2);
    expect(calls()).toHaveLength(5);
    mirror.forgetSent();
    frame(2);
    expect(calls()).toHaveLength(4);
    // Changes of its look do not.
    node.setMaterial!(material.pbr({ color: "#ff0000" }));
    frame(2);
    expect(calls()).toEqual(["setMaterial"]);
  });

  it("repeats the transforms of nodes the worker moves itself", () => {
    const authored = scene().add(primitives.box({ name: "sword" }).runtime({ id: "sword" }))
      .add(lights.point({ name: "lamp" }).runtime({ id: "lamp" }));
    const mirror = createWorkerNodeMirror(normalizeSceneSnapshot(authored));
    const twice = (id: string): number => {
      for (let i = 0; i < 2; i += 1) mirror.nodes.require(id).setPosition(1, 2, 3);
      const first = mirror.drain().length;
      mirror.nodes.require(id).setPosition(1, 2, 3);
      return first + mirror.drain().length;
    };
    expect(twice("lamp")).toBe(2); // a running light blend
    expect(twice("sword")).toBe(1);
    (mirror.models.member("hero", "animation") as { attach(spec: object): unknown }).attach({ bone: "hand", target: "sword" });
    mirror.drain();
    expect(twice("sword")).toBe(2);
  });

  it("picks on the host against the mirror", () => {
    const mirror = createWorkerNodeMirror(normalizeSceneSnapshot(boxScene()));
    expect(mirror.pick(100, 50, { width: 200, height: 100 })).toMatchObject({ nodeId: "mover" });
    expect(mirror.pick(2, 2, { width: 200, height: 100 })).toBeUndefined();
    mirror.nodes.require("mover").setPosition(30, 0, 0);
    mirror.nodes.require("other").setPosition(0, 0, 0);
    expect(mirror.pick(100, 50, { width: 200, height: 100 })).toMatchObject({ nodeId: "other" });
    mirror.nodes.require("other").setVisible(false);
    expect(mirror.pick(100, 50, { width: 200, height: 100 })).toBeUndefined();
  });
});

describe("worker app node patches, host frames and picking (K1-K3)", () => {
  it("sends node changes as one patch that the worker applies before its next frame", async () => {
    const f = workerFixture();
    const app = createAuraApp(f.canvas as unknown as HTMLCanvasElement, {
      scene: boxScene(), autoStart: false, worker: { createWorker: f.createWorker }
    });
    await app.readyStrict();
    expect(app.execution?.active).toBe("worker");
    const node = app.nodes.require("mover");
    node.setPosition(2, 0, 0);
    node.setRotation(0, 0.5, 0);
    await app.stepAsync(1 / 60);
    const patches = f.host.sent.filter((message) => message.type === "patch");
    expect(patches).toHaveLength(1);
    const order = f.host.sent.map((message) => message.type);
    expect(order.indexOf("patch")).toBeLessThan(order.lastIndexOf("frame"));
    expect(f.mounted.nodes!.require("mover").position).toEqual([2, 0, 0]);
    expect(f.mounted.nodes!.require("mover").rotation).toEqual([0, 0.5, 0]);
    expect(f.render).toHaveBeenCalledTimes(1);
    // x = 2 at depth 10, fov 50, aspect 2 projects to about 121 css px.
    expect(app.pick!(121, 50)).toMatchObject({ nodeId: "mover" });
    expect(app.pick!(100, 50)).toBeUndefined();
    await app.disposeAsync();
    await f.stop();
  });

  it("runs onFrame callbacks on the host in step() and presents one coalesced worker frame", async () => {
    const f = workerFixture();
    const app = createAuraApp(f.canvas as unknown as HTMLCanvasElement, {
      scene: boxScene(), autoStart: false, worker: { createWorker: f.createWorker }
    });
    await app.readyStrict();
    const seen: number[] = [];
    app.onFrame((frame) => {
      seen.push(frame.dt);
      app.nodes.require("mover").translate(1, 0, 0);
    });
    app.step(0.1);
    app.step(0.1);
    app.step(0.1);
    expect(seen).toEqual([0.1, 0.1, 0.1]);
    expect(app.nodes.require("mover").position).toEqual([3, 0, 0]);
    await flush();
    await flush();
    expect(f.mounted.nodes!.require("mover").position).toEqual([3, 0, 0]);
    // Three steps, at most three worker frames, and no step's time is lost or drawn twice.
    const steps = (f.host.sent as { type: string; step?: { deltaSeconds: number; time: number } }[]).filter((message) => message.step).map((message) => message.step!);
    expect(steps.length).toBeGreaterThanOrEqual(1);
    expect(steps.reduce((sum, step) => sum + step.deltaSeconds, 0)).toBeCloseTo(0.3);
    expect(f.render).toHaveBeenCalled();
    expect(f.render.mock.calls.length).toBeLessThanOrEqual(3);
    expect(f.render.mock.calls.at(-1)![0]).toBeCloseTo(300);
    expect(app.evidence()).toBeTruthy();
    await app.disposeAsync();
    await f.stop();
  });

  describe("a game that steps itself", () => {
    const setup = async () => {
      const waiting = new Map<number, (time: number) => void>();
      let id = 0;
      vi.stubGlobal("requestAnimationFrame", (callback: (time: number) => void) => { waiting.set(++id, callback); return id; });
      vi.stubGlobal("cancelAnimationFrame", (handle: number) => { waiting.delete(handle); });
      const f = workerFixture();
      const app = createAuraApp(f.canvas as unknown as HTMLCanvasElement, { scene: boxScene(), autoStart: false, worker: { createWorker: f.createWorker } });
      await app.readyStrict();
      const refresh = async () => { const due = [...waiting.values()]; waiting.clear(); for (const callback of due) callback(0); await flush(); };
      f.render.mockClear();
      return { f, app, refresh, waiting, done: async () => { await app.disposeAsync(); await f.stop(); } };
    };

    it("is drawn in the worker's display callback, with all changes and all the time of its steps", async () => {
      const { f, app, refresh, done } = await setup();
      app.nodes.require("mover").setPosition(1, 0, 0);
      app.step(0.1);
      app.step(0.1);
      app.nodes.require("mover").setPosition(2, 0, 0);
      app.step(0.1);
      await flush();
      expect(f.render).not.toHaveBeenCalled();
      await refresh();
      expect(f.render).toHaveBeenCalledTimes(1);
      expect(f.render.mock.calls[0]![0]).toBeCloseTo(300);
      expect(f.mounted.nodes!.require("mover").position).toEqual([2, 0, 0]);
      expect(app.runtime.time).toBeCloseTo(0.3);
      await refresh();
      expect(f.render).toHaveBeenCalledTimes(1); // nothing more to draw
      app.step(0); // unchanged, and still one frame
      await flush();
      await refresh();
      expect(f.render).toHaveBeenCalledTimes(2);
      await done();
    });

    it("draws earlier steps before a stepAsync() that follows them", async () => {
      const { f, app, done } = await setup();
      app.step(0.25);
      await app.stepAsync(0.5);
      expect(f.render.mock.calls.map(([time]) => Math.round(time))).toEqual([250, 750]);
      expect(app.runtime.time).toBeCloseTo(0.75);
      await done();
    });

    it("is drawn after a scene swap, never during it, and in a hidden page without display callbacks", async () => {
      const { f, app, refresh, waiting, done } = await setup();
      app.step(0.1);
      const before = f.mounted.scene;
      app.setScene(boxScene());
      await vi.waitFor(async () => { await refresh(); expect(f.render.mock.calls.at(-1)?.[0]).toBeCloseTo(100); });
      await app.readyStrict();
      expect(f.mounted.scene).not.toBe(before);
      app.step(0.1);
      await flush();
      await refresh();
      expect(f.render.mock.calls.at(-1)![0]).toBeCloseTo(200);
      f.render.mockClear();
      app.step(0.1);
      await flush();
      expect(waiting.size).toBe(1);
      await vi.waitFor(() => expect(f.render).toHaveBeenCalledTimes(1));
      expect(waiting.size).toBe(0);
      await done();
    });
  });

  it("holds a frame back while an earlier one waits on a slow GPU, and never when frames are quick or the device changed", async () => {
    const run = async (gpuMs: number) => {
      const host = new Port();
      const remote = new Port();
      host.peer = remote;
      remote.peer = host;
      let now = 0;
      const frames: ((time: number) => void)[] = [];
      const waiting: { at: number; done: () => void }[] = [];
      const fence = { waitForSubmittedWork: () => new Promise<void>((done) => { waiting.push({ at: Math.max(now, waiting.at(-1)?.at ?? 0) + gpuMs, done }); }) };
      const aura = { device: fence as object };
      const clockSpy = vi.spyOn(performance, "now").mockImplementation(() => now);
      vi.stubGlobal("requestAnimationFrame", (callback: (time: number) => void) => frames.push(callback));
      vi.stubGlobal("cancelAnimationFrame", () => {});
      const render = vi.fn((_time: number) => 1);
      const stop = installWorkerRenderer(remote as unknown as AuraWorkerEndpoint<AuraWorkerRequest, AuraWorkerResponse>, {
        createRenderer: async () => ({
          backend: "webgpu", diagnostics: {}, render, resize: vi.fn(), resetTemporalHistory: vi.fn(), deviceLost: () => false,
          viewProjection: () => new Float32Array(16), dispose: vi.fn(), auraRenderer: aura
        }) as unknown as WebGLSceneRenderer
      });
      const app = createAuraApp(new Canvas() as unknown as HTMLCanvasElement, { scene: boxScene(), worker: { createWorker: () => host as unknown as Worker } });
      await app.readyStrict();
      // The page's own loop shares this queue; both ask once per refresh.
      const refresh = async () => {
        now += 16;
        while (waiting.length && waiting[0]!.at <= now) { waiting.shift()!.done(); await flush(); }
        for (const callback of frames.splice(0)) callback(now);
        await flush();
      };
      for (let i = 0; i < 60; i += 1) await refresh();
      const settled = render.mock.calls.length;
      const most = Math.max(waiting.length, 0);
      for (let i = 0; i < 60; i += 1) await refresh();
      const drawn = render.mock.calls.length - settled;
      aura.device = { waitForSubmittedWork: () => new Promise<void>(() => {}) };
      const before = render.mock.calls.length;
      await refresh();
      const afterSwap = render.mock.calls.length - before;
      for (let i = 0; i < 70; i += 1) await refresh();
      const later = render.mock.calls.length;
      for (let i = 0; i < 20; i += 1) await refresh();
      const unreported = render.mock.calls.length - later;
      await app.disposeAsync();
      await stop();
      clockSpy.mockRestore();
      return { drawn, most, afterSwap, unreported };
    };
    const slow = await run(40);
    expect(slow.most).toBeLessThanOrEqual(3); // unbounded without the hold
    expect(slow.drawn).toBeGreaterThanOrEqual(20); // the GPU's own rate, 60 * 16 / 40 = 24
    expect(slow.drawn).toBeLessThanOrEqual(26);
    expect(slow.afterSwap).toBe(1); // frames of the old device do not count against the new one
    expect(slow.unreported).toBe(20); // a device that never reports cannot stop the drawing
    expect((await run(10)).drawn).toBe(60);
  });

  it("keeps at most one host-loop patch in flight and coalesces the rest (backpressure)", async () => {
    const f = workerFixture();
    const app = createAuraApp(f.canvas as unknown as HTMLCanvasElement, {
      scene: boxScene(), autoStart: false, worker: { createWorker: f.createWorker }
    });
    await app.readyStrict();
    app.resume(); // a running worker presents on its own clock; step() only patches
    await flush();
    app.onFrame(({ frame }) => { app.nodes.require("mover").translate(1, 0, 0); app.nodes.require("other").setPosition(frame, 9, 9); });
    for (let i = 0; i < 5; i += 1) app.step(1 / 60);
    expect(f.host.sent.filter((message) => message.type === "patch")).toHaveLength(1);
    // No further frame runs: the coalesced ops still go out once the in-flight patch returns.
    await flush();
    await flush();
    const patches = f.host.sent.filter((message) => message.type === "patch") as unknown as Array<{ ops: unknown[] }>;
    expect(patches).toHaveLength(2);
    // The second patch carries the four coalesced frames: translates kept, setPosition merged.
    expect(patches[1]!.ops.filter((op) => (op as { call?: string }).call === "translate")).toHaveLength(4);
    expect(patches[1]!.ops.filter((op) => (op as { call?: string }).call === "setPosition")).toHaveLength(1);
    expect(f.mounted.nodes!.require("mover").position).toEqual([5, 0, 0]);
    expect(f.mounted.nodes!.require("other").position).toEqual([5, 9, 9]);
    await app.disposeAsync();
    await f.stop();
  });

  it("drops queued ops on scene replacement and patches the new scene afterwards", async () => {
    const f = workerFixture();
    const app = createAuraApp(f.canvas as unknown as HTMLCanvasElement, {
      scene: boxScene(), autoStart: false, worker: { createWorker: f.createWorker }
    });
    await app.readyStrict();
    const stale = app.nodes.require("mover");
    stale.setPosition(5, 5, 5);
    app.setScene(boxScene());
    await app.readyStrict();
    expect(() => stale.setPosition(6, 6, 6)).toThrow(/RUNTIME_NODE_RETIRED/);
    app.nodes.require("other").setPosition(1, 1, 1);
    await app.stepAsync(0);
    expect(f.mounted.nodes!.require("mover").position).toEqual([0, 0, 0]);
    expect(f.mounted.nodes!.require("other").position).toEqual([1, 1, 1]);
    await app.disposeAsync();
    await f.stop();
  });

  it("holds new-scene ops until the queued scene replacement reaches the worker", async () => {
    const f = workerFixture();
    const app = createAuraApp(f.canvas as unknown as HTMLCanvasElement, {
      scene: boxScene(), autoStart: false, worker: { createWorker: f.createWorker }
    });
    await app.readyStrict();
    app.setScene(boxScene());
    // Written before the replacement was posted (no await): must not land on the old registry.
    app.nodes.require("mover").setPosition(4, 0, 0);
    app.step(0);
    await app.stepAsync(0);
    const order = f.host.sent.map((message) => message.type);
    expect(order.lastIndexOf("scene")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("patch")).toBeGreaterThan(order.lastIndexOf("scene"));
    expect(order.indexOf("patch")).toBeLessThan(order.lastIndexOf("frame"));
    expect(f.mounted.nodes!.require("mover").position).toEqual([4, 0, 0]);
    expect(app.diagnostics().errors ?? []).toEqual([]);
    await app.disposeAsync();
    await f.stop();
  });

  it("honors fallback main-thread when a lab fragment carries no createWorker", () => {
    const canvas = new Canvas();
    const app = createAuraApp(canvas as unknown as HTMLCanvasElement, {
      scene: boxScene(), autoStart: false, worker: { fallback: "main-thread" } as never
    });
    expect(app.execution).toMatchObject({ requested: "worker", active: "main-thread", fallbackReason: expect.stringMatching(/^worker-unsupported/) });
    app.dispose();
  });
});
