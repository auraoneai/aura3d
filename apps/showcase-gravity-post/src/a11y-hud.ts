/**
 * Gravity Post accessible HUD layer (DOM is HUD/menus/a11y only, PRD §4 #14).
 *
 * The visible HUD is the kit `game.hud` (dispatch, contract, propellant, hulls, prompt). This
 * module adds the two things the kit does not:
 * - a visually hidden `aria-live="polite"` mirror of the run state for screen
 *   readers (clip-rect, never display:none, so it stays in the a11y tree);
 * - the controls legend, shown only on `(pointer: fine)` while paused, so
 *   coarse/mobile viewports never get a keyboard-only legend.
 */

const VISUALLY_HIDDEN = [
  "position:absolute",
  "width:1px",
  "height:1px",
  "margin:-1px",
  "padding:0",
  "overflow:hidden",
  "clip:rect(0 0 0 0)",
  "clip-path:inset(50%)",
  "white-space:nowrap",
  "border:0"
].join(";");

export interface AccessibleHud {
  /** Update the screen-reader mirror (only re-announced when the text changes). */
  announce(text: string): void;
  /** Show or hide the pause/help card. */
  setPaused(paused: boolean): void;
  readonly liveRegion: HTMLElement;
}

export function createAccessibleHud(options: { readonly id: string; readonly title: string; readonly controls: readonly string[] }): AccessibleHud {
  const live = document.createElement("div");
  live.id = `${options.id}-live`;
  live.setAttribute("role", "status");
  live.setAttribute("aria-live", "polite");
  live.style.cssText = VISUALLY_HIDDEN;
  document.body.append(live);

  const style = document.createElement("style");
  style.textContent = `
#${options.id}-help { display: none; }
@media (pointer: fine) {
  #${options.id}-help[data-open="true"] { display: block; }
}
#${options.id}-help {
  position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); z-index: 6;
  min-width: 260px; max-width: min(420px, 86vw); padding: 14px 18px;
  font: 600 13px/1.5 "A3G Neue Haas Grotesk Text", Arial, sans-serif; color: #f4efe3;
  background: rgba(12, 14, 20, 0.86); border: 1px solid rgba(255, 177, 77, 0.55); border-radius: 8px;
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.45); pointer-events: none;
}
#${options.id}-help h2 { margin: 0 0 6px; font-size: 15px; letter-spacing: .06em; text-transform: uppercase; color: #ffb14d; }
#${options.id}-help ul { margin: 0; padding-left: 18px; }
`;
  document.head.append(style);

  const help = document.createElement("aside");
  help.id = `${options.id}-help`;
  help.setAttribute("aria-label", `${options.title} paused — controls`);
  help.dataset.open = "false";
  const heading = document.createElement("h2");
  heading.textContent = `${options.title} — paused`;
  const list = document.createElement("ul");
  for (const line of options.controls) {
    const item = document.createElement("li");
    item.textContent = line;
    list.append(item);
  }
  help.append(heading, list);
  document.body.append(help);

  let last = "";
  return {
    liveRegion: live,
    announce(text) {
      if (text === last) return;
      last = text;
      live.textContent = text;
    },
    setPaused(paused) {
      help.dataset.open = paused ? "true" : "false";
    }
  };
}
