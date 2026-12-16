#!/usr/bin/env node
// Generate the gallery and individual editorial guides from the current playable inventory.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { withSocialCard } from "./social-cards.mjs";
import { gameGuidePath } from "./game-guide.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (file) => readFileSync(join(root, file), "utf8");
const inventory = JSON.parse(read("docs/workflows/game-inventory.json"));
const catalog = JSON.parse(read("tools/site/games.catalog.json"));
const live = new Set(inventory.games.filter((game) => game.status === "live").map((game) => game.appFolder));
const games = catalog.games.filter((game) => live.has(game.appFolder));
if (games.length !== inventory.liveGameCount) throw new Error("Gallery and live game counts differ");
const check = process.argv.includes("--check");
const scaffoldVersion = JSON.parse(read("packages/create-aura3d/package.json")).version;
const origin = "https://aura3d.auraone.ai";
const gallery = "/apps/showcase-index/";
const esc = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const unescapeHtml = (s) => s.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&amp;", "&");
const capture = (g) => `/previews/showcase-index/${g.previewSlug}`;
const image = (g, priority = false) => `<img src="${capture(g)}.webp" srcset="${capture(g)}.webp 720w, ${capture(g)}@2x.webp 1440w" sizes="${priority ? "(max-width: 800px) 100vw, 68vw" : "(max-width: 640px) 94vw, (max-width: 980px) 46vw, 31vw"}" alt="${esc(g.title)} gameplay screenshot, a browser game built with Aura3D" width="720" height="450" ${priority ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">`;
const nav = `<a class="skip" href="#main">Skip to content</a>
<nav class="nav" aria-label="Primary"><div class="wrap nav-inner">
  <a class="brand" href="/"><img src="/store-assets/brand/aura3d-logo.svg" alt="Aura3D" width="104" height="26"></a>
  <div class="nav-links"><a href="${gallery}">Games</a><a href="/docs/#examples">Examples</a><a href="/docs/">Docs</a></div>
  <a class="start" href="/docs/agent-quickstart">Start building</a>
</div></nav>`;
const footer = `<footer class="wrap footer"><a class="brand" href="/"><img src="/store-assets/brand/aura3d-logo.svg" alt="Aura3D" width="104" height="26"></a><a href="${gallery}">Games</a><a href="/docs/">Documentation</a><a href="/docs/#editorial-transparency">Editorial Standards</a><a href="https://github.com/auraoneai/aura3d">GitHub</a><p class="footer-meta">Published by <a href="https://auraone.ai" target="_blank" rel="noopener">AuraOne, Inc.</a> · San Francisco, CA · <a href="mailto:support@auraone.ai">support@auraone.ai</a></p></footer>`;

