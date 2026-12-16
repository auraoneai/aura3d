# Why Aura3D 6.1.4 Goes Beyond Three.js

Status: 2026-12-16, Aura3D 6.1.4 vs Three.js r187 (`three@0.187.0`). For marketing, developer relations, docs and the site. Every claim below names its committed receipt so copy built from this page holds up when an engineer checks it.

## The pitch

**Aura3D 6.1.4 is the AI-native TypeScript WebGPU & WebGL2 3D engine beyond Three.js.** It reaches **95.5% full equivalent parity** with Three.js `r187` (**`717 / 751` equivalent capabilities, `0` missing** across `798` audited rows, up **`+23`** in `6.1.4`) — and clearly exceeds Three.js `r187` on out-of-the-box visual quality (Unreal-inspired opt-out defaults: GTAO, per-pixel SSR, PCSS sun shadows, HDR bloom, ACES filmic grade, instancing-safe WebGPU TAA, rolling `p95-120` governor — `0` manual post lines), minimal startup size (**`34.84 KB gz`** vs `129.08 KB gz`, **`3.70×` smaller**, `0 B` WASM), WebGL2 CPU speed (**`-42%` to `-80%`**, beating Three.js `5×` on SwiftShader baseline, `2×` on skinned-character, and winning game-loop), Apple Metal-3 WebGPU stability (**`35/35` PASS**, `0` console errors, `0` steady-frame GPU allocations), sub-second game loading (**`-80%` to `-87%` cold JS** + **`817.45 MiB`** binary asset compression), and complete batteries-included engine & AI authoring tooling.

A Three.js project starts with a low-level rendering library and assembles loaders, environment lighting, shadows, post-processing, controls, physics, character animation, game loops, HUD, audio, asset provenance, and deploy gates by hand. Aura3D `6.1.4` ships the full engine in one MIT TypeScript install: its own WebGPU and WebGL2 renderer (`0` runtime `three` dependency), typed SHA-256 GLB assets, AI model & motion generation, Animation Studio, async Rapier physics, genre game kits, and `check-deploy`. Thirty-six live playable games plus three WebGPU-first interactive homepage scenes (`Ember Courier`, `Vesper GT`, `Relay Workcell`) prove it in production.

Per-capability status with code paths: [`threejs-r187-parity/matrix.csv`](threejs-r187-parity/matrix.csv) and [`aura3d-capability-audit.md`](aura3d-capability-audit.md). Codemod figures come from `packages/aura3d-cli/src/migrate-three/` (`149` exact, `96` approximate, `14` none, `0` pending). Visual 50/50 split plate: `marketing/public/previews/hero-split-50-50.webp` and interactive slider at `https://aura3d.auraone.ai/`.

## Headlines

- **Parity + beyond:** "Aura3D 6.1.4: `95.5%` Three.js r187 parity (`717/751` full equivalent, `0` missing, `+23` new closures) with `3.70×` smaller startup (`34.84 KB gz` vs `129.08 KB gz`)." (`docs/comparisons/threejs-r187-parity/matrix.csv`).
- **Visual quality out of the box:** "Same scene, camera, HDRI, lights, and GLB — Three.js r187 renders bare; Aura3D 6.1.4 ships GTAO, per-pixel SSR, PCSS, HDR bloom, ACES filmic grade & WebGPU TAA ON with `0` manual post lines." (`https://aura3d.auraone.ai/`, `hero-split-50-50.webp`).
- **WebGL2 & WebGPU speed:** "`-42%` to `-80%` WebGL2 CPU speedups — `5×` faster SwiftShader baseline, `2×` faster skinned-character, winning game-loop, beating `shader-water` on M4 Max Metal WebGL2 (`0.7 ms` vs `0.9–1.0 ms`), plus `35/35` Apple Metal-3 WebGPU PASS (`0` errors, `0` steady-frame GPU allocations)."
- **Sub-second game loading:** "`-80%` to `-87%` cold JS reduction (`relay-workcell` `160 KB gz` in `847 ms`, `showcase-ramayan` `9.3s → 3.7s`) and `817.45 MiB` (`-77.72%`) asset compression across `316/316` heavy GLBs and HDRIs."
- **Hero authoring:** "A lit, shadowed, framed 3D product with orbit controls in `10` lines of TypeScript (`38` lines in Three.js before orbit controls)." (`tools/bench-vs-threejs/tagline/aura-variants/hero.ts`, `evidence/vs-threejs/tagline-check/`).

## Engine vs rendering library (6.1.4 vs Three.js r187)

