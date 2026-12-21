// The clipmap interactive grass shader (createInteractiveGrassShaderSources) declares
// `uniform vec4 u_ringOrigins[4]` / `u_ringBounds[4]`: 16 floats each. On WebGL2 the
// binder must upload them with uniform4fv (declared-type dispatch), not
// uniformMatrix4fv (what a length-only heuristic picks for 16 floats), and on WebGPU
// the portable binding must pack all four vec4 elements into the uniform buffer.

import { describe, expect, it } from "vitest";
import { WebGL2DrawCallBinder } from "../../../packages/rendering/src/webgl2/MultiDraw";
import {
  createInteractiveGrassShaderSources,
  planInteractiveGrassClipmap
} from "../../../packages/rendering/src/world/vegetation/InteractiveGrassField";
import { reflectShaderSources } from "../../../packages/rendering/src/ShaderReflection";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import { Texture } from "../../../packages/rendering/src/Texture";
import { TextureBinding } from "../../../packages/rendering/src/TextureBinding";
import { VertexFormat } from "../../../packages/rendering/src/VertexFormat";
import type { ShaderSources, UniformValue } from "../../../packages/rendering/src/RenderDevice";

const FLOAT_VEC4 = "35666"; // GL enum getActiveUniform reports (WebGL2Device.reflectProgram)

function webgl2Binder(details: ReadonlyMap<string, { readonly type: string; readonly arraySize: number | null }>) {
  const calls: { fn: string; name: string; values: number[] }[] = [];
  const record = (fn: string) => (loc: { name: string }, a: ArrayLike<number> | boolean, b?: ArrayLike<number>) =>
    calls.push({ fn, name: loc.name, values: Array.from(typeof a === "boolean" ? b! : a) });
  const host = {
    counters: { uniformLocationLookupCount: 0, inactiveUniformBindCount: 0 },
    stateCache: { onInvalidate: () => {} },
    gl: {
      getUniformLocation: (_p: unknown, name: string) => ({ name }),
      uniform1f() {},
      uniform1fv: record("uniform1fv"),
      uniform2fv: record("uniform2fv"),
      uniform3fv: record("uniform3fv"),
      uniform4fv: record("uniform4fv"),
      uniformMatrix4fv: record("uniformMatrix4fv")
    }
  };
  const uniformDetails = new Map([...details].map(([name, d]) => [name, { name, ...d, source: "vertex", line: 0 }]));
  const shader = { handle: {}, reflection: { uniforms: new Set(details.keys()), uniformDetails } };
  return { binder: new WebGL2DrawCallBinder(host as never), shader, calls };
}

function ringUniforms() {
  const plan = planInteractiveGrassClipmap({ cameraXZ: [3.25, -7.5], radius: 48, targetCount: 120_000 });
  expect(plan.ringOrigins.length).toBe(16);
  expect(plan.ringBounds.length).toBe(16);
  return plan;
}

