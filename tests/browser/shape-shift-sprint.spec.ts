import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * shape-shift-sprint: browser half of WP-2 (SplatSiblings PRD §7 Phase B).
 *
 * Remote-only (tools/remote-acr/run.sh); never run under local Playwright. Drives
 * `apps/showcase-shape-shift-sprint` through `window.__AURA_SHAPE_SHIFT__` on WebGL2:
 *   - boots with no engine error; routeHealth().status === "ready"; zero console errors,
 *   - splash/run frames contain the scene where it must be (day sky, cream road, candy-primary player + wall rims),
 *   - the autopilot steers to matching holes, scores, and advances the rendered frame,
 *   - deliberate mismatch rows drive the bursting → gameOver path,
 *   - an in-page scripted replay run twice produces identical traces,
 *   - nodeCount floor (merged batches, one node per kind).
 * Compact JPEG frames are logged as `SHAPE_SHIFT_FRAME <name> <base64>` (ACR runs cannot return files).
 */

const REPORT_ROOT = resolve("tests/reports/shape-shift-sprint");
const ROUTE = "/apps/showcase-shape-shift-sprint/";

interface State {
  phase: string;
  score: number;
  distance: number;
  lives: number;
  combo: number;
  multiplier: number;
  shapeIndex: number;
  matches: number;
  perfects: number;
  morphs: number;
  ye: number;
}

interface Hooks {
  ready(): boolean;
  begin(): void;
  stepFrames(n: number, input?: Record<string, unknown>): State;
  replay(inputs: string | Record<string, unknown>[], warmup?: number, seed?: number): number[][];
  frame(w?: number, h?: number, q?: number): Promise<string>;
  pixels(): Promise<{ width: number; height: number; data: Uint8ClampedArray }>;
  reset(seed?: number): void;
  diagnostics(): { errors?: readonly unknown[]; drawCalls?: number } | null;
  routeHealth(): { status: string } | null;
  nodeCount(): number;
  runAutopilot(n: number, mistakeRows?: number[]): State;
  restart(): State;
  presentation(): Record<string, unknown>;
}
type Win = Window & { __AURA_SHAPE_SHIFT__: Hooks; __AURA_SHAPE_SHIFT_ERROR__?: string };

