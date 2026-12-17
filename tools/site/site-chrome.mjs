#!/usr/bin/env node
// One header, one footer and one token sheet for every page family on aura3d.auraone.ai.
//
// Generators import siteNav(), siteFooter() and siteHead(). Hand-written pages carry the same markup between
// marker comments, and this script rewrites those blocks so a nav change is made in one place:
//
//   <!-- site-nav surface="stage" current="games" main="#main" --> ... <!-- /site-nav -->
//   <!-- site-footer surface="stage" --> ... <!-- /site-footer -->
//
//   node tools/site/site-chrome.mjs --write   rewrite marker blocks in hand-written pages, refresh the public/ mirrors
//   node tools/site/site-chrome.mjs --check   fail when a page's chrome differs from this file, or a mirror is stale
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/** Primary nav, in order. "id" is the value a page passes as "current". */
export const NAV_LINKS = [
  { id: "games", label: "Games", href: "/apps/showcase-index/" },
  { id: "examples", label: "Examples", href: "/docs/#examples" },
  { id: "vs-threejs", label: "vs Three.js", href: "/docs/aura3d-vs-threejs" },
  { id: "docs", label: "Docs", href: "/docs/" },
];
/** Repository and package links: icons after the text links, named for assistive technology by their label. */
export const NAV_ICONS = [
  { label: "Aura3D on GitHub", href: "https://github.com/auraoneai/aura3d",
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2C6.48 2 2 6.58 2 12.26c0 4.53 2.87 8.37 6.84 9.73.5.09.68-.22.68-.49 0-.24-.01-1.04-.01-1.89-2.78.62-3.37-1.22-3.37-1.22-.45-1.18-1.11-1.5-1.11-1.5-.91-.64.07-.63.07-.63 1 .07 1.53 1.06 1.53 1.06.9 1.57 2.35 1.12 2.92.86.09-.67.35-1.12.63-1.38-2.22-.26-4.55-1.14-4.55-5.07 0-1.12.39-2.03 1.03-2.75-.1-.26-.45-1.3.2-2.71 0 0 .84-.28 2.75 1.05A9.27 9.27 0 0 1 12 6.98c.85 0 1.7.12 2.5.34 1.9-1.33 2.74-1.05 2.74-1.05.55 1.41.2 2.45.1 2.71.64.72 1.03 1.63 1.03 2.75 0 3.94-2.34 4.81-4.57 5.06.36.32.68.95.68 1.92 0 1.38-.01 2.49-.01 2.83 0 .27.18.59.69.49A10.05 10.05 0 0 0 22 12.26C22 6.58 17.52 2 12 2Z"/></svg>' },
  { label: "@aura3d/engine on npm", href: "https://www.npmjs.com/package/@aura3d/engine",
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M2 2h20v20H2z M5.5 5.5h13v13h-3.25V8.75H12v9.75H5.5z"/></svg>' },
];
export const START = { label: "Start building", href: "/docs/agent-quickstart" };

export const FOOTER_GROUPS = [
  { title: "Explore", links: [
    ["Games", "/apps/showcase-index/"],
    ["Examples", "/docs/#examples"],
    ["vs Three.js", "/docs/aura3d-vs-threejs"],
    ["Engine showdown", "/docs/showdown"],
    ["Templates", "/docs/templates"],
  ] },
  { title: "Build", links: [
    ["Documentation", "/docs/"],
    ["Quickstart", "/docs/agent-quickstart"],
    ["Deployment", "/docs/deployment"],
    ["Editorial standards", "/docs/#editorial-transparency"],
    ["llms.txt", "/llms.txt"],
    ["GitHub", "https://github.com/auraoneai/aura3d"],
    ["npm", "https://www.npmjs.com/package/@aura3d/engine"],
  ] },
];

const SURFACES = new Set(["stage", "paper"]);
const logo = (surface) => (surface === "stage" ? "/store-assets/brand/aura3d-logo-light.svg" : "/store-assets/brand/aura3d-logo.svg");
const attrs = (options) => Object.entries(options).filter(([, value]) => value).map(([key, value]) => " " + key + '="' + value + '"').join("");
const external = (href) => (/^https?:\/\//.test(href) ? ' target="_blank" rel="noopener"' : "");

function surfaceOf(surface) {
  if (!SURFACES.has(surface)) throw new Error('site chrome: surface must be "stage" or "paper", got "' + surface + '"');
  return surface;
}

/** Stylesheet and script tags every page puts in <head>. The page also sets data-surface on <html>. */
export function siteHead() {
  return '<link rel="stylesheet" href="/site-chrome.css" />\n<script src="/site-chrome.js" defer></script>';
}

/** Skip link plus the sticky header. "main" is the id of the page's <main>. */
export function siteNav({ surface = "paper", current = "", main = "#main" } = {}) {
  surfaceOf(surface);
  if (current && !NAV_LINKS.some((link) => link.id === current)) throw new Error('site chrome: unknown nav id "' + current + '"');
  const links = NAV_LINKS.map((link) =>
    '<a href="' + link.href + '"' + (link.id === current ? ' aria-current="page"' : "") + external(link.href) + ">" + link.label + "</a>").join("\n      ");
  return [
    "<!-- site-nav" + attrs({ surface, current, main }) + " -->",
    '<a class="site-skip" href="' + main + '">Skip to content</a>',
    '<header class="site-header">',
    '  <nav class="site-nav" aria-label="Primary">',
    '    <a class="site-brand" href="/" aria-label="Aura3D home"><img src="' + logo(surface) + '" alt="Aura3D" width="104" height="26" decoding="async"></a>',
    '    <div class="site-nav-links" id="site-nav-menu">',
    "      " + links,
    '      <div class="site-nav-icons">' + NAV_ICONS.map((link) =>
      '<a class="site-nav-icon" href="' + link.href + '" target="_blank" rel="noopener" aria-label="' + link.label + '">' + link.icon + "</a>").join("") + "</div>",
    "    </div>",
    '    <a class="site-start" href="' + START.href + '" data-cta="nav-start" data-product="engine-sdk" data-intent="evaluate-sdk">' + START.label + "</a>",
    '    <button class="site-menu-toggle" type="button" aria-expanded="false" aria-controls="site-nav-menu" aria-label="Open menu"><span></span><span></span><span></span></button>',
    "  </nav>",
    "</header>",
    "<!-- /site-nav -->",
  ].join("\n");
}

export function siteFooter({ surface = "paper" } = {}) {
  surfaceOf(surface);
  const groups = FOOTER_GROUPS.map((group) =>
    '      <div><p class="site-footer-title">' + group.title + "</p><ul>" +
    group.links.map(([label, href]) => '<li><a href="' + href + '"' + external(href) + ">" + label + "</a></li>").join("") + "</ul></div>").join("\n");
  return [
    "<!-- site-footer" + attrs({ surface }) + " -->",
    '<footer class="site-footer">',
    '  <div class="site-footer-inner">',
    '    <div class="site-footer-brand">',
    '      <a class="site-brand" href="/" aria-label="Aura3D home"><img src="' + logo(surface) + '" alt="Aura3D" width="104" height="26" loading="lazy" decoding="async"></a>',
    "      <p>The TypeScript 3D engine for browser games and interactive apps. MIT licensed.</p>",
    "    </div>",
    '    <nav class="site-footer-nav" aria-label="Footer">',
    groups,
    "    </nav>",
    '    <p class="site-footer-meta">Published by <a href="https://auraone.ai" target="_blank" rel="noopener">AuraOne, Inc.</a> (<a href="https://www.wikidata.org/wiki/Q140935081" target="_blank" rel="noopener">Wikidata Q140935081</a>) · San Francisco, CA · <a href="mailto:support@auraone.ai">support@auraone.ai</a></p>',
    "  </div>",
    "</footer>",
    "<!-- /site-footer -->",
  ].join("\n");
}

// ── Sync and check ──────────────────────────────────────────────────────────
const BLOCK = /<!-- site-(nav|footer)((?: [a-z]+="[^"]*")*) -->[\s\S]*?<!-- \/site-\1 -->/g;
const MIRRORS = ["site-chrome.css", "site-chrome.js"];
const unversion = (html) => html.replace(/\?v=[\w.-]+/g, "");

function render(kind, attributeText) {
  const options = Object.fromEntries([...attributeText.matchAll(/ ([a-z]+)="([^"]*)"/g)].map((match) => [match[1], match[2]]));
  return kind === "nav" ? siteNav(options) : siteFooter(options);
}

function htmlIn(dir, recursive) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return recursive ? htmlIn(path, true) : [];
    return entry.name.endsWith(".html") ? [path] : [];
  });
}

/** Every page that carries the site chrome. Game and example routes under apps/ are full-screen and carry none. */
function pages() {
  const guideSlugs = new Set(JSON.parse(readFileSync(join(root, "tools/site/guide-pages.json"), "utf8")).pages.map((page) => page.slug));
  const docs = htmlIn(join(root, "marketing/docs"), false);
  const games = join(root, "marketing/public/games");
  return [
    { file: join(root, "marketing/index.html"), surface: "stage", generated: false },
    ...docs.map((file) => ({ file, surface: "paper", generated: guideSlugs.has(file.slice(file.lastIndexOf("/") + 1, -5)) })),
    ...htmlIn(join(root, "marketing/docs/migration"), true).map((file) => ({ file, surface: "paper", generated: true })),
    { file: join(root, "marketing/public/404.html"), surface: "stage", generated: false },
    { file: join(root, "apps/showcase-index/index.html"), surface: "stage", generated: true },
    ...(existsSync(games) ? readdirSync(games, { withFileTypes: true }).filter((entry) => entry.isDirectory())
      .map((entry) => ({ file: join(games, entry.name, "index.html"), surface: "stage", generated: true })).filter((page) => existsSync(page.file)) : []),
  ];
}

async function main() {
  const write = process.argv.includes("--write");
  const check = process.argv.includes("--check");
  if (write === check) {
    console.error("usage: node tools/site/site-chrome.mjs --write | --check");
    process.exit(2);
  }
  const { withBrandAssets } = await import("./social-cards.mjs");
  const failures = [];
  let rewritten = 0;

  for (const name of MIRRORS) {
    const source = readFileSync(join(root, "marketing/public", name));
    const mirror = join(root, "public", name);
    if (existsSync(mirror) && readFileSync(mirror).equals(source)) continue;
    if (check) failures.push("public/" + name + " differs from marketing/public/" + name);
    else writeFileSync(mirror, source);
  }

  for (const page of pages()) {
    const rel = relative(root, page.file);
    const html = readFileSync(page.file, "utf8");
    const blocks = [...html.matchAll(BLOCK)];
    const count = (kind) => blocks.filter((block) => block[1] === kind).length;
    if (count("nav") !== 1 || count("footer") !== 1) {
      failures.push(rel + ": needs exactly one site-nav and one site-footer block (found " + count("nav") + " and " + count("footer") + ")");
      continue;
    }
    for (const block of blocks) {
      const declared = / surface="([^"]*)"/.exec(block[2])?.[1] ?? "paper";
      if (declared !== page.surface) failures.push(rel + ": site-" + block[1] + ' surface is "' + declared + '", expected "' + page.surface + '"');
    }
    if (!new RegExp('<html\\b[^>]*\\bdata-surface="' + page.surface + '"').test(html)) failures.push(rel + ': <html> needs data-surface="' + page.surface + '"');
    // marketing/src/styles.css imports the chrome sheet, so pages that link it need no second request.
    if (!/href="\/(?:site-chrome\.css(?:\?v=[\w.-]+)?|marketing\/src\/styles\.css)"/.test(html)) failures.push(rel + ": missing /site-chrome.css");
    if (!/src="\/site-chrome\.js(?:\?v=[\w.-]+)?"/.test(html)) failures.push(rel + ": missing /site-chrome.js");

    const next = html.replace(BLOCK, (_block, kind, attributeText) => withBrandAssets(render(kind, attributeText)));
    if (unversion(next) === unversion(html)) continue;
    if (check || page.generated) {
      failures.push(rel + ": site chrome is stale" + (page.generated ? " (generated page: rerun its generator)" : " (run node tools/site/site-chrome.mjs --write)"));
      continue;
    }
    writeFileSync(page.file, next);
    rewritten += 1;
  }

  if (failures.length > 0) {
    console.error("site-chrome " + (check ? "--check" : "--write") + " failed (" + failures.length + "):");
    for (const failure of failures) console.error("- " + failure);
    process.exit(1);
  }
  console.log(check ? "site-chrome --check: OK (" + pages().length + " pages, " + MIRRORS.length + " mirrors)" : "site-chrome: " + rewritten + " page(s) rewritten, mirrors current");
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await main();
