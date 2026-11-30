import type { AuraDiagnostics } from "../agent-api/nodes/types.js";
import type { AuraApp } from "../agent-api/nodes/types/runtime.js";

/**
 * Handle of the on-page diagnostics box made by `createAuraDiagnosticsOverlay`. The caller owns it: call `dispose()`
 * when the app goes away.
 */
export interface AuraDiagnosticsOverlay {
  /** The `<section class="aura-diagnostics-overlay">` appended to the host. */
  readonly element: HTMLElement;
  /**
   * Rewrites the box from the given diagnostics, or from a fresh `app.diagnostics()` when called with no argument.
   */
  update(diagnostics?: AuraDiagnostics): void;
  /** Removes the element from the page. The app itself is not touched. */
  dispose(): void;
}

/**
 * Appends a small monospace box to `host` (default `document.body`) that lists the backend, FPS, draw calls, render
 * size, asset count and error count of `app`. It is filled once on creation and does not refresh on its own: call
 * `update()` from a timer or your frame callback. The box is absolutely positioned at the bottom right, so give a
 * custom host `position: relative`. Needs a DOM.
 *
 * @example
 * import { createAuraApp, scene } from "@aura3d/engine";
 * import { createAuraDiagnosticsOverlay } from "@aura3d/engine/devtools";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
 * const overlay = createAuraDiagnosticsOverlay(app);
 * const timer = setInterval(() => overlay.update(), 500);
 * window.addEventListener("pagehide", () => {
 *   clearInterval(timer);
 *   overlay.dispose();
 * });
 */
export function createAuraDiagnosticsOverlay(app: AuraApp, host: HTMLElement = document.body): AuraDiagnosticsOverlay {
  const element = document.createElement("section");
  element.className = "aura-diagnostics-overlay";
  element.setAttribute("aria-label", "Aura3D diagnostics");
  element.style.cssText = [
    "position:absolute",
    "right:12px",
    "bottom:12px",
    "z-index:20",
    "font:12px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace",
    "background:rgba(7,11,18,0.86)",
    "color:#f4f7fb",
    "border:1px solid rgba(150,180,220,0.35)",
    "border-radius:8px",
    "padding:10px 12px",
    "min-width:220px"
  ].join(";");
  host.append(element);
  const overlay: AuraDiagnosticsOverlay = {
    element,
    update(diagnostics = app.diagnostics()) {
      element.innerHTML = [
        "<strong>Aura3D diagnostics</strong>",
        `<div>backend: ${escapeHtml(diagnostics.backend)}</div>`,
        `<div>fps: ${diagnostics.fps}</div>`,
        `<div>draw calls: ${diagnostics.drawCalls}</div>`,
        `<div>render size: ${diagnostics.renderSize[0]} x ${diagnostics.renderSize[1]}</div>`,
        `<div>assets: ${diagnostics.assets.length}</div>`,
        diagnostics.errors.length ? `<div>errors: ${diagnostics.errors.length}</div>` : ""
      ].join("");
    },
    dispose() {
      element.remove();
    }
  };
  overlay.update();
  return overlay;
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
