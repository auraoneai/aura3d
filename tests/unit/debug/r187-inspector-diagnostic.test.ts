import { expect, it } from "vitest";
import type { ShaderGraphDocument } from "@aura3d/rendering/shader-graph";
import { ShaderGraphInspector } from "../../../packages/debug/src/ShaderGraphInspector";

it("R187-015 identifies the node and stage of a graph diagnostic without leaking authored IDs", () => {
  const graph: ShaderGraphDocument = {
    version: 1,
    stage: "compute",
    nodes: [{ id: "materialDepth", op: "input", type: "f32", name: "depth" }],
    statements: []
  };
  const report = new ShaderGraphInspector({ getShaderGraph: () => graph }).inspect("wgsl");
  expect(report).toMatchObject({ status: "error", stage: "compute" });
  const diagnostic = report.diagnostics.find(({ code }) => code === "invalid-stage");
  expect(diagnostic?.nodeIndex).toBe(0);
  expect(graph.nodes[diagnostic!.nodeIndex!]?.id).toBe("materialDepth");
  expect(JSON.stringify(report)).not.toContain("materialDepth");
});
