import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

let server: ExampleDevServer;
test.beforeAll(async () => { server = await startExampleDevServer(); });
test.afterAll(async () => { await server?.close(); });

interface Hooks {
  ready(): boolean;
  nodeCount(): number;
}

for (const [route, key] of [
  ["showcase-polarity-orbs", "__AURA_POLARITY_ORBS__"],
  ["showcase-heatsink-port", "__AURA_HEATSINK__"],
  ["showcase-splat-rush-port", "__AURA_SPLAT_RUSH__"],
  ["showcase-splat-turf", "__AURA_SPLAT_TURF__"]
] as const) {
  test(`${route} releases game nodes on host disposal and stays stopped after visibility changes`, async ({ page }) => {
    test.setTimeout(300_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${server.origin}/apps/${route}/?autostart=1`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction((name) => (window as unknown as Record<string, Hooks>)[name]?.ready(), key, { timeout: 240_000 });
    const result = await page.evaluate(async (name) => {
      const host = window as unknown as Record<typeof name, Hooks> & {
        __AURA3D_LIVE_APPS__: { all(): { pause(): void; disposeAsync(): Promise<void> }[] };
      };
      const hooks = host[name];
      const [app] = host.__AURA3D_LIVE_APPS__.all();
      if (!app || !hooks.nodeCount()) throw new Error("Expected a mounted game");
      app.pause();
      await app.disposeAsync();
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("resize"));
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      return { ready: hooks.ready(), nodes: hooks.nodeCount(), error: document.documentElement.getAttribute("data-aura3d-error") };
    }, key);
    expect(errors).toEqual([]);
    expect(result).toEqual({ ready: false, nodes: 0, error: null });
  });
}
