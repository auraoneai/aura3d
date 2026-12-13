import { describe, expect, it } from "vitest";
import { float32ToHalfBits, halfBitsToFloat32, HALF_FLOAT_MAX } from "../../../packages/rendering/src/HalfFloat";
import { VertexBuffer } from "../../../packages/rendering/src/VertexBuffer";
import { VertexFormat } from "../../../packages/rendering/src/VertexFormat";
import { resolveNativeVertexLayouts } from "../../../packages/rendering/src/webgpu/NativeRenderState";
import { convertNativeVertexRecords, needsNativeVertexConversion, planNativeInstanceExpansion, planNativeVertexConversion, withInstanceDivisor } from "../../../packages/rendering/src/webgpu/NativeVertexAttributeConversion";

const direct = (attribute: { type: string; components: number }): string => attribute.type === "float16" ? `float16x${attribute.components}` : attribute.components === 1 ? "float32" : `float32x${attribute.components}`;
const size = (format: string): number => (format.startsWith("float16") ? 2 : 4) * Number(/x(\d)$/.exec(format)?.[1] ?? 1);

describe("R187-316 half-float vertex storage", () => {
  it("encodes ±1, subnormals and the largest finite half exactly", () => {
    expect(float32ToHalfBits(1)).toBe(0x3c00);
    expect(float32ToHalfBits(-1)).toBe(0xbc00);
    expect(float32ToHalfBits(HALF_FLOAT_MAX)).toBe(0x7bff);
    expect(float32ToHalfBits(2 ** -24)).toBe(0x0001);
    expect(float32ToHalfBits(1023 * 2 ** -24)).toBe(0x03ff);
    expect(float32ToHalfBits(-0)).toBe(0x8000);
    expect(float32ToHalfBits(65520)).toBe(0x7c00);
    expect(float32ToHalfBits(2 ** -26)).toBe(0);
    expect(halfBitsToFloat32(0x7bff)).toBe(65504);
    expect(halfBitsToFloat32(0x0001)).toBe(2 ** -24);
    expect(Number.isNaN(halfBitsToFloat32(float32ToHalfBits(Number.NaN)))).toBe(true);
  });

  it("round-trips every finite half bit pattern", () => {
    for (let bits = 0; bits < 0x10000; bits += 1) {
      if ((bits & 0x7c00) === 0x7c00) continue;
      const value = halfBitsToFloat32(bits);
      expect(float32ToHalfBits(value) === bits || (value === 0 && (bits & 0x7fff) === 0)).toBe(true);
    }
  });

  it("packs a vec2 half attribute at a four-byte stride and decodes the stored values", () => {
    const format = new VertexFormat([{ semantic: "uv", components: 2, offset: 0, type: "float16" }]);
    expect(format.stride).toBe(4);
    const buffer = new VertexBuffer(format, 3);
    const values = [[1, -1], [HALF_FLOAT_MAX, 2 ** -24], [0.1, -1023 * 2 ** -24]];
    values.forEach((value, i) => buffer.setAttribute(i, "uv", value));
    expect(buffer.getAttribute(0, "uv")).toEqual([1, -1]);
    expect(buffer.getAttribute(1, "uv")).toEqual([65504, 2 ** -24]);
    expect(buffer.getAttribute(2, "uv")).toEqual([halfBitsToFloat32(float32ToHalfBits(0.1)), -1023 * 2 ** -24]);
    expect(() => buffer.setAttribute(0, "uv", [70000, 0])).toThrow(/float16 range/);
    expect(() => new VertexFormat([{ semantic: "uv", components: 2, offset: 0, type: "float16", integer: true }])).toThrow(/integer input/);
  });

  it("maps vec2/vec4 halves to native float16 formats and expands vec1/vec3 to float32", () => {
    const format = new VertexFormat([
      { semantic: "position", components: 3, offset: 0 },
      { semantic: "uv", components: 2, offset: 0, type: "float16", bufferSlot: 1 },
      { semantic: "custom:half3", shaderName: "a_half3", components: 3, offset: 0, type: "float16", bufferSlot: 2, shaderLocation: 9 }
    ], 12, [{ slot: 1, stride: 4 }, { slot: 2, stride: 8 }]);
    const [, uv, half3] = format.attributes;
    expect(needsNativeVertexConversion(uv!)).toBe(false);
    expect(needsNativeVertexConversion(half3!)).toBe(true);
    expect(() => resolveNativeVertexLayouts(format)).toThrow(/float16 attributes with one or three components/);
    const plan = planNativeVertexConversion([half3!], 8, direct as never, size);
    expect(plan.attributes[0]).toMatchObject({ format: "float32x3", offset: 0 });
    const source = new Uint8Array(16);
    const view = new DataView(source.buffer);
    [1, -1, HALF_FLOAT_MAX].forEach((v, i) => view.setUint16(i * 2, float32ToHalfBits(v), true));
    [2 ** -24, 0, -0.5].forEach((v, i) => view.setUint16(8 + i * 2, float32ToHalfBits(v), true));
    const out = new Float32Array(convertNativeVertexRecords(plan, source, 2).buffer);
    expect(Array.from(out.subarray(0, 3))).toEqual([1, -1, 65504]);
    expect(out[3]).toBe(Math.fround(2 ** -24));
    expect(out[5]).toBe(-0.5);
  });
});

