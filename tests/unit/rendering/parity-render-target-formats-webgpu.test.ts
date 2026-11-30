/**
 * three.js r187 parity (s11): the WebGPU device allocates every colour format of the shared table under its
 * `GPUTextureFormat` name, feature-detects the formats that need a device feature, refuses the rest with the typed
 * `RenderTargetFormatError`, and decodes a readback in the format's own number type. These tests run against a CPU
 * double of the device; the rendered values are checked on software WebGPU in
 * `tests/browser/parity-render-target-formats-webgpu.spec.ts`.
 */
import { describe, expect, it } from "vitest";
import { RenderDeviceError, RenderTargetFormatError, createRenderDevice, toHalfFloat, type RenderDevice } from "../../../packages/rendering/src";
import { resolveNativeRenderState, type NativeRenderStateInput } from "../../../packages/rendering/src/webgpu/NativeRenderState";
import { webgpuClearValue, webgpuRenderTargetFormatSupport } from "../../../packages/rendering/src/webgpu/ColorFormats";
import { createProofWebGPU } from "./webgpu-rtt-mock";

async function deviceWith(features: readonly string[] = []): Promise<{ device: RenderDevice; mock: ReturnType<typeof createProofWebGPU> }> {
  const mock = createProofWebGPU();
  (mock.native as unknown as { features: Set<string> }).features = new Set(features);
  return { device: await createRenderDevice({ backend: "webgpu", webgpu: mock.webgpu }), mock };
}

const stateInput: NativeRenderStateInput = {
  state: { depthTest: false, depthWrite: false, cullMode: "none", blend: false, depthCompare: "always" },
  topology: "triangles", colorFormats: ["rgba8unorm"], depthStencilFormat: null, sampleCount: 1, targetWidth: 4, targetHeight: 4,
  deviceGeneration: 1, targetKey: "t", targetGeneration: 0, shaderKey: "s", layoutKey: "l"
};

