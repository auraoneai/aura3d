import { expect, expectTypeOf, it, vi } from "vitest";
import { createRenderDevice, webGL2MaxTextureSize } from "../../../packages/rendering/src/RenderBackend";
import { isWebGL2Device, webgl2Identity } from "../../../packages/rendering/src/webgl2/DeviceIdentity";
import { combinedWebGLDevice } from "../../../packages/rendering/src/batching/CombinedWebGLDevice";

it("defers GL for probes and mock rendering, then snapshots the selected device before application overrides", async () => {
  const canvas = { getContext: vi.fn(() => null) } as unknown as HTMLCanvasElement;
  expect(webGL2MaxTextureSize(canvas)).toBe(4096);
  expect(canvas.getContext).toHaveBeenCalledWith("webgl2", { stencil: true });
  const mock = await createRenderDevice({ backend: "mock" });
  expect(isWebGL2Device(mock)).toBe(false);
  expect(combinedWebGLDevice(mock)).toBe(false);
  expect(webgl2Identity).toBeUndefined();

  await expect(createRenderDevice({ backend: "webgl2", canvas })).rejects.toMatchObject({ code: "WEBGL2_UNAVAILABLE" });
  const { WebGL2Device } = await import("../../../packages/rendering/src/WebGL2Device");
  expect(webgl2Identity?.ctor).toBe(WebGL2Device);
  const original = WebGL2Device.prototype.supportsMultiDrawElementsInstanced;
  const override = vi.spyOn(WebGL2Device.prototype, "supportsMultiDrawElementsInstanced").mockReturnValue(true);
  try {
    const candidate = Object.create(WebGL2Device.prototype);
    expect(isWebGL2Device(candidate)).toBe(true);
    expect(webgl2Identity?.methods.supportsMultiDrawElementsInstanced?.value).toBe(original);
    expect(combinedWebGLDevice(candidate)).toBe(false);
    expect(override).not.toHaveBeenCalled();
  } finally {
    override.mockRestore();
    mock.dispose();
  }
});

it("retains the synchronous public constructor and its exact instance and static types", async () => {
  const direct = await import("../../../packages/rendering/src/WebGL2Device");
  const api = await import("@aura3d/rendering");
  expect(api.WebGL2Device).toBe(direct.WebGL2Device);
  expect(api.WebGL2Device.create).toBe(direct.WebGL2Device.create);
  expectTypeOf(api.WebGL2Device).toEqualTypeOf<typeof direct.WebGL2Device>();
  expectTypeOf<import("@aura3d/rendering").WebGL2Device>()
    .toEqualTypeOf<import("../../../packages/rendering/src/WebGL2Device").WebGL2Device>();
});
