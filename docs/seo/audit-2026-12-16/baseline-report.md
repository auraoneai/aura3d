# Aura3D site: SEO and AEO baseline (2026-12-16)

Baseline for the second pass. The first pass is `docs/archive/seo/audit-2026-12-09/`. Production origin: `https://aura3d.auraone.ai` (Cloudflare Pages project `aura3d`). Release: 6.3.2.

## Served-HTML audit before this pass

From `node marketing/scripts/audit-seo.mjs` against production; raw output in `live-baseline-audit.json` and `live-post-fix-audit.json`.

| Measure | Value at start of day | After the first fixes |
| --- | --- | --- |
| Sitemap routes returning 200 | 105 of 105 | 105 of 105 |
| Routes with noindex | 0 | 0 |
| Marketing pages answer-first, with a question h2 | 29 of 29 | 29 of 29 |
| Docs pages with 1:1 FAQPage, unified #organization, attributed CTA, toolkit strip | 28 of 28 | 28 of 28 |
| Breadcrumbs on non-home routes | 104 of 104 | 104 of 104 |
| OG images returning 200 | 105 | 105 |
| Distinct sitemap lastmod dates | 1 | 1 |
| Failures | 7 | 1 (sitemap dates) |
| Warnings | 8 (game titles under 25 characters) | 8 |

## Defects found on 2026-12-16 and where each was fixed

| Defect | Fix |
| --- | --- |
| Every sitemap lastmod was the same day | `gen-seo.mjs` dates a page by the dateModified it declares, git date otherwise (commit 5fbfa44b8) |
| `/docs/claims` and `/docs/evidence` described 6.1.4 as current | Stamped 6.3.2; 6.1.4 named only as the source of a receipt (d764c777a) |
| "14 agent skills" (13 exist), "25 public npm packages" (26), "245 API mappings" (259), "17 water games" (6), "200k" grass | Each taken from its counted source; a contract test compares them (d764c777a) |
| Eight game titles under 25 characters | `seoTitle` in the games catalog, written by `seo-meta-pass.mjs` (41c06ee86) |
| softwareVersion on game and example pages: 31 said 6.1.4, 8 said 6.3.2, the gallery 6.2.1 | All 40 say 6.3.2; the gallery keeps its #software reference (45df1a52b) |

## Search telemetry

Raw output: `search-telemetry-baseline.json`.

- Google Search Console (90 days, pages containing `aura3d.auraone.ai`): 0 query rows, 0 page rows. Sitemap last downloaded 2026-12-16, 105 submitted, 0 indexed.
- Bing Webmaster: 28 impressions and 2 clicks in 25 days; every query is brand or navigational.

## Answer-engine panel

The 30 queries of the 2026-12-09 panel are kept. Citation rates were not measured in this pass: no answer-engine query tool was run, so no rate is claimed. What can be counted from the repository is whether each non-brand query has a page written to answer it.

| | Before this pass | After |
| --- | --- | --- |
| Non-brand panel queries (25) with a dedicated answer-first page | 23 | 25 |

The two that had none: "how to test browser 3D scenes in headless Chrome CI" and "how to prevent blank screen WebGL context loss in production".

Eight queries are added to the panel for the T+14 and T+30 runs, one per remaining new guide:

31. `MCP server for 3D game development with Claude Code`
32. `which post-processing effects should a browser 3D game use`
33. `how to draw thousands of objects in WebGL without lag`
34. `procedural sound effects for browser games without audio files`
35. `write one shader for WebGPU and WebGL2`
36. `how to add hit stop and screen shake to a browser game`
37. `procedural PBR materials without textures for the web`
38. `realistic water and sky for a WebGPU scene in TypeScript`
