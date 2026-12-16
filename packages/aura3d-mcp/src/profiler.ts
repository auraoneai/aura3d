// WebGPU/WebGL2 rAF frame profiler (`profile_scene`) + deterministic hotspot ranker sorted by estimatedSavingsMs.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { launchHeadlessPage, startStaticServer, type EphemeralServer } from "./browser.js";

export interface ProfileTelemetry {
  readonly sampleCount: number;
  readonly fps: number;
  readonly meanMs: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly p99Ms: number;
  readonly maxMs: number;
  readonly jankFrames: number;
  readonly drawCalls?: number;
  readonly triangles?: number;
  readonly backend?: string;
  readonly dpr?: number;
  readonly canvasPixels?: number;
  readonly programs?: number;
  readonly textures?: number;
  readonly postPasses?: number;
  readonly memoryMb?: number;
}

export interface RankedHotspot {
  readonly rank: number;
  readonly title: string;
  readonly estimatedSavingsMs: number;
  readonly severity: "high" | "medium" | "low";
  readonly metric: string;
  readonly fix: string;
  readonly codeHint: string;
}

export interface ProfileSceneReport {
  readonly ok: boolean;
  readonly target: string;
  readonly driver?: "playwright" | "chrome-cdp";
  readonly targetFps: number;
  readonly budgetMs: number;
  readonly withinBudget: boolean;
  readonly telemetry: ProfileTelemetry;
  readonly hotspots: readonly RankedHotspot[];
  readonly consoleErrors: readonly string[];
  readonly summary: string;
  readonly error?: string;
}

export interface ProfileSceneOptions {
  readonly url?: string;
  readonly dist?: string;
  readonly route?: string;
  readonly durationMs?: number;
  readonly targetFps?: number;
  readonly width?: number;
  readonly height?: number;
  readonly projectDir: string;
}

const round = (v: number, digits = 2): number => {
  const s = 10 ** digits;
  return Math.round(v * s) / s;
};

/** Compute percentile from a sorted ascending array. */
export function sortedPercentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
  return sorted[idx]!;
}

