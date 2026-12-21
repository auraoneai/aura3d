import { describe, expect, it, vi } from "vitest";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice.js";
import { Renderer } from "../../../packages/rendering/src/Renderer.js";
import { TemporalHistory } from "../../../packages/rendering/src/TemporalHistory.js";
import { createDefaultShaderLibrary } from "../../../packages/rendering/src/ShaderLibrary.js";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial.js";
import { material } from "../../../packages/engine/src/agent-api/nodes/material.js";
import { texture } from "../../../packages/engine/src/agent-api/nodes/texture.js";
import { shaderGraph, type ShaderGraphDocument } from "../../../packages/engine/src/agent-api/nodes/shaderGraph.js";
import { TslNode, tsl } from "../../../packages/engine/src/agent-api/nodes/tsl/index.js";
import { lowerTslNodeForShaderGraph } from "../../../packages/engine/src/agent-api/nodes/tsl/graphLowering.js";

const makeRenderer = () => new Renderer(new MockRenderDevice(), {
  backend: "mock", width: 20, height: 20, shaderLibrary: createDefaultShaderLibrary()
}, new TemporalHistory());

describe("portable TSL material compiler", () => {
  it.each(["glsl", "wgsl"] as const)("shares lit and unlit stages through both %s entry points", backend => {
    for (const lit of [false, true]) {
      const options = { backend, colorNode: tsl.vec3(tsl.uv(), 0),
        ...(lit ? { normalNode: tsl.normalWorld, roughnessNode: tsl.uniform(0.4), metalnessNode: 0.2 } : {}) };
      const result = tsl.compile(options);
      const built = material.node(options).custom!;
      expect(result.spec).toEqual(built);
      expect(result.fragment).toEqual(built.glsl.fragment);
      expect(result.wgsl?.fragment).toEqual(built.wgsl?.fragment);
      expect(result.uniforms).toHaveLength(lit ? 1 : 0);
    }
    const invalid = { backend, positionNode: tsl.vec3(tsl.dFdx(tsl.uv().x)), roughnessNode: 0.5 };
    for (const compile of [tsl.compile, material.node]) expect(() => compile(invalid)).toThrow(/vertex stage/);
  });

  it("preserves shared function values, texture bindings and displaced depth across persistence", () => {
    const registry = tsl.createOperationRegistry();
    const gain = registry.register({ id: "example/gain@1", inputs: ["float"], output: "float", build: x => x.mul(0.1) });
    const shared = tsl.Fn(x => {
      const value = x.toVar();
      tsl.Loop({ start: 1, end: 4 }, ({ i }) => {
        const increment = gain(tsl.float(i));
        tsl.If(x.greaterThan(0.5), () => value.addAssign(increment)).Else(() => value.subAssign(increment));
      });
      return value;
    })(tsl.uniform(0.75, { name: "strength" }));
    expect(tsl.evaluate(lowerTslNodeForShaderGraph(shared) as typeof shared)).toEqual(tsl.evaluate(shared));
    const map = texture.data({ width: 1, height: 1, data: new Uint8Array([255, 128, 0, 255]) });
    const options = { positionNode: tsl.positionLocal.mul(shared), roughnessNode: shared,
      colorNode: tsl.texture(map, tsl.uv(), { name: "albedo" }).rgb.mul(shared) };
    const { graph, uniforms } = shaderGraph.fromTsl(options);
    const restored = shaderGraph.deserialize(shaderGraph.serialize(graph));
    expect(restored.resources?.map(r => r.name).sort()).toEqual(["albedo", "strength"]);
    expect(uniforms.albedo).toBe(map);
    for (const target of ["glsl", "wgsl"] as const) {
      const result = shaderGraph.compile(restored, target);
      expect(result.key).toBe(shaderGraph.compile(graph, target).key);
      expect(result.depth?.vertex).toContain(result.material!.vertex.outputs.position!);
      expect(result.vertex).toContain(result.material!.vertex.outputs.position!);
    }
    expect(tsl.compile(options).spec).toEqual(material.node({ graph: restored, uniforms }).custom);
  });

  it("never silently discards a dynamic persistent loop body", () => {
    const value = tsl.Fn(() => {
      const sum = tsl.float(0).toVar();
      tsl.Loop(tsl.uniform(3, { type: "int" }), () => sum.addAssign(1));
      return sum;
    })();
    // The serializable shader graph cannot hold a uniform-bound loop, so it still refuses it.
    expect(() => shaderGraph.fromTsl({ roughnessNode: value })).toThrow(/static integer bounds/);
    // Since 8e044730e0 (gap row 17) a lit material lowers it through the direct GLSL/WGSL emitters instead of
    // refusing: the loop keeps its uniform bound and body, and its result drives the lit roughness slot.
    const lit = tsl.compile({ roughnessNode: value });
    expect(lit.fragment).toMatch(/for \(int (\w+) = 0; \1 < \w*tslUniform0; \1\+\+\) \{\s*(\w+) \+= 1\.0;\s*\}/);
    const glslSum = /\b(tslv\d+) \+= 1\.0;/.exec(lit.fragment)![1]!;
    expect(lit.fragment).toContain(`float auraGraph_roughness = clamp(${glslSum}, 0.0, 1.0);`);
    const wgsl = (lit as unknown as { wgsl: { fragment: string } }).wgsl.fragment;
    expect(wgsl).toMatch(/for \(var (\w+): i32 = 0; \1 < aura\.\w*tslUniform0; \1\+\+\) \{\s*(\w+) \+= 1\.0;\s*\}/);
    const wgslSum = /\b(tslv\d+) \+= 1\.0;/.exec(wgsl)![1]!;
    expect(wgsl).toContain(`let auraGraph_roughness = clamp(${wgslSum}, 0.0, 1.0);`);
    expect(tsl.compile({ colorNode: tsl.vec3(value) }).fragment).toContain("for (");
  });

  it("diagnoses cycles before expanding an imperative expression", () => {
    const args: TslNode[] = [];
    const cyclic = new TslNode("float", { k: "op", op: "sin", args });
    args.push(cyclic);
    expect(() => shaderGraph.fromTslExpression(cyclic)).toThrow(/cycle/);
  });

  it("requires the registering factory even for a copied operation ID", () => {
    const registry = tsl.createOperationRegistry();
    const registered = registry.register({ id: "studio/double", inputs: ["float"], output: "float", build: x => x.mul(2) });
    const original = registered(tsl.time);
    const copy = new TslNode(original.type, original.data);
    expect(() => registry.serialize(copy)).toThrow(/Unregistered operation/);
    expect(() => tsl.compile({ colorNode: tsl.vec3(copy) })).toThrow(/Unregistered operation/);
    expect(() => tsl.compile({ roughnessNode: copy })).toThrow(/Unregistered operation/);
  });

  it("shares handler validation and rejects recursive compilation without poisoning retries", () => {
    const renderer = makeRenderer();
    const options = { colorNode: tsl.vec3(0.25), metalnessNode: 0.3 };
    for (const compile of [tsl.compile, material.node]) {
      expect(() => compile({ ...options, backend: "invalid" as never }, renderer)).toThrow(/Unknown nodes compiler backend/);
    }
    let recurse = true;
    const compile = vi.fn((graph: ShaderGraphDocument) => {
      if (recurse) material.node(options, renderer);
      return graph;
    });
    renderer.setNodesHandler({ backends: ["glsl"], compile });
    expect(() => tsl.compile(options, renderer)).toThrow(/Recursive nodes handler/);
    recurse = false;
    expect(material.node(options, renderer).custom).toEqual(tsl.compile(options, renderer).spec);
    expect(compile).toHaveBeenCalledTimes(2);
    const replace = vi.fn((graph: ShaderGraphDocument) => {
      renderer.setNodesHandler();
      return graph;
    });
    renderer.setNodesHandler({ backends: ["glsl"], compile: replace });
    expect(() => material.node(options, renderer)).toThrow(/changed during compilation/);
    expect(renderer.getNodesHandler()).toBeUndefined();
    renderer.dispose();
  });

  it("reuses a transformed graph with fresh runtime values", () => {
    const compiler = makeRenderer();
    const compile = vi.fn((graph: ShaderGraphDocument) => graph);
    compiler.setNodesHandler({ backends: ["glsl"], compile });
    for (const value of [0.25, 0.75]) {
      const built = material.node({ roughnessNode: tsl.uniform(value, { name: "strength" }) }, compiler).custom!;
      expect(built.uniforms![built.uniformAliases!.strength!]).toEqual({ type: "f32", value });
    }
    expect(compile).toHaveBeenCalledTimes(1);
    compiler.dispose();
  });

  it("partitions graph transforms by compiler and handler and rejects invalid operations", () => {
    const compiler = makeRenderer();
    const other = makeRenderer();
    const handler = (red: number) => ({
      backends: ["glsl"] as const, dispose: vi.fn(),
      compile: vi.fn((graph: ShaderGraphDocument) => ({
        ...graph, nodes: graph.nodes.map(n => n.type === "vec3" ? { ...n, value: [red, 0, 0] } : n)
      }))
    });
    const first = handler(0.5), second = handler(1);
    const options = { colorNode: tsl.color(0) };
    const original = material.node(options, other).custom!.glsl.fragment;
    compiler.setNodesHandler(first);
    const a = material.node(options, compiler).custom!.glsl.fragment;
    expect(a).not.toEqual(original);
    expect(tsl.compile(options, compiler).fragment).toEqual(a);
    const draw = (renderer: Renderer) => {
      const instance = createCustomShaderMaterial(material.node(options, renderer).custom!);
      try {
        expect(instance.compile(renderer.device).ok).toBe(true);
        return { source: instance.sources.glsl.fragment, key: instance.shaderKey };
      } finally {
        instance.dispose();
      }
    };
    const before = draw(compiler);
    compiler.setNodesHandler(first);
    expect(material.node(options, compiler).custom!.glsl.fragment).toEqual(a);
    expect(first.compile).toHaveBeenCalledTimes(1);
    expect(() => compiler.setNodesHandler({ ...second, backends: ["wgsl"] })).toThrow(/support glsl/);
    expect(first.dispose).not.toHaveBeenCalled();
    compiler.setNodesHandler(second);
    expect(first.dispose).toHaveBeenCalledTimes(1);
    expect(material.node(options, compiler).custom!.glsl.fragment).not.toEqual(a);
    const after = draw(compiler);
    expect(after.source).not.toEqual(before.source);
    expect(after.key).not.toEqual(before.key);
    expect(second.compile).toHaveBeenCalledTimes(1);
    expect(material.node(options, other).custom!.glsl.fragment).toEqual(original);
    compiler.setNodesHandler({ backends: ["glsl"], compile: graph => ({
      ...graph, nodes: graph.nodes.map(n => ({ ...n, op: "unknown" as never }))
    }) });
    expect(() => material.node(options, compiler)).toThrow(/unknown/);
    compiler.setNodesHandler({ backends: ["glsl"], compile: graph => ({
      ...graph, resources: [{ kind: "uniform", name: "extra", type: "f32" }]
    }) });
    expect(() => material.node(options, compiler)).toThrow(/resource layout/);
    const dispose = vi.fn();
    compiler.setNodesHandler({ backends: ["glsl"], compile: graph => graph, dispose });
    compiler.dispose();
    compiler.dispose();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(second.dispose).toHaveBeenCalledTimes(1);
    expect(() => material.node(options, compiler)).toThrow(/disposed/);
    other.dispose();
  });
});
