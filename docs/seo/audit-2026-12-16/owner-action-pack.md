# Owner action pack and re-measurement commands (2026-12-16)

Things only the owner can do, with the evidence behind each. Nothing here is a promise of ranking or indexing; each item removes a known obstacle or adds a signal the site cannot add for itself.

## 1. Google has not indexed this host

Evidence, from the Search Console URL Inspection API on 2026-12-17 07:20 UTC (property `sc-domain:auraone.ai`):

| URL | Coverage state | Detail |
| --- | --- | --- |
| `https://aura3d.auraone.ai/` | Crawled - currently not indexed | Last crawl 2026-11-20; robots.txt ALLOWED; page fetch SUCCESSFUL; Google canonical equals the declared canonical |
| `/docs/`, `/docs/claims`, `/docs/mcp-server-for-3d-coding-agents`, `/docs/test-3d-scenes-in-ci`, `/docs/fix-black-webgl-canvas`, `/apps/showcase-bank-shot/` | URL is unknown to Google | Never crawled |

The sitemap report agrees: 115 submitted, 0 indexed, 0 errors, 0 warnings, last downloaded 2026-12-17. Search Console shows 0 impressions for the host over 90 days.

Nothing found on the site blocks indexing: the served-HTML audit finds 115 of 115 routes returning 200, 0 with noindex, robots.txt open to Googlebot, and a canonical on every page.

What the state means, in Google's words ([Page indexing report help](https://support.google.com/webmasters/answer/7440203)): "The page was crawled by Google but not indexed. Google doesn't index all pages across the web, so this is a common message for many sites and doesn't necessarily indicate an issue that needs attention." Google does not say why it declined this page, and this audit cannot tell. Two things are known: the crawl it is based on is from 2026-11-20, before the 2026-12-16 redesign, so Google has not yet evaluated the current homepage; and the other six URLs have never been crawled at all. The steps below ask Google to look again and give it more ways to find the pages. They are the steps available; none guarantees indexing.

1. **Request indexing by hand** in Search Console (URL Inspection, then "Request indexing") for the homepage, `/docs/`, `/docs/aura3d-vs-threejs`, `/apps/showcase-index/` and the ten new guides. The API cannot do this: Google's Indexing API is limited to job postings and broadcast events. It needs a signed-in owner and is rate limited to a few URLs a day.
2. **Link to the site from places Google already crawls.** Today the host is a subdomain whose main inbound links are its own GitHub repository and npm pages. A link from `https://auraone.ai` (the parent site, already a verified property) to `https://aura3d.auraone.ai/` in ordinary body copy is the single most direct step. Use one natural in-prose link; do not add footer link rings across owned domains.
3. Work through sections 2 to 4, which add independent references.

## 2. Wikidata: Aura3D has no entity

Checked 2026-12-16: a Wikidata search for "Aura3D" returns no results. The publisher entity exists (`Q140935081`, "AuraOne", official website `https://auraone.ai`), and the site's JSON-LD already cites it.

Create an item at `https://www.wikidata.org/wiki/Special:NewItem` (signed-in edit). Suggested statements, each backed by a public source:

| Field | Value | Source to cite |
| --- | --- | --- |
| Label | Aura3D | |
| Description | TypeScript 3D engine for browser games and interactive apps | `https://aura3d.auraone.ai/` |
| instance of (P31) | software (Q7397); game engine (Q193564) | |
| developer (P178) | AuraOne (Q140935081) | `https://aura3d.auraone.ai/docs/#editorial-transparency` |
| programmed in (P277) | TypeScript | `https://github.com/auraoneai/aura3d` |
| copyright license (P275) | MIT License | `https://github.com/auraoneai/aura3d/blob/main/LICENSE` |
| official website (P856) | `https://aura3d.auraone.ai/` | |
| source code repository URL (P1324) | `https://github.com/auraoneai/aura3d` | |
| software version identifier (P348) | 6.3.2, publication date 2026-12-16 | `https://github.com/auraoneai/aura3d/releases/tag/v6.3.2` |

Wikidata requires items to be notable and sourced. If the item is challenged, the repository, the npm packages and the release are the references. Once it exists, tell the site maintainers its Q-number so it can be added to `sameAs` on the homepage.

## 3. GitHub

Checked 2026-12-16 through the public API: description and homepage are set, 20 topics, MIT licence, 2 stars, latest release `v6.3.2`.

- **Discussions is off** (`has_discussions: false`), and `https://github.com/auraoneai/aura3d/discussions` returns 404. Thirty-four docs pages sent "Enterprise & custom support" there. That link now opens an email to `support@auraone.ai` with the offering and the originating page in the subject. If you would rather take those enquiries on GitHub, enable Discussions in the repository settings and say so; the link is one constant, `SUPPORT_EMAIL` in `marketing/scripts/conversion-config.mjs`.
- **Make sure `support@auraone.ai` is monitored.** Enterprise enquiries from every docs page now arrive there.
- `https://github.com/auraoneai/aura3d/releases/tag/v6.1.4` returns 404 while `v6.3.2` returns 200. The site does not link to it. If the 6.1.4 receipts should have a release page, publish that tag.

## 4. Listings that accept submissions

Each is a pull request or form the owner submits. The URLs were checked and return 200. Read each list's contribution rules first; some require a minimum age or adoption.

