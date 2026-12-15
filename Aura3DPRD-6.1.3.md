# Aura3D 6.1.3 — Full Three.js r187 Parity, Competitive Ambition & Universal Opt-Out Advanced Features — AI-Agent Handoff PRD

> **Execution Policy:** Authorized for immediate autonomous product code implementation (`CODE_COMPLETE_GO`).
> **Blueprint Discipline:** Treat this PRD as a read-only engineering blueprint during execution—do not commit status-table churn or add new checkboxes/work packages mid-run (frozen denominator).

---

## 1. Executive Summary & Autonomous Decisions

### 1.1 Objective
Close every remaining engineering, performance, bundle-size, stability, showcase-game, inventory-closure, visual-reference, hardware-qualification, and release-evidence gap from the shipped **`6.1.2`** baseline (`origin/main` `0d1e03e04`, tag `v6.1.2`) so that **`Aura3D 6.1.3`** satisfies **100%** of:
1. [Aura3DPRD-6.1.md](Aura3DPRD-6.1.md) (`WP00–WP24`),
2. [docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md](docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md) (all 16 required targets `T1, P1–P7, Q1–Q2, D1–D3, C1, M1, E1` + all 7 `6.1 production` gates + all 798 Three.js `r187` identities), and
3. [docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION-AMBITION.md](docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION-AMBITION.md) (`W1–W12`, `B01–B10`, `F1–F8`),
while enforcing **Universal Opt-Out Activation** across all 6.0, 6.1, and 6.1.3 advanced rendering/runtime features so every Aura3D app and all 37 showcase games ship with the full advanced feature set ON by default rather than gated behind opt-in flags or per-game opt-out workarounds.

### 1.2 Exact Baseline Scorecard (`6.1.0` -> `6.1.2` `0d1e03e04` vs Target `6.1.3`)

| Dimension | Shipped in `6.1.0`–`6.1.2` (`0d1e03e04`) | Remaining Gap to Close in `6.1.3` | Owner |
| :--- | :--- | :--- | :--- |
| **Release & Live Site** | `25/25` npm packages live at `6.1.2`; `@aura3d/showcase-engine` pinned to `6.1.2`; `aura3d.auraone.ai` + `veer.auraone.ai` live (`HTTP 200`); `46/46` shipped receipts pass | Single-SHA (`E1`) immutable `6.1.3` candidate qualification + `xr` promoted (`47/47` receipts) + npm/GitHub/Cloudflare Pages rollout | `WP-11` |
| **Software-GL `P2` & `T1`** | `P1` (`2.5 ms` PASS), `P3–P6`, `Q1`, `D1–D3`, `M1` PASS; `6.1.2` shipped contact-shadow/batching/physics-bounds CPU fixes | `P2` `0.8–1.1 ms` vs `<= 0.5 ms`; `T1` `82/125` favoring Three.js vs `<= 30`; `frame-cost.spec.ts:389` drew `21` draws vs `1` on `cube&quality=auto` | `WP-1` |
| **Real-GPU T4 `P7` & `W1`/`W2`** | 5/5 P7 scenes render cleanly on NVIDIA Tesla T4 with matched scene setup | Aura slower on all 5 T4 scenes due to main-thread CPU overhead: `pbr-viewer` `7.0/3.5` (CPU `3.1/0.4`), `forest` `27.1/8.7` (CPU `19.8/0.5`), `skinned-character` `8.7/2.0` (CPU `5.4/0.3`), `game-loop` `6.1/2.2` (CPU `3.7/0.2`), `shader-water` `4.3/3.6` (CPU `1.8/0.2`) ms | `WP-1`, `WP-2` |
| **WP04 Bundle Size (`download`, `W3`, `W4`)** | Lean dynamic splits exist for some modules; `r187-esbuild` & `r187-accounting.ts` harness live | `cube` emits `279` chunks / `3,000.5 KB` total gzip (`~1,486 KB` startup) vs Three.js `1` chunk / `129.1 KB` gzip (`<= 258.2 KB` 2x floor, `<= 129.1 KB` `W3`, `<= 8` reqs, `0` WASM) | `WP-3` |
| **Route Stability (`F8`), XR & Harness Bugs** | Lens-flare WebGPU sprite fixed in `6.1.1`; Cross Hop flipbook & Vault Breakers evidence fixed in `6.1.2`; XR stereo eye rendering + `lobes.ts` pass | `Live resource growth` on 7 WebGPU / 2 WebGL2 routes (`aura-diamond-3d`, `bank-shot`, `bunker-zero`, `cross-hop`, `silt-and-signal-port`, `slingshot-siege`); `aura-slam` `PRD07_RENDERER_MOUNT_REVOKED`; `xr-stereo-presentation.spec.ts:332` `simulationTicks` `1` vs `2`; T4 bench `Q2` `5` `favicon.ico` 404s; `collectW1` misses `parsed.env.renderer` | `WP-4` |
| **Universal Opt-Out Advanced Features** | 6.0 defaults (GTAO, SSR, PCSS, bloom, grade, transmission, decals, LOD) are opt-out | `runtimeQualityPolicy: "p95-120"`, native WebGPU TAA, custom-shader `#include <a3d_ssr>`, and async Rapier boot are still **opt-in**; `apps/showcase-ramayan` opted OUT of SSR/contact-hardening (`07987ec4b`); `Thermal Drift` (~78%), `Craterline GP` (85–89%), `Slingshot Siege` (87–94%) lag `5.9.1` | `WP-5`, `WP-6` |
| **798-Row Parity Inventory (`WP00`)** | `docs/comparisons/threejs-r187-parity/matrix.csv` exists (`333` equivalent / `347` weaker / `71` missing / `47` NA) | Zero-unresolved single-SHA installed-candidate closure ledger via `build-closure.mjs` + `coverage.mjs` across all 798 identities + children | `WP-7` |
| **`6.1 production` Gates (`production.mjs`)** | Evaluator + content-addressed `verifiedProduction` verifier implemented | All 7 targets currently `NO-DATA`: `mount <= 500 ms`, `resources {0,0,1,2}`, `forest <= 8 draws`, `allocation <= 2x`, `download <= 2x`, `scale` curves, `devices[8]` | `WP-1..3`, `WP-10`, `WP-11` |
| **Visual Fidelity (`B01–B10`, `W10`)** | `run-b-visuals.mjs`, `visual/score.mjs`, `visual/validate.mjs`, B01–B10 fixtures implemented | Independent offline converged path-traced references (`--reference-exe` / `--reference-dir`) not yet generated; `B01–B10` & `W10` unscored | `WP-8` |
| **Agent Trials & Batteries (`W6`, `W7`, `W8`, `W11`)** | `agent-trials/*` and `run-w-ambition.mjs` harnesses implemented | `W6` (100 held-out tasks via Kiro Prism) and `W7` (isolated packed comparator) not yet executed on candidate | `WP-9` |
| **Physical Hardware (`devices[8]`, `C1`, `W12`) & Human Survey (`W9`)** | NVIDIA Tesla T4 & Daytona Apple M4 Pro Metal verified for subset | 7 non-XR physical device cells (`apple-silicon`, `windows-integrated`, `windows-discrete`, `android-adreno`, `android-mali`, `iphone-safari`, `ipad-safari`), physical `xr-headset` (`C1` `xr` -> `shipped`), `W12` cross-device ΔE, and `W9` (`>=100`-participant blind survey) unmeasured | `WP-10` |

### 1.3 Autonomous Decisions Resolved from Codebase & Live Instructions
1. **Target Release Version (`6.1.3`):** The live npm registry (`@aura3d/*@latest`), GitHub tag (`v6.1.2`), and production site (`https://aura3d.auraone.ai`) are at `6.1.2` (`origin/main` `0d1e03e04`). Executing agents MUST branch/start from `origin/main` (`>= 0d1e03e04`) and target **`6.1.3`** across all 25 workspace packages, templates, `@aura3d/showcase-engine`, marketing JSON-LD/HTML, and release artifacts.
2. **Universal Opt-Out Policy for All Advanced Features (Never Opt-In):**
   - Every advanced capability introduced in 6.0, 6.1, and 6.1.3 is **ON by default (opt-out)** whenever `createAuraApp` or `createGame` mounts with default `effects` and `quality: "auto"`:
     - **6.0 visual stack stays ON by default:** GTAO, roughness-aware SSR, contact-hardening (PCSS) sun shadows, HDR bloom, filmic grade + vignette, physical transmission/volume/dispersion, runtime decals, glTF `MSFT_lod` chains.
     - **`runtimeQualityPolicy: "p95-120"` becomes the default** for `quality: "auto"` (opt-out via `renderer: { runtimeQualityPolicy: "legacy" }` or `governor: false`), with floor scale tunable down to `0.70` only under sustained GPU-fill overrun while keeping all visual effects active.
     - **Native WebGPU TAA becomes ON by default** on eligible single-sample WebGPU frames at `quality: "auto" | "high" | "ultra"` (opt-out via `effects: { antiAlias: false }` or explicit `mode: "fxaa" | "msaa"`), automatically skipped where ineligible (`msaa > 1` or `cpu-deterministic`).
     - **Per-pixel SSR material guides (`a3d.ssrMaterialGuides`) are ON by default**, and **all custom-shader showcase games receive `#include <a3d_ssr>`** rather than bypassing SSR.
     - **Zero showcase-game opt-out hacks:** Revert `apps/showcase-ramayan/src/main.ts` (`07987ec4b`) SSR/contact-hardening opt-out and fix the underlying WebGPU/Dawn command-submission and GPU-fill bottlenecks so `Ramayan`, `Thermal Drift`, `Craterline GP`, and `Slingshot Siege` all achieve `>= 95%` of `5.9.1` FPS **with 100% of advanced features ON**.
   - **Clean Bare-Path Opt-Out Preserved for Minimal Apps & Benchmarks:** Passing explicit `effects: false` (or `quality: "safe-basic"`) with `environments.none()` and `material.basic()` routes straight to the zero-overhead **Minimal WebGL2 Direct-Path Boot Kernel** (`0` FBOs, `0` RBs, `1` program, `2` shaders, `0` post passes, `0` embedded HDRIs, `<= 129.1 KB` gzip, `<= 8` HTTP requests), ensuring zero conflict between universal opt-out richness for games and Three.js-beating lean footprint/latency for minimal apps.
