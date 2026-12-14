import { afterEach, describe, expect, it, vi } from "vitest";
import "../../../packages/rendering/src/lanes/prd01.js";
import { Renderer, type RenderSource } from "../../../packages/rendering/src/Renderer.js";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core.js";
import { createWorkerRenderer, installWorkerRenderer } from "../../../packages/engine/src/agent-api/app/workerRuntime.js";
import { publishActorPose, type ActorPoseNode } from "../../../packages/engine/src/contracts/liveLines.js";
import type { AuraWorkerEndpoint, AuraWorkerHostEndpoint, AuraWorkerRequest, AuraWorkerResponse } from "../../../packages/engine/src/agent-api/app/workerProtocol.js";
import { realCompilerImpl, type MountSceneCompileContext } from "../../../packages/engine/src/agent-api/compiler/compileScene.js";
import { createSceneLabelLayer, worldLabelsFromSnapshot } from "../../../packages/engine/src/agent-api/compiler/labels.js";
import { createProductionRuntimePostprocess } from "../../../packages/engine/src/agent-api/compiler/postprocess.js";
import { effects } from "../../../packages/engine/src/agent-api/nodes/effects.composite.js";
import { labels } from "../../../packages/engine/src/agent-api/nodes/labels.js";
import { lights } from "../../../packages/engine/src/agent-api/nodes/lights.js";
import { group } from "../../../packages/engine/src/agent-api/nodes/groups.js";
import { material } from "../../../packages/engine/src/agent-api/nodes/material.js";
import { primitives } from "../../../packages/engine/src/agent-api/nodes/primitives.js";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene.js";
import { text3D } from "../../../packages/engine/src/agent-api/nodes/text3d.js";
import { TextureHandle, texture } from "../../../packages/engine/src/agent-api/nodes/texture.js";
import type { AuraApp, AuraPrimitiveNode, AuraSceneSnapshot } from "../../../packages/engine/src/agent-api/nodes/types.js";
import { bindPostDiagnosticReader, collectPostSection, recordAuthoredPostContext, resetAuthoredPostContext, resetSubmittedPostprocess } from "../../../packages/engine/src/agent-api/postBridge.js";

// Browser-shaped canvas and transport only; the renderer uses the source mock
// device, so these tests do not assert GPU execution or pixel output.
class FakeOffscreenCanvas {
  constructor(public width: number, public height: number) {}
  getContext(kind: string) {
    return kind === "webgl2" ? { MAX_TEXTURE_SIZE: 0x0d33, getParameter: () => 4096 } : null;
  }
}
const offscreen = (canvas: FakeOffscreenCanvas): OffscreenCanvas => canvas as unknown as OffscreenCanvas;

class Port {
  peer?: Port;
  readonly listeners = new Map<string, Set<(event: MessageEvent) => void>>();
  terminated = 0;
  postMessage(message: AuraWorkerRequest | AuraWorkerResponse, transfer: Transferable[] = []): void {
    // Node cannot transfer the fake canvas. Clone every other piece of the
    // message, including scene snapshots, just like the worker transport.
    const copy = message.type === "init"
      ? { ...structuredClone({ ...message, canvas: undefined }, { transfer: transfer.slice(1) }), canvas: message.canvas }
      : structuredClone(message, { transfer });
    queueMicrotask(() => { if (!this.terminated) this.peer?.emit(copy); });
  }
  addEventListener(type: string, listener: (event: MessageEvent) => void): void {
    const entries = this.listeners.get(type) ?? new Set(); entries.add(listener); this.listeners.set(type, entries);
  }
  removeEventListener(type: string, listener: (event: MessageEvent) => void): void { this.listeners.get(type)?.delete(listener); }
  emit(data: unknown): void { for (const listener of [...(this.listeners.get("message") ?? [])]) listener({ data } as MessageEvent); }
  terminate(): void { this.terminated++; }
  count(): number { return [...this.listeners.values()].reduce((total, entries) => total + entries.size, 0); }
}

class ElementFixture {
  readonly style: Record<string, string> = {};
  readonly dataset: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  readonly children: ElementFixture[] = [];
  parentElement: ElementFixture | null = null;
  className = "";
  textContent: string | null = null;
  setAttribute(name: string, value: string): void { this.attributes.set(name, value); }
  append(child: ElementFixture): void { child.parentElement = this; this.children.push(child); }
  remove(): void {
    if (!this.parentElement) return;
    const siblings = this.parentElement.children;
    siblings.splice(siblings.indexOf(this), 1);
    this.parentElement = null;
  }
  getBoundingClientRect() { return { width: 100, height: 50, left: 0, top: 0 }; }
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetAuthoredPostContext();
  resetSubmittedPostprocess();
});

