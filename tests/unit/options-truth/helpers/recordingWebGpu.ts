// Recording native WebGPU device for the options-truth tests: the real host-side WebGPUDevice path (program
// emission, bindings, uniform packing, pipeline creation, pass encoding). It neither compiles WGSL nor rasterizes;
// WGSL is validated separately with naga when installed.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "vitest";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../../packages/rendering/src/WebGPUDevice";

export type RecordedModule = { readonly label: string; readonly code: string };
export type RecordedPass = {
  pipeline?: { readonly descriptor: { readonly label?: string; readonly vertex: { readonly module: RecordedModule }; readonly fragment: { readonly module: RecordedModule; readonly entryPoint?: string } } };
  uniformBytes?: Uint8Array;
  vertices?: number;
};

export async function recordingWebGpu() {
  const modules: RecordedModule[] = [];
  const submissions: RecordedPass[] = [];
  const writes = new Map<object, Uint8Array>();
  const native = {
    features: new Set<string>(["float32-filterable"]),
    limits: { maxColorAttachments: 4, maxColorAttachmentBytesPerSample: 32, maxTextureDimension2D: 2048, maxBufferSize: 16_000_000, maxVertexBuffers: 8 },
    queue: {
      writeBuffer(buffer: object, _offset: number, data: ArrayBuffer | ArrayBufferView) {
        const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        writes.set(buffer, bytes.slice());
      },
      writeTexture() {},
      submit(commands: readonly { readonly passes: readonly RecordedPass[] }[]) { submissions.push(...commands.flatMap((c) => c.passes)); },
      onSubmittedWorkDone: async () => {}
    },
    createBuffer: () => ({ destroy() {} }),
    createTexture: (descriptor: { readonly label?: string }) => {
      const texture = { label: descriptor.label, createView: (view?: unknown) => ({ texture, view }), destroy() {} };
      return texture;
    },
    createSampler: (descriptor: unknown) => ({ sampler: descriptor }),
    createShaderModule(descriptor: RecordedModule) { modules.push(descriptor); return descriptor; },
    createBindGroupLayout: (descriptor: object) => descriptor,
    createPipelineLayout: (descriptor: object) => descriptor,
    createRenderPipeline(descriptor: NonNullable<RecordedPass["pipeline"]>["descriptor"]) { return { descriptor, getBindGroupLayout: () => ({}) }; },
    createBindGroup(descriptor: { readonly entries: readonly { readonly binding: number; readonly resource: unknown }[] }) {
      const resource = descriptor.entries.find((entry) => entry.binding === 0)?.resource as { readonly buffer?: object } | undefined;
      const bytes = resource?.buffer ? writes.get(resource.buffer) : undefined;
      return { ...(bytes ? { bytes: bytes.slice() } : {}) };
    },
    createCommandEncoder() {
      const passes: RecordedPass[] = [];
      return {
        beginRenderPass() {
          const pass: RecordedPass = {};
          passes.push(pass);
          return {
            setPipeline(pipeline: RecordedPass["pipeline"]) { pass.pipeline = pipeline; },
            setBindGroup(index: number, group: { bytes?: Uint8Array }) { if (index === 0 && group?.bytes) pass.uniformBytes = group.bytes; },
            setVertexBuffer() {}, setIndexBuffer() {}, setViewport() {}, setScissorRect() {}, setBlendConstant() {}, setStencilReference() {},
            draw(count: number) { pass.vertices = count; },
            drawIndexed(count: number) { pass.vertices = count; },
            end() {}
          };
        },
        copyTextureToTexture() {}, copyBufferToTexture() {}, copyBufferToBuffer() {}, clearBuffer() {},
        finish: () => ({ passes })
      };
    },
    destroy() {}
  } as unknown as WebGPUDeviceLike;
  const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => native }, device: native });
  return { device, native, modules, submissions };
}

export const nagaAvailable = spawnSync("naga", ["--version"]).status === 0;
export const glslangAvailable = spawnSync("glslangValidator", ["--version"]).status === 0;

/** naga-validate one WGSL module (no-op when naga is not installed). */
export function validateWgsl(code: string, label: string): void {
  if (!nagaAvailable) return;
  const dir = mkdtempSync(join(tmpdir(), "a3d-ot-wgsl-"));
  try {
    const file = join(dir, "m.wgsl");
    writeFileSync(file, code);
    const res = spawnSync("naga", [file], { encoding: "utf8" });
    expect(res.status, `${label}: ${res.stdout}${res.stderr}`).toBe(0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** glslangValidator-compile a fragment (and optional vertex) stage (no-op when not installed). */
export function validateGlsl(fragment: string, label: string, vertex?: string): void {
  if (!glslangAvailable) return;
  const dir = mkdtempSync(join(tmpdir(), "a3d-ot-glsl-"));
  try {
    const files = [join(dir, "s.frag")];
    writeFileSync(files[0]!, fragment);
    if (vertex) { files.push(join(dir, "s.vert")); writeFileSync(files[1]!, vertex); }
    const res = spawnSync("glslangValidator", files, { encoding: "utf8" });
    expect(res.status, `${label}: ${res.stdout}${res.stderr}`).toBe(0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
