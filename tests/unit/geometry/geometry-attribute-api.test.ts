/**
 * Named-attribute API on the rendering `Geometry`: set / get / has / delete, index, groups, draw range, bounds,
 * normals, tangents, transforms, merge, non-indexed conversion and clone. Uploads are checked on the mock device,
 * which records every buffer write, so the byte counts here are exact.
 */
import { describe, expect, it } from "vitest";
import { Geometry, GeometryAttribute, IndexBuffer, MockRenderDevice, VertexBuffer, VertexFormat } from "../../../packages/rendering/src";

const close = (actual: ArrayLike<number>, expected: readonly number[], digits = 5): void => {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i += 1) expect(actual[i]).toBeCloseTo(expected[i]!, digits);
};

/** A unit quad in the XY plane facing +Z: 4 vertices, 2 triangles, UVs 0..1. */
function quad(): Geometry {
  const vertices = new VertexBuffer(VertexFormat.P3N3T2, 4);
  const corners = [[0, 0], [1, 0], [1, 1], [0, 1]] as const;
  corners.forEach(([x, y], index) => {
    vertices.setAttribute(index, "position", [x, y, 0]);
    vertices.setAttribute(index, "normal", [0, 0, 1]);
    vertices.setAttribute(index, "uv", [x, y]);
  });
  return new Geometry(vertices, new IndexBuffer([0, 1, 2, 0, 2, 3], 4));
}

