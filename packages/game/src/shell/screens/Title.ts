/**
 * Title screen (§6.2): shows title/subtitle/prompt; the first key/tap/click is
 * the audio-unlock gesture and starts play (§6.3 lifecycle, iOS unlock).
 */
import type { HudDocument } from "../../hud/dom.js";
import { BaseScreen } from "./menu.js";

/**
 * Builds a hidden title layer with a heading, optional subtitle and image, and a prompt (default "Press any key /
 * tap to start"). While visible, a click or pointer press on it calls `onStart`; for keys, call its `keydown()` from
 * your own listener. It does not hide itself, and one tap raises both a pointer press and a click, so hide it in
 * `onStart` to be called once. Append `el`, then `show()`.
 * @example
 * ```ts
 * import { createTitleScreen, type HudDocument } from "@aura3d/engine/game";
 *
 * const title = createTitleScreen(document as unknown as HudDocument, {
 *   title: "Arena", subtitle: "Survive ten waves",
 *   onStart: () => { title.hide(); console.log("start the run"); }
 * });
 * document.body.appendChild(title.el as unknown as HTMLElement);
 * window.addEventListener("keydown", () => title.keydown());
 * title.show();
 * ```
 */
export function createTitleScreen(
  doc: HudDocument,
  opts: {
    title: string;
    subtitle?: string;
    prompt?: string;
    art?: string;
    onStart: () => void;
  }
) {
  const screen = new (class extends BaseScreen {
    constructor() {
      super(doc, "a3g-title");
      const panel = doc.createElement("div");
      panel.className = "a3g-title-panel";
      const h = doc.createElement("h1");
      h.className = "a3g-title-heading";
      h.textContent = opts.title;
      panel.appendChild(h);
      if (opts.subtitle) {
        const sub = doc.createElement("p");
        sub.className = "a3g-title-sub";
        sub.textContent = opts.subtitle;
        panel.appendChild(sub);
      }
      if (opts.art) {
        const img = doc.createElement("img");
        img.className = "a3g-title-art";
        img.setAttribute("src", opts.art);
        img.setAttribute("alt", "");
        panel.appendChild(img);
      }
      const prompt = doc.createElement("div");
      prompt.className = "a3g-title-prompt";
      prompt.textContent = opts.prompt ?? "Press any key / tap to start";
      panel.appendChild(prompt);
      this.el.appendChild(panel);

      const start = () => { if (this.visible) opts.onStart(); };
      this.el.addEventListener("click", start);
      this.el.addEventListener("pointerdown", start);
    }
    /** Route/window key hook: any key while visible starts the game. */
    keydown(): boolean {
      if (!this.visible) return false;
      opts.onStart();
      return true;
    }
  })();
  return screen;
}
