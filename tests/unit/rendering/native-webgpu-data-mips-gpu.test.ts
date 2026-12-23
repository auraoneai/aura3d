import { describe, expect, it } from "vitest";
import { Texture } from "../../../packages/rendering/src/Texture";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import { filterNativeDataMip } from "../../../packages/rendering/src/webgpu/NativeDataMipmaps";

const RENDER_ATTACHMENT = 0x10;

/** Records queue order: `w<mip>` for a level written from script, `p<mip>` for a level drawn by a pass. */
async function fixture() {
  const order: string[] = [], textures: { usage: number; mipLevelCount?: number }[] = [];
  let submits = 0;
  const gpu = {
    queue: { writeBuffer() {}, submit() { submits += 1; }, onSubmittedWorkDone: async () => {},
      writeTexture(destination: { mipLevel?: number }) { order.push(`w${destination.mipLevel ?? 0}`); } },
    createBuffer: () => ({ destroy() {} }),
    createShaderModule: () => ({}), createSampler: () => ({}), createBindGroupLayout: () => ({}), createPipelineLayout: () => ({}),
    createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }), createBindGroup: (descriptor: object) => descriptor,
    createCommandEncoder: () => ({
      beginRenderPass(descriptor: { colorAttachments: { view: { baseMipLevel: number } }[] }) {
        order.push(`p${descriptor.colorAttachments[0]!.view.baseMipLevel}`);
        return { setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, draw() {}, end() {} };
      },
      finish: () => ({})
    }),
    createTexture(descriptor: { usage: number; mipLevelCount?: number }) {
      textures.push(descriptor); return { createView: (view?: object) => view ?? {}, destroy() {} };
    },
    destroy() {}
  } as unknown as WebGPUDeviceLike;
  const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => gpu }, device: gpu });
  return { device, order, textures, submits: () => submits };
}

const pixels = (width: number, height: number) => new Uint8Array(width * height * 4).fill(128);

describe("WebGPU data texture mips are filtered on the GPU", () => {
  it("writes only the authored level and draws the rest in one submission, again after a content change", async () => {
    const f = await fixture();
    const texture = new Texture({ width: 128, height: 64, data: pixels(128, 64), dynamic: true });
    const before = f.submits();
    f.device.getNativeTexture(texture);
    expect(f.order).toEqual(["w0", "p1", "p2", "p3", "p4", "p5", "p6", "p7"]);
    expect(f.submits() - before).toBe(1);
    expect(f.textures[0]).toMatchObject({ mipLevelCount: 8 });
    expect(f.textures[0]!.usage & RENDER_ATTACHMENT).toBe(RENDER_ATTACHMENT);
    f.order.length = 0;
    texture.update(pixels(1, 1), { x: 0, y: 0, width: 1, height: 1 });
    f.device.getNativeTexture(texture);
    expect(f.order).toEqual(["w0", "p1", "p2", "p3", "p4", "p5", "p6", "p7"]);
    texture.dispose(); f.device.dispose();
  });

  it("keeps authored levels and derives the missing ones around them", async () => {
    const f = await fixture();
    const texture = new Texture({ width: 64, height: 64, mipLevelCount: 7, mipLevels: [
      { width: 64, height: 64, data: pixels(64, 64) }, { width: 32, height: 32, data: pixels(32, 32) }
    ] });
    f.device.getNativeTexture(texture);
    expect(f.order).toEqual(["w0", "w1", "p2", "p3", "p4", "p5", "p6"]);
    texture.dispose(); f.device.dispose();
  });

  it("filters small textures in script", async () => {
    const f = await fixture();
    const texture = new Texture({ width: 4, height: 4, data: pixels(4, 4) });
    f.device.getNativeTexture(texture);
    expect(f.order).toEqual(["w0", "w1", "w2"]);
    texture.dispose(); f.device.dispose();
  });

  it("uses integer footprint weights equal to the script filter's area coverage for odd sizes", () => {
    const width = 7, height = 5, data = Uint8Array.from({ length: width * height * 4 }, (_, i) => (i * 37) % 256);
    const expected = filterNativeDataMip({ width, height, data }, "linear");
    const w = 3, h = 2, actual: number[] = [];
    for (let py = 0; py < h; py += 1) for (let px = 0; px < w; px += 1) {
      const sum = [0, 0, 0, 0], lx = px * width, ly = py * height, hx = lx + width, hy = ly + height;
      for (let y = Math.floor(ly / h); y < Math.ceil(hy / h); y += 1) for (let x = Math.floor(lx / w); x < Math.ceil(hx / w); x += 1) {
        const weight = (Math.min(hy, (y + 1) * h) - Math.max(ly, y * h)) * (Math.min(hx, (x + 1) * w) - Math.max(lx, x * w));
        for (let c = 0; c < 4; c += 1) sum[c]! += weight * data[(y * width + x) * 4 + c]!;
      }
      actual.push(...sum.map((value) => Math.round(value / (width * height))));
    }
    expect(actual).toEqual([...expected.data as Uint8Array]);
  });
});
