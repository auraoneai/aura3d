import { vi } from "vitest";
type MockBindGroup = { entries?: { binding: number; resource: unknown }[] };
type MockDraw = { readonly pipeline?: string; readonly count: number; readonly indexed: boolean; readonly groups: readonly MockBindGroup[] };

/** Exercises orchestration and bindings only; the mock does not execute WGSL. */
export function rootDevice() {
  const labels: string[] = [];
  const submissions: unknown[] = [];
  const textures: Record<string, unknown>[] = [];
  const passes: Record<string, unknown>[] = [];
  const textureResources: { descriptor: Record<string, unknown>; resource: ReturnType<typeof makeTexture> }[] = [];
  const textureUploads: { texture: unknown; data: ArrayBufferView }[] = [];
  const bindGroups: MockBindGroup[] = [];
  const uploads: { buffer: object; label?: string; data: Uint8Array }[] = [];
  function makeTexture() {
    const resource = { createView: (descriptor?: Record<string, unknown>) => ({ texture: resource, descriptor }), destroy: vi.fn() };
    return resource;
  }
  const native = {
    features: new Set<string>(),
    queue: { submit(commands: readonly unknown[]) { submissions.push(...commands); }, writeBuffer(buffer: { label?: string }, _offset: number, data: ArrayBufferView) { uploads.push({ buffer, label: buffer.label, data: new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)) }); }, writeTexture(destination: { texture: unknown }, data: ArrayBufferView) { textureUploads.push({ texture: destination.texture, data }); }, onSubmittedWorkDone: async () => {} },
    createBuffer({ size, usage, label }: { size: number; usage: number; label?: string }) {
      const bytes = new ArrayBuffer(size);
      return { size, usage, label, destroy() {}, mapAsync: async () => {}, getMappedRange: () => bytes, unmap() {} };
    },
    createTexture: (descriptor: Record<string, unknown>) => { const resource = makeTexture(); textures.push(descriptor); textureResources.push({ descriptor, resource }); return resource; },
    createSampler: () => ({}),
    createShaderModule: () => ({}),
    createRenderPipeline: ({ label }: { label?: string }) => ({ label, getBindGroupLayout: () => ({}) }),
    createComputePipeline: () => ({ getBindGroupLayout: () => ({}) }),
    createBindGroupLayout: () => ({}), createPipelineLayout: () => ({}), createBindGroup: (descriptor: MockBindGroup) => { bindGroups.push(descriptor); return descriptor; },
    createCommandEncoder: () => {
      const draws: MockDraw[] = [];
      return {
        beginComputePass: () => ({ setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, end() {} }),
        beginRenderPass: (descriptor: Record<string, unknown>) => {
          passes.push(descriptor);
          const passPipelines: string[] = [];
          Object.defineProperty(descriptor, "pipelines", { value: passPipelines, enumerable: false });
          let pipeline: string | undefined;
          const groups = new Map<number, MockBindGroup>();
          const record = (count: number, indexed: boolean) => draws.push({ pipeline, count, indexed, groups: [...groups.values()] });
          return {
            setPipeline(value: { label?: string }) { pipeline = value.label; if (pipeline) { labels.push(pipeline); passPipelines.push(pipeline); } },
            setBindGroup(index: number, group: MockBindGroup) { groups.set(index, group); },
            setVertexBuffer() {}, setIndexBuffer() {}, setViewport() {}, setScissorRect() {}, setBlendConstant() {}, setStencilReference() {},
            draw(count: number) { record(count, false); }, drawIndexed(count: number) { record(count, true); }, end() {}
          };
        },
        copyBufferToBuffer() {}, copyTextureToBuffer() {}, copyTextureToTexture() {}, finish: () => ({ draws })
      };
    },
    destroy() {}
  };
  const canvasContext = { configure() {}, unconfigure() {}, getCurrentTexture: makeTexture };
  class MockCanvas {
    width = 64; height = 64; clientWidth = 64; clientHeight = 64;
    style: Record<string, string> = {}; dataset: Record<string, string> = {}; parentElement = null;
    getBoundingClientRect() { return { width: 64, height: 64, left: 0, top: 0 }; }
    hasAttribute() { return true; }
    getContext(kind: string) { return kind === "webgpu" ? canvasContext : null; }
    addEventListener() {} removeEventListener() {}
  }
  vi.stubGlobal("HTMLCanvasElement", MockCanvas);
  vi.stubGlobal("window", { innerWidth: 64, innerHeight: 64, location: { search: "", href: "http://localhost/" }, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("navigator", { gpu: { requestAdapter: async () => ({ requestDevice: async () => native }), getPreferredCanvasFormat: () => "rgba8unorm" } });
  return { canvas: new MockCanvas() as unknown as HTMLCanvasElement, native, labels, submissions, uploads, textures, passes, textureResources, textureUploads, bindGroups };
}