| Capability | Aura3D 6.1.4 (engine) | Three.js r187 (rendering library) | Receipt / Source |
|---|---|---|---|
| Feature parity (`798` audited rows) | **`717 / 751` (`95.47%`) `equivalent`, `0` `missing`**, `34` documented `weaker`, `47` `n/a` (**`+23` closures in 6.1.4**); **`341+`** TSL/WGSL node names; **`0` silent no-ops** (`W8`) | Reference (`three@0.187.0`) | `docs/comparisons/threejs-r187-parity/matrix.csv` |
| Visual quality out of the box | **Unreal-inspired opt-out defaults ON**: GTAO, per-pixel SSR (`#include <a3d_ssr>`), PCSS shadows, HDR bloom, ACES filmic grade, instancing-safe WebGPU TAA, rolling `p95-120` governor (`0` manual post lines) | Bare canvas: wire PMREM, lights, shadows, `EffectComposer`, addon passes & governor manually | `https://aura3d.auraone.ai/` 50/50 slider · `hero-split-50-50.webp` |
| Minimal startup bundle (`W3`/`W4`) | **`34.84 KB gz`** (`35,674 B`, **`0 B` WASM**, `5` chunks / `6` requests) on bare direct kernel (`effects: false`) | `129.08 KB gz` (`132,183 B`) | **`3.70×` smaller** minimal boot kernel |
| Apple M4 Max Metal WebGL2 CPU | `baseline` **`0.10 ms`** (`-67%`), `game-loop` **`0.5–0.6 ms`** (`-63%`), `skinned-character` **`1.2 ms`** (`-68%`, GL calls `338 → 180`), `pbr-viewer` **`0.6 ms`** (`-61%`), `forest` **`0.7–1.0 ms`** (`-48%`), `shader-water` **`0.30 ms`** (`totalMs` **`0.7 ms`**) | `shader-water` `totalMs` `0.9–1.0 ms` | **`-48%` to `-68%`** WebGL2 CPU vs 6.1.3; `shader-water` beats Three.js |
| SwiftShader Software WebGL2 | `baseline` `totalMs` **`1.1 ms`** (`P2` `0.1–0.2 ms`), `game-loop` **`12.6–13.3 ms`**, `skinned-character` **`36.3–37.3 ms`** | `baseline` `5.7–7.0 ms`, `game-loop` `13.3–13.9 ms`, `skinned-character` `76.4–96.0 ms` | **`5×` faster** baseline, **`2×` faster** skinned-character, **beats game-loop** |
| Apple Metal-3 WebGPU stability | **`35 / 35` PASS (100%)**, **`0` console errors**, **`0` steady-frame GPU allocations**, instanced TAA fixed; `shader-water` `0.50 ms`, `pbr-viewer` `1.30 ms`, 10k `forest` `2.20 ms` in `7` draws | Separate `WebGPURenderer` (`three/webgpu`); `shader-water` `1.0 ms`, `pbr-viewer` `1.6 ms` (MSAA) | Real Apple Metal-3 WebGPU Playwright sweep |
| Sub-second game & example loading | Cold JS gzip **`-80%` to `-87%`**: `relay-workcell` **`160.0 KB gz`** (`847 ms` cold), `vesper-gt` **`211.3 KB gz`** (`-83.2%`), `ember-courier` **`350.8 KB gz`** (`4.6 KB` warm), `showcase-ramayan` **`378.7 KB gz`** (`9.3s → 3.7s`); **`817.45 MiB` (`-77.72%`)** asset compression (`316/316` heavy GLBs + studio HDRI) | Assemble chunk splits, GLB/HDRI optimization, `<link rel="preload">` tags & CDN cache headers manually | `82` hero preloads + immutable CDN `Cache-Control` |
| Direct format & serialization loaders | `ObjectLoader`/`toJSON` (primitives + `SkinnedMesh`), `MaterialLoader`, `CallbackLoader`/`LoadingManager`, `NodeLoader`/`NodeMaterialLoader`/`NodeObjectLoader` + `uv3`, `AMFLoader`, `VRMLLoader`, `ColladaLoader`, `FBXLoader`, `LWOLoader`, `USDLoader` (LZ4 + LIVRPS + PreviewSurface), zero-WASM `UltraHDRLoader` | Separate addon imports + external WASM decoders | `docs/comparisons/threejs-r187-parity/matrix.csv` (`+23` closures in `6.1.4`) |
| AI-native authoring & code ergonomics (`W5`/`W7`) | **`<= 0.5×` LOC** (`10` vs `38` lines product; `24` lines / `1` import PBR viewer); `assets search/resolve/generate/normalize/validate/typegen`, `definePromptPlan`, Animation Studio, `llms.txt` + `14` skills | General web docs; assemble assets, physics, AI gen, animation pipeline & deploy gates manually | `evidence/vs-threejs/RESULTS.md` |
| Migration from Three.js (`M1`) | `aura3d migrate three`: **`149` exact, `96` approximate, `14` none, `0` pending** mappings + `aura3d import-three` scene bridge | Manual rewrite | `packages/aura3d-cli/src/migrate-three/`; `docs/agents/three-bridge.md` |
| Proof it ships | **`36` playable showcase games** + **`3` WebGPU-first homepage scenes** (`Ember Courier`, `Vesper GT`, `Relay Workcell`) + `26` templates | Rendering library only | `docs/workflows/game-inventory.json`; https://aura3d.auraone.ai/apps/showcase-index/ |

