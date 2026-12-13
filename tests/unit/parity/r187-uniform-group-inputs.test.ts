import { describe, expect, it, vi } from "vitest";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { UniformGroup } from "../../../packages/rendering/src/resources/UniformGroup";
import { assignCustomAttributeLocations, customAttributeLocationPool, CUSTOM_ATTRIBUTE_LOCATION_POOL, VertexFormat } from "../../../packages/rendering/src/VertexFormat";

describe("R187-314 custom vertex inputs resolved against the device limit", () => {
  const names = Array.from({ length: 12 }, (_, i) => `s${String(i).padStart(2, "0")}`);

  it("keeps the default pool when no pipeline inputs are given", () => {
    expect(customAttributeLocationPool()).toBe(CUSTOM_ATTRIBUTE_LOCATION_POOL);
    expect(() => assignCustomAttributeLocations(names)).toThrow(/occupied by live inputs \[0, 1, 2, 4, 7\], free \[3, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15\]/);
  });

  it("draws a twelfth scalar when the pipeline's live inputs leave room", () => {
    const locations = assignCustomAttributeLocations(names, { maxVertexAttributes: 16, reserved: [0] });
    expect([...locations.values()]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    const format = new VertexFormat([
      { semantic: "position", components: 3, offset: 0 },
      ...names.map((name, i) => ({ semantic: `custom:${name}` as const, shaderName: name, components: 1 as const, offset: 12 + i * 4, shaderLocation: locations.get(name)! }))
    ]);
    expect(format.attributes.map((attribute) => attribute.shaderLocation)).toEqual([0, ...locations.values()]);
  });

  it("accounts for skinning and instance-matrix columns and lists occupied slots when over the limit", () => {
    const skinnedInstanced = [0, 1, 2, 5, 6, 8, 9, 10, 11];
    expect(customAttributeLocationPool({ maxVertexAttributes: 16, reserved: skinnedInstanced })).toEqual([3, 4, 7, 12, 13, 14, 15]);
    expect(() => assignCustomAttributeLocations(names.slice(0, 8), { maxVertexAttributes: 16, reserved: skinnedInstanced }))
      .toThrow(/At most 7 custom vertex attributes are supported per geometry, got 8: 16 vertex attribute locations, occupied by live inputs \[0, 1, 2, 5, 6, 8, 9, 10, 11\]/);
    expect(assignCustomAttributeLocations(names, { maxVertexAttributes: 32 }).get("s11")).toBe(16);
    expect(() => customAttributeLocationPool({ maxVertexAttributes: 0 })).toThrow(/positive integer/);
  });
});

describe("R187-331 shared uniform groups", () => {
  const fields = [["tint", "vec4"], ["scale", "float"]] as const;

  it("uploads once per edit however many draws bind it, and both draws see the change", () => {
    const device = new MockRenderDevice();
    const group = new UniformGroup(device, "Shared", fields, { binding: 2 });
    const update = vi.spyOn(device, "updateBuffer");
    const drawA = group.retain(), drawB = group.retain();
    drawA.bind(); drawB.bind();
    expect(update).toHaveBeenCalledTimes(1);
    group.set("tint", [0, 1, 0, 1]);
    drawA.bind(); drawB.bind();
    expect(update).toHaveBeenCalledTimes(2);
    expect(group.uploads).toBe(2);
    const bytes = new Float32Array(device.readBuffer(group.buffer).buffer.slice(0));
    expect(Array.from(bytes.subarray(0, 4))).toEqual([0, 1, 0, 1]);
    expect(device.uniformBufferBindings.filter((entry) => entry.binding === 2 && entry.bufferId === group.buffer.id)).toHaveLength(4);
  });

  it("fingerprints layouts and copies values into an independent group", () => {
    const device = new MockRenderDevice();
    const a = new UniformGroup(device, "A", fields).set("scale", 3);
    const b = a.clone("B");
    expect(b.fingerprint).toBe(a.fingerprint);
    expect(new UniformGroup(device, "C", [["scale", "float"], ["tint", "vec4"]]).fingerprint).not.toBe(a.fingerprint);
    b.prepare();
    expect(new Float32Array(device.readBuffer(b.buffer).buffer.slice(0))[4]).toBe(3);
    expect(b.buffer).not.toBe(a.buffer);
  });

  it("releases the GPU buffer only after the final owner", () => {
    const device = new MockRenderDevice();
    const group = new UniformGroup(device, "Shared", fields);
    const buffer = group.buffer;
    group.retain(); group.retain();
    expect(group.release()).toBe(false);
    expect(group.release()).toBe(false);
    expect(buffer.disposed).toBe(false);
    expect(group.release()).toBe(true);
    expect(buffer.disposed).toBe(true);
    expect(() => group.set("scale", 1)).toThrow(/disposed/);
  });
});
