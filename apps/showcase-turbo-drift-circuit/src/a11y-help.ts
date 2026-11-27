// Accessibility mirror, controls help and asset credits for this route
// (PRD §4.12). The kit `game.hud` owns every visible readout. This module
// adds DOM pieces that never overlap it:
//  - a visually-hidden aria-live="polite" status mirror (clip-rect, not
//    display:none, so screen readers still read it);
//  - a small "?" help toggle at the bottom-right safe area. On (pointer:
//    fine) the card shows the controls legend; on every device it carries a
//    "Credits" button that opens the credits panel (src/credits.ts).
//    On touch the toggle sits above the steer-pedals cluster so it stays
//    reachable, and the panel is a centred, scrollable sheet sized to the
//    viewport. The card opens while toggled (H or the button) and closes on
//    any other key; the credits panel closes on Close, Escape or H.
import { ROUTE_CREDITS, type RouteCredit } from "./credits";

export interface RouteA11y {
  /** Update the screen-reader status line (only rewritten when it changes). */
  status(text: string): void;
}

function link(href: string, text: string): HTMLAnchorElement {
  const a = document.createElement("a");
  a.href = href;
  a.textContent = text;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}

function creditItem(credit: RouteCredit): HTMLLIElement {
  const li = document.createElement("li");
  const work = document.createElement("strong");
  work.textContent = credit.work;
  li.append(work, " by ");
  li.append(credit.author, ", ", link(credit.licenseUrl, credit.licenseName), ". Source: ", link(credit.sourceUrl, credit.sourceUrl), ".");
  return li;
}

export function installRouteA11y(options: { readonly id: string; readonly legend: string }): RouteA11y {
  const id = options.id;
  const style = document.createElement("style");
  style.textContent = [
    `.${id}-sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap}`,
    `.${id}-help{position:fixed;right:max(14px,env(safe-area-inset-right));bottom:max(14px,env(safe-area-inset-bottom));z-index:6}`,
    `.${id}-help>button{width:28px;height:28px;border-radius:14px;border:1px solid rgba(255,255,255,0.35);background:rgba(7,9,13,0.6);color:#f5fbff;font:600 13px/1 system-ui,sans-serif;cursor:pointer}`,
    `.${id}-help [role=dialog]{position:absolute;right:0;bottom:36px;min-width:160px;max-width:280px;padding:8px 10px;border-radius:8px;background:rgba(7,9,13,0.86);color:#f5fbff;font:500 12px/1.4 system-ui,sans-serif}`,
    `.${id}-help [role=dialog] button{padding:4px 10px;border-radius:6px;border:1px solid rgba(255,255,255,0.35);background:transparent;color:#f5fbff;font:600 12px/1.2 system-ui,sans-serif;cursor:pointer}`,
    `.${id}-legend{display:none;margin:0 0 6px}`,
    `.${id}-credits{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:7;box-sizing:border-box;width:min(92vw,460px);max-height:min(80vh,560px);overflow:auto;padding:14px 16px;border-radius:10px;background:rgba(7,9,13,0.94);color:#f5fbff;font:500 14px/1.5 system-ui,sans-serif;overflow-wrap:anywhere}`,
    `.${id}-credits[hidden]{display:none}`,
    `.${id}-credits h2{margin:0 0 8px;font:700 16px/1.3 system-ui,sans-serif}`,
    `.${id}-credits ul{margin:0 0 10px;padding-left:18px}`,
    `.${id}-credits a{color:#ffc27a}`,
    `.${id}-credits button{min-height:36px;padding:6px 14px;border-radius:8px;border:1px solid rgba(255,255,255,0.4);background:transparent;color:#f5fbff;font:600 14px/1 system-ui,sans-serif;cursor:pointer}`,
    `@media (pointer: fine){.${id}-legend{display:block}}`,
    // Touch: lift the toggle above the steer-pedals cluster in the bottom-right corner.
    `@media (pointer: coarse){.${id}-help{bottom:calc(max(14px,env(safe-area-inset-bottom)) + 210px)}.${id}-help>button{width:36px;height:36px;border-radius:18px;font-size:15px}.${id}-help [role=dialog]{bottom:44px}.${id}-help [role=dialog] button{min-height:36px;font-size:14px}}`
  ].join("");
  const sr = document.createElement("div");
  sr.className = `${id}-sr`;
  sr.setAttribute("role", "status");
  sr.setAttribute("aria-live", "polite");
  const help = document.createElement("div");
  help.className = `${id}-help`;
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "?";
  button.setAttribute("aria-label", "Show controls and credits");
  button.setAttribute("aria-expanded", "false");
  const card = document.createElement("div");
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-label", "Controls and credits");
  const legend = document.createElement("p");
  legend.className = `${id}-legend`;
  legend.textContent = options.legend;
  const creditsButton = document.createElement("button");
  creditsButton.type = "button";
  creditsButton.textContent = "Credits";
  card.append(legend, creditsButton);
  card.hidden = true;

  const credits = document.createElement("section");
  credits.className = `${id}-credits`;
  credits.setAttribute("role", "dialog");
  credits.setAttribute("aria-modal", "true");
  credits.setAttribute("aria-labelledby", `${id}-credits-title`);
  const heading = document.createElement("h2");
  heading.id = `${id}-credits-title`;
  heading.textContent = "Credits";
  const list = document.createElement("ul");
  list.append(...ROUTE_CREDITS.map(creditItem));
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "Close";
  credits.append(heading, list, close);
  credits.hidden = true;

  const toggle = (open = card.hidden) => {
    card.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
  };
  const showCredits = (open: boolean) => {
    credits.hidden = !open;
    if (open) {
      toggle(false);
      close.focus();
    } else button.focus();
  };
  button.addEventListener("click", () => toggle());
  creditsButton.addEventListener("click", () => showCredits(true));
  close.addEventListener("click", () => showCredits(false));
  window.addEventListener("keydown", (event) => {
    if (!credits.hidden) {
      if (event.code === "Escape" || event.code === "KeyH") showCredits(false);
      return;
    }
    if (event.code === "KeyH") toggle();
    // Tab/Enter/Space reach and press the Credits button without closing the card.
    else if (!card.hidden && event.code !== "Tab" && event.code !== "Enter" && event.code !== "Space") toggle(false);
  });
  help.append(button, card);
  document.head.append(style);
  document.body.append(sr, help, credits);
  let last = "";
  return {
    status(text: string): void {
      if (text === last) return;
      last = text;
      sr.textContent = text;
    }
  };
}
