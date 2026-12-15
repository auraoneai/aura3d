import { describe, expect, it, vi } from "vitest";
import { Sculptor, applySculptStroke, type SculptSplit, type SculptEdit } from "../../../packages/addons/src/tools/Sculptor";
import { TubePainter } from "../../../packages/addons/src/tools/TubePainter";

function sphere() {
  // Subdivide the octahedron, welding projected midpoints by edge.
  const positions = [0,0,1, 1,0,0, 0,1,0, -1,0,0, 0,-1,0, 0,0,-1];
  const indices: number[] = [], edges = new Map<string, number>();
  function midpoint(a: number, b: number) {
    const key = [a,b].sort().join("/");
    if (!edges.has(key)) {
      const p = [0,1,2].map(i => positions[a*3+i]! + positions[b*3+i]!);
      edges.set(key, positions.length / 3);
      positions.push(...p.map(x => x / Math.hypot(...p)));
    }
    return edges.get(key)!;
  }
  for (const a of [0,5]) for (let i = 1; i <= 4; i++) {
    const [b,c] = a === 0 ? [i, i%4+1] : [i%4+1, i];
    const x = midpoint(a,b), y = midpoint(b,c), z = midpoint(c,a);
    indices.push(a,x,z, x,b,y, z,y,c, x,y,z);
  }
  return { positions, indices, uvs: positions.filter((_,i) => i%3 !== 2),
    groups: [{ start: 0, count: 48, materialIndex: 0 }, { start: 48, count: 48, materialIndex: 1 }] };
}

describe("R187-284 indexed sculpting", () => {
  it("replays and cancels a camera drag with topology and exact undo", () => {
    const mesh = new Sculptor(sphere()), original = mesh.geometry();
    const element = Object.assign(new EventTarget(), {
      getBoundingClientRect: () => ({ left: 10, top: 20, width: 200, height: 100 })
    }) as unknown as HTMLElement;
    const pointer = (type: string, x = 120) => element.dispatchEvent(Object.assign(new Event(type), {
      pointerId: 1, button: 0, clientX: x, clientY: 65
    }));
    let stroke: readonly (SculptSplit | SculptEdit)[] = [];
    const controller = mesh.bindPointer(element, {
      cameraRay: ([x,y]) => ({ origin: [x,y,3], direction: [0,0,-1] }),
      radius: 0.45, strength: 0.1, subdivide: true, onStroke: edits => { stroke = edits; }
    });
    const drag = () => { pointer("pointerdown"); pointer("pointermove", 130); pointer("pointerup"); };
    drag();
    const edited = mesh.geometry();
    expect(stroke).toHaveLength(4);
    expect(mesh.topologyRevision).toBe(2);
    expect(edited.groups?.[1]?.start).toBe(60);
    expect(edited.indices.length).toBe(original.indices.length + 12);
    expect(edited.uvs?.length).toBe(original.uvs!.length + 4);
    expect(edited.positions.slice(3, original.positions.length)).toEqual(original.positions.slice(3));
    expect(edited.positions[2]).toBeGreaterThan(1);
    expect(edited.normals).toEqual(new Sculptor(edited).geometry().normals);
    applySculptStroke(mesh, stroke, "undo");
    expect(mesh.geometry()).toEqual(original);
    applySculptStroke(mesh, stroke, "redo");
    expect(mesh.geometry()).toEqual(edited);
    applySculptStroke(mesh, stroke, "undo");
    drag();
    expect(mesh.geometry()).toEqual(edited);
    controller.tool = "smooth";
    pointer("pointerdown"); pointer("pointercancel");
    expect(mesh.geometry()).toEqual(edited);
    controller.dispose();
    pointer("pointerdown");
    expect(mesh.geometry()).toEqual(edited);
  });

  it("reconstructs all resized streams from range payloads and counts", () => {
    const mesh = new Sculptor(sphere()), before = mesh.geometry();
    const streams = {
      positions: new Float32Array(before.positions.length + 3),
      normals: new Float32Array(before.normals.length + 3),
      uvs: new Float32Array(before.uvs!.length + 2),
      indices: new Uint32Array(before.indices.length + 6)
    };
    for (const key of Object.keys(streams) as (keyof typeof streams)[]) streams[key].set(before[key]!);
    const flush = () => {
      mesh.uploadChanges((stream, offset, data) => streams[stream].set(data, offset / 4));
      const result = mesh.geometry();
      expect(streams.positions.slice(0, mesh.vertexCount * 3)).toEqual(result.positions);
      expect(streams.normals.slice(0, mesh.vertexCount * 3)).toEqual(result.normals);
      expect(streams.uvs.slice(0, mesh.vertexCount * 2)).toEqual(result.uvs);
      expect(streams.indices.slice(0, mesh.indexCount)).toEqual(result.indices);
    };
    const split = mesh.subdivide(20);
    flush();
    mesh.applySplit(split, "undo");
    flush();
  });

  it("isolates overlapping shells and writes only changed position ranges", () => {
    const mesh = new Sculptor({ positions: [0,0,0, 2,0,0, 0,2,0, 0,0,0, 2,0,0, 0,2,0] });
    mesh.applyBrush({ face: 0, center: [0,0,0], radius: 1, strength: 0.1, tool: "smooth" });
    expect(mesh.geometry().positions[0]).toBeGreaterThan(0);
    expect(mesh.geometry().positions[9]).toBe(0);
    mesh.applyBrush({ face: 1, center: [0,0,0.5], radius: 1, strength: 0.1, tool: "pinch" });
    const writes: number[][] = [];
    mesh.uploadChanges((name, offset, data) => { if (name === "positions") writes.push([offset, data.byteLength]); });
    expect(writes).toEqual([[0,12], [36,12]]);
    mesh.uploadChanges(() => { throw Error("unexpected second write"); });
  });

  it("rejects over-budget subdivision and rolls back conflicting undo", () => {
    const mesh = new Sculptor(sphere(), { maxVertices: 19 });
    const split = mesh.subdivide(0);
    const after = mesh.geometry();
    expect(() => mesh.subdivide(1)).toThrow(/budget/);
    const edit = mesh.applyBrush({ center: [0,0,1], radius: 0.2, strength: 0.1 });
    expect(() => mesh.applySplit(split, "undo")).toThrow(/conflict/);
    mesh.applyEdit(edit, "undo");
    expect(mesh.geometry()).toEqual(after);
  });
});

