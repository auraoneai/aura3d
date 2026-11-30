import { describe, expect, it } from "vitest";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import type { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";

const identity = (): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

describe("Renderer.render on a lost context", () => {
  it("rejects with CONTEXT_LOST, then renders again once the context is restored", async () => {
    const renderer = await Renderer.create({ backend: "mock", width: 8, height: 8 });
    const device = renderer.device as MockRenderDevice;
    const geometry = Geometry.triangle();
    const items = [{ geometry, modelMatrix: identity(), label: "triangle" }];
    try {
      expect(renderer.render(items).lastError).toBeNull();
      device.contextLost = true;
      let failure: unknown;
      try { renderer.render(items); } catch (error) { failure = error; }
      // A caller pauses on this code; the generic cancelled-frame error used to hide the cause.
      expect(failure).toMatchObject({ code: "CONTEXT_LOST", message: expect.stringMatching(/context is lost/i) });
      await expect(renderer.renderAsync(items)).rejects.toMatchObject({ code: "CONTEXT_LOST" });
      device.contextLost = false;
      expect(renderer.render(items).lastError).toBeNull();
    } finally {
      device.contextLost = false;
      renderer.dispose();
      geometry.dispose();
    }
  });

  it("still reports a disposed renderer as disposed, not as a lost context", async () => {
    const renderer = await Renderer.create({ backend: "mock", width: 8, height: 8 });
    renderer.dispose();
    expect(() => renderer.render([])).toThrow(/disposed/i);
  });
});
