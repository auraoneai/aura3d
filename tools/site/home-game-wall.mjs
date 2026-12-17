// Homepage game wall: one card per live game, rendered at build time from the catalog and the inventory.
// marketing/vite.config.ts replaces the {{GAME_WALL}} token in marketing/index.html with this markup.
import { gameGuidePath } from "./game-guide.mjs";

const escapeHtml = (value) => String(value)
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;")
  .replaceAll("'", "&#39;");

const SIZES = "(max-width: 600px) 46vw, (max-width: 1000px) 31vw, 304px";

function card(game, genreLabel) {
  const title = escapeHtml(game.title);
  const capture = "/previews/showcase-index/" + escapeHtml(game.previewSlug);
  return [
    '<article class="wall-card" data-genre="' + escapeHtml(game.genre) + '">',
    '  <div class="wall-shot">',
    '    <img src="' + capture + '.webp" srcset="' + capture + ".webp 720w, " + capture + '@2x.webp 1440w" sizes="' + SIZES + '" width="720" height="450" loading="lazy" decoding="async" alt="' + title + ' gameplay screenshot">',
    '    <div class="wall-scrim"><h3><a class="wall-play" href="' + escapeHtml(game.url) + '"><span class="visually-hidden">Play </span>' + title + "</a></h3><p>" + escapeHtml(genreLabel) + "</p></div>",
    "  </div>",
    '  <a class="wall-guide" href="' + escapeHtml(gameGuidePath(game)) + '">How it works<span class="visually-hidden">: ' + title + "</span></a>",
    "</article>",
  ].join("\n");
}

/**
 * Genre filter buttons for the wall: "All", then each catalog genre that has a live game, in catalog order.
 * @returns {string} one <button> per filter; main.ts reads data-wall-filter
 */
export function renderWallFilters({ inventory, catalog }) {
  const live = new Set(inventory.games.filter((game) => game.status === "live").map((game) => game.appFolder));
  const used = new Set(catalog.games.filter((game) => live.has(game.appFolder)).map((game) => game.genre));
  const button = (key, label, pressed) =>
    '<button type="button" data-wall-filter="' + escapeHtml(key) + '" aria-pressed="' + pressed + '">' + escapeHtml(label) + "</button>";
  return [button("all", "All", true), ...Object.entries(catalog.genres).filter(([key]) => used.has(key)).map(([key, label]) => button(key, label, false))].join("\n");
}

/**
 * Card list for the homepage game wall. Pure: the same inputs always give the same HTML.
 * @param {{ inventory: { liveGameCount: number, games: Array<{ appFolder: string, status: string }> },
 *           catalog: { genres: Record<string, string>, games: Array<{ appFolder: string, previewSlug: string, url: string, title: string, genre: string }> } }} input
 * @returns {string} one <article> per game whose inventory status is "live", in catalog order
 */
export function renderGameWall({ inventory, catalog }) {
  const live = new Set(inventory.games.filter((game) => game.status === "live").map((game) => game.appFolder));
  const games = catalog.games.filter((game) => live.has(game.appFolder));
  if (games.length !== inventory.liveGameCount) {
    throw new Error("home game wall: " + games.length + " live catalog games, inventory says " + inventory.liveGameCount);
  }
  return games.map((game) => {
    const genreLabel = catalog.genres[game.genre];
    if (!genreLabel) throw new Error('home game wall: "' + game.title + '" has unknown genre "' + game.genre + '"');
    return card(game, genreLabel);
  }).join("\n");
}
