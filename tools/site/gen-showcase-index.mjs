#!/usr/bin/env node
// Generate the gallery and individual editorial guides from the current playable inventory.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { withCaptureVersions, withSocialCard } from "./social-cards.mjs";
import { gameGuidePath } from "./game-guide.mjs";
import { inspectAppTechContext } from "./game-tech-context.mjs";
import { siteFooter, siteHead, siteNav } from "./site-chrome.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (file) => readFileSync(join(root, file), "utf8");
const inventory = JSON.parse(read("docs/workflows/game-inventory.json"));
const catalog = JSON.parse(read("tools/site/games.catalog.json"));
const live = new Set(inventory.games.filter((game) => game.status === "live").map((game) => game.appFolder));
const games = catalog.games.filter((game) => live.has(game.appFolder));
if (games.length !== inventory.liveGameCount) throw new Error("Gallery and live game counts differ");
const check = process.argv.includes("--check");
const scaffoldVersion = JSON.parse(read("packages/create-aura3d/package.json")).version;
const origin = (process.env.AURA3D_SITE_URL ?? "https://auraone.ai/aura3d").replace(/\/+$/, "");
const gallery = "/apps/showcase-index/";
const esc = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const unescapeHtml = (s) => s.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&amp;", "&");
const capture = (g) => `/previews/showcase-index/${g.previewSlug}`;

const THEME = "#070a0c"; // --bg on the stage surface (marketing/public/site-chrome.css)
const nav = siteNav({ surface: "stage", current: "games", main: "#main" });
const footer = siteFooter({ surface: "stage" });
const guest = games.find((g) => g.appFolder === "showcase-super-dario");
if (!guest) throw new Error("Missing Super Dario in the live gallery inventory");
const sourceUrl = (g) => g === guest
  ? "https://github.com/ChetasLua/super-mario-realism"
  : `https://github.com/auraoneai/aura3d/blob/main/${g.guide.source}`;
const playIcon = '<svg class="icon-play" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path d="M2.5 1.2v9.6L10.6 6z" fill="currentColor"/></svg>';

// One capture ships as 720w and 1440w. "sizes" names the slot the layout gives the image (see editorial.css).
const SIZES = {
  hero: "(min-width: 1360px) 1280px, 100vw",
  feature: "(min-width: 800px) min(48vw, 628px), 100vw",
  lead: "(min-width: 1000px) min(66vw, 848px), 100vw",
  half: "(min-width: 1000px) min(48vw, 632px), (min-width: 700px) 48vw, 100vw",
  third: "(min-width: 1000px) min(32vw, 416px), (min-width: 700px) 48vw, 100vw",
  wide: "(min-width: 1360px) 1280px, 100vw",
  related: "(min-width: 760px) min(32vw, 416px), 132px",
};
function image(g, slot, { priority = false, decorative = false } = {}) {
  const alt = decorative ? "" : `${esc(g.title)} gameplay screenshot, a browser game built with Aura3D`;
  return `<img src="${capture(g)}.webp" srcset="${capture(g)}.webp 720w, ${capture(g)}@2x.webp 1440w" sizes="${SIZES[slot]}" alt="${alt}" width="720" height="450" ${priority ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">`;
}

function write(relative, contents) {
  contents = withCaptureVersions(withSocialCard(contents));
  const file = join(root, relative);
  if (existsSync(file) && readFileSync(file, "utf8") === contents) return;
  if (check) throw new Error(`Stale ${relative}. Run node tools/site/gen-showcase-index.mjs`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, contents);
}

// Search results show 120 to 155 characters. Build the guide description from the catalogue summary, then add the
// fixed "built with Aura3D" clause so every guide carries one full, page-specific sentence pair.
function guideDescription(g) {
  const genre = catalog.genres[g.genre].toLowerCase();
  const tails = [
    ` A free ${genre} browser game built with Aura3D: play it, then read how it works.`,
    ` A ${genre} browser game built with Aura3D: play free, then read how it works.`,
    ` A ${genre} game built with Aura3D: play free and read how it works.`,
    ` A free ${genre} browser game built with Aura3D.`,
    ` A free browser game built with Aura3D.`,
  ];
  const fits = tails.map((t) => g.guide.summary + t).filter((text) => text.length <= 155);
  return fits[0] ?? g.guide.summary;
}

