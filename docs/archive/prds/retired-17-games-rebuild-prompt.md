# Retired 17 Games Rebuild Execution Prompt

**Status:** ready-to-execute owner prompt  
**Date:** 2026-11-25  
**Engine target:** Aura3D `5.7.2` (`@aura3d/engine@5.7.2`, `@aura3d/cli@5.7.2`)  
**Frozen denominator:** 17 games

> Owner scope note: **Siege Golf is excluded**. Do not rebuild it, count it, or keep it in the denominator. The remaining scope is exactly the 17 games listed below.

**Use:** give this entire file and the Aura3D repository to the executing agent. This is an implementation prompt, not a historical audit and not a proposal. Execute it end to end.

---

## 0. Mission

Rebuild the following 17 retired August-2026 games as current-generation Aura3D `5.7.2` browser games:

1. Turbo Drift Circuit
2. Aura Clash Arena
3. Neon Corridor Strike
4. Blockfall Reactor
5. Skyline Runner
6. Neon Swarm
7. Aurora Lander
8. Gravity Post
9. Courier Rush
10. Pulse Tunnel
11. Mech Hangar
12. Vault Breakers
13. Bank Shot
14. Patrol Wing
15. Gallery Shift
16. Deep Recovery
17. Rooftop Buckets

Use the best reusable assets, proven mechanics, evidence, and art direction from the historical implementations, but **do not resurrect the old routes wholesale**. Rebuild the runtime, input, simulation, HUD, accessibility, evidence, and deploy surfaces on the current `5.7.2` game kits.

The fal.ai budget for this program is **unlimited** (§2.5). Generate every custom 3D model that raises the frame: heroes, fighters, vehicles, enemies, weapons, animals, props, landmarks, set pieces and rigged humanoids. Generate several candidates per hero asset and keep the best. Generate humanoid motion through fal.ai HY-Motion for every rigged humanoid, with a full clip set per character (§6, §7.2). Use procedural Aura3D assemblies only where they beat a generated mesh: abstract puzzle pieces, collision shells, grid cells, crisp architecture. Cost is never a reason to choose procedural.

The goal is a 10/10 experience, defined in §8.1. Live-catalog quality is the floor, not the target. Add a rebuilt game to the public catalog only after its route passes the current game, asset, visual, mobile, replay, real-GPU, production-build, and deploy gates. Until then it is a prototype, regardless of how much code exists.

---

## 1. Non-negotiable execution rules

1. **Aura3D only.** Use `@aura3d/engine`, `@aura3d/engine/game`, `@aura3d/engine/animation`, and `@aura3d/cli`. Never add or copy three.js, React Three Fiber, Babylon.js, PlayCanvas, Spline, model-viewer, or another 3D runtime.
2. **Frozen denominator = 17.** Do not expand scope, do not drop a hard game because it is inconvenient, and do not count Siege Golf.
3. **Preserve current work.** Do not reset, overwrite, or delete unrelated files. There may be active uncommitted documentation changes; work around them.
4. **No local Docker and no local Playwright.** Browser/E2E, heavy builds, screenshot sweeps, and visual evidence run remotely through the repo's approved remote path, normally `tools/remote-acr/run.sh`.
5. **No secret exposure.** Never print, commit, paste into prompts, or write fal.ai keys into source, tests, logs, evidence, shell history files, or markdown.
6. **Paid generation is authorized with no budget cap** (§2.5). Still run `--dry-run` first for every batch to record the estimate, and keep every call in the ledger so a rerun resumes instead of paying twice.
7. **No third-party IP laundering.** Never use competitor screenshots, game frames, characters, logos, brands, real people, or trademarked names as generation inputs. Reproduce mechanics and broad genre language only.
8. **Machine-complete is not public approval.** A game is not live-ready until exact final artifacts pass the current evidence gates.
9. **Do not weaken gates.** If a game cannot pass, mark it `prototype` or `blocked` and report the exact blocker. Never edit a checker just to make the route pass.
10. **Short status format.** Report a short numbered list, exact pass/fail evidence, spend, and blockers. No essays.

---

## 2. fal.ai API, key, model, and motion contract

The fal integration is already implemented in `@aura3d/cli`; use the CLI rather than hand-writing API clients.

### 2.1 API location

- Queue base used by the CLI: `https://queue.fal.run`
- Image reference model: `openai/gpt-image-2.6/sunburst/text-to-image` (CLI documentation shortens this to `openai/gpt-image-2.6`)
- 3D model: `speridlabs/idol/max`
- Text-to-motion model: `fal-ai/hunyuan-motion`

### 2.2 Key lookup order

The CLI resolves the key in this order:

1. `FAL_KEY` environment variable
2. `--key-file <file>`
3. `~/.config/aura3d/fal.env`
4. `~/.config/auraone/fal.env`

Author-time check: `~/.config/auraone/fal.env` exists on the owner's machine; `FAL_KEY` does not need to be exported. Re-check existence at execution time, but never print file contents. If no key source exists, stop only the paid-generation lane, label it `blocked`, and continue all non-paid work.

### 2.3 Cost, ledger, and retry rules

Current CLI-documented prices:

- reference image: `$0.17`, skipped when `--image` is supplied
- Idol mesh: `$0.20`
- Idol rigged mesh: `$0.25`
- HY-Motion clip: `$0.08`
- optional FBX motion export: another `$0.08`

Rules:

- `assets generate --dry-run` and `animation generate --dry-run` make no paid call.
- Paid submits append to `.aura3d/fal/ledger.jsonl` or the `--work` directory's ledger.
- A pending request file is written before polling; rerun the same command/spec so it resumes rather than paying twice.
- No fixed attempt cap (§2.5). Regenerate while each round visibly improves the asset; after two rounds with no improvement, change the input (new reference image, new subject wording, split the object into parts) instead of repeating it. Record every rejection with its reason.
- Keep every `<key>.idol.json`, licence text, source page, hash, and generated preview with the asset.
- Generated output is licensed as fal/Idol generated output, not CC0. Never claim otherwise.

### 2.4 Required command forms

Use batch specs for scale. Example shapes:

```json
{
  "game": "aura-clash-arena",
  "outDir": "assets/idol",
  "items": [
    {
      "key": "clashFighterA",
      "subject": "original athletic rooftop duel fighter, jade accents, no real person, no brand",
      "kind": "character",
      "rig": true,
      "size": { "height": 1.82 }
    }
  ]
}
```

```json
{
  "game": "aura-clash-arena",
  "onto": "assets/idol/clashFighterA.glb",
  "outGlb": "public/aura-assets/clashFighterA.animated.glb",
  "clips": [
    { "key": "Idle", "prompt": "loose fighting stance idle, subtle breathing, feet planted", "duration": 2, "loop": true },
    { "key": "Jab", "prompt": "fast orthodox jab and recover to guard", "duration": 0.8, "loop": false }
  ]
}
```

Representative commands:

```bash
npx @aura3d/cli@5.7.2 assets generate --spec assets/idol-spec.json --dry-run --json
npx @aura3d/cli@5.7.2 assets generate --spec assets/idol-spec.json --concurrency 6 --json
npx @aura3d/cli@5.7.2 animation generate --spec assets/motion-spec.json --onto assets/idol/hero.glb --out public/aura-assets/hero.animated.glb --dry-run --json
npx @aura3d/cli@5.7.2 animation generate --spec assets/motion-spec.json --onto assets/idol/hero.glb --out public/aura-assets/hero.animated.glb --concurrency 8 --json
```

Run asset commands from each game's own folder. Never run `assets add`, `assets validate`, or `assets typegen` from the Aura3D repo root while other work is open; root-level commands rewrite the shared catalog.

### 2.5 Unlimited budget: how to spend it

The owner has removed the spend cap for this program. Spend on quality, not volume:

1. **Candidate fan-out for hero assets.** For every hero, fighter, vehicle, enemy and signature landmark, generate 3 to 4 candidates (different `seed`, or different reference images). Render the four-view preview of each, then choose one on real frames under the game's look. Props seen at mid distance get 1 to 2 candidates.
2. **Own the reference image.** For a cast that must match (both fighters, the guard and the thief, a traffic set), first generate one style sheet per game with the image model, then pass each approved still with `--image` (spec field `image`). Consistent references give a consistent cast. Never use a competitor frame, a real person or a brand as a reference.
3. **Full motion sets.** Every rigged humanoid gets its complete clip list from §6 plus 2 to 3 variants for the most frequent actions (idle, run, hit reaction), so repetition does not show. HY-Motion clips are 0.5 to 12 s. Generate long loops at 2 to 4 s and trim with `window`.
4. **Generate parts, not monoliths.** Vehicles without wheels, then wheels as their own asset; rotors, propellers, flippers, doors, turrets and mech limbs as separate assets with measured hubs (lessons M20). Idol bakes wheels into the body, and baked wheels cannot spin.
5. **Rig references in a T-pose.** `--kind character --rig` already writes a T-pose reference prompt. Do not override it with A-pose or action-pose wording. A-pose references fail `assets validate --skin` (bind mismatch), and posed references give the torn-limb defect in lessons A10.
6. **HY-Motion is humanoid only** (SMPL 22-joint). Mechs, drones, fish, aircraft and creatures move through skeletal or procedural animation driven by the simulation. Do not force a humanoid clip onto them.
7. **Spend log.** Report spend per game from the ledger in the status updates and in the completion report. The budget is unlimited, but the spend still has to be visible.
8. **fal only.** Do not use Meshy for models or animation (support was removed in 5.7.0, and the owner rejected it).

### 2.6 Other generated media

The CLI pipeline covers models and humanoid motion. The other media below can also use the unlimited budget. Each output is admitted as a typed asset with source, licence and hash, like a model:

