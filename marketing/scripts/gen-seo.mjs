#!/usr/bin/env node
// Generate discovery files from the same docs, game catalog and editorial pages that ship.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { interactiveExamples } from "../../tools/site/interactive-examples.mjs";
import { gameGuidePath } from "../../tools/site/game-guide.mjs";

const marketingDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(marketingDir, "..");
const ORIGIN = (process.env.AURA3D_SITE_URL ?? "https://auraone.ai/aura3d").replace(/\/+$/, "");
const CHECK = process.argv.includes("--check");

const AI_CRAWLERS = [
  "Googlebot",
  "Bingbot",
  "Applebot",
  "GPTBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "ClaudeBot",
  "Claude-User",
  "Claude-Web",
  "anthropic-ai",
  "PerplexityBot",
  "Perplexity-User",
  "Google-Extended",
  "GoogleOther",
  "Applebot-Extended",
  "Amazonbot",
  "Meta-ExternalAgent",
  "FacebookBot",
  "cohere-ai",
  "CCBot",
  "Bytespider",
  "Diffbot",
  "DuckAssistBot",
  "ImagesiftBot",
  "iaskspider",
  "MistralAI-User",
  "Timpibot",
  "VelenPublicWebCrawler",
  "YouBot",
];

// Real defensive disallows for this static origin (never crawlable build
// internals / source maps / per-route health JSON). Everything else —
// marketing home, docs, and the example apps — is public content.
const PRIVATE_PATHS = ["/node_modules/", "/src/", "/*.map$", "/*route-health.json$"];

const catalog = JSON.parse(readFileSync(join(repoRoot, "tools/site/games.catalog.json"), "utf8"));
const docs = readdirSync(join(marketingDir, "docs"), { recursive: true })
  .filter((file) => file.endsWith(".html")).sort();
const MANIFEST = Object.fromEntries([
  ["/", { source: "marketing/index.html" }],
  ...docs.map((file) => [
    file === "index.html" ? "/docs/" : `/docs/${file.slice(0, -5)}`,
    { source: `marketing/docs/${file}` },
  ]),
  ["/apps/showcase-index/", { source: "apps/showcase-index/index.html", lastmodPath: "apps/showcase-index" }],
  ...interactiveExamples.map(({ slug }) => [
    `/apps/${slug}/`,
    { source: `apps/${slug}/index.html`, lastmodPath: `apps/${slug}` },
  ]),
  ...catalog.games.flatMap((game) => {
    const guide = gameGuidePath(game);
    return [
      [game.url, { source: `apps/${game.appFolder}/index.html`, lastmodPath: `apps/${game.appFolder}` }],
      [guide, { source: `marketing/public${guide}index.html` }],
    ];
  }),
]);
function fail(message) {
  throw new Error(`gen-seo: ${message}`);
}
for (const [route, { source }] of Object.entries(MANIFEST)) {
  if (!existsSync(join(repoRoot, source))) fail(`missing source for ${route}: ${source}`);
}

function builtPath(route) {
  return join(marketingDir, "dist", route.endsWith("/") ? `${route}index.html` : `${route}.html`);
}

