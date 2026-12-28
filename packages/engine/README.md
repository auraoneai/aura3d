<!-- Generated from the repository README.md by tools/docs/sync-engine-readme.mjs; edit the root README instead. -->

# Aura3D: the TypeScript 3D engine for browser games and apps, built for AI coding agents

[![npm version](https://img.shields.io/npm/v/@aura3d/engine.svg)](https://www.npmjs.com/package/@aura3d/engine)
[![npm downloads](https://img.shields.io/npm/dm/@aura3d/engine.svg)](https://www.npmjs.com/package/@aura3d/engine)
[![license: MIT](https://img.shields.io/badge/license-MIT-green.svg)](https://github.com/auraoneai/aura3d/blob/main/LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-WebGPU%20%26%20WebGL2-3178c6.svg)](https://www.typescriptlang.org/)

three.js is a rendering library. Aura3D is the whole engine around the renderer. `@aura3d/engine` ships its own WebGPU and WebGL2 renderer (no `three` dependency) together with a typed, declarative scene API, looks, physics, character animation, game kits and a production video pipeline. `@aura3d/cli` adds typed, licence-checked assets, AI model and motion generation, and a deploy gate. It is built for agent-written browser 3D: Claude Code, Codex and Cursor get `llms.txt`, skills and an MCP server in every new project. Engineers writing it by hand use the same typed API.

[Website](https://auraone.ai/aura3d/) · [Docs](https://github.com/auraoneai/aura3d/blob/main/docs/index.md) · [Play the games](https://auraone.ai/aura3d/apps/showcase-index/) · [Aura3D vs three.js](https://github.com/auraoneai/aura3d/blob/main/docs/aura3d-vs-threejs.md) · [llms.txt](https://github.com/auraoneai/aura3d/blob/main/llms.txt) · [npm](https://www.npmjs.com/package/@aura3d/engine)

[![three.js r187 bare default (left) and Aura3D WebGPU default (right): same scene, camera, lights, HDRI and GLB](https://auraone.ai/aura3d/previews/hero-split-50-50.webp)](https://auraone.ai/aura3d/)

*Same scene, camera, lights, HDRI and GLB. Left: three.js r187 with its defaults. Right: Aura3D with its defaults, and no post-processing code written.*

## Start

```bash
npx create-aura3d@latest my-scene --template mini-game   # Vite + TypeScript, .mcp.json, llms.txt, agent skills
cd my-scene && npm install && npm run dev
npx @aura3d/cli@latest assets resolve "robot" --name robot   # or: assets add ./robot.glb --name robot
npm run build && npx @aura3d/cli@latest check-deploy --dist dist
```

`create-aura3d` has 26 templates. The [template catalog](https://github.com/auraoneai/aura3d/blob/main/docs/templates/create-aura3d-templates.md) lists them all; the most used are `product-viewer` (the default), `mini-game`, `racing-starter` and `animation-studio`. To add the engine to an existing Vite app, run `npm install --save-exact @aura3d/engine`.

## A lit, shadowed, framed product with orbit controls, in 10 lines

```ts
import { camera, createAuraApp, interactions, looks, model, scene } from "@aura3d/engine";
import { assets } from "./aura-assets";

createAuraApp("#app", {
  scene: scene()
    .add(looks.preset("product-studio"))
    .add(model(assets.product, { name: "product", targetHeight: 1.6, castShadow: true }))
    .add(interactions.orbit({ target: "product" }))
    .camera(camera.frameAsset(assets.product, { targetHeight: 1.6 })),
  ...looks.appOptions("product-studio")
});
```

`assets.product` is a key the CLI generates in `src/aura-assets.ts`, so a misspelt asset is a compile error. The key also carries a SHA-256 hash and licence: in a production build, a model without them draws nothing. `createAuraApp` owns the renderer, loop, resize, context loss and disposal. The look brings the HDRI lighting, key shadow, backdrop and grade.

The matched three.js app loads the same GLB and HDRI. It wires PMREM, a shadow-casting key light, tone mapping, MSAA, framing, resize and the render loop by hand, and runs to 38 lines before orbit controls ([tagline check](https://github.com/auraoneai/aura3d/blob/main/evidence/vs-threejs/tagline-check/README.md), [hero run](https://github.com/auraoneai/aura3d/blob/main/evidence/vs-threejs/tagline-check/run-4.5.0/README.md)).

## Aura3D and three.js

| | Aura3D | three.js r187 (`three@0.187.0`) | Source |
| --- | --- | --- | --- |
| What you install | A full engine: renderer, scene, looks, physics, animation, game kits, asset pipeline and deploy gate | A rendering library; you add loaders, controls, post passes, physics and a game loop yourself | [comparison](https://github.com/auraoneai/aura3d/blob/main/docs/aura3d-vs-threejs.md) |
| Capability coverage | 717 of 751 applicable rows `equivalent`, 34 `weaker`, 0 `missing` (798 rows audited, 47 not applicable) | Reference | [`matrix.csv`](https://github.com/auraoneai/aura3d/blob/main/docs/comparisons/threejs-r187-parity/matrix.csv) |
| Backends | WebGPU and WebGL2 from the same scene code (`renderer: { backend: "auto" }` falls back to WebGL2 on the same canvas) | `WebGLRenderer`, or a separate `WebGPURenderer` from `three/webgpu` | [WebGPU fallback](https://github.com/auraoneai/aura3d/blob/main/docs/rendering/webgpu-fallback.md) |
| Rendering defaults | GTAO, screen-space reflections, contact-hardening sun shadows, temporal anti-aliasing, HDR bloom and a filmic grade are on per quality tier, each with one opt-out key | Each one is an `EffectComposer` pass or addon you wire | [post-processing](https://github.com/auraoneai/aura3d/blob/main/docs/rendering/postprocess.md) |
| Minimal startup bundle (one cube, `effects: false`, packed tarball) | 34.84 KB gzip, 0 B WASM (measured on 6.1.4) | 129.08 KB gzip | [6.1.4 receipts](https://github.com/auraoneai/aura3d/blob/main/evidence/vs-threejs/6.1.4/README.md) |
| Hero product scene (line count against three.js 0.185.1) | 10 lines | 38 lines before orbit controls | [tagline check](https://github.com/auraoneai/aura3d/blob/main/evidence/vs-threejs/tagline-check/README.md) |
| Benchmark scene code (against three.js 0.185.1) | Shorter in 4 of 5 scenes (PBR viewer 24 vs 49 lines), from one import module | Up to 8 import modules per scene | [`RESULTS.md`](https://github.com/auraoneai/aura3d/blob/main/evidence/vs-threejs/RESULTS.md) sections 1 and 3 |
| Porting | `aura3d migrate three` maps 259 three.js constructs (149 exact, 96 approximate, 14 reported only) and writes a worklist; `aura3d import-three` brings a procedural scene across as a typed asset | n/a | [porting guide](https://github.com/auraoneai/aura3d/blob/main/docs/migration/from-threejs.md) |

A full app that loads more subsystems ships more code than the minimal kernel. Frame-time results depend on the scene and the GPU. Read the per-scene tables in [`evidence/vs-threejs/`](https://github.com/auraoneai/aura3d/blob/main/evidence/vs-threejs/) before quoting a speed number, and always name the backend and hardware with it.

## What is in the engine

**Rendering and looks.** Aura3D has its own WebGPU and WebGL2 renderer, with PBR (clearcoat, transmission, volume, dispersion), image-based lighting and area lights that cast soft shadows. One call to `looks.preset(id)` sets a genre look. Global illumination is one node: `effects.globalIllumination()` ray-traces light probes against your scene on both backends, `lighting.bakeLightMap()` bakes lightmaps in the browser, and `renderer.pathTrace()` path traces a still, with a random or a Sobol sampler. Procedural PBR presets and texture generators live under `material.*`, and TSL node materials under `tsl.*`, with compute dispatch. `bevelAuraMesh` rounds the sharp edges of any closed mesh. `effects.*` holds post-processing and VFX: bloom, GTAO, SSR, depth of field, motion blur, god rays, fire, decals and GPU particles that bounce off the scene. Atmospheres come from `sky.*` (Hillaire and stylised skies, aurora, day-night), with raymarched volumetric clouds from `world.clouds`. Wet and weathered surfaces come from `surfaces.*`. For worlds, `world.*` covers water, trees and forests, terrain, cities, planets, roads, reactive grass, waterfalls and persistent snow, sand, mud and paint, all as scene nodes. `weather` adds snow and rain that stops under roofs. `instances.model` draws thousands of copies of a GLB with per-instance LOD and baked impostors. A `RuntimeQualityGovernor` steps the cost down on slow devices.

**Game kits.** Import `createGame` from `@aura3d/engine/game` for the lifecycle, pause, results, DOM HUD, touch controls and menus. The same subpath has deterministic record and replay, `?autoplay=1` harnesses, hit-stop and screen shake, procedural SFX, flipbook VFX and render interpolation for 120 Hz screens. The genre kits are `game.platformer`, `game.racing`, `game.fallingBlocks`, `game.fighting` and `game.racketSports`. The root export has `createFixedStepLoop`, `createCountedRng` and `installQaHooks`. All 36 [showcase games](https://github.com/auraoneai/aura3d/blob/main/docs/workflows/game-names.md) are built on these kits.

**Physics.** The root `physics` namespace holds bodies, colliders, raycasts and contacts on Rapier (`physics.worldAsync()` loads it lazily). On top of that sit vehicles, ropes, cloth, breakable walls and particle fluids. `physics.mpm` simulates snow, mud, dry sand and wet sand that holds a shape, mixes them in one simulation, each in its own colour, and lets moving bodies push and drag them. `physics.fluidSurface` draws a small body of water as one liquid surface, and `physics.whitewater` adds spray and foam (both `prototype`). The simulations are scene nodes that step themselves and collide with your physics world. `@aura3d/navigation-recast` adds navmeshes.

**Animation and the broadcast factory.** `AnimationController` handles clips, cross-fades, layers, root motion, retargeting, IK, morph targets and visemes. Motion matching and procedural gait live under `animation.*`. The `animation-studio` template and `aura3d animation scene` turn a prompt into a validated episode document. From there it renders real-GPU 16:9 and 9:16 video, composites editorial overlays, mixes audio to broadcast loudness, runs QC and builds thumbnails. `aura3d film qa` checks any finished video for unsafe flashing, frozen or black spans and one-frame glitches. The pipeline is documented in [Animation Studio](https://github.com/auraoneai/aura3d/blob/main/docs/animation-studio/README.md).

**Asset CLI.** `@aura3d/cli` covers search, resolve, add, convert (FBX, OBJ, DAE, USD, PLY, STL, 3MF, VOX, BVH), normalize, optimize, validate and typegen. Each admitted asset records its source, licence, author and SHA-256. `assets generate` creates rigged or static GLBs on fal.ai, and `animation generate` and `animation import` create or retarget motion. `check-deploy` fails a build on missing or unverified assets. With `--browser`, it also fails on failed requests and console errors. See the [CLI reference](https://github.com/auraoneai/aura3d/blob/main/docs/api/cli-reference.md).

**MCP and agent tooling.** [`@aura3d/mcp`](https://github.com/auraoneai/aura3d/blob/main/packages/aura3d-mcp/README.md) is a stdio MCP server. It looks up API symbols in the installed packages, searches the docs and runs checks: `scene_check`, `material_preview`, `screenshot_compare`, `playtest`, `profile_scene` and `check_deploy`. The CLI adds `aura3d info`, `examples`, `validate`, `render` and `verify --json`. New projects get `llms.txt` and 13 skills ([agent docs](https://github.com/auraoneai/aura3d/blob/main/docs/agents/README.md)).

**Templates.** The 26 starters range from product viewers to games, architecture, material authoring, animation channels and GPU-verified `starter-*` scenes ([catalog](https://github.com/auraoneai/aura3d/blob/main/docs/templates/create-aura3d-templates.md)).

**React.** `@aura3d/react` mounts a scene with `<AuraCanvas>` and declarative `<Scene>`, `<Model>`, `<Camera>`, `<Lights>` and `<Effect>` on React 18 or 19 ([README](https://github.com/auraoneai/aura3d/blob/main/packages/react/README.md)).

## Packages

The repository root is the published `@aura3d/engine`. All public packages share one version.

| Package | Purpose |
| --- | --- |
| `@aura3d/engine` | Public runtime: `createAuraApp`, `scene`, looks, materials, effects, world, physics, animation, plus the subpaths `/game`, `/animation`, `/audio`, `/physics`, `/sculpt`, `/worker`, `/procedural`, `/geometry-tools` and more ([subpath map](https://github.com/auraoneai/aura3d/blob/main/docs/api/subpath-exports.md)) |
| [`@aura3d/cli`](https://github.com/auraoneai/aura3d/blob/main/packages/aura3d-cli/README.md) | Assets, generation, conversion, look-dev, Animation Studio, `migrate three`, `check-deploy` |
| [`create-aura3d`](https://github.com/auraoneai/aura3d/blob/main/packages/create-aura3d/README.md) | Project scaffolder with 26 templates, `.mcp.json`, skills and `llms.txt` |
| [`@aura3d/mcp`](https://github.com/auraoneai/aura3d/blob/main/packages/aura3d-mcp/README.md) | MCP server for coding agents |
| [`@aura3d/react`](https://github.com/auraoneai/aura3d/blob/main/packages/react/README.md) | React host components |
| [`@aura3d/rendering`](https://github.com/auraoneai/aura3d/blob/main/packages/rendering/README.md) | WebGPU and WebGL2 backends, materials, passes, quality governor |
| [`@aura3d/core`](https://github.com/auraoneai/aura3d/blob/main/packages/core/README.md), [`@aura3d/math`](https://github.com/auraoneai/aura3d/blob/main/packages/math/README.md), [`@aura3d/scene`](https://github.com/auraoneai/aura3d/blob/main/packages/scene/README.md), [`@aura3d/ecs`](https://github.com/auraoneai/aura3d/blob/main/packages/ecs/README.md), [`@aura3d/scripting`](https://github.com/auraoneai/aura3d/blob/main/packages/scripting/README.md) | Lifecycle and stepping, math, scene graph, ECS, behaviour graphs |
| [`@aura3d/assets`](https://github.com/auraoneai/aura3d/blob/main/packages/assets/README.md), [`@aura3d/asset-index`](https://github.com/auraoneai/aura3d/blob/main/packages/asset-index/README.md) | Loaders and importers; open asset search |
| [`@aura3d/animation`](https://github.com/auraoneai/aura3d/blob/main/packages/animation/README.md), [`@aura3d/audio`](https://github.com/auraoneai/aura3d/blob/main/packages/audio/README.md), [`@aura3d/input`](https://github.com/auraoneai/aura3d/blob/main/packages/input/README.md), [`@aura3d/controls`](https://github.com/auraoneai/aura3d/blob/main/packages/controls/README.md) | Skinning, clips, retargeting; audio buses; input; camera controls |
| [`@aura3d/physics`](https://github.com/auraoneai/aura3d/blob/main/packages/physics/README.md), [`@aura3d/physics-rapier`](https://github.com/auraoneai/aura3d/blob/main/packages/physics-rapier/README.md), [`@aura3d/navigation-recast`](https://github.com/auraoneai/aura3d/blob/main/packages/navigation-recast/README.md) | Physics runtime, Rapier adapter, Recast navigation |
| [`@aura3d/debug`](https://github.com/auraoneai/aura3d/blob/main/packages/debug/README.md), [`@aura3d/addons`](https://github.com/auraoneai/aura3d/blob/main/packages/addons/README.md) | Diagnostics and safety net; optional renderers, effects and tools |
| [`@aura3d/product-studio`](https://github.com/auraoneai/aura3d/blob/main/packages/product-studio/README.md), [`@aura3d/apps`](https://github.com/auraoneai/aura3d/blob/main/packages/apps/README.md), [`@aura3d/workflows`](https://github.com/auraoneai/aura3d/blob/main/packages/workflows/README.md), [`@aura3d/editor-runtime`](https://github.com/auraoneai/aura3d/blob/main/packages/editor-runtime/README.md) | Product viewers, app presets, workflows, editor runtime |

## If you are an AI agent

Read [`llms.txt`](https://github.com/auraoneai/aura3d/blob/main/llms.txt) first. Next read [`docs/agents/agent-quickstart.md`](https://github.com/auraoneai/aura3d/blob/main/docs/agents/agent-quickstart.md), then [`docs/agents/claims-and-boundaries.md`](https://github.com/auraoneai/aura3d/blob/main/docs/agents/claims-and-boundaries.md). The skills live in [`packages/aura3d-cli/skills/`](https://github.com/auraoneai/aura3d/blob/main/packages/aura3d-cli/skills/). One trap: never `await app.ready()` at module top level, because it deadlocks a Vite production build. Use `void app.ready()` or `app.ready().then(...)`.

## Documentation

- [Docs home](https://github.com/auraoneai/aura3d/blob/main/docs/index.md): every guide, API page, package README and template.
- [Agent docs](https://github.com/auraoneai/aura3d/blob/main/docs/agents/README.md), [API surface map](https://github.com/auraoneai/aura3d/blob/main/docs/agents/api-surface.md) and [CLI reference](https://github.com/auraoneai/aura3d/blob/main/docs/api/cli-reference.md).
- [Aura3D vs three.js](https://github.com/auraoneai/aura3d/blob/main/docs/aura3d-vs-threejs.md) and [porting from three.js](https://github.com/auraoneai/aura3d/blob/main/docs/migration/from-threejs.md).
- Release history: [`CHANGELOG.md`](https://github.com/auraoneai/aura3d/blob/main/CHANGELOG.md).

## Contributing

See [`CONTRIBUTING.md`](https://github.com/auraoneai/aura3d/blob/main/CONTRIBUTING.md). Open issues with the package version, the prompt or route, the asset source, and a screenshot or route-health output. Licensed under MIT; adapted open-source code is listed in [`THIRD_PARTY_NOTICES.md`](https://github.com/auraoneai/aura3d/blob/main/THIRD_PARTY_NOTICES.md). Published by [AuraOne, Inc.](https://auraone.ai)
