# Aura3D Marketing Site — SEO & AEO Baseline Audit (2026-12-09)

- **Audit Date:** 2026-12-09
- **Repository:** `/Users/gurbakshchahal/platforms/A-LIVE/aura3d` (strictly scoped to `marketing/`, `tools/site/`, `tools/marketing-link-audit/`, `docs/seo/audit-2026-12-09/`, and SEO contract tests)
- **Production Origin:** `https://aura3d.auraone.ai` (Cloudflare Pages project `aura3d`, canonical host)
- **Active Engine Version:** `5.8.0` (MIT open-source, 25 public npm packages, 26 `create-aura3d` templates, 14 agent skills, 36 live playable browser games including staged `tidebound`)
- **Raw Archives:**
  - `docs/seo/audit-2026-12-09/live-baseline-audit.json`
  - `docs/seo/audit-2026-12-09/search-telemetry-baseline.json`

## 1. Architecture & Commercial / Developer Offering Inventory

| Offering / Surface | Primary Package / Route | Core Developer Value |
| --- | --- | --- |
| Core 3D Engine SDK | `@aura3d/engine` (`/` & `/docs/api`) | Declarative TypeScript 3D engine with native WebGPU + WebGL2 fallback, PBR/IBL, shadows, `looks.preset`, post-processing, sky/water/weather |
| Starter CLI & Scaffolds | `create-aura3d` (`/docs/agent-quickstart`, `/docs/templates`) | 26 Vite TypeScript templates (`product-viewer`, `mini-game`, `racing-starter`, `cinematic-scene`, etc.) shipping `llms.txt` and 14 agent skills |
| Typed Asset CLI & AI Generation | `@aura3d/cli` (`/docs/assets`, `/docs/deployment`) | `assets add/search/resolve/convert/optimize/validate/repair-skin`, `assets generate` & `animation generate` (fal.ai), SHA-256 provenance, `check-deploy` & `aura3d verify` |
| Three.js Porting & Bridge | `aura3d migrate three` & `aura3d import-three` (`/docs/aura3d-vs-threejs`) | 245-construct codemod worklist + build-time three.js factory bridge into typed GLB + editable Aura3D scene |
| Browser Game Kit & Genre Kits | `@aura3d/engine/game` (`/apps/showcase-index/`, `/games/*`) | `createGame` (HUD, touch, session, juice, audio), `createFixedStepLoop`, `createCountedRng`, `installQaHooks`, `?autoplay=1`, 5 genre kits |
| React 3D Adapter | `@aura3d/react` (uncovered in marketing docs at baseline!) | `AuraCanvas`, `useAuraApp`, `handleRef` imperative updates, React 18/19 SSR & Suspense preloading |
| Physics & Navigation | `@aura3d/physics-rapier`, `@aura3d/navigation-recast` (uncovered in marketing docs!) | `app.physics` on Rapier (`@dimforge/rapier3d-compat`), Vite `physics: "auto"` stripping / `"lazy"` loading, Recast crowd navigation |
| Procedural Sculpting Kernel | `@aura3d/engine/sculpt` (uncovered in marketing docs!) | Multi-material procedural meshes, `sculptOrganicSdfMesh`, `sculptHairMassMesh`, cavity AO, spline sweeps |
| Worker Rendering & Quality Governor | `@aura3d/engine/worker`, `RuntimeQualityGovernor`, `createFixedStepPresenter` (uncovered!) | OffscreenCanvas worker rendering (`?worker=1`), 5-rung adaptive quality ladder, 120/144 Hz interpolation, `installSafetyNet` |
| Product Studio & Viewers | `@aura3d/product-studio`, `product-viewer`, `premium-product-viewer` (partially covered) | 10-line lit, framed, orbitable GLB product studio with HDRI lighting & static CDN deploy |

## 2. Live Production Baseline Findings (2026-12-09)

Captured over HTTP directly against `https://aura3d.auraone.ai`:

| Metric | Baseline Value | Gap / Finding |
| --- | --- | --- |
| Total sitemap URLs | `94` (`94/94` HTTP 200, `0` noindex) | `2` URLs missing `<lastmod>` (staged `tidebound` routes lack git commit date) |
| HTTP -> HTTPS redirect | `301` -> `https://aura3d.auraone.ai/` | Clean 1-hop 301 |
| `/.well-known/llms.txt` | **HTTP 404** | Missing `.well-known` discovery mirror |
| `/.well-known/llms-full.txt` | **HTTP 404** | Missing `.well-known` full guide mirror |
| `/c73c7ebc0e9cb4a0352e93ee777e49fb.txt` | HTTP `200` (32 bytes) | Present, but `max-age=0`; no `/indexnow-key.txt` alias and no `indexnow:submit` CLI |
| `/indexnow-key.txt` | **HTTP 404** | Missing canonical IndexNow endpoint |
| Cache headers (`_headers`) | Only `/assets/*` and `/aura-assets/*` cached | `/fonts/*`, `/site.webmanifest`, IndexNow key, and `/llms*.txt` served with `max-age=0` |
| Marketing docs routes | `17` (`index` + 15 docs + `migration/4-to-5`) | Major commercial/developer offerings uncovered (React, Physics, Animation, Sculpt, Worker/120Hz, E-commerce viewer, Three.js migration guide) |
| Docs with `FAQPage` JSON-LD | **8 / 17** | 9 docs lack `FAQPage`: `docs/`, `api`, `agent-rules`, `claims`, `claude`, `cursor`, `evidence`, `prompt-recipes`, `migration/4-to-5` |
| Docs with question-phrased `<h2>` | **3 / 17** | 14 docs lack question `<h2>` headings (only the 3 `guide-pages.json` articles have them) |
| Docs referencing unified `#organization` `@id` | **0 / 17** | Every doc emits a disconnected inline `Organization` object instead of `@id: https://aura3d.auraone.ai/#organization` |
| `/docs/` hub schema type | `TechArticle` | Should be `CollectionPage` + `ItemList` covering 100% of docs guides |
| Docs with stale current-release versions (`5.6.0`/`5.7.0`) | **5 pages** | `api` (`5.7.0`, `5.6.0`), `agent-rules` (`5.7.0`), `claude` (`5.7.0`), `evidence` (`5.6.0`), `aura3d-vs-threejs` ("Everything here is in Aura3D 5.6.0") |
| `deployment.html` metadata/links | Stale keyword `Vercel 3D app` + 2 self-links | Non-canonical host mention + redundant self-referencing cards |
| `pnpm check:marketing-links` | **FAIL** (3 broken virtual `.ts.txt` links) | `tools/marketing-link-audit/index.ts` omits `sceneSourceEntries()` resolution |
| `apps/showcase-*` short titles (`< 25` chars) | 8 game app routes (out of scope: `apps/*` frozen) | Logged honestly; out of marketing-only scope |