function guideFaq(g, tech, genre) {
  if (g === guest) return [
    ["How do I start a shift?", "Open Super Dario in a browser with WebGL 2. Select Start shift to begin at the aqueduct, or choose a worksite on the title screen to start there."],
    ["How do I reach the cargo hoist?", "Press F to fire at the amber winch. Then press W to walk onto the deck behind the main path. Press S to return to the foreground."],
    ["How can I play on a phone?", "Turn your phone sideways. Use Far and Near to move between paths. Slide up on Run to jump and tap a target to aim."],
    ["How do I fight Krag Ironjaw?", "Watch the dragon’s mouth for the next breath of fire. Aim at a blue valve and fire as Krag passes underneath."],
    ["Who made Super Dario?", "ChetasLua created Super Dario — The Crown Conduit as an unofficial fan game. This guest edition uses Aura3D for rendering."],
  ];
  const topCapNames = tech.capabilities.slice(0, 3).map((c) => c.name.toLowerCase()).join(", ");
  const otherMod = tech.keyModules.find((m) => m.path !== g.guide.source)?.path;
  const sourceMention = otherMod ? `${g.guide.source} and ${otherMod}` : g.guide.source;
  return [
    [`How do I play ${g.title} in the browser?`, `Open ${origin}${g.url} in any desktop or mobile browser supporting WebGPU or WebGL2. ${tech.controlsSummary}`],
    [`What makes ${g.title} different from other ${genre.toLowerCase()} demos?`, `${unescapeHtml(g.text)} ${g.guide.summary}`],
    [`Which Aura3D engine features power ${g.title}?`, `${g.title} runs on Aura3D ${scaffoldVersion}'s standalone WebGPU/WebGL2 renderer across ${tech.moduleCount} TypeScript modules (${tech.totalLines.toLocaleString("en-US")} lines), using ${topCapNames || "Aura3D's declarative scene and simulation APIs"}.`],
    [`Does ${g.title} support hands-free ?autoplay=1 verification?`, `Yes. Append ?autoplay=1 to ${origin}${g.url} and the built-in AI driver plays through a run automatically—useful both as a live browser demo and for deterministic headless Chrome CI regression tests.`],
    [`Where is the TypeScript source code for ${g.title}?`, `All ${tech.moduleCount} modules live in the MIT-licensed Aura3D repository on GitHub, starting with ${sourceMention}.`],
  ];
}

// The frame loop most Aura3D games share (method, not a capture). Real text, so it stays legible at 390px.
const loopSteps = [["Input", "keys, touch, pad"], ["Simulation", "fixed 1/60 s step"], ["Render", "Aura3D scene"], ["HUD", "score and state"]];
const loopDiagram = (g) => `<figure class="loop-figure"><ol aria-label="How a frame of ${esc(g.title)} runs: input, fixed simulation step, render, HUD">${loopSteps.map(([name, note]) => `<li><strong>${name}</strong><span>${note}</span></li>`).join("")}</ol>
<figcaption>Illustrative method: the loop most Aura3D games share. The game’s own rules live in the simulation step.</figcaption></figure>`;