3. **Retained Dirty-Bit Rendering & Static-Instance Caching:** To close the `0.9–19.8 ms` main-thread CPU gap against Three.js (`0.1–0.5 ms`), both WebGL2 and WebGPU backends adopt a retained per-scene draw list (`RetainedSceneDrawList`) keyed by monotonic mutation epochs (`topologyEpoch`, `transformEpoch`, `materialEpoch`, `lightEpoch`, `cameraEpoch`) and immutable GPU buffers for static `instances.*` nodes (`StaticInstanceBatch`), eliminating per-frame node flattening, string hashing, uniform-object allocation, and instance-matrix rebuilding when only the camera or dynamic actors move.
4. **Minimal WebGL2 Direct-Path Boot Kernel for `WP04` / `W3` / `W4`:** `createAuraApp` (`packages/engine/src/agent-api/app/createAuraApp.ts`) MUST NOT statically import `legacyPhysicsWorldAccess` (`@aura3d/physics-rapier`), `navigation-recast`, `WebGPUDevice`, `softboxEmbedded`, `neutralEmbeddedLoader`, full v2 post stages, glTF decoders, audio, XR, or devtools. A lean core boot path (`createDirectWebGL2CubeKernel`) handles basic WebGL2 `effects: false` scenes in **`<= 129.1 KB` gzip** (`<= 258.2 KB` 2x floor, `<= 8` requests, `0` WASM), while every advanced capability dynamically imports its subsystem chunk on first use AND package `sideEffects` declarations are tightened so tree-shaken consumers pay zero unreferenced chunk bytes.
5. **Independent Offline Path-Traced Reference Automation (`W10`):** Build an executable **Blender Cycles** `--reference-exe` adapter (`tools/bench-vs-threejs/visual/cycles-reference.mjs` + `cycles_render.py`) running headless on an ephemeral GCP L4/T4 GPU VM (completely independent `generatorSha256` from both Aura3D and Three.js) rendering 60-frame sequences with progressive `512 -> 1024 -> 2048` spp convergence (`< 0.5%` ROI mean delta across two consecutive doublings) for `B01–B10`.
6. **Hardware Matrix (`devices[8]`, `C1`, `W12`) & Blind Survey (`W9`) Execution:** Execute non-XR desktop/mobile physical cells via real hardware hosts (Daytona Apple Silicon M4 Pro Metal, ephemeral cloud/dedicated Windows Intel/AMD iGPU + NVIDIA/AMD dGPU, real Android Adreno + Mali and iPhone/iPad Safari via BrowserStack Automate / AWS Device Farm real-device APIs), capture real `immersive-vr` 2-eye receipts on physical Meta Quest 3 / Vision Pro to promote `xr` from `experimental` to `shipped`, and execute `W9` via Prolific/Respondent APIs (`>=100` label-free judgments per scene, clustered bootstrap + Holm `0.05`). Zero simulated or fabricated hardware/survey records are permitted.
7. **Single-SHA Candidate Qualification (`E1`):** Every benchmark, GPU capture, closure ledger, bundle report, receipt, and claim-ledger file for `6.1.3` MUST be collected against **one immutable git commit SHA** (`git rev-parse HEAD`) with identical `lockfileSha256` and `tarballSetSha256`, eliminating the `E1` stale-SHA mismatch seen in `6.1.0`.

---

## 2. Current Codebase State & System Architecture

### 2.1 Authoritative Starting Point
- **Canonical Baseline:** `origin/main` commit `0d1e03e04` (`v6.1.2` published across all 25 npm packages, GitHub release `v6.1.2`, and live Cloudflare Pages `https://aura3d.auraone.ai` + `https://veer.auraone.ai`).
- **Already Completed Between `6.1.0` and `6.1.2` (Preserve, Do Not Regress):**
  - `@aura3d/showcase-engine` bumped to `npm:@aura3d/engine@6.1.2` (`2784f98e5`).
  - WebGPU billboard sprite program registered when lens flares load (`ee3faf573`).
  - Contact-mask depth off-screen/sub-pixel culling & 60-frame clean texture-proof reuse (`Prd02ContactShadowsContributor.ts`, `ForwardPass.ts`, `DepthPass.ts`).
  - In-place WebGPU contact-hardening/cascade/fog/env uniform patching (`GeneratedPbrProgram.ts`, `CasterInputEpoch.ts`).
  - Allocation-free batched member culling/ordering (`packages/engine/src/agent-api/nodes/batchedState.ts`).
  - Physics collider bounds built once per pose (`packages/physics/src/{Collider,PhysicsWorld,Shape,TimeOfImpact,TimeOfImpactBounds}.ts`).
  - `apps/showcase-cross-hop/src/game/core.ts` uniform-driven flipbook (`59a0d6c53`) and `apps/showcase-vault-breakers` lazy evidence (`55229976e`).

### 2.2 Exact Measured Failure & Bottleneck Inventory

#### A. Main-Thread CPU & Frame-Time Bottlenecks (`P2`, `P7`, `T1`, `W1`, `W2`, `allocation`, `resources`)
From `evidence/vs-threejs/6.1.0/gpu-t4-results.json` (NVIDIA Tesla T4 Vulkan/ANGLE) & `acr-results.json` (software-GL):

| Scene | Aura Total (ms) | Three.js 4x MSAA Total (ms) | Aura CPU (ms) | Three.js CPU (ms) | Root Cause in Codebase |
| :--- | ---: | ---: | ---: | ---: | :--- |
| `baseline` (1 cube) | `2.5` (SW `P1` PASS) | — | **`0.9` T4 / `0.8–1.1` SW** | **`0.1`** | Per-frame `groups.flatten`, snapshot traversal, diagnostics/uniform allocation in `packages/engine/src/agent-api/app/frameLoop.ts:582-640` & `compiler/renderer.ts:1807` |
| `pbr-viewer` | **`7.0`** | `3.5` | **`3.1`** | `0.4` | Uncached PBR draw-item lowering, per-frame shadow/env binding rebuilds, redundant state flushes in `ProductionWebGL2Renderer` / `ForwardPass.ts` |
| `forest` (10k trees/rocks) | **`27.1`** | `8.7` | **`19.8`** | `0.5` | `tools/bench-vs-threejs/forest/aura/scene.ts` submits 3 static `instances.*` nodes (`8k+8k+2k` = `18k` instances), yet `packages/engine/src/agent-api/compiler/renderer.ts` + `nodes/instancedMesh.ts` re-iterate/validate/copy instance data every camera-move frame instead of caching an immutable GPU instance buffer (`StaticInstanceBatch`) |
| `skinned-character` | **`8.7`** | `2.0` | **`5.4`** | `0.3` | Per-frame bone matrix array reallocation & uniform re-upload + full scene re-lowering |
| `game-loop` | **`6.1`** | `2.2` | **`3.7`** | `0.2` | Per-frame node registry lookup, transform matrix reallocations, non-retained render list |
| `shader-water` | **`4.3`** | `3.6` | **`1.8`** | `0.2` | Per-frame custom shader uniform marshaling & render-target pass overhead |

- **`T1` Tally:** `82/125` rows favor Three.js (target `<= 30`), `25` Aura3D better, `13` tie, `5` unmeasurable.
- **`frame-cost.spec.ts:389`** (`cube: static versus transform-only GPU writes`): on `scene=cube&quality=auto`, drew **`21` draws** instead of **`1`** (failing `resources` `{framebuffers:0, renderbuffers:0, programs:1, shaders:2}` because `quality=auto` triggered 6.0 post/IBL passes on a test expecting direct-path `effects: false` or single-draw cube).
- **`6.1.2` Showcase FPS Limits (M4 Pro Metal vs `5.9.1`):**
  - `Thermal Drift`: ~`78%` of `5.9.1` (GPU-fill bound; Dawn command scheduling `~17.5 ms` vs `0.25 ms` in `5.9.1`; governor floor stopped at `0.85` render scale).
  - `Craterline GP`: `85–89%` of `5.9.1`.
  - `Slingshot Siege`: `87–94%` of `5.9.1` (GPU-bound + WebGPU texture growth leak).
  - `Ramayan`: `~99%` ONLY because `apps/showcase-ramayan/src/main.ts:609` opted out of SSR & contact-hardening (`effects: { screenSpaceReflections: false, contactHardeningShadows: false }`).

#### B. WP04 Bundle Size (`download <= 2x`, `W3`, `W4`)
From `tests/reports/r187-esbuild/74a2165180020be7b71b1b56fc3bf94e7f0184a6/build.json` (`tools/packed-consumer-check/r187-esbuild.ts` + `r187-profiles.ts`):

| Profile | Aura Outputs (chunks / gzip KB) | Three.js `0.187.0` Control (chunks / gzip KB) | Target |
| :--- | ---: | ---: | :--- |
| **`cube`** | **`279` chunks / `3,000.5 KB` gz** (`~1,486 KB` startup) | **`1` chunk / `129.1 KB` gz** | **`<= 258.2 KB` (2x floor) / `<= 129.1 KB` (`W3`), `<= 8` reqs, `0` WASM** |
| `pbr` | `3,000.7 KB` gz | `130.2 KB` gz | Lean incremental over `cube`, frozen caps pass |
| `gltf` | `3,013.5 KB` gz | `163.8 KB` gz | Only loads meshopt/glTF chunk on `model(...)` |
| `hdr` | `3,969.8 KB` gz | `1,101.8 KB` gz | Only loads HDR/PMREM chunk on `environments.hdri(...)` |
| `post` | `3,000.6 KB` gz | `133.5 KB` gz | Only loads bloom/post chunk on `effects.bloom(...)` |
| `physics` | `4,066.1 KB` gz | `1,186.9 KB` gz | Only loads Rapier WASM on `preloadPhysics()` |
| `compute` | `3,000.8 KB` gz | `216.9 KB` gz | Only loads WebGPU/compute chunk on `backend: "webgpu"` |

- **Exact Root Causes Verified in Source:**
  1. `packages/engine/src/agent-api/app/createAuraApp.ts:3` statically imports `legacyPhysicsWorldAccess` (`packages/engine/src/public/legacy-physics-access.ts`), dragging physics graph edges into every `createAuraApp` consumer.
  2. `packages/engine/src/agent-api/app/mountRenderer.ts:8` statically imports `createProductionRuntimeSceneRenderer` (`packages/engine/src/agent-api/compiler/renderer.ts`), which statically pulls `ProductionWebGL2Renderer`, `WebGPUDevice`, full shader libraries, post stages, lighting/shadow/IBL compiler, and `EnvironmentCache.ts`.
  3. `packages/rendering/src/environment/EnvironmentCache.ts:538,546` references `import("./neutralEmbeddedLoader.js")` (`91.3 KB` gz) and `import("./softboxEmbeddedLoader.js")` -> `softboxEmbedded.js` (`169.7 KB` gz) — **`261 KB` gzip** of embedded HDRI data emitted into `build.json` outputs for `cube`!
  4. `packages/engine/package.json` `"sideEffects"` array marks `./dist/lanes/**/*.js`, `./dist/agent-api/nodes/instancedMesh.js`, `./dist/agent-api/nodes/batched.js`, `./dist/agent-api/compiler/lines.js`, `./dist/agent-api/camera/rigs/*.js`, and `./dist/public/v5.js` as impure, preventing esbuild from tree-shaking unused modules out of the `@aura3d/engine` barrel import in `r187-profiles.ts:62`.
  5. `tools/bench-vs-threejs/run-w-ambition.mjs:167-185` (`collectW3`) sums **every emitted file** in `parsed.builds.cube.outputs` (not just browser-fetched startup chunks), so both the esbuild emitted chunk graph for `cube` AND actual cold-session browser HTTP transfers (`tools/packed-consumer-check/r187-accounting.ts`) MUST stay `<= 129.1 KB` gzip (`<= 258.2 KB` 2x floor), `<= 8` requests, `0` WASM!

#### C. GPU Route Lifecycle Leaks (`F8`), XR Tick Bug & Harness Bugs
1. **T4 WebGPU / WebGL2 `r187-route-lifecycle.spec.ts` `Live resource growth` (from `/private/tmp/aura61/final2/f4d/probe.log`):**
   - `/apps/showcase-aura-diamond-3d/`: WebGPU `monotonic growth 0.shaderModules`; WebGL2 also leaked.
   - `/apps/showcase-bank-shot/`: WebGPU `monotonic growth gpu.Buffer, 0.buffers, 0.shaderModules, 0.pipelines, 0.programs, 0.bufferBytes`; WebGL2 also leaked.
   - `/apps/showcase-bunker-zero/`: WebGPU `monotonic growth 0.buffers, 0.bufferBytes`.
   - `/apps/showcase-cross-hop/`: WebGPU `monotonic growth 0.shaderModules, 0.pipelines, 0.programs` (re-verify after `59a0d6c53` and eliminate any remaining engine pipeline-cache miss).
   - `/apps/showcase-silt-and-signal-port/` & `/examples/silt-and-signal-port/`: WebGPU `monotonic growth 0.shaderModules, 0.pipelines, 0.programs`.
   - `/apps/showcase-slingshot-siege/`: WebGPU `monotonic growth gpu.Texture, 0.textures, 0.textureBytes`.
