import { expect, test } from "@playwright/test";
import { startExampleDevServer } from "./example-dev-server";

test("R187-157 raymarch graph integrates linear extinction within 1% through 512 steps", async ({ page }) => {
  const server = await startExampleDevServer();
  try {
    await page.goto(server.origin, { waitUntil: "domcontentloaded" });
    const results = await page.evaluate(async url => {
      const { VolumeRenderer } = await import(url) as typeof import("@aura3d/rendering/volumetrics");
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 9;
      const gl = canvas.getContext("webgl2", { alpha: true, antialias: false })!;
      const volume = new VolumeRenderer(gl, {
        dimensions: [2, 2, 2], data: new Float32Array([0, 0, 0, 0, 1, 1, 1, 1]),
        sampleGraph: {
          nodes: [
            { id: "factor", op: "constant", type: "f32", value: 2 },
            { id: "sigma", op: "mul", type: "f32", inputs: ["density", "factor"] },
            { id: "rgba", op: "construct", type: "vec4", inputs: ["gradient", "sigma"] }
          ],
          output: "rgba"
        }
      });
      try {
        let rejected = false;
        try { volume.setSampleCount(513); } catch (error) { rejected = error instanceof RangeError; }
        const pixels = [1, 16, 128, 512].map(steps => {
          volume.setSampleCount(steps);
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
          volume.draw({ viewProjectionMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -0.5, -0.5, -0.5, 1] });
          const rgba = new Uint8Array(4);
          gl.readPixels(4, 4, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
          return Array.from(rgba, n => n / 255);
        });
        return { pixels, rejected, error: gl.getError() };
      } finally {
        volume.dispose();
      }
    }, `${server.origin}/packages/rendering/src/volumetrics.ts`);
    expect(results.error).toBe(0);
    expect(results.rejected).toBe(true);
    // Integral of sigma(z) = 2z over [0,1] is 1. The scalar gradient is +Z.
    const opacity = 1 - Math.exp(-1);
    for (const rgba of results.pixels) {
      expect(rgba.slice(0, 2)).toEqual([0, 0]);
      for (const value of rgba.slice(2)) expect(Math.abs(value / opacity - 1)).toBeLessThan(0.01);
    }
  } finally {
    await server.close();
  }
});
