# Claims and Boundaries

Version: 6.1.4

Aura3D is an AI-native TypeScript engine for browser games and interactive 3D apps: one `@aura3d/engine` import gives you WebGPU and WebGL2 rendering from the same code (`35/35` Apple Metal-3 WebGPU PASS, `-42%` to `-80%` WebGL2 CPU speedups), `95.5%` Three.js r187 parity (`717/751` full `equivalent`, `0` missing), `341+` TSL/WGSL node names and `tsl.compute`, Unreal-inspired opt-out modern rendering (GTAO, per-pixel SSR, PCSS sun shadows, HDR bloom, ACES filmic grade, instancing-safe WebGPU TAA, rolling `p95-120` quality governor), PBR, IBL, particles, water, sky and weather, transparent async Rapier physics, an animation controller with 8-influence skinning, retargeting and IK, Animation Studio, game kits, typed SHA-256 provenance-checked assets and a CLI that finds, converts, generates and admits them. Use all of it freely.

This page is the quality standard that makes every public statement about that work stand up: how you build, how you label it, and the evidence each claim carries. It absorbs the former anti-hallucination and no-hackjob lists (`anti-hallucination-rules.md` and `no-hackjob-rules.md` now redirect here). Read it after `llms.txt`, before writing examples, routes, templates, README copy or release notes.

**Core standard: every public claim ships with its evidence.** Work still being proven carries the `prototype` or `roadmap` label and names the next proof.

## 1. Claim labels

Pick exactly one per claim.

| Label | Meaning | Evidence required |
| --- | --- | --- |
| `createAuraApp` root safe API | A route imports only public `@aura3d/engine` APIs and mounts through `createAuraApp(...)`. | Build, route-health or diagnostics, typed asset manifest, browser screenshot, a claim-specific pixel or runtime assertion. |
| `production-runtime` | Exists in production-runtime packages, not necessarily in root agent APIs. | Package or browser tests for that package; wording that does not imply root support. |
| `rendering` package | Exists in the lower-level `@aura3d/rendering` package. | Public exports plus renderer unit or browser evidence; package-level wording. |
| CLI asset pipeline | Asset search, add, resolve, convert, normalize, validate, provenance, typegen, thumbnails, deploy checks; paid fal.ai generation (`assets generate`, `animation generate`) and motion retargeting (`animation import`). | CLI output, `aura.assets.json`, generated `src/aura-assets.ts`, license metadata, validation reports. |
| Template-only scaffold | A template is a running starting point; the finished project's claims come from its own evidence. | Template generation smoke test and scaffold wording that matches what the template does. |
| `prototype` | Illustrates direction without release-quality evidence. | The label on the route and docs; no flagship or production wording. |
| `roadmap` | Planned, not implemented or not public. | Future tense and a linked plan. |

Evidence is a pixel or runtime assertion of the claimed behaviour; loading, compiling and a large screenshot are steps toward it. See [rendering-proof-required.md](rendering-proof-required.md) for the evidence each rendering claim needs.

For the [native capability roadmap](../prds/aura3d-native-capability-roadmap.md), a source export, unit test, mock device, parser result or generated declaration establishes only the path it exercises. An installed-package claim also needs the actual packed entrypoint and its consumer test. A rendering or interaction claim needs the matching browser result and pixels or runtime assertion; a physical-device claim needs its own device result. Record backend, browser, hardware or software renderer, feature flags, fixture and artifact identity with the evidence. A receipt from an earlier candidate remains historical evidence and does not certify a changed implementation, fixture or package. Record untested combinations as `unverified` and use the `prototype` or `roadmap` public claim label as applicable. An available source-completion record is not a browser, device or release receipt.

## 2. Never invent (anti-hallucination)

