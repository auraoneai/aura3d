# Game Portfolio Consolidation

**Status:** consolidated historical record
**Date:** 2026-11-25
**Supersedes:** `CurrentGames-PRD.md`, `NextGames-PRD.md`, `NextGames2-PRD.md`, their child PRD directories, and `docs/workflows/crayon-game-reverse-engineering.md`

This file preserves what those game-planning documents were, what they proposed, what was built, and how the work consolidated into the current game roster. It is **not** an active build specification and it does not revive any retired route.

Current truth lives in:

| Need | Active source |
| --- | --- |
| Current live games and verification state | [`game-inventory.json`](./game-inventory.json), generated from `tools/site/games.catalog.json` |
| Public names, renamed-port mapping, and URLs | [`game-names.md`](./game-names.md), `tools/showcase-port-pages/names.json` |
| Repeatable conversion loop for future games | [`game-conversion-playbook.md`](./game-conversion-playbook.md) |
| Historical engine parity gap register (4.x) | [`threejs-parity-gaps.md`](../archive/workflows/threejs-parity-gaps.md) |

## 1. Consolidated outcome

| Program | Planned games | Implementation outcome | Current disposition |
| --- | ---: | --- | --- |
| August 2026 portfolio: Current Games | 5 | Built; machine-complete in the historical ledgers | No same-named route remains in the current tree |
| August 2026 portfolio: Next Games | 7 | Built; machine-complete in the historical ledgers | No same-named route remains in the current tree |
| August 2026 portfolio: Next Games 2 | 6 | Built; machine-complete in the historical ledgers | No same-named route remains in the current tree |
| Crayon reverse-engineering program | 11 | Built and shipped under new names | 11/11 live and `replay-verified` |

Important status distinction: the August ledgers used **machine-complete** to mean tests, builds, assets, route-health, and generated evidence passed. They still said promotion was blocked on independent exact-artifact review. Machine-complete therefore does **not** mean final public-quality approval.

## 2. Superseded source documents

| Historical source | Contents | Consolidation result |
| --- | --- | --- |
| `CurrentGames-PRD.md` and `CurrentGames-PRD/*.md` | Redesign requirements for five existing showcase games | Compressed into §3.1 |
| `NextGames-PRD.md` and `NextGames-PRD/*.md` | Seven-game breadth portfolio | Compressed into §3.2 |
| `NextGames2-PRD.md` and `NextGames2-PRD/*.md` | Six-game physical-fantasy portfolio | Compressed into §3.3 |
| `docs/workflows/crayon-game-reverse-engineering.md` | Crayon capture method, legal boundaries, parity gate, and eleven port plans | Compressed into §4; active future-work guidance moved to the playbook/parity docs |

The three August portfolio files and their child PRD directories were already absent from the current tree before this consolidation. Their last broad historical state can be inspected around commit `54fd11016`; this file is the maintained summary. The Crayon runbook was still present and is removed as part of this consolidation. All superseded files remain recoverable from git history.

## 3. August 2026 eighteen-game portfolio

### Shared intent

The August program tried to make the showcase read as a set of distinct, screenshot-worthy arcade experiences rather than technology demos. Common rules across the three portfolio documents were:

- the opening frame had to sell the fantasy and show the objective;
- every title needed a distinct camera, palette, silhouette, core verb, and signature frame;
- primary characters, vehicles, props, and environments had to be typed/provenance-tracked assets;
- gameplay-owned effects, state-driven audio, deterministic input/reset evidence, accessibility modes, mobile composition, and route-health evidence were required;
- DOM was for menus/HUD/accessibility, not fake 3D gameplay;
- automated green checks were not enough for promotion; exact final artifacts required independent review.

### 3.1 `CurrentGames-PRD.md` — five existing showcase games

| Game | Planned identity | Historical implementation root | Final disposition |
| --- | --- | --- | --- |
| Turbo Drift Circuit | Formula-style dusk circuit racing against a best-lap ghost | `apps/showcase-turbo-drift-circuit` | Built; machine-complete; no current same-named route |
| Aura Clash Arena | Rooftop fighting duel built around reading, baiting, punishing, and a hit-stop KO | `apps/aura-clash-showcase` | Built; machine-complete; no current same-named route |
| Neon Corridor Strike | Industrial corridor combat rather than a static target range | `examples/neon-corridor-strike` | Built; machine-complete; no current same-named route |
| Blockfall Reactor | Falling-block line clears framed as stabilizing a luminous reactor cabinet | `apps/showcase-blockfall-reactor` | Built; machine-complete; no current same-named route |
| Skyline Runner | Rooftop parkour relay across escalating districts | `apps/showcase-skyline-runner` | Built; machine-complete; no current same-named route |

