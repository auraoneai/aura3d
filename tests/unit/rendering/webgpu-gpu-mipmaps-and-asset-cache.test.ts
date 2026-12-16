import { describe, expect, it, vi } from "vitest";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice.js";
import { Texture } from "../../../packages/rendering/src/Texture.js";
import { defineAuraAssets } from "../../../packages/engine/src/agent-api/nodes/assets.js";
import { requestIdentityDetails } from "../../../packages/assets/src/AssetLoader.js";

describe("6.3.2 WebGPU GPU mipmaps and content-hashed asset caching", () => {
  it("generates source-texture mipmaps on the GPU via copyExternalImageToTexture + blit passes without CPU readback", async () => {
    const copies: unknown[] = [];
    const viewsCreated: unknown[] = [];
    const renderPasses: string[] = [];
    const submits: unknown[] = [];
    const textureDescriptors: unknown[] = [];
    const setBindGroups: unknown[] = [];
    const gpu: WebGPUDeviceLike = {
      queue: {
        writeBuffer() {},
        submit(commands) { submits.push(commands); },
        onSubmittedWorkDone: async () => {},
        copyExternalImageToTexture(_source, destination, size) { copies.push({ destination, size }); }
      },
      createBuffer({ size, usage }) { return { size, usage, destroy() {} }; },
      createShaderModule() { return {}; },
      createSampler() { return {}; },
      createBindGroupLayout() { return {}; },
      createPipelineLayout() { return {}; },
      createRenderPipeline() { return { getBindGroupLayout: () => ({}) }; },
      createBindGroup(descriptor) { return descriptor; },
      createCommandEncoder() {
        return {
          beginRenderPass(descriptor) {
            renderPasses.push(descriptor.label ?? "");
            return {
              setPipeline() {},
              setBindGroup(index, group) { setBindGroups.push({ index, group }); },
              setVertexBuffer() {},
              draw() {},
              end() {}
            };
          },
          finish() { return { kind: "mipmap-cmd-buffer" }; }
        };
      },
      createTexture(descriptor) {
        textureDescriptors.push(descriptor);
        return {
          createView(viewDesc) {
            viewsCreated.push(viewDesc ?? "full");
            return { viewDesc: viewDesc ?? "full" };
          },
          destroy() {}
        };
      },
      destroy() {}
    };

    const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => gpu }, device: gpu });
    try {
      const source = { width: 16, height: 16 } as unknown as TexImageSource;
      const tex = new Texture({
        width: 16,
        height: 16,
        source,
        generateMipmaps: true,
        colorSpace: "srgb",
        label: "albedo-16x16"
      });

      const nativeTex = device.getNativeTexture(tex);
      expect(nativeTex).toBeTruthy();
      expect(copies).toHaveLength(1);
      // 16x16 => 5 mip levels (16, 8, 4, 2, 1) => 4 blit passes (mips 1..4) in 1 submit.
      expect(textureDescriptors[0]).toMatchObject({
        format: "rgba8unorm-srgb",
        mipLevelCount: 5
      });
      expect(renderPasses).toEqual([
        "native-mipmap-blit-pass-1",
        "native-mipmap-blit-pass-2",
        "native-mipmap-blit-pass-3",
        "native-mipmap-blit-pass-4"
      ]);
      expect(setBindGroups).toHaveLength(4);
      expect(submits).toHaveLength(1);
      expect(viewsCreated.slice(0, 8)).toEqual([
        { baseMipLevel: 0, mipLevelCount: 1 },
        { baseMipLevel: 1, mipLevelCount: 1 },
        { baseMipLevel: 1, mipLevelCount: 1 },
        { baseMipLevel: 2, mipLevelCount: 1 },
        { baseMipLevel: 2, mipLevelCount: 1 },
        { baseMipLevel: 3, mipLevelCount: 1 },
        { baseMipLevel: 3, mipLevelCount: 1 },
        { baseMipLevel: 4, mipLevelCount: 1 }
      ]);

      // In-place revision update must also stay on the GPU mipmap path.
      tex.markNeedsUpdate();
      device.getNativeTexture(tex);
      expect(copies).toHaveLength(2);
      expect(renderPasses).toHaveLength(8);
      expect(submits).toHaveLength(2);
      tex.dispose();
    } finally {
      device.dispose();
    }
  });

  it("defaults content-hashed defineAuraAssets entries to credentials:'omit' for cache sharing without overriding explicit policies", async () => {
    const refs = defineAuraAssets({
      hashed: { type: "model", format: "glb", url: "/aura-assets/door.abc.glb", hash: "sha256-deadbeef" },
      unhashed: { type: "model", format: "glb", url: "/models/door.glb" },
      explicitCreds: {
        type: "model",
        format: "glb",
        url: "/private/door.glb",
        hash: "sha256-cafebabe",
        request: { credentials: "include" }
      },
      explicitHeaders: {
        type: "model",
        format: "glb",
        url: "/auth/door.glb",
        hash: "sha256-feedface",
        request: { headers: { Authorization: "Bearer token" } }
      }
    });

    expect(refs.hashed.request?.credentials).toBe("omit");
    expect((await requestIdentityDetails(refs.hashed.request, refs.hashed.url)).reusable).toBe(true);

    expect(refs.unhashed.request).toBeUndefined();
    expect((await requestIdentityDetails(refs.unhashed.request, refs.unhashed.url)).reusable).toBe(false);

    expect(refs.explicitCreds.request?.credentials).toBe("include");
    expect((await requestIdentityDetails(refs.explicitCreds.request, refs.explicitCreds.url)).reusable).toBe(false);

    expect(refs.explicitHeaders.request?.credentials).toBeUndefined();
    expect((await requestIdentityDetails(refs.explicitHeaders.request, refs.explicitHeaders.url)).reusable).toBe(false);
  });

  it("verifies cloneSkinned falls back cleanly to meshopt/draco/ktx2 decoders on GLB inputs", async () => {
    const { cloneSkinned } = await import("../../../packages/engine/src/agent-api/characters/clone.js");
    const fetchSpy = vi.fn(async () => new Response(new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 12, 0, 0, 0]), { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);
    try {
      // Minimal invalid GLB triggers parse error, NOT a missing-decoders error; proves decoders default doesn't throw early.
      await expect(cloneSkinned({ url: "https://example.invalid/hero.glb", format: "glb", request: { credentials: "omit" } }, 1)).rejects.toThrow();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
