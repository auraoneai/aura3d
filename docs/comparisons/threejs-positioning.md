# Why Aura3D over three.js

Status: 2026-12-16, Aura3D 6.1.3 vs Three.js r187 (`three@0.187.0`). For marketing, developer relations, docs and the site. Every claim below names its committed receipt, so copy built from this page holds up when a developer checks it.

## The pitch

Aura3D `6.1.3` is a complete TypeScript 3D engine at feature parity with Three.js `r187` (`694` equivalent capabilities across `798` audited rows, **`0` missing**) — and decisively ahead on minimal startup bundle size, modern rendering defaults, WebGPU, engine scope, and agent/developer ergonomics. A Three.js project starts with a rendering library and assembles loaders, environment lighting, shadows, post-processing, controls, physics, the game loop, HUD, audio, asset provenance, licensing, and deploy checks by hand. Aura3D `6.1.3` ships all of that in one MIT install: its own WebGPU and WebGL2 renderer (with `341+` TSL/WGSL node names and `tsl.compute` indirect dispatch), universal opt-out modern rendering (GTAO, per-pixel SSR, PCSS sun shadows, HDR bloom, filmic grade, native WebGPU TAA, rolling `p95-120` quality governor, glass transmission/volume/dispersion, decals, `MSFT_lod`, and async Rapier), typed SHA-256 GLB assets, AI model/motion generation, and deploy checks. Thirty-six live playable games plus three WebGPU-first interactive homepage scenes (`Ember Courier`, `Vesper GT`, `Relay Workcell`) prove it in production.

`@aura3d/engine` has zero runtime `three` dependency; it renders through `@aura3d/rendering`. Per-capability status with code paths: [`aura3d-capability-audit.md`](aura3d-capability-audit.md) and [`threejs-r187-parity/`](threejs-r187-parity/). Codemod figures come from `packages/aura3d-cli/src/migrate-three/` (`149` exact, `96` approximate, `14` none, `0` pending). Single-SHA `6.1.3` benchmark receipts live in [`evidence/vs-threejs/6.1.3/`](../../evidence/vs-threejs/6.1.3/).

## Headlines

- **Parity + bundle:** "Aura3D 6.1.3: Three.js r187 parity (`694` equivalent, `0` missing) with a `3.7×–4.05×` smaller minimal bundle (`31.85–34.87 KB gz` vs `129.08 KB gz`)." (`docs/comparisons/threejs-r187-parity`, `evidence/vs-threejs/6.1.3/`).
- **WebGPU real GPU:** "`2.0×` faster shader water (`0.50 ms` vs `1.0 ms`), faster PBR viewer (`1.30 ms` vs `1.6 ms`), and `2.20 ms` 10k-instance forest in `7` draws on Apple M4 Max Metal WebGPU." (`evidence/vs-threejs/6.1.3/`).
- **Hero authoring:** "A lit, shadowed, framed 3D product with orbit controls in `10` lines of TypeScript (`38` lines in Three.js before orbit controls)." (`tools/bench-vs-threejs/tagline/aura-variants/hero.ts`, `evidence/vs-threejs/tagline-check/`).
- **Modern defaults:** "GTAO, per-pixel SSR, PCSS shadows, HDR bloom, filmic grade, native WebGPU TAA, and rolling `p95-120` governance ON by default — zero `EffectComposer` wiring." (`docs/migration/6.1.md`).

## Engine vs rendering library (6.1.3 vs Three.js r187)

