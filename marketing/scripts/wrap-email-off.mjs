#!/usr/bin/env node
// Wraps every built HTML page in marketing/dist with Cloudflare Email Address Obfuscation
// opt-out comments (`<!--email_off-->...<!--/email_off-->`) outside `<html>` while keeping
// `<!doctype html>` at byte 0 so standards mode and client-side hydration stay untouched.
// Prevents Cloudflare from mangling visible support emails and npm `@version` tokens into
// `[email protected]` and broken 404 `/cdn-cgi/l/email-protection` links.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const marketingDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(marketingDir, "dist");
const SKIP = new Set(["node_modules", "assets", "aura-assets", "aura-decoders", "aura-environments", "models", "hdri", "packs", "probes", "luts"]);

export function wrapHtmlEmailOff(html) {
  const trimmed = html.trimEnd();
  const hasTopWrap = /^<!doctype html>\s*<!--email_off-->/i.test(trimmed) || /^<!--email_off-->/i.test(trimmed);
  const hasBottomWrap = /<!--\/email_off-->$/i.test(trimmed);
  if (hasTopWrap && hasBottomWrap) return html;

  let out = html;
  if (/^<!doctype html>/i.test(out)) {
    out = out.replace(/^(<!doctype html>\s*)/i, "$1<!--email_off-->\n");
  } else {
    out = `<!--email_off-->\n${out}`;
  }
  if (/<\/html>\s*$/i.test(out)) {
    out = out.replace(/(<\/html>)\s*$/i, "$1\n<!--/email_off-->\n");
  } else {
    out = `${out.trimEnd()}\n<!--/email_off-->\n`;
  }
  return out;
}

function htmlFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return SKIP.has(entry.name) || entry.name.endsWith("-fonts") ? [] : htmlFiles(path);
    return entry.name.endsWith(".html") ? [path] : [];
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const targetDir = process.argv[2] ? resolve(process.argv[2]) : dist;
  let wrapped = 0;
  for (const file of htmlFiles(targetDir)) {
    const html = readFileSync(file, "utf8");
    const next = wrapHtmlEmailOff(html);
    if (next !== html) {
      writeFileSync(file, next, "utf8");
      wrapped += 1;
    }
  }
  console.log(`wrap-email-off: protected ${wrapped} built HTML page(s) in ${targetDir}`);
}
