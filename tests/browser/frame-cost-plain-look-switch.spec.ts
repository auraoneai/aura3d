import { expect, test, type Page } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * Plain look on the direct path (parity step 3, software WebGL2). A scene whose author chose no look or output draws on
 * the direct path. What only the HDR target draws (an output change, an output overlay, a runtime effect, a transparent
 * material set at runtime) must still work: the first such request mounts the app again on the HDR target, keeping its
 * runtime node handles, instead of being dropped or drawn wrong.
 *
 * Uses the frame-cost harness (`scene=cube|lit`, 640x360, pixel ratio 1). Prints PLAIN_SWITCH lines.
 */
const NOISE = /GPU stall due to ReadPixels/;

interface PathReport { path: string; reason: string }

async function open(page: Page, origin: string, query: string): Promise<string[]> {
  const problems: string[] = [];
  page.on("console", (message) => {
    if ((message.type() === "warning" || message.type() === "error") && !NOISE.test(message.text())) problems.push(`${message.type()}: ${message.text().slice(0, 240)}`);
  });
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message.slice(0, 240)}`));
  await page.goto(`${origin}/tests/browser/frame-cost-harness.html?${query}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => Boolean((window as unknown as { __FRAME_COST__?: unknown }).__FRAME_COST__), undefined, { timeout: 120_000 });
  const api = await page.evaluate(() => (window as unknown as { __FRAME_COST__: { ready: boolean; errors: string[] } }).__FRAME_COST__);
  expect(api.ready, api.errors.join(" | ")).toBe(true);
  return problems;
}

/** Run `action` in the page, wait for the remount it causes, draw frames, and report the route and the centre pixel. */
async function act(page: Page, action: string): Promise<{ before: PathReport; after: PathReport; warnings: string[]; errors: string[]; centre: number[]; corner: number[]; handleAlive: boolean; result: unknown }> {
  return page.evaluate(`(async () => {
    const fc = window.__FC__;
    const api = window.__FRAME_COST__;
    api.stepOnce();
    const before = fc.app.diagnostics().renderPath;
    const cube = fc.app.nodes.require("cube");
    const result = await (${action})(fc.app, cube);
    // The remount is queued behind the frame that asked for it.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await fc.app.ready();
    // Past the output surface's 400 ms watch, which applies a pending output once the new renderer attaches.
    await new Promise((resolve) => setTimeout(resolve, 900));
    for (let i = 0; i < 4; i += 1) api.stepOnce();
    let handleAlive = true;
    try { cube.setRotation(0, 0.4, 0); } catch { handleAlive = false; }
    api.stepOnce();
    const gl = fc.canvas.getContext("webgl2");
    const px = new Uint8Array(4);
    gl.readPixels(gl.drawingBufferWidth >> 1, gl.drawingBufferHeight >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const centre = Array.from(px);
    gl.readPixels(4, 4, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const diagnostics = fc.app.diagnostics();
    return { before, after: diagnostics.renderPath, warnings: diagnostics.warnings, errors: diagnostics.errors, centre, corner: Array.from(px), handleAlive, result: result ?? null };
  })()`) as never;
}

