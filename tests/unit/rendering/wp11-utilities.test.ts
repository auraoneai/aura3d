import { describe, expect, it, vi } from "vitest";
import { SceneNode, type SceneNodeEvent } from "../../../packages/scene/src/SceneNode";
import { colorFromKelvin } from "../../../packages/rendering/src/ArchitecturalLighting";
import { radixSort, RadixSortScratch } from "../../../packages/rendering/src/RadixSort";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { VertexFormat } from "../../../packages/rendering/src/VertexFormat";
import { VertexBuffer } from "../../../packages/rendering/src/VertexBuffer";
import { WebGL2Device, type WebGL2ShaderProgram, type WebGL2Buffer } from "../../../packages/rendering/src/WebGL2Device";
import { webgl2DeviceHost } from "../../../packages/rendering/src/webgl2/Counters";
import { convertNativeVertexRecords, needsNativeVertexConversion, planNativeVertexConversion } from "../../../packages/rendering/src/webgpu/NativeVertexAttributeConversion";

describe("WP11 public utilities", () => {
  it("dispatches a snapshot once per listener and restores nested targets even on exceptions", () => {
    const a = new SceneNode(), b = new SceneNode();
    const trace: string[] = [];
    const second = () => trace.push("second");
    const first = function (this: SceneNode, event: SceneNodeEvent<"step">) {
      expect(this).toBe(a);
      a.removeEventListener("step", second);
      b.dispatchEvent(event);
      expect(event.target).toBe(a);
      trace.push("outer");
    };
    a.addEventListener("step", first);
    a.addEventListener("step", first);
    a.addEventListener("step", second);
    b.addEventListener("step", e => {
      expect(e.target).toBe(b);
      trace.push("inner");
    });
    const event = { type: "step", target: null };
    a.dispatchEvent(event);
    expect(a.hasEventListener("step", second)).toBe(false);
    a.dispatchEvent(event);
    expect(trace).toEqual(["inner", "outer", "second", "inner", "outer"]);
    b.addEventListener("step", () => { throw new Error("stop"); });
    expect(() => a.dispatchEvent(event)).toThrow("stop");
    expect(event.target).toBeNull();
    a.dispose();
    expect(a.hasEventListener("step", first)).toBe(false);
    expect(() => a.dispatchEvent(event)).toThrow(/disposed/);
  });

  it("returns unrounded linear Kelvin colors with endpoint clamps", () => {
    expect(colorFromKelvin(1000)).toEqual([1, expect.closeTo(0.057670922, 6), 0]);
    expect(colorFromKelvin(6500)).toEqual([1, expect.closeTo(0.99207934, 6), expect.closeTo(0.95633757, 6)]);
    expect(colorFromKelvin(40000)).toEqual([expect.closeTo(0.31251278, 6), expect.closeTo(0.48825208, 6), 1]);
    expect(colorFromKelvin(0)).toEqual(colorFromKelvin(1000));
    expect(colorFromKelvin(99999)).toEqual(colorFromKelvin(40000));
  });

  it("sorts 65536 duplicate uint32 keys stably both ways, reusing scratch", () => {
    const values = Array.from({ length: 65536 }, (_, id) => ({
      id, k: [0, 0x80000000, 0xffffffff, 0x7fffffff, Math.imul(id, 0x9e3779b9) >>> 0][id % 5]!
    }));
    const scratch = new RadixSortScratch<typeof values[number]>();
    for (const direction of ["ascending", "descending"] as const) {
      const expected = values.slice().sort((a, b) => direction === "ascending" ? a.k - b.k : b.k - a.k);
      const result = radixSort(values.slice(), item => item.k, direction, scratch);
      expect(result.every((v, i) => v === expected[i])).toBe(true);
    }
    expect(scratch.values).toHaveLength(0);
    expect(() => radixSort([-1], item => item)).toThrow(/uint32/);
  });

  it("packs half pairs, expands odd lanes and round-trips named streams", () => {
    const format = new VertexFormat([{ type: "float16", components: 2, semantic: "uv", offset: 0 }]);
    const stream = new VertexBuffer(format, 2);
    expect(format.stride).toBe(4);
    stream.setAttribute(0, "uv", [-1, 1]);
    stream.setAttribute(1, "uv", [2 ** -24, 65504]);
    expect([...new Uint16Array(stream.data)]).toEqual([0xbc00, 0x3c00, 1, 0x7bff]);
    expect(stream.getDecodedAttribute(1, "uv")).toEqual([2 ** -24, 65504]);
    expect(needsNativeVertexConversion(format.attributes[0]!)).toBe(false);
    const odd = new VertexFormat([{ type: "float16", components: 3, semantic: "position", offset: 0 }]);
    const plan = planNativeVertexConversion(odd.attributes, odd.stride, () => "unused", () => 12);
    expect(plan.attributes[0]?.format).toBe("float32x3");
    expect([...new Float32Array(convertNativeVertexRecords(plan, stream.readBytes(), 1).buffer)]).toEqual([-1, 1, 2 ** -24]);
    const geo = Geometry.triangle().setAttribute("uv", { storage: "float16", data: [0, 1, 1, 0, 0.5, -1], itemSize: 2 });
    const uv = Geometry.fromJSON(geo.toJSON()).getAttribute("uv")!;
    expect(uv.type).toBe("float16");
    expect(uv.getY(2)).toBe(-1);
    expect(() => stream.setAttribute(1, "uv", [0, 65536])).toThrow(/range/);
    expect(stream.getAttribute(1, "uv")).toEqual([2 ** -24, 65504]);
  });
});

