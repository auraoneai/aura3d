#!/usr/bin/env node
// Wraps every built HTML page in marketing/dist with a single outer Cloudflare Email Address
// Obfuscation opt-out pair (`<!--email_off-->...<!--/email_off-->`) outside `<html>` while
// keeping `<!doctype html>` at byte 0 so standards mode and client-side hydration stay untouched.
// Strips any nested inner `<!--email_off-->` / `<!--/email_off-->` markers first because
// Cloudflare's proxy treats `<!--/email_off-->` as a flat toggle rather than a nested stack:
// an inner closing tag would otherwise re-enable obfuscation for the remainder of the page.
import { readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const marketingDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(marketingDir, "dist");
const SKIP = new Set(["node_modules", "assets", "aura-assets", "aura-decoders", "aura-environments", "models", "hdri", "packs", "probes", "luts"]);

export function wrapHtmlEmailOff(html) {
  // Strip all existing email_off markers (both inner and outer) so only one canonical outer pair exists.
  const stripped = html
    .replace(/<!--\/?email_off-->\r?\n?/gi, "")
    .replace(/\n{3,}/g, "\n\n");

  let out = stripped;
  if (/^<!doctype html>/i.test(out)) {
    out = out.replace(/^(<!doctype html>)[ \t]*\r?\n?/i, "$1\n<!--email_off-->\n");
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

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
}

if (isMainModule()) {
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
