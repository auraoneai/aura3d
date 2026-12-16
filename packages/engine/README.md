<!-- Generated from the repository README.md by tools/docs/sync-engine-readme.mjs; edit the root README instead. -->

# Aura3D

[![npm version](https://img.shields.io/npm/v/@aura3d/engine.svg)](https://www.npmjs.com/package/@aura3d/engine)
[![npm downloads](https://img.shields.io/npm/dm/@aura3d/engine.svg)](https://www.npmjs.com/package/@aura3d/engine)
[![license: MIT](https://img.shields.io/badge/license-MIT-green.svg)](https://opensource.org/licenses/MIT)
[![TypeScript](https://img.shields.io/badge/TypeScript-browser%203D-3178c6.svg)](https://www.typescriptlang.org/)

**Aura3D is a TypeScript engine for browser games and interactive 3D apps.** Its WebGPU and WebGL2 renderers share one typed scene API, ship modern rendering on by default (GTAO, per-pixel SSR, PCSS sun shadows, HDR bloom, filmic grade, native WebGPU TAA, and rolling `p95-120` quality governance), and include typed SHA-256 GLB assets, AI model/motion generation, Rapier physics, game kits, and deploy checks in one install.

Built for agent-written browser 3D; people who write it by hand use the same API. MIT licensed. Zero `three` runtime dependency.

**Aura3D 6.1.3** · [6.1.3 vs Three.js r187](#aura3d-613-vs-threejs-r187--parity--measured-wins) · [What's new in 6.1.3](#whats-new-in-aura3d-613) · [Upgrade from 6.0](https://github.com/auraoneai/aura3d/blob/main/docs/migration/6.1.md) · [Install](#start-in-five-commands)

[![Apex Overdrive, a browser racing game built with Aura3D](https://raw.githubusercontent.com/auraoneai/aura3d/main/evidence/apex-overdrive/screens/final/1280-05-boost.jpg)](https://aura3d.auraone.ai/apps/showcase-roadster-rush/)

*Apex Overdrive, one of the 36 playable games built with Aura3D. [Play it in your browser](https://aura3d.auraone.ai/apps/showcase-roadster-rush/).*

**[Website](https://aura3d.auraone.ai)** · **[Docs](https://aura3d.auraone.ai/docs/)** · **[Play the 36 games](https://aura3d.auraone.ai/apps/showcase-index/)** · **[Aura3D vs Three.js r187](https://aura3d.auraone.ai/docs/aura3d-vs-threejs)** · **[6.1.3 Evidence](https://github.com/auraoneai/aura3d/tree/main/evidence/vs-threejs/6.1.3)** · **[r187 Parity Matrix](https://github.com/auraoneai/aura3d/tree/main/docs/comparisons/threejs-r187-parity)** · **[llms.txt](https://aura3d.auraone.ai/llms.txt)** · **[npm](https://www.npmjs.com/package/@aura3d/engine)**

A lit, shadowed, framed product with orbit controls, in 10 lines:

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

`looks.preset` supplies image-based light, a shadow-casting key, fog, background and a post grade as one unit. `model(assets.product)` is a typed asset the CLI generated, never a raw URL. The same scene in Three.js is 38 lines before orbit controls ([tagline check](https://github.com/auraoneai/aura3d/tree/main/evidence/vs-threejs/tagline-check)).

## Start in five commands

Stop the development server before running the final commands in the same terminal.

```bash
npx create-aura3d@latest my-scene --template mini-game        # also writes llms.txt and the Aura3D agent skills
cd my-scene && npm install
npm run dev                                                  # Vite on 127.0.0.1
npx @aura3d/cli@latest assets resolve "robot" --name robot    # or assets add ./robot.glb; then model(assets.robot)
npm run build && npx @aura3d/cli@latest check-deploy --dist dist
```

26 templates, including `product-viewer` (default), `cinematic-scene`, `mini-game`, `racing-starter`, `falling-blocks-starter`, `fighting-game`, `character-controller` and `animation-studio` (`npx create-aura3d@latest --help`). Adding Aura3D to an existing Vite app: `npm install --save-exact @aura3d/engine@latest`.

## Aura3D 6.1.3 vs Three.js r187 — Parity & Measured Wins

Every figure below comes directly from the committed `6.1.3` receipts in [`evidence/vs-threejs/6.1.3/`](https://github.com/auraoneai/aura3d/tree/main/evidence/vs-threejs/6.1.3) and the row-by-row [`docs/comparisons/threejs-r187-parity`](https://github.com/auraoneai/aura3d/tree/main/docs/comparisons/threejs-r187-parity) audit against `three@0.187.0` (`r187`).

| Metric / Capability | Aura3D 6.1.3 | Three.js r187 | Verified Delta & Receipt |
| --- | --- | --- | --- |
| **Minimal packed cube startup (`W3`/`W4`)** | **`31.85–34.87 KB gz`** (`6` requests, `0 B` WASM, **`47.7 ms`** cold first frame) | `129.08 KB gz` (`59.9 ms` cold first frame) | **`3.7×–4.05×` smaller** & **`12.2 ms` faster** cold first frame (`evidence/vs-threejs/6.1.3/`) |
| **Three.js r187 capability parity** | **`694` `equivalent` (`92.4%` of applicable rows), `0` `missing`** (`798/798` audited; `57` documented `weaker`, `47` `n/a`) | Reference (`0.187.0`) | **`0` missing rows**; **`341+` TSL/WGSL node names** (100% family coverage + `tsl.compute` indirect dispatch) (`docs/comparisons/threejs-r187-parity`) |
| **Option honesty (`D3`/`W8`)** | **`995/995`** options exercised, **`0` silent no-ops** | Unchecked silent ignores on unknown keys | Unknown/inactive keys emit `OPTION_IGNORED` (`evidence/vs-threejs/6.1.3/`) |
| **Apple M4 Max Metal WebGPU (`6/6` scenes, `0` errors)** | `baseline` **`0.40 ms`** · `shader-water` **`0.50 ms`** · `pbr-viewer` **`1.30 ms`** · `forest` (10k instances) **`2.20 ms`** in **`7` draws** | `shader-water` `1.0 ms` · `pbr-viewer` `1.6 ms` · `forest` `2.2 ms` (MSAA) | **`2.0×` faster** shader water, **faster** PBR viewer, **tied** on 10k-instance forest (`7` draws, down from `286`) (`evidence/vs-threejs/6.1.3/`) |
| **Apple M4 Max Metal WebGL2 (`24/24` apps)** | **`0` crashes, `0` console warnings/errors, `0` framebuffer leaks**; skinned-character luma **`141.9`** | Skinned-character luma `141.9` (`Q1`) | **`0%` exposure delta** on skinned characters (`evidence/vs-threejs/6.1.3/`) |
| **Remote ACR Software WebGL2 (`6/6` scenes)** | **`Q2 = 0`** console warnings/errors; `P1 = 2.2 ms`, `P3 = 451.2 ms`, `P4 = 1 / 22` draws; `baseline p95 = 2.4 ms`; `shader-water = 65.4 ms` | `baseline p95 = 2.9 ms`; `shader-water = 125.1 ms` | Beats Three.js on baseline p95 & **`1.91×` faster** on shader water (`evidence/vs-threejs/6.1.3/`) |
| **Modern rendering stack** | **Universal opt-out defaults ON**: GTAO, per-pixel SSR (`ssrMaterialGuides` + `#include <a3d_ssr>`), PCSS sun shadows, HDR bloom, filmic grade + vignette, native WebGPU TAA, rolling `p95-120` governor, glass transmission/volume/dispersion, decals, `MSFT_lod`, async Rapier | Assemble `EffectComposer`, addon passes, PMREM, shadow tuning, and quality governor by hand | Zero boilerplate; one-key opt-out per feature or `effects: false` for the bare `1`-draw, `0`-FBO WebGL2 direct kernel |
| **Code & agent ergonomics (`W5`/`W7`/`M1`)** | **`< 50%` code & tokens** (`7` lines / `104` tokens cube; `10` vs `38` lines product; `24` lines / `1` import PBR viewer; `35` lines / `733` tokens water); **`7/7`** batteries included | `38` lines product (pre-orbit); `49` lines / `8` imports PBR viewer; third-party assembly for assets, physics, AI gen, game kits, workers, deploy checks | **`aura3d migrate three`**: `149` exact, `96` approximate, `14` none, `0` pending mappings |
| **Live production portfolio** | **`36` playable showcase games** + **`3` WebGPU-first interactive homepage scenes** (`Ember Courier`, `Vesper GT`, `Relay Workcell`) | Rendering library only | All `13/13` tested flagship WebGPU routes verified `0` errors on M4 Max Metal WebGPU |

**Honest open boundaries:** On raw WebGL2 4x MSAA CPU frame time in dense, skinned, and game-loop scenes, Three.js WebGL2 MSAA still leads, and full-engine workspace bundles that pull in the entire renderer are larger than the minimal packed cube entrypoint. External cells not yet measured on this host remain explicitly open: `windows-integrated`, `windows-discrete`, physical Android/iOS hardware runs, physical XR headset qualification (`C1`), full 10-scene sharded Cycles `B01–B10` offline scoring beyond OptiX L4 `B02`/`B03` convergence, the encrypted `W6` blind corpus, and the `W9` 100-participant external survey.

## What's new in Aura3D 6.1.3

- **Universal opt-out modern rendering (all ON by default):** GTAO ambient occlusion, per-pixel screen-space reflections (`ssrMaterialGuides` + `#include <a3d_ssr>` across custom GLSL/WGSL shaders), contact-hardening sun shadows (PCSS), HDR bloom + filmic colour grade + vignette, eligible native single-sample WebGPU TAA, rolling **`p95-120`** adaptive quality governor, transmission/volume/dispersion glass, runtime decals, `MSFT_lod`, and transparent async Rapier physics (`physics.worldAsync()`). Pass `effects: false` to drop straight to the bare `1`-draw, `0`-FBO WebGL2 direct kernel (`31.85–34.87 KB gz` packed cube).
- **WebGPU & WebGL2 real-GPU qualification on Apple M4 Max Metal:** `6/6` WebGPU benchmark scenes pass with `0` errors (`baseline` `0.40 ms`, `shader-water` `0.50 ms` = `2.0×` faster than Three.js MSAA, `pbr-viewer` `1.30 ms`, 10k-instance `forest` `2.20 ms` in `7` draws down from `286`), `24/24` Metal WebGL2 apps pass with `0` crashes, `0` warnings/errors, and `0` framebuffer leaks, and `13/13` tested flagship WebGPU routes pass with `0` errors.
- **Controlled-clock `defineStage` previews:** mount the same stage across multiple canvases with explicit clock stepping:

```ts
import { defineStage } from "@aura3d/engine";

const mount = defineStage({
  background: "#101824",
  camera: { fov: 50, position: [2, 2, 4], target: [0, 0, 0] },
  ambient: 1,
  objects: { cube: { shape: "box", color: "#d86a3a", spin: [0, 1, 0] } }
});

export async function mountPreview(canvas: HTMLCanvasElement) {
  const preview = await mount(canvas);
  preview.frame(1 / 60);
  return preview;
}
```

Call `preview.frame(secondsSinceLastFrame)` for each tick and await `preview.dispose()` before reusing the canvas. For an app that owns its own render loop, use `createAuraApp` directly.

- **Clean route exit:** game hosts can await `game.dispose()` when leaving a route; if the host disposes the underlying app first, the game runtime stops its loop and releases owned input.
- **TSL/WGSL node graphs and compute:** `tsl.*` covers `341+` supported names across GLSL and WGSL (`material.node`, 100% family coverage), adding `tsl.compute` with storage buffers/textures, workgroup arrays, integer atomics and barriers, `app.compute.dispatchIndirect`, MaterialX (`mx_*`), BSDF and lighting helpers, and optional GLSL/ShaderToy `tsl.translator` ([TSL & WebGPU reference](https://github.com/auraoneai/aura3d/blob/main/docs/api/parity-tsl-webgpu.md)).
- **Shared sun/water & r187 parity closures:** `skyDomeMaterial` and `rippleMaterial` share sun/sky state and align CPU water wave queries with shader displacement ([water example](https://github.com/auraoneai/aura3d/blob/main/tools/bench-vs-threejs/shader-water/aura/scene.ts)); deferred browser Rapier via `preloadPhysics()` / `physics.worldAsync()` / `ensurePhysics()`; eight-influence skinning and skinned `MSFT_lod` transitions; `KHR_materials_variants` live switching; `AudioLoader` cancellation; simulated WebXR sessions (physical headset qualification remains open); and `aura3d migrate three "src/**/*.ts"` (`149` exact, `96` approximate, `14` none, `0` pending).

## Production rendering, on by default

Every Aura3D `6.1.3` scene gets the full modern rendering and adaptive runtime stack without a line of composer wiring: a plain `createAuraApp` scene, a `looks.preset(...)` scene, and a `createGame` game alike. Each feature is chosen per quality tier (the app's `renderer.quality`, otherwise `high` on desktop and `medium` on touch devices) and has one opt-out key. An effect you author, or one your look supplies, replaces the default instead of stacking on it.

| On by default in 6.1.3 | Where it runs | Turn it off |
| --- | --- | --- |
| Ambient occlusion (GTAO; radius follows camera distance) | `medium` tier and up | `effects: { ambientOcclusion: false }` |
| Roughness-aware per-pixel screen-space reflections (`ssrMaterialGuides` + `#include <a3d_ssr>` for custom GLSL/WGSL shaders) | `high` tier and up, in scenes with a glossy surface | `effects: { screenSpaceReflections: false }` |
| Contact-hardening sun shadows (PCSS — sharp at contact, softer with distance) | `high` tier and up, on a shadowed sun | `effects: { contactHardeningShadows: false }` |
| HDR bloom | `medium` tier and up, when the scene and its look author none | `effects: { bloom: false }` |
| Filmic grade and vignette | `medium` tier and up, when the scene and its look author none | `effects: { grade: false }` |
| Native single-sample WebGPU TAA | eligible single-sample WebGPU frames (`webgpuTaaEligible`) | `effects: { antiAlias: false }` (or explicit AA mode) |
| Rolling `p95-120` adaptive quality governor | `quality: "auto"` (default) | `renderer: { adaptive: false }` or fixed `renderer.quality` |
| Transmission, volume and dispersion glass (`KHR_materials_transmission` / `_volume` / `_dispersion`) | wherever a material sets `transmission > 0` | `qualityRebuild: { flags: { A3D_QR_MATERIALS_TRANSMISSION: false } }` |
| Runtime decals and glTF `MSFT_lod` distance LOD | whenever the scene or GLB carries them | `A3D_QR_VFX_DECALS: false`, `A3D_QR_ASSETS_LOD: false` in the same `flags` |
| Transparent async Rapier physics loading (`physics.worldAsync()` / `preloadPhysics()`) | physics-enabled browser routes | `physics: false` (strips Rapier WASM when unused) |

```ts
import { createAuraApp, lights, material, primitives, scene } from "@aura3d/engine";

createAuraApp("#app", {
  scene: scene()
    .add(lights.key({ target: [0, 0.8, 0] }))
    .add(primitives.plane({ name: "floor", size: [8, 1, 8] }))
    .add(primitives.sphere({ name: "glass", size: 1.6, material: material.pbr({ color: "#dfe8ff", roughness: 0.05, transmission: 0.9 }) }).position(0, 0.8, 0)),
  effects: { screenSpaceReflections: false } // keep every other default; `effects: false` drops to the bare 1-draw, 0-FBO WebGL2 direct kernel
});
```

- **Adaptive by default (`p95-120`).** On `quality: "auto"`, the rolling 120-frame p95 quality governor steps individual eligible cost centers down on sustained frame-budget overruns (excluding warm-up, shader compiles, and stalls over 100 ms) and steps back up after recovery ([quality governor reference](https://github.com/auraoneai/aura3d/blob/main/docs/api/quality-governor.md)).
- **Readable.** `app.diagnostics().visualDefaults` reports which defaults are on, opted out, off for the tier, replaced by your content, or stepped down, and why.
- **Comparable.** Add `?aura3d-defaults=off` (or `?aura3d-defaults=-ao,-ssr`) to any page for a same-build A/B without the defaults.
- **Ready means a complete frame.** `app.ready()`, `game.ready()` and the page-level route marker settle on the first frame with no draws still waiting on shader compilation.

Upgrading from 5.x or 6.0: see [`docs/migration/5-to-6.md`](https://github.com/auraoneai/aura3d/blob/main/docs/migration/5-to-6.md) and [`docs/migration/6.1.md`](https://github.com/auraoneai/aura3d/blob/main/docs/migration/6.1.md).

## Aura3D and three.js

Three.js is a rendering library: you assemble loaders, controls, post-processing, physics, audio, a game loop and asset handling from separate packages and your own code. Aura3D `6.1.3` matches Three.js `r187` across `694` equivalent capabilities (`0` missing) while shipping the full engine and modern rendering stack in one typed package.

| You need | Three.js r187 | Aura3D 6.1.3 |
| --- | --- | --- |
| Minimal packed startup bundle | `129.08 KB gz`, `59.9 ms` cold first frame | **`31.85–34.87 KB gz`**, `6` requests, `0 B` WASM, **`47.7 ms`** cold first frame (`3.7×–4.05×` smaller) |
| A good first frame | Lights, environment map, tone mapping and shadow setup by hand | `looks.preset(...)`: image-based light, key shadow, fog, background and grade in one call |
| GTAO, per-pixel SSR, PCSS shadows, bloom, grade, WebGPU TAA | `EffectComposer` plus one addon pass per effect, and shadow settings per light | On by default per quality tier, one opt-out key each (`effects: false` for bare direct kernel) |
| Glass with transmission and dispersion | `MeshPhysicalMaterial` transmission settings per material | Any material or GLB with `transmission > 0` |
| Frame rate on weaker hardware | Measure and step quality yourself | Rolling `p95-120` governor ON by default on `quality: "auto"`, reported in `app.diagnostics()` |
| Models | `GLTFLoader` and a URL string; a typo fails at runtime | `model(assets.robot)`: a typo is a compile error, and every model is SHA-256 hashed and licensed |
| WebGPU & TSL compute | Separate `WebGPURenderer` and node setup | `renderer: { backend: "auto" }` (same scene code) + `341+` TSL/WGSL nodes & `tsl.compute` indirect dispatch |
| Off-main-thread rendering | Build it yourself with OffscreenCanvas | `worker: { createWorker }`: game code keeps `app.nodes`, frame callbacks and picking |
| 3D models and motion from a prompt | Not included | `assets generate` (rigged GLBs on fal.ai) and `animation generate` (text to motion) |
| Other file formats | A loader per format | `assets convert`: FBX, OBJ, DAE, USD, PLY, STL, 3MF, VOX and BVH to GLB |
| A game | Your own loop, HUD, input, physics and audio | `createGame`, fixed-step loop, touch controls, async Rapier physics, audio cue banks, autoplay, hit feel and VFX kits |
| Diagnostics & option honesty | Renderer `info` counters; silent ignored options | `app.diagnostics()` (`995/995` options covered, `0` silent no-ops), `?diag=1` overlay |
| Shipping | Your own checks | `check-deploy` fails the build on missing hashed assets; `--browser` loads every route headless |
| An AI coding agent | General web knowledge | `llms.txt`, agent skills and recipes in every new project; `aura3d info`, `validate` and `render` |
| Existing Three.js code | — | `aura3d migrate three` (`149` exact, `96` approx, `14` none, `0` pending) + `aura3d import-three` scene bridge |

### Three.js r187 parity, stated honestly

Aura3D `6.1.3` tracks Three.js `0.187.0` (`r187`) in a public, row-by-row [parity matrix](https://github.com/auraoneai/aura3d/tree/main/docs/comparisons/threejs-r187-parity): **`798/798` capabilities audited — `694` `equivalent` (`92.4%` of applicable rows), `0` `missing`, `57` documented `weaker`, `47` `n/a`**, with a source reference and test behind every equivalent row.

- **Equivalent (`694` rows, `0` missing):** Full PBR material suite (clearcoat, transmission, volume, dispersion, displacement, alpha/light maps, wireframe, skin, hair, cloth, `KHR_materials_variants`), `341+` TSL/WGSL node names with `tsl.compute` indirect dispatch and MaterialX helpers, Radiance HDR in every axis order, off-center and roughness-blurred cube-camera probes, full-resolution GTAO, per-pixel `ssrMaterialGuides` + `#include <a3d_ssr>`, native single-sample WebGPU TAA, composable post chains, eight-influence skinning and skinned `MSFT_lod`, `BatchedMesh` sorting with per-instance morphing and LOD, all shared camera controls (`Orbit`, `Arcball`, `Drag`, `Trackball`, `Fly`, `FirstPerson`, `PointerLock`), WebAudio `setContext` and Doppler (`AudioLoader` cancellation), and simulated WebXR input/hand/plane/hit-test/depth/light-estimation APIs.
- **Documented boundaries & open external cells:** The `57` rows marked `weaker` document their exact gap in the matrix. Three.js WebGL2 4x MSAA still leads on raw WebGL2 CPU frame time in dense, skinned, and game-loop scenes, and full-engine workspace bundles are larger than the minimal packed cube entrypoint. External cells not yet run on this host remain open: `windows-integrated`, `windows-discrete`, physical Android/iOS devices, physical XR headset (`C1`), full 10-scene sharded Cycles `B01–B10` offline scoring beyond OptiX L4 `B02`/`B03` convergence, the encrypted `W6` blind corpus, and the `W9` 100-participant external survey.

### Measured receipts (6.1.3)

Each number names what was measured, where and on which version. Sources: [`evidence/vs-threejs/6.1.3/`](https://github.com/auraoneai/aura3d/tree/main/evidence/vs-threejs/6.1.3), the [r187 parity matrix](https://github.com/auraoneai/aura3d/tree/main/docs/comparisons/threejs-r187-parity), [`evidence/vs-threejs/RESULTS.md`](https://github.com/auraoneai/aura3d/blob/main/evidence/vs-threejs/RESULTS.md), and the [agent-authoring study](https://github.com/auraoneai/aura3d/blob/main/evidence/vs-threejs/RESULTS-agent-authoring-c1-5.5.1.md).

| Measurement | Aura3D 6.1.3 | Three.js r187 | Scope |
| --- | --- | --- | --- |
| Minimal packed cube bundle & cold first frame (`W3`/`W4`) | **`31.85–34.87 KB gz`**, `6` requests, `0 B` WASM, **`47.7 ms`** | `129.08 KB gz`, `59.9 ms` | Packed tarballs, bare direct path (`effects: false`) |
| M4 Max Metal WebGPU — `baseline` / `shader-water` | **`0.40 ms`** / **`0.50 ms`** | `1.0 ms` (`shader-water`, MSAA) | Real GPU (`6/6` scenes, `0` errors); **`2.0×` faster** water |
| M4 Max Metal WebGPU — `pbr-viewer` / `forest` (10k instances) | **`1.30 ms`** / **`2.20 ms` (`7` draws)** | `1.6 ms` / `2.2 ms` (MSAA) | Real GPU; faster PBR viewer, tied 10k forest (down from `286` draws) |
| M4 Max Metal WebGL2 stability & exposure (`Q1`) | **`24/24` apps `0` crashes/errors/FBO leaks**; luma **`141.9`** | Skinned-character luma `141.9` | Real GPU Metal WebGL2 (`0%` exposure delta) |
| Remote ACR software WebGL2 (`6/6` scenes) | **`Q2 = 0`** errors; `P1 = 2.2 ms`, `P3 = 451.2 ms`, `P4 = 1 / 22` draws; `baseline p95 = 2.4 ms`; `shader-water = 65.4 ms` | `baseline p95 = 2.9 ms`; `shader-water = 125.1 ms` | CPU software WebGL2; **`1.91×` faster** shader water |
| Code & token size (`W5`) | Cube `7` lines (`104` tokens); product `10` lines; PBR viewer `24` lines (`1` import); water `35` lines (`733` tokens) | Product `38` lines (pre-orbit); PBR viewer `49` lines (`8` imports) | `< 50%` code & tokens across benchmark pairs |
| Option honesty (`D3`/`W8`) & codemod (`M1`) | **`995/995`** options, **`0`** silent no-ops; `149` exact, `96` approx, `14` none, `0` pending | — | Unit & codemod suites |
| Agent-written apps (8 scenes, 3 runs each) | Median `270` lines; `13/24` blind visual pairs | Median `326` lines; `11/24` | Same AI model, Aura3D 5.5.1 vs three.js 0.185.1, real GPU |

Full comparison with sources: [`docs/aura3d-vs-threejs.md`](https://github.com/auraoneai/aura3d/blob/main/docs/aura3d-vs-threejs.md). Porting a Three.js project: [`docs/migration/from-threejs.md`](https://github.com/auraoneai/aura3d/blob/main/docs/migration/from-threejs.md). Play the [36 games built on Aura3D](https://aura3d.auraone.ai/apps/showcase-index/).

## What's in the engine

**Rendering and look**
- Its own WebGPU and WebGL2 renderer: PBR materials (`material.clearcoatPaint`, glass with transmission/volume/dispersion, metal, skin, hair, cloth), classic `material.basic`, `lambert` and `phong`, image-based lighting, contact-hardening sun shadows, instancing with wind sway, and 28+ `effects.*` post and VFX builders.
- Per-material render state (`depthFunc`, `polygonOffset`, `colorWrite`, `stencil`, `blendEquation`, `side`, `flatShading`) for decals, x-ray overlays, portals and masks.
- Several shadow-casting point lights, each with its own shadow map, and contact-hardening sun shadows.
- Composable post-processing pass chain with per-pixel `ssrMaterialGuides` (`#include <a3d_ssr>`), native single-sample WebGPU TAA, multiple render targets, and custom GLSL passes that also run on WebGPU.
- `341+` TSL node names lowered to GLSL/WGSL (`material.node`), `tsl.compute` with indirect dispatch, and a PMREM generator for environments.
- Bare `1`-draw, `0`-FBO WebGL2 direct kernel (`effects: false`), controlled-clock `defineStage`, and `disposeAsync()` waiting for GPU release.
- `sky.gradient(...)` paints a stylised game sky; `sky`, `water` and `weather` are scene nodes; transparent canvas output (`alphaMode: "premultiplied"`).
- `RuntimeQualityGovernor` (`p95-120` ON by default on `quality: "auto"`) steps resolution, post, shadows and particles up and down at runtime.

**Assets**
- Models in glTF (including `KHR_materials_variants`, `MSFT_lod`, UV sets 2 and 3, Meshopt) and OBJ, FBX, USD, COLLADA, 3MF, PLY, STL, VOX and more load with no registry; HDR textures, cube textures, and scene export are built in.
- `assets search`, `resolve`, `add`, `convert`, `normalize`, `slim`, `optimize` and `validate`, plus PNG thumbnails. In production a model needs a same-origin URL, a sha256 and provenance, or it draws nothing.
- `assets generate` makes rigged or static GLBs on fal.ai, with a `--dry-run` cost check and a spend ledger; `assets inspect --pbr` reports metalness, roughness and normal-map statistics per material.

**Animation and characters**
- Animation controller with clips, state machines, layers, root motion, retargeting, two-bone and CCD IK, eight-influence skinning, skinned `MSFT_lod`, action fades and cross-fades, additive blending, clip editing and morph target influences.
- Camera controls on a shared `Controls` base (orbit, arcball, drag, trackball, first-person, fly, pointer lock), plus stereo, array, cube and portal cameras.
- `animation generate` turns text into a motion clip; `animation import` retargets BVH, FBX, glTF or HY-Motion clips onto your rig and checks them for limb flips and frozen T-poses.
- `createHumanoidAnimator` plays those clips with cross-fades, and its distance-driven timing keeps planted feet from sliding.

**Game kit (`@aura3d/engine/game`)**
- `createGame` (lifecycle, pause, results, DOM HUD, touch), `createFixedStepLoop`, seeded replay and QA hooks, async Rapier physics (`physics.worldAsync()`), audio cue banks.
- Kits taken from the 36 live games: `?autoplay=1` (the computer plays to the results screen, then loops), render interpolation between fixed steps, hit-stop and camera shake, procedural sound effects, and flipbook VFX sheets with no image files.

**Tooling**
- `aura3d help --json` lists every command and flag; `doctor`, `validate`, `render`, `look capture` and `look lint` for checking a scene; `check-deploy` before you ship.
- `installSafetyNet` from `@aura3d/debug`: a `?diag=1` panel, quality switches and black-frame self-heal.

Kit docs: [game kit](https://github.com/auraoneai/aura3d/blob/main/docs/api/game-kit.md), [QA kit](https://github.com/auraoneai/aura3d/blob/main/docs/api/qa-kit.md), [safety net](https://github.com/auraoneai/aura3d/blob/main/docs/api/safety-net.md), [audio synth](https://github.com/auraoneai/aura3d/blob/main/docs/api/audio-synth.md), [model loader](https://github.com/auraoneai/aura3d/blob/main/docs/api/model-loader.md), [CLI asset tools](https://github.com/auraoneai/aura3d/blob/main/docs/api/cli-asset-tools.md), [sculpt](https://github.com/auraoneai/aura3d/blob/main/docs/api/sculpt.md), [quality governor](https://github.com/auraoneai/aura3d/blob/main/docs/api/quality-governor.md).

## If you are an AI agent

Read [`llms.txt`](https://github.com/auraoneai/aura3d/blob/main/llms.txt) first (one screen, the fast path), then [`docs/agents/agent-quickstart.md`](https://github.com/auraoneai/aura3d/blob/main/docs/agents/agent-quickstart.md) and [`docs/agents/claims-and-boundaries.md`](https://github.com/auraoneai/aura3d/blob/main/docs/agents/claims-and-boundaries.md). The index of every agent doc is [`docs/agents/README.md`](https://github.com/auraoneai/aura3d/blob/main/docs/agents/README.md); skills live in [`packages/aura3d-cli/skills/`](https://github.com/auraoneai/aura3d/blob/main/packages/aura3d-cli/skills/). `npx create-aura3d@latest` and `npx @aura3d/cli@latest init --agent all` write the instruction files into your project.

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

All public packages share one version. `@aura3d/engine` is the root of this repository.

| Package | Purpose |
| --- | --- |
| `@aura3d/engine` | Public runtime: `createAuraApp`, `defineStage`, scene nodes, looks, effects, TSL/WGSL compute, game kits, subpaths such as `/game`, `/animation` and `/audio` |
| `@aura3d/cli` | Typed assets, asset search, fal.ai generation, format conversion, motion import, look-dev, `check-deploy`, `init`, `migrate three` |
| `create-aura3d` | Vite project scaffolder with 26 templates, agent skills and `llms.txt` |
| `@aura3d/core`, `@aura3d/math`, `@aura3d/scene` | Lifecycle and deterministic stepping, math, scene graph |
| `@aura3d/rendering` | Render device, WebGPU and WebGL2 backends, RuntimeQualityGovernor (`p95-120`), materials, passes |
| `@aura3d/assets`, `@aura3d/asset-index` | Asset loading and caching; asset search across public sources |
| `@aura3d/animation`, `@aura3d/audio`, `@aura3d/input`, `@aura3d/controls` | Clips, state machines and humanoid retargeting, audio buses, input, camera controls |
| `@aura3d/physics`, `@aura3d/physics-rapier`, `@aura3d/navigation-recast` | Physics, with deferred async Rapier and navigation adapters |
| `@aura3d/ecs`, `@aura3d/scripting` | ECS and behaviour graphs |
| `@aura3d/debug` | Diagnostics and the runtime safety net |
| `@aura3d/product-studio`, `@aura3d/apps`, `@aura3d/workflows`, `@aura3d/react`, `@aura3d/editor-runtime` | Product viewers, app presets, workflows, React host, editor runtime |

## Documentation

- [`docs/index.md`](https://github.com/auraoneai/aura3d/blob/main/docs/index.md): hub for humans and agents
- [`docs/agents/README.md`](https://github.com/auraoneai/aura3d/blob/main/docs/agents/README.md): agent docs index
- [`docs/api/public-api.md`](https://github.com/auraoneai/aura3d/blob/main/docs/api/public-api.md): public API
- [`docs/api/cli-reference.md`](https://github.com/auraoneai/aura3d/blob/main/docs/api/cli-reference.md): every CLI command and flag (generated from `aura3d help --json`)
- [`docs/aura3d-vs-threejs.md`](https://github.com/auraoneai/aura3d/blob/main/docs/aura3d-vs-threejs.md), [`docs/comparisons/threejs-r187-parity`](https://github.com/auraoneai/aura3d/tree/main/docs/comparisons/threejs-r187-parity), and [`evidence/vs-threejs/6.1.3/`](https://github.com/auraoneai/aura3d/tree/main/evidence/vs-threejs/6.1.3): Aura3D 6.1.3 vs Three.js r187 parity and receipts
- [`docs/migration/from-threejs.md`](https://github.com/auraoneai/aura3d/blob/main/docs/migration/from-threejs.md): porting a Three.js project
- Upgrading from an earlier version: [`CHANGELOG.md`](https://github.com/auraoneai/aura3d/blob/main/CHANGELOG.md) · [`docs/migration/6.1.md`](https://github.com/auraoneai/aura3d/blob/main/docs/migration/6.1.md)
- Site: https://aura3d.auraone.ai

## Contributing

Open issues with the prompt, package version, asset source and a screenshot or route-health output. Licensed under MIT.