2. **`/examples/aura-slam/view/harness.html` (`PRD07_RENDERER_MOUNT_REVOKED`):**
   - Stack trace: `Prd07RendererBridge.ts:100` <- `compiler/renderer.ts:122,1807` <- `frameLoop.ts:582` <- `createAuraAppCore.ts:3327` (`step`) <- `examples/aura-slam/view/harness.ts:37` (`presentFrame`).
   - `presentFrame()` checked `renderTermination()?.state === "disposed"` BEFORE `await app.ready?.()`, then called `app.step(0)` after cycle-0 `disposeApps` revoked the WebGPU lease; AND `createAuraAppCore.ts:step()` did not short-circuit cleanly when the renderer lease was revoked/disposed.
3. **`tests/browser/xr-stereo-presentation.spec.ts:332` (`simulationTicks` received `1`, expected `2`):**
   - Both `direct` and `hdr-post-taa` rendered stereo eyes with `0` shader errors, but `onFrame` fired only once across 2 XR frames (`packages/engine/src/agent-api/xr/xrRuntime.ts:285-296` + `createAuraAppCore.ts:2666-2674` where `pauseLoop()` sets `runtimePaused` or `frameCurrent()` exits early between XR frame 1 and frame 2).
4. **Bench Harness Bugs:**
   - `tools/bench-vs-threejs/run-w-ambition.mjs:75` (`collectW1`) reads `parsed.renderer ?? parsed.gpu ?? parsed.device?.renderer ?? ""`, missing `parsed.env?.renderer` where `gpu-t4-results.json` stores `"ANGLE (NVIDIA, Vulkan 1.4.312 (NVIDIA Tesla T4 (0x00001EB8)), NVIDIA)"`.
   - `gpu-t4-results.json` `env.hardwareIssues` flagged missing `cell`, `device`, `driver`, `os`, `thermalState` because the bench collector did not propagate CLI/host metadata into `env`.
   - `gpu-t4-results.json` `Q2` recorded `5` console `404` errors for `/favicon.ico` on the local benchmark HTTP server (`tools/bench-vs-threejs/harness/`).

#### D. Feature Opt-In Audit Across `packages/` & `apps/`
- `packages/engine/src/agent-api/app/rendererOptions.ts` & `packages/rendering/src/quality/RuntimeQualityGovernor.ts`: `runtimeQualityPolicy` defaults to legacy policy instead of `"p95-120"`.
- `packages/engine/src/agent-api/app/visualDefaults.ts` & `packages/rendering/src/renderer/webgpuTaaEligible.ts`: native WebGPU TAA is opt-in rather than ON by default on eligible single-sample WebGPU frames.
- `apps/`: `0` showcase games currently reference `#include <a3d_ssr>`, `preloadPhysics()`/`physics.worldAsync()`, `runtimeQualityPolicy: "p95-120"`, native WebGPU TAA, `tsl.compute`, or `defineStage`; `30+` custom shader files across `apps/showcase-{beat-hopper,aura-links-3d,pips-big-leap,cross-hop,splat-turf,bunker-zero,roadster-rush,patrol-wing,heatsink,aura-diamond-3d,slingshot-siege,aura-hoops-3d,tidebound,teleoperator,shape-shift-sprint}` omit `#include <a3d_ssr>`.

### 2.3 Binding Repository Invariants
- **Aura3D Exclusive 3D Runtime:** Ship `@aura3d/engine` / `@aura3d/*` exclusively across all product apps, templates, marketing, and examples (`three@0.187.0` lives strictly inside isolated comparator benchmark harnesses under `tools/bench-vs-threejs/` and `tools/packed-consumer-check/`).
- **No Local Docker / No Local Headed Playwright:** Execute Playwright/E2E, ACR software-GL, and real-GPU runs remotely via `tools/remote-acr/run.sh`, Daytona (Apple Silicon Metal), or ephemeral cloud GPU VMs (GCP L4/T4, Azure GPU), tearing down all ephemeral VMs/disks/sandboxes/tags to **`0` remnants**.
- **Cloudflare Pages Hosting Only:** Deploy `aura3d.auraone.ai` and `veer.auraone.ai` exclusively to Cloudflare Pages (never Vercel).
- **Derived Outputs Sync:** Regenerate `pnpm skills:sync`, `showcase-port-pages/sync.mjs`, `refresh-catalog-digests.mjs`, `seo-meta-pass.mjs --check`, `public-api.md`, and `pnpm check:skills` before release.

---

## 3. Data Model, API & Interface Contracts

### 3.1 Universal Opt-Out Visual & Runtime Feature Policy (`6.1.3` Default Contract)
In `packages/engine/src/agent-api/app/visualDefaults.ts`, `rendererOptions.ts`, `packages/engine/src/agent-api/nodes/types.ts`, and `packages/rendering/src/quality/RuntimeQualityGovernor.ts`:

```ts
export interface AuraVisualDefaultsPolicy613 {
  // 6.0 defaults — remain ON by default (opt-out)
  readonly ambientOcclusion: boolean;           // default: true (medium+)
  readonly screenSpaceReflections: boolean;     // default: true (high+, glossy surfaces + #include <a3d_ssr>)
  readonly contactHardeningShadows: boolean;    // default: true (high+, shadowed sun)
  readonly bloom: boolean;                      // default: true (medium+)
  readonly grade: boolean;                      // default: true (medium+)
  // 6.1.3 newly promoted ON-by-default (opt-out) capabilities
  readonly antiAlias: "taa" | "fxaa" | "msaa" | false; // default: "taa" on eligible WebGPU single-sample (auto-falls back to FXAA/native when msaa>1 or cpu-deterministic), opt-out via effects: { antiAlias: false }
  readonly ssrMaterialGuides: boolean;          // default: true whenever SSR is active; opt-out via effects: { ssrMaterialGuides: false }
  readonly runtimeQualityPolicy: "p95-120" | "legacy" | "off"; // default: "p95-120" when quality === "auto"; opt-out via renderer: { runtimeQualityPolicy: "legacy" | "off" }
}
```
- **Precedence Rule:** Explicit caller option (`effects: false`, `effects: { <key>: false }`, `quality: "safe-basic"`, or explicit `renderer.runtimeQualityPolicy`) ALWAYS wins. When `effects: false` is set, **ALL** post stages, SSR, GTAO, bloom, grade, TAA, and default embedded IBL are bypassed cleanly.
- **Governor Adaptation Bounds (`RuntimeQualityGovernor` `"p95-120"`):** Steps one cost center per 120-frame window only on sustained p95 overrun (`renderScale` ladder `[1.0, 0.92, 0.85, 0.78, 0.70]`, half-res SSR/GTAO ray count step-down before disabling any effect), keeping GPU-fill-bound routes (`Thermal Drift`, `Ramayan`, `Craterline GP`, `Slingshot Siege`) smooth without dropping authored visual features or leaking GPU textures/buffers during step transitions.

### 3.2 Retained Dirty-Bit Draw List & Static-Instance GPU Cache Contract
In `packages/engine/src/agent-api/compiler/retainedScene.ts` (new) and `packages/rendering/src/renderer/StaticInstanceBatch.ts` (new):

```ts
export interface SceneMutationEpochs {
  topologyEpoch: number;     // incremented ONLY on node add/remove/visibility/castShadow change
  transformEpoch: number;    // incremented ONLY on dynamic node TRS mutation
  materialEpoch: number;     // incremented ONLY on material/uniform/texture mutation
  lightEpoch: number;        // incremented ONLY on light/shadow/env mutation
  cameraEpoch: number;       // incremented on camera pose/projection change
}

export interface RetainedDrawItem {
  readonly nodeId: string;
  readonly geometryKey: string;
  readonly programId: number;
  readonly vaoHandle: unknown;
  readonly instanceBatch?: StaticInstanceBatch; // non-null for static instances.*
  readonly worldMatrix: Float32Array;           // 16-float preallocated view (zero per-frame alloc)
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
  readonly dynamicTransform: boolean;
}

export interface StaticInstanceBatch {
  readonly batchId: string;
  readonly instanceCount: number;
  readonly sourceRevision: number;
  readonly matrixBuffer: unknown;        // GPU buffer uploaded ONCE on creation/revision bump
  readonly colorBuffer?: unknown;        // optional GPU per-instance color buffer uploaded ONCE
  readonly worldBoundsMin: Float32Array; // 3-float AABB computed ONCE
  readonly worldBoundsMax: Float32Array; // 3-float AABB computed ONCE
  dispose(): void;
}
```
- **Invariants:**
  - When only `cameraEpoch` changes (e.g., `forest` orbiting camera, `pbr-viewer`, `baseline` static frame): **0** `groups.flatten()` calls, **0** `Object.keys`/Map rebuilds, **0** instance-matrix reads/uploads, **0** heap array/object allocations (`allocated-bytes-including-collected <= 2x` Three.js).
  - `forest` (`8,000` trunks + `8,000` canopies + `2,000` rocks + `1` ground + `1` directional shadow map) submits `<= 8` draw calls total (`3` shadow instanced draws + `3` forward instanced draws + `1` ground draw = `7` draws) with exact triangle & pixel parity against Three.js.
  - `baseline` static `cube` (`effects: false`, `environments.none()`, `material.basic()`) submits exactly `1` draw call, `0` FBOs, `0` RBs, `1` program, `2` shaders, `<= 0.5 ms` CPU even on software-GL (`P2`).

### 3.3 Minimal WebGL2 Direct-Path Boot Kernel & Lazy Subsystem Loader Contract
In `packages/engine/src/agent-api/app/directWebGL2Kernel.ts` (new) and `packages/engine/src/agent-api/app/createAuraApp.ts`:

```ts
export function isMinimalDirectWebGL2Scene(
  snapshot: AuraSceneSnapshot,
  options: AuraCreateAppOptions
): boolean;
// Returns true iff:
// 1) requested backend is "webgl2" (or default when WebGPU not forced) AND options.effects === false
// 2) environment is none (no HDRI, no embedded neutral/softbox IBL requested)
// 3) all nodes are primitives/camera/basic lights using material.basic (no PBR IBL, glTF models, post, physics, particles, XR, compute)
```
- **Bundle & Split Contract:**
  - `createAuraApp` (`packages/engine/src/agent-api/app/createAuraApp.ts`) checks `isMinimalDirectWebGL2Scene` FIRST and mounts `directWebGL2Kernel.ts` directly with **zero static imports** to `legacyPhysicsWorldAccess`, `@aura3d/physics-rapier`, `@aura3d/navigation-recast`, `WebGPUDevice`, `softboxEmbedded`, `neutralEmbeddedLoader`, `ProductionWebGL2Renderer` full PBR/v2-post graph, glTF/meshopt/draco decoders, XR, or devtools.
  - Heavy subsystems (`./lazy/fullRenderer.js`, `./lazy/webgpuBackend.js`, `./lazy/postprocess.js`, `./lazy/physics.js`, `./lazy/embeddedEnvironments.js`, `./lazy/gltfLoader.js`, `./lazy/xr.js`) are loaded via explicit dynamic `import()` ONLY when the scene uses those APIs — AND **embedded HDRI data (`softboxEmbedded`, `neutralEmbeddedLoader`)** is moved behind external/lazy feature modules unreachable from the `cube` esbuild root.
  - **`packages/engine/package.json` & `packages/rendering/package.json` `"sideEffects"`:** Remove all non-essential side-effect globs; replace module-load self-registration (e.g., `lines.ts`, `instancedMesh.ts`, `batched.ts`, `lanes/**`) with explicit factory registration invoked only when the corresponding node builder is called.
  - **Verification Targets (`r187-esbuild.ts`, `r187-accounting.ts`, `collectW3`):**
    - `cube` cold session HTTP transfers: `<= 129.1 KB` gzip (`W3` win; hard parity floor `<= 258.2 KB` / `2x` Three.js `0.187.0`), `<= 8` HTTP requests (`P5`), `0` WASM bytes, `0` optional chunks.
    - `cube` esbuild emitted graph (`parsed.builds.cube.outputs`): `<= 129.1 KB` gzip (`W3` passes `collectW3` directly without filtering out emitted chunks!).

### 3.4 Content-Addressed `production-evidence.json` Contract (`verifiedProduction` & `production.mjs`)
Every `6.1 production` target MUST be stored under `evidence/vs-threejs/<candidateSha>/production/<sha256>` and validated by `tools/bench-vs-threejs/production-evidence.mjs:verifiedProduction` and `tools/bench-vs-threejs/production.mjs:productionTargets`:
- `candidate` (40-char SHA), `comparator: "0.187.0"`, `lockfileSha256`, `tarballSetSha256`, `candidatePlanSha256` (`packOnly: true`, `dryRun: false`, all `25` packages).
- `mountMs <= 500`
- `firstFrame`: `{ framebuffers: 0, renderbuffers: 0, programs: 1, shaders: 2 }`
- `forest`: `{ aura: { workloadSha256, draws <= 8, triangles }, three: { workloadSha256, draws, triangles }, pixelsMatched: true }`
- `allocation`: `{ metric: "allocated-bytes-including-collected", aura: { workloadSha256, bytes }, three: { workloadSha256, bytes } }` with `aura.bytes <= 2 * Math.max(1, three.bytes)`
- `download`: `{ aura: { workloadSha256, js, wasm: 0 }, three: { workloadSha256, js, wasm } }` with `aura.js <= 2 * (three.js + three.wasm)` (and `<= three.js + three.wasm` for `W3`)
- `scale`: curves with `>= 2` monotonic points reaching `{ instances: 100000, visibleTriangles: 10000000, actors: 1000, particles: 1000000 }`, each point bound to `rawSha256` array of `frameMs` where `medianMs <= p95Ms <= p99Ms`
- `hardware`: array of all 8 physical cells (`apple-silicon`, `windows-integrated`, `windows-discrete`, `android-adreno`, `android-mali`, `iphone-safari`, `ipad-safari`, `xr-headset`), each with `physical: true`, real `renderer`/`os`/`driver`/`browser`/`thermalState`, `rawSha256`, all `ALL_SCENES` WebGL2 + WebGPU `"pass"` (or `webgpuAvailable: false` + `capabilityProbeSha256`), and `xr-headset` `{ session: "immersive-vr", trackedEyes: 2, passed: true }`.

### 3.5 Independent Offline Converged Path-Traced Reference Generator Contract (`--reference-exe`)
Matches `tools/bench-vs-threejs/run-b-visuals.mjs:353-420` & `tools/bench-vs-threejs/visual/validate.mjs`:
- **Stdin JSON:** `{ seq: { id, viewport, recipe, loop, seed, resize }, root, manifest }`.
- **Execution (`tools/bench-vs-threejs/visual/cycles-reference.mjs` -> `cycles_render.py`):**
  - Invokes headless **Blender Cycles** (GPU OptiX/CUDA on ephemeral GCP L4/T4 VM) with exact `fixture.mjs:sampleFrame(index, ...)` geometry, materials, lights, IBL, and camera matrices for all `60` frames (`manifest.frames`).
  - Records `generatorSha256 = sha256(blenderBinary + cycles_render.py)` (strictly distinct from both Aura3D and Three.js hashes).
  - Performs progressive sample-count doubling (`512 -> 1024 -> 2048` spp) until ROI linear radiance mean delta `< 0.5%` across two consecutive doublings (`convergence` proof embedded in `reference.json`).
  - Emits per-frame planes (`display` sRGB PNG, `radiance` float32 EXR, `ids`, `motionXY`, `visibility`, `normals` for `B06`, and `controls.{alternate,clear,reflection}` where required) + exact `cameraSha256` matching `sha256Json(state.camera)`.
- **Stdout JSON:** `{ generatorSha256, kind: "converged", convergence, frames: [...] }` written under `root/references/...` with SHA-256 digests on every plane file.

### 3.6 Unified `W1–W12` & Single-SHA `E1` Claim Ledger Contract
- `tools/bench-vs-threejs/run-w-ambition.mjs:collectW1` MUST resolve hardware renderer via `parsed.renderer ?? parsed.env?.renderer ?? parsed.gpu ?? parsed.device?.renderer ?? ""`.
- Every `W1..W12` entry is stored under `evidence/vs-threejs/<candidateSha>/W<n>/` and evaluated cleanly via `tools/bench-vs-threejs/ambition.mjs:evaluateAmbition` (`0` failing or unmeasured criteria).
- `tools/bench-vs-threejs/gate.mjs` MUST exit `0` with `PASS` on all `16/16` required targets (`T1, P1–P7, Q1–Q2, D1–D3, C1, M1, E1`) AND all `7/7` `6.1 production` targets on the single immutable `6.1.3` release commit SHA.

---

## 4. File-by-File Breakdown (Mandatory)

