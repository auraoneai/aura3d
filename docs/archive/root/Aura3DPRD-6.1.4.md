# Aura3D 6.1.4 — Frame-1 Visual "WOW" Pass, Fast Load Optimization & Remaining Three.js r187 Gap Closure

**Baseline:** Aura3D `6.1.3` (`main` commit `5ea0ac9e7c8e070810ecd20f144bcd265c2aa231`, tag `v6.1.3`, `25/25` npm packages live at `6.1.3`, `aura3d.auraone.ai` + `veer.auraone.ai` live on Cloudflare Pages).
**Evidence Baseline:** `evidence/vs-threejs/6.1.3/README.md` (`12/12` Apple M4 Max Metal WebGPU PASS, `24/24` WebGL2 PASS, `13/13` flagship routes `0` errors, `34.87 KB gz` minimal WebGL2 cube startup, `694/751` applicable Three.js `r187` rows `equivalent`, `0` `missing`, `57` `weaker`).

---

## Objective

Plan and execute the **Aura3D `6.1.4`** milestone across three parallel workstreams:
- **Workstream A:** An unmistakable, **frame-1 visual "WOW" pass** on the `aura3d.auraone.ai` homepage and flagship showcase games (clearly visible even in a still screenshot, not only in motion).
- **Workstream B:** Closing the highest-leverage open engineering gaps against **Three.js `r187` (`0.187.0`)** documented in `evidence/vs-threejs/6.1.3/README.md` (WebGL2 CPU overhead on `game-loop` / `skinned-character` / software-GL `P2` & `T1`, plus auditing and burning down the `57` remaining `weaker` parity rows).
- **Workstream C:** **3×–6× faster cold & repeat load times** for all **3 homepage examples** (`vesper-gt`, `ember-courier`, `relay-workcell`) and **36 showcase games** on `aura3d.auraone.ai` (eliminating circular mega-chunks, duplicate Vite build chunks, uncompressed `1.44 MiB` HDRI & `6–9.7 MiB` prop GLBs, JS→asset fetch waterfalls, and missing CDN immutable cache headers).

---

## Non-Negotiable Guardrails (Zero Regressions from `6.1.3`)

1. **Minimal WebGL2 Direct-Path Boot Kernel:** `cube` startup stays **`<= 34.87 KB gz`** (`<= 8` requests, **`0 B` WASM**).
2. **Aura3D Exclusive 3D Runtime (`pnpm check:no-three-runtime`):** **Never ship `three` runtime JS** in `marketing/`, `apps/`, `examples/`, or published `@aura3d/*` packages (`three@0.187.0` stays strictly inside isolated comparator harnesses under `tools/bench-vs-threejs/` and `tools/packed-consumer-check/`). Keep the homepage initial JS gzip within `marketing/scripts/check-budget.mjs` (`~3 KB gz`).
3. **Native WebGPU Stability:** Preserve **`12/12`** Apple M4 Max Metal WebGPU bench PASS + **`24/24`** WebGL2 PASS + **`13/13`** flagship routes with **`0` console errors, `0` 404s, `0` MRT crashes (`WEBGPU_MRT_SUBMISSION_ACTIVE`), `0` `READ_FRAMEBUFFER` leaks, and `0` per-frame GPU allocations** on steady TAA/post frames.
4. **Author Respect:** Never double-apply bloom, AO, SSR, or color grading when a scene explicitly authors its own settings or opts out (`effects: false` / `?aura3d-defaults=off`).
5. **Release & Integrity Gates Green:** `pnpm build`, `pnpm typecheck`, `pnpm --dir marketing build`, `marketing/scripts/check-version.mjs`, `tools/site/seo-meta-pass.mjs --check`, `tools/site/check-game-count.mjs`, `tools/docs/sync-engine-readme.mjs --check`, `tools/receipts/check.mjs`, `pnpm check:skills`, `pnpm check:no-three-runtime`, `public-api-contract` (`316/316`), and `W8` (`0` silent no-ops) remain green.

---

## Workstream A — Frame-1 Visual "WOW" Pass (Visible Even in a Still Frame)

