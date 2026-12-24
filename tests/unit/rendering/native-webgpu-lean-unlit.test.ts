import { describe, expect, it } from "vitest";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";
import { VertexBuffer } from "../../../packages/rendering/src/VertexBuffer";
import { VertexFormat } from "../../../packages/rendering/src/VertexFormat";
import { createNativeShaderSources, type WebGPUDeviceLike, type WebGPULike } from "../../../packages/rendering/src/WebGPUDevice";
import { createDefaultShaderLibrary } from "../../../packages/rendering/src/ShaderLibrary";
import { DEFAULT_UNLIT_SHADER_NAME } from "../../../packages/rendering/src/ShaderLibraryCore";
import { clearShaderFailures, getShaderFailures } from "../../../packages/rendering/src/ShaderFailures";

// Records native pipelines, buffers and draws. It does not compile WGSL; the GPU pictures cover that.
interface Pipeline { readonly vertex: { readonly module: { readonly code: string }; readonly buffers?: readonly ({ readonly stepMode?: string; readonly attributes: readonly { readonly shaderLocation: number }[] } | null)[] };
  readonly primitive?: { readonly topology?: string } }
interface Draw { readonly args: readonly number[]; readonly uniforms: Float32Array; readonly pipeline: Pipeline }

async function lowLevelRenderer() {
  const draws: Draw[] = [];
  const native = {
    features: new Set<string>(),
    limits: { maxUniformBufferBindingSize: 65536, maxBufferSize: 1_000_000, maxVertexBuffers: 8, maxVertexAttributes: 16, maxVertexBufferArrayStride: 2048 },
    queue: {
      writeTexture() {}, submit() {}, onSubmittedWorkDone: async () => undefined,
      writeBuffer(buffer: { bytes: Uint8Array }, offset: number, data: ArrayBuffer | ArrayBufferView) {
        buffer.bytes.set(data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength), offset);
      }
    },
    createBuffer: ({ size }: { size: number }) => ({ bytes: new Uint8Array(size), destroy() {} }),
    createTexture: () => ({ createView: () => ({}), destroy() {} }),
    createShaderModule: (module: unknown) => module,
    createRenderPipeline: (descriptor: Pipeline) => ({ descriptor, getBindGroupLayout: () => ({}) }),
    createBindGroup: (group: unknown) => group, createSampler: () => ({}),
    createCommandEncoder: () => ({
      beginRenderPass() {
        let pipeline: { descriptor: Pipeline }, group: { entries: { binding: number; resource: { buffer: { bytes: Uint8Array } } }[] };
        const record = (...args: number[]) => {
          const bytes = group.entries.find((entry) => entry.binding === 0)!.resource.buffer.bytes.slice();
          draws.push({ args, uniforms: new Float32Array(bytes.buffer), pipeline: pipeline.descriptor });
        };
        return { setPipeline(value: typeof pipeline) { pipeline = value; }, setBindGroup(slot: number, value: typeof group) { if (slot === 0) group = value; },
          setVertexBuffer() {}, setIndexBuffer() {}, setViewport() {}, setScissorRect() {}, setBlendConstant() {}, setStencilReference() {}, draw: record, drawIndexed: record, end() {} };
      },
      finish: () => ({})
    }),
    destroy() {}
  } as unknown as WebGPUDeviceLike;
  const gpu: WebGPULike = { requestAdapter: async () => ({ requestDevice: async () => native }), getPreferredCanvasFormat: () => "bgra8unorm" };
  const canvas = { width: 4, height: 4, getContext: () => ({ configure() {}, getCurrentTexture: () => ({ createView: () => ({}) }) }) } as unknown as HTMLCanvasElement;
  const renderer = await Renderer.create({ backend: "webgpu", webgpu: gpu, canvas, width: 4, height: 4 });
  const render = (renderItems: Parameters<Renderer["render"]>[0] extends infer T ? T extends { renderItems?: infer I } ? I : never : never) =>
    renderer.render({ renderItems, cameraPolicy: "identity", frustumCulling: false, shadow: { enabled: false } } as Parameters<Renderer["render"]>[0]);
  return { renderer, render, draws };
}