/** Deterministic ranked hotspot analyzer sorted by estimatedSavingsMs descending. */
export function rankSceneHotspots(telemetry: ProfileTelemetry, targetFps = 60): RankedHotspot[] {
  const budgetMs = 1000 / Math.max(15, targetFps);
  const candidates: Array<Omit<RankedHotspot, "rank">> = [];

  if (typeof telemetry.drawCalls === "number" && telemetry.drawCalls > 120) {
    const excess = telemetry.drawCalls - 120;
    const savings = round(Math.min(12, excess * 0.018 + (telemetry.p95Ms > budgetMs ? 1.2 : 0.4)), 2);
    candidates.push({
      title: "Excessive draw calls",
      estimatedSavingsMs: savings,
      severity: telemetry.drawCalls > 350 ? "high" : "medium",
      metric: `drawCalls=${telemetry.drawCalls} (recommended <= 120)`,
      fix: "Batch repeated meshes with instances.* (instanced rendering) or merge static props sharing the same material.",
      codeHint: "scene().add(instances.box({ transforms, material: sharedMat }))"
    });
  }

  if (typeof telemetry.triangles === "number" && telemetry.triangles > 350_000) {
    const overM = (telemetry.triangles - 350_000) / 1_000_000;
    const savings = round(Math.min(10, overM * 4.5 + 0.8), 2);
    candidates.push({
      title: "High triangle density",
      estimatedSavingsMs: savings,
      severity: telemetry.triangles > 1_200_000 ? "high" : "medium",
      metric: `triangles=${telemetry.triangles.toLocaleString("en-US")} (recommended <= 350,000)`,
      fix: "Optimize hero/prop GLBs with `aura3d assets optimize --meshopt` and attach distance LOD tiers for far props.",
      codeHint: "model(assets.prop, { lod: [{ distance: 25, asset: assets.propLow }] })"
    });
  }

  if (
    (typeof telemetry.canvasPixels === "number" && telemetry.canvasPixels > 2_400_000) ||
    (typeof telemetry.dpr === "number" && telemetry.dpr > 1.75)
  ) {
    const pixels = telemetry.canvasPixels ?? 0;
    const ratioFactor = Math.max(0, pixels / 2_073_600 - 1);
    const dprFactor = Math.max(0, (telemetry.dpr ?? 1) - 1.5);
    const savings = round(Math.min(9, ratioFactor * 2.4 + dprFactor * 1.8 + 0.6), 2);
    candidates.push({
      title: "Oversampled pixel fill rate",
      estimatedSavingsMs: savings,
      severity: pixels > 4_000_000 || (telemetry.dpr ?? 1) >= 2.5 ? "high" : "medium",
      metric: `canvasPixels=${pixels.toLocaleString("en-US")}, dpr=${telemetry.dpr ?? 1}`,
      fix: "Clamp device pixel ratio in createAuraApp to cap fragment shader bandwidth on high-DPI displays.",
      codeHint: "createAuraApp(canvas, { scene, pixelRatio: { max: 1.5 } })"
    });
  }

  if (typeof telemetry.postPasses === "number" && telemetry.postPasses >= 4) {
    const savings = round(Math.min(8, (telemetry.postPasses - 2) * 1.15), 2);
    candidates.push({
      title: "Heavy post-processing chain",
      estimatedSavingsMs: savings,
      severity: telemetry.postPasses >= 6 ? "high" : "medium",
      metric: `postPasses=${telemetry.postPasses}`,
      fix: "Trim redundant full-screen passes (disable SSR/AO on mid-tier devices or reduce bloom scatter/steps).",
      codeHint: "effects.ambientOcclusion({ radius: 0.4, steps: 6 }) // drop SSR when not needed"
    });
  }

  const jankSpread = telemetry.p99Ms - telemetry.p50Ms;
  if (jankSpread > 8 || telemetry.jankFrames >= 3) {
    const savings = round(Math.min(10, jankSpread * 0.45 + telemetry.jankFrames * 0.25), 2);
    candidates.push({
      title: "Frame-time jank / GC spikes",
      estimatedSavingsMs: savings,
      severity: jankSpread > 18 || telemetry.jankFrames >= 8 ? "high" : "medium",
      metric: `p50=${telemetry.p50Ms}ms, p99=${telemetry.p99Ms}ms, jankFrames=${telemetry.jankFrames}`,
      fix: "Avoid allocating arrays/objects/materials inside app.onFrame(); mutate existing node handles and preallocate temp vectors.",
      codeHint: "const tmpPos: [number, number, number] = [0, 0, 0]; app.onFrame((dt) => { handle.setPosition(tmpPos); });"
    });
  }

  if ((typeof telemetry.programs === "number" && telemetry.programs > 35) || (typeof telemetry.textures === "number" && telemetry.textures > 48)) {
    const savings = round(
      Math.min(6, Math.max(0, (telemetry.programs ?? 0) - 35) * 0.08 + Math.max(0, (telemetry.textures ?? 0) - 48) * 0.05 + 0.5),
      2
    );
    candidates.push({
      title: "Shader program / texture state thrash",
      estimatedSavingsMs: savings,
      severity: "medium",
      metric: `programs=${telemetry.programs ?? "n/a"}, textures=${telemetry.textures ?? "n/a"}`,
      fix: "Share material presets across meshes and compress large textures to KTX2 to cut bind/upload overhead.",
      codeHint: "aura3d assets optimize --file model.glb --out model.opt.glb --tex 1024"
    });
  }

  if (typeof telemetry.backend === "string" && /swiftshader|software/i.test(telemetry.backend)) {
    candidates.push({
      title: "Software rasterizer fallback active",
      estimatedSavingsMs: round(Math.max(4, telemetry.meanMs * 0.6), 2),
      severity: "high",
      metric: `backend=${telemetry.backend}`,
      fix: "Ensure hardware GPU acceleration is active (--enable-unsafe-webgpu --use-angle=metal on macOS, --ignore-gpu-blocklist).",
      codeHint: 'createAuraApp(canvas, { renderer: { backend: "auto" } })'
    });
  }

  if (telemetry.p95Ms > budgetMs * 1.15 && candidates.length === 0) {
    const overrun = round(Math.max(0.5, telemetry.p95Ms - budgetMs), 2);
    candidates.push({
      title: "Frame time exceeds target FPS budget",
      estimatedSavingsMs: overrun,
      severity: overrun > budgetMs * 0.5 ? "high" : "medium",
      metric: `p95=${telemetry.p95Ms}ms > budget=${round(budgetMs, 2)}ms (${targetFps} FPS)`,
      fix: "Reduce shadow map resolution/cascades, cap pixelRatio to 1.5, and profile per-frame JS work in onFrame().",
      codeHint: "lights.directional({ shadow: { cascades: 1, mapSize: 1024 } })"
    });
  }

  candidates.sort((a, b) => b.estimatedSavingsMs - a.estimatedSavingsMs);
  return candidates.map((item, idx) => ({ rank: idx + 1, ...item }));
}