| Media | Path | Use |
| --- | --- | --- |
| VFX flipbook sheets, HUD icons, UI sprites | `aura3d-game-art` skill (image model), admitted with `assets add --type texture` | explosions, muzzle flashes, sonar pings, splash, sparks, score and health icons; `createFlipbookAtlas` stays the zero-asset fallback |
| Tileable surface textures, decals, signage art | image model, then `aura3d-materials-environments` seam and PBR-channel checks | cloth, felt, lacquer, concrete, snow, hull plates, original posters and shop signs with no real brands |
| Music stems and SFX | find a fal audio model through `treg` `catalog_search` or the fal catalog at execution time; verify model id, price and output licence before the first paid call | per-game score with section stems (Pulse Tunnel needs a measured BPM), plus impact, engine, ambience and UI sets layered over `createProceduralSfx` and `createCueBank` |
| Title cards and key art | image model | catalog card art and loading screens; real-GPU game captures stay the evidence |

Model ids for audio and image media are not pinned in this file. Look them up when the lane starts and record the ids you used in the report.

---

## 3. Historical asset salvage contract

The maintained roster summary is `docs/workflows/game-portfolio-consolidation.md`. Treat it as a map, not as implementation source.

### 3.1 Recover historical candidates accurately

For every game, find the newest commit where its complete route existed. Do not assume the August PRD commit is the best asset state; several routes were rebuilt again in October, and five apps survived until the 5.6.0 deletion. Use git history, for example:

```bash
git log --all --format='%H %ad %s' --date=short -- apps/showcase-turbo-drift-circuit
git cat-file -e <commit>:apps/showcase-turbo-drift-circuit/package.json
```

Prefer, in order:

1. post-October-2026 single-path rebuilt states when complete;
2. pre-5.6.0 deletion states for Aura Clash, Aurora Lander, Bank Shot, Blockfall Reactor, and Vault Breakers;
3. later visual/asset-fix commits over the original August machine-complete state;
4. older states only when the newer asset is missing or corrupted.

Use a temporary `git worktree` or scoped checkout plus `git lfs pull` when assets are LFS-backed. Do not copy LFS pointer text as if it were binary GLB data. Clean up temporary worktrees when finished; never touch locked `aura3d-cand*` or `aura3d-site*` worktrees.

### 3.2 Build a salvage inventory before implementation

Create a machine-readable salvage report at `tests/reports/retired-17-rebuild/asset-salvage.json`. For every candidate record:

```json
{
  "game": "turbo-drift-circuit",
  "historicalPath": "apps/showcase-turbo-drift-circuit",
  "sourceCommit": "<sha>",
  "assetKey": "heroCar",
  "file": "public/aura-assets/heroCar.<hash>.glb",
  "license": "<license>",
  "role": "vehicle",
  "decision": "reuse|regenerate|procedural|reject",
  "reason": "short factual reason"
}
```

Re-use a historical asset only when all are true:

- licence, author/source page or durable generator provenance, acquisition evidence, and hash survive;
- the file is real binary content, not an LFS pointer or HTML 404;
- `assets inspect` shows acceptable bounds, pivot, orientation, materials, and skin/clip metadata for its role;
- it still reads well under the intended 5.7.2 look;
- it is not a known likeness/brand/IP problem;
- it is better than or close to what fal.ai can generate for the same role.

Otherwise regenerate with fal.ai or build a multi-part procedural assembly. Salvage **assets and proven design facts**, not obsolete engine glue, route-local hacks, superseded shader paths, or stale quality flags.

---

## 4. Aura3D 5.7.2 implementation contract

Every rebuilt game must follow the current browser-game standard:

1. Build from the closest template or genre kit; do not hand-roll the shell.
2. Use `createGame`, `createFixedStepLoop`, `installQaHooks`, `defineModelAssets` or route-local typed assets, `game.hud`, `game.touchControls`, `game.eventLog`, and deterministic replay hooks from the current game kits; use `createCueBank` from `@aura3d/engine/audio` and `installSafetyNet` from `@aura3d/debug`.
3. Import these directly from `@aura3d/engine/game` where used: `createImpactRig`, `createProceduralSfx`, `ScreenFx`, `drainPopups`, `GameRng`, `createFlipbookAtlas`, `createGradingLut`, `readAutoplayFlag`, `createAutoplayHarness`, `createSnapshotInterpolator`.
4. Import humanoid motion helpers from `@aura3d/engine/animation`: `createHumanoidAnimator`, `humanoidLocomotionTime`, `humanoidEventTime`, `layerHumanoidPose`, `ARM_ROLES`, and related public helpers. Do not copy old `showcase-port-shared/idol` code into new routes.
5. Pick the genre look before adding props. The look owns sky/environment light, key shadow, fog, background, and grade.
6. Gate first visible frame on `app.ready().then(...)`; never use module top-level `await app.ready()`.
7. Manual control is available on frame one. `?autoplay=1`, `?autopilot`, and `?demo` use `readAutoplayFlag` plus `createAutoplayHarness`; every game can play itself, show results, and loop.
8. Reset mutates runtime node handles; do not call `app.setScene()` for same-stage restarts.
9. Every hero/vehicle/fighter/enemy/world asset is typed, licensed, hashed, grounded, correctly scaled, and inspected. No primitive hero stand-ins.
10. Generated glossy/PBR assets are inspected with `assets inspect --pbr`; fix painted-metal, lossy-normal, single-material-vehicle, and noisy-normal defects before visual review.
11. Directional key lights use explicit `shadow.softness` and camera-appropriate `shadow.fit` so shadows do not swim or vanish.
12. UI uses licensed self-hosted fonts, current HUD tokens/themes, safe-area-aware mobile controls, no Google Fonts, no clipped quickbar buttons, and no keyboard-only legends on coarse/mobile viewports.
13. Every game supports pause, reset, objective, failure/win state, reduced motion, non-color-only critical states, touch input where promised, and at least 60 seconds of meaningful play or an intentionally shorter replayable round.
14. No fake 3D. DOM is HUD/menus/accessibility only; gameplay objects, feedback, particles, trails, and world labels are rendered through Aura3D.
15. No stale `qualityRebuild` pins, copied legacy post-processing hacks, remote asset URLs, raw string asset IDs, hidden local-only dependencies, or unlicensed media.
16. Read `docs/agents/new-game-checklist.md` and `docs/agents/lessons-learned.md` before writing code in each lane. Every lesson id cited below (R, M, G, A, U, V, B, P) is an entry in that file.

### 4.1 5.7.2 engine surfaces to use per need

| Need | 5.7.2 surface | Games |
| --- | --- | --- |
| Physical contact (balls, flippers, crates, debris) | public physics with the Rapier backend, fixed step, sensors once per entry | Vault Breakers, Bank Shot, Rooftop Buckets, Blockfall Reactor (debris only), Deep Recovery (tow), Neon Corridor Strike (debris) |
| Guard patrol over two floors | `@aura3d/navigation-recast` navmesh, or authored patrol paths labelled as authored | Gallery Shift |
| Hundreds of actors in few draws | `instances.*`, pools sized from the simulation's measured peak (G8) | Neon Swarm, crowds, traffic, foliage, trackside props |
| Distant scenery | `distanceLod`, frustum culling, KTX2 textures (`aura3d-performance` skill) | Turbo Drift Circuit, Skyline Runner, Patrol Wing, Courier Rush |
| Sky | `sky.gradient` stylised profile (bands, haze, sun glow); a custom dome only for aurora, stars or planets | all outdoor games; Aurora Lander and Gravity Post keep custom domes |
| Rain, snow, water | `weather`, `water`, `sky.dayNight` | Courier Rush (rain), Aurora Lander (snow and whiteout), Deep Recovery (water volume), Rooftop Buckets (summer night) |
| Shadows | `shadow.softness` and `shadow.fit: { center, extent, depth }` pinned to the arena or table | every game; required for tables, courts, arenas |
| Tone curve | `output.neutralCurve: "khronos"` when matching a three.js-style neutral look | judge per game on a real GPU |
| In-world titles | `text3D` with supported glyphs; DOM mirrors the text for accessibility | lap and round ceremonies, district gates, vault and KO moments |
| Feel | `createImpactRig` (hit-stop on real time, trauma, FOV kick), `ScreenFx`, `drainPopups` | every game with contact |
| Camera safety | `createCameraClearance` (M9) | every third-person and chase camera |
| Held objects | `attachToBone`, `createTwoHandGrip` (M4, M17) | cue, rifle, ball, grapple gun, exhibit |
| Walkers | `createLocomotion`, `humanoidLocomotionTime`, `createFootSlideMeter` (M5) | every walking or running humanoid |
| First frame | `await warmPrograms(app)` behind the loading screen; warm every VFX once (R2, V11) | every game |

### 4.2 Motion and feel rules (from the owner's rejections in the Idol pass)

1. No T-posed or frozen character in any frame. Choose clips by their pose, not their name (M19). `app.step(0)` freezes clip clocks.
2. Scale against the players. `model()` normalises to 1 m unless you pass `targetHeight`, `targetMaxDimension` or `scaleMode: "world"`. Check every asset beside the hero in a real frame.
3. Wheels, rotors, propellers, sails and flippers spin or swing about their measured hub (M20). Cap drawn spin so it does not strobe at 60 fps.
4. Riders, drivers, pilots and seated figures are rigged and animated, never rigid statues.
5. Lifelike bodies play real clips through `createHumanoidAnimator`. Procedural solves are IK overlays only (M7: one skinned body per actor).
6. Anything that reads solid inside the play path collides and has a consequence, or is moved out of the path (M6, V12).
7. Presentation noise must not read as a bounce: no drawn road ripple, rider sway of 2 cm or less, camera shake only for real crashes and hits (M21).
8. Arcade readability beats realism: at the default camera the player and enemies pop by size, saturated colour and emissive. Abstract arcade games (Neon Swarm, Pulse Tunnel, Blockfall Reactor) use flat, saturated, original shapes, not lifelike models.
9. The hero separates from the set by value, judged in a back-view frame at gameplay distance (R23).
10. Model forward axes are not standard. Measure and declare each one, turn actors with `faceTowards`, and check a frame of every actor kind facing the player (M15).

