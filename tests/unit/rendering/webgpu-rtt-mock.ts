import type { WebGPUDeviceLike, WebGPULike } from "../../../packages/rendering/src/WebGPUDevice";

type Size = readonly number[] | { readonly width: number; readonly height: number; readonly depthOrArrayLayers?: number };
type FakeBuffer = {
  readonly label: string;
  data: Uint8Array;
  destroyed: boolean;
  mapAsync(): Promise<void>;
  getMappedRange(): ArrayBuffer;
  unmap(): void;
  destroy(): void;
};
type FakeTexture = {
  readonly label: string;
  readonly format: string;
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
  readonly levels: Uint8Array[];
  destroyed: boolean;
  createView(view?: { baseArrayLayer?: number }): { texture: FakeTexture; baseArrayLayer?: number };
  destroy(): void;
};
type FakePipeline = { readonly label?: string; readonly descriptor: Record<string, unknown>; getBindGroupLayout(): object };
type FakeGroup = { readonly entries: readonly { readonly binding: number; readonly resource: unknown }[] };
type CopyView = { readonly texture: FakeTexture; readonly mipLevel?: number; readonly origin?: { readonly x?: number; readonly y?: number; readonly z?: number } };
function copyRow(view: CopyView, row: number, width: number): Uint8Array {
  const level = view.mipLevel ?? 0;
  const layerRow = (view.origin?.z ?? 0) * Math.max(1, view.texture.height >> level);
  const stride = view.texture.format === "r16float" ? 2 : 4;
  const offset = ((layerRow + row + (view.origin?.y ?? 0)) * Math.max(1, view.texture.width >> level) + (view.origin?.x ?? 0)) * stride;
  return view.texture.levels[level]!.subarray(offset, offset + width * stride);
}
type Action = () => void;

/**
 * A small CPU simulation of the exact calls used by the offscreen proof.
 * It records native-shaped descriptors and executes a triangle and texture copy;
 * it does not compile WGSL, implement general WebGPU, or establish GPU pixels.
 */
