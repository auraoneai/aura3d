import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

let server: ExampleDevServer;
test.beforeAll(async () => { server = await startExampleDevServer(); });
test.afterAll(async () => { await server?.close(); });

interface Runner {
  ready: boolean | (() => boolean);
  routeHealth(): unknown;
}

for (const [route, key] of [
  ["ninja-runner-port", "__AURA_NINJA_RUNNER__"],
  ["saiyan-snake-way-port", "__AURA_SERPENTINE_SKY_RUN__"],
  ["kid-goku-beyond-the-clouds-port", "__AURA_CUMULUS_DASH__"]
] as const) {
  test(`${route} releases keyboard and QA hooks through hide/show after host disposal`, async ({ page }) => {
    test.setTimeout(600_000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${server.origin}/examples/${route}/?backend=${process.env.R187_BACKEND ?? "webgl2"}&autostart=1`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(name => {
      const runner = (window as unknown as Record<string, Runner>)[name];
      return typeof runner?.ready === "function" ? runner.ready() : runner?.ready;
    }, key, { timeout: 540_000 });
    const result = await page.evaluate(async name => {
      const host = window as unknown as Record<string, Runner>;
      const runner = host[name]!;
      const registry = (window as unknown as { __AURA3D_LIVE_APPS__: { all(): { disposeAsync(): Promise<void> }[] } }).__AURA3D_LIVE_APPS__;
      const [app] = registry.all();
      if (!app) throw new Error("Missing runner app");
      const interceptsJump = () => !window.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowUp", cancelable: true }));
      const live = interceptsJump();
      await app.disposeAsync();
      window.dispatchEvent(new Event("pagehide"));
      window.dispatchEvent(new Event("pageshow"));
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("resize"));
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      return {
        live, intercepted: interceptsJump(), registered: host[name] === runner,
        attached: Boolean(runner.routeHealth()), ready: typeof runner.ready === "function" ? runner.ready() : runner.ready
      };
    }, key);
    expect(result).toEqual({ live: true, intercepted: false, registered: false, attached: false, ready: false });
    expect(errors).toEqual([]);
  });
}
