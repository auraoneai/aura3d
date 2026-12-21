/**
 * shadows-lights verification route: `index.html?case=<id>&backend=webgl2|webgpu`.
 *
 * Mounts one case, lets the engine publish `data-aura3d-ready` at the first complete frame, then measures `frames`
 * frames with requestAnimationFrame and publishes the result on `window.__AURA3D_VERIFY__` and
 * `document.body.dataset.verifyDone = "true"`. The GPU agent captures the canvas after `verifyDone` and compares the
 * median frame time against the case's `frameBudgetMs` (also listed in tmp/gpu-verify/cases-shadows-lights.json).
 */
import { createAuraApp, type AuraApp } from "@aura3d/engine";
import { VERIFY_CASES } from "./cases/index";

const MEASURED_FRAMES = 120;

function readParams(): { readonly id: string; readonly backend: "webgl2" | "webgpu" } {
  const params = new URLSearchParams(window.location.search);
  const backend = params.get("backend") === "webgpu" ? "webgpu" : "webgl2";
  return { id: params.get("case") ?? VERIFY_CASES[0]!.id, backend };
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)]! : Number.NaN;
}

async function run(): Promise<void> {
  const { id, backend } = readParams();
  const label = document.getElementById("label")!;
  const verifyCase = VERIFY_CASES.find((entry) => entry.id === id);
  if (!verifyCase) {
    label.textContent = `unknown case ${id}; known: ${VERIFY_CASES.map((entry) => entry.id).join(", ")}`;
    document.body.dataset.aura3dReady = "error";
    return;
  }
  const canvas = document.getElementById("stage") as HTMLCanvasElement;
  const warnings: string[] = [];
  const originalWarn = console.warn.bind(console);
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(" "));
    originalWarn(...args);
  };
  const extra = (verifyCase.appOptions ?? {}) as { readonly renderer?: Readonly<Record<string, unknown>> } & Readonly<Record<string, unknown>>;
  const app: AuraApp = createAuraApp(canvas, {
    ...extra,
    scene: verifyCase.build(),
    pixelRatio: { max: 1, min: 1 },
    renderer: {
      quality: { tier: verifyCase.tier ?? "high" },
      ...(backend === "webgpu" ? { backend: "webgpu", allowFallback: true } : {}),
      ...(extra.renderer ?? {})
    }
  } as Parameters<typeof createAuraApp>[1]);
  const start = performance.now();
  if (verifyCase.animate) app.onFrame(() => verifyCase.animate!(app, (performance.now() - start) / 1000));
  await app.ready();
  label.textContent = `${verifyCase.id} (${app.backend}) — ${verifyCase.title}`;
  const frames: number[] = [];
  let last = performance.now();
  await new Promise<void>((resolve) => {
    const tick = (): void => {
      const now = performance.now();
      frames.push(now - last);
      last = now;
      if (frames.length >= MEASURED_FRAMES) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const budget = app.backend === "webgpu" ? verifyCase.frameBudgetMs.webgpu : verifyCase.frameBudgetMs.webgl2;
  const medianMs = median(frames.slice(10));
  const lighting = (app as unknown as { lighting?: { diagnostics?: () => unknown } }).lighting?.diagnostics?.();
  (window as unknown as { __AURA3D_VERIFY__?: unknown }).__AURA3D_VERIFY__ = {
    case: verifyCase.id,
    requestedBackend: backend,
    backend: app.backend,
    medianFrameMs: medianMs,
    p95FrameMs: [...frames.slice(10)].sort((a, b) => a - b)[Math.floor((frames.length - 10) * 0.95)] ?? null,
    frameBudgetMs: budget,
    withinBudget: medianMs <= budget,
    criteria: verifyCase.criteria,
    warnings,
    lighting,
    probe: verifyCase.probe?.(app) ?? null
  };
  document.body.dataset.verifyDone = "true";
}

void run().catch((error: unknown) => {
  console.error(error);
  (window as unknown as { __AURA3D_VERIFY__?: unknown }).__AURA3D_VERIFY__ = { error: String(error) };
  document.body.dataset.aura3dReady = "error";
  document.body.dataset.verifyDone = "true";
});
