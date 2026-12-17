#!/usr/bin/env node
/**
 * Renders docs/migration/4-to-5.md into marketing/docs/migration/4-to-5.html, the page behind
 * https://aura3d.auraone.ai/docs/migration/4-to-5 (the URL the 4.x deprecation messages print).
 *
 * The marketing docs are static HTML pages that share one <head>, the site header and footer
 * (tools/site/site-chrome.mjs) and marketing/src/docs.css; this script reuses the <head> of marketing/docs/deployment.html and
 * converts the guide's Markdown subset (headings, paragraphs, lists, task lists, tables, fenced code,
 * inline code, emphasis, links) without a Markdown dependency. Repository-relative links point at the
 * GitHub source; in-page anchors use GitHub heading slugs so `#4-breaking-changes` keeps working.
 *
 * Run from the repo root:  node marketing/scripts/gen-migration-doc.mjs           (write)
 *                          node marketing/scripts/gen-migration-doc.mjs --check   (fail if stale)
 */
import { siteFooter, siteNav } from "../../tools/site/site-chrome.mjs";
import { withSocialCard } from "../../tools/site/social-cards.mjs";
import { faqPageNode, safeJsonLd, techArticleNode } from "./seo-entity-graph.mjs";
import { resolveDocsConversion } from "./conversion-config.mjs";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const marketingDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(marketingDir, "..");
const ORIGIN = (process.env.AURA3D_SITE_URL ?? "https://auraone.ai/aura3d").replace(/\/+$/, "");
const SOURCE_REPO = "https://github.com/auraoneai/aura3d/blob/main";
const SOURCE = "docs/migration/4-to-5.md";
const OUTPUT = join(marketingDir, "docs", "migration", "4-to-5.html");
const ROUTE = "/docs/migration/4-to-5";
const SHELL = join(marketingDir, "docs", "deployment.html");
const CHECK = process.argv.includes("--check");

const escapeHtml = (value) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function slug(text) {
  return text
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/[^\p{Letter}\p{Number}\s_-]/gu, "")
    .trim()
    .replace(/\s/g, "-");
}

function linkTarget(href) {
  if (/^[a-z]+:/i.test(href) || href.startsWith("#")) return href;
  const [path, hash = ""] = href.split("#", 2);
  const repoPath = posix.normalize(posix.join(posix.dirname(SOURCE), path));
  if (repoPath === SOURCE) return hash ? `#${hash}` : ROUTE;
  return `${SOURCE_REPO}/${repoPath}${hash ? `#${hash}` : ""}`;
}

