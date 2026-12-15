import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { Texture } from "@aura3d/rendering";
import { compileShaderGraph } from "@aura3d/rendering/shader-graph";
import {
  graphRegistry, importNodeObjects, migrateTslShaderGraph,
  type GraphMaterialRecord, type NodeObjectDocument, type ShaderGraphDocument
} from "@aura3d/engine/shader-graph-runtime";
import { TslNode } from "../../../packages/engine/src/agent-api/nodes/tsl/ir.js";

const scene: NodeObjectDocument = {
  nodes: [
    { uuid: "color", type: "OperatorNode", op: "*", inputNodes: { aNode: "tint", bNode: "gain" } },
    { uuid: "tint", type: "UniformNode", nodeType: "color", value: [1, 0.5, 0.25] },
    { uuid: "gain", type: "ConstNode", nodeType: "float", value: 0.5 }
  ],
  materials: [{ uuid: "mat", type: "MeshBasicNodeMaterial", inputNodes: { colorNode: "color" } }],
  object: { uuid: "root", children: [{ uuid: "left", material: "mat" }, { uuid: "right", material: "mat" }] }
};

function hashes(graph: ShaderGraphDocument) {
  return (["glsl", "wgsl"] as const).map(target => {
    const output = compileShaderGraph(graph, target);
    expect(output.fragment).toBeTruthy();
    return createHash("sha256").update(output.vertex!).update(output.fragment!).digest("hex");
  });
}

describe("R187-496 linked node graphs", () => {
  it("links out-of-order UUIDs and emits the native graph on both targets", () => {
    const { objects } = importNodeObjects(JSON.stringify(scene));
    expect(objects.map(entry => entry.object.uuid)).toEqual(["left", "right"]);
    expect(objects[0].graph).toBe(objects[1].graph);
    expect(objects[0].material).toBe(objects[1].material);
    const tint = new TslNode("vec3", { k: "uniform", specType: "color3", value: [1, 0.5, 0.25] });
    expect(hashes(objects[0].graph)).toEqual(hashes(migrateTslShaderGraph({ colorNode: tint.mul(0.5) }).graph));
  });

  it("preserves UV channel selection, split/join and standard lighting defaults", () => {
    const loaded = importNodeObjects({
      ...scene,
      nodes: [
        { uuid: "uv", type: "UVNode", index: 1 },
        { uuid: "u", type: "SplitNode", components: "x", inputNodes: { node: "uv" } },
        { uuid: "v", type: "SplitNode", components: "y", inputNodes: { node: "uv" } },
        { uuid: "wave", type: "MathNode", method: "sin", inputNodes: { aNode: "u" } },
        { uuid: "color", type: "JoinNode", inputNodes: { nodes: ["wave", "v", "u"] } }
      ],
      materials: [{ ...scene.materials[0], type: "MeshStandardNodeMaterial" }]
    });
    const graph = loaded.objects[0].graph;
    expect(graph.nodes.filter(n => n.op === "input").map(n => n.name)).toEqual(["uv1"]);
    expect(graph.nodes.filter(n => n.op === "swizzle")).toHaveLength(2);
    for (const target of ["glsl", "wgsl"] as const) {
      expect(compileShaderGraph(graph, target).material?.requiresLighting).toBe(true);
    }
  });

  it("R187-031 resolves one texture across two materials and observes each view once", () => {
    const texture = new Texture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) });
    const hooks = { resolveTexture: vi.fn(() => texture), onFrame: vi.fn(), onObject: vi.fn(), onView: vi.fn() };
    const loaded = importNodeObjects({
      ...scene, nodes: [{ type: "TextureNode", uuid: "color", value: "tex" }],
      materials: [...scene.materials, { ...scene.materials[0], uuid: "mat2" }],
      object: { uuid: "root", children: [{ uuid: "left", material: "mat" }, { uuid: "right", material: "mat2" }] }
    }, hooks);
    expect(hooks.resolveTexture).toHaveBeenCalledExactlyOnceWith("tex");
    expect(loaded.objects[0].graph).toBe(loaded.objects[1].graph);
    for (const entry of loaded.graphs.values()) expect(entry.uniforms.graphTexture0).toBe(texture);
    loaded.update(3, "main");
    loaded.update(3, "main");
    expect(hooks.onFrame).toHaveBeenCalledTimes(1);
    expect(hooks.onView).toHaveBeenCalledTimes(1);
    expect(hooks.onObject.mock.calls.map(call => call[2].uuid)).toEqual(["left", "right"]);
    loaded.update(3, "shadow");
    expect(hooks.onFrame).toHaveBeenCalledTimes(1);
    expect(hooks.onView).toHaveBeenCalledTimes(2);
    loaded.update(4, "main");
    expect(hooks.onFrame).toHaveBeenCalledTimes(2);
    expect(hooks.onObject).toHaveBeenCalledTimes(6);
  });

  it("rejects cycles, dangling edges, duplicates and unsupported operations before resolving textures", () => {
    const resolveTexture = vi.fn();
    const load = (extra: NodeObjectDocument["nodes"]) => importNodeObjects({
      ...scene, nodes: [{ uuid: "color", type: "TextureNode", value: "tex" }, ...extra]
    }, { resolveTexture });
    expect(() => load([
      { uuid: "a", type: "MathNode", method: "sin", inputNodes: { aNode: "b" } },
      { uuid: "b", type: "MathNode", method: "cos", inputNodes: { aNode: "a" } }
    ])).toThrow(/cycle.*a -> b -> a/);
    expect(() => load([{ uuid: "x", type: "MathNode", method: "sin", inputNodes: { aNode: "gone" } }])).toThrow(/missing-reference.*gone/);
    expect(() => load([{ uuid: "x", type: "MathNode", method: "badOp" }])).toThrow(/unsupported-op.*badOp/);
    expect(() => load([{ uuid: "color", type: "ConstNode", value: 1 }])).toThrow(/duplicate-id/);
    expect(resolveTexture).not.toHaveBeenCalled();
  });
});

