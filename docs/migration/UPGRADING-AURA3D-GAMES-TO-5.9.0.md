# Upgrading the Aura3D games to 5.9.0

Baseline: `origin/main` at `fe0ff1515c0b8752ea6e3890d0dd280db458ebb4`. The root package and workspace engine source already say **5.9.0**, but [the changelog](../../CHANGELOG.md) marks it **unreleased**. Registry lookups for `@aura3d/engine@5.9.0`, `@aura3d/cli@5.9.0`, and `@aura3d/physics-rapier@5.9.0` returned no match when this inventory was taken. A version in a source manifest, in marketing copy, or in a diagnostics label does not establish the version in a deployed bundle.

## 1. Scope and sources of truth

- **36 cataloged games.** [The game catalog](../../tools/site/games.catalog.json) supplies the internal slug (`previewSlug`), app folder, and canonical playable URL. [The generated game inventory](../workflows/game-inventory.json), the [showcase index](../../apps/showcase-index/index.html), and the [showcase build](../../marketing/scripts/build-showcase-routes.mjs) derive or consume that mapping. All 36 canonical playable URLs returned their own game pages on the public host at the baseline check. The showcase index and `/games/<public-slug>/` editorial pages under [marketing/public/games](../../marketing/public/games) are navigation and guides, not additional game builds.
- **One additional playable route: Ember Courier.** It is marketed as an interactive character example, not a catalog game, but the public page has a playable Relay Run. Include it when verifying the whole site. [The interactive-examples registry](../../tools/site/interactive-examples.mjs) and [marketing Vite inputs](../../marketing/vite.config.ts) also build Vesper GT (automotive viewer) and Relay Workcell (robotics simulation); smoke-test those two shared-build neighbors without counting them as games.
- **Eleven renamed ports, not 22 games.** [The consolidation record](../workflows/game-portfolio-consolidation.md) documents the public names. The actual entry points under `apps/` import their implementations from `examples/`. Aura Slam 3D likewise wraps `examples/aura-slam/`; its rig-parity page is a fixture. `examples/native-capabilities` and `examples/shared` are not additional public games.
- **Historical does not mean current.** Use the current build and catalog, not the historical August table in the consolidation record: Bank Shot, Blockfall Reactor, Patrol Wing, and Vault Breakers are cataloged and built now. Other retired prototype URLs and the old Neon Corridor Strike example are not games to migrate; consult [source redirects](../../marketing/public/_redirects) and the build's generated redirects. `apps/common` and `apps/showcase-port-shared` are shared code, `apps/asset-lookdev` is not a public game input, and `apps/veer-wonder-world` deploys separately to `veer.auraone.ai`.

## 2. Shared migration procedure

### A. Select the correct package and synchronize the pins

1. Start with a clean full checkout of the 5.9.0 source and Git LFS objects where needed. Use Node `>=22.12.0` and the root's `pnpm@11.1.3`. The [public manifest](../../package.json) at the repository root is `@aura3d/engine`; [packages/engine](../../packages/engine/package.json) is the internal `@aura3d/engine-runtime`. Keep imports on the public surface. The private `packages/game` workspace package is versioned `4.0.7`; do **not** bump it or add it to a standalone consumer to obtain the public game API.
2. For each catalog game, **keep** its declared `@aura3d/engine: workspace:*` and the additional workspace entries noted below. The root's [workspace config](../../pnpm-workspace.yaml) includes `packages/*` and `workers/*`, not the apps or marketing; the app manifests are not independent pnpm importers in the root lockfile. Do not run an install in each app or turn its source alias into a registry pin. The production **showcase-route build** resolves `@aura3d/engine` and `@aura3d/engine/game` to source entries under `packages/`.
3. The **marketing Vite build** is a different pass. `marketing/package.json` already declares `@aura3d/engine: 5.9.0`, but marketing Vite resolves the engine and its `assets`, `renderer`, and `game` subpaths through the root dev alias `@aura3d/showcase-engine: npm:@aura3d/engine@5.8.1`. The [root lockfile](../../pnpm-lock.yaml) confirms 5.8.1, and the [version check](../../marketing/scripts/check-version.mjs) intentionally allows the older alias in source mode. This is the effective pin for Ember Courier, Vesper GT, and Relay Workcell. For an all-5.9.0 release, first verify the actual artifact, then change that dev alias to `npm:@aura3d/engine@5.9.0`, keeping the marketing declaration at 5.9.0. Before publication, keep the working alias or use the verified package candidate in the release lane to test the packaged build; do not replace it with an unresolvable registry reference or describe an unchanged alias as a full cutover.
4. When a dependency pin changes, regenerate the root lock with `pnpm install --no-frozen-lockfile`; review the root importer and resolved snapshot, then prove `pnpm install --frozen-lockfile` from a clean checkout. With no pin changes, use the frozen install directly. In a standalone npm consumer, pin `@aura3d/engine` and, if used there, `@aura3d/cli` to `5.9.0` once available and regenerate that consumer's lock instead. Keep `@aura3d/showcase-assets-web@1.4.0` independent; it is the existing package used by the opt-in jsDelivr asset path, not an engine version.
5. There is no pnpm dependency catalog to bump. Keep the **game catalog** in sync only for deliberate changes to titles, slugs, folders, or URLs; preserve current routes for a version-only change. Regenerate inventory/index as described in section 4.

