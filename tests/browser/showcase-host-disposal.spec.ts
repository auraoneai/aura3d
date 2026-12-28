import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

let server: ExampleDevServer;
test.beforeAll(async () => { server = await startExampleDevServer(); });
test.afterAll(async () => { await server?.close(); });

for (const [route, start, stale] of [
  ["ember-courier", "#launch", "#restart"],
  ["relay-workcell", "#run", "#reset"],
  ["material-yard", "#demo", "#reset"],
  ["vesper-gt", "[data-light=tungsten]", "[data-light=daylight]"]
] as const) {
  test(`${route} releases controls and animation on host disposal`, async ({ page }) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${server.origin}/apps/${route}/?backend=${process.env.R187_BACKEND ?? "webgl2"}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.dataset.sceneReady === "true", undefined, { timeout: 180_000 });
    await page.locator(start).click();
    const result = await page.evaluate(async selector => {
      const host = window as unknown as {
        __AURA3D_LIVE_APPS__: { all(): { disposeAsync(): Promise<void> }[]; count(): number };
        __auraShowcase: { status: string; frameCount: number };
      };
      const registry = host.__AURA3D_LIVE_APPS__;
      const [app] = registry.all();
      if (!app) throw new Error("Expected a live app");
      await app.disposeAsync();
      const before = JSON.stringify(host.__auraShowcase);
      // Dispatch directly even if the control was disabled by disposal.
      document.querySelector(selector)!.dispatchEvent(new MouseEvent("click"));
      document.dispatchEvent(new Event("visibilitychange"));
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      return {
        status: host.__auraShowcase.status, unchanged: JSON.stringify(host.__auraShowcase) === before,
        ready: document.body.dataset.sceneReady === "true", apps: registry.count(), unregistered: !host.__AURA3D_LIVE_APPS__
      };
    }, stale);
    expect(result).toEqual({ status: "disposed", unchanged: true, ready: false, apps: 0, unregistered: true });
    expect(errors).toEqual([]);
  });
}