describe("R187-293 tube strokes", () => {
  it("keeps capped strokes disconnected, with distinct RGBA and a 2:1 radius ratio", () => {
    const painter = new TubePainter({ radialSegments: 8 });
    painter.moveTo([0,0,0], { radius: 0.4, color: [1,0,0] });
    painter.stroke([0,0,1]);
    const red = painter.geometry()!, boundary = red.positions.length / 3;
    painter.moveTo([4,0,0], { radius: 0.2, color: [0,0,1] });
    expect(painter.geometry()).toEqual(red);
    painter.lineTo([4,0,1]);
    const tube = painter.geometry()!;
    expect(tube.positions.slice(0, red.positions.length)).toEqual(red.positions);
    expect(tube.indices.length).toBe(red.indices.length * 2);
    for (let i = 0; i < tube.indices.length; i += 3) {
      const ids = tube.indices.slice(i,i+3);
      expect(ids.every(id => id < boundary) || ids.every(id => id >= boundary)).toBe(true);
    }
    for (let id = 0; id < tube.positions.length / 3; id++) {
      expect(Array.from(tube.colors.slice(id*4, id*4+4))).toEqual(id < boundary ? [1,0,0,1] : [0,0,1,1]);
    }
    const r = (id: number, x: number) => Math.hypot(tube.positions[id*3]! - x, tube.positions[id*3+1]!);
    for (let i = 0; i < 18; i++) expect(Math.abs(r(i,0) / r(i+boundary,4) - 2)).toBeLessThan(0.02);
    painter.removeLastPoint(); painter.removeLastPoint();
    expect(painter.geometry()).toEqual(red);
  });

  it("tessellates one new ring on straight extensions and matches a fresh build", () => {
    const painter = new TubePainter({ capped: false, radialSegments: 4 });
    for (let z = 0; z < 10; z++) painter.addPoint([0,0,z]);
    painter.geometry();
    painter.stroke([0,0,10]);
    const cosine = vi.spyOn(Math, "cos");
    let incremental;
    try {
      incremental = painter.geometry();
      expect(cosine).toHaveBeenCalledTimes(5);
    } finally {
      cosine.mockRestore();
    }
    const fresh = new TubePainter({ capped: false, radialSegments: 4 });
    for (let z = 0; z <= 10; z++) fresh.addPoint([0,0,z]);
    expect(incremental).toEqual(fresh.geometry());
  });

  it("updates the previous bend and tail while retaining earlier frames through undo", () => {
    const painter = new TubePainter();
    painter.addPoint([0,0,0]); painter.addPoint([0,0,2]);
    const original = painter.geometry();
    painter.stroke([1,0,3], { radius: 0.1, color: [0,1,0] });
    const bent = painter.geometry()!;
    expect(bent.uvs[36]).toBe(1);
    expect(Array.from(bent.colors.slice(72,76))).toEqual([0,1,0,1]);
    expect(() => painter.stroke([1,0,4], { color: [NaN,1,0] })).toThrow(/color/);
    painter.removeLastPoint();
    expect(painter.geometry()).toEqual(original);
    painter.removeLastPoint(); painter.removeLastPoint();
    expect(painter.geometry()).toBeNull();
    painter.addPoint([1e9,0,0]); painter.addPoint([1e9,1,0]);
    expect(() => painter.geometry()).toThrow(/collapsed/);
  });
});