---

## 5. Lane plan and parallelization

Use six lanes. Keep coupled files inside one lane; run independent lanes in parallel when the execution environment allows it.

| Lane | Games | Notes |
| --- | --- | --- |
| L1 Speed/traversal | Turbo Drift Circuit, Courier Rush, Skyline Runner | vehicle/racing/platformer topology, chase cameras, ghost/replay evidence |
| L2 Combat/arena | Aura Clash Arena, Neon Corridor Strike, Neon Swarm | hit feel, AI pressure, combat readability, humanoid motion |
| L3 Flight/orbital | Aurora Lander, Gravity Post, Patrol Wing | vehicle state, landing/docking/flight cameras, prediction and terrain readability |
| L4 Table/sport physics | Vault Breakers, Bank Shot, Rooftop Buckets | contact quality, ball trajectories, physical scale, payoff frames |
| L5 Stealth/systemic | Gallery Shift, Deep Recovery, Mech Hangar | stealth perception, sonar/towing/resource pressure, assembly/validation |
| L6 Puzzle/rhythm | Blockfall Reactor, Pulse Tunnel | deterministic grid/timeline systems, readable state, escalation |

Recommended order inside each lane: salvage inventory → 3-line look brief and signature frame (§6.1) → name and distinctness check (§6.2) → asset/motion dry-run → paid generation → asset inspection/admission → simulation → input/reset → scene/look → HUD/touch/accessibility → replay/autoplay → remote visual evidence → production/deploy checks.

---

## 6. Per-game rebuild matrix

Working titles may remain during development, but run the current exact-name web screen before public exposure. If a title conflicts, rename before catalog admission and map the rename in the site catalog.

| Game / slug | Starting point | Salvage priority | fal.ai model generation priority | fal.ai motion priority |
| --- | --- | --- | --- | --- |
| Turbo Drift Circuit / `turbo-drift-circuit` | `racing-starter` + `game.racing` | certified track topology, hero car proportions, ghost-lap data, useful trackside props | hero open-wheel car, rival car, pit gantry, corner markers, podium/props | optional pit crew/crowd loops; no paid humanoid motion if no humanoid focus |
| Aura Clash Arena / `aura-clash-arena` | `fighting-game` | arena composition, combat spacing, useful props; not stale combat logic | two original rigged fighters, rooftop arena props, ceremony signage, crowd characters if needed | idle, walk, dash, jab, heavy strike, block, hit reaction, knockdown, KO, win/lose |
| Neon Corridor Strike / `neon-corridor-strike` | `mini-game` shell + route-local FPS controller | corridor/world GLB if still readable, weapon silhouettes, audio provenance | rigged player hands/character if visible, 2 enemy warden variants, pulse rifle, door, crates, alarm props | patrol, alert, attack, hit, death, reload/interact for humanoids |
| Blockfall Reactor / `blockfall-reactor` | `falling-blocks-starter` + `game.fallingBlocks` | reactor/cabinet art direction, audio, score/level tuning facts | reactor cabinet, core vessel, coils, control console, warning props; abstract pieces may stay procedural | optional technician idle/react loops; core game does not require humanoid motion |
| Skyline Runner / `skyline-runner` | `character-controller` + `game.platformer` | platform surface extraction lessons, rooftop composition, ghost-run concept | rigged runner, rooftop HVAC/ducts, relay gates, drones, skyline landmarks | run, sprint, jump, double-jump, glide, roll, land, stumble, celebrate |
| Neon Swarm / `neon-swarm` | `arena-shooter` (top-down wave arena) + seeded steering/instancing | swarm behavior facts, threat color language, arena layout | hero drone/avatar, 3 distinct swarm enemy variants, burst pickups, arena pylons | only if hero/enemies are humanoid; otherwise procedural steering/animation |
| Aurora Lander / `aurora-lander` | `mini-game` + terrain/query lane | terrain readability, lander scale, aurora palette, landing gates | lander, astronaut, beacon, research modules, cargo crates, terrain landmarks | astronaut walk, float/tether, plant beacon, celebrate |
| Gravity Post / `gravity-post` | `mini-game` + authored gravity/prediction | orbital chart readability, docking state facts, planet/station composition | postal ship, station modules, mailbox buoys, drones, planet props | optional pilot/space-worker float and dock/interact loops |
| Courier Rush / `courier-rush` | `racing-starter` or close-chase `mini-game` | city block layout, traffic behavior facts, pickup/drop staging, useful vehicle assets | courier bike/van, 3 traffic vehicle variants, parcels, depot props, courier character | courier run, pickup, drop-off, wave, celebrate; driving motions if visible |
| Pulse Tunnel / `pulse-tunnel` | `mini-game` runner/rhythm lane | deterministic pattern fallback facts, beat sections, palette/tunnel composition | rider/ship, gates, obstacles, speaker pylons, tunnel ribs, beat pickups | if humanoid rider: jump, duck, lane-change, hit, groove/idle loops |
| Mech Hangar / `mech-hangar` | `mini-game` + assembly/validation + arena duel | licensed part matrix, socket/scale validation facts, hangar/arena composition | modular mech torso/arms/legs/weapons, pilot, enemy mech, tools, hangar props | pilot walk/interact, victory/defeat; mech movement may be procedural/skeletal rather than HY-Motion |
| Vault Breakers / `vault-breakers` | `mini-game` pinball physics | table layout, flipper/target facts, vault payoff composition | premium pinball table, vault door, flipper trims, target bank, coins/bars, mechanisms | optional mechanic/croupier celebration; core table motion is procedural/physics |
| Bank Shot / `bank-shot` | `mini-game` billiards physics | table scale, cue/contact tuning facts, hall composition | pool table, cue, complete ball set, brass lamp, seating, wall decor, chalk/rack | optional player aim, cue stroke, walk-around, celebrate |
| Patrol Wing / `patrol-wing` | `mini-game` flight lane | flight camera lessons, drone/landing-pad composition, dieselpunk direction | hero aircraft, 2 drone variants, landing pad, radar towers, terrain beacons, fuel props | optional pilot/ground crew loops; aircraft motion is procedural |
| Gallery Shift / `gallery-shift` | `mini-game` stealth lane | guard/camera/laser state facts, museum layout, occlusion lessons | thief, guard, 4 exhibit families, display cases, cameras, laser posts, doors | thief crouch/walk/hide/grab, guard patrol/alert/search, win/lose reactions |
| Deep Recovery / `deep-recovery` | `mini-game` underwater salvage | sonar/oxygen/hull tuning facts, wreck composition, towing lessons | submersible, diver, wreck sections, crates, sonar buoy, deep-sea props/creature | diver swim, operate winch, attach cable, react/celebrate |
| Rooftop Buckets / `rooftop-buckets` | `character-controller` or `mini-game` sports shell | shot arc/rim contact facts, rooftop court composition, heat progression | shooter, defender, hoop/backboard/rim, court props, skyline props, ball | dribble, jump shot, release, block, rebound, celebrate, disappointment |

---

## 6.1 Visual identity and signature frame per game

Each game needs its own look, palette, camera and one signature frame: the shot that sells it on the catalog card. These come from the historical design docs (recover them from commit `54fd11016`: `CurrentGames-PRD/`, `NextGames-PRD/`, `NextGames2-PRD/`; read the full doc for each game). The look id is the starting preset from the `aura3d-art-direction` skill; tune from there.

| Game | Look preset | Palette | Camera | Signature frame |
| --- | --- | --- | --- | --- |
| Turbo Drift Circuit | `golden-hour` | vermilion player, cobalt rival, blue-grey road, dusty tan verge, amber sun | speed-scaled chase, look-ahead, no horizon roll | player car in the lower third, rival one length ahead, dust trail through a bend at dusk |
| Aura Clash Arena | `arena-fight` | jade player, magenta rival, amber for danger and ceremony, dark simplified rooftop | full-body side framing with a stable ground line | KO freeze: clean contact silhouette, stage dimmed, in-world `K O` |
| Neon Corridor Strike | `interior-industrial` | charcoal and steel, sodium pools, cyan friendly, red enemy and alarm, green health, amber ammo | first person, weapon lower right | alarm corridor in red with an enemy silhouette clear against it |
| Blockfall Reactor | `neon-arcade` | obsidian cabinet, ion-blue cells, warm-white active piece, orange heat, red overload, gold quad clear | near-orthographic three-quarter front, 10x20 well centred | four-line discharge flashing through the cabinet vents |
| Skyline Runner | `golden-hour` moving to sunrise | Steel Dawn cool, Hanging Grove warm mist, Crown Heights gold | side-on / three-quarter, leads facing direction | runner mid-leap across the longest gap against the sunrise skyline |
| Neon Swarm | `neon-arcade` | near-black floor, white/cyan player, magenta enemies by role, gold pickups, red-orange danger | stable top-down with slight speed lead | burst cascade clearing an encirclement of 300+ drones |
| Aurora Lander | `polar-night` | indigo sky, snow planes, green-violet aurora, warm pad beacons, white probe, amber RCS | restrained three-quarter chase with terrain look-ahead | soft touchdown on a lit pad under the aurora |
| Gravity Post | `space` | navy void, warm station windows, cream route lines, cyan prediction, gold assists, red risk | calm orbital overview, tightens on flybys | capsule curving through a chained assist toward a lit station |
| Courier Rush | `night-city` | warm storefronts, cool wet streets, red tail lamps, cream van, teal navigation | close chase showing van and next junction | van in the rain at a busy junction, parcel visible in the bed |
| Pulse Tunnel | `neon-arcade` | cyan intro, violet build, magenta drop, white/gold finale; dark thin tunnel | behind the rider, tunnel centred | graze through a gate on the drop |
| Mech Hangar | `interior-industrial` (hangar), `arena-fight` (pit) | cold shell, warm inspection lamps; brutalist pit with high value separation | turntable three-quarter; arena framing sized for heavy machines | assembled mech on the turntable under inspection lamps |
| Vault Breakers | `interior-warm` | black lacquer, brushed brass, burgundy lanes, white ball, green bank lights, gold multiball | stable elevated table view | vault door swinging open as multiball releases |
| Bank Shot | `interior-warm` | green cloth, walnut rail, brass lamp, ivory cue ball, smoky room | high three-quarter, tightens in aim | cue contact with the whole table and all six pockets readable |
| Patrol Wing | `golden-hour` | ochre ridges, cloud shadow, cream/red plane, black/orange drones, cyan rings, amber pad | velocity-led chase, stable horizon | plane banking through a ring in the canyon |
| Gallery Shift | `interior-neutral` at night | limestone galleries, warm exhibit pools, cold security light, red only on alarm | third person, occluders readable | thief behind a plinth as a guard's light passes |
| Deep Recovery | `underwater` | near-black blue, warm sub lamps, green-cyan bioluminescence, amber salvage, red breach | chase behind the sub | sonar pulse revealing the wreck in a ring of returns |
| Rooftop Buckets | `night-city` (summer night) | warm sodium court light, deep blue skyline, orange ball, white net, gold bonus ball | behind and above the shooter, rim unobstructed | swish on the gold ball as the buzzer sounds |

