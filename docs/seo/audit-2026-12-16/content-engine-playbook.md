# Aura3D site: content-engine playbook (2026-12-16)

Second run of the SEO and AEO pass. It builds on `docs/seo/audit-2026-12-09/content-engine-playbook.md` and does not repeat it. In this repository the "blog" is the set of long-form guides defined in `tools/site/guide-pages.json` and rendered to `marketing/docs/<slug>.html` by `tools/site/gen-guide-pages.mjs`.

## 1. What search data says

Pulled on 2026-12-16 through the `search-analytics-ops` skill; raw output in `search-telemetry-baseline.json`.

| Source | Result |
| --- | --- |
| Google Search Console, `sc-domain:auraone.ai` filtered to `aura3d.auraone.ai`, 90 days | 0 rows: no clicks or impressions recorded. Sitemap: 105 submitted, 0 indexed, 0 errors, 0 warnings |
| Bing Webmaster, `https://aura3d.auraone.ai/`, verified | 28 impressions and 2 clicks over 25 days. Sitemap status Success, 104 URLs. Quota 100 URLs a day |
| Bing queries | Brand or navigational only: `site:aura3d.auraone.ai`, `aura clash ui`, `beat hopper`, `shape shift sprint`, `damaged helmet glb` |

There are no striking-distance pages (positions 4 to 25) and no non-brand query data to rank topics by. Topic choice below therefore rests on offering coverage and on the answer-engine panel, not on query volume. That is a limit of this plan, and the T+14 and T+30 measurements are what will correct it.

## 2. Offering coverage after the first run

Thirteen guides existed. Each offering below had engine code and repository documentation but no page that answers the question a searcher would type.

| Offering (source in repo) | Covered before by | Gap |
| --- | --- | --- |
| `@aura3d/mcp`, 14 tools (`packages/aura3d-mcp/README.md`) | Setup steps on `/docs/claude`, `/docs/cursor` | No page on what the server is and what each tool returns |
| `aura3d verify` (`docs/agents/verify-loop.md`) | One FAQ on the AI game guide | No page for "how do I test a 3D scene in CI" |
| Safety net and shader diagnostics (`docs/api/safety-net.md`) | One bullet on the performance guide | No page for "why is my WebGL canvas black" |
| Default post stack (`docs/rendering/postprocess.md`, 6.0 and 6.1.3 defaults) | A list on the comparison page | No page on which effects are on and how to turn each off |
| Instancing, LOD, culling, merge (`docs/rendering/geometry-instancing-lod-text.md`) | One bullet on the performance guide | No page on large scenes |
| Audio synth kit (`docs/api/audio-synth.md`) | One bullet on the architecture guide | No page on game sound |
| Node materials (`docs/api/parity-tsl-webgpu.md`) | A table row on WebGPU vs WebGL2 | No page on writing a material once for both backends |
| Game feel kit and chase camera (`docs/api/game-feel.md`, `camera-rig.md`) | None | No page |
| 19 procedural materials, 18 generators (CHANGELOG 6.2.0, 6.2.1) | A sentence on the showdown | No page |
| Water, sky, fire (CHANGELOG 6.3.0, `world/water.ts`) | A sentence on the showdown | No page |

## 3. The ten guides and why they do not compete

Ten is the prompt's default, and the gap table has ten distinct rows. Each guide targets a query cluster no existing page targets, and links up to the hub it supports.

| # | Funnel | Slug | Primary query cluster | Hub it supports | Not the same as |
| --- | --- | --- | --- | --- | --- |
| 1 | BOFU | `mcp-server-for-3d-coding-agents` | MCP server 3D, Claude Code or Cursor 3D engine MCP | `/docs/claude`, `/docs/agent-rules` | `/docs/claude` is setup steps; this explains the server and its 14 tools |
| 2 | MOFU | `test-3d-scenes-in-ci` | test WebGL in CI, headless Chrome WebGL test | `/docs/deployment`, `/docs/evidence` | `/docs/deployment` covers `check-deploy` and hosting; this covers `aura3d verify` and gameplay replay |
| 3 | MOFU | `fix-black-webgl-canvas` | WebGL black screen, blank canvas, context lost | `/docs/deployment` | The performance guide covers frame pacing; this is diagnosis by symptom |
| 4 | MOFU | `browser-3d-post-processing-effects` | WebGL post-processing, bloom, SSAO, SSR | `/docs/api` | The comparison page lists defaults; this explains tiers, opt-outs and backend support |
| 5 | MOFU | `instancing-lod-large-3d-scenes` | WebGL instancing, LOD, frustum culling, draw calls | `/docs/api` | The performance guide covers workers and 120 Hz |
| 6 | MOFU | `procedural-game-audio-web-audio` | procedural game audio, Web Audio game sound | `/docs/templates` | The architecture guide names the cue bank in one bullet |
| 7 | TOFU | `tsl-node-materials-webgpu-webgl2` | node material WGSL GLSL, one shader both backends | `/docs/webgpu-vs-webgl2` | WebGPU vs WebGL2 is about choosing a backend |
| 8 | MOFU | `game-feel-hit-stop-screen-shake` | game feel, hit stop, screen shake, chase camera | `/docs/templates` | The architecture guide is about loop, HUD and QA |
| 9 | BOFU | `procedural-pbr-materials-no-textures` | procedural PBR materials, materials without textures | `/docs/3d-product-viewer-ecommerce` | Procedural modeling is about meshes |
| 10 | TOFU | `webgpu-water-sky-fire-typescript` | WebGPU water, physical sky, volumetric clouds, fire | `/docs/api`, `/docs/showdown` | The showdown compares engines |

