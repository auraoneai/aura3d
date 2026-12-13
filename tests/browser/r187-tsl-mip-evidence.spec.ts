import { expect, test } from "@playwright/test";
import { reportR187Metric } from "./r187-metric-report";
import { startExampleDevServer } from "./example-dev-server";

test("R187-011 WebGPU: divergent texture samples select the control mip as UVs pan", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const server = await startExampleDevServer();
  try {
    await page.goto(server.origin);
    const result = await page.evaluate(async () => {
      const enginePath = "/packages/engine/src/public/index.js";
      const texturePath = "/packages/rendering/src/Texture.ts";
      const bindingPath = "/packages/rendering/src/TextureBinding.ts";
      const samplerPath = "/packages/rendering/src/Sampler.ts";
      const { camera, createAuraApp, geometry, material, scene, tsl } =
        await import(enginePath) as typeof import("../../packages/engine/src/public/index.js");
      const { Texture } = await import(texturePath) as typeof import("../../packages/rendering/src/Texture.js");
      const { TextureBinding } = await import(bindingPath) as typeof import("../../packages/rendering/src/TextureBinding.js");
      const { Sampler } = await import(samplerPath) as typeof import("../../packages/rendering/src/Sampler.js");
      const image = new Texture({
        width: 128, height: 128, colorSpace: "linear", generateMipmaps: false,
        mipLevels: Array.from({ length: 8 }, (_, level) => {
          const width = 128 >> level;
          const data = new Uint8Array(width * width * 4);
          for (let i = 0; i < data.length; i += 4) {
            data.set(level === 0 ? [255, 0, 0, 255] : [0, 255, level * 32, 255], i);
          }
          return { width, height: width, data };
        })
      });
      const binding = new TextureBinding({
        name: "mipMap", texture: image,
        sampler: new Sampler({ minFilter: "nearest-mipmap-nearest", magFilter: "nearest", addressU: "repeat", addressV: "repeat" })
      });
      const quad = () => geometry.dynamic({
        positions: new Float32Array([-1.2, -1.2, 0, 1.2, -1.2, 0, 1.2, 1.2, 0, -1.2, 1.2, 0]),
        normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
        uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
        indices: [0, 1, 2, 0, 2, 3]
      });
      const draw = async (pan: number, branched: boolean) => {
        const uv = tsl.uv().mul(4).add(tsl.vec2(pan, 0));
        const sample = tsl.texture(binding, uv, { name: "mipMap" }).rgb;
        const colorNode = branched ? tsl.Fn(() => {
          const color = tsl.vec3(0, 0, 0).toVar();
          tsl.If(tsl.uv().x.lessThan(0.5 + pan), () => { color.assign(sample); });
          return color;
        })() : sample;
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 128;
        document.body.append(canvas);
        const app = createAuraApp(canvas, {
          autoStart: false, resize: false, pixelRatio: 1, strict: true,
          renderer: { qualityProfile: "production", backend: "webgpu", allowFallback: false, shaderFailures: "throw" },
          output: { toneMapping: "none", dither: false },
          scene: scene().camera(camera.perspective({ position: [0, 0, 4], target: [0, 0, 0], fov: 42 }))
            .add(geometry.custom(quad(), { material: material.node({ colorNode }) }))
        });
        try {
          await app.ready();
          await app.stepAsync(1 / 60);
          const blob = await app.capture?.({ type: "png-blob" });
          if (!(blob instanceof Blob)) throw new Error("Expected a PNG capture");
          const bitmap = await createImageBitmap(blob);
          const ctx = new OffscreenCanvas(128, 128).getContext("2d");
          if (!ctx) throw new Error("Expected a 2D capture context");
          ctx.drawImage(bitmap, 0, 0);
          bitmap.close();
          const pixel = (x: number) => Array.from(ctx.getImageData(x, 64, 1, 1).data);
          return { backend: app.backend, errors: (app.diagnostics().errors ?? []).map(String), inside: pixel(38), outside: pixel(98) };
        } finally {
          app.dispose();
          canvas.remove();
        }
      };
      try {
        const samples = [];
        for (const pan of [-0.12, 0.12]) {
          samples.push({ pan, control: await draw(pan, false), branch: await draw(pan, true) });
        }
        return samples;
      } finally {
        image.dispose();
      }
    });
    await reportR187Metric(testInfo, "divergent-mips", result);
    for (const { control, branch } of result) {
      expect(control.backend).toBe("webgpu");
      expect(branch.backend).toBe("webgpu");
      expect([...control.errors, ...branch.errors]).toEqual([]);
      expect(control.inside[0]).toBe(0);
      expect(control.inside[1]).toBe(255);
      expect(control.inside[2]).toBeGreaterThan(0);
      expect(branch.inside).toEqual(control.inside);
      expect(branch.outside).toEqual([0, 0, 0, 255]);
    }
  } finally {
    await server.close();
  }
});