| Capability | Aura3D 6.1.3 (engine) | Three.js r187 (rendering library) | Receipt / Source |
|---|---|---|---|
| Minimal packed cube startup (`W3`/`W4`) | **`31.85–34.87 KB gz`**, `6` requests, `0 B` WASM, **`47.7 ms`** cold first frame (`effects: false` direct kernel) | `129.08 KB gz`, `59.9 ms` cold first frame | `evidence/vs-threejs/6.1.3/` (`3.7×–4.05×` smaller, `12.2 ms` faster) |
| Feature parity (`798` audited rows) | **`694` `equivalent` (`92.4%` of applicable), `0` `missing`**, `57` documented `weaker`, `47` `n/a`; **`341+` TSL/WGSL node names** (100% family coverage + `tsl.compute` indirect dispatch) | Reference (`three@0.187.0`) | `docs/comparisons/threejs-r187-parity` |
| Option honesty (`D3`/`W8`) | **`995/995`** options exercised, **`0` silent no-ops** (`OPTION_IGNORED` diagnostic on unknown/inactive keys) | Unchecked silent ignores on unknown keys | `evidence/vs-threejs/6.1.3/` |
| Real-GPU WebGPU (Apple M4 Max Metal, `6/6` scenes) | **`0` errors**: `baseline` **`0.40 ms`**, `shader-water` **`0.50 ms`** (`2.0×` faster), `pbr-viewer` **`1.30 ms`**, `forest` (10k instances) **`2.20 ms` in `7` draws** (down from `286`) | `shader-water` `1.0 ms`, `pbr-viewer` `1.6 ms`, `forest` `2.2 ms` (MSAA) | `evidence/vs-threejs/6.1.3/` |
| Real-GPU WebGL2 (Apple M4 Max Metal, `24/24` apps) | **`0` crashes, `0` console warnings/errors, `0` framebuffer leaks**; skinned-character luma **`141.9`** (`0%` delta vs Three.js `141.9`, `Q1`) | Skinned-character luma `141.9` | `evidence/vs-threejs/6.1.3/` |
| Software WebGL2 (Remote ACR, `6/6` scenes) | **`Q2 = 0`** warnings/errors; `P1 = 2.2 ms`, `P3 = 451.2 ms`, `P4 = 1/22` draws; `baseline p95 = 2.4 ms`; `shader-water = 65.4 ms` (`1.91×` faster) | `baseline p95 = 2.9 ms`; `shader-water = 125.1 ms` | `evidence/vs-threejs/6.1.3/` |
| Universal opt-out modern rendering | **ON by default**: GTAO, per-pixel SSR (`ssrMaterialGuides` + `#include <a3d_ssr>`), PCSS sun shadows, HDR bloom, filmic grade + vignette, native single-sample WebGPU TAA, rolling **`p95-120`** governor, glass transmission/volume/dispersion, decals, `MSFT_lod`, async Rapier; one-key opt-out or `effects: false` | Assemble `EffectComposer`, addon passes, PMREM, shadow shaders, and quality governance by hand | `docs/migration/6.1.md`; `docs/api/parity-postprocessing.md`; `docs/api/quality-governor.md` |
| Scene code & tokens (`W5`) | **`< 50%` code & tokens**: cube `7` lines (`104` tokens), product `10` lines, PBR viewer `24` lines (`1` import), shader water `35` lines (`733` tokens) | Product `38` lines (pre-orbit); PBR viewer `49` lines (`8` imports); up to `8` modules | `evidence/vs-threejs/6.1.3/`; `RESULTS.md` §1–§3 |
| WebGPU & fallback | `renderer: { backend: "auto" }`: WebGPU first, WebGL2 fallback on the same canvas, same scene code; all `36` showcase games + `3` homepage scenes WebGPU-first (`13/13` flagship routes `0` errors on M4 Max Metal) | Separate `WebGPURenderer` from `three/webgpu` wired manually | `docs/api/parity-tsl-webgpu.md`; `evidence/vs-threejs/6.1.3/` |
| Off-main-thread rendering | `worker: { createWorker }` with node patches, frame callbacks and host-side picking; all `36` showcase games run with `?worker=1` | `OffscreenCanvas` plumbing and custom message protocol | `docs/api/worker-renderer.md` |
| Physics & navigation | Transparent async Rapier (`physics.worldAsync()` / `preloadPhysics()`), built-in `@aura3d/physics`, Recast (`@aura3d/navigation-recast`) | Third-party libraries integrated by hand | `packages/physics-rapier/`; `packages/navigation-recast/` |
| Type-safe, hashed, licensed assets & AI gen | `model(assets.robot)` compile-time typed + SHA-256 + licence enforced at runtime; `assets search/resolve/convert/optimize/validate/generate`, `animation generate/import` | Plain URL strings; bring your own asset & AI pipeline | `docs/api/model-loader.md`; `docs/api/cli-reference.md` |
| Game shell, 120 Hz pacing & QA | `createGame`, fixed-step loops, `createFixedStepPresenter` (120/144 Hz), seeded replay, `?autoplay=1`, `installSafetyNet`, procedural SFX, flipbook VFX, genre kits | Assemble every layer yourself | `docs/api/game-kit.md`; `docs/api/qa-kit.md`; `docs/api/motion-presenter.md` |
| Deploy gate & AI agent tooling | `check-deploy --dist dist --browser --source`; `llms.txt`, `14` skills, `26` templates, `aura3d info/examples/validate/render` | No official deploy gate or agent docs | `packages/aura3d-cli/skills/`; `packages/create-aura3d/templates/` |
| Migration from Three.js (`M1`) | `aura3d migrate three`: **`149` exact, `96` approximate, `14` none, `0` pending** mappings + `aura3d import-three` scene bridge | Manual rewrite | `packages/aura3d-cli/src/migrate-three/`; `docs/agents/three-bridge.md` |
| Proof it ships | **`36` playable showcase games** + **`3` WebGPU-first interactive homepage scenes** (`Ember Courier`, `Vesper GT`, `Relay Workcell`) (`37` showcase routes including gallery index) | Rendering library only | `docs/workflows/game-inventory.json`; https://aura3d.auraone.ai/apps/showcase-index/ |

