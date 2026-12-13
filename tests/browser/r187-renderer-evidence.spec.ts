import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { assertContextLoss, runContextLossHarness } from "./parity-context-loss-cases";

let server: ExampleDevServer;

test.beforeAll(async () => {
  server = await startExampleDevServer();
});

test.afterAll(async () => {
  await server.close();
});

for (const backend of ["webgl2", "webgpu"] as const) {
  test(`R187-044 ${backend}: restores pixels without duplicate or stale loss events`, async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    const result = await runContextLossHarness(page, server.origin, backend);
    await testInfo.attach("context-loss", { body: JSON.stringify(result), contentType: "application/json" });
    assertContextLoss(result, backend);
  });
}

test("R187-076 WebGPU: a shader graph dispatches indirectly from GPU-written counts", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await page.goto(server.origin);
  const result = await page.evaluate(async () => {
    const enginePath = "/packages/engine/src/public/index.js";
    const graphPath = "/packages/engine/src/public/shader-graph-runtime.ts";
    const { camera, createAuraApp, primitives, scene } =
      await import(enginePath) as typeof import("../../packages/engine/src/public/index.js");
    const { shaderGraph } =
      await import(graphPath) as typeof import("../../packages/engine/src/public/shader-graph-runtime.js");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 32;
    document.body.append(canvas);
    const app = createAuraApp(canvas, {
      scene: scene()
        .camera(camera.perspective({ position: [0, 0, 4], target: [0, 0, 0] }))
        .add(primitives.box({ size: 1 })),
      autoStart: false,
      resize: false,
      strict: true,
      renderer: { backend: "webgpu", allowFallback: false }
    });
    try {
      await app.ready();
      const args = app.compute.buffer({ size: 16, indirect: true });
      const output = app.compute.buffer({ size: 12 });
      const producer = app.compute.pipeline({
        bindings: [{ binding: 0, type: "storage" }],
        wgsl: `
          @group(0) @binding(0) var<storage, read_write> counts: array<u32>;
          @compute @workgroup_size(1) fn main() {
            counts[1] = 2u;
            counts[2] = 1u;
            counts[3] = 1u;
          }
        `
      });
      const graph = shaderGraph.compile({
        version: 1, stage: "compute", workgroupSize: [1, 1, 1],
        resources: [{ name: "values", kind: "storage-buffer", type: "u32", access: "read_write", binding: 0 }],
        nodes: [
          { id: "invocation", op: "input", type: "uvec3", name: "globalInvocationId" },
          { id: "index", op: "swizzle", type: "u32", inputs: ["invocation"], components: "x" },
          { id: "base", op: "constant", type: "u32", value: 37 },
          { id: "value", op: "add", type: "u32", inputs: ["base", "index"] }
        ],
        statements: [{ op: "store", resource: "values", index: "index", value: "value" }]
      }, "wgsl");
      const pipeline = app.compute.pipeline({ graph });
      app.compute.dispatch({ pipeline: producer, bindings: { 0: args }, workgroups: [1] });
      let invalidOffset: string | undefined;
      try {
        app.compute.dispatchIndirect({ pipeline, graphBindings: { values: output }, indirect: { buffer: args, offset: 2 } });
      } catch (error) {
        invalidOffset = error instanceof Error ? error.message : String(error);
      }
      app.compute.dispatchIndirect({ pipeline, graphBindings: { values: output }, indirect: { buffer: args, offset: 4 } });
      await app.compute.idle();
      const renderer = (app as unknown as Record<symbol, { device?: { info?: { renderer?: string } } }>)[Symbol.for("a3d.prd01.renderer")];
      return {
        backend: app.backend,
        adapter: renderer?.device?.info?.renderer,
        invalidOffset,
        output: Array.from(new Uint32Array(await output.read()))
      };
    } finally {
      app.dispose();
    }
  });
  await testInfo.attach("graph-indirect-dispatch", { body: JSON.stringify(result), contentType: "application/json" });
  expect(result.backend).toBe("webgpu");
  expect(result.adapter).toBeTruthy();
  expect(result.invalidOffset).toContain("four-byte-aligned offset");
  expect(result.output).toEqual([37, 38, 0]);
});
