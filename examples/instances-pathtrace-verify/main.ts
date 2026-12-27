/**
 * Real-GPU verification route for `instances.model` draw options (row 18), `renderer.pathTrace` (row 33) and live
 * `createReflectionSurface` / `surfaces.reflection` kinds (row 37).
 *   ?case=<id>&backend=webgl2|webgpu   (default webgl2; no fallback)
 * Case ids: see cases/instances.ts, cases/pathtrace.ts and cases/reflection.ts (an unknown id lists them in __v).
 * The scripted pt-sampler-* cases (Sobol against random, with `window.__ptPixels()`) are in cases/sampler.ts.
 * Sets `data-aura3d-ready="true"` on <body> on the first frame after `app.ready()`, exposes `window.__diag()`
 * (backend, errors, warnings, draw calls, fps, frame-time stats, per-batch instance stats, path tracer stats).
 */
import { createAuraApp, looks } from "@aura3d/engine";
import { instanceCases, instanceFrameHooks } from "./cases/instances";
import * as pathTrace from "./cases/pathtrace";
import * as reflection from "./cases/reflection";
import { runSamplerCase, samplerCaseIds } from "./cases/sampler";
import { instancedModelBatchStats } from "../../packages/engine/src/instances-model/InstancedModelBatching";

type Hook = (app: unknown, t: number) => void;
type CaseModule = {
  readonly cases: Record<string, () => unknown>;
  readonly hooks?: Record<string, Hook>;
  readonly appOptions?: Record<string, object>;
  /** Filled by the case builders (the path trace node of the case, with `stats()`). */
  readonly handles?: Record<string, unknown>;
};

const pt = pathTrace as unknown as Record<string, unknown>;
const rf = reflection as unknown as Record<string, unknown>;
const modules: CaseModule[] = [
  { cases: instanceCases, hooks: instanceFrameHooks },
  { cases: pt.pathTraceCases as CaseModule["cases"], hooks: pt.pathTraceFrameHooks as CaseModule["hooks"], appOptions: pt.pathTraceAppOptions as CaseModule["appOptions"], handles: pt.pathTraceHandles as CaseModule["handles"] },
  { cases: rf.reflectionCases as CaseModule["cases"], hooks: rf.reflectionFrameHooks as CaseModule["hooks"], appOptions: rf.reflectionAppOptions as CaseModule["appOptions"] }
];

const q = new URLSearchParams(location.search);
const which = q.get("case") ?? "inst-lod-impostor";
const backend = (q.get("backend") === "webgpu" ? "webgpu" : "webgl2") as "webgl2" | "webgpu";
const w = window as unknown as Record<string, unknown>;
w.__v = { status: "boot", case: which, backend };

const owner = modules.find((module) => module.cases && which in module.cases);
const t0 = performance.now();
if (samplerCaseIds.includes(which)) {
  try {
    runSamplerCase(which, backend, q);
  } catch (e) {
    w.__v = { status: "throw", error: String((e as Error)?.stack ?? e) };
    document.body.setAttribute("data-aura3d-ready", "error");
  }
} else if (!owner) {
  w.__v = { status: "unknown-case", case: which, cases: [...modules.flatMap((module) => Object.keys(module.cases ?? {})), ...samplerCaseIds] };
  document.body.setAttribute("data-aura3d-ready", "error");
} else {
  try {
    const outdoor = looks.appOptions("outdoor-day") as Record<string, unknown> & { renderer?: Record<string, unknown> };
    const extra = (owner.appOptions?.[which] ?? {}) as Record<string, unknown> & { renderer?: Record<string, unknown> };
    const app = createAuraApp("#app", {
      ...outdoor,
      ...extra,
      scene: owner.cases[which]!(),
      renderer: { ...(outdoor.renderer ?? {}), ...(extra.renderer ?? {}), backend, allowFallback: false }
    } as never);
    w.__app = app;
    const hook = owner.hooks?.[which];
    let frames = 0;
    let ready = false;
    let last = 0;
    const frameMs: number[] = [];
    (app as unknown as { onFrame(cb: (f: { time: number }) => void): void }).onFrame((f) => {
      frames += 1;
      const now = performance.now();
      if (last) { frameMs.push(now - last); if (frameMs.length > 240) frameMs.shift(); }
      last = now;
      hook?.(app, f.time);
      if (frames === 1) (w.__v as Record<string, unknown>).firstFrameMs = Math.round(now - t0);
      if (ready && document.body.getAttribute("data-aura3d-ready") !== "true") document.body.setAttribute("data-aura3d-ready", "true");
    });
    void (app as unknown as { ready(): Promise<void> }).ready().then(() => {
      ready = true;
      w.__v = { ...(w.__v as object), status: "ready", readyMs: Math.round(performance.now() - t0) };
    }, (e: unknown) => {
      w.__v = { status: "ready-error", error: String((e as Error)?.stack ?? e) };
      document.body.setAttribute("data-aura3d-ready", "error");
    });
    w.__diag = () => {
      const d = (app as unknown as { diagnostics(): Record<string, any> }).diagnostics();
      const sorted = [...frameMs].sort((a, b) => a - b);
      const pct = (p: number) => sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]! * 100) / 100 : null;
      const handle = owner.handles?.[which] as { stats?(): unknown } | undefined;
      return {
        case: which, backend: d.backend, errors: d.errors, warnings: d.warnings, drawCalls: d.drawCalls, fps: d.fps, frames,
        frameMs: { median: pct(0.5), p95: pct(0.95) },
        instances: Object.fromEntries(instancedModelBatchStats()),
        pathTrace: handle?.stats?.() ?? null,
        renderer: d.renderer ? { backendSelection: d.renderer.backendSelection } : null
      };
    };
  } catch (e) {
    w.__v = { status: "throw", error: String((e as Error)?.stack ?? e) };
    document.body.setAttribute("data-aura3d-ready", "error");
  }
}
