import { material } from "../../../packages/engine/src/agent-api/nodes/material.js";
import { pointsNodeHandler, spriteNodeHandler } from "../../../packages/engine/src/agent-api/compiler/lines.js";
import { describe, expect, it } from "vitest";
import { compileShaderGraph, validateShaderGraph } from "@aura3d/rendering/shader-graph";
import { migrateTslShaderGraph, shaderGraphMaterial, serializeShaderGraph, deserializeShaderGraph } from "../../../packages/engine/src/agent-api/nodes/shaderGraph.js";
import { compilePrimitiveControl } from "../../../packages/engine/src/agent-api/nodes/primitiveGraph.js";
import { tsl } from "../../../packages/engine/src/agent-api/nodes/tsl/index.js";

describe("native primitive material graphs", () => {
  it("evaluates animated diameter, tint and opacity from a round-tripped graph", () => {
    const migration = migrateTslShaderGraph({
      pointSizeNode: tsl.add(tsl.uniform(8), tsl.mul(tsl.sin(tsl.time), 4)),
      colorNode: tsl.vec4(1, 0.5, 0.25, 0.5), opacityNode: tsl.time, alphaTest: 0.2
    });
    const graph = deserializeShaderGraph(serializeShaderGraph(migration.graph));
    for (const target of ["glsl", "wgsl"] as const) {
      const result = compileShaderGraph(graph, target);
      expect(result.material?.vertex.outputs.pointSize).toContain("sin");
      expect(result.material?.fragment.outputs.pointSize).toBeUndefined();
    }
    const spec = shaderGraphMaterial({ ...migration, graph });
    const evaluate = compilePrimitiveControl(spec.primitiveGraph!, "points");
    expect(evaluate(0).sizeOrAngle).toBe(8);
    expect(evaluate(Math.PI / 2).sizeOrAngle).toBeCloseTo(12);
    expect(evaluate(0.5).rgba).toEqual([1, 0.5, 0.25, 0.25]);
    expect(spec.depthWrite).toBe(false);
    expect(spec.primitiveGraph?.graph.alphaTest).toBe(0.2);
    expect(() => compilePrimitiveControl(spec.primitiveGraph!, "sprite")).toThrow(/Incompatible/);
  });

  it("rotates a sprite around its native center with radians, preserving depth overrides", () => {
    const migration = migrateTslShaderGraph({ spriteRotationNode: tsl.mul(tsl.time, Math.PI) });
    const spec = shaderGraphMaterial({ ...migration, depthWrite: true });
    const evaluate = compilePrimitiveControl(spec.primitiveGraph!, "sprite");
    expect(evaluate(0.5).sizeOrAngle).toBeCloseTo(Math.PI / 2);
    expect(evaluate(1).sizeOrAngle).toBeCloseTo(Math.PI);
    expect(spec.depthWrite).toBe(true);
  });

  it("updates live draw uniforms and skips zero diameter without rebuilding", () => {
    const ctx = { flags: { on: () => true }, canvas: { width: 1600, clientWidth: 800 } } as never;
    const items: { material: { getParameter(name: string): unknown } }[] = [];
    const out = { feature() {}, addItems(batch: typeof items) { items.push(...batch); } } as never;
    const cloud = { kind: "points", positions: [[0, 0, 0]], sizeAttenuation: false,
      material: material.node({ pointSizeNode: tsl.mul(tsl.time, 10), opacityNode: tsl.time, alphaTest: 0.1 }) } as never;
    const sprite = { kind: "sprite", color: "#ff0000", material: material.node({ spriteRotationNode: tsl.time, alphaTest: 0.4 }) } as never;
    pointsNodeHandler.compile(cloud, ctx, out);
    spriteNodeHandler.compile(sprite, ctx, out);
    try {
      pointsNodeHandler.update?.(cloud, undefined, ctx, out, 0);
      expect(items).toHaveLength(0);
      pointsNodeHandler.update?.(cloud, undefined, ctx, out, 0.5);
      spriteNodeHandler.update?.(sprite, undefined, ctx, out, 0.5);
      expect(items[0]!.material.getParameter("u_pointSize")).toBe(10);
      expect(items[0]!.material.getParameter("u_baseColor")).toEqual([1, 1, 1, 0.5]);
      expect(items[0]!.material.getParameter("u_alphaCutoff")).toBe(0.1);
      expect(items[1]!.material.getParameter("u_baseColor")).toEqual([1, 0, 0, 1]);
      expect(items[1]!.material.getParameter("u_spriteRotation")).toBe(0.5);
      expect(items[1]!.material.getParameter("u_alphaCutoff")).toBe(0.4);
      spriteNodeHandler.update?.(sprite, undefined, ctx, out, 1.5);
      expect(items[2]!.material).toBe(items[1]!.material);
      expect(items[2]!.material.getParameter("u_spriteRotation")).toBe(1.5);
    } finally {
      pointsNodeHandler.dispose?.(cloud);
      spriteNodeHandler.dispose?.(sprite);
    }
  });

  it("modulates directional shadow occlusion in both fragment stages", () => {
    const migration = migrateTslShaderGraph({ shadowVisibilityNode: tsl.sin(tsl.time), opacityNode: tsl.uniform(0.7), alphaTest: 0.3 });
    const spec = shaderGraphMaterial(migration);
    expect(spec.custom?.depthWrite).toBe(false);
    for (const source of [spec.custom?.glsl.fragment, spec.custom?.wgsl?.fragment]) {
      expect(source).toContain("sin(auraGraph_time)");
      expect(source).toContain("1.0 - visibility");
      expect(source).toContain("auraGraph_resource_graphUniform0");
      expect(source).toContain("discard;");
    }
  });

  it("rejects mixed topologies, varying inputs and non-scalar controls", () => {
    const { graph } = migrateTslShaderGraph({ pointSizeNode: tsl.time });
    expect(validateShaderGraph({ ...graph, outputs: { ...graph.outputs, spriteRotation: graph.outputs!.pointSize } })[0]?.message).toMatch(/incompatible/);
    expect(() => tsl.compile({ pointSizeNode: 2 })).toThrow(/material.node/);
    expect(() => migrateTslShaderGraph({ spriteRotationNode: tsl.positionLocal.x })).toThrow(/unavailable/);
    expect(() => migrateTslShaderGraph({ pointSizeNode: tsl.vec3(1, 2, 3) })).toThrow(/cannot use/);
  });
});