describe("R187-318 WebGPU instance divisors by expanded upload", () => {
  const format = new VertexFormat([
    { semantic: "position", components: 3, offset: 0 },
    { semantic: "custom:tint", shaderName: "a_tint", components: 4, offset: 0, bufferSlot: 1, shaderLocation: 1 }
  ], 12, [{ slot: 1, stride: 16, stepMode: "instance", divisor: 2 }]);
  const tint = format.attributes[1]!;
  const records = (colors: number[][]): Uint8Array => new Uint8Array(new Float32Array(colors.flat()).buffer);

  it("repeats each source record divisor times and follows source edits", () => {
    const plan = planNativeInstanceExpansion([tint], 16, 2, direct as never);
    expect(plan).toMatchObject({ arrayStride: 16, divisor: 2, attributes: [{ shaderLocation: 1, offset: 0, format: "float32x4" }] });
    const before = new Float32Array(convertNativeVertexRecords(plan, records([[1, 0, 0, 1], [0, 0, 1, 1]]), 4).buffer);
    expect(Array.from(before)).toEqual([1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 1]);
    const after = new Float32Array(convertNativeVertexRecords(plan, records([[1, 0, 0, 1], [0, 1, 0, 1]]), 4).buffer);
    expect(Array.from(after.subarray(8))).toEqual([0, 1, 0, 1, 0, 1, 0, 1]);
    expect(resolveNativeVertexLayouts(format)[1]).toMatchObject({ arrayStride: 16, stepMode: "instance" });
  });

  it("validates source counts against floor((instances - 1) / divisor)", () => {
    const plan = planNativeInstanceExpansion([tint], 16, 2, direct as never);
    expect(() => convertNativeVertexRecords(plan, records([[1, 0, 0, 1], [0, 0, 1, 1]]), 5)).toThrow(/CONVERSION_LIMIT/);
    expect(() => planNativeInstanceExpansion([tint], 18, 2, direct as never)).toThrow(/four-byte aligned/);
    expect(() => withInstanceDivisor(plan, 0)).toThrow(/positive integer/);
  });

  it("combines a divisor with half-float expansion", () => {
    const halfFormat = new VertexFormat([
      { semantic: "position", components: 3, offset: 0 },
      { semantic: "custom:scale", shaderName: "a_scale", components: 3, offset: 0, type: "float16", bufferSlot: 1, shaderLocation: 2 }
    ], 12, [{ slot: 1, stride: 8, stepMode: "instance", divisor: 3 }]);
    const plan = withInstanceDivisor(planNativeVertexConversion([halfFormat.attributes[1]!], 8, direct as never, size), 3);
    const source = new Uint8Array(16);
    const view = new DataView(source.buffer);
    [1, 2, 3, 4, 5, 6].forEach((v, i) => view.setUint16((i < 3 ? 0 : 8) + (i % 3) * 2, float32ToHalfBits(v), true));
    const out = new Float32Array(convertNativeVertexRecords(plan, source, 4).buffer);
    expect(Array.from(out)).toEqual([1, 2, 3, 1, 2, 3, 1, 2, 3, 4, 5, 6]);
  });
});

describe("R187-320 shared interleaved instance streams", () => {
  const format = new VertexFormat([
    { semantic: "position", components: 3, offset: 0 },
    { semantic: "custom:tint", shaderName: "a_tint", components: 4, offset: 0, type: "uint8", normalized: true, bufferSlot: 1, shaderLocation: 1 },
    { semantic: "custom:scale", shaderName: "a_scale", components: 2, offset: 4, bufferSlot: 1, shaderLocation: 2 }
  ], 12, [{ slot: 1, stride: 12, stepMode: "instance", divisor: 2 }]);

  it("edits one interleaved field without touching neighbor bytes and uploads only that range", () => {
    const instances = new VertexBuffer(format, 2, 1);
    instances.setAttribute(0, "custom:tint", [255, 0, 0, 255]);
    instances.setAttribute(1, "custom:tint", [0, 0, 255, 255]);
    instances.setAttribute(0, "custom:scale", [0.5, 0.25]);
    instances.setAttribute(1, "custom:scale", [0.75, 1]);
    const before = instances.readBytes().slice();
    (instances as unknown as { clearDirty(): void }).clearDirty();
    instances.setAttribute(1, "custom:tint", [0, 255, 0, 255]);
    const after = instances.readBytes().slice();
    expect(instances.getDirtyRange()).toEqual({ start: 12, end: 16 });
    expect(Array.from(after.subarray(0, 12))).toEqual(Array.from(before.subarray(0, 12)));
    expect(Array.from(after.subarray(16, 24))).toEqual(Array.from(before.subarray(16, 24)));
    expect(instances.getAttribute(1, "custom:scale")).toEqual([0.75, 1]);
  });

  it("keeps both fields aliased per record at divisor steps 1 and 2 on the expanded WebGPU copy", () => {
    const attributes = format.attributes.filter((attribute) => attribute.bufferSlot === 1);
    const instances = new VertexBuffer(format, 2, 1);
    instances.setAttribute(0, "custom:tint", [255, 0, 0, 255]);
    instances.setAttribute(1, "custom:tint", [0, 0, 255, 255]);
    instances.setAttribute(0, "custom:scale", [0.5, 0.25]);
    instances.setAttribute(1, "custom:scale", [0.75, 1]);
    const source = instances.readBytes().slice();
    for (const divisor of [1, 2]) {
      const plan = divisor === 1 ? null : planNativeInstanceExpansion(attributes, 12, divisor, (a) => a.type === "uint8" ? "unorm8x4" : "float32x2");
      const out = plan ? convertNativeVertexRecords(plan, source, 4) : source;
      for (let instance = 0; instance < (plan ? 4 : 2); instance += 1) {
        const record = Math.floor(instance / divisor);
        expect(Array.from(out.subarray(instance * 12, instance * 12 + 12))).toEqual(Array.from(source.subarray(record * 12, record * 12 + 12)));
      }
    }
  });
});