function guide(g) {
  const { summary, heading, detail, source } = g.guide;
  for (const file of [source, `marketing/public${capture(g)}.webp`, `marketing/public${capture(g)}@2x.webp`]) {
    if (!existsSync(join(root, file))) throw new Error(`Missing ${file} for ${g.title}`);
  }
  const title = `${g.title} | Making the Aura3D game`;
  const url = origin + gameGuidePath(g);
  const description = guideDescription(g);
  const genre = catalog.genres[g.genre];
  const tech = g === guest ? {
    controlsSummary: "Use A and D to move, W and S to change depth, Shift to run and Space to jump. Press F to fire, P to pause and F2 to open the Workshop.",
  } : inspectAppTechContext(root, { appFolder: g.appFolder, title: g.title, genre: g.genre, featuredSource: source });
  const faq = guideFaq(g, tech, genre);
  const related = games.filter((o) => o.genre === g.genre && o !== g).slice(0, 3);
  const record = { "@context": "https://schema.org", "@type": "WebPage", "@id": `${url}#webpage`, name: title, url, description,
    publisher: { "@id": `${origin}/#organization` },
    image: origin + capture(g) + "@2x.webp", about: { "@type": "VideoGame", "@id": `${origin}${g.url}#game`, name: g.title, url: origin + g.url, genre, gamePlatform: "Web browser", isAccessibleForFree: true } };
  const faqRecord = { "@context": "https://schema.org", "@type": "FAQPage", "@id": `${url}#faq`, mainEntity: faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) };
  const starter = g.genre === "racing" ? "racing-starter" : "mini-game";
  const starterIntro = g.genre === "racing" ? "Start with a car, a chase camera and a circuit with working checkpoints." : "Start with a playable platformer, keyboard controls and a scoring loop.";
  const code = `npx create-aura3d@${scaffoldVersion} my-game --template ${starter}\ncd my-game\nnpm install\nnpm run dev`;
  return `<!doctype html>
<html lang="en" data-surface="stage"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="robots" content="index, follow, max-image-preview:large">
<link rel="canonical" href="${url}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Aura3D">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${url}"><meta property="og:image" content="${record.image}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}"><meta name="twitter:image" content="${record.image}">
<meta name="theme-color" content="${THEME}">
<link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/fonts/local.css">
${siteHead()}
<link rel="stylesheet" href="/games/editorial.css">
<script type="application/ld+json">${JSON.stringify(record).replaceAll("<","\\u003c")}</script>
<script type="application/ld+json">${JSON.stringify(faqRecord).replaceAll("<","\\u003c")}</script></head>
<body>${nav}<main id="main">
  <header class="hero guide-hero wrap"><div class="hero-copy">
    <nav class="crumbs" aria-label="Breadcrumb"><a href="${gallery}">Games</a><span aria-hidden="true">/</span><a class="genre-link" href="${gallery}#genre-${g.genre}">${esc(genre)}</a></nav>
    <h1>${esc(g.title)}</h1><p class="lede">${esc(summary)}</p>
    <div class="actions"><a class="primary" href="${g.url}" data-cta="guide-play-hero">${playIcon}Play ${esc(g.title)}</a><a class="secondary" href="#behind">How it works</a></div>
  </div><a class="hero-frame" href="${g.url}" tabindex="-1" aria-label="Play ${esc(g.title)}">${image(g, "hero", { priority: true })}</a></header>
  <section class="guide-section guide-about wrap" aria-labelledby="about-title"><div><h2 id="about-title">What is ${esc(g.title)}?</h2><p class="answer">${esc(unescapeHtml(g.text))}</p></div>
    <dl class="guide-facts"><div><dt>Genre</dt><dd><a href="${gallery}#genre-${g.genre}">${esc(genre)}</a></dd></div><div><dt>Platform</dt><dd>Web browser, desktop and mobile</dd></div><div><dt>Price</dt><dd>Free to play</dd></div><div><dt>Engine</dt><dd><a href="/docs/">Aura3D ${g === guest ? "· WebGL 2" : esc(scaffoldVersion)}</a></dd></div>${g === guest ? `<div><dt>Original fan game</dt><dd><a href="${sourceUrl(g)}">ChetasLua</a></dd></div>` : `<div><dt>Hands-free demo</dt><dd><a href="${g.url}?autoplay=1" rel="nofollow">${esc(g.url)}?autoplay=1</a></dd></div>`}</dl></section>
  <section class="guide-section guide-how wrap" id="behind" aria-labelledby="how-title"><div class="guide-how-copy"><h2 id="how-title">${esc(heading)}</h2><p>${esc(detail)}</p>
    <p class="guide-controls">${g === guest ? "" : "<strong>Controls &amp; modes:</strong> "}${esc(tech.controlsSummary)}</p>
    <p class="source">${g === guest ? `<a class="source-link" href="${sourceUrl(g)}">Original game by ChetasLua ↗</a><a class="text-link" href="${g.url}LEGAL.md">Rights and credits</a>` : `<a class="source-link" href="${sourceUrl(g)}">Read the implementation <span aria-hidden="true">↗</span></a><code class="source-path">${esc(source)}</code>`}</p></div>${loopDiagram(g)}</section>
  ${g === guest ? `<section class="guide-section guide-tech wrap" id="architecture" aria-labelledby="tech-title">
    <div class="guide-tech-head"><h2 id="tech-title">Inside the Aura3D edition</h2><p>The original game controls Dario’s movement, collisions and enemies. Aura3D draws the scene from the game’s camera.</p></div>
    <div class="guide-tech-grid">
      <div><h3>Across the aqueduct</h3><p>Aura3D draws repeated meshes in groups. Each clump of grass can have its own position, scale and color while sharing the same geometry.</p></div>
      <div><h3>From the viaduct to the foundry</h3><p>Roughness maps control how the wet paving catches torchlight. In the foundry, glowing surfaces and bloom give the furnaces a bright edge.</p></div>
    </div>
  </section>` : `<section class="guide-section guide-tech wrap" id="architecture" aria-labelledby="tech-title">
    <div class="guide-tech-head"><h2 id="tech-title">Inside the ${tech.moduleCount}-file build</h2><p>Engine systems and source files behind ${esc(g.title)} on Aura3D ${esc(scaffoldVersion)}.</p></div>
    <div class="guide-tech-grid">
      <div class="guide-subsystems"><h3>Aura3D systems used</h3><ul>${tech.capabilities.slice(0, 4).map((c) => `<li><a class="text-link" href="${esc(c.docHref)}"><strong>${esc(c.name)}</strong></a><p>${esc(c.description)}</p></li>`).join("")}</ul></div>
      <div class="guide-modules"><h3>Source modules</h3><ul>${tech.keyModules.slice(0, 4).map((m) => `<li><a href="https://github.com/auraoneai/aura3d/blob/main/${esc(m.path)}" target="_blank" rel="noopener"><code>${esc(m.path)}</code></a><span>${esc(m.role)}</span></li>`).join("")}</ul></div>
    </div>
  </section>`}
  <section class="guide-build" aria-labelledby="build-title"><div class="wrap guide-build-inner"><div><h2 id="build-title">Build your own game</h2><p>${starterIntro} Run these commands, then open the address printed in your terminal.</p>
    <div class="actions"><a class="primary" href="/docs/agent-quickstart" data-cta="guide-quickstart">Open the quickstart</a><a class="text-link" href="/docs/templates">Explore the starter templates</a></div></div>
    <!--email_off--><pre tabindex="0" aria-label="Terminal commands"><code>${code}</code></pre><!--/email_off--></div></section>
  <section class="guide-section guide-faq wrap" aria-labelledby="faq-title"><h2 id="faq-title">Questions about ${esc(g.title)}</h2><div class="faq-list">${faq.map(([q, a]) => `<div><h3>${esc(q)}</h3><p>${esc(a)}</p></div>`).join("")}
    <p class="guide-next"><a class="primary" href="${g.url}" data-cta="guide-play-faq">${playIcon}Play ${esc(g.title)}</a><a class="text-link" href="/docs/build-a-browser-game-with-ai">Build a browser game with an AI agent</a></p></div></section>
  ${related.length ? `<section class="guide-section guide-related-games wrap" aria-labelledby="related-title"><h2 id="related-title">More ${esc(genre.toLowerCase())} games</h2><ul>${related.map((o) => `<li><span class="related-shot">${image(o, "related", { decorative: true })}</span><a href="${gameGuidePath(o)}">${esc(o.title)}</a><p>${esc(o.guide.summary)}</p></li>`).join("")}</ul></section>` : ""}
</main>${footer}</body></html>
`;
}

