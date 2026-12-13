import { expect, test } from "@playwright/test";
import { reportR187Metric } from "./r187-metric-report";
import sharp from "sharp";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

let server: ExampleDevServer;
test.beforeAll(async () => { server = await startExampleDevServer(); });
test.afterAll(async () => { await server.close(); });

for (const backend of ["webgl2", "webgpu"] as const) {
  test(`R187-017 ${backend}: presents worker input and ignores queued callbacks after disposal`, async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await page.goto(server.origin, { waitUntil: "domcontentloaded" });
    const first = await page.evaluate(async (requested) => {
      const engineUrl = "/packages/engine/src/public/index.ts";
      const workerUrl = "/packages/engine/src/public/worker.ts";
      const engine = await import(engineUrl) as typeof import("../../packages/engine/src/public/index.js");
      const runtime = await import(workerUrl) as typeof import("../../packages/engine/src/public/worker.js");
      const snapshot = engine.scene({ background: "#102540" }).add(engine.primitives.box({ size: 1 })).toJSON();
      const fallbackCanvas = document.createElement("canvas");
      Object.defineProperty(fallbackCanvas, "transferControlToOffscreen", { value: undefined });
      let fallbackTerminations = 0;
      const fallbackWorker: import("../../packages/engine/src/public/worker.js").AuraWorkerHostEndpoint = {
        postMessage: () => { throw new Error("Fallback must not start the worker"); },
        terminate: () => { fallbackTerminations++; },
        addEventListener: () => undefined,
        removeEventListener: () => undefined
      };
      const fallback = runtime.createWorkerRendererOrFallback({ canvas: fallbackCanvas, scene: snapshot, worker: fallbackWorker },
        () => fallbackCanvas.getContext("2d") !== null);
      const canvas = document.createElement("canvas");
      canvas.id = "r187-worker-stage";
      canvas.width = canvas.height = 96;
      canvas.style.width = canvas.style.height = "96px";
      document.body.append(canvas);
      const thread = new Worker("/tests/browser/native-worker-render-worker.ts", { type: "module" });
      const callbacks: string[] = [];
      const app = runtime.createWorkerRenderer({
        canvas, worker: thread, scene: snapshot, autoStart: false,
        renderer: { backend: requested, allowFallback: false },
        onBackend: () => callbacks.push("backend"),
        onFrame: () => callbacks.push("frame"),
        onCaptureFrame: () => callbacks.push("capture"),
        onDevice: () => callbacks.push("device"),
        onError: () => callbacks.push("error")
      });
      Object.assign(window, { r187Worker: { app, thread, callbacks } });
      await app.ready;
      return { frame: await app.step(0, 0), fallback, fallbackTerminations };
    }, backend);
    expect(first.frame).toMatchObject({ backend });
    expect(first.frame.drawCalls).toBeGreaterThan(0);
    expect(first.fallback).toEqual({ kind: "fallback", renderer: true });
    expect(first.fallbackTerminations).toBe(1);

    const stage = page.locator("#r187-worker-stage");
    const red = async () => (await sharp(await stage.screenshot()).removeAlpha().raw().toBuffer())[0]!;
    const before = await red();
    const event = async (op: "step" | "dispose") => page.evaluate(async ({ op, requested }) => {
      const { app, thread, callbacks } = (window as unknown as { r187Worker: {
        app: ReturnType<typeof import("../../packages/engine/src/public/worker.js").createWorkerRenderer>;
        thread: Worker;
        callbacks: string[];
      } }).r187Worker;
      if (op === "step") return app.step(1 / 60, 16.67);
      await app.resize({ width: 80, height: 48, pixelRatio: 2 });
      const resized = await app.step(1 / 60, 33.34);
      callbacks.length = 0;
      const disposal = app.dispose();
      const deliver = () => {
        for (const data of [
          { type: "presented", id: 0, result: resized },
          { type: "capture-presented", id: 0, result: resized },
          { type: "device", id: 0, state: "lost" },
          { type: "backend", id: 0, backend: requested },
          { type: "error", id: 0, severity: "recoverable", message: "queued", code: "device-lost" }
        ]) thread.dispatchEvent(new MessageEvent("message", { data }));
      };
      await new Promise<void>((resolve) => queueMicrotask(() => { deliver(); resolve(); }));
      await disposal;
      deliver();
      return { resized, retiredCallbacks: callbacks };
    }, { op, requested: backend });
    await stage.hover({ position: { x: 24, y: 24 } });
    await event("step");
    await page.mouse.down();
    try {
      expect(await event("step")).toMatchObject({ backend });
    } finally {
      await page.mouse.up();
    }
    const after = await red();
    const cleanup = await event("dispose");
    await reportR187Metric(testInfo, "worker-lifecycle", { backend, before, after, cleanup });
    expect(after).toBeGreaterThan(before + 40);
    expect(cleanup).toMatchObject({ resized: { backend, width: 160, height: 96 }, retiredCallbacks: [] });
  });
}