/** WebGPU rejects a pipeline whose vertex stage reads a location that its buffers do not supply. */
function expectInputsSupplied(draw: Draw): void {
  const entry = draw.pipeline.vertex.module.code.split("@vertex")[1]!.split("->")[0]!;
  const read = [...entry.matchAll(/@location\((\d+)\)/g)].map((match) => Number(match[1]));
  expect(locations(draw)).toEqual(expect.arrayContaining(read));
}

const locations = (draw: Draw): number[] => (draw.pipeline.vertex.buffers ?? []).flatMap((buffer) => buffer?.attributes.map((attribute) => attribute.shaderLocation) ?? []);

describe("UnlitMaterial in a low-level Renderer on WebGPU", () => {
  it("draws lines and triangles with the material's colour and alpha cutoff instead of skipping them", async () => {
    clearShaderFailures();
    const { renderer, render, draws } = await lowLevelRenderer();
    try {
      render([
        { label: "line", geometry: Geometry.lineSegments([[-1, 0, 0], [1, 0, 0]]), material: new UnlitMaterial({ color: [0.25, 0.5, 0.75, 1] }) },
        { label: "cube", geometry: Geometry.cube(1), material: new UnlitMaterial({ color: [1, 0, 0, 0.5], alphaTest: 0.25 }) }
      ]);
      expect(getShaderFailures()).toEqual([]);
      expect(draws.map((draw) => draw.pipeline.primitive?.topology).sort()).toEqual(["line-list", "triangle-list"]);
      const line = draws.find((draw) => draw.pipeline.primitive?.topology === "line-list")!;
      const cube = draws.find((draw) => draw !== line)!;
      for (const draw of draws) expectInputsSupplied(draw);
      expect([...line.uniforms.slice(16, 20)]).toEqual([0.25, 0.5, 0.75, 1]);
      expect(cube.uniforms[160]).toBe(0.25);
      expect(cube.pipeline.vertex.module.code).not.toContain("@location(4)");
    } finally { renderer.dispose(); }
  });

  it("reads vertex colours only when the geometry has them", async () => {
    const { renderer, render, draws } = await lowLevelRenderer();
    try {
      const colored = new VertexFormat([{ semantic: "position", components: 3, offset: 0 }, { semantic: "color", components: 4, offset: 12 }], 28);
      for (const format of [colored, VertexFormat.P3]) render([{ geometry: new Geometry(new VertexBuffer(format, 2), null, "lines"), material: new UnlitMaterial() }]);
      expect(draws.map((draw) => draw.pipeline.vertex.module.code.includes("@location(4) color"))).toEqual([true, false]);
      expect(draws.map((draw) => locations(draw).includes(4))).toEqual([true, false]);
    } finally { renderer.dispose(); }
  });

  for (const count of [3, 70]) it(`draws ${count} instances in one call with their matrices and colours`, async () => {
    const { renderer, render, draws } = await lowLevelRenderer();
    try {
      const instanceTransforms = new Float32Array(count * 16);
      for (let i = 0; i < count; i += 1) instanceTransforms.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, i / count, 0, 0, 1], i * 16);
      const instanceColors = new Float32Array(count * 4).fill(1);
      const geometry = Geometry.lineSegments([[0, 0, 0], [0, 1, 0]]); // carries vertex colours
      render([{ geometry, material: new UnlitMaterial(), instanceTransforms, instanceColors }]);
      expect(draws).toHaveLength(1);
      expect(draws[0]!.args.slice(0, 2)).toEqual([2, count]);
      expectInputsSupplied(draws[0]!);
      expect(locations(draws[0]!)).toEqual(expect.arrayContaining([0, 4, 8, 9, 10, 11, 12]));
      for (const location of [4, 8, 9, 10, 11, 12]) expect(draws[0]!.pipeline.vertex.module.code).toContain(`@location(${location})`);
    } finally { renderer.dispose(); }
  });

  it("still refuses a replacement registered under the built-in marker without its own WGSL", () => {
    const source = createDefaultShaderLibrary().compileSource(DEFAULT_UNLIT_SHADER_NAME);
    expect(createNativeShaderSources(source).fragment).toContain("u_draw.cutoff");
    expect(() => createNativeShaderSources({ ...source, fragment: source.fragment.replace("outColor = base", "outColor = base.bgra") }))
      .toThrowError(expect.objectContaining({ code: "WGSL_PROGRAM_MISSING" }));
  });
});
