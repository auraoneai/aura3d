import { writeFileSync } from "node:fs";
import type { Page, TestInfo } from "@playwright/test";
import { createHash } from "node:crypto";
import { analyzePng, comparePngBuffersInRelativeCrop } from "./showcase-visual-quality";
import type { MemorySample, RouteKind } from "./r187-route-roster";

interface LiveApp {
  info?: { memory: MemorySample; render: { frame: number } };
  capture?(options: { type: "png-blob" }): Promise<Blob>;
  pause(): void;
  disposeAsync(): Promise<void>;
}
interface Host {
  __r187Resources: () => { live: MemorySample; created: MemorySample };
  __AURA3D_LIVE_APPS__?: { count(): number; all(): LiveApp[] };
  __AURA3D_ROUTE_READY__?: {
    ready?: boolean;
    status?: string;
    diagnostics?: { renderer?: { backendSelection?: { active: string; deviceLost?: boolean } } };
  };
  __bzStartup?: { phase: string; error: string | null; startedAt: number; updatedAt: number };
  __a3dLookDev?: { status: string; result?: { drawCalls: number } };
  __RIG_PARITY__?: { ready: boolean; compare(i: number): Promise<{ differing: number; litPixels: number }> };
}

export async function waitForPresentation(page: Page, kind: RouteKind, bunker: boolean) {
  const handle = await page.waitForFunction(({ kind, bunker }) => {
    const h = window as unknown as Host;
    const body = document.body.dataset;
    const marker = h.__AURA3D_ROUTE_READY__;
    const signal = marker?.status ?? (marker?.ready ? "ready" : undefined);
    const startup = h.__bzStartup;
    const lookdev = h.__a3dLookDev;
    if (body.aura3dReady === "error" || signal === "error" || startup?.phase === "error" || lookdev?.status === "error") {
      throw new Error(`Route startup failed ${JSON.stringify({ signal, startup, lookdev })}`);
    }
    if (kind === "lookdev") {
      if (lookdev?.status !== "ready" || !(Number(lookdev.result?.drawCalls) > 0)) return false;
    } else {
      if (kind === "rig" && !h.__RIG_PARITY__?.ready) return false;
      if (bunker && (startup?.phase !== "ready" || startup.error || startup.updatedAt < startup.startedAt)) return false;
      if (body.aura3dReady !== "true" || signal !== "ready" || !(Number(body.aura3dDrawCalls) > 0) || !h.__AURA3D_LIVE_APPS__?.count()) return false;
    }
    const canvases = Array.from(document.querySelectorAll("canvas"));
    const canvas = canvases.filter((c) => c.width && c.height && c.clientWidth && c.clientHeight)
      .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
    if (!canvas) return false;
    // The runtime name identifies the implementation. Only the renderer selection identifies the API used to draw.
    const selection = marker?.diagnostics?.renderer?.backendSelection;
    if (selection?.deviceLost) throw new Error("Route renderer device lost");
    // Duneglide renders warm-up frames beneath its loading screen. Record the
    // first user-visible frame on the showcase, deployed alias and example.
    const silt = ["/apps/showcase-silt-and-signal-port/", "/apps/duneglide/", "/examples/silt-and-signal-port/"];
    if (silt.includes(window.location.pathname) && document.getElementById("loading")?.getClientRects().length) return false;
    let opaqueSurface = false;
    if (selection?.active === "webgpu") {
      try {
        const context = canvas.getContext("webgpu") as unknown as { getConfiguration?(): { alphaMode?: string } | null } | null;
        opaqueSurface = context?.getConfiguration?.()?.alphaMode === "opaque";
      } catch { /* Canvas transferred to a worker. */ }
    }
    return { opaqueSurface, drawCalls: Number(body.aura3dDrawCalls ?? lookdev?.result?.drawCalls),
      backend: selection?.active, runtime: body.aura3dRuntimeBackend,
      marker: signal, dataset: body.aura3dReady, startup, presentedMs: performance.now(),
      index: canvases.indexOf(canvas), width: canvas.width, height: canvas.height };
  }, { kind, bunker }, { timeout: bunker ? 370_000 : 180_000 });
  const ready = await handle.jsonValue();
  await handle.dispose();
  if (!ready) throw new Error("No drawn canvas");
  return ready;
}

export function snapshot(page: Page) {
  return page.evaluate(() => {
    const host = window as unknown as Host & Record<string, unknown>;
    const apps = host.__AURA3D_LIVE_APPS__?.all() ?? [];
    const memory: Record<string, number> = { ...host.__r187Resources().live };
    const state: Record<string, string | number | boolean> = {};
    for (const [index, app] of apps.entries()) {
      if (app.info) for (const [name, count] of Object.entries(app.info.memory)) memory[index + "." + name] = count;
    }
    // Time and frame counters are intentionally absent. Motion alone cannot prove input changed gameplay.
    for (const key of ["__AURA3D_GAME__", "__AURA3D_GAME_EVIDENCE__", "__gameEvidence", "__AURA_QA__", "__AURA_TIDEBOUND__"]) {
      const value = host[key] as Record<string, unknown> | undefined;
      if (!value) continue;
      const game = typeof value.state === "function" ? value.state() as Record<string, unknown> : value;
      if (!game) continue;
      for (const field of ["state", "status", "mode", "phase", "level", "floor", "score", "paused", "started", "action", "autopilot", "autoPilot", "autoplay"]) {
        const data = game[field];
        if (typeof data === "string" || typeof data === "number" || typeof data === "boolean") state[key + "." + field] = data;
        else if (field === "autoplay" && data && typeof data === "object" && "enabled" in data && typeof data.enabled === "boolean") state[key + ".autoplay"] = data.enabled;
      }
    }
    state.controls = Array.from(document.querySelectorAll("button, [role=button], [aria-pressed]"))
      .filter((el) => el.getClientRects().length).map((el) => [el.id, el.getAttribute("aria-pressed"), el.className]).join("|");
    return { state, memory, frames: apps.map((app) => app.info?.render.frame ?? null), atMs: performance.now() };
  });
}

