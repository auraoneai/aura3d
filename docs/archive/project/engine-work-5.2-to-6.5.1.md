# Engine work list, 5.2 to 6.5.1

> Historical: every item here was finished, measured or decided by 6.5.2 (2026-12-23). What is still open is in [`docs/project/future-engine-work.md`](../../project/future-engine-work.md). Kept because code comments, tools and tests cite its item ids (N1 to N8, B1, C1, E1, F1 to F8, K1 to K5, S1 to S5).

Status: backlog for a future release. Not in 5.2.0 or 5.2.1. Recorded 2026-11-07 after a real-GPU investigation of every experimental 5.x feature across the 25 showcase games (headless Chrome, ANGLE Metal, Apple M-series; evidence was kept under `/tmp/a3d-exp-out/` on the investigation machine).

Owner rule for these features: on by default in a game only after it passes a real-GPU check (renders, no errors, look matches the WebGL2 default, no large fps loss). Until then they stay behind the lab flags (`?backend=`, `?worker=1`, `?gamut=p3`, parsed in `examples/shared/lab-flags.ts`).

## After 6.5.1 (recorded 2026-12-22)

- **Still slower than 6.4.2 (uncapped frame time, one Apple M6 Mac, 3 or 4 alternating pairs):** Iron Crown 1.17, Ramayan 1.11, Aura Links 1.07.
  - Iron Crown: about 2.5 ms of it is the contact-shadow mask that 6.5.0 draws for spot lights. It needs a cheaper mask with the same picture.
  - Ramayan: removing its grass saves only about 0.5 ms of the 3.4 ms. The cause of the rest is not found; profiles point to shadow drawing and post-processing.
  - Aura Links: the cause of the last 7% is not found. An unmeasured lead: 6.5.0 added about 690 bytes of mostly unused data to each WebGPU material.
