import { describe, expect, it } from "vitest";
import { instanceFields, packInstanceFields, setInstanceField } from "../../../packages/engine/src/agent-api/nodes/instanceAttributes";
import { assignCustomAttributeLocations } from "../../../packages/rendering/src/VertexFormat";
import { reflectShaderSources } from "../../../packages/rendering/src/ShaderReflection";
import { nativeVertexInputs } from "../../../packages/rendering/src/webgpu/NativeVertexInputs";

describe("live vertex slots", () => {
  it("returns a twelfth scalar when the layout allows and accounts for skinning and matrix columns", () => {
    const names = Array.from({ length: 12 }, (_, i) => `custom${i}`);
    const locations = assignCustomAttributeLocations(names, { occupied: [0, 1, 2, 3] });
    expect(new Set(locations.values()).size).toBe(12);
    expect(Math.max(...locations.values())).toBe(15);
    expect(() => assignCustomAttributeLocations([...names, "overflow"], { occupied: [0, 1, 2, 3] }))
      .toThrow(/occupied slots \[0, 1, 2, 3, .*15\]/);
    const reserved = [0, 1, 5, 6, { location: 8, columns: 4 }];
    expect(() => assignCustomAttributeLocations(names, { occupied: reserved })).toThrow(/At most 8/);
    const larger = assignCustomAttributeLocations(names, { occupied: reserved, maxVertexAttributes: 20 });
    expect([...larger.values()].filter(v => v >= 8 && v < 12)).toEqual([]);
  });
  it("reserves later explicit matrix columns and ignores WGSL output bindings", () => {
    const shader = reflectShaderSources({ label: "slots", marker: "slots", fragment: "",
      vertex: "in vec3 offset; layout(location=0) in mat4 transform; in vec3 tint;" });
    expect([...shader.attributes]).toEqual([["offset", 4], ["transform", 0], ["tint", 5]]);
    const map = nativeVertexInputs("struct In { @location(7) tint: vec3f } struct Out { @location(4) tint: vec4f } @vertex fn vs(input: In) -> Out {}", "vs");
    expect([...map]).toEqual([["tint", 7]]);
  });
});

describe("named instance attributes", () => {
  it("keeps logical identity through a 1024-slot permutation and touches one vector", () => {
    const data = new Float32Array(4096);
    const fields = instanceFields({ offset: { data, itemSize: 3, stride: 4 }, scale: { data, offset: 3, itemSize: 1, stride: 4 } }, 1024);
    expect(fields[0]!.data).toBe(fields[1]!.data);
    const slots = Array.from({ length: 1024 }, (_, i) => 1023 - i);
    setInstanceField(fields, 1024, 713, "offset", [1, 2, 3]);
    const [offset, scale] = packInstanceFields(fields, slots);
    expect(Array.from(offset!.data.slice(310 * 3, 311 * 3))).toEqual([1, 2, 3]);
    expect(offset!.data.filter(Boolean)).toHaveLength(3);
    expect(scale!.data.some(Boolean)).toBe(false);
    expect(slots[310]).toBe(713);
    expect(data.some(Boolean)).toBe(false);
  });
  it("preserves aliases after group edits, rejects invalid values atomically and validates capacity", () => {
    const data = [1, 2, 3, 4];
    const fields = instanceFields({ tint: { data, itemSize: 1, stride: 2, meshPerAttribute: 2 },
      scale: { data, itemSize: 1, offset: 1, stride: 2, meshPerAttribute: 2 } }, 4);
    setInstanceField(fields, 4, 3, "tint", [5]);
    expect(() => setInstanceField(fields, 4, 3, "tint", [Number.MAX_VALUE])).toThrow(/finite/);
    expect(() => setInstanceField(fields, 4, 4, "tint", [6])).toThrow(/index/);
    expect(packInstanceFields(fields, [3, 1, 2, 0]).map(f => Array.from(f.data))).toEqual([[4, 2, 4, 2], [5, 1, 5, 1]]);
    expect(() => instanceFields({ offset: { data, itemSize: 2 } }, 4)).toThrow(/count/);
  });
});
