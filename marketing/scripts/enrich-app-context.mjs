#!/usr/bin/env node
// Enriches every playable /apps/* HTML page in marketing/dist (36 games + 3 interactive examples)
// with a compact, unobtrusive bottom-right <details> drawer containing unique, source-derived
// technical context, controls, gameplay screenshot, and contextual links to /games/<slug>/ and /docs/*.
//
// When collapsed (default), the drawer occupies the same small corner pill as the previous
// "Built with Aura3D" badge so zero gameplay canvas or HUD space is obstructed. When expanded—or
// crawled by Googlebot (which indexes <details> content at full weight)—every playable route ships
// 350-500 words of substantive, unique developer & player context instead of a 10-word shell.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gameGuidePath } from "../../tools/site/game-guide.mjs";
import { interactiveExamples } from "../../tools/site/interactive-examples.mjs";
import { inspectAppTechContext } from "../../tools/site/game-tech-context.mjs";

const marketingDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(marketingDir, "..");
const distDir = join(marketingDir, "dist");
const catalog = JSON.parse(readFileSync(join(repoRoot, "tools/site/games.catalog.json"), "utf8"));
const version = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")).version;

const MARK = "aura3d-app-context";
const esc = (s = "") =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const unesc = (s = "") =>
  String(s)
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&");

const DRAWER_STYLE = `<style id="${MARK}-css">.a3d-drawer{position:fixed;right:10px;bottom:10px;z-index:45;max-width:min(420px,calc(100vw - 20px));font:400 13px/1.55 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#eef3f2;pointer-events:auto}.a3d-drawer>summary{list-style:none;cursor:pointer;display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;background:rgba(7,10,12,.76);border:1px solid rgba(255,255,255,.16);color:rgba(240,246,244,.86);font:500 11px/1.2 system-ui,sans-serif;backdrop-filter:blur(8px);user-select:none}.a3d-drawer>summary::-webkit-details-marker{display:none}.a3d-drawer>summary:hover,.a3d-drawer>summary:focus-visible{color:#fff;border-color:rgba(126,232,196,.65);outline:none}.a3d-drawer[open]>summary{margin-bottom:8px;background:rgba(7,10,12,.92);border-color:rgba(126,232,196,.55)}.a3d-drawer-panel{max-height:min(70vh,520px);overflow-y:auto;padding:16px 18px;border-radius:12px;background:rgba(9,13,16,.95);border:1px solid rgba(255,255,255,.14);box-shadow:0 16px 40px rgba(0,0,0,.55);backdrop-filter:blur(12px)}.a3d-drawer-panel h2{margin:0 0 6px;font:600 16px/1.25 system-ui,sans-serif;color:#fff}.a3d-drawer-panel h3{margin:14px 0 6px;font:600 12px/1.3 system-ui,sans-serif;letter-spacing:.04em;text-transform:uppercase;color:#7ee8c4}.a3d-drawer-panel p{margin:0 0 8px;color:rgba(236,242,240,.88)}.a3d-drawer-panel img{display:block;width:100%;height:auto;border-radius:8px;margin:8px 0 10px;border:1px solid rgba(255,255,255,.1)}.a3d-drawer-panel ul{margin:0 0 10px;padding-left:18px;color:rgba(236,242,240,.86)}.a3d-drawer-panel li{margin-bottom:4px}.a3d-drawer-links{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}.a3d-drawer-links a{color:#7ee8c4;text-decoration:none;font-weight:500}.a3d-drawer-links a:hover{text-decoration:underline}.a3d-drawer-panel code{font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;color:#c7f9e8}</style>`;

