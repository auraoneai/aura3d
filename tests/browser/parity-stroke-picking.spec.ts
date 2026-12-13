import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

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

test.describe("rendered stroke picking", () => {
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  const cases = (["webgl2", "webgpu"] as const).flatMap((backend) => [1, 2].map((pixelRatio) => ({ backend, pixelRatio })));
  for (const { backend, pixelRatio } of cases) {
    test(`${backend} draws and picks the edited route, disjoint segments and wire edges at DPR ${pixelRatio}`, async ({ page }, testInfo) => {
      test.setTimeout(180_000);
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
        if (message.type() === "warning" || message.type() === "error") {
          console.log(`[${backend} DPR ${pixelRatio} ${message.type()}] ${message.text()}`);
        }
      });
      const url = `${server.origin}/__stroke_picking__.html`;
      await page.route(url, (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" }));
      await page.goto(url);

      const result = await page.evaluate(async ({ backend, pixelRatio }) => {
        const enginePath = "/packages/engine/src/public/index.js";
        const { camera, createAuraApp, game, geometry, lines, raycastFirst, scene } =
          await import(enginePath) as typeof import("../../packages/engine/src/public/index.js");
        const cssSize = 128;
        const fov = Math.atan(0.5) * 360 / Math.PI;
        const view = { position: [0, 0, 4], target: [0, 0, 0], fov, aspect: 1 } as const;
        const wire = geometry.wireframe({
          kind: "aura-custom-geometry",
          positions: [[-0.6, -1.35, 0], [0.6, -1.35, 0], [0, -1.8, 0]],
          indices: [0, 1, 2]
        });
        const canvas = document.createElement("canvas");
        const size = cssSize * pixelRatio;
        canvas.width = canvas.height = size;
        canvas.style.width = canvas.style.height = `${cssSize}px`;
        document.body.append(canvas);
        const app = createAuraApp(canvas, {
          scene: scene().background("#000000").camera(camera.perspective(view))
            .add(lines.fat({ points: [], width: 0.25, worldUnits: true, runtime: game.runtimeNode("route") }))
            .add(lines.segments({ points: [[-1, 1.4375, 0], [1, 1.4375, 0]], width: 8, runtime: game.runtimeNode("css") }))
            .add(lines.segments({ points: [], runtime: game.runtimeNode("disjoint") }))
            .add(lines.segments({ points: [], width: 0.125, worldUnits: true, runtime: game.runtimeNode("wire") })),
          autoStart: false, resize: false, pixelRatio, strict: true,
          renderer: { backend, allowFallback: false },
          qualityRebuild: { flags: ["A3D_PARITY_LINES"], allowUrlFlags: false }
        });
        try {
          const ready = await app.readyStrict({ signal: AbortSignal.timeout(30_000) });
          if (ready.backend !== backend) throw new Error(`Expected ${backend}, received ${ready.backend}`);
          const route = app.nodes.require("route");
          const disjoint = app.nodes.require("disjoint");
          const wireHandle = app.nodes.require("wire");
          const css = app.nodes.require("css");
          route.setGeometry!({
            positions: [[-1.375, 0.5, 0], [-1.375, -0.125, 0], [1.375, 0.5, 0]],
            indices: [2, 0, 1]
          });
          route.updateAttribute!("position", { offset: 0, array: [-1.375, 0.75, 0, -1.375, -0.125, 0, 1.375, 0.75, 0] });
          disjoint.setGeometry!({
            positions: [[-0.5, -0.75, 0], [0.5, -0.75, 0], [-1.375, -0.75, 0], [1.375, -0.75, 0]],
            indices: [2, 0, 3, 1]
          });
          wireHandle.setGeometry!({ positions: wire.positions, indices: wire.indices });

          const requireBackend = () => {
            if (app.backend !== backend) {
              throw new Error(`Expected ${backend}, received ${app.backend}: ${JSON.stringify(app.diagnostics().errors)}`);
            }
          };
          requireBackend();
          const start = performance.now();
          do {
            await app.stepAsync(1 / 60);
            requireBackend();
            if ((app.diagnostics().drawCalls ?? 0) >= 4) break;
            await new Promise((resolve) => setTimeout(resolve, 50));
          } while (performance.now() - start < 30_000);
          if ((app.diagnostics().drawCalls ?? 0) < 4) throw new Error(`Strokes did not render on ${backend} at DPR ${pixelRatio}`);
          const shot = await app.capture!({ type: "image-bitmap" }) as ImageBitmap;
          requireBackend();
          const image = new OffscreenCanvas(shot.width, shot.height).getContext("2d")!;
          const correctSize = shot.width === size && shot.height === size;
          image.drawImage(shot, 0, 0);
          shot.close();
          if (!correctSize) throw new Error(`Expected a ${size}×${size} capture on ${backend}`);
          const pixels = image.getImageData(0, 0, size, size).data;
          const ink = (x: number, y: number) => pixels[(y * size + x) * 4]! > 80;
          const row = (y: number) => Math.floor((0.5 - y / 4) * size);
          const column = (x: number) => Math.floor((0.5 + x / 4) * size);
          const hasInkNear = (x: number, y: number) => [-1, 0, 1].some((dy) => ink(column(x), row(y) + dy));
          const pick = (x: number, y: number): string | null => {
            const hit = raycastFirst({ camera: view, ndc: [x / 2, y / 2] },
              { handles: [route, disjoint, wireHandle, css], mode: "mesh", lineThreshold: 0.005, lineViewport: [cssSize, cssSize] });
            return hit ? `${hit.nodeId}:${hit.index}` : null;
          };
          const widthAt = (center: number) => {
            let width = 0;
            for (let y = -8 * pixelRatio; y <= 8 * pixelRatio; y++) if (ink(column(0), row(center) + y)) width++;
            return width / pixelRatio;
          };
          return {
            backend: app.backend, pixelRatio, worldStrokeWidth: widthAt(0.75), cssStrokeWidth: widthAt(1.4375),
            pixels: [hasInkNear(0, 0.75), hasInkNear(0, 0.5), hasInkNear(-0.9, -0.75),
              hasInkNear(0, -0.75), hasInkNear(0.9, -0.75), ink(column(0), row(-1.30)), hasInkNear(0, -1.2),
              ink(column(0), row(1.525)), ink(column(0), row(1.625))],
            hits: [pick(0, 0.84), pick(0, 0.5), pick(-1.375, 0.25), pick(-0.9, -0.75),
              pick(0, -0.75), pick(0.9, -0.75), pick(0, -1.30), pick(0, 1.525), pick(0, 1.625)]
          };
        } finally {
          await app.disposeAsync();
          canvas.remove();
        }
      }, { backend, pixelRatio });

      await testInfo.attach("stroke-measurements", { body: JSON.stringify(result), contentType: "application/json" });
      console.log(`STROKE_PICKING ${JSON.stringify(result)}`);
      expect(errors).toEqual([]);
      expect(result.backend).toBe(backend);
      expect(Math.abs(result.worldStrokeWidth - 8)).toBeLessThanOrEqual(1);
      expect(Math.abs(result.cssStrokeWidth - 8)).toBeLessThanOrEqual(1);
      expect(result.pixels).toEqual([true, false, true, false, true, true, false, true, false]);
      expect(result.hits).toEqual(["route:0", null, "route:1", "disjoint:0", null, "disjoint:1", "wire:0", "css:0", null]);
    });
  }
});
