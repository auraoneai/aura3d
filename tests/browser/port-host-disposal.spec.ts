import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

let server: ExampleDevServer;
test.beforeAll(async () => { server = await startExampleDevServer(); });
test.afterAll(async () => { await server?.close(); });

interface LivePort {
  ready(): boolean;
  routeHealth(): unknown;
  frames: number | (() => number);
}

for (const [route, key] of [
  ["strange-orbit-port", "__AURA_STRANGE_ORBIT__"],
  ["where-the-wind-wanders-port", "__AURA_WIND__"]
] as const) {
  test(`${route} cannot restart its frame loop after host disposal`, async ({ page }) => {
    test.setTimeout(600_000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${server.origin}/examples/${route}/?backend=${process.env.R187_BACKEND ?? "webgl2"}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(name => (window as unknown as Record<string, LivePort>)[name]?.ready(), key, { timeout: 540_000 });
    await page.keyboard.press("Enter");
    const result = await page.evaluate(async name => {
      const host = window as unknown as Record<string, LivePort>;
      const port = host[name]!;
      const registry = (window as unknown as { __AURA3D_LIVE_APPS__: { all(): { disposeAsync(): Promise<void> }[] } }).__AURA3D_LIVE_APPS__;
      const [app] = registry.all();
      if (!app) throw new Error("Expected a mounted port");
      const frames = () => typeof port.frames === "function" ? port.frames() : port.frames;
      const next = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const first = frames();
      await next();
      await next();
      const live = frames();
      await app.disposeAsync();
      const stopped = frames();
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("resize"));
      await next();
      await next();
      return {
        animated: live > first, stopped: frames() === stopped, ready: port.ready(),
        attached: Boolean(port.routeHealth()), registered: host[name] === port
      };
    }, key);
    expect(result).toEqual({ animated: true, stopped: true, ready: false, attached: false, registered: false });
    expect(errors).toEqual([]);
  });
}
