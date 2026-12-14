# Aura3D Marketing Site — Content-Engine Playbook & Topic-Cluster Architecture (2026-12-09)

## 1. Offering-to-Content Coverage Audit

| Commercial / Developer Offering | Primary Hub | Baseline Spoke Coverage | Gaps Filled in This Sprint |
| --- | --- | --- | --- |
| Core Engine vs. Three.js | `/docs/aura3d-vs-threejs` | 1 comparison + 1 engine choice guide | New `/docs/migrate-from-threejs` codemod & bridge guide; refresh both pillars |
| WebGPU / WebGL2 & Runtime Performance | `/docs/webgpu-vs-webgl2` | 1 API guide | New `/docs/webgpu-worker-performance` (workers, 120 Hz, `RuntimeQualityGovernor`, safety net) |
| AI Coding Agents & AI 3D Generation | `/docs/build-a-browser-game-with-ai` | 1 workflow guide + thin Claude/Cursor/Rules pages | New `/docs/ai-3d-model-generation-workflow`; upgrade Claude/Cursor/Agent Rules with full FAQ & answer blocks |
| Typed GLB / glTF Asset Pipeline | `/docs/assets` | 1 thin overview card page | New `/docs/gltf-glb-asset-pipeline` (convert, optimize, skin validation, SHA-256 provenance) |
| React 3D Integration (`@aura3d/react`) | `/docs/api` | **0 dedicated pages** | New `/docs/react-3d-without-threejs` |
| Browser 3D Physics (`@aura3d/physics-rapier`) | `/docs/api` | **0 dedicated pages** | New `/docs/browser-3d-physics-rapier` |
| E-Commerce & Product Studio Viewers | `/docs/templates` | **0 dedicated pages** | New `/docs/3d-product-viewer-ecommerce` |
| Character Animation, Retargeting & IK | `/docs/api` | **0 dedicated pages** | New `/docs/browser-3d-character-animation` |
| Browser Game Kit & Deterministic QA | `/apps/showcase-index/` | **0 architecture guides** | New `/docs/browser-3d-game-architecture` |
| Procedural Sculpting (`@aura3d/engine/sculpt`) | `/docs/prompt-recipes` | **0 dedicated pages** | New `/docs/procedural-3d-modeling-typescript` |

## 2. Hub-and-Spoke Topic Clusters & Keyword Gap Matrix (Zero Cannibalization)

Every new guide targets a distinct primary search intent that supports — never competes with — the homepage (`/`), docs hub (`/docs/`), or existing pillars:

| # | Funnel | Slug | Primary Target Query Cluster | Anchored Offering Hub | Distinct From Existing Pages |
| --- | --- | --- | --- | --- | --- |
| 1 | BOFU | `/docs/migrate-from-threejs` | `migrate from three.js`, `three.js codemod`, `port three.js to WebGPU` | `/docs/aura3d-vs-threejs` | Step-by-step codemod + bridge execution (not high-level comparison) |
| 2 | BOFU | `/docs/react-3d-without-threejs` | `react 3d library without threejs`, `react three fiber alternative`, `react webgpu canvas` | `/docs/api` | Dedicated `@aura3d/react` SSR, Suspense, and imperative handle guide |
| 3 | BOFU | `/docs/3d-product-viewer-ecommerce` | `3d product viewer javascript`, `ecommerce glb viewer`, `webgpu product configurator` | `/docs/templates` | Commercial product viewer implementation, studio lighting, CDN deploy |
| 4 | MOFU | `/docs/gltf-glb-asset-pipeline` | `glb gltf asset pipeline`, `optimize glb for web`, `fbx obj usd to glb cli` | `/docs/assets` | End-to-end CLI conversion, vertex/texture budgets, skin check, hashing |
| 5 | MOFU | `/docs/browser-3d-physics-rapier` | `browser 3d physics typescript`, `rapier3d web game`, `strip rapier wasm vite` | `/docs/api` | `app.physics`, Vite `auto`/`lazy` bundle stripping, collisions & triggers |
| 6 | MOFU | `/docs/browser-3d-character-animation` | `gltf skeletal animation javascript`, `3d animation retargeting ik browser` | `/docs/api` | Masked layers, root motion, `addClipsFrom` retargeting, two-bone IK |
| 7 | MOFU | `/docs/webgpu-worker-performance` | `offscreencanvas 3d worker`, `120hz browser game interpolation`, `adaptive quality webgpu` | `/docs/webgpu-vs-webgl2` | Runtime frame pacing, worker rendering, `RuntimeQualityGovernor`, safety net |
| 8 | BOFU/MOFU | `/docs/ai-3d-model-generation-workflow` | `ai 3d model generation web games`, `text to rigged glb workflow`, `ai 3d licensing provenance` | `/docs/build-a-browser-game-with-ai` | `assets generate`, `animation generate`, `--dry-run`, skin repair, provenance |
| 9 | MOFU | `/docs/browser-3d-game-architecture` | `browser 3d game architecture typescript`, `html5 3d game kit hud replay autoplay` | `/apps/showcase-index/` | `createGame`, `createFixedStepLoop`, `createCountedRng`, `installQaHooks`, genre kits |
| 10 | TOFU/MOFU | `/docs/procedural-3d-modeling-typescript` | `procedural 3d modeling typescript`, `sdf sculpting javascript 3d`, `multi-material procedural mesh` | `/docs/prompt-recipes` | `@aura3d/engine/sculpt` SDF bodies, hair/limbs, sweeps, cavity AO |

