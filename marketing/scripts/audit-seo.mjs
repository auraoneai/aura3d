#!/usr/bin/env node
// Served-HTML SEO + AEO auditor for https://aura3d.auraone.ai (or local preview origin).
// Audits 100% of sitemap URLs over HTTP plus robots.txt, sitemap.xml, llms*.txt,
// .well-known/llms*.txt, IndexNow key files, site.webmanifest and OG image HTTP 200 checks.
//
// Usage:
//   node marketing/scripts/audit-seo.mjs [--origin http://127.0.0.1:4110] [--out path/to/report.json]
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const CANONICAL_ORIGIN = (process.env.AURA3D_SITE_URL ?? "https://auraone.ai/aura3d").replace(/\/+$/, "");
const CANONICAL_URL = new URL(CANONICAL_ORIGIN);
const BASE_PATH = CANONICAL_URL.pathname.replace(/\/+$/, "");
const stripBase = (p) => (BASE_PATH && p.startsWith(BASE_PATH) ? (p.slice(BASE_PATH.length) || "/") : p);
const args = process.argv.slice(2);
const originIdx = args.indexOf("--origin");
const outIdx = args.indexOf("--out");
const TARGET_ORIGIN = (originIdx !== -1 ? args[originIdx + 1] : CANONICAL_ORIGIN).replace(/\/+$/, "");
const OUT_PATH = outIdx !== -1 ? resolve(args[outIdx + 1]) : null;

const decode = (s = "") =>
  String(s)
    .replaceAll("&amp;", "&")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&rsquo;", "’")
    .replaceAll("&lsquo;", "‘")
    .replaceAll("&ldquo;", "“")
    .replaceAll("&rdquo;", "”")
    .replaceAll("&mdash;", "—")
    .replaceAll("&ndash;", "–")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replace(/\s+/g, " ")
    .trim();

const stripTags = (s = "") => decode(String(s).replace(/<[^>]+>/g, " "));

async function fetchText(pathOrUrl) {
  const url = pathOrUrl.startsWith("http") ? pathOrUrl : `${TARGET_ORIGIN}${pathOrUrl}`;
  const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(25_000) });
  const text = await res.text();
  return { url, status: res.status, headers: Object.fromEntries(res.headers.entries()), text };
}

async function fetchStatus(pathOrUrl) {
  const url = pathOrUrl.startsWith("http") ? pathOrUrl : `${TARGET_ORIGIN}${pathOrUrl}`;
  const res = await fetch(url, { method: "GET", redirect: "follow", signal: AbortSignal.timeout(20_000) });
  return { url, status: res.status, contentType: res.headers.get("content-type") ?? "" };
}

function extractMeta(html, attrName, attrVal) {
  const re1 = new RegExp(`<meta\\b[^>]*\\b${attrName}=["']${attrVal}["'][^>]*\\bcontent=["']([^"']*)["'][^>]*>`, "i");
  const re2 = new RegExp(`<meta\\b[^>]*\\bcontent=["']([^"']*)["'][^>]*\\b${attrName}=["']${attrVal}["'][^>]*>`, "i");
  const raw = re1.exec(html)?.[1] ?? re2.exec(html)?.[1] ?? "";
  return decode(raw);
}

function collectNodeIds(node, ids = []) {
  if (!node || typeof node !== "object") return ids;
  if (Array.isArray(node)) {
    for (const item of node) collectNodeIds(item, ids);
    return ids;
  }
  // Only count defining nodes (nodes that declare @type alongside @id), not bare { "@id": "..." } references.
  if (typeof node["@id"] === "string" && node["@type"]) {
    ids.push(`${node["@id"]}::${Array.isArray(node["@type"]) ? node["@type"].join(",") : node["@type"]}`);
  }
  for (const [k, v] of Object.entries(node)) {
    if (k === "@context") continue;
    if (v && typeof v === "object") collectNodeIds(v, ids);
  }
  return ids;
}

function collectTypes(node, types = []) {
  if (!node || typeof node !== "object") return types;
  if (Array.isArray(node)) {
    for (const item of node) collectTypes(item, types);
    return types;
  }
  if (node["@type"]) {
    const t = Array.isArray(node["@type"]) ? node["@type"] : [node["@type"]];
    types.push(...t);
  }
  if (Array.isArray(node["@graph"])) collectTypes(node["@graph"], types);
  return types;
}