| File Path | Action | Owner (`WP-#`) | Exact Symbol / Schema / Logic Changes |
| :--- | :--- | :--- | :--- |
| `packages/engine/src/agent-api/compiler/retainedScene.ts` | `CREATE` | `WP-1` | Implement `SceneMutationEpochs`, `RetainedSceneDrawList`, `buildRetainedDrawList`, `syncDynamicTransforms` (zero-alloc per-frame sync) |
| `packages/engine/src/agent-api/app/frameLoop.ts` | `MODIFY` | `WP-1` | Bypass `groups.flatten` and per-frame allocations on unchanged `topologyEpoch`; fast-path camera-only & static frames; eliminate per-frame tuple/diagnostic churn |
| `packages/engine/src/agent-api/compiler/renderer.ts` | `MODIFY` | `WP-1` | Wire `RetainedSceneDrawList` into `createProductionRuntimeSceneRenderer:render()`; cache shader uniform locations & state bindings; fast-path skinning bone matrix UBO/buffer writes |
| `packages/rendering/src/ForwardPass.ts` | `MODIFY` | `WP-1` | Skip redundant WebGL2/WebGPU state bindings and per-draw temporary allocations; preserve `6.1.2` contact-depth optimizations |
| `packages/rendering/src/WebGL2Device.ts` | `MODIFY` | `WP-1` | Eliminate redundant `useProgram`, `bindVertexArray`, `uniform*`, and buffer reallocation on static frames; verify `{framebuffers:0, renderbuffers:0, programs:1, shaders:2}` on direct path |
| `tests/browser/frame-cost.spec.ts` | `MODIFY` | `WP-1` | Ensure direct-path cube harness (`scene=cube&quality=auto` vs `effects=false`) matches the `1` draw / `0` FBO/RB contract and verifies `P2 <= 0.5 ms` and zero static GPU writes |
| `tests/unit/engine/retained-draw-list.test.ts` | `CREATE` | `WP-1` | Unit tests verifying `topologyEpoch` caching, zero allocations on camera-only frames, and dirty-bit invalidation on add/remove/material change |
| `packages/rendering/src/renderer/StaticInstanceBatch.ts` | `CREATE` | `WP-2` | Implement `StaticInstanceBatch` GPU matrix/color buffer upload-once cache with precomputed world AABB and `dispose()` cleanup |
| `packages/engine/src/agent-api/nodes/instancedMesh.ts` | `MODIFY` | `WP-2` | Track monotonic `sourceRevision` on `transforms`/`colors`; remove module-load side effects; emit `StaticInstanceBatch` descriptors |
| `packages/rendering/src/WebGPUDevice.ts` | `MODIFY` | `WP-2` | Implement zero-CPU-loop instanced submission (`drawIndexedIndirect` / cached bind groups) + Dawn command-buffer batching (eliminates multi-encoder overhead seen in `Thermal Drift`) |
| `tools/bench-vs-threejs/harness/scale-curves.mjs` | `CREATE` | `WP-2` | Executable benchmark producer for `production.mjs` `scale` curves (`instances: 100k`, `visibleTriangles: 10M`, `actors: 1k`, `particles: 1M`) writing content-addressed `rawSha256` `frameMs` distributions |
| `tests/unit/rendering/static-instance-batch.test.ts` | `CREATE` | `WP-2` | Verify `forest` `18,000` instances build GPU buffers once (`sourceRevision` unchanged -> `0` re-uploads, `<= 8` draws) and clean `dispose()` |
| `packages/engine/src/agent-api/app/directWebGL2Kernel.ts` | `CREATE` | `WP-3` | Ultra-lean WebGL2 direct-path kernel (`isMinimalDirectWebGL2Scene`, `createDirectWebGL2Kernel`) supporting `cube` (`primitives.box`, `material.basic`, `camera.perspective`, `environments.none`, `effects: false`) with `1` program, `2` shaders, `0` FBO/RB, `0` WASM, `<= 129.1 KB` gz total |
| `packages/engine/src/agent-api/app/createAuraApp.ts` | `MODIFY` | `WP-3` | Remove static `legacyPhysicsWorldAccess` import; dispatch `isMinimalDirectWebGL2Scene` straight to `directWebGL2Kernel.ts` and dynamically `import("./createAuraAppCore.js")` for full scenes |
| `packages/engine/src/agent-api/app/mountRenderer.ts` | `MODIFY` | `WP-3` | Dynamically import full `compiler/renderer.ts` + backend-specific WebGPU/WebGL2 device modules only when needed |
| `packages/rendering/src/environment/EnvironmentCache.ts` | `MODIFY` | `WP-3` | Decouple `neutralEmbeddedLoader.js` (`91.3 KB` gz) and `softboxEmbeddedLoader.js` (`169.7 KB` gz) via pluggable loader registry so `cube` esbuild graph never emits embedded HDRI chunks |
| `packages/engine/package.json` | `MODIFY` | `WP-3` | Prune `"sideEffects"` list to strictly impure modules so esbuild tree-shakes unused subsystems from `@aura3d/engine` barrel imports (`r187-profiles.ts`) |
| `packages/rendering/package.json` | `MODIFY` | `WP-3` | Tighten `"sideEffects"` and subpath exports for minimal WebGL2 vs WebGPU vs postprocess splits |
| `tools/packed-consumer-check/r187-esbuild.ts` | `MODIFY` | `WP-3` | Emit content-addressed `download` & `firstFrame` production-evidence records alongside `build.json` and assert `cube <= 129.1 KB` gz (`W3`), `<= 8` reqs, `0` WASM |
| `packages/rendering/src/webgpu/WebGPUPipelineCache.ts` | `MODIFY` | `WP-4` | Canonicalize shader-module & pipeline cache keys (stop per-frame key drift causing `0.shaderModules`/`0.pipelines`/`0.programs` growth in `aura-diamond-3d`, `bank-shot`, `cross-hop`, `silt-and-signal-port`) |
| `packages/rendering/src/webgpu/WebGPUResourcePool.ts` | `MODIFY` | `WP-4` | Implement deterministic transient buffer/texture ring recycling and immediate destruction on resize/step-down (eliminates `0.buffers`/`0.bufferBytes` growth in `bunker-zero`/`bank-shot` and `gpu.Texture`/`0.textures`/`0.textureBytes` growth in `slingshot-siege`) |
| `examples/aura-slam/view/harness.ts` | `MODIFY` | `WP-4` | Re-check `renderTermination()?.state === "disposed"` AFTER `await app.ready?.()` in `presentFrame()` before calling `app.step(0)` |
| `packages/engine/src/agent-api/app/createAuraAppCore.ts` | `MODIFY` | `WP-4` | Guard `step()` against revoked/disposed renderer lease (no unhandled `PRD07_RENDERER_MOUNT_REVOKED` after disposal); fix XR `advanceFrame` / `pauseLoop` interaction so `xr-stereo-presentation.spec.ts:332` fires `simulationTicks === 2` across 2 XR frames |
| `packages/engine/src/agent-api/xr/xrRuntime.ts` | `MODIFY` | `WP-4` | Ensure `advanceAppTime` executes once per XR frame across all consecutive XR frames (`frame 1` + `frame 2`) without `runtimePaused` suppressing `onFrame` callbacks |
| `tools/bench-vs-threejs/run-w-ambition.mjs` | `MODIFY` | `WP-4` | Fix `collectW1` line 75 to resolve `parsed.renderer ?? parsed.env?.renderer ?? parsed.gpu ?? parsed.device?.renderer ?? ""` |
| `tools/bench-vs-threejs/harness/collect-local.mjs` | `MODIFY` | `WP-4` | Serve `204 No Content` for `/favicon.ico` on benchmark HTTP server (`Q2 = 0` errors) and propagate `--cell`, `--device`, `--driver`, `--os`, `--thermal-state` into `env` (clears `env.hardwareIssues`) |
| `packages/engine/src/agent-api/app/visualDefaults.ts` | `MODIFY` | `WP-5` | Flip 6.1+ advanced features to **ON by default (opt-out)**: native WebGPU TAA (`antiAlias: "taa"` on eligible single-sample frames), `ssrMaterialGuides: true`, keeping 6.0 defaults ON and `effects: false` zero-overhead |
| `packages/engine/src/agent-api/app/rendererOptions.ts` | `MODIFY` | `WP-5` | Default `runtimeQualityPolicy` to `"p95-120"` whenever `quality === "auto"` (opt-out via `"legacy"` or `"off"`) |
| `packages/rendering/src/quality/RuntimeQualityGovernor.ts` | `MODIFY` | `WP-5` | Extend `"p95-120"` ladder to smoothly manage GPU-fill-bound scenes (`renderScale` floor `0.70`, half-res SSR/GTAO ray count step-down) with zero GPU texture leak on scale transition |
| `packages/rendering/src/passes/ScreenSpaceReflectionsPass.ts` | `MODIFY` | `WP-5` | Half-resolution Hi-Z SSR raymarch optimization & temporal reuse so SSR costs `< 1.0 ms` on M4 Pro/T4 (enabling `Ramayan` and `Thermal Drift` to keep SSR ON at full FPS) |
| `packages/rendering/src/renderer/PostprocessExecution.ts` | `MODIFY` | `WP-5` | Fuse compatible post stages (`bloom` downsample + `grade` + `vignette` + `TAA` resolve) on WebGPU to cut Dawn command-encoder submissions on GPU-fill-bound scenes (`Thermal Drift` 17.5 ms -> < 2 ms) |
| `packages/engine/src/agent-api/physics/asyncPhysics.ts` | `MODIFY` | `WP-5` | Transparent lazy async Rapier bootstrap (`physics.worldAsync()` auto-triggers `preloadPhysics()` on first call without manual boilerplate) |
| `apps/showcase-ramayan/src/main.ts` | `MODIFY` | `WP-6` | Remove `effects: { screenSpaceReflections: false, contactHardeningShadows: false }` opt-out workaround (`07987ec4b`) so Ramayan ships with 100% of 6.0/6.1.3 visual defaults ON at `>= 95%` of `5.9.1` FPS |
| `apps/showcase-*/src/**/*.{ts,glsl,wgsl}` (15 custom-shader showcase games) | `MODIFY` | `WP-6` | Add `#include <a3d_ssr>` material-guide outputs to custom glossy shaders across `beat-hopper`, `aura-links-3d`, `pips-big-leap`, `cross-hop`, `splat-turf`, `bunker-zero`, `roadster-rush`, `patrol-wing`, `heatsink`, `aura-diamond-3d`, `slingshot-siege`, `aura-hoops-3d`, `tidebound`, `teleoperator`, `shape-shift-sprint` |
| `apps/showcase-{slingshot-siege,bank-shot,patrol-wing,beat-hopper,vault-breakers,pips-big-leap}/src/**/*.ts` | `MODIFY` | `WP-6` | Migrate synchronous physics setup to transparent async `physics.worldAsync()` + verify zero regression on T4 & M4 Pro Metal |
| `apps/showcase-{thermal-drift,craterline-gp,slingshot-siege}/src/**/*.ts` | `MODIFY` | `WP-6` | Verify `>= 95%` of `5.9.1` FPS with all 6.0 + 6.1.3 opt-out features ON (zero effect opt-outs) |
| `examples/tsl-compute-stage-demo/` | `CREATE` | `WP-6` | Add verified showcase example demonstrating `defineStage` + `tsl.compute` + `app.compute.dispatchIndirect` + opt-out TAA/SSR |
| `tools/bench-vs-threejs/visual/build-closure.mjs` | `MODIFY` | `WP-7` | Bind single-SHA installed candidate closure generation across all `798` `matrix.csv` rows + child members with zero `pending`/`unresolved` applicable entries |
| `docs/comparisons/threejs-r187-parity/matrix.csv` | `MODIFY` | `WP-7` | Reconcile every implemented 6.1/6.1.3 capability from `weaker`/`missing` to verified `equivalent`/`better` backed by candidate-bound test/evidence references; `coverage.mjs` exits `0` |
| `tools/bench-vs-threejs/visual/cycles-reference.mjs` | `CREATE` | `WP-8` | Node `--reference-exe` adapter invoking headless Blender Cycles, verifying 2x consecutive `< 0.5%` convergence (`512->1024->2048` spp), outputting `run-b-visuals.mjs`-compliant JSON + SHA-256 planes |
| `tools/bench-vs-threejs/visual/cycles_render.py` | `CREATE` | `WP-8` | Blender Cycles Python renderer translating B01–B10 fixture camera/material/light/geometry state to `display` PNG, linear `radiance` EXR, `ids`, `motionXY`, `visibility`, `normals`, and control planes |
| `tools/bench-vs-threejs/harness/run-cycles-gcp.sh` | `CREATE` | `WP-8` | Ephemeral GCP L4/T4 GPU VM runner that builds converged B01–B10 references, runs `run-b-visuals.mjs` + `visual/score.mjs` + `validate.mjs`, pulls artifacts locally, and guarantees VM+disk deletion (`trap EXIT`) |
| `tools/bench-vs-threejs/agent-trials/run-w6-prism.sh` | `CREATE` | `WP-9` | Turnkey runner executing `tools/bench-vs-threejs/agent-trials/run.mjs` across all 100 held-out authoring tasks against Kiro Prism (`https://prism.auraone.ai`) and binding `W6` evidence to candidate SHA |
| `tools/bench-vs-threejs/harness/run-device-matrix.mjs` | `CREATE` | `WP-10` | Orchestrator collecting real physical evidence across all 8 cells (`apple-silicon`, `windows-integrated`, `windows-discrete`, `android-adreno`, `android-mali`, `iphone-safari`, `ipad-safari`, `xr-headset`) via Daytona/cloud-Windows/BrowserStack/AWS Device Farm/physical XR harness and emitting content-addressed `hardware` rows + `W12` ΔE spread |
| `tools/bench-vs-threejs/harness/collect-w9-survey.mjs` | `CREATE` | `WP-10` | Label-free paired B01–B10 blind survey packaging, Prolific/Respondent export ingestion, clustered bootstrap + Holm `0.05` statistical evaluator emitting `W9` ledger entry |
| `tools/receipts/ledger.json` (and `docs/project/product-studio-claim-registry.md`) | `MODIFY` | `WP-10`, `WP-11` | Promote `xr` row from `experimental` to `shipped` once physical `immersive-vr` 2-eye receipt lands (`C1 = 0` open rows; `47/47` shipped receipts green) |
| `package.json`, `packages/*/package.json`, `templates/*/package.json`, `marketing/index.html`, `apps/showcase-index/index.html`, `CHANGELOG.md`, `README.md`, `docs/api/public-api.md` | `MODIFY` | `WP-11` | Bump canonical version to `6.1.3`, update `@aura3d/showcase-engine`, sync skills/catalog/SEO, publish `25/25` npm packages, tag `v6.1.3`, deploy Cloudflare Pages, record single-SHA `E1` PASS + `W1–W12` claim ledger |

---

## 5. Detailed Implementation Tasklist (Phased & Parallelizable)

### Parallel Execution Dependency Graph
- **Wave 1 (Parallel — 4 disjoint engineering workstreams):** `WP-1`, `WP-2`, `WP-3`, `WP-4`
- **Wave 2 (Parallel — 3 disjoint workstreams, depends on Wave 1):** `WP-5`, `WP-6`, `WP-7`
- **Wave 3 (Parallel — 2 cloud/AI automation workstreams, depends on Wave 1–2):** `WP-8`, `WP-9`
- **Wave 4 (Physical hardware & human survey, depends on Wave 1–3):** `WP-10`
- **Wave 5 (Single-SHA immutable candidate qualification & LIVE release, depends on Wave 1–4):** `WP-11`

---

### `WP-1`: Main-Thread CPU Hot-Path, Retained Dirty-Bit Draw List & Allocation Elimination *(Parallel Wave 1)*
1. Implement `packages/engine/src/agent-api/compiler/retainedScene.ts`:
   - Maintain `SceneMutationEpochs` per app instance (`topologyEpoch`, `transformEpoch`, `materialEpoch`, `lightEpoch`, `cameraEpoch`).
   - Build `RetainedDrawItem[]` ONCE when `topologyEpoch` changes; preallocate 16-float `Float32Array` world matrices and flat sorted draw buckets by `(programId, materialId, geometryKey)` to minimize state transitions.
   - On camera-only frames (`topologyEpoch`, `transformEpoch`, `materialEpoch` unchanged), skip `groups.flatten()`, skip render-item lowering, and upload ONLY camera view/projection UBO/uniforms.
2. Refactor `packages/engine/src/agent-api/app/frameLoop.ts` and `packages/engine/src/agent-api/compiler/renderer.ts`:
   - Eliminate all per-frame temporary arrays, spread copies, `Object.entries` loops, and closure allocations inside `renderFrameBody` and `renderer.render()`.
   - Cache WebGL2 uniform locations, VAO bindings, and skinning bone-matrix `Float32Array` scratch buffers (`skinned-character` CPU `5.4 ms -> < 0.3 ms`).
