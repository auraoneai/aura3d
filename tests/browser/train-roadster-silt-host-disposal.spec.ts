import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

let server: ExampleDevServer;
test.beforeAll(async () => { server = await startExampleDevServer(); });
test.afterAll(async () => { await server?.close(); });

interface Port {
  ready: boolean | (() => boolean);
  routeHealth(): unknown;
  nodeCount(): number;
}

for (const [slug, key, marker] of [
  ["last-train-port", "__AURA_LAST_TRAIN__", "__AURA_LAST_TRAIN_READY__"],
  ["roadster-hours-port", "__AURA_ROADSTER_HOURS__", "skybreak"],
  ["silt-and-signal-port", "__AURA_SILT__", "__DUNEGLIDE_WARM__"]
] as const) {
  for (const path of [`examples/${slug}`, `apps/showcase-${slug}`]) {
    test(`${path} releases the game when the host disposes the renderer`, async ({ page }) => {
      test.setTimeout(600_000);
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(`${server.origin}/${path}/?backend=${process.env.R187_BACKEND ?? "webgl2"}`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(name => {
        const port = (window as unknown as Record<string, Port>)[name];
        return typeof port?.ready === "function" ? port.ready() : port?.ready;
      }, key, { timeout: 540_000 });
      const result = await page.evaluate(async ({ key, marker }) => {
        const host = window as unknown as Record<string, Port>;
        const port = host[key]!;
        const registry = (window as unknown as { __AURA3D_LIVE_APPS__: { all(): { disposeAsync(): Promise<void> }[] } }).__AURA3D_LIVE_APPS__;
        const [app] = registry.all();
        if (!app || !port.routeHealth() || !(marker in host)) throw new Error("Expected a mounted game");
        await app.disposeAsync();
        document.dispatchEvent(new Event("visibilitychange"));
        window.dispatchEvent(new Event("resize"));
        window.dispatchEvent(new KeyboardEvent("keydown", { code: "Enter" }));
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        return {
          ready: typeof port.ready === "function" ? port.ready() : port.ready,
          attached: Boolean(port.routeHealth()),
          nodes: port.nodeCount(),
          registered: key in host || marker in host
        };
      }, { key, marker });
      expect(result).toEqual({ ready: false, attached: false, nodes: 0, registered: false });
      expect(errors).toEqual([]);
    });
  }
}