- **APIs.** Use only public exports in `docs/agents/api-surface.md` and the root imports shown in `llms.txt`. Check a name exists (`rg` the export list or let `tsc` fail) before teaching it.
- **Assets.** Never invent paths, ids, URLs or GLB names, and never paste a remembered CDN URL (a remembered URL is hallucinated provenance). Add a file with `npx @aura3d/cli@latest assets add ./assets/model.glb --name model`, read `src/aura-assets.ts`, and use `model(assets.model)`. For a named real-world object, run `assets search "<object>"` then `assets resolve "<object>" --name <name>`; pick an auto-pullable candidate (CC0 or CC-BY, verified, direct download). Do not fall back to a primitive or an invented URL.
- **Forbidden forms:** `model("robot")`, `model("/assets/x.glb")`, `model("https://...")`, `unsafeModelUrl(...)` in release-facing code.
- **three.js.** No `import * as THREE`, no `three` or `three/examples/...` imports, no `new GLTFLoader()`, no hand-wired scene, renderer, camera loop, loader or controls. `createAuraApp(...)` owns the renderer, scene graph, camera and loop. If the task is explicitly about renderer internals or migration, label it internal and do not use it as root proof.
- **Physics.** Do not import `PhysicsWorld`, `Shape` or `PhysicsDebugAdapter` from `@aura3d/engine`; use the root `physics` namespace (`physics.world`, `physics.worldAsync`, `preloadPhysics`, `physics.box`, `physics.sphere`, `physics.step`, `physics.worldFromScene`, `physics.debugNodes`).
- **Kits before custom systems.** Start from the matching `sceneKits.*`, `prefabs.*` or `game.*` helper (mini golf, charts, city, product, humanoid, particles, racket sports) and make only prompt-required edits.
- **Product identity.** Aura3D is a complete AI-native engine for browser games and interactive 3D apps: a TypeScript/JavaScript engine API, an asset CLI with built-in AI generation (`assets generate`, `animation generate`), Animation Studio, templates, game kits, diagnostics and a deploy checker, designed for coding agents. Generation runs in the CLI at build time; scenes load admitted, typed assets.
- **Honest ecosystem framing.** Position Aura3D clearly beyond Three.js and bridging toward an Unreal/Unity-style complete engine experience for the open web — while explicitly noting it is complementary to offline Blender Cycles (our PBR ground-truth reference) and does **not** claim native C++ Unreal Nanite or Lumen hardware ray tracing.
- **Naming.** New files, docs, routes, packages, tests and APIs are named for what they do, not for release numbers (`v2`, `v3`, `v4`). Do not revive legacy provider runtimes or legacy scene IR in new examples.
- **Done.** Do not say a route, feature or performance comparison works until the finite build, test or check command passes with all evidence inputs present.

## 3. No hackjobs

The right response to a bad screenshot is root-cause work, not a route-local illusion.

Do not ship or present examples that rely on:

- CSS, DOM or canvas stand-ins for particles, bloom, trails, labels, lighting, scanlines, shadows or 3D effects (DOM is fine for HUD, menus and debug panels);
- primitives as the main character, vehicle, product, world, track, weapon or hero object for a named real-world or game prompt;
- autoplay or deterministic replay as a substitute for player input (every game ships `?autoplay=1` as a hands-free demo and QA mode, but the default route stays player-controlled);
- route-local scale, camera or gameplay math that contradicts the public API docs;
- a blanket `qualityRebuild` pin or post-processing disabled for everyone to hide a GPU fault (ship `installSafetyNet` instead);
- stale route-health, README or launch evidence that names assets or claims the source no longer uses.

When a screenshot is tiny, cropped, blank, floating, primitive-heavy or unplayable:

1. Classify it: renderer or material gap, asset quality or provenance gap, scale or camera gap, effects gap, game-runtime gap, docs or claim gap, unknown.
2. Map it to exact source files and the public API boundary.
3. Prove the fix in a root-only validation app or test before touching showcase presentation.
4. Update docs and route evidence after the proof passes.

Swapping GLBs, repainting primitives or changing a look preset without a recapture and re-judge is the same hack.

## 4. What the root API claims