describe("Geometry named attributes", () => {
  it("lists, finds and reads the attributes a geometry already has", () => {
    const geometry = quad();
    expect(geometry.attributeNames).toEqual(["position", "normal", "uv"]);
    expect(geometry.hasAttribute("uv")).toBe(true);
    expect(geometry.hasAttribute("color")).toBe(false);
    expect(geometry.getAttribute("color")).toBeUndefined();

    const position = geometry.getAttribute("position")!;
    expect(position).toBeInstanceOf(GeometryAttribute);
    expect([position.itemSize, position.count, position.type, position.normalized, position.instanced]).toEqual([3, 4, "float32", false, false]);
    expect([position.stride, position.offset, position.interleaved]).toEqual([32, 0, true]);
    expect([position.getX(2), position.getY(2), position.getZ(2)]).toEqual([1, 1, 0]);
    expect(geometry.getAttribute("uv")!.offset).toBe(24);
    close(position.toArray(), [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
  });

  it("adds a builtin and a custom attribute, keeping the existing data", () => {
    const geometry = quad();
    geometry.setAttribute("color", { data: new Float32Array([1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1, 1, 1, 1, 1]), itemSize: 4 });
    geometry.setAttribute("heat", { data: new Uint8Array([0, 51, 204, 255]), itemSize: 1, normalized: true });

    expect(geometry.attributeNames).toEqual(["position", "normal", "uv", "color", "heat"]);
    close(geometry.getAttribute("position")!.toArray(), [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
    close(geometry.getAttribute("uv")!.toArray(), [0, 0, 1, 0, 1, 1, 0, 1]);
    close(geometry.getAttribute("color")!.toArray().slice(4, 8), [0, 1, 0, 1]);

    const heat = geometry.getAttribute("heat")!;
    expect([heat.type, heat.normalized, heat.itemSize]).toEqual(["uint8", true, 1]);
    close(heat.toArray(), [0, 0.2, 0.8, 1]);
    // A custom attribute binds by its name at a pooled shader location.
    const descriptor = geometry.vertexBuffer.format.getAttribute("custom:heat");
    expect([descriptor.shaderName, descriptor.shaderLocation]).toEqual(["heat", 3]);
    // Offsets and the stride stay 4-byte aligned although the attribute is one byte.
    expect(geometry.vertexBuffer.format.stride % 4).toBe(0);
    expect(descriptor.offset % 4).toBe(0);
  });

  it("reads the new stride the first time a retained attribute sees a layout change", () => {
    const geometry = quad();
    geometry.deleteAttribute("normal");
    geometry.deleteAttribute("uv");
    const position = geometry.getAttribute("position")!;
    expect(position.interleaved).toBe(false);
    geometry.setAttribute("color", { data: new Float32Array(16), itemSize: 4 });
    expect(position.interleaved).toBe(true);
    geometry.deleteAttribute("color");
    expect(position.interleaved).toBe(false);
  });

  it("rejects data that does not fit the vertex count and leaves the geometry unchanged", () => {
    const geometry = quad();
    expect(() => geometry.setAttribute("color", { data: new Float32Array(12), itemSize: 4 })).toThrow(/4 vertices/);
    expect(() => geometry.setAttribute("color", { data: new Float32Array(7), itemSize: 4 })).toThrow(/multiple of itemSize/);
    expect(() => geometry.setAttribute("color", { data: [1, Number.NaN, 0, 1], itemSize: 4 })).toThrow(/finite/);
    expect(geometry.attributeNames).toEqual(["position", "normal", "uv"]);
  });

  it("deletes an attribute and refuses to delete position", () => {
    const geometry = quad();
    expect(geometry.deleteAttribute("uv")).toBe(true);
    expect(geometry.deleteAttribute("uv")).toBe(false);
    expect(geometry.attributeNames).toEqual(["position", "normal"]);
    expect(geometry.vertexBuffer.format.stride).toBe(24);
    close(geometry.getAttribute("normal")!.toArray(), [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
    expect(() => geometry.deleteAttribute("position")).toThrow(/position/);
  });

  it("writes through to a normalized integer attribute in shader units and clamps to its range", () => {
    const geometry = quad();
    geometry.setAttribute("tint", { data: new Uint8Array(16), itemSize: 4, normalized: true });
    const tint = geometry.getAttribute("tint")!;
    tint.setXYZW(1, 1, 0.5, 0, 2);
    expect(geometry.vertexBuffer.getAttribute(1, "custom:tint")).toEqual([255, 128, 0, 255]);
    close([tint.getX(1), tint.getY(1), tint.getZ(1), tint.getW(1)], [1, 128 / 255, 0, 1]);
    expect(() => tint.setX(9, 1)).toThrow(/out of range/);
    expect(() => tint.setX(0, Number.NaN)).toThrow(/finite/);
  });

  it("stores a Uint8ClampedArray as bytes and clamps later writes the way that array type does", () => {
    const geometry = quad();
    // The typed array has already clamped and rounded its input: 300 -> 255, -20 -> 0, 1.5 -> 2, 2.5 -> 2.
    geometry.setAttribute("level", { data: new Uint8ClampedArray([300, -20, 1.5, 2.5]), itemSize: 1 });
    const level = geometry.getAttribute("level")!;
    expect([level.type, level.normalized]).toEqual(["uint8", false]);
    expect(Array.from(level.toArray())).toEqual([255, 0, 2, 2]);
    // Writes through the attribute saturate and round ties to even, matching Uint8ClampedArray element by element.
    const inputs = [300, -20, 1.5, 2.5, 126.5, 127.5, 254.6, 0.49];
    const reference = Array.from(new Uint8ClampedArray(inputs));
    const written = inputs.map((value) => { level.setX(0, value); return level.getX(0); });
    expect(written).toEqual(reference);
    expect(reference).toEqual([255, 0, 2, 2, 126, 128, 255, 0]);
    // Wider integer types saturate too.
    geometry.setAttribute("wide", { data: new Int16Array(4), itemSize: 1 });
    const wide = geometry.getAttribute("wide")!;
    expect([wide.setX(1, 40000).getX(1), wide.setX(1, -40000).getX(1), wide.setX(1, -2.5).getX(1)]).toEqual([32767, -32768, -2]);
  });

  it("does not change another geometry that shares the same buffers", () => {
    const a = quad();
    const b = new Geometry(a.vertexBuffer, a.indexBuffer);
    b.setAttribute("color", { data: new Float32Array(16).fill(1), itemSize: 4 });
    b.getAttribute("position")!.setXYZ(0, 9, 9, 9);
    expect(a.attributeNames).toEqual(["position", "normal", "uv"]);
    expect(a.getAttribute("position")!.getX(0)).toBe(0);
    expect(b.getAttribute("position")!.getX(0)).toBe(9);
    expect(a.vertexBuffer.disposed).toBe(false);
  });
});

describe("Geometry dynamic updates", () => {
  it("uploads only the bytes of the element that was written", () => {
    const device = new MockRenderDevice();
    const geometry = quad();
    geometry.uploadVertexBuffers(device);
    expect(device.getBufferUploadStats()).toMatchObject({ updates: 0, bytes: 0 });

    geometry.getAttribute("position")!.setXYZ(2, 1, 2, 0);
    const [buffer] = geometry.uploadVertexBuffers(device);
    expect(device.getBufferUploadStats()).toEqual({ updates: 1, bytes: 12, vertexUpdates: 1, vertexBytes: 12, indexUpdates: 0, indexBytes: 0 });
    // The device copy holds the new value at vertex 2 (stride 32, offset 0).
    close(new Float32Array(device.readBuffer(buffer!, 64, 12).buffer), [1, 2, 0]);

    geometry.uploadVertexBuffers(device);
    expect(device.getBufferUploadStats()).toMatchObject({ updates: 1, bytes: 12 });
  });

  it("uploads writes far apart as separate ranges, not as everything in between", () => {
    const device = new MockRenderDevice();
    const vertices = new VertexBuffer(VertexFormat.P3, 1000);
    const geometry = new Geometry(vertices, null, "points");
    geometry.uploadVertexBuffers(device);

    const position = geometry.getAttribute("position")!;
    position.setXYZ(0, 1, 1, 1);
    position.setXYZ(999, 2, 2, 2);
    const [buffer] = geometry.uploadVertexBuffers(device);
    expect(device.getBufferUploadStats()).toMatchObject({ updates: 2, bytes: 24 });
    close(new Float32Array(device.readBuffer(buffer!, 0, 12).buffer), [1, 1, 1]);
    close(new Float32Array(device.readBuffer(buffer!, 999 * 12, 12).buffer), [2, 2, 2]);
  });

  it("merges ranges that touch and falls back to one bounding upload past 32 ranges", () => {
    const device = new MockRenderDevice();
    const geometry = new Geometry(new VertexBuffer(VertexFormat.P3, 200), null, "points");
    geometry.uploadVertexBuffers(device);
    const position = geometry.getAttribute("position")!;

    position.setXYZ(10, 1, 1, 1);
    position.setXYZ(11, 1, 1, 1);
    position.setXYZ(12, 1, 1, 1);
    geometry.uploadVertexBuffers(device);
    expect(device.getBufferUploadStats()).toMatchObject({ updates: 1, bytes: 36 });

    for (let index = 0; index < 200; index += 4) position.setX(index, 3); // 50 separate 4-byte ranges
    geometry.uploadVertexBuffers(device);
    // One upload from vertex 0.x to vertex 196.x inclusive.
    expect(device.getBufferUploadStats()).toMatchObject({ updates: 2, bytes: 36 + 196 * 12 + 4 });
  });

  it("uploads a bulk write, addUpdateRange and needsUpdate as the range they cover", () => {
    const device = new MockRenderDevice();
    const geometry = new Geometry(new VertexBuffer(VertexFormat.P3N3T2, 100), null, "points");
    geometry.uploadVertexBuffers(device);
    const uv = geometry.getAttribute("uv")!;

    uv.set([0.1, 0.2, 0.3, 0.4, 0.5, 0.6], 10); // three elements: two strides plus one vec2
    geometry.uploadVertexBuffers(device);
    expect(device.getBufferUploadStats().bytes).toBe(2 * 32 + 8);

    // Direct writes to the buffer, then mark five elements.
    new Float32Array(uv.buffer.data)[(50 * 32 + 24) / 4] = 0.75;
    uv.addUpdateRange(50, 5);
    geometry.uploadVertexBuffers(device);
    expect(device.getBufferUploadStats().bytes).toBe(72 + 4 * 32 + 8);
    expect(uv.getX(50)).toBe(0.75);

    const before = uv.version;
    uv.needsUpdate = true;
    expect(uv.version).toBeGreaterThan(before);
    geometry.uploadVertexBuffers(device);
    expect(device.getBufferUploadStats().bytes).toBe(72 + 136 + 99 * 32 + 8);
  });

  it("a plain VertexBuffer write keeps the previous single bounding-range upload", () => {
    const device = new MockRenderDevice();
    const vertices = new VertexBuffer(VertexFormat.P3, 100);
    vertices.upload(device);
    vertices.setAttribute(0, "position", [1, 1, 1]);
    vertices.setAttribute(99, "position", [2, 2, 2]);
    vertices.upload(device);
    expect(device.getBufferUploadStats()).toMatchObject({ updates: 1, bytes: 1200 });
  });

  it("replacing an attribute with the same shape keeps the device buffer and uploads that attribute only", () => {
    const device = new MockRenderDevice();
    const geometry = quad();
    const [before] = geometry.uploadVertexBuffers(device);
    geometry.setAttribute("uv", { data: new Float32Array([0, 0, 2, 0, 2, 2, 0, 2]), itemSize: 2 });
    const [after] = geometry.uploadVertexBuffers(device);
    expect(after).toBe(before);
    // From vertex 0's uv to vertex 3's uv: three strides plus one vec2.
    expect(device.getBufferUploadStats()).toMatchObject({ updates: 1, bytes: 3 * 32 + 8 });
    close(geometry.getAttribute("uv")!.toArray(), [0, 0, 2, 0, 2, 2, 0, 2]);
  });

  it("passes the usage hint to the device when the buffer is allocated", () => {
    const device = new MockRenderDevice();
    const geometry = quad();
    const position = geometry.getAttribute("position")!;
    expect(position.usage).toBe("dynamic");
    position.setUsage("stream");
    expect(geometry.getAttribute("uv")!.usage).toBe("stream"); // one interleaved buffer
    const [buffer] = geometry.uploadVertexBuffers(device);
    expect((buffer as { usageHint?: string }).usageHint).toBe("stream");

    const plain = quad();
    const [untouched] = plain.uploadVertexBuffers(device);
    expect((untouched as { usageHint?: string }).usageHint).toBeUndefined();
  });

  it("writes indices of the same count in place and uploads only the index bytes", () => {
    const device = new MockRenderDevice();
    const geometry = quad();
    const before = geometry.indexBuffer!.upload(device);
    geometry.setIndex([0, 2, 1, 0, 3, 2]);
    expect(Array.from(geometry.getIndex()!)).toEqual([0, 2, 1, 0, 3, 2]);
    expect(geometry.indexBuffer!.upload(device)).toBe(before);
    expect(device.getBufferUploadStats()).toEqual({ updates: 1, bytes: 12, vertexUpdates: 0, vertexBytes: 0, indexUpdates: 1, indexBytes: 12 });

    geometry.setIndex([0, 1, 2]);
    expect(geometry.getIndex()!.length).toBe(3);
    expect(() => geometry.setIndex([0, 1, 4])).toThrow(/outside vertex count/);
    geometry.setIndex(null);
    expect(geometry.getIndex()).toBeNull();
  });
});

describe("Geometry instanced attributes", () => {
  it("stores a per-instance attribute in its own stream with the requested divisor", () => {
    const geometry = quad();
    geometry.setAttribute("offset", { data: new Float32Array([0, 0, 0, 2, 0, 0, 4, 0, 0]), itemSize: 3, instanced: true });
    geometry.setAttribute("tintIndex", { data: new Uint16Array([3, 1]), itemSize: 1, meshPerAttribute: 2, integer: true });

    const offset = geometry.getAttribute("offset")!;
    expect([offset.instanced, offset.meshPerAttribute, offset.count, offset.interleaved]).toEqual([true, 1, 3, false]);
    const tint = geometry.getAttribute("tintIndex")!;
    expect([tint.instanced, tint.meshPerAttribute, tint.count, tint.type]).toEqual([true, 2, 2, "uint16"]);
    expect(geometry.getAttribute("position")!.instanced).toBe(false);

    const streams = geometry.vertexBuffer.format.streams.map((stream) => [stream.slot, stream.stepMode, stream.divisor, stream.stride]);
    expect(streams).toEqual([[0, "vertex", 0, 32], [1, "instance", 1, 12], [2, "instance", 2, 4]]);
    expect(geometry.additionalVertexBuffers.map((buffer) => buffer.vertexCount)).toEqual([3, 2]);
  });

  it("interleaves instanced attributes of the same count and divisor in one stream", () => {
    const geometry = quad();
    geometry.setAttribute("offset", { data: new Float32Array(9), itemSize: 3, instanced: true });
    geometry.setAttribute("spin", { data: new Float32Array([0.1, 0.2, 0.3]), itemSize: 1, instanced: true });
    expect(geometry.vertexBuffer.format.streams.map((stream) => [stream.slot, stream.stride])).toEqual([[0, 32], [1, 16]]);
    expect(geometry.getAttribute("spin")!.interleaved).toBe(true);
    expect(geometry.getAttribute("spin")!.buffer).toBe(geometry.getAttribute("offset")!.buffer);
  });

  it("uploads every stream and a write to one instance uploads that record only", () => {
    const device = new MockRenderDevice();
    const geometry = quad();
    geometry.setAttribute("offset", { data: new Float32Array(300), itemSize: 3, instanced: true });
    const first = geometry.uploadVertexBuffers(device, 100);
    expect(first.length).toBe(2);
    geometry.getAttribute("offset")!.setXYZ(57, 1, 2, 3);
    const second = geometry.uploadVertexBuffers(device, 100);
    expect(second[1]).toBe(first[1]);
    expect(device.getBufferUploadStats()).toMatchObject({ updates: 1, bytes: 12 });
    close(new Float32Array(device.readBuffer(second[1]!, 57 * 12, 12).buffer), [1, 2, 3]);
    // Drawing more instances than the stream holds is rejected before any upload.
    expect(() => geometry.uploadVertexBuffers(device, 101)).toThrow(/requires 101 records/);
  });

  it("deleting the last attribute of an instance stream removes the stream", () => {
    const geometry = quad();
    geometry.setAttribute("offset", { data: new Float32Array(9), itemSize: 3, instanced: true });
    expect(geometry.deleteAttribute("offset")).toBe(true);
    expect(geometry.vertexBuffer.format.streams.length).toBe(1);
    expect(geometry.additionalVertexBuffers.length).toBe(0);
  });
});

describe("Geometry groups, draw range and bounds", () => {
  it("adds and clears groups and validates their range", () => {
    const geometry = quad();
    geometry.addGroup(0, 3, 0).addGroup(3, 3, 1);
    expect(geometry.groups).toEqual([{ start: 0, count: 3, materialIndex: 0 }, { start: 3, count: 3, materialIndex: 1 }]);
    expect(() => geometry.addGroup(3, 4)).toThrow(/outside the 6 drawn elements/);
    expect(() => geometry.addGroup(0, 3, -1)).toThrow(/materialIndex/);
    expect(geometry.clearGroups().groups).toBeUndefined();
  });

  it("clamps the draw range to the geometry", () => {
    const geometry = quad();
    expect(geometry.setDrawRange(3, 3).drawRange).toEqual({ start: 3, count: 3 });
    expect(geometry.setDrawRange(3, Number.POSITIVE_INFINITY).drawRange).toEqual({ start: 3, count: 3 });
    expect(geometry.setDrawRange(4, 100).drawRange).toEqual({ start: 4, count: 2 });
    expect(() => geometry.setDrawRange(-1, 3)).toThrow(/start/);
  });

  it("recomputes the bounding box and sphere after positions change", () => {
    const geometry = quad();
    expect(geometry.computeBoundingBox()).toEqual({ min: [0, 0, 0], max: [1, 1, 0] });
    geometry.getAttribute("position")!.setXYZ(2, 3, 5, -2);
    // Culling can read bounds before an explicit compute after an owned-buffer revision.
    expect(geometry.bounds.min).toEqual([0, 0, -2]);
    expect(geometry.bounds.max).toEqual([3, 5, 0]);
    expect(geometry.computeBoundingBox()).toEqual({ min: [0, 0, -2], max: [3, 5, 0] });
    const sphere = geometry.computeBoundingSphere();
    close(sphere.center, [1.5, 2.5, -1]);
    expect(sphere.radius).toBeCloseTo(Math.hypot(1.5, 2.5, 1), 5);
  });
});

describe("Geometry normals and tangents", () => {
  it("computes area-weighted vertex normals and adds the attribute when missing", () => {
    // Two triangles sharing the edge 0-1: a large one in the XY plane (normal +Z, area 8) and a small one in the XZ
    // plane (normal +Y, area 0.5). The shared vertices lean toward the large face.
    const vertices = new VertexBuffer(VertexFormat.P3, 4);
    [[0, 0, 0], [4, 0, 0], [0, 4, 0], [0, 0, -0.25]].forEach((p, i) => vertices.setAttribute(i, "position", p));
    const geometry = new Geometry(vertices, new IndexBuffer([0, 1, 2, 0, 1, 3], 4));
    expect(geometry.hasAttribute("normal")).toBe(false);
    geometry.computeVertexNormals();
    const normal = geometry.getAttribute("normal")!;
    // Face cross products: (4,0,0) x (0,4,0) = (0, 0, 16) and (4,0,0) x (0,0,-0.25) = (0, 1, 0).
    const expected = [0, 1 / Math.hypot(1, 16), 16 / Math.hypot(1, 16)];
    close([normal.getX(0), normal.getY(0), normal.getZ(0)], expected);
    close([normal.getX(2), normal.getY(2), normal.getZ(2)], [0, 0, 1]);
    close([normal.getX(3), normal.getY(3), normal.getZ(3)], [0, 1, 0]);
    close(geometry.getAttribute("position")!.toArray().slice(3, 6), [4, 0, 0]);
  });

  it("computes tangents along +U with handedness +1, and -1 where the UVs are mirrored", () => {
    const geometry = quad();
    geometry.computeTangents();
    const tangent = geometry.getAttribute("tangent")!;
    expect(tangent.itemSize).toBe(4);
    for (let vertex = 0; vertex < 4; vertex += 1) {
      close([tangent.getX(vertex), tangent.getY(vertex), tangent.getZ(vertex), tangent.getW(vertex)], [1, 0, 0, 1]);
    }
    // Mirror U: the tangent follows U to -X and the handedness flips.
    const mirrored = quad();
    mirrored.setAttribute("uv", { data: new Float32Array([1, 0, 0, 0, 0, 1, 1, 1]), itemSize: 2 });
    mirrored.computeTangents();
    const flipped = mirrored.getAttribute("tangent")!;
    close([flipped.getX(0), flipped.getY(0), flipped.getZ(0), flipped.getW(0)], [-1, 0, 0, -1]);
  });

  it("keeps tangents orthogonal to the normal on a curved surface", () => {
    const sphere = Geometry.uvSphere(1, 12, 8, { textured: true });
    sphere.computeTangents();
    const tangent = sphere.getAttribute("tangent")!;
    const normal = sphere.getAttribute("normal")!;
    for (let vertex = 0; vertex < tangent.count; vertex += 1) {
      const t = [tangent.getX(vertex), tangent.getY(vertex), tangent.getZ(vertex)];
      const n = [normal.getX(vertex), normal.getY(vertex), normal.getZ(vertex)];
      expect(Math.hypot(t[0]!, t[1]!, t[2]!)).toBeCloseTo(1, 4);
      expect(t[0]! * n[0]! + t[1]! * n[1]! + t[2]! * n[2]!).toBeCloseTo(0, 4);
      expect(Math.abs(tangent.getW(vertex))).toBe(1);
    }
  });

  it("requires normals and UVs for tangents and triangles for both", () => {
    const bare = Geometry.triangle();
    expect(() => bare.computeTangents()).toThrow(/normal and uv/);
    const lines = Geometry.lineSegments([[0, 0, 0], [1, 0, 0]]);
    expect(() => lines.computeVertexNormals()).toThrow(/triangle topology/);
  });
});

describe("Geometry transforms", () => {
  it("translates, scales and centres, keeping bounds current", () => {
    const geometry = quad();
    geometry.translate(2, 0, -1);
    expect(geometry.bounds).toEqual({ min: [2, 0, -1], max: [3, 1, -1] });
    geometry.scale(2, 3, 1);
    expect(geometry.bounds).toEqual({ min: [4, 0, -1], max: [6, 3, -1] });
    const offset = geometry.center();
    close(offset, [-5, -1.5, 1]);
    close([...geometry.bounds.min, ...geometry.bounds.max], [-1, -1.5, 0, 1, 1.5, 0]);
  });

  it("rotates positions, normals and tangents about each axis", () => {
    const geometry = quad();
    geometry.computeTangents();
    geometry.rotateX(Math.PI / 2); // +Y -> +Z, +Z -> -Y
    close(geometry.getAttribute("position")!.toArray().slice(6, 9), [1, 0, 1]);
    close(geometry.getAttribute("normal")!.toArray().slice(0, 3), [0, -1, 0]);
    close(geometry.getAttribute("tangent")!.toArray().slice(0, 4), [1, 0, 0, 1]);

    const y = quad().rotateY(Math.PI / 2); // +X -> -Z, +Z -> +X
    close(y.getAttribute("position")!.toArray().slice(3, 6), [0, 0, -1]);
    close(y.getAttribute("normal")!.toArray().slice(0, 3), [1, 0, 0]);

    const z = quad().rotateZ(Math.PI / 2); // +X -> +Y
    close(z.getAttribute("position")!.toArray().slice(3, 6), [0, 1, 0]);
    close(z.getAttribute("normal")!.toArray().slice(0, 3), [0, 0, 1]);
  });

  it("transforms normals by the inverse transpose under a non-uniform scale", () => {
    // A slope: the plane x + y = 1 extruded along Z, normal (1, 1, 0) / sqrt(2).
    const vertices = new VertexBuffer(VertexFormat.P3N3, 3);
    [[1, 0, 0], [0, 1, 0], [1, 0, 1]].forEach((p, i) => {
      vertices.setAttribute(i, "position", p);
      vertices.setAttribute(i, "normal", [Math.SQRT1_2, Math.SQRT1_2, 0]);
    });
    const geometry = new Geometry(vertices, null);
    geometry.scale(1, 4, 1);
    // The slope is now x + y/4 = 1, whose normal is (1, 0.25, 0) normalized (the naive scale would give (1, 4, 0)).
    close(geometry.getAttribute("normal")!.toArray().slice(0, 3), [1 / Math.hypot(1, 0.25), 0.25 / Math.hypot(1, 0.25), 0]);
  });

  it("keeps normals perpendicular to the surface under a general matrix (rotation, non-uniform scale and shear)", () => {
    const vertices = new VertexBuffer(VertexFormat.P3N3, 3);
    const points = [[0, 0, 0], [2, 0, 1], [0, 3, 1]] as const;
    // Normal of the triangle: (2,0,1) x (0,3,1) = (-3, -2, 6).
    const length = Math.hypot(3, 2, 6);
    points.forEach((p, i) => {
      vertices.setAttribute(i, "position", p);
      vertices.setAttribute(i, "normal", [-3 / length, -2 / length, 6 / length]);
    });
    const geometry = new Geometry(vertices, null);
    // Columns: X -> (0, 2, 0), Y -> (-1, 0.5, 0), Z -> (0.3, 0, 3), then a translation. Not symmetric, not orthogonal.
    geometry.applyMatrix4([0, 2, 0, 0, -1, 0.5, 0, 0, 0.3, 0, 3, 0, 7, -2, 4, 1]);
    const p = geometry.getAttribute("position")!.toArray();
    const n = geometry.getAttribute("normal")!.toArray();
    const edge = (a: number, b: number): number[] => [p[b * 3]! - p[a * 3]!, p[b * 3 + 1]! - p[a * 3 + 1]!, p[b * 3 + 2]! - p[a * 3 + 2]!];
    const dot = (u: readonly number[], v: ArrayLike<number>): number => u[0]! * v[0]! + u[1]! * v[1]! + u[2]! * v[2]!;
    for (const [a, b] of [[0, 1], [0, 2], [1, 2]] as const) expect(dot(edge(a, b), n)).toBeCloseTo(0, 4);
    expect(Math.hypot(n[0]!, n[1]!, n[2]!)).toBeCloseTo(1, 5);
    // It still points to the same side as the transformed face (the matrix has a positive determinant).
    const e1 = edge(0, 1), e2 = edge(0, 2);
    const face = [e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!];
    expect(dot(face, n)).toBeGreaterThan(0);
  });

  it("flips tangent handedness under a mirroring matrix and rejects a singular one", () => {
    const geometry = quad();
    geometry.computeTangents();
    geometry.scale(-1, 1, 1);
    close(geometry.getAttribute("tangent")!.toArray().slice(0, 4), [-1, 0, 0, -1]);
    expect(() => quad().scale(1, 0, 1)).toThrow(/invertible/);
    expect(() => quad().applyMatrix4([1, 0, 0])).toThrow(/16/);
  });

  it("moves morph target deltas by the linear part only", () => {
    const geometry = quad();
    geometry.morphTargets = [{ name: "lift", positions: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0] }];
    geometry.applyMatrix4([2, 0, 0, 0, 0, 3, 0, 0, 0, 0, 1, 0, 10, 10, 10, 1]);
    close(Array.from(geometry.morphTargets![0]!.positions).slice(0, 3), [0, 3, 0]);
  });

  it("bounds simultaneous relative morphs and retains the envelope through position edits", () => {
    const geometry = quad();
    geometry.morphTargets = [
      { positions: [10, 0, 0, -2, 0, 0, 0, 0, 0, 0, 0, 0] },
      { positions: [5, 0, 3, -4, 0, -6, 0, 0, 0, 0, 0, 0] }
    ];
    expect(geometry.computeBoundingBox()).toEqual({ min: [-5, 0, -6], max: [15, 1, 3] });
    const { center, radius } = geometry.computeBoundingSphere();
    for (const [x, y, z] of [[15, 0, 3], [-5, 0, -6], [1, 1, 0]] as const) {
      expect(Math.hypot(x - center[0], y - center[1], z - center[2])).toBeLessThanOrEqual(radius);
    }
    geometry.getAttribute("position")!.setX(0, 1);
    expect(geometry.refreshBounds().max).toEqual([16, 1, 3]);
    geometry.morphTargets = undefined;
    expect(geometry.computeBoundingBox()).toEqual({ min: [0, 0, 0], max: [1, 1, 0] });
  });

  it("keeps the farthest-vertex sphere for morphs that only change directions", () => {
    const geometry = quad();
    try {
      const position = geometry.getAttribute("position")!;
      position.setXYZ(0, 2, 0, 0);
      position.setXYZ(1, 0, 1, 0);
      position.setXYZ(2, -2, 0, 0);
      position.setXYZ(3, 0, -1, 0);
      const sphere = geometry.computeBoundingSphere();
      expect(sphere).toEqual({ center: [0, 0, 0], radius: 2 });
      geometry.morphTargets = [{ positions: new Float32Array(12), normals: new Float32Array(12).fill(1) }];
      expect(geometry.computeBoundingSphere()).toEqual(sphere);
    } finally {
      geometry.dispose();
    }
  });

  it("transforms morph directions relative to each renormalized base direction", () => {
    const geometry = quad();
    geometry.computeTangents();
    const delta = Array.from({ length: 4 }, () => [0, 1, 0]).flat();
    geometry.morphTargets = [{ positions: delta, normals: delta, tangents: delta }];
    geometry.applyMatrix4([-2, 0, 0, 0, 0, 4, 0, 0, 0, 0, 3, 0, 10, 0, 0, 1]);
    const morph = geometry.morphTargets![0]!;
    close(morph.positions.slice(0, 3), [0, 4, 0]);
    close(morph.normals!.slice(0, 3), [0, 0.75, 0]);
    close(morph.tangents!.slice(0, 3), [0, 2, 0]);
    close(geometry.getAttribute("tangent")!.toArray().slice(0, 4), [-1, 0, 0, -1]);
    expect(delta.slice(0, 3)).toEqual([0, 1, 0]);
  });

  it("rejects a projective transform before changing a geometry with morph deltas", () => {
    const geometry = quad();
    geometry.morphTargets = [{ positions: Float32Array.from({ length: 12 }, () => 1) }];
    const position = geometry.getAttribute("position")!;
    const before = position.toArray();
    expect(() => geometry.applyMatrix4([1, 0, 0, 0.5, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])).toThrow(/affine/);
    expect(position.toArray()).toEqual(before);
  });
});

describe("Geometry structure", () => {
  it("toNonIndexed expands every index into its own vertex", () => {
    const geometry = quad();
    geometry.addGroup(0, 3, 0).addGroup(3, 3, 1);
    const flat = geometry.toNonIndexed();
    expect(flat.getIndex()).toBeNull();
    expect(flat.vertexBuffer.vertexCount).toBe(6);
    close(flat.getAttribute("position")!.toArray(), [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0]);
    close(flat.getAttribute("uv")!.toArray(), [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]);
    expect(flat.groups).toEqual(geometry.groups);
    expect(geometry.getIndex()!.length).toBe(6); // the source is untouched
  });

  it("clone copies buffers, index and metadata without sharing them", () => {
    const geometry = quad();
    geometry.addGroup(0, 6, 2).setDrawRange(0, 3);
    geometry.getAttribute("position")!.setUsage("static");
    const copy = geometry.clone();
    expect(copy.vertexBuffer).not.toBe(geometry.vertexBuffer);
    expect(copy.indexBuffer).not.toBe(geometry.indexBuffer);
    expect(copy.groups).toEqual([{ start: 0, count: 6, materialIndex: 2 }]);
    expect(copy.drawRange).toEqual({ start: 0, count: 3 });
    expect(copy.getAttribute("position")!.usage).toBe("static");
    copy.translate(5, 0, 0);
    expect(geometry.getAttribute("position")!.getX(0)).toBe(0);
    expect(copy.getAttribute("position")!.getX(0)).toBe(5);
    geometry.dispose();
    expect(copy.vertexBuffer.disposed).toBe(false);
  });

  it("merge concatenates vertices, offsets indices and can keep one group per source", () => {
    const left = quad();
    const right = quad().translate(2, 0, 0);
    const merged = Geometry.merge([left, right], { useGroups: true });
    expect(merged.vertexBuffer.vertexCount).toBe(8);
    expect(Array.from(merged.getIndex()!)).toEqual([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
    expect(merged.groups).toEqual([{ start: 0, count: 6, materialIndex: 0 }, { start: 6, count: 6, materialIndex: 1 }]);
    close(merged.getAttribute("position")!.toArray().slice(12, 15), [2, 0, 0]);
    expect(merged.bounds).toEqual({ min: [0, 0, 0], max: [3, 1, 0] });
    expect(Geometry.merge([left, right]).groups).toBeUndefined();
  });

  it("merge indexes a non-indexed source and rejects mismatched inputs", () => {
    const indexed = quad();
    const flat = quad().toNonIndexed();
    const merged = Geometry.merge([indexed, flat]);
    expect(Array.from(merged.getIndex()!)).toEqual([0, 1, 2, 0, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(() => Geometry.merge([])).toThrow(/at least one/);
    expect(() => Geometry.merge([quad(), Geometry.triangle()])).toThrow(/same vertex attributes/);
    expect(() => Geometry.merge([Geometry.triangle(), Geometry.lineSegments([[0, 0, 0], [1, 0, 0]])])).toThrow(/topology|attributes/);
  });

  it("setFromPoints replaces positions, dropping what described the old vertices when the count changes", () => {
    const geometry = quad();
    geometry.setFromPoints([[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0]]);
    expect(geometry.attributeNames).toEqual(["position", "normal", "uv"]);
    expect(geometry.bounds.max).toEqual([2, 2, 0]);
    expect(geometry.getIndex()!.length).toBe(6);

    geometry.setFromPoints([[0, 0], [1, 1], [2, 0]]);
    expect(geometry.attributeNames).toEqual(["position"]);
    expect(geometry.vertexBuffer.vertexCount).toBe(3);
    expect(geometry.getIndex()).toBeNull();
    close(geometry.getAttribute("position")!.toArray(), [0, 0, 0, 1, 1, 0, 2, 0, 0]);
    expect(() => geometry.setFromPoints([])).toThrow(/at least one/);
  });

  it("toJSON and fromJSON round-trip attributes, index, instanced streams and draw metadata through JSON text", () => {
    const geometry = quad();
    geometry.setAttribute("tint", { data: new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 9, 8, 7, 6]), itemSize: 4, normalized: true });
    geometry.setAttribute("offset", { data: new Float32Array([0, 0, 0, 2, 0, 0]), itemSize: 3, meshPerAttribute: 2 });
    geometry.addGroup(0, 3, 0).addGroup(3, 3, 1).setDrawRange(0, 3);
    geometry.morphTargets = [{ name: "lift", positions: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0] }];

    const json = geometry.toJSON();
    expect(json.attributes.map((entry) => [entry.name, entry.type, entry.itemSize, entry.normalized ?? false, entry.meshPerAttribute ?? 0]))
      .toEqual([["position", "float32", 3, false, 0], ["normal", "float32", 3, false, 0], ["uv", "float32", 2, false, 0], ["tint", "uint8", 4, true, 0], ["offset", "float32", 3, false, 2]]);
    // Integer storage is written as its stored integers, not as shader values.
    expect(json.attributes[3]!.array.slice(0, 4)).toEqual([255, 0, 0, 255]);

    const restored = Geometry.fromJSON(JSON.parse(JSON.stringify(json)));
    expect(restored.toJSON()).toEqual(json);
    expect(restored.vertexBuffer.readBytes()).toEqual(geometry.vertexBuffer.readBytes());
    expect(Array.from(restored.getIndex()!)).toEqual([0, 1, 2, 0, 2, 3]);
    expect(restored.groups).toEqual(geometry.groups);
    expect(restored.drawRange).toEqual({ start: 0, count: 3 });
    expect(restored.getAttribute("offset")!.meshPerAttribute).toBe(2);
    expect(restored.bounds).toEqual(geometry.bounds);
    expect(() => Geometry.fromJSON({ kind: "other" } as never)).toThrow(/toJSON/);
    expect(() => Geometry.fromJSON({ ...json, attributes: json.attributes.slice(1) })).toThrow(/position/);
  });

  it("releases replaced buffers and refuses work on a disposed geometry", () => {
    const geometry = quad();
    const original = geometry.vertexBuffer;
    geometry.setAttribute("color", { data: new Float32Array(16), itemSize: 4 });
    expect(original.disposed).toBe(true);
    geometry.dispose();
    expect(() => geometry.getAttribute("position")).toThrow(/disposed/);
    expect(() => geometry.setAttribute("color", { data: new Float32Array(16), itemSize: 4 })).toThrow(/disposed/);
  });
});