test.describe("plain look: leaving the direct path at runtime (software WebGL2)", () => {
  test.setTimeout(10 * 60_000);
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  test("a plain scene starts on the direct path with the neutral encode", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const problems = await open(page, server.origin, "scene=cube&quality=auto");
    const seen = await act(page, "() => undefined");
    console.log(`PLAIN_SWITCH ${JSON.stringify({ test: "baseline", ...seen })}`);
    expect(seen.before.path).toBe("direct");
    expect(seen.after.path).toBe("direct");
    // #d86a3a under white ambient 1.0: Khronos PBR Neutral keeps the hue (red highest, blue lowest), not washed out.
    expect(seen.centre[0]).toBeGreaterThan(seen.centre[1]! + 40);
    expect(seen.centre[1]).toBeGreaterThan(seen.centre[2]! + 20);
    expect(seen.handleAlive).toBe(true);
    expect(seen.errors).toEqual([]);
    expect(problems).toEqual([]);
    await context.close();
  });

  test("app.setOutput moves a plain app to the HDR target and the output applies", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const problems = await open(page, server.origin, "scene=cube&quality=auto");
    const base = await act(page, "() => undefined");
    const seen = await act(page, "(app) => { app.setOutput({ exposure: 0.25 }); }");
    console.log(`PLAIN_SWITCH ${JSON.stringify({ test: "setOutput", base: base.centre, ...seen })}`);
    expect(seen.before.path).toBe("direct");
    expect(seen.after.path).toBe("hdr-msaa");
    expect(seen.after.reason).toContain("plain look: app.setOutput()");
    expect(seen.warnings.some((warning) => warning.startsWith("DIRECT_PATH_REMOUNT:"))).toBe(true);
    // A quarter of the exposure: the cube is clearly darker than on the direct path, so the output was applied.
    expect(seen.centre[0]).toBeLessThan(base.centre[0]! - 40);
    expect(seen.handleAlive, "runtime node handles survive the remount").toBe(true);
    expect(seen.errors).toEqual([]);
    // No "has no effect" warning: the request is honoured.
    expect(problems.filter((problem) => /OUTPUT_IGNORED_DIRECT_PATH|has no effect/.test(problem))).toEqual([]);
    await context.close();
  });

  test("a visible output overlay moves a plain app to the HDR target", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    await open(page, server.origin, "scene=cube&quality=auto");
    // An all-zero overlay is the idle write games make every frame: it must not move the app.
    const idle = await act(page, "(app) => app.setOutputOverlay({})");
    expect(idle.after.path).toBe("direct");
    const seen = await act(page, "(app) => app.setOutputOverlay({ fade: [0, 0, 0, 0.5] })");
    console.log(`PLAIN_SWITCH ${JSON.stringify({ test: "overlay", idle: idle.after, ...seen })}`);
    expect(seen.before.path).toBe("direct");
    expect(seen.after.path).toBe("hdr-msaa");
    expect(seen.after.reason).toContain("plain look: app.setOutputOverlay()");
    expect(seen.handleAlive).toBe(true);
    expect(seen.errors).toEqual([]);
    await context.close();
  });

  test("a runtime effect burst moves a plain app to the HDR target", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    await open(page, server.origin, "scene=cube&quality=auto");
    const seen = await act(page, "(app) => { const fx = app.effects; return fx && typeof fx.burst === 'function' ? (fx.burst('impact-flash', [0, 0.5, 0]), 'burst') : 'no-effects'; }");
    console.log(`PLAIN_SWITCH ${JSON.stringify({ test: "effects", ...seen })}`);
    expect(seen.result).toBe("burst");
    expect(seen.before.path).toBe("direct");
    expect(seen.after.path).toBe("hdr-msaa");
    expect(seen.after.reason).toContain("plain look: app.effects.burst()");
    expect(seen.handleAlive).toBe(true);
    expect(seen.errors).toEqual([]);
    await context.close();
  });

  test("a transparent material set at runtime moves a plain app to the HDR target", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    await open(page, server.origin, "scene=cube&quality=auto");
    // An opaque colour change stays on the direct path.
    const opaque = await act(page, "(app, cube) => { cube.setMaterial({ color: '#3a6ad8' }); }");
    expect(opaque.after.path).toBe("direct");
    expect(opaque.centre[2], "the new colour is drawn on the direct path").toBeGreaterThan(opaque.centre[0]! + 40);
    const seen = await act(page, "(app, cube) => { cube.setMaterial({ color: '#3a6ad8', opacity: 0.5 }); }");
    console.log(`PLAIN_SWITCH ${JSON.stringify({ test: "material", opaque: opaque.centre, ...seen })}`);
    expect(seen.before.path).toBe("direct");
    expect(seen.after.path).toBe("hdr-msaa");
    expect(seen.after.reason).toContain("plain look: material set on runtime node");
    expect(seen.errors).toEqual([]);
    await context.close();
  });
});
