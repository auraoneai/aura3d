import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { performance as specClock } from "node:perf_hooks";
import { expect, test, type Browser, type Page } from "@playwright/test";
import type { AuraApp } from "@aura3d/engine";
import type { StartupCheckPhase } from "../../../apps/showcase-bunker-zero/src/startup";
import { startExampleDevServer, type ExampleDevServer } from "../example-dev-server";

/**
 * Bunker Zero audit-fix captures (lane G11). Run through tools/remote-acr/run.sh with
 * EXTRA_DIRS=apps/showcase-bunker-zero to stage the route and its public assets. The legacy ACR run has no artifact egress, so
 * everything goes to the log, in the format of tests/browser/game-luma-capture.spec.ts:
 *   GL_META <json>                         luma stats, game evidence and engine diagnostics per shot
 *   GL_JPG  <target> <shot> <i>/<n> <b64>  canvas-only JPEG (or the full page for HUD and screen shots), chunked
 *   GL_STATE <json>                        gameplay probe results (QA hook targets)
 * The software-GL runner presents about one frame every 5 to 10 s, so the first shot is never trusted: judge the later ones.
 * Gameplay targets step the sim through window.__AURA_BUNKER_ZERO_QA__ (simulated time, no wait for rendered frames). When a
 * hook method is missing (the pre-fix build) the target logs GL_SKIP and still captures what it can.
 * Select batches with `--grep=@tag` in SPECS (a `|` regex cannot ride in SPECS).
 */
const SETTLE = (process.env.GL_SETTLE ?? "25,60").split(",").map(Number);
const CHUNK = 16000;
const log = (line: string): void => { process.stdout.write(`${line}\n`); };
const CANVAS_ONLY = "body *:not(canvas){visibility:hidden !important} canvas{visibility:visible !important} html,body{background:#000 !important}";
const READY = "document.body.dataset.aura3dReady === 'true'";
const APP = "/apps/showcase-bunker-zero/";
const DESKTOP = { width: 1280, height: 720 };
const PHONE = { width: 390, height: 844 };
const CARD = { width: 1440, height: 900 };
type LiveAppWindow = Window & {
  __AURA3D_LIVE_APPS__?: { all(): readonly AuraApp[] };
  __BZ_STARTUP_CHECK__?: (phase: StartupCheckPhase) => void;
  __BZ_HDRI_NEXT_LOG_MS__?: number;
};

function startupTiming(name: string) {
  let startedAt = specClock.now();
  let timeOriginMs: number | undefined;
  const stamp = () => {
    const now = specClock.now();
    return {
      specWallMs: Math.round(now - startedAt),
      navMs: timeOriginMs === undefined ? null : Math.round(specClock.timeOrigin + now - timeOriginMs)
    };
  };
  return {
    startNavigation() { startedAt = specClock.now(); timeOriginMs = undefined; },
    forward(prefix: string, payload: string, qualifier = "") {
      const event = JSON.parse(payload) as { timeOriginMs: number };
      timeOriginMs = event.timeOriginMs;
      log(`${prefix} ${name} ${qualifier}${JSON.stringify({ ...stamp(), ...event })}`);
    },
    async step<T>(step: string, run: () => Promise<T>): Promise<T> {
      const start = specClock.now();
      const report = (status: string) => log(`BZ_STEP ${name} ${JSON.stringify({
        step, status, ...stamp(), durationMs: Math.round(specClock.now() - start)
      })}`);
      report("start");
      try {
        const result = await run();
        report("done");
        return result;
      } catch (error) {
        report("error");
        throw error;
      }
    }
  };
}

type StartupTiming = ReturnType<typeof startupTiming>;