Root `createAuraApp` covers: typed GLB/glTF via `model(assets.name)`; scene composition with the public helpers (`scene`, `camera`, `lights`, `material`, `effects`, `prefabs`, `sceneKits`, `primitives`, `group`, `timeline`, `interactions`, `physics`, `labels`, `environments`, `game`, `games`, `particles`, `instances`, `distanceLod`, `text3D`, `geometry`, `looks`, `defineStage`, `definePromptPlan`, `promptPlanToScene` and the rest of the root surface, when exported and tested); one `createAuraApp(...)` mount per route; runtime node mutation; diagnostics, evidence helpers, screenshots and deploy checks that were actually run and attached.

These root claims go public with a root-only browser capture of the exact result: renderer-quality comparisons with another engine ("Three.js-quality"); full PBR parity; HDR, IBL, PMREM filtering, tone mapping or shadow quality; any effect without a receipt (GTAO, per-pixel SSR `ssrMaterialGuides`, PCSS contact-hardening shadows, HDR bloom, ACES colour grade, vignette, depth of field and instancing-safe native single-sample WebGPU TAA have receipts as noted below); native WebGPU or compute; skinned animation or morphs beyond the receipts below; finished-game quality for a character, racing, platformer or falling-block kit; collision beyond box, sphere and capsule bodies against static and dynamic bodies.

### Bounded evidence by area

Each receipt covers the named behaviours. To claim more, add a receipt for it.

| Area | Receipt | Needs its own receipt |
| --- | --- | --- |
| Custom shaders & TSL | `docs/rendering/portable-custom-materials.md` (`PortableShaderMaterial`, paired GLSL/WGSL), `docs/api/parity-tsl-webgpu.md` (`341+` `tsl.*` names, `tsl.compute` indirect dispatch, `NodeLoader`/`NodeMaterialLoader`/`NodeObjectLoader` + `uv3`), `#include <a3d_ssr>` | Unverified custom shader dialects outside the tested GLSL/WGSL/TSL surface |
| PBR/glTF & loaders | `docs/rendering/pbr-gltf-correctness.md`, `docs/comparisons/threejs-r187-parity/matrix.csv` (`717/751` = `95.47%` `equivalent`, `0` missing across `798` rows; deformable `material.distance()`/`normal()`, `KHR_materials_transmission`/`_volume`/`_dispersion`/`_variants`, `MSFT_lod`, `ObjectLoader`/`toJSON` `SkinnedMesh`, `MaterialLoader`, `CallbackLoader`/`LoadingManager`, `AMF`/`VRML`/`Collada`/`FBX`/`LWO`/`USD`/`UltraHDR`) | The `34` rows marked `weaker` in `threejs-r187-parity/matrix.csv` |
| Lighting, environment | `docs/rendering/lighting-environment-color.md` (`HemisphereLight`, typed `LightShadow`, PCSS sun shadow, `ShadowMapViewer`, HDR/IBL, PMREM, cube-camera probes, background, colour workloads) | General ray-traced contact shadows or untested third-party HDR edge cases |
| Geometry | `docs/rendering/geometry-instancing-lod-text.md` (native lit instancing, `7`-draw 10k-instance WebGPU forest batching, `BatchedMesh`, `MeshletGeometryUtils` LOD proxy + backface cones + WebGL2 execution, RTL/TB & self-crossing `TextGeometry`, distance LOD with hysteresis, custom indexed geometry, CPU frustum culling, static bounds BVH) | GPU hardware occlusion queries. DOM labels are UI, never 3D text |
| Animation | `docs/rendering/animation.md` (root typed-GLB skinned playback, 8-influence `JOINTS_1`/`WEIGHTS_1` skinning, skinned `MSFT_lod`, named clips, named morph targets, subject-region pixels); `docs/api/animation-root.md` with receipts `animation-layers`, `animation-root-motion`, `animation-retargeting`, `animation-two-bone-ik` | Full-body IK beyond two-bone/CCD, retargeting beyond fixture rigs |
| Controls, XR | `docs/rendering/controls-picking-xr-context.md` (shared `Controls` base: orbit, arcball, drag, trackball, fly, first-person, pointer lock; picking, gizmo; simulated WebXR sessions + `OculusHandPointerModel` ray mesh & triangle raycasting; app-owned context-loss pause and remount) | Physical XR headset (`C1`), transparent recovery of every external GPU resource |
| Physics | `docs/concepts/physics.md` collision matrix with receipt `physics-root-collision`; transparent async browser Rapier (`physics.worldAsync()`, `preloadPhysics()`); `@aura3d/physics` native backend at package level | Mesh and heightfield colliders, joints and vehicles as root claims without route evidence; anything from a `cannon-es` route |
| Effects & defaults | `docs/agents/effects-and-scene-kits.md`, `docs/api/parity-postprocessing.md`, `marketing/public/previews/hero-split-50-50.webp` (Unreal-inspired opt-out GTAO, per-pixel `ssrMaterialGuides`, PCSS, HDR bloom, ACES filmic grade, vignette, instancing-safe native WebGPU TAA, rolling `p95-120` governor) | Physical-GPU qualification on unmeasured external hardware cells (`windows-integrated`, `windows-discrete`, physical mobile GPUs) |
| Scene kits | `docs/agents/effects-and-scene-kits.md` with a receipt for nine kits (two frames each; animated kits change between them) plus `materialLab` | That a kit is a finished product: its art direction, rules and assets stay yours |
| Performance, loads & bundle | `6.1.4` receipts: `34.84 KB gz` (`0 B` WASM) minimal startup vs `129.08 KB gz`, Apple M4 Max Metal WebGL2 CPU `-48%` to `-68%`, SwiftShader `5×` baseline / `2×` skinned / winning game-loop, `35/35` Apple Metal-3 WebGPU PASS (`0` errors, `0` steady-frame GPU allocations), `-80%` to `-87%` cold JS reduction + `817.45 MiB` asset compression | Unmeasured external hardware cells (`windows-integrated`, `windows-discrete`, physical Android/iOS), full Cycles `B01–B10` beyond OptiX L4 `B02`/`B03`, encrypted `W6`, `W9` external survey |
| Agent verify loop | `docs/agents/verify-loop.md` (`aura3d verify` report schema `aura3d.verify/1`; 10 seeded broken scenes; unit tests with a mocked driver; real-Chrome reports in `tests/reports/agent-loop/` for the machine and Chrome build they record; one n=1 subject repair run) | Unmeasured lint hit rates across unseen repos; scene aesthetics beyond black/flat/texture-poor/frozen frame checks |