| Where | What to submit |
| --- | --- |
| `https://github.com/modelcontextprotocol/servers` | `@aura3d/mcp` under community servers. One line: "Aura3D: API lookup, static scene check, headless playtest and frame profiling for browser 3D projects." Link `https://aura3d.auraone.ai/docs/mcp-server-for-3d-coding-agents` |
| `https://github.com/punkpeye/awesome-mcp-servers` | The same entry |
| `https://github.com/mikbry/awesome-webgpu` | Aura3D under engines or frameworks. Link `https://aura3d.auraone.ai/` |

Canonical short description, for any profile or listing (taken from the homepage and the changelog; every figure has a committed receipt):

> Aura3D is an MIT-licensed TypeScript 3D engine for browser games and interactive apps. Three.js is only a renderer; Aura3D is the full engine, with its own WebGPU and WebGL2 renderer plus physics, animation, typed assets, game kits and deploy checks. Its minimal startup bundle is 34.84 KB gzipped, and it matches 717 of the 751 applicable Three.js r187 capabilities with 0 missing.

Do not use: "faster than three.js", "lighter than three.js", "runs on every GPU", "pixel parity", "17 water games", "200k grass".

## 5. Bing Webmaster: two calls not run

IndexNow was submitted (HTTP 200, 115 URLs), and Bing already has `https://aura3d.auraone.ai/sitemap.xml` registered as a feed (status Success), so Bing will pick the changes up. The two explicit Bing calls were not run because the API key file is behind the automation session's environment-file guard. To run them, with `BING_WEBMASTER_API_KEY` loaded into your shell from `~/.config/auraone/bing-webmaster.env`:

```sh
curl -sS -X POST "https://ssl.bing.com/webmaster/api.svc/json/SubmitFeed?apikey=$BING_WEBMASTER_API_KEY" \
  -H "Content-Type: application/json; charset=utf-8" \
  -d '{"siteUrl":"https://aura3d.auraone.ai/","feedUrl":"https://aura3d.auraone.ai/sitemap.xml"}'

curl -sS -X POST "https://ssl.bing.com/webmaster/api.svc/json/SubmitUrlbatch?apikey=$BING_WEBMASTER_API_KEY" \
  -H "Content-Type: application/json; charset=utf-8" \
  -d '{"siteUrl":"https://aura3d.auraone.ai/","urlList":["https://aura3d.auraone.ai/docs/mcp-server-for-3d-coding-agents","https://aura3d.auraone.ai/docs/test-3d-scenes-in-ci","https://aura3d.auraone.ai/docs/fix-black-webgl-canvas","https://aura3d.auraone.ai/docs/browser-3d-post-processing-effects","https://aura3d.auraone.ai/docs/instancing-lod-large-3d-scenes","https://aura3d.auraone.ai/docs/procedural-game-audio-web-audio","https://aura3d.auraone.ai/docs/tsl-node-materials-webgpu-webgl2","https://aura3d.auraone.ai/docs/game-feel-hit-stop-screen-shake","https://aura3d.auraone.ai/docs/procedural-pbr-materials-no-textures","https://aura3d.auraone.ai/docs/webgpu-water-sky-fire-typescript"]}'
```

Each should return HTTP 200. The quota is 100 URLs a day.

## 6. Re-measurement at T+14 (2026-12-30) and T+30 (2027-01-15)

Run from the repository root. Save each output beside this file with the date in its name.

```sh
# Served-HTML audit of production: expect 0 failures and 0 warnings, 115 routes.
node marketing/scripts/audit-seo.mjs --out docs/seo/audit-2026-12-16/live-audit-$(date +%F).json

# Every route and asset still resolves.
node .local-evidence/site-redesign/check-routes.mjs https://aura3d.auraone.ai

# Resubmit changed URLs if anything shipped since.
node marketing/scripts/indexnow-submit.mjs
```

Search Console and Bing, through `~/.agents/skills/search-analytics-ops/SKILL.md` (sections 3.2, 3.3 and 4.2):

1. Sitemap status for `https://aura3d.auraone.ai/sitemap.xml` under `sc-domain:auraone.ai`: record submitted and indexed. Baseline: 115 submitted, 0 indexed.
2. URL Inspection for the same seven URLs as section 1, plus the other seven new guides: record the coverage state of each. Baseline: 1 "Crawled - currently not indexed", 6 "URL is unknown to Google".
3. Search Analytics query, 28 days, dimension `page`, filter page contains `aura3d.auraone.ai`: clicks and impressions for each of the ten new guides. Baseline: 0 rows for the whole host.
4. The same query with dimension `query`: split brand (contains "aura3d" or "aura 3d") from non-brand. Baseline: 0 rows.
5. Bing `GetFeeds` for `https://aura3d.auraone.ai/`: URL count. Baseline: 104, should become 115. Bing `GetQueryStats`: brand against non-brand. Baseline: brand and navigational only, 28 impressions in 25 days.

Answer-engine panel: ask each of the 38 queries in `baseline-report.md` in ChatGPT search, Perplexity and Google AI Overviews, and record for each whether `aura3d.auraone.ai` is cited. No citation rate was measured in this pass, so the first run is the baseline for that number.

What would count as progress at T+30: a homepage crawl dated after 2026-12-16; the homepage and `/docs/` indexed; some of the ten guides indexed; any non-brand impression in Search Console. If Google has recrawled the current homepage and it is still "Crawled - currently not indexed" at T+30, more pages on the site are unlikely to change that, and the off-site steps in sections 1 to 4 are the ones not yet tried.