/** Luma stats of a PNG plus a JPEG re-encode made in the page, so each shot costs one screenshot (software GL makes each one slow). */
async function lumaStats(page: Page, png: Buffer, jpegQuality: number) {
  return page.evaluate(async ([b64, q]) => {
    const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
    const bmp = await createImageBitmap(blob);
    const c = document.createElement("canvas");
    c.width = bmp.width; c.height = bmp.height;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(bmp, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    const hist = new Uint32Array(256);
    let sum = 0, dark = 0, clip = 0;
    const n = d.length / 4;
    // region means: top third (ceiling), middle third (walls), bottom third (floor)
    const band = [0, 0, 0], bandN = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) {
      const y = Math.round(0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!);
      hist[y]!++; sum += y;
      if (y < 12) dark++;
      if (y >= 250) clip++;
      const row = Math.floor((i / 4) / c.width);
      const b = Math.min(2, Math.floor((row * 3) / c.height));
      band[b]! += y; bandN[b]!++;
    }
    const pct = (p: number) => { let acc = 0; for (let v = 0; v < 256; v++) { acc += hist[v]!; if (acc >= p * n) return v; } return 255; };
    const jpg = c.toDataURL("image/jpeg", q as number).split(",")[1] ?? "";
    return {
      jpg,
      w: c.width, h: c.height, mean: +(sum / n).toFixed(2), p5: pct(0.05), p50: pct(0.5), p95: pct(0.95),
      darkFrac: +(dark / n).toFixed(4), clipFrac: +(clip / n).toFixed(4),
      bands: band.map((s, k) => +(s / Math.max(1, bandN[k]!)).toFixed(2))
    };
  }, [png.toString("base64"), jpegQuality] as const);
}

async function gameInfo(page: Page) {
  return page.evaluate(() => {
    const g = globalThis as any;
    const ev = g.__gameEvidence ?? null;
    const app = g.__AURA3D_LIVE_APPS__?.all?.()[0];
    let diag: any = null;
    try {
      const dg = app?.diagnostics?.();
      diag = {
        renderPath: dg?.renderPath?.path ?? null, bloomFusion: dg?.renderPath?.bloomFusion ?? null,
        drawCalls: dg?.drawCalls ?? null, triangles: dg?.triangles ?? null,
        droppedPasses: dg?.renderPath?.droppedPasses ?? dg?.droppedPasses ?? null,
        warningCodes: [...new Set((dg?.warnings ?? []).map((w: any) => (typeof w === "string" ? w.split(":")[0] : w?.code ?? "?")))].slice(0, 12),
        errors: (dg?.errors ?? []).length
      };
    } catch (e) { diag = { err: String(e) }; }
    const game = ev ? {
      mode: ev.mode, floor: ev.floor, time: ev.time, simSteps: ev.simSteps, hp: ev.player?.hp, weapon: ev.player?.weapon,
      mag: ev.player?.mag, kills: ev.kills, enemiesAlive: ev.enemiesAlive, paused: ev.paused ?? null, outcome: ev.outcome ?? null,
      eventsDrained: ev.eventsDrained ?? null, frameErrors: ev.frameErrors ?? null, drawCalls: ev.drawCalls ?? null
    } : null;
    return { diag, game };
  });
}

async function grab(page: Page, target: string, id: string, extra: Record<string, unknown> = {}, withHud = false, capture?: {
  before: () => Promise<void>;
  timing: StartupTiming;
}): Promise<void> {
  const handle = withHud ? null : await page.addStyleTag({ content: CANVAS_ONLY });
  await page.waitForTimeout(250);
  const screenshot = () => page.screenshot({ type: "png" });
  if (capture) await capture.timing.step("capture-frame", capture.before);
  const png = await (capture ? capture.timing.step("screenshot", screenshot) : screenshot());
  await handle?.evaluate((el) => { el.parentNode?.removeChild(el); });
  const measure = () => lumaStats(page, png, withHud ? 0.84 : 0.72);
  const { jpg, ...stats } = await (capture ? capture.timing.step("capture-luma", measure) : measure());
  log(`GL_META ${JSON.stringify({ target, id, hud: withHud, ...extra, ...stats, ...(await gameInfo(page)) })}`);
  const b64 = jpg;
  const n = Math.ceil(b64.length / CHUNK);
  for (let i = 0; i < n; i++) log(`GL_JPG ${target} ${id} ${i + 1}/${n} ${b64.slice(i * CHUNK, (i + 1) * CHUNK)}`);
}