### 6.2 Distinct from the 30 live games

Several retired games share a genre or a name with a live game. Each rebuild must read as a different game on the catalog page. Before catalog admission, rename where the table says so and add the new name to `docs/workflows/game-names.md`.

| Retired game | Live game it overlaps | What must differ | Name |
| --- | --- | --- | --- |
| Aura Clash Arena | Iron Crown | graphic-poster rooftop duel and palette, not a best-of-three arena tournament | rename: "Aura Clash" is a retired product name removed from the public site |
| Neon Corridor Strike | Bunker Zero | short authored service-deck run with magazine pressure and line-of-sight enemies, not a six-floor key hunt | keep or rename after the name screen |
| Courier Rush | Gridlock Courier, Glint Courier | rain-night dispatch navigation with visible parcels, not drift-and-coins or a maze | rename: a third "Courier" title confuses the catalog |
| Rooftop Buckets | Aura Hoops 3D | shooting heats against the clock with a gold-ball finale, not dribble-and-defender play | keep |
| Pulse Tunnel | Beat Hopper | tunnel graze runner in four musical sections, not crate hopping to one BPM | keep |
| Skyline Runner | Shadowstep Gauntlet, Cumulus Dash | side-on relay through three named districts with a ghost run | keep |
| Turbo Drift Circuit | Apex Overdrive, Thermal Drift, Craterline GP | open-wheel club-circuit duel against one rival and a best-lap ghost | rename if "Drift" collides with Thermal Drift on the name screen |

---

## 7. Asset and motion production workflow

For each game:

1. Create `assets/idol-spec.json` and, when needed, `assets/motion-spec.json` in the game folder.
2. Run both dry runs first. Record estimated item count and cost in the execution ledger/report.
3. Run the paid batches. Use `--concurrency 4` to `6` for models and up to `8` for motion unless the CLI or fal errors require lower.
4. Inspect every generated GLB before use:

   ```bash
   npx @aura3d/cli@5.7.2 assets inspect <file.glb> --animation --humanoid --skeleton --morphs --license --pbr
   ```

5. Optimize/normalize/admit through the CLI. Rigged output must face `+Z`, be grounded, scaled correctly, and have usable skin data.
6. Retarget motion with `animation generate`/`animation import`; reject clips with limb flips, frozen T-pose, or broken skin. Validate with `assets validate --skin --clips`.
7. Use `createHumanoidAnimator` and the public animation helpers at runtime. Do not copy old private Idol runtime code.
8. Use procedural Aura3D assemblies for abstract shapes, level collision shells, simple architecture, or pieces where silhouette precision matters more than generated detail. Even then, make them multi-part and multi-material.
9. Run route-local:

   ```bash
   npx @aura3d/cli@5.7.2 assets validate --no-placeholders --require-license
   npx @aura3d/cli@5.7.2 assets validate-game
   ```

   Racing/platformer routes also run the applicable `assets certify-game-geometry` command.

10. Four-view review of every generated model (lessons A1 to A3, R6 to R8): look for invented lettering and emblems (Idol invents lettering on unseen backs), faces, atlas shards, stretched scale, noisy normals. Cover or regenerate.
11. Generated PBR is not a look (A11 to A13). Painted bodies are dielectric with a clearcoat; paint, glass, chrome and tyres are separate materials; normal maps stay lossless PNG; never hide sheen by lowering specular or clearcoat.
12. Admit every model the game loads (B9: unadmitted GLBs are not copied into the build and 404 live), and import the route catalogue from `aura3d assets typegen --route apps/<app>` (B10).
13. Build the site early (`pnpm build && pnpm --dir marketing build`) to confirm the model GLBs are copied.

---

## 8. Evidence and acceptance gates

### 8.1 What 10/10 means here

A game is 10/10 when all of these hold on the exact final artifact, on a real GPU:

1. **Art direction:** a panel round of the `aura3d-art-direction` rubric (`references/quality-bar.md`, 12 categories) scores a median of 8 or more with no category below 7, and `aura3d look lint` has no error codes. A self-judgement does not count as a panel round.
2. **Signature frame:** the §6.1 signature frame is captured on a real GPU and reads at catalog-card size (720x450).
3. **Motion:** every actor type and every moving part visibly moves in 50 ms bursts; no T-pose, freeze, foot slide over the meter threshold, pass-through, wrong-scale actor or strobing wheel (§4.2).
4. **Feel:** every contact has a consequence (hit-stop, sound, effect, score or penalty), and `runMotionGate` passes at 60, 120 and 144 Hz.
5. **Whole game:** a full `?autoplay=1` run reaches the results screen and loops, with no broken later stage.
6. **Distinct:** the game passes §6.2 and does not read as a copy of a live game.
7. **Owner checks listed:** feel and 120 Hz smoothness on the owner's display are owner judgements. List them in the report as unverified; do not claim them.

### 8.2 Gates

A game may be called rebuilt only when all applicable gates pass on the exact final artifact:

1. Route builds for production without warnings that hide runtime failure.
2. Unit/simulation tests cover the core rules, deterministic reset, objective, fail/win state, and signature mechanic.
3. Remote browser tests prove keyboard and promised touch input change simulation state and rendered pixels.
4. Replay/autoplay evidence completes or intentionally demonstrates the loop; `?autoplay=1` works.
5. `route-health.json` names renderer path, assets, primitive role/count, fallback, evidence, limits, and blockers honestly.
6. `node tools/game-checks/run.mjs <slug>` passes, or every remaining warning is explicitly justified as non-blocking by the existing checker design.
7. Asset validation passes with no placeholders and complete licences/provenance.
8. Rigged assets pass skin/clip validation.
9. Real-GPU captures at desktop and mobile sizes pass visual review: first frame, active play, escalation/pressure, payoff, outcome, reduced motion, and touch layout. Capture with headless Chrome on the real GPU over loopback CDP (`tools/release/render-gate/cdp-capture.mjs --query "?autoplay=1"`), confirm `WEBGL_debug_renderer_info` reports Apple/Metal, and hold `/tmp/a3d-rea.lock` when other agents share the Mac. Software-GL captures are not real-GPU evidence; say which one you have.
   - Never open a visible browser window. Run one GPU job at a time, batch all GPU checks into one window, and announce the window before starting it.
   - Watch the whole `?autoplay=1` run: a frame about every 3 s through every stage to the results screen, plus 50 ms bursts that show every actor type and moving part moving. 0 console errors.
10. Mobile `390x844` has no clipped quickbar/HUD, no focal occlusion, adequate touch targets, and full-bleed canvas composition.
11. Production `check-deploy` passes.
12. The final screenshots and evidence live under the current `evidence/<game>/` convention: frames at 1280x720 and 390x844 (title, early, key action, mid, results) and card images at 720x450 (1x) and 1440x900 (2x) under `evidence/<game>/screens/final/`, committed with `git add -f` (`screens-tracked` check).
13. Public catalog admission edits `tools/site/games.catalog.json` and regenerates `docs/workflows/game-inventory.json` with `node tools/site/gen-game-inventory.mjs`; never type the game count by hand. Add the public name to `docs/workflows/game-names.md`, then regenerate derived files: `tools/showcase-port-pages/sync.mjs`, `tools/agent-examples/refresh-catalog-digests.mjs`, `tools/site/seo-meta-pass.mjs --check`, and `node tools/site/build-card-images.mjs`. Run `node marketing/scripts/check-site.mjs`.
14. If the site deploy is requested, follow the repository's site-only fast lane (Cloudflare Pages, never Vercel, from a clean worktree, `/evidence/` excluded) only after real-GPU checks; do not perform an npm release or version bump.
15. No visible old names, "port" wording, version text or engine chip; one neutral "Built with Aura3D" link (`names`, `quickbar` checks).

---

## 9. Completion report

At the end, report one compact table with:

