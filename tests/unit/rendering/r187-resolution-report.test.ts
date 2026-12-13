import { expect, it, vi } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { MockRenderDevice, type RenderTarget } from "../../../packages/rendering/src/RenderDevice";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";

it.each([false, true])("R187-059 reports backing size and scene pixel cost on every frame (adaptive=%s)", async dynamic => {
  const qrFlags = createTrustedQrFlags({ A3D_QR_CORE: true, A3D_QR_CORE_OUTPUT: true });
  const renderer = await Renderer.create({
    backend: "mock", width: 100, height: 80, qrFlags, resolution: { dynamic, targetFrameMs: 16 }
  });
  const device = renderer.device as MockRenderDevice;
  Object.defineProperty(device, "kind", { value: "webgpu" });
  Object.defineProperty(device.info, "capabilities", { value: [...(device.info.capabilities ?? []), "hdr-render-targets"] });
  Object.defineProperty(device, "drawChecked", { value: device.draw.bind(device) });
  const createTarget = device.createRenderTarget.bind(device);
  let sceneTarget: RenderTarget | undefined;
  const spy = vi.spyOn(device, "createRenderTarget").mockImplementation(descriptor => {
    const target = createTarget(descriptor);
    if (descriptor.label === "renderer-hdr-scene") sceneTarget = target;
    return target;
  });
  const geometry = Geometry.triangle(), material = new UnlitMaterial();
  const source = { cameraPolicy: "identity" as const, renderItems: [{ geometry, material }] };
  let now = 40;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  try {
    for (let frame = 1; frame <= 62; frame++) {
      now += 40;
      const scale = dynamic ? 1 - Math.floor(Math.max(frame - 2, 0) / 30) / 10 : 1;
      expect(renderer.resolutionReport).toMatchObject({ renderScale: scale, backingWidth: 100, backingHeight: 80 });
      renderer.render({ source, frameId: frame });
      expect(sceneTarget).toMatchObject({ width: 100 * scale, height: 80 * scale, disposed: false });
      expect(sceneTarget!.width * sceneTarget!.height).toBe(Math.round(8000 * scale * scale));
    }
  } finally {
    clock.mockRestore();
    spy.mockRestore();
    renderer.dispose();
    material.dispose();
    geometry.dispose();
  }
});