3. Harden `packages/rendering/src/WebGL2Device.ts` & `ForwardPass.ts`:
   - Track active `program`, `vao`, `fbo`, `blend`, `depth`, and `textureUnit[0..15]` state shadow-cache to eliminate redundant WebGL2 driver calls.
   - Verify direct-path `cube` (`effects: false`) allocates strictly `{ framebuffers: 0, renderbuffers: 0, programs: 1, shaders: 2 }`, executes `1` draw call, `0` static GPU buffer writes, and hits `P2 <= 0.5 ms` even on software-GL.
4. Fix `tests/browser/frame-cost.spec.ts:389` so `cube: static versus transform-only GPU writes` validates the direct-path `1` draw contract cleanly (and add a paired test for `effects: true` verifying default opt-out passes stay bounded without redundant allocations).
5. Target acceptance before exiting `WP-1`:
   - `P2 <= 0.5 ms` (software-GL & T4); `allocation <= 2x` Three.js (`allocated-bytes-including-collected`); `resources === {0, 0, 1, 2}`; `pbr-viewer`, `skinned-character`, `game-loop`, `shader-water` real-GPU T4 total ms `<= Three.js 4x MSAA` and CPU `< Three.js` (`W2` static/moving/skinned fixtures); `T1 <= 30` rows favoring Three.js.

### `WP-2`: Static Instanced GPU Batching, Forest Submission & `scale` Workload Curves *(Parallel Wave 1)*
1. Implement `packages/rendering/src/renderer/StaticInstanceBatch.ts`:
   - Upload static instance TRS matrices (packed `mat4` or `vec4x3` float32) and optional linear sRGB instance colors to GPU vertex/storage buffers **ONCE** per `sourceRevision`.
   - Precompute tight world-space AABB once; support explicit `dispose()` freeing all GPU buffers immediately.
2. Update `packages/engine/src/agent-api/nodes/instancedMesh.ts` & `packages/rendering/src/WebGPUDevice.ts`:
   - Wire `instances.{cylinder,cone,sphere,box,mesh}` to bind `StaticInstanceBatch` directly in both WebGL2 (`drawElementsInstanced`) and WebGPU (`drawIndexed` / `drawIndexedIndirect`) without per-frame CPU traversal over instance arrays.
   - On `tools/bench-vs-threejs/forest/aura/scene.ts` (`8,000` trunks + `8,000` canopies + `2,000` rocks + `1` ground + `1` directional shadow map), confirm:
     - `<= 8` total draws (`7` draws: `3` shadow + `3` forward + `1` ground),
     - exact triangle parity & `pixelsMatched === true` against Three.js,
     - NVIDIA Tesla T4 CPU drops from **`19.8 ms` -> `< 0.5 ms`** and total frame time beats Three.js `8.7 ms` (`W1` + `W2` instanced + `production.mjs:forest`).
   - Add WebGPU Dawn command-encoder batching in `WebGPUDevice.ts` (single render-pass/command-buffer submission per pass group instead of per-draw encoder churn) to unblock `WP-5`/`Thermal Drift`.
3. Create `tools/bench-vs-threejs/harness/scale-curves.mjs`:
   - Measure monotonic multi-point scaling curves up to `instances: 100,000`, `visibleTriangles: 10,000,000`, `actors: 1,000`, and `particles: 1,000,000`, emitting content-addressed raw `frameMs` arrays (`rawSha256`, `medianMs <= p95Ms <= p99Ms`) satisfying `production.mjs:scale` and `B09`.

### `WP-3`: Minimal WebGL2 Direct-Path Boot Kernel & `WP04` / `W3` / `W4` Bundle Reduction *(Parallel Wave 1)*
1. Implement `packages/engine/src/agent-api/app/directWebGL2Kernel.ts`:
   - Self-contained minimal WebGL2 renderer (`<= 35 KB` gzip) implementing `scene().background()`, `camera.perspective()`, `primitives.box/sphere/plane`, `material.basic()`, `environments.none()`, `app.ready()`, `app.step()` / `app.stepAsync()`, `app.nodes.require(id).setPosition()`, `app.diagnostics()`, and `app.dispose()` with **zero** static imports into PBR/IBL/WebGPU/post/glTF/physics/nav/XR/devtools.
2. Refactor `packages/engine/src/agent-api/app/createAuraApp.ts` and `mountRenderer.ts`:
   - Remove the top-level `import { legacyPhysicsWorldAccess } from "../../public/legacy-physics-access.js"` edge.
   - Route `isMinimalDirectWebGL2Scene(snapshot, options)` straight to `directWebGL2Kernel.ts`; for all other scenes, dynamically load `createAuraAppCore` + only the backend (`webgl2` OR `webgpu`) and feature modules referenced by the scene snapshot.
3. Decouple embedded HDRIs in `packages/rendering/src/environment/EnvironmentCache.ts`:
   - Remove static/dynamic references to `neutralEmbeddedLoader.js` (`91.3 KB` gz) and `softboxEmbeddedLoader.js` (`169.7 KB` gz) from the core rendering graph; register embedded environment loaders only when `environments.neutral()` / `environments.softbox()` / default PBR studio IBL is actually invoked.
4. Prune `"sideEffects"` in `packages/engine/package.json` & `packages/rendering/package.json`:
   - Remove impure module-load registrations (`lanes/**`, `instancedMesh.js`, `batched.js`, `lines.js`, `camera/rigs/*.js`, `v5.js`) so `import { camera, createAuraApp, ..., scene } from "@aura3d/engine"` in `tools/packed-consumer-check/r187-profiles.ts` tree-shakes to ONLY the symbols used by each profile!
   - Preserve the `6.1.1` lens-flare WebGPU sprite program registration via explicit call inside the lens-flare factory (never broken by tree-shaking!).
5. Verify via `tools/packed-consumer-check/r187-esbuild.ts` + `r187-cube-browser.ts` + `r187-accounting.ts`:
   - `cube`: emitted `outputs` AND cold-session HTTP transfer **`<= 129.1 KB` gzip** (`W3` win; hard parity floor `<= 258.2 KB`), `<= 8` HTTP requests (`P5`), `0` WASM bytes, `0` optional chunks, `mountMs <= 500 ms`, `W4` cold first useful frame faster than Three.js `0.187.0`.
   - All 6 feature profiles (`pbr`, `gltf`, `hdr`, `post`, `physics`, `compute`) pass functional checks and stay under frozen session caps.

### `WP-4`: GPU Route Lifecycle Leaks (`F8`), `aura-slam` Lease Guard, XR Tick & Bench Harness Fixes *(Parallel Wave 1)*
1. Eliminate `Live resource growth` on all 7 failing `f4d` routes on both WebGPU and WebGL2:
   - `packages/rendering/src/webgpu/WebGPUPipelineCache.ts`: Canonicalize shader/pipeline cache keys (remove ephemeral object-id/timestamp/float-precision jitter causing monotonic `0.shaderModules`, `0.pipelines`, `0.programs` growth in `showcase-aura-diamond-3d`, `showcase-bank-shot`, `showcase-cross-hop`, `showcase-silt-and-signal-port`, `examples/silt-and-signal-port`).
   - `packages/rendering/src/webgpu/WebGPUResourcePool.ts`: Recycle per-frame uniform/instance/particle staging buffers via fixed-capacity ring pools and explicitly `.destroy()` replaced textures/buffers (eliminates `gpu.Buffer`/`0.buffers`/`0.bufferBytes` growth in `showcase-bunker-zero` & `showcase-bank-shot` and `gpu.Texture`/`0.textures`/`0.textureBytes` growth in `showcase-slingshot-siege`).
   - Audit `apps/showcase-{aura-diamond-3d,bank-shot,bunker-zero,slingshot-siege,silt-and-signal-port}` and `examples/silt-and-signal-port` for any app-level per-frame material/texture creation without reuse/dispose.
2. Fix `examples/aura-slam/view/harness.ts` & `packages/engine/src/agent-api/app/createAuraAppCore.ts`:
   - In `harness.ts:presentFrame()`, re-check `app.renderTermination?.()?.state === "disposed"` AFTER `await app.ready?.()` before calling `app.step(0)`.
   - In `createAuraAppCore.ts:step()`, cleanly return without rendering if `disposed` or the Prd07 renderer lease is revoked (`no uncaught PRD07_RENDERER_MOUNT_REVOKED`).
3. Fix `tests/browser/xr-stereo-presentation.spec.ts:332` (`simulationTicks === 2`):
   - Inspect `packages/engine/src/agent-api/xr/xrRuntime.ts:advanceAppTime` and `createAuraAppCore.ts:2666-2674`: ensure `pauseLoop()` pauses ONLY the window rAF loop (via `xrOwnsFrames = true`) without flipping `runtimePaused = true` so `advanceFrame(dt)` invokes `runRuntimeFrame(dt, "raf")` on BOTH XR frame 1 and XR frame 2 (`simulationTicks === 2` on both `direct` and `hdr-post-taa`).
4. Fix benchmark harness bugs:
   - `tools/bench-vs-threejs/run-w-ambition.mjs:75`: add `parsed.env?.renderer` to `collectW1` renderer lookup.
   - `tools/bench-vs-threejs/harness/collect-local.mjs`: return `204` on `/favicon.ico` (`Q2 = 0` console errors on T4) and accept/write `--cell`, `--device`, `--driver`, `--os`, `--thermal-state` into `env` so `env.hardwareIssues === []`.

### `WP-5`: Universal Opt-Out Activation of All 6.1/6.1.3 Advanced Features & GPU-Fill Optimization *(Parallel Wave 2 — depends on `WP-1`, `WP-2`, `WP-3`)*
1. Flip remaining 6.1+ advanced features from opt-in to **ON by default (opt-out)** in `@aura3d/engine` & `@aura3d/rendering`:
   - `packages/engine/src/agent-api/app/rendererOptions.ts`: default `runtimeQualityPolicy` to `"p95-120"` when `quality === "auto"` (opt-out: `"legacy"` or `"off"`).
   - `packages/engine/src/agent-api/app/visualDefaults.ts`: default `antiAlias: "taa"` on eligible single-sample WebGPU frames (`webgpuTaaEligible` true, `quality !== "low"` and `quality !== "safe-basic"`; opt-out: `effects: { antiAlias: false }` or explicit mode) and default `ssrMaterialGuides: true` whenever SSR is active (opt-out: `effects: { ssrMaterialGuides: false }`).
   - `packages/engine/src/agent-api/physics/asyncPhysics.ts`: make `physics.worldAsync()` transparently call `preloadPhysics()` on first use so physics games require zero manual preload ceremony while preserving lazy WASM loading.
2. Optimize GPU-fill & WebGPU command scheduling so **NO game needs to opt out of advanced features**:
   - `packages/rendering/src/passes/ScreenSpaceReflectionsPass.ts`: half-resolution Hi-Z SSR raymarch + temporal reuse (`< 1.0 ms` GPU cost on M4 Pro Metal & Tesla T4).
   - `packages/rendering/src/renderer/PostprocessExecution.ts`: fuse `bloom` combine + `grade` + `vignette` + `TAA` resolve into a single composite pass on WebGPU, cutting Dawn command-scheduling overhead on `Thermal Drift` from `~17.5 ms` -> `< 2 ms`.
   - `packages/rendering/src/quality/RuntimeQualityGovernor.ts`: extend `"p95-120"` adaptation ladder (`renderScale` `[1.0, 0.92, 0.85, 0.78, 0.70]`, half-res SSR/GTAO ray count step-down) while keeping all visual effects active and zero GPU resource growth on scale transitions.