- game
- status (`live-ready`, `prototype`, or `blocked`)
- reused historical assets count
- fal-generated models count
- fal-generated motion clips count
- fal spend from the ledger (models, motion, other media)
- art-direction panel median and weakest category
- remote evidence path
- exact blocker if not live-ready

Then a short numbered list of any catalog/deploy actions performed. Do not claim 17/17 live unless the catalog and inventory actually contain 17/17 and every acceptance gate is green.

---

## 10. Execution instruction

Execute this program end to end. Start with the salvage inventory and dry-run generation plan, then parallelize the six lanes. Do not stop after writing specs, restoring assets, generating models, or building only the easiest games. Continue until all 17 are live-ready, or until each remaining game has a concrete, evidence-backed blocker that cannot be resolved within the current engine and asset constraints.


---

# APPENDIX A — AUTOPSY & HANDOVER (rewritten 2026-11-26 15:10Z from on-disk evidence)

**Read this before touching anything.** It replaces the earlier appendix by Devin/SWE-2.1. Every number below was verified against files in this repository on 2026-11-26. Where the earlier version was wrong, the correction is stated. **Status: 0/17 live-ready. No game is catalog-admitted** (`execution-state.json` → `liveReadyCount: 0`).

## A.1 — Executive summary for the next operator

The generated assets exist and most are usable: 627 fal.ai Idol meshes fleet-wide, 626 of them with wired PBR textures. For these 17 games there are 135 generated meshes and 12 HY-Motion rigs carrying 94 clips. The program failed on four counts:

1. Paid heroes were left unused while free-library and older models stayed on screen.
2. Motion covers 12 of 30 rigs, and no clip variants were made.
3. A toolchain that had never run end-to-end broke at every layer.
4. Execution was serial and disorganized.

Do not regenerate meshes. Assemble, finish and prove what exists. Paid generation is halted by the owner (A.5).

## A.2 — Autopsy: exactly what was fucked up

1. **Paid heroes left unused while free assets are on screen.** `tests/reports/retired-17-rebuild/hero-assembly-audit.json` is a static scan of each manifest and of `src/` references. Its per-route list:
   - **mech-hangar:** `quaterniusMech`, `quaterniusRobotEnemy`, `quaterniusRobotEnemyLarge`, `quaterniusFlyingGunDrone`, `quaterniusWallModular` and `quaterniusCubeCrate` are referenced in `src/`. The paid idol parts `mechTorso`, `mechLegs`, `mechArmLeft`, `mechArmRight`, `mechWeapon` and `enemyMech` are in the same manifest, but they are not assembled into the on-screen hero.
   - **turbo-drift-circuit:** the drawn car and track are `carModel` (objaverse `showcaseCleanSportsCar`) and `trackModel`. `turboHeroCarB`, `turboHeroCarC` and `turboPitGantry` are never referenced.
   - **aura-clash-arena:** the arena is `arenaRooftopBuilding` plus `arenaNeonDowntownTextured`, both free. `clashJadeFighterB/C`, `clashMagentaFighterB/C`, `clashBrazierPylon`, `clashCeremonySign` and `clashSpeakerTower` are unused.
   - **skyline-runner:** uses `kenneyPlatformerKitKey`, `kenneyPlatformerKitStar` and `quaterniusCubeCrate`. `skylineDrone`, `skylineHvac`, `skylineLandmark` and `skylineRelayGate` are unused.
   - **neon-swarm:** the three enemy variants `swarmEnemyBulwark`, `swarmEnemyNeedle` and `swarmEnemySplitter` are unused, as are `swarmHeroDroneB/C`.
   - **aurora-lander:** `auroraAstronautA/B` and `auroraLanderB/C` are unused.
   - **gravity-post:** `gravityMailBuoy`, `gravityPlanetProp`, `gravityServiceDrone` and `gravityPostalShipB/C` are unused.
   - **pulse-tunnel:** `pulseGate`, `pulseObstacle`, `pulseBeatPickup`, `pulseTunnelRib` and `pulseRiderCraftB/C` are unused.
   - **rooftop-buckets:** the court, rim and backboard are older `assets/models/*` meshes. `rooftopHoop`, `rooftopCourtProp` and `rooftopSkylineProp` are unused.
   - **gallery-shift:** uses `quaterniusWallModular` and `quaterniusCubeCrate`. `galleryLaserPost` and `gallerySecurityCamera` are unused.
   - **Other unused idol assets:** vault-breakers `vaultPremiumTable` and `vaultFlipperTrim`; courier-rush `courierVanB/C`; deep-recovery `deepSubmersibleB/C`.
   - Unused B/C candidates are expected after curation. Unused set pieces and enemies are the real defect.
2. **Motion was run for only 12 of 30 rigged humanoids, with no variants.** The earlier appendix said HY-Motion was never run. That is false.
   - `generation-upgrade-inventory.json` and the per-route `.aura3d/fal/ledger.jsonl` show `fal-ai/hunyuan-motion` clips for 12 rigs on 2026-11-25.
   - Those clips produced 11 `*.animated.glb` in `apps/*/assets/motion/` and 1 in `examples/neon-corridor-strike/assets/motion/`.
   - The other 18 rigs have no clips. These are every B/C candidate rig: clashJadeFighterB/C, clashMagentaFighterB/C, corridorWardenAB/AC/BA/BB, skylineRunnerB/C, auroraAstronautB, courierRunnerB, mechPilotB, galleryGuardB, galleryThiefB, deepDiverB, rooftopDefenderB and rooftopShooterB.
   - The 2–3 variants per frequent action that §2.5.3 requires were never made.
   - Some routes animate the A rig through procedural fallbacks, which is why characters look dead in frames.
3. **Candidates were generated but never curated.** The earlier claim that turbo-drift has one candidate is false: `assets/idol/` holds `turboHeroCarA/B/C` and `turboRivalCarA/B`. The defect is that nobody compared candidates on real frames under the game's look. The A variant was wired by default.
4. **The asset toolchain had never worked end-to-end, and days went to fixing it one layer at a time.** All seven bugs below are fixed and recorded in the ledger. Do not revert any of them.
   - (a) **Digest format mismatch.** The optimizer wrote `sha256:` and the runtime accepted only `sha256-`, so every derived asset failed validation silently. Ledger key: `derivedDigestFix`.
   - (b) **KTX2 transcode byte size.** `etc2-rgb8unorm` was mapped to the 16-byte ETC2 RGBA enum instead of the 8-byte ETC1 enum. Ledger key: `ktx2RootCauseFix`.
   - (c) **Dev-server meshopt decoder path.** The server looked in `vendor/decoders/` but the files are in `vendor/`. Ledger key: `decoderMappingFix`.
   - (d) **Typegen dropped animation metadata.** skyline-runner crashed with "hero rig missing embedded clip idle". Ledger key: `typegenAnimationsFix`.
   - (e) **Blender 5.x removed the METAL bake enum.** Fixed with an emission-wiring workaround and a `use_nodes` guard. Ledger keys: `bakeFix`, `reoptLaneStatus`.
   - (f) **Remesh/bake lanes missed `--from-generated`.** Idol assets never got remesh/AO staging. Ledger key: `remeshFix`.
   - (g) **CLI validate crashed** on routes whose assets lacked `derived` blocks. Ledger key: `cliValidationFix`.
5. **Evidence-harness churn wasted paid remote runs.**
   - Capture-mode apps do not run real-time RAF, so input probes measured static scenes. Fixed by stepping frames during key holds (`steppedInputHarnessFix`).
   - Self-heal navigation destroyed pages mid-test. Fixed with `?heal=0`.
   - Probes measured games that were already in a terminal state. Fixed by calling reset and begin before probes.
   - The fixes are verified at `tests/browser/retired17-gameplay-evidence.spec.ts` lines 67, 262–266 and 275–320.
6. **Asset bytes blew past budget.**
   - Optimizer profiles defaulted props and NPCs to hero UASTC-2048. This produced 92 derived GLBs of 5 MB or more fleet-wide (`assetBudgetCrunch`).
   - courier-rush shipped a 127 MB derived payload, and its boot stalls truthfully with `AURA_READY_STALLED`.
   - On disk today, `apps/showcase-courier-rush/public/aura-assets/*.glb` totals 276 MB and patrol-wing 108 MB, including stale hashed copies. 22 GLBs of 5 MB or more remain in those two routes.
7. **Serial execution until the owner ordered swarms.** Most of the program ran one job at a time. Parallel shards were adopted only after the owner intervened at 10:27Z on 2026-11-26 (`continuation1245`).
8. **Quality was judged from 360p SwiftShader thumbnails.** CI frames are small and software-rendered without AA. They were shown without that caveat. Final judgement needs 720p+ real-GPU captures after assembly, bake and lighting.
9. **Fragile chain management.**
   - Auto-chain shell wrappers died silently.
   - Duplicate and stalled ACR runs piled up.
   - A 30-minute ceiling lost artifacts mid-suite. It is now 3600 s. Ledger keys: `chainFragility`, `chainPolicy`.
10. **Spend was misreported, and spend continued after the halt.**
    - The early status figure of $453 double-counted step and total fields.
    - The audited truth from `.idol.json` per-step sums is **$227.15 for 627 meshes fleet-wide (42 games)**. Of that, **$47.87 for 126 meshes** belongs to the 16 retired games under `apps/`, and **$51.45 for 135 meshes** once `examples/neon-corridor-strike` is included ($3.58, 9 meshes).
    - The per-route fal ledgers for the 17 games record **$61.81** in total: images $24.65, Idol $30.20, HY-Motion $6.96. HY-Motion is ledger-only and not in the idol audit.
    - **Six HY-Motion submits for skyline-runner landed at 2026-11-26T14:56:48Z, after the owner's halt:** run, sprint2, glide, idle2, stumble2 and doubleJump, $0.48 in total. The run exited 1 with no outputs. Whether fal billed them is unverified.
    - Audit data: `tests/reports/retired-17-rebuild/fal-spend-audit.json`. Reproduce it with `node tests/reports/retired-17-rebuild/fal-spend-audit.js --check`. The earlier appendix cited a `.js` that did not exist; it exists now.