const PROFILE_COLLECT_EXPRESSION = (durationMs: number, minSamples: number): string => `(async () => {
  const deltas = [];
  const started = performance.now();
  await new Promise((resolve) => {
    let last = performance.now();
    function step(now) {
      const dt = now - last;
      last = now;
      if (dt > 0 && dt < 2000) deltas.push(dt);
      const elapsed = now - started;
      if ((elapsed >= ${Math.max(600, durationMs)} && deltas.length >= ${minSamples}) || elapsed >= ${Math.max(5000, durationMs * 2.5)}) {
        resolve();
        return;
      }
      requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  });

  const canvas = document.querySelector("canvas");
  const canvasPixels = canvas ? (canvas.width || 0) * (canvas.height || 0) : 0;
  const dpr = Number(window.devicePixelRatio || 1);

  let diag = {};
  try {
    const reg = globalThis.__AURA3D_LIVE_APPS__;
    const app = reg && typeof reg.all === "function" ? reg.all()[0] : undefined;
    if (app && typeof app.diagnostics === "function") diag = app.diagnostics() || {};
  } catch {}

  const routeReady = globalThis.__AURA3D_ROUTE_READY__?.diagnostics || {};
  const showcase = globalThis.__auraShowcase || {};
  const mem = performance && performance.memory ? Math.round((performance.memory.usedJSHeapSize / (1024 * 1024)) * 10) / 10 : undefined;

  const num = (...vals) => {
    for (const v of vals) if (typeof v === "number" && Number.isFinite(v)) return v;
    return undefined;
  };
  const str = (...vals) => {
    for (const v of vals) if (typeof v === "string" && v.trim()) return v.trim();
    return undefined;
  };

  return {
    deltas,
    drawCalls: num(diag.drawCalls, diag.render?.drawCalls, routeReady.drawCalls, showcase.drawCalls),
    triangles: num(diag.triangles, diag.render?.triangles, showcase.triangles),
    backend: str(diag.backend, diag.renderer?.backend, routeReady.backend, showcase.renderer),
    dpr,
    canvasPixels,
    programs: num(diag.programs, diag.render?.programs, diag.shaderPrograms),
    textures: num(diag.textures, diag.render?.textures),
    postPasses: num(diag.postPasses, Array.isArray(diag.postProcessing?.passes) ? diag.postProcessing.passes.length : undefined),
    memoryMb: mem
  };
})()`;

