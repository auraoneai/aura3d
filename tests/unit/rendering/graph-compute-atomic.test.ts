import { describe, expect, it } from "vitest";
import { tslCompute as tsl } from "../../../packages/engine/src/agent-api/nodes/tsl/compute";
import { compileShaderGraph, type ShaderGraphNode, type ShaderGraphStatement } from "../../../packages/rendering/src/program/ShaderGraphCompiler";

const nodes: ShaderGraphNode[] = [
  { op: "input", id: "local", name: "localInvocationId", type: "uvec3" },
  { op: "swizzle", id: "lane", components: "x", type: "u32", inputs: ["local"] },
  { op: "constant", id: "one", type: "u32", value: 1 },
  { op: "constant", id: "zero", type: "u32", value: 0 },
  { op: "equal", id: "leader", type: "bool", inputs: ["lane", "zero"] },
  tsl.atomicResult("old"), tsl.atomicResult("won", "bool")
];
const shared = tsl.workgroupArray("scratch", "u32", 4);
const resources = [shared, tsl.storage("histogram", "u32")];

describe("compute graph atomics", () => {
  it("uses workgroup memory without consuming a binding and preserves readback order", () => {
    const graph = tsl.compute({ nodes, resources, workgroupSize: [4, 1, 1], statements: [
      tsl.atomicAdd("scratch", "lane", "one"),
      tsl.workgroupBarrier(),
      tsl.atomicLoad("scratch", "lane", "old"),
      tsl.atomicAdd("histogram", "lane", "old"),
      tsl.storageBarrier()
    ] });
    expect(graph.bindings).toMatchObject([{ name: "histogram", binding: 0 }]);
    expect(graph.compute).toContain("var<workgroup> auraGraph_resource_scratch: array<atomic<u32>, 4>");
    expect(graph.compute).toMatch(/atomicAdd.*scratch.*\n\s*workgroupBarrier\(\);\n\s*let auraGraph_local_old = atomicLoad.*scratch.*\n\s*atomicAdd.*histogram.*auraGraph_local_old.*\n\s*storageBarrier/);
    expect(compileShaderGraph(JSON.parse(graph.key), "wgsl")).toEqual(graph);
    expect(() => compileShaderGraph(JSON.parse(graph.key), "glsl")).toThrow(/WebGL2/);
  });

  it.each(["atomicAdd", "atomicSub", "atomicAnd", "atomicOr", "atomicXor", "atomicMin", "atomicMax", "atomicExchange"] as const)("captures %s once", op => {
    const { compute } = tsl.compute({ nodes, resources, statements: [
      tsl[op]("scratch", "lane", "one", "old"),
      tsl.atomicStore("histogram", "zero", "old"), tsl.atomicStore("histogram", "one", "old")
    ] });
    expect(compute?.split(op + "(")).toHaveLength(2);
    expect(compute?.split("atomicStore(")).toHaveLength(3);
  });

  it("exposes both weak compare-exchange results from the same invocation", () => {
    const { compute } = tsl.compute({ nodes, resources, statements: [
      tsl.atomicCompareExchangeWeak("scratch", "lane", "zero", "one", "old", "won"),
      { op: "if", condition: "won", then: [tsl.storageStore("histogram", "lane", "old")] }
    ] });
    expect(compute).toContain("let auraGraph_local_won = auraGraph_compare_0.exchanged;");
    expect(compute).toContain("let auraGraph_local_old = auraGraph_compare_0.old_value;");
  });

  it("rejects divergent barriers, invalid workgroup arrays and local result escapes", () => {
    const branch = (statement: ShaderGraphStatement): ShaderGraphStatement => ({ op: "if", condition: "leader", then: [statement] });
    for (const barrier of [tsl.storageBarrier(), tsl.workgroupBarrier(), tsl.textureBarrier()]) {
      expect(() => tsl.compute({ nodes, resources, statements: [branch(barrier)] })).toThrow(/uniform control flow/);
    }
    expect(() => tsl.compute({ nodes, resources, statements: [
      branch(tsl.atomicLoad("scratch", "lane", "old")), tsl.storageStore("histogram", "lane", "old")
    ] })).toThrow(/not in scope/);
    expect(() => tsl.compute({ nodes, resources: [{ ...shared, length: 4097 }] })).toThrow(/16 KiB/);
    expect(() => tsl.compute({ nodes, resources: [{ ...shared, type: "f32" }], statements: [tsl.atomicLoad("scratch", "lane", "old")] })).toThrow(/i32 or u32/);
  });

  it("checks plain JavaScript statement fields and shared load bounds before emitting source", () => {
    const malformed = { ...tsl.atomicStore("scratch", "lane", "one"), result: "forbidden" };
    expect(() => tsl.compute({ nodes, resources, statements: [malformed] })).toThrow(/does not accept result/);
    const invalidLoad: ShaderGraphNode[] = [...nodes, { id: "four", op: "constant", type: "u32", value: 4 }, tsl.storageLoad("read", "u32", "scratch", "four")];
    expect(() => tsl.compute({ nodes: invalidLoad, resources })).toThrow(/out of bounds/);
  });

  it.each(["3d", "2d-array"] as const)("reads %s storage in a material graph with matching coordinates", viewDimension => {
    const graph = compileShaderGraph({
      stage: "material", version: 1,
      resources: [tsl.storageTexture("volume", "rgba8unorm", viewDimension, "read")],
      nodes: [{ id: "pos", op: "constant", type: "vec3", value: [0, 0, 1] },
        { id: "pixel", op: "textureLoad", type: "vec4", resource: "volume", inputs: ["pos"] }],
      outputs: { color: "pixel" }
    }, "wgsl");
    expect(graph.fragment).toContain("texture_storage_" + viewDimension.replace("-", "_"));
    expect(graph.fragment).toContain(viewDimension === "3d" ? "textureLoad(auraGraph_resource_volume, vec3<i32>" : ").xy), i32((");
  });
});