## The moat, ranked

What a Three.js team cannot rebuild by adding a library or two:

1. **Assets that are typed, SHA-256 hashed, and licensed end to end, enforced at runtime.** The CLI admits each model with provenance and a hash, generates the typed key, `check-deploy` fails the build when a hashed file is missing, and the renderer refuses to draw an unverified model.
2. **Universal opt-out modern rendering paired with a `31.85–34.87 KB gz` bare direct kernel.** Scenes get GTAO, per-pixel SSR (`#include <a3d_ssr>`), PCSS shadows, HDR bloom, filmic grade, native WebGPU TAA, rolling `p95-120` quality governance, glass transmission/volume/dispersion, decals, `MSFT_lod`, and async Rapier with zero boilerplate — and drop cleanly to `1` draw, `0` FBOs with `effects: false`.
3. **An engine designed for AI coding agents and measured with `995/995` option honesty.** The API, `llms.txt`, recipes, `14` skills, and `0` silent no-ops ship together; fresh agents working from Aura3D docs alone went from `8` to `14` working scenes out of `15` (`40` -> `10` median turns, `15/15` first-build compiles).
4. **The whole game stack in one install, proven across `36` live games.** Fixed-step loop, seeded replay, QA hooks, rolling `p95-120` governor, safety net, 120/144 Hz interpolation, HUD, touch, async Rapier, audio cue banks, and genre kits.
5. **AI generation & format conversion inside the typed pipeline.** `assets generate`, `animation generate`, `animation import`, and `assets convert` produce rigged models and motion clips that land directly as typed, hashed `model(assets.x)` references.

## Ad-ready claims (6.1.3 verified)

Use these as written. Every sourced number carries its exact scope and receipt.

