#!/usr/bin/env node
// Generate the long-form docs guides (marketing/docs/<slug>.html) from tools/site/guide-pages.json.
// Each page ships one direct answer, key takeaways, question headings, a comparison table or diagram,
// visible FAQs (with matching FAQPage JSON-LD), unified #organization schema, offering-matched conversion CTAs,
// cited public sources and topical related links. Copy rules: docs/agents/claims-and-boundaries.md.
//   node tools/site/gen-guide-pages.mjs          (write)
//   node tools/site/gen-guide-pages.mjs --check  (fail when a page is stale)
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { withSocialCard } from "./social-cards.mjs";
import { faqPageNode, safeJsonLd, techArticleNode } from "../../marketing/scripts/seo-entity-graph.mjs";
import { resolveDocsConversion } from "../../marketing/scripts/conversion-config.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const check = process.argv.includes("--check");
const origin = "https://aura3d.auraone.ai";
const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
const inventory = JSON.parse(readFileSync(join(root, "docs/workflows/game-inventory.json"), "utf8"));
const { pages } = JSON.parse(readFileSync(join(root, "tools/site/guide-pages.json"), "utf8"));

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const formatIsoDate = (iso) => {
  const [y, m, d] = String(iso).split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
};
const esc = (s) => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const internalRel = (href) => (!/^https?:\/\//i.test(href) && (href.includes("?") || /\.glb(?:[?#]|$)/i.test(href)) ? ' rel="nofollow"' : "");
// Body copy is authored HTML; tokens keep counts and versions sourced (check-game-count.mjs, check-version.mjs).
const fill = (s) => String(s).replaceAll("{{VERSION}}", version).replaceAll("{{GAME_COUNT}}", String(inventory.liveGameCount));
const plain = (s) => fill(s).replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
const topics = [
  ["/docs/", "Guides"],
  ["/docs/agent-quickstart", "Quickstart"],
  ["/docs/templates", "Templates"],
  ["/docs/api", "API"],
  ["/docs/assets", "Assets"],
  ["/docs/deployment", "Deployment"],
  ["/docs/aura3d-vs-threejs", "vs. Three.js"],
  ["/docs/migrate-from-threejs", "Migrate"],
  ["/docs/agent-rules", "Agent setup"],
  ["/docs/evidence", "Evidence"],
  ["/docs/claims", "Capabilities"],
];

function section(block) {
  if (block.type === "table") {
    return `<div class="doc-table-wrap"><table class="doc-table" aria-label="${esc(block.caption)}"><thead><tr>${block.head.map((h) => `<th scope="col">${fill(h)}</th>`).join("")}</tr></thead><tbody>${block.rows.map((r) => `<tr>${r.map((c, i) => i === 0 ? `<th scope="row">${fill(c)}</th>` : `<td>${fill(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  }
  if (block.type === "flow") {
    const n = block.steps.length, w = 168, gap = 22, width = n * w + (n - 1) * gap;
    const boxes = block.steps.map(([a, b], i) => {
      const x = i * (w + gap);
      return `<rect x="${x + 1}" y="16" width="${w - 2}" height="74" rx="10"/>${i < n - 1 ? `<path d="M${x + w + 2} 53h${gap - 4}m-6-6 6 6-6 6"/>` : ""}<text x="${x + w / 2}" y="48" text-anchor="middle" class="t1" stroke="none" fill="currentColor">${esc(a)}</text><text x="${x + w / 2}" y="70" text-anchor="middle" class="t2" stroke="none">${esc(b)}</text>`;
    }).join("");
    return `<figure class="doc-figure"><svg viewBox="0 0 ${width} 106" role="img" aria-label="${esc(block.caption)}"><g fill="none" stroke="currentColor" stroke-width="1.5">${boxes}</g></svg><figcaption>${fill(block.caption)}</figcaption></figure>`;
  }
  if (block.type === "code") return `<pre class="code" tabindex="0"><code>${esc(fill(block.code))}</code></pre>`;
  if (block.type === "cta") return `<div class="doc-mid-cta"><p>${fill(block.text)}</p><a href="${esc(block.href)}"${internalRel(block.href)} data-cta="${esc(block.cta)}">${esc(block.label)}</a></div>`;
  if (block.type === "list") return `<${block.ordered ? "ol" : "ul"}>${block.items.map((i) => `<li>${fill(i)}</li>`).join("")}</${block.ordered ? "ol" : "ul"}>`;
  return `<p>${fill(block.html)}</p>`;
}

function render(page) {
  const url = `${origin}/docs/${page.slug}`;
  const description = plain(page.description);
  if (page.title.length < 25 || page.title.length > 60) throw new Error(`${page.slug}: title length ${page.title.length} not 25-60`);
  if (description.length < 110 || description.length > 155) throw new Error(`${page.slug}: description ${description.length} not 110-155`);
  const answerWords = plain(page.answer).split(" ").length;
  if (answerWords < 38 || answerWords > 80) throw new Error(`${page.slug}: direct answer is ${answerWords} words`);
  if (page.faq.length < 4) throw new Error(`${page.slug}: needs at least 4 FAQs`);
  const questionH2s = page.sections.filter((s) => /\?$/.test(s.heading.trim()));
  if (questionH2s.length < 3) throw new Error(`${page.slug}: needs at least 3 question-phrased H2 headings`);

  const conv = resolveDocsConversion(page.slug, version);
  const article = techArticleNode({
    headline: page.title,
    description,
    url,
    version,
    datePublished: page.published,
    dateModified: page.updated,
    keywords: page.keywords,
    citation: page.sources.map(([, href]) => href),
  });
  const faq = faqPageNode(url, page.faq.map(([q, a]) => [plain(q), plain(a)]));
  const related = page.related.map(([href, label]) => `<a href="${href}">${esc(label)}</a>`).join("");
  const takeawaysHtml = Array.isArray(page.takeaways) && page.takeaways.length > 0
    ? `\n  <aside class="doc-takeaways" aria-labelledby="takeaways-title"><h2 id="takeaways-title">Key takeaways</h2><ul>${page.takeaways.map((t) => `<li>${fill(t)}</li>`).join("")}</ul></aside>`
    : "";

  const dataAttrs = (ctaId) => `data-cta="${esc(ctaId)}" data-product="${esc(conv.track)}" data-intent="${esc(conv.intent)}" data-from="docs:${esc(page.slug)}"`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(page.title)}</title>
<meta name="description" content="${esc(description)}" />
<meta name="robots" content="index, follow, max-image-preview:large" />
<link rel="canonical" href="${url}" />
<meta property="og:site_name" content="Aura3D" />
<meta property="og:type" content="article" />
<meta property="og:title" content="${esc(page.title)}" />
<meta property="og:description" content="${esc(description)}" />
<meta property="og:url" content="${url}" />
<meta property="article:modified_time" content="${page.updated}" />
<meta property="og:image" content="${origin}/store-assets/brand/social/og-1200x630.png" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${esc(page.title)}" />
<meta name="twitter:description" content="${esc(description)}" />
<link rel="icon" type="image/svg+xml" href="/favicon.svg" />
<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
<link rel="manifest" href="/site.webmanifest" />
<link rel="preload" href="/fonts/din-pro/DINPro-Regular.woff" as="font" type="font/woff" crossorigin />
<link rel="preload" href="/fonts/din-pro/DINPro-Medium.woff" as="font" type="font/woff" crossorigin />
<meta name="theme-color" content="#fbfbf8" />
<script type="application/ld+json">${safeJsonLd(article)}</script>
<script type="application/ld+json" id="doc-faq-ld">${safeJsonLd(faq)}</script>
<link rel="stylesheet" href="/marketing/src/styles.css" />
<link rel="stylesheet" href="/marketing/src/docs.css" />
</head>
<body class="guide-page">
<a class="guide-skip" href="#guide-content">Skip to content</a>
<nav class="guide-nav" aria-label="Main navigation">
  <div class="wrap guide-nav-inner">
    <a class="brand" href="/"><img src="/store-assets/brand/aura3d-logo.svg" alt="Aura3D" width="104" height="26" style="width:auto"></a>
    <div class="guide-links"><a href="/apps/showcase-index/">Games</a><a href="/docs/#examples">Examples</a><a href="/docs/">Docs</a></div>
    <a class="guide-start" href="/docs/agent-quickstart" data-cta="nav-start">Get started</a>
  </div>
</nav>
<main id="guide-content">
<header class="doc-hero">
  <div class="wrap doc-hero-grid">
    <div>
      <a class="guide-breadcrumb" href="/docs/">Aura3D documentation</a>
      <h1>${esc(page.h1)}</h1>
      <p class="hero-lede">${fill(page.lede)}</p>
      <div class="hero-cta"><a class="btn btn-primary" href="${esc(conv.heroPrimary.href)}"${internalRel(conv.heroPrimary.href)} ${dataAttrs(conv.heroPrimary.cta)}>${esc(conv.heroPrimary.label)}</a><a class="btn btn-ghost" href="/apps/showcase-index/" ${dataAttrs(`${page.slug}-hero-games`)}>Play the games</a></div>
      <p class="doc-updated">Updated <time datetime="${page.updated}">${page.updatedLabel}</time> · Aura3D ${version}</p>
    </div>
    <aside class="doc-hero-panel">
      <div class="guide-code-head"><span>Terminal</span><button type="button" data-copy-target="#guide-sample"><span data-copy-label aria-live="polite">Copy</span></button></div>
      <pre class="code doc-code" id="guide-sample"><!--email_off--><code>${esc(fill(page.command))}</code><!--/email_off--></pre>
    </aside>
  </div>
</header>
<nav class="guide-topics" aria-label="Documentation topics"><div class="wrap">${topics.map(([href, label]) => `<a${href === `/docs/${page.slug}` ? ' aria-current="page"' : ""} href="${href}">${label}</a>`).join("")}</div></nav>
<section class="section-tight"><div class="wrap">
  <p class="doc-answer"><strong>Short answer:</strong> ${fill(page.answer)}</p>${takeawaysHtml}
  <div class="doc-article">
    <article class="doc-body">
${page.sections.map((s) => `      <h2 id="${s.id}">${esc(s.heading)}</h2>\n      ${s.blocks.map(section).join("\n      ")}`).join("\n")}
      <section class="doc-faq" aria-labelledby="faq-title"><h2 id="faq-title">Frequently asked questions</h2>
        <div class="faq-list">${page.faq.map(([q, a]) => `<div class="faq-item"><h3>${fill(q)}</h3><p>${fill(a)}</p></div>`).join("")}</div>
      </section>
      <div class="doc-cta-band"><div><h2>${esc(conv.headline)}</h2><p>${esc(conv.body)}</p></div><div class="hero-cta"><a class="btn" href="${esc(conv.primary.href)}"${internalRel(conv.primary.href)} ${dataAttrs(conv.primary.cta)}>${esc(conv.primary.label)}</a><a class="btn btn-ghost" href="${esc(conv.secondary.href)}"${internalRel(conv.secondary.href)} ${dataAttrs(conv.secondary.cta)}>${esc(conv.secondary.label)}</a></div></div>
      <div class="doc-toolkit-strip"><span>Mid-funnel developer toolkit &amp; team support:</span><div class="toolkit-links"><a href="${esc(conv.toolkit.href)}"${internalRel(conv.toolkit.href)} ${dataAttrs(conv.toolkit.cta)}>${esc(conv.toolkit.label)}</a><a href="${esc(conv.github.href)}" target="_blank" rel="noopener" ${dataAttrs(conv.github.cta)}>${esc(conv.github.label)}</a><a href="${esc(conv.enterpriseInquiry.href)}" target="_blank" rel="noopener" ${dataAttrs(conv.enterpriseInquiry.cta)}>${esc(conv.enterpriseInquiry.label)}</a></div></div>
      <section class="doc-sources" aria-labelledby="sources-title"><h2 id="sources-title">Sources</h2><ul>${page.sources.map(([label, href]) => `<li><a href="${href}">${esc(label)}</a></li>`).join("")}</ul></section>
      <aside class="doc-publisher-bio" aria-label="Author and publisher"><h2>About the Author &amp; Publisher</h2><p>Written and technically verified by the <a href="/docs/#editorial-transparency">Aura3D Engineering Team</a> at <strong>AuraOne, Inc.</strong> (San Francisco, CA), founded by Gurbaksh Chahal. Code samples, CLI commands, and capability statements are tested against the public <a href="https://github.com/auraoneai/aura3d" target="_blank" rel="noopener">Aura3D repository</a> and automated release checks. Spot an error or outdated example? Email <a href="mailto:support@auraone.ai">support@auraone.ai</a> or review our <a href="/docs/#editorial-transparency">editorial &amp; corrections standards</a>.</p></aside>
      <div class="guide-related">${related}</div>
    </article>
    <aside class="doc-aside" aria-label="Get started">
      <h2>Try Aura3D</h2>
      <p>${esc(page.asideText)}</p>
      <pre><code>${esc(fill(page.command))}</code></pre>
      <a class="btn btn-primary" href="${esc(conv.sidebarPrimary.href)}"${internalRel(conv.sidebarPrimary.href)} ${dataAttrs(conv.sidebarPrimary.cta)}>${esc(conv.sidebarPrimary.label)}</a>
      <a class="btn btn-ghost" href="${esc(conv.toolkit.href)}"${internalRel(conv.toolkit.href)} ${dataAttrs(`${page.slug}-sidebar-toolkit`)}>${esc(conv.toolkit.label)}</a>
    </aside>
  </div>
</div></section>
</main>
<footer><div class="wrap guide-footer"><a href="/" class="brand"><img src="/store-assets/brand/aura3d-logo.svg" alt="Aura3D" width="104" height="26" style="width:auto"></a><nav aria-label="Footer"><a href="/apps/showcase-index/">Games</a><a href="/docs/#examples">Examples</a><a href="/docs/">Documentation</a><a href="/docs/#editorial-transparency">Editorial Standards</a><a href="/llms.txt">LLM context</a><a href="https://github.com/auraoneai/aura3d">GitHub</a><a href="https://www.npmjs.com/package/@aura3d/engine">npm</a></nav><p class="guide-footer-meta">Published by <a href="https://auraone.ai" target="_blank" rel="noopener">AuraOne, Inc.</a> · San Francisco, CA · <a href="mailto:support@auraone.ai">support@auraone.ai</a></p></div></footer>
<script type="module" src="/marketing/src/main.ts"></script>
</body>
</html>
`;
}

let stale = 0;
for (const page of pages) {
  const file = join(root, "marketing/docs", `${page.slug}.html`);
  // First run writes the page so marketing/scripts/generate-doc-previews.mjs can draw its card from the <h1>.
  const card = join(root, "marketing/public/previews/docs", `${page.slug}.jpg`);
  const html = existsSync(card) ? withSocialCard(render(page)) : render(page);
  if (!existsSync(card) && check) { console.error(`Missing social card ${card}. Run node marketing/scripts/generate-doc-previews.mjs`); stale += 1; continue; }
  if (existsSync(file) && readFileSync(file, "utf8") === html) continue;
  if (check) { console.error(`Stale marketing/docs/${page.slug}.html. Run node tools/site/gen-guide-pages.mjs`); stale += 1; continue; }
  writeFileSync(file, html);
}
if (stale) process.exit(1);
console.log(`Guide pages ${check ? "verified" : "written"}: ${pages.map((p) => p.slug).join(", ")}`);