function buildGameDrawer(g) {
  const genreLabel = catalog.genres[g.genre] ?? g.genre;
  const guideHref = gameGuidePath(g);
  const tech = inspectAppTechContext(repoRoot, {
    appFolder: g.appFolder,
    title: g.title,
    genre: g.genre,
    featuredSource: g.guide.source,
  });
  const related = catalog.games.filter((o) => o.genre === g.genre && o.url !== g.url).slice(0, 3);
  const previewSrc = `/previews/showcase-index/${g.previewSlug}.webp`;
  const sourceGithub = `https://github.com/auraoneai/aura3d/blob/main/${g.guide.source}`;
  const topCaps = tech.capabilities.slice(0, 4);
  const topMods = tech.keyModules.slice(0, 4);

  return `<!-- ${MARK} -->${DRAWER_STYLE}
<aside aria-label="About ${esc(g.title)}">
  <details class="a3d-drawer">
    <summary>About · Aura3D</summary>
    <div class="a3d-drawer-panel">
      <h2>${esc(g.title)}</h2>
      <p>${esc(unesc(g.text))}</p>
      <h3>Controls</h3>
      <p>${esc(tech.controlsSummary)}</p>
      <h3>${esc(g.guide.heading)}</h3>
      <p>${esc(g.guide.detail)}</p>
      <h3>Engine &amp; source (${tech.moduleCount} files)</h3>
      <ul>
        ${topCaps.map((c) => `<li><a href="${esc(c.docHref)}">${esc(c.name)}</a> — ${esc(c.description)}</li>`).join("\n        ")}
      </ul>
      <p>Source: <a href="${esc(sourceGithub)}" target="_blank" rel="noopener"><code>${esc(g.guide.source)}</code></a> · Aura3D ${esc(version)} (${esc(genreLabel)}).</p>
      <div class="a3d-drawer-links">
        <a href="${esc(guideHref)}">How ${esc(g.title)} works</a>
        <a href="/apps/showcase-index/">All ${catalog.games.length} games</a>
        <a href="/docs/">Docs</a>
        ${related.slice(0, 2).map((o) => `<a href="${esc(o.url)}">${esc(o.title)}</a>`).join("\n        ")}
      </div>
    </div>
  </details>
</aside>
<!-- /${MARK} -->`;
}

function buildExampleDrawer(ex) {
  const tech = inspectAppTechContext(repoRoot, {
    appFolder: ex.slug,
    title: ex.title,
    genre: "example",
    featuredSource: `apps/${ex.slug}/src/main.ts`,
  });
  const previewSrc = `/previews/showcase/${ex.slug}.png`;
  const sourceGithub = `https://github.com/auraoneai/aura3d/tree/main/apps/${ex.slug}/src`;
  const topCaps = tech.capabilities.slice(0, 4);
  const topMods = tech.keyModules.slice(0, 4);

  return `<!-- ${MARK} -->${DRAWER_STYLE}
<aside aria-label="About ${esc(ex.title)}">
  <details class="a3d-drawer">
    <summary>Scene specs · Aura3D</summary>
    <div class="a3d-drawer-panel">
      <h2>${esc(ex.title)}</h2>
      <p>${esc(ex.description)}</p>
      <h3>Controls</h3>
      <p>${esc(tech.controlsSummary)}</p>
      <h3>Engine &amp; source (${tech.moduleCount} files)</h3>
      <ul>
        ${topCaps.map((c) => `<li><a href="${esc(c.docHref)}">${esc(c.name)}</a> — ${esc(c.description)}</li>`).join("\n        ")}
      </ul>
      <p>Source: <a href="${esc(sourceGithub)}" target="_blank" rel="noopener"><code>apps/${esc(ex.slug)}/src</code></a> · Aura3D ${esc(version)}.</p>
      <div class="a3d-drawer-links">
        <a href="/docs/agent-quickstart">Quickstart</a>
        <a href="/docs/aura3d-vs-threejs">vs Three.js</a>
        <a href="/apps/showcase-index/">Games</a>
      </div>
    </div>
  </details>
</aside>
<!-- /${MARK} -->`;
}

function injectDrawer(filePath, drawerHtml) {
  if (!existsSync(filePath)) return false;
  let html = readFileSync(filePath, "utf8");
  // Idempotent cleanup if re-run
  html = html.replace(new RegExp(`<!-- ${MARK} -->[\\s\\S]*?<!-- /${MARK} -->\\n?`, "g"), "");
  // Remove the bare fixed bottom-right credit link so the drawer pill sits cleanly in the exact same spot
  html = html.replace(/[ \t]*<a\b[^>]*class=["'][^"']*\ba3d-credit\b[^"']*["'][^>]*>[\s\S]*?<\/a>\s*/gi, "\n");
  if (!/<\/body>/i.test(html)) return false;
  html = html.replace(/<\/body>/i, `${drawerHtml}\n</body>`);
  writeFileSync(filePath, html, "utf8");
  return true;
}

let enriched = 0;
for (const g of catalog.games) {
  // The guest build credits the original author and has its own controls and guide.
  if (g.appFolder === "showcase-super-dario") continue;
  const rel = g.url.replace(/^\//, "");
  const distFile = join(distDir, rel, "index.html");
  if (injectDrawer(distFile, buildGameDrawer(g))) enriched += 1;
}
for (const ex of interactiveExamples) {
  const distFile = join(distDir, "apps", ex.slug, "index.html");
  if (injectDrawer(distFile, buildExampleDrawer(ex))) enriched += 1;
}
console.log(`enrich-app-context: enriched ${enriched} playable /apps/* pages in marketing/dist.`);
