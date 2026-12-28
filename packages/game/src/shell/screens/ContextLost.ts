/** Context-lost screen (§6.2): "Recovering graphics…" + Reload after 3 s. */
import type { HudDocument } from "../../hud/dom.js";
import { BaseScreen } from "./menu.js";

/**
 * A dark full-screen layer shown while the graphics device is gone. Each `show()` hides the Reload button and
 * reveals it after `reloadAfterMs` (default 3000) unless `hide()` comes first; the button calls `onReload`.
 * `showRestored()` keeps the layer up with a Resume button that hides it and calls `onResume`.
 * Append `el` over the canvas. `wireContextLoss` builds and drives one for you.
 * @example
 * ```ts
 * import { createContextLostScreen, type HudDocument } from "@aura3d/engine/game";
 *
 * const screen = createContextLostScreen(document as unknown as HudDocument, {
 *   onReload: () => location.reload(), reloadAfterMs: 5000
 * });
 * document.body.appendChild(screen.el as unknown as HTMLElement);
 * const canvas = document.querySelector("canvas")!;
 * canvas.addEventListener("webglcontextlost", () => screen.show());
 * canvas.addEventListener("webglcontextrestored", () => screen.hide());
 * ```
 */
export function createContextLostScreen(
  doc: HudDocument,
  opts: { onReload?: () => void; onResume?: () => void; reloadAfterMs?: number; now?: () => number; setTimer?: (cb: () => void, ms: number) => { cancel(): void } }
) {
  const now = opts.now ?? (() => Date.now());
  const setTimer = opts.setTimer ?? ((cb: () => void, ms: number) => {
    const id = setTimeout(cb, ms);
    return { cancel: () => clearTimeout(id) };
  });
  let reloadTimer: { cancel(): void } | null = null;
  const heading = doc.createElement("h2");
  const description = doc.createElement("p");
  const describe = (restored: boolean): void => {
    heading.textContent = restored ? "Graphics restored" : "Recovering graphics…";
    description.textContent = restored ? "The game is paused." : "The graphics device was lost. Reconnecting…";
  };

  const screen = new (class extends BaseScreen {
    readonly reload = doc.createElement("button");
    readonly resume = doc.createElement("button");
    constructor() {
      super(doc, "a3g-context-lost");
      // Self-contained layout: full-bleed scrim over the canvas.
      Object.assign(this.el.style, {
        position: "absolute", inset: "0", zIndex: "50", alignItems: "center", justifyContent: "center",
        background: "rgba(6,8,12,0.82)", color: "#e8ecf4", font: "600 16px/1.4 system-ui, sans-serif", textAlign: "center"
      });
      const panel = doc.createElement("div");
      panel.className = "a3g-context-lost-panel";
      panel.appendChild(heading);
      description.className = "a3g-context-lost-desc";
      panel.appendChild(description);
      describe(false);
      this.reload.className = "a3g-reload a3g-hidden";
      this.reload.style.display = "none";
      this.reload.textContent = "Reload";
      this.reload.addEventListener("click", () => opts.onReload?.());
      panel.appendChild(this.reload);
      this.resume.className = "a3g-resume";
      this.resume.style.display = "none";
      this.resume.textContent = "Resume";
      this.resume.addEventListener("click", () => { this.hide(); opts.onResume?.(); });
      panel.appendChild(this.resume);
      this.el.appendChild(panel);
    }
    /** The device is back: offer Resume instead of Reload. */
    showRestored(): void {
      reloadTimer?.cancel();
      reloadTimer = null;
      describe(true);
      this.reload.style.display = "none";
      this.resume.style.display = "";
      (this.resume as { focus?(options?: { preventScroll?: boolean }): void }).focus?.({ preventScroll: true });
    }
    override show() {
      super.show();
      this.el.style.display = "flex";
      describe(false);
      this.resume.style.display = "none";
      this.reload.classList.add("a3g-hidden");
      this.reload.style.display = "none";
      reloadTimer?.cancel();
      reloadTimer = setTimer(() => {
        this.reload.classList.remove("a3g-hidden");
        this.reload.style.display = "";
      }, opts.reloadAfterMs ?? 3000);
    }
    override hide() {
      super.hide();
      reloadTimer?.cancel();
      reloadTimer = null;
    }
    override dispose() {
      reloadTimer?.cancel();
      super.dispose();
    }
  })();
  void now;
  return screen;
}
