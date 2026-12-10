#!/usr/bin/env node
// Submit all live canonical sitemap URLs for https://aura3d.auraone.ai to IndexNow.
// Reads the active key from marketing/public/indexnow-key.txt (and verifies parity with /<key>.txt).
// Usage:
//   node marketing/scripts/indexnow-submit.mjs [--dry-run] [--origin https://aura3d.auraone.ai]
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const marketingDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = join(marketingDir, "public");
const ORIGIN = (process.argv.includes("--origin")
  ? process.argv[process.argv.indexOf("--origin") + 1]
  : process.env.AURA3D_SITE_URL ?? "https://aura3d.auraone.ai").replace(/\/+$/, "");
const DRY_RUN = process.argv.includes("--dry-run");

export function resolveIndexNowConfig(origin = ORIGIN) {
  const keyFile = join(publicDir, "indexnow-key.txt");
  const fallbackKey = existsSync(keyFile) ? readFileSync(keyFile, "utf8").trim() : "";
  const key = (process.env.INDEXNOW_KEY ?? fallbackKey).trim();
  if (!/^[a-z0-9]{8,128}$/i.test(key)) {
    throw new Error(`indexnow-submit: invalid or missing INDEXNOW_KEY (${key})`);
  }
  const namedKeyFile = join(publicDir, `${key}.txt`);
  const useNamed = existsSync(namedKeyFile) && readFileSync(namedKeyFile, "utf8").trim() === key;
  const keyLocation = `${origin}/${useNamed ? `${key}.txt` : "indexnow-key.txt"}`;
  return { host: new URL(origin).host, key, keyLocation };
}

async function main() {
  const config = resolveIndexNowConfig(ORIGIN);
  const sitemapRes = await fetch(`${ORIGIN}/sitemap.xml`, { signal: AbortSignal.timeout(20_000) });
  if (!sitemapRes.ok) throw new Error(`indexnow-submit: failed to fetch ${ORIGIN}/sitemap.xml (${sitemapRes.status})`);
  const sitemapXml = await sitemapRes.text();
  const urlList = [...new Set([...sitemapXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim()))];
  if (urlList.length === 0) throw new Error("indexnow-submit: sitemap contained 0 URLs");

  // Verify the live keyLocation matches the active key before submitting.
  const keyRes = await fetch(config.keyLocation, { signal: AbortSignal.timeout(15_000) });
  const liveKey = keyRes.ok ? (await keyRes.text()).trim() : "";
  if (!keyRes.ok || liveKey !== config.key) {
    throw new Error(`indexnow-submit: live key verification failed at ${config.keyLocation} (status=${keyRes.status})`);
  }

  const payload = {
    host: config.host,
    key: config.key,
    keyLocation: config.keyLocation,
    urlList,
  };

  if (DRY_RUN) {
    console.log(JSON.stringify({ dryRun: true, host: config.host, keyLocation: config.keyLocation, urlCount: urlList.length }, null, 2));
    return;
  }

  const res = await fetch("https://api.indexnow.org/indexnow", {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30_000),
  });
  const body = await res.text();
  console.log(JSON.stringify({
    endpoint: "https://api.indexnow.org/indexnow",
    status: res.status,
    ok: res.status === 200 || res.status === 202,
    host: config.host,
    keyLocation: config.keyLocation,
    submittedCount: urlList.length,
    responseBody: body.slice(0, 300),
  }, null, 2));
  if (res.status !== 200 && res.status !== 202) {
    process.exit(1);
  }
}

function isMain() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
}

if (isMain()) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
