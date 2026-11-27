// Accessibility mirror and controls help for this route (PRD §4.12).
// The kit `game.hud` owns every visible readout. This module adds two DOM
// pieces that never overlap it:
//  - a visually-hidden aria-live="polite" status mirror (clip-rect, not
//    display:none, so screen readers still read it);
//  - a controls legend that exists only on (pointer: fine), behind a small
//    "?" help toggle at the bottom-right safe area. The legend opens as a
//    help card only while toggled (H or the button) and closes on any key.
export interface RouteA11y {
  /** Update the screen-reader status line (only rewritten when it changes). */
  status(text: string): void;
}

export function installRouteA11y(options: { readonly id: string; readonly legend: string }): RouteA11y {
  const style = document.createElement("style");
  style.textContent = [
    `.${options.id}-sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap}`,
    `.${options.id}-help{display:none}`,
    `@media (pointer: fine){`,
    `.${options.id}-help{display:block;position:fixed;right:max(14px,env(safe-area-inset-right));bottom:max(14px,env(safe-area-inset-bottom));z-index:6}`,
    `.${options.id}-help button{width:28px;height:28px;border-radius:14px;border:1px solid rgba(255,255,255,0.35);background:rgba(7,9,13,0.6);color:#f5fbff;font:600 13px/1 system-ui,sans-serif;cursor:pointer}`,
    `.${options.id}-help [role=dialog]{position:absolute;right:0;bottom:36px;min-width:220px;max-width:280px;padding:8px 10px;border-radius:8px;background:rgba(7,9,13,0.82);color:#f5fbff;font:500 12px/1.4 system-ui,sans-serif}`,
    `}`
  ].join("");
  const sr = document.createElement("div");
  sr.className = `${options.id}-sr`;
  sr.setAttribute("role", "status");
  sr.setAttribute("aria-live", "polite");
  const help = document.createElement("div");
  help.className = `${options.id}-help`;
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "?";
  button.setAttribute("aria-label", "Show controls");
  button.setAttribute("aria-expanded", "false");
  const card = document.createElement("div");
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-label", "Controls");
  card.textContent = options.legend;
  card.hidden = true;
  const toggle = (open = card.hidden) => {
    card.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
  };
  button.addEventListener("click", () => toggle());
  window.addEventListener("keydown", (event) => {
    if (event.code === "KeyH") toggle();
    else if (!card.hidden && event.code !== "KeyH") toggle(false);
  });
  help.append(button, card);
  document.head.append(style);
  document.body.append(sr, help);
  let last = "";
  return {
    status(text: string): void {
      if (text === last) return;
      last = text;
      sr.textContent = text;
    }
  };
}
