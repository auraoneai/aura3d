import { expect, it } from "vitest";
import { VectorRenderer, type VectorRenderItem } from "../../../packages/addons/src/renderers/VectorRenderer";

const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const item = (topology: VectorRenderItem["geometry"]["topology"], positions: readonly (readonly number[])[]): VectorRenderItem => ({
  geometry: { topology, vertexBuffer: { vertexCount: positions.length, getAttribute: (index) => positions[index]! } }
});

it("R187-019 round-trips clipped geometry in reversed-depth order before and after resizing an SVG surface", () => {
  const renderer = new VectorRenderer({ width: 100, height: 100 });
  const items = [
    item("points", [[-0.5, 0, 0.9], [2, 2, 0.9]]),
    item("triangles", [[-2, 0, 0.1], [0, 1, 0.1], [0, -1, 0.1]]),
    { ...item("lines", [[-2, 0.5, 0.4], [0, 0.5, 0.4]]), modelMatrix: [...identity.slice(0, 12), 0.5, 0, 0, 1] }
  ];
  const view = { viewProjectionMatrix: identity, depthRange: "zero-to-one", depthOrder: "reversed" } as const;
  const attrs = new Map<string, string>();
  const surface = { innerHTML: "", setAttribute: (name: string, value: string) => attrs.set(name, value) };
  const svg = surface as unknown as SVGSVGElement;
  for (const [width, height] of [[100, 100], [200, 120]] as const) {
    renderer.setSize(width, height);
    const expected = [
      [[0, height * 0.75], [0, height * 0.25], [width / 2, 0], [width / 2, height]],
      [[0, height / 4], [width * 0.75, height / 4]],
      [[width / 4, height / 2]]
    ];
    const projection = renderer.project(items, view);
    expect(projection.primitives.map(({ topology }) => topology)).toEqual(["triangles", "lines", "points"]);
    for (const [index, primitive] of projection.primitives.entries()) {
      expect(primitive.points).toHaveLength(expected[index]!.length);
      for (const [pointIndex, point] of primitive.points.entries()) {
        expect(Math.abs(point[0] - expected[index]![pointIndex]![0]!)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(point[1] - expected[index]![pointIndex]![1]!)).toBeLessThanOrEqual(0.5);
      }
    }
    renderer.renderTo(svg, items, view);
    expect(attrs.get("viewBox")).toBe(`0 0 ${width} ${height}`);
    expect(surface.innerHTML).toContain(`points="${expected[0]!.map((point) => point.join(",")).join(" ")}"`);
    expect(surface.innerHTML).toContain(`points="${expected[1]!.map((point) => point.join(",")).join(" ")}"`);
    expect(surface.innerHTML).toContain(`cx="${expected[2]![0]![0]}" cy="${expected[2]![0]![1]}"`);
    expect(renderer.render(items, view)).toContain(surface.innerHTML);
  }
  const before = surface.innerHTML;
  expect(() => renderer.renderTo(svg, [{ ...items[0]!, style: { fill: "\u0000" } }], view)).toThrow(/valid XML characters/);
  expect(surface.innerHTML).toBe(before);
  renderer.dispose();
});