describe("interactive grass ring uniforms (vec4[4])", () => {
  it("the shader declares both arrays as vec4[4] in GLSL and binds them as vec4 x4 portable bindings", () => {
    const sources = createInteractiveGrassShaderSources();
    const reflected = reflectShaderSources(sources);
    for (const name of ["u_ringOrigins", "u_ringBounds"]) {
      expect(reflected.uniformDetails.get(name)).toMatchObject({ type: "vec4", arraySize: 4 });
      expect(sources.portableBindings?.find((b) => b.name === name)).toMatchObject({ kind: "vec4", arrayLength: 4 });
    }
  });

  it("WebGL2 uploads all 16 floats of each array with uniform4fv (linked-program and source reflection)", () => {
    const plan = ringUniforms();
    const sourceDetails = reflectShaderSources(createInteractiveGrassShaderSources()).uniformDetails;
    const variants = [
      new Map([["u_ringOrigins", { type: FLOAT_VEC4, arraySize: 4 }], ["u_ringBounds", { type: FLOAT_VEC4, arraySize: 4 }]]),
      new Map(["u_ringOrigins", "u_ringBounds"].map((name) => [name, { type: sourceDetails.get(name)!.type, arraySize: sourceDetails.get(name)!.arraySize }]))
    ];
    for (const details of variants) {
      const { binder, shader, calls } = webgl2Binder(details);
      binder.uploadUniforms(shader as never, new Map<string, unknown>([["u_ringOrigins", plan.ringOrigins], ["u_ringBounds", plan.ringBounds]]));
      expect(calls).toEqual([
        { fn: "uniform4fv", name: "u_ringOrigins", values: Array.from(plan.ringOrigins) },
        { fn: "uniform4fv", name: "u_ringBounds", values: Array.from(plan.ringBounds) }
      ]);
    }
  });

  it("WebGPU packs both vec4[4] arrays into the uniform buffer the draw binds", async () => {
    const plan = ringUniforms();
    const writes: Float32Array[] = [];
    const native = {
      queue: {
        writeBuffer(_buffer: unknown, _offset: number, data: ArrayBufferView | ArrayBuffer, dataOffset = 0, size?: number) {
          const buffer = data instanceof ArrayBuffer ? data : data.buffer;
          const base = data instanceof ArrayBuffer ? 0 : data.byteOffset;
          const bytes = size ?? ((data instanceof ArrayBuffer ? data.byteLength : data.byteLength) - dataOffset);
          if (bytes % 4 === 0) writes.push(new Float32Array(buffer.slice(base + dataOffset, base + dataOffset + bytes)));
        },
        writeTexture() {},
        submit() {},
        onSubmittedWorkDone: () => Promise.resolve()
      },
      createBuffer: ({ size }: { readonly size: number }) => ({ size, destroy() {} }),
      createTexture: () => ({ createView: () => ({}), destroy() {} }),
      createSampler: () => ({}),
      createShaderModule: (descriptor: { readonly code: string }) => ({ descriptor }),
      createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
      createBindGroup: () => ({}),
      createBindGroupLayout: () => ({}),
      createPipelineLayout: () => ({}),
      createCommandEncoder: () => ({
        beginRenderPass: () => ({ setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, setIndexBuffer() {}, draw() {}, drawIndexed() {}, end() {} }),
        finish: () => ({})
      }),
      destroy() {}
    };
    const device = await WebGPUDevice.create({
      adapter: { requestDevice: async () => native as unknown as WebGPUDeviceLike },
      device: native as unknown as WebGPUDeviceLike
    });
    const sources: ShaderSources = createInteractiveGrassShaderSources();
    const tex = new Texture({ width: 4, height: 4, colorSpace: "linear", data: new Uint8Array(64) });
    try {
      const uniforms = new Map<string, UniformValue>();
      for (const b of sources.portableBindings ?? []) {
        if (b.kind === "texture2d") uniforms.set(b.name, new TextureBinding({ name: b.name, texture: tex }));
        else if (b.kind === "mat4") uniforms.set(b.name, new Float32Array(16));
        else if (b.kind === "vec4") uniforms.set(b.name, new Float32Array(4 * (b.arrayLength ?? 1)));
        else if (b.kind === "vec3") uniforms.set(b.name, new Float32Array(3));
        else if (b.kind === "vec2") uniforms.set(b.name, new Float32Array(2));
        else uniforms.set(b.name, 1);
      }
      uniforms.set("u_ringOrigins", plan.ringOrigins);
      uniforms.set("u_ringBounds", plan.ringBounds);
      const shader = device.createShaderProgram(sources);
      const vb = device.createBuffer("vertex", 8 * 7);
      const target = device.createRenderTarget({ width: 4, height: 4, depth: true });
      device.beginFrame(4, 4);
      device.setRenderTarget(target);
      device.draw({
        label: "interactive-grass-ring-uniforms",
        topology: "triangles",
        vertexBuffer: vb,
        vertexFormat: new VertexFormat([{ semantic: "uv", components: 2, offset: 0, shaderName: "a_bladeData" }]),
        vertexCount: 7,
        instanceCount: plan.totalBlades,
        shader,
        renderState: { depthTest: true, depthWrite: true, depthCompare: "less-equal", cullMode: "none", blend: false },
        uniforms
      });
      device.endFrame();
      const contains = (needle: Float32Array) => writes.some((w) => {
        for (let i = 0; i + needle.length <= w.length; i += 4) {
          let ok = true;
          for (let j = 0; j < needle.length && ok; j += 1) ok = Object.is(w[i + j], needle[j]);
          if (ok) return true;
        }
        return false;
      });
      expect(contains(plan.ringOrigins)).toBe(true);
      expect(contains(plan.ringBounds)).toBe(true);
    } finally {
      tex.dispose();
      device.dispose();
    }
  });
});