### A1. Interactive Homepage Split-Screen Comparison (`aura3d.auraone.ai` hero)
- Build a live, draggable split-screen slider right in the homepage hero: **Three.js `r187` (`0.187.0`) default** on the left vs **Aura3D `6.1.4` default** on the right, showing the **exact same scene, camera, lighting setup, and asset**.
- **Architecture (Compliant with `check:no-three-runtime` & `~3 KB gz` homepage JS budget):**
  - Generate the left-side **Three.js `r187` (`0.187.0`) default** high-resolution capture inside the isolated benchmark harness (`tools/bench-vs-threejs/`) with exact matched camera SHA-256, lighting, and asset against the right-side **Aura3D `6.1.4` WebGPU default** capture (zero Three.js runtime bytes shipped on `aura3d.auraone.ai`).
  - Drive the hero with an ultra-lean draggable split-screen slider (`< 1.5 KB gz`, keyboard & touch accessible) plus a **1-click "Launch Live WebGPU Scene"** CTA opening the live interactive Aura3D `6.1.4` WebGPU route (with optional live `?aura3d-defaults=off` bare-vs-opt-out toggle).
- **Hero Scene Selection:** Pick or author a matched showcase scene that makes Aura3D's out-of-the-box visual stack obvious in 1 second—glossy/wet metallic surfaces, grounded contact shadows, emissive accents, and fine geometric edges—so GTAO, roughness-aware SSR (`#include <a3d_ssr>`), PCSS contact-hardening shadows, HDR bloom, filmic grading, and WebGPU TAA immediately contrast against Three.js's bare default renderer.
- **Receipt-Backed Delta Overlay:** Add a compact overlay showing the verified deltas (`0` boilerplate vs manual setup, `<= 0.5×` LOC/tokens, `34.87 KB gz` vs `129.08 KB gz` minimal startup, and live draw calls / WebGPU frame time) linking directly to `/docs/aura3d-vs-threejs` and `/docs/evidence`.

### A2. Flagship Game Art-Direction & Material Punch-Up
Upgrade lighting, atmosphere, and material contrast on the top 3 showcase flagships so the visual leap is unmistakable in both motion and still screenshots:
1. **Ramayan (`/apps/showcase-ramayan/`):**
   - Stronger directional sun + volumetric god rays, richer river surface specular/SSR reflections, and deeper warm/cool shadow contrast under the banyan roots, sage rock, and characters.
2. **Ember Courier (`/apps/ember-courier/`):**
   - Higher-gloss/wet metallic freight deck contrast for dramatic mirror-like SSR orange gate reflections, punchier night emissive bloom contrast, and grounded boot contact shadows.
3. **Vesper GT (`/apps/vesper-gt/`):**
   - Higher-contrast studio rim lighting, sharper clearcoat/chrome reflections, and crisp grounded PCSS tire contact shadows.

**Visual Verification Protocol:**
- Capture matched side-by-side native WebGPU screenshots on Apple M4 Max (`6.1.3` baseline vs `6.1.4` new pass, plus `?aura3d-defaults=off`), inspect pixels visually, and verify zero frame-time regression and `0` console/diagnostic errors.

---

## Workstream B — Closing Remaining Three.js `r187` Engineering Gaps

### B1. WebGL2 CPU Overhead Profiling & Optimization
- Profile `game-loop` and `skinned-character` on Apple M4 Max WebGL2 and software-GL ACR (where `6.1.3` recorded `P2 = 0.7 ms` vs `<= 0.5 ms` target and `T1 = 80/125` rows favoring Three.js on software GL).
- Capture V8 CPU profiles + GL call censuses to isolate the top per-frame JS CPU hotspots (draw submission overhead, state checks, matrix/uniform allocations, skinning palette uploads, per-frame diagnostics/bookkeeping).
- Implement targeted hot-path reductions that bring software-GL `P2 <= 0.5 ms` and materially improve `T1` and WebGL2 `game-loop`/`skinned-character` frame times **without** regressing the `<= 34.87 KB gz` minimal cube kernel or `0` steady-frame GPU allocations.