/**
 * The shared dev server resolves /aura-assets/* only from the root public tree; the game's own admitted GLBs live in
 * apps/showcase-bunker-zero/public/aura-assets (merged at the origin root in the deploy), so serve those here.
 */
const APP_ASSETS = path.resolve("apps/showcase-bunker-zero/public/aura-assets");
async function serveAppAssets(page: Page): Promise<void> {
  await page.route("**/aura-assets/**", async (route) => {
    const file = path.join(APP_ASSETS, path.basename(new URL(route.request().url()).pathname));
    if (existsSync(file)) await route.fulfill({ status: 200, body: readFileSync(file), contentType: file.endsWith(".glb") ? "model/gltf-binary" : undefined });
    else await route.fallback();
  });
}

async function open(page: Page, server: ExampleDevServer, name: string, url: string, viewport: { width: number; height: number }, scale = 1, verifyStartup?: () => Promise<void>, timing = startupTiming(name)): Promise<number> {
  await serveAppAssets(page);
  page.on("pageerror", (e) => log(`GL_ERR ${name} pageerror ${e.message.slice(0, 300)}`));
  let lastProgress: string | undefined;
  let crashError: Error | undefined;
  const crashed = new Promise<never>((_, reject) => {
    page.once("crash", () => {
      const message = lastProgress ?? "no startup progress received";
      crashError = new Error(`Bunker Zero ${name}: page crashed; last progress: ${message}`);
      log(`BZ_STARTUP ${name} ${JSON.stringify({ status: "crashed", lastProgress: message })}`);
      reject(crashError);
    });
  });
  void crashed.catch(() => undefined);
  page.on("console", (m) => {
    const line = m.text();
    if (line.startsWith("BZ_STARTUP progress ")) {
      lastProgress = line;
      timing.forward("BZ_STARTUP", line.slice("BZ_STARTUP progress ".length), "progress ");
    } else if (line.startsWith("BZ_STARTUP ")) log(`BZ_STARTUP ${name} ${line.slice("BZ_STARTUP ".length)}`);
    else if (line.startsWith("BZ_HDRI_WAIT ")) timing.forward("BZ_HDRI_WAIT", line.slice("BZ_HDRI_WAIT ".length));
    else if (m.type() === "error" || m.type() === "warning") log(`GL_CONSOLE ${name} ${m.type()} ${line.slice(0, 240)}`);
  });
  page.on("response", (response) => {
    if (response.status() >= 400) log(`GL_HTTP ${name} ${response.status()} ${response.url()}`);
  });
  await page.setViewportSize(viewport);
  void scale;
  timing.startNavigation();
  const navigation = await timing.step("goto", () => Promise.race([crashed, page.goto(`${server.origin}${url}`, { waitUntil: "domcontentloaded" })]));
  expect(navigation?.ok(), `Bunker Zero route returned HTTP ${navigation?.status()} at ${url}`).toBe(true);
  try {
    await timing.step("readiness-wait", () => Promise.race([crashed, page.waitForFunction(
      `(window.__BZ_STARTUP_CHECK__?.("readiness-check-start"), (${READY}) || document.getElementById("render-error"))`,
      undefined, { timeout: 420_000, polling: 500 }
    )]));
  } catch (error) {
    if (crashError) throw crashError;
    const startup = await page.evaluate(() => {
      const liveWindow = window as LiveAppWindow;
      const app = liveWindow.__AURA3D_LIVE_APPS__?.all()[0];
      const diagnostics = app?.diagnostics();
      const loading = app?.loading;
      return {
        visibility: document.visibilityState,
        loadingLabel: document.querySelector(".a3g-loading-label")?.textContent,
        canvas: Boolean(document.querySelector("#app canvas")),
        backend: diagnostics?.backend,
        drawCalls: diagnostics?.drawCalls,
        errors: diagnostics?.errors.slice(0, 5),
        pendingPrograms: diagnostics?.renderer?.pendingProgramDraws?.count,
        hdriStatus: diagnostics?.renderer?.environment?.hdriStatus,
        iblPixelBacked: diagnostics?.renderer?.environment?.iblPixelBacked,
        assets: loading && {
          loaded: loading.itemsLoaded,
          total: loading.itemsTotal,
          failed: loading.itemsFailed
        }
      };
    }).catch((evaluationError: unknown) => ({ evaluationError: String(evaluationError) }));
    log(`BZ_STARTUP ${name} ${JSON.stringify(startup)}`);
    throw error;
  }
  const startupError = await page.locator("#render-error").allTextContents();
  expect(startupError, `Bunker Zero startup: ${startupError.join("\n")}`).toEqual([]);
  if (verifyStartup) await timing.step("hdri-wait", () => Promise.race([crashed, verifyStartup()]));
  // the onboarding card (C27) pauses a first visit; close it so before and after builds both run the sim
  await page.evaluate(() => (globalThis as any).__AURA_BUNKER_ZERO_QA__?.dismissIntro?.());
  // phones: a first touch shows the touch layer even where (pointer: coarse) does not match in the emulated context
  // (a synthetic event carries an empty `touches` list, as the engine's touch handler reads touches[0])
  if (viewport.width < 500) await page.evaluate(() => { const e = new Event("touchstart"); Object.defineProperty(e, "touches", { value: [] }); window.dispatchEvent(e); });
  return Date.now();
}

