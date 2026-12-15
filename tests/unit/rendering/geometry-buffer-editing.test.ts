import { describe, expect, it } from "vitest";
import { cull } from "../../../packages/rendering/src/performance/FrustumCuller";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { defineAuraCustomGeometry } from "../../../packages/engine/src/agent-api/RootGeometry";
import { addAuraGeometryGroup, setAuraGeometryIndex } from "../../../packages/engine/src/agent-api/geometry/GeometrySpecOps";

describe("packed geometry edits", () => {
  it("extracts raw typed lanes from interleaved storage independently of shader conversion", () => {
    const g = Geometry.triangle();
    const ids = Uint32Array.of(16777217, 0xffffffff, 0);
    g.setAttribute("id", { data: ids, itemSize: 1 });
    g.setAttribute("signed", { data: Int8Array.of(-128, 0, 127), itemSize: 1, normalized: true });
    g.setAttribute("unsigned", { data: Uint16Array.of(0, 65535, 0), itemSize: 1, normalized: true });
    const id = g.getAttribute("id")!;
    expect(id.interleaved).toBe(true);
    expect(id.getComponent(0, 0)).toBe(16777217);
    const copy = id.toTypedArray();
    expect(copy).toEqual(ids);
    copy[0] = 0;
    expect(id.getX(0)).toBe(16777217);
    expect(g.getAttribute("signed")!.toTypedArray()).toEqual(Int8Array.of(-128, 0, 127));
    expect(g.getAttribute("signed")!.toArray()).toEqual(Float32Array.of(-1, 0, 1));
    expect(g.getAttribute("unsigned")!.toArray()).toEqual(Float32Array.of(0, 1, 0));
    g.dispose();
  });

  it("updates cached envelopes for shared position writes, assignment, edits and removal", () => {
    const g = Geometry.triangle();
    const shared = new Geometry(g.vertexBuffer);
    const box = g.bounds;
    expect(g.bounds).toBe(box);
    const delta = Float32Array.of(10, 0, 0, 0, 0, 0, 0, 0, 0);
    g.morphTargets = [{ positions: delta }];
    expect(g.bounds.max[0]).toBe(9.5);
    const { center, radius } = g.computeBoundingSphere();
    for (let step = 0; step <= 20; step++) {
      const x = -.5 + step / 2;
      expect(Math.hypot(x - center[0], -.5 - center[1])).toBeLessThanOrEqual(radius);
      const planes = Float64Array.of(1, 0, 0, -x, -1, 0, 0, x + 1, 0, 1, 0, 1, 0, -1, 0, 1, 0, 0, 1, 1, 0, 0, -1, 1);
      const packed = Float64Array.of(...g.bounds.min, ...g.bounds.max);
      expect(cull(packed, 1, planes, new Uint8Array(1))).toBe(1);
      if (x > .5) expect(cull(Float64Array.of(...box.min, ...box.max), 1, planes, new Uint8Array(1))).toBe(0);
    }
    delta[0] = 11;
    expect(g.bounds.max[0]).toBe(10.5);
    shared.getAttribute("position")!.setX(0, 5);
    expect(g.bounds.max[0]).toBe(16);
    g.morphTargets = undefined;
    expect(g.bounds.max[0]).toBe(5);
    shared.dispose();
    g.dispose();
  });

  it("synchronizes groups and range on index resize on native and root geometries", () => {
    const indices = [0, 1, 2, 0, 2, 3];
    const g = Geometry.triangle().setFromPoints([[0, 0], [1, 0], [1, 1], [0, 1]]);
    g.setIndex(indices).addGroup(0, 3, 0).addGroup(3, 3, 1).setDrawRange(1, 5);
    const quad = defineAuraCustomGeometry({ positions: g.getAttribute("position")!.toArray(), indices, groups: g.groups, drawRange: g.drawRange });
    expect(() => g.setIndex([0, 1, 4])).toThrow();
    expect(g.groups).toHaveLength(2);
    g.setIndex([0, 1, 2]);
    const tri = setAuraGeometryIndex(quad, [0, 1, 2]);
    expect(quad.groups).toHaveLength(2);
    for (const resized of [tri, g]) {
      expect(resized.groups).toBeUndefined();
      expect(resized.drawRange).toEqual({ start: 1, count: 2 });
    }
    expect(() => g.addGroup(3, 3, 1)).toThrow();
    expect(() => addAuraGeometryGroup(tri, 3, 3, 1)).toThrow();
    g.setIndex(indices).setDrawRange(0, Infinity).addGroup(0, 3, 2).addGroup(3, 3, 4);
    g.setIndex([...indices].reverse());
    expect(g.groups?.map((group) => group.materialIndex)).toEqual([2, 4]);
    g.setIndex(null);
    expect(g.groups).toBeUndefined();
    expect(g.drawRange?.count).toBe(4);
    g.dispose();
  });
});

