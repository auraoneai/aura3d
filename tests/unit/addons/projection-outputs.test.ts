import { expect, it, vi } from "vitest";
import { SpatialDOMRenderer, type ProjectionTransform } from "../../../packages/addons/src/renderers/SpatialDOMRenderer";
import { VectorRenderer, type VectorGeometry } from "../../../packages/addons/src/renderers/VectorRenderer";

// These CPU projections do not use HTMLMesh's texture or a rendering device.
vi.mock("../../../packages/addons/src/renderers/HTMLMesh", () => ({ HTMLMesh: class {} }));

const translate = (x = 0, y = 0, z = 0) => [1,0,0,0, 0,1,0,0, 0,0,1,0, x,y,z,1];
const rotation = [0,1,0,0, -1,0,0,0, 0,0,1,0, 0,0,0,1];
const identity = translate();

class ElementStub {
  readonly ownerDocument = {
    createElement: () => new ElementStub(),
    createElementNS: (_ns: string, tag: string) => new ElementStub(tag)
  };
  readonly attrs = new Map<string, string>();
  readonly style = { getPropertyValue: () => "", getPropertyPriority: () => "", removeProperty: vi.fn() };
  children: ElementStub[] = [];
  constructor(readonly tag = "div") {}
  setAttribute(key: string, value: string) { this.attrs.set(key, value); }
  getAttribute(key: string) { return this.attrs.get(key) ?? null; }
  removeAttribute(key: string) { this.attrs.delete(key); }
  appendChild(child: ElementStub) { this.children.push(child); }
  replaceChildren(...children: ElementStub[]) { this.children = children; }
  remove() {}
  contains() { return false; }
}

it("composes a moving parent once per frame and projects the four CSS plane corners after resize", () => {
  const renderer = new SpatialDOMRenderer({ container: new ElementStub() as unknown as HTMLElement, width: 200, height: 100 });
  const element = new ElementStub() as unknown as HTMLElement;
  const localMatrix = vi.fn(() => identity);
  const parent = { localMatrix: translate(0.2), parent: { localMatrix } };
  const label = { id: "a", element, parent, worldMatrix: translate(0.1), mode: "perspective" as const };
  const labels = [label, { ...label, id: "b", element: new ElementStub() as unknown as HTMLElement }];
  for (const frame of [1, 2]) {
    const width = 200 * frame, height = 100 * frame;
    renderer.setSize(width, height);
    const sampleDepth = vi.fn(() => 1);
    renderer.render(labels, { viewProjectionMatrix: identity, sampleDepth });
    expect(localMatrix).toHaveBeenCalledTimes(frame);
    const css = element.style.transform.match(/^matrix3d\((.*?)\)/)![1].split(",").map(Number);
    for (const x of [-20, 20]) for (const y of [-10, 10]) {
      const u = 0.3 + x * 0.01, v = -y * 0.01;
      const w = x * css[3] + y * css[7] + css[15];
      expect((x * css[0] + y * css[4] + css[12]) / w).toBeCloseTo(width * (1 + (frame === 1 ? u : -v)) / 2);
      expect((x * css[1] + y * css[5] + css[13]) / w).toBeCloseTo(height * (1 - (frame === 1 ? v : u)) / 2);
    }
    localMatrix.mockReturnValue(rotation);
  }
  renderer.dispose();
});

it.each(["standard", "reversed"] as const)("suppresses hidden hits in %s depth and restores them on exposure", (depthOrder) => {
  const renderer = new SpatialDOMRenderer({ container: new ElementStub() as unknown as HTMLElement, width: 200, height: 100 });
  const element = new ElementStub() as unknown as HTMLElement;
  const labels = [{ id: "button", element, worldMatrix: translate(0.5, 0), interactive: true }];
  const sampleDepth = vi.fn((): number => depthOrder === "standard" ? 0.4 : 0.6);
  const view = { viewProjectionMatrix: identity, depthOrder, viewport: { x: 10, y: 20, width: 100, height: 60 }, sampleDepth };
  renderer.render(labels, view);
  expect(sampleDepth).toHaveBeenCalledWith(85, 50);
  expect(element.style.pointerEvents).toBe("none");
  expect(element.style.display).toBe("none");
  sampleDepth.mockReturnValue(0.5);
  renderer.render(labels, view);
  expect(element.style.pointerEvents).toBe("auto");
  expect(element.getAttribute("aria-hidden")).toBeNull();
  sampleDepth.mockReturnValue(NaN);
  expect(() => renderer.render(labels, view)).toThrow(/depth/);
  expect(element.style.pointerEvents).toBe("auto");
  renderer.dispose();
});