/** Profile a live URL or built `dist/` route in headless Chrome WebGPU and rank performance hotspots. */
export async function runProfileScene(options: ProfileSceneOptions): Promise<ProfileSceneReport> {
  const targetFps = Math.max(15, Math.min(240, Number(options.targetFps ?? 60)));
  const budgetMs = round(1000 / targetFps, 2);
  const durationMs = Math.max(800, Math.min(10_000, Number(options.durationMs ?? 2000)));
  const width = options.width ?? 1280;
  const height = options.height ?? 720;

  let server: EphemeralServer | undefined;
  let targetUrl = options.url;

  if (!targetUrl) {
    const distDir = resolve(options.projectDir, options.dist ?? "dist");
    if (!existsSync(distDir)) {
      return {
        ok: false,
        target: distDir,
        targetFps,
        budgetMs,
        withinBudget: false,
        telemetry: { sampleCount: 0, fps: 0, meanMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0, jankFrames: 0 },
        hotspots: [],
        consoleErrors: [],
        summary: `Build directory does not exist: ${distDir}. Pass url or build dist first.`,
        error: `Build directory not found: ${distDir}`
      };
    }
    server = await startStaticServer({ rootDir: distDir });
    const route = options.route ? (options.route.startsWith("/") ? options.route : `/${options.route}`) : "/";
    targetUrl = `${server.url}${route}`;
  } else if (options.route) {
    const base = targetUrl.replace(/\/$/, "");
    const route = options.route.startsWith("/") ? options.route : `/${options.route}`;
    targetUrl = `${base}${route}`;
  }

  let page;
  try {
    page = await launchHeadlessPage({ width, height, projectDir: options.projectDir });
    await page.goto(targetUrl, 30_000);
    // Allow scene/assets to settle briefly before collecting rAF frame deltas
    await page.waitForTimeout(900);

    const raw = await page.evaluate<{
      deltas: number[];
      drawCalls?: number;
      triangles?: number;
      backend?: string;
      dpr?: number;
      canvasPixels?: number;
      programs?: number;
      textures?: number;
      postPasses?: number;
      memoryMb?: number;
    }>(PROFILE_COLLECT_EXPRESSION(durationMs, 60));

    const deltas = Array.isArray(raw?.deltas) ? raw.deltas.filter((n) => typeof n === "number" && Number.isFinite(n) && n > 0) : [];
    const sorted = [...deltas].sort((a, b) => a - b);
    const meanMs = deltas.length > 0 ? deltas.reduce((a, b) => a + b, 0) / deltas.length : 0;
    const p50Ms = sortedPercentile(sorted, 0.5);
    const p95Ms = sortedPercentile(sorted, 0.95);
    const p99Ms = sortedPercentile(sorted, 0.99);
    const maxMs = sorted.at(-1) ?? 0;
    const fps = meanMs > 0 ? 1000 / meanMs : 0;
    const jankThreshold = budgetMs * 1.5;
    const jankFrames = deltas.filter((d) => d > jankThreshold).length;

    const telemetry: ProfileTelemetry = {
      sampleCount: deltas.length,
      fps: round(fps, 1),
      meanMs: round(meanMs, 2),
      p50Ms: round(p50Ms, 2),
      p95Ms: round(p95Ms, 2),
      p99Ms: round(p99Ms, 2),
      maxMs: round(maxMs, 2),
      jankFrames,
      ...(raw.drawCalls !== undefined ? { drawCalls: raw.drawCalls } : {}),
      ...(raw.triangles !== undefined ? { triangles: raw.triangles } : {}),
      ...(raw.backend !== undefined ? { backend: raw.backend } : {}),
      ...(raw.dpr !== undefined ? { dpr: raw.dpr } : {}),
      ...(raw.canvasPixels !== undefined ? { canvasPixels: raw.canvasPixels } : {}),
      ...(raw.programs !== undefined ? { programs: raw.programs } : {}),
      ...(raw.textures !== undefined ? { textures: raw.textures } : {}),
      ...(raw.postPasses !== undefined ? { postPasses: raw.postPasses } : {}),
      ...(raw.memoryMb !== undefined ? { memoryMb: raw.memoryMb } : {})
    };

    const hotspots = rankSceneHotspots(telemetry, targetFps);
    const consoleErrors = [
      ...page.consoleMessages.filter((m) => m.level === "error").map((m) => m.text),
      ...page.pageErrors
    ];
    const withinBudget = telemetry.sampleCount > 0 && telemetry.p95Ms <= budgetMs * 1.15;
    const ok = telemetry.sampleCount > 0 && consoleErrors.length === 0;
    const summary = `${ok ? (withinBudget ? "PASS" : "OVER_BUDGET") : "ERROR"}: ${telemetry.fps} FPS (p50=${telemetry.p50Ms}ms, p95=${telemetry.p95Ms}ms, p99=${telemetry.p99Ms}ms, n=${telemetry.sampleCount}, backend=${telemetry.backend ?? "unknown"}, drawCalls=${telemetry.drawCalls ?? "n/a"}, hotspots=${hotspots.length})`;

    return {
      ok,
      target: targetUrl,
      driver: page.driver,
      targetFps,
      budgetMs,
      withinBudget,
      telemetry,
      hotspots,
      consoleErrors,
      summary
    };
  } catch (error) {
    return {
      ok: false,
      target: targetUrl,
      targetFps,
      budgetMs,
      withinBudget: false,
      telemetry: { sampleCount: 0, fps: 0, meanMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0, jankFrames: 0 },
      hotspots: [],
      consoleErrors: [],
      summary: `profile_scene failed: ${(error as Error).message}`,
      error: (error as Error).message
    };
  } finally {
    await page?.close().catch(() => undefined);
    await server?.close().catch(() => undefined);
  }
}
