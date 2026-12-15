import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

let server: ExampleDevServer;
test.beforeAll(async () => { server = await startExampleDevServer(); });
test.afterAll(async () => { await server?.close(); });

interface HostApp {
  backend: string;
  pause(): void;
  disposeAsync(): Promise<void>;
  onFrame(listener: () => void): unknown;
}

for (const [route, ready, hook] of [
  ["showcase-top-tennis", "auraSlamReady", "__AURA_AURA_SLAM__"],
  ["showcase-iron-crown", "aura3dReady", "__AURA3D_SHOWCASE_IRON_CROWN__"],
  ["showcase-aura-hoops-3d", "aura3dReady", "__AURA3D_GAME_EVIDENCE__"],
  ["showcase-aura-links-3d", "aura3dReady", "__AURA_LINKS_QA__"]
] as const) {
  test(`${route} releases its game shell when a paused host closes`, async ({ page }) => {
    test.setTimeout(600_000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    const backend = process.env.R187_BACKEND ?? "webgl2";
    await page.goto(`${server.origin}/apps/${route}/?qa=1&backend=${backend}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(({ ready, hook }) =>
      document.body.dataset[ready] === "true" && hook in window, { ready, hook }, { timeout: 540_000 });
    const result = await page.evaluate(async ({ ready, hook }) => {
      const registry = (window as unknown as { __AURA3D_LIVE_APPS__: { all(): HostApp[] } }).__AURA3D_LIVE_APPS__;
      const [app] = registry.all();
      if (!app) throw new Error("Expected a mounted game");
      const active = app.backend;
      let frames = 0;
      app.onFrame(() => { frames++; });
      app.pause();
      await app.disposeAsync();
      const stopped = frames;
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("pageshow"));
      window.dispatchEvent(new Event("resize"));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape" }));
      // Let the golf game's 500 ms evidence interval fire if it leaked.
      await new Promise(resolve => window.setTimeout(resolve, 650));
      return {
        active, registered: registry.all().includes(app), ready: document.body.dataset[ready],
        hook: hook in window, extraControls: !!document.querySelector(".ic-touch-extras"),
        running: frames !== stopped
      };
    }, { ready, hook });
    expect(result).toEqual({
      active: backend === "auto" ? expect.stringMatching(/^(webgl2|webgpu)$/) : backend,
      registered: false, ready: "false", hook: false, extraControls: false, running: false
    });
    expect(errors).toEqual([]);
  });
}
