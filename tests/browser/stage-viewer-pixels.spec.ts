import { resolve } from "node:path";
import { test, expect } from "@playwright/test";
import { startExampleDevServer } from "./example-dev-server";

for (const scenario of ["pbr-shadows", "gltf-viewer"]) {
  test(`W5 ${scenario} presents a responsive scene and releases its canvas`, async ({ page }) => {
    test.setTimeout(180_000);
    const server = await startExampleDevServer();
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
      await page.route("**/model.glb", route => route.fulfill({
        path: resolve("fixtures/threejs-parity/assets/physics/cesium-milk-truck.glb"),
        contentType: "model/gltf-binary"
      }));
      await page.goto(server.origin + "/tests/browser/parity-audio-harness.html");
      await page.exposeFunction("dragViewer", async () => {
        const box = await page.locator("#w5-preview").boundingBox();
        if (!box) throw new Error("Missing viewer canvas");
        await page.mouse.move(box.x + 260, box.y + 180);
        await page.mouse.down();
        await page.mouse.move(box.x + 410, box.y + 180, { steps: 6 });
        await page.mouse.up();
      });
      const counts = await page.evaluate(async name => {
        const canvas = document.createElement("canvas");
        canvas.id = "w5-preview";
        canvas.width = 640;
        canvas.height = 360;
        document.body.append(canvas);
        const scene = await import("/tools/bench-vs-threejs/" + name + "/aura/scene.ts");
        const handle = await scene.start(canvas);
        const scratch = document.createElement("canvas");
        scratch.width = 640;
        scratch.height = 360;
        const ctx = scratch.getContext("2d")!;
        const capture = () => {
          handle.frame(0.4);
          ctx.drawImage(canvas, 0, 0);
          return ctx.getImageData(0, 0, 640, 360).data;
        };
        try {
          const first = capture();
          if (name === "gltf-viewer") {
            await (window as unknown as { dragViewer(): Promise<void> }).dragViewer();
          }
          const next = capture();
          let changed = 0, visible = 0;
          for (let i = 0; i < first.length; i += 4) {
            if (Math.abs(first[i]! - next[i]!) > 4) changed++;
            if (first[i + 3]! > 240 && Math.abs(first[i]! - first[0]!) > 8) visible++;
          }
          return { changed, visible };
        } finally {
          await handle.dispose();
        }
      }, scenario);
      console.log("W5_PIXELS", scenario, counts);
      expect(counts.visible).toBeGreaterThan(1000);
      expect(counts.changed).toBeGreaterThan(100);
      expect(await page.evaluate(() => {
        const registry = (window as unknown as { __AURA3D_LIVE_APPS__?: { count(): number } }).__AURA3D_LIVE_APPS__;
        return registry?.count() ?? 0;
      })).toBe(0);
      expect(errors).toEqual([]);
    } finally {
      await server.close();
    }
  });
}
