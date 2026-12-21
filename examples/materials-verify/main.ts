/**
 * GPU verification route for the materials lane (gap rows 14-17): `?case=<id>&backend=webgl2|webgpu`.
 * Cases live in ./cases.ts (physical extensions, deferred path) and ./tslCases.ts (TSL node materials).
 *
 * Sets `data-aura3d-ready="true"` on <body> after the first complete frame that follows `app.ready()` (or
 * `data-aura3d-ready="error"`), then `window.__MATERIALS_VERIFY__` = { case, backend, drawingPath, transmission,
 * errors, warnings }.
 */
import { createAuraApp, type AuraApp } from "@aura3d/engine";
import { EXTENSION_CASES, type VerifyCase } from "./cases";
import { TSL_CASES } from "./tslCases";

type Backend = "webgl2" | "webgpu";

const CASES: readonly VerifyCase[] = [
  ...EXTENSION_CASES,
  ...TSL_CASES.map((entry) => ({ id: entry.id, note: entry.note, build: entry.mountScene ?? entry.build, ...(entry.setup ? { setup: entry.setup } : {}) }))
];

function readBackend(): Backend {
  return new URLSearchParams(location.search).get("backend") === "webgpu" ? "webgpu" : "webgl2";
}

function waitForFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}

async function main(): Promise<void> {
  const hud = document.querySelector<HTMLElement>("#hud")!;
  const canvas = document.querySelector<HTMLCanvasElement>("#stage")!;
  const id = new URLSearchParams(location.search).get("case") ?? CASES[0]!.id;
  const backend = readBackend();
  const entry = CASES.find((candidate) => candidate.id === id);
  if (!entry) {
    hud.textContent = `unknown case ${id}; cases: ${CASES.map((c) => c.id).join(", ")}`;
    document.body.dataset.aura3dReady = "error";
    return;
  }
  if (entry.renderer && backend !== "webgpu") {
    hud.textContent = `${entry.id} needs backend=webgpu`;
    document.body.dataset.aura3dReady = "error";
    return;
  }
  hud.textContent = `${entry.id} (${backend})\n${entry.note}`;
  let app: AuraApp | undefined;
  try {
    app = createAuraApp(canvas, {
      scene: entry.build(),
      renderer: { backend, allowFallback: false, ...(entry.renderer ?? {}) } as never,
      strict: true
    });
    await app.ready();
    entry.setup?.(app);
    await waitForFrame();
    await waitForFrame();
    const diagnostics = app.diagnostics() as { readonly errors?: readonly unknown[]; readonly warnings?: readonly string[] };
    const renderer = (app as unknown as Record<symbol, { drawingPathDiagnostics?: unknown; transmissionDiagnostics?(): unknown } | undefined>)[Symbol.for("a3d.prd01.renderer")];
    (window as unknown as { __MATERIALS_VERIFY__?: unknown }).__MATERIALS_VERIFY__ = {
      case: entry.id, backend,
      drawingPath: renderer?.drawingPathDiagnostics ?? null,
      transmission: renderer?.transmissionDiagnostics?.() ?? null,
      errors: (diagnostics.errors ?? []).map(String),
      warnings: (diagnostics.warnings ?? []).filter((warning) => !/interactions/.test(warning))
    };
    document.body.dataset.aura3dReady = "true";
  } catch (error) {
    hud.textContent = `${entry.id} failed: ${String(error)}`;
    (window as unknown as { __MATERIALS_VERIFY__?: unknown }).__MATERIALS_VERIFY__ = { case: entry.id, backend, errors: [String(error)] };
    document.body.dataset.aura3dReady = "error";
  }
}

void main();
