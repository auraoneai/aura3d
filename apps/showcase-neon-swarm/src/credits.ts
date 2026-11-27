// apps/showcase-neon-swarm/src/credits.ts — player-visible credits for third-party licensed assets.
// CC-BY-4.0 requires attribution where the work is used. Every CC-BY asset the route mounts has an entry here built
// from its aura.assets.json provenance (title, author, licence with link, source URL); the pause/help card (below)
// opens the list. tests/unit/neon-swarm/cc-by-credits.test.ts fails if src references a CC-BY asset with no entry.

export interface AssetCredit {
  /** aura.assets.json asset id. */
  readonly assetId: string;
  readonly title: string;
  readonly author: string;
  readonly license: string;
  readonly licenseName: string;
  readonly licenseUrl: string;
  readonly sourceUrl: string;
  /** Plain-text credit line (the same text the card renders, links spelled out). */
  readonly line: string;
}

function credit(c: Omit<AssetCredit, "line">): AssetCredit {
  return { ...c, line: `"${c.title}" by ${c.author}, licensed under ${c.licenseName} (${c.license}, ${c.licenseUrl}). Source: ${c.sourceUrl}` };
}

export const ASSET_CREDITS: readonly AssetCredit[] = [
  credit({
    assetId: "neonBarricadeProp",
    title: "Barricade",
    author: "Kyle Burton",
    license: "CC-BY-4.0",
    licenseName: "Creative Commons Attribution 4.0 International",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    sourceUrl: "https://sketchfab.com/3d-models/barricade-03ebcc6f5320400394f781a47388751b"
  })
];

/** Pure markup for the credits list (exported for the unit test; values are fixed literals, escaped anyway). */
export function creditsHtml(credits: readonly AssetCredit[] = ASSET_CREDITS): string {
  const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
  const items = credits.map((c) =>
    `<li data-asset="${esc(c.assetId)}" style="margin:0 0 10px">` +
      `<a href="${esc(c.sourceUrl)}" target="_blank" rel="noopener noreferrer" style="color:#7fe9ff">"${esc(c.title)}"</a>` +
      ` by ${esc(c.author)}, licensed under ` +
      `<a href="${esc(c.licenseUrl)}" target="_blank" rel="noopener noreferrer" style="color:#7fe9ff">${esc(c.licenseName)} (${esc(c.license)})</a>.` +
      ` Source: <a href="${esc(c.sourceUrl)}" target="_blank" rel="noopener noreferrer" style="color:#7fe9ff">${esc(c.sourceUrl.replace(/^https:\/\//, ""))}</a>.` +
      ` Model changed: scaled and placed as an arena barricade.` +
    `</li>`
  ).join("");
  return `<ul style="list-style:none;margin:8px 0 0;padding:0;text-align:left">${items}</ul>` +
    `<p style="margin:8px 0 0;opacity:0.8">All other models, drones and sounds are original Aura3D work.</p>`;
}

export interface PauseCardSession {
  readonly paused: boolean;
  pause(reason: "user"): void;
  resume(): void;
  on(event: "pause" | "resume", fn: () => void): unknown;
}

/**
 * Pause/help card with a Credits view. Shown while the session is paused (P / Esc, or the on-screen pause button on
 * touch). DOM is menu/accessibility only (PRD §4.14). Readable at 390 px: 16 px text, 44 px buttons, safe-area aware.
 */
export function installPauseCard(session: PauseCardSession, doc: Document = document): { readonly el: HTMLElement; showCredits(): void } {
  const card = doc.createElement("div");
  card.id = "neon-swarm-pause";
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-modal", "false");
  card.setAttribute("aria-label", "Paused");
  card.style.cssText = [
    "position:fixed", "left:50%", "top:50%", "transform:translate(-50%,-50%)", "z-index:40", "display:none",
    "box-sizing:border-box", "width:min(440px, calc(100vw - 32px - env(safe-area-inset-left) - env(safe-area-inset-right)))",
    "max-height:calc(100vh - 48px - env(safe-area-inset-top) - env(safe-area-inset-bottom))", "overflow-y:auto",
    "font:500 16px/1.5 var(--aura-hud-font, system-ui, sans-serif)", "color:#f2fbff",
    "background:rgba(6,8,20,0.92)", "border:1px solid rgba(53,224,255,0.45)", "border-radius:10px", "padding:18px 20px",
    "text-align:center", "overflow-wrap:anywhere"
  ].join(";");
  const button = (label: string, id: string) =>
    `<button type="button" data-action="${id}" style="min-height:44px;min-width:44px;margin:6px;padding:8px 16px;font:600 15px/1 inherit;color:#06121a;background:#35e0ff;border:0;border-radius:6px;cursor:pointer">${label}</button>`;
  const fine = typeof window !== "undefined" && (window.matchMedia?.("(pointer: fine)").matches ?? true);
  const help = fine
    ? "WASD move, J fire, Space burst, Shift dash, R restart. P or Esc resumes."
    : "Left stick moves, right buttons fire and burst. Tap Resume to keep playing.";
  const main = `<div data-view="main"><strong style="letter-spacing:0.14em">PAUSED</strong>` +
    `<p style="margin:10px 0">Clear every wave, then burst through the 300-drone encirclement. ${help}</p>` +
    `${button("Resume", "resume")}${button("Credits", "credits")}</div>`;
  const credits = `<div data-view="credits" style="display:none"><strong style="letter-spacing:0.14em">CREDITS</strong>` +
    `${creditsHtml()}${button("Back", "back")}</div>`;
  card.innerHTML = main + credits;
  doc.body.append(card);

  // Touch has no P key: a small pause button in the top-centre safe area opens the same card.
  const pauseButton = doc.createElement("button");
  pauseButton.type = "button";
  pauseButton.id = "neon-swarm-pause-button";
  pauseButton.setAttribute("aria-label", "Pause and help");
  pauseButton.textContent = "II";
  pauseButton.style.cssText = [
    "position:fixed", "top:calc(8px + env(safe-area-inset-top))", "left:50%", "transform:translateX(-50%)", "z-index:39",
    "min-width:44px", "min-height:44px", "font:700 15px/1 system-ui, sans-serif", "color:#f2fbff",
    "background:rgba(6,8,20,0.7)", "border:1px solid rgba(53,224,255,0.45)", "border-radius:22px", "cursor:pointer",
    fine ? "display:none" : "display:block"
  ].join(";");
  doc.body.append(pauseButton);

  const view = (name: "main" | "credits") => {
    for (const el of Array.from(card.querySelectorAll<HTMLElement>("[data-view]"))) el.style.display = el.dataset.view === name ? "block" : "none";
    card.setAttribute("aria-label", name === "credits" ? "Credits" : "Paused");
  };
  const sync = () => {
    card.style.display = session.paused ? "block" : "none";
    if (!session.paused) view("main");
  };
  card.addEventListener("click", (ev) => {
    const action = (ev.target as HTMLElement | null)?.closest?.("[data-action]")?.getAttribute("data-action");
    if (action === "resume") session.resume();
    else if (action === "credits") view("credits");
    else if (action === "back") view("main");
  });
  pauseButton.addEventListener("click", () => { if (session.paused) session.resume(); else session.pause("user"); });
  session.on("pause", sync);
  session.on("resume", sync);
  sync();
  return { el: card, showCredits: () => view("credits") };
}
