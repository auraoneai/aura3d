import { expect, test, type Browser } from "@playwright/test";
import sharp from "sharp";
import { mkdirSync, writeFileSync } from "node:fs";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * Retired-17 rebuild smoke matrix. Remote execution example:
 * SPECS="tests/browser/retired17-smoke.spec.ts --grep=@r17-a" EXTRA_DIRS="apps/showcase-turbo-drift-circuit apps/aura-clash-showcase apps/showcase-blockfall-reactor apps/showcase-skyline-runner apps/showcase-neon-swarm" tools/remote-acr/run.sh
 * This is dev-server software/automation evidence, not production-build or real-GPU acceptance evidence.
 */
const ROUTES = [
  { id: "turbo-drift-circuit", path: "/apps/showcase-turbo-drift-circuit/", hook: "__AURA_TURBO_DRIFT_CIRCUIT__", shard: "a" },
  { id: "aura-clash-showcase", path: "/apps/aura-clash-showcase/", hook: "__AURA_AURA_CLASH_SHOWCASE__", shard: "a" },
  { id: "blockfall-reactor", path: "/apps/showcase-blockfall-reactor/", hook: "__AURA_BLOCKFALL_REACTOR__", shard: "a" },
  { id: "skyline-runner", path: "/apps/showcase-skyline-runner/", hook: "__AURA_SKYLINE_RUNNER__", shard: "a" },
  { id: "neon-swarm", path: "/apps/showcase-neon-swarm/", hook: "__AURA_NEON_SWARM__", shard: "b" },
  { id: "aurora-lander", path: "/apps/showcase-aurora-lander/", hook: "__AURA_AURORA_LANDER__", shard: "b" },
  { id: "gravity-post", path: "/apps/showcase-gravity-post/", hook: "__AURA_GRAVITY_POST__", shard: "b" },
  { id: "courier-rush", path: "/apps/showcase-courier-rush/", hook: "__AURA_COURIER_RUSH__", shard: "b" },
  { id: "pulse-tunnel", path: "/apps/showcase-pulse-tunnel/", hook: "__AURA_PULSE_TUNNEL__", shard: "c" },
  { id: "mech-hangar", path: "/apps/showcase-mech-hangar/", hook: "__AURA_MECH_HANGAR__", shard: "c" },
  { id: "vault-breakers", path: "/apps/showcase-vault-breakers/", hook: "__AURA_VAULT_BREAKERS__", shard: "c" },
  { id: "bank-shot", path: "/apps/showcase-bank-shot/", hook: "__AURA_BANK_SHOT__", shard: "c" },
  { id: "patrol-wing", path: "/apps/showcase-patrol-wing/", hook: "__AURA_PATROL_WING__", shard: "d" },
  { id: "gallery-shift", path: "/apps/showcase-gallery-shift/", hook: "__AURA_GALLERY_SHIFT__", shard: "d" },
  { id: "deep-recovery", path: "/apps/showcase-deep-recovery/", hook: "__AURA_DEEP_RECOVERY__", shard: "d" },
  { id: "rooftop-buckets", path: "/apps/showcase-rooftop-buckets/", hook: "__AURA_ROOFTOP_BUCKETS__", shard: "d" },
  { id: "neon-corridor-strike", path: "/apps/showcase-neon-corridor-strike/", hook: "__AURA_NEON_CORRIDOR_STRIKE__", shard: "e" }
] as const;

const REPORT_ROOT = "tests/reports/retired-17-rebuild/browser-smoke";
let server: ExampleDevServer;
test.setTimeout(300_000);
test.beforeAll(async () => {
  mkdirSync(REPORT_ROOT, { recursive: true });
  server = await startExampleDevServer();
});
test.afterAll(async () => {
  await server?.close();
});

