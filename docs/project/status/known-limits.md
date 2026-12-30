# Aura3D Known Limits

Date: 2026-12-23
Status: canonical limitations doc

This file lists the engine's current engineering limits and the roadmap
behind them, for project docs, release copy, and showcase review. A guide or
README that touches one of these areas uses the scope stated here.

## Release limits

Prior real-GPU acceptance covered 30 live games. Each capability
claim is tied to its public API, package, route, and retained evidence, and a
route's visual approval covers that route.

The engine limits found in the 5.6.0 real-GPU QA of the 30 games are fixed as of 6.5.2
([history](../../archive/project/engine-work-5.2-to-6.5.1.md#after-560-2026-11-19-from-the-30-game-real-gpu-idol-qa-pass)). Open
engine work is in [future-engine-work.md](../future-engine-work.md).

## 6.5 limits

Most features that earlier versions listed here as missing now draw on WebGL2 and WebGPU. What remains:

- **GPU coverage is one machine.** The 6.5 feature captures ran on an Apple M6 Mac in headless Chrome
  ([summary](../../../evidence/gpu-verify/6.5.0/summary.json): 725 of 726 cases passed). Windows GPUs, phones
  and XR headsets were not measured.
- **TAA costs CPU time in scenes with many moving draws**, because a velocity pass draws every moved object again
  (without building a material for each: in Roadster Rush about 4% per drawn frame on WebGPU and 15% on WebGL2). It is
  opt-in below the `ultra` tier: `effects: { antiAlias: "taa" }`. Motion blur uses a shorter version of that pass:
  in 6.6.2 it adds about 5% per drawn frame in Roadster Rush on WebGPU with the frame limit off (no lost frames at 60 Hz) and about 8% on WebGL2.
- **`shadows.vsm` gains little in small scenes.** In three games it cost between 2% less and 4% more than the default cascades. It pays
  off in large scenes that are mostly still.
- **Traced GI converges more slowly on WebGL2.** On WebGL2 the rays run on the CPU inside a time budget, so large scenes converge more slowly.
- **WebGL2 fallbacks.** `physics.mpm`, `physics.gpuAvbd` and `physics.deformable` run on the CPU with smaller budgets.
  Your own compute shaders and storage textures need WebGPU.
- **One textured area light per frame** is sampled per pixel; others emit their average colour. Textured sphere lights always do.
- **A light that arrives shows up a few frames late the first time.** Its shader programs compile first; until then every object
  keeps the lights it had. `app.precompile({ anticipatedDirectLights })` builds them ahead of time.
- **At most 6 local lights cast shadows at once**, and a two-sided panel uses two of them. Classic materials
  (`lambert`, `phong`, `toon`), `material.custom` and node materials receive the sun's shadow only.
- **Some cut-out casters still cast a solid shadow:** a third-party alpha shader feature with no depth twin, or a custom
  shader with no alpha output (`DEPTH_ALPHA_MASK_DEGRADED`).
- **FBX custom plug-in constraints** cannot be converted, because the file holds no solver for them.
- **`physics.shatter` and `physics.vehicle`** have unit tests but no GPU capture.

## 6.7 limits

- **Thin colliders leak in `physics.mpm`.** Material can pass through a collider thinner than about 1.5 grid cells. Raise
  `gridResolution`, shrink `bounds` or thicken the collider.
- **`physics.mpm` resolves 16 spheres, boxes and capsules inside the solver.** Planes, hulls, meshes, heightfields, further
  colliders and `coupling: { twoWay: true }` use a pass after the step. On WebGPU that pass works from the latest readback, so it lags.
- **`physics.mpm` runs on the CPU on WebGL2**, with at most 8,192 particles and 2 substeps. With `substeps: "auto"` it runs in
  slow motion when 2 are too few (`advancedSeconds` reports the time covered). With a fixed count it keeps real speed, but mud can
  stay restless, so use `"auto"` for mud there. Separate `physics.mpm` nodes do not touch
  each other; materials that should meet belong in one node.
- **`physics.fluidSurface` and `physics.whitewater` are `prototype`.** They run on the CPU on both backends and are for small
  scenes. Sheets and strands thinner than about one cell of the surface grid are lost, and faint noise can remain in the reflections
  on curved water. Sand, snow and mud cannot be drawn as a surface.
- **`renderer.pathTrace({ sampler: "sobol" })` is opt-in.** Its error was no higher than random's in the three scenes measured, but one
  case took 7.2% longer per frame (glossy product, 256 samples, WebGPU, NVIDIA L40S, headless Chromium 150), over the 5% allowed for a
  default ([numbers](../../rendering/README.md#sobol-against-random)).
- **`bevelAuraMesh` needs a closed mesh** with two faces on every edge, one material and no morph targets. One short sharp edge
  limits the width of the whole bevel.
- **`aura3d film qa` is evidence, not a safety certification.** It scans a reduced picture (at most 512 pixels wide for video,
  and flashes are measured on a grid of at most 64×48 cells) and can miss fine patterns. Flash rates are approximate for a film with a variable frame rate.
  The Animation Studio gate scans a smaller picture, 160×90. Black, dark, frozen, pop and loop findings only warn unless you pass `--strict`.
- **GPU coverage is two machines** ([summary](../../../evidence/gpu-verify/6.7.0/summary.json)): a virtualised Apple M4 Mac (headless Chrome
  159, Metal) and an NVIDIA L40S (headless Chromium 150, Linux, Vulkan). The cases ran and passed on WebGL2 and WebGPU on both. In that
  Linux setup the on-screen WebGPU canvas is black even for a plain WebGPU clear without Aura3D, so WebGPU pictures there were checked
  through the engine's own frame readback, for four cases. This does not show general NVIDIA support. Windows GPUs, phones and headsets
  were not measured.

- **Many showcase games do not run well on phones.** Measured on the live site on 2026-12-29, mostly one run per page, on a real iPhone 18 Pro
  (iOS 27.2, WKWebView, with ten pages also opened in Safari) and a real Galaxy A54 5G (Android 16, Chrome 134). On the iPhone, 9 of 37 games
  passed the 2 GB page limit and the page was ended. On the Galaxy, 11 of 37 crashed or showed no 3D scene, and most of the others ran at 1 to
  9 fps. Aura Slam and Aura FC draw wrongly on the iPhone with WebGPU and correctly with WebGL2. No real iPad was available. On 2026-12-30
  Lamplight Line and Serpentine Sky Run still ended that way on the iPhone, and Saltwind Highway in one of two loads. Beat Hopper's picture is
  almost white there on WebGPU, in the build from before this work too, and correct on WebGL2.
- **Flash checks cover the first part of a hands-free run.** Each run records three 15 s clips. At 16:9 all 37 games pass on WebGPU and WebGL2.
  Runs differ: on 2026-12-30 six games that had passed before were flagged for a few frames in a repeat run, and were calmed further.
- **Pip's Big Leap looks soft while he moves.** The flash protection blurs and pales the scenery around him, also at 16:9. Offline estimates found
  no clearer setting that stays safely under the flash limit.
- **At phone size (390x844, WebGPU) 6 of 37 games still flash briefly in some runs.** Seconds flagged in a 15 s clip, worst run: Cross Hop 1.5,
  Pip's Big Leap 0.4, Apex Overdrive 0.4, Splat Turf 0.3, Ramayan 0.2 and The Bellkeeper's Walk 0.1. In Cross Hop it is the hopping
  frog: a calmer version passed the check, but he looked see-through on real phones. WebGL2 was not checked at this size. Results per game are in
  `evidence/gpu-verify/game-visuals/summary.json`. A pass is evidence, not a safety certification.
- **Apex Overdrive can show traffic as loose wheels and shadows for the first seconds.** The car bodies load after the wheels. The build from before
  2026-12-28 does it too. Hiding the wheels until then was tried and undone: the cars could still be hit while nothing showed where they were.
- **The flash protection makes some games harder to read on phones while they move.** On a real iPhone 18 Pro, Pip's Big Leap turned pale and
  smeared, Splat Turf's paint trail was pale, and Gridlock Courier was hazy. Iron Crown ran slower there than before (49, 57, 50 fps against 30,
  51, 34 in three pairs); the cause is not known. A last run on
  2026-12-30 still showed Pip's Big Leap washed out while he moves, and Patrol Wing's landscape smeared in turns.
- **Pip's Big Leap can throw the player sideways on a jump.** On some platforms a rounding error in `moveAxis`
  (`apps/showcase-pips-big-leap/src/game/player.ts`) treats the platform he stands on as a wall and moves him up to 5.9 m in one frame. In a
  scripted test it hit 240 of 747 jumps. Not fixed: skipping the platform he stands on stops it in that test, but the autopilot then falls far
  more often in world 4.
- **The games' motion pass can over-brighten saturated colours at 16:9.** Its brightness limit can lift strong red or blue on a pale surface
  towards white. This is calculated from the formula and was not seen in a frame. Portrait screens have a cap that prevents it.

- **In 6.7.0 and earlier, a `createGame` game can stay on "Recovering graphics" after the browser's GPU process restarts.** The player has
  to press Reload. Seen in Iron Crown on WebGPU (virtualised Apple M4 Mac, headless Chrome 159). Fixed after 6.7.0: the picture comes back
  and the screen offers Resume. Rarely, Chrome gives no new adapter after a loss; then the engine reports `RENDERER_MOUNT_FAILED` and the
  page needs a reload.
- **`app.atmosphere.setSky` on a running app takes the `gradient`, `preetham`, `hillaire`, `color` and `none` models, or `null`.** An
  `hdri` or `cubemap` sky set this way stops the renderer: the page stays on its last picture. Use `app.lighting.setEnvironment` with
  `background: true` instead.

## 6.0 visual defaults limits

The 6.0 opt-out defaults (ambient occlusion, screen-space reflections,
contact-hardening sun shadows, bloom, grade, transmission, decals and glTF LOD)
have these limits. Upgrade notes and opt-outs: [`docs/migration/5-to-6.md`](../../migration/5-to-6.md).

- **SSR falls back to one roughness per frame without material guides.** S3 reads
  per-pixel roughness from the forward pass, except on deferred frames, Gaussian
  splats, scalar volumes and custom shader draws (`POST_SSR_MATERIAL_INPUTS_UNAVAILABLE`),
  where the node's roughness hint applies to every pixel. A matte floor on such a
  frame can look wet next to a glossy surface; opt out with
  `effects: { screenSpaceReflections: false }`. The SSR default runs only in scenes
  with a glossy surface.
- **AO can double-darken GLBs with baked AO** (Bunker Zero and Aura Links were
  flagged as at risk); opt out with `effects: { ambientOcclusion: false }`.
- **Contact hardening costs frame rate** on outdoor sun-shadow games until the
  governor's first step down: Shadowstep Gauntlet measured 52 to 45 fps (WebGPU,
  720p, Apple M4 Pro).
- **`compat: { post: "3.0" }` apps** get no visual defaults.
- **Plain-scene performance gates** were measured on the direct path and need new
  baselines now that plain scenes take the HDR target.

## three.js r187 parity limits

The [parity matrix](../../comparisons/threejs-r187-parity/README.md) audits 798 three.js 0.187.0 capabilities: 717
equivalent, 34 weaker, 0 missing and 47 not applicable. Check the `weaker` rows in
[`matrix.csv`](../../comparisons/threejs-r187-parity/matrix.csv) before you port a niche feature. "Equivalent" means the
feature exists and behaves the same in the matrix's own evidence, much of which is software rendering; it is not a claim
about speed or about every GPU. XR on a real headset is still open.

## Evidence dating

Unless identified as 4.0.0 source implementation, measured examples below are
historical retained workload evidence. Relevant records include the August 9
2026 public-renderer, animation, WebGPU architecture, shadow-cascade and Rapier
validation reports, and the August 10 portable-custom-material report. They
establish the described prior bounded runs, not freshness for the current
candidate. Final release claims require regeneration and source-bound receipts.

## Root `createAuraApp` Renderer Limits

- The public root path defaults to `production-runtime` for renderable safe
  authored scenes. This proves backend selection and lifecycle plumbing, not
  every renderer feature.
- Prior root screenshots record basic GLB rendering, base-color material and
  texture paths, scene composition, simple effects, runtime transforms, and
  non-skinned node animation on tested routes.
- Root-wide PBR parity, HDR/IBL lighting, PMREM-style filtering, production
  tone mapping, high-quality shadows, and broad postprocess claims are made
  per path, with path-specific evidence.
- Bloom, SSAO, depth of field, TAA, motion blur, colour grading, contact shadows and
  outlines were captured on a real GPU on both backends. A claim about how one looks
  on your route still needs a capture of that route.
- Internal renderer evidence still does not prove root `createAuraApp` feature
  support unless a root-only browser route proves that exact behavior.

## Animation Limits

- Non-skinned glTF node animation can be claimed only for routes that prove it.
- Root skinned-animation evidence is bounded to routes that import only
  `@aura3d/engine`, play a typed real skinned asset, and retain meaningful
  character-region pixel deltas. The prior character animation viewer receipt records that contract for one CC0 Robot Expressive GLB, not arbitrary rigs.
- Morph rendering uses direct uniforms for small target sets and a
  texture-backed position-and-normal delta plan for larger sets, with a
  device-limit-driven CPU fallback. The prior character animation viewer receipt records the
  three named Robot Expressive facial targets; broader facial rigs and
  viseme/lip-sync behavior still require route-specific pixel evidence.
- Animated character motion is proven in character-region pixels; counters,
  metadata, or camera movement support that evidence but do not replace it.

## Game Runtime Limits

- The public game layer includes input, runtime nodes, a fixed-step frame loop,
  replay, HUD, touch, audio, and the `game.*` genre kits (platformer, racing,
  falling blocks, fighting, racket sports).
- Platformer and racing kits are building blocks with certified presentations;
  each game supplies its own level, rules, and art, and arbitrary meshes are
  admitted through the asset pipeline rather than converted automatically.
- Route-local game logic belongs to that game; the reusable layer is the kits.
- A public game route shows input visibly changing state, with tests for
  objective, scoring, fail, reset, and progression.
- Public racing routes require retained topology evidence that binds the car,
  route, checkpoints, camera, and visible road surface.
- Public platformer routes require retained playable-surface evidence that
  binds the character, contact point, collision, checkpoint path, hazards,
  finish, camera, and visible world geometry.
- Turbo Drift Circuit and Skyline Runner were retired (source removed) and
  Blockfall Reactor was removed in 5.6.0 with the other unused showcase apps;
  their retained route evidence is historical and their URLs redirect. That evidence covers those routes only.

## Asset Limits

- The CLI asset workflow provides typed references and metadata, admits your
  own GLBs through `assets add`, and creates new models and motion through
  `assets generate` and `animation generate` (paid fal.ai). Generated, added and
  found assets go through the same inspection and review before release.
- Catalog search finds candidates; visual quality, rig quality, scale
  suitability, license readiness, and gameplay readiness are confirmed by
  inspection and review.
- Primary showcase assets require durable source/license/provenance metadata,
  bounds/material/texture/animation inspection where relevant, screenshots, and
  visual review.
- Temp-path provenance, duplicate hashes without explanation, placeholder-like
  assets, unreadable materials, and primitive substitutions are release blockers
  for public showcases.
- No current 77-asset glTF corpus entry is expected-fail.
  The corpus (`tests/assets/corpus/gltf-corpus.manifest.json`) is importer
  evidence for the named assets only.

## WebGPU Limits

- Showcase defaults: every live game runs on both backends, and defaults to WebGPU where it draws at least 0.92 times the WebGL2 frames on a real GPU (one Apple M6 Mac), and to WebGL2 otherwise. A browser without WebGPU gets WebGL2 and one `BACKEND_FALLBACK` console message. In 5.6.0, native WebGPU adds 1×/4× SSR, full-frame WGSL outline, WGSL SMAA 1×, Display-P3 post stages, and WGSL twins for built-in visual/toon materials. WebGL2 stays available with `?backend=webgl2`.
- Rapid-turn background flash (F1, reported 2026-11-10 on Lamplight Line and Duneglide): 5.5.6 addresses the synchronous shader-warmup flag (`warmGeneratedProgramsSync`), WebGPU `[0, 1]` Reversed-Z far-plane frustum culling, `setScene()` swapchain handoff, and collinear/180° camera guards (`docs/archive/project/engine-work-5.2-to-6.5.1.md`).
- Worker rendering is opt-in in every showcase game (`?worker=1`). In ten games measured for 6.6.2 in a visible window it showed between 0.965 (Lamplight Line) and 1.19 times (Vault Breakers) the page's frames. What a worker app cannot do is listed in [`docs/api/worker-renderer.md`](../../api/worker-renderer.md#not-supported). Worker fps is reported from 5.5.1 (worker-presented frames) and was not measurable in 5.5.0.
- WebGPU behavior depends on browser and hardware support.
- Native WebGPU claims require adapter/backend state, dispatch/render evidence,
  fallback state, telemetry, and pixels.
- A route named "WebGPU" must demote itself when running in WebGL or simulated
  fallback mode.
- The six named WebGPU evidence routes and the production SDK imported-asset
  workload have historical bounded native proof in
  `tests/reports/webgpu-current-architecture/report.json`. This does not
  generalize to root-default WebGPU, general TSL/node-material parity, WebXR,
  or every renderer feature. The separate selected custom-material workload is
  recorded in the August 10 receipt `tests/reports/portable-custom-materials/report.json`.

## Evidence Limits

- The retained 54-row Three.js comparison and its bundle/developer-friction
  measurements use `three@0.165.0`. They are historical regression evidence,
  not evidence of parity with the locked current `three@0.185.1` ecosystem.
- The prior r185.1 comparison recorded passes for 15 selected correctness
  workloads from 29 freshly packed and npm-installed Aura3D 4.0.0 tarballs
  (K2 `fresh-installed-2.0-packages-prove-all-workloads` gate green at the
  release commit; the check id retains its 2.0-era name).
  These prior package receipts do not certify the 4.0.0 worktree.
  Each workload records its losses and claim boundary. Open items for an
  aggregate verdict: the full repeated-performance protocol, clean-machine
  reproduction, independent gallery review, general TSL/node-material
  breadth, and real-device XR.
- `tests/reports/` artifacts may be local or ignored; they must be regenerated
  in release runs or attached as immutable artifacts.
- A nonblank screenshot shows that something rendered; readability,
  interaction quality, animation, material correctness, and game playability
  each have their own checks beyond browser route boot success.
- A deployed URL proves hosting only when route/asset checks and hosted
  screenshots are generated from that origin.

## Lower-Level Renderer Coverage And Limits

- Renderer scene frustum culling is implemented and covered by focused moving-camera unit tests; this is not a broad large-scene performance claim.
- Rendering-internal cubemap and equirectangular backgrounds, GGX PMREM, RGBE HDR file loading, live cube-camera probes, bounded scene-color transmission/refraction, depth-aware radial volumetric light, and generated terrain heightfields have focused unit and browser-pixel evidence. These are package-level proofs; root support is listed in the [rendering guide](../../rendering/README.md).
- glTF render resources support TEXCOORD_0 through TEXCOORD_7. When a mesh has no authored tangents, the loader generates a single tangent frame using the UV set of the first available texture in this order: base normal, clearcoat normal, anisotropy. A tangent-space slot sampling another UV set receives a `generated-tangent-uv-mismatch` diagnostic. See `packages/assets/src/GLTFRenderResources.ts`.
- Texture support has bounded KTX2/Basis transcoding coverage and GPU capability-driven format selection; it is not universal compressed-texture support.
- There is no product-studio material-matrix visual coverage broad enough to claim all material combinations.
- Shadow coverage includes unit-level moving-camera cascade split stress.
- Directional shadow maps now carry mounted browser evidence with a caster-free negative control
  (`tests/browser/external-parity-shadow-cascade-evidence.spec.ts`): a measured 1,538-pixel
  shadow footprint whose mean darkening is roughly 20x the whole-receiver mean, against a receiver
  that darkens by 0.024 when no occluder is present at all. Bounded same-scene shadow visual comparison against Three.js and Babylon.js also
  passes with all three engines using their real shadow pipelines. None of this establishes
  Unity/Unreal shadow parity.
- Slope-scaled shadow bias is evaluated per PCF sample and scaled by the tangent of the
  receiver/light angle. Before this, wide PCF kernels made every receiver shadow itself
  (measured mean RGB-sum 15.31 with no occluder in the scene); the clamp on the tangent bounds
  worst-case bias so removing acne does not introduce peter-panning.
- browser visual stress for long moving-camera paths remains required before broad shadow or culling claims.

## Instanced Rendering Limits

- Native instanced submission requires an instancing-aware material. `InstancedPBRMaterial`
  selects `aura3d/instanced-pbr`, whose vertex stage declares the per-instance matrix and colour
  attributes. A plain `PBRMaterial` compiles `aura3d/pbr-direct`, which declares none of them, so
  the forward pass correctly falls back to expanding the batch into one draw per instance. The
  fallback is a correct degradation, not a defect, but the cost difference is large and silent:
  a prior 4,096-instance scene measured **1 draw call at ~88 FPS** with `InstancedPBRMaterial`
  and **4,096 draw calls at 9 FPS** with `PBRMaterial`. Check actual per-route draw diagnostics; that historical timing does not establish current performance.
- `Scene.createInstancedMesh` registers the node in the scene's id map but does not parent it.
  Callers must attach it (for example `scene.root.addChild(mesh)`) or the renderer collects
  nothing and reports zero draw calls. This matches the rest of the `Scene.create*` family.
- Instanced evidence is bounded to the 4,096-instance shared benchmark descriptor, where historical frame time and
  draw calls tied with Three.js. Instancing claims cite per-route draw-call counts.

## Physics Backend Limits

- `@aura3d/physics` has one production solver owner since 2.0 (current in 4.0.0):
  `@dimforge/rapier3d-compat@0.20.0`. Removed Cannon and custom-solver paths are
  not fallbacks and must not be described as current production owners.
- The public contract has named production-backend invariants for stacking,
  fixed joints, adaptive-substep tunnelling protection, sleeping/waking,
  repeatability, grounding, slope/step movement, suspension response, and
  browser lifecycle, each covered by its named fixture.
- Capsule grounding, CCD, and rotated ray/sphere queries use the selected
  Rapier adapter and remain bounded by their named browser and package tests.
- Capsule grounding and rotated ray/sphere queries are corrected in 2.0.0. A
  project that compensated for the earlier flat-ended capsule or axis-aligned
  query behavior should remove and retest that workaround.
- Racing uses shared authored-unit arcade motion tuned for play. A physical
  tyre model (weight transfer, understeer, slip/yaw inertia) is outside its
  scope; see ADR 0003 for the ownership decision.

## Budget re-baselines

- **Installed tree-shaking optional backends** (`tools/installed-tree-shaking/index.ts`):
  the 4.x-compatible `@aura3d/engine` root, its `/game` addon and `@aura3d/react`
  (via `createAuraApp`) keep synchronous `app.physics`, so 28,697 B of the
  `physics-rapier` adapter is retained on purpose through the single documented
  gateway `public/legacy-physics-access.js` (`docs/migration/4-to-5.md`,
  `retired-tests.md` 12b). The `*-excludes-optional-backend-subtrees` checks accept
  that one route only (reported as `documentedSynchronousBackends`); any other
  static or dynamic route still fails. `finalize-dist` internalizes the lazy
  `import("@aura3d/navigation-recast")` as a relative dynamic import, so the tool
  now treats that single lazy load as the declared optional peer (external).
  The lazy isolated entry (`public/v5.ts`) retains neither backend.

- **PRD-13 lane bundle delta** (`tests/qr/prd13/bundle-delta.test.ts`):
  re-baselined 2026-11-02 for 5.0 (owner-delegated) from 9,216 B to
  19,968 B gzip (measured 18,091 B + 10%, rounded up to the next 256 B). The
  lane intentionally contains looks/promptPlanV2/structuralQA/lookLint/lookPresets
  (4.x growth; P-24 kept structuralQA in-lane). Previous 9,216 B predates
  those modules. The check was already failing on `main` before 5.0.
- **`@aura3d/input` package budget** (`input-package` in
  `tools/bundle-size/index.ts`): new target added 2026-11-02 at 17,408 B gzip
  (barrel incl. `PointerLeases.ts`, measured 17,225 B, rounded up to the next
  512 B). The PRD-08 lane test (`tests/qr/prd08/unit/bundle.test.ts`) now
  externalizes `@aura3d/input` because this target prices it; its 24,000 B
  "everything" budget is unchanged.
- **Root `package.json` script count** (`tests/unit/quality-gate/scripts.test.ts`):
  re-baselined 2026-11-02 for 5.0 (owner-delegated) from the Q-15-1 target of
  ≤ 80 to a cap of 121 (the exact current count: 120 on `main` plus
  `verify:api-docs`; the `check:clean-install:source` and
  `check:clean-install:browser` aliases first counted in the cap of 123 were
  unreferenced and removed by `tools/script-prune --check`, which CI enforces;
  `verify:asset-urls` is kept through the pruner's `REVIEW_KEEP`). The ≤ 80 target is carried as 5.x debt; the cap
  prevents growth. The check was already failing on `main` before 5.0. No
  scripts were removed: the four `external-parity-*` scripts whose tools are
  quarantined are still invoked by `.github/workflows/public-demo-deploy.yml`
  and `tools/public-demo-deployment-artifacts`, so they are not dead.
- **Bundle-size critical paths, 6.5.0 re-baseline** (`core-agent-api`, `template-cinematic-scene` and `template-mini-game` in
  `tools/bundle-size/index.ts`, the same literal in `tools/release/budget-continuity.mjs` and
  `tests/unit/tools/native-installed-tree-shaking.test.ts`): re-baselined 2026-12-22 for 6.5.0 from 3,150,000 / 1,939,000 /
  2,140,000 B to 3,263,000 / 2,160,000 / 2,518,000 B gzip, measured + 3%. Measured 3,167,537 / 2,096,274 / 2,444,093 B, against
  3,074,340 / 1,891,696 / 2,211,044 B for 6.4.2 with the same tool. Two accidental costs came off first: the package barrel
  exported the SMAA preload from `webgl2/LegacyPost.ts`, which put the whole WebGL2 device on every first load (-109 KB gzip on
  each target), and `contracts/program.ts` put the core shader library on the `presets-effects` path (back to 47,564 B, under
  its 55,000 B budget). `effects.gpuParticles` now loads its runner only for a scene that has one. `template-product-viewer`
  measures 1,846,838 B and keeps 1,909,000 B. The remaining growth is 6.5.0 feature code: the WebGPU physics solvers, water
  shaders, DDGI's scene tracer and voxel lighting, the radiance cache and lightmap baking, ray-traced shadows, area-light shapes
  and soft shadows, sky and cloud raymarching, the path tracer and the TSL stage emitter. This tool counts a module as first
  load when the root barrel re-exports it and any lazy chunk uses it, so it reads far above what an app downloads. A Vite
  production build of the packed package has 226,248 / 818,293 / 1,960,210 B gzip in the entry and its static imports for
  product-viewer, cinematic-scene and mini-game (the deferred app boot not counted), against 211,083 / 767,239 / 1,794,504 B for 6.4.2 (+7%, +7%, +9%).
- **Bundle-size critical paths, 6.4.2 re-baseline** (`core-agent-api` and `template-mini-game` in
  `tools/bundle-size/index.ts`, and the same literal in `tools/release/budget-continuity.mjs` and
  `tests/unit/tools/native-installed-tree-shaking.test.ts`): re-baselined 2026-12-17 for 6.4.2 from 2,198,000 / 2,023,000 B
  to 3,150,000 / 2,140,000 B gzip. Measured: the un-tree-shaken `.` barrel at 3,020,439 B (+886 KB vs 5.8.0, the 38 built-in
  dual WebGPU/WebGL2 systems of 6.4.x: rendering/world, vfx, post, materials, VSM shadows, atmosphere, GPU physics and
  destruction, animation pose) and `template-mini-game` at 2,072,122 B (+2.4%). `template-product-viewer` and
  `template-cinematic-scene` keep 1,909,000 / 1,939,000 B. The tree-shaken one-cube consumer stays 34,124 B gzip with 0 B
  WASM. The 6.4.2 release raised the two budgets in `tools/bundle-size/index.ts` only; the continuity literal and its test
  were brought in line afterwards.
- **Bundle-size critical paths, 5.8.0 re-baseline** (`core-agent-api`, `presets-effects`, `template-product-viewer`,
  `template-cinematic-scene`, `template-mini-game` in `tools/bundle-size/index.ts`, and the same literal in
  `tools/release/budget-continuity.mjs` and `tests/unit/tools/native-installed-tree-shaking.test.ts`): re-baselined
  2026-11-30 for 5.8.0 from 2,056,000 / 45,000 / 1,796,000 / 1,804,000 / 1,910,000 B to 2,198,000 / 55,000 / 1,909,000 /
  1,939,000 / 2,023,000 B gzip (measured in the 5.8.0 ACR pass 2,133,681 / 53,162 / 1,852,585 / 1,882,483 / 1,963,564 B,
  against 2,016,772 / 41,632 / 1,770,454 / 1,777,187 / 1,879,039 B at 5.7.2, +3% margin, rounded up to the next 1 KB).
  `input-package` moved from 17,408 to 17,920 B (17,452 B measured, 17,235 B at 5.7.2). The growth is the three.js r187
  parity code that sits on the critical path of `.`: the classic material builders, the ready-made post passes and pass
  chain, the TSL WGSL emitter, the XR input rig, animation property binding, and a larger rendering core (named vertex
  attributes in `Geometry`, standard-PBR slots in `PBRMaterial`, texture format info in `Texture`: about +11 KB gzip on
  `presets-effects` alone). Open item: the OBJ, 3MF and PLY/STL loader modules (about 65 KB minified) land in a critical
  chunk even though `BuiltinFormatRegistry` imports their parsers dynamically; the cause was not isolated (it is not the
  `redactAssetUrl` import in `productionModels.ts` and not the new barrel exports), so that part may be recoverable.
- **Bundle-size critical paths** (`core-agent-api`, `template-product-viewer`,
  `template-cinematic-scene`, `template-mini-game` in `tools/bundle-size/index.ts`; the budget-continuity baseline literal in
  `tools/release/budget-continuity.mjs` and the `native-installed-tree-shaking`
  starter-budget test carry the same four values):
  re-baselined 2026-11-03 for 5.0 (owner-delegated) from 190,000 / 250,000 /
  400,000 / 480,000 B to 2,056,000 / 1,796,000 / 1,804,000 / 1,910,000 B gzip
  (measured 1,868,919 / 1,632,392 / 1,639,097 / 1,735,649 B + 10%, rounded up
  to the next 1 KB). The 190/250/400/480 KB targets were never met on 4.x
  (`BUNDLE_SIZES.md`, 2026-10-22: core 1,141,998 B gzip). Before any fix 5.0
  measured 2,222,881 / 2,008,833 / 2,014,106 / 2,111,783 B (about double 4.x).
  Recovered 354 KB (-16%) on the core path without changing behavior or public
  API: (1) `compiler/bitmapAsset.ts` took `createAssetTransportTracker` from the
  `@aura3d/assets/importers` barrel, whose modules (all native loaders, the
  format catalog, material/scientific/vector/voxel loaders) are not
  tree-shakeable, so every loader landed on the static path (-117 KB); that
  helper is now also exported from `@aura3d/assets/browser` (additive).
  (2) `import("@aura3d/rendering")`, `import("@aura3d/assets/browser")` and
  `import("@aura3d/assets/importers")` in the engine made each barrel
  namespace live; they now import narrow facades under
  `packages/engine/src/agent-api/lazy/` that re-export only the destructured
  names (-205 KB). (3) `Renderer` no longer statically imports the WebGPU scalar
  volume pass (and `VolumeRenderer` behind it); the pass registers its draw in
  `renderer/ScalarVolumeFrame.ts` when `@aura3d/rendering/volumetrics` loads,
  which is the only way a WebGPU volume record can exist (-15 KB). (4)
  `sideEffects: false` on seven audited-pure packages (audio, math, scripting,
  input, editor-runtime, debug, core) (-6 KB).
  **Remaining (5.x debt), measured on the core path:** the WebGL2 renderer and
  the engine authoring API are statically reachable by design and account for
  most of the 6.3 MB raw: `agent-api` 1.8 MB raw, `Renderer`/`ForwardPass`/
  `WebGL2Device` plus `ShaderLibrary` (about 0.7 MB raw), `webgl2/LegacyPost`
  (100 KB raw, about 26 KB gzip), `ShaderGraphCompiler` via sync `tsl` and
  compute (120 KB raw, about 29 KB gzip), the WGSL twin templates reached from
  `ProgramGenerator` (about 45 KB gzip; deferring them needs a registration
  slot plus about 12 tests that call `generateProgram` with `target: "wgsl"`
  to import it), GLB loader and animation runtime (about 0.3 MB raw),
  `GaussianSplatLoader` and `EXRLoader` (about 16 KB gzip; they stay eager
  because esbuild keeps any module that is live through a lazy facade in the
  shared chunk when a statically imported barrel also re-exports it), and
  sync physics root semantics (`PhysicsWorld` plus `physics-rapier`, 56 KB raw).
  `check:bundle-size` still reports the `.` entry with every export as an entry
  point; the one-cube observation (1,631,581 B gzip) is the user-facing floor.

## 5.x architecture-gate debt

The architecture gates (`tools/arch-gates`, live assertion in
`tests/qr/prd15/arch-gates-rules.test.ts`) had 91 enforced findings with no
allowlist row on 2026-11-02. Fixed for 5.0:

- 11 `nodes/ → compiler/errors.ts` layering edges: `AuraRuntimeError` and
  `AuraMigrationError` moved to `packages/engine/src/contracts/runtimeError.ts`;
  `compiler/errors.ts` re-exports the same classes, so `instanceof` and existing
  importers are unchanged. (`nodes/effects.post.ts` keeps the old import because
  `tests/fixtures/native-examples-catalog/expectations.json` pins its SHA-256.)
- 2 `export-budget` findings: `./geometry-tools` and `./media-node` are
  documented 5.0 entries (`docs/migration/4-to-5.md`) and were added to the
  explicit subpath list.
- 1 `glsl-location` false positive: JSDoc wording in `nodes/types.ts`.

The remaining 77 findings are allowlisted in `tools/arch-gates/allowlist.json`.
Each has its own row with a concrete reason, expiry 2027-01-31 and reviewer
"agent (owner-delegated, 2026-11-02)". They are 5.x tech debt:

| Rule | Rows | What remains |
| --- | --- | --- |
| `layering` compiler/ → app/ | 13 | Compiler lowering still calls code in `app/runtimeNodes.ts` (the runtime-node store), `app/renderPath.ts`, `app/actorAnimationHandle.ts`, `app/advancedLightingState.ts`, `app/colorManagement.ts` and `app/outputColorDiagnostics.ts`. |
| `layering` nodes/ → @aura3d/rendering | 12 | Node builders call rendering runtime code (constructors, validators, `instanceof` checks), so a type-only import is not enough. The fix is compiler-side lowering. |
| `layering` nodes/ → compiler/ or app/ | 11 | Custom-material validator, primitive and texture factories, scene-graph transform helpers, `runtimeNodeQueryState`, and the pinned `effects.post.ts` error import. |
| `layering` → devtools/ | 1 | `sceneKitDiagnosticsCore.ts` reads the devtools budget table. |
| `no-cycles` | 1 | 60-file agent-api SCC: exact snapshot, 8 members newer than the Phase-8 row. |
| `max-file-lines` | 3 | `GameRuntimeCore.ts` (5,059), `nodes/types.ts` (3,158), `app/createAuraAppCore.ts` (2,654). |
| `single-renderer` | 4 | WebGL2 context reads in the debug GPU probe, `compiler/renderer.ts`, and lane-01 output diagnostics; since 5.3.0 also the plain look's one-time `EXT_color_buffer_float` probe in `looks/plainLook.ts` (moves behind RenderBackend capabilities). |
| `glsl-location` | 15 | 12 renderer/pass modules with inline GLSL (paths referenced by ledger locators), 2 false positives (`migrate-three/emit.ts`, `compiler/customMaterial.ts`) and, since 5.4.0, the CLI three.js bridge's GLSL rewrite (`import-three/shader.ts`). |
| `no-evidence-in-runtime` | 9 | Published evidence/readiness names on `.` and `./renderer` (for example `collectAuraSceneEvidence`, `TypedGLBActorEvidence`). Removing them needs a deprecation cycle. The rule now accepts dated `{ rule, file, name }` rows. |
| `unique-ownership` | 9 | `Vec3Like`, `ParticleBurst`, `earcut`, `shapeArea`, `isClockWise`, `triangulateShape`, `Shape` have different declarations in different packages; `ensurePhysics` and `physicsInitMode` are re-declared by `@aura3d/physics` over the optional `@aura3d/physics-rapier` solver so the backend-neutral contract never names the backend. |

Rows written before 5.0 (unique-ownership `2026-11-03`, glsl-location,
single-renderer and the Phase-8 SCC row `2026-11-15` / `2026-11-30`) keep
their original expiry dates.

## Runtime-edge debt

`tests/unit/runtime-edge-coverage.test.ts` flags every line in `packages/*/src` that says
`unavailable`, `not implemented`, `placeholder`, `stub`, `fake success` or `deferred`. On
2026-11-03 869 flagged lines (844 unique, in 298 files) had no allowlist entry. Each was triaged
and allowlisted in `tests/unit/runtime-edge-coverage.allowlist.ts`, grouped per file with a reason.
Every group expires on `2027-01-31` (reviewer: agent, owner-delegated, 2026-11-03). A new test
case fails once any group is past its expiry. None of the lines is an open FINISH-5.0 row in
[`docs/prds/aura3d-5.0-scope.md`](../../prds/aura3d-5.0-scope.md).

| Module | Lines | Files |
| --- | ---: | ---: |
| `rendering` | 513 | 140 |
| `engine` | 231 | 90 |
| `assets` | 52 | 23 |
| `aura3d-cli` | 21 | 14 |
| `debug` | 10 | 6 |
| `audio` | 9 | 2 |
| `controls` | 8 | 6 |
| `game` | 7 | 6 |
| `input` | 7 | 2 |
| `animation` | 3 | 3 |
| `physics` | 3 | 1 |
| `editor-runtime` | 2 | 2 |
| `addons` | 1 | 1 |
| `math` | 1 | 1 |
| `scene` | 1 | 1 |
| **Total** | **869** | **298** |

The lines by kind:

| Kind | Lines |
| --- | ---: |
| Contract-seam stub used only while a lane provider is absent or its `A3D_QR_*` flag is off (C-xx / PR 0a slots) | 200 |
| Fail-closed refusal that throws a typed error when a host API, backend feature or binding is absent | 193 |
| `deferred` naming a real mechanism (the deferred drawing path, deferred loads, queues or chunks) | 151 |
| Explicit `unavailable` status value or reason reported to callers | 83 |
| Comment describing the fail-closed or fallback path | 68 |
| Warned fallback or diagnostic | 40 |
| Internal placeholder object that is never displayed or submitted | 36 |
| Deferred GPU retirement behind a completion fence | 24 |
| Note that a former stub or placeholder was removed | 21 |
| Error-detail redaction fallback text | 15 |
| Unsupported-option row reported as `option-ignored` (S5-WP19-04) | 15 |
| Explicit `not implemented` refusal with a stable error code | 14 |
| Other stub-wording comments | 7 |
| Legacy throwing stub with a replacement hint | 2 |

Debt to retire before the expiry:

- The contract-seam stubs (200 lines) exist only for the flag-off path.
- The removed-stub notes and the PRD 11 deprecated backend shims under
  `rendering/src/production-runtime/backends/` can be deleted with the barrel
  export they wait on (Q-15-5).
- `auditArtDirection` from the `@aura3d/engine` root is deprecated and throws
  `AUDIT_ART_DIRECTION_ROOT_MOVED`; the working audit is `auditArtDirection` from
  `@aura3d/engine/game/art`.
