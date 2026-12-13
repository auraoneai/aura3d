import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

let server: ExampleDevServer;
test.beforeAll(async () => { server = await startExampleDevServer(); });
test.afterAll(async () => { await server.close(); });

test("R187-420 live wide segment pairs leave the space between them empty", async ({ page }, testInfo) => {
  await page.goto(`${server.origin}/tests/browser/rendering-webgpu-harness.html`);
  const result = await page.evaluate(async origin => {
    const { camera, createAuraApp, lines, material, raycast, scene } = await import(origin + "/packages/engine/src/public/index.ts");
    const size = 128;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    document.body.append(canvas);
    const view = { position: [0, 0, 4], target: [0, 0, 0], orthographicSize: 2, aspect: 1 } as const;
    const positions = [[-1.5, -0.8, 0], [-0.6, 0.4, 0], [0.6, 0.4, 0], [1.5, -0.8, 0]] as const;
    const app = createAuraApp(canvas, {
      autoStart: false, resize: false, pixelRatio: 1,
      renderer: { backend: "webgl2", allowFallback: false },
      qualityRebuild: { flags: ["A3D_PARITY_LINES"], allowUrlFlags: false },
      scene: scene().background("#000000").camera(camera.orthographic(view)).add(lines.segments({
        points: positions, width: 8, material: material.emissive({ color: "#ffffff", emissive: "#ffffff" })
      }).runtime({ id: "pairs" }))
    });
    try {
      await app.ready();
      const handle = app.nodes.require("pairs");
      const count = async () => {
        await app.stepAsync(0);
        const image = await app.capture({ type: "image-bitmap" });
        const ctx = new OffscreenCanvas(size, size).getContext("2d")!;
        try { ctx.drawImage(image, 0, 0); } finally { image.close(); }
        const data = ctx.getImageData(0, 0, size, size).data;
        const bands = [0, 0, 0];
        let rightRows = 0;
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const i = (y * size + x) * 4;
            if ((data[i]! | data[i + 1]! | data[i + 2]!) === 0) continue;
            const band = x < 56 ? 0 : x < 72 ? 1 : 2;
            bands[band] = bands[band]! + 1;
            if (band === 2) rightRows += y;
          }
        }
        return { bands, rightCenter: rightRows / bands[2]! };
      };
      const before = await count();
      handle.setGeometry!({ positions: [positions[0], positions[1], [0.6, 0.8, 0], [1.5, 1.4, 0]] });
      const after = await count();
      const hits = raycast({ camera: view, ndc: [0, 0.2] }, { handles: [handle], mode: "mesh", lineViewport: [size, size] }).length;
      return { before, after, hits, backend: app.backend, errors: app.diagnostics().errors };
    } finally { await app.disposeAsync(); canvas.remove(); }
  }, server.origin);
  expect(result).toMatchObject({ backend: "webgl2", errors: [], hits: 0 });
  for (const frame of [result.before, result.after]) {
    expect(frame.bands[0]).toBeGreaterThan(20);
    expect(frame.bands[1]).toBe(0);
    expect(frame.bands[2]).toBeGreaterThan(20);
  }
  expect(result.before.rightCenter - result.after.rightCenter).toBeGreaterThan(20);
  await testInfo.attach("R187-420-pair-pixels", { body: JSON.stringify(result), contentType: "application/json" });
});