### B2. Audit & Burn Down the `57` `weaker` Parity Rows
- Audit all `57` rows rated `weaker` in `docs/comparisons/threejs-r187-parity/matrix.csv`.
- Group them by subsystem, rank the top `10–15` highest-impact developer-facing gaps (e.g., GPU compressed texture formats like RGTC/BC4/BC5/BC6H/ASTC larger blocks, remaining loader/camera/material/geometry edges), and flip them to verified `equivalent` or `better` backed by unit + browser tests—keeping niche loaders/decoders lazily chunked so startup bundle size is untouched.

---

## Workstream C — Game & Example Load-Speed Optimization (`< 1s` Target Cold First-Frame)

**Measured `6.1.3` Bottlenecks in `marketing/dist/`:**
- **Circular mega-chunks eagerly `<link rel="modulepreload">`ed on Frame 0:**
  - All 3 homepage examples (`vesper-gt` `7.8 KB` entry, `relay-workcell` `15.4 KB` entry, `ember-courier` `765.4 KB` entry) preload `hdrPipelineLazy-B4Km7B4c.js` (**`4.05 MiB` raw / `1,242 KB` gz**), which accidentally bundles **Rapier physics** even on non-physics routes.
  - All 36 showcase games preload `assetsFetchLazy-DH_oK0PL.js` (**`5.87 MiB` raw / `1,829 KB` gz**), which swallowed **Rapier + WebGPU + Draco + the entire engine barrel** into one monolithic chunk.
- **Duplicate shared chunks across the dual Vite builds (`marketing/vite.config.ts` vs `marketing/scripts/build-showcase-routes.mjs`):** `rapier` (`2.72 MiB`) is emitted **2×**, `WebGPUDevice` (`0.87 MiB`) is emitted **3×**, and `createAuraApp` is emitted **2×** under different hashes—zero browser cache reuse when navigating between examples and games.
- **Heavy uncompressed assets:** All 3 examples fetch `/hdri/studio_small_08_1k.hdr` (**`1.44 MiB`** raw float HDR decoded/convolved on main thread); showcase games ship `6–9.7 MiB` single-prop GLBs (`linksPineTree` `9.7M`, `pwPineTree` `9.3M`, `cdLushBush` `8.6M`, `linksCypressTree` `8.1M`, `linksIdolClubhouseTudor` `7.4M`, `cgBikeMotoSol` `7.0M`).
- **Sequential JS → Asset waterfall & missing CDN cache headers:** No `<link rel="preload" as="fetch" crossorigin>` for hero GLBs/HDRIs, and `marketing/public/_headers` omits `Cache-Control` on `/hdri/*`, `/aura-environments/*`, and `/aura-decoders/*`.

### C1. Break Circular Mega-Chunks & Unify Shared Runtime Chunks
- Refactor chunk splitting in `marketing/vite.config.ts` and `marketing/scripts/build-showcase-routes.mjs` (and any circular engine re-exports feeding `assetsFetchLazy` / `hdrPipelineLazy`) so:
  - Core runtime splits cleanly from optional lanes (`rapier`, `draco`, `ktx2`, `audio`, `WebGPUDevice` vs `WebGL2Device`).
  - Non-physics routes (`vesper-gt`, `relay-workcell`, non-Rapier showcase games) **never download or `modulepreload` Rapier** (`-1,059 KB gz` immediately).
  - Browsers fetch **only** the active graphics backend (`WebGPUDevice` **or** `WebGL2Device`, never both).
  - Examples and showcase games share one content-hashed Aura3D core chunk so cross-game navigation reuses 100% of browser cache.
- **Targets:** Cold startup JS gzip **`<= 350 KB gz`** for `vesper-gt` / `relay-workcell`, **`<= 450 KB gz`** for `ember-courier` and shared showcase-game core; **0** duplicate `rapier` or `WebGPUDevice` chunks in `marketing/dist/assets/`.

### C2. Asset Compression (HDRI / IBL & Heavy Prop GLBs)
- Replace or pre-bake `/hdri/studio_small_08_1k.hdr` (`1.44 MiB`) into a compact pre-filtered/compressed IBL asset (**`<= 250 KB`**) to cut download size by ~80% and remove the main-thread HDR decode + PMREM stall (with identical lighting fidelity verified via before/after screenshots).
- Batch-compress oversized showcase GLBs (`> 2 MB`, prioritizing `6–9.7 MiB` foliage/prop/vehicle assets in `marketing/dist/aura-assets/`) using Meshopt geometry quantization (`EXT_meshopt_compression`) + WebP/KTX2 textures capped at `1024px` for props—targeting **70–85% size reduction** while preserving geometry/visual QA (`assets validate --release`).