async function run() {
  const failures = [];
  const warnings = [];
  const routeResults = [];
  const ogImagesToCheck = new Set();

  // 1. Discovery & system endpoints
  const sitemapRes = await fetchText("/sitemap.xml");
  if (sitemapRes.status !== 200) failures.push(`GET /sitemap.xml returned HTTP ${sitemapRes.status}`);

  const urlBlocks = [...sitemapRes.text.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((m) => m[1]);
  const sitemapUrls = urlBlocks.map((b) => b.match(/<loc>([^<]+)<\/loc>/)?.[1]?.trim()).filter(Boolean);
  const lastmodDates = urlBlocks.map((b) => b.match(/<lastmod>(\d{4}-\d{2}-\d{2})<\/lastmod>/)?.[1] ?? null);

  if (sitemapUrls.length === 0) failures.push("sitemap.xml contains 0 URLs");
  if (new Set(sitemapUrls).size !== sitemapUrls.length) failures.push("sitemap.xml contains duplicate <loc> entries");
  const missingLastmod = lastmodDates.filter((d) => !d).length;
  if (missingLastmod > 0) failures.push(`sitemap.xml has ${missingLastmod} URL(s) missing <lastmod>`);
  const uniqueLastmods = new Set(lastmodDates.filter(Boolean)).size;
  if (uniqueLastmods < 2) failures.push(`sitemap.xml <lastmod> dates are not varied (${uniqueLastmods} unique date)`);

  const robotsRes = await fetchText("/robots.txt");
  if (robotsRes.status !== 200) failures.push(`GET /robots.txt returned HTTP ${robotsRes.status}`);
  for (const bot of ["Googlebot", "Bingbot", "GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "PerplexityBot", "Applebot", "Google-Extended"]) {
    if (!robotsRes.text.includes(`User-agent: ${bot}`)) failures.push(`robots.txt missing User-agent: ${bot}`);
  }
  if (!robotsRes.text.includes(`Sitemap: ${CANONICAL_ORIGIN}/sitemap.xml`)) {
    failures.push(`robots.txt missing canonical Sitemap: ${CANONICAL_ORIGIN}/sitemap.xml`);
  }

  const llmsRes = await fetchText("/llms.txt");
  const llmsFullRes = await fetchText("/llms-full.txt");
  const wkLlmsRes = await fetchText("/.well-known/llms.txt");
  const wkLlmsFullRes = await fetchText("/.well-known/llms-full.txt");
  for (const [label, res] of [
    ["/llms.txt", llmsRes],
    ["/llms-full.txt", llmsFullRes],
    ["/.well-known/llms.txt", wkLlmsRes],
    ["/.well-known/llms-full.txt", wkLlmsFullRes],
  ]) {
    if (res.status !== 200) failures.push(`GET ${label} returned HTTP ${res.status}`);
  }
  if (llmsRes.status === 200 && wkLlmsRes.status === 200 && llmsRes.text !== wkLlmsRes.text) {
    failures.push("/.well-known/llms.txt does not match /llms.txt");
  }
  if (llmsFullRes.status === 200 && wkLlmsFullRes.status === 200 && llmsFullRes.text !== wkLlmsFullRes.text) {
    failures.push("/.well-known/llms-full.txt does not match /llms-full.txt");
  }
  const llmsFullBytes = Buffer.byteLength(llmsFullRes.text, "utf8");
  if (llmsFullBytes >= 600 * 1024) failures.push(`/llms-full.txt exceeds 600 KB budget (${llmsFullBytes} bytes)`);

  for (const loc of sitemapUrls) {
    if (!llmsFullRes.text.includes(`](${loc})`)) {
      failures.push(`/llms-full.txt omits sitemap route ${loc}`);
    }
  }

  const indexNowRes = await fetchText("/indexnow-key.txt");
  if (indexNowRes.status !== 200) {
    failures.push(`GET /indexnow-key.txt returned HTTP ${indexNowRes.status}`);
  } else {
    const key = indexNowRes.text.trim();
    if (!/^[a-z0-9]{8,128}$/i.test(key)) failures.push(`Invalid IndexNow key in /indexnow-key.txt: ${key}`);
    const namedRes = await fetchText(`/${key}.txt`);
    if (namedRes.status !== 200 || namedRes.text.trim() !== key) {
      failures.push(`GET /${key}.txt failed or mismatched /indexnow-key.txt (status=${namedRes.status})`);
    }
  }

  const feedRes = await fetchText("/feed.xml");
  if (feedRes.status !== 200 || !feedRes.text.includes("<feed ")) failures.push(`GET /feed.xml failed (HTTP ${feedRes.status})`);

  const manifestRes = await fetchText("/site.webmanifest");
  if (manifestRes.status !== 200) failures.push(`GET /site.webmanifest returned HTTP ${manifestRes.status}`);

  // 2. Audit 100% of sitemap routes over HTTP
  const titlesSeen = new Map();
  const descsSeen = new Map();
  const counters = {
    totalRoutes: sitemapUrls.length,
    http200Count: 0,
    noindexCount: 0,
    marketingRoutes: 0,
    docsRoutes: 0,
    docsWithFaq: 0,
    docsWithUnifiedOrg: 0,
    marketingWithAnswerFirst: 0,
    marketingWithQuestionH2: 0,
    docsWithConversionCta: 0,
    docsWithToolkitStrip: 0,
    nonHomeWithBreadcrumb: 0,
    nonHomeTotal: 0,
    jsonLdParseErrors: 0,
    jsonLdIdCollisions: 0,
  };

  for (const canonicalUrl of sitemapUrls) {
    const pathname = stripBase(new URL(canonicalUrl).pathname);
    const isHome = pathname === "/";
    const isDocs = pathname === "/docs/" || pathname.startsWith("/docs/");
    const isMarketing = isHome || isDocs;
    if (isMarketing) counters.marketingRoutes += 1;
    if (isDocs) counters.docsRoutes += 1;
    if (!isHome) counters.nonHomeTotal += 1;

    const res = await fetchText(pathname);
    const routeFails = [];
    const routeWarns = [];

    if (res.status !== 200) {
      routeFails.push(`HTTP ${res.status}`);
    } else {
      counters.http200Count += 1;
    }

    const html = res.text;
    const robotsMeta = extractMeta(html, "name", "robots");
    const xRobots = res.headers["x-robots-tag"] ?? "";
    if (/noindex/i.test(robotsMeta) || /noindex/i.test(xRobots)) {
      counters.noindexCount += 1;
      routeFails.push(`sitemap route has noindex (meta="${robotsMeta}", header="${xRobots}")`);
    }

    const title = decode(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "");
    const description = extractMeta(html, "name", "description");
    const canonical = html.match(/<link\b[^>]*\brel=["']canonical["'][^>]*\bhref=["']([^"']+)["'][^>]*>/i)?.[1]
      ?? html.match(/<link\b[^>]*\bhref=["']([^"']+)["'][^>]*\brel=["']canonical["'][^>]*>/i)?.[1]
      ?? "";

    if (!title) routeFails.push("missing <title>");
    if (title.length > 60) routeFails.push(`title too long (${title.length} > 60): ${title}`);
    if (title.length < 25) {
      if (isMarketing) routeFails.push(`title too short (${title.length} < 25): ${title}`);
      else routeWarns.push(`out-of-scope app title < 25 chars (${title.length}): ${title}`);
    }
    if (/(\|\s*Aura3D\s*){2,}/i.test(title)) routeFails.push(`duplicate brand suffix in title: ${title}`);

    if (!description) routeFails.push("missing meta description");
    if (description.length < 70 || description.length > 160) {
      routeFails.push(`meta description length ${description.length} outside 70-160`);
    } else if (isMarketing && description.length > 155) {
      routeFails.push(`marketing meta description length ${description.length} > 155`);
    }

    if (title) {
      if (titlesSeen.has(title)) routeFails.push(`duplicate <title> shared with ${titlesSeen.get(title)}`);
      else titlesSeen.set(title, pathname);
    }
    if (description) {
      if (descsSeen.has(description)) routeFails.push(`duplicate meta description shared with ${descsSeen.get(description)}`);
      else descsSeen.set(description, pathname);
    }

    if (canonical !== canonicalUrl) {
      routeFails.push(`canonical mismatch: expected ${canonicalUrl}, got ${canonical || "(none)"}`);
    }

    const ogTitle = extractMeta(html, "property", "og:title");
    const ogDesc = extractMeta(html, "property", "og:description");
    const ogUrl = extractMeta(html, "property", "og:url");
    const ogType = extractMeta(html, "property", "og:type");
    const ogImage = extractMeta(html, "property", "og:image");
    const twCard = extractMeta(html, "name", "twitter:card");
    const twImage = extractMeta(html, "name", "twitter:image");
    if (!ogTitle) routeFails.push("missing og:title");
    if (!ogDesc) routeFails.push("missing og:description");
    if (ogUrl !== canonicalUrl) routeFails.push(`og:url mismatch: ${ogUrl}`);
    if (!ogType) routeFails.push("missing og:type");
    if (!ogImage) routeFails.push("missing og:image");
    else ogImagesToCheck.add(stripBase(new URL(ogImage).pathname));
    if (!twCard) routeFails.push("missing twitter:card");
    if (!twImage) routeFails.push("missing twitter:image");

    const h1Count = (html.match(/<h1[\s>]/gi) ?? []).length;
    if (h1Count !== 1) routeFails.push(`expected 1 <h1>, found ${h1Count}`);

    // Image alt check (WCAG 1.1.1: every <img> must declare alt; marketing pages require non-empty alt unless decorative)
    for (const imgMatch of html.matchAll(/<img\b[^>]*>/gi)) {
      const tag = imgMatch[0];
      if (/aria-hidden=["']true["']|role=["']presentation["']/i.test(tag)) continue;
      if (isMarketing) {
        if (!/\balt=["'][^"']+["']/i.test(tag)) {
          routeFails.push(`<img> missing non-empty alt: ${tag.slice(0, 80)}`);
        }
      } else if (!/\balt=["'][^"']*["']/i.test(tag)) {
        routeFails.push(`<img> missing alt attribute: ${tag.slice(0, 80)}`);
      }
    }

    // Crawl-budget guard: internal parameterized links (?...) and raw .glb download links must carry rel="nofollow".
    for (const aMatch of html.matchAll(/<a\b[^>]*>/gi)) {
      const tag = aMatch[0];
      const href = /\bhref=["']([^"']*)["']/i.exec(tag)?.[1] ?? "";
      if (!href || href.startsWith("#") || /^(?:mailto|tel|javascript):/i.test(href)) continue;
      let parsed;
      try {
        parsed = new URL(href, canonicalUrl);
      } catch {
        continue;
      }
      if (parsed.origin !== CANONICAL_URL.origin) continue;
      const needsNofollow = parsed.search.length > 0 || parsed.pathname.toLowerCase().endsWith(".glb");
      if (!needsNofollow) continue;
      const rel = /\brel=["']([^"']*)["']/i.exec(tag)?.[1] ?? "";
      const relTokens = rel.toLowerCase().split(/\s+/).filter(Boolean);
      if (!relTokens.includes("nofollow")) {
        routeFails.push(`internal parameterized or .glb link missing rel="nofollow": ${href}`);
      }
    }

    // JSON-LD parsing, XSS check, @id collision check, BreadcrumbList & FAQPage parity
    const ldScripts = [...html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
    if (ldScripts.length === 0) routeFails.push("missing JSON-LD");
    const allTypes = [];
    const seenDefIds = new Set();
    let faqLdQuestions = null;

    for (const m of ldScripts) {
      const raw = m[1];
      if (raw.includes("<")) routeFails.push("JSON-LD contains unescaped '<' character");
      try {
        const parsed = JSON.parse(raw);
        allTypes.push(...collectTypes(parsed));
        for (const idKey of collectNodeIds(parsed)) {
          const [idOnly] = idKey.split("::");
          if (seenDefIds.has(idOnly)) {
            counters.jsonLdIdCollisions += 1;
            routeFails.push(`duplicate JSON-LD @id on page: ${idOnly}`);
          }
          seenDefIds.add(idOnly);
        }
        if (parsed["@type"] === "FAQPage" && Array.isArray(parsed.mainEntity)) {
          faqLdQuestions = parsed.mainEntity.map((q) => decode(q.name ?? ""));
        }
      } catch (err) {
        counters.jsonLdParseErrors += 1;
        routeFails.push(`JSON-LD parse error: ${err.message}`);
      }
    }

    if (!isHome) {
      if (allTypes.includes("BreadcrumbList")) counters.nonHomeWithBreadcrumb += 1;
      else routeFails.push("missing BreadcrumbList JSON-LD");
    }

    // Marketing & AEO strict checks
    if (isMarketing) {
      const h2Texts = [...html.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)].map((m) => stripTags(m[1]));
      const hasQuestionH2 = h2Texts.some((h) => /\?$/.test(h));
      if (hasQuestionH2) counters.marketingWithQuestionH2 += 1;
      else routeFails.push("missing question-phrased <h2>");

      const hasAnswerFirst = isHome
        ? /Aura3D is (?:a|the AI-native) TypeScript 3D engine/.test(html)
        : html.includes("doc-answer") && html.includes("Short answer:");
      if (hasAnswerFirst) counters.marketingWithAnswerFirst += 1;
      else routeFails.push("missing answer-first opening paragraph");

      if (/vercel/i.test(html)) routeFails.push("contains non-canonical host mention: Vercel");
    }

    if (isDocs) {
      if (html.includes(`${CANONICAL_ORIGIN}/#organization`)) {
        counters.docsWithUnifiedOrg += 1;
      } else {
        routeFails.push("docs page does not reference unified #organization @id");
      }
      const hasDisconnectedOrg = ldScripts.some((m) => {
        const s = m[1];
        return s.includes('"@type":"Organization"') || s.includes('"@type": "Organization"');
      });
      if (hasDisconnectedOrg) routeFails.push("docs page emits disconnected inline Organization schema");

      if (pathname === "/docs/") {
        if (!allTypes.includes("CollectionPage")) routeFails.push("/docs/ missing CollectionPage schema");
        if (!html.includes('"ItemList"')) routeFails.push("/docs/ missing ItemList schema");
      }

      if (allTypes.includes("FAQPage") && faqLdQuestions && faqLdQuestions.length >= 4) {
        counters.docsWithFaq += 1;
        // Verify 1:1 visible FAQ parity
        const faqBlock = html.match(/<div class="faq-list">([\s\S]*?)<\/div>\s*<\/(?:div|section)>/i)?.[1] ?? "";
        const visibleQs = [...faqBlock.matchAll(/<h3>([\s\S]*?)<\/h3>/gi)].map((m) => stripTags(m[1]));
        if (visibleQs.length !== faqLdQuestions.length) {
          routeFails.push(`FAQ parity mismatch: ${visibleQs.length} visible vs ${faqLdQuestions.length} JSON-LD`);
        }
      } else {
        routeFails.push("docs page missing FAQPage JSON-LD with >= 4 Q&As");
      }

      if (html.includes("data-product=") && html.includes("originRoute=")) {
        counters.docsWithConversionCta += 1;
      } else {
        routeFails.push("docs page missing attributed offering-matched CTA");
      }

      if (html.includes("doc-toolkit-strip")) {
        counters.docsWithToolkitStrip += 1;
      } else {
        routeFails.push("docs page missing mid-funnel .doc-toolkit-strip");
      }
    }

    for (const f of routeFails) failures.push(`${pathname}: ${f}`);
    for (const w of routeWarns) warnings.push(`${pathname}: ${w}`);
    routeResults.push({
      pathname,
      status: res.status,
      titleLen: title.length,
      descLen: description.length,
      h1Count,
      schemaTypes: [...new Set(allTypes)],
      failures: routeFails,
      warnings: routeWarns,
    });
  }

  // 3. Verify 100% of unique og:image paths return HTTP 200
  let ogImagesChecked = 0;
  for (const imgPath of ogImagesToCheck) {
    const res = await fetchStatus(imgPath);
    ogImagesChecked += 1;
    if (res.status !== 200) failures.push(`og:image ${imgPath} returned HTTP ${res.status}`);
  }

  const report = {
    auditedAt: new Date().toISOString(),
    origin: TARGET_ORIGIN,
    summary: {
      ...counters,
      uniqueLastmodDates: uniqueLastmods,
      llmsFullBytes,
      ogImagesChecked,
      failureCount: failures.length,
      warningCount: warnings.length,
    },
    failures,
    warnings,
    routes: routeResults,
  };

  if (OUT_PATH) {
    mkdirSync(dirname(OUT_PATH), { recursive: true });
    writeFileSync(OUT_PATH, JSON.stringify(report, null, 2));
  }

  console.log(`SEO + AEO served-HTML audit against ${TARGET_ORIGIN}`);
  console.log(`  Routes audited: ${counters.totalRoutes} (${counters.http200Count}/${counters.totalRoutes} HTTP 200, ${counters.noindexCount} noindex)`);
  console.log(`  Marketing pages: ${counters.marketingRoutes} (answer-first: ${counters.marketingWithAnswerFirst}/${counters.marketingRoutes}, question-H2: ${counters.marketingWithQuestionH2}/${counters.marketingRoutes})`);
  console.log(`  Docs pages: ${counters.docsRoutes} (FAQPage 1:1: ${counters.docsWithFaq}/${counters.docsRoutes}, unified #org: ${counters.docsWithUnifiedOrg}/${counters.docsRoutes}, attributed CTA: ${counters.docsWithConversionCta}/${counters.docsRoutes}, toolkit strip: ${counters.docsWithToolkitStrip}/${counters.docsRoutes})`);
  console.log(`  Breadcrumbs: ${counters.nonHomeWithBreadcrumb}/${counters.nonHomeTotal} non-home routes`);
  console.log(`  Discovery: sitemap ${uniqueLastmods} varied lastmod dates, llms-full.txt ${Math.round(llmsFullBytes / 1024)} KB, ${ogImagesChecked} OG images HTTP 200`);
  console.log(`  Warnings (out-of-scope apps/*): ${warnings.length}`);
  console.log(`  Failures: ${failures.length}`);
  if (failures.length > 0) {
    for (const f of failures) console.error(`  FAIL: ${f}`);
    process.exit(1);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
