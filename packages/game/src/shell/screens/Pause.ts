/** Pause menu (§7.2): default items resume/restart/settings/about/quit-to-title. */
import type { HudDocument } from "../../hud/dom.js";
import { createMenu, type MenuHandle, type MenuItemSpec } from "./menu.js";

export type PauseMenuItem = MenuItemSpec;

/**
 * The pause menu's built-in entries, in order: `resume`, `restart`, `settings`, `about` and `quit-to-title`.
 * Start from this list to add, drop or reorder entries.
 */
export const DEFAULT_PAUSE_ITEMS: readonly MenuItemSpec[] = [
  { id: "resume", label: "Resume", hint: "Esc" },
  { id: "restart", label: "Restart" },
  { id: "settings", label: "Settings" },
  { id: "about", label: "About" },
  { id: "quit-to-title", label: "Quit to title" }
];

/**
 * A pause menu titled "Paused" (or `title`). Activating an item calls its own `run` when it has one, otherwise
 * `onAction(id)`. Like every menu it is created hidden and unattached, and you forward keys to `keydown`.
 * @example
 * ```ts
 * import { createPauseMenu, DEFAULT_PAUSE_ITEMS, type HudDocument } from "@aura3d/engine/game";
 *
 * const pause = createPauseMenu(document as unknown as HudDocument, {
 *   items: DEFAULT_PAUSE_ITEMS.filter((item) => item.id !== "about"),
 *   onAction: (id) => { if (id === "resume") pause.hide(); else console.log(id); }
 * });
 * document.body.appendChild(pause.el as unknown as HTMLElement);
 * window.addEventListener("keydown", (ev) => pause.keydown(ev));
 * pause.show();
 * ```
 */
export function createPauseMenu(
  doc: HudDocument,
  opts: { items?: readonly MenuItemSpec[]; title?: string; onAction: (id: string) => void }
): MenuHandle {
  const items = (opts.items ?? DEFAULT_PAUSE_ITEMS).map((i) => ({
    ...i,
    run: () => {
      if (i.run) return i.run();
      opts.onAction(i.id);
    }
  }));
  return createMenu(doc, { id: "pause", title: opts.title ?? "Paused", items });
}
