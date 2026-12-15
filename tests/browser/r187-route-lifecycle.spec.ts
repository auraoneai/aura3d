import { writeFileSync } from "node:fs";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { createHash } from "node:crypto";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { discoverRoutes, growthIssues, type RouteEntry } from "./r187-route-roster";
import { trackR187Resources } from "./r187-native-resources";
import { selectRouteMode } from "./r187-route-input";
import { readR187Device } from "./r187-device";
import { capture, changedState, disposeApps, motion, rigComparison, snapshot, waitForPresentation, type Snapshot } from "./r187-route-observation";

// Stage the complete apps, examples, tools/site and public trees. No substitution of live assets for missing files.
interface Court { __AURA_SLAM_RENDER__?: { ready(): boolean; show(venue: string): Promise<void> } }
const roster = discoverRoutes(process.cwd());
const rosterSha256 = createHash("sha256").update(JSON.stringify(roster)).digest("hex");
const soak = process.env.R187_SOAK === "1";
const cycles = soak ? 5 : 2;
const intervalMs = soak ? 5_000 : 500;
// Sample long enough for transient particle batches to retire after a gameplay burst.
const samples = soak ? 12 : 20;
const physical = Boolean(process.env.R187_CELL);
const requested = process.env.R187_BACKEND;
const deployed = process.env.R187_ORIGIN;
if (requested && !["webgl2", "webgpu"].includes(requested)) throw new Error("Expected R187_BACKEND=webgl2 or webgpu");
if (physical && !requested) throw new Error("Physical cells need an explicit backend");
let server: ExampleDevServer | undefined;

function routeUrl(route: RouteEntry, autoplay: boolean, cycle: number) {
  const url = new URL(deployed ? route.canonical : route.source, deployed ?? server!.origin);
  if (requested) url.searchParams.set("backend", requested);
  if (autoplay) url.searchParams.set("autoplay", "1");
  if (route.kind === "lookdev") {
    url.searchParams.set("glb", "/aura-assets/aoBoxTruckU.7e2f6fb9.glb");
    url.searchParams.set("engine", "aura");
    url.searchParams.set("cam", cycle % 2 ? "-4,3,4,0,0.5,0" : "4,3,4,0,0.5,0");
  }
  if (route.source === "/apps/veer-wonder-world/") url.searchParams.set("autostart", "1");
  return url.href;
}

async function firstInput(page: Page, canvas: number, source: string) {
  const action = await selectRouteMode(page, source);
  if (action) return action;
  const start = page.getByRole("button", { name: /^(?:start|play|begin|launch|continue|quick match|new game|enter|skip)\b/i }).first();
  if (await start.isVisible() && await start.isEnabled()) {
    await start.click({ timeout: 10_000 });
    return "primary action";
  }
  if (await page.evaluate(() => navigator.maxTouchPoints > 0)) {
    const control = page.locator(".a3g-tc[data-control]:visible, [data-control]:visible").first();
    if (await control.isVisible()) {
      await control.tap({ timeout: 10_000 });
      return "touch-control";
    }
  }
  const bounds = await page.locator("canvas").nth(canvas).boundingBox();
  if (!bounds) throw new Error("Missing interactive surface");
  const x = bounds.x + bounds.width * 0.5;
  const y = bounds.y + bounds.height * 0.5;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + bounds.width * 0.15, y - bounds.height * 0.05, { steps: 10 });
  await page.mouse.up();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Space");
  await page.keyboard.down("ArrowRight");
  try { await page.waitForTimeout(400); } finally { await page.keyboard.up("ArrowRight"); }
  return "drag, enter, space, right";
}

