import { expect, test } from "@playwright/test";
import { startExampleDevServer } from "./example-dev-server";
import { parityAdapter } from "./parity-adapter";

parityAdapter(false, /webgpu|stable GPU sorts/i);

let server: Awaited<ReturnType<typeof startExampleDevServer>>;
test.beforeAll(async () => { server = await startExampleDevServer(); });
test.afterAll(async () => { await server.close(); });
test.beforeEach(async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto(`${server.origin}/tests/browser/rendering-webgpu-harness.html`);
});

for (const backend of ["webgpu", "webgl2"] as const) {
  test(`two simultaneous fields agree with CPU after 100 steps on ${backend}`, async ({ page }, info) => {
    const result = await page.evaluate(async backend => {
      const path = "/packages/engine/src/public/index.js";
      const { compute } = await import(path) as typeof import("../../packages/engine/src/public/index.js");
      const gl = backend === "webgl2" ? document.createElement("canvas").getContext("webgl2") : null;
      const adapter = backend === "webgpu" ? await (navigator as any).gpu.requestAdapter() : null;
      const device = await adapter?.requestDevice();
      if (!gl && !device) throw new Error("Missing requested GPU backend");
      const width = 64, height = 64;
      const a = Float32Array.from({ length: width * height * 4 }, (_, i) => (i % 71) / 71);
      const b = a.map((_, i) => (i % 101) / 101);
      const variables = [
        { name: "fieldA", initial: a, dependencies: ["fieldA", "fieldB"],
          wgsl: "textureLoad(fieldA, cell, 0) + 0.01 * textureLoad(fieldB, cell, 0)",
          glsl: "texelFetch(fieldA, cell, 0) + 0.01 * texelFetch(fieldB, cell, 0)" },
        { name: "fieldB", initial: b, dependencies: ["fieldA", "fieldB"],
          wgsl: "textureLoad(fieldB, cell, 0) - 0.01 * textureLoad(fieldA, cell, 0)",
          glsl: "texelFetch(fieldB, cell, 0) - 0.01 * texelFetch(fieldA, cell, 0)" }
      ];
      const simulation = await compute.createTextureSimulation({
        ...(gl ? { backend: "webgl2" as const, gl } : { backend: "webgpu" as const, device }), width, height, variables
      });
      try {
        const targets = new Set<unknown>();
        for (let n = 0; n < 100; n++) {
          targets.add(simulation.texture("fieldA"));
          targets.add(simulation.texture("fieldB"));
          simulation.step();
          for (let i = 0; i < a.length; i++) {
            const old = a[i];
            a[i] += 0.01 * b[i];
            b[i] -= 0.01 * old;
          }
        }
        let error = 0;
        for (const { name, initial } of variables) {
          const output = await simulation.read(name);
          for (let i = 0; i < initial.length; i++) error = Math.max(error, Math.abs(initial[i] - output[i]));
        }
        return { error, targets: targets.size, steps: simulation.steps, backend, renderer: adapter?.info?.description ?? gl?.getParameter(gl.RENDERER) };
      } finally { simulation.dispose(); device?.destroy(); }
    }, backend);
    await info.attach("simulation", { body: JSON.stringify(result), contentType: "application/json" });
    expect(result.steps).toBe(100);
    expect(result.targets).toBe(4);
    expect(result.error).toBeLessThanOrEqual(1e-4);
  });
}

test("public stable GPU sorts match CPU indices through a million keys", async ({ page }, info) => {
  const result = await page.evaluate(async () => {
    const path = "/packages/engine/src/public/index.js";
    const { compute } = await import(path) as typeof import("../../packages/engine/src/public/index.js");
    const adapter = await (navigator as any).gpu.requestAdapter();
    const device = await adapter.requestDevice();
    const sorter = await compute.createSorter(device);
    const measurements = [];
    try {
      for (const algorithm of ["counting", "bitonic"] as const) {
        for (const count of [1, 513, 1_000_000]) {
          const values = algorithm === "counting" ? new Uint32Array(count) : new Float32Array(count);
          for (let i = 0; i < count; i++) values[i] = algorithm === "counting"
            ? Math.imul(i % 31337, 2654435761) >>> 0
            : i % 73 ? (i * 101 % 997) - 500 : NaN;
          const size = values.byteLength;
          const keys = device.createBuffer({ size, usage: 0x88 });
          const indices = device.createBuffer({ size, usage: 0x84 });
          const readback = device.createBuffer({ size, usage: 9 });
          try {
            device.queue.writeBuffer(keys, 0, values);
            const start = performance.now();
            const job = sorter.sort({ keys, indices, count, algorithm });
            await job.completion;
            measurements.push({ count, algorithm, passCount: job.passCount, scratchBytes: job.scratchBytes, elapsedMs: performance.now() - start });
            const encoder = device.createCommandEncoder();
            encoder.copyBufferToBuffer(indices, 0, readback, 0, size);
            device.queue.submit([encoder.finish()]);
            await readback.mapAsync(1);
            const actual = new Uint32Array(readback.getMappedRange());
            const expected = Uint32Array.from(values, (_, i) => i).sort((a, b) =>
              Number(Number.isNaN(values[a])) - Number(Number.isNaN(values[b])) || values[a] - values[b] || a - b);
            for (let i = 0; i < count; i++) {
              if (expected[i] !== actual[i]) throw new Error(`${algorithm} at ${i} expected ${expected[i]}, got ${actual[i]}`);
            }
          } finally { keys.destroy(); indices.destroy(); readback.destroy(); }
        }
      }
      return { renderer: adapter.info?.description, measurements };
    } finally { await sorter.dispose(); device.destroy(); }
  });
  await info.attach("sort", { body: JSON.stringify(result), contentType: "application/json" });
  expect(result.measurements).toHaveLength(6);
});
