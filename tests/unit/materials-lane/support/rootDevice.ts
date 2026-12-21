/**
 * A recording WebGPU device for root-app (`createAuraApp`) tests in the materials lane. It records pipeline labels,
 * shader module sources, bind groups and draws in submission order. It does not execute WGSL.
 */
import { vi } from "vitest";

export type MockBindGroup = { label?: string; entries?: { binding: number; resource: unknown }[] };
export type MockDraw = { readonly pipeline?: string; readonly count: number; readonly groups: readonly MockBindGroup[]; readonly targets: readonly unknown[] };

export function materialsRootDevice() {
  const labels: string[] = [];
  const modules: string[] = [];
  const draws: MockDraw[] = [];
  const textures: { descriptor: Record<string, unknown>; resource: { createView(d?: Record<string, unknown>): unknown; destroy(): void } }[] = [];
  const bindGroups: MockBindGroup[] = [];
  function makeTexture(descriptor: Record<string, unknown> = {}) {
    const resource = { descriptor, createView: (view?: Record<string, unknown>) => ({ texture: resource, descriptor: view }), destroy: vi.fn() };
    return resource;
  }
  const native = {
    features: new Set<string>(["float32-filterable"]),
    limits: { maxColorAttachments: 8, maxColorAttachmentBytesPerSample: 32 },
    queue: { submit() {}, writeBuffer() {}, writeTexture() {}, copyExternalImageToTexture() {}, onSubmittedWorkDone: async () => {} },
    createBuffer({ size, usage, label }: { size: number; usage: number; label?: string }) {
      const bytes = new ArrayBuffer(size);
      return { size, usage, label, destroy() {}, mapAsync: async () => {}, getMappedRange: () => bytes, unmap() {} };
    },
    createTexture: (descriptor: Record<string, unknown>) => { const resource = makeTexture(descriptor); textures.push({ descriptor, resource }); return resource; },
    createSampler: () => ({}),
    createShaderModule: ({ code }: { code: string }) => { modules.push(code); return { code, getCompilationInfo: async () => ({ messages: [] }) }; },
    createRenderPipeline: ({ label }: { label?: string }) => ({ label, getBindGroupLayout: () => ({}) }),
    createRenderPipelineAsync: async ({ label }: { label?: string }) => ({ label, getBindGroupLayout: () => ({}) }),
    createComputePipeline: ({ label }: { label?: string }) => ({ label, getBindGroupLayout: () => ({}) }),
    createComputePipelineAsync: async ({ label }: { label?: string }) => ({ label, getBindGroupLayout: () => ({}) }),
    createBindGroupLayout: () => ({}), createPipelineLayout: () => ({}),
    createBindGroup: (descriptor: MockBindGroup) => { bindGroups.push(descriptor); return descriptor; },
    createQuerySet: () => ({ destroy() {} }),
    pushErrorScope() {}, popErrorScope: async () => null,
    createCommandEncoder: () => ({
      beginComputePass: () => ({ setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, dispatchWorkgroupsIndirect() {}, end() {} }),
      beginRenderPass: (descriptor: { colorAttachments?: { view?: unknown }[] }) => {
        let pipeline: string | undefined;
        const groups = new Map<number, MockBindGroup>();
        const targets = (descriptor.colorAttachments ?? []).map((attachment) => attachment?.view);
        const record = (count: number) => draws.push({ pipeline, count, groups: [...groups.values()], targets });
        return {
          setPipeline(value: { label?: string }) { pipeline = value.label; if (pipeline) labels.push(pipeline); },
          setBindGroup(index: number, group: MockBindGroup) { groups.set(index, group); },
          setVertexBuffer() {}, setIndexBuffer() {}, setViewport() {}, setScissorRect() {}, setBlendConstant() {}, setStencilReference() {},
          draw(count: number) { record(count); }, drawIndexed(count: number) { record(count); }, drawIndirect() { record(-1); }, drawIndexedIndirect() { record(-1); }, end() {}
        };
      },
      copyBufferToBuffer() {}, copyTextureToBuffer() {}, copyTextureToTexture() {}, copyBufferToTexture() {}, clearBuffer() {}, finish: () => ({})
    }),
    destroy() {}
  };
  const canvasContext = { configure() {}, unconfigure() {}, getCurrentTexture: () => makeTexture({ label: "canvas" }) };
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
  vi.stubGlobal("navigator", { gpu: { requestAdapter: async () => ({ features: native.features, limits: native.limits, requestDevice: async () => native }), getPreferredCanvasFormat: () => "rgba8unorm" } });
  return { canvas: new MockCanvas() as unknown as HTMLCanvasElement, native, labels, modules, draws, textures, bindGroups };
}