async function screenshotStats(buffer: Buffer): Promise<Record<string, unknown>> {
  try {
    const { data, info } = await sharp(buffer).resize({ width: 160, withoutEnlargement: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    let sum = 0;
    let dark = 0;
    let alpha = 0;
    const buckets = new Set<number>();
    const count = Math.max(1, Math.floor(data.length / 4));
    for (let i = 0; i + 3 < data.length; i += 4) {
      const y = 0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!;
      sum += y;
      if (y <= 8) dark += 1;
      if (data[i + 3]! > 0) alpha += 1;
      buckets.add(((data[i]! >> 4) << 8) | ((data[i + 1]! >> 4) << 4) | (data[i + 2]! >> 4));
    }
    return {
      ok: true,
      width: info.width,
      height: info.height,
      meanLuma: +(sum / count).toFixed(2),
      darkFraction: +(dark / count).toFixed(3),
      alphaFraction: +(alpha / count).toFixed(3),
      colorBuckets: buckets.size,
      sampledPixels: count,
      method: "browser-screenshot-sharp"
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

async function exerciseRoute(browser: Browser, route: (typeof ROUTES)[number], mobile: boolean) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 320, height: 568 } : { width: 640, height: 360 },
    hasTouch: mobile,
    isMobile: mobile
  });
  const page = await context.newPage();
  const problems: string[] = [];
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const badResponses: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text().slice(0, 500));
  });
  page.on("pageerror", (error) => pageErrors.push(String(error).slice(0, 500)));
  page.on("response", (response) => {
    if (response.status() >= 400 && !response.url().includes("favicon")) badResponses.push(`${response.status()} ${response.url()}`);
  });
  page.on("requestfailed", (request) => {
    if (!request.url().includes("favicon")) badResponses.push(`failed ${request.url()} ${request.failure()?.errorText ?? ""}`);
  });

  const url = `${server.origin}${route.path}?autoplay=1&capture=1&heal=0`;
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });
  try {
    await page.waitForFunction((hookName) => Boolean((window as any)[hookName]), route.hook, { timeout: 120_000 });
    await page.waitForFunction((hookName) => (window as any)[hookName]?.ready?.() === true, route.hook, { timeout: 120_000 });
    // QA readiness can precede asynchronous GLB decode. Let those fetches finish;
    // otherwise context.close() aborts them and the evidence mistakes a harness artifact for a game network failure.
    await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => undefined);
  } catch (error) {
    const detail = [
      `route boot timed out before QA hook readiness: ${route.id}`,
      ...pageErrors.map((line) => `pageerror: ${line}`),
      ...consoleErrors.map((line) => `console: ${line}`),
      ...badResponses.map((line) => `response: ${line}`)
    ].join("\n");
    throw new Error(detail, { cause: error });
  }
  await page.evaluate((hookName) => (window as any)[hookName].pause?.(), route.hook);
  const before = await page.evaluate((hookName) => (window as any)[hookName].state(), route.hook);
  const stepped = await page.evaluate((hookName) => (window as any)[hookName].stepFrames(120), route.hook);
  const after = await page.evaluate((hookName) => (window as any)[hookName].state(), route.hook);
  const diagnostics = await page.evaluate((hookName) => (window as any)[hookName].diagnostics?.() ?? null, route.hook);
  const framePng = await page.screenshot({ type: "png" });
  writeFileSync(`${REPORT_ROOT}/${route.id}-${mobile ? "mobile" : "desktop"}.png`, framePng);
  const pixels = await screenshotStats(framePng);
  const result = {
    route: route.id,
    mobile,
    url,
    before,
    stepped,
    after,
    diagnostics,
    pixels,
    consoleErrors,
    pageErrors,
    badResponses
  };
  await page.evaluate((report) => {
    (window as any).__RETIRED17_SMOKE_RESULT__ = report;
  }, result);
  await context.close();

  const stateChanged = JSON.stringify(before) !== JSON.stringify(after);
  if (!stateChanged) problems.push("state did not change after stepFrames(120)");
  if (pixels.ok !== true) problems.push(`pixel capture failed: ${String(pixels.error ?? "unknown")}`);
  else {
    if ((pixels.colorBuckets as number) < 8) problems.push(`too few colour buckets: ${pixels.colorBuckets}`);
    if ((pixels.alphaFraction as number) < 0.9) problems.push(`low alpha fraction: ${pixels.alphaFraction}`);
  }
  problems.push(...pageErrors.map((error) => `pageerror: ${error}`));
  problems.push(...consoleErrors.filter((line) => !line.includes("favicon")).map((line) => `console: ${line}`));
  problems.push(...badResponses.map((line) => `response: ${line}`));
  return { result, problems };
}

for (const route of ROUTES) {
  for (const mobile of [false, true] as const) {
    test(`${route.id} ${mobile ? "mobile" : "desktop"} qa/state/pixel smoke @r17 @r17-${route.shard}`, async ({ browser }, testInfo) => {
      const run = await exerciseRoute(browser, route, mobile);
      await testInfo.attach("retired17-smoke.json", {
        body: JSON.stringify({ mobile, result: run.result, problems: run.problems }, null, 2),
        contentType: "application/json"
      });
      expect(run.problems, `${route.id} ${mobile ? "mobile" : "desktop"} smoke failures`).toEqual([]);
    });
  }
}
