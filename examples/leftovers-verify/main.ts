/**
 * Leftovers gap-closure verification route.
 *
 *   /examples/leftovers-verify/index.html?case=<id>&backend=webgl2|webgpu
 *
 * Case tables live in ./cases/*.ts (physics, options, labels, assets). The engine sets `data-aura3d-ready="true"` on <body>
 * after the first complete frame; a mount failure sets it to "error" with the message in `window.__LEFTOVERS__.error`.
 * `window.__LEFTOVERS__.probe` holds the case's post-ready probe result, `.live()` a per-frame probe, `.diagnostics()`
 * the app diagnostics.
 */
import { createAuraApp, type AuraCreateAppOptions } from "@aura3d/engine";
import type { LeftoverCaseTable } from "./cases/types";
import { PHYSICS_CASES } from "./cases/physics";
import { OPTIONS_CASES } from "./cases/options";
import { LABEL_CASES } from "./cases/labels";
import { ASSET_CASES } from "./cases/assets";

const CASES: LeftoverCaseTable = { ...PHYSICS_CASES, ...OPTIONS_CASES, ...LABEL_CASES, ...ASSET_CASES };

async function main(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const caseId = params.get("case") ?? Object.keys(CASES)[0]!;
  const backend = params.get("backend") === "webgpu" ? "webgpu" : "webgl2";
  const label = document.getElementById("label")!;
  const state: Record<string, unknown> = { caseId, backend, status: "mounting" };
  (window as unknown as { __LEFTOVERS__: unknown }).__LEFTOVERS__ = state;
  const fail = (message: string) => {
    state.status = "error";
    state.error = message;
    document.body.dataset.aura3dReady = "error";
    label.textContent = `${caseId} · ${message}`;
  };
  const build = CASES[caseId];
  if (!build) return fail(`unknown case "${caseId}" (expected one of ${Object.keys(CASES).join(", ")})`);
  try {
    const result = await build();
    const canvas = document.getElementById("stage") as HTMLCanvasElement;
    const app = createAuraApp(canvas, {
      ...result.appOptions,
      renderer: { ...(result.appOptions?.renderer ?? {}), backend, allowFallback: false },
      scene: result.scene
    } as AuraCreateAppOptions);
    label.textContent = `${caseId} · requested ${backend}`;
    state.diagnostics = () => app.diagnostics();
    if (result.live) state.live = result.live;
    await app.ready();
    state.backend = app.backend;
    if (result.afterReady) state.probe = await result.afterReady(app);
    state.status = "ready";
    label.textContent = `${caseId} · ${app.backend}`;
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
}

void main();
