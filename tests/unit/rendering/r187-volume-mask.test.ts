import { describe, expect, it } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import "../../../packages/rendering/src/lanes/prd07";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { TemporalHistory } from "../../../packages/rendering/src/TemporalHistory";
import { createDefaultShaderLibrary } from "../../../packages/rendering/src/ShaderLibrary";
import { PerspectiveCamera } from "../../../packages/scene/src/index";
import { setPrd07ForwardFog } from "../../../packages/rendering/src/atmosphere/fogUniformStore";

describe("R187 post-opaque volume mask", () => {
  it("restores only opted-out opaque surfaces before transparent draws", () => {
    const device = new MockRenderDevice();
    // ForwardPass recycles uniform maps between opaque and glass passes.
    const modes = new Map<string, unknown>();
    const submit = device.draw.bind(device);
    device.draw = command => {
      if (command.label) modes.set(command.label, command.uniforms?.get("u_fogMode"));
      submit(command);
    };
    const renderer = new Renderer(device, { width: 32, height: 32, shaderLibrary: createDefaultShaderLibrary(),
      qrFlags: resolveQrFlags({ options: ["core", "core.output", "vfx", "vfx.fog", "vfx.volumetric"], env: {} })
    }, new TemporalHistory());
    const camera = new PerspectiveCamera({ fovYRadians: Math.PI / 3, aspect: 1, near: 0.1, far: 80 });
    camera.transform.setPosition(0, 0, 4);
    camera.updateCameraMatrices();
    const geometry = Geometry.litCube(1);
    const materials = [new UnlitMaterial({ fog: false }), new UnlitMaterial(), new UnlitMaterial({ renderState: { blend: true, depthWrite: false } })];
    const source = {
      renderItems: materials.map((material, i) => ({ geometry, material, label: ["masked", "enabled", "glass"][i]! })),
      environmentFog: { mode: "exponential" as const, color: [0.3, 0.4, 0.5] as const, near: 0, far: 1, density: 0.2 },
      atmosphere: { sky: null, resolveFog: () => ({ mode: "height", density: 0.2 }) }
    };
    try {
      const diagnostics = renderer.render(source, camera);
      const labels = device.drawCommands.map(c => c.label);
      expect(modes.get("enabled")).toBe(0);
      expect(modes.get("glass")).toBe(1);
      expect(diagnostics.volumetricFog).toMatchObject({ mode: "froxel-medium", sliceBudget: 64, maskedDraws: 1 });
      const index = labels.indexOf("prd07.volumetric.apply");
      expect(index).toBeGreaterThan(0);
      expect(device.drawCommands[index + 1]?.renderState).toMatchObject({ depthCompareV2: "equal", depthWrite: false });
      expect(labels.slice(index + 1, index + 3)).toEqual(["masked", "glass"]);
      const transient = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
      const fallback = renderer.render({
        ...source,
        renderItems: [{ ...source.renderItems[0]!, instanceTransforms: transient, instanceCount: 1 }, ...source.renderItems.slice(1)]
      }, camera);
      expect(fallback.volumetricFog).toMatchObject({
        mode: "analytic", sliceBudget: 0, maskedDraws: 0, notes: ["VOLUMETRIC_MASK_UNSUPPORTED"]
      });
      expect(modes.get("enabled")).toBe(1);
    } finally {
      setPrd07ForwardFog(null);
      renderer.dispose();
      for (const material of materials) material.dispose();
      geometry.dispose();
    }
  });
});