### 3.2 `NextGames-PRD.md` — seven breadth games

| Game | Core verb / proof target | Historical implementation root | Final disposition |
| --- | --- | --- | --- |
| Siege Golf | Aim, strike, and topple a storybook siege range; physics, sensors, camera, typed props | `apps/showcase-siege-golf` | Built; machine-complete; no current same-named route |
| Neon Swarm | Herd, evade, and burst in a top-down crowd-pressure arena; instancing and seeded steering | `apps/showcase-neon-swarm` | Built; machine-complete; no current same-named route |
| Aurora Lander | Feather, stabilize, and land on a polar frontier; terrain queries, vehicle state, particles | `apps/showcase-aurora-lander` | Built; machine-complete; no current same-named route |
| Gravity Post | Plot, slingshot, and dock in a retro-future orbital postal chart; authored gravity and prediction | `apps/showcase-gravity-post` | Built; machine-complete; no current same-named route |
| Courier Rush | Route, deliver, and improvise through a rainy night city; traffic, sensors, city composition | `apps/showcase-courier-rush` | Built; machine-complete; no current same-named route |
| Pulse Tunnel | Read, switch, and graze through a music tunnel; clock/pattern contract, effects, input buffering | `apps/showcase-pulse-tunnel` | Built; machine-complete; no current same-named route |
| Mech Hangar | Assemble, evaluate, and duel a mech; typed asset assembly, validation, combat AI | `apps/showcase-mech-hangar` | Built; machine-complete; no current same-named route |

### 3.3 `NextGames2-PRD.md` — six physical-fantasy games

| Game | Physical relationship / fantasy | Historical implementation root | Final disposition |
| --- | --- | --- | --- |
| Vault Breakers | Flipper → ball → target bank; crack a vault through pinball | `apps/showcase-vault-breakers` | Built; machine-complete; no current same-named route |
| Bank Shot | Cue → ball → cushion/pocket; run a three-rack night in a pool hall | `apps/showcase-bank-shot` | Built; machine-complete; no current same-named route |
| Patrol Wing | Aircraft → air mass → drones/landing pad; fly a dangerous border patrol | `apps/showcase-patrol-wing` | Built; machine-complete; no current same-named route |
| Gallery Shift | Thief → occluder → guard/camera/laser; steal exhibits without being seen | `apps/showcase-gallery-shift` | Built; machine-complete; no current same-named route |
| Deep Recovery | Sub → sonar → grappled mass; salvage a wreck before oxygen/hull failure | `apps/showcase-deep-recovery` | Built; machine-complete; no current same-named route |
| Rooftop Buckets | Release arc → rim/backboard → net; survive escalating rooftop shooting heats | `apps/showcase-rooftop-buckets` | Built; machine-complete; no current same-named route |

### 3.4 How the eighteen consolidated out of the current roster

The eighteen games were real implementations with source, assets, tests, route-health, and generated evidence in git history. They were not merely unbuilt concepts. They also were not renamed one-for-one into the current roster: no direct rename map is recorded. Later showcase titles sometimes cover the same broad genre — for example Iron Crown is the current fighting game and Bunker Zero is the current corridor shooter — but those were separately specified roster entries, not continuations of the August routes.

The retirement happened in stages. Turbo Drift Circuit and Skyline Runner were already treated as retired/bounded prototype evidence in the release checklist. The 5.6.0 changelog then records deletion of unused non-catalog apps including Aura Clash, Aurora Lander, Bank Shot, Blockfall Reactor, and Vault Breakers. The remaining August routes also left the live catalog and were removed in later cleanup. Treat all eighteen as historical implementation references only. If one is ever revived, recover the exact historical route from git, re-run current game checks, and review it as a new route under current visual, UX, performance, and evidence standards.

## 4. Crayon reverse-engineering program

### 4.1 What the document was

`crayon-game-reverse-engineering.md` was the operational runbook for turning selected browser games from `app.usecrayon.ai` into independent Aura3D games. Its durable technical findings were:

- Crayon games were not in the React shell bundle. The useful target was the sandboxed `about:srcdoc` game frame and its module script.
- The public API was origin-gated, so capture had to happen through a real browser context rather than plain `curl`.
- The frame importmap was a dependency fingerprint, not proof of the active renderer. HEATSINK, for example, exposed an unused three r184 global while rendering through bundled three r186 WebGPU.
- Module size guided extraction: small modules could import through the importmap and remain readable; large modules usually inlined minified renderer/runtime code.
- Game-domain property names often survived minification while library usage did not. The correct method was runtime tracing and fixed-input capture, not grepping class names.
- Source maps were not published.
- Mechanics, tuning, controls, state transitions, and system behavior could be reproduced. Competitor art, audio, text, names, branding, characters, and layouts could not be copied.

### 4.2 Consolidated capture/build doctrine

The detailed active conversion loop now lives in [`game-conversion-playbook.md`](./game-conversion-playbook.md). The preserved Crayon-specific doctrine is:

1. Capture the original only to establish observable mechanics, controls, tuning, state transitions, and acceptance evidence.
2. Record a deterministic reference scenario: start URL, fixed inputs, timestamps, state variables, HUD values, screenshots, and failure states.
3. Write a typed mechanics contract before writing the port.
4. Rebuild as an independent Aura3D game with original names, art, audio, text, characters, environments, and presentation.
5. Implement simulation first; then input/reset; then rendering, HUD, audio, accessibility, touch, and scene composition.
6. Use differential tests and replay fixtures against the reference scenario where the mechanics justify it.
7. Pass current game checks, route-health, visual review, real-GPU evidence, production build, deploy validation, and final artifact review.
8. Never describe the result as a clone, copy, reconstruction, or official port. Public names must be independent.

### 4.3 Final Crayon roster consolidation

The original ten-game shortlist was later expanded with an eleventh game, `Kid Goku: Beyond the Clouds` / Cloud Runner. All eleven were built, renamed, shipped, and are currently listed as `live` plus `replay-verified` in [`game-inventory.json`](./game-inventory.json).

| Original Crayon title | Internal port root | Final public title | Public URL | Current state |
| --- | --- | --- | --- | --- |
| Strange Orbit | `apps/showcase-strange-orbit-port` | Craterline GP | `/apps/craterline-gp/` | live; replay-verified |
| Splat Rush | `apps/showcase-splat-rush-port` | Splat | `/apps/chroma-roll/` | live; replay-verified |
| Saiyan through the Snake way! | `apps/showcase-serpentine-sky-run-port` | Serpentine Sky Run | `/apps/serpentine-sky-run/` | live; replay-verified |
| Drift & Deliver | `apps/showcase-drift-and-deliver-port` | Gridlock Courier | `/apps/gridlock-courier/` | live; replay-verified |
| HEATSINK | `apps/showcase-heatsink-port` | Ion Circuit | `/apps/ion-circuit/` | live; replay-verified |
| Ninja Runner | `apps/showcase-ninja-runner-port` | Shadowstep Gauntlet | `/apps/shadowstep-gauntlet/` | live; replay-verified |
| Last Train to the Sea | `apps/showcase-last-train-port` | Lamplight Line | `/apps/lamplight-line/` | live; replay-verified |
| Roadster Hours | `apps/showcase-roadster-hours-port` | Saltwind Highway | `/apps/saltwind-highway/` | live; replay-verified |
| Where the Wind Wanders | `apps/showcase-where-the-wind-wanders-port` | The Bellkeeper's Walk | `/apps/the-bellkeepers-walk/` | live; replay-verified |
| Silt & Signal | `apps/showcase-silt-and-signal-port` | Duneglide | `/apps/duneglide/` | live; replay-verified |
| Kid Goku: Beyond the Clouds / Cloud Runner | `apps/showcase-cloud-runner-port` | Cumulus Dash | `/apps/cumulus-dash/` | live; replay-verified |

### 4.4 What is no longer needed from the old runbook

The old per-game build plans, exact 2026-10-21 byte measurements, temporary capture blockers, and partial-evidence tables were point-in-time implementation notes. They are obsolete because the eleven ports now exist and their current evidence is in the inventory and evidence folders. Do not use the old capture-status table as a current quality claim. Use the current inventory, route-health files, final screenshots, and replay evidence.

## 5. Final consolidation statement

- The August 18-game portfolio was a real but retired generation of showcase games: **18 planned, 18 built, 0 still present under those names**.
- The Crayon program completed its roster: **11 planned, 11 built, 11 live, 11 replay-verified**.
- Neither source set should continue as separate planning documents. This file is the single maintained consolidation; older copies survive only in git history.
