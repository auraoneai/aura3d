# Template selection

`npx create-aura3d@latest <dir> --template <name>` scaffolds one of 26 templates (list is `CREATE_AURA3D_TEMPLATES` in `packages/create-aura3d/src/index.ts`). Pick by what you are building, then follow the matching skill. Start from a template, then `sceneKits.*`, then `prefabs.*`; use `primitives.*` last, for set dressing only.

## Starter scenes (start here)

Five small scenes that build with Vite, pass `check-deploy` and show the default shape (look preset, subject, camera, per-frame update). Copy one and change the subject.

| Template | What it shows |
| --- | --- |
| `starter-product` | Product viewer: typed GLB on a turntable, `product-studio` look, `camera.frame` / `camera.framePose` fit for any window shape. |
| `starter-outdoor` | Outdoor scene: heightfield valley with a lake, instanced typed trees and rocks, `golden-hour` look. |
| `starter-interior` | Interior scene: furnished room in named surface materials, a lamp with a shadowing point light, `interior-warm` look. |
| `starter-game` | Small game: collect-the-gems island with a rigged player, fixed-step input, DOM HUD, follow camera, restart. |
| `starter-presentation` | Animated presentation: 15 s three-beat keynote (centred `text3D` title, chrome product, growing bars), eased camera shots. |

## Products, viewers and scenes

| Template | Use it for |
| --- | --- |
| `product-viewer` | Product pages, asset viewers, configurators, hero objects: typed asset on a plinth, `product-studio` look, `camera.frameAsset`, orbit. Default template. |
| `premium-product-viewer` | Product viewer with a clearcoat/transmission/sheen GLB and measured-bounds framing. |
| `asset-inspector` | Checking an admitted GLB: diagnostics overlay and a 25 cm reference cube for scale. |
| `character-viewer` | Showing a rigged character playing a clip (`model(...).animate(...)`). |
| `material-authoring` | Material and surface work: `material.*` swatches beside a typed GLB. |
| `cinematic-scene` | Prompt-plan cinematic shot (`definePromptPlan` + `compilePromptPlanV2`): dolly camera, rain, fog, bloom. |
| `architecture-interior` | Interiors and architectural views from a modular room kit. |
| `postprocess-scene` | Scenes built around emissive materials and `effects.*` post-processing. |
| `large-scene` | Many repeated objects with `instances.model`. |
| `procedural-scene` | A scene with no admitted model: a jointed robot from primitives under a look, with idle animation. |
| `custom-scene` | Blank scene for a custom route; the landing place for three.js ports. |

The eight migration-oriented templates (`premium-product-viewer`, `architecture-interior`, `material-authoring`, `asset-inspector`, `character-viewer`, `postprocess-scene`, `custom-scene`, `large-scene`) were `three-compat-*`; each old name still scaffolds its template with a deprecation warning. For ports use the `aura3d-threejs-migration` skill.

## Games

All import the game runtime from `@aura3d/engine/game`. Follow the `aura3d-browser-game` skill and `docs/agents/new-game-checklist.md`.

| Template | Use it for |
| --- | --- |
| `mini-game` | Platformer on `game.platformer(...)` + `createGame`: typed hero, keyboard movement, jump, stars, hazards, checkpoint, reset, HUD events. A starter, not proof of production art or game quality. |
| `racing-starter` | Arcade racing on `game.racing(...)`: typed car and circuit, checkpoints, laps, drift, boost, chase camera. |
| `falling-blocks-starter` | Falling-block puzzle on `game.fallingBlocks(...)`: seeded board, hold, hard drop, line clear. |
| `fighting-game` | 2.5D fighter: `game.combatWorld`, hitboxes, rounds, AI opponent, `AnimationController` clips. |
| `arena-shooter` | Top-down 60 degree arena shooter on `createGame`: WASD ship, pooled bolts, waves, `game.hud.*`. |
| `character-controller` | Input-driven locomotion with the `@aura3d/animation` locomotion kit and a shoulder camera; `npm run enable:physics` opts into Rapier. |

For games also read `docs/agents/build-playbook.md` (kits, guardrails, assets).

## Animation production

`animation-studio` is the production pipeline for animated episodes and YouTube videos (skill `aura3d-animation-studio`, guide `docs/animation-studio/README.md`). `animation-channel`, `prompt-animation-channel` and `episode-builder` are examples of the prompt-to-episode contract. Do not use any of the four for ordinary scenes.

The full catalog with one entry per template and a "which template should I pick" table is `docs/templates/create-aura3d-templates.md`; flags and generated files are in `packages/create-aura3d/README.md`.

## Rules for every template route

Template routes may not hide missing engine features behind primitive slop. Object, character, vehicle and world templates get real assets through the CLI, import generated `assets` from `./src/aura-assets` and render with `model(assets.x)`. Primitives are for layout, collision helpers, gauges and minor set dressing. Every public template needs:

- route-health evidence (renderer mode, fallback mode, primary assets, primitive count, claim boundary);
- a desktop and a mobile screenshot checked by pixel analysis;
- source validation: no raw string assets, raw GLB or glTF URLs, `unsafeModelUrl`, `GLTFLoader`, direct `three` imports or CSS and DOM scene effects;
- keyboard or input tests when interactive.

A template without `npm run dev`, `npm run build`, `npm run test`, `tests/route-health.spec.ts` and `tests/screenshot.spec.ts` is `prototype` or `blocked`, never "production-ready".

Prompt-family helpers (`prefabs.particleFountain`, `cityBlock`, `materialSwatches`, `productViewer`, `physicsRamp`, `solarSystem`, `dataBars3D`, `neonTunnel`, `character.lowPolyHumanoid`) and their recipes are in `docs/agents/prompt-to-3d-workflow.md`.

## Evidence descriptor convention

Descriptors passed to `app.evidence({ hud: [...], accessibility: [...] })` (`hudBindings`, `accessibilitySources`, ...) are `as const` arrays: plain mutable literals widen `kind`, `binding` and `feature` to `string` and fail the packed-consumer `tsc` gate (`GameHudBindingDescriptor`, `GameAccessibilitySource`). Omit fields `createGameHudBinding` defaults to `false` (`interactive`, `debugOnly`) unless a binding needs them non-default; keep the descriptor in sync with the canonical binding type.