- **Features still off in the games because of their cost:** motion blur and TAA add about 13% in Roadster Rush; `shadows.vsm` with many moving casters; disc area lights in small rooms (about 4 to 5 ms in Veer's Home Nook). TAA on WebGPU ran 1.02 to 1.09 times MSAA in 16 quiet runs, just under its 1.1 limit.
- **`world.grass` is cheap enough to try again:** under 1% in Aura Links. Measure Aura Diamond and Where the Wind Wanders before switching it on.
- **Unmerged experiments:** local branches `feature-cost-vsm` (one caster draw per shadow level; switching it on in games drew no pages), `feature-cost-area-rows` (cheaper disc integral, changes brightness), `feature-cost-taa-copy`.
- **Physical material coatings in bundled apps without the engine:** an app that uses `@aura3d/rendering` and `@aura3d/assets` directly, without `@aura3d/engine`, loses the registration of clearcoat, sheen, transmission and the other lobes in a production bundle (6.5.0 and 6.5.1 alike). `asset-runtime.js` itself must be in `sideEffects`, which adds about 570 KB before compression, or the lobes must be registered explicitly. The `sideEffects` test needs a real bundle check: it passed while the bundle was still empty.
- **Tornado:** a fine grain shows in the strands when zoomed in.
- **Build memory:** an app that imports `@aura3d/assets` next to the engine needs about 1.8 GB of heap. Less needs lazily loaded file formats.

## Already fixed (5.2.1 engine patch and the 5.2.0 site)

- `?backend=webgpu` never gives a black game: unsupported scenes fall back to WebGL2 before a WebGPU context is taken, and log `[aura3d] BACKEND_FALLBACK: ...` (was silent).
- WebGPU accepts partly filled array uniforms (Gridlock Courier went black on `u_instanceMatrices`).
- `?gamut=p3` falls back to sRGB instead of failing to mount (Slingshot Siege, Saltwind Highway drew nothing).
- Aura FC 3D no longer crashes on `?worker=1`; Aura FC 3D, Pips' Big Leap and Glint Courier now pass the lab flags to the engine.

## 5.5.1 task list (after 5.5.0; recorded 2026-11-09)

5.5.0 is the last feature release of this program. These are the items still open after it, for a 5.5.1 patch when the owner asks for it.

| # | Item | Why | Done when |
|---|---|---|---|
| P1 | WebGPU batched uniform uploads: one upload per batch with dynamic offsets instead of about 900 small `writeBuffer` calls a frame | Pip's Big Leap runs at 0.89x WebGL2 on WebGPU (about 6 ms more per frame across 1,087 draws) | Pip's Big Leap holds >= 0.92x over 10 load-gated pairs and switches to `backend: "auto"` |
| P2 | WebGPU draw merging: combine compatible draws the way the WebGL2 path already does | Same gap; WebGL2 gets merged draws that WebGPU does not | Draw count per frame on WebGPU matches WebGL2 for the same scene |
| P3 | Lower WebGPU native per-frame overhead in Lamplight Line (about 3 ms native plus 2.5 ms draw path) | Lamplight Line runs at 0.89x WebGL2 on WebGPU | Lamplight Line holds >= 0.92x and switches; the switch is prepared in round 4 notes |
| P4 | Worker frame rate: count worker-presented frames in `workerRootApp` so `diagnostics().fps` is real in worker mode | Worker rendering works in all 30 games, but its speed is unmeasured | Worker fps measured in all 30 games against the main thread |
| C1 | Run the fixed agent-authoring comparison (section 4, C1) against 5.5.0 | The N1-N8 baseline and the B1 bridge shipped, but the benchmark that shows whether turns, tokens and time dropped has not been run | Report with turns, tokens, time, cost, visual quality and correctness per arm |

**Status (2026-11-09 evening):**
- P1 done: per-frame uniform arena, patch-range uploads, bind groups remembered per arena range (branch `exp/551-wgpu5`).
- P2 not needed for these scenes: native draw counts already match WebGL2 (1,138 per frame in Pip's Big Leap).
- P3 partly done: native DoF passes share the batch encoder and keep their uniforms, samplers, views and bind groups; Lamplight quad sprites skip unchanged updates.
- Pip's Big Leap and Lamplight Line switched to WebGPU on the owner's go (same frame, 0 errors, 1.01x and 0.97x on load-clean pairs); live on the site. Open: repeat the 10-pair sample on a quiet machine.
- P4 done: worker-presented frames counted (`exp/551-workerfps`); per-game worker fps being measured.
- C1 done on 5.5.1 (2026-11-10): 72 runs, report in `tests/reports/benchmark-c1/REPORT.md`, numbers in `evidence/vs-threejs/RESULTS-agent-authoring-c1-5.5.1.md`. Aura3D apps 17% shorter than three.js, same functional pass rate, 13 of 24 blind visual pairs. Bridge rule not met.
- Shipping: engine changes go live on the site through the site-only path, and npm gets them in the next batched release (AGENTS.md "Shipping rules").

**Open after 5.5.1 (recorded 2026-11-10; no version until the owner asks):**

| # | Item | State |
|---|---|---|
| E1 | Agent efficiency: fewer turns and tokens per Aura3D scene | First A/B stopped (`tests/reports/benchmark-c1/EFFICIENCY.md`): the done rule gave worse-looking scenes and the docs change was reverted (`35a0347dc`). Next try: the exact-signatures block alone, with the agent seeing a screenshot, on a cloud runner. CLI changes stay on `exp/agent-efficiency`, unpublished. |
| F1 | Lamplight Line and Duneglide: a quick left or right turn can show one solid background-colour frame (owner report) | Shipped in 5.5.3 (`2026-11-12`): fixed `warmGeneratedProgramsSync` (`warmup = true`), WebGPU `[0, 1]` Reversed-Z far-plane frustum culling (`CullingBatching`, `InstanceFrustumCull`), deferred WebGPU swapchain `unconfigure()` handoff across `setScene()`, and collinear/180° camera guards. |

**Shipped in 5.5.6 (2026-11-12):**
- `@aura3d/debug`: `createBlackFrameWatch` / `installSafetyNet` clears its scratch 2D probe canvas before `drawImage` and skips all-transparent (`alpha === 0`) post-present WebGPU swapchain reads instead of counting them as rendered black frames (`alpha === 255`), preventing false-positive `?aa=0&post=0...` downgrade reload loops on WebGPU routes.
- `@aura3d/engine`: `compilePostprocess` on the `v2` route no longer stamps a conflicting `options.toneMapping.outputColorSpace = "srgb"` when `outputColorSpace: "display-p3"` is authored, allowing WebGPU `toneMappingDefaults` to negotiate wide-gamut Display-P3 or graceful sRGB fallback without throwing `WEBGPU_OUTPUT_COLOR_SPACE_UNSUPPORTED`.
- Showcase & website: all 30 showcase games use 100% native `@aura3d/engine` procedural multi-material geometry (zero external game `.glb` files), crisp distance fog without milky white wash or gameplay DoF blur, `"ZYX"` wheel/pose transforms, rigid pitched/rolled jump frames, and enclosed coastal railcar / rear-chase camera in Lamplight Line.

**Shipped in 5.5.3 (2026-11-12):**
- Full 30/30 native WebGPU post & shader parity: 1× and 4× MSAA SSR, native WGSL Sobel `outline`, 3-pass WGSL SMAA 1×, v2 HDR/LDR TAA, Display-P3 post stages, `@binding(3)` linearized scene depth for WGSL custom post passes, and WGSL twins for `material.strata`, `material.caustics`, `material.lightBeam`, `material.toon`, `material.distance`, `material.shadow`, `effects.toon`, `VolumetricFogPass`, `DecalPass`, and `MeshParticlePass`.
- Default-on 5-rung zero-remount `RuntimeQualityGovernor` with iOS Low Power Mode 30 Hz VSync lock detection, TBDR 4× MSAA `storeOp: "discard"` / `gl.invalidateFramebuffer`, KTX2/ASTC capability wiring + `PostResources` resize trim, compiler geometry/material pooling + static auto-batching + tight shadow culling, iOS `"interrupted"` audio recovery, coarse-pointer `TouchControls`, zero-reflow `HudKit`, and coalesced OffscreenCanvas worker patches with ES module worker bundling.

Rules as before: paired load-gated fps runs, a game switches only at >= 0.92x, WebGL2 output unchanged, public API additive only.

## 1. WebGPU as a working backend (about 100 h)

Today no game renders on WebGPU. 13 games fall back because their post stack needs depth textures WebGPU does not have; the rest hit missing WGSL passes. Work packages, in the order that unblocks the most games:

| # | Work | Games unblocked | Est. |
|---|---|---|---|
| W1 | Depth textures on the WebGPU device plus a WGSL SSAO pass; remove `ssao` from the pre-check (`packages/engine/src/agent-api/compiler/postprocess.ts:441-455`; `packages/rendering/src/WebGPUDevice.ts:2709-2731`; `packages/rendering/src/webgpu/WebGPUPostShaders.ts`) | 12 (Hoops and Cross Hop need only this) | 20 h |
| W2 | Depth of field in the native WebGPU LDR chain with MSAA resolve, motion blur, vignette, grain, chromatic aberration, outline (`packages/rendering/src/renderer/PostprocessExecution.ts:227-293`) | 9 | 16 h |
| W3 | WGSL SSR on top of W1 | 6 | 16 h |
| W4 | WGSL volumetric light and motion blur (`packages/rendering/src/webgpu/WebGPUTemporal.ts`) | 4 | 20 h |
| W5 | Point-topology particles in WebGPU depth and shadow passes (`packages/rendering/src/DepthPass.ts:458-470`); wind-sway depth deform (`WGSL_DEPTH_DEFORM_UNSUPPORTED`); fog contributor in generated PBR (`WGSL_PROGRAM_MISSING`); unlit billboard sprites (`NATIVE_UNLIT_SPRITE_UNSUPPORTED`) | Saltwind, Shadowstep, Gridlock | 12 h |
| W6 | WGSL versions of custom GLSL through the portable shader path (Roadster Rush, Cumulus Dash first; the 11 GLSL-heavy ports after) | 2+ | 12 h+ |
| W7 | Real-GPU pass per game, then turn on `backend: "auto"` where the look matches | all that pass | 4 h |

Acceptance: a game counts as WebGPU-on only when the canvas holds a `webgpu` context, there are no mount errors, and the frame matches the WebGL2 default in static regions.

## 2. Worker-owned rendering (about 100 h + 8 h per game)

No game can run on it. The worker app cannot host game code: `app.nodes`, `app.physics`, `onFrame` and `step` throw, and the protocol can only replace the whole scene (`packages/engine/src/agent-api/app/workerRootApp.ts`, `workerProtocol.ts:148-160`). `createGame` drops worker requests by design (`packages/game/src/createGameCore.ts:129-139`), and the site build ships no render worker bundle.

| # | Work | Est. |
|---|---|---|
| K1 | Patch protocol message: batched node transform, visibility, material, animation-param changes; host-side `app.nodes.require` proxies that queue patches flushed in `stepAsync` | 40 h |
| K2 | Async game loop in `createGame` (rAF → logic and physics on the main thread → `await stepAsync`) | 24 h |
| K3 | Host-side picking (CPU raycast mirror or async worker pick), camera and animation options, host-projected DOM labels | 30 h |
| K4 | Bundle `render.worker` in the site Vite build; games pass `createWorkerRendererWorker` to `labAppOptions(flags, createWorker)` | 4 h |
| K5 | Per-game port and real-GPU parity/fps check | 8 h per game |

Gain to verify before investing: main-thread headroom on heavy games (input latency, HUD smoothness). Not a visual change.

## 3. Wide-gamut (Display-P3) output (about 13 h)

Every game's post chain has a legacy colour-grade pass that the P3 output route rejects, so P3 never becomes active. With those fixes P3 works, but for this content (sRGB-authored, ACES-tonemapped) a correct P3 frame matched the sRGB frame within 0.1 mean RGB on Aura Hoops 3D: no visible gain today.

| # | Work | Est. |
|---|---|---|
| P1 | Colour grade inside the OutputPass epilogue (`OUTPUT_COLOR_GRADE`), admit `color-grade` in `outputPassRouteTone`, map `fxaa` to the fused FXAA (`packages/rendering/src/webgl2/LegacyPost.ts:3074`, `output/OutputPass.ts`); paired sRGB look check on all games | 10 h |
| P2 | Allow vignette, film grain, SMAA and FXAA in `prepareP3DisplayTail`; use `tailPipeline` for the plan (`packages/rendering/src/post/v2Stages.ts:2089-2098`, `LegacyPost.ts:3253`) | 2 h |
| P3 | Turn on only for content that actually uses colours outside sRGB (wide-gamut textures or HDR-graded scenes), after a paired check on a P3 display | 1 h |

## Related, in progress

Reversed depth precision: engine fixes for contact shadows, sky, fog, SSAO/SSR/DoF and shadows under reversed depth are a separate lane targeted at 5.2.1; it is on by default in Ion Circuit already. Logarithmic depth stays off (hand-written GLSL does not write log depth, and reversed float depth already gives full precision).

## 4. Agent authoring: native baseline, three.js asset bridge, fixed comparison (next active work after 5.2.0)

Source: neutral benchmark `tests/reports/benchmark-505/REPORT.md` (24 tasks x 3 runs; median turns 25 docs / 14 cheat sheet / 5 three.js; median tokens 1.45M / 420K / 63K; visual wins vs three.js 23.5% / 25%; 52 of 77 clear three.js wins attributed to engine defaults: look/lighting 21, materials 9, framing 8, silent fallbacks 8, missing helpers 6; 18 to less agent detail). "Finished" there means "did not hit the 40-turn cap", not "acceptable result".

Order: native baseline first, bridge second, comparison third. Each item starts after 5.2.0 is published and must not touch a release candidate under test.

| # | Deliverable | Owner | Starts from | Done when |
|---|---|---|---|---|
| N1 | Colour input: every CSS colour form parses in materials, background, lights, fog; invalid values error loudly (no near-black fallback) | engine lane | `packages/engine/src/agent-api/colorUtils.ts:25-33` | benchmark games-2 stacker renders its colours; unit tests for each form and the error |
| N2 | Structured reflection environment for metal and glass (room-style, generated in code, no HDRI file) as the default IBL when none is authored | rendering lane | softbox environment (5.2.0) + three.js RoomEnvironment as a reference for the idea only | materials-1 glass and steel spheres readable against a light backdrop on real GPU |
| N3 | Plain look path that matches authored colours (no ACES desaturation by default on simple lit scenes, no stacked fill washout) | rendering lane | `postprocess.ts:249-254` default operator, benchmark cause A frames | the cause-A benchmark scenes re-rendered: luma/saturation within the three.js band |
| N4 | Framing and shadows by default in the standard creation path (use existing `frameCameraPose`/`measureFrameFill`; key light casts shadows) | docs + templates lane | templates, cheat sheet, `llms.txt` | the cause-E scenes frame the subject at the target fill without hand-placed cameras |
| N5 | Starter scenes, verified on real GPU: product viewer, outdoor, interior, small game, animated presentation | templates lane | `create-aura3d` templates | each renders, passes check-deploy, and is linked from the cheat sheet |
| N6 | Agent tools: installed version and API surface, matching example lookup, validate, render with diagnostics, exercise an interaction, batched scene edits | agent-tools lane | existing CLI checks and render probe | an agent can run author, validate, render, inspect, correct without leaving the tools |
| N7 | Guessed-name handling: mine benchmark transcripts; same-semantics names become aliases, different-semantics names give an error naming the native call | engine lane | 5.2 guessable-API work | top recurring wrong guesses from the transcripts covered by tests |
| N8 | Declaration cleanup: `SOFTBOX_SPECULAR_GZIP_BASE64` (and any similar generated literal) typed as `string` so `.d.ts` stays small (5.2.1) | rendering lane | `tools/environments/bake-softbox.ts` output | packed `.d.ts` has no base64 literal; runtime bytes unchanged |
| B1 | Narrow three.js bridge: a structured scene factory (returns scene, assets, clips) runs at build time with a fixed seed and asset-readiness wait; exports via three's GLTFExporter (export hidden objects and the supplied clips explicitly); maps into Aura3D typed assets; writes a supported / approximated / unsupported report; keeps generator source, parameters, seed and stable IDs so regeneration preserves native edits; first mode preserves the authored look, restyling is a separate explicit step. Behaviour (input, physics, scoring, UI) stays native. Shaders: standard materials plus an explicit effect-mapping list; static procedural patterns may be baked to textures; everything else reported, never silently substituted | bridge lane | `aura3d migrate three` codemod, `@aura3d/three-compat` (reuse what applies) | 3 procedural asset recipes import, render on real GPU, and regenerate without losing native edits |
| C1 | Fixed comparison: 8 tasks chosen before results, 3 runs each; arms: improved native Aura3D (same version), three.js, three.js + bridge (all authoring, export and repair counted) | benchmark lane | `tools/agent-eval` | report with visual quality, functional correctness (requested interactions work), billed cost (actual, incl. cache), wall time and tool time, failed and capped runs, asset size, load time, runtime fps, and one predefined follow-up edit per task |

Decision rule for the bridge: keep it as a supported route if it gives about 25% lower time or cost at comparable quality and correctness, or clearly better quality at comparable time and cost, against the improved native workflow on the same Aura3D version. If the gain is only in procedural assets, support it only for assets. If native authoring is competitive after N1-N7, native stays the default.

Related ideas from other engines (ideas only, no code): Babylon's one-call default environment and content-based camera framing (N2-N4); a public runnable playground with shareable example URLs (separate, longer project); keeping the core API stable so model knowledge stays correct; PlayCanvas shipping skills and verification in new projects (already done in `create-aura3d`).

## Open after 5.5.6 (recorded 2026-11-14; no version until the owner asks)

| # | Item | State |
|---|---|---|
| S1 | `material.brushedMetal` binds the `brushed-metal-anisotropy` direction field as its `normal`, so it decodes to a near-tangent normal | Found while fixing the roughness-as-normal bug in 5.5.6. Needs its own conversion (direction field, not height); left unchanged so brushed-metal looks did not shift in a patch. |
| S2 | The procedural texture generator's cache key omits `contrast` | Two specs that differ only in `contrast` share one cached texture. Add `contrast` to the key. |
| S3 | `@aura3d/engine/sculpt` kernel file is 3,194 lines (arch-gate limit 2,500) | Allowlisted until 2027-01-31. Split into mesh primitives, SDF sculpting and assembly modules without changing exports. |
| S4 | Iron Crown's `sculptSdfHairMass` (smooth one-piece SDF hair) is game-local | It uses its own smooth-min and head constants; generalize it onto the kernel's SDF helpers (look-matched) before adding it to `@aura3d/engine/sculpt`. |
| S5 | `frostedGlass` now gets a flat normal with small scratch grooves (was a uniform 55° tilt) | Part of the 5.5.6 height-to-normal fix. Only Veer Wonder World uses it; recheck its diorama on the next Veer deploy. |

**Status (2026-11-14 evening):** S1–S5 done on `main` and live on the site (site-only path); npm gets them in the next batched release.
- S1 done: `brushed-metal-anisotropy` bound to `normal` now becomes a seamless groove normal map (`proceduralBrushedMetalNormalMap`, tilt ≤ ~19°) and the roughness map streaks along the grooves instead of reading a constant channel. Iron Crown's brass trims lost their stray white highlight stripes.
- S2 done: `contrast` is part of the procedural texture cache key.
- S3 done: the sculpt kernel is split into `kernelMath`, `meshPrimitives`, `prefabSlots`, `meshFairing`, `sdfSculpt`, `meshAssembly` (all under 800 lines) behind the `proceduralKernel.ts` barrel; output hashes identical; allowlist entry removed.
- S4 done: `sculptHairMassMesh` (+ `sminCubic` / `smaxCubic`) in `@aura3d/engine/sculpt`; Iron Crown uses it with bit-identical hair.
- S5 checked: Veer Wonder World does not use `material.frostedGlass` (its `frostedGlassMat` is unused and built on `material.standard`); the 5.5.6 rubber fix removed a grey streak on GoGo's wheels. Veer redeployed on 5.5.6.
- 5.5.6 ACR source pass: run `native-5-source-112` on `1ad107917` (post-publish qualification).

## After 5.6.0 (2026-11-19, from the 30-game real-GPU Idol QA pass)

Each item below is worked around inside the affected games; fix it in the engine, keep the workarounds valid.

- F1 (fixed in 5.7.0, behaviour change) Nested model handles took world coordinates: `setPosition` on a model added under a moving group was world-space, so rigged characters nested in groups landed near the origin (Bellkeeper keeper, Splat Turf / Saltwind drivers). Root cause: `collectRuntimeNodeHandles` (`agent-api/app/runtimeNodes.ts`) linked an authored nested model/primitive handle as "world-facing", a compatibility seam from the flattened-scene era; groups and runtime-added children were already local. Handles are now parent-local everywhere (`tests/unit/engine/nested-model-handle-local.test.ts`); physics binding, `syncBody`, bone attachments and camera subjects keep world poses. The per-game top-level workarounds stay valid (lessons-learned M18).
- F2 Transient lights still skip draws when a light ARRIVES: 5.6.0 keeps drawing with a ready variant only when it has at least as many direct lights (WebGPU rejects a smaller bound). Pre-warm light-count tiers or key programs by fixed light budgets so a VFX flash never drops draws.
- F3 (resolved on `next/5.7.0`; not the F1 root cause) `setInstanceMatrices` batches under a static group ignored the parent transform. The batch's runtime id links it under its group, so the dense matrices compose the parent for `instances.model` and `instances.<primitive>` (F3 case in `tests/unit/engine/nested-model-handle-local.test.ts`). 5.6.0 fixed per-instance transforms and wind batches in the render path (`tests/unit/engine/parented-skinned-and-wind-instances.test.ts`).
- F4 Scene/venue switch shows one black frame (Diamond park switch, FC/Iron Crown worked around with a held frame/transition card).
- F5 Runtime opacity changes cannot switch a model's blend mode (5.6.0 handles `material.opacity < 1` at load).
- F6 Texture mips are built on the CPU (Bunker floor-load card 6-8 s); `diagnostics()` costs ~19 ms per call.
- F7 Physics CCD cost: Slingshot Siege level 4 ~64 ms per physics step (packages/physics/src/Shape.ts bounds + Rapier); autoplay fails that level.
- F8 Hoops Rucker floodlight veil: 1-2 frame luminance jump on camera swings that only disappears with the sun light off (shadow/fog/bloom ruled out).
- 5.6.0 ACR source pass: runs `native-5-source-560-004` (57/58; unit-1-of-10 shard time limit) + `native-5-source-560-004v` (16/16 unit shards) on `fb728d1f4`.