async function runCycle(page: Page, info: TestInfo, route: RouteEntry, cycle: number, record: Record<string, unknown>, startupFailure: Promise<string>) {
  const autoplay = (route.kind === "game" || route.kind === "example") && cycle % 2 === 1;
  const url = routeUrl(route, autoplay, cycle);
  Object.assign(record, { cycle, url, autoplay, capturedAt: new Date().toISOString() });
  await page.addInitScript(trackR187Resources);
  const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 150_000 });
  expect(response?.ok(), "route navigation").toBe(true);
  expect(new URL(page.url()).pathname).toBe(new URL(url).pathname);
  if (route.kind === "index") {
    const links = await page.locator("a.showcase-card.is-game").evaluateAll((all) => all.map((a) => (a as HTMLAnchorElement).pathname));
    const expected = roster.routes.filter((r) => r.kind === "game").map((r) => r.canonical);
    record.links = links;
    expect(links.sort()).toEqual(expected.sort());
    const card = page.locator("a.showcase-card.is-game").first();
    await card.focus();
    await expect(card).toBeFocused();
    return;
  }
  if (route.kind === "court") {
    await page.waitForFunction(() => (window as unknown as Court).__AURA_SLAM_RENDER__?.ready(), undefined, { timeout: 540_000 });
    await page.evaluate(() => (window as unknown as Court).__AURA_SLAM_RENDER__!.show("hard"));
  }
  if (route.kind === "rig") {
    await page.waitForFunction(() => Boolean((window as unknown as { __RIG_PARITY__?: { ready: boolean } }).__RIG_PARITY__?.ready));
    const comparison = await rigComparison(page);
    record.comparison = comparison;
    expect(comparison.litPixels).toBeGreaterThan(0);
    expect(comparison.differing).toBe(0);
  }
  // A missing module can prevent the app from installing its ready marker.
  // Surface the first browser failure immediately, preserving the full error log.
  const ready = await Promise.race([
    waitForPresentation(page, route.kind, route.source === "/apps/showcase-bunker-zero/"),
    startupFailure.then(message => { throw new Error("Route failed before first frame: " + message); })
  ]);
  record.ready = ready;
  const initial = await capture(page, ready.index, info, `cycle-${cycle}-first`, ready.opaqueSurface);
  record.initial = initial.receipt;
  record.firstImageHash = initial.receipt.sha256;
  const device = await readR187Device(page);
  record.device = device;
  if (physical) {
    expect(device.hardwareIssues).toEqual([]);
    if (requested === "webgpu") {
      expect(device.webgpu.available).toBe(true);
      expect(device.webgpu.fallback).not.toBe(true);
    } else expect(device.webgl2?.source).toBe("surface");
  }
  if (requested && route.kind !== "lookdev") expect(ready.backend).toBe(requested);
  if (route.kind === "lookdev") {
    // This stand-alone renderer has no app registry. The outer finally closes its page each cycle.
    record.teardown = "document";
    return;
  }
  try {
    if (route.kind === "rig") return;
    if (route.kind === "court") {
      await page.evaluate(() => (window as unknown as Court).__AURA_SLAM_RENDER__!.show("grass"));
      const grass = await capture(page, ready.index, info, `cycle-${cycle}-grass`, ready.opaqueSurface);
      record.active = grass.receipt;
      expect(grass.receipt.sha256).not.toBe(initial.receipt.sha256);
      return;
    }
    const first = await snapshot(page);
    await page.waitForTimeout(600);
    const idle = await snapshot(page);
    const idleImage = await capture(page, ready.index, info, `cycle-${cycle}-idle`, ready.opaqueSurface);
    record.idle = idleImage.receipt;
    const idleMotion = motion(initial.bytes, idleImage.bytes);
    record.idleMotion = idleMotion;
    if (!autoplay) record.input = await firstInput(page, ready.index, route.source);
    await page.waitForTimeout(800);
    if (autoplay && route.source === "/apps/showcase-aura-diamond-3d/") {
      // A broadcast pause between pitches can span both fixed screenshots.
      // Require the unattended game to reach a pitch, then check its pixels.
      const pitch = await page.waitForFunction(() => {
        const host = window as Window & { __AURA3D_GAME_EVIDENCE__?: { phase?: string } };
        return host.__AURA3D_GAME_EVIDENCE__?.phase === "pitch";
      }, undefined, { timeout: 60_000 });
      await pitch.dispose();
    }
    const active = await snapshot(page);
    const image = await capture(page, ready.index, info, `cycle-${cycle}-active`, ready.opaqueSurface);
    record.active = image.receipt;
    const tiles = motion(idleImage.bytes, image.bytes);
    const changes = changedState(first, idle, active);
    Object.assign(record, { first, idleState: idle, activeState: active, changes, tiles });
    if (autoplay) {
      const pilot = Object.entries(active.state).filter(([k]) => /\.auto(play|pilot)$/i.test(k));
      if (pilot.length) expect(pilot.some(([, enabled]) => enabled === true)).toBe(true);
      record.autoplaySignal = pilot.length ? "enabled" : "motion-only";
      expect(tiles.filter((tile) => tile.changedRatio >= 0.001).length, "No hands-free gameplay motion").toBeGreaterThanOrEqual(2);
      expect(active.frames.some((frame, i) => frame !== null && frame > (idle.frames[i] ?? 0)), "No frame progression").toBe(true);
    } else {
      const response = tiles.some((tile, i) => tile.strongChangedRatio > (idleMotion[i]?.strongChangedRatio ?? 0) * 2 + 0.005);
      expect(changes.length > 0 || response, "Input neither changed stable state nor produced motion above idle").toBe(true);
    }
    const times = await page.evaluate(() => new Promise<number[]>((resolve) => {
      const samples: number[] = [];
      const tick = (now: number) => {
        samples.push(now);
        if (samples.length < 31) requestAnimationFrame(tick);
        else resolve(samples.slice(1).map((t, i) => t - samples[i]!));
      };
      requestAnimationFrame(tick);
    }));
    record.rafIntervalsMs = times;
    expect(times.every((ms) => ms > 0 && Number.isFinite(ms))).toBe(true);
    const series: Snapshot[] = [];
    record.postWarmup = series;
    for (let n = 0; n < samples; n++) {
      await page.waitForTimeout(intervalMs);
      series.push(await snapshot(page));
    }
    expect(growthIssues(series.map((s) => s.memory)), "Live resource growth").toEqual([]);
    if (autoplay) expect(series.at(-1)!.frames.some((frame, i) => frame !== null && frame > (series[0]!.frames[i] ?? 0))).toBe(true);
  } finally {
    const disposed = await disposeApps(page);
    record.teardown = disposed;
    expect(Object.values(disposed.native.created).some((count) => count > 0), "No native resource observation").toBe(true);
    expect(Object.entries(disposed.native.live).filter(([, count]) => count !== 0), "Native resources still live after disposal").toEqual([]);
    expect(disposed).toMatchObject({ remaining: 0, routeMarker: false, bodyMarker: null, newApps: 0 });
  }
}

