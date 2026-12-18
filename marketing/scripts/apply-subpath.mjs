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
const defaultDistDir = join(marketingDir, "dist");

const SKIP_DIRS = new Set([
  "aura-assets",
  "aura-decoders",
  "aura-environments",
  "models",
  "hdri",
  "previews",
  "store-assets",
  "packs",
  "probes",
  "luts",
  "textures",
  "ramayan-media",
  "roadster-rush",
  "toptennis",
  "showcase-thumbs",
]);
const TEXT_EXT = /\.(?:html|css|js|mjs|webmanifest)$/;

// Every root-relative directory or top-level file served by Aura3D marketing/dist.
export const ASSET_PREFIXES = [
  "assets/",
  "aura-assets/",
  "aura-decoders/",
  "aura-environments/",
  "apps/",
  "audio/",
  "docs/",
  "examples/",
  "fonts/",
  "pbl-fonts/",
  "rr-fonts/",
  "td-fonts/",
  "fc-fonts/",
  "dd-fonts/",
  "gd-fonts/",
  "games/",
  "hdri/",
  "luts/",
  "models/",
  "node_modules/draco3d/",
  "packs/",
  "previews/",
  "probes/",
  "ramayan-media/",
  "roadster-rush/",
  "showcase/",
  "showcase-thumbs/",
  "store-assets/",
  "textures/",
  "toptennis/",
  ".well-known/",
  "404.html",
  "site-chrome.js",
  "site-chrome.css",
  "site.webmanifest",
  "manifest.webmanifest",
  "favicon.svg",
  "favicon.ico",
  "icon.svg",
  "apple-touch-icon.png",
  "llms.txt",
  "llms-full.txt",
  "feed.xml",
  "sitemap.xml",
  "robots.txt",
];

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function collectPrefixes(distDir) {
  const set = new Set(ASSET_PREFIXES);
  if (distDir && existsSync(distDir)) {
    for (const entry of readdirSync(distDir, { withFileTypes: true })) {
      if (entry.isDirectory() && /-fonts$/i.test(entry.name)) {
        set.add(`${entry.name}/`);
      }
    }
  }
  return [...set];
}

export function buildPrefixGroup(prefixes = ASSET_PREFIXES) {
  return prefixes.map(escapeRegExp).join("|");
}

function makePrefixContext(base = "/aura3d", prefixes = ASSET_PREFIXES) {
  const BASE = base.replace(/\/+$/, "");
  const escapedBaseNoSlash = escapeRegExp(BASE.slice(1));
  const prefixGroup = buildPrefixGroup(prefixes);
  return { BASE, escapedBaseNoSlash, prefixGroup };
}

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

export function prefixPath(val, base = "/aura3d") {
  const BASE = base.replace(/\/+$/, "");
  if (!BASE || !val || !val.startsWith("/")) return val;
  if (val.startsWith("//")) return val;
  if (val === BASE || val.startsWith(`${BASE}/`) || val.startsWith(`${BASE}?`) || val.startsWith(`${BASE}#`)) return val;
  if (val === "/") return `${BASE}/`;
  return `${BASE}${val}`;
}

function rewriteSrcset(value, base) {
  return value
    .split(",")
    .map((part) => {
      const m = /^(\s*)(\S+)([\s\S]*)$/.exec(part);
      if (!m) return part;
      return `${m[1]}${prefixPath(m[2], base)}${m[3]}`;
    })
    .join(",");
}

export function rewriteCss(css, base = "/aura3d", prefixes = ASSET_PREFIXES) {
  const { BASE, escapedBaseNoSlash, prefixGroup } = makePrefixContext(base, prefixes);
  if (!BASE) return css;
  // 1. CSS url(/...) — quoted or unquoted.
  let out = css.replace(
    new RegExp(`url\\(\\s*(['"]?)/(?!${escapedBaseNoSlash}(?:/|$))((?:${prefixGroup})[^)'"\\s]*)\\1\\s*\\)`, "gi"),
    (_m, q, rest) => `url(${q}${BASE}/${rest}${q})`,
  );
  // 2. CSS @import "/..." or @import '/...' (string syntax without url()).
  out = out.replace(
    new RegExp(`(@import\\s+)(['"])/(?!${escapedBaseNoSlash}(?:/|$))((?:${prefixGroup})[^'"\\n]*)\\2`, "gi"),
    (_m, imp, q, rest) => `${imp}${q}${BASE}/${rest}${q}`,
  );
  return out;
}

