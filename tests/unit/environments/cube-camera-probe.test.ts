import { describe, expect, it, vi } from "vitest";
import { createAuraRuntimeNodeRegistry } from "../../../packages/engine/src/agent-api/app/runtimeNodes";
import { createProductionParitySurfaces } from "../../../packages/engine/src/agent-api/compiler/paritySurfaces";
import { cameras, group, scene } from "../../../packages/engine/src/public/index";
import { CubeCameraReflectionCapture, MockRenderDevice, Renderer } from "../../../packages/rendering/src";

describe("cube camera reflection probes", () => {
  it("keeps mip zero sharp and prefilters radiance across faces for rough reflections", () => {
    const device = new MockRenderDevice();
    const capture = new CubeCameraReflectionCapture(device, { id: "probe", position: [0, 0, 0], radius: 20, intensity: 1 }, { resolution: 16 });
    try {
      const result = capture.capture((face) => {
        const pixels = new Uint8Array(16 * 16 * 4);
        for (let offset = 0; offset < pixels.length; offset += 4) {
          pixels.set([face.face === "px" ? 255 : 0, 0, 0, 255], offset);
        }
        device.writeRenderTargetPixels(face.renderTarget, pixels);
      });
      expect(result.environmentLighting.environmentMapMipCount).toBe(2);
      expect(result.binding.sampler?.minFilter).toBe("linear-mipmap-linear");
      expect(result.texture.getMipLevel(0, "px")?.data[0]).toBe(255);
      expect(result.texture.getMipLevel(0, "pz")?.data[0]).toBe(0);
      expect(result.texture.getMipLevel(1, "px")?.data[(4 * 8 + 4) * 4]).toBeLessThan(255);
      expect(result.texture.getMipLevel(1, "pz")?.data[7 * 4]).toBeGreaterThan(0);
    } finally {
      capture.dispose();
      device.dispose();
    }
  });

  it("renders from a nested live camera's world position, including after it moves", async () => {
    const renderer = await Renderer.create({ backend: "mock", width: 4, height: 4 });
    const snapshot = scene().add(group("rig", [
      cameras.cube({ name: "probe", position: [1, 0, 0], resolution: 4, runtime: { id: "probe" } })
    ], { position: [8, 2, -3] })).toJSON();
    const nodes = createAuraRuntimeNodeRegistry(snapshot);
    const warn = vi.fn();
    const surfaces = createProductionParitySurfaces(renderer, warn);
    const drawFace = vi.spyOn(renderer, "renderProbeFace");
    try {
      const assertCapture = (position: readonly [number, number, number]) => {
        drawFace.mockClear();
        surfaces.prepare({ renderItems: [] }, snapshot, nodes, 0, 1);
        expect(warn).not.toHaveBeenCalled();
        expect(drawFace).toHaveBeenCalledTimes(6);
        for (const [, , , , options] of drawFace.mock.calls) {
          expect(options?.cameraPosition).toEqual(position);
          const view = options!.cameraMatrices!.viewMatrix;
          const [x, y, z] = position;
          for (let row = 0; row < 3; row += 1) {
            expect(view[row]! * x + view[row + 4]! * y + view[row + 8]! * z + view[row + 12]!).toBeCloseTo(0);
          }
        }
      };
      assertCapture([9, 2, -3]);
      nodes.require("probe").setPosition(2, 0, 1);
      assertCapture([10, 2, -2]);
    } finally {
      surfaces.dispose();
      nodes.dispose();
      renderer.dispose();
    }
  });
});
