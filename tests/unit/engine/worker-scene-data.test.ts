/** 6.5.2: scenes whose snapshot held functions, page registries or live values used to fall back to the page. */
import { describe, expect, it, vi } from "vitest";
import { camera, material, primitives, scene, text3D, texture, world } from "../../../packages/engine/src/public/index.js";
import { createWorkerRenderer, hydrateWorkerPatchArgs } from "../../../packages/engine/src/agent-api/app/workerRuntime.js";
import type { AuraWorkerHostEndpoint, AuraWorkerRequest } from "../../../packages/engine/src/agent-api/app/workerProtocol.js";
import { applyWorkerUniforms, importWorldNodes, indexWorkerUniforms } from "../../../packages/engine/src/agent-api/app/workerSceneData.js";
import { installWorkerSceneModules } from "../../../packages/engine/src/agent-api/app/workerSceneModules.js";
import { createWorkerNodeMirror } from "../../../packages/engine/src/agent-api/app/workerNodes.js";
import { applyWorkerNodePatch } from "../../../packages/engine/src/agent-api/app/workerPatch.js";
import { createWorkerModelHandles, createWorkerModelReplayer, type WorkerModelOp, type WorkerModelReport } from "../../../packages/engine/src/agent-api/app/workerModelHandles.js";
import { createWorkerPostState } from "../../../packages/engine/src/agent-api/app/workerPostChains.js";
import { batchSceneChanges, createAuraRuntimeNodeRegistry } from "../../../packages/engine/src/agent-api/app/runtimeNodes.js";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags.js";
import type { AuraRuntimeNodeRegistry, AuraSceneNode, AuraSceneSnapshot } from "../../../packages/engine/src/agent-api/nodes/types.js";
import { group } from "../../../packages/engine/src/agent-api/nodes/groups.js";

installWorkerSceneModules();

const mapNodes = (value: AuraSceneSnapshot, visit: (node: AuraSceneNode) => AuraSceneNode): AuraSceneSnapshot => ({ ...value, nodes: value.nodes.map(visit) });

/** The `init` message a page posts, cloned as a real worker would receive it. */
function posted(snapshot: AuraSceneSnapshot, options: Record<string, unknown> = {}): Extract<AuraWorkerRequest, { type: "init" }> {
  let init: unknown;
  const endpoint = { postMessage(message: { type: string }) { if (message.type === "init") init = structuredClone({ ...message, canvas: undefined }); }, addEventListener() {}, removeEventListener() {}, terminate() {} };
  const canvas = { width: 8, height: 8, transferControlToOffscreen: () => ({ width: 8, height: 8 }) };
  const renderer = createWorkerRenderer({ canvas: canvas as unknown as HTMLCanvasElement, worker: endpoint as unknown as AuraWorkerHostEndpoint, scene: snapshot, autoStart: false, bridgeEvents: false, disposeTimeoutMs: 0, ...options });
  void renderer.ready.catch(() => undefined);
  void renderer.dispose().catch(() => undefined);
  return init as Extract<AuraWorkerRequest, { type: "init" }>;
}
const nodeOf = (value: AuraSceneSnapshot, kind: string): Record<string, any> => value.nodes.find((node) => node.kind === kind) as unknown as Record<string, any>;