export function rewriteJs(js, base = "/aura3d", prefixes = ASSET_PREFIXES) {
  const { BASE, escapedBaseNoSlash, prefixGroup } = makePrefixContext(base, prefixes);
  if (!BASE) return js;
  // 1. Rewrite string and template literals referencing known root-relative Aura3D asset/route prefixes.
  let out = js.replace(
    new RegExp(`(["'\`])/(?!${escapedBaseNoSlash}(?:/|$))((?:${prefixGroup})[^"'\`\\n]*)`, "g"),
    (_m, q, rest) => `${q}${BASE}/${rest}`,
  );
  // 2. Rewrite CSS url(/...) and @import "/..." embedded inside JS strings or template literals (e.g. injected @font-face).
  out = out.replace(
    new RegExp(`url\\(\\s*(['"]?)/(?!${escapedBaseNoSlash}(?:/|$))((?:${prefixGroup})[^)'"\\s\\\\]*)\\1\\s*\\)`, "gi"),
    (_m, q, rest) => `url(${q}${BASE}/${rest}${q})`,
  );
  out = out.replace(
    new RegExp(`(@import\\s+)(['"])/(?!${escapedBaseNoSlash}(?:/|$))((?:${prefixGroup})[^'"\\n\\\\]*)\\2`, "gi"),
    (_m, imp, q, rest) => `${imp}${q}${BASE}/${rest}${q}`,
  );
  // 3. Rewrite Vite's __vitePreload base helper `return"/"+e` (single/double quotes, optional spaces).
  out = out.replace(/return\s*(["'])\/\1\s*\+\s*([A-Za-z_$][\w$]*)/g, (_m, q, id) => `return ${q}${BASE}/${q}+${id}`);
  return out;
}

export function rewriteHtml(html, base = "/aura3d", prefixes = ASSET_PREFIXES) {
  const { BASE } = makePrefixContext(base, prefixes);
  if (!BASE) return html;
  // 1. Standard HTML attributes carrying single root-relative paths.
  let out = html.replace(
    /\b(href|src|action|poster|data-src|data-href|data-url|data-audio|data-demo-route|data-play|data-guide|data-poster|data-clip|data-poster-image|data-route)=(["'])(\/(?!\/)[^"']*)\2/gi,
    (_m, attr, quote, val) => `${attr}=${quote}${prefixPath(val, BASE)}${quote}`,
  );
  // 2. srcset / imagesrcset attributes (comma-separated candidate URLs).
  out = out.replace(
    /\b(srcset|imagesrcset)=(["'])([^"']+)\2/gi,
    (_m, attr, quote, val) => `${attr}=${quote}${rewriteSrcset(val, BASE)}${quote}`,
  );
  // 3. CSS url(/...) and @import "/..." inside inline <style> blocks and style="" attributes.
  out = rewriteCss(out, BASE, prefixes);
  // 4. Inline <script> blocks (skip application/ld+json which carries absolute canonical URLs).
  out = out.replace(
    /(<script\b([^>]*)>)([\s\S]*?)(<\/script>)/gi,
    (full, openTag, attrs, body, closeTag) => {
      if (/\btype\s*=\s*["']application\/ld\+json["']/i.test(attrs)) return full;
      if (!body || !body.trim()) return full;
      return `${openTag}${rewriteJs(body, BASE, prefixes)}${closeTag}`;
    },
  );
  // 5. Meta refresh url=/... and inline window.location.replace/assign("/...")
  out = out.replace(/content=(["'])0;url=(\/[^"']+)\1/gi, (_m, q, val) => `content=${q}0;url=${prefixPath(val, BASE)}${q}`);
  out = out.replace(
    /window\.location\.(replace|assign)\((["'])(\/[^"']+)\2\)/gi,
    (_m, method, q, val) => `window.location.${method}(${q}${prefixPath(val, BASE)}${q})`,
  );
  return out;
}

export function rewriteWebmanifest(text, base = "/aura3d") {
  const BASE = base.replace(/\/+$/, "");
  if (!BASE) return text;
  try {
    const manifest = JSON.parse(text);
    if (typeof manifest.start_url === "string") manifest.start_url = prefixPath(manifest.start_url, BASE);
    if (typeof manifest.scope === "string") manifest.scope = prefixPath(manifest.scope, BASE);
    if (Array.isArray(manifest.icons)) {
      for (const icon of manifest.icons) {
        if (typeof icon.src === "string") icon.src = prefixPath(icon.src, BASE);
      }
    }
    return JSON.stringify(manifest, null, 2) + "\n";
  } catch {
    return text;
  }
}

export function applySubpathToDir(distDir = defaultDistDir, rawBase = process.env.AURA3D_BASE_PATH ?? "/aura3d") {
  const BASE = rawBase.replace(/\/+$/, "");
  if (!BASE) {
    console.log("apply-subpath: AURA3D_BASE_PATH is empty; skipping subpath rewrite.");
    return { changed: 0, total: 0, base: BASE };
  }
  if (!BASE.startsWith("/")) {
    throw new Error(`apply-subpath: AURA3D_BASE_PATH must start with '/', got "${BASE}"`);
  }

  const prefixes = collectPrefixes(distDir);
  const files = walk(distDir);
  let changed = 0;
  for (const file of files) {
    const before = readFileSync(file, "utf8");
    let after = before;
    if (file.endsWith(".html")) after = rewriteHtml(before, BASE, prefixes);
    else if (file.endsWith(".css")) after = rewriteCss(before, BASE, prefixes);
    else if (file.endsWith(".js") || file.endsWith(".mjs")) after = rewriteJs(before, BASE, prefixes);
    else if (file.endsWith(".webmanifest")) after = rewriteWebmanifest(before, BASE);

    if (after !== before) {
      writeFileSync(file, after, "utf8");
      changed += 1;
    }
  }
  console.log(`apply-subpath: rewrote ${changed}/${files.length} built files for basePath="${BASE}".`);
  return { changed, total: files.length, base: BASE };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  applySubpathToDir();
}
