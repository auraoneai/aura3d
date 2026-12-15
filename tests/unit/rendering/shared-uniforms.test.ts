import { describe, expect, it, vi } from "vitest";
import { UniformsGroup, UniformsLib } from "../../../packages/rendering/src/UniformsGroup";
import { MockRenderDevice, type RenderBuffer } from "../../../packages/rendering/src/RenderDevice";
import { PortableShaderMaterial } from "../../../packages/rendering/src/PortableShaderMaterial";
import { ShaderLibrary } from "../../../packages/rendering/src/ShaderLibraryCore";
import { ForwardPass } from "../../../packages/rendering/src/ForwardPass";
import { Geometry } from "../../../packages/rendering/src/Geometry";

import { fakeGeneratedStaticWebGL } from "./static-generated-unlit-fake-webgl";
import { parseStd140Type } from "../../../packages/rendering/src/resources/UniformBlock";
import { deriveShaderDataLayout } from "../../../packages/rendering/src/webgpu/ShaderDataLayout";

const sources = {
  glsl: {
    vertex: `#version 300 es
layout(location = 0) in vec3 a_position;
uniform mat4 u_modelViewProjection;
void main() { gl_Position = u_modelViewProjection * sceneData.transform * vec4(a_position, 1.0); }`,
    fragment: `#version 300 es
precision highp float;
out vec4 outColor;
void main() { outColor = sceneData.tint; }`
  },
  wgsl: {
    vertex: `/* @aura3d-bindings */
@vertex fn vs_main(@location(0) pos: vec3<f32>) -> @builtin(position) vec4<f32> {
  return aura.u_modelViewProjection * sceneData.transform * vec4<f32>(pos, 1.0);
}`,
    fragment: `/* @aura3d-bindings */
@fragment fn fs_main() -> @location(0) vec4<f32> { return sceneData.tint; }`
  }
};

describe("R187-331 shared uniform blocks", () => {
  it("binds two forward draws to one upload and releases only after both materials", () => {
    const group = new UniformsGroup("sceneData", [
      { name: "transform", type: "mat4", value: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1] },
      { name: "tint", type: "vec4", value: [1,0,0,1] }
    ]);
    const shaderLibrary = new ShaderLibrary();
    const material = (name: string) => new PortableShaderMaterial({ name, shaderLibrary, sources, uniformGroups: [group] });
    const a = material("first");
    const b = material("second");
    const pair = shaderLibrary.compileSource(a.shaderKey);
    expect(pair.vertex).toContain("layout(std140) uniform AuraShared0");
    expect(pair.fragment).toContain("} sceneData;");
    expect(pair.webgpu?.fragment).toContain("@group(1) @binding(0) var<uniform> sceneData: AuraShared0;");
    expect(pair.webgpu?.sharedUniformSizes).toEqual([80]);
    const device = new MockRenderDevice();
    const geometry = Geometry.triangle();
    const pass = new ForwardPass({ shaderLibrary, items: [a,b].map(material => ({ material, geometry })) });
    const updates = vi.spyOn(device, "updateBuffer");
    const bind = device.bindUniformBuffer.bind(device);
    const samples: number[][] = [];
    let shared: RenderBuffer | undefined;
    device.bindUniformBuffer = (buffer, slot) => {
      bind(buffer, slot);
      if (slot === 2) {
        shared ??= buffer;
        expect(buffer).toBe(shared);
        samples.push([...new Float32Array(device.readBuffer(buffer, 64, 16).buffer)]);
      }
    };
    const draw = () => {
      device.beginFrame(2,2);
      pass.execute({ device, width: 2, height: 2 });
      device.endFrame();
    };
    try {
      draw();
      expect(samples).toEqual([[1,0,0,1],[1,0,0,1]]);
      expect(group.ownerCount).toBe(2);
      updates.mockClear();
      const tint = new Float32Array([0,1,0,1]);
      group.set("tint", tint);
      tint.fill(0);
      draw();
      expect(samples.slice(2)).toEqual([[0,1,0,1],[0,1,0,1]]);
      expect(updates.mock.calls.filter(([buffer]) => buffer === shared)).toHaveLength(1);
      group.dispose();
      a.dispose();
      expect(shared?.disposed).toBe(false);
      expect(() => material("late")).toThrow(/Disposed/);
      b.dispose();
      expect(shared?.disposed).toBe(true);
      expect(group.disposed).toBe(true);
    } finally {
      a.dispose(); b.dispose(); geometry.dispose(); device.dispose();
    }
  });

  it("maps linked WebGL blocks to the reserved slots regardless of linker order", () => {
    const { device, gl, generated } = fakeGeneratedStaticWebGL();
    const fog = UniformsLib.fog.create();
    const sceneData = new UniformsGroup("sceneData", [
      { name: "transform", type: "mat4", value: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1] },
      { name: "tint", type: "vec4", value: [1,0,0,1] }
    ]);
    const groupIndex = vi.spyOn(gl, "getUniformBlockIndex").mockImplementation((_, name) =>
      name === "AuraShared0" ? 1 : name === "AuraShared1" ? 0 : gl.INVALID_INDEX);
    const assign = vi.spyOn(gl, "uniformBlockBinding");
    const material = new PortableShaderMaterial({
      shaderLibrary: new ShaderLibrary(), name: "shared-gl", sources, uniformGroups: [sceneData, fog]
    });
    try {
      const result = material.compile(device);
      expect(result.diagnostics).toEqual([]);
      expect(assign.mock.calls.map(([, index, binding]) => [index,binding])).toEqual([[1,2],[0,3]]);
      sceneData.bind(device, 0);
      fog.bind(device, 1);
      expect(generated.indexedBindings.get(2)?.buffer?.bytes.length).toBe(80);
      expect(generated.indexedBindings.get(3)?.buffer?.bytes.length).toBe(32);
    } finally {
      groupIndex.mockRestore(); assign.mockRestore(); material.dispose(); device.dispose();
    }
  });

  it("coalesces changed words per device, supports rebinding and rejects malformed edits", () => {
    class Device extends MockRenderDevice { generation = 0; }
    const device = new Device();
    const other = new Device();
    const write = vi.spyOn(device, "updateBuffer");
    const group = UniformsLib.frame.create();
    group.bind(device);
    group.bind(other);
    expect(() => group.set("time", NaN)).toThrow(/finite/);
    expect(() => group.set("time", 1e100)).toThrow(/finite/);
    expect(() => group.set("time", [1,2])).toThrow(/requires/);
    group.set("time", 2).bind(device, 1);
    group.bind(device, 2);
    expect(write).toHaveBeenCalledTimes(2);
    expect(write.mock.calls[1]![1]).toBe(140);
    expect(write.mock.calls[1]![2].byteLength).toBe(4);
    expect(device.uniformBufferBindings.map(b => b.binding)).toEqual([2,3,4]);
    device.generation++;
    group.bind(device);
    expect(write.mock.calls[2]![2].byteLength).toBe(160);
    group.dispose(); device.dispose(); other.dispose();
  });
});