**Comparing with three.js (6.1.4 vs `three@0.187.0` / `r187`).** Three.js is a rendering library; Aura3D `6.1.4` is a complete AI-native TypeScript 3D engine at `95.5%` full equivalent parity with Three.js `r187` (`798/798` capabilities audited — **`717 / 751` `equivalent` (`95.47%`), `0` `missing`**, `34` documented `weaker`, `47` `n/a`; `+23` closures in `6.1.4`; `341+` TSL/WGSL node names; `0` silent no-ops) and ahead on out-of-the-box visual quality, minimal startup bundle, WebGL2 CPU speed, WebGPU stability, game load speed, scope, and code size. All comparisons use repository-locked **`three@0.187.0`** (`r187`):

- **Verified 6.1.4 wins (always cite exact scope & receipt):**
  - **Minimal startup bundle (`W3`/`W4`):** `34.84 KB gz` (`35,674 B`, `0 B` WASM, `5` chunks / `6` requests) vs Three.js r187 `129.08 KB gz` — **`3.70×` smaller** (`effects: false` bare direct kernel).
  - **Apple M4 Max Metal WebGL2 CPU (`-48%` to `-68%`):** `baseline` `0.30 → 0.10 ms (-67%)`, `game-loop` `1.3–1.7 → 0.5–0.6 ms (-63%)`, `skinned-character` `3.7–3.8 → 1.2 ms (-68%, GL calls 338 → 180)`, `pbr-viewer` `1.5–1.6 → 0.6 ms (-61%)`, `forest` `1.2–1.5 → 0.7–1.0 ms (-48%)`, `shader-water` `0.70 → 0.30 ms (-57%, totalMs 0.7 ms beats Three.js 0.9–1.0 ms)`.
  - **SwiftShader Software WebGL2:** `baseline` `P2` `0.5–0.6 → 0.1–0.2 ms` (`totalMs` `1.1 ms` vs Three.js `5.7–7.0 ms` = **`5×` faster**), `game-loop` `totalMs` `12.6–13.3 ms` (**beats Three.js `13.3–13.9 ms`**), `skinned-character` `totalMs` `36.3–37.3 ms` vs Three.js `76.4–96.0 ms` (**`2×` faster**).
  - **Apple Metal-3 WebGPU (`35/35` PASS):** 100% pass rate, `0` console errors, `0` steady-frame GPU allocations, instancing-safe WebGPU TAA, `shader-water` `0.50 ms` (`2.0×` faster than Three.js MSAA `1.0 ms`), `pbr-viewer` `1.30 ms` (vs `1.6 ms`), `forest` (10,000 instances) `2.20 ms` in `7` draws.
  - **Sub-second game & example loads:** Cold startup JS gzip **`-80%` to `-87%`** (`relay-workcell` `160.0 KB gz` / `847 ms` cold, `vesper-gt` `211.3 KB gz`, `ember-courier` `350.8 KB gz` / `4.6 KB` warm, `showcase-ramayan` `378.7 KB gz` / `9.3s → 3.7s`), **`817.45 MiB` (`-77.72%`)** binary savings (`316/316` heavy GLBs `950.2 → 234.2 MiB`, studio HDRI `1.44 MiB → 198.2 KiB`), `82` hero preloads, immutable CDN caching.
  - **Visual quality, code & AI ergonomics (`W5`/`W7`/`M1`):** Matched 50/50 split (`hero-split-50-50.webp` + interactive slider on `/`), `<= 0.5×` LOC (`10` vs `38` lines product; `24` lines / `1` import PBR viewer), Unreal-inspired opt-out defaults ON, Animation Studio, `llms.txt` + `14` skills, and `aura3d migrate three` (`149` exact, `96` approx, `14` none, `0` pending).
