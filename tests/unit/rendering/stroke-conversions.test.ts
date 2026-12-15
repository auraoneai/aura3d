import { describe, expect, it } from "vitest";
import { geometry } from "../../../packages/engine/src/agent-api/nodes/geometry";
import { lines } from "../../../packages/engine/src/agent-api/nodes/lines";
import { strokePath, strokeSegments, wireframeStrokeGeometry } from "../../../packages/engine/src/agent-api/nodes/strokes";
import { TslNode, construct } from "../../../packages/engine/src/agent-api/nodes/tsl/ir";
import { evaluateTsl } from "../../../packages/engine/src/agent-api/nodes/tsl/interpret";
import { lineNodeHandler } from "../../../packages/engine/src/agent-api/compiler/lines";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import type { SceneCompileContext } from "../../../packages/engine/src/contracts/compiler";
import type { RenderItem } from "../../../packages/rendering/src/contracts/renderItem";
import { ScreenSpaceLineMaterial } from "../../../packages/rendering/src/ScreenSpaceLineMaterial";
import { createDefaultShaderLibrary } from "../../../packages/rendering/src/ShaderLibrary";
import { DEFAULT_SCREEN_SPACE_LINE_SHADER_NAME } from "../../../packages/rendering/src/ShaderLibraryCore";
import { applyLineNodes, compileLineNodes } from "../../../packages/rendering/src/forward/LineNodes";

const points = [0, 0, 0, 3, 4, 0, 3, 0, 0];
const colors = [1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 0.25];
const indexed = { positions: points, colors, indices: [0, 2, 1] };

function mount(node: ReturnType<typeof strokePath.fromLine>) {
  const value = node.toJSON();
  const ctx = { canvas: { width: 640, height: 480 }, flags: resolveQrFlags({ options: "A3D_PARITY_LINES" }) } as unknown as SceneCompileContext;
  const items: RenderItem[] = [];
  const sink = { addItems(next: readonly RenderItem[]) { items.push(...next); }, feature() {} };
  lineNodeHandler.compile(value, ctx, sink as never);
  return {
    draw(handle?: unknown, time = 0) {
      lineNodeHandler.update!(value, handle as never, ctx, sink as never, time);
      return items.pop()!;
    },
    dispose() { lineNodeHandler.dispose!(value); }
  };
}