3. Verify explicit opt-out invariance: `effects: false` continues to hit `directWebGL2Kernel.ts` (`WP-3`) with `0` post passes, `0` FBOs, `0` RBs, and `<= 129.1 KB` gzip.

### `WP-6`: Upgrade All 37 Showcase Games & Examples to 6.1.3 Opt-Out Feature Set *(Parallel Wave 2 — depends on `WP-4`, `WP-5`)*
1. **Remove all showcase-game opt-out hacks:**
   - Revert `effects: { screenSpaceReflections: false, contactHardeningShadows: false }` in `apps/showcase-ramayan/src/main.ts` (`07987ec4b`) and verify `Ramayan` renders with full 6.0 + 6.1.3 defaults ON at `>= 95%` of `5.9.1` FPS on M4 Pro Metal & Tesla T4.
   - Audit all remaining `apps/showcase-*` entrypoints and remove any unintended `effects: false` / feature opt-outs that suppressed 6.0/6.1.3 defaults.
2. **Per-pixel SSR custom-shader upgrade across showcase games:**
   - Add `#include <a3d_ssr>` (GLSL + WGSL twin where authored) across custom glossy shaders in the 15 showcase games (`beat-hopper`, `aura-links-3d`, `pips-big-leap`, `cross-hop`, `splat-turf`, `bunker-zero`, `roadster-rush`, `patrol-wing`, `heatsink`, `aura-diamond-3d`, `slingshot-siege`, `aura-hoops-3d`, `tidebound`, `teleoperator`, `shape-shift-sprint`), proving zero `POST_SSR_MATERIAL_INPUTS_UNAVAILABLE` degradations.
3. **Async physics & GPU performance closure across games:**
   - Migrate `slingshot-siege`, `bank-shot`, `patrol-wing`, `beat-hopper`, `vault-breakers`, and `pips-big-leap` to transparent `physics.worldAsync()`.
   - Verify `Thermal Drift`, `Craterline GP`, `Slingshot Siege`, and `Ramayan` ALL reach `>= 95%` of `5.9.1` FPS on Daytona M4 Pro Metal WITH 100% of 6.0 + 6.1.3 opt-out features enabled (closing every `6.1.2` CHANGELOG known limit!).
4. **Add `examples/tsl-compute-stage-demo/`** exercising `defineStage`, `tsl.compute`, `app.compute.dispatchIndirect`, and opt-out WebGPU TAA + SSR guides.
5. Regenerate showcase port pages, catalog digests (`refresh-catalog-digests.mjs`), and `tests/fixtures/native-examples-catalog/expectations.json`.

### `WP-7`: 798-Row Three.js r187 Inventory Closure Ledger & `matrix.csv` Reconciliation *(Parallel Wave 2 — depends on `WP-1..4`)*
1. Run and harden `tools/bench-vs-threejs/visual/build-closure.mjs` + `tools/bench-vs-threejs/visual/coverage.mjs` against the installed `6.1.3` candidate tarball set.
2. Reconcile all `347` `weaker` and `71` `missing` rows in `docs/comparisons/threejs-r187-parity/matrix.csv` (across all `798` rows + child identities):
   - Implement any genuinely missing/partial r187 surface uncovered during closure audit (zero silent stubs or N/A hand-waving).
   - Bind every applicable row to an automated test or visual/runtime proof referencing the installed candidate SHA.
3. Confirm `node tools/bench-vs-threejs/visual/coverage.mjs` exits `0` with **`0` unresolved applicable rows** across all 798 identities and children.

### `WP-8`: Automated Cloud-GPU Offline Converged Path-Traced References (`B01–B10` & `W10`) *(Parallel Wave 3 — depends on `WP-1..7`)*
1. Build `tools/bench-vs-threejs/visual/cycles-reference.mjs` + `cycles_render.py`:
   - Deterministic Blender Cycles scene translator for all 10 visual benchmark fixtures `B01–B10` (consuming exact `fixture.mjs:sampleFrame(...)` transforms, camera matrices, geometry, PBR/glass/subsurface/anisotropy/clearcoat/hair/water/foliage materials, lights, and HDRI maps).
   - Progressive doubling convergence (`512 -> 1024 -> 2048` spp) verifying `< 0.5%` ROI mean radiance delta across two consecutive doublings before emitting `display`, `radiance`, `ids`, `motionXY`, `visibility`, `B06` `normals`, and control planes with SHA-256 digests and independent `generatorSha256`.
2. Build & run `tools/bench-vs-threejs/harness/run-cycles-gcp.sh` on an ephemeral GCP L4/T4 GPU VM (`auraone-cost-guard` enforced, `trap EXIT` guaranteed VM+disk deletion):
   - Freeze `visual-plan.json` + converged references BEFORE launching either arm.
   - Execute `node tools/bench-vs-threejs/run-b-visuals.mjs --reference-exe tools/bench-vs-threejs/visual/cycles-reference.mjs` for both installed Aura3D `6.1.3` and Three.js `0.187.0` on isolated localhost origins.
   - Run `tools/bench-vs-threejs/visual/score.mjs` & `validate.mjs` and emit candidate-bound `W10` fidelity evidence under `evidence/vs-threejs/<candidateSha>/visual/` & `W10/`.
   - If any `B01–B10` scene fails `W10` physical fidelity or temporal/contact/transmission accuracy against Cycles, fix the rendering discrepancy in `@aura3d/rendering` and re-capture until `W10` PASSES on the final immutable SHA.

### `WP-9`: `W6` (100 Held-Out Agent Authoring Trials), `W7` (Batteries Included), `W8` & `W11` *(Parallel Wave 3 — depends on `WP-1..7`)*
1. Create & run `tools/bench-vs-threejs/agent-trials/run-w6-prism.sh`:
   - Execute `tools/bench-vs-threejs/agent-trials/run.mjs` across all 100 held-out authoring tasks using `worker-model-prism.mjs` (routed through Kiro Prism `https://prism.auraone.ai`), `worker-compile-esbuild.mjs`, and remote headless Playwright (`worker-browser-playwright.mjs`) comparing Aura3D `6.1.3` docs/packages vs Three.js `0.187.0` docs/packages.
   - Collect paired pass-rate, token/turn budget, and zero-error runtime proof into `evidence/vs-threejs/<candidateSha>/W6/`.
2. Execute `node tools/bench-vs-threejs/run-w-ambition.mjs --run-w7 --run-w8 --run-w11` against the isolated packed `6.1.3` Aura3D + `three@0.187.0` comparator install:
   - Prove `W7` (batteries-included out-of-the-box capability parity without third-party plugins), `W8` (TypeScript/API ergonomics & zero-error migration), and `W11` (deterministic defect-class immunity) all PASS.

### `WP-10`: Physical 8-Device Hardware Matrix (`devices[8]`, `C1`, `W12`, `F1–F8`) & Blind Human Survey (`W9`) *(Wave 4 — depends on `WP-1..9`)*
1. Create & execute `tools/bench-vs-threejs/harness/run-device-matrix.mjs` across all **8 required physical hardware cells** (zero software adapters, zero emulation):
   - `apple-silicon`: Daytona Mac M4 Pro (ANGLE Metal WebGL2 + Metal WebGPU).
   - `windows-integrated` & `windows-discrete`: ephemeral cloud/dedicated Windows physical GPU hosts (Intel/AMD iGPU + NVIDIA/AMD dGPU; real `os`, `driver`, `browser`, `thermalState`).
   - `android-adreno` & `android-mali`: real physical Android devices (Qualcomm Adreno + ARM Mali) via BrowserStack Automate / AWS Device Farm APIs (WebGL2 + WebGPU where available, or signed `capabilityProbeSha256` where OS/driver lacks WebGPU).
   - `iphone-safari` & `ipad-safari`: real physical iPhone & iPad Safari devices via BrowserStack Automate / AWS Device Farm (WebGL2 + WebGPU capability probe).
   - `xr-headset`: physical Meta Quest 3 / Apple Vision Pro running `immersive-vr` stereo session (`trackedEyes: 2`, `passed: true`) + real pixel receipt.
2. Promote `xr` from `experimental` to `shipped` in `tools/receipts/ledger.json` & `docs/project/product-studio-claim-registry.md`, closing the final open row of `C1` (`C1 = 0`, `47/47` shipped receipts).
3. Compute `W12` cross-device ΔE color/luminance spread across all physical cells and confirm `F1–F8` (`r187-route-lifecycle.spec.ts` + zero resource growth) PASS on every supported cell.
4. Execute `W9` (`tools/bench-vs-threejs/harness/collect-w9-survey.mjs`):
   - Export blind, label-free paired `B01–B10` stills and motion clips (Aura3D `6.1.3` vs Three.js `0.187.0`, randomized A/B order) to Prolific/Respondent (`>= 100` unique verified human judgments per scene).
   - Run clustered bootstrap + Holm-Bonferroni (`alpha = 0.05`) analysis; verify `>= 65%` Aura3D preference on `>= 8/10` scenes and `>= 50%` on all `10/10` scenes; bind raw anonymized survey export SHA-256 into `evidence/vs-threejs/<candidateSha>/W9/`.

### `WP-11`: Immutable Single-SHA `6.1.3` Candidate Qualification (`E1`), Publish & Live Rollout *(Wave 5 — depends on `WP-1..10`)*
1. Bump all 25 workspace packages, `create-aura3d` templates, marketing HTML/JSON-LD, `apps/showcase-index/index.html`, `CHANGELOG.md`, `README.md`, and `docs/api/public-api.md` to **`6.1.3`**; regenerate derived outputs (`pnpm skills:sync`, `showcase-port-pages/sync.mjs`, `refresh-catalog-digests.mjs`, `seo-meta-pass.mjs --check`, `pnpm check:skills`).
2. Freeze ONE immutable release commit SHA (`CANDIDATE_SHA=$(git rev-parse HEAD)`), build the pack-only release plan (`aura3d-release-plan/1.0`, `packOnly: true`, `dryRun: false`, `25` tarballs), and run the complete single-SHA qualification pass:
   - Software-GL ACR suite (`tools/remote-acr/run.sh`) -> `acr-results.json`
   - Real-GPU NVIDIA Tesla T4 suite (ephemeral GCP VM) -> `gpu-t4-results.json` + `r187-route-lifecycle.spec.ts` (WebGL2 & WebGPU) + `xr-stereo-presentation.spec.ts` + `frame-cost.spec.ts`
   - `r187-esbuild.ts` + `r187-cube-browser.ts` + `scale-curves.mjs` + `production-evidence.mjs` packaging
   - `build-closure.mjs` + `coverage.mjs` (`798/798`)
   - `gate.mjs` (**`16/16` required targets PASS including `E1` + `7/7` `6.1 production` targets PASS**)
   - `ambition.mjs` (**`W1–W12` 100% PASS**)
   - `node tools/receipts/check.mjs --version 6.1.3` (**`47/47` shipped rows PASS**)