| # | Claim | Label | Required qualifier / small print | Receipt / Source |
|---|---|---|---|---|
| 1 | "Minimal packed cube startup: `31.85–34.87 KB gz` (`6` requests, `0 B` WASM, `47.7 ms` cold first frame) vs Three.js r187 `129.08 KB gz` (`59.9 ms`) — `3.7×–4.05×` smaller and `12.2 ms` faster boot." | needs-qualifier | "Minimal packed cube (`effects: false` direct path) vs Three.js r187 packed tarball (`W3`/`W4`)." | `evidence/vs-threejs/6.1.3/` |
| 2 | "Three.js r187 feature parity: `798/798` capabilities audited — `694` `equivalent` (`92.4%` of applicable rows), `0` `missing`, `57` documented `weaker`, `47` `n/a`." | safe | none | `docs/comparisons/threejs-r187-parity` |
| 3 | "`341+` TSL/WGSL node names (100% family coverage) including `tsl.compute` indirect dispatch." | safe | none | `docs/api/parity-tsl-webgpu.md` |
| 4 | "`995/995` option coverage with `0` silent no-ops (`D3`/`W8`)." | safe | none | `evidence/vs-threejs/6.1.3/` |
| 5 | "On Apple M4 Max Metal WebGPU (`6/6` scenes, `0` errors): `shader-water` runs `2.0×` faster (`0.50 ms` vs `1.0 ms`), `pbr-viewer` runs faster (`1.30 ms` vs `1.6 ms`), and 10,000-instance `forest` ties Three.js MSAA at `2.20 ms` in `7` draws (down from `286`)." | needs-qualifier | "Apple M4 Max Metal WebGPU vs Three.js MSAA; external Windows/mobile GPU cells remain open." | `evidence/vs-threejs/6.1.3/` |
| 6 | "`24/24` apps passed Apple M4 Max Metal WebGL2 with `0` crashes, `0` console warnings/errors, `0` framebuffer leaks, and `0%` skinned-character exposure delta (`141.9` vs `141.9` luma, `Q1`)." | needs-qualifier | "Apple M4 Max Metal WebGL2." | `evidence/vs-threejs/6.1.3/` |
| 7 | "On Remote ACR software WebGL2 (`6/6` scenes): `Q2 = 0` warnings/errors, `baseline p95 = 2.4 ms` (beats Three.js `2.9 ms`), `shader-water = 65.4 ms` (`1.91×` faster than Three.js `125.1 ms`), `P1 = 2.2 ms`, `P3 = 451.2 ms`, `P4 = 1/22` draws." | needs-qualifier | "Remote ACR software WebGL2 (SwiftShader)." | `evidence/vs-threejs/6.1.3/` |
| 8 | "Universal opt-out modern rendering ON by default: GTAO, per-pixel SSR (`#include <a3d_ssr>`), PCSS sun shadows, HDR bloom, filmic grade, native WebGPU TAA, rolling `p95-120` governor, glass transmission/volume/dispersion, decals, `MSFT_lod`, and async Rapier — one-key opt-out or `effects: false`." | safe | none | `docs/migration/6.1.md`; `README.md` |
| 9 | "A lit, shadowed, framed 3D product with orbit controls in `10` lines of TypeScript (`38` lines in Three.js before orbit controls)." | safe | none | `tools/bench-vs-threejs/tagline/aura-variants/hero.ts`; `evidence/vs-threejs/tagline-check/` |
| 10 | "`< 50%` code & tokens across benchmark pairs: `7` lines (`104` tokens) cube, `24` lines (`1` import) vs `49` lines (`8` imports) PBR viewer, `35` lines (`733` tokens) shader water." | needs-qualifier | "Aura3D benchmark pairs (`W5`)." | `evidence/vs-threejs/6.1.3/`; `RESULTS.md` §1, §3 |
| 11 | "`7/7` batteries-included capabilities Three.js leaves to third-party assembly: typed SHA-256 GLBs, AI model/motion generation CLI, game kits, Rapier physics, OffscreenCanvas workers, adaptive quality governor, `check-deploy`." | safe | none | `evidence/vs-threejs/6.1.3/` (`W7`) |
| 12 | "`aura3d migrate three` maps `149` exact, `96` approximate, `14` none, `0` pending constructs (`M1`), plus `aura3d import-three` for procedural factories." | safe | none | `packages/aura3d-cli/src/migrate-three/` |
| 13 | "`36` playable showcase games + `3` WebGPU-first interactive homepage scenes (`Ember Courier`, `Vesper GT`, `Relay Workcell`); `13/13` tested flagship WebGPU routes verified `0` errors on M4 Max Metal." | needs-qualifier | "M4 Max Metal WebGPU for the `13/13` flagship check; `liveGameCount = 36` per `game-inventory.json`." | `docs/workflows/game-inventory.json`; `evidence/vs-threejs/6.1.3/` |
| 14 | "The same AI model wrote `17%` less app code with Aura3D (median `270` vs `326` lines over 8 tasks), passed the same functional checks, and won `13` of `24` blind visual pairs." | safe | "Aura3D 5.5.1 vs three.js 0.185.1, one model, 72 runs." <!-- C1-RESULTS --> | `evidence/vs-threejs/RESULTS-agent-authoring-c1-5.5.1.md` |
| 15 | "Every model typed, SHA-256 hashed and licensed. In production, unverified assets don't draw." | safe | none | `docs/agents/claims-and-boundaries.md` §5–§6 |
| 16 | "Generate a lifelike, rigged 3D character and its motion from a prompt, admitted as a typed asset (`assets generate`, `animation generate`)." | safe | none | `docs/api/cli-reference.md` |

