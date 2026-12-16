// Autonomous headless WebGPU playtest runner (`playtest`) for @aura3d/mcp.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { launchHeadlessPage, startStaticServer, type EphemeralServer, type HeadlessPage } from "./browser.js";
import { analyzePngMetrics, comparePngBuffers, type PngMetrics } from "./pngMetrics.js";

export interface PlaytestInputStep {
  readonly key?: string;
  readonly action?: "click" | "drag" | "press" | "wait";
  readonly x?: number;
  readonly y?: number;
  readonly startMs?: number;
  readonly durationMs?: number;
}

export interface PlaytestOptions {
  readonly url?: string;
  readonly dist?: string;
  readonly route?: string;
  readonly inputs?: readonly PlaytestInputStep[];
  readonly durationMs?: number;
  readonly checkAudio?: boolean;
  readonly screenshotOut?: string;
  readonly width?: number;
  readonly height?: number;
  readonly projectDir: string;
}

export interface PlaytestReport {
  readonly ok: boolean;
  readonly target: string;
  readonly driver?: "playwright" | "chrome-cdp";
  readonly canvasRendered: boolean;
  readonly canvasSize?: string;
  readonly backend?: string;
  readonly pixelDiffPct: number;
  readonly deadControls: boolean;
  readonly softLock: boolean;
  readonly silentAudio: boolean;
  readonly audioDiag?: { readonly contextsCreated: number; readonly runningContexts: number; readonly states: readonly string[]; readonly auraAudioDiag?: unknown };
  readonly gameStateBefore?: unknown;
  readonly gameStateAfter?: unknown;
  readonly beforeMetrics?: PngMetrics;
  readonly afterMetrics?: PngMetrics;
  readonly screenshots?: { readonly before: string; readonly after: string };
  readonly consoleErrors: readonly string[];
  readonly pageErrors: readonly string[];
  readonly badResponses: readonly string[];
  readonly failedRequests: readonly string[];
  readonly fixes: readonly string[];
  readonly summary: string;
  readonly error?: string;
}

const AUDIO_PROBE_INIT_SCRIPT = `(() => {
  const probe = { contextsCreated: 0, contexts: [] };
  const wrap = (Ctor) => {
    if (!Ctor || Ctor.__auraWrapped) return Ctor;
    const Wrapped = function (...args) {
      const ctx = new Ctor(...args);
      probe.contextsCreated++;
      probe.contexts.push(ctx);
      return ctx;
    };
    Wrapped.prototype = Ctor.prototype;
    Object.setPrototypeOf(Wrapped, Ctor);
    Wrapped.__auraWrapped = true;
    return Wrapped;
  };
  if (typeof window.AudioContext === "function") window.AudioContext = wrap(window.AudioContext);
  if (typeof window.webkitAudioContext === "function") window.webkitAudioContext = wrap(window.webkitAudioContext);
  window.__AURA3D_MCP_AUDIO_PROBE__ = probe;
})();`;

const PAGE_STATE_EXPRESSION = `(() => {
  const canvas = document.querySelector("canvas");
  const rect = canvas ? canvas.getBoundingClientRect() : null;
  const probe = window.__AURA3D_MCP_AUDIO_PROBE__ || { contextsCreated: 0, contexts: [] };
  const states = (probe.contexts || []).map((c) => String(c.state || "unknown"));
  let backend;
  let cameraPose;
  try {
    const app = globalThis.__AURA3D_LIVE_APPS__?.all?.()[0];
    if (app) {
      backend = app.diagnostics?.()?.backend || app.diagnostics?.()?.renderer?.backend;
      cameraPose = app.camera?.presented?.()?.position;
    }
  } catch {}
  const showcase = globalThis.__auraShowcase;
  if (!backend && showcase && typeof showcase.renderer === "string") backend = showcase.renderer;
  const safeClone = (val) => {
    if (!val || typeof val !== "object") return undefined;
    try {
      return JSON.parse(JSON.stringify(val, (_k, v) => (typeof v === "function" || ArrayBuffer.isView(v) ? undefined : v)));
    } catch {
      return undefined;
    }
  };
  return {
    canvasCount: document.querySelectorAll("canvas").length,
    canvasWidth: canvas ? canvas.width : 0,
    canvasHeight: canvas ? canvas.height : 0,
    canvasRect: rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null,
    backend,
    cameraPose,
    gameState: safeClone(globalThis.__AURA3D_GAME__ || globalThis.__auraShowcase),
    audio: {
      contextsCreated: probe.contextsCreated || 0,
      runningContexts: states.filter((s) => s === "running").length,
      states,
      auraAudioDiag: safeClone(globalThis.__auraAudioDiag)
    }
  };
})()`;

const RAF_ALIVE_EXPRESSION = `(async () => {
  let frames = 0;
  const start = performance.now();
  await new Promise((resolve) => {
    function tick() {
      frames++;
      if (frames >= 6 || performance.now() - start > 600) resolve();
      else requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  });
  return frames;
})()`;

