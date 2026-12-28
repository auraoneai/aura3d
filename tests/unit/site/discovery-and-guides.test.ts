import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Discovery files (sitemap, robots, llms.txt) and the long-form docs guides that answer engines quote.
const root = process.cwd();
const ORIGIN = "https://auraone.ai/aura3d";
const read = (p: string) => readFileSync(resolve(root, p), "utf8");
const text = (html: string) => html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ")
  .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
const meta = (html: string, name: string) => html.match(new RegExp(`<meta\\s+name="${name}"\\s+content="([^"]*)"`))?.[1] ?? "";
const jsonLd = (html: string) => [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]!));

const { pages } = JSON.parse(read("tools/site/guide-pages.json")) as {
  pages: Array<{ slug: string; title: string; faq: string[][]; sources: string[][]; related: string[][]; published: string; updated: string }>;
};

describe("discovery routes", () => {
  const sitemap = read("marketing/sitemap.xml");
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!);

  it("lists only canonical-host URLs, once each, with real dates", () => {
    expect(locs.length).toBeGreaterThan(80);
    expect(new Set(locs).size).toBe(locs.length);
    for (const loc of locs) expect(loc.startsWith(`${ORIGIN}/`)).toBe(true);
    for (const date of sitemap.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)) expect(date[1]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("lists every docs page, including the long-form guides", () => {
    for (const page of pages) expect(locs).toContain(`${ORIGIN}/docs/${page.slug}`);
  });

  it("allows search and AI crawlers and blocks only build internals", () => {
    const robots = read("marketing/robots.txt");
    for (const bot of ["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "PerplexityBot", "Google-Extended", "Applebot-Extended", "Bingbot"]) {
      expect(robots).toContain(`User-agent: ${bot}\nAllow: /`);
    }
    for (const line of robots.matchAll(/^Disallow: (.+)$/gm)) expect(["/node_modules/", "/src/", "/*.map$", "/*route-health.json$"]).toContain(line[1]);
    expect(robots).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`);
  });

  it("keeps llms-full.txt in step with the sitemap and llms.txt identical across copies", () => {
    const full = read("marketing/public/llms-full.txt");
    for (const loc of locs) expect(full).toContain(`](${loc})`);
    for (const copy of ["llms.txt", "public/llms.txt"]) expect(read(copy)).toBe(read("marketing/public/llms.txt"));
  });

  it("keeps the Pages project host out of the index", () => {
    expect(read("marketing/public/_headers")).toMatch(/https:\/\/aura3d\.pages\.dev\/\*\n\s+X-Robots-Tag: noindex/);
  });
});

describe("long-form docs guides", () => {
  const sitemap = read("marketing/sitemap.xml");
  const catalogGames = (JSON.parse(read("tools/site/games.catalog.json")) as { games: Array<{ url: string }> }).games;
  const appRoutes = new Set([...catalogGames.map((g) => g.url), "/apps/showcase-index/", "/apps/vesper-gt/", "/apps/ember-courier/", "/apps/relay-workcell/", "/apps/material-yard/"]);

  it("are fresh against their source", () => {
    const result = spawnSync(process.execPath, [resolve(root, "tools/site/gen-guide-pages.mjs"), "--check"], { encoding: "utf8" });
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
  });

  for (const page of pages) {
    describe(page.slug, () => {
      const html = read(`marketing/docs/${page.slug}.html`);
      const body = text(html);

      it("has search-ready metadata and one h1", () => {
        expect(page.title.length).toBeLessThanOrEqual(60);
        const description = meta(html, "description");
        expect(description.length).toBeGreaterThanOrEqual(120);
        expect(description.length).toBeLessThanOrEqual(160);
        expect(html).toContain(`<link rel="canonical" href="${ORIGIN}/docs/${page.slug}" />`);
        expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
        expect(existsSync(resolve(root, `marketing/public/previews/docs/${page.slug}.jpg`))).toBe(true);
      });

      it("opens with a 40 to 80 word direct answer", () => {
        const answer = text(html.match(/<p class="doc-answer">([\s\S]*?)<\/p>/)?.[1] ?? "").replace(/^Short answer:\s*/, "");
        const words = answer.split(" ").length;
        expect(words).toBeGreaterThanOrEqual(40);
        expect(words).toBeLessThanOrEqual(80);
      });

      it("shows at least 5 FAQs and marks up exactly the visible ones", () => {
        expect(page.faq.length).toBeGreaterThanOrEqual(5);
        const faq = jsonLd(html).find((d) => d["@type"] === "FAQPage");
        expect(faq.mainEntity).toHaveLength(page.faq.length);
        for (const q of faq.mainEntity) expect(body).toContain(q.name);
      });

      it("cites https sources and links only to routes that exist", () => {
        expect(page.sources.length).toBeGreaterThanOrEqual(3);
        for (const [, href] of page.sources) expect(href).toMatch(/^https:\/\//);
        for (const [href] of page.related) {
          const slug = href.replace(/^\/docs\//, "");
          expect(existsSync(resolve(root, `marketing/docs/${slug}.html`))).toBe(true);
        }
        expect(html).toContain('href="/docs/agent-quickstart"');
      });

      it("declares in its JSON-LD the dates and release it shows the reader", () => {
        const article = jsonLd(html).find((d) => d["@type"] === "TechArticle");
        expect(article.datePublished).toBe(page.published);
        expect(article.dateModified).toBe(page.updated);
        expect(html).toContain(`Updated <time datetime="${page.updated}">`);
        expect(sitemap).toContain(`<loc>${ORIGIN}/docs/${page.slug}</loc>\n    <lastmod>${page.updated}</lastmod>`);
      });

      it("is in llms.txt and links only to docs, games and examples that exist", () => {
        expect(read("marketing/public/llms.txt")).toContain(`${ORIGIN}/docs/${page.slug}`);
        for (const [, href] of html.matchAll(/href="(\/(?:docs|games|apps)\/[^"#?]*)/g)) {
          const target = href!.startsWith("/docs/")
            ? `marketing/docs/${href!.slice("/docs/".length) || "index"}.html`
            : href!.startsWith("/games/") ? `marketing/public${href}index.html` : undefined;
          if (target) expect(existsSync(resolve(root, target)), `${page.slug} links to ${href}`).toBe(true);
          else expect(appRoutes.has(href!), `${page.slug} links to ${href}`).toBe(true);
        }
      });

      it("says that Aura3D has its own renderer wherever it names Three.js", () => {
        // A reader must never conclude that Aura3D runs on the Three.js renderer. A page may ask that question
        // (an FAQ heading ending in "?") only when the text that follows answers "No".
        const claim = /(?:built|runs?|based|sits) on (?:top of )?three\.js|\bruns? three\.js|three\.js (?:under the hood|inside|renderer underneath)|powered by three\.js|wrapper (?:around|for|over) three\.js/gi;
        for (const match of body.matchAll(claim)) {
          // Read to the end of the sentence the phrase is in, then the first word of the next one.
          const rest = body.slice(match.index! + match[0].length, match.index! + match[0].length + 200);
          expect(rest, `${page.slug}: "${match[0]}" must be a question answered with No`).toMatch(/^[^.?!]*\?\s+No\b/);
        }
        if (/three\.js is only a renderer/i.test(body)) expect(body).toMatch(/full engine/i);
      });

      it("dates are real and ordered", () => {
        expect(page.published).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(page.updated >= page.published).toBe(true);
      });

      it("uses claim wording the site allows", () => {
        expect(body).not.toMatch(/faster than three\.js|lighter than three\.js|runs on every GPU|pixel parity/i);
      });
    });
  }
});

describe("game guides", () => {
  const catalog = JSON.parse(read("tools/site/games.catalog.json")) as { games: Array<{ url: string; title: string }> };
  for (const game of catalog.games) {
    const slug = game.url.split("/").filter(Boolean).at(-1)!.replace(/^showcase-/, "");
    it(`${slug} has a full description and visible FAQs that match its markup`, () => {
      const html = read(`marketing/public/games/${slug}/index.html`);
      const description = meta(html, "description");
      expect(description.length).toBeGreaterThanOrEqual(120);
      expect(description.length).toBeLessThanOrEqual(155);
      const faq = jsonLd(html).find((d) => d["@type"] === "FAQPage");
      expect(faq.mainEntity.length).toBeGreaterThanOrEqual(5);
      for (const q of faq.mainEntity) expect(text(html)).toContain(q.name);
      expect(html).toContain(`href="${game.url}"`);
    });
  }
});