export function createProofWebGPU(options: { readonly corruptCopy?: boolean; readonly rejectReadback?: boolean } = {}) {
  const events: string[] = [];
  const modules: string[] = [];
  const textures: FakeTexture[] = [];
  const buffers: FakeBuffer[] = [];
  const byte = (n: number) => Math.round(Math.max(0, Math.min(1, n)) * 255);
  const native = {
    queue: {
      writeBuffer(buffer: FakeBuffer, offset: number, data: ArrayBuffer | ArrayBufferView) {
        const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        buffer.data.set(bytes, offset);
      },
      submit(commands: readonly { readonly actions: readonly Action[] }[]) {
        for (const command of commands) for (const action of command.actions) action();
      },
      onSubmittedWorkDone: async () => undefined
    },
    createBuffer(descriptor: { readonly label?: string; readonly size: number }): FakeBuffer {
      const buffer: FakeBuffer = {
        label: descriptor.label ?? "", data: new Uint8Array(descriptor.size), destroyed: false,
        async mapAsync() {
          events.push("map");
          if (options.rejectReadback) throw new Error("injected readback failure");
        },
        getMappedRange() { return this.data.buffer as ArrayBuffer; },
        unmap() { events.push("unmap"); },
        destroy() { this.destroyed = true; }
      };
      buffers.push(buffer);
      return buffer;
    },
    createShaderModule(descriptor: { readonly code: string; readonly label?: string }) {
      modules.push(descriptor.code);
      return descriptor;
    },
    createTexture(descriptor: { readonly label?: string; readonly format: string; readonly size: Size; readonly mipLevelCount?: number }): FakeTexture {
      const width = Array.isArray(descriptor.size) ? descriptor.size[0]! : (descriptor.size as { width: number }).width;
      const height = Array.isArray(descriptor.size) ? descriptor.size[1]! : (descriptor.size as { height: number }).height;
      const layers = Array.isArray(descriptor.size) ? descriptor.size[2] ?? 1 : (descriptor.size as { depthOrArrayLayers?: number }).depthOrArrayLayers ?? 1;
      const levels = Array.from({ length: descriptor.mipLevelCount ?? 1 }, (_, level) =>
        new Uint8Array(Math.max(1, width >> level) * Math.max(1, height >> level) * layers * (descriptor.format === "r16float" ? 2 : 4)));
      const texture: FakeTexture = {
        label: descriptor.label ?? "", format: descriptor.format, width, height,
        pixels: levels[0]!, levels, destroyed: false,
        createView(view) { return { texture, baseArrayLayer: view?.baseArrayLayer }; },
        destroy() { this.destroyed = true; }
      };
      textures.push(texture);
      return texture;
    },
    createRenderPipeline(descriptor: Record<string, unknown>): FakePipeline {
      return { label: descriptor.label as string | undefined, descriptor, getBindGroupLayout: () => ({}) };
    },
    createBindGroup(descriptor: { readonly entries: FakeGroup["entries"] }): FakeGroup { return { entries: descriptor.entries }; },
    createSampler: () => ({}),
    createCommandEncoder() {
      const actions: Action[] = [];
      return {
        beginRenderPass(descriptor: { readonly label?: string; readonly colorAttachments: readonly { readonly view: { texture: FakeTexture; baseArrayLayer?: number }; readonly resolveTarget?: { texture: FakeTexture }; readonly loadOp: string; readonly clearValue?: readonly number[] | { readonly r: number; readonly g: number; readonly b: number; readonly a: number } }[] }) {
          const attachment = descriptor.colorAttachments[0]!;
          const destination = attachment.view.texture;
          let pipeline: FakePipeline | undefined;
          let vertex: FakeBuffer | undefined;
          let group: FakeGroup | undefined;
          actions.push(() => {
            if (attachment.loadOp === "clear" && attachment.clearValue) {
              const clear = attachment.clearValue;
              const color = (Array.isArray(clear) ? clear : [(clear as { r: number }).r, (clear as { g: number }).g, (clear as { b: number }).b, (clear as { a: number }).a]).map(byte);
              const stride = destination.format === "r16float" ? 2 : 4;
              const plane = destination.width * destination.height * stride;
              const start = (attachment.view.baseArrayLayer ?? 0) * plane;
              for (let at = start; at < start + plane; at += stride) destination.pixels.set(color.slice(0, stride), at);
            }
            // A multisampled attachment resolves into its single-sample target at pass end.
            attachment.resolveTarget?.texture.pixels.set(destination.pixels);
          });
          return {
            setPipeline(value: FakePipeline) { pipeline = value; },
            setVertexBuffer(_slot: number, value: FakeBuffer) { vertex = value; },
            setBindGroup(_slot: number, value: FakeGroup) { group = value; },
            setViewport() {}, setScissorRect() {}, setBlendConstant() {}, setStencilReference() {},
            draw(count: number) {
              const selectedPipeline = pipeline;
              const selectedVertex = vertex;
              const selectedGroup = group;
              actions.push(() => {
                if (selectedPipeline?.label?.includes("webgpu-post-present")) {
                  const source = selectedGroup?.entries.find((entry) => entry.binding === 2)?.resource as { texture?: FakeTexture } | undefined;
                  if (!source?.texture) throw new Error("proof mock missing presentation source");
                  destination.pixels.set(source.texture.pixels);
                  if (options.corruptCopy) {
                    const center = (Math.floor(destination.height / 2) * destination.width + Math.floor(destination.width / 2)) * 4;
                    destination.pixels[center] = destination.pixels[center]! ^ 1;
                  }
                  events.push("presentation-copy");
                  return;
                }
                if (!selectedVertex || !selectedGroup || count !== 3) throw new Error("proof mock missing triangle inputs");
                const uniform = selectedGroup.entries.find((entry) => entry.binding === 0)?.resource as { buffer?: FakeBuffer } | undefined;
                if (!uniform?.buffer) throw new Error("proof mock missing triangle color");
                const color = Array.from(new Float32Array(uniform.buffer.data.buffer, 0, 4)).map(byte);
                const vertices = new Float32Array(selectedVertex.data.buffer, selectedVertex.data.byteOffset, 9);
                const ax = vertices[0]!, ay = vertices[1]!, bx = vertices[3]!, by = vertices[4]!, cx = vertices[6]!, cy = vertices[7]!;
                const edge = (x1: number, y1: number, x2: number, y2: number, x: number, y: number) => (x - x1) * (y2 - y1) - (y - y1) * (x2 - x1);
                const area = edge(ax, ay, bx, by, cx, cy);
                for (let y = 0; y < destination.height; y += 1) for (let x = 0; x < destination.width; x += 1) {
                  const px = (x + 0.5) / destination.width * 2 - 1;
                  const py = 1 - (y + 0.5) / destination.height * 2;
                  const e0 = edge(ax, ay, bx, by, px, py), e1 = edge(bx, by, cx, cy, px, py), e2 = edge(cx, cy, ax, ay, px, py);
                  if (area < 0 ? e0 <= 0 && e1 <= 0 && e2 <= 0 : e0 >= 0 && e1 >= 0 && e2 >= 0) destination.pixels.set(color, (y * destination.width + x) * 4);
                }
                events.push("triangle");
              });
            },
            end() {}
          };
        },
        copyTextureToBuffer(source: CopyView, destination: { readonly buffer: FakeBuffer; readonly bytesPerRow: number }, size: Size) {
          actions.push(() => {
            const width = Array.isArray(size) ? size[0]! : (size as { width: number }).width;
            const height = Array.isArray(size) ? size[1]! : (size as { height: number }).height;
            for (let row = 0; row < height; row += 1) {
              destination.buffer.data.set(copyRow(source, row, width), row * destination.bytesPerRow);
            }
            events.push("copy-readback");
          });
        },
        copyTextureToTexture(source: CopyView, destination: CopyView, size: { width: number; height: number }) {
          actions.push(() => {
            for (let row = 0; row < size.height; row++) {
              copyRow(destination, row, size.width).set(copyRow(source, row, size.width));
            }
            events.push("copy-texture");
          });
        },
        finish() { return { actions }; }
      };
    },
    destroy() { events.push("device-destroy"); }
  } as unknown as WebGPUDeviceLike;
  const webgpu: WebGPULike = { async requestAdapter() { return { name: "proof-mock", async requestDevice() { return native; } }; } };
  return { webgpu, native, events, modules, textures, buffers };
}