// Mosaic slots for one genre: the first capture leads at two-thirds width beside a stacked pair, the rest run in
// thirds, and a short last row is widened so no row ends in a gap.
function slots(count) {
  if (count < 3) return Array.from({ length: count }, () => (count === 1 ? "wide" : "half"));
  const out = Array.from({ length: count }, (_, i) => (i === 0 ? "lead" : "third"));
  const rest = count - 3;
  if (rest % 3 === 1 && rest < 4) out[count - 1] = "wide";
  else for (let i = count - (rest % 3 === 2 ? 2 : rest % 3 === 1 ? 4 : 0); i < count; i += 1) out[i] = "half";
  return out;
}

function card(g, slot) {
  const title = esc(g.title);
  return `<article class="game game--${slot}"><div class="game-shot"><a class="showcase-card is-game" href="${g.url}" data-preview="${g.previewSlug}" aria-label="Play ${title}"><figure class="showcase-card__media">${image(g, slot)}</figure><span class="play-chip" aria-hidden="true">${playIcon}Play</span></a><h3>${title}</h3></div>
  <p class="game-summary">${esc(g.guide.summary)}</p>
  <div class="card-actions"><a href="${gameGuidePath(g)}" aria-label="How ${title} was built">How it was built</a>${g === guest ? `<a href="${sourceUrl(g)}">Original by ChetasLua</a>` : `<a href="${sourceUrl(g)}" aria-label="Source code for ${title}">Source</a>`}</div></article>`;
}