async function settle(page: Page, name: string, loaded: number, seconds: readonly number[], withHudLast = false): Promise<void> {
  for (let i = 0; i < seconds.length; i++) {
    const wait = seconds[i]! * 1000 - (Date.now() - loaded);
    if (wait > 0) await page.waitForTimeout(wait);
    await grab(page, name, `settle-${seconds[i]}s`, { sinceReadyMs: Date.now() - loaded });
  }
  if (withHudLast) await grab(page, name, "hud", { sinceReadyMs: Date.now() - loaded }, true);
}

/** Call a QA hook method if it exists; returns `undefined` (and logs GL_SKIP) on the pre-fix build. */
async function qa(page: Page, name: string, method: string, ...args: unknown[]): Promise<unknown> {
  const out = await page.evaluate(([m, a]) => {
    const rig = (globalThis as any).__AURA_BUNKER_ZERO_QA__;
    if (!rig || typeof rig[m as string] !== "function") return { __missing: true };
    try { return { value: rig[m as string](...(a as unknown[])) ?? null }; } catch (e) { return { __error: String(e) }; }
  }, [method, args] as const);
  const o = out as { __missing?: boolean; __error?: string; value?: unknown };
  if (o.__missing) { log(`GL_SKIP ${name} qa.${method} missing`); return undefined; }
  if (o.__error) { log(`GL_STATE ${JSON.stringify({ target: name, step: method, error: o.__error })}`); return undefined; }
  log(`GL_STATE ${JSON.stringify({ target: name, step: method, value: o.value })}`);
  return o.value;
}

/** Phone targets run in a touch context (coarse pointer), like a real phone: the touch layer shows at mount. */
async function phonePage(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  return ctx.newPage();
}

const click = (page: Page, selector: string) => page.evaluate((s) => (document.querySelector(s) as HTMLElement | null)?.click(), selector);