describe("WebGPU render-target colour formats", () => {
  it("allocates each new format under its GPUTextureFormat name", async () => {
    const { device, mock } = await deviceWith();
    const cases: readonly [string, string][] = [
      ["r8", "r8unorm"], ["rg8", "rg8unorm"], ["rgba8-srgb", "rgba8unorm-srgb"], ["r16f", "r16float"], ["rg16f", "rg16float"],
      ["r32f", "r32float"], ["rg32f", "rg32float"], ["rgb10a2", "rgb10a2unorm"], ["rgb10a2ui", "rgb10a2uint"],
      ["r8ui", "r8uint"], ["rg16i", "rg16sint"], ["rgba32ui", "rgba32uint"]
    ];
    for (const [format, native] of cases) {
      const before = mock.textures.length;
      const target = device.createRenderTarget({ width: 4, height: 4, format: format as never, depth: false });
      expect(mock.textures.slice(before).map((texture) => texture.format), format).toEqual([native]);
      expect(target.colorTexture.format, format).toBe(format);
    }
    expect(device.createRenderTarget({ width: 4, height: 4, format: "rgba8-srgb", depth: false }).colorTexture.colorSpace).toBe("srgb");
    device.dispose();
  });

  it("keeps the existing rgba8, rgba16f and rgba32f allocations unchanged", async () => {
    const { device, mock } = await deviceWith();
    device.createRenderTarget({ width: 4, height: 4, depth: false });
    device.createRenderTarget({ width: 4, height: 4, format: "rgba16f", depth: false });
    device.createRenderTarget({ width: 4, height: 4, format: "rgba32f", depth: false });
    expect(mock.textures.map((texture) => texture.format)).toEqual(["rgba8unorm", "rgba16float", "rgba32float"]);
    device.dispose();
  });

  it("feature-detects r11f_g11f_b10f and throws the typed error naming the missing feature", async () => {
    const without = await deviceWith();
    expect(without.device.getRenderTargetFormatSupport!("r11f_g11f_b10f")).toEqual({
      format: "r11f_g11f_b10f", renderable: false, requires: "rg11b10ufloat-renderable", maxSamples: 1, filterable: true, blendable: false
    });
    let caught: unknown;
    try { without.device.createRenderTarget({ width: 4, height: 4, format: "r11f_g11f_b10f", depth: false }); } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(RenderTargetFormatError);
    expect(caught).toBeInstanceOf(RenderDeviceError);
    const error = caught as RenderTargetFormatError;
    expect([error.format, error.backend, error.requires, error.code]).toEqual(["r11f_g11f_b10f", "webgpu", "rg11b10ufloat-renderable", "RENDER_TARGET_FORMAT_NOT_RENDERABLE"]);
    expect(without.mock.textures).toHaveLength(0);
    without.device.dispose();

    const withFeature = await deviceWith(["rg11b10ufloat-renderable"]);
    expect(withFeature.device.getRenderTargetFormatSupport!("r11f_g11f_b10f")).toMatchObject({ renderable: true, maxSamples: 4 });
    withFeature.device.createRenderTarget({ width: 4, height: 4, format: "r11f_g11f_b10f", depth: false });
    expect(withFeature.mock.textures.map((texture) => texture.format)).toEqual(["rg11b10ufloat"]);
    withFeature.device.dispose();
  });

  it("refuses rgb9e5, which WebGPU never renders into, also as one attachment of several", async () => {
    const { device, mock } = await deviceWith();
    for (const descriptor of [{ format: "rgb9e5" as const }, { colorAttachments: [{ format: "rgba8" as const }, { format: "rgb9e5" as const }] }]) {
      let caught: unknown;
      try { device.createRenderTarget({ width: 4, height: 4, depth: false, ...descriptor }); } catch (error) { caught = error; }
      expect(caught).toBeInstanceOf(RenderTargetFormatError);
      expect((caught as RenderTargetFormatError).requires).toBeUndefined();
    }
    expect(mock.textures).toHaveLength(0);
    expect(() => device.createRenderTarget({ width: 4, height: 4, format: "rgba5" as never }))
      .toThrowError(expect.objectContaining({ code: "INVALID_RENDER_TARGET_FORMAT" }));
    device.dispose();
  });

  it("reports filtering, blending and multisampling per format and feature", () => {
    const none = undefined;
    expect(webgpuRenderTargetFormatSupport("rg16f", none)).toEqual({ format: "rg16f", renderable: true, maxSamples: 4, filterable: true, blendable: true });
    expect(webgpuRenderTargetFormatSupport("rg32f", none)).toEqual({ format: "rg32f", renderable: true, maxSamples: 1, filterable: false, blendable: false });
    expect(webgpuRenderTargetFormatSupport("rg32f", new Set(["float32-filterable", "float32-blendable"])))
      .toEqual({ format: "rg32f", renderable: true, maxSamples: 1, filterable: true, blendable: true });
    expect(webgpuRenderTargetFormatSupport("rgba16ui", none)).toEqual({ format: "rgba16ui", renderable: true, maxSamples: 1, filterable: false, blendable: false });
    expect(webgpuRenderTargetFormatSupport("depth24", none)).toEqual({ format: "depth24", renderable: false, maxSamples: 1, filterable: false, blendable: false });
  });

  it("refuses a multisample request for a format WebGPU cannot resolve, and a mip chain for one it cannot filter", async () => {
    const { device } = await deviceWith();
    expect(() => device.createRenderTarget({ width: 4, height: 4, format: "r32ui", depth: false, sampleCount: 4 }))
      .toThrowError(expect.objectContaining({ code: "WEBGPU_MULTISAMPLE_FORMAT_UNSUPPORTED" }));
    expect(() => device.createRenderTarget({ width: 4, height: 4, format: "rg32f", depth: false, sampleCount: 4 }))
      .toThrowError(expect.objectContaining({ code: "WEBGPU_MULTISAMPLE_FORMAT_UNSUPPORTED" }));
    expect(() => device.createRenderTarget({ width: 8, height: 8, format: "r32ui", depth: false, mipLevelCount: 4 }))
      .toThrowError(expect.objectContaining({ code: "RENDER_TARGET_MIPMAP_UNSUPPORTED" }));
    expect(device.createRenderTarget({ width: 4, height: 4, format: "rg16f", depth: false, sampleCount: 4 }).sampleCount).toBe(4);
    device.dispose();
  });

  it("selects the named depth formats and requires the device feature for depth32f-stencil8", async () => {
    const { device, mock } = await deviceWith();
    const depthFormat = (name: string): string => {
      const before = mock.textures.length;
      device.createRenderTarget({ width: 4, height: 4, depth: "texture", depthFormat: name as never });
      return mock.textures.slice(before).at(-1)!.format;
    };
    expect(depthFormat("depth16")).toBe("depth16unorm");
    expect(depthFormat("depth24")).toBe("depth24plus");
    expect(depthFormat("depth32f")).toBe("depth32float");
    expect(depthFormat("depth24-stencil8")).toBe("depth24plus-stencil8");
    let caught: unknown;
    try { depthFormat("depth32f-stencil8"); } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(RenderTargetFormatError);
    expect((caught as RenderTargetFormatError).requires).toBe("depth32float-stencil8");
    device.dispose();

    const withFeature = await deviceWith(["depth32float-stencil8"]);
    const target = withFeature.device.createRenderTarget({ width: 4, height: 4, depth: "texture", depthFormat: "depth32f-stencil8" });
    expect(withFeature.mock.textures.at(-1)!.format).toBe("depth32float-stencil8");
    expect(target.depthStorage).toBe("float");
    withFeature.device.dispose();
  });

  it("accepts the new formats as pipeline colour targets, with integer blending and unresolvable multisampling refused", () => {
    const resolved = resolveNativeRenderState({ ...stateInput, colorFormats: ["rgba8unorm", "r32uint", "rg16float"] });
    expect(resolved.colorTargets.map((target) => target?.format)).toEqual(["rgba8unorm", "r32uint", "rg16float"]);
    expect(resolved.colorTargets[1]).not.toHaveProperty("blend");
    const blended = { ...stateInput.state, blend: true };
    expect(() => resolveNativeRenderState({ ...stateInput, state: blended, colorFormats: ["r32uint"] })).toThrowError(expect.objectContaining({ code: "WEBGPU_INTEGER_BLEND_UNSUPPORTED" }));
    expect(() => resolveNativeRenderState({ ...stateInput, state: blended, colorFormats: ["rg32float"] })).toThrowError(expect.objectContaining({ code: "WEBGPU_FLOAT_BLEND_UNSUPPORTED" }));
    expect(resolveNativeRenderState({ ...stateInput, state: blended, colorFormats: ["rg16float"] }).colorTargets[0]).toHaveProperty("blend");
    expect(() => resolveNativeRenderState({ ...stateInput, sampleCount: 4, colorFormats: ["r32uint"] })).toThrowError(expect.objectContaining({ code: "WEBGPU_MULTISAMPLE_FORMAT_UNSUPPORTED" }));
    expect(resolveNativeRenderState({ ...stateInput, sampleCount: 4, colorFormats: ["r8unorm"] }).colorTargets[0]?.format).toBe("r8unorm");
    // Three rgba32uint attachments need 48 bytes per sample, above the default limit of 32.
    expect(() => resolveNativeRenderState({ ...stateInput, colorFormats: ["rgba32uint", "rgba32uint", "rgba32uint"] })).toThrowError(expect.objectContaining({ code: "WEBGPU_COLOR_ATTACHMENT_BYTES_LIMIT" }));
    // A format that is never renderable, and one whose device feature is absent, are not pipeline targets either.
    expect(() => resolveNativeRenderState({ ...stateInput, colorFormats: ["rgb9e5ufloat"] })).toThrowError(expect.objectContaining({ code: "WEBGPU_COLOR_FORMAT_UNSUPPORTED" }));
    expect(() => resolveNativeRenderState({ ...stateInput, colorFormats: ["rg11b10ufloat"] })).toThrowError(expect.objectContaining({ code: "WEBGPU_COLOR_FORMAT_UNSUPPORTED" }));
    expect(resolveNativeRenderState({ ...stateInput, colorFormats: ["rg11b10ufloat"], features: new Set(["rg11b10ufloat-renderable"]) }).colorTargets[0]?.format).toBe("rg11b10ufloat");
    expect(() => resolveNativeRenderState({ ...stateInput, colorFormats: ["r5g6b5"] })).toThrowError(expect.objectContaining({ code: "WEBGPU_COLOR_FORMAT_UNSUPPORTED" }));
  });

  it("gives integer attachments integer clear values", () => {
    expect(webgpuClearValue("rgba32ui", [5.4, -6.6, 7, 8])).toEqual([5, 0, 7, 8]);
    expect(webgpuClearValue("rgba16i", [5.4, -6.6, 7, 8])).toEqual([5, -7, 7, 8]);
    expect(webgpuClearValue("rg16f", [5.4, -6.6, 7, 8])).toEqual([5.4, -6.6, 7, 8]);
    expect(webgpuClearValue("rgba8", [0.2, 0.4, 0.6, 1])).toEqual([0.2, 0.4, 0.6, 1]);
  });

  it("reads a target back in its own number type, bottom row first, from a sub-rectangle", async () => {
    const { device, mock } = await deviceWith();
    // The double stores four bytes per texel, which is exactly one r32ui texel and one rg16f texel.
    const ids = device.createRenderTarget({ width: 2, height: 2, format: "r32ui", depth: false });
    const native = mock.textures.at(-1)!;
    // Start a frame so the target's pending clear is flushed before the native texels are written.
    await device.readRenderTargetPixels!({ target: ids });
    new Uint32Array(native.pixels.buffer).set([10, 4000000000, 30, 40]); // top row 10, 4e9; bottom row 30, 40
    const all = await device.readRenderTargetPixels!({ target: ids });
    expect(all).toBeInstanceOf(Uint32Array);
    expect(Array.from(all)).toEqual([30, 0, 0, 1, 40, 0, 0, 1, 10, 0, 0, 1, 4000000000, 0, 0, 1]);
    // x = 1, y = 1 in bottom-left coordinates is the top-right texel.
    expect(Array.from(await device.readRenderTargetPixels!({ target: ids, x: 1, y: 1, width: 1, height: 1 }))).toEqual([4000000000, 0, 0, 1]);

    const half = device.createRenderTarget({ width: 2, height: 1, format: "rg16f", depth: false });
    const halfNative = mock.textures.at(-1)!;
    await device.readRenderTargetPixels!({ target: half });
    new Uint16Array(halfNative.pixels.buffer).set([4.5, -2.25, 0.125, 100].map(toHalfFloat));
    const floats = await device.readRenderTargetPixels!({ target: half });
    expect(floats).toBeInstanceOf(Float32Array);
    expect(Array.from(floats)).toEqual([4.5, -2.25, 0, 1, 0.125, 100, 0, 1]);

    await expect(device.readRenderTargetPixels!({ target: ids, x: 1, y: 1, width: 2, height: 1 })).rejects.toMatchObject({ code: "READBACK_OUT_OF_BOUNDS" });
    const controller = new AbortController();
    controller.abort();
    await expect(device.readRenderTargetPixels!({ target: ids, signal: controller.signal })).rejects.toBeDefined();
    // WebGPU cannot block on the GPU, so it offers no blocking readback.
    expect(device.readRenderTargetPixelsSync).toBeUndefined();
    device.dispose();
  });
});