const genres = Object.entries(catalog.genres).map(([key, label]) => ({ key, label, games: games.filter((g) => g.genre === key) }));
const chip = (href, key, label, count) => `<a class="genre-chip" href="${href}" data-genre="${key}">${esc(label)} <span class="num">${count}</span></a>`;
const sections = genres.map(({ key, label, games: list }) => {
  const slot = slots(list.length);
  return `<section class="genre-section wrap" id="genre-${key}" data-genre="${key}" aria-labelledby="title-${key}">
  <div class="genre-head"><h2 id="title-${key}">${esc(label)}</h2><p class="genre-count"><span class="num">${list.length}</span> games</p></div>
  <div class="games-library">${list.map((g, i) => card(g, slot[i])).join("\n")}</div>
</section>`;
}).join("\n");
const featured = games.find((g) => g.previewSlug === "top-tennis");
const body = `<body>${nav}<main id="main">
<header class="gallery-intro wrap"><h1>The games</h1><p class="lede">Play a featured game or explore the library by genre. Every game runs in your browser.</p></header>
<div class="featured-games wrap">
<section class="hero hero--feature" aria-labelledby="feature-super-dario"><div class="hero-copy">
  <p class="hero-kicker">Featured game · Platformer</p><h2 id="feature-super-dario">${esc(guest.title)}</h2><p class="lede">${esc(guest.guide.summary)}</p>
  <div class="actions"><a class="primary" href="${guest.url}" data-cta="gallery-play-super-dario">${playIcon}Play ${esc(guest.title)}</a><span class="feature-credit">Fan game by <a href="${sourceUrl(guest)}">ChetasLua</a></span></div>
</div><a class="hero-frame" href="${guest.url}" tabindex="-1" aria-label="Play ${esc(guest.title)}"><img src="${guest.url}poster.jpg" alt="Dario at the Sunlit Aqueduct" width="1440" height="810" fetchpriority="high" decoding="async"></a></section>
<section class="hero hero--feature" aria-labelledby="feature-title"><div class="hero-copy">
  <p class="hero-kicker">Featured game · Tennis</p><h2 id="feature-title">${esc(featured.title)}</h2><p class="lede">${esc(featured.guide.summary)}</p>
  <div class="actions"><a class="primary" href="${featured.url}" data-cta="gallery-play-featured">${playIcon}Play ${esc(featured.title)}</a><a class="secondary" href="${gameGuidePath(featured)}">Inside the game</a></div>
</div><a class="hero-frame" href="${featured.url}" tabindex="-1" aria-label="Play ${esc(featured.title)}">${image(featured, "feature", { priority: true })}</a></section>
</div>
<div class="library" id="games">
<nav class="genre-filter" aria-label="Game genres" data-genre-filter><div class="genre-filter-row">${chip("#games", "all", "All", games.length)}${genres.map(({ key, label, games: list }) => chip(`#genre-${key}`, key, label, list.length)).join("")}</div></nav>
<p class="sr-only" role="status" data-genre-status></p>
${sections}
</div></main>${footer}<script type="module" src="./src/main.ts"></script></body>
</html>
`;

// The gallery <head> is kept in place (tools/site/seo-meta-pass.mjs owns its metadata); only the surface, the
// browser chrome colour and the shared chrome assets are set here. Each step is idempotent.
function galleryHead(html) {
  const styles = '    <link rel="stylesheet" href="./src/styles.css">';
  const head = html.split(/<body[^>]*>/)[0]
    .replace(/<html\b[^>]*>/, '<html lang="en" data-surface="stage">')
    .replace(/<meta name="theme-color" content="[^"]*"\s*\/?>/, `<meta name="theme-color" content="${THEME}" />`)
    .replace(/[ \t]*<link rel="stylesheet" href="\/site-chrome\.css[^"]*"\s*\/?>\n/g, "")
    .replace(/[ \t]*<script src="\/site-chrome\.js[^"]*" defer><\/script>\n/g, "");
  if (!head.includes(styles) || !head.includes(`content="${THEME}"`)) throw new Error("Gallery head is missing its stylesheet link or theme-color meta");
  return head.replace(styles, siteHead().split("\n").map((line) => "    " + line).join("\n") + "\n" + styles);
}

const indexPath = "apps/showcase-index/index.html";
write(indexPath, galleryHead(read(indexPath)) + body);
for (const g of games) write(`marketing/public${gameGuidePath(g)}index.html`, guide(g));
console.log(`Gallery and ${games.length} game guides ${check ? "verified" : "synchronized"}.`);
