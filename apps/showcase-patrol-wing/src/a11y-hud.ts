/**
 * Patrol Wing accessible HUD layer (DOM is HUD/menus/a11y only, PRD §4 #14).
 *
 * The visible HUD is the kit `game.hud` (score, airspeed, mission, hull). This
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
  /** Show or fade the on-screen start key legend. */
  setLegendVisible(visible: boolean): void;
  readonly liveRegion: HTMLElement;
  dispose(): void;
}

export function createAccessibleHud(options: {
  readonly id: string;
  readonly title: string;
  readonly controls: readonly string[];
  /** Start legend columns: [keys, label]. */
  readonly legend?: readonly (readonly [readonly string[], string])[];
}): AccessibleHud {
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

  // Start legend: keyboard keys on screen from load until just after the
  // first take-off (fine pointers only; `data-a3g-keyhint` lets the touch
  // layer hide it). Built with text nodes, no innerHTML.
  const legend = document.createElement("aside");
  legend.id = `${options.id}-keys`;
  legend.setAttribute("aria-label", `${options.title} controls`);
  legend.setAttribute("data-a3g-keyhint", "");
  for (const [keys, label] of options.legend ?? []) {
    const cell = document.createElement("div");
    const keyRow = document.createElement("span");
    for (const key of keys) {
      const kbd = document.createElement("kbd");
      kbd.textContent = key;
      keyRow.append(kbd);
    }
    const caption = document.createElement("em");
    caption.textContent = label;
    cell.append(keyRow, caption);
    legend.append(cell);
  }
  document.body.append(legend);
  const legendStyle = document.createElement("style");
  legendStyle.textContent = `
#${options.id}-keys { display: none; }
@media (pointer: fine) { #${options.id}-keys:not(.a3g-hidden) { display: grid; } }
#${options.id}-keys {
  position: absolute; left: 16px; bottom: 16px; z-index: 6;
  grid-template-columns: repeat(3, auto); gap: 10px 16px; padding: 10px 14px;
  font: 600 12px/1.2 "A3G Neue Haas Grotesk Text", Arial, sans-serif; color: #efe9dc; letter-spacing: .04em;
  background: rgba(14, 18, 24, 0.62); border: 1px solid rgba(239, 233, 220, 0.18); border-radius: 10px;
  pointer-events: none; transition: opacity 500ms ease;
}
#${options.id}-keys[data-gone="true"] { opacity: 0; }
#${options.id}-keys div { display: grid; justify-items: center; gap: 6px; }
#${options.id}-keys span { display: flex; gap: 3px; }
#${options.id}-keys kbd { min-width: 22px; padding: 3px 6px; text-align: center; font: inherit; color: #14181f;
  background: #efe9dc; border-radius: 4px; box-shadow: 0 2px 0 rgba(0,0,0,.35); }
#${options.id}-keys em { font-style: normal; opacity: .8; text-transform: uppercase; font-size: 11px; }
`;
  document.head.append(legendStyle);

  let last = "";
  return {
    liveRegion: live,
    dispose() {
      for (const element of [live, style, help, legend, legendStyle]) element.remove();
    },
    setLegendVisible(visible) {
      const next = visible ? "false" : "true";
      if (legend.dataset.gone !== next) legend.dataset.gone = next;
    },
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
