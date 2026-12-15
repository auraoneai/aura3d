import { expect, it, vi } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import { ForwardPass, forwardProgramPreflights } from "../../../packages/rendering/src/ForwardPass";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core";
import { setRendererQrFlags } from "../../../packages/rendering/src/renderer/FrameGraph";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";

it("draws one item without cross-draw reuse and restores provider checks when the pass grows", () => {
  const device = new MockRenderDevice();
  const geometry = Geometry.box();
  const material = new PBRMaterial();
  const items = [{ geometry, material }];
  const pass = new ForwardPass({ items });
  setRendererQrFlags(createTrustedQrFlags({ A3D_QR_CORE: true, A3D_QR_CORE_GENERATOR: true }), device);
  const context = { device, width: 4, height: 4 };
  const run = () => {
    const descriptor = vi.spyOn(Object, "getOwnPropertyDescriptor");
    try {
      forwardProgramPreflights.get(pass)!(context);
      pass.execute(context);
      return descriptor.mock.calls.filter(([target]) => target === Geometry.prototype).length;
    } finally { descriptor.mockRestore(); }
  };
  try {
    device.beginFrame(4, 4);
    expect(run()).toBe(0);
    expect(device.drawCommands).toHaveLength(1);
    const first = device.drawCommands[0]!.uniforms!.get("u_lightData");
    expect(first).toBeDefined();
    items.push({ geometry, material });
    expect(run()).toBeGreaterThan(0);
    expect(device.drawCommands).toHaveLength(3);
    items.pop();
    expect(run()).toBe(0);
    expect(device.drawCommands).toHaveLength(4);
    for (const draw of device.drawCommands) expect(draw.uniforms!.get("u_lightData")).toEqual(first);
    device.endFrame();
  } finally { geometry.dispose(); material.dispose(); device.dispose(); }
});
