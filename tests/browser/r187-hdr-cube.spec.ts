import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

test.use({ launchOptions: { args: [
  "--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader",
  "--use-gl=angle", "--use-angle=swiftshader", "--enable-features=Vulkan", "--use-vulkan=swiftshader"
] } });

test.describe("R187-596 HDR cube PMREM", () => {
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  for (const backend of ["webgl2", "webgpu"] as const) {
    test(backend, async ({ page }, testInfo) => {
      await page.route("**/__r187_hdr_cube", route =>
        route.fulfill({ contentType: "text/html", body: "<!doctype html><title>HDR cube</title>" }));
      await page.goto(`${server.origin}/__r187_hdr_cube`);
      const result = await page.evaluate(async requested => {
        const enginePath = "/packages/engine/src/public/index.ts";
        const renderingPath = "/packages/rendering/src/index.ts";
        const { environments, texture } = await import(enginePath) as typeof import("../../packages/engine/src/public/index");
        const { createRenderDevice, RenderPipeline, Sampler, TextureBinding, VertexFormat } =
          await import(renderingPath) as typeof import("../../packages/rendering/src/index");

        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 4;
        document.body.append(canvas);
        const device = await createRenderDevice({ canvas, backend: requested, requireNativeRendering: true, errorCheckMode: "strict" });
        const generator = environments.pmrem({ faceSize: 64, samples: 16 });
        const dirs = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
        const header = new TextEncoder().encode("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 1\n");
        const urls = dirs.map((_, i) => URL.createObjectURL(new Blob([new Uint8Array([...header, (2 + i) * 32, 16, 8, 131])])));
        const resources: { dispose(): void }[] = [];
        try {
          if (device.kind !== requested) throw new Error(`Unexpected backend: ${device.kind}`);
          const cube = await texture.loadHdrCube(urls);
          resources.push(cube);
          const probe = generator.fromCubemap(cube);
          resources.push(probe);
          const shader = device.createShaderProgram({
            label: "r187-hdr-cube-sample",
            marker: "r187-hdr-cube-sample",
            vertex: "#version 300 es\nlayout(location=0) in vec3 p; void main(){ gl_Position=vec4(p,1.0); }",
            fragment: `#version 300 es
              precision highp float;
              uniform highp samplerCube u_cube;
              uniform vec3 u_direction;
              out vec4 outColor;
              void main(){ vec4 c=textureLod(u_cube,u_direction,0.0); outColor=vec4(c.rgb/8.0,c.a); }`,
            portableBindings: [
              { name: "u_direction", kind: "vec3" },
              { name: "u_cube", kind: "texture-cube", required: true }
            ],
            webgpu: {
              vertex: "/* @aura3d-bindings */\n@vertex fn main(@location(0) p: vec3<f32>) -> @builtin(position) vec4<f32> { return vec4<f32>(p,1.0); }",
              fragment: `/* @aura3d-bindings */
                @fragment fn main() -> @location(0) vec4<f32> {
                  let c = textureSampleLevel(u_cubeTexture,u_cubeSampler,aura.u_direction,0.0);
                  return vec4<f32>(c.rgb/8.0,c.a);
                }`
            }
          });
          resources.push(shader);
          const pipeline = new RenderPipeline({ shader, vertexFormat: VertexFormat.P3,
            renderState: { cullMode: "none", depthTest: false, depthWrite: false, blend: false } });
          resources.push(pipeline);
          const target = device.createRenderTarget({ width: 4, height: 4, format: "rgba8", depth: false });
          resources.push(target);
          const data = new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]);
          const vertexBuffer = device.createBuffer("vertex", data.byteLength, data);
          resources.push(vertexBuffer);
          const sampler = new Sampler({ minFilter: "nearest-mipmap-nearest", magFilter: "nearest" });
          const binding = new TextureBinding({ name: "u_cube", texture: probe.texture, sampler, required: true });
          const samples: number[][] = [];
          for (const direction of dirs) {
            device.beginFrame(4, 4);
            try {
              device.setRenderTarget(target);
              device.clear([0, 0, 0, 0]);
              device.draw(pipeline.createDrawCommand({ vertexBuffer, vertexCount: 3,
                uniforms: new Map<string, number[] | typeof binding>([["u_direction", direction], ["u_cube", binding]]) }));
            } finally { device.endFrame(); }
            await device.waitForSubmittedWork?.();
            const pixels = device.readPixelsAsync ? await device.readPixelsAsync(1, 1, 1, 1) : device.readPixels(1, 1, 1, 1);
            samples.push(Array.from(pixels));
            const { lastError } = device.getDiagnostics();
            if (lastError !== null) throw new Error(lastError);
          }
          return { samples, mips: probe.mipCount };
        } finally {
          for (const resource of resources.reverse()) resource.dispose();
          generator.dispose();
          for (const url of urls) URL.revokeObjectURL(url);
          device.dispose();
          await device.whenDisposed?.();
          canvas.remove();
        }
      }, backend);
      await testInfo.attach("hdr-cube-axes", { body: JSON.stringify(result), contentType: "application/json" });
      expect(result.mips).toBe(3);
      expect(result.samples).toHaveLength(6);
      for (const [i, sample] of result.samples.entries()) {
        expect(sample).toHaveLength(4);
        const expected = [(2 + i) / 8 * 255, 0.5 / 8 * 255, 0.25 / 8 * 255, 255];
        expect(Math.max(...sample.map((value, channel) => Math.abs(value - expected[channel]!)))).toBeLessThanOrEqual(1);
      }
    });
  }
});