### B. Keep runtime imports and startup explicit

1. Import `createAuraApp`, scene builders, and `looks` from `@aura3d/engine`. Import the working `createGame` from `@aura3d/engine/game`. The legacy root name is still exported as a compatibility contract, not the working game entry. Retain the ten catalog games already using the game subpath and Ember Courier's existing import. Do not convert a custom `createAuraApp` loop into `createGame` just to change versions. Keep the existing `/game/art`, `/game/capture`, `/game/util`, and `/game/styles.css` subpaths where used.
2. Add the optional adapter `@aura3d/physics-rapier` only where code intentionally owns a Rapier world: use `workspace:*` for a workspace dependency or pin the separately published `5.9.0` in an external consumer once available. Its public asynchronous constructor is `createRapierPhysics`; await initialization and preserve existing fixed-step behavior. The engine manifest itself lists `@dimforge/rapier3d-compat@0.20.0` and `recast-navigation@0.43.1` as optional peers; the Rapier adapter is a separate package, not an engine peer by that name. No catalog app declares it directly. Keep existing solverless, analytic, or game-owned simulation unless the game really needs a backend change. Re-test collision, reset, and replay if the physics graph changes.
3. Preserve start semantics. In [Bunker Zero's startup helper](../../apps/showcase-bunker-zero/src/startup.ts), the game is constructed with `autoStart: false` in `main.ts`. Mount via `app.ready()`, prepare the first floor, then call `mg.start()` and await `mg.ready()`; only then dismiss loading and mark the route ready. Preserve the timeout/error path and do not run simulation while boot assets are warming. The ports and five arcade routes already defer rendering in their own main modules; keep each route's existing first-frame and loop ownership. For an already-correct eager route, do not introduce a `startup.ts` or defer start without an ordering problem to solve.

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

## 3. Per-game execution plan

For **each row**: (1) apply A to keep or update its indicated pin; (2) edit only the owner and preserve the startup and imports noted below; (3) apply the asset checks and run `node tools/game-checks/run.mjs "$slug"` and `check-deploy` as in C; (4) verify the listed behavior on the built and preview routes, including a restart and the route's `?autoplay=1` path where supported. Paths are relative to `https://aura3d.auraone.ai` in the URL column and to the repository root in the source column.

**Pin key:** **E** = the app manifest declares only `@aura3d/engine: workspace:*` among `@aura3d/*` packages. **E+A** adds `@aura3d/animation: workspace:*`; **E+D** adds `@aura3d/debug: workspace:*`. These are direct manifest declarations, not a count of resolved modules. Source may import other workspace packages (commonly `@aura3d/debug`); if extracting a game, declare every directly imported published package explicitly or switch to an equivalent public engine subpath.

### Native app routes and Aura Slam 3D

| Game / check slug | Canonical playable URL | Source | Pin | Route-specific steps after applying the shared procedure |
| --- | --- | --- | --- | --- |
| Aura Slam 3D — `top-tennis` | `/apps/showcase-top-tennis/` | `apps/showcase-top-tennis/` → `examples/aura-slam/` | E | Edit the example, retain the wrapper's exported Idol asset IDs, and verify court HDRIs and rig/venue loads; replay serves, bounces and scoring in Quick Match and Smash Lab. |
| Apex Overdrive — `roadster-rush` | `/apps/showcase-roadster-rush/` | `apps/showcase-roadster-rush/` | E | Keep the main renderer/loop and `src/art/plume.ts` effects; check plume and road readability while overtaking and resetting. |
| Thermal Drift — `heatsink` | `/apps/showcase-heatsink/` | `apps/showcase-heatsink/` | E | Follow `src/entry.ts` into the selected scene, preserve its look and HDRI switches, and run the drone through racing and combat. Do not edit Ion Circuit to upgrade this route. |
| Grid Dispatch — `teleoperator` | `/apps/showcase-teleoperator/` | `apps/showcase-teleoperator/` | E | Keep the app-owned fleet motion in `src/carMotion.ts`; validate the configured HDRIs and check dispatch, camera movement and vehicle updates. |
| Iron Crown — `iron-crown` | `/apps/showcase-iron-crown/` | `apps/showcase-iron-crown/` | E | Keep the game-subpath constructor and the `src/game/arena.ts` / `look.ts` presets; validate the local manifest and replay a full round through KO and rematch. |
| Pip's Big Leap — `pips-big-leap` | `/apps/showcase-pips-big-leap/` | `apps/showcase-pips-big-leap/` | E+A | Keep both workspace links, the game-subpath constructor, and the look in `src/game/world.ts`; validate the local assets and test jump, landing, camera framing, and reset. |
| Aura Hoops 3D — `aura-hoops-3d` | `/apps/showcase-aura-hoops-3d/` | `apps/showcase-aura-hoops-3d/` | E | Preserve the look selection in `src/main.ts` and existing dribble/shot logic; shoot and score on the venue variants and check ball/rim visibility. |
| Aura Diamond 3D — `aura-diamond-3d` | `/apps/showcase-aura-diamond-3d/` | `apps/showcase-aura-diamond-3d/` | E | Keep the look in `src/scene.ts`; verify ball contrast from pitch through contact, and confirm scoring/state updates across an inning transition. |
| Aura FC 3D — `aura-fc-3d` | `/apps/showcase-aura-fc-3d/` | `apps/showcase-aura-fc-3d/` | E | Keep the scene look and validate `/hdri/night-2k.hdr`; compare street/stadium presentation and pass, shoot and score without changing `src/game/ballPhysics.ts` tuning. |
| Aura Links 3D — `aura-links-3d` | `/apps/showcase-aura-links-3d/` | `apps/showcase-aura-links-3d/` | E | Verify the course HDRI selections in `src/game/lookRig.ts`, preserving authored post; test aim, ball flight, putt and the next hole. |
| Bunker Zero — `bunker-zero` | `/apps/showcase-bunker-zero/` | `apps/showcase-bunker-zero/` | E | Keep the game subpath and `src/startup.ts` sequencing in B. Validate the route manifest, configured HDRI and floor assets; test cold boot, first floor, floor changes and readiness, including the supported WebGL2 fallback. |
| Slingshot Siege — `slingshot-siege` | `/apps/showcase-slingshot-siege/` | `apps/showcase-slingshot-siege/` | E | Keep the separate stage look paths in `src/game/stage.ts` and `stageOriginal.ts`. Test aim, release, target/block collision, and stage reset before considering any physics backend change. |
| Glint Courier — `dot-dash-3d` | `/apps/showcase-dot-dash-3d/` | `apps/showcase-dot-dash-3d/` | E | Keep the game-subpath import, validate the local manifest and any active workshop HDRI path, and replay maze turns, pickups and loss/reset with no module or worker startup error. |
| Cross Hop — `cross-hop` | `/apps/showcase-cross-hop/` | `apps/showcase-cross-hop/` | E | Keep the game subpath and look in `src/game/core.ts); validate local assets and lane-surface presentation, then replay hops, hazards and restart. |
| Shape Shift Sprint — `shape-shift-sprint` | `/apps/showcase-shape-shift-sprint/` | `apps/showcase-shape-shift-sprint/` | E | Keep deferred setup in `src/main.ts`, local manifest, and manual versus auto loop ownership. Test shape matches, failed gates and restart. |
| Number Surge — `number-surge` | `/apps/showcase-number-surge/` | `apps/showcase-number-surge/` | E | Keep deferred setup in `src/main.ts` and validate local assets; check number changes through gates and deterministic reset. |
| Splat Turf — `splat-turf` | `/apps/showcase-splat-turf/` | `apps/showcase-splat-turf/` | E | Keep deferred setup in `src/main.ts` and local assets; check road paint, scoring and reset. This is separate from Splat at `/apps/chroma-roll/`. |
| Polarity Orbs — `polarity-orbs` | `/apps/showcase-polarity-orbs/` | `apps/showcase-polarity-orbs/` | E | Keep deferred setup in `src/main.ts` and validate local assets; check polarity switching, collection, and reset. |
| Beat Hopper — `beat-hopper` | `/apps/showcase-beat-hopper/` | `apps/showcase-beat-hopper/` | E | Keep deferred setup in `src/main.ts`; validate local assets and re-check audio unlock, beat timing and restart with sound on and off. |
| Ramayan — `ramayan` | `/apps/showcase-ramayan/` | `apps/showcase-ramayan/` | E+D | Keep both workspace links; validate local assets and replay progression through the existing `src/sim.ts` state transitions. |
| Vault Breakers — `vault-breakers` | `/apps/showcase-vault-breakers/` | `apps/showcase-vault-breakers/` | E | Keep the game subpath, the `src/scene.ts` look and the existing frame clock; validate the local manifest, then test launch, flippers, targets and drain/relaunch. |
| Bank Shot — `bank-shot` | `/apps/showcase-bank-shot/` | `apps/showcase-bank-shot/` | E | Keep the game subpath and existing `src/gameplay/table.ts` behavior; validate the local manifest and check cue, cushion, pocket and subsequent rack. |
| Patrol Wing — `patrol-wing` | `/apps/showcase-patrol-wing/` | `apps/showcase-patrol-wing/` | E | Keep the game subpath and `src/scene.ts` look; validate local assets, then test flight and landing transitions. |
| Blockfall Reactor — `blockfall-reactor` | `/apps/showcase-blockfall-reactor/` | `apps/showcase-blockfall-reactor/` | E | Keep the game subpath, `src/scene.ts` look and `src/present.ts` bridge; validate local assets and test piece rotation, line clear and game-over/reset. |
| Tidebound: Echo Lagoon — `tidebound` | `/apps/showcase-tidebound/` | `apps/showcase-tidebound/` | E | Keep the game subpath and `src/game/art.ts` look; validate the local manifest and check water contrast, cast, bite, reel and reset. |

### Renamed ports

All eleven app wrappers declare **E**; none of the underlying example directories has a separate package manifest. Edit the example's `main.ts` and supporting source; preserve its deferred `autoStart: false` and its readiness/simulation handoff. If changing page markup, edit the **example** HTML and regenerate the wrapper with `node tools/showcase-port-pages/sync.mjs`. Keep the current public alias (the internal slug is for checks, not navigation). The full showcase build creates the playable alias in `marketing/dist` and generates asset rewrites; the source `_redirects` sends the old app path to the canonical playable page. Keep existing replay evidence as a comparison baseline.

| Game / check slug | Canonical playable URL | App wrapper → implementation | Pin | Route-specific replay and asset checks |
| --- | --- | --- | --- | --- |
| Craterline GP — `strange-orbit-port` | `/apps/craterline-gp/` | `apps/showcase-strange-orbit-port/` → `examples/strange-orbit-port/` | E | Replay track traversal and re-entry; check readiness after reset and course visibility before and after re-entry. |
| Splat — `splat-rush-port` | `/apps/chroma-roll/` | `apps/showcase-splat-rush-port/` → `examples/splat-rush-port/` | E | Check the selected HDRI and color/symbol contrast; replay matched and mismatched gates. |
| Serpentine Sky Run — `serpentine-sky-run-port` | `/apps/serpentine-sky-run/` | `apps/showcase-serpentine-sky-run-port/` → `examples/saiyan-snake-way-port/` | E | Keep the nonmatching source directory; replay boost, roll and traffic hazards across stage transitions. |
| Gridlock Courier — `drift-and-deliver-port` | `/apps/gridlock-courier/` | `apps/showcase-drift-and-deliver-port/` → `examples/drift-and-deliver-port/` | E | Validate the chosen HDRI, including the `venice_sunset` reference if active; replay drift, braking and delivery. |
| Ion Circuit — `heatsink-port` | `/apps/ion-circuit/` | `apps/showcase-heatsink-port/` → `examples/heatsink-port/` | E | Verify any active sunset HDRI and track read; replay vehicle control and timed finish. Do not conflate the port with Thermal Drift. |
| Shadowstep Gauntlet — `ninja-runner-port` | `/apps/shadowstep-gauntlet/` | `apps/showcase-ninja-runner-port/` → `examples/ninja-runner-port/` | E | Check the evening HDRI (`autumn_field_puresky`) and hazard silhouettes; replay lane changes, combat and restart. |
| Lamplight Line — `last-train-port` | `/apps/lamplight-line/` | `apps/showcase-last-train-port/` → `examples/last-train-port/` | E | Resolve the selected HDRI at runtime; replay tram acceleration/braking and check rider motion and night legibility. |
| Saltwind Highway — `roadster-hours-port` | `/apps/saltwind-highway/` | `apps/showcase-roadster-hours-port/` → `examples/roadster-hours-port/` | E | Check coastal exposure and camera continuity across driving and restart; do not copy the Apex Overdrive scene or pins. |
| The Bellkeeper's Walk — `where-the-wind-wanders-port` | `/apps/the-bellkeepers-walk/` | `apps/showcase-where-the-wind-wanders-port/` → `examples/where-the-wind-wanders-port/` | E | Check `kloppenheim_06_puresky` and the authored camera sequence; walk to the bell and verify the completion transition. |
| Duneglide — `silt-and-signal-port` | `/apps/duneglide/` | `apps/showcase-silt-and-signal-port/` → `examples/silt-and-signal-port/` | E | Check dynamically selected HDRIs and terrain contrast; replay flight and crossing/return at the flight boundary. |
| Cumulus Dash — `cloud-runner-port` | `/apps/cumulus-dash/` | `apps/showcase-cloud-runner-port/` → `examples/kid-goku-beyond-the-clouds-port/` | E | Keep the look in `world.ts`; replay obstacle, gait and camera transitions without changing wrapper or URL to the historical name. |

### Playable interactive example outside the catalog

**Ember Courier — `ember-courier`**, [`/apps/ember-courier/`](https://aura3d.auraone.ai/apps/ember-courier/), source `apps/ember-courier/`. No local package manifest or lockfile. Effective engine and `/game` pin: **5.8.1 via the marketing alias** (the marketing declaration is 5.9.0).

1. Follow A.3 to upgrade the alias, then rebuild the marketing Vite inputs. Keep `src/main.ts` on the existing `@aura3d/engine/game` constructor. Its staging and readiness are already handled in `openDeck()`; do not import the Bunker Zero startup helper.
2. Preserve the explicit ACES output and authored dockside HDRI in `src/stage.ts`. Use the asset IDs in `src/aura-assets.ts`, validate the courier/animation and studio environment, then check requests and first frame in the built site.
3. Run `aura_source assets validate --route apps/ember-courier --release` and the section C deployment check with `--route /apps/ember-courier/`. There is no inventory entry for `node tools/game-checks/run.mjs ember-courier`; test the playable route directly. Complete the three relays, verify dash, locomotion, touch and restart, and check first/restart frames for errors.
4. Smoke-test the same alias in Vesper GT (`apps/vesper-gt/`, `/apps/vesper-gt/`: lighting switch and wheel view) and Relay Workcell (`apps/relay-workcell/`, `/apps/relay-workcell/`: pick-and-place cycle). Neither has a local Aura3D manifest pin or a game-check slug.

## 4. Portfolio and Cloudflare Pages checklist

1. **Review the candidate.** Compare package/API changes and pin decisions with sections 2–3. If the source build is ready but the marketing alias still uses 5.8.1, label it as a mixed-version candidate; do not call it an all-games 5.9.0 rollout.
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

   **Baseline preflight findings:** The marketing integrity check reports a stale `marketing/public/games/top-tennis/index.html`; regenerate the showcase index and guide pages rather than editing the generated HTML. The example digest check also reports stale digests and expects the LFS asset `public/aura-assets/linksIdolGolferBlue.8943e9fe.glb`. Materialize tracked LFS files and refresh the digests in the migration checkout before treating these gates as green.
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
5. **Verify the preview URL reported by Wrangler, then repeat on `https://aura3d.auraone.ai`.** Set `BASE` to the origin being checked. Check route status, asset types/sizes, and redirects with the deployed configuration, and inspect the browser runs. Use the render gate with its configured REA driver for catalog games, and test Ember Courier separately.

   ```bash
   node tools/verify-asset-urls/index.mjs --base "$BASE"
   node tools/site/scan-live-site.mjs "$BASE"
   node tools/release/render-gate/index.mjs --games --base "$BASE" --out "$evidence_dir"
   curl -fsSI "$BASE/apps/ember-courier/"
   curl -fsSI "$BASE/apps/showcase-strange-orbit-port/"
   ```

   Verify each canonical playable path returns its game (not redirect HTML, a guide, or a 404 fallback), each legacy alias reaches the canonical path, the index/guide links work, and the served entry chunks match the tested upload. Record the commit, deployment IDs, artifact, route/asset results, and real-GPU evidence. If production differs from the validated preview, identify the failing URL or bundle and use the last known-good Pages deployment rather than accepting a partial rollout.