Considered and rejected:

- **Bundle size.** `/docs/aura3d-vs-threejs` owns the 34.84 KB gz figure and its method. A second page would compete with it.
- **Babylon.js or Unity comparisons.** `/docs/choose-a-browser-game-engine` and `/docs/showdown` own engine comparison, and `docs/comparisons/babylonjs.md` says coverage is limited to local benchmark slices.
- **Deterministic replay on its own.** `/docs/browser-3d-game-architecture` owns it.
- **Scene graph versus ECS.** `docs/concepts/scene-vs-ecs.md` lists the ECS path as incomplete, so there is too little to claim.

## 4. Claim rules applied to every guide

- Three.js is only a renderer; Aura3D is the full engine with its own WebGPU and WebGL2 renderer. No sentence may let a reader think Aura3D runs on the Three.js renderer. A unit test enforces this.
- Banned wording (existing test): "faster than three.js", "lighter than three.js", "runs on every GPU", "pixel parity".
- Every number is copied from the repository file named in the guide's sources. Where two repository documents disagreed, the engine source decided. Example: `docs/api/quality-governor.md` calls `p95` the default governor policy and `docs/migration/6.1.md` says `p95-120`; `rendererOptions.ts` and its unit test say `p95-120`, so the post-processing guide describes that policy, and takes the five-control order from `RuntimeQualityGovernor.ts`.
- Software-renderer evidence is labelled as such. The node material guide says its comparison ran on SwiftShader and is not evidence for a real GPU.
- Limits are stated: no occlusion culling; `scene_check` is static; the browser tools of the MCP server report only the machine they ran on.
- Retired figures stay retired: 34.84 KB gz and 3.7x only; six games call `world.water`; no "200k" grass.
- Code samples in the guides were typechecked against the engine source (`tsc`, 0 errors) before publishing.

## 5. Publishing steps for the next guide

1. **Brief.** Add a row to section 3 of a new playbook: query cluster, hub, and the existing page it must not compete with.
2. **Draft.** Add the page object to `tools/site/guide-pages.json`: title 25 to 60 characters, description 110 to 155, answer 40 to 80 words, at least three question headings, one table, five FAQs, three or more https sources, four or more related links. Set `published` and `updated` to the day it goes live.
3. **Check claims.** Trace each number to a repository file. Typecheck every code sample against `packages/engine/src`. Request every source URL and expect 200.
4. **Register.** `SLUG_TO_TRACK` in `marketing/scripts/conversion-config.mjs`; `docFrames` in `tools/site/social-cards.mjs`; a card and an ItemList entry on `marketing/docs/index.html`; the route in `marketing/content/llms-core.txt`; a link from the hub it supports; the slug in both contract tests.
5. **Generate.** `node tools/site/gen-guide-pages.mjs`, `node marketing/scripts/generate-doc-previews.mjs`, `node marketing/scripts/sync-social-cards.mjs`, `node tools/site/gen-guide-pages.mjs` again, `node marketing/scripts/gen-seo.mjs`, `pnpm skills:sync`. The card JPG is ignored by `.gitignore` (`*.jpg`); add it with `git add -f`.
6. **Verify and ship.** Run the gates in `docs/agents/shipping-and-deploy.md` and the unit suites under `tests/unit/site` and `tests/unit/marketing`. Build with `pnpm --dir marketing build`, look at the page with `.local-evidence/site-redesign/capture.mjs`, deploy a preview, then production, then run `audit-seo.mjs` against production and submit the sitemap (IndexNow, Search Console, Bing).

Step 5 of the 2026-12-09 playbook told the author to boot a local preview server. That is no longer needed: the capture script serves `marketing/dist` itself.