describe("R187-168 shared presets", () => {
  for (const [name, preset] of Object.entries(UniformsLib)) {
    it(`binds and reflects ${name} independently`, () => {
      const device = new MockRenderDevice();
      const write = vi.spyOn(device, "updateBuffer");
      const group = preset.create();
      group.bind(device);
      const packed = new Float32Array(device.readBuffer(write.mock.calls[0]![0]).buffer);
      const source = group.declarations(0);
      expect(group.fingerprint).toEqual(preset.fingerprint);
      expect(Object.isFrozen(preset.defaults)).toBe(true);
      for (const target of ["glsl-std140", "wgsl-uniform"] as const) {
        const layout = deriveShaderDataLayout({
          kind: "struct", fields: preset.webgl2.fields.map(f => ({ name: f.name, type: parseStd140Type(f.shaderType) }))
        }, target);
        const backend = target === "glsl-std140" ? preset.webgl2 : preset.webgpu;
        expect(layout.members!.map(m => [m.name, m.offset])).toEqual(backend.fields.map(f => [f.name, f.offset]));
        expect(layout.size).toBe(backend.byteLength);
      }
      for (const [i, field] of preset.defaults.entries()) {
        const gl = preset.webgl2.fields[i]!;
        const gpu = preset.webgpu.fields[i]!;
        expect(gl.offset).toBe(gpu.offset);
        expect(gl.name).toBe(field.name);
        expect(source.glsl).toContain(`${field.type} ${field.name}`);
        expect(source.wgsl).toContain(`${field.name}: ${gpu.shaderType}`);
        const values = typeof field.value === "number" ? [field.value] : field.value;
        expect([...packed.slice(gl.offset/4, gl.offset/4 + values.length)]).toEqual(values.map(Math.fround));
        expect(Object.isFrozen(field.value)).toBe(true);
      }
      const copy = group.copy();
      const first = preset.defaults[0]!;
      const change = typeof first.value === "number" ? 7 : first.value.map(() => 7);
      copy.set(first.name, change).bind(device);
      expect(first.value).not.toEqual(change);
      expect(write.mock.calls[1]![0]).not.toBe(write.mock.calls[0]![0]);
      expect([...new Float32Array(device.readBuffer(write.mock.calls[0]![0]).buffer)]).toEqual([...packed]);
      group.dispose(); copy.dispose(); device.dispose();
    });
  }
});