export type Snapshot = Awaited<ReturnType<typeof snapshot>>;
export function changedState(before: Snapshot, idle: Snapshot, after: Snapshot): string[] {
  const keys = new Set([...Object.keys(idle.state), ...Object.keys(after.state)]);
  return [...keys].filter((key) => before.state[key] === idle.state[key] && idle.state[key] !== after.state[key]);
}

// Chromium can composite a HUD over a missing WebGPU layer even when the
// engine's target is valid. Allow clipped edges, reject a mostly absent layer.
export function checkSurfaceOpacity(opaqueSurface: boolean, opaqueRatio: number) {
  if (opaqueSurface && opaqueRatio < 0.5) throw new Error("Opaque WebGPU canvas missing from browser composition");
}

export async function capture(page: Page, index: number, info: TestInfo, name: string, opaqueSurface: boolean) {
  const bytes = await page.locator("canvas").nth(index).screenshot({ type: "png", timeout: 90_000 });
  writeFileSync(info.outputPath(name + ".png"), bytes);
  await info.attach(name, { path: info.outputPath(name + ".png"), contentType: "image/png" });
  const stats = analyzePng(bytes);
  // Keep the browser image as the presentation gate. A direct frame helps distinguish
  // an empty render target from a compositor that presented only the DOM overlay.
  if (process.env.R187_COMPARE_CAPTURE === "1") {
    const encoded = await page.evaluate(async () => {
      const apps = (window as unknown as Host).__AURA3D_LIVE_APPS__?.all();
      if (apps?.length !== 1 || !apps[0]?.capture) return null;
      const frame = await apps[0].capture({ type: "png-blob" });
      return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(reader.error);
        reader.onload = () => resolve(String(reader.result).split(",")[1]!);
        reader.readAsDataURL(frame);
      });
    });
    if (encoded) {
      const direct = Buffer.from(encoded, "base64");
      const path = info.outputPath(name + "-engine.png");
      writeFileSync(path, direct);
      await info.attach(name + "-engine", { path, contentType: "image/png" });
      console.log("R187_FRAME_COMPARISON", name, JSON.stringify({ browser: stats, engine: analyzePng(direct) }));
    }
  }
  checkSurfaceOpacity(opaqueSurface, stats.opaqueRatio);
  // Reject a solid clear, a tiny canvas, and a black frame even when UI text changed outside the viewport.
  if (stats.width < 64 || stats.height < 64 || stats.lumaMean < 2 || stats.lumaVariance < 4 || stats.uniqueColorBuckets < 8) {
    throw new Error(`Unusable ${name} pixels ${JSON.stringify(stats)}`);
  }
  return { bytes, receipt: { name, sha256: createHash("sha256").update(bytes).digest("hex"), stats } };
}

export function motion(before: Buffer, after: Buffer) {
  // Independently measure nine tiles inside the central 72% to exclude edge HUD, counters, and page chrome.
  const surface = { x: 0, y: 0, width: before.readUInt32BE(16), height: before.readUInt32BE(20) };
  return Array.from({ length: 9 }, (_, i) => {
    const crop = { x: 0.14 + i % 3 * 0.24, y: 0.14 + Math.floor(i / 3) * 0.24, width: 0.24, height: 0.24 };
    const { changedRatio, strongChangedRatio, meanChannelDelta } = comparePngBuffersInRelativeCrop(before, after, surface, crop);
    return { crop, changedRatio, strongChangedRatio, meanChannelDelta };
  });
}

export function rigComparison(page: Page) {
  return page.evaluate(() => (window as unknown as Host).__RIG_PARITY__!.compare(0));
}

export function disposeApps(page: Page) {
  return page.evaluate(async () => {
    const host = window as unknown as Host;
    const registry = host.__AURA3D_LIVE_APPS__;
    if (!registry?.count()) throw new Error("No live application to dispose");
    const apps = registry.all();
    for (const app of apps) app.pause();
    for (const app of apps) await app.disposeAsync();
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    return { disposed: apps.length, remaining: registry.count(), routeMarker: Boolean(host.__AURA3D_ROUTE_READY__),
      native: host.__r187Resources(), bodyMarker: document.body.dataset.aura3dReady ?? null, newApps: host.__AURA3D_LIVE_APPS__?.count() ?? 0 };
  });
}