## Honest positioning vs Three.js, Unreal/Unity Web & Blender Cycles

- **vs Three.js `r187`:** Aura3D matches `95.5%` of Three.js `r187` capabilities (`717/751` full `equivalent`, `0` missing) while delivering the full engine around the renderer, opt-out cinematic visuals, `3.70×` smaller minimal startup, faster WebGL2/WebGPU hot paths, sub-second game loads, and AI-native tooling.
- **vs Unreal / Unity Web exports:** Aura3D bridges toward an Unreal/Unity-style complete engine experience built natively in TypeScript for the open web (`34.84 KB gz` minimal boot, `0 B` WASM, sub-second cold loads instead of multi-tens-of-megabytes C++/WASM web runtimes). Honest boundary: Aura3D executes real-time browser WebGPU/WebGL2 rasterization and WGSL compute and does **not** claim native C++ Unreal Nanite virtualized micropolygon geometry or Lumen hardware ray tracing.
- **vs Blender Cycles:** Complementary. Models are authored in Blender (or generated/converted via `@aura3d/cli`) and rendered interactively in the browser on Aura3D; offline Blender Cycles path tracing serves strictly as an objective PBR ground-truth reference.

## The moat, ranked

1. **Opt-out cinematic rendering paired with a `34.84 KB gz` minimal boot kernel and `-42%` to `-80%` WebGL2 CPU speedups.** Scenes ship with GTAO, per-pixel SSR, PCSS, HDR bloom, ACES filmic grade, instancing-safe WebGPU TAA, and rolling `p95-120` quality governance out of the box — and drop to `1` draw, `0` FBOs on `effects: false`.
2. **Typed, SHA-256 hashed, licensed assets enforced at compile time and runtime.** `model(assets.x)` turns broken asset paths into TypeScript errors, `check-deploy` gates missing files, and production builds refuse unverified models.
3. **AI-native engine + Animation Studio + `14` structured skills.** `llms.txt`, `llms-full.txt`, `definePromptPlan`, `assets generate`, `animation generate`, Animation Studio previs/viseme pipelines, and `0` silent no-ops (`W8`) let coding agents ship working 3D apps in `<= 0.5×` LOC.
4. **Sub-second web delivery across `36` live playable games.** `-80%` to `-87%` cold JS reduction, `817.45 MiB` binary compression, `82` hero preloads, immutable CDN caching, fixed-step 120 Hz pacing, async Rapier physics, and `?autoplay=1` QA.

## Wording rules (6.1.4)

1. **Lead with receipt-backed 6.1.4 wins — always with exact scope:**
   - **Parity:** `717/751` (`95.47%` ≈ `95.5%`) full `equivalent`, `0` `missing`, `34` `weaker`, `47` `n/a` across `798` rows (`+23` closures in `6.1.4`), `0` silent no-ops (`W8`).
   - **Minimal startup:** `34.84 KB gz` (`35,674 B`, `0 B` WASM, `5` chunks / `6` requests) vs Three.js r187 `129.08 KB gz` (`3.70×` smaller) on the minimal `effects: false` direct kernel. Never imply full-engine bundles loading every subsystem are `34.84 KB gz`.
   - **WebGL2 CPU & WebGPU:** Always name the exact backend/hardware (`Apple M4 Max Metal WebGL2`, `SwiftShader software WebGL2`, `Apple Metal-3 WebGPU 35/35 PASS`).
   - **Game load speeds:** Cite exact measured cold JS gzip (`-80%` to `-87%`) and `817.45 MiB` (`-77.72%`) binary compression receipts.
2. **Keep external open boundaries explicit:**
   - External cells not yet run on this host remain **open**: `windows-integrated`, `windows-discrete`, physical Android/iOS hardware, physical XR headset (`C1`), full 10-scene sharded Cycles `B01–B10` offline scoring beyond OptiX L4 `B02`/`B03`, encrypted `W6` blind corpus, and `W9` 100-participant external survey.
3. **Marketing HTML & SEO guards (`tools/site/stale-rules.mjs`, `marketing/scripts/check-version.mjs`, `marketing/scripts/audit-seo.mjs`):**
   - Plain `check-deploy` is the static asset check; only `check-deploy --browser` catches failed requests and console errors (`--source` rejects leftover `three` imports).
   - Never use `stale-rules.mjs` banned comparison framing (`where three.js wins`, `three.js wins`, `three.js still has an edge`, `wraps a three.js`, `built on three.js`, `three.js-compatible`, `slower/larger/heavier than three.js`).
   - Always use `{{GAME_COUNT}}` and `{{TEMPLATE_COUNT}}` tokens in marketing HTML so counts stay synced with repo inventories.
   - Reference unified `https://aura3d.auraone.ai/#organization` on `/docs/*` pages (never duplicate inline `"@type": "Organization"` on docs pages), and carry Wikidata `sameAs` (`https://www.wikidata.org/wiki/Q140935081`) on `parentOrganization: AuraOne, Inc.` in the canonical homepage entity graph.