describe("R187-152 material family registry", () => {
  const record: GraphMaterialRecord = { version: 1, family: "blue", revision: 1, id: "stable", payload: 0.5 };
  it("round-trips two allowlisted families with deterministic IDs and shader hashes", () => {
    const registry = graphRegistry();
    registry.register("blue", { revision: 1, create: value => migrateTslShaderGraph({ colorNode: [0, 0, Number(value)] }) });
    registry.register("red", {
      revision: 2, migrations: { 1: value => Number(value) / 2 },
      create: value => migrateTslShaderGraph({ colorNode: [Number(value), 0, 0] })
    });
    const results = ["blue", "red"].map(family => {
      const saved = registry.serialize({ ...record, family });
      const first = registry.load(saved);
      expect(first.record.id).toBe(record.id);
      expect(first.record.payload).toBe(family === "red" ? 0.25 : 0.5);
      expect(registry.serialize(first.record)).toBe(saved);
      const second = registry.load(registry.serialize(first.record));
      expect(hashes(second.graph)).toEqual(hashes(first.graph));
      return hashes(first.graph);
    });
    expect(results[0]).not.toEqual(results[1]);
  });

  it("fails invalid schema, family, migration and non-data payloads before construction", () => {
    const create = vi.fn(() => migrateTslShaderGraph({ colorNode: [0, 0, 1] }));
    const registry = graphRegistry();
    registry.register("blue", { revision: 3, create, migrations: { 2: () => { throw new Error("private error"); } } });
    const load = (patch: object) => registry.load(JSON.stringify({ ...record, ...patch }));
    expect(() => load({ version: 2 })).toThrow(/unsupported-version/);
    expect(() => load({ family: "constructor" })).toThrow(/unknown-family/);
    expect(() => load({ revision: 4 })).toThrow(/unsupported-revision/);
    expect(() => load({})).toThrow(/missing-migration.*1 to 2/);
    expect(() => load({ revision: 2 })).toThrow(/migration-failed.*2 to 3/);
    const getter = vi.fn(() => 2);
    expect(() => registry.serialize({ ...record, payload: Object.defineProperty({}, "bad", { get: getter }) })).toThrow(/invalid-serialization/);
    expect(getter).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
});
