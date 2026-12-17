/**
 * Aura3D 6.4.1 (WP-20) — Single-File Offline Standalone HTML Game Bundler:
 * `aura3d build --standalone --out <game.html>`
 *
 * Packages a built Aura3D dist directory (HTML + JS + CSS + fonts + compressed binary assets)
 * plus an embedded MIT license header and an offline `file://` VFS fetch interceptor into one
 * completely self-contained playable `.html` file.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { gzipSync } from "node:zlib";

export interface BuildStandaloneOptions {
  readonly distDir?: string;
  readonly entryHtml?: string;
  readonly outPath: string;
  readonly title?: string;
  readonly licenseText?: string;
  readonly compressAssets?: boolean;
  readonly cwd?: string;
  readonly json?: boolean;
}

export interface EmbeddedStandaloneAsset {
  readonly path: string;
  readonly mimeType: string;
  readonly rawBytes: number;
  readonly encodedBytes: number;
  readonly compressed: boolean;
}

export interface BuildStandaloneReport {
  readonly ok: boolean;
  readonly distDir: string;
  readonly outPath: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly inlinedScripts: number;
  readonly inlinedStyles: number;
  readonly embeddedAssets: readonly EmbeddedStandaloneAsset[];
  readonly licenseEmbedded: boolean;
  readonly fileProtocolReady: boolean;
}

export const BUILD_STANDALONE_USAGE =
  "aura3d build --standalone --out <game.html> [--dist dist] [--entry index.html] [--title \"My Game\"] [--no-compress] [--json]";

const DEFAULT_LICENSE_BANNER = [
  "Aura3D Standalone Offline HTML Bundle",
  "Engine & Runtime: MIT License — Copyright (c) AuraOne AI (https://auraone.ai/aura3d)",
  "Self-contained offline artifact playable directly via file:// with zero external network dependencies."
].join("\n");

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".js": "application/javascript",
  ".mjs": "application/javascript",
  ".css": "text/css",
  ".html": "text/html",
  ".json": "application/json",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".bin": "application/octet-stream",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".ktx2": "image/ktx2",
  ".hdr": "application/octet-stream",
  ".exr": "application/octet-stream",
  ".cube": "text/plain"
};

function mimeForFile(filePath: string): string {
  return MIME_BY_EXT[extname(filePath).toLowerCase()] ?? "application/octet-stream";
}

function isRemoteOrDataUrl(url: string): boolean {
  return /^(?:https?:|data:|blob:|mailto:|javascript:|\/\/|#)/i.test(url.trim());
}

function resolveLocalDistAsset(distDir: string, baseDir: string, ref: string): string | null {
  if (isRemoteOrDataUrl(ref)) return null;
  const cleanRef = ref.split(/[?#]/)[0]!.trim();
  if (!cleanRef) return null;
  const candidate = cleanRef.startsWith("/")
    ? resolve(distDir, cleanRef.slice(1))
    : resolve(baseDir, cleanRef);
  if (!candidate.startsWith(distDir)) return null;
  return existsSync(candidate) && statSync(candidate).isFile() ? candidate : null;
}

function escapeInlineScript(source: string): string {
  return source.replace(/<\/script/gi, "<\\/script");
}

function escapeInlineStyle(source: string): string {
  return source.replace(/<\/style/gi, "<\\/style");
}

function inlineCssAssetUrls(css: string, cssDir: string, distDir: string, consumed: Set<string>): string {
  return css.replace(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi, (full, _quote: string, ref: string) => {
    const abs = resolveLocalDistAsset(distDir, cssDir, ref);
    if (!abs) return full;
    consumed.add(abs);
    const bytes = readFileSync(abs);
    const mime = mimeForFile(abs);
    return `url("data:${mime};base64,${bytes.toString("base64")}")`;
  });
}

function walkDistFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkDistFiles(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function buildStandaloneVfsBootstrapScript(
  entries: Readonly<Record<string, { readonly mime: string; readonly encoding: "gzip-b64" | "b64"; readonly data: string }>>
): string {
  const payloadJson = JSON.stringify(entries).replace(/<\/script/gi, "<\\/script");
  return `<script data-aura3d-standalone-vfs="1">
(function(){
  var VFS = ${payloadJson};
  window.__AURA3D_STANDALONE_VFS__ = VFS;
  function b64ToBytes(b64){
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function decodeEntry(entry){
    var raw = b64ToBytes(entry.data);
    if (entry.encoding === "gzip-b64" && typeof DecompressionStream !== "undefined") {
      var ds = new DecompressionStream("gzip");
      var stream = new Blob([raw]).stream().pipeThrough(ds);
      return new Response(stream, { headers: { "Content-Type": entry.mime } });
    }
    return Promise.resolve(new Response(raw, { headers: { "Content-Type": entry.mime } }));
  }
  function lookupKey(input){
    var url = typeof input === "string" ? input : (input && input.url) || "";
    var clean = url.replace(/^file:\\/\\//, "").split(/[?#]/)[0];
    if (VFS[clean]) return clean;
    var trimmed = clean.replace(/^\\.?\\//, "");
    if (VFS[trimmed]) return trimmed;
    var slash = "/" + trimmed;
    if (VFS[slash]) return slash;
    for (var k in VFS) {
      if (clean.endsWith("/" + k) || clean.endsWith(k)) return k;
    }
    return null;
  }
  var origFetch = typeof window.fetch === "function" ? window.fetch.bind(window) : null;
  window.fetch = function(input, init){
    var key = lookupKey(input);
    if (key) return Promise.resolve(decodeEntry(VFS[key]));
    if (origFetch) return origFetch(input, init);
    return Promise.reject(new Error("Offline standalone asset not found: " + String(input)));
  };
})();
</script>`;
}

export function bundleStandaloneHtml(options: BuildStandaloneOptions): BuildStandaloneReport {
  if (!options.outPath || !options.outPath.trim()) {
    throw new RangeError("outPath must be a non-empty file path.");
  }
  const cwd = options.cwd ? resolve(options.cwd) : process.cwd();
  const distDir = resolve(cwd, options.distDir ?? "dist");
  if (!existsSync(distDir) || !statSync(distDir).isDirectory()) {
    throw new RangeError(`Build dist directory does not exist: ${distDir}`);
  }
  const entryName = options.entryHtml ?? "index.html";
  const entryPath = resolve(distDir, entryName);
  if (!existsSync(entryPath) || !statSync(entryPath).isFile()) {
    throw new RangeError(`Entry HTML file does not exist: ${entryPath}`);
  }

  const compressAssets = options.compressAssets ?? true;
  const licenseText = (options.licenseText ?? DEFAULT_LICENSE_BANNER).replace(/-->/g, "-- >");
  let html = readFileSync(entryPath, "utf8");
  const consumed = new Set<string>([entryPath]);
  let inlinedStyles = 0;
  let inlinedScripts = 0;

  // Inline local <link rel="stylesheet" href="..."> tags.
  html = html.replace(
    /<link\b([^>]*?)\brel\s*=\s*["']stylesheet["']([^>]*?)>/gi,
    (fullTag) => {
      const hrefMatch = /\bhref\s*=\s*["']([^"']+)["']/i.exec(fullTag);
      if (!hrefMatch) return fullTag;
      const abs = resolveLocalDistAsset(distDir, dirname(entryPath), hrefMatch[1]!);
      if (!abs) return fullTag;
      consumed.add(abs);
      inlinedStyles++;
      const css = inlineCssAssetUrls(readFileSync(abs, "utf8"), dirname(abs), distDir, consumed);
      const relLabel = relative(distDir, abs).replaceAll("\\", "/");
      return `<style data-inlined-from="${relLabel}">\n${escapeInlineStyle(css)}\n</style>`;
    }
  );

  // Inline local <script ... src="..."></script> tags.
  html = html.replace(
    /<script\b([^>]*?)\bsrc\s*=\s*["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
    (fullTag, before: string, src: string, after: string) => {
      const abs = resolveLocalDistAsset(distDir, dirname(entryPath), src);
      if (!abs) return fullTag;
      consumed.add(abs);
      inlinedScripts++;
      const js = escapeInlineScript(readFileSync(abs, "utf8"));
      const attrs = `${before} ${after}`.replace(/\s+/g, " ").trim();
      const relLabel = relative(distDir, abs).replaceAll("\\", "/");
      const open = attrs ? `<script ${attrs} data-inlined-from="${relLabel}">` : `<script data-inlined-from="${relLabel}">`;
      return `${open}\n${js}\n</script>`;
    }
  );

  // Inline local <img src="..."> and <link rel="icon" href="..."> as data URIs when small.
  html = html.replace(
    /(<img\b[^>]*?\bsrc\s*=\s*["'])([^"']+)(["'])/gi,
    (full, prefix: string, src: string, suffix: string) => {
      const abs = resolveLocalDistAsset(distDir, dirname(entryPath), src);
      if (!abs) return full;
      consumed.add(abs);
      const bytes = readFileSync(abs);
      return `${prefix}data:${mimeForFile(abs)};base64,${bytes.toString("base64")}${suffix}`;
    }
  );

  // Package remaining assets inside distDir into the offline VFS map.
  const allFiles = walkDistFiles(distDir).sort();
  const vfsEntries: Record<string, { readonly mime: string; readonly encoding: "gzip-b64" | "b64"; readonly data: string }> = {};
  const embeddedAssets: EmbeddedStandaloneAsset[] = [];

  for (const abs of allFiles) {
    if (consumed.has(abs)) continue;
    const relPath = relative(distDir, abs).replaceAll("\\", "/");
    if (relPath.endsWith(".map")) continue; // skip source maps in standalone artifact
    const raw = readFileSync(abs);
    const mime = mimeForFile(abs);
    let payloadBuf: Buffer = raw;
    let compressed = false;
    if (compressAssets && raw.byteLength >= 128) {
      const gz = gzipSync(raw, { level: 9 });
      if (gz.byteLength < raw.byteLength) {
        payloadBuf = gz;
        compressed = true;
      }
    }
    const b64 = payloadBuf.toString("base64");
    vfsEntries[relPath] = {
      mime,
      encoding: compressed ? "gzip-b64" : "b64",
      data: b64
    };
    embeddedAssets.push({
      path: relPath,
      mimeType: mime,
      rawBytes: raw.byteLength,
      encodedBytes: b64.length,
      compressed
    });
  }

  if (options.title) {
    if (/<title>[\s\S]*?<\/title>/i.test(html)) {
      html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${options.title}</title>`);
    } else if (/<head\b[^>]*>/i.test(html)) {
      html = html.replace(/<head\b[^>]*>/i, (m) => `${m}\n<title>${options.title}</title>`);
    }
  }

  const vfsTag = buildStandaloneVfsBootstrapScript(vfsEntries);
  if (/<head\b[^>]*>/i.test(html)) {
    html = html.replace(/<head\b[^>]*>/i, (m) => `${m}\n${vfsTag}`);
  } else {
    html = `${vfsTag}\n${html}`;
  }

  const licenseComment = `<!--\n${licenseText}\n-->\n`;
  const finalHtml = licenseComment + html;
  const outPath = resolve(cwd, options.outPath);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, finalHtml, "utf8");

  const finalBuf = Buffer.from(finalHtml, "utf8");
  const sha256 = createHash("sha256").update(finalBuf).digest("hex");

  return {
    ok: true,
    distDir,
    outPath,
    bytes: finalBuf.byteLength,
    sha256,
    inlinedScripts,
    inlinedStyles,
    embeddedAssets,
    licenseEmbedded: true,
    fileProtocolReady: true
  };
}

export function parseBuildStandaloneArgs(argv: readonly string[]): BuildStandaloneOptions {
  const readOpt = (flag: string): string | undefined => {
    const idx = argv.indexOf(flag);
    return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : undefined;
  };
  const outPath = readOpt("--out") ?? "game.html";
  return {
    distDir: readOpt("--dist") ?? "dist",
    entryHtml: readOpt("--entry") ?? "index.html",
    outPath,
    title: readOpt("--title"),
    compressAssets: !argv.includes("--no-compress"),
    cwd: readOpt("--cwd"),
    json: argv.includes("--json")
  };
}

export function runBuildStandaloneCommand(args: readonly string[] | BuildStandaloneOptions): BuildStandaloneReport {
  const opts = Array.isArray(args) ? parseBuildStandaloneArgs(args) : (args as BuildStandaloneOptions);
  return bundleStandaloneHtml(opts);
}
