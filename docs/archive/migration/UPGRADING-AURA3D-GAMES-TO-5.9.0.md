# Upgrading the Aura3D games to 5.9.0

Baseline: `origin/main` at `7f54f20f2` (inventory first taken at `fe0ff1515`; this revision adds the published state and the behaviour changes from every commit between the 5.8.1 release `4a08b0ee0` and `7f54f20f2`).

**Publication state (2026-12-15).** All 25 public packages are published at **6.1.2** with the npm `latest` and `next` tags (6.1.1 and older versions are deprecated). Tags `v5.9.0`, `v5.9.1`, `v6.1.0`, `v6.1.1` and `v6.1.2` exist, and GitHub release `v6.1.2` is the only release. The 5.9 and 6.0 work in this guide ships inside 6.1.x; 6.0.0 was never published on its own. Production https://aura3d.auraone.ai runs 6.1.2 (deployment `887fb0ba`, built from `2784f98e5`; live real-GPU check passed on Ramayan, Vault Breakers, Cross Hop, Apex Overdrive, Ember Courier and Thermal Drift). Release history is in sections 5 and 6.

**What 5.9.0 is.** A minor release with **0 breaking public-API changes** against 5.8.1 (`public-surface-diff`, #1442/#1445). It lands the PR-1414 parity work (#1419–#1453): material wireframe, Radiance HDR in every axis order, PBR displacement/alpha/light maps, cube-camera roughness blur and off-center probes, composable post chains with GTAO, batched-mesh sorting and per-instance morphs, the shared controls set, WebAudio `setContext`/Doppler, WebXR input APIs, and a much cheaper steady-state WebGL2 frame. In the published 5.9.0/5.9.1 packages almost all of that is **opt-in**, so a game that does not use a new option keeps its picture. **That is being reversed: every 5.9.0 capability becomes opt-out (on by default) in 6.0.0 — see [section 6](#6-task-make-590-opt-out-and-run-the-visual-uplift-pass).** The exceptions — places where an unchanged game renders, throws or starts differently — are listed in [section 2.D](#d-re-check-the-590-behaviour-changes-every-game-inherits) and flagged per game in section 3. The [parity checkpoint](../comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md#current-execution-status--remaining-work) still lists real-GPU P7 frames, XR hardware and the WP24 visual scoring as open; do not describe a game upgrade as a parity proof.

## 1. Scope and sources of truth

- **36 cataloged games.** [The game catalog](../../tools/site/games.catalog.json) supplies the internal slug (`previewSlug`), app folder, and canonical playable URL. [The generated game inventory](../workflows/game-inventory.json), the [showcase index](../../apps/showcase-index/index.html), and the [showcase build](../../marketing/scripts/build-showcase-routes.mjs) derive or consume that mapping. All 36 canonical playable URLs returned their own game pages on the public host at the baseline check. The showcase index and `/games/<public-slug>/` editorial pages under [marketing/public/games](../../marketing/public/games) are navigation and guides, not additional game builds.
- **One additional playable route: Ember Courier.** It is marketed as an interactive character example, not a catalog game, but the public page has a playable Relay Run. Include it when verifying the whole site. [The interactive-examples registry](../../tools/site/interactive-examples.mjs) and [marketing Vite inputs](../../marketing/vite.config.ts) also build Vesper GT (automotive viewer) and Relay Workcell (robotics simulation); smoke-test those two shared-build neighbors without counting them as games.
- **Eleven renamed ports, not 22 games.** [The consolidation record](../workflows/game-portfolio-consolidation.md) documents the public names. The actual entry points under `apps/` import their implementations from `examples/`. Aura Slam 3D likewise wraps `examples/aura-slam/`; its rig-parity page is a fixture. `examples/native-capabilities` and `examples/shared` are not additional public games.
- **Historical does not mean current.** Use the current build and catalog, not the historical August table in the consolidation record: Bank Shot, Blockfall Reactor, Patrol Wing, and Vault Breakers are cataloged and built now. Other retired prototype URLs and the old Neon Corridor Strike example are not games to migrate; consult [source redirects](../../marketing/public/_redirects) and the build's generated redirects. `apps/common` and `apps/showcase-port-shared` are shared code, `apps/asset-lookdev` is not a public game input, and `apps/veer-wonder-world` deploys separately to `veer.auraone.ai`.

## 2. Shared migration procedure

### A. Select the correct package and synchronize the pins

1. Start with a clean full checkout of the 5.9.0 source and Git LFS objects where needed. Use Node `>=22.12.0` and the root's `pnpm@11.1.3`. The [public manifest](../../package.json) at the repository root is `@aura3d/engine`; [packages/engine](../../packages/engine/package.json) is the internal `@aura3d/engine-runtime`. Keep imports on the public surface. The private `packages/game` workspace package is versioned `4.0.7`; do **not** bump it or add it to a standalone consumer to obtain the public game API.
2. For each catalog game, **keep** its declared `@aura3d/engine: workspace:*` and the additional workspace entries noted below. The root's [workspace config](../../pnpm-workspace.yaml) includes `packages/*` and `workers/*`, not the apps or marketing; the app manifests are not independent pnpm importers in the root lockfile. Do not run an install in each app or turn its source alias into a registry pin. The production **showcase-route build** resolves `@aura3d/engine` and `@aura3d/engine/game` to source entries under `packages/`. Since #1442 the engine source imports `@aura3d/physics-rapier/runtime` (`packages/engine/src/public/browser-physics.ts`), so the showcase build must alias that subpath to `packages/physics-rapier/src/runtime.ts` **before** the generic `@aura3d/engine` prefix alias; `6a4e5e9ea` added that line to [the showcase build](../../marketing/scripts/build-showcase-routes.mjs). Keep it when touching the alias list, or every catalog route fails to resolve.
3. The **marketing Vite build** is a different pass. `marketing/package.json` already declares `@aura3d/engine: 5.9.0`, but marketing Vite resolves the engine and its `assets`, `renderer`, and `game` subpaths through the root dev alias `@aura3d/showcase-engine: npm:@aura3d/engine@5.8.1`. The [root lockfile](../../pnpm-lock.yaml) confirms 5.8.1, and the [version check](../../marketing/scripts/check-version.mjs) intentionally allows the older alias in source mode. This is the effective pin for Ember Courier, Vesper GT, and Relay Workcell. 5.9.0 is now on npm and 5.8.1 is deprecated, so the precondition is met: change that dev alias to `npm:@aura3d/engine@5.9.0`, regenerate the lock (A.4), rebuild the marketing inputs and re-verify those three routes. Until that change lands the site is a mixed-version build (catalog games on 5.9.0 source, the three marketing-built routes on 5.8.1); do not describe it as an all-games 5.9.0 rollout. `check:version` without `--registry` tolerates the older alias, so it will not catch this.
4. When a dependency pin changes, regenerate the root lock with `pnpm install --no-frozen-lockfile`; review the root importer and resolved snapshot, then prove `pnpm install --frozen-lockfile` from a clean checkout. With no pin changes, use the frozen install directly. In a standalone npm consumer, pin `@aura3d/engine` and, if used there, `@aura3d/cli` to the published `5.9.0` and regenerate that consumer's lock instead. Keep `@aura3d/showcase-assets-web@1.4.0` independent; it is the existing package used by the opt-in jsDelivr asset path, not an engine version.
5. There is no pnpm dependency catalog to bump. Keep the **game catalog** in sync only for deliberate changes to titles, slugs, folders, or URLs; preserve current routes for a version-only change. Regenerate inventory/index as described in section 4.

### B. Keep runtime imports and startup explicit

1. Import `createAuraApp`, scene builders, and `looks` from `@aura3d/engine`. Import the working `createGame` from `@aura3d/engine/game`. The legacy root name is still exported as a compatibility contract, not the working game entry. Retain the ten catalog games already using the game subpath and Ember Courier's existing import. Do not convert a custom `createAuraApp` loop into `createGame` just to change versions. Keep the existing `/game/art`, `/game/capture`, `/game/util`, and `/game/styles.css` subpaths where used.
2. Add the optional adapter `@aura3d/physics-rapier` only where code intentionally owns a Rapier world: use `workspace:*` for a workspace dependency or pin the published `5.9.0` in an external consumer. Its public asynchronous constructor is `createRapierPhysics`; await initialization and preserve existing fixed-step behavior. The engine manifest itself lists `@dimforge/rapier3d-compat@0.20.0` and `recast-navigation@0.43.1` as optional peers; the Rapier adapter is a separate package, not an engine peer by that name. No catalog app declares or imports it directly (only `examples/native-capabilities` calls `.physics()`). In 5.9.0 the published engine depends on the adapter and, in a plain browser build without the Vite plugin, loads Rapier on first use; a missing Rapier or Recast optional peer now fails only when physics or navigation is actually called. A game that does adopt physics must await readiness rather than expect live bodies on frame one. Keep existing solverless, analytic, or game-owned simulation unless the game really needs a backend change. Re-test collision, reset, and replay if the physics graph changes.
3. Preserve start semantics. In [Bunker Zero's startup helper](../../apps/showcase-bunker-zero/src/startup.ts), the game is constructed with `autoStart: false` in `main.ts`. Mount via `app.ready()`, prepare the first floor, then call `mg.start()` and await `mg.ready()`; only then dismiss loading and mark the route ready. Preserve the timeout/error path and do not run simulation while boot assets are warming. Since #1451 the route publishes `window.__bzStartup` (phase and error); use it in readiness checks instead of guessing from the canvas. The ports and five arcade routes already defer rendering in their own main modules; keep each route's existing first-frame and loop ownership. For an already-correct eager route, do not introduce a `startup.ts` or defer start without an ordering problem to solve.

### C. Preserve the look, HDRI, and asset closure

1. Keep authored lighting, grading, and output intent. `looks.preset(id, { hdri })` is supported where a route intentionally uses a named look; select from the `lookHdriIds` array and resolve the file with `lookHdriUrl(hdri)`. `applyPostPreset` is **preset metadata**, not an exported function or a per-call look override in 5.9.0. The look's declared post preset is applied when the app does not author `output.preset`, unless the look opts out with `applyPostPreset: false`. An explicit output preset wins; authored output fields and same-effect overrides retain precedence. See [look definitions](../../packages/engine/src/agent-api/looks/lookPresets.ts) and the [post bridge](../../packages/engine/src/agent-api/postBridge.ts). Review matched before/after screenshots before changing a look, exposure, environment intensity, or post stack.
2. Track each selected HDRI through the **built** site. For `/hdri/` URLs check the copied file, attribution, and non-HTML response on both Pages origins. Check each reachable dynamic alternative, not a template literal or catalog ID alone. Validate typed IDs, fingerprinted files, licenses, and derived sidecars in `aura.assets.json` and the route-local manifest if present. Some routes use direct `/hdri/`, models, or audio URLs outside the typed manifest; inspect those in the browser network log. A green manifest check does not prove the browser fetched them.
3. From the root, set `app` to the source folder from the tables (including `apps/`), `slug` to the **internal** slug, and `route` to the **public** playable path. Use the source CLI so the commands run against the 5.9.0 checkout, not a floating registry tag:

   ```bash
   aura_source() {
     pnpm exec tsx --tsconfig tsconfig.base.json packages/aura3d-cli/src/cli.ts "$@"
   }
   node tools/game-checks/run.mjs "$slug"
   aura_source assets validate --route "$app" --release
   ```

   Run the route command against the implementation directory as well for each wrapper, including Aura Slam. `--route` accepts a filesystem directory, not a public URL, and resolves against the manifest in the current project. Use `assets validate --release --asset <id>` for specific root-manifest assets if needed. For a route-local manifest, also validate from that project's cwd:

   ```bash
   repo="$PWD"
   if [ -f "$app/aura.assets.json" ]; then
     (cd "$app" && "$repo/node_modules/.bin/tsx" --tsconfig "$repo/tsconfig.base.json" \
       "$repo/packages/aura3d-cli/src/cli.ts" assets validate --release --source src)
   fi
   ```

   Resolve release failures rather than bypassing them. For Ember Courier, use the source/deploy checks instead of `game-checks`, which rejects names not in the inventory.
4. Build the site (section 4), then run a deployment check on the **canonical playable path**, not the editorial guide:

   ```bash
   aura_source check-deploy --dist marketing/dist --release --asset "$asset_id" \
     --browser --route "$route"
   node tools/verify-asset-urls/index.mjs --dist marketing/dist
   ```

   Repeat `--asset` for relevant root-manifest IDs or use `--no-assets` for a browser pass when there are none or they were validated separately. Do not read an unfiltered root manifest as the exact Pages payload: the root manifest also contains assets not shipped on these routes. The CLI can accept source-side assets and stage derived files, so run it before freezing the upload candidate and verify the final output separately. The browser check requires Chromium/Playwright and tests local built output; it does not verify the preview origin or exercise an entire game. Inspect readiness, console/network output, and first-frame screenshots on real GPU. For iteration only, `AURA3D_ONLY_ROUTE=${app#apps/} node marketing/scripts/build-showcase-routes.mjs` builds a single catalog app into an existing site output; never deploy that partial tree.

### D. Re-check the 5.9.0 behaviour changes every game inherits

Most of 5.9.0 is opt-in, but the changes below reach an unchanged game through the shared engine source. They come from the diffs between `4a08b0ee0` (5.8.1) and `7f54f20f2`, mostly the runtime half of #1419 (`1bfb3409e`), and are **not** listed in the 5.9.0 changelog entry. None has been measured on a real GPU per game yet; treat each as a required before/after capture, not as a known regression. The **5.9.0 re-check** notes in section 3 name the games each one touches.

| # | Change (commit) | What an unchanged game sees | What to do |
| --- | --- | --- | --- |
| D1 | **Point/spot `decay` is honoured** (`1bfb3409e`; `compiler/lights.ts`, `lights_legacy.glsl.ts`, `pbr-direct.frag.glsl`, `LightUniforms.ts`). 5.8.x shaders always used decay 2. | `decay: 2` (or omitted) is unchanged. Any other value now changes falloff: a decay below 2 falls off more slowly, so the light reaches further and reads brighter at range. | Capture lit areas before/after; re-tune `intensity`/`distance` rather than forcing `decay: 2` if the authored falloff was intended. Affected: Vault Breakers (1.5–1.7), Iron Crown (1.3), Bank Shot (1.6), Bunker Zero (1.8), Slingshot Siege (1). |
| D2 | **Fog maths** (`1bfb3409e`, kept by #1442; `fog_default.glsl.ts`, `fogChunks.ts`, `HeightFog.ts`). Linear fog ramps with `smoothstep`; fog distance is view depth, not radial distance; an explicit non-height fog mode no longer gets a default height falloff. | Softer near/far fog edges and slightly less fog at screen edges; horizons can read clearer. | Compare horizon and far-field frames. Affected (linear fog): Ramayan, Polarity Orbs, Cumulus Dash, Serpentine Sky Run, Gridlock Courier. |
| D3 | **HDRI background options reach the renderer** (`renderer/Background.ts`, `compiler/environment.ts`, `HdrEquirect.ts`). `background.intensity` and `blurriness` on `environments.hdri` now apply; an omitted `background.rotation` follows the lighting rotation instead of 0; the equirect sampler clamps at the poles. | Visible skies can change brightness, blur or heading where those options were set or where the lighting was rotated; the seam/pinch at the zenith and nadir goes away. | Capture the sky and one reflective surface on every route that sets an HDRI or `background` options. |
| D4 | **Malformed HDRI input throws** `HDRI_TEXTURE_INVALID` (`nodes/assets.ts`). A `texture`/`reflectionTexture` that is not a full typed asset ref used to fall back silently to the neutral room (field finding F1). | Mount error instead of a flat-lit scene. `1bfb3409e` fixed the two known offenders (Bunker Zero `main.ts`, Shadowstep Gauntlet `lighting.ts`); no other hand-built refs were found. Bunker Zero now **actually loads** its HDRI, so its lighting changes. | Use typed refs from `defineAuraAssets`/`aura-assets.ts` or the `url` form. Re-grade Bunker Zero against its intended look. |
| D5 | **WebGL2 `toneMapping: "none"` may render into a float target** (`PostprocessExecution.ts`). | Less banding in dark gradients; otherwise the same. | Check dark skies and gradients: Duneglide, Splat, Serpentine Sky Run (each in its untoned mode). |
| D6 | **glTF `NEAREST` sampling is kept**, including normal maps; integer-format textures default to nearest (`GLTFRenderResources.ts`, `nodes/texture.ts`). | Pixel-art or nearest-authored textures stop being smoothed. | Inspect any GLB that authors NEAREST samplers. |
| D7 | **Sun cascades come only from a directional light** (`compiler/shadows.ts`). Previously the first shadowed light of any kind configured them. | Scenes whose first shadowed light was a spot or point light get different cascade filter, map size and light size. | Compare the main shadow on routes that list a spot/point light before the sun. |
| D8 | **Dense instanced shadow casters are culled** to the fixed WebGL2 shadow box (#1450: more than 64 instances, simple matrices, `frustumCulled` not false). | Same shadows at lower cost. Instances whose bounds are wrong can lose their shadow. | Check instanced crowds, foliage and track props (Cross Hop, runners, racers) for missing shadows near the box edge. |
| D9 | **Steady-state frame work** (#1428, #1452, #1453): fewer GL calls per frame, cached clears, WebGL2 error polling off unless `?diag=1`/strict, context loss detected from the browser event. | Lower CPU per frame; no intended pixel change. GL errors are no longer reported without `?diag=1`. | Run one diagnostic pass with `?diag=1` per route; record frame time on real GPU as the new baseline. |
| D10 | **Direct-to-canvas preflight** (#1420). A no-post, no-output scene holds its frame while forward programs compile. | First frames stay on the previous image or clear colour instead of popping in partially drawn. | Confirm readiness still fires and the first presented frame is complete. |
| D11 | **Art-direction audit** (`packages/game/src/art/audit.ts`). The key must be a shadowed light of the direction's key type; shadowed point/spot practicals are budgeted per quality tier (up to 6 local slots and 6 shadow faces); dropped local shadows (`shadow.localLight:*`) now fail. | A game's own art tests can fail after the upgrade. `1bfb3409e` already updated diamond, dot-dash, last-train, polarity-orbs, teleoperator, heatsink-port, silt-and-signal, strange-orbit and where-the-wind-wanders. | Run `node tools/game-checks/run.mjs "$slug"`; fix the direction, do not loosen the audit. |
| D12 | **Underwater absorption** uses path length (#1436, `WaterMaterial.ts`). | Only cameras below the water surface see a change. | Check any underwater shot. |
| D13 | **Typed-API adjustments that stayed compatible** (#1442/#1445): `diagnostics().look` is typed `unknown` (the typed report is `diagnostics().lookDiagnostics`); `app.precompile(snapshot?, options?)` keeps the one-argument form; XR `pose` events may be undefined; negative shadow `bias` is accepted instead of throwing. | No game in the repo reads `.look` or calls `precompile`. | Only extracted or new code needs to switch to `lookDiagnostics`. |

## 3. Per-game execution plan

For **each row**: (1) apply A to keep or update its indicated pin; (2) edit only the owner and preserve the startup and imports noted below; (3) apply the asset checks and run `node tools/game-checks/run.mjs "$slug"` and `check-deploy` as in C; (4) verify the listed behavior on the built and preview routes, including a restart and the route's `?autoplay=1` path where supported. Paths are relative to `https://aura3d.auraone.ai` in the URL column and to the repository root in the source column.

**Pin key:** **E** = the app manifest declares only `@aura3d/engine: workspace:*` among `@aura3d/*` packages. **E+A** adds `@aura3d/animation: workspace:*`; **E+D** adds `@aura3d/debug: workspace:*`. These are direct manifest declarations, not a count of resolved modules. Source may import other workspace packages (commonly `@aura3d/debug`); if extracting a game, declare every directly imported published package explicitly or switch to an equivalent public engine subpath.

### Native app routes and Aura Slam 3D

| Game / check slug | Canonical playable URL | Source | Pin | Route-specific steps after applying the shared procedure |
| --- | --- | --- | --- | --- |
| Aura Slam 3D — `top-tennis` | `/apps/showcase-top-tennis/` | `apps/showcase-top-tennis/` → `examples/aura-slam/` | E | Edit the example, retain the wrapper's exported Idol asset IDs, and verify court HDRIs and rig/venue loads; replay serves, bounces and scoring in Quick Match and Smash Lab. |
| Apex Overdrive — `roadster-rush` | `/apps/showcase-roadster-rush/` | `apps/showcase-roadster-rush/` | E | Keep the main renderer/loop and `src/art/plume.ts` effects; check plume and road readability while overtaking and resetting. |
| Thermal Drift — `heatsink` | `/apps/showcase-heatsink/` | `apps/showcase-heatsink/` | E | Follow `src/entry.ts` into the selected scene, preserve its look and HDRI switches, and run the drone through racing and combat. Do not edit Ion Circuit to upgrade this route. |
| Grid Dispatch — `teleoperator` | `/apps/showcase-teleoperator/` | `apps/showcase-teleoperator/` | E | Keep the app-owned fleet motion in `src/carMotion.ts`; validate the configured HDRIs and check dispatch, camera movement and vehicle updates. **5.9.0 re-check:** D11: direction audit updated in `1bfb3409e`. |
| Iron Crown — `iron-crown` | `/apps/showcase-iron-crown/` | `apps/showcase-iron-crown/` | E | Keep the game-subpath constructor and the `src/game/arena.ts` / `look.ts` presets; validate the local manifest and replay a full round through KO and rematch. **5.9.0 re-check:** D1: ring key/fill, follow-spot and back-rim spots use `decay: 1.3`; re-check fighter readability and ring falloff. |
| Pip's Big Leap — `pips-big-leap` | `/apps/showcase-pips-big-leap/` | `apps/showcase-pips-big-leap/` | E+A | Keep both workspace links, the game-subpath constructor, and the look in `src/game/world.ts`; validate the local assets and test jump, landing, camera framing, and reset. |
| Aura Hoops 3D — `aura-hoops-3d` | `/apps/showcase-aura-hoops-3d/` | `apps/showcase-aura-hoops-3d/` | E | Preserve the look selection in `src/main.ts` and existing dribble/shot logic; shoot and score on the venue variants and check ball/rim visibility. |
| Aura Diamond 3D — `aura-diamond-3d` | `/apps/showcase-aura-diamond-3d/` | `apps/showcase-aura-diamond-3d/` | E | Keep the look in `src/scene.ts`; verify ball contrast from pitch through contact, and confirm scoring/state updates across an inning transition. **5.9.0 re-check:** D11: direction audit updated in `1bfb3409e`; run its game check. |
| Aura FC 3D — `aura-fc-3d` | `/apps/showcase-aura-fc-3d/` | `apps/showcase-aura-fc-3d/` | E | Keep the scene look and validate `/hdri/night-2k.hdr`; compare street/stadium presentation and pass, shoot and score without changing `src/game/ballPhysics.ts` tuning. |
| Aura Links 3D — `aura-links-3d` | `/apps/showcase-aura-links-3d/` | `apps/showcase-aura-links-3d/` | E | Verify the course HDRI selections in `src/game/lookRig.ts`, preserving authored post; test aim, ball flight, putt and the next hole. |
| Bunker Zero — `bunker-zero` | `/apps/showcase-bunker-zero/` | `apps/showcase-bunker-zero/` | E | Keep the game subpath and `src/startup.ts` sequencing in B. Validate the route manifest, configured HDRI and floor assets; test cold boot, first floor, floor changes and readiness, including the supported WebGL2 fallback. **5.9.0 re-check:** D4: the HDRI now loads instead of the neutral fallback, so re-grade the whole look; D1: warden vent light `decay: 1.8`. Startup now follows #1443/#1451: poll `window.__bzStartup` (`mount`→`prepare`→`present`→`ready`, or `error` with a message) and confirm `ready` within the 360 s boot timeout on WebGPU and WebGL2. |
| Slingshot Siege — `slingshot-siege` | `/apps/showcase-slingshot-siege/` | `apps/showcase-slingshot-siege/` | E | Keep the separate stage look paths in `src/game/stage.ts` and `stageOriginal.ts`. Test aim, release, target/block collision, and stage reset before considering any physics backend change. **5.9.0 re-check:** D1: the lighthouse spot uses `decay: 1`, so it now carries much further; re-check far-field exposure. |
| Glint Courier — `dot-dash-3d` | `/apps/showcase-dot-dash-3d/` | `apps/showcase-dot-dash-3d/` | E | Keep the game-subpath import, validate the local manifest and any active workshop HDRI path, and replay maze turns, pickups and loss/reset with no module or worker startup error. **5.9.0 re-check:** D11: direction audit updated; `src/game/world.ts` example digest is stale, so refresh digests. |
| Cross Hop — `cross-hop` | `/apps/showcase-cross-hop/` | `apps/showcase-cross-hop/` | E | Keep the game subpath and look in `src/game/core.ts`; validate local assets and lane-surface presentation, then replay hops, hazards and restart. **5.9.0 re-check:** D8/D9: the main beneficiary of instanced-caster culling and the cheaper frame; record real-GPU frame time against field finding F7 and check lane-prop shadows. |
| Shape Shift Sprint — `shape-shift-sprint` | `/apps/showcase-shape-shift-sprint/` | `apps/showcase-shape-shift-sprint/` | E | Keep deferred setup in `src/main.ts`, local manifest, and manual versus auto loop ownership. Test shape matches, failed gates and restart. |
| Number Surge — `number-surge` | `/apps/showcase-number-surge/` | `apps/showcase-number-surge/` | E | Keep deferred setup in `src/main.ts` and validate local assets; check number changes through gates and deterministic reset. **5.9.0 re-check:** `src/world.ts` example digest is stale; refresh digests. |
| Splat Turf — `splat-turf` | `/apps/showcase-splat-turf/` | `apps/showcase-splat-turf/` | E | Keep deferred setup in `src/main.ts` and local assets; check road paint, scoring and reset. This is separate from Splat at `/apps/chroma-roll/`. |
| Polarity Orbs — `polarity-orbs` | `/apps/showcase-polarity-orbs/` | `apps/showcase-polarity-orbs/` | E | Keep deferred setup in `src/main.ts` and validate local assets; check polarity switching, collection, and reset. **5.9.0 re-check:** D2: linear fog; D11: direction audit updated in `1bfb3409e`. |
| Beat Hopper — `beat-hopper` | `/apps/showcase-beat-hopper/` | `apps/showcase-beat-hopper/` | E | Keep deferred setup in `src/main.ts`; validate local assets and re-check audio unlock, beat timing and restart with sound on and off. |
| Ramayan — `ramayan` | `/apps/showcase-ramayan/` | `apps/showcase-ramayan/` | E+D | Keep both workspace links; validate local assets and replay progression through the existing `src/sim.ts` state transitions. **5.9.0 re-check:** D2: linear fog; compare horizon depth. |
| Vault Breakers — `vault-breakers` | `/apps/showcase-vault-breakers/` | `apps/showcase-vault-breakers/` | E | Keep the game subpath, the `src/scene.ts` look and the existing frame clock; validate the local manifest, then test launch, flippers, targets and drain/relaunch. **5.9.0 re-check:** D1: table point lights use `decay` 1.5–1.7; re-check playfield exposure and hot spots. |
| Bank Shot — `bank-shot` | `/apps/showcase-bank-shot/` | `apps/showcase-bank-shot/` | E | Keep the game subpath and existing `src/gameplay/table.ts` behavior; validate the local manifest and check cue, cushion, pocket and subsequent rack. **5.9.0 re-check:** D1: table light uses `decay: 1.6`; re-check cloth falloff and rail contrast. |
| Patrol Wing — `patrol-wing` | `/apps/showcase-patrol-wing/` | `apps/showcase-patrol-wing/` | E | Keep the game subpath and `src/scene.ts` look; validate local assets, then test flight and landing transitions. |
| Blockfall Reactor — `blockfall-reactor` | `/apps/showcase-blockfall-reactor/` | `apps/showcase-blockfall-reactor/` | E | Keep the game subpath, `src/scene.ts` look and `src/present.ts` bridge; validate local assets and test piece rotation, line clear and game-over/reset. |
| Tidebound: Echo Lagoon — `tidebound` | `/apps/showcase-tidebound/` | `apps/showcase-tidebound/` | E | Keep the game subpath and `src/game/art.ts` look; validate the local manifest and check water contrast, cast, bite, reel and reset. |

### Renamed ports

All eleven app wrappers declare **E**; none of the underlying example directories has a separate package manifest. Edit the example's `main.ts` and supporting source; preserve its deferred `autoStart: false` and its readiness/simulation handoff. If changing page markup, edit the **example** HTML and regenerate the wrapper with `node tools/showcase-port-pages/sync.mjs`. Keep the current public alias (the internal slug is for checks, not navigation). The full showcase build creates the playable alias in `marketing/dist` and generates asset rewrites; the source `_redirects` sends the old app path to the canonical playable page. Keep existing replay evidence as a comparison baseline.

| Game / check slug | Canonical playable URL | App wrapper → implementation | Pin | Route-specific replay and asset checks |
| --- | --- | --- | --- | --- |
| Craterline GP — `strange-orbit-port` | `/apps/craterline-gp/` | `apps/showcase-strange-orbit-port/` → `examples/strange-orbit-port/` | E | Replay track traversal and re-entry; check readiness after reset and course visibility before and after re-entry. **5.9.0 re-check:** D11: direction audit updated. |
| Splat — `splat-rush-port` | `/apps/chroma-roll/` | `apps/showcase-splat-rush-port/` → `examples/splat-rush-port/` | E | Check the selected HDRI and color/symbol contrast; replay matched and mismatched gates. **5.9.0 re-check:** D5: original mode uses `toneMapping: "none"`; check dark gradients. |
| Serpentine Sky Run — `serpentine-sky-run-port` | `/apps/serpentine-sky-run/` | `apps/showcase-serpentine-sky-run-port/` → `examples/saiyan-snake-way-port/` | E | Keep the nonmatching source directory; replay boost, roll and traffic hazards across stage transitions. **5.9.0 re-check:** D2: linear fog; D5: original mode uses `toneMapping: "none"`. |
| Gridlock Courier — `drift-and-deliver-port` | `/apps/gridlock-courier/` | `apps/showcase-drift-and-deliver-port/` → `examples/drift-and-deliver-port/` | E | Validate the chosen HDRI, including the `venice_sunset` reference if active; replay drift, braking and delivery. **5.9.0 re-check:** D2: linear fog across day phases. |
| Ion Circuit — `heatsink-port` | `/apps/ion-circuit/` | `apps/showcase-heatsink-port/` → `examples/heatsink-port/` | E | Verify any active sunset HDRI and track read; replay vehicle control and timed finish. Do not conflate the port with Thermal Drift. **5.9.0 re-check:** D11: direction audit updated. |
| Shadowstep Gauntlet — `ninja-runner-port` | `/apps/shadowstep-gauntlet/` | `apps/showcase-ninja-runner-port/` → `examples/ninja-runner-port/` | E | Check the evening HDRI (`autumn_field_puresky`) and hazard silhouettes; replay lane changes, combat and restart. **5.9.0 re-check:** D4: `lighting.ts` fixed in `1bfb3409e`, so the evening HDRI now really loads; re-grade against the intended look. |
| Lamplight Line — `last-train-port` | `/apps/lamplight-line/` | `apps/showcase-last-train-port/` → `examples/last-train-port/` | E | Resolve the selected HDRI at runtime; replay tram acceleration/braking and check rider motion and night legibility. **5.9.0 re-check:** D11: direction audit updated; point-light shadow budget now counted per face. |
| Saltwind Highway — `roadster-hours-port` | `/apps/saltwind-highway/` | `apps/showcase-roadster-hours-port/` → `examples/roadster-hours-port/` | E | Check coastal exposure and camera continuity across driving and restart; do not copy the Apex Overdrive scene or pins. **5.9.0 re-check:** `world.ts` example digest is stale; refresh digests. |
| The Bellkeeper's Walk — `where-the-wind-wanders-port` | `/apps/the-bellkeepers-walk/` | `apps/showcase-where-the-wind-wanders-port/` → `examples/where-the-wind-wanders-port/` | E | Check `kloppenheim_06_puresky` and the authored camera sequence; walk to the bell and verify the completion transition. **5.9.0 re-check:** D11: direction audit updated. |
| Duneglide — `silt-and-signal-port` | `/apps/duneglide/` | `apps/showcase-silt-and-signal-port/` → `examples/silt-and-signal-port/` | E | Check dynamically selected HDRIs and terrain contrast; replay flight and crossing/return at the flight boundary. **5.9.0 re-check:** D5: untoned mode uses `toneMapping: "none"`; D11: direction audit updated. |
| Cumulus Dash — `cloud-runner-port` | `/apps/cumulus-dash/` | `apps/showcase-cloud-runner-port/` → `examples/kid-goku-beyond-the-clouds-port/` | E | Keep the look in `world.ts`; replay obstacle, gait and camera transitions without changing wrapper or URL to the historical name. **5.9.0 re-check:** D2: linear fog; check cloud-layer depth. |

### Playable interactive example outside the catalog

**Ember Courier — `ember-courier`**, [`/apps/ember-courier/`](https://aura3d.auraone.ai/apps/ember-courier/), source `apps/ember-courier/`. No local package manifest or lockfile. Effective engine and `/game` pin: **5.8.1 via the marketing alias** (the marketing declaration is 5.9.0).

1. Follow A.3 to upgrade the alias, then rebuild the marketing Vite inputs. Keep `src/main.ts` on the existing `@aura3d/engine/game` constructor. Its staging and readiness are already handled in `openDeck()`; do not import the Bunker Zero startup helper.
2. Preserve the explicit ACES output and authored dockside HDRI in `src/stage.ts`. Use the asset IDs in `src/aura-assets.ts`, validate the courier/animation and studio environment, then check requests and first frame in the built site.
3. Run `aura_source assets validate --route apps/ember-courier --release` and the section C deployment check with `--route /apps/ember-courier/`. There is no inventory entry for `node tools/game-checks/run.mjs ember-courier`; test the playable route directly. Complete the three relays, verify dash, locomotion, touch and restart, and check first/restart frames for errors.
4. Smoke-test the same alias in Vesper GT (`apps/vesper-gt/`, `/apps/vesper-gt/`: lighting switch and wheel view) and Relay Workcell (`apps/relay-workcell/`, `/apps/relay-workcell/`: pick-and-place cycle). Neither has a local Aura3D manifest pin or a game-check slug.

## 4. Portfolio and Cloudflare Pages checklist

1. **Review the candidate.** Compare package/API changes and pin decisions with sections 2–3. If the source build is ready but the marketing alias still uses 5.8.1, label it as a mixed-version candidate; do not call it an all-games 5.9.0 rollout. Attach before/after real-GPU captures for every section 2.D item a route is flagged for in section 3. A route is upgraded when those captures are reviewed, not when it builds.
2. **Regenerate tracked outputs when inputs change.** After catalog edits run `node tools/site/gen-game-inventory.mjs` and `node tools/site/gen-showcase-index.mjs`; after port markup edits run the port sync; after app/example edits refresh the example catalog digests. Review the diff. The source-of-truth catalog and redirects must still agree on all 36 playable URLs, their editorial pages, the 11 alias targets, and the showcase index.

   ```bash
   node tools/site/gen-game-inventory.mjs --check
   node tools/site/gen-showcase-index.mjs --check
   node tools/site/check-game-count.mjs
   node tools/showcase-port-pages/sync.mjs --check
   node tools/agent-examples/refresh-catalog-digests.mjs --check
   node tools/site/seo-meta-pass.mjs --check
   pnpm --dir marketing check:version
   node tools/game-checks/run.mjs --all
   ```

   The marketing version check without `--registry` does not establish publication; the registry variant additionally checks public npm tags and the GitHub release.

   **Preflight at `7f54f20f2`:** inventory, showcase index (36 guides), game count, port sync and SEO meta checks pass. The earlier stale `top-tennis` guide is resolved, and the `linksIdolGolferBlue.8943e9fe.glb` LFS object materializes. Two gates are red. `refresh-catalog-digests --check` reports **18 stale digests**: 14 engine sources changed by 5.9.0, plus `apps/showcase-bunker-zero/src/main.ts`, `apps/showcase-dot-dash-3d/src/game/world.ts`, `apps/showcase-number-surge/src/world.ts` and `examples/roadster-hours-port/world.ts`. Refresh them in the migration checkout. `check:version` reports four mismatches because the root manifest is 5.9.1 (see the baseline note); resolve the version decision before treating it as green.
3. **Build one full artifact from a clean checkout.** Run the verification in section C for each game and test games affected by shared code on real GPU; for a portfolio engine upgrade, test all of them. Retain per-route startup/first-frame and full autoplay or equivalent input runs, including desktop and touch viewports, restarts, background/foreground recovery, and zero page/console errors. Capture against the actual built output, not just the Vite dev server. The [shipping runbook](../agents/shipping-and-deploy.md) distinguishes this site-only workflow from publishing npm; a game-only change does not need a new SDK version or a full npm release pass.

   ```bash
   pnpm install --frozen-lockfile
   pnpm build
   unset AURA3D_ONLY_ROUTE
   pnpm --dir marketing build
   node tools/verify-asset-urls/index.mjs --dist marketing/dist
   ```

   On a GPU host with headless Chrome configured, for example, capture the built Bunker Zero route with `node tools/release/render-gate/cdp-capture.mjs --dir marketing/dist --page apps/showcase-bunker-zero/index.html --query '?autoplay=1' --out "$evidence_dir/bunker-zero"`. Capture alone is not a full gameplay or console-error test.

   Upload **`marketing/dist`**, not root `dist` or an app's `dist`. Preserve `_redirects`, `_headers`, and copied assets. Check the emitted HDRIs, workers, WASM and route-local resources for missing files or LFS pointers. If a CDN rewrite is enabled, the local asset checker skips its disk check; explicitly verify the rewritten asset URLs in a real browser and against their serving origin.
4. **Preview, then promote the same validated artifact.** Use the preconfigured Cloudflare environment and Wrangler from the shipping runbook. The project is **`aura3d`** and the production branch is **`main`**. Don't use Vercel. For a site-only release:

   ```bash
   source ~/.config/auraone/cloudflare-env.sh
   wrangler pages deploy marketing/dist --project-name aura3d --branch games-5-9-0-preview
   # After the preview checks below succeed:
   wrangler pages deploy marketing/dist --project-name aura3d --branch main
   ```

   For a frozen SDK release tree, use [the release deploy helper](../../tools/release/deploy-site.mjs) instead: `node tools/release/deploy-site.mjs --version 5.9.0 --freeze "$freeze" --mode preview`, then the same command with `--mode production` after verification. That helper checks the frozen tree and artifact constraints; it is not the site-only working-tree deploy command.
5. **Verify the preview URL reported by Wrangler, then repeat on `https://aura3d.auraone.ai`.** Set `BASE` to the origin being checked. Check route status, asset types/sizes, and redirects with the deployed configuration, and inspect the browser runs. Use the render gate with its configured REA driver for catalog games, and test Ember Courier separately. Since `a3c8a3ae7`, `_redirects` keeps every static rule ahead of the first wildcard, because Cloudflare counts every rule after the first wildcard against its 100-dynamic-rule cap (`tools/site/route-aliases.mjs` enforces this). If you add alias or legacy rules, keep them in the static block, or the trailing rules are silently dropped and become 404s.

   ```bash
   node tools/verify-asset-urls/index.mjs --base "$BASE"
   node tools/site/scan-live-site.mjs "$BASE"
   node tools/release/render-gate/index.mjs --games --base "$BASE" --out "$evidence_dir"
   curl -fsSI "$BASE/apps/ember-courier/"
   curl -fsSI "$BASE/apps/showcase-strange-orbit-port/"
   ```

   Verify each canonical playable path returns its game (not redirect HTML, a guide, or a 404 fallback), each legacy alias reaches the canonical path, the index/guide links work, and the served entry chunks match the tested upload. Record the commit, deployment IDs, artifact, route/asset results, and real-GPU evidence. If production differs from the validated preview, identify the failing URL or bundle and use the last known-good Pages deployment rather than accepting a partial rollout.

## 5. Task: release 5.9.1 (npm and GitHub)

5.9.1 is a documentation and package-metadata patch on 5.9.0: the npm README states the r187 parity work, current-version stamps and pinned commands move to 5.9.1, and the 36 showcase pages that still said 5.8.1 are restamped. No engine code changes. Steps, in order:

- [x] Restamp the 25 public packages, scaffold templates, marketing manifest and the `create-aura3d` default pin: `node tools/release/prepare-version.mjs 5.9.1`.
- [x] Restamp current-version docs and site copy from 5.9.0 to 5.9.1 (`tools/release/restamp-version.mjs --files ...`), keeping statements about what 5.9.0 added at 5.9.0 and the link to this guide unchanged. Add `## 5.9.1` to the changelog, date the 5.9.0 entry and record its behaviour changes.
- [x] Regenerate derived outputs: `pnpm skills:sync`, `node tools/site/seo-meta-pass.mjs`, `node tools/showcase-port-pages/sync.mjs`, `node tools/agent-examples/refresh-catalog-digests.mjs`. Then `node marketing/scripts/check-version.mjs` must report `Version truth passed: 5.9.1`.
- [x] Build from the committed tree (`pnpm build`), then pack into a run-specific directory: `A3D_RELEASE_PACK_DIR=tests/reports/native-capabilities/release-5.9.1-b1a413794/candidate-tarballs node tools/release/publish-all.mjs --pack-only --out-plan tests/reports/native-capabilities/release-5.9.1-b1a413794/candidate-plan.json` (the shared `tests/reports/release-tarballs` directory already exists and is refused).
- [x] Publish under `next`: `node tools/release/publish-all.mjs --from-plan tests/reports/release-tarballs/release-plan-5.9.1.json --tag next`. Wait for every package to appear on the live registry (the engine can take up to about an hour), compare SHA-512 with `dist.integrity`, then `npm dist-tag add <pkg>@5.9.1 latest` for all 25. **Done 2026-12-14:** all 25 are `latest` and `next` at 5.9.1; 24 tarballs match the plan's SHA-512. `@aura3d/engine@5.9.1` had already been uploaded from an earlier README-only pack: same code and README, but its devDependencies, bundled `templates/*/package.json` and `create-aura3d` default pin say 5.9.0. npm cannot republish a version, so it is accepted as is.
- [x] Tag `v5.9.1` (`b1a413794`) and `v5.9.0` (`2bfebae91`, the 5.9.0 tarball source); create the GitHub release `v5.9.1` with install, upgrade, 5.9.1 and 5.9.0 notes; back up older releases to `~/.local/state/aura3d-gh-release-backup/releases-2026-12-14.json` and delete them, so only v5.9.1 remains; push the tags to the GitLab mirror with `-o ci.skip`. Versions `<5.9.0` were already deprecated. 5.9.0 is deprecated for 23 packages; it stays undeprecated for `@aura3d/engine` and `@aura3d/assets` because the registry's engine 5.9.1 templates pin those 5.9.0 versions.
- [x] Move the root `@aura3d/showcase-engine` alias to `npm:@aura3d/engine@5.9.1`, run `pnpm install --no-frozen-lockfile`, and rerun `check-version --registry` (passes; the check now parses npm 12's array output).
- [x] Rebuild and deploy the site (section 4). This ends the mixed-version state for Ember Courier, Vesper GT and Relay Workcell. **Done 2026-12-15 from `805b6617f`:**
  - The marketing alias is `npm:@aura3d/engine@6.1.1`, and `check-version --registry` passes across source, npm, GitHub and marketing.
  - The full site was built on the Daytona Mac. `verify-asset-urls --dist` passed (859 URLs, 36 apps).
  - Real-GPU smoke on the built site, then Cloudflare preview `hotfix-611` (verified, then deleted), then production deployment `d6f17bac-2092-4cbf-94ce-9bc7773d8a52`.

## 6. Task: make 5.9.0 opt-out and run the visual uplift pass

**Owner directive (2026-12-14): everything created in 5.9.0 is opt-out, not opt-in.** A game gets every 5.9.0 capability without writing code for it; turning one off is the explicit act. The safe upgrade in sections 2–5 only moves games onto the 5.9 engine; this section is what makes the upgrade visible.

### A. Engine defaults (6.0.0)

This ships as **6.0.0**, a major release, because it changes the default picture and frame cost of every existing app. The `## 6.0.0` changelog entry carries a "Breaking changes in 6.0" list giving every changed default and the opt-out that restores 5.9 behaviour.


Every row below must be on by default for `createAuraApp`, `createGame`, `looks.preset` and plain scenes, with one documented opt-out per feature, and an explicit app setting always wins. The runtime quality governor may step a feature down only after a measured frame-budget overrun, or on a device the probe classifies as low-end, and must report each step in `app.diagnostics()`. It must never leave a feature off on capable hardware. Content-dependent features switch on **automatically when the asset carries the data**. A map or glTF extension that is present but ignored unless a flag is set is a bug.

| Feature (5.9.0 work) | 5.9.1 default | Required default | Activation |
| --- | --- | --- | --- |
| Ambient occlusion (GTAO) in the post chain | off | on | always; governor may halve resolution first |
| Contact-hardening sun shadows | off | on | every shadowed directional light |
| Roughness-blurred, off-center reflection probes (cube camera) | off | on | scenes with an environment or reflective materials |
| Composable cinematic post (bloom, grade, subtle depth of field where the look implies it) | look-dependent | on | every look; plain scenes get the neutral cinematic chain |
| Temporal and specular anti-aliasing | off | on | always |
| Transmission, dispersion, thickness and attenuation on ordinary material builders | ignored outside `studioGlass` | honoured | whenever the material sets them |
| glTF material extensions (transmission, volume, dispersion, clearcoat, sheen, iridescence, anisotropy) | partial | honoured | whenever the GLB carries them |
| PBR displacement, alpha and light maps; UV sets 2 and 3 | opt-in slots | honoured | whenever the material or GLB provides the map |
| Material-level wireframe | opt-in | opt-in (debug view, not a look) | n/a |

**Implemented on `main` (`62cbabd48`, engine `packages/engine/src/agent-api/app/visualDefaults.ts`).** Tier = `renderer.quality` when the app sets it; otherwise `medium` on touch devices and `high` elsewhere. `effects: false` turns off the first six rows at once; `?aura3d-defaults=off` (or `-ao,-ssr,-ch,-bloom,-grade`) does it for one page load, for same-build A/B captures. An effect the app authors always wins. `app.diagnostics().visualDefaults` reports which features are on, opted out, off for the tier, or stepped down.

| Feature | 5.9.1 default | 6.0 default | Activation | Opt-out | Estimated cost |
| --- | --- | --- | --- | --- | --- |
| Ambient occlusion (GTAO, intensity 1, falloff 0.7, radius = camera distance x 0.08, 0.4-3 m) | authored or look only | `medium` and above (off on `low`, `safe-basic`) | default post effect; an authored or look-preset AO wins | `effects: { ambientOcclusion: false }` | ~0.3–1.5 ms |
| Screen-space reflections (intensity 0.6, roughness hint = the glossy surfaces' median, 0.05–0.3) | authored only | `high` and above, scenes with a glossy surface (roughness <= 0.35, or metallic with roughness <= 0.5, decoded GLB materials included) | default post effect; an authored SSR wins | `effects: { screenSpaceReflections: false }` | ~0.5–2 ms |
| Contact-hardening sun shadows | `shadow.contactHardening: true` only | `high` and above, shadowed sun with soft filter | set when the light leaves it unset | `effects: { contactHardeningShadows: false }` or `shadow: { contactHardening: false }` | Shadowstep Gauntlet 52 → 45 fps (WebGPU, 720p, M4 Pro) until the governor's first step |
| Bloom (threshold 1, knee 0.35, intensity 0.3, scatter 0.65) | look only | `medium` and above | default post effect when the scene, look and `output.preset` author none; off for `toneMapping: "none"`/`"linear"` or an output LUT | `effects: { bloom: false }` | ~0.3–0.8 ms |
| Filmic grade (contrast 1.1, saturation 1.05, vibrance 0.15) + vignette 0.2 | look only | `medium` and above | default post effect when no colour grade is authored (vignette only when none is authored) | `effects: { grade: false }` | folded into the present pass |
| Plain scene on `quality: "auto"` | direct-to-canvas path | HDR target (the defaults are post stages) | automatic | `effects: false` | one extra target and blit |
| Transmission, volume and dispersion on any material (glTF included) | `studioGlass` scenes only | on wherever `transmission > 0` | flag on by default | `qualityRebuild: { flags: { A3D_QR_MATERIALS_TRANSMISSION: false } }` | one capture pass, only when present |
| Runtime decals | silently dropped | drawn | flag on by default | `qualityRebuild: { flags: { A3D_QR_VFX_DECALS: false } }` | one pass, only when present |
| glTF `MSFT_lod` | LOD0 only | distance LOD with dither fade | flag on by default | `qualityRebuild: { flags: { A3D_QR_ASSETS_LOD: false } }` | cheaper at distance |
| Displacement, alpha and light maps; glTF clearcoat, sheen, iridescence, anisotropy, specular and IOR; UV2; cube-camera roughness blur; specular AA | already automatic when the data is present | unchanged | automatic | n/a | n/a |

Governor step-down order on `auto`: contact hardening first; then post capped at medium (SSR off, cheaper AO); then render scale 0.85; then a smaller shadow map with AO off. A step down needs the frame time (mean of the last 90 frames without the slowest 5%) over the app's target x 1.15 (19.2 ms at 60 fps, a ~15% drop) for 3 s; warm-up, compile frames and > 100 ms stalls do not count; 10 s at the target steps back up (a probe, with a bounce lock). `diagnostics().visualDefaults.governor` reports the rung, decisions (`medianMs`) and sample counts.

Not defaulted, and why:
- **Temporal AA on `high`:** stays MSAA, with TAA on `ultra` only. It ghosts in fast games and has no native WebGPU stage.
- **Depth of field and grain:** come from the look that implies them.
- **Per-pixel SSR roughness:** S3 still reads one roughness per frame (no forward-pass roughness output), so the SSR default is gated on the scene having a glossy surface instead.
- **Worker-rendered apps:** keep 5.9 behaviour.
- **GPU morph and volumetric-fog flags:** stay off. Morphs already render through a CPU fallback, and volumetric fog is not tied to content and would cost every high-tier scene.

Real-GPU risks to check:
- **Contact hardening:** costs frame rate on outdoor sun-shadow games until the governor's first step-down.
- **SSR:** a single roughness can still make matte floors look wet at grazing angles in a scene that also has a glossy surface.
- **AO:** can double-darken GLBs with baked AO (Bunker Zero, Aura Links).
- **Plain-scene perf gates:** need new baselines.
- **Public API:** regenerate `public-api.md` for the new `effects` option and the `visualDefaults` diagnostics field before release.

Release gate: a real-GPU before/after capture of all 37 routes. Every route must reach ready with 0 errors, hold at least 90% of its 5.9.1 frame rate on the same machine, and show the features in the frame.

### B. Regressions that block the site deploy

Found by the real-GPU capture of 5.8.1 against 5.9.1 (Daytona M4 Pro, ANGLE Metal; evidence `/tmp/aura3d-591-gpu/`). All 37 routes reach ready with 0 errors on both builds, but:

- [x] **Bank Shot:** the frame is black at ready on 5.9.1 (D10); after ~8 s the cloth reads brighter and flatter (D1, `decay: 1.6`). Fixed in `a0709194a` and `d51b24c8b`: frames with draws still waiting on shader compilation no longer count as the first frame, and `data-aura3d-ready` / `__AURA3D_ROUTE_READY__` now follow the first complete frame. The table light was retuned (`2b0adfa6f`).
- [x] **Bunker Zero:** the real HDRI now loads (D4) and mean luminance fell from 63 to 25; enemies read as silhouettes. Re-graded with `BZ_HDRI_GAIN` (`85b227f58`) and per-floor exposure (`1fbec3891`); F1–F6 mean luminance is now 51–68.
- [x] **Patrol Wing:** 54.5 → 6.5 fps (p95 33 → 267 ms). Cause: content, not engine. d36f6811b replaced procedural trees with raw Meshy-6 GLBs of 98k–163k triangles, instanced about 1,400 times with shadows (~220M triangles per frame). Fixed in `17df8608a`: six vegetation GLBs simplified to ~3k triangles with the same materials. Patrol Wing measures 33–53 fps on the same Mac (5.8.1: 33–55). The merge also fixes an engine regression from #1453: with WebGL2 `errorCheckMode` now `off`, `prepareFullscreenPresentation` fell off its cheap path and issued ~16 GPU-stalling `getParameter` reads per frame. That fix needs an npm release; it ships in 6.0.0.
- [x] **Cumulus Dash** 60 → 39.8 fps, **The Bellkeeper's Walk** 59.4 → 35.2, **Aura Links** 57 → 44.8. Same vegetation cause, same fix: Bellkeeper's Walk now 59–60 fps, Cumulus Dash 53–59, Aura Links 32–56. Aura Links varies run to run in both versions because assets stream in during the window. Still open: Cumulus Dash reports ready while its loading overlay is still visible.

### C. Per-game uplift requirements

After A lands, every game is rebuilt and recaptured. Each row lists the **content** the game must add or fix so that the on-by-default features have something to work with, and the reason. Engine defaults alone cannot supply missing maps, glass thickness or authored materials. Each game is accepted with a matched before (5.9.1) and after (6.0.0) real-GPU capture at ready and after 8 s of `?autoplay=1`, 0 errors, and frame rate within section A's budget.

| Game | Required uplift |
| --- | --- |
| Bunker Zero | Ambient occlusion and contact shadows in corridors; normal and roughness maps on walls and crates; HDRI re-grade from B. |
| Iron Crown | Ambient occlusion and contact shadows on the ring and fighters; clearcoat or sheen on fighter costumes where the GLBs carry them; post chain bloom on special-move effects. |
| Tidebound: Echo Lagoon | Water refraction and dispersion through the 5.9 transmission path; reflection probe at the skiff; caustics kept from 5.8.1. |
| Vault Breakers | Refractive glass on the playfield cover and bumper caps (thickness and attenuation); reflection probe over the table; ambient occlusion in the lanes. |
| Bank Shot | Clearcoat on balls, sheen on the cloth, ambient occlusion under the rails, retuned table light (B). |
| Runners (Shadowstep Gauntlet, Cumulus Dash, Serpentine Sky Run, Number Surge, Shape Shift Sprint, Splat Turf, Polarity Orbs, Cross Hop) | Displacement or normal-mapped road and terrain where the material has height data; contact shadows on the runner; custom road shaders must take the shared shadow and lighting include (field finding F5) so contact hardening reaches them. |
| Racers (Apex Overdrive, Saltwind Highway, Gridlock Courier, Craterline GP, Ion Circuit, Thermal Drift) | Car paint clearcoat and flake through the glTF clearcoat path; glass windows with transmission; reflection probes along the track; motion blur and bloom from the cinematic chain. |
| Sports (Aura Slam 3D, Aura Hoops 3D, Aura Diamond 3D, Aura FC 3D, Aura Links 3D) | Ambient occlusion and contact shadows under players and the ball; stadium bloom; roughness-blurred floor reflections in arenas (Hoops); grass with normal maps. |
| Pip's Big Leap, Beat Hopper, Blockfall Reactor, Glint Courier | Stylized look preset kept; ambient occlusion and contact shadows; bloom on emissive pieces. |
| Patrol Wing, Duneglide, The Bellkeeper's Walk, Ramayan | Terrain normal or displacement maps; atmospheric fog under the 5.9 fog model; ambient occlusion on buildings; frame-rate fixes from B first. |
| Grid Dispatch, Lamplight Line, Slingshot Siege, Splat | Ambient occlusion and contact shadows; bloom on practical lights; Lamplight Line and Grid Dispatch keep night legibility. |
| Ember Courier, Vesper GT, Relay Workcell | Built through the marketing alias: move the alias to the 6.0.0 package once published, then capture. Vesper GT must show car-paint clearcoat and transmission glass. |

### D. Order of work

1. [x] Fix section B (also: `diagnostics()` crash on Aura Hoops from duplicate texture-streaming ids, `f3298dba2`).
2. [x] Implement section A, run the focused tests, then the real-GPU gate on all 37 routes. Real-GPU gate history (Daytona M4 Pro, ANGLE Metal):
   - **`d51b24c8b`:** 35/37 pass. Shadowstep fps and Hoops diagnostics failed; both fixed.
   - **`b48876bb3`:** 21/37 pass. Two causes:
     - The candidate carried the merged 6.1 implementation line, which included an allocating per-frame dynamic geometry bounds scan (`0160c0ad7`, roughly halved Polarity Orbs and Number Surge). Fixed in `2d84eab81`, which also fixed the Tidebound stepAsync errors.
     - A hung capture from an earlier gate contaminated the run.
   - **`c962c977e` (clean machine):** Splat Turf 60.1, Polarity Orbs 58.4 and Number Surge about 58 fps (5.9.1 about 59–60). GPU-bound stragglers Thermal Drift, Bunker Zero and Tidebound were fixed on `fix/6.0-gate3-for-6.1`: governor convergence (`5b94ef466`, `5360ed550`), in-place WebGPU uniforms (`5a99a6c4f`) and the showcase-index CSS path (`ea17efe98`). Handed to the 6.1.0 release.
3. [x] Release: 6.0.0 was not published on its own. The 6.0 work ships in **6.1.0**, which the 6.1 release line cut from the same `main` (`74a216518`, all 25 packages and 26 scaffolds at 6.1.0). ACR evidence for the 6.0 code: `native-6-source-600-b48876bb3` was 24/25 green, with `api-docs` the only failure; the packed-a re-run `native-6-source-600-339662821-pa` was 15/15 green.
4. [x] Do section C game by game, recapturing each game against its 5.9.1 baseline. Two uplift passes are done on all 36 games and 3 examples, with real-GPU before/after captures (evidence `/tmp/aura3d-uplift/`, `/tmp/aura3d-uplift2/`). Every route reaches ready with 0 errors and holds ≥90% fps. Result:
   - **Clearly richer:** Aura Diamond, Aura FC, Aura Hoops, Bank Shot, Bunker Zero, Vesper GT, Cumulus Dash, Ramayan, Duneglide, The Bellkeeper's Walk, Patrol Wing, Craterline GP, Thermal Drift, Polarity Orbs, Beat Hopper, Serpentine Sky Run, Number Surge, Cross Hop, Slingshot Siege, Glint Courier, Splat Turf, Blockfall Reactor, Pip's Big Leap, Vault Breakers, Tidebound.
   - **Modest, follow-up art work** (needs scene changes such as wet roads, relighting or authored reflection probes, not parameter tuning): Grid Dispatch, Lamplight Line, Splat, Shape Shift Sprint, Aura Slam, Relay Workcell, Ember Courier, Iron Crown (pinned neutral grade), Saltwind Highway, Gridlock Courier, Ion Circuit, Apex Overdrive, Shadowstep Gauntlet, Aura Links.
   - **Pass-1 regressions fixed in pass 2:** Pip's Big Leap haze, Ramayan hit-burst disc, Aura Links dark turf, Bunker Zero dark floors, Ember Courier black puddles.
5. [x] Build, preview, verify and deploy the site (section 4).
   - **Releases:** 6.1.0 shipped to npm on 2026-12-15 without the lens-flare fix flagged by the real-GPU gate. Apex Overdrive, Gridlock Courier and Ion Circuit failed to mount: `RENDERER_MOUNT_FAILED: Native WebGPU billboard sprites require a dedicated shader`, after `709207493` lazy-loaded the module that registers the WebGPU billboard program.
     - Fixed in `ee3faf573`, released as **6.1.1** (`c5e2a58df`, tag `v6.1.1`). All 25 packages are on npm `latest` with SHA-512 verified against the packed plan.
     - 6.1.0 is deprecated, and GitHub release `v6.1.1` is the only release.
   - **Live verification on https://aura3d.auraone.ai after the production deploy:**
     - `verify-asset-urls --base` passes and `scan-live-site` passes (106 pages, canonical version 6.1.1).
     - The real-GPU check against production (Daytona M4 Pro, ANGLE Metal) passes: Apex Overdrive, Gridlock Courier, Ion Circuit, Polarity Orbs and Ember Courier each reach ready with 0 errors and a rendered frame.
   - **Frame rate (6.1.2):** on 6.1.0, nine routes ran below 90% of their 5.9.1 frame rate. Two performance passes shipped in 6.1.2 (see the CHANGELOG): Vault Breakers 132%, Cross Hop 106%, Saltwind 92%, Lamplight 92%, Shadowstep about 90–95%, Ramayan about 99% (it opts out of the default SSR and contact hardening). Recorded as known limits: Thermal Drift about 78% (GPU-fill bound; its authored wet-road SSR stays), Craterline 85–89%, Slingshot 87–94% (GPU-bound, noisy).