## Wording rules (6.1.3)

1. **Lead with receipt-backed 6.1.3 wins — always with exact scope:**
   - **Minimal bundle & cold boot:** cite `31.85–34.87 KB gz` (`6` requests, `0 B` WASM, `47.7 ms`) vs Three.js r187 `129.08 KB gz` (`59.9 ms`) on the **minimal packed cube** (`effects: false` bare direct kernel). Never imply that full-engine workspace bundles loading every subsystem are `34.9 KB gz`.
   - **WebGPU & software-GL frame times:** cite exact hardware and scene names (`Apple M4 Max Metal WebGPU`: `baseline` `0.40 ms`, `shader-water` `0.50 vs 1.0 ms`, `pbr-viewer` `1.30 vs 1.6 ms`, 10k `forest` `2.20 ms` in `7` draws; `Remote ACR software WebGL2`: `Q2 = 0`, `baseline p95 = 2.4 vs 2.9 ms`, `shader-water = 65.4 vs 125.1 ms`).
   - **Feature parity & defaults:** cite `798/798` audited (`694` `equivalent` = `92.4%` of applicable, `0` `missing`, `57` documented `weaker`, `47` `n/a`), `341+` TSL/WGSL nodes, `995/995` option honesty (`0` silent no-ops), and universal opt-out modern rendering ON by default.
2. **State open boundaries honestly to keep developer credibility bulletproof:**
   - Explicitly disclose that **Three.js WebGL2 4x MSAA still leads on raw WebGL2 CPU frame time in dense, skinned, and game-loop scenes**, and that **full-engine workspace bundles** include the full engine beyond the minimal cube kernel.
   - Explicitly label external cells not yet run on this host as **open**: `windows-integrated`, `windows-discrete`, physical Android/iOS hardware, physical XR headset (`C1`), full 10-scene sharded Cycles `B01–B10` offline scoring beyond OptiX L4 `B02`/`B03` convergence, encrypted `W6` blind corpus, and `W9` 100-participant external survey.
3. **Marketing HTML guards (`tools/site/stale-rules.mjs` & `marketing/scripts/check-version.mjs`):**
   - Plain `check-deploy` is the static asset check; only `check-deploy --browser` catches failed requests and console errors (`--source` rejects leftover `three` imports).
   - On `marketing/index.html`, always refer to the comparator as **`Three.js r187`** (never `v0.187.0` / `version 0.187.0` / `live 0.187.0`) so `check-version.mjs` matches only the canonical Aura3D release version.
   - In marketing HTML (`marketing/index.html`, `marketing/docs/*.html`, `marketing/content/llms-core.txt`), always use `{{GAME_COUNT}}` rather than hardcoding the game count so `check-game-count.mjs` stays synced with `docs/workflows/game-inventory.json` (`liveGameCount: 36`).

## Next external cells to close

1. **External GPU & mobile matrix:** Capture paired WebGPU/WebGL2 runs on `windows-integrated`, `windows-discrete`, physical Android, and physical iOS devices.
2. **Physical XR headset (`C1`):** Qualify WebXR input, hand, plane, hit-test, depth, and light estimation on physical headset hardware beyond simulated sessions.
3. **Offline path-traced & blind studies:** Complete sharded 10-scene Cycles `B01–B10` scoring beyond OptiX L4 `B02`/`B03` convergence, the encrypted `W6` blind corpus, and the `W9` 100-participant external survey.

## Reproduce the tagline & 6.1.3 receipts

```sh
RUN_ID=tagline-$(date -u +%H%M%S) SPECS="tests/browser/tagline-check.spec.ts" tools/remote-acr/run.sh
```

`tools/bench-vs-threejs/tagline/build.mjs` scaffolds `create-aura3d`, builds the Aura3D scenes and the two Three.js apps with a stock `vite build`, and the spec renders each one. The extracted results and frames live in `evidence/vs-threejs/tagline-check/` and `evidence/vs-threejs/6.1.3/`.