3. Publish all `25/25` packages to npm at `6.1.3` (`latest`), update `@aura3d/showcase-engine` to `npm:@aura3d/engine@6.1.3`, tag and publish GitHub Release `v6.1.3`, deploy `aura3d.auraone.ai` and `veer.auraone.ai` to Cloudflare Pages, and verify live `HTTP 200` + `marketing/scripts/check-version.mjs --registry` + clean external `npm install @aura3d/engine@6.1.3 @aura3d/cli@6.1.3` + `0` cloud remnants across GCP, Azure ACR, and Daytona.

---

## 6. Runtime States, Visual Defaults, Diagnostics & Edge-Case Specifications

### 6.1 Default Opt-Out vs Explicit Bare-Path Matrix

| Caller Configuration | Active Pipeline | Visual Features Active | Budget / Resource Contract |
| :--- | :--- | :--- | :--- |
| **Default `createAuraApp` / `createGame`** (`quality: "auto"`, default `effects`) | Full production WebGPU (or WebGL2) | GTAO, SSR + `#include <a3d_ssr>` guides, PCSS contact-hardening shadows, HDR bloom, filmic grade + vignette, native WebGPU TAA (eligible single-sample), `"p95-120"` governor, transmission/volume/dispersion, decals, glTF `MSFT_lod` | Zero per-frame resource leaks (`F8`), `>= 95%` of `5.9.1` FPS across all 37 showcase games |
| **Explicit Per-Feature Opt-Out** (`effects: { bloom: false, antiAlias: "fxaa" }`, `renderer: { runtimeQualityPolicy: "legacy" }`) | Full production pipeline with requested stage(s) omitted | All non-opted-out 6.0/6.1.3 features stay ON | Exact deterministic opt-out reflected in `app.diagnostics().visualDefaults` |
| **Explicit Bare Path** (`effects: false`, `environments.none()`, `material.basic()`, WebGL2) | `directWebGL2Kernel.ts` | Clean sRGB/linear direct canvas render only | `<= 129.1 KB` gz (`<= 8` reqs, `0` WASM), `{framebuffers:0, renderbuffers:0, programs:1, shaders:2}`, `1` draw, `P2 <= 0.5 ms` |
| **WebGL2 Device + `tsl.compute` Requested** | Compile-time explicit refusal | No silent CPU fallback | Explicit deterministic diagnostic error (never silently returns zeroes) |
| **GPU Context Loss / Governor Scale Step-Down / Disposal** | `frameLoop.ts` + `WebGPUResourcePool.ts` + `createAuraAppCore.ts` | Clean recovery via `onDeviceRestored`; `step()` after disposal is a safe no-op | Zero unhandled `PRD07_RENDERER_MOUNT_REVOKED`, zero monotonic `shaderModules`/`pipelines`/`buffers`/`textures` growth |

### 6.2 Diagnostics & Telemetry Invariants
- `app.diagnostics().visualDefaults` MUST truthfully report the active state of every opt-out feature (`ambientOcclusion`, `screenSpaceReflections`, `ssrMaterialGuides`, `contactHardeningShadows`, `bloom`, `grade`, `antiAlias`, `runtimeQualityPolicy`).
- `app.diagnostics().errors` MUST remain `[]` across all 37 showcase routes, all examples, and all benchmark scenes (`Q2 = 0`).
- No silent renderer fallback (`allowFallback: false` throws `AuraRuntimeError` if requested backend is unavailable; software adapters are rejected by hardware benchmark runners).

---

## 7. Verification & Acceptance Checklist (`- [ ]`)

### Phase A — `CODE_COMPLETE_GO` Gate (Deterministic & Scoped — Local/Fast Verification)
- [ ] **File & Symbol Completeness:** Every `CREATE`/`MODIFY` entry in Section 4 (`WP-1` through `WP-7`) implemented with zero `TODO`s, placeholders, or mock stubs in production paths.
- [ ] **Typecheck, Build & Skills Integrity:**
  `pnpm build && pnpm typecheck && pnpm check:skills && node tools/site/seo-meta-pass.mjs --check`
- [ ] **Targeted Engine, Rendering & Harness Unit Tests:**
  `pnpm vitest run tests/unit/engine/retained-draw-list.test.ts tests/unit/rendering/static-instance-batch.test.ts tests/unit/rendering/contact-shadow-mask.test.ts tests/unit/rendering/native-webgpu-perf-round3.test.ts tests/unit/parity/lens-flare-native-sprite.test.ts tests/unit/physics/bounds-reuse.test.ts tests/unit/tools/marketing-version.test.ts`
- [ ] **WP04 Esbuild Bundle Gate (Local Deterministic Check):**
  `pnpm exec tsx tools/packed-consumer-check/r187-esbuild.ts` confirms `cube` emitted JS+WASM **`<= 129.1 KB` gzip** (`W3` win; parity floor `<= 258.2 KB`), `0` WASM bytes, and zero `softboxEmbedded`/`neutralEmbeddedLoader`/`rapier`/`recast` chunks in `cube`.
- [ ] **798-Row Closure Coverage Gate:**
  `node tools/bench-vs-threejs/visual/build-closure.mjs && node tools/bench-vs-threejs/visual/coverage.mjs` exits `0` with `0` unresolved applicable rows across all `798` Three.js `r187` identities + children.
- [ ] **Universal Opt-Out Audit:**
  Verify `apps/showcase-ramayan/src/main.ts` has no SSR/contact-hardening opt-out, all 15 custom-shader showcase games include `#include <a3d_ssr>`, `runtimeQualityPolicy` defaults to `"p95-120"`, native WebGPU TAA defaults ON on eligible single-sample frames, and `effects: false` cleanly hits `directWebGL2Kernel.ts`.

### Phase B — Single-SHA `6.1.3` Full Parity, Competitive Ambition, Hardware & Live Deployment Acceptance
- [ ] **Remote Software-GL ACR Pass (`P1–P6`, `T1`, `Q1–Q2`, `D1–D3`, `M1`):**
  Run `tools/remote-acr/run.sh` on immutable `CANDIDATE_SHA`: `P2 <= 0.5 ms`, `T1 <= 30` rows favoring Three.js, `Q2 = 0` warnings/errors, `frame-cost.spec.ts` passes `1` draw / `0` FBO/RB direct-path cube.
- [ ] **Remote Real-GPU NVIDIA Tesla T4 Pass (`P7`, `W1`, `W2`, `F8`, XR, `scale`):**
  On ephemeral GCP T4 VM (`CANDIDATE_SHA`, `0` remnants on exit):
  - All 5 `P7` scenes (`pbr-viewer`, `forest`, `skinned-character`, `game-loop`, `shader-water`) beat or match Three.js 4x MSAA (`W1` PASS) and main-thread CPU beats Three.js across `static`, `moving`, `skinned`, `instanced` (`W2` PASS).
  - `forest` submits `<= 8` draws with matched triangles & `pixelsMatched === true`; `allocation <= 2x`; `mountMs <= 500 ms`; `scale` curves reach `{instances: 100k, visibleTriangles: 10M, actors: 1k, particles: 1M}`.
  - `r187-route-lifecycle.spec.ts` passes with `0` `Live resource growth` on WebGPU & WebGL2 across all routes including `aura-diamond-3d`, `bank-shot`, `bunker-zero`, `cross-hop`, `silt-and-signal-port`, `slingshot-siege`, and `examples/aura-slam/view/harness.html` (`0` `PRD07_RENDERER_MOUNT_REVOKED`).
  - `tests/browser/xr-stereo-presentation.spec.ts` passes both `direct` and `hdr-post-taa` with `simulationTicks === 2`.
- [ ] **Real-GPU Showcase Frame-Rate Gate (Daytona Apple M4 Pro Metal):**
  All 37 showcase games — including `Thermal Drift`, `Craterline GP`, `Slingshot Siege`, and `Ramayan` — run at `>= 95%` of `5.9.1` FPS **with 100% of 6.0 + 6.1.3 opt-out features enabled** and `0` errors.
- [ ] **Offline Converged Path-Traced Visual Fidelity (`B01–B10`, `W10`):**
  `tools/bench-vs-threejs/harness/run-cycles-gcp.sh` completes `B01–B10` with independent converged Blender Cycles references (`validateReference` + `validateRun` PASS) and `W10` PASSES `evaluateAmbition()`.
- [ ] **Agent Authoring Trials & Batteries (`W6`, `W7`, `W8`, `W11`):**
  `tools/bench-vs-threejs/agent-trials/run-w6-prism.sh` (100 tasks via Kiro Prism) + `node tools/bench-vs-threejs/run-w-ambition.mjs --run-w7 --run-w8 --run-w11` PASS `evaluateAmbition()`.
- [ ] **Physical 8-Device Matrix (`devices[8]`, `C1`, `W12`) & Blind Human Survey (`W9`):**
  All 8 physical cells (`apple-silicon`, `windows-integrated`, `windows-discrete`, `android-adreno`, `android-mali`, `iphone-safari`, `ipad-safari`, `xr-headset`) pass `verifiedProduction` + `production.mjs:devices`; `xr` promoted to `shipped` (`C1 = 0`, `47/47` receipts in `node tools/receipts/check.mjs --version 6.1.3`); `W12` ΔE spread PASS; `W9` (`>=100` judgments/scene, `>=65%` on `>=8/10`, `>=50%` on all) PASS.
- [ ] **Single-SHA Unified Gate & Ambition Closure (`E1`):**
  `node tools/bench-vs-threejs/gate.mjs --candidate "$CANDIDATE_SHA"` prints **`16/16` required targets PASS (including `E1`) + `7/7` `6.1 production` targets PASS**, and `ambition.mjs` prints **`W1–W12` 12/12 PASS**.
- [ ] **Publish, Live Deploy & `0`-Remnant Teardown:**
  All `25/25` npm packages live at `6.1.3`, GitHub Release `v6.1.3` live, Cloudflare Pages `https://aura3d.auraone.ai` + `https://veer.auraone.ai` return `HTTP 200` serving `6.1.3`, `node marketing/scripts/check-version.mjs --registry` passes, clean external `npm install @aura3d/engine@6.1.3 @aura3d/cli@6.1.3` + `aura3d --version` (`6.1.3`) passes, and CLI verification proves `0` leftover GCP VMs/disks, Azure ACR temp tags, or Daytona sandboxes.

---

## 8. Out of Scope & Guardrails

- **Frozen Comparator Denominator:** Never alter `THREE_R187_VERSION` (`0.187.0`) or `THREE_R187_COMMIT` (`7e89746a687bb88271253698fa108b1dd59825d0`), never weaken any threshold in `production-targets.json`, `required-targets.json`, `ambition.mjs`, or `visual/validate.mjs`, and never reclassify failing parity rows as `NA` to inflate pass rates.
- **Zero Fabricated Evidence:** Never forge GPU timings, software-emulated device rows, self-rendered Aura3D/Three.js frames as offline Cycles references, or synthetic `W9` human preference votes. Every external cell must carry real, reproducible SHA-256 artifacts bound to the single `6.1.3` candidate commit.
- **Explicitly Out of Scope (`Separate work`):** Breaking public API renames (all `6.1.3` API additions/defaults remain backward-compatible with `6.0`/`6.1` signatures), non-Cloudflare hosting providers (Vercel), and modifying historical `Aura3DPRD-6.1.md` or archived `6.1.0` evidence directories.
- **Execution Invariants:** Zero `AskQuestion` prompts, zero manual human approval/sign-off gates, zero external LLM/Prism critic-review loops, zero local Docker daemon usage, zero local headed Playwright browser launches, and mandatory `0`-remnant teardown on every ephemeral cloud VM/sandbox.