11. **The handover claimed six swarm agents that did not exist.** None of `reopt-shepherd-report.json`, `game-logic-fixes.json`, `admission-gate-matrix.json` or `lookdev-unblock-report.json` was ever written. Only `evidence-matrix-report.json` exists.

## A.3 — Asset inventory: what exists right now

**Fleet:** 627 idol meshes across 42 games. 626 are textured; the exception is in serpentine-sky-run. Typical cost is $0.37 per prop and $0.42 per rigged humanoid. The top spenders are live games:

| Game | Spend | Meshes |
| --- | --- | --- |
| iron-crown | $16.34 | 43 |
| slingshot-siege | $12.95 | 35 |
| cross-hop | $12.58 | 34 |
| saltwind-highway | $11.65 | 41 |
| teleoperator | $11.35 | 30 |

**The 17 games** (idol audit; all textured):

| Game | Meshes | $ | Game | Meshes | $ |
| --- | --- | --- | --- | --- | --- |
| turbo-drift-circuit | 8 | 2.96 | pulse-tunnel | 8 | 2.96 |
| aura-clash-arena | 9 | 3.63 | mech-hangar | 9 | 3.43 |
| neon-corridor-strike (examples/) | 9 | 3.58 | vault-breakers | 6 | 2.22 |
| blockfall-reactor | 5 | 1.85 | bank-shot | 5 | 1.85 |
| skyline-runner | 7 | 2.74 | patrol-wing | 8 | 2.96 |
| neon-swarm | 8 | 2.96 | gallery-shift | 11 | 4.27 |
| aurora-lander | 8 | 3.06 | deep-recovery | 9 | 3.43 |
| gravity-post | 7 | 2.59 | rooftop-buckets | 8 | 3.16 |
| courier-rush | 10 | 3.80 | **total** | **135** | **51.45** |