describe("ObjectLoader geometry adapter", () => {
  it.each([true, false])("round trips both schemas with indexed=%s", (indexed) => {
    const g = Geometry.triangle();
    if (!indexed) g.setIndex(null);
    g.setAttribute("id", { data: Uint32Array.of(16777217, 0, 0xffffffff), itemSize: 1 });
    g.setAttribute("color", { data: Uint8Array.of(255, 0, 0, 0, 255, 0, 0, 0, 255), itemSize: 3, normalized: true });
    g.addGroup(0, 3, 7);
    g.morphTargets = [{ name: "raise", positions: [10, 0, 0, 0, 0, 0, 0, 0, 0], colors: [-1, 0, 0, 0, 0, 0, 0, 0, 0] }];
    const native = Geometry.fromJSON(JSON.parse(JSON.stringify(g.toJSON())));
    const wire = JSON.parse(JSON.stringify(native.toObjectLoaderJSON()));
    const restored = Geometry.fromObjectLoaderJSON(wire);
    expect(restored.toJSON()).toEqual(g.toJSON());
    wire.data.morphTargetsRelative = false;
    wire.data.morphAttributes.position[0].array = [9.5, -.5, 0, .5, -.5, 0, 0, .5, 0];
    wire.data.morphAttributes.color[0].array = [0, 0, 0, 0, 1, 0, 0, 0, 1];
    const absolute = Geometry.fromObjectLoaderJSON(wire);
    expect(absolute.toJSON()).toEqual(g.toJSON());
    expect(absolute.bounds.max[0]).toBe(9.5);
    for (const item of [g, native, restored, absolute]) item.dispose();
  });

  it("preserves explicitly wide indices across both schemas", () => {
    const g = Geometry.triangle();
    const wire = g.toObjectLoaderJSON();
    const restored = Geometry.fromObjectLoaderJSON({ ...wire, data: { ...wire.data, index: { type: "Uint32Array", array: [0, 1, 2] } } });
    const native = Geometry.fromJSON(restored.toJSON());
    expect(native.getIndex()).toBeInstanceOf(Uint32Array);
    expect(native.toObjectLoaderJSON().data.index?.type).toBe("Uint32Array");
    for (const item of [g, native, restored]) item.dispose();
  });

  it("fails at unsupported fields and unrepresentable values", () => {
    const g = Geometry.triangle();
    const wire = g.toObjectLoaderJSON();
    expect(() => Geometry.fromObjectLoaderJSON({ ...wire, metadata: { version: 99 } })).toThrow("metadata.version");
    expect(() => Geometry.fromObjectLoaderJSON({ ...wire, data: { ...wire.data, interleavedBuffers: {} } })).toThrow("data.interleavedBuffers");
    expect(() => Geometry.fromObjectLoaderJSON({ ...wire, data: { ...wire.data, index: { type: "Uint16Array", array: [0, 65536, 2] } } })).toThrow("data.index.array[1]");
    expect(() => g.setDrawRange(0, 2).toObjectLoaderJSON()).toThrow("drawRange");
    g.dispose();
  });
});

describe("dynamic geometry bounds on the render hot path", () => {
  // 6.0.0 gate: frustum culling reads geometry.bounds every frame, and geometry whose positions change every frame
  // recomputes it each time. The per-vertex getDecodedAttribute scan (two arrays per vertex) took about half of
  // Polarity Orbs' frame time and halved its frame rate. The scan must read the stream directly.
  it("recomputes changed bounds without per-vertex attribute reads", async () => {
    const { VertexBuffer } = await import("../../../packages/rendering/src/VertexBuffer");
    const g = Geometry.triangle();
    const original = g.bounds;
    const vb = g.vertexBuffer;
    vb.setAttribute(1, "position", [4, -3, 2]);
    const proto = VertexBuffer.prototype as unknown as Record<string, unknown>;
    const getAttribute = proto.getAttribute, getDecoded = proto.getDecodedAttribute;
    let perVertexReads = 0;
    proto.getAttribute = function (this: unknown, ...args: unknown[]) { perVertexReads += 1; return (getAttribute as (...a: unknown[]) => unknown).apply(this, args); };
    proto.getDecodedAttribute = function (this: unknown, ...args: unknown[]) { perVertexReads += 1; return (getDecoded as (...a: unknown[]) => unknown).apply(this, args); };
    try {
      const updated = g.bounds;
      expect(updated).not.toBe(original);
      expect(updated.max[0]).toBe(4);
      expect(updated.min[1]).toBe(-3);
      expect(updated.max[2]).toBe(2);
      expect(perVertexReads).toBe(0);
    } finally {
      proto.getAttribute = getAttribute;
      proto.getDecodedAttribute = getDecoded;
    }
    g.dispose();
  });

  it("matches the decoded per-vertex envelope for float, normalized integer and morph positions", () => {
    const reference = (g: Geometry) => {
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      const deltas = g.morphTargets?.map((t) => t.positions) ?? [];
      for (let i = 0; i < g.vertexBuffer.vertexCount; i++) {
        const p = g.vertexBuffer.getDecodedAttribute(i, "position");
        for (let a = 0; a < 3; a++) {
          let lo = p[a] ?? 0, hi = p[a] ?? 0;
          for (const d of deltas) { const c = d[i * 3 + a] ?? 0; if (c < 0) lo += c; if (c > 0) hi += c; }
          min[a] = Math.min(min[a]!, lo); max[a] = Math.max(max[a]!, hi);
        }
      }
      return { min, max };
    };
    const floats = Geometry.triangle();
    floats.morphTargets = [{ positions: Float32Array.of(0, 2, 0, -1, 0, 0, 0, 0, 3) }, { positions: Float32Array.of(0, -5, 0, 0, 0, 0, 0, 0, 0) }];
    expect(floats.refreshBounds()).toEqual(reference(floats));
    const packed = Geometry.triangle();
    packed.setAttribute("position", { data: Int16Array.of(-32768, 0, 100, 32767, -16384, 0, 0, 32767, -200), itemSize: 3, normalized: true });
    const box = packed.refreshBounds();
    expect(box).toEqual(reference(packed));
    expect(box.min[0]).toBe(-1);
    expect(box.max[1]).toBe(1);
    floats.dispose();
    packed.dispose();
  });
});