test.describe("r187 WP18 route lifecycle", () => {
  test.beforeAll(async () => { if (!deployed) server = await startExampleDevServer(); });
  test.afterAll(async () => { await server?.close(); });
  test("F8 scope retains all pinned game and example identities", async ({}, info) => {
    await info.attach("roster", { body: JSON.stringify({ roster, rosterSha256 }), contentType: "application/json" });
    expect(roster.removed).toEqual([]);
    expect(roster.routes.filter((r) => r.kind === "game").length).toBeGreaterThanOrEqual(36);
  });
  for (const route of roster.routes) {
    test(`F8 ${route.source}`, async ({ context }, info) => {
      test.setTimeout(cycles * 600_000);
      const errors: string[] = [];
      const runs: Record<string, unknown>[] = [];
      const result = { schema: "aura3d.r187.route/1", route, rosterSha256, runs, errors, soak, intervalMs, samples,
        status: "fail", browser: info.project.name, backend: requested ?? "auto", cell: process.env.R187_CELL ?? "unverified",
        candidate: process.env.AURA3D_CANDIDATE_SHA ?? null, scope: deployed ? "deployed" : process.env.A3D_INSTALLED_PACKAGE_ROOT ? "installed" : "workspace" };
      try {
        for (let cycle = 0; cycle < cycles; cycle++) {
          const page = await context.newPage();
          const record: Record<string, unknown> = {};
          runs.push(record);
          const startupFailure = new Promise<string>(resolve => {
            const report = (message: string) => {
              errors.push(message);
              resolve(message);
            };
            page.on("pageerror", error => report(error.message));
            page.on("console", event => { if (event.type() === "error") report(event.text()); });
            page.on("requestfailed", request => report(`${request.failure()?.errorText} ${request.url()}`));
            page.on("response", response => { if (response.status() >= 400) report(`${response.status()} ${response.url()}`); });
          });
          try {
            await runCycle(page, info, route, cycle, record, startupFailure);
          } finally {
            await page.close();
            record.closed = page.isClosed();
          }
          expect(errors).toEqual([]);
          expect(record.closed).toBe(true);
        }
        if (route.kind === "lookdev") expect(runs[0]!.firstImageHash).not.toEqual(runs[1]!.firstImageHash);
        result.status = "pass";
      } finally {
        writeFileSync(info.outputPath("route-lifecycle.json"), JSON.stringify(result));
        await info.attach("route-lifecycle", { path: info.outputPath("route-lifecycle.json"), contentType: "application/json" });
      }
    });
  }
});
