import { describe, expect, it } from "vitest";
import { VertexFormat } from "../../../packages/rendering/src/VertexFormat";
import { nativePipelineAttributes, nativeVertexInputs } from "../../../packages/rendering/src/webgpu/NativeVertexInputs";
import { grassPathSShaderSources } from "../../../packages/rendering/src/world";

describe("WebGPU vertex inputs by name", () => {
  it("places a stock-semantic attribute where the shader declares its name (world.grass blades drew nothing)", () => {
    const inputs = nativeVertexInputs(grassPathSShaderSources().webgpu!.vertex, "vs_main");
    const format = new VertexFormat([{ semantic: "uv", components: 2, offset: 0, shaderName: "a_blade" }]);
    expect(nativePipelineAttributes(format, inputs).map((attribute) => attribute.shaderLocation)).toEqual([0]);
  });

  it("keeps locations for twins that rename their inputs", () => {
    const format = new VertexFormat([{ semantic: "position", components: 3, offset: 0 }, { semantic: "uv", components: 2, offset: 12 }]);
    const before = format.attributes.map((attribute) => attribute.shaderLocation);
    expect(nativePipelineAttributes(format, new Map([["p", before[0]!], ["t", before[1]!]])).map((attribute) => attribute.shaderLocation)).toEqual(before);
  });
});