test.describe("shape-shift-sprint", () => {
  test.setTimeout(900_000);
  let server: ExampleDevServer;

  test.beforeAll(async () => {
    server = await startExampleDevServer();
    mkdirSync(REPORT_ROOT, { recursive: true });
  });
  test.afterAll(async () => {
    await server.close();
  });

  test("host disposal stops road updates even after a visibility change", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${server.origin}${ROUTE}?autoplay=1`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => (window as unknown as Win).__AURA_SHAPE_SHIFT__?.ready());
    const result = await page.evaluate(async () => {
      const hooks = (window as unknown as Win).__AURA_SHAPE_SHIFT__;
      const registry = (window as unknown as {
        __AURA3D_LIVE_APPS__: { all(): { pause(): void; disposeAsync(): Promise<void> }[] };
      }).__AURA3D_LIVE_APPS__;
      const [app] = registry.all();
      if (!app) throw new Error("Shape Shift Sprint has no live app");
      app.pause();
      await app.disposeAsync();
      document.dispatchEvent(new Event("visibilitychange"));
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      return { ready: hooks.ready(), nodes: hooks.nodeCount() };
    });
    expect(errors).toEqual([]);
    expect(result).toEqual({ ready: false, nodes: 0 });
  });

  test("boots on WebGL2, matches shapes across wall rows, bursts on 3 mismatches, and replays deterministically", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(`${server.origin}${ROUTE}?manual=1`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(
      () => (window as unknown as Win).__AURA_SHAPE_SHIFT__?.ready() === true || Boolean((window as unknown as Win).__AURA_SHAPE_SHIFT_ERROR__),
      undefined,
      { timeout: 240_000 }
    );
    const bootError = await page.evaluate(() => (window as unknown as Win).__AURA_SHAPE_SHIFT_ERROR__ ?? null);
    expect(bootError, "boot error").toBeNull();

    const CHUNK = 16000;
    const shootScreen = async (shot: string): Promise<void> => {
      const jpg = await page.screenshot({ type: "jpeg", quality: 86 });
      const b64 = jpg.toString("base64");
      const n = Math.ceil(b64.length / CHUNK);
      for (let i = 0; i < n; i++) {
        process.stdout.write(`GL_JPG shape-shift-sprint ${shot} ${i + 1}/${n} ${b64.slice(i * CHUNK, (i + 1) * CHUNK)}\n`);
      }
    };
    const save = async (name: string): Promise<void> => {
      const jpeg = await page.evaluate((n) => (window as unknown as Win).__AURA_SHAPE_SHIFT__.frame(480, 270, 0.7).then((d) => ({ n, d })), name);
      writeFileSync(resolve(REPORT_ROOT, `${name}.jpg`), Buffer.from(jpeg.d.split(",")[1] as string, "base64"));
      process.stdout.write(`SHAPE_SHIFT_FRAME ${name} ${jpeg.d.split(",")[1]}\n`);
    };
    const stats = async () => page.evaluate(async () => {
      const { width, height, data } = await (window as unknown as Win).__AURA_SHAPE_SHIFT__.pixels();
      const region = (x0: number, y0: number, x1: number, y1: number) => {
        let sat = 0, cream = 0, sky = 0, n = 0;
        for (let y = Math.floor(y0 * height); y < Math.floor(y1 * height); y++) for (let x = Math.floor(x0 * width); x < Math.floor(x1 * width); x++) {
          const i = (y * width + x) * 4, r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
          n++;
          if (Math.max(r, g, b) - Math.min(r, g, b) > 65) sat++;
          if (r > 200 && g > 185 && b > 155) cream++;
          if (b > r + 20 && g > r) sky++;
        }
        return { n, sat, cream, sky };
      };
      return { width, height, top: region(0, 0, 1, 0.3), mid: region(0.25, 0.3, 0.75, 0.75), low: region(0.2, 0.7, 0.8, 1) };
    });

    /* splash: day blue sky in the top band */
    await page.evaluate(() => (window as unknown as Win).__AURA_SHAPE_SHIFT__.stepFrames(30));
    await save("01-splash");
    await shootScreen("title-1280");
    const splash = await stats();
    expect(splash.top.sky + splash.top.cream, "day sky gradient in the top third").toBeGreaterThan(splash.top.n * 0.2);

    /* run: cream road, candy-primary player + wall hole rims, autopilot scoring, frame progression */
    await page.evaluate(() => (window as unknown as Win).__AURA_SHAPE_SHIFT__.reset(20261101));
    await page.evaluate(() => (window as unknown as Win).__AURA_SHAPE_SHIFT__.runAutopilot(60));
    await shootScreen("early-1280");
    const early = await page.evaluate(() => (window as unknown as Win).__AURA_SHAPE_SHIFT__.runAutopilot(180));
    expect(early.phase).toBe("playing");
    expect(early.score).toBeGreaterThan(0);
    expect(early.distance).toBeGreaterThan(50);
    await save("02-run-4s");
    await shootScreen("action-1280");
    const run1 = await stats();
    expect(run1.low.cream + run1.mid.cream, "cream road and wall panels").toBeGreaterThan(run1.low.n * 0.05);
    expect(run1.mid.sat + run1.low.sat, "candy-primary player and hole rims").toBeGreaterThan(30);
    const late = await page.evaluate(() => (window as unknown as Win).__AURA_SHAPE_SHIFT__.runAutopilot(600));
    expect(late.score).toBeGreaterThan(early.score);
    expect(late.matches).toBeGreaterThan(early.matches);
    await save("03-run-14s");
    await shootScreen("mid-1280");
    const run2 = await stats();
    expect(JSON.stringify(run2)).not.toBe(JSON.stringify(run1));

    /* death path: deliberate mistake rows drain all 3 lives into bursting -> gameOver */
    await page.evaluate(() => (window as unknown as Win).__AURA_SHAPE_SHIFT__.reset(20261101));
    const dead = await page.evaluate(() => (window as unknown as Win).__AURA_SHAPE_SHIFT__.runAutopilot(900, [0, 1, 2, 3, 4, 5]));
    expect(["gameOver", "bursting"]).toContain(dead.phase);
    expect(dead.lives).toBe(0);
    if (dead.phase === "bursting") {
      await page.evaluate(() => (window as unknown as Win).__AURA_SHAPE_SHIFT__.stepFrames(80));
    }
    await save("04-game-over");
    await shootScreen("results-1280");

    /* card@2x (1440x900) and phone (390x844) final screen captures */
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => {
      const h = (window as unknown as Win).__AURA_SHAPE_SHIFT__;
      h.reset(20261101);
      h.runAutopilot(240);
    });
    await shootScreen("card@2x");

    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => {
      const h = (window as unknown as Win).__AURA_SHAPE_SHIFT__;
      h.reset(20261101);
      h.stepFrames(30);
    });
    await shootScreen("title-390");
    await page.evaluate(() => (window as unknown as Win).__AURA_SHAPE_SHIFT__.runAutopilot(60));
    await shootScreen("early-390");
    await page.evaluate(() => (window as unknown as Win).__AURA_SHAPE_SHIFT__.runAutopilot(180));
    await shootScreen("action-390");
    await page.evaluate(() => (window as unknown as Win).__AURA_SHAPE_SHIFT__.runAutopilot(600));
    await shootScreen("mid-390");
    await page.evaluate(() => {
      const h = (window as unknown as Win).__AURA_SHAPE_SHIFT__;
      h.reset(20261101);
      const s = h.runAutopilot(900, [0, 1, 2, 3, 4, 5]);
      if (s.phase === "bursting") h.stepFrames(80);
    });
    await shootScreen("results-390");
    await page.setViewportSize({ width: 1280, height: 720 });

    /* restart re-centres steering (C4) and resets the run */
    const restarted = await page.evaluate(() => (window as unknown as Win).__AURA_SHAPE_SHIFT__.restart());
    expect(restarted.phase).toBe("playing");
    expect(restarted.distance).toBe(0);
    expect(restarted.lives).toBe(3);
    expect(restarted.ye).toBe(0);

    /* scripted replay equality: same seed + warmup + inputs twice, identical traces */
    const script = JSON.stringify([{ start: true }, ...Array.from({ length: 600 }, (_, i) => ({ dx: i % 120 < 60 ? 0.06 : -0.06 }))]);
    const [traceA, traceB] = await page.evaluate((s) => {
      const hooks = (window as unknown as Win).__AURA_SHAPE_SHIFT__;
      return [hooks.replay(s, 20, 20261101), hooks.replay(s, 20, 20261101)];
    }, script);
    expect(traceA.length).toBe(traceB.length);
    expect(traceA.length).toBe(20 + 601);
    expect(JSON.stringify(traceA)).toBe(JSON.stringify(traceB));

    const health = await page.evaluate(() => ({
      routeHealth: (window as unknown as Win).__AURA_SHAPE_SHIFT__.routeHealth(),
      diagnostics: (window as unknown as Win).__AURA_SHAPE_SHIFT__.diagnostics(),
      nodes: (window as unknown as Win).__AURA_SHAPE_SHIFT__.nodeCount()
    }));
    expect(health.routeHealth?.status).toBe("ready");
    expect(health.diagnostics?.errors ?? []).toEqual([]);
    expect(health.nodes, "merged batches + player forms").toBeGreaterThanOrEqual(10);
    expect(errors.filter((e) => !/favicon|net::ERR|Failed to load resource/.test(e)), "console errors").toEqual([]);
    writeFileSync(resolve(REPORT_ROOT, "stats.json"), JSON.stringify({ splash, run1, run2, health }, null, 2));
  });
});
