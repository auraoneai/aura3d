import { expect, test, type Page } from "@playwright/test";
import { startExampleDevServer } from "./example-dev-server";

test.use({
  launchOptions: { args: [
    "--enable-unsafe-webgpu",
    "--ignore-gpu-blocklist",
    "--enable-unsafe-swiftshader",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-features=Vulkan",
    "--use-vulkan=swiftshader"
  ] }
});

test("dispatches with GPU-authored workgroup counts on WebGPU", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const server = await startExampleDevServer();
  try {
    await page.goto(`${server.origin}/tests/browser/rendering-webgpu-harness.html?a3d-cold-start-look=0`, { waitUntil: "domcontentloaded" });
    const result = await runIndirectDispatch(page);
    expect(result.backend).toBe("webgpu");
    expect(result.adapter).toBeTruthy();
    expect(result.values).toEqual([37, 38, 0]);
    await testInfo.attach("indirect-dispatch", { body: JSON.stringify(result), contentType: "application/json" });
    console.log(`[indirect-dispatch] ${JSON.stringify(result)}`);
  } finally {
    await server.close();
  }
});

function runIndirectDispatch(page: Page) {
  return page.evaluate(async () => {
    const enginePath = "/packages/engine/src/public/index.js";
    const { camera, createAuraApp, primitives, scene } = await import(enginePath) as typeof import("../../packages/engine/src/public/index.js");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 32;
    document.body.append(canvas);
    const authored = scene()
      .camera(camera.perspective({ position: [0, 0, 4], target: [0, 0, 0] }))
      .add(primitives.box({ size: 1 }));
    const app = createAuraApp(canvas, {
      scene: authored, autoStart: false, resize: false, strict: true,
      renderer: { backend: "webgpu", allowFallback: false }
    });
    try {
      await app.ready();
      if (app.backend !== "webgpu") throw new Error(`Expected WebGPU, received ${app.backend}`);
      const args = app.compute.buffer({ size: 16, indirect: true });
      const output = app.compute.buffer({ size: 12 });
      const bindings = [{ binding: 0, type: "storage" as const }];
      const producer = app.compute.pipeline({ bindings, wgsl: `
        @group(0) @binding(0) var<storage, read_write> counts: array<u32>;
        @compute @workgroup_size(1) fn main() {
          counts[1] = 2u;
          counts[2] = 1u;
          counts[3] = 1u;
        }
      ` });
      const consumer = app.compute.pipeline({ bindings, wgsl: `
        @group(0) @binding(0) var<storage, read_write> values: array<u32>;
        @compute @workgroup_size(1) fn main(@builtin(global_invocation_id) id: vec3<u32>) {
          values[id.x] = 37u + id.x;
        }
      ` });
      app.compute.dispatch({ pipeline: producer, bindings: { 0: args }, workgroups: [1] });
      if (!app.compute.dispatchIndirect) throw new Error("Built-in compute surface is missing indirect dispatch");
      app.compute.dispatchIndirect({ pipeline: consumer, bindings: { 0: output }, indirect: { buffer: args, offset: 4 } });
      const renderer = (app as unknown as Record<symbol, { device?: { info?: { renderer?: string } } }>)[Symbol.for("a3d.prd01.renderer")];
      return {
        backend: app.backend,
        adapter: renderer?.device?.info?.renderer,
        values: Array.from(new Uint32Array(await output.read()))
      };
    } finally {
      app.dispose();
    }
  });
}