if (CHECK) {
  const dist = join(marketingDir, "dist");
  const sitemap = readFileSync(join(dist, "sitemap.xml"), "utf8");
  const listed = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  const expected = Object.keys(MANIFEST).map((route) => ORIGIN + route);
  if (JSON.stringify(listed.sort()) !== JSON.stringify(expected.sort())) fail("built sitemap differs from public routes");
  const lastmodCount = (sitemap.match(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/g) ?? []).length;
  if (lastmodCount !== expected.length) fail(`sitemap missing <lastmod> on ${expected.length - lastmodCount} route(s)`);
  const llms = readFileSync(join(dist, "llms-full.txt"), "utf8");
  const llmsShort = readFileSync(join(dist, "llms.txt"), "utf8");
  if (Buffer.byteLength(llms, "utf8") >= 600 * 1024) fail(`llms-full.txt exceeds 600KB budget (${Buffer.byteLength(llms, "utf8")} bytes)`);
  for (const wellKnown of [".well-known/llms.txt", ".well-known/llms-full.txt"]) {
    const wkPath = join(dist, wellKnown);
    if (!existsSync(wkPath)) fail(`missing built ${wellKnown}`);
    const expectedBody = wellKnown.endsWith("llms-full.txt") ? llms : llmsShort;
    if (readFileSync(wkPath, "utf8") !== expectedBody) fail(`built ${wellKnown} drifted from root copy`);
  }
  const indexNowPath = join(dist, "indexnow-key.txt");
  if (!existsSync(indexNowPath)) fail("missing built indexnow-key.txt");
  const key = readFileSync(indexNowPath, "utf8").trim();
  const namedKeyPath = join(dist, `${key}.txt`);
  if (!existsSync(namedKeyPath) || readFileSync(namedKeyPath, "utf8").trim() !== key) fail(`IndexNow key file ${key}.txt missing or mismatched`);
  const feedPath = join(dist, "feed.xml");
  if (!existsSync(feedPath)) fail("missing built feed.xml");
  for (const route of Object.keys(MANIFEST)) {
    if (!existsSync(builtPath(route))) fail(`missing built page: ${route}`);
    if (!llms.includes(`](${ORIGIN}${route})`)) fail(`llms-full.txt omits ${route}`);
    const html = readFileSync(builtPath(route), "utf8");
    if (!html.includes(`rel="canonical" href="${ORIGIN}${route}"`)) fail(`incorrect built canonical: ${route}`);
  }
  console.log(`gen-seo --check: OK — ${expected.length} built pages, canonical URLs, sitemap entries, .well-known/llms*.txt, IndexNow keys and full guide links.`);
  process.exit(0);
}

// ---- git-derived lastmod ---------------------------------------------------

function gitLastmod(repoRelativeFile) {
  const iso = execFileSync("git", ["log", "-1", "--format=%cI", "--", repoRelativeFile], {
    cwd: repoRoot,
    encoding: "utf8",
  }).trim();
  if (iso) return iso;
  // Uncommitted/new files use their truthful filesystem mtime until committed into git history.
  return statSync(join(repoRoot, repoRelativeFile)).mtime.toISOString();
}

