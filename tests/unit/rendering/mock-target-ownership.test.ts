import { describe, expect, it } from "vitest";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";

describe("mock render target ownership", () => {
  it("keeps the single-layer 6.0 resource count with an addressable layer-zero view", () => {
    const device = new MockRenderDevice();
    const target = device.createRenderTarget({ width: 4, height: 2, dimension: "2d-array", layers: 1, depth: "texture" });
    const view = target.layerTargets![0]!;
    device.setRenderTarget(view);
    expect(view.depthTexture).toBe(target.depthTexture);
    const bytes = target.colorTexture.byteLength + target.depthTexture!.byteLength;
    expect(device.getDiagnostics()).toMatchObject({ renderTargets: 1, textures: 2, textureBytes: bytes, gpuTargetBytes: bytes });
    device.setRenderTarget(null);
    target.dispose();
    expect(device.getDiagnostics()).toMatchObject({ renderTargets: 0, textures: 0, disposedRenderTargets: 1, disposedTextures: 2 });
  });

  it("counts the shadow cube once and excludes its colorless placeholder", () => {
    const device = new MockRenderDevice();
    const cube = device.createRenderTarget({ width: 4, height: 4, dimension: "cube", depthOnly: true });
    expect(cube.layerTargets).toHaveLength(6);
    expect(device.getDiagnostics()).toMatchObject({ textures: 1, textureBytes: cube.depthTexture!.byteLength });
    cube.dispose();
    expect(device.getDiagnostics().disposedTextures).toBe(1);
  });

  it("includes each color attachment in allocation and disposal totals", () => {
    const device = new MockRenderDevice();
    const mrt = device.createRenderTarget({ width: 4, height: 2, depth: false,
      colorAttachments: [{ format: "rgba8" }, { format: "rgba16f" }] });
    expect(device.getDiagnostics()).toMatchObject({ textures: 2, textureBytes: 96, gpuTargetBytes: 96, compressedTextures: 0 });
    mrt.dispose();
    expect(device.getDiagnostics().disposedTextures).toBe(2);
  });
});