interface PageStateSnapshot {
  readonly canvasCount: number;
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly canvasRect: { x: number; y: number; width: number; height: number } | null;
  readonly backend?: string;
  readonly cameraPose?: unknown;
  readonly gameState?: unknown;
  readonly audio: {
    readonly contextsCreated: number;
    readonly runningContexts: number;
    readonly states: string[];
    readonly auraAudioDiag?: unknown;
  };
}

/** Run an automated playtest: boot route in headless Chrome WebGPU, capture before/after, replay inputs, check controls/audio/errors. */
export async function runPlaytest(options: PlaytestOptions): Promise<PlaytestReport> {
  const width = options.width ?? 1280;
  const height = options.height ?? 720;
  const checkAudio = options.checkAudio === true;

  let server: EphemeralServer | undefined;
  let targetUrl = options.url;
  if (!targetUrl) {
    const distDir = resolve(options.projectDir, options.dist ?? "dist");
    if (!existsSync(distDir)) {
      return {
        ok: false,
        target: distDir,
        canvasRendered: false,
        pixelDiffPct: 0,
        deadControls: false,
        softLock: false,
        silentAudio: false,
        consoleErrors: [],
        pageErrors: [],
        badResponses: [],
        failedRequests: [],
        fixes: [`Build the project first or pass an existing dist/ folder (missing ${distDir}).`],
        summary: `playtest failed: dist directory not found (${distDir})`,
        error: `Dist directory not found: ${distDir}`
      };
    }
    server = await startStaticServer({ rootDir: distDir });
    const route = options.route ? (options.route.startsWith("/") ? options.route : `/${options.route}`) : "/";
    targetUrl = `${server.url}${route}`;
  } else if (options.route) {
    targetUrl = `${targetUrl.replace(/\/$/, "")}/${options.route.replace(/^\//, "")}`;
  }

  const outDir = options.screenshotOut
    ? resolve(options.projectDir, options.screenshotOut)
    : join(tmpdir(), `aura3d-playtest-${Date.now()}`);
  mkdirSync(outDir, { recursive: true });

  let page: HeadlessPage | undefined;
  try {
    page = await launchHeadlessPage({ width, height, projectDir: options.projectDir });
    await page.addInitScript(AUDIO_PROBE_INIT_SCRIPT);
    await page.goto(targetUrl, 30_000);
    await page.waitForTimeout(1000);

    const beforeState = await page.evaluate<PageStateSnapshot>(PAGE_STATE_EXPRESSION);
    const canvasRendered = beforeState.canvasWidth > 0 && beforeState.canvasHeight > 0;
    const beforePng = await page.screenshot();
    const beforePath = join(outDir, "before.png");
    writeFileSync(beforePath, beforePng);
    const beforeMetrics = analyzePngMetrics(beforePng);

    // Center point of the canvas (or viewport center) for click/focus/drag
    const cx = beforeState.canvasRect ? Math.round(beforeState.canvasRect.x + beforeState.canvasRect.width / 2) : Math.round(width / 2);
    const cy = beforeState.canvasRect ? Math.round(beforeState.canvasRect.y + beforeState.canvasRect.height / 2) : Math.round(height / 2);

    const steps: readonly PlaytestInputStep[] =
      options.inputs && options.inputs.length > 0
        ? options.inputs
        : [
            { action: "click", x: cx, y: cy, durationMs: 120 },
            { key: "ArrowRight", durationMs: 280 },
            { key: "KeyD", durationMs: 220 },
            { key: "Space", durationMs: 140 },
            { key: "ArrowLeft", durationMs: 260 },
            { action: "drag", x: cx, y: cy, durationMs: 220 }
          ];

    let elapsed = 0;
    const maxDuration = Math.max(500, Math.min(20_000, options.durationMs ?? 5000));

    for (const step of steps) {
      if (elapsed >= maxDuration) break;
      if (typeof step.startMs === "number" && step.startMs > elapsed) {
        const wait = Math.min(step.startMs - elapsed, maxDuration - elapsed);
        await page.waitForTimeout(wait);
        elapsed += wait;
      }
      const holdMs = Math.max(50, Math.min(2000, step.durationMs ?? 200));
      if (step.action === "click") {
        await page.click(step.x ?? cx, step.y ?? cy);
        await page.waitForTimeout(holdMs);
      } else if (step.action === "drag") {
        const x1 = step.x ?? cx;
        const y1 = step.y ?? cy;
        await page.drag(x1, y1, Math.max(20, x1 - 140), Math.max(20, y1 - 30), 8);
        await page.waitForTimeout(Math.min(200, holdMs));
      } else if (step.action === "wait") {
        await page.waitForTimeout(holdMs);
      } else if (step.key) {
        await page.keyDown(step.key);
        await page.waitForTimeout(holdMs);
        await page.keyUp(step.key);
        await page.waitForTimeout(60);
      }
      elapsed += holdMs;
    }

    await page.waitForTimeout(250);
    const rafFrames = await page.evaluate<number>(RAF_ALIVE_EXPRESSION);
    const afterState = await page.evaluate<PageStateSnapshot>(PAGE_STATE_EXPRESSION);
    const afterPng = await page.screenshot();
    const afterPath = join(outDir, "after.png");
    writeFileSync(afterPath, afterPng);
    const afterMetrics = analyzePngMetrics(afterPng);

    const diff = comparePngBuffers(beforePng, afterPng, 0.02);
    const stateChanged = JSON.stringify(beforeState.gameState) !== JSON.stringify(afterState.gameState) ||
      JSON.stringify(beforeState.cameraPose) !== JSON.stringify(afterState.cameraPose);

    const deadControls = steps.length > 0 && diff.changedPixelsPct < 0.05 && !stateChanged;
    const softLock = rafFrames < 2 || (afterMetrics.p99Luminance < 0.02 && beforeMetrics.p99Luminance >= 0.05);
    const silentAudio =
      afterState.audio.contextsCreated === 0 ||
      afterState.audio.runningContexts === 0 ||
      Boolean(
        afterState.audio.auraAudioDiag &&
          typeof afterState.audio.auraAudioDiag === "object" &&
          (afterState.audio.auraAudioDiag as { muted?: boolean }).muted === true
      );

    const consoleErrors = page.consoleMessages.filter((m) => m.level === "error").map((m) => m.text);
    const fixes: string[] = [];
    if (!canvasRendered) {
      fixes.push("Canvas has 0x0 size or did not mount — verify createAuraApp target selector and container CSS dimensions.");
    }
    if (consoleErrors.length > 0 || page.pageErrors.length > 0) {
      fixes.push("Resolve runtime console/page errors before shipping; inspect error codes via `explain_error`.");
    }
    if (page.badResponses.length > 0) {
      fixes.push(`Fix missing/failed HTTP assets: ${page.badResponses.slice(0, 3).join(", ")}.`);
    }
    if (deadControls) {
      fixes.push("Inputs produced <0.05% pixel change and no camera/game state delta — check canvas focus, pointer/keyboard listeners, and game start trigger.");
    }
    if (softLock) {
      fixes.push("Animation loop stalled or screen went black after input — check onFrame() exceptions or pause/end-state freeze.");
    }
    if (checkAudio && silentAudio) {
      fixes.push("Web Audio stayed suspended/uncreated after user gesture — unlock AudioContext inside the first pointerdown/keydown handler.");
    }

    const ok =
      canvasRendered &&
      consoleErrors.length === 0 &&
      page.pageErrors.length === 0 &&
      page.badResponses.length === 0 &&
      !softLock &&
      !(checkAudio && silentAudio);

    const summary = `${ok ? "PASS" : "FAIL"}: canvas=${beforeState.canvasWidth}x${beforeState.canvasHeight}, backend=${afterState.backend ?? "unknown"}, pixelDiff=${diff.changedPixelsPct}%, deadControls=${deadControls}, softLock=${softLock}, silentAudio=${silentAudio}, errors=${consoleErrors.length + page.pageErrors.length + page.badResponses.length}.`;

    return {
      ok,
      target: targetUrl,
      driver: page.driver,
      canvasRendered,
      canvasSize: `${beforeState.canvasWidth}x${beforeState.canvasHeight}`,
      backend: afterState.backend ?? beforeState.backend,
      pixelDiffPct: diff.changedPixelsPct,
      deadControls,
      softLock,
      silentAudio,
      audioDiag: afterState.audio,
      ...(beforeState.gameState !== undefined ? { gameStateBefore: beforeState.gameState } : {}),
      ...(afterState.gameState !== undefined ? { gameStateAfter: afterState.gameState } : {}),
      beforeMetrics,
      afterMetrics,
      screenshots: { before: beforePath, after: afterPath },
      consoleErrors,
      pageErrors: [...page.pageErrors],
      badResponses: [...page.badResponses],
      failedRequests: [...page.failedRequests],
      fixes,
      summary
    };
  } catch (error) {
    return {
      ok: false,
      target: targetUrl,
      canvasRendered: false,
      pixelDiffPct: 0,
      deadControls: false,
      softLock: false,
      silentAudio: false,
      consoleErrors: [],
      pageErrors: [],
      badResponses: [],
      failedRequests: [],
      fixes: ["Ensure Chrome or Playwright is available and the target route serves cleanly."],
      summary: `playtest failed: ${(error as Error).message}`,
      error: (error as Error).message
    };
  } finally {
    await page?.close().catch(() => undefined);
    await server?.close().catch(() => undefined);
  }
}