/** Inline Markdown: code spans first (verbatim), then links, strong and emphasis on escaped text. */
function inline(text) {
  const parts = text.split(/(`[^`]+`)/g);
  return parts
    .map((part) => {
      if (part.length > 1 && part.startsWith("`") && part.endsWith("`")) return `<code>${escapeHtml(part.slice(1, -1))}</code>`;
      return escapeHtml(part)
        .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
          const target = linkTarget(href.replace(/&amp;/g, "&"));
          const external = /^https?:/.test(target) && !target.startsWith(ORIGIN);
          return `<a href="${escapeHtml(target)}"${external ? ' rel="noopener"' : ""}>${label}</a>`;
        })
        .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
        .replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, "$1<em>$2</em>");
    })
    .join("")
    .replace(/<code>([^<]*)<\/code>/g, (match) => match.replace(/\\\|/g, "|"));
}

function tableCells(line) {
  const cells = [];
  let current = "";
  const body = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  for (let i = 0; i < body.length; i += 1) {
    if (body[i] === "\\" && body[i + 1] === "|") {
      current += "\\|";
      i += 1;
    } else if (body[i] === "|") {
      cells.push(current.trim());
      current = "";
    } else {
      current += body[i];
    }
  }
  cells.push(current.trim());
  return cells.map((cell) => cell.replace(/\\\|/g, "|"));
}

// Fenced blocks get a header with a copy button; marketing/src/main.ts wires [data-copy-target].
let codeBlocks = 0;
const CODE_LABELS = { bash: "Terminal", sh: "Terminal", shell: "Terminal", ts: "TypeScript", tsx: "TypeScript", js: "JavaScript", json: "JSON", diff: "Diff" };

function renderBlocks(lines) {
  const out = [];
  let i = 0;
  const isBlank = (line) => line.trim() === "";
  const isListItem = (line) => /^(\s*)([-*]|\d+\.)\s+/.test(line);
  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) {
      i += 1;
      continue;
    }
    const fence = line.match(/^(\s*)```(\w*)\s*$/);
    if (fence) {
      const code = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) code.push(lines[i].slice(fence[1].length)), (i += 1);
      i += 1;
      const lang = fence[2] ? ` data-lang="${escapeHtml(fence[2])}"` : "";
      const id = `migration-code-${(codeBlocks += 1)}`;
      out.push(
        `<div class="doc-code-block"><div class="guide-code-head"><span>${CODE_LABELS[fence[2]] ?? "Code"}</span><button type="button" data-copy-target="#${id}"><span data-copy-label aria-live="polite">Copy</span></button></div><pre class="code doc-code" id="${id}"${lang} tabindex="0"><code>${escapeHtml(code.join("\n"))}</code></pre></div>`
      );
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = Math.min(heading[1].length, 4);
      const html = inline(heading[2]);
      out.push(`<h${level} id="${slug(heading[2].replace(/`/g, ""))}">${html}</h${level}>`);
      i += 1;
      continue;
    }
    if (line.trim().startsWith("|") && i + 1 < lines.length && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1])) {
      const head = tableCells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) rows.push(tableCells(lines[i])), (i += 1);
      out.push(
        `<div class="doc-table-wrap" role="region" aria-label="${escapeHtml(head[0].replace(/[`*]/g, ""))} table" tabindex="0"><table>\n<thead><tr>${head.map((cell) => `<th>${inline(cell)}</th>`).join("")}</tr></thead>\n<tbody>\n${rows
          .map((row) => `<tr>${row.map((cell) => `<td>${inline(cell)}</td>`).join("")}</tr>`)
          .join("\n")}\n</tbody>\n</table></div>`
      );
      continue;
    }
    if (isListItem(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items = [];
      while (i < lines.length && (isListItem(lines[i]) || (isBlank(lines[i]) && i + 1 < lines.length && /^\s{2,}\S|^\s*([-*]|\d+\.)\s/.test(lines[i + 1])))) {
        if (isBlank(lines[i])) {
          i += 1;
          continue;
        }
        const marker = lines[i].match(/^(\s*)([-*]|\d+\.)\s+/);
        const indent = marker[0].length;
        const body = [lines[i].slice(indent)];
        i += 1;
        while (i < lines.length && (isBlank(lines[i]) ? i + 1 < lines.length && /^\s{2,}\S/.test(lines[i + 1]) : /^\s{2,}\S/.test(lines[i]) && !isListItem(lines[i]))) {
          body.push(lines[i].slice(Math.min(indent, lines[i].length - lines[i].trimStart().length)));
          i += 1;
        }
        items.push(body);
      }
      const tag = ordered ? "ol" : "ul";
      const rendered = items.map((body) => {
        const task = body[0].match(/^\[( |x)\]\s+(.*)$/i);
        if (task) {
          const checked = task[1].toLowerCase() === "x" ? " checked" : "";
          return `<li class="doc-task"><input type="checkbox" disabled${checked} aria-hidden="true" /> ${inline(task[2])}</li>`;
        }
        if (body.length === 1) return `<li>${inline(body[0])}</li>`;
        return `<li>${renderBlocks(body).join("\n")}</li>`;
      });
      out.push(`<${tag}>\n${rendered.join("\n")}\n</${tag}>`);
      continue;
    }
    const paragraph = [];
    while (i < lines.length && !isBlank(lines[i]) && !/^\s*```/.test(lines[i]) && !/^#{1,6}\s/.test(lines[i]) && !isListItem(lines[i]) && !lines[i].trim().startsWith("|")) {
      paragraph.push(lines[i].trim());
      i += 1;
    }
    out.push(`<p>${inline(paragraph.join(" "))}</p>`);
  }
  return out;
}