it("binds borrowed half vertices without uploads, rejects stale generations and leaves deletion to the caller", () => {
  const constants = new Map<string, number>([["NO_ERROR", 0]]);
  let bound: WebGLBuffer | null = null;
  const handle = {};
  const pointer = vi.fn(), upload = vi.fn(), remove = vi.fn();
  const methods: Record<string, unknown> = {
    getError: () => 0, getExtension: () => null, isContextLost: () => false,
    getParameter: (key: number) => key === constants.get("ARRAY_BUFFER_BINDING") ? bound : 16,
    getBufferParameter: () => 12,
    isBuffer: (value: WebGLBuffer) => value === handle,
    bindBuffer: (_: number, value: WebGLBuffer) => { bound = value; },
    bufferData: upload, bufferSubData: upload, deleteBuffer: remove, vertexAttribPointer: pointer,
    createVertexArray: () => ({})
  };
  const gl = new Proxy({}, {
    get(_, key) {
      const name = String(key);
      if (name in methods) return methods[name];
      if (!/^[A-Z0-9_]+$/.test(name)) return () => undefined;
      if (!constants.has(name)) constants.set(name, 0x1000 + constants.size);
      return constants.get(name);
    }
  }) as WebGL2RenderingContext;
  const events = new EventTarget();
  const canvas = Object.assign(events, { getContext: () => gl }) as unknown as HTMLCanvasElement;
  const device = WebGL2Device.create({ canvas });
  const format = new VertexFormat([{ type: "float16", components: 2, semantic: "position", offset: 0 }]);
  const bounds = { min: [-1, -1, 0], max: [1, 1, 0] } as const;
  const options = { device, generation: device.generation, handle, bounds };
  const stream = new VertexBuffer(format, 3, 0, options);
  const geometry = new Geometry(stream);
  expect(geometry.bounds).toEqual(bounds);
  expect(stream.data.byteLength).toBe(0);
  expect(() => geometry.toJSON()).toThrow(/Borrowed/);
  expect(() => new VertexBuffer(format, 4, 0, options)).toThrow(/range/);
  const vertex = geometry.uploadVertexBuffers(device)[0] as WebGL2Buffer;
  expect(vertex.handle).toBe(handle);
  expect(() => device.updateBuffer(vertex, 0, new Uint8Array(4))).toThrow(/read-only/);
  expect(device.readBuffer(vertex)).toHaveLength(12);
  const shader = {
    id: 1, reflection: { attributes: new Map([["a_position", 0]]), uniforms: new Set(), attributeDetails: new Map(), uniformDetails: new Map() }
  } as unknown as WebGL2ShaderProgram;
  webgl2DeviceHost(device)!.drawBinder.bindVertexArrayForCommand({
    vertexBuffer: vertex, vertexCount: 3, vertexFormat: format, topology: "triangles"
  }, shader, vertex);
  expect(pointer).toHaveBeenCalledWith(0, 2, gl.HALF_FLOAT, false, 4, 0);
  expect(upload).not.toHaveBeenCalled();
  geometry.dispose();
  expect(vertex.disposed).toBe(true);
  const stale = new VertexBuffer(format, 3, 0, options);
  events.dispatchEvent(new Event("webglcontextlost"));
  events.dispatchEvent(new Event("webglcontextrestored"));
  expect(() => stale.upload(device)).toThrow(/rebound/);
  expect(() => new VertexBuffer(format, 3, 0, options)).toThrow(/generation/);
  stale.dispose();
  device.dispose();
  expect(remove).not.toHaveBeenCalledWith(handle);
});