describe("scene data for a render worker", () => {
  it("says which worker a scene needs when the entry supplies no scene modules", async () => {
    vi.resetModules();
    const { workerSceneModules } = await import("../../../packages/engine/src/agent-api/app/workerSceneRegistry.js");
    expect(() => workerSceneModules("A paintSurface node")).toThrow(/A paintSurface node needs the packaged render worker/);
  });

  it("knows every record kind the packaged worker supplies", async () => {
    const { WORKER_RECORD_KINDS, workerSceneModules } = await import("../../../packages/engine/src/agent-api/app/workerSceneRegistry.js");
    const { installWorkerSceneModules: install } = await import("../../../packages/engine/src/agent-api/app/workerSceneModules.js");
    install();
    const { records } = workerSceneModules("test");
    expect(Object.keys(records).sort()).toEqual([...WORKER_RECORD_KINDS].sort());
    for (const load of Object.values(records)) {
      const { get, build } = await load();
      expect(typeof build).toBe("function");
      expect(get("no-such-record") ?? null).toBeNull();
    }
  });

  it("sends a height sampler as a grid the worker samples to the same heights", async () => {
    const hill = (x: number, z: number): number => Math.sin(x * 0.2) * 2 + z * 0.05;
    const init = posted(scene().add(world.flowerMeadow({ id: "meadow", heightAt: hill } as never)).toJSON());
    const imported = await importWorldNodes(init.scene, mapNodes);
    const sampler = nodeOf(imported, "flowerMeadow").options.heightAt as typeof hill;
    for (const [x, z] of [[0, 0], [3.3, -7.1], [-11, 5]] as const) expect(sampler(x, z)).toBeCloseTo(hill(x, z), 2);
  });

  it("sends grass with the terrain record it grows on", () => {
    const init = posted(scene().add(world.grass({ id: "verge", heightAt: () => 0.5, bounds: { min: [0, 0], max: [4, 4] } } as never)).toJSON());
    expect(nodeOf(init.scene, "grass").options.terrain).toEqual({ id: "verge.heightfield" });
    const records = (init.scene as unknown as { workerTerrains: { node: { id: string }; grid: { heights: Float32Array }; samplingOnly?: boolean }[] }).workerTerrains;
    expect(records.map((record) => record.node.id)).toEqual(["verge.heightfield"]);
    expect(records[0]!.samplingOnly).toBe(true);
  });

  it("sends an output LUT texture inside the renderer and app options", () => {
    const lut = texture.data({ width: 4, height: 2, data: new Uint8Array(32).fill(7) });
    const output = { lut: { texture: lut, intensity: 0.5 } };
    const init = posted(scene().add(primitives.box()).toJSON(), { renderer: { output }, app: { output } });
    const hydrated = hydrateWorkerPatchArgs([(init as { readonly app?: unknown }).app], new Set());
    expect(hydrated.created.size).toBe(1);
    expect([...[...hydrated.created][0]!.texture.data as Uint8Array]).toEqual(Array(32).fill(7));
  });

  it("keeps a shared-atlas text node editable in the worker", async () => {
    const init = posted(scene().add(text3D("A 1", { backend: "sdf", sdfGlyphAtlas: "shared" }).runtime({ id: "sign" })).toJSON());
    const imported = await importWorldNodes(init.scene, mapNodes);
    const registry = createAuraRuntimeNodeRegistry(imported);
    expect(applyWorkerNodePatch(registry, imported, [{ id: "sign", call: "setText", args: ["B 22"] }])).toBe(1);
    registry.dispose();
  });

  it("follows uniforms a force field writes in place", () => {
    const shield = material.forceField({});
    const mirror = createWorkerNodeMirror(scene().add(primitives.sphere({ material: shield })).toJSON());
    const init = posted(mirror.scene);
    const index = new Map<number, Record<string, { readonly value?: unknown }>>();
    indexWorkerUniforms(init.scene, index);
    expect(mirror.drain()).toEqual([]);
    shield.hit([0, 1, 0], 1);
    shield.update(0.25);
    const ops = structuredClone(mirror.drain()) as { uniforms: number; values: Record<string, unknown> }[];
    expect(ops).toHaveLength(1);
    applyWorkerUniforms(index, ops[0]!.uniforms, ops[0]!.values);
    const [name, value] = Object.entries(ops[0]!.values)[0]!;
    expect(index.get(ops[0]!.uniforms)![name]!.value).toEqual(value);
    mirror.dispose();
  });

  it("reports grass trample calls for the worker's own record", () => {
    const grass = world.interactiveGrass({ id: "lawn", count: 10, radius: 4 });
    const mirror = createWorkerNodeMirror(scene().add(grass).toJSON());
    grass.handle.stamp(1, 2, 0.5);
    expect(mirror.drain()).toEqual([{ record: "lawn", call: "stamp", args: [1, 2, 0.5, 0, 0, 1] }]);
    mirror.dispose();
    grass.handle.stamp(1, 2, 0.5);
    expect(mirror.pending).toBe(0);
  });

  it("gives a node inside a group its parents' transform on the page", () => {
    const snapshot = scene().add(group("pivot", [primitives.box({ name: "child", position: [1, 0, 0] }).runtime({ id: "child" })], { position: [10, 0, 0] }).runtime({ id: "pivot" }))
      .camera(camera.perspective({ position: [0, 0, 5] })).toJSON();
    const mirror = createWorkerNodeMirror(snapshot, resolveQrFlags({}));
    expect([...mirror.nodes.require("child").getWorldPosition!()]).toEqual([11, 0, 0]);
    mirror.dispose();
  });

  it("notifies scene listeners once for a batch of node writes, also when one throws", () => {
    const registry = createAuraRuntimeNodeRegistry(scene().add(primitives.box().runtime({ id: "a" })).add(primitives.box().runtime({ id: "b" })).toJSON());
    const changed = vi.fn();
    registry.onSceneChange!(changed);
    batchSceneChanges(registry, () => { registry.require("a").setPosition(1, 0, 0); registry.require("b").setPosition(2, 0, 0); expect(changed).not.toHaveBeenCalled(); });
    expect(changed).toHaveBeenCalledOnce();
    expect(() => batchSceneChanges(registry, () => { registry.require("a").setPosition(3, 0, 0); throw new Error("bad op"); })).toThrow("bad op");
    expect(changed).toHaveBeenCalledTimes(2);
    batchSceneChanges(registry, () => undefined);
    expect(changed).toHaveBeenCalledTimes(2);
    registry.dispose();
  });

  it("writes the camera into the mounted camera object", () => {
    const mounted = { position: [0, 0, 5], fov: 50 };
    const value = { ...scene().toJSON(), camera: mounted } as unknown as AuraSceneSnapshot;
    const registry = createAuraRuntimeNodeRegistry(value);
    applyWorkerNodePatch(registry, value, [{ camera: { position: [1, 2, 3], fov: 40 } as never }], undefined, undefined, undefined, (op) => { Object.assign(mounted, (op as { camera: object }).camera); return true; });
    expect(value.camera).toBe(mounted);
    expect(mounted.position).toEqual([1, 2, 3]);
    registry.dispose();
  });
});