function write(relative, contents) {
  contents = withSocialCard(contents);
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

function guideFaq(g) {
  return [
    [`How do I play ${g.title}?`, `Open ${origin}${g.url} in a desktop or mobile browser. There is nothing to install or sign up for; the game loads and runs in the page.`],
    [`Is ${g.title} free?`, `Yes. ${g.title} is free to play in the browser, and Aura3D, the engine it is built on, is MIT licensed on npm.`],
    [`Can the computer play ${g.title} for me?`, `Yes. Add ?autoplay=1 to the game URL and the game plays itself through a run. Every Aura3D showcase game ships this hands-free mode as a demo and a QA mode.`],
    [`What engine is ${g.title} built with?`, `Aura3D, a TypeScript engine for browser games and 3D apps with its own WebGPU and WebGL2 renderer. The implementation link above opens the game's own source.`],
    [`Can I see the source code?`, `Yes. The implementation link on this page opens the file that does the work described above, in the public Aura3D repository on GitHub.`],
  ];
}

// Illustrative flow (method, not a capture): player input → simulation step → render → HUD. Inline SVG keeps it crisp and CLS-free.
const loopDiagram = (g) => `<figure class="loop-figure"><svg viewBox="0 0 640 120" role="img" aria-labelledby="loop-${g.previewSlug}"><title id="loop-${g.previewSlug}">How a frame of ${esc(g.title)} runs: input, fixed simulation step, render, HUD</title>
<g fill="none" stroke="currentColor" stroke-width="1.5">${[0, 1, 2, 3].map((i) => `<rect x="${8 + i * 160}" y="30" width="136" height="60" rx="10"/>`).join("")}${[0, 1, 2].map((i) => `<path d="M${148 + i * 160} 60h20m-6-6 6 6-6 6"/>`).join("")}</g>
${[["Input", "keys, touch, pad"], ["Simulation", "fixed 1/60 s step"], ["Render", "Aura3D scene"], ["HUD", "score and state"]].map(([a, b], i) => `<text x="${76 + i * 160}" y="57" text-anchor="middle" class="t1">${a}</text><text x="${76 + i * 160}" y="76" text-anchor="middle" class="t2">${b}</text>`).join("")}
</svg><figcaption>Illustrative method: the loop most Aura3D games share. The game’s own rules live in the simulation step.</figcaption></figure>`;

function guide(g) {
  const { summary, heading, detail, source } = g.guide;
  for (const file of [source, `marketing/public${capture(g)}.webp`, `marketing/public${capture(g)}@2x.webp`]) {
    if (!existsSync(join(root, file))) throw new Error(`Missing ${file} for ${g.title}`);
  }
  const title = `${g.title} | Making the Aura3D game`;
  const url = origin + gameGuidePath(g);
  const description = guideDescription(g);
  const faq = guideFaq(g);
  const related = games.filter((o) => o.genre === g.genre && o !== g).slice(0, 3);
  const record = { "@context": "https://schema.org", "@type": "WebPage", "@id": `${url}#webpage`, name: title, url, description,
    publisher: { "@id": `${origin}/#organization` },
    image: origin + capture(g) + "@2x.webp", about: { "@type": "VideoGame", "@id": `${origin}${g.url}#game`, name: g.title, url: origin + g.url, genre: catalog.genres[g.genre], gamePlatform: "Web browser", isAccessibleForFree: true } };
  const faqRecord = { "@context": "https://schema.org", "@type": "FAQPage", "@id": `${url}#faq`, mainEntity: faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) };
  const starter = g.genre === "racing" ? "racing-starter" : "mini-game";
  const starterIntro = g.genre === "racing" ? "Start with a car, a chase camera and a circuit with working checkpoints." : "Start with a playable platformer, keyboard controls and a scoring loop.";
  const code = `npx create-aura3d@${scaffoldVersion} my-game --template ${starter}\ncd my-game\nnpm install\nnpm run dev`;
  return `<!doctype html>
<html lang="en"><head>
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
<link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/fonts/local.css"><link rel="stylesheet" href="/games/editorial.css">
<script type="application/ld+json">${JSON.stringify(record).replaceAll("<","\\u003c")}</script>
<script type="application/ld+json">${JSON.stringify(faqRecord).replaceAll("<","\\u003c")}</script></head>
<body>${nav}<main class="wrap" id="main">
  <header class="spotlight guide-hero"><div class="spot-copy">
    <a class="genre-link" href="${gallery}#genre-${g.genre}">${esc(catalog.genres[g.genre])}</a>
    <h1>${esc(g.title)}</h1><p class="lede">${esc(summary)}</p>
    <div class="actions"><a class="primary" href="${g.url}" data-cta="guide-play-hero">Play ${esc(g.title)}</a><a href="#behind">How it works</a></div>
  </div><a class="hero-frame" href="${g.url}" aria-label="Play ${esc(g.title)}">${image(g,true)}</a></header>
  <section class="guide-about" aria-labelledby="about-title"><div><h2 id="about-title">What is ${esc(g.title)}?</h2><p class="answer">${esc(unescapeHtml(g.text))}</p></div>
    <dl class="guide-facts"><div><dt>Genre</dt><dd><a href="${gallery}#genre-${g.genre}">${esc(catalog.genres[g.genre])}</a></dd></div><div><dt>Platform</dt><dd>Web browser, desktop and mobile</dd></div><div><dt>Price</dt><dd>Free to play</dd></div><div><dt>Engine</dt><dd><a href="/docs/">Aura3D ${esc(scaffoldVersion)}</a></dd></div><div><dt>Hands-free demo</dt><dd><a href="${g.url}?autoplay=1" rel="nofollow">${esc(g.url)}?autoplay=1</a></dd></div></dl></section>
  <div class="build-grid" id="behind">
    <section><h2>${esc(heading)}</h2><p>${esc(detail)}</p><a class="source-link" href="https://github.com/auraoneai/aura3d/blob/main/${source}">Read the implementation <span aria-hidden="true">↗</span></a>${loopDiagram(g)}</section>
    <section><h2>Build your own game</h2><p>${starterIntro} Run these commands, then open the address printed in your terminal.</p>
    <!--email_off--><pre tabindex="0" aria-label="Terminal commands"><code>${code}</code></pre><!--/email_off--><div class="actions"><a class="primary" href="/docs/agent-quickstart" data-cta="guide-quickstart">Open the quickstart</a><a href="/docs/templates">Explore the starter templates</a></div></section>
  </div>
  <section class="guide-faq" aria-labelledby="faq-title"><h2 id="faq-title">Questions about ${esc(g.title)}</h2><div class="faq-grid">${faq.map(([q, a]) => `<div><h3>${esc(q)}</h3><p>${esc(a)}</p></div>`).join("")}</div>
    <p class="guide-next"><a class="primary" href="${g.url}" data-cta="guide-play-faq">Play ${esc(g.title)}</a><a href="/docs/build-a-browser-game-with-ai">Build a browser game with an AI agent</a></p></section>
  ${related.length ? `<section class="guide-related-games" aria-labelledby="related-title"><h2 id="related-title">More ${esc(catalog.genres[g.genre].toLowerCase())} games</h2><ul>${related.map((o) => `<li><a href="${gameGuidePath(o)}">${esc(o.title)}</a><span>${esc(o.guide.summary)}</span></li>`).join("")}</ul></section>` : ""}
</main>${footer}</body></html>
`;
}