- **Mandatory open-boundary disclosures (never omit in head-to-head copy):**
  - Full-engine workspace bundles loading subsystems beyond the minimal cube entrypoint are larger than the `34.84 KB gz` bare direct kernel.
  - Aura3D does not claim native C++ Unreal Nanite or Lumen hardware ray tracing, and remains complementary to offline Blender Cycles path tracing.
  - External cells not yet measured on this host remain explicitly open: `windows-integrated`, `windows-discrete`, physical Android/iOS devices, physical XR headset (`C1`), full 10-scene sharded Cycles `B01–B10` offline scoring beyond OptiX L4 `B02`/`B03` convergence, encrypted `W6` blind corpus, and `W9` 100-participant external survey.

### Render path, exposure, options and instancing

What each of these does, and how to describe it.

- **Render path & universal opt-out defaults.** `createAuraApp` enables opt-out modern rendering (GTAO, per-pixel `ssrMaterialGuides`, PCSS sun shadows, HDR bloom, ACES filmic grade + vignette, instancing-safe native WebGPU TAA, rolling `p95-120` governor) on capable tiers; passing `effects: false` (or `quality: "safe-basic"`) with `environments.none()` and `material.basic()` routes directly to the bare `1`-draw, `0`-FBO WebGL2 direct kernel (`34.84 KB gz` minimal startup). `app.diagnostics().renderPath` and `app.diagnostics().visualDefaults` report which path and defaults ran. `preserveDrawingBuffer` is off unless in capture or QA mode (`?capture=1`, `?qa=1`).
- **Exposure.** A scene with authored lights and no `environments.*` node does not add an implicit fill. Calibration is checked against Three.js (`Q1`: skinned-character exposure luma `141.9 vs 141.9`, `0%` delta on Apple M4 Max Metal WebGL2).
- **Ignored options (`D3`/`W8`).** `0` silent no-ops; any unknown or inactive key emits `OPTION_IGNORED` (or throws in strict mode). Do not write an option into an example unless it takes effect.
- **Instancing.** `setInstanceTransforms(typedArray)` is the per-frame update path. On Apple M4 Max Metal WebGPU, the 10,000-instance `forest` scene batches into **`7` draws** at `2.20 ms` (down from `286` draws), and instanced WebGPU TAA renders cleanly without corruption. Dense shadow-casting instanced builtin primitives (1,024+ instances) can opt out of the coarser shadow stand-in with `shadowproxy=off`.
- **Codemod (`M1`).** `aura3d migrate three` ports Three.js files to Aura3D's API: **`149` exact, `96` approximate, `14` none, `0` pending** mappings. Describe it as a porting tool, not a runtime shim.
- **Speed and GPUs.** Always pair every timing number with its exact backend and hardware (`Apple M4 Max Metal WebGPU`, `Apple M4 Max Metal WebGL2`, or `SwiftShader software WebGL2`). Frame-rate claims for Windows or physical mobile GPUs require runs on those devices.

