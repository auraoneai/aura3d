<!-- Generated from the repository README.md by tools/docs/sync-engine-readme.mjs; edit the root README instead. -->

# Aura3D — Beyond Three.js: The AI-Native TypeScript WebGPU & WebGL2 3D Engine

[![npm version](https://img.shields.io/npm/v/@aura3d/engine.svg)](https://www.npmjs.com/package/@aura3d/engine)
[![npm downloads](https://img.shields.io/npm/dm/@aura3d/engine.svg)](https://www.npmjs.com/package/@aura3d/engine)
[![license: MIT](https://img.shields.io/badge/license-MIT-green.svg)](https://opensource.org/licenses/MIT)
[![TypeScript](https://img.shields.io/badge/TypeScript-WebGPU%20%26%20WebGL2-3178c6.svg)](https://www.typescriptlang.org/)

**Aura3D 6.3.0 is the AI-native TypeScript WebGPU & WebGL2 3D engine — built for Claude Code, Codex & Cursor with 12 built-in dual WebGPU/WebGL2 visual systems as 1-line primitives (Sierra physical water ON by default across 17 water games, Hillaire sky & 3D volumetric clouds, raymarched fire, wet urban/automotive surfaces, 200k-blade interactive grass, procedural trees/erosion, persistent ground trails, stylized/bodycam/35mm looks, GT-VBAO & DDGI/SSGI, GPU cloth/spells/AVBD destruction/mesh slicing/PBF fluids), an official 14-tool `@aura3d/mcp` closed loop, `95.5%` Three.js r187 parity (`717/751` full `equivalent`, `0` missing), `0 MB` IDE install (`34.68 KB gz` minimal boot, `0 B` added, `0 B` WASM), and cinematic defaults out of the box.**

Built for agent-written browser 3D; engineers who write it by hand use the same typed API. Open-source MIT licensed. Zero `three` runtime dependency. Zero waitlist.

**Aura3D 6.3.0** · [4-Way Engine Showdown (vs Three.js, UE5 & Talos)](https://aura3d.auraone.ai/docs/showdown) · [Built for Claude Code, Codex & Cursor (`@aura3d/mcp`)](#built-for-claude-code-codex--cursor--official-aura3dmcp-closed-loop) · [Live 50/50 Visual Slider](https://aura3d.auraone.ai/) · [What's New in 6.3.0](#whats-new-in-aura3d-630) · [Start in 5 Commands](#start-in-five-commands)

[![Three.js r187 bare default (left) vs Aura3D 6.3.0 WebGPU default (right) — identical scene, camera, lights, HDRI, and GLB](https://aura3d.auraone.ai/previews/hero-split-50-50.webp)](https://aura3d.auraone.ai/)

*Identical scene, camera, lights, HDRI, and GLB — zero manual post-processing code in Aura3D. **Left:** Three.js `r187` (`0.187.0`) bare default. **Right:** Aura3D `6.3.0` WebGPU default (GTAO, per-pixel SSR, PCSS sun shadows, HDR bloom, ACES filmic grade, native WebGPU TAA). **[Drag the interactive 50/50 slider live on aura3d.auraone.ai →](https://aura3d.auraone.ai/)***

**[Website & Live Slider](https://aura3d.auraone.ai)** · **[4-Way Showdown](https://aura3d.auraone.ai/docs/showdown)** · **[Docs](https://aura3d.auraone.ai/docs/)** · **[Play the 36 Games](https://aura3d.auraone.ai/apps/showcase-index/)** · **[Aura3D vs Three.js r187](https://aura3d.auraone.ai/docs/aura3d-vs-threejs)** · **[r187 Parity Matrix](https://github.com/auraoneai/aura3d/tree/main/docs/comparisons/threejs-r187-parity)** · **[llms.txt](https://aura3d.auraone.ai/llms.txt)** · **[npm](https://www.npmjs.com/package/@aura3d/engine)**

## Built for Claude Code, Codex & Cursor · Official `@aura3d/mcp` Closed Loop

Every `npx create-aura3d@6.3.0` project scaffolded with `--agent claude`, `--agent cursor`, or `--agent all` (default) automatically writes **`.mcp.json`**, **`llms.txt`**, and **14 Aura3D skills** — or wire the official 14-tool MCP server once:

```bash
# Claude Code
claude mcp add aura3d -- npx -y @aura3d/mcp

# Codex CLI
codex mcp add aura3d -- npx -y @aura3d/mcp

# Cursor (.cursor/mcp.json or auto-generated .mcp.json):
# { "mcpServers": { "aura3d": { "command": "npx", "args": ["-y", "@aura3d/mcp"] } } }
```

Your agent closes the full visual and gameplay loop autonomously: **`build → scene_check → material_preview → playtest → profile_scene → check_deploy`** (14 tools total: `scene_check`, `material_preview` Three Lights Check for Afternoon Sun / Backlight / Dusk, `screenshot_compare`, `playtest` headless WebGPU input replay + soft-lock/dead-control/silent-audio detection, `profile_scene` ranked ms-savings profiler, `assets_resolve`, `assets_generate`, `check_deploy`, plus version-pinned `get_symbol`, `search_docs`, `get_recipe`, `scaffold`, `assets_inspect`, and `explain_error`).

## Aura3D 6.3.0 vs Three.js r187 vs Unreal Engine 5 vs Talos Engine

Full 11-dimension comparison: **[AI-Native 3D Engine Showdown](https://aura3d.auraone.ai/docs/showdown)**.

| Dimension | Aura3D 6.3.0 | Three.js r187 (`0.187.0`) | Unreal Engine 5 (Web) | Talos Engine |
| --- | --- | --- | --- | --- |
| **License & Install** | **Open-source MIT**, zero waitlist, **`0 MB` IDE install**, **`34.68 KB gz` boot** (`<= 34.87 KB gz`, `0 B` WASM) | Open-source MIT, `129.08 KB gz` boot (`3.7×` larger) | Proprietary (5% royalty >$1M), multi-GB editor; HTML5 retired | Closed desktop binary (~`174 MB`), waitlist-gated |
| **Runtime Portability** | **Native WebGPU + automatic WebGL2** on macOS, Windows, Linux, iOS & Android browsers | Separate `WebGLRenderer` / `WebGPURenderer` paths | Pixel Streaming servers or heavy WASM forks | Desktop-first native binary |
| **AI-Agent Closed Loop** | **14-tool `npx @aura3d/mcp`**, auto `.mcp.json`, 3-light `material_preview`, headless WebGPU `playtest`, `profile_scene` | No official MCP verification loop | Third-party plugins; C++ compile loop | Closed in-app assistant only |
| **Visuals, Worlds & Iteration** | Opt-out GTAO/SSR/PCSS/ACES/TAA, **12 built-in 1-line dual WebGPU/WebGL2 visual systems** (Sierra physical water, Hillaire sky & clouds, raymarched fire, wet urban/car surfaces, 200k grass, trees, trails, GT-VBAO, DDGI/SSGI, cloth/destruction/PBF fluids), **18 toroidal PBR / 19 presets / 8 TSL nodes**, `game.record()`/`replay()`, `?present=1`, `createHotState` HMR | Bare canvas; wire post, water, clouds, vegetation, physics, replay & HMR manually | Desktop/console Nanite & Lumen (Aura3D does not claim native C++ Nanite/Lumen) | Closed desktop viewport |

## Aura3D 6.3.0 vs Three.js r187 Scorecard

Every figure below comes from committed single-release receipts in [`docs/comparisons/threejs-r187-parity/matrix.csv`](https://github.com/auraoneai/aura3d/blob/main/docs/comparisons/threejs-r187-parity/matrix.csv) and [`evidence/vs-threejs/`](https://github.com/auraoneai/aura3d/blob/main/evidence/vs-threejs/) measured against `three@0.187.0` (`r187`):

| Capability / Benchmark | Aura3D 6.3.0 | Three.js r187 (`0.187.0`) | Verified Delta & Scope |
| --- | --- | --- | --- |
| **Three.js r187 Feature Parity** | **`717 / 751` (`95.47%`) `equivalent`**, **`0` `missing`**, `34` documented `weaker`, `47` `n/a` (`798` rows audited); **`341+`** TSL/WGSL node names + 8 solid/VFX study nodes; **`0`** silent no-ops (`W8`) | Reference (`0.187.0`) | **`95.5%` full equivalent parity**, **`0` missing** |
| **Visual Quality & 12 Built-In Systems** | **Opt-out defaults ON** (GTAO, SSR, PCSS, HDR bloom, ACES, WebGPU TAA, `p95-120` governor) + **12 built-in 1-line WebGPU/WebGL2 visual systems** (Sierra water ON by default across 17 water games, Hillaire sky/clouds, fire, wet urban/auto, 200k grass/trees/erosion, trails, stylized/35mm/bodycam, GT-VBAO, DDGI/SSGI, cloth/spells/AVBD/slicing/PBF fluids) | Bare canvas: no environment, shadows, post, physical water, volumetric clouds/fire, vegetation, GI, or destruction until built by hand | Multi-day open-source visual systems reduced to 1-line typed primitives ([drag the 50/50 split live](https://aura3d.auraone.ai/)) |
| **Minimal Startup Bundle** | **`34.68 KB gz`** (`<= 34.87 KB gz`, **`0 B` WASM**, `5` chunks / `6` requests; **`0 B`** added by 6.3.0 visual systems & procedural materials) | `129.08 KB gz` (`132,183 B`) | **`3.7×` smaller** minimal boot kernel (`effects: false` direct path) |
| **Apple M4 Max Metal WebGL2 CPU** | `baseline` **`0.10 ms`** (`-67%`), `game-loop` **`0.5–0.6 ms`** (`-63%`), `skinned-character` **`1.2 ms`** (`-68%`, GL calls `338 → 180`), `pbr-viewer` **`0.6 ms`** (`-61%`), `forest` **`0.7–1.0 ms`** (`-48%`), `shader-water` **`0.30 ms`** (`-57%`, `totalMs` **`0.7 ms`**) | `shader-water` `0.9–1.0 ms` `totalMs` | **`-48%` to `-68%`** WebGL2 CPU speedup; **`shader-water` beats Three.js** |
| **SwiftShader Software WebGL2** | `baseline` `totalMs` **`1.1 ms`** (`P2` `0.1–0.2 ms`), `game-loop` **`12.6–13.3 ms`**, `skinned-character` **`36.3–37.3 ms`** | `baseline` `5.7–7.0 ms`, `game-loop` `13.3–13.9 ms`, `skinned-character` `76.4–96.0 ms` | **`5×` faster** baseline, **`2×` faster** skinned character, **beats Three.js on game-loop** |
| **Apple Metal-3 WebGPU Stability** | **`35 / 35` PASS (100%)**, **`0` console errors**, **`0` steady-frame GPU allocations**; instanced TAA fixed; `shader-water` `0.50 ms`, `pbr-viewer` `1.30 ms`, 10k `forest` `2.20 ms` in `7` draws | Separate `WebGPURenderer` setup (`three/webgpu`); `shader-water` `1.0 ms`, `pbr-viewer` `1.6 ms` | Single scene API (`backend: "auto"`) with automatic WebGL2 fallback |
| **Sub-Second Game & Example Loads** | Cold JS gzip **`-80%` to `-87%`**: `relay-workcell` **`160.0 KB gz`** (`847 ms` cold), `vesper-gt` **`211.3 KB gz`** (`-83.2%`), `ember-courier` **`350.8 KB gz`** (`4.6 KB` warm), `showcase-ramayan` **`378.7 KB gz`** (`9.3s → 3.7s`); **`817.45 MiB` (`-77.72%`)** binary asset compression | Bring your own bundler splits, GLB/HDRI pipeline, preload tags, and CDN headers | `316/316` heavy showcase GLBs compressed (`950.2 → 234.2 MiB`, largest `<= 1.35 MiB`), `82` hero preloads, immutable CDN cache |
| **AI-Native MCP & Procedural Materials** | **`<= 0.5×` LOC** (`10` vs `38` lines product); **14-tool `@aura3d/mcp`**, auto `.mcp.json`, `aura3d materials preview`, **18 toroidal PBR textures / 19 presets / 8 TSL solid & VFX nodes**, `game.record()`/`replay()`, `createPresentationMode`, `createHotState`, `aura3d migrate three` (`149` exact, `96` approx, `0` pending) | General web docs; assemble loaders, physics, MCP loop, procedural PBR, replay, HMR state & deploy gates by hand | Built end to end for coding agents and engineers alike |
| **Live Playable Portfolio** | **`36` playable browser games** + **`3` WebGPU-first homepage scenes** (`Ember Courier`, `Vesper GT`, `Relay Workcell`) + `26` templates + Rapier physics + `check-deploy` | Rendering library only | Every game supports `?autoplay=1`, `?worker=1`, and `?backend=webgl2` |

A lit, shadowed, framed product with orbit controls, in **10 lines** (vs **38 lines** in Three.js before orbit controls — [tagline check](https://github.com/auraoneai/aura3d/tree/main/evidence/vs-threejs/tagline-check)):

```ts
import { camera, createAuraApp, interactions, looks, model, scene } from "@aura3d/engine";
import { assets } from "./aura-assets";

createAuraApp("#app", {
  scene: scene()
    .add(looks.preset("product-studio"))
    .add(model(assets.product, { name: "product", targetHeight: 1.6, castShadow: true }))
    .add(interactions.orbit({ target: "product" }))
    .camera(camera.frameAsset(assets.product, { targetHeight: 1.6 })),
  ...looks.appOptions("product-studio")
});
```

## Beyond Three.js: Where Aura3D Sits

Three.js is a low-level rendering library: it stops at draw calls and asks every team to stitch together loaders, IBL, post-processing, shadows, physics, character animation, game loops, asset verification, and deploy checks. **Aura3D 6.3.0 goes beyond Three.js** and bridges toward an **Unreal/Unity-style complete engine experience built natively for the open web and AI coding agents**:

- **Compared to Three.js `r187`:** Full coverage parity (`717/751` = `95.5%` `equivalent`, `0` missing) plus opt-out cinematic rendering on by default, **12 built-in dual WebGPU/WebGL2 visual systems as 1-line primitives** (Sierra physical water across 17 water games, Hillaire sky & 3D volumetric clouds, raymarched fire, wet urban/automotive surfaces, 200k-blade interactive GPU grass, procedural trees & erosion, persistent ground trails, stylized/bodycam/35mm looks, GT-VBAO & DDGI/SSGI, GPU cloth/spells/AVBD destruction/mesh slicing/PBF fluids), `3.7×` smaller minimal startup (`0 B` added), faster WebGL2/WebGPU hot paths, zero-MB procedural PBR & TSL materials (`18` toroidal generators, `19` presets, `8` solid/VFX nodes), 1-line deterministic replay, official 14-tool `@aura3d/mcp` closed loop, built-in Rapier physics, game kits, typed SHA-256 assets, AI generation, Animation Studio, and `check-deploy`.
- **Compared to Unreal Engine 5 / Unity on the web:** Native TypeScript & ES modules (`34.68 KB gz` minimal boot, `0 B` WASM, sub-second cold loads) instead of multi-tens-of-megabytes C++/WASM web exports or Pixel Streaming servers — with honest boundaries: Aura3D runs real-time browser WebGPU/WebGL2 rasterization and compute, and does **not** claim native C++ Unreal Nanite virtualized micropolygon geometry or Lumen hardware ray tracing.
- **Compared to Talos Engine:** Open-source MIT on npm with zero waitlist, `0 MB` desktop IDE install (vs ~`174 MB` closed desktop binary), native WebGPU + WebGL2 execution across macOS, Windows, Linux, iOS, and Android browsers, and an open 14-tool MCP server for Claude Code, Codex, and Cursor.
- **Compared to Blender Cycles:** Complementary. Author models in Blender (or generate/convert them with `@aura3d/cli`), then ship them interactively in the browser; we use offline Blender Cycles path tracing strictly as an objective PBR ground-truth reference, not as a replacement for real-time browser rendering.
- **Honest open external boundaries:** External hardware cells not yet measured on this host remain transparently open: `windows-integrated`, `windows-discrete`, physical Android/iOS hardware runs, physical XR headset qualification (`C1`), full 10-scene sharded Cycles `B01–B10` offline scoring beyond OptiX L4 `B02`/`B03`, the encrypted `W6` blind corpus, and the `W9` 100-participant external survey.

## Start in five commands

Stop the development server before running the final commands in the same terminal.

```bash
npx create-aura3d@6.3.0 my-scene --template mini-game        # writes .mcp.json, llms.txt & 14 Aura3D skills
cd my-scene && npm install
npm run dev                                                  # Vite on 127.0.0.1 (?present=1 for live orbit)
npx @aura3d/cli@6.3.0 assets resolve "robot" --name robot    # or assets add ./robot.glb; then model(assets.robot)
npm run build && npx @aura3d/cli@6.3.0 check-deploy --dist dist
```

26 templates, including `product-viewer` (default), `cinematic-scene`, `mini-game`, `racing-starter`, `falling-blocks-starter`, `fighting-game`, `character-controller` and `animation-studio` (`npx create-aura3d@latest --help`). Adding Aura3D to an existing Vite app: `npm install --save-exact @aura3d/engine@6.3.0`.

## What's new in Aura3D 6.3.0

All **12 multi-day open-source visual systems** are now built into `@aura3d/engine@6.3.0` as **1-line typed primitives** running on **dual WebGPU (WGSL) + WebGL2 (GLSL ES 3.00)** with **`0 B` added** to the minimal WebGL2 cube startup (`<= 34.87 KB gz`, `34.68 KB gz`, `0 B` WASM) and verified **MIT / CC0-1.0** provenance in [`THIRD_PARTY_NOTICES.md`](https://github.com/auraoneai/aura3d/blob/main/THIRD_PARTY_NOTICES.md):

- **Sierra-Grade Physical Water (`world.water`, ON by default across all 17 water games; opt-out `optics: "classic"`):** 2-band directional `k⁻⁴` wave spectrum + mipmapped `surfaceAtlas` + screen-footprint derivative LOD (zero horizon moiré), two-way Beer-Lambert clear-water optics (`[0.298, 0.058, 0.044]`), Jacobian focusing caustics, Voronoi bubble-edge foam lace, interactive Kelvin V-wakes & ripples (`water.handle.setWake` / `ripple`), and 4-point hull buoyancy (`sampleBuoyancy`) — live across `Tidebound`, `Patrol Wing`, `Ramayan`, `Saltwind Highway`, `Apex Overdrive`, `Cross Hop`, `Aura Links 3D`, `Slingshot Siege`, `Bellkeeper's Walk`, `Gridlock Courier`, `Pip's Big Leap`, `Duneglide`, `Shadowstep Gauntlet`, `Iron Crown`, `Aura FC 3D`, `Aura Diamond 3D`, and `Aura Hoops 3D`.
- **Hillaire EGSR 2020 Physical Sky & 3D Volumetric Clouds (`sky.hillaire`, `sky.stylised`, `world.clouds`):** Multi-scattering Rayleigh/Mie/Ozone atmosphere (`earth | mars | titan`), zero-asset 24-hour painted cumulus (`clear | fair | overcast | rain | storm`), 3D raymarched Perlin-Worley clouds, Beer-Powder silver lining, crepuscular light shafts & analytical ground Beer Shadow Maps — live in `Cumulus Dash` & `Serpentine Sky Run`.
- **Zero-Asset 3D Volumetric Raymarched Fire (`effects.fire`):** 64-step 3D SDF flame & smoke volume (6 presets: `campfire | torch | bonfire | jet | candle | brazier`) with optional flickering point light — live in `Ember Courier`.
- **Wet Urban Streets, Wet Automotive, Architectural Weathering & Anamorphic Flares (`surfaces.wetPavement`, `wetCarPaint`, `wiperGlass`, `prismLens`, `weatheredFacade`, `interiorWindow`, `effects.anamorphicFlare`):** Meniscus puddles + dry-tunnel exclusion, 3D Voronoi F1 rain beads on Coat Normal, dual-arc wiper glass, optical prism tail-light lenses, gravity-damped rust/moss/soot runoff atlas, 1.3–2.2 m parallax backlit sash windows, and Karis anti-firefly bloom — live in `Vesper GT` & `Relay Workcell`.
- **200k-Blade Interactive GPU Grass, 7-Species Procedural Trees, Forest Impostors & Droplet Erosion (`world.interactiveGrass`, `world.tree`, `world.forest`, `world.waterfall`, `world.erodeHeightfield`):** Persistent toroidal footprints/trample/mow/wildfire state map, zero-GLB procedural `oak | pine | aspen | ash | mangrove | palm | bush` × 4 seasons, 10k–1M forest LOD/impostors, droplet hydraulic erosion & two-curtain waterfalls.
- **Persistent Ground Trails (`world.paintSurface`, `world.groundTrail`, `effects.tireTrails`):** C² cubic B-spline wet-ink meniscus + 24-slot GPU ripples (live in `Splat Turf`), toroidal zero-copy deformable snow/sand/mud tracks with displaced berms & snow sparkle, and multi-surface ring-buffer tire skidmarks.
- **World-Pinned Stylized Looks, Optical Bodycam, 360p Bayer Retro & 35mm Film Stock (`looks.stylized`, `effects.bodycam`, `effects.retroDither`, `effects.filmStock`):** `painted-valley` (Ghibli), `oil-paint`, `watercolour`, `after-rain-calton`, equidistant fisheye bodycam, 4×4 Bayer 360p retro pass, and Edinburgh 35mm film curve + vertical shift-lens.
- **Next-Gen AO (`effects.visibilityBitmaskAO` GT-VBAO / N8AO) & Real-Time Diffuse GI (`effects.globalIllumination` WebGPU DDGI + universal SSGI):** 32-bit horizon sector visibility bitmask AO and 3D octahedral Chebyshev probe GI + SSGI fallback — live lighting/AO upgrades on `Bank Shot`, `Vault Breakers`, and `Blockfall Reactor`.
- **GPU Cloth, 3D Blade Slash Ribbons, Elemental Spells, AVBD Destruction, Solid Mesh Slicing & PBF Particle Fluids (`effects.cloth`, `effects.bladeSlash`, `effects.spell`, `effects.softParticles`, `world.destructible`, `geometry.sliceSolid`, `physics.particleFluids`):** Live visual upgrades on `Top Tennis`, `Heatsink`, and `Beat Hopper`.
- **Carried-Forward 6.2.x & 6.1.4 Foundations:**
  - **Official 14-Tool `@aura3d/mcp` Closed Loop & Zero-MB Procedural Materials:** `create-aura3d@6.3.0` writes `.mcp.json`, `llms.txt`, and 14 skills; `18` toroidal PBR generators, `19` PBR one-liners, `8` WebGPU/WebGL2 TSL solid & VFX nodes, `aura3d materials preview` Three Lights Check, `game.record()`/`replay()`, `createPresentationMode` (`?present=1`), and `createHotState` HMR preservation.
  - **Three.js `r187` Parity (`717/751` = `95.47%` Full `equivalent`, `0` Missing) & Speed:** `-42%` to `-80%` WebGL2 CPU speedups, `35/35` Apple Metal-3 WebGPU PASS (`0` errors, `0` steady-frame allocations), `-80%` to `-87%` cold game JS gzip (`160–379 KB gz`), and `817.45 MiB` (`-77.72%`) binary asset compression.

## Production rendering, on by default

Every Aura3D `6.3.0` scene gets the full modern rendering and adaptive runtime stack without a line of composer wiring: a plain `createAuraApp` scene, a `looks.preset(...)` scene, and a `createGame` game alike. Each feature is chosen per quality tier (the app's `renderer.quality`, otherwise `high` on desktop and `medium` on touch devices) and has one opt-out key. An effect you author, or one your look supplies, replaces the default instead of stacking on it.

| On by default in 6.3.0 | Where it runs | Turn it off |
| --- | --- | --- |
| Ambient occlusion (GTAO; radius follows camera distance) | `medium` tier and up | `effects: { ambientOcclusion: false }` |
| Roughness-aware per-pixel screen-space reflections (`ssrMaterialGuides` + `#include <a3d_ssr>` for custom GLSL/WGSL shaders) | `high` tier and up, in scenes with a glossy surface | `effects: { screenSpaceReflections: false }` |
| Contact-hardening sun shadows (PCSS — sharp at contact, softer with distance) | `high` tier and up, on a shadowed sun | `effects: { contactHardeningShadows: false }` |
| HDR bloom | `medium` tier and up, when the scene and its look author none | `effects: { bloom: false }` |
| ACES filmic grade and vignette | `medium` tier and up, when the scene and its look author none | `effects: { grade: false }` |
| Native single-sample WebGPU TAA (instancing-safe) | eligible single-sample WebGPU frames (`webgpuTaaEligible`) | `effects: { antiAlias: false }` (or explicit AA mode) |
| Rolling `p95-120` adaptive quality governor | `quality: "auto"` (default) | `renderer: { adaptive: false }` or fixed `renderer.quality` |
| Transmission, volume and dispersion glass (`KHR_materials_transmission` / `_volume` / `_dispersion`) | wherever a material sets `transmission > 0` | `qualityRebuild: { flags: { A3D_QR_MATERIALS_TRANSMISSION: false } }` |
| Runtime decals and glTF `MSFT_lod` distance LOD | whenever the scene or GLB carries them | `A3D_QR_VFX_DECALS: false`, `A3D_QR_ASSETS_LOD: false` in the same `flags` |
| Sierra-grade physical water (`world.water`) | every `world.water` surface (17 water games live) | `world.water({ optics: "classic" })` |
| Transparent async Rapier physics loading (`physics.worldAsync()` / `preloadPhysics()`) | physics-enabled browser routes | `physics: false` (strips Rapier WASM when unused) |

```ts
import { createAuraApp, lights, material, primitives, scene } from "@aura3d/engine";

createAuraApp("#app", {
  scene: scene()
    .add(lights.key({ target: [0, 0.8, 0] }))
    .add(primitives.plane({ name: "floor", size: [8, 1, 8] }))
    .add(primitives.sphere({ name: "glass", size: 1.6, material: material.pbr({ color: "#dfe8ff", roughness: 0.05, transmission: 0.9 }) }).position(0, 0.8, 0)),
  effects: { screenSpaceReflections: false } // keep every other default; `effects: false` drops to the bare 1-draw, 0-FBO WebGL2 direct kernel (34.68 KB gz)
});
```

- **Adaptive by default (`p95-120`).** On `quality: "auto"`, the rolling 120-frame p95 quality governor steps individual eligible cost centers down on sustained frame-budget overruns (excluding warm-up, shader compiles, and stalls over 100 ms) and steps back up after recovery ([quality governor reference](https://github.com/auraoneai/aura3d/blob/main/docs/api/quality-governor.md)).
- **Readable & A/B comparable.** `app.diagnostics().visualDefaults` reports every active default; append `?aura3d-defaults=off` (or `?aura3d-defaults=-ao,-ssr`) to any page for a same-build A/B without the defaults.
- **Ready means a complete frame.** `app.ready()`, `game.ready()` and the page-level route marker settle on the first frame with no draws still waiting on shader compilation.

Upgrading from 5.x or 6.0: see [`docs/migration/5-to-6.md`](https://github.com/auraoneai/aura3d/blob/main/docs/migration/5-to-6.md) and [`docs/migration/6.1.md`](https://github.com/auraoneai/aura3d/blob/main/docs/migration/6.1.md).

## What's in the engine

**Rendering and look**
- Own WebGPU and WebGL2 renderer: PBR materials (`material.clearcoatPaint`, `material.carPaint({ flakes: true })`, 19 one-liner procedural microstructure & architectural/organic presets: `damascusSteel`, `galvanizedZinc`, `turnedMetal`, `anodizedTitanium`, `powderCoat`, `castIron`, `tooledLeather`, `asphalt`, `patina`, `opal`, `carbonFiber`, `diamondPlate`, `brick`, `ceramicTile`, `marble`, `terrazzo`, `wovenFabric`, `bark`, `sandRipples`, plus glass with transmission/volume/dispersion, metal, skin, hair, cloth, deformable `material.distance()` & `material.normal()`), 18 seamless toroidal PBR texture generators, classic `material.basic`, `lambert` and `phong`, `HemisphereLight`, typed `LightShadow`, IBL, PCSS sun shadows, instancing with wind sway, `MeshletGeometryUtils`, `ShadowMapViewer`, and 28+ `effects.*` post and VFX builders.
- Composable post-processing pass chain with per-pixel `ssrMaterialGuides` (`#include <a3d_ssr>`), native single-sample WebGPU TAA (instancing-safe), multiple render targets, and custom GLSL passes that also run on WebGPU.
- `341+` TSL/WGSL node names (`material.node`) + 8 WebGPU/WebGL2 solid & VFX study nodes (`material.damascusNode`, `opalNode`, `patinaNode`, `rainRipplesNode`, `causticsNode`, `slopeCoverNode`, `energyShieldNode`, `hologramNode`), `tsl.compute` with indirect dispatch, `NodeLoader`/`NodeMaterialLoader`/`NodeObjectLoader` + `uv3`, and PMREM generation.
- Bare `1`-draw, `0`-FBO WebGL2 direct kernel (`effects: false`, `34.68 KB gz` minimal startup, `0 B` WASM), `createPresentationMode` (`?present=1`), `createHotState` / `preserveHotState` Vite HMR state preservation, controlled-clock `defineStage`, and `disposeAsync()`.
- `RuntimeQualityGovernor` (`p95-120` ON by default on `quality: "auto"`), `world.water` (Sierra physical water with wakes & buoyancy), `sky.hillaire`, `sky.stylised`, `sky.gradient`, `world.clouds`, `effects.fire`, `surfaces.wetPavement`/`wetCarPaint`/`wiperGlass`/`prismLens`/`weatheredFacade`/`interiorWindow`, `effects.anamorphicFlare`, `world.interactiveGrass`, `world.tree`, `world.forest`, `world.waterfall`, `world.erodeHeightfield`, `world.paintSurface`, `world.groundTrail`, `effects.tireTrails`, `looks.stylized`, `effects.bodycam`/`retroDither`/`filmStock`, `effects.visibilityBitmaskAO`, `effects.globalIllumination`, `effects.cloth`/`bladeSlash`/`spell`/`softParticles`, `world.destructible`, `geometry.sliceSolid`, `physics.particleFluids`, `weather`, and transparent canvas output (`alphaMode: "premultiplied"`).

**Assets & format loaders**
- Direct loaders & round-trip serialization: glTF (`KHR_materials_variants`, `MSFT_lod`, UV2/UV3, Meshopt), `ObjectLoader`/`toJSON` (primitives & `SkinnedMesh`), `MaterialLoader`, `CallbackLoader`/`LoadingManager`, `AMFLoader`, `VRMLLoader`, `ColladaLoader`, `FBXLoader`, `LWOLoader`, `USDLoader` (multiblock LZ4 + LIVRPS + PreviewSurface), zero-WASM `UltraHDRLoader`, OBJ, 3MF, PLY, STL, VOX, HDR & cube textures.
- `assets search`, `resolve`, `add`, `convert`, `normalize`, `slim`, `optimize`, `validate`, `typegen` and PNG thumbnails. In production a model requires a same-origin URL, SHA-256 hash, and license provenance, or it draws nothing.
- `assets generate` makes rigged or static GLBs on fal.ai with `--dry-run` cost preview and a spend ledger; `assets inspect --pbr` audits metalness, roughness and normal-map tilt per material.

**Animation, characters & Animation Studio**
- Animation controller with clips, state machines, layers, root motion, retargeting, two-bone and CCD IK, 8-influence `JOINTS_1`/`WEIGHTS_1` skinning, skinned `MSFT_lod`, action fades/cross-fades, additive blending, and morph target / viseme influences.
- Built-in **Animation Studio** template & CLI for previs, prompt-to-episode blocking, cameras, timed dialogue, and viseme-synced renders.
- Camera controls on a shared `Controls` base (orbit, arcball, drag, trackball, first-person, fly, pointer lock), XR `OculusHandPointerModel` ray mesh + triangle raycasting, plus stereo, array, cube and portal cameras.
- `animation generate` turns text into a motion clip; `animation import` retargets BVH, FBX, glTF or HY-Motion clips onto your rig and validates for limb flips and frozen T-poses.

**Game kit (`@aura3d/engine/game`)**
- `createGame` (lifecycle, pause, results, DOM HUD, touch), 1-line deterministic replay (`game.record()` / `game.replay()`), `createFixedStepLoop`, seeded replay and QA hooks, transparent async Rapier physics (`physics.worldAsync()`), Recast navigation, audio cue banks, and genre kits (`game.platformer`, `game.racing`, `game.fallingBlocks`, `game.fighting`, `game.racketSports`).
- Battle-tested across 36 live playable browser games with `?autoplay=1`, 120/144 Hz render interpolation, hit-stop, camera trauma, procedural SFX, and flipbook VFX sheets.

**AI-native authoring & MCP tooling**
- Official 14-tool `@aura3d/mcp` server (`scene_check`, 3-light `material_preview`, `screenshot_compare`, headless WebGPU `playtest`, `profile_scene`, `assets_resolve`, `assets_generate`, `check_deploy`, `get_symbol`, `search_docs`, `get_recipe`, `scaffold`, `assets_inspect`, `explain_error`) + automatic `.mcp.json` scaffolding.
- `aura3d materials preview` (Three Lights Check), `definePromptPlan` / `promptPlanToScene`, `llms.txt` + `llms-full.txt` + `14` agent skills, `aura3d help --json`, `info`, `examples`, `validate`, `render`, `look capture`, `look lint`, `migrate three` (`149` exact, `96` approx, `14` none, `0` pending), `import-three`, `check-deploy --dist dist --browser --source`, and `installSafetyNet` (`?diag=1`).

Kit docs: [game kit](https://github.com/auraoneai/aura3d/blob/main/docs/api/game-kit.md), [QA kit](https://github.com/auraoneai/aura3d/blob/main/docs/api/qa-kit.md), [safety net](https://github.com/auraoneai/aura3d/blob/main/docs/api/safety-net.md), [audio synth](https://github.com/auraoneai/aura3d/blob/main/docs/api/audio-synth.md), [model loader](https://github.com/auraoneai/aura3d/blob/main/docs/api/model-loader.md), [CLI asset tools](https://github.com/auraoneai/aura3d/blob/main/docs/api/cli-asset-tools.md), [sculpt](https://github.com/auraoneai/aura3d/blob/main/docs/api/sculpt.md), [quality governor](https://github.com/auraoneai/aura3d/blob/main/docs/api/quality-governor.md).

## If you are an AI agent

Read [`llms.txt`](https://github.com/auraoneai/aura3d/blob/main/llms.txt) first (one screen, the fast path), then [`docs/agents/agent-quickstart.md`](https://github.com/auraoneai/aura3d/blob/main/docs/agents/agent-quickstart.md) and [`docs/agents/claims-and-boundaries.md`](https://github.com/auraoneai/aura3d/blob/main/docs/agents/claims-and-boundaries.md). The index of every agent doc is [`docs/agents/README.md`](https://github.com/auraoneai/aura3d/blob/main/docs/agents/README.md); 14 skills live in [`packages/aura3d-cli/skills/`](https://github.com/auraoneai/aura3d/blob/main/packages/aura3d-cli/skills/). `npx create-aura3d@latest` and `npx @aura3d/cli@latest init --agent all` write the instruction files into your project.

One trap to know: never `await app.ready()` at module top level. It deadlocks a Vite production build and leaves a black page with no error. Wait inside a function or chain on it:

```ts
import { createAuraApp, scene } from "@aura3d/engine";

const app = createAuraApp("#app", { scene: scene(), autoStart: false });
void app.ready().then(() => {
  app.step(1 / 60);
});
```

`aura3d validate` reports it as `LINT_TOP_LEVEL_AWAIT_READY` ([details](https://github.com/auraoneai/aura3d/blob/main/evidence/n4-frame/integration/README.md)).

## Packages

All 26 public packages share one version. `@aura3d/engine` is the root of this repository.

| Package | Purpose |
| --- | --- |
| `@aura3d/engine` | Public runtime: `createAuraApp`, `createPresentationMode`, `createHotState`, `defineStage`, `definePromptPlan`, scene nodes, looks, procedural PBR & TSL nodes, effects, WebGPU compute, game kits (`game.record()`/`replay()`), subpaths (`/game`, `/animation`, `/audio`, `/sculpt`, `/worker`) |
| `@aura3d/mcp` | Official 14-tool MCP server for Claude Code, Codex & Cursor (`scene_check`, `material_preview`, `screenshot_compare`, `playtest`, `profile_scene`, `assets_resolve`, `assets_generate`, `check_deploy`, plus 6 docs/symbol tools) |
| `@aura3d/cli` | Typed assets, `materials preview` Three Lights Check, asset search, fal.ai generation, format conversion, motion import, look-dev, Animation Studio, `check-deploy`, `init`, `migrate three` |
| `create-aura3d` | Vite project scaffolder with 26 templates, auto-generated `.mcp.json`, 14 agent skills and `llms.txt` |
| `@aura3d/core`, `@aura3d/math`, `@aura3d/scene` | Lifecycle and deterministic stepping, math (`@aura3d/math/three`), scene graph |
| `@aura3d/rendering` | Render device, WebGPU and WebGL2 backends, RuntimeQualityGovernor (`p95-120`), materials, passes |
| `@aura3d/assets`, `@aura3d/asset-index` | Asset loading (`ObjectLoader`, `FBX`, `USD`, `Collada`, `LWO`, `AMF`, `VRML`, `UltraHDR`, glTF) and open-source asset search |
| `@aura3d/animation`, `@aura3d/audio`, `@aura3d/input`, `@aura3d/controls` | 8-influence skinning, clips, state machines, humanoid retargeting & IK, audio buses, input, shared camera controls |
| `@aura3d/physics`, `@aura3d/physics-rapier`, `@aura3d/navigation-recast` | Physics, with deferred async Rapier and Recast navigation adapters |
| `@aura3d/ecs`, `@aura3d/scripting` | ECS and behaviour graphs |
| `@aura3d/debug` | Diagnostics and the runtime safety net |
| `@aura3d/product-studio`, `@aura3d/apps`, `@aura3d/workflows`, `@aura3d/react`, `@aura3d/editor-runtime` | Product viewers, app presets, workflows, React 18/19 host, editor runtime |

## Documentation

- [`docs/index.md`](https://github.com/auraoneai/aura3d/blob/main/docs/index.md): hub for humans and agents
- [`docs/agents/README.md`](https://github.com/auraoneai/aura3d/blob/main/docs/agents/README.md): agent docs index
- [`docs/api/public-api.md`](https://github.com/auraoneai/aura3d/blob/main/docs/api/public-api.md): public API
- [`docs/api/cli-reference.md`](https://github.com/auraoneai/aura3d/blob/main/docs/api/cli-reference.md): every CLI command and flag (generated from `aura3d help --json`)
- [`docs/comparisons/threejs-positioning.md`](https://github.com/auraoneai/aura3d/blob/main/docs/comparisons/threejs-positioning.md), [`docs/comparisons/threejs-r187-parity`](https://github.com/auraoneai/aura3d/blob/main/docs/comparisons/threejs-r187-parity), [`evidence/vs-threejs/`](https://github.com/auraoneai/aura3d/blob/main/evidence/vs-threejs/), and [4-Way Engine Showdown](https://aura3d.auraone.ai/docs/showdown): Aura3D 6.3.0 vs Three.js r187, Unreal Engine 5 & Talos Engine parity, positioning and receipts
- [`docs/migration/from-threejs.md`](https://github.com/auraoneai/aura3d/blob/main/docs/migration/from-threejs.md): porting a Three.js project
- Upgrading from an earlier version: [`CHANGELOG.md`](https://github.com/auraoneai/aura3d/blob/main/CHANGELOG.md) · [`docs/migration/6.1.md`](https://github.com/auraoneai/aura3d/blob/main/docs/migration/6.1.md)
- Site: https://aura3d.auraone.ai · Published by [AuraOne, Inc.](https://auraone.ai) ([Wikidata Q140935081](https://www.wikidata.org/wiki/Q140935081))

## Contributing

Open issues with the prompt, package version, asset source and a screenshot or route-health output. Licensed under MIT.
