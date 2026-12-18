#!/usr/bin/env node
// Rewrites root-relative asset and route URLs inside marketing/dist so the built static site
// serves cleanly under a root-domain subpath (default: /aura3d -> https://auraone.ai/aura3d/*)
// when proxied from Cloudflare Pages behind a Cloudflare Worker.
//
// Runs as the final step of `marketing/build` (after verify-asset-urls checks dist files on disk).
// Set AURA3D_BASE_PATH="" to disable prefixing for root-mounted preview builds.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const marketingDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const distDir = join(marketingDir, "dist");
const rawBase = process.env.AURA3D_BASE_PATH ?? "/aura3d";
const BASE = rawBase.replace(/\/+$/, "");

if (!BASE) {
  console.log("apply-subpath: AURA3D_BASE_PATH is empty; skipping subpath rewrite.");
  process.exit(0);
}
if (!BASE.startsWith("/")) {
  throw new Error(`apply-subpath: AURA3D_BASE_PATH must start with '/', got "${BASE}"`);
}

const SKIP_DIRS = new Set(["aura-assets", "aura-decoders", "aura-environments", "models", "hdri", "previews", "store-assets", "packs", "probes", "luts"]);
const TEXT_EXT = /\.(?:html|css|js|mjs|webmanifest)$/;

// Every root-relative directory or top-level file served by Aura3D marketing/dist.
const ASSET_PREFIXES = [
  "assets/",
  "aura-assets/",
  "aura-decoders/",
  "aura-environments/",
  "apps/",
  "docs/",
  "fonts/",
  "pbl-fonts/",
  "rr-fonts/",
  "td-fonts/",
  "fc-fonts/",
  "dd-fonts/",
  "gd-fonts/",
  "games/",
  "hdri/",
  "models/",
  "node_modules/draco3d/",
  "packs/",
  "previews/",
  "probes/",
  "luts/",
  "store-assets/",
  "site-chrome.js",
  "site-chrome.css",
  "site.webmanifest",
  "favicon.svg",
  "favicon.ico",
  "apple-touch-icon.png",
  "llms.txt",
  "llms-full.txt",
  "feed.xml",
  "sitemap.xml",
  "robots.txt",
];

const escapedBase = BASE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const prefixGroup = ASSET_PREFIXES.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(full, out);
    } else if (entry.isFile() && TEXT_EXT.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function prefixPath(val) {
  if (!val || !val.startsWith("/")) return val;
  if (val.startsWith("//")) return val;
  if (val === BASE || val.startsWith(`${BASE}/`) || val.startsWith(`${BASE}?`) || val.startsWith(`${BASE}#`)) return val;
  if (val === "/") return `${BASE}/`;
  return `${BASE}${val}`;
}

function rewriteSrcset(value) {
  return value
    .split(",")
    .map((part) => {
      const m = /^(\s*)(\S+)([\s\S]*)$/.exec(part);
      if (!m) return part;
      return `${m[1]}${prefixPath(m[2])}${m[3]}`;
    })
    .join(",");
}

function rewriteHtml(html) {
  // 1. Standard HTML attributes carrying single root-relative paths.
  let out = html.replace(
    /\b(href|src|action|data-demo-route|data-play|data-guide|data-poster|data-clip|data-poster-image|data-route)=(["'])(\/(?!\/)[^"']*)\2/gi,
    (_m, attr, quote, val) => `${attr}=${quote}${prefixPath(val)}${quote}`,
  );
  // 2. srcset / imagesrcset attributes (comma-separated candidate URLs).
  out = out.replace(
    /\b(srcset|imagesrcset)=(["'])([^"']+)\2/gi,
    (_m, attr, quote, val) => `${attr}=${quote}${rewriteSrcset(val)}${quote}`,
  );
  // 3. CSS url(/...) inside inline <style> blocks.
  out = out.replace(
    new RegExp(`url\\(\\s*(['"]?)/(?!${escapedBase.slice(1)}(?:/|$))((?:${prefixGroup})[^)'"]*)\\1\\s*\\)`, "gi"),
    (_m, q, rest) => `url(${q}${BASE}/${rest}${q})`,
  );
  // 4. Meta refresh url=/... and inline window.location.replace("/...")
  out = out.replace(/content=(["'])0;url=(\/[^"']+)\1/gi, (_m, q, val) => `content=${q}0;url=${prefixPath(val)}${q}`);
  out = out.replace(/window\.location\.replace\((["'])(\/[^"']+)\1\)/gi, (_m, q, val) => `window.location.replace(${q}${prefixPath(val)}${q})`);
  return out;
}

function rewriteCss(css) {
  return css.replace(
    new RegExp(`url\\(\\s*(['"]?)/(?!${escapedBase.slice(1)}(?:/|$))((?:${prefixGroup})[^)'"]*)\\1\\s*\\)`, "gi"),
    (_m, q, rest) => `url(${q}${BASE}/${rest}${q})`,
  );
}

function rewriteJs(js) {
  // Rewrite string and template literals referencing known root-relative Aura3D asset/route prefixes.
  let out = js.replace(
    new RegExp(`(["'\`])/(?!${escapedBase.slice(1)}(?:/|$))((?:${prefixGroup})[^"'\`\\n]*)`, "g"),
    (_m, q, rest) => `${q}${BASE}/${rest}`,
  );
  // Rewrite Vite's __vitePreload base helper `return"/"+e` if present in any dynamically-importing chunk.
  out = out.replace(/return"\/"\+([A-Za-z_$][\w$]*)/g, `return"${BASE}/"+$1`);
  return out;
}

function rewriteWebmanifest(text) {
  try {
    const manifest = JSON.parse(text);
    if (typeof manifest.start_url === "string") manifest.start_url = prefixPath(manifest.start_url);
    if (typeof manifest.scope === "string") manifest.scope = prefixPath(manifest.scope);
    if (Array.isArray(manifest.icons)) {
      for (const icon of manifest.icons) {
        if (typeof icon.src === "string") icon.src = prefixPath(icon.src);
      }
    }
    return JSON.stringify(manifest, null, 2) + "\n";
  } catch {
    return text;
  }
}

const files = walk(distDir);
let changed = 0;
for (const file of files) {
  const before = readFileSync(file, "utf8");
  let after = before;
  if (file.endsWith(".html")) after = rewriteHtml(before);
  else if (file.endsWith(".css")) after = rewriteCss(before);
  else if (file.endsWith(".js") || file.endsWith(".mjs")) after = rewriteJs(before);
  else if (file.endsWith(".webmanifest")) after = rewriteWebmanifest(before);

  if (after !== before) {
    writeFileSync(file, after, "utf8");
    changed += 1;
  }
}
console.log(`apply-subpath: rewrote ${changed}/${files.length} built files for basePath="${BASE}".`);