## 5. Assets, primitives, DOM

- **Provenance.** Primary assets appear in `aura.assets.json` and generated `src/aura-assets.ts`, with durable source page, download URL, license name and URL, author, acquisition time, hash and typed key. Temp paths (`/var/folders/.../aura3d-resolve-*`) are not provenance unless the asset is marked local-only and excluded from public claims.
- **Primitives** are allowed for set dressing, collision guides and debug markers, HUD anchors, local prototypes and labelled abstract visualization. A primitive-only public showcase must be labelled abstract or blocked.
- **DOM and CSS** may provide UI, controls, menus, HUD text and debug panels. They are not scene geometry, particles, bloom, shadows or renderer evidence. If a route claims Aura3D particles, changing the controls must change rendered pixels and runtime telemetry, not just DOM nodes.

## 6. Games, ports and the production bridge

A public game route proves: input visibly changes state; an objective, score or fail, reset and progression loop; automated tests for movement, restart and at least one win, fail, score or completion mechanic; typed primary assets unless explicitly abstract; route-health that names primary assets, primitive count, renderer mode and claims.

Reusable and public: the game kit (`@aura3d/engine/game`: HUD, touch, session, juice, game sound), the QA kit, the audio synth kit and `game.racketSports()`. Root `createGame` throws `AuraGameMigrationError` (`CREATE_GAME_ROOT_UNAVAILABLE_V1`); import `createGame` from `@aura3d/engine/game`. Opponent behavior, level layout, art and challenge scoring are per game; the reusable layer is the root-tested `game.*` genre kits ([genre-kits.md](genre-kits.md)).

The production bridge selects GLB/glTF model nodes classified as typed manifest assets. Hash metadata is required for that classification; remote URLs also need the durable manifest provenance recognized by the bridge. Raw unsafe URLs and inline models without hash metadata are not admitted. After deploying, request every asset URL and expect 200.

Ports and rebuilds add three limits:

- **"Same simulation"** needs a recorded reference and a replay test with a stated tolerance (bit for bit, or 1e-6) and the game build that produced the reference.
- **"Looks the same"** needs matched-state frames and metrics (luma and RGB JSD, edge-density ratio, mean luma delta). A blind model judge is a model's opinion, reported as identification accuracy against 50% chance with trial count and seed; it is never "pixel parity" and never a human review.
- **"Works on GPUs"** needs a real-device run. Software GL (SwiftShader) evidence is labelled "software GL" and proves correctness, CPU path efficiency, and draw-call counts only.

## 7. Checklist before calling anything ready

- [ ] No raw string model ids, raw `.glb`/`.gltf` URLs or `unsafeModelUrl(...)` in public examples.
- [ ] No `three`, `three/examples/...` or `GLTFLoader` imports.
- [ ] No DOM/CSS particles in a route that claims Aura3D particles.
- [ ] No primitive-only primary subject unless labelled abstract.
- [ ] Primary assets are in `aura.assets.json` and `src/aura-assets.ts` with durable provenance.
- [ ] Desktop and mobile screenshots show the subject readable at first load.
- [ ] Games prove movement, reset, objective and score or fail.
- [ ] Animation claims show the animated subject changing in subject-region pixels.
- [ ] WebGPU claims include adapter, backend, dispatch, rendering and pixels.
- [ ] Route-health declares assets, fallback status, primitive count, backend, screenshots and claims, and matches source.
- [ ] Wording matches detected capability. If a required command does not exist, the work is `blocked` or `prototype`; never weaken the check.