## 3. First-Party Search Telemetry Baseline (GSC & Bing Webmaster)

- **Google Search Console (`sc-domain:auraone.ai`, filtered to `https://aura3d.auraone.ai`, last 90 days):**
  - Sitemap `https://aura3d.auraone.ai/sitemap.xml`: `submitted: 92`, `indexed: 0`, `errors: 0`, `warnings: 0`, `lastDownloaded: 2026-12-09T09:32:25Z`.
  - Brand queries / clicks / impressions: `0` clicks, `0` impressions recorded in 90d window (freshly crawled site).
  - Non-brand buyer queries: `0` clicks, `0` impressions (0% non-brand capture).
- **Bing Webmaster Tools (`https://aura3d.auraone.ai/`, verified):**
  - Sitemap `https://aura3d.auraone.ai/sitemap.xml`: `Status: Success`, `UrlCount: 92`.
  - URL Submission Quota: `100 / day`, `2,300 / month`.
  - Recent 10-day traffic: `20` impressions, `0` clicks. Top queries are exclusively brand/diagnostic (`site:aura3d.auraone.ai`, `aura3d.vercel.app`, `aura clash ui`, `beat hopper`, `briwser games wuth aura`, `damaged helmet glb`).
  - Zero non-brand developer/buyer query impressions on Bing.

## 4. Answer-Engine Visibility Benchmark Panel (30 Queries — Repeatable Baseline)

### Brand Queries (5)
1. `What is Aura3D?`
2. `Is Aura3D a three.js wrapper or standalone engine?`
3. `How do you install Aura3D with create-aura3d?`
4. `Does Aura3D support WebGPU and WebGL2?`
5. `How does Aura3D typed GLB asset provenance work?`

### High-Intent Non-Brand Developer / Buyer Queries (25)
6. `best TypeScript 3D engine for browser games`
7. `three.js alternatives for web games with WebGPU`
8. `how to migrate a three.js project to WebGPU`
9. `react 3d library without three.js`
10. `react three fiber alternatives for TypeScript`
11. `how to build a 3D product viewer for ecommerce in TypeScript`
12. `best browser 3D game engine for AI coding agents`
13. `how to build a browser 3D game with Claude Code or Cursor`
14. `WebGPU vs WebGL2 browser support and fallback strategy`
15. `how to optimize GLB models for browser 3D games`
16. `convert FBX OBJ USD to GLB for web 3D pipeline`
17. `how to validate rigged glTF character animations for web`
18. `browser 3D physics engine with Rapier and TypeScript`
19. `how to strip or lazy load Rapier WASM in Vite 3D apps`
20. `OffscreenCanvas worker rendering for browser 3D games`
21. `how to fix 120Hz stutter in a 60Hz browser game loop`
22. `adaptive quality scaling for WebGL and WebGPU games`
23. `two-bone IK and animation retargeting in JavaScript 3D`
24. `AI 3D model generation workflow for browser games`
25. `text to 3D motion clips for rigged glTF characters`
26. `procedural 3D modeling and SDF sculpting in TypeScript`
27. `how to test browser 3D scenes in headless Chrome CI`
28. `static hosting deploy checks for WebGPU 3D web apps`
29. `fixed timestep seeded replay and autoplay QA in browser games`
30. `how to prevent blank screen WebGL context loss in production`

**Baseline Citation Assessment (2026-12-09):**
- Brand surfaces: Official GitHub (`auraoneai/aura3d`, 2 stars), npm (`@aura3d/engine@5.8.0`, `@aura3d/cli@5.8.0`, `create-aura3d@5.8.0`), and `aura3d.auraone.ai` exist; **Wikidata entity missing** (`0` search results).
- Non-brand coverage on `aura3d.auraone.ai`: Only `4/25` non-brand buyer queries had dedicated, AEO-structured landing pages at baseline (`aura3d-vs-threejs`, `choose-a-browser-game-engine`, `webgpu-vs-webgl2`, `build-a-browser-game-with-ai`). **21/25** high-intent queries had no dedicated answer-first guide.