### Refreshed Pillar Pages (5)
1. `/docs/aura3d-vs-threejs` — Remove stale `5.6.0` copy, add answer-first summary, question H2s, unified `#organization` schema, spoke links, and attributed CTAs.
2. `/docs/choose-a-browser-game-engine` — Add Key Takeaways, unified `#organization` schema, spoke links, updated `2026-12-09` date, and offering-matched CTAs.
3. `/docs/build-a-browser-game-with-ai` — Add Key Takeaways, unified `#organization` schema, spoke links (`ai-3d-model-generation-workflow`, `browser-3d-game-architecture`), and attributed CTAs.
4. `/docs/webgpu-vs-webgl2` — Add Key Takeaways, unified `#organization` schema, spoke links (`webgpu-worker-performance`, `migrate-from-threejs`), and attributed CTAs.
5. `/docs/agent-quickstart` — Add Key Takeaways, question H2s, unified `#organization` schema, spoke links, and attributed CTAs.

## 3. Claim Governance Rules (Zero Fabrication)
All copy strictly obeys `docs/agents/claims-and-boundaries.md` and `tools/site/stale-rules.mjs`:
- Lead with scope, workflow, and typed provenance against three.js — NEVER claim Aura3D is "faster", "lighter", or "smaller" than three.js.
- Never use banned comparison phrasing (`where three.js wins`, `three.js wins`, `when to choose three.js`, `wraps a three.js`, `built on three.js`).
- Cite exact repo-verified numbers with their method and boundary (e.g., 245 codemod rows, 10 vs 38 product-viewer lines, 24 vs 49 viewer lines, 1.08 MB gzip Rapier strip measurement in `evidence/physics-519/`, 50% -> 0% stalled frames at 120 Hz via `createFixedStepPresenter`, `RuntimeQualityGovernor` 5-rung ladder).
- Keep all version references pinned to `{{VERSION}}` (the repository release target, `5.9.1`) and game counts pinned to `{{GAME_COUNT}}` (`36` live / `35` on `origin/main`).
- Label `prototype` capabilities accurately (e.g., `aura3d import-three` prototype bridge, worker texture snapshots source/mock-tested).

## 4. Repeatable 6-Gate Publishing SOP

Every future SEO+AEO marketing guide follows these 6 gates:
1. **Brief & Cannibalization Check:** Pick an uncovered query cluster in `tools/site/guide-pages.json`, confirm no overlap with existing routes, and assign an offering track in `marketing/scripts/conversion-config.mjs`.
2. **Authoring & Blueprint Validation:** Fill `title` (`25–60` chars), `description` (`120–155` chars), `answer` (`40–65` words), `takeaways` (`3–5` items), `sections` (`3–5` question-phrased H2s + comparison table + flow diagram/code), `faq` (`4–6` concise Q&As), `sources`, and `related` links. Register the frame in `tools/site/social-cards.mjs` (`docFrames`).
3. **Claim & Stale-Content Gate:** Run `node tools/site/gen-guide-pages.mjs`, `node marketing/scripts/generate-doc-previews.mjs`, `node marketing/scripts/sync-social-cards.mjs`, `pnpm --dir marketing check:site`, `pnpm check:marketing-truth`, and `pnpm check:marketing-links`.
4. **Discovery & Link-Graph Sync:** Register the guide on `/docs/` (`marketing/docs/index.html`) and its parent hub, run `node marketing/scripts/gen-seo.mjs` (updating `sitemap.xml`, `robots.txt`, `llms.txt`, `llms-full.txt`, `.well-known/llms*.txt`), and run `pnpm exec vitest run tests/unit/marketing/seo-aeo-contract.test.ts`.
5. **Production Build & Served-HTML Verification:** Run `pnpm --dir marketing build`, boot local preview on `127.0.0.1:4110`, run `node marketing/scripts/audit-seo.mjs --origin http://127.0.0.1:4110`, verify `0` failures across 100% of sitemap routes, then kill the local server.
6. **Cloudflare Pages Deploy & Indexing:** Deploy `marketing/dist` to Cloudflare Pages `aura3d --branch main`, re-run `audit-seo.mjs --origin https://aura3d.auraone.ai` + `scan-live-site.mjs`, run `pnpm --dir marketing indexnow:submit`, and submit `https://aura3d.auraone.ai/sitemap.xml` to GSC & Bing Webmaster Tools.