function card(g) {
  return `<article class="game"><a class="showcase-card is-game" href="${g.url}" data-preview="${g.previewSlug}" aria-label="Play ${esc(g.title)}"><figure class="showcase-card__media">${image(g)}<span class="play-icon" aria-hidden="true">▶</span></figure></a>
  <h3><a href="${gameGuidePath(g)}">${esc(g.title)}</a></h3><p>${esc(g.guide.summary)}</p>
  <div class="card-actions"><a href="${g.url}" aria-label="Play ${esc(g.title)}">Play game</a><a href="${gameGuidePath(g)}" aria-label="How ${esc(g.title)} was built">How it was built</a></div></article>`;
}

const genres = Object.entries(catalog.genres);
const sections = genres.map(([key, label]) => `<section class="genre-section" id="genre-${key}" aria-labelledby="title-${key}">
  <h2 id="title-${key}">${esc(label)}</h2><div class="games-library">${games.filter((g) => g.genre === key).map(card).join("\n")}</div>
</section>`).join("\n");
const featured = games.find((g) => g.previewSlug === "top-tennis");
const body = `<body>${nav}<main id="main" class="wrap">
<header class="gallery-intro"><h1>The games</h1><p class="lede">Pick a world, play a round, then open the code that makes it work. All ${games.length} run in your browser.</p></header>
<section class="spotlight gallery-feature" aria-label="Featured game"><a class="hero-frame" href="${featured.url}" aria-label="Play ${esc(featured.title)}">${image(featured,true)}</a>
  <div class="spot-copy"><span class="genre-link">Featured game</span><h2>${esc(featured.title)}</h2><p class="lede">${esc(featured.guide.summary)}</p>
  <div class="actions"><a class="primary" href="${featured.url}">Play Aura Slam</a><a href="${gameGuidePath(featured)}">Inside the game</a></div></div>
</section>
<div class="browse" id="games"><h2 id="games-title">Browse by genre</h2><nav aria-label="Game genres">${genres.map(([key,label]) => `<a href="#genre-${key}">${esc(label)}</a>`).join("")}</nav></div>
${sections}</main>${footer}<script type="module" src="./src/main.ts"></script></body>
</html>
`;
const indexPath = "apps/showcase-index/index.html";
const head = read(indexPath).split(/<body[^>]*>/)[0];
write(indexPath, head + body);
for (const g of games) write(`marketing/public${gameGuidePath(g)}index.html`, guide(g));
console.log(`Gallery and ${games.length} game guides ${check ? "verified" : "synchronized"}.`);