// A page that states when its content last changed (JSON-LD dateModified) is dated by that statement, so the
// sitemap never contradicts the page. A sitewide restyle touches every file on one day without changing what the
// pages say, and dating every URL by that commit would tell crawlers all of them changed.
function declaredLastmod(repoRelativeFile) {
  const html = readFileSync(join(repoRoot, repoRelativeFile), "utf8");
  const dates = [...html.matchAll(/"dateModified"\s*:\s*"(\d{4}-\d{2}-\d{2})/g)].map((match) => match[1]).sort();
  return dates.at(-1) ?? null;
}

const maxIso = (a, b) => (a >= b ? a : b);
// Routes with a lastmodPath (games, examples, the gallery) change when their app folder does, so git dates them.
const LASTMOD = Object.fromEntries(
  Object.entries(MANIFEST).map(([route, { source, lastmodPath }]) => [
    route,
    lastmodPath ? gitLastmod(lastmodPath) : declaredLastmod(source) ?? gitLastmod(source),
  ]),
);
const LASTMOD_MAX = Object.values(LASTMOD).reduce(maxIso);

// ---- robots.txt ------------------------------------------------------------

const robots = `# Public pages, documentation and game guides are open to search and AI crawlers.
${[...AI_CRAWLERS, "*"].map((ua) => `User-agent: ${ua}\nAllow: /\n${PRIVATE_PATHS.map((p) => `Disallow: ${p}`).join("\n")}`).join("\n\n")}

Sitemap: ${ORIGIN}/sitemap.xml
`;

// ---- sitemap.xml -----------------------------------------------------------

const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${Object.keys(MANIFEST).map((route) => {
  const modified = LASTMOD[route];
  return `  <url>\n    <loc>${ORIGIN}${route}</loc>${modified ? `\n    <lastmod>${modified.slice(0, 10)}</lastmod>` : ""}\n  </url>`;
}).join("\n")}
</urlset>
`;

// ---- llms.txt --------------------------------------------------------------

function plainText(value = "") {
  return value.replaceAll("&amp;", "&").replaceAll("&quot;", '"').replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<").replaceAll("&gt;", ">").replace(/\s+/g, " ").trim();
}

function pageMeta(sourceRepoRelative) {
  const html = readFileSync(join(repoRoot, sourceRepoRelative), "utf8");
  const title = html.match(/<title>(.*?)<\/title>/)?.[1]?.trim();
  const description = html.match(/<meta\s+name="description"\s+content="(.*?)"/s)?.[1]?.trim();
  return { title: plainText(title), description: plainText(description) };
}

const version = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")).version;
const gameInventory = JSON.parse(readFileSync(join(repoRoot, "docs", "workflows", "game-inventory.json"), "utf8"));
const link = (route) => {
  const { title, description } = pageMeta(MANIFEST[route].source);
  const label = title ?? route;
  return `- [${label}](${ORIGIN}${route})${description ? `: ${description}` : ""}`;
};

const docRoutes = Object.keys(MANIFEST).filter((r) => r.startsWith("/docs/"));
const showcaseRoutes = catalog.games.map(gameGuidePath);
const appRoutes = Object.keys(MANIFEST).filter((r) => r.startsWith("/apps/"));

const GUIDE_MARKER = "<!-- agent-guide: everything below this marker is the long-form agent guide; gen-seo.mjs preserves it verbatim -->";
// llms-full.txt carries the page map and the long-form guide; llms.txt is the tight fast-path index
// generated from marketing/content/llms-core.txt.
const llmsFullPath = join(marketingDir, "public", "llms-full.txt");
const llmsPath = join(marketingDir, "public", "llms.txt");
const guideSource = existsSync(llmsFullPath) ? llmsFullPath : llmsPath;
const current = readFileSync(guideSource, "utf8");
const guideBody = current.includes(GUIDE_MARKER)
  ? current.slice(current.indexOf(GUIDE_MARKER) + GUIDE_MARKER.length).replace(/^\n+/, "")
  : current; // first run: the whole existing file is the agent guide
const guideBodyTrimmed = guideBody.replace(/\n+$/, "");

const llmsFull = `# Aura3D (full agent guide)

> ${pageMeta(MANIFEST["/"].source).title} — typed scenes, looks, typed GLB/glTF assets, camera rigs, gameFeel, and gameplay through \`@aura3d/engine\` plus the \`@aura3d/cli\` toolchain, for browser 3D apps and interactive websites. Start with ${ORIGIN}/llms.txt (fast path); this file is the long form.

${pageMeta(MANIFEST["/"].source).description}

## Facts

- Product: the AI-native TypeScript WebGPU & WebGL2 3D engine beyond Three.js — its own WebGPU and WebGL2 renderer (0 runtime three.js dependency), opt-out cinematic defaults (GTAO, per-pixel SSR, PCSS, HDR bloom, ACES filmic grade, instancing-safe WebGPU TAA, rolling p95-120 governor), typed SHA-256 GLB assets, AI model & motion generation, Animation Studio, Rapier physics, genre game kits, worker rendering, and deploy checks (MIT, free)
- Publisher: AuraOne, Inc. (San Francisco, CA · https://auraone.ai · Wikidata https://www.wikidata.org/wiki/Q140935081)
- Install: \`npx create-aura3d@latest my-scene --template product-viewer\` or \`npm install --save-exact @aura3d/engine@${version}\`
- Compared with Three.js r187 (6.1.4 receipts): 95.5% full equivalent parity (717/751 equivalent, 0 missing, +23 closures in 6.1.4, 34 weaker, 47 n/a across 798 rows; 341+ TSL/WGSL nodes; 0 silent no-ops), 3.7x smaller minimal startup bundle (34.84 KB gz, 0 B WASM vs 129.08 KB gz), -42% to -80% WebGL2 CPU speedups (5x faster SwiftShader baseline, 2x faster skinned-character, beats game-loop; M4 Max Metal WebGL2 shader-water 0.7 ms beats Three.js 0.9-1.0 ms), 35/35 Apple Metal-3 WebGPU PASS (0 errors, 0 steady-frame GPU allocations), -80% to -87% cold game JS loads + 817.45 MiB (-77.72%) asset compression, and 10 vs 38 lines for a framed lit product (${ORIGIN}/docs/aura3d-vs-threejs · 50/50 split visual: ${ORIGIN}/previews/hero-split-50-50.webp)
- Ecosystem positioning: beyond Three.js and bridging toward an Unreal/Unity-style complete engine for the open web without heavy WASM exports; complementary to offline Blender Cycles (our PBR ground-truth reference) and does not claim native C++ Unreal Nanite/Lumen hardware ray tracing
- Website: ${ORIGIN}
- Current release: Aura3D ${version} (per the repo manifest — the same source the build's version guard uses; 6.1.4 positioning & receipts verified)
- Docs: ${ORIGIN}/docs/api
- Showcase gallery: ${ORIGIN}/apps/showcase-index/ (${gameInventory.liveGameCount} playable games; add \`?autoplay=1\` to any game URL and the computer plays it)
- Sitemap: ${ORIGIN}/sitemap.xml
- Crawl policy: ${ORIGIN}/robots.txt (public content allow-all; build internals and source maps disallowed)
- Last updated: ${LASTMOD_MAX.slice(0, 10)}

## Pages

- [Home](${ORIGIN}/): ${pageMeta(MANIFEST["/"].source).description}

### Docs

${docRoutes.map(link).join("\n")}

### How the games are built

${showcaseRoutes.map(link).join("\n")}

### Playable games and interactive examples

${appRoutes.map(link).join("\n")}

${GUIDE_MARKER}
${guideBodyTrimmed}
`;

const llms = readFileSync(join(marketingDir, "content", "llms-core.txt"), "utf8")
  .replaceAll("{{FIRST_SCREEN}}", readFileSync(join(repoRoot, "docs", "agents", "first-screen.md"), "utf8").trimEnd())
  .replaceAll("{{VERSION}}", version)
  .replaceAll("{{GAME_COUNT}}", String(gameInventory.liveGameCount))
  .replaceAll("{{ORIGIN}}", ORIGIN)
  .replaceAll("{{LASTMOD}}", LASTMOD_MAX.slice(0, 10));

// ---- feed.xml (Atom 1.0 discovery feed for guides and game breakdowns) -----

const xmlEsc = (s = "") =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const feedRoutes = [
  ...docRoutes,
  ...showcaseRoutes,
].sort((a, b) => (LASTMOD[b] ?? "").localeCompare(LASTMOD[a] ?? "") || a.localeCompare(b));

const feedXml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Aura3D Guides, Releases &amp; Game Engineering</title>
  <subtitle>Technical documentation, WebGPU/WebGL2 benchmarks, and browser 3D game breakdowns from Aura3D (AuraOne, Inc.).</subtitle>
  <id>${ORIGIN}/feed.xml</id>
  <link href="${ORIGIN}/feed.xml" rel="self" type="application/atom+xml" />
  <link href="${ORIGIN}/" rel="alternate" type="text/html" />
  <updated>${LASTMOD_MAX.slice(0, 10)}T00:00:00Z</updated>
  <author>
    <name>Aura3D by AuraOne, Inc.</name>
    <uri>https://auraone.ai</uri>
  </author>
${feedRoutes.map((route) => {
  const { title, description } = pageMeta(MANIFEST[route].source);
  const updated = (LASTMOD[route] ?? LASTMOD_MAX).slice(0, 10);
  return `  <entry>
    <title>${xmlEsc(title || route)}</title>
    <id>${ORIGIN}${route}</id>
    <link href="${ORIGIN}${route}" rel="alternate" type="text/html" />
    <updated>${updated}T00:00:00Z</updated>
    <summary>${xmlEsc(description || title || route)}</summary>
  </entry>`;
}).join("\n")}
</feed>
`;

// ---- write marketing files + identical repo-root copies --------------------

const outputs = [
  [join(marketingDir, "robots.txt"), robots],
  [join(marketingDir, "sitemap.xml"), sitemap],
  [join(marketingDir, "public", "feed.xml"), feedXml],
  [llmsPath, llms],
  [llmsFullPath, llmsFull],
  [join(marketingDir, "public", ".well-known", "llms.txt"), llms],
  [join(marketingDir, "public", ".well-known", "llms-full.txt"), llmsFull],
  [join(repoRoot, "robots.txt"), robots],
  [join(repoRoot, "sitemap.xml"), sitemap],
  [join(repoRoot, "public", "sitemap.xml"), sitemap],
  [join(repoRoot, "public", "feed.xml"), feedXml],
  [join(repoRoot, "llms.txt"), llms],
  [join(repoRoot, "llms-full.txt"), llmsFull],
  [join(repoRoot, "public", "llms.txt"), llms],
  [join(repoRoot, "public", "llms-full.txt"), llmsFull],
  [join(repoRoot, "public", "robots.txt"), robots],
];
for (const [path, body] of outputs) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, "utf8");
}

console.log(`gen-seo: wrote ${outputs.length} files (${Object.keys(MANIFEST).length} routes, lastmod max ${LASTMOD_MAX.slice(0, 10)}):`);
for (const [path] of outputs) console.log(`  ${path.replace(repoRoot + "/", "")}`);