describe("model handles on a worker app", () => {
  function pair(handle: Record<string, unknown>) {
    const nodes = { get: () => handle } as unknown as AuraRuntimeNodeRegistry;
    const page = createWorkerModelHandles((op: WorkerModelOp) => { worker.apply(nodes, structuredClone(op)); });
    const worker = createWorkerModelReplayer((result) => page.settle(structuredClone(result)));
    const present = (): void => { const reports = worker.report(nodes); if (reports) page.receive(structuredClone(reports) as WorkerModelReport[]); };
    return { page, present };
  }

  it("runs material calls in the worker and reads the materials it reported", async () => {
    const setEmissive = vi.fn();
    const infos = [{ name: "paint", featureKey: "pbr", baseColorFactor: [1, 0, 0, 1], enabledMaps: [] }];
    const { page, present } = pair({ materials: { materialNames: () => ["paint"], materialVariants: () => ["red"], inspectMaterials: () => infos, setEmissive, selectMaterialVariant: async (name: string) => name === "red" ? "applied" : "variant-unknown" } });
    const materials = page.member("car", "materials") as import("../../../packages/engine/src/contracts/materials.js").AuraModelMaterialHandle;
    expect(materials.inspectMaterials()).toEqual([]);
    present();
    expect(materials.inspectMaterials()).toEqual(infos);
    expect(materials.materialVariants()).toEqual(["red"]);
    materials.setEmissive("*", "#fff", 2);
    expect(setEmissive).toHaveBeenCalledWith("*", "#fff", 2);
    await expect(materials.selectMaterialVariant!("red")).resolves.toBe("applied");
  });

  it("releases an attachment, reads sockets, and rejects a pending request on disposal", async () => {
    const release = vi.fn();
    const attach = vi.fn(() => release);
    const matrix = Float32Array.from({ length: 16 }, (_, index) => index);
    const write = (out: Float32Array) => { out.set(matrix); return out; };
    const { page, present } = pair({ animation: { attach, socket: () => ({ valid: true, worldMatrix: write, bindWorldMatrix: write }), resolveAnimationClips: () => new Promise(() => {}) } });
    const animation = page.member("hero", "animation") as import("../../../packages/engine/src/contracts/animation.js").AuraActorAnimationApi;
    const detach = animation.attach({ socket: "hand", target: "sword" });
    expect(attach).toHaveBeenCalledWith({ socket: "hand", target: "sword" });
    detach();
    expect(release).toHaveBeenCalledOnce();
    const socket = animation.socket("hand");
    expect(socket.valid).toBe(false);
    present();
    expect(socket.valid).toBe(true);
    expect([...socket.worldMatrix()]).toEqual([...matrix]);
    const pending = animation.resolveAnimationClips();
    page.dispose();
    await expect(pending).rejects.toMatchObject({ code: "disposed" });
  });
});

describe("post state for a renderer mounted later", () => {
  it("keeps the last value of a write, live passes and undisposed chains", () => {
    const state = createWorkerPostState();
    state.record("post.setEffect", ["bloom", { intensity: 1 }]);
    state.record("post.setEffect", ["bloom", { threshold: 0.5 }]);
    state.record("post.addPostPass", [1, { name: "a" }]);
    state.record("post.addPostPass", [2, { name: "b" }]);
    state.record("post.removePostPass", [1]);
    state.record("post.addChain", [3, {}]);
    state.record("post.editChain", [3, { op: "dispose" }]);
    expect(state.calls()).toEqual([["post.addPostPass", [2, { name: "b" }]], ["post.setEffect", ["bloom", { intensity: 1, threshold: 0.5 }]]]);
  });
});