### C3. Parallel Asset Preload, Progressive First Frame & Immutable CDN Caching
- Inject route-specific `<link rel="preload" as="fetch" crossorigin>` tags into HTML `<head>` for each example/game's hero `.glb` and environment `.hdr`/IBL so assets download **in parallel with JS** (`0 ms` waterfall delay).
- Paint the lit stage + hero on Frame 1 while secondary background foliage/props/audio stream asynchronously (zero black-frame regression).
- Add `Cache-Control: public, max-age=31536000, immutable` (with content-hashed or versioned URLs) in `marketing/public/_headers` for `/hdri/*`, `/aura-environments/*`, and `/aura-decoders/*`.
- **Verification:** Measure Cold & Warm Time-to-First-Frame (TTFF), total bytes transferred before Frame 1, and JS parse/eval time across `vesper-gt`, `ember-courier`, `relay-workcell`, `showcase-ramayan`, and 3 heaviest GLB games before and after (`>= 3×` cold-load improvement, `< 1.0s` cold / `< 250ms` warm on broadband for the 3 examples).

---

## Ephemeral Compute & Verification Plan (Zero Always-On Idle Servers)

All `6.1.3` cloud GPUs/sandboxes were torn down (`0` remnants across Daytona, GCP, Azure, AWS). Spin up short-lived compute **only** for the verification steps below and delete immediately after (`0` remnants verified via CLI):
1. **Daytona GPU (`earth`, `10` GPU quota on `$10k` credit, `ephemeral: true`, `autoStopInterval <= 15m`):** Fast NVIDIA WebGL2/WebGPU benchmarks, SSR/shader verification, and isolated `tools/bench-vs-threejs/` Three.js `r187` matched captures.
2. **Daytona CPU (`us`, high-vCPU container on `$10k` credit):** Offload parallel Meshopt/KTX2 GLB batch compression (Workstream C2) and full Playwright/route-health sweeps off the local Mac.
3. **Azure ACR Tasks (`tools/remote-acr/run.sh`, `az-auraone-gurbaksh`):** Software-GL `P2` (`<= 0.5 ms`) and `T1` (`<= 30`) regression verification on the exact `6.1.3` software-GL harness (zero idle servers).
4. **GCP (`auraone-493412`, optional ephemeral T4/L4 VM):** Only if an apples-to-apples NVIDIA Tesla T4 `P7` delta check against `6.1.3` is required; delete VM + disk immediately on completion.
5. **Local Apple M4 Max Metal:** Native WebGPU before/after visual captures (Workstream A), V8 WebGL2 CPU profiling (Workstream B1), and real-browser cold/warm TTFF load-time verification (Workstream C).

---

## Execution Protocol (Plan First, Then Execute)

Before editing any code, produce a concise **Implementation & Audit Plan** containing:
1. Exact files to add/modify for **Workstream A**, the matched hero scene choice for the homepage split-screen (compliant with `check:no-three-runtime` and the homepage JS budget), and the before/after WebGPU screenshot verification protocol.
2. The V8 WebGL2 CPU profiling breakdown for `game-loop` and `skinned-character` + software-GL `P2`, plus the grouped & ranked top `10–15` `weaker` matrix rows for **Workstream B**.
3. The Vite/Rollup chunk-graph root cause for `assetsFetchLazy` / `hdrPipelineLazy`, the exact list of `> 2 MB` GLBs targeted for Meshopt/KTX2 compression, and the before/after cold & warm load-time benchmark table for **Workstream C**.
4. Phased execution order so **Workstreams A + C** (site/games/examples fast-lane deployable directly to Cloudflare Pages) and **Workstream B** (batched `6.1.4` npm release + live rollout) are independently verifiable and shippable, with strict `0`-remnant teardown on all ephemeral cloud compute.

Wait for explicit confirmation on the plan before making code edits.
