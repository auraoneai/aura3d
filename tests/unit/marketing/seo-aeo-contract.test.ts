import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  MIGRATION_ROW_COUNT,
  ORIGIN,
  SKILL_COUNT,
  SLUG_TO_TRACK,
  SUPPORT_EMAIL,
  TEMPLATE_COUNT,
  buildAttributedUrl,
  resolveDocsConversion,
} from "../../../marketing/scripts/conversion-config.mjs";
import { THREE_TO_A3D_MAPPINGS } from "../../../packages/aura3d-cli/src/migrate-three/mappings";
import { resolveIndexNowConfig } from "../../../marketing/scripts/indexnow-submit.mjs";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const MARKETING_DIR = join(REPO_ROOT, "marketing");
const DOCS_DIR = join(MARKETING_DIR, "docs");
const PUBLIC_DIR = join(MARKETING_DIR, "public");

const decode = (value: string) =>
  value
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

const stripTags = (value: string) => decode(value.replace(/<[^>]+>/g, " "));

function getDocFiles(): string[] {
  return (readdirSync(DOCS_DIR, { recursive: true }) as string[])
    .filter((f) => f.endsWith(".html"))
    .sort();
}

function parseJsonLdBlocks(html: string): Array<Record<string, unknown>> {
  return [...html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map(
    (m) => {
      expect(m[1], "JSON-LD must escape '<' for XSS safety").not.toContain("<");
      return JSON.parse(m[1]!) as Record<string, unknown>;
    },
  );
}

describe("Aura3D Marketing SEO + AEO + Content-Engine Contracts", () => {
  const docFiles = getDocFiles();
  const docSlugs = docFiles.map((f) => f.slice(0, -5));
  const version = (JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as { version: string }).version;

  it("publishes all 10 new flagship guides and 3 refreshed pillars via guide-pages.json", () => {
    const guideData = JSON.parse(readFileSync(join(REPO_ROOT, "tools/site/guide-pages.json"), "utf8")) as {
      pages: Array<{
        slug: string;
        title: string;
        description: string;
        answer: string;
        takeaways?: string[];
        sections: Array<{ heading: string; blocks: Array<{ type: string }> }>;
        faq: Array<[string, string]>;
        related: Array<[string, string]>;
      }>;
    };

    const expectedFlagships = [
      "migrate-from-threejs",
      "react-3d-without-threejs",
      "gltf-glb-asset-pipeline",
      "browser-3d-physics-rapier",
      "3d-product-viewer-ecommerce",
      "browser-3d-character-animation",
      "webgpu-worker-performance",
      "ai-3d-model-generation-workflow",
      "browser-3d-game-architecture",
      "procedural-3d-modeling-typescript",
    ];

    // Second round, published 2026-12 (docs/seo/audit-2026-12-16/content-engine-playbook.md).
    const secondRound = [
      "mcp-server-for-3d-coding-agents",
      "test-3d-scenes-in-ci",
      "fix-black-webgl-canvas",
      "browser-3d-post-processing-effects",
      "instancing-lod-large-3d-scenes",
      "procedural-game-audio-web-audio",
      "tsl-node-materials-webgpu-webgl2",
      "game-feel-hit-stop-screen-shake",
      "procedural-pbr-materials-no-textures",
      "webgpu-water-sky-fire-typescript",
    ];
    // Guides added with a feature release.
    const featureGuides = ["browser-sand-snow-mud-water-simulation"];
    expect(guideData.pages.length).toBe(3 + expectedFlagships.length + secondRound.length + featureGuides.length);
    expect(new Set(guideData.pages.map((p) => p.slug)).size, "guide slugs are unique").toBe(guideData.pages.length);
    expect(new Set(guideData.pages.map((p) => p.title)).size, "guide titles are unique").toBe(guideData.pages.length);
    expect(new Set(guideData.pages.map((p) => p.description)).size, "guide descriptions are unique").toBe(guideData.pages.length);

    const slugs = new Set(guideData.pages.map((p) => p.slug));
    for (const slug of [...expectedFlagships, ...secondRound, ...featureGuides]) {
      expect(slugs.has(slug), `missing flagship guide ${slug}`).toBe(true);
      expect(existsSync(join(DOCS_DIR, `${slug}.html`)), `missing HTML for ${slug}`).toBe(true);
      expect(existsSync(join(PUBLIC_DIR, "previews/docs", `${slug}.jpg`)), `missing social card for ${slug}`).toBe(true);
    }

    for (const page of guideData.pages) {
      expect(page.title.length, `${page.slug} title length`).toBeGreaterThanOrEqual(25);
      expect(page.title.length, `${page.slug} title length`).toBeLessThanOrEqual(60);
      expect(page.description.length, `${page.slug} description length`).toBeGreaterThanOrEqual(110);
      expect(page.description.length, `${page.slug} description length`).toBeLessThanOrEqual(155);
      expect((page.takeaways ?? []).length, `${page.slug} takeaways`).toBeGreaterThanOrEqual(3);
      const qH2s = page.sections.filter((s) => /\?$/.test(s.heading.trim()));
      expect(qH2s.length, `${page.slug} question H2 count`).toBeGreaterThanOrEqual(3);
      const tables = page.sections.flatMap((s) => s.blocks).filter((b) => b.type === "table");
      expect(tables.length, `${page.slug} comparison table count`).toBeGreaterThanOrEqual(1);
      expect(page.faq.length, `${page.slug} FAQ count`).toBeGreaterThanOrEqual(4);
      expect(page.related.length, `${page.slug} related links`).toBeGreaterThanOrEqual(4);
    }
  });

  it("enforces metadata, H1, canonical, OG, AEO answer-first, question H2, unified #organization and 1:1 FAQPage across 100% of marketing pages", () => {
    const allFiles = ["index.html", ...docFiles.map((f) => `docs/${f}`)];
    const titles = new Set<string>();
    const descriptions = new Set<string>();

    for (const rel of allFiles) {
      const html = readFileSync(join(MARKETING_DIR, rel), "utf8");
      const isHome = rel === "index.html";
      const slug = isHome ? "" : rel.slice("docs/".length, -".html".length);
      const canonicalRoute = isHome ? "/" : slug === "index" ? "/docs/" : `/docs/${slug}`;

      const title = decode(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "");
      const desc = decode(html.match(/<meta\s+name="description"\s+content="([^"]*)"/i)?.[1] ?? "");
      expect(title.length, `${rel} title "${title}"`).toBeGreaterThanOrEqual(25);
      expect(title.length, `${rel} title "${title}"`).toBeLessThanOrEqual(60);
      expect(desc.length, `${rel} description`).toBeGreaterThanOrEqual(70);
      expect(desc.length, `${rel} description`).toBeLessThanOrEqual(155);
      expect(titles.has(title), `duplicate title on ${rel}`).toBe(false);
      expect(descriptions.has(desc), `duplicate description on ${rel}`).toBe(false);
      titles.add(title);
      descriptions.add(desc);

      expect(html, `${rel} canonical`).toContain(`rel="canonical" href="${ORIGIN}${canonicalRoute}"`);
      expect((html.match(/<h1[\s>]/gi) ?? []).length, `${rel} H1 count`).toBe(1);
      expect(html, `${rel} non-canonical Vercel host mention`).not.toMatch(/vercel/i);

      const h2Texts = [...html.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)].map((m) => stripTags(m[1]!));
      expect(h2Texts.some((h) => /\?$/.test(h)), `${rel} needs a question-phrased H2`).toBe(true);

      const ldBlocks = parseJsonLdBlocks(html);
      expect(ldBlocks.length, `${rel} JSON-LD blocks`).toBeGreaterThanOrEqual(1);
      expect(html, `${rel} unified #organization @id`).toContain(`${ORIGIN}/#organization`);

      if (isHome) {
        expect(html).toContain("Aura3D is a TypeScript 3D engine");
        expect(html).toContain('"makesOffer"');
      } else {
        expect(html, `${rel} answer-first block`).toContain("doc-answer");
        expect(html, `${rel} toolkit strip`).toContain("doc-toolkit-strip");
        expect(html, `${rel} attributed CTA`).toContain("data-product=");

        // No disconnected inline Organization schema on docs pages
        for (const block of ldBlocks) {
          expect(JSON.stringify(block), `${rel} must reference #organization @id, not inline Organization`).not.toContain(
            '"@type":"Organization"',
          );
        }

        // FAQPage 1:1 parity
        const faqLd = ldBlocks.find((b) => b["@type"] === "FAQPage") as
          | { mainEntity?: Array<{ name?: string }> }
          | undefined;
        expect(faqLd, `${rel} missing FAQPage JSON-LD`).toBeDefined();
        const ldQuestions = (faqLd?.mainEntity ?? []).map((q) => decode(q.name ?? ""));
        expect(ldQuestions.length, `${rel} FAQ count`).toBeGreaterThanOrEqual(4);

        const faqListMatch = html.match(/<div class="faq-list">([\s\S]*?)<\/div>\s*<\/(?:div|section)>/i);
        const visibleQuestions = [...(faqListMatch?.[1] ?? "").matchAll(/<h3>([\s\S]*?)<\/h3>/gi)].map((m) =>
          stripTags(m[1]!),
        );
        expect(visibleQuestions.length, `${rel} visible FAQ parity`).toBe(ldQuestions.length);

        if (slug === "index") {
          const collection = ldBlocks.find((b) => b["@type"] === "CollectionPage") as
            | { mainEntity?: { numberOfItems?: number; itemListElement?: Array<{ url?: string }> } }
            | undefined;
          expect(collection, "/docs/ missing CollectionPage").toBeDefined();
          expect(collection?.mainEntity?.numberOfItems).toBe(docSlugs.length - 1);
        }
      }
    }
  });

  it("maps every docs slug in conversion-config.mjs with full attribution and wires analytics forwarding", () => {
    for (const slug of docSlugs) {
      expect(SLUG_TO_TRACK[slug], `SLUG_TO_TRACK missing "${slug}"`).toBeDefined();
      const conv = resolveDocsConversion(slug, version);
      expect(conv.command).toContain(version);
      expect(conv.primary.href).toContain("source=docs");
      expect(conv.primary.href).toContain(`from=docs%3A${encodeURIComponent(slug)}`);
      expect(conv.primary.href).toContain("originRoute=");
      expect(conv.primary.href).toContain("originCta=");
      expect(conv.primary.href).toContain(`product=${conv.track}`);
      expect(conv.primary.href).toContain(`intent=${conv.intent}`);
    }

    let withEnterpriseLink = 0;
    // The enterprise enquiry link must reach a real inbox: GitHub Discussions is not enabled on the repository,
    // so a link to it is a dead end for a buyer. Each page's link names the offering and the page it came from.
    for (const slug of docSlugs) {
      const conv = resolveDocsConversion(slug, version);
      const route = slug === "index" ? "/docs/" : `/docs/${slug}`;
      expect(conv.enterpriseInquiry.href.startsWith(`mailto:${SUPPORT_EMAIL}?subject=`), `${slug} enterprise link`).toBe(true);
      expect(decodeURIComponent(conv.enterpriseInquiry.href)).toContain(`(${conv.track}, from ${route})`);
      const html = readFileSync(join(DOCS_DIR, `${slug}.html`), "utf8");
      expect(html, `${slug} links to GitHub Discussions, which returns 404`).not.toContain("github.com/auraoneai/aura3d/discussions");
      // Four hand-written pages (quickstart, Claude, Cursor, showdown) carry no enterprise link; where a page
      // has one, it is the resolver's.
      if (html.includes("Enterprise &amp; custom support")) {
        expect(html, `${slug} enterprise link is the resolver's`).toContain(`href="${conv.enterpriseInquiry.href.replaceAll("&", "&amp;")}"`);
        withEnterpriseLink += 1;
      }
      expect(html, `${slug} publishes the support address`).toContain(`mailto:${SUPPORT_EMAIL}`);
    }
    expect(withEnterpriseLink).toBeGreaterThanOrEqual(docSlugs.length - 4);

    const staticAsset = buildAttributedUrl("/llms.txt", {
      slug: "api",
      placement: "toolkit",
      product: "engine-sdk",
      intent: "evaluate-sdk",
    });
    expect(staticAsset).toBe("/llms.txt");

    const analyticsSrc = readFileSync(join(MARKETING_DIR, "scripts/add-analytics.mjs"), "utf8");
    for (const key of ["source", "from", "originRoute", "originCta", "product", "intent"]) {
      expect(analyticsSrc, `add-analytics.mjs must forward ${key}`).toContain(`"${key}"`);
    }
  });

  it("states counts and versions that match their source of truth", () => {
    const skillsDir = join(REPO_ROOT, "packages/aura3d-cli/skills");
    const skills = readdirSync(skillsDir).filter((name) => existsSync(join(skillsDir, name, "SKILL.md"))).length;
    const templates = readdirSync(join(REPO_ROOT, "packages/create-aura3d/templates"), { withFileTypes: true }).filter((e) => e.isDirectory()).length;
    const packagesDir = join(REPO_ROOT, "packages");
    const isPublic = (file: string) => existsSync(file) && !(JSON.parse(readFileSync(file, "utf8")) as { private?: boolean }).private;
    const publicPackages = readdirSync(packagesDir).filter((dir) => isPublic(join(packagesDir, dir, "package.json"))).length
      + (isPublic(join(REPO_ROOT, "package.json")) ? 1 : 0);
    const verdicts = { exact: 0, approximate: 0, none: 0, pending: 0 } as Record<string, number>;
    for (const row of THREE_TO_A3D_MAPPINGS) verdicts[row.mapping] = (verdicts[row.mapping] ?? 0) + 1;

    // The CTA resolver reads the same folders and the same table.
    expect(SKILL_COUNT).toBe(skills);
    expect(TEMPLATE_COUNT).toBe(templates);
    expect(MIGRATION_ROW_COUNT).toBe(THREE_TO_A3D_MAPPINGS.length);
    expect(resolveDocsConversion("api", version).secondary.label).toBe(`Explore ${templates} templates`);
    expect(resolveDocsConversion("showdown", version).body).toContain(`${THREE_TO_A3D_MAPPINGS.length} Three.js API mappings`);

    const count = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => Number(m[1]));
    const sources = ["marketing/index.html", "README.md", "docs/migration/from-threejs.md", "marketing/content/llms-core.txt", ...docFiles.map((f) => `marketing/docs/${f}`)];
    for (const rel of sources) {
      const text = stripTags(readFileSync(join(REPO_ROOT, rel), "utf8"));
      for (const n of count(text, /\b(\d+) (?:agent |Aura3D )?skills\b/g)) expect(n, `${rel} skill count`).toBe(skills);
      for (const n of count(text, /\b(\d+) public (?:Aura3D )?npm packages\b/g)) expect(n, `${rel} public package count`).toBe(publicPackages);
      // The porting guide also reports per-file codemod results ("23 approximate rows" for one benchmark scene),
      // so its table totals are checked by the exact sentence below instead of by pattern.
      if (rel === "docs/migration/from-threejs.md") continue;
      for (const n of count(text, /\b(\d+) exact\b/g)) expect(n, `${rel} exact codemod rows`).toBe(verdicts.exact);
      for (const n of count(text, /\b(\d+) approx(?:imate)?\b/g)) expect(n, `${rel} approximate codemod rows`).toBe(verdicts.approximate);
      for (const n of count(text, /\b(\d+) pending\b/g)) expect(n, `${rel} pending codemod rows`).toBe(verdicts.pending);
      // Retired on the site: only 6 games call world.water, no game draws 200k grass blades, and the committed
      // receipt (evidence/vs-threejs/6.1.4) measures 34.84 KB gz, 3.70x. README.md is not a site page.
      if (rel !== "README.md") expect(text, `${rel} retired figure`).not.toMatch(/17 water games|200k(?:-blade| grass| interactive)|34\.68|34\.71|3\.72\s?(?:x|×)/i);
    }
    expect(readFileSync(join(REPO_ROOT, "docs/migration/from-threejs.md"), "utf8")).toContain(
      `has ${THREE_TO_A3D_MAPPINGS.length} rows: ${verdicts.exact} exact, ${verdicts.approximate} approximate, ${verdicts.none} none, ${verdicts.pending} pending`,
    );

    // Every docs page stamps the current release; an older release may be named only as the source of a receipt.
    for (const file of docFiles) {
      const html = readFileSync(join(DOCS_DIR, file), "utf8");
      for (const m of html.matchAll(/"softwareVersion":"([^"]+)"/g)) expect(m[1], `${file} softwareVersion`).toBe(version);
      if (file.startsWith("migration/")) continue;
      const title = html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "";
      const h1 = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? "";
      for (const m of `${title} ${h1}`.matchAll(/\b(\d+\.\d+\.\d+)\b/g)) expect(m[1], `${file} title or h1 names a release`).toBe(version);
    }
  });

  it("gives every game route a unique 25 to 60 character title, from the catalog where the name alone is too short", () => {
    const catalog = JSON.parse(readFileSync(join(REPO_ROOT, "tools/site/games.catalog.json"), "utf8")) as {
      games: Array<{ appFolder: string; title: string; seoTitle?: string }>;
    };
    const seen = new Set<string>();
    for (const game of catalog.games) {
      // invariant: each app's index.html is deployed as-is to Cloudflare Pages, so its <title>, og tags and JSON-LD text
      // are exactly what crawlers and answer engines read; the SEO contract is on that shipped HTML.
      const html = readFileSync(join(REPO_ROOT, "apps", game.appFolder, "index.html"), "utf8");
      const title = decode(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "");
      expect(title.length, `${game.appFolder} title "${title}"`).toBeGreaterThanOrEqual(25);
      expect(title.length, `${game.appFolder} title "${title}"`).toBeLessThanOrEqual(60);
      expect(seen.has(title), `duplicate game title "${title}"`).toBe(false);
      seen.add(title);
      if (game.seoTitle) {
        expect(title, `${game.appFolder} title follows the catalog`).toBe(game.seoTitle);
        expect(game.seoTitle.startsWith(game.title), `${game.appFolder} seoTitle leads with the game name`).toBe(true);
        expect(decode(html.match(/<meta property="og:title" content="([^"]*)"/)?.[1] ?? "")).toBe(game.seoTitle);
      }
    }
  });

  it("stamps the current release on every game and example route and keeps the gallery's software reference", () => {
    const catalog = JSON.parse(readFileSync(join(REPO_ROOT, "tools/site/games.catalog.json"), "utf8")) as { games: Array<{ appFolder: string }> };
    const folders = [...catalog.games.map((g) => g.appFolder), "showcase-index", "vesper-gt", "ember-courier", "relay-workcell", "material-yard"];
    let stamped = 0;
    for (const folder of folders) {
      const html = readFileSync(join(REPO_ROOT, "apps", folder, "index.html"), "utf8");
      for (const m of html.matchAll(/"softwareVersion":"([^"]+)"/g)) {
        expect(m[1], `apps/${folder} softwareVersion`).toBe(version);
        stamped += 1;
      }
    }
    // Games and examples are built from the engine source in this repository, so each one names this release.
    expect(stamped).toBeGreaterThanOrEqual(folders.length);

    const gallery = parseJsonLdBlocks(readFileSync(join(REPO_ROOT, "apps/showcase-index/index.html"), "utf8")).find(
      (b) => b["@type"] === "CollectionPage",
    ) as { about?: { "@id"?: string; softwareVersion?: string }; mainEntity?: { numberOfItems?: number } } | undefined;
    expect(gallery?.about?.["@id"]).toBe(`${ORIGIN}/#software`);
    expect(gallery?.about?.softwareVersion).toBe(version);
    expect(gallery?.mainEntity?.numberOfItems).toBe(catalog.games.length);
  });

  it("maintains bidirectional hub-to-spoke links on every major offering hub", () => {
    const hubExpectations: Record<string, string[]> = {
      "index.html": ["/docs/migrate-from-threejs", "/docs/3d-product-viewer-ecommerce", "/docs/react-3d-without-threejs", "/docs/gltf-glb-asset-pipeline"],
      "docs/index.html": [
        "/docs/migrate-from-threejs",
        "/docs/react-3d-without-threejs",
        "/docs/gltf-glb-asset-pipeline",
        "/docs/browser-3d-physics-rapier",
        "/docs/3d-product-viewer-ecommerce",
        "/docs/browser-3d-character-animation",
        "/docs/webgpu-worker-performance",
        "/docs/ai-3d-model-generation-workflow",
        "/docs/browser-3d-game-architecture",
        "/docs/procedural-3d-modeling-typescript",
      ],
      "docs/api.html": ["/docs/react-3d-without-threejs", "/docs/browser-3d-physics-rapier", "/docs/browser-3d-character-animation", "/docs/webgpu-worker-performance"],
      "docs/assets.html": ["/docs/gltf-glb-asset-pipeline", "/docs/ai-3d-model-generation-workflow"],
      "docs/templates.html": ["/docs/3d-product-viewer-ecommerce", "/docs/browser-3d-game-architecture"],
      "docs/deployment.html": ["/docs/gltf-glb-asset-pipeline", "/docs/evidence", "/docs/webgpu-vs-webgl2"],
      "docs/aura3d-vs-threejs.html": ["/docs/migrate-from-threejs", "/docs/react-3d-without-threejs"],
      "docs/webgpu-vs-webgl2.html": ["/docs/webgpu-worker-performance", "/docs/migrate-from-threejs"],
      "docs/build-a-browser-game-with-ai.html": ["/docs/ai-3d-model-generation-workflow", "/docs/browser-3d-game-architecture"],
      "docs/prompt-recipes.html": ["/docs/procedural-3d-modeling-typescript", "/docs/browser-3d-physics-rapier"],
    };
    // Hubs for the second round of guides: every new guide is linked from the docs hub and from the hub it supports.
    const secondRoundHubs: Record<string, string[]> = {
      "docs/index.html": [
        "/docs/mcp-server-for-3d-coding-agents",
        "/docs/test-3d-scenes-in-ci",
        "/docs/fix-black-webgl-canvas",
        "/docs/browser-3d-post-processing-effects",
        "/docs/instancing-lod-large-3d-scenes",
        "/docs/procedural-game-audio-web-audio",
        "/docs/tsl-node-materials-webgpu-webgl2",
        "/docs/game-feel-hit-stop-screen-shake",
        "/docs/procedural-pbr-materials-no-textures",
        "/docs/webgpu-water-sky-fire-typescript",
      ],
      "docs/api.html": ["/docs/browser-3d-post-processing-effects", "/docs/instancing-lod-large-3d-scenes", "/docs/tsl-node-materials-webgpu-webgl2", "/docs/webgpu-water-sky-fire-typescript"],
      "docs/claude.html": ["/docs/mcp-server-for-3d-coding-agents", "/docs/test-3d-scenes-in-ci"],
      "docs/cursor.html": ["/docs/mcp-server-for-3d-coding-agents"],
      "docs/agent-rules.html": ["/docs/mcp-server-for-3d-coding-agents"],
      "docs/deployment.html": ["/docs/test-3d-scenes-in-ci", "/docs/fix-black-webgl-canvas"],
      "docs/evidence.html": ["/docs/test-3d-scenes-in-ci", "/docs/fix-black-webgl-canvas"],
      "docs/claims.html": ["/docs/mcp-server-for-3d-coding-agents", "/docs/webgpu-water-sky-fire-typescript"],
      "docs/templates.html": ["/docs/procedural-game-audio-web-audio", "/docs/game-feel-hit-stop-screen-shake"],
      "docs/assets.html": ["/docs/procedural-pbr-materials-no-textures", "/docs/instancing-lod-large-3d-scenes"],
      "docs/prompt-recipes.html": ["/docs/procedural-pbr-materials-no-textures"],
      "docs/aura3d-vs-threejs.html": ["/docs/browser-3d-post-processing-effects", "/docs/tsl-node-materials-webgpu-webgl2"],
      "docs/webgpu-vs-webgl2.html": ["/docs/tsl-node-materials-webgpu-webgl2", "/docs/browser-3d-post-processing-effects"],
      "docs/build-a-browser-game-with-ai.html": ["/docs/mcp-server-for-3d-coding-agents", "/docs/test-3d-scenes-in-ci"],
      "docs/browser-3d-game-architecture.html": ["/docs/procedural-game-audio-web-audio", "/docs/game-feel-hit-stop-screen-shake"],
      "docs/webgpu-worker-performance.html": ["/docs/instancing-lod-large-3d-scenes", "/docs/fix-black-webgl-canvas"],
      "docs/3d-product-viewer-ecommerce.html": ["/docs/procedural-pbr-materials-no-textures"],
    };
    for (const [file, targets] of Object.entries(secondRoundHubs)) hubExpectations[file] = [...(hubExpectations[file] ?? []), ...targets];
    for (const file of ["docs/index.html", "docs/api.html", "docs/browser-3d-physics-rapier.html", "docs/webgpu-water-sky-fire-typescript.html"]) {
      hubExpectations[file] = [...(hubExpectations[file] ?? []), "/docs/browser-sand-snow-mud-water-simulation"];
    }

    // Every guide is reachable from at least two other docs pages, and the hub's ItemList names every docs page.
    const guidePages = (JSON.parse(readFileSync(join(REPO_ROOT, "tools/site/guide-pages.json"), "utf8")) as { pages: Array<{ slug: string }> }).pages;
    const docsHtml = new Map(docFiles.map((f) => [f, readFileSync(join(DOCS_DIR, f), "utf8")]));
    for (const { slug } of guidePages) {
      const inbound = [...docsHtml].filter(([f, html]) => f !== `${slug}.html` && html.includes(`href="/docs/${slug}"`)).length;
      expect(inbound, `/docs/${slug} inbound links from other docs pages`).toBeGreaterThanOrEqual(2);
    }
    const hubList = parseJsonLdBlocks(docsHtml.get("index.html")!).find((b) => b["@type"] === "CollectionPage") as {
      mainEntity: { itemListElement: Array<{ position: number; url: string }> };
    };
    const listed = hubList.mainEntity.itemListElement.map((item) => item.url);
    expect(new Set(listed).size, "hub ItemList has no duplicates").toBe(listed.length);
    expect(hubList.mainEntity.itemListElement.map((item) => item.position)).toEqual(listed.map((_, i) => i + 1));
    for (const slug of docSlugs.filter((s) => s !== "index")) expect(listed, `hub ItemList names /docs/${slug}`).toContain(`${ORIGIN}/docs/${slug}`);

    for (const [file, targets] of Object.entries(hubExpectations)) {
      const html = readFileSync(join(MARKETING_DIR, file), "utf8");
      for (const href of targets) {
        expect(html, `${file} should link to ${href}`).toContain(`href="${href}"`);
      }
    }
  });

  it("keeps robots.txt, sitemap.xml, llms*.txt, .well-known mirrors and IndexNow config synchronized", () => {
    const robots = readFileSync(join(MARKETING_DIR, "robots.txt"), "utf8");
    for (const bot of ["Googlebot", "Bingbot", "GPTBot", "OAI-SearchBot", "ClaudeBot", "PerplexityBot"]) {
      expect(robots).toContain(`User-agent: ${bot}`);
    }
    expect(robots).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`);

    const sitemap = readFileSync(join(MARKETING_DIR, "sitemap.xml"), "utf8");
    const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!);
    const lastmods = [...sitemap.matchAll(/<lastmod>(\d{4}-\d{2}-\d{2})<\/lastmod>/g)].map((m) => m[1]!);
    expect(locs.length).toBeGreaterThanOrEqual(100);
    expect(lastmods.length).toBe(locs.length);
    expect(new Set(lastmods).size).toBeGreaterThanOrEqual(2);

    const llms = readFileSync(join(PUBLIC_DIR, "llms.txt"), "utf8");
    const llmsFull = readFileSync(join(PUBLIC_DIR, "llms-full.txt"), "utf8");
    expect(readFileSync(join(PUBLIC_DIR, ".well-known/llms.txt"), "utf8")).toBe(llms);
    expect(readFileSync(join(PUBLIC_DIR, ".well-known/llms-full.txt"), "utf8")).toBe(llmsFull);
    expect(Buffer.byteLength(llmsFull, "utf8")).toBeLessThan(600 * 1024);

    for (const loc of locs) {
      expect(llmsFull, `llms-full.txt omits ${loc}`).toContain(`](${loc})`);
    }
    for (const slug of docSlugs) {
      const route = slug === "index" ? "/docs/" : `/docs/${slug}`;
      expect(llms, `llms.txt omits ${route}`).toContain(`${ORIGIN}${route}`);
    }

    const indexNow = resolveIndexNowConfig(ORIGIN);
    expect(indexNow.host).toBe("auraone.ai");
    expect(indexNow.key).toMatch(/^[a-z0-9]{32}$/i);
    expect(indexNow.keyLocation).toBe(`${ORIGIN}/${indexNow.key}.txt`);
    expect(readFileSync(join(PUBLIC_DIR, "indexnow-key.txt"), "utf8").trim()).toBe(indexNow.key);
    expect(readFileSync(join(PUBLIC_DIR, `${indexNow.key}.txt`), "utf8").trim()).toBe(indexNow.key);

    // Cloudflare Pages counts every rule from the first wildcard onward toward its
    // 100-dynamic-rule limit; keep static rules before dynamic rules so no -v2 or
    // renamed-port redirect is silently dropped at the edge.
    const redirectRules = readFileSync(join(PUBLIC_DIR, "_redirects"), "utf8")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"));
    const isDynamic = (rule: string) => /[*:]/.test(rule.split(/\s+/)[0] ?? "");
    const firstDynamicIdx = redirectRules.findIndex(isDynamic);
    expect(firstDynamicIdx).toBeGreaterThan(0);
    for (let i = firstDynamicIdx; i < redirectRules.length; i++) {
      expect(isDynamic(redirectRules[i]!), `static rule after wildcard at index ${i}: ${redirectRules[i]}`).toBe(true);
    }
    const dynamicCount = redirectRules.length - firstDynamicIdx;
    expect(dynamicCount).toBeLessThanOrEqual(45);
  });
});