function render() {
  const markdown = readFileSync(join(repoRoot, SOURCE), "utf8").replace(/\r\n/g, "\n");
  const lines = markdown.split("\n");
  const titleLine = lines.findIndex((line) => line.startsWith("# "));
  const pageTitle = lines[titleLine].slice(2).trim();
  const version = markdown.match(/^Version:\s*(\S+)/m)?.[1] ?? "5.0.0";
  const repoVersion = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")).version;
  const bodyLines = lines.slice(titleLine + 1).filter((line) => !/^Version:\s/.test(line));
  const body = renderBlocks(bodyLines).join("\n");
  const toc = [...body.matchAll(/<h2 id="([^"]+)">(.*?)<\/h2>/g)]
    .map(([, id, html]) => `<a href="#${id}">${html.replace(/<[^>]+>/g, "")}</a>`)
    .join("");

  const shell = readFileSync(SHELL, "utf8");
  const headEnd = shell.indexOf("</head>");
  if (headEnd < 0 || !shell.includes('data-surface="paper"') || !shell.includes('src="/site-chrome.js')) throw new Error(`gen-migration-doc: shell <head> markers missing in ${SHELL}`);
  const title = "Migrate from Aura3D 4.x to 5";
  const description = "Upgrade from Aura3D 4.x to 5: who is affected, upgrade steps, breaking and behaviour changes, new opt-in features and removed deprecated APIs.";
  const canonical = `${ORIGIN}${ROUTE}`;
  let head = shell.slice(0, headEnd + "</head>".length);
  const replaceOnce = (pattern, value) => {
    if (!pattern.test(head)) throw new Error(`gen-migration-doc: shell head lacks ${pattern}`);
    head = head.replace(pattern, value);
  };
  replaceOnce(/<title>[^<]*<\/title>/, `<title>${escapeHtml(title)}</title>`);
  replaceOnce(/<meta name="description" content="[^"]*" \/>/, `<meta name="description" content="${escapeHtml(description)}" />`);
  replaceOnce(/<meta name="keywords" content="[^"]*" \/>/, `<meta name="keywords" content="Aura3D 5.0 migration, Aura3D upgrade guide, Aura3D breaking changes, @aura3d/engine 5.0.0" />`);
  replaceOnce(/<link rel="canonical" href="[^"]*" \/>/, `<link rel="canonical" href="${canonical}" />`);
  replaceOnce(/<meta property="og:title" content="[^"]*" \/>/, `<meta property="og:title" content="${escapeHtml(title)}" />`);
  replaceOnce(/<meta property="og:description" content="[^"]*" \/>/, `<meta property="og:description" content="${escapeHtml(description)}" />`);
  replaceOnce(/<meta property="og:url" content="[^"]*" \/>/, `<meta property="og:url" content="${canonical}" />`);
  replaceOnce(/<meta name="twitter:title" content="[^"]*" \/>/, `<meta name="twitter:title" content="${escapeHtml(title)}" />`);
  replaceOnce(/<meta name="twitter:description" content="[^"]*" \/>/, `<meta name="twitter:description" content="${escapeHtml(description)}" />`);
  const faqPairs = [
    ["Who needs to run the Aura3D 4.x to 5 migration?", "Any project pinned to @aura3d/engine 4.x. Upgrade every @aura3d/* package together to the same 5.x version, resolve removed deprecated symbols and rebuild."],
    ["Does Aura3D 5 change the default renderer backend?", "No. WebGL2 remains the default when renderer.backend is omitted. Opt into WebGPU with WebGL2 fallback by setting renderer: { backend: \"auto\" }."],
    ["How do I check my upgraded 5.x project before shipping?", "Run npm run build followed by npx @aura3d/cli@latest check-deploy --dist dist --browser to catch missing hashed assets, console errors and failed requests."],
    ["Where do I import createGame in Aura3D 5?", "Import createGame from @aura3d/engine/game. The root @aura3d/engine export throws AuraGameMigrationError pointing to the ./game subpath."],
  ];
  const conv = resolveDocsConversion("migration/4-to-5", repoVersion);
  const internalRel = (href) => (!/^https?:\/\//i.test(href) && (href.includes("?") || /\.glb(?:[?#]|$)/i.test(href)) ? ' rel="nofollow"' : "");
  const articleLd = techArticleNode({
    headline: title,
    description,
    url: canonical,
    version: repoVersion,
    dateModified: "2026-12-09",
    keywords: "Aura3D 5 migration, Aura3D upgrade guide, Aura3D breaking changes",
  });
  const faqLd = faqPageNode(canonical, faqPairs);
  replaceOnce(
    /<script type="application\/ld\+json">[^<]*<\/script>/,
    `<script type="application/ld+json">${safeJsonLd(articleLd)}</script>\n<script type="application/ld+json" id="doc-faq-ld">${safeJsonLd(faqLd)}</script>`
  );
  const open = `\n<body class="guide-page">\n${siteNav({ surface: "paper", current: "docs", main: "#guide-content" })}\n<main id="guide-content">\n`;
  const footer = `</main>\n${siteFooter({ surface: "paper" })}\n<script type="module" src="/marketing/src/main.ts"></script>\n</body>\n</html>\n`;

  const main = `<header class="doc-hero">
  <div class="wrap">
    <div>
      <a class="guide-breadcrumb" href="/docs/">Aura3D documentation</a>
      <h1>${escapeHtml(pageTitle)}</h1>
      <p class="hero-lede">Upgrade every <code>@aura3d/*</code> package together, fix the breaking changes listed below, then rebuild and run <code>check-deploy</code>. WebGL2 stays the default backend.</p>
      <div class="hero-cta">
        <a class="btn btn-primary" href="#3-upgrade-steps">Upgrade steps</a>
        <a class="btn btn-ghost" href="#4-breaking-changes">Breaking changes</a>
      </div>
      <p class="doc-byline">By <a href="/docs/#editorial-transparency">Aura3D Engineering Team</a> (AuraOne, Inc.) · Published <time datetime="2026-11-03">November 3, 2026</time> · Updated <time datetime="2026-12-09">December 9, 2026</time> · Aura3D ${escapeHtml(repoVersion)}</p>
    </div>
  </div>
</header>
<nav class="guide-topics doc-toc" aria-label="On this page"><div class="wrap">${toc}</div></nav>
<section class="section-tight">
  <div class="wrap">
    <h2 id="upgrade-summary" class="h2">How do you upgrade from Aura3D 4.x to 5?</h2>
    <p class="doc-answer"><strong>Short answer:</strong> Upgrade all <code>@aura3d/*</code> packages together to Aura3D ${escapeHtml(version)}, update any removed 4.x imports such as moving <code>createGame</code> to <code>@aura3d/engine/game</code>, keep WebGL2 as the default or opt into <code>renderer: { backend: "auto" }</code> for WebGPU, and verify with <code>npm run build</code> and <code>check-deploy --dist dist</code>.</p>
    <article class="doc-prose">
${body}
    </article>
    <section class="doc-faq" aria-labelledby="faq-title"><h2 id="faq-title">Frequently asked questions</h2>
      <div class="faq-list">${faqPairs.map(([q, a]) => `<div class="faq-item"><h3>${escapeHtml(q)}</h3><p>${escapeHtml(a)}</p></div>`).join("")}</div>
    </section>
    <div class="doc-cta-band"><div><h2>${escapeHtml(conv.headline)}</h2><p>${escapeHtml(conv.body)}</p></div><div class="hero-cta"><a class="btn" href="${escapeHtml(conv.primary.href)}"${internalRel(conv.primary.href)} data-cta="${escapeHtml(conv.primary.cta)}" data-product="${escapeHtml(conv.track)}" data-intent="${escapeHtml(conv.intent)}" data-from="docs:migration/4-to-5">${escapeHtml(conv.primary.label)}</a><a class="btn btn-ghost" href="${escapeHtml(conv.secondary.href)}"${internalRel(conv.secondary.href)} data-cta="${escapeHtml(conv.secondary.cta)}" data-product="${escapeHtml(conv.track)}" data-intent="${escapeHtml(conv.intent)}" data-from="docs:migration/4-to-5">${escapeHtml(conv.secondary.label)}</a></div></div>
    <div class="doc-toolkit-strip"><span>Developer toolkit and team support:</span><div class="toolkit-links"><a href="${escapeHtml(conv.toolkit.href)}"${internalRel(conv.toolkit.href)} data-cta="${escapeHtml(conv.toolkit.cta)}" data-product="${escapeHtml(conv.track)}" data-intent="${escapeHtml(conv.intent)}" data-from="docs:migration/4-to-5">${escapeHtml(conv.toolkit.label)}</a><a href="${escapeHtml(conv.github.href)}" target="_blank" rel="noopener" data-cta="${escapeHtml(conv.github.cta)}" data-product="${escapeHtml(conv.track)}" data-intent="${escapeHtml(conv.intent)}" data-from="docs:migration/4-to-5">${escapeHtml(conv.github.label)}</a><a href="${escapeHtml(conv.enterpriseInquiry.href)}" data-cta="${escapeHtml(conv.enterpriseInquiry.cta)}" data-product="${escapeHtml(conv.track)}" data-intent="${escapeHtml(conv.intent)}" data-from="docs:migration/4-to-5">${escapeHtml(conv.enterpriseInquiry.label)}</a></div></div>
    <div class="guide-related"><a href="/docs/migrate-from-threejs">Migrate from three.js</a><a href="/docs/webgpu-vs-webgl2">WebGPU vs WebGL2</a><a href="/docs/deployment">Deploy checks</a><a href="/docs/agent-quickstart">Quickstart</a></div>
  </div>
</section>

`;
  const notice = `<!-- Generated by marketing/scripts/gen-migration-doc.mjs from ${SOURCE}; edit the Markdown and rerun. -->`;
  return `${head.replace(/^(<!doctype html>\n)/i, `$1${notice}\n`)}${open}${main}${footer}`;
}

const html = withSocialCard(render());
if (CHECK) {
  if (!existsSync(OUTPUT) || readFileSync(OUTPUT, "utf8") !== html) {
    console.error(`gen-migration-doc: ${OUTPUT} is stale; run node marketing/scripts/gen-migration-doc.mjs`);
    process.exit(1);
  }
  console.log("gen-migration-doc --check: OK");
} else {
  mkdirSync(dirname(OUTPUT), { recursive: true });
  writeFileSync(OUTPUT, html);
  console.log(`gen-migration-doc: wrote ${OUTPUT}`);
}