function geometry(topology: VectorGeometry["topology"], ...vertices: number[][]): VectorGeometry {
  return { topology, vertexBuffer: { vertexCount: vertices.length, getAttribute: (i) => vertices[i] } };
}

it("round-trips sorted, clipped vertices into a reusable SVG after resize and preserves earlier snapshots", () => {
  const renderer = new VectorRenderer({ width: 100, height: 50 });
  const surface = new ElementStub("svg");
  const view = { viewProjectionMatrix: identity, depthOrder: "reversed" as const, depthRange: "zero-to-one" as const };
  const items = [
    { geometry: geometry("points", [0,0,0.75], [0,0,-1]) },
    { geometry: geometry("triangles", [-2,0,0.25], [0,1,0.25], [0,-1,0.25]) },
    { geometry: geometry("lines", [-2,0,0.5], [2,0,0.5]) }
  ];
  const initial = renderer.project(items, view);
  expect(initial.primitives.map(p => p.itemIndex)).toEqual([1,2,0]);
  expect(initial.primitives[0].vertices).toEqual([[0,37.5,0.25],[0,12.5,0.25],[50,0,0.25],[50,50,0.25]]);
  renderer.updateSurface(surface as unknown as SVGSVGElement, initial);
  expect(surface.children[0].children.map(n => n.tag)).toEqual(["polygon", "polyline", "circle"]);
  renderer.setSize(200, 100);
  const updated = renderer.project(items, view);
  renderer.updateSurface(surface as unknown as SVGSVGElement, updated);
  expect(surface.children).toHaveLength(1);
  expect(surface.getAttribute("viewBox")).toBe("0 0 200 100");
  const [polygon,line,point] = surface.children[0].children;
  expect(polygon.getAttribute("points")).toBe("0,75 0,25 100,0 100,100");
  expect(line.getAttribute("points")).toBe("0,50 200,50");
  expect(point.getAttribute("cx")).toBe("100");
  expect(renderer.renderProjected(initial)).toContain('points="0,25 100,25"');
  expect(renderer.renderProjected(updated)).toBe(renderer.render(items, view));
  renderer.dispose();
  expect(() => renderer.updateSurface(surface as unknown as SVGSVGElement, updated)).toThrow(/disposed/);
});

it("applies weighted position deltas before geometry, model and parent transforms, and detects cycles", () => {
  const renderer = new VectorRenderer({ width: 100, height: 100 });
  const item = {
    geometry: geometry("points", [0,0,0]),
    geometryMatrix: translate(0.125), modelMatrix: translate(0.125), parent: { localMatrix: rotation },
    morphTargets: [{ positions: [[0.5,0,0] as const] }], morphWeights: [0.5]
  };
  const view = { viewProjectionMatrix: identity };
  expect(renderer.project([item], view).primitives[0].vertices).toEqual([[50,25,0]]);
  const parent: { localMatrix: number[]; parent?: ProjectionTransform } = { localMatrix: rotation };
  parent.parent = parent;
  expect(() => renderer.project([{ ...item, parent }], view)).toThrow(/Cycle/);
  expect(() => renderer.project([{ ...item, morphWeights: [] }], view)).toThrow(/weights/);
});

it("reads packed geometry deltas using vertex indices and preserves base positions", () => {
  const renderer = new VectorRenderer({ width: 100, height: 100 });
  const mesh = {
    ...geometry("points", [0,0,0], [0.25,0,0]),
    indexBuffer: { data: [1,0] },
    morphTargets: [{ positions: new Float32Array([0,0,0, 0.5,0,0]) }]
  };
  const view = { viewProjectionMatrix: identity };
  const projected = renderer.project([{ geometry: mesh, morphWeights: [0.5] }], view);
  expect(projected.primitives.map(p => p.vertices[0][0])).toEqual([75,50]);
  expect(renderer.project([{ geometry: mesh }], view).primitives[0].vertices[0][0]).toBe(62.5);
});