describe("stroke conversion and graph inputs", () => {
  it("preserves indexed linear RGBA, shared endpoints, authored distances and live edits", () => {
    const path = strokePath.fromLine({ ...indexed, distances: [2, 12, 6] }, { dashed: true, gapSize: 1, dashScale: 2, alphaToCoverage: true });
    expect(path.toJSON().distances).toEqual([2, 6, 12]);
    expect(strokePath.fromLine(indexed).toJSON().distances).toEqual([0, 3, 7]);
    const runtime = mount(path);
    try {
      const item = runtime.draw();
      const material = item.material as ScreenSpaceLineMaterial;
      expect(material.getParameter("u_lineDashScale")).toBe(2);
      expect(material.getParameter("u_lineCoverage")).toBe(1);
      expect(material.renderState.alphaToCoverage).toBe(true);
      const vertices = item.geometry.vertexBuffer;
      expect([0, 2, 4, 6].map(i => vertices.getAttribute(i, "lineDistance")[0])).toEqual([2, 6, 6, 12]);
      expect(vertices.getAttribute(2, "color")).toEqual([0, 0, 1, 0.25]);
      runtime.draw({ __parityL2AttributeUpdates: [
        { name: "position", offset: 1, array: [5, 2, 1] },
        { name: "color", offset: 1, array: [0.5, 1, 0, 0.5] }
      ] });
      for (const i of [2, 4]) {
        expect(vertices.getAttribute(i, "color")).toEqual([0.5, 1, 0, 0.5]);
        expect(vertices.getAttribute(i, "position")).toEqual([5, 2, 1]);
        expect(vertices.getAttribute(i, "lineDistance")).toEqual([6]);
      }
    } finally { runtime.dispose(); }
  });

  it("welds a split quad once and retains source colors, stable edge IDs and active bounds", () => {
    const positions = [0,0,0, 2,0,0, 2,1,0, 0,0,0, 2,1,0, 0,1,0];
    const mesh = { positions, colors: [...colors, ...colors], indices: [0,1,2,3,4,5] };
    const edges = wireframeStrokeGeometry(mesh);
    expect(edges.sourceIndices).toEqual([0,1,1,2,2,0,4,5,5,3]);
    expect(edges.positions).toHaveLength(30);
    expect(new Set(edges.edgeIds).size).toBe(5);
    expect(new Set(wireframeStrokeGeometry({ ...mesh, indices: [5,4,3,2,1,0] }).edgeIds)).toEqual(new Set(edges.edgeIds));
    expect(edges.bounds).toEqual({ min: [0,0,0], max: [2,1,0] });
    const source = { ...mesh, kind: "aura-custom-geometry" } as const;
    const stroke = strokeSegments.fromEdges(edges);
    expect(stroke.toJSON().linearColors).toEqual(strokeSegments.fromEdges(geometry.wireframe(source)).toJSON().linearColors);
    expect(strokeSegments.fromEdges(geometry.edges(source)).toJSON().linearColors).toHaveLength(8);
    const runtime = mount(stroke);
    try {
      expect(runtime.draw().geometry.bounds).toEqual(edges.bounds);
      const updated = runtime.draw({ __parityL2Geometry: { positions: points, colors, indices: [2,1], topology: "lines" } });
      expect(updated.geometry.bounds).toEqual({ min: [3,0,0], max: [3,4,0] });
      expect(updated.geometry.vertexBuffer.getAttribute(0, "color")).toEqual([0,0,1,0.25]);
      expect(updated.geometry.drawRange?.count).toBe(6);
    } finally { runtime.dispose(); }
  });

  it("uses a flat edge index across both shaders and reuses one program as time advances", () => {
    const edge = lines.edgeIndex();
    const time = new TslNode("float", { k: "builtin", name: "time" });
    const nodes = { widthNode: edge.add(time).add(1), fragmentNode: construct("vec3", [edge.add(time).sin(), 1, 0]) };
    expect(evaluateTsl(nodes.widthNode, { uv: [0, 3], time: 2 }).value[0]).toBe(6);
    const compiled = compileLineNodes(nodes);
    const shader = applyLineNodes(createDefaultShaderLibrary().compileSource(DEFAULT_SCREEN_SPACE_LINE_SHADER_NAME), compiled);
    expect(shader.vertex).toContain("gl_VertexID / 4");
    expect(shader.webgpu!.vertex).toContain("vertexIndex / 4u");
    expect(shader.fragment).toContain("flat in float v_lineEdge");
    expect(shader.webgpu!.fragment).toContain("@interpolate(flat) lineEdge");
    for (const stroke of [
      strokePath.fromLine(indexed, { nodes }),
      strokeSegments.fromLineSegments({ ...indexed, indices: [2,1,0,2] }, { nodes }),
      strokeSegments.fromEdges(wireframeStrokeGeometry({ positions: points }), { nodes })
    ]) {
      const runtime = mount(stroke);
      try {
        const material = runtime.draw().material as ScreenSpaceLineMaterial;
        expect(material.lineProgram?.key).toBe(compiled.key);
        expect(runtime.draw(undefined, 3).material).toBe(material);
        expect(material.getParameter("u_lineTime")).toBe(3);
      } finally { runtime.dispose(); }
    }
  });

  it("rejects malformed conversions and dash scales", () => {
    expect(() => strokePath.fromLine({ ...indexed, distances: [0,1,2] })).toThrow(/distances/);
    expect(() => strokeSegments.fromLineSegments(indexed)).toThrow(/even/);
    expect(() => strokePath.fromLine(indexed, { dashScale: -1 })).toThrow(/dashScale/);
    expect(() => new ScreenSpaceLineMaterial({ dashScale: 0 })).toThrow(/dashScale/);
  });
});
