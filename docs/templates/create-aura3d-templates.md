# create-aura3d template catalog

`create-aura3d` copies one of 26 templates into a new Vite + TypeScript
project on `@aura3d/engine`, with typed assets, Playwright specs and agent
files. The registry is `CREATE_AURA3D_TEMPLATES` in
[`packages/create-aura3d/src/index.ts`](../../packages/create-aura3d/src/index.ts).

```bash
npx create-aura3d@latest my-app --template <name>
cd my-app && npm install && npm run dev
```

Flags (`--agent`, `--skills`, `--no-agent`, `--spec`), the files the command
writes (`.mcp.json`, skills, `llms.txt`, look assets, downloaded template
binaries) and the programmatic API are documented in the
[create-aura3d README](../../packages/create-aura3d/README.md).

## Which template should I pick

| You are building | Start with | Then look at |
| --- | --- | --- |
| A product page, hero object or configurator | `starter-product` | `product-viewer`, `premium-product-viewer` |
| A check of an admitted GLB (scale, materials, shadows) | `asset-inspector` | `character-viewer` for rigged models |
| An outdoor landscape or many repeated objects | `starter-outdoor` | `large-scene` |
| A room, interior or architectural view | `starter-interior` | `architecture-interior` |
| A moody hero shot or landing-page scene | `cinematic-scene` | `postprocess-scene` |
| A timed, animated presentation or keynote | `starter-presentation` | `cinematic-scene` |
| A scene with no model at all | `procedural-scene` | `material-authoring` |
| Material and surface look-dev | `material-authoring` | `premium-product-viewer` |
| A three.js port | `custom-scene` | the migration template closest to your app (below) |
| The smallest game loop (input, HUD, restart) | `starter-game` | a genre template below |
| A platformer | `mini-game` | `character-controller` |
| A racing game | `racing-starter` | |
| A falling-block puzzle | `falling-blocks-starter` | |
| A fighting game | `fighting-game` | |
| A top-down or wave shooter | `arena-shooter` | |
| Third-person movement and camera | `character-controller` | `starter-game` |
| Animated episodes, Shorts or YouTube videos | `animation-studio` | |

If nothing fits, start from the starter whose subject is closest and replace
the subject; every starter has the same shape (look preset, subject, camera,
per-frame update).

## Starter scenes

Small scenes that show the default shape of an Aura3D app. Copy one and change
the subject.

| Template | What you get |
| --- | --- |
| [`starter-product`](../../packages/create-aura3d/templates/starter-product/README.md) | Typed car on a turntable under `product-studio`; `camera.frame` / `camera.framePose` refit it on resize. |
| [`starter-outdoor`](../../packages/create-aura3d/templates/starter-outdoor/README.md) | Heightfield valley with a lake, instanced typed trees and rocks (`instances.model`), `golden-hour` look. |
| [`starter-interior`](../../packages/create-aura3d/templates/starter-interior/README.md) | Living room from primitives and named surface materials, a shadowing `lights.point` lamp, `interior-warm` look. |
| [`starter-game`](../../packages/create-aura3d/templates/starter-game/README.md) | Collect 10 gems in 45 s: `createAuraApp` + `createFixedStepLoop`, DOM HUD, follow camera, restart. |
| [`starter-presentation`](../../packages/create-aura3d/templates/starter-presentation/README.md) | 15 s three-beat keynote (`text3D` title, chrome knot, growing bars) on one `onFrame` clock, with a `?t=` freeze. |

## Products and viewers

| Template | What you get |
| --- | --- |
| [`product-viewer`](../../packages/create-aura3d/templates/product-viewer/README.md) | Typed GLB on a plinth under `product-studio`, `camera.frameAsset` autoframing, orbit interaction. The default template. |
| [`premium-product-viewer`](../../packages/create-aura3d/templates/premium-product-viewer/README.md) | Khronos ToyCar (clearcoat, transmission, sheen) on a plinth under `product-studio`. |
| [`asset-inspector`](../../packages/create-aura3d/templates/asset-inspector/README.md) | Typed GLB on a neutral stage with the diagnostics overlay and a 25 cm reference cube. |
| [`character-viewer`](../../packages/create-aura3d/templates/character-viewer/README.md) | Rigged character playing an idle clip via `model(...).animate(...)` under `character-showcase`. |
| [`material-authoring`](../../packages/create-aura3d/templates/material-authoring/README.md) | Five swatch spheres (`material.pbr`, `.metal`, `.blackRubber`, `.clearGlass`, `.glowingEmissive`) beside a typed GLB swatch. |

## Scenes

