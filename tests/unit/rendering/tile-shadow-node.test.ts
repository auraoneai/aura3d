import { describe, expect, it, vi } from "vitest";
import { compileShaderGraph } from "../../../packages/rendering/src/program/ShaderGraphCompiler";
import { cubeFaceOf } from "../../../packages/rendering/src/shadows/LocalShadowBlocks";
import { planLocalShadowAtlas } from "../../../packages/rendering/src/shadows/ShadowAtlas";
import { TileShadowNode, TileShadowNodeHelper } from "../../../packages/rendering/src/shadows/TileShadowNode";

const atlas = planLocalShadowAtlas([1, 2].map(lightIndex => ({
  lightIndex, kind: "spot", size: 128, position: [0, 4, 0], direction: [0, -1, 0], range: 10
})), 256);

function fixture() {
  const node = new TileShadowNode();
  node.setView("left", atlas);
  node.setView("right", atlas);
  return node;
}

describe("R187-027 tiled shadows", () => {
  it("tracks the exact boundary, keeps offset taps inside each tile and labels the same IDs", () => {
    const node = fixture();
    const strokeRect = vi.fn();
    const fillText = vi.fn();
    new TileShadowNodeHelper(node).draw({ strokeRect, fillText }, "left", 512, 256);
    const ids = [];
    for (const u of [0.49999, 0.5]) {
      const key = node.locate("left", [u, 0.25])!;
      const read = (x: number) => x < 128 ? 0.25 : 0.75;
      const sample = node.sample(key, [u < 0.5 ? 1.001 : -0.001, 1], 0.75, read);
      ids.push(sample.tileId);
      expect(sample.x).toBe(u < 0.5 ? 127 : 128);
      expect(sample.y).toBe(127);
      expect(sample.visibility).toBe(u < 0.5 ? 0 : 1);
    }
    expect(ids).toEqual(["l1-f0", "l2-f0"]);
    expect(fillText.mock.calls.map(call => call[0])).toEqual(ids);
    expect(strokeRect.mock.calls).toEqual([[0, 128, 256, 128], [256, 128, 256, 128]]);
    expect(node.locate("left", [1, 0])).toBeUndefined();
    expect(node.locate("left", [0, 0.5])).toBeUndefined();
  });

  it("follows a camera through the +X/+Z face seam without fetching a neighbor", () => {
    const node = new TileShadowNode();
    const point = planLocalShadowAtlas([{
      lightIndex: 7, kind: "point", size: 128, position: [0, 0, 0], direction: [0, -1, 0], range: 10
    }], 512);
    node.setView("camera", point);
    const fillText = vi.fn();
    new TileShadowNodeHelper(node).draw({ strokeRect: vi.fn(), fillText }, "camera", 512, 512);
    const ids = [0.9999, 1, 1.0001].map(z => {
      const face = cubeFaceOf([1, 0, z]);
      const tile = point.tiles.find(t => t.face === face)!;
      const m = tile.viewProjection;
      const project = (row: number) => m[row]! + m[row + 8]! * z + m[row + 12]!;
      const w = project(3);
      const key = { view: "camera", lightIndex: 7, face };
      const tap = node.sample(key, [project(0) / w, project(1) / w], project(2) / w, (x, y) => {
        expect(node.locate("camera", [(x + 0.5) / 512, (y + 0.5) / 512])).toEqual(key);
        return 1;
      });
      expect(tap.tileId).toEqual(fillText.mock.calls[face]![0]);
      return tap.tileId;
    });
    expect(ids).toEqual(["l7-f0", "l7-f0", "l7-f4"]);
  });

  it.each(["glsl", "wgsl"] as const)("compiles a clamped comparison tap for %s", target => {
    const node = fixture();
    const tap = node.graph(node.locate("right", [0.5, 0])!, "tap", "shadowAtlas", "uv", "depth");
    const result = compileShaderGraph({
      version: 1, stage: "material", resources: [tap.resource],
      nodes: [
        { id: "uv", op: "input", type: "vec2", name: "uv0" },
        { id: "depth", op: "constant", type: "f32", value: 0.75 },
        ...tap.nodes
      ], outputs: { opacity: tap.output }
    }, target);
    expect(result.fragment).toContain(target === "glsl" ? "texelFetch" : "textureLoad");
    expect(result.fragment).toContain("clamp(");
    expect(result.fragment).toContain("255.0, 127.0");
    expect(result.fragment).toContain("step(");
    expect(tap.tileId).toBe("l2-f0");
  });

  it("invalidates only the affected views and lights, including captured graph bindings", () => {
    const node = fixture();
    const tap = (view: string, lightIndex: number) =>
      node.graph({ view, lightIndex, face: 0 }, "tap", "atlas", "uv", "depth");
    const left = tap("left", 1);
    const other = tap("left", 2);
    const right = tap("right", 1);
    node.invalidateLight(1, "left");
    expect([left, other, right].map(t => t.isCurrent())).toEqual([false, true, true]);
    expect(() => tap("left", 1)).toThrow(/Unbound/);
    node.setView("left", atlas);
    expect(other.isCurrent()).toBe(false);
    expect(left.isCurrent()).toBe(false);
    node.invalidateView("right");
    expect(right.isCurrent()).toBe(false);
    node.invalidateLight(1);
    expect(node.locate("left", [0, 0])).toBeUndefined();
    expect(tap("left", 2).isCurrent()).toBe(true);
  });

  it("rejects malformed layouts without losing an existing view", () => {
    const node = fixture();
    expect(() => node.setView("left", { ...atlas, tiles: [...atlas.tiles, atlas.tiles[0]!] })).toThrow(/Duplicate/);
    expect(() => node.setView("left", { ...atlas, atlasSize: 64 })).toThrow(/Invalid/);
    expect(node.locate("left", [0, 0])?.lightIndex).toBe(1);
  });
});