test.describe("bunker zero audit-fix", () => {
  test.setTimeout(3_000_000);
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  for (const backend of ["auto", "webgl2", "webgpu"] as const) test(`bz-desktop-hdri ${backend} @f1 @f1-${backend}`, async ({ page }) => {
    const name = `desktop-hdri-${backend}`;
    const timing = startupTiming(name);
    const hdrResponse = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/hdri/hangar_interior_1k.hdr" && response.ok(),
      { timeout: 420_000 }).then(async (response) => {
      const header = (await response.body()).subarray(0, 10).toString();
      log(`BZ_HDRI_HTTP ${name} ${response.status()} ${header}`);
      expect(header).toBe("#?RADIANCE");
    });
    // Exercise the live HDRI load without the separate gameplay shader/texture prewarm sweep.
    const route = backend === "auto" ? `${APP}?warm=0` : `${APP}?warm=0&backend=${backend}`;
    await Promise.all([hdrResponse, open(page, server, name, route, DESKTOP, 1, async () => {
      await hdrResponse;
      await page.waitForFunction(() => {
        const liveWindow = window as LiveAppWindow;
        liveWindow.__BZ_STARTUP_CHECK__?.("readiness-evaluated");
        const environment = liveWindow.__AURA3D_LIVE_APPS__?.all()[0]?.diagnostics().renderer?.environment;
        const now = performance.now();
        if (now >= (liveWindow.__BZ_HDRI_NEXT_LOG_MS__ ?? 0)) {
          liveWindow.__BZ_HDRI_NEXT_LOG_MS__ = now + 10_000;
          console.info(`BZ_HDRI_WAIT ${JSON.stringify({ ...environment, navMs: now, timeOriginMs: performance.timeOrigin })}`);
        }
        return environment?.hdriStatus === "ready" && environment.iblPixelBacked;
      }, undefined, { timeout: 180_000 });
    }, timing)]);
    const diagnostics = await timing.step("report", () => page.evaluate(() => {
      const liveWindow = window as LiveAppWindow;
      liveWindow.__BZ_STARTUP_CHECK__?.("readiness-report-start");
      const diagnostics = liveWindow.__AURA3D_LIVE_APPS__?.all()[0]?.diagnostics();
      return { backend: diagnostics?.backend, ...diagnostics?.renderer?.environment };
    }));
    if (backend !== "auto") expect(diagnostics.backend).toBe(backend);
    log(`BZ_HDRI_RESULT ${JSON.stringify(diagnostics)}`);
    await timing.step("capture", () => grab(page, name, "probe-ready", {}, false, { timing, before: () => page.evaluate(async () => {
      const liveWindow = window as LiveAppWindow;
      const app = liveWindow.__AURA3D_LIVE_APPS__?.all()[0];
      if (!app) throw new Error("Bunker Zero app unavailable before HDRI capture");
      liveWindow.__BZ_STARTUP_CHECK__?.("capture-frame-requested");
      await app.stepAsync(0);
      liveWindow.__BZ_STARTUP_CHECK__?.("ibl-settled");
      liveWindow.__BZ_STARTUP_CHECK__?.("capture-start");
    }) }));
  });

  // ---- steady-state luma (LIGHT-03, RH-03, C24, RP-05) -----------------------------------------------------------
  test("bz-desktop-f1 @luma", async ({ page }) => {
    const loaded = await open(page, server, "desktop-f1", APP, DESKTOP);
    await qa(page, "desktop-f1", "snapshot");
    await settle(page, "desktop-f1", loaded, SETTLE, true);
    log("GL_DONE desktop-f1");
  });

  test("bz-desktop-f6 @luma", async ({ page }) => {
    const loaded = await open(page, server, "desktop-f6", APP, DESKTOP);
    await click(page, '.floor-btn[data-aura-floor="5"]');
    await settle(page, "desktop-f6", loaded, SETTLE, true);
    log("GL_DONE desktop-f6");
  });

  test("bz-desktop-f1-production @ab", async ({ page }) => {
    const loaded = await open(page, server, "desktop-f1-production", `${APP}?aura3d-render=production`, DESKTOP);
    await settle(page, "desktop-f1-production", loaded, SETTLE);
    log("GL_DONE desktop-f1-production");
  });

  // C24 A/B: run on a build that still has the ?bz-contact-shadows=0 knob (commit 53f3efc96); the fix removed the effect
  test("bz-desktop-f1-nocontact @ab", async ({ page }) => {
    const loaded = await open(page, server, "desktop-f1-nocontact", `${APP}?bz-contact-shadows=0`, DESKTOP);
    await settle(page, "desktop-f1-nocontact", loaded, SETTLE);
    log("GL_DONE desktop-f1-nocontact");
  });

  test("bz-phone-f1 @phone", async ({ browser }) => {
    const page = await phonePage(browser);
    const loaded = await open(page, server, "phone-f1", APP, PHONE);
    await settle(page, "phone-f1", loaded, SETTLE.slice(1), true);
    log("GL_DONE phone-f1");
  });

  // ---- gameplay states through the QA hook (C1, C3, C4, C13, C12) ------------------------------------------------
  test("bz-states-desktop @states", async ({ page }) => {
    const name = "states-desktop";
    const loaded = await open(page, server, name, APP, DESKTOP);
    await page.waitForTimeout(Math.max(0, 20_000 - (Date.now() - loaded)));
    // C1: the boss summons guards and the game keeps running (no throw in the pose code, the sim still advances)
    await qa(page, name, "bossSummon");
    await qa(page, name, "advance", 3);
    await qa(page, name, "unfreeze");
    const t0 = await qa(page, name, "snapshot");
    await page.waitForTimeout(20_000);
    const t1 = await qa(page, name, "snapshot");
    log(`GL_STATE ${JSON.stringify({ target: name, step: "c1-after-summon", before: t0, after: t1 })}`);
    await grab(page, name, "boss-summoned", {}, false);
    await grab(page, name, "boss-summoned-hud", {}, true);
    // C3: campaign complete shows the results panel once, with no banner loop
    await qa(page, name, "campaignComplete");
    await page.waitForTimeout(9_000);
    const r = await page.evaluate(() => ({ results: !document.getElementById("bz-results")?.hidden, text: document.getElementById("bz-results")?.textContent?.replace(/\s+/g, " ").slice(0, 400) ?? null }));
    log(`GL_STATE ${JSON.stringify({ target: name, step: "c3-results", ...r, snap: await qa(page, name, "snapshot") })}`);
    await grab(page, name, "results", {}, true);
    // C4: Kill House time-out reads TIME UP, not CLEAR
    await qa(page, name, "killhouseTimeout");
    await page.waitForTimeout(1_500);
    const b = await page.evaluate(() => document.getElementById("bz-banner")?.textContent ?? null);
    log(`GL_STATE ${JSON.stringify({ target: name, step: "c4-banner", banner: b, snap: await qa(page, name, "snapshot") })}`);
    await grab(page, name, "killhouse-timeup", {}, true);
    // C13: P pauses (sim time frozen), the overlay shows, P resumes
    await click(page, "#bz-btn-play");
    await page.waitForTimeout(3_000);
    await page.keyboard.press("KeyP");
    const p0 = await qa(page, name, "snapshot");
    await page.waitForTimeout(15_000);
    const p1 = await qa(page, name, "snapshot");
    log(`GL_STATE ${JSON.stringify({ target: name, step: "c13-paused", before: p0, after: p1, overlay: await page.evaluate(() => !document.getElementById("bz-pause")?.hidden) })}`);
    await grab(page, name, "paused", {}, true);
    await page.keyboard.press("KeyP");
    log("GL_DONE states-desktop");
  });

  test("bz-states-phone @phone", async ({ browser }) => {
    const page = await phonePage(browser);
    const name = "states-phone";
    const loaded = await open(page, server, name, APP, PHONE);
    await page.waitForTimeout(Math.max(0, 25_000 - (Date.now() - loaded)));
    const touch = await page.evaluate(() => {
      const host = document.getElementById("bz-touch");
      const rects = [...document.querySelectorAll<HTMLElement>("#bz-touch [data-control]")].map((el) => { const r = el.getBoundingClientRect(); return { id: el.dataset.control, w: Math.round(r.width), h: Math.round(r.height) }; });
      const feed = document.getElementById("bz-feed")?.getBoundingClientRect();
      const status = document.getElementById("bz-status")?.getBoundingClientRect();
      return { touchVisible: host ? !host.hidden : null, rects, feedBottom: feed ? Math.round(feed.bottom) : null, statusTop: status ? Math.round(status.top) : null };
    });
    log(`GL_STATE ${JSON.stringify({ target: name, step: "c12-touch", ...touch })}`);
    await grab(page, name, "touch-hud", {}, true);
    log("GL_DONE states-phone");
  });

  // ---- RH-05: the inventory screens (same names and sizes as evidence/showcase-bunker-zero/screens/final) -----------
  for (const [vp, label] of [[DESKTOP, "1280"], [PHONE, "390"]] as const) {
    test(`bz-screens-${label} @screens${label}`, async ({ browser, page: desktopPage }) => {
      const page = label === "390" ? await phonePage(browser) : desktopPage;
      const name = `screens-${label}`;
      const loaded = await open(page, server, name, APP, vp);
      await page.waitForTimeout(Math.max(0, 20_000 - (Date.now() - loaded)));
      // the title shot shows the onboarding card a first visit gets (open() closed it so the scene could settle)
      await page.evaluate(() => { const el = document.getElementById("bz-intro"); if (el) el.hidden = false; });
      await grab(page, name, `${label}-01-title`, {}, true);
      await qa(page, name, "dismissIntro");
      await click(page, "#bz-btn-play");
      await qa(page, name, "autopilot", true);
      await qa(page, name, "advance", 6);
      await qa(page, name, "unfreeze");
      await page.waitForTimeout(15_000);
      await grab(page, name, `${label}-02-early`, {}, true);
      await qa(page, name, "advance", 14);
      await qa(page, name, "unfreeze");
      await page.waitForTimeout(15_000);
      await grab(page, name, `${label}-03-action`, {}, true);
      await qa(page, name, "advance", 20);
      await qa(page, name, "unfreeze");
      await page.waitForTimeout(15_000);
      await grab(page, name, `${label}-04-mid`, {}, true);
      await click(page, "#bz-btn-menu");
      await page.waitForTimeout(8_000);
      await grab(page, name, `${label}-05-modes`, {}, true);
      log(`GL_DONE ${name}`);
    });
  }

  // GU47 phase 6: the machine-gun viewmodel was missing from every HUD frame; the same play as the 1280 screens, then the
  // canvas alone (no HUD over the weapon) and the engine's view of the viewmodel handles.
  test("bz-vm-probe @vmprobe", async ({ page }) => {
    const name = "vm-probe";
    const loaded = await open(page, server, name, APP, DESKTOP);
    await page.waitForTimeout(Math.max(0, 20_000 - (Date.now() - loaded)));
    await qa(page, name, "dismissIntro");
    await click(page, "#bz-btn-play");
    await qa(page, name, "autopilot", true);
    await qa(page, name, "advance", 20);
    await qa(page, name, "unfreeze");
    await page.waitForTimeout(15_000);
    await qa(page, name, "vmProbe");
    await grab(page, name, "mg-canvas");
    await grab(page, name, "mg-hud", {}, true);
    log(`GL_DONE ${name}`);
  });

  // GU47 phase 9 (D2): the owned CC0 props in view (exit shutter and lamp with the machete in hand, crack lamp, medkit, columns).
  test("bz-prop-probe @propprobe", async ({ page }) => {
    const name = "prop-probe";
    const loaded = await open(page, server, name, APP, DESKTOP);
    await page.waitForTimeout(Math.max(0, 20_000 - (Date.now() - loaded)));
    await qa(page, name, "dismissIntro");
    await click(page, "#bz-btn-play");
    for (const [ch, weapon, label] of [["E", "knife", "exit-knife"], ["P", "pistol", "crack"], ["+", "pistol", "medkit"], ["o", "pistol", "column"]] as const) {
      await qa(page, name, "propView", ch, weapon);
      await page.waitForTimeout(6_000);
      await grab(page, name, label);
    }
    log(`GL_DONE ${name}`);
  });

  test("bz-screens-card @screens390", async ({ page }) => {
    const name = "screens-card";
    const loaded = await open(page, server, name, APP, CARD);
    await page.waitForTimeout(Math.max(0, 20_000 - (Date.now() - loaded)));
    await qa(page, name, "dismissIntro");
    await click(page, "#bz-btn-play");
    await qa(page, name, "autopilot", true);
    await qa(page, name, "advance", 30);
    await qa(page, name, "unfreeze");
    await page.waitForTimeout(20_000);
    await grab(page, name, "card-2x", {}, true);
    log(`GL_DONE ${name}`);
  });
});