| Template | What you get |
| --- | --- |
| [`cinematic-scene`](../../packages/create-aura3d/templates/cinematic-scene/README.md) | `definePromptPlan` compiled by `compilePromptPlanV2` into a rainy neon alley (`night-city` look, dolly camera, rain, fog, bloom). |
| [`architecture-interior`](../../packages/create-aura3d/templates/architecture-interior/README.md) | Textured modular room kit under `interior-warm` with an orbit camera aimed into the room. |
| [`postprocess-scene`](../../packages/create-aura3d/templates/postprocess-scene/README.md) | Emissive GLBs, neon grid and skyline under `neon-arcade` plus an explicit `effects.bloom` node. |
| [`large-scene`](../../packages/create-aura3d/templates/large-scene/README.md) | Trees and rocks drawn with `instances.model` in a fixed, repeatable scatter under `outdoor-day`. |
| [`procedural-scene`](../../packages/create-aura3d/templates/procedural-scene/README.md) | A jointed robot built only from primitives and groups, idle motion from `app.onFrame`; no GLB. |
| [`custom-scene`](../../packages/create-aura3d/templates/custom-scene/README.md) | A blank route for your own scene and the landing place for three.js ports. |

Eight of these were named `three-compat-*` before. The old names
(`three-compat-premium-product-viewer`, `three-compat-architecture-interior`,
`three-compat-material-authoring`, `three-compat-asset-inspector`,
`three-compat-character-viewer`, `three-compat-postprocess-scene`,
`three-compat-custom-threejs-migration`, `three-compat-large-scene`) still
scaffold the renamed template with a deprecation warning. Porting from
three.js: use the `aura3d-threejs-migration` skill and
`npx @aura3d/cli@latest migrate three "src/**/*.ts" --report`.

## Games

All game templates import the runtime from `@aura3d/engine/game`. Read the
`aura3d-browser-game` skill and
[docs/agents/new-game-checklist.md](../agents/new-game-checklist.md).

| Template | What you get |
| --- | --- |
| [`mini-game`](../../packages/create-aura3d/templates/mini-game/README.md) | Side-scrolling platformer on `game.platformer` + `createGame`: rigged hero, moving lift, stars, spikes, checkpoint, finish gate. |
| [`racing-starter`](../../packages/create-aura3d/templates/racing-starter/README.md) | Arcade kart race on `game.racing`: typed car and circuit, checkpoints, 3 laps, drift and boost, chase camera. Not a tyre simulation. |
| [`falling-blocks-starter`](../../packages/create-aura3d/templates/falling-blocks-starter/README.md) | Falling-block puzzle on `game.fallingBlocks`: seeded board, hold, hard drop, line clear, instanced board. |
| [`fighting-game`](../../packages/create-aura3d/templates/fighting-game/README.md) | 2.5D player-vs-AI fighter: `game.combatWorld`, `game.kinematicBody`, `game.cameraDirector`, `AnimationController`, input replay. |
| [`arena-shooter`](../../packages/create-aura3d/templates/arena-shooter/README.md) | Top-down wave shooter on `createGame`: typed ship and drones, pooled bolts, shield, waves, `game.hud.*` bindings. |
| [`character-controller`](../../packages/create-aura3d/templates/character-controller/README.md) | Third-person locomotion with `createLocomotionKit` from `@aura3d/animation` and a shoulder camera; optional Rapier physics via `npm run enable:physics`. |

## Animation production

| Template | What you get |
| --- | --- |
| [`animation-studio`](../../packages/create-aura3d/templates/animation-studio/README.md) | The full animation and YouTube pipeline: scene documents, real-GPU 16:9 and 9:16 renders, Remotion editorial, audio mix, broadcast QC, thumbnails and upload scripts. Skill: `aura3d-animation-studio`. Guide: [docs/animation-studio](../animation-studio/README.md). |
| [`animation-channel`](../../packages/create-aura3d/templates/animation-channel/README.md) | Example of the prompt-to-episode contract: shot playback, captions, visemes and render-queue evidence for one sample episode. |
| [`prompt-animation-channel`](../../packages/create-aura3d/templates/prompt-animation-channel/README.md) | Smaller version of the same prompt-animation contract (episode plan, captions, viseme tracks) without the sample visual route. |
| [`episode-builder`](../../packages/create-aura3d/templates/episode-builder/README.md) | Guided prompt-to-episode wizard: format choices, wizard state and a builder panel over a compiled episode plan. |

`animation-channel`, `prompt-animation-channel` and `episode-builder` are
examples of the episode contract; use `animation-studio` to produce video.

## What every template includes

- `src/main.ts` importing only public `@aura3d/engine` paths, and
  `src/aura-assets.ts` generated from `aura.assets.json` so scenes use
  `model(assets.x)`.
- `npm run dev`, `npm run build` (typecheck + `vite build`), `npm run preview`.
- `tests/route-health.spec.ts` and `tests/screenshot.spec.ts`, run with
  `npm run test:browser` (most templates; `npm run test` only typechecks
  locally and points to the remote runner).
- `README.md` and `AGENTS.md` for people and coding agents.

## Related

- [docs/agents/templates.md](../agents/templates.md): template rules for agents.
- [Shipping and deploy](../agents/shipping-and-deploy.md), and `npx @aura3d/cli@latest check-deploy --dist dist`.