describe("production compiler with an offscreen worker canvas", () => {
  it("mounts DOM labels only for an HTML canvas and disposes both overlay layers", () => {
    const snapshot = scene().add(labels.billboard("world"))
      .add(text3D("ABC", { backend: "sdf", accessibleLabel: "Accessible text" })).toJSON();
    const canvas = offscreen(new FakeOffscreenCanvas(100, 50));
    vi.stubGlobal("document", undefined);
    expect(createSceneLabelLayer(canvas, snapshot)).toBeUndefined();

    const body = new ElementFixture();
    const create = vi.fn(() => new ElementFixture());
    vi.stubGlobal("document", { body, createElement: create, createElementNS: create });
    vi.stubGlobal("getComputedStyle", () => ({ position: "static" }));
    expect(createSceneLabelLayer(canvas, snapshot)).toBeUndefined();
    expect(create).not.toHaveBeenCalled();

    const domCanvas = Object.assign(new ElementFixture(), { width: 100, height: 50, clientWidth: 100, clientHeight: 50 });
    domCanvas.parentElement = body;
    const layer = createSceneLabelLayer(domCanvas as unknown as HTMLCanvasElement, snapshot)!;
    expect(body.children).toHaveLength(2);
    layer.setLabels(worldLabelsFromSnapshot(snapshot));
    layer.update(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]));
    expect(layer.snapshot().map(label => label.text)).toContain("world");
    expect(body.children[1]!.children.map(child => child.textContent)).toEqual(["Accessible text"]);
    layer.dispose();
    layer.dispose();
    expect(body.children).toHaveLength(0);
  });

  it.each([false, true])("compiles, snapshots textures, resizes, replaces and disposes (document present=%s)", async documentPresent => {
    vi.stubGlobal("OffscreenCanvas", FakeOffscreenCanvas);
    vi.stubGlobal("WebGL2RenderingContext", undefined);
    const createElement = vi.fn(() => { throw new Error("unexpected DOM overlay"); });
    vi.stubGlobal("document", documentPresent ? { createElement, body: {} } : undefined);
    const actualCreate = Renderer.create.bind(Renderer);
    const renderers: Renderer[] = [];
    vi.spyOn(Renderer, "create").mockImplementation(async options => {
      const renderer = await actualCreate({ ...options, backend: "mock", requiredFeatures: [] });
      Object.defineProperty(renderer.device, "kind", { value: "webgl2" });
      Object.defineProperty(renderer.device, "info", { value: { ...renderer.device.info,
        capabilities: [...(renderer.device.info.capabilities ?? []), "hdr-render-targets"] } });
      vi.spyOn(renderer, "renderAsync");
      vi.spyOn(renderer, "dispose");
      renderers.push(renderer);
      return renderer;
    });
    const compile = vi.spyOn(realCompilerImpl, "compile");
    const host = new Port(), remote = new Port(); host.peer = remote; remote.peer = host;
    const stop = installWorkerRenderer(remote as unknown as AuraWorkerEndpoint<AuraWorkerRequest, AuraWorkerResponse>);
    const canvas = new FakeOffscreenCanvas(8, 8);
    const hostTexture = texture.data({ width: 1, height: 1, data: Uint8Array.of(1, 2, 3, 255) });
    const snapshot = (name: string): AuraSceneSnapshot => scene()
      .add(primitives.box({ name, material: material.pbr({ texture: hostTexture }) }).runtime({ id: "box" }))
      .add(group("rig", [lights.directional({ position: [0, 2, 0], target: [0, 0, 0] }).runtime({ id: "sun" })]).runtime({ id: "rig" }))
      .add(labels.billboard("DOM only"))
      .add(effects.depthOfField({ focusDistance: 3, maxBlur: 6 })).toJSON();
    const app = createWorkerRenderer({ canvas: offscreen(canvas), worker: host as unknown as AuraWorkerHostEndpoint,
      scene: snapshot("first"), renderer: { backend: "webgl2" }, autoStart: false,
      // The worker now records the authored post context like an app mount; the mock device cannot host PostGraph v2.
      flags: { qualityRebuild: { A3D_QR_POST: false } } });
    (hostTexture.texture.data as Uint8Array)[0] = 9;
    try {
      await app.ready;
      expect(compile).toHaveBeenCalledTimes(1);
      expect((compile.mock.calls[0]![1] as MountSceneCompileContext).canvas).toBe(canvas);
      const node = compile.mock.calls[0]![0].nodes.find((candidate): candidate is AuraPrimitiveNode => candidate.kind === "primitive")!;
      const copy = node.material?.texture;
      expect(copy).toBeInstanceOf(TextureHandle);
      if (!(copy instanceof TextureHandle)) throw new Error("worker compile must receive a cloned TextureHandle");
      expect(copy).not.toBe(hostTexture);
      expect(Array.from(copy.texture.data as Uint8Array)).toEqual([1, 2, 3, 255]);
      const first = await app.step(0.016, 1);
      expect(first).toMatchObject({ backend: "webgl2", width: 8, height: 8 });
      const source = vi.mocked(renderers[0]!.renderAsync).mock.calls[0]![0] as RenderSource;
      expect([...(source.collectRenderItems?.() ?? [])].some(item => item.label?.includes(":first"))).toBe(true);
      expect((source.postprocess as { depthOfField?: unknown }).depthOfField).toBeTruthy();

      await app.resize({ width: 20, height: 10, pixelRatio: 2 });
      expect(await app.step(0.016, 2)).toMatchObject({ width: 40, height: 20 });
      await app.patch!([
        { app: "helpers.camera", args: [true] },
        { app: "helpers.set", args: ["frustum", { kind: "camera", aspect: 2, options: {} }] },
        { app: "helpers.set", args: ["sun-lines", { kind: "light", target: "sun", options: {} }] },
        { app: "helpers.set", args: ["bounds", { kind: "box", target: "box", options: { bounds: "exact" } }] },
        { app: "helpers.set", args: ["bones", { kind: "skeleton", target: "box", options: {} }] },
        { camera: { mode: "perspective", position: [0, 0, 5], target: [0, 0, 0], fov: 90, near: 1, far: 3 } }
      ]);
      const perspective = (await app.step(0.016, 2.1)).helperFrame!;
      expect(perspective.camera).toMatchObject({ position: [0, 0, 5], fov: 90 });
      const corners = new Set(perspective.helpers!.find(([id]) => id === "frustum")![1].map(point => point.map(v => v.toFixed(4)).join(",")));
      for (const [x, y, z] of [[2, 1, 4], [6, 3, 2]]) {
        for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
          expect(corners.has([sx * x!, sy * y!, z].map(v => v!.toFixed(4)).join(","))).toBe(true);
        }
      }
      expect(perspective.helpers!.find(([id]) => id === "sun-lines")![1].slice(-2)).toEqual([[0, 2, 0], [0, 0, 0]]);
      expect(perspective.helpers!.find(([id]) => id === "bounds")![1]).toHaveLength(24);
      await app.patch!([{ camera: { mode: "perspective", position: [0, 0, 5], target: [0, 0, 0], fov: 60, near: 1, far: 3 } }]);
      const zoom = (await app.step(0.016, 2.15)).helperFrame!;
      const zoomCorners = new Set(zoom.helpers!.find(([id]) => id === "frustum")![1].map(point => point.map(v => v.toFixed(4)).join(",")));
      for (const [depth, z] of [[1, 4], [3, 2]]) for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
        const y = depth! / Math.sqrt(3);
        expect(zoomCorners.has([sx * 2 * y, sy * y, z!].map(v => v.toFixed(4)).join(","))).toBe(true);
      }
      const rootMatrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
      const jointMatrix = [...rootMatrix];
      jointMatrix[13] = 2;
      const root = { name: "root", parent: null, userData: { gltfNodeIndex: 0 }, transform: { worldMatrix: rootMatrix } };
      const joint = { name: "joint", parent: root, userData: { gltfNodeIndex: 1 }, transform: { worldMatrix: jointMatrix } };
      const nodes = (compile.mock.calls[0]![1] as MountSceneCompileContext).runtimeNodes!;
      publishActorPose(nodes, {
        id: "box",
        pipeline: { asset: { skins: [{ joints: [0, 1] }] }, resources: {
          scene: { traverse: (visit: (node: ActorPoseNode) => void) => { visit(root); visit(joint); }, updateWorldTransforms() {} }
        } }
      }, rootMatrix);
      await app.resize({ width: 10, height: 20, pixelRatio: 1 });
      await app.patch!([
        { id: "rig", call: "setPosition", args: [3, 0, 0] },
        { camera: { mode: "orthographic", position: [0, 0, 5], target: [0, 0, 0], orthographicSize: 1, near: 1, far: 3 } }
      ]);
      const orthographic = (await app.step(0.016, 2.2)).helperFrame!;
      expect(orthographic.camera?.orthographicSize).toBe(1);
      const ortho = new Set(orthographic.helpers!.find(([id]) => id === "frustum")![1].map(point => point.map(v => v.toFixed(4)).join(",")));
      for (const z of [2, 4]) for (const x of [-2, 2]) for (const y of [-1, 1]) {
        expect(ortho.has([x, y, z].map(v => v.toFixed(4)).join(","))).toBe(true);
      }
      expect(orthographic.helpers!.find(([id]) => id === "sun-lines")![1][8]).toEqual([3, 2, 0]);
      expect(orthographic.helpers).toEqual(expect.arrayContaining([["bones", [[0, 2, 0], [0, 0, 0]]]]));
      await app.patch!([{ id: "sun", call: "setLight", args: [{ direction: [1, 0, 0] }, { transitionSeconds: 0.1 }] }]);
      for (const time of [2.22, 2.26, 2.29]) {
        const lit = (await app.step(0.016, time)).helperFrame!;
        const [start, end] = lit.helpers!.find(([id]) => id === "sun-lines")![1].slice(-2);
        const aim = end!.map((value, i) => value - start![i]!);
        const input = vi.mocked(renderers[0]!.renderAsync).mock.lastCall![0] as RenderSource;
        const direction = [...input.collectedLights!].find(light => light.kind === "directional")!.direction;
        const dot = aim.reduce((sum, value, i) => sum + value * direction[i]!, 0) / (Math.hypot(...aim) * Math.hypot(...direction));
        expect(dot, JSON.stringify({ aim, direction, lights: [...input.collectedLights!].map(light => ({ position: light.position, direction: light.direction })) })).toBeGreaterThan(0.999);
      }
      await app.patch!([{ id: "rig", set: "visible", value: false }, { id: "box", set: "visible", value: false }, { app: "helpers.set", args: ["bounds"] }]);
      const hidden = (await app.step(0.016, 2.3)).helperFrame!;
      expect(hidden.helpers).toEqual(expect.arrayContaining([["sun-lines", []]]));
      expect(hidden.helpers).toEqual(expect.arrayContaining([["bones", []]]));
      expect(hidden.helpers?.find(([id]) => id === "bounds")).toBeUndefined();
      await app.resize({ width: 20, height: 10, pixelRatio: 2 });
      await app.setScene(snapshot("second"));
      expect(compile).toHaveBeenCalledTimes(2);
      expect(copy.texture.disposed).toBe(true);
      expect(renderers[0]!.dispose).toHaveBeenCalledOnce();
      expect(await app.step(0.016, 3)).toMatchObject({ width: 40, height: 20 });
      const replacement = vi.mocked(renderers[1]!.renderAsync).mock.calls[0]![0] as RenderSource;
      expect([...(replacement.collectRenderItems?.() ?? [])].some(item => item.label?.includes(":second"))).toBe(true);
      expect(createElement).not.toHaveBeenCalled();
    } finally {
      await app.dispose();
      await stop();
      expect(renderers.at(-1)!.dispose).toHaveBeenCalledOnce();
      expect(hostTexture.texture.disposed).toBe(false);
      expect(host.terminated).toBe(1);
      expect([host.count(), remote.count()]).toEqual([0, 0]);
      hostTexture.dispose();
    }
  });

  it("scopes post diagnostics and the root DoF pair to each offscreen canvas", () => {
    const a = offscreen(new FakeOffscreenCanvas(10, 10)), b = offscreen(new FakeOffscreenCanvas(20, 20));
    const appA = { canvas: a } as unknown as AuraApp, appB = { canvas: b } as unknown as AuraApp;
    recordAuthoredPostContext({ flags: createTrustedQrFlags({ A3D_QR_POST: true }), options: {} }, appA);
    recordAuthoredPostContext({ flags: createTrustedQrFlags({ A3D_QR_POST: false }), options: {} }, appB);
    const snapshot = scene().add(effects.depthOfField({ focusDistance: 3, maxBlur: 6 })).add(effects.antiAlias({ mode: "off" })).toJSON();
    const native = createProductionRuntimePostprocess(snapshot, [], 10, 10, true, { canvas: a });
    const legacy = createProductionRuntimePostprocess(snapshot, [], 20, 20, true, { canvas: b });
    expect(native.v2).toBe(true);
    expect(legacy.v2).not.toBe(true);
    expect(native.depthOfField).toBeTruthy();
    expect(legacy.depthOfField).toBeTruthy();
    expect(native.pipeline).toMatchObject({ dof: { focusDistance: 3, maxBlurPx: 6 } });
    const unbindOld = bindPostDiagnosticReader(a, () => [{ viewId: "old", frameId: 1, skipped: [], stagesRan: [], outcome: "v2" }]);
    const unbindNew = bindPostDiagnosticReader(a, () => [{ viewId: "new", frameId: 2, skipped: [], stagesRan: [], outcome: "v2" }]);
    unbindOld();
    expect(collectPostSection(appA)).toMatchObject({ pipeline: "v2", views: [{ viewId: "new" }] });
    expect(collectPostSection(appB)).toMatchObject({ pipeline: "legacy" });
    unbindNew();
    expect(collectPostSection(appA)).toMatchObject({ pipeline: "v2", views: [] });
  });
});