## 8. Short claims

Lead with these; each is backed by the repository and its `6.1.4` receipts:

- Aura3D `6.1.4` is an AI-native TypeScript engine for browser games and interactive 3D apps at `95.5%` full equivalent parity with Three.js `r187` (`717/751` equivalent capabilities, `0` missing across `798` audited rows, `+23` new closures), with `341+` TSL/WGSL node names and `0` silent no-ops (`W8`).
- Minimal startup bundle (`effects: false` direct path): `34.84 KB gz` (`35,674 B`, `0 B` WASM, `5` chunks / `6` requests) vs Three.js r187 `129.08 KB gz` — **`3.70×` smaller**.
- WebGL2 CPU speedups (`-42%` to `-80%`): M4 Max Metal WebGL2 `baseline` `0.10 ms`, `game-loop` `0.5–0.6 ms`, `skinned-character` `1.2 ms` (GL calls `338 → 180`), `shader-water` `0.7 ms` total (beats Three.js `0.9–1.0 ms`); SwiftShader `5×` faster baseline, `2×` faster skinned-character, beating game-loop.
- Real Apple Metal-3 WebGPU: `35/35` Playwright checks PASS (100%), `0` console errors, `0` steady-frame GPU allocations, instancing-safe WebGPU TAA.
- Sub-second game & example loading: `-80%` to `-87%` cold JS reduction (`160–379 KB gz`) + `817.45 MiB` (`-77.72%`) binary asset compression across `316/316` heavy GLBs and studio HDRIs + `82` hero preloads + immutable CDN caching.
- Unreal-inspired opt-out modern rendering ON by default: GTAO, per-pixel SSR (`#include <a3d_ssr>`), PCSS shadows, HDR bloom, ACES filmic grade, instancing-safe WebGPU TAA, rolling `p95-120` governor, glass transmission/volume/dispersion, decals, `MSFT_lod`, and transparent async Rapier (`physics.worldAsync()`).
- `<= 0.5×` LOC across benchmark pairs (`10` vs `38` lines product; `24` lines / `1` import vs `49` lines / `8` imports PBR viewer), `definePromptPlan`, Animation Studio, `llms.txt` + `14` skills, plus `aura3d migrate three` (`149` exact, `96` approx, `14` none, `0` pending).
- `assets generate` creates lifelike, rigged models and `animation generate` / `animation import` create or retarget motion, admitted as typed SHA-256 assets with provenance.
- A screenshot proves only what is visible in that screenshot. An `assets preview` sheet or an `assets thumbnail` PNG is a CPU base-colour preview in the bind pose, never a render or GPU evidence.
- `assets convert` brings FBX, OBJ, DAE, USD, PLY, STL, 3MF, VOX and BVH into the typed pipeline and prints every importer loss as a diagnostic; cite those with the converted asset.

Phrases that need their specific evidence first: "matches production renderer quality" (without root pixel proof); "WebGPU particle lab" (without native adapter, backend, dispatch, pixels); "skinned character animation" (without pixel-backed pose change); "playable kit" (without root exports and input tests); "real-time simulation" (when telemetry is disconnected from scene state); "asset-backed" (when the subject is primitives or raw URLs); "pixel parity" or "indistinguishable" (from histograms and a model judge); "runs on every GPU" (from a single-host or software run); "fixed on Windows/mobile hardware" (without a run on those devices); "same as the original" (without a reference and a replay test).

Compare with Three.js `r187` using committed single-release receipts in `docs/comparisons/threejs-r187-parity/matrix.csv` and `evidence/vs-threejs/` — always naming exact backend/hardware scope and keeping unmeasured external hardware/survey cells transparently labelled open.