- **Rigged humanoids:** 30. 12 have HY-Motion output (94 clips in total) and 18 have none (A.2 #2).
- **Animated GLBs:** clashJadeFighterA, clashMagentaFighterA, auroraAstronautA, courierRunnerA, deepDiverA, galleryGuardA, galleryThiefA, mechPilotA, rooftopDefenderA, rooftopShooterA and skylineRunnerA (all `apps/*/assets/motion/`), plus corridorWardenAA (`examples/neon-corridor-strike/assets/motion/`). Run `assets inspect --animation` on each before assuming a clip gap.
- **Free-library content:** quaternius, kenney, objaverse and older `assets/models/*` meshes. They are fine as props. Hero-role uses are listed in A.2 #1.
- **Reopt** (`tests/reports/retired-17-rebuild/reopt-batch/lane-*.jsonl`): all four lanes finished at about 05:25 local and nothing is running. Of 117 unique assets, **79 are ok and 38 failed. All 38 failures are the truthful `--from-generated` sliver pre-check**, which fails when more than 15% of triangles have a minimum angle under 10°. The failures are mostly props, signs and set pieces such as clashBrazierPylon, vaultPremiumTable, rooftopHoop and pulseGate. Some ok rows still fail G1 tris, for example turboWheel and skylineLandmark.
- **Probes:** 145 of 145 hash-bound rendered probes across all 17 routes (`probeProgramComplete`). They bind SOURCE hashes, so derived-only re-optimization does not invalidate them.
- **Evidence** (`evidence-matrix-report.json`, 14:54Z): 6 games green (aura-clash, blockfall, neon-swarm, deep-recovery, rooftop-buckets, neon-corridor) and 11 in flight. Failure classes so far are harness 7, platform 2, game-logic 9 and asset-bytes 7.
  - Wave `matrix1-20261126T143322Z` is running. gameplay-e and smoke-e have passed. Gameplay a–d and smoke a–d were still running at 15:00Z.
  - All of this is SwiftShader diagnostic evidence collected while bytes are still changing. None of it is final.
- **Art direction:** one JSON per route at `apps/<route>/assets/art-direction/<id>.json`, assigned to model assets (`artDirectionComplete`). The repo doc is `docs/agents/art-direction.md`. No top-level art-direction Markdown folder exists; the earlier appendix cited one in error.

## A.4 — What is missing to make these games 10/10 (ordered by visual impact)

1. **Assemble the paid heroes ($0).** Work from the A.2 #1 list. Swap every free-library model that holds a hero, vehicle, fighter, enemy or set-piece role for the idol asset. Choose among A/B/C candidates on a real frame under the game's look. For mech-hangar, assemble torso, legs, arms and weapon on the turntable with measured sockets.
2. **Motion for dead characters.** Two paths exist:
   - **Zero-cost path (default):** use the 94 existing clips. Retarget across rigs with matching skeletons using `tools/retired17/retarget-motion-set.mjs` and `complete-motion.mjs`, then admit them with `admit-motion-rigs.mjs`. Drive them through `createHumanoidAnimator`. Make variants with `window` trims and time offsets of existing clips. Choose clips by pose (M19).
   - **Owner-decision spend path:** only after explicit owner approval in writing:
     1. rename the key back (A.5);
     2. run `animation generate --spec … --dry-run --json` per rig and record the estimate (about $0.08 per clip);
     3. pilot one rig and review it on a real frame;
     4. get owner sign-off;
     5. run the batch for the 18 rigs plus variants.
   - Never spend silently.
3. **Baked AO and correct materials.** Resolve the 38 sliver failures by re-exporting from the generator source (`.aura3d/fal/<game>/<key>/`), or by a documented alternate decimation path. Never bypass the pre-check. Re-run the G1-failing ok rows with the correct role profile. Confirm the derived render shows grounded shading.
4. **Lighting and post per game.** Implement the key, fill and rim lights, `shadow.softness` and `shadow.fit`, bloom and grade from each route's `assets/art-direction/*.json` and the §6.1 look row. Most routes still run near-default lighting.
5. **Camera and composition.** Make one pass per game against the §6.1 camera and signature frame.
6. **Real-GPU proof captures.** Use 720p+ frames from headless Chrome on the Mac GPU via `tools/release/render-gate/cdp-capture.mjs`. Confirm Apple/Metal through `WEBGL_debug_renderer_info` and hold `/tmp/a3d-rea.lock`. G9 lookdev captures (`apps/asset-lookdev/capture.mjs`, which exits 2 on SwiftShader) also need this path or the macOS GitHub workflow `asset-lookdev.yml` (`lookdevDecision20261126`, `g9Refinement`).
7. **Boot budgets.** Bring courier-rush and patrol-wing derived bytes within profile budgets, and prune stale hashed copies that no manifest references.
8. **Per-game logic defects.**
   - patrol-wing firing has no visual.
   - gallery-shift autoplay was reported fixed with an A* navigator; verify it.
   - Work the remaining failures from `evidence-matrix-report.json` (9 game-logic, 7 asset-bytes).
9. **Admission gates G1–G11 per asset.** Known state: G1 and G7 fail on budget, G3 fails on missing baked occlusion, G9 has no look-dev records, and G10 is done (`admissionGateAnalysis`). 38 external-family assets still need truthful researched download URLs (`provenanceRepairApplied`). Build the matrix at `admission-gate-matrix.json`.
10. **The endgame chain**, in order:
    1. final evidence matrix on stable bytes;
    2. route-health and `node tools/game-checks/run.mjs <slug>`;
    3. `check-deploy --release`;
    4. real-GPU final captures into `evidence/<game>/screens/final/`;
    5. catalog admission (§8.2.13);
    6. site deploy through the fast lane.

## A.5 — Operational handover (how to run everything)

**Read first:** `tests/reports/retired-17-rebuild/execution-state.json`, the ledger. Key entries:
- Handover state: `handover20261126` (written 15:05Z: in-flight wave, reopt final state, post-halt spend) and `ownerDirectives`.
- Reopt and bake: `reoptLaneBlockers`, `reoptLaneStatus`, `continuation1245`, `bakeFix`, `remeshFix`.
- Motion: `generationUpgrade`.
- Art direction: `artDirectionComplete`.
- Platform fixes: `ktx2RootCauseFix`, `derivedDigestFix`, `decoderMappingFix`, `typegenAnimationsFix`, `cliValidationFix`, `steppedInputHarnessFix`.
- Chains: `chainFragility`, `chainPolicy`.
- Budget and admission: `assetBudgetCrunch`, `admissionGateAnalysis`, `lookdevDecision20261126`, `g9Refinement`.
- Probes and provenance: `probeProgramComplete`, `provenanceRepairApplied`.

**Swarm state:** the six agents named in the earlier appendix do not exist. The current swarm is listed in `handover20261126.swarm`, which is updated by the lead. The ownership split:

| Agent | Owns | Report |
| --- | --- | --- |
| `infra` | reopt and sliver remediation, byte budgets, typegen, real-GPU capture path | `reopt-shepherd-report.json`, `lookdev-unblock-report.json` |
| `lane-l1` … `lane-l6` | route folders of PRD §5 lanes | `lanes/<lane>.json` |
| `admission` | G1–G11 matrix, external provenance | `admission-gate-matrix.json` |
| lead | remote ACR launches, ledger, Appendix A, endgame, catalog | `execution-state.json` |

All reports live in `tests/reports/retired-17-rebuild/`.

**fal.ai key:** disabled at `~/.config/auraone/fal.env.DISABLED-BY-OWNER-ORDER`. `FAL_KEY` is unset, and there is no `~/.config/aura3d/fal.env`. To re-enable, rename the file back to `fal.env`. **Do not re-enable without explicit owner approval.** Never print, commit or paste key contents.

**Invocations:**
- **Remote evidence** (never local Playwright or Docker): use `tools/remote-acr/run.sh` through the wrappers. Read each wrapper before using it.
  - `tools/retired17/run-gameplay-parallel.sh` runs sanctioned parallel shards.
  - `run-remote-gameplay-shard.sh` and `run-remote-smoke-shard.sh` take shard ids a–e. Neon corridor is shard e and includes both `apps/showcase-neon-corridor-strike` and `examples/neon-corridor-strike`.
  - The ACR timeout is 3600 s. Launcher logs go to `evidence-launchers/<suffix>/`, and results to `tests/reports/remote-acr/<run>/summary.json`.
- **Reopt lanes:** `node tools/retired17/reoptimize-lanes.mjs <lane 0-3> 4 --execute`. Logs go to `/tmp/reopt-lane-*.log` and rows to `reopt-batch/lane-*.jsonl`.
- **Single-asset reopt:** `CI=true npx tsx --tsconfig tsconfig.base.json tools/asset-optimize/index.ts --ids <id> --manifest <app-dir> --profile <profile> --allow-local-small --from-generated --blender /opt/homebrew/bin/blender --report <out.json>`.
- **Release validation per route:** `npx tsx --tsconfig tsconfig.base.json packages/aura3d-cli/src/cli.ts assets validate --release`, run from the route dir. `tools/retired17/validate-assets-all.mjs` runs the fleet loop.
- **Motion:** `tools/retired17/retarget-motion-set.mjs`, `complete-motion.mjs`, `admit-motion-rigs.mjs` and `launch-motion.mjs`. Paid generation stays gated. `inventory-generation-upgrade.mjs` is read-only and refreshes `generation-upgrade-inventory.json`.
- **Bake and capture:** `tools/retired17/blender_bake_ao.py`, `add-neutral-occlusion.mjs` and `capture-real-gpu-matrix.mjs`.
- **Audits:**
  - `tools/retired17/generated-usage-audit.mjs` checks which generated assets are referenced.
  - `audit-dist-assets.mjs` checks dist bytes.
  - `node tests/reports/retired-17-rebuild/fal-spend-audit.js --check` checks spend.
- **Provenance repair** (idempotent): `node tools/retired17/repair-provenance.mjs`. 227 assets are done. 38 external assets still need truthful URLs; never fabricate them.
- **After any manifest change:** regenerate route typegen with `aura3d assets typegen --route <route>`, then typecheck the route.
- **Per-game checks:** `node tools/game-checks/run.mjs <slug>` accepts only games already `live` in `docs/workflows/game-inventory.json`, so it throws `unknown game(s)` for every retired slug until admission. Before admission, run `node tools/retired17/game-checks-candidate.mjs <slug>|--all [--json]`. It runs the same unmodified `GAME_CHECKS` against the route folder. `screens-tracked` clears only at admission. The 15:15Z baseline is at `tests/reports/retired-17-rebuild/game-checks-candidate-baseline.json`: 70 errors. Every game lacks the `art/direction.audit.json`; aura-clash also has legacy 5.0 subpaths and 19 unadmitted refs.

**Traps the next operator must not fall into:**
- Never weaken admission or quality gates to make things pass. Gates that fail are telling the truth, and the sliver pre-check is one of them.
- Never fabricate provenance, textures, motion, evidence or download URLs.
- Never make a paid fal call, rename the key file, or export `FAL_KEY` without owner approval. The 14:56Z skyline submits are the example not to repeat.
- Do not run final evidence while asset bytes are still changing. Wait for reopt, regenerate typegen, then run the final matrix.
- SwiftShader 360p frames are diagnostic. Final proof is real-GPU 720p+, and you must say which kind you have.
- Check and clear stale `locks/strict-gameplay*` before launching shards. ACR runs that are silent for more than 30 minutes are dead; inventory them before relaunching so you do not pay twice.
- Never run root-level `assets add/validate/typegen` while route work is open, because it rewrites the shared catalog.
- These fixes are load-bearing and must not be reverted: `?heal=0`, stepped-input frames, reset+begin before probes, the Blender 5.2.1 emission and `use_nodes` workarounds, the KTX2 ETC1 mapping, and the dash-form digest normalization.
- `examples/neon-corridor-strike` is the source route, with manifest, assets and tests. `apps/showcase-neon-corridor-strike` is its production wrapper.

**Definition of done per game:**
1. Boots clean in desktop and mobile remote evidence.
2. Input probes pass on real gameplay state.
3. The results loop is proven.
4. All assets pass G1–G11, or carry truthful documented exceptions.
5. G9 lookdev is approved.
6. Real-GPU 720p captures are reviewed.
7. Route-health and game-checks are green.
8. `check-deploy --release` is green.
9. The game is catalog-admitted.

Only then does it count. **Current count: 0/17.**

## A.6 — What the owner is owed

About five days of session time went disproportionately to toolchain repair and evidence churn instead of assembled quality. The money spent is small per asset: $51.45 in meshes and about $62 in total ledger spend for these 17 games. The waste was mainly organizational:
- heroes that were paid for and never wired in;
- 18 rigs left without motion;
- remote runs repeated because of harness bugs;
- a handover that reported agents and reports that did not exist;
- $0.48 of motion submitted after the halt.

The engine and pipeline now work. What remains is mechanical work on a clear critical path: assembly, motion from existing clips, bake, lighting, camera and real-GPU proof. Every lane can be picked up from the ledger and this appendix without rediscovery.

## A.7 — Status after the swarm round (verified 2026-11-27T02:55Z)

This section records what the swarm round changed. A.1–A.6 above describe the state when it started; where they disagree with this section, this section is current. **Still 0/17 live-ready.**

**What is now proven for all 17 routes, on disk:**

| Gate (§8.1) | State | Evidence |
| --- | --- | --- |
| Signature frame on a real GPU | Captured for all 17 (ANGLE Metal, Apple M4 Max) | `evidence/<game>/screens/final/signature/`, `final-evidence.json` |
| 50 ms motion bursts (§8.1.3) | 7/7 pairs moving on all 17, threshold 0.2 unchanged | `final-evidence.json` → `desktop.burst` |
| `runMotionGate` at 60/120/144 Hz (§8.1.4) | Passes on all 17, plus a wall-time distance check (same ground per real second at every rate) | `tests/unit/retired17/motion-gate-<slug>.test.ts`, helpers in `motion-gate-helpers.ts` |
| Full autoplay run reaches results (§8.1.5) | All 17, desktop and 390 px mobile; gallery-shift now wins instead of being caught | `final-evidence.json` → `results` |
| Distinct, no IP problem (§6.2, §1.7) | Turbo's "Mario kart circuit" track replaced by an original procedural circuit; no brand term left in turbo's assets | `apps/showcase-turbo-drift-circuit/src/circuit.ts`, `assets/retired/trackModel-2026-11-26/README.md` |
| Art panel round (§8.1.1) | **Not run.** Needs at least 2 named, non-self scorers | — |
| G1–G11 admission | **0/118 gated GLBs pass all gates**; G9 unrun everywhere | `tests/reports/retired-17-rebuild/admission-gate-matrix.json` (label `final`) |
| Owner feel and 120 Hz (§8.1.7) | Unverified; owner checks | — |

`tests/unit/retired17/` runs 158/158. Results times on the committed captures: blockfall 35.0 s, pulse 89.3, aura-clash 33.1, aurora 55.5, patrol 115.1, deep 261.5, rooftop 68.4, vault 66.4, swarm 159.3, gravity 7.1, mech 18.2, bank 51.6, skyline 10.3, courier 64.0, gallery 94.3, corridor 54.3, turbo 7.7.

**Defect classes found and fixed this round (each with a test):**
- **Physics tied to display rate:** bank-shot and vault-breakers ran one physics step per displayed frame (2x fast at 120 Hz, 2.4x at 144 Hz); turbo's per-call corrections slowed it on fast displays. Fixed with fixed-step clocks and blended drawing. The plain motion gate could not see this; the wall-time check was added for it.
- **No interpolation (M1):** aurora-lander, patrol-wing, gravity-post, rooftop-buckets' ball, blockfall's falling piece.
- **Still scenes during play:** deep-recovery, patrol-wing (landing pause), mech-hangar, aura-clash, vault-breakers, rooftop-buckets, bank-shot. Fixed with state-driven motion, never by re-timing the burst or loosening the threshold.
- **Autopilots that broke the game:** neon-corridor won in 1 s (aim through walls), aura-clash rushed a 7 s round, neon-swarm died before its 300-drone finale, gallery-shift was always caught, rooftop released on the re-spot frame, bank-shot struck in one frame.
- **World and drawing disagreeing:** deep-recovery's sub flew 50 m below the visible seabed; courier's van floated nose-down; skyline's jump clip doubled the sim's rise (runner left the frame); rooftop's ball was drawn at 0.24x its real size.
- **Signature predicates that fired on the wrong frame:** aura-clash (before the title rose), deep-recovery (opening pose).
- **Other:** courier's 404 sound id (fleet test `sfx-pack-ids.test.ts`), the remote dev server resolving CSS font URLs against the page (`tests/browser/example-dev-server.ts`), aura-clash's meter (shown as 1530%).

**Still open, and why:**
1. **Art panel and G9 (owner decision).** No self-judgement counts. Choose human scorers, or approve the paid external judge (`aura3d look judge --judge prism`).
2. **Generated-asset defects (owner decision on spend).** Many frames still show shattered or flat generated meshes: deep-recovery's wrecks, aura-clash's arch and screens, neon-swarm's ship and capsule drones, blockfall's cabinet props, mech-hangar's gantry, turbo's car bodies (and the rim artefact). The six committed sources that fail the sliver gate (A.3) cannot be re-derived cleanly. Fixing these needs paid re-generation or procedural replacement per asset.
3. **Render defects not yet traced:** aura-clash's pink emissive sign draws over nearer geometry (the winner's head); courier-rush's chase camera runs into a canopy light at about 22.5 s; courier-rush's draw count peaks at 160.
4. **Accepted limitations:** the vault balls are small at card size; turbo's 3-lap race ends at about 5.3 s, so its early and mid frames are identical.
5. **Not done:** catalog admission (renames "Parapet Duel" and "Rain Relay Dispatch"), `check-deploy --release`, the site deploy (it also ships the KTX2 worker fix), and committing the routes and evidence. Nothing is committed; the routes are untracked.

