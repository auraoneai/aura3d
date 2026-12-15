import { expect, test } from "@playwright/test";
import { startExampleDevServer } from "./example-dev-server";

test("two mounted apps retain independent view resources through 100 resize/remount cycles", async ({ page }) => {
  // SwiftShader compiles fresh pipelines across 200 independent mounts.
  test.setTimeout(1_200_000);
  page.on("console", message => {
    if (message.text().startsWith("VIEW_PLAN_CYCLE")) console.log(message.text());
  });
  const server = await startExampleDevServer();
  try {
    await page.route("**/__view_plan__.html", route => route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" }));
    await page.goto(server.origin + "/__view_plan__.html");
    const evidence = await page.evaluate(async origin => {
      const { camera, createAuraApp, material, primitives, scene, surfaces, world } = await import(origin + "/packages/engine/src/public/index.ts");
      const canvases = [document.createElement("canvas"), document.createElement("canvas")];
      document.body.append(...canvases);
      const appIds = new Set<number>();
      let peak = 0;
      let submitted = 0;
      for (let cycle = 0; cycle < 100; cycle++) {
        if (cycle % 5 === 0) console.log("VIEW_PLAN_CYCLE", cycle, submitted, peak, performance.now());
        const apps = canvases.map((canvas, index) => {
          canvas.width = 128 + (cycle % 3) * 8;
          canvas.height = 96;
          const color = index ? "#00ff00" : "#ff0000";
          const level = scene().background("#000000")
            .camera(camera.perspective({ position: [index ? 1 : -1, 3, 6], target: [0, 1, 0] }))
            .add(primitives.box({ size: 1.5, material: material.basic({ color }) }).position(0, 1, 0))
            .add(surfaces.mirror({ name: "mirror", position: [0, 1, -2], resolution: 16 }));
          for (const x of [-2, 2]) level.add(world.water({
            id: "pool" + x, kind: "pool", shape: { kind: "circle", center: [x, 0], radius: 1 }, waves: "calm",
            reflection: { low: "planar", medium: "planar", high: "planar", ultra: "planar" }
          }));
          return createAuraApp(canvas, { scene: level, autoStart: false, resize: false, pixelRatio: 1,
            renderer: { backend: "webgl2" }, preserveDrawingBuffer: true,
            qualityRebuild: { flags: ["world.water"], allowUrlFlags: false } });
        });
        try {
          await Promise.all(apps.map(app => app.ready()));
          for (const [index, app] of apps.entries()) {
            app.step(1 / 60);
            const report = await app.inspectFrame({ outputs: ["color"] });
            const { app: appId, transientBytes, leases } = report.resources;
            if (!report.submitted || appIds.has(appId)) throw Error("Unsubmitted frame or reused app identity");
            appIds.add(appId);
            if (!Object.isFrozen(leases) || report.width !== canvases[index]!.width) throw Error("Stale view dimensions or mutable lease list");
            const pixels = report.outputs.color as Uint8Array;
            const c = 4 * ((report.height >> 1) * report.width + (report.width >> 1));
            if (pixels[c + index]! <= pixels[c + 1 - index]!) throw Error("Wrong camera color");
            if (app.diagnostics().renderer.frameResources.frameNumber !== report.frameNumber) throw Error("Inspection frame mismatch");
            peak = Math.max(peak, transientBytes);
            submitted++;
          }
        } finally {
          await Promise.all(apps.map(app => app.disposeAsync()));
        }
      }
      return { submitted, peak, unique: appIds.size };
    }, server.origin);
    expect(evidence.submitted).toBe(200);
    expect(evidence.unique).toBe(200);
    await test.info().attach("forward-resources", { body: JSON.stringify(evidence), contentType: "application/json" });
  } finally { await server.close(); }
});