Per-fix detail for every item above is in `execution-state.json` → `handover20261126.findings`.

## A.8 — Completion report (PRD §9, 2026-11-27T03:55Z)

All 17 are live on the catalog (deploy `1a48aa0e`, aura3d.auraone.ai, 48 live games). None is PRD §8.1 10/10: the art-panel round has not run, so every row is `prototype` against §8.1 even though it is public. Spend is the idol audit (`fal-spend-audit.json`, models only); HY-Motion is ledger-only ($6.96 across the 17, A.2). Evidence is `evidence/<slug>/screens/final/` (real GPU, ANGLE Metal, Apple M4 Max).

| Game | Slug | Status | Reused models | fal models | fal clips | Model spend | Panel median / weakest | Evidence | Blocker to 10/10 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Turbo Drift Circuit | `turbo-drift-circuit` | prototype (live) | 0 | 12 | 0 | $2.96 | not scored | `evidence/turbo-drift-circuit/screens/final/` | §8.1.1 panel round not run (needs ≥2 non-self scorers); G9 look-dev records missing; Original procedural circuit replaced the IP-blocked track |
| Parapet Duel | `aura-clash-arena` | prototype (live) | 0 | 8 | 48 | $3.63 | not scored | `evidence/aura-clash-arena/screens/final/` | §8.1.1 panel round not run (needs ≥2 non-self scorers); G9 look-dev records missing; Pink emissive sign draws over the winner's head |
| Neon Corridor Strike | `neon-corridor-strike` | prototype (live) | 1 | 4 | 7 | $3.58 | not scored | `evidence/neon-corridor-strike/screens/final/` | §8.1.1 panel round not run (needs ≥2 non-self scorers); G9 look-dev records missing |
| Blockfall Reactor | `blockfall-reactor` | prototype (live) | 2 | 5 | 0 | $1.85 | not scored | `evidence/blockfall-reactor/screens/final/` | §8.1.1 panel round not run (needs ≥2 non-self scorers); G9 look-dev records missing; Shattered cabinet props |
| Skyline Runner | `skyline-runner` | prototype (live) | 0 | 5 | 11 | $2.74 | not scored | `evidence/skyline-runner/screens/final/` | §8.1.1 panel round not run (needs ≥2 non-self scorers); G9 look-dev records missing; HVAC and gate post overlap the runner mid-run |
| Neon Swarm | `neon-swarm` | prototype (live) | 1 | 8 | 0 | $2.96 | not scored | `evidence/neon-swarm/screens/final/` | §8.1.1 panel round not run (needs ≥2 non-self scorers); G9 look-dev records missing; Capsule drones; shattered ship mesh |
| Aurora Lander | `aurora-lander` | prototype (live) | 0 | 8 | 9 | $3.06 | not scored | `evidence/aurora-lander/screens/final/` | §8.1.1 panel round not run (needs ≥2 non-self scorers); G9 look-dev records missing; Lander rests behind the pad; flat aurora bands |
| Gravity Post | `gravity-post` | prototype (live) | 1 | 7 | 0 | $2.59 | not scored | `evidence/gravity-post/screens/final/` | §8.1.1 panel round not run (needs ≥2 non-self scorers); G9 look-dev records missing; Capsule and assist curve unreadable in the signature |
| Rain Relay Dispatch | `courier-rush` | prototype (live) | 0 | 4 | 5 | $3.80 | not scored | `evidence/courier-rush/screens/final/` | §8.1.1 panel round not run (needs ≥2 non-self scorers); G9 look-dev records missing; Camera runs into a canopy light at ~22.5 s; draw peak 160 |
| Pulse Tunnel | `pulse-tunnel` | prototype (live) | 3 | 8 | 0 | $2.96 | not scored | `evidence/pulse-tunnel/screens/final/` | §8.1.1 panel round not run (needs ≥2 non-self scorers); G9 look-dev records missing; Ship clips the right rib |
| Mech Hangar | `mech-hangar` | prototype (live) | 7 | 8 | 4 | $3.43 | not scored | `evidence/mech-hangar/screens/final/` | §8.1.1 panel round not run (needs ≥2 non-self scorers); G9 look-dev records missing; Shattered gantry; grey-box lamp heads |
| Vault Breakers | `vault-breakers` | prototype (live) | 4 | 6 | 0 | $2.22 | not scored | `evidence/vault-breakers/screens/final/` | §8.1.1 panel round not run (needs ≥2 non-self scorers); G9 look-dev records missing; Balls small at card size |
| Bank Shot | `bank-shot` | prototype (live) | 18 | 5 | 0 | $1.85 | not scored | `evidence/bank-shot/screens/final/` | §8.1.1 panel round not run (needs ≥2 non-self scorers); G9 look-dev records missing; Primitive lamp shades; bare room |
| Patrol Wing | `patrol-wing` | prototype (live) | 4 | 8 | 0 | $2.96 | not scored | `evidence/patrol-wing/screens/final/` | §8.1.1 panel round not run (needs ≥2 non-self scorers); G9 look-dev records missing; Floating untextured cylinders; no canyon |
| Gallery Shift | `gallery-shift` | prototype (live) | 2 | 9 | 17 | $4.27 | not scored | `evidence/gallery-shift/screens/final/` | §8.1.1 panel round not run (needs ≥2 non-self scorers); G9 look-dev records missing; Plain grey walls and flat paintings |
| Deep Recovery | `deep-recovery` | prototype (live) | 5 | 8 | 6 | $3.43 | not scored | `evidence/deep-recovery/screens/final/` | §8.1.1 panel round not run (needs ≥2 non-self scorers); G9 look-dev records missing; Shattered wreck meshes; flat terrace boxes |
| Rooftop Buckets | `rooftop-buckets` | prototype (live) | 3 | 4 | 13 | $3.16 | not scored | `evidence/rooftop-buckets/screens/final/` | §8.1.1 panel round not run (needs ≥2 non-self scorers); G9 look-dev records missing; Box skyline; capsule crowd; grey court |

Catalog and deploy actions:
1. Added the 17 to `tools/site/games.catalog.json` and `showcaseRoutes`, removed them from `retiredPrototypeRoutes` and from the retirement 301s in `marketing/public/_redirects`.
2. Renamed per §6.2: Parapet Duel (`/apps/parapet-duel/`) and Rain Relay Dispatch (`/apps/rain-relay-dispatch/`); rows added to `docs/workflows/game-names.md`.
3. Regenerated `game-inventory.json` (48 live), the gallery and 48 guides, card images, social cards, SEO heads, `llms*.txt` and catalog digests; `check-site`, `check-game-count`, `seo-meta-pass --check` and `verify-asset-urls` pass.
4. Built the engine and the marketing site; real-GPU check of the built dist (index plus the 17 routes, `?autoplay=1`): 0 exceptions, 0 failed requests, 0 console errors, all moving.
5. Deployed Cloudflare Pages preview `1d3872ce`, verified, then production `1a48aa0e`; all 1,397 asset URLs resolve on aura3d.auraone.ai.
6. Committed `8592c1148` on `main` (3,613 files; large binaries in LFS). **Push blocked:** GitHub returns "This repository exceeded its LFS budget" for 381 LFS objects (805 MB). The org owner must raise the LFS budget, then run `git push origin main`.

**`check-deploy --release` (run per route from its folder, 2026-11-27T03:45Z): 0/17 pass.** Every route blocks on primary models graded `candidate`; promoting them needs `assets admit --quality release`, which requires G1–G11 including the G9 look-dev review (non-self scorers). Secondary failures: synthesized SFX without an admission allowlist entry (bank-shot, courier-rush, deep-recovery, neon-swarm), untextured G3 models (bank-shot 36, mech-hangar 12, patrol-wing 8, vault-breakers 5, blockfall-reactor 4), skin stretch past 1.6x on the rigs (aurora, courier, deep, gallery, rooftop, skyline) and aura-clash SFX missing C-25 loudness fields. Per-route counts: `tests/reports/retired-17-rebuild/check-deploy-release.json`. So by the PRD definition `liveReadyCount` stays 0 even though the 17 are public.

**Acceptance re-checks (2026-11-27T04:05Z):** `hero-assembly-audit.json` regenerated from current manifests and src: 0 free-library assets in a hero, vehicle, fighter, character or enemy role referenced by game code; every hero role is an idol asset. `assets validate --skin --clips` passes for neon-corridor-strike, skyline-runner, aurora-lander, courier-rush, mech-hangar, gallery-shift and deep-recovery. It fails for rooftop-buckets (`rooftopDefenderA`, 1 thin triangle that flaps when posed, mounted at `src/scene.ts:446`) and aura-clash (`auraClashPlayerRig`/`auraClashRivalRig`, unreferenced by game src but kept because `tests/browser/animation-studio-preview-harness.ts` loads the rig file). Both need the rig mesh re-exported, an asset-level fix.

Owner-only checks (unverified): game feel, and 120 Hz smoothness on the owner's display.
