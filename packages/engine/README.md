<!-- Generated from the repository README.md by tools/docs/sync-engine-readme.mjs; edit the root README instead. -->

# Aura3D

[![npm version](https://img.shields.io/npm/v/@aura3d/engine.svg)](https://www.npmjs.com/package/@aura3d/engine)
[![npm downloads](https://img.shields.io/npm/dm/@aura3d/engine.svg)](https://www.npmjs.com/package/@aura3d/engine)
[![license: MIT](https://img.shields.io/badge/license-MIT-green.svg)](https://opensource.org/licenses/MIT)
[![TypeScript](https://img.shields.io/badge/TypeScript-browser%203D-3178c6.svg)](https://www.typescriptlang.org/)

**Aura3D is a TypeScript engine for browser games and interactive 3D apps.** Its WebGPU and WebGL2 renderers share a scene API. The game kit connects input, audio and physics to a fixed-step loop. Use the CLI to prepare typed assets and check the files you deploy.

Built for agent-written browser 3D; people who write it by hand use the same API. MIT licensed.

**6.1 preview** · [Upgrade from 6.0](https://github.com/auraoneai/aura3d/blob/main/docs/migration/6.1.md) · [Try a reusable stage](#aura3d-61-preview) · [Install the published version](#start-in-five-commands)

[![Apex Overdrive, a browser racing game built with Aura3D](https://raw.githubusercontent.com/auraoneai/aura3d/main/evidence/apex-overdrive/screens/final/1280-05-boost.jpg)](https://aura3d.auraone.ai/apps/showcase-roadster-rush/)

*Apex Overdrive, one of the 36 games built with Aura3D. [Play it in your browser](https://aura3d.auraone.ai/apps/showcase-roadster-rush/).*

**[Website](https://aura3d.auraone.ai)** · **[Docs](https://aura3d.auraone.ai/docs/)** · **[Play the 36 games](https://aura3d.auraone.ai/apps/showcase-index/)** · **[Aura3D vs three.js](https://aura3d.auraone.ai/docs/aura3d-vs-threejs)** · **[Upgrade to 6.0](https://github.com/auraoneai/aura3d/blob/main/docs/migration/5-to-6.md)** · **[llms.txt](https://aura3d.auraone.ai/llms.txt)** · **[npm](https://www.npmjs.com/package/@aura3d/engine)**

A lit, shadowed, framed product with orbit controls, in 10 lines:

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

`looks.preset` supplies image-based light, a shadow-casting key, fog, background and a post grade as one unit. `model(assets.product)` is a typed asset the CLI generated, never a raw URL. The same scene in three.js is 38 lines before orbit controls ([tagline check](https://github.com/auraoneai/aura3d/tree/main/evidence/vs-threejs/tagline-check)).

## Start in five commands

These commands use the published npm packages. The preview examples below require the 6.1 source branch. Stop the development server before running the final commands in the same terminal.

```bash
npx create-aura3d@latest my-scene --template mini-game        # also writes llms.txt and the Aura3D agent skills
cd my-scene && npm install
npm run dev                                                  # Vite on 127.0.0.1
npx @aura3d/cli@latest assets resolve "robot" --name robot    # or assets add ./robot.glb; then model(assets.robot)
npm run build && npx @aura3d/cli@latest check-deploy --dist dist
```

26 templates, including `product-viewer` (default), `cinematic-scene`, `mini-game`, `racing-starter`, `falling-blocks-starter`, `fighting-game`, `character-controller` and `animation-studio` (`npx create-aura3d@latest --help`). Adding Aura3D to an existing Vite app: `npm install --save-exact @aura3d/engine@latest`.

## Aura3D 6.1 preview

Use `defineStage` for a preview, thumbnail or timeline where your code controls the clock. The same stage can mount on several canvases. Each mount owns its own app and animation time.

```ts
import { defineStage } from "@aura3d/engine";

const mount = defineStage({
  background: "#101824",
  camera: { fov: 50, position: [2, 2, 4], target: [0, 0, 0] },
  ambient: 1,
  objects: { cube: { shape: "box", color: "#d86a3a", spin: [0, 1, 0] } }
});

export async function mountPreview(canvas: HTMLCanvasElement) {
  const preview = await mount(canvas);
  preview.frame(1 / 60);
  return preview;
}
```

Call `preview.frame(secondsSinceLastFrame)` for each tick. Await `preview.dispose()` before reusing the canvas. For an app that owns its own render loop, use `createAuraApp` directly.

- **Game hosts** can await `game.dispose()` when a player leaves a route. If the host disposes the underlying app first, the game runtime also stops its loop and releases owned input. Cancel any timers or animation frames you schedule yourself.
- **Materials and water** can share sun and sky settings across `skyDomeMaterial` and `rippleMaterial`, and align CPU water wave queries with shader displacement. See the [animated water example](https://github.com/auraoneai/aura3d/blob/main/tools/bench-vs-threejs/shader-water/aura/scene.ts).
- **TSL/WGSL node graphs and compute:** `tsl.*` expands to 341 supported names across GLSL and WGSL (`material.node`), adding `tsl.compute` with storage buffers/textures, workgroup arrays, integer atomics and barriers, `app.compute.dispatchIndirect`, MaterialX (`mx_*`), BSDF and lighting helpers, and optional GLSL/ShaderToy `tsl.translator` ([TSL & WebGPU reference](https://github.com/auraoneai/aura3d/blob/main/docs/api/parity-tsl-webgpu.md)). WebGPU apps can check the selected backend and read a compute result on the same device that rendered the scene ([WebGPU troubleshooting example](https://github.com/auraoneai/aura3d/blob/main/docs/agents/troubleshooting.md)).
- **SSR per-pixel roughness and WebGPU TAA:** screen-space reflections read per-pixel forward material guides on single-sample and 4x MSAA targets across WebGL2 and WebGPU (`#include <a3d_ssr>` for custom shaders; `POST_SSR_MATERIAL_INPUTS_UNAVAILABLE` when unavailable). Native WebGPU TAA runs on single-sample frames (`webgpuTaaEligible`, `validateWebGPUTemporalInputs`, `webgpuTaaResolveUniforms`); hardware-GPU visual qualification remains open until the 6.1 release candidate passes ([post-processing parity](https://github.com/auraoneai/aura3d/blob/main/docs/api/parity-postprocessing.md), [postprocess boundaries](https://github.com/auraoneai/aura3d/blob/main/docs/rendering/postprocess.md)).
- **Opt-in 120-frame p95 quality governor:** alongside the 6.0 sustained-overrun trimmed-mean default (`policy: "p95"`), `renderer: { quality: "auto", runtimeQualityPolicy: "p95-120" }` steps individual eligible cost centers on a rolling 120-frame p95 window ([quality governor reference](https://github.com/auraoneai/aura3d/blob/main/docs/api/quality-governor.md)).
- **r187 parity additions (loading, animation, physics, XR and migration):** deferred browser Rapier loading with `preloadPhysics()` / `physics.worldAsync()` and `ensurePhysics()`, eight-influence skinning and skinned `MSFT_lod` transitions, `KHR_materials_variants` live switching, `AudioLoader` cancellation, simulated WebXR sessions (physical-headset qualification remains open), and `aura3d migrate three "src/**/*.ts"` (149 exact, 96 approximate, 14 none, 0 pending mappings with offline model and compute guidance). Review diagnostics before adding `--write`; approximate mappings need a visual and behavioral check.

## Production rendering, on by default

Every Aura3D 6.0 scene gets the engine's production rendering without a line of code: a plain `createAuraApp` scene, a `looks.preset(...)` scene and a `createGame` game alike. Each feature is chosen per quality tier (the app's `renderer.quality`, otherwise `high` on desktop and `medium` on touch devices) and has one opt-out key. An effect you author, or one your look supplies, replaces the default instead of stacking on it.

| On by default | Where it runs | Turn it off |
| --- | --- | --- |
| Ambient occlusion (GTAO; radius follows the camera distance) | `medium` tier and up | `effects: { ambientOcclusion: false }` |
| Roughness-aware screen-space reflections | `high` tier and up, in scenes with a glossy surface | `effects: { screenSpaceReflections: false }` |
| Contact-hardening sun shadows (sharp at contact, softer with distance) | `high` tier and up, on a shadowed sun | `effects: { contactHardeningShadows: false }` |
| HDR bloom | `medium` tier and up, when the scene and its look author none | `effects: { bloom: false }` |
| Filmic grade and vignette | `medium` tier and up, when the scene and its look author none | `effects: { grade: false }` |
| Transmission, volume and dispersion glass on any material, glTF `KHR_materials_transmission` / `_volume` / `_dispersion` included | wherever a material sets `transmission > 0` | `qualityRebuild: { flags: { A3D_QR_MATERIALS_TRANSMISSION: false } }` |
| Runtime decals and glTF `MSFT_lod` distance LOD | whenever the scene or GLB carries them | `A3D_QR_VFX_DECALS: false`, `A3D_QR_ASSETS_LOD: false` in the same `flags` |

```ts
import { createAuraApp, lights, material, primitives, scene } from "@aura3d/engine";

createAuraApp("#app", {
  scene: scene()
    .add(lights.key({ target: [0, 0.8, 0] }))
    .add(primitives.plane({ name: "floor", size: [8, 1, 8] }))
    .add(primitives.sphere({ name: "glass", size: 1.6, material: material.pbr({ color: "#dfe8ff", roughness: 0.05, transmission: 0.9 }) }).position(0, 0.8, 0)),
  effects: { screenSpaceReflections: false } // keep every other default; `effects: false` turns all five post defaults off
});
```

- **Adaptive, not fixed.** On `quality: "auto"` the runtime quality governor steps the defaults down only after a sustained frame-budget overrun (frame time above the target by 15% for 3 seconds; warm-up, shader compiles and stalls over 100 ms do not count), most expensive first: contact hardening, then SSR and the cheaper AO, then render scale, then shadow-map size. After 10 seconds back within budget it steps up again. An effect you authored keeps its own quality-tier rules, and an app that names `renderer.quality` is not governed.
- **Readable.** `app.diagnostics().visualDefaults` reports which defaults are on, opted out, off for the tier, replaced by your content or stepped down, and why.
- **Comparable.** Add `?aura3d-defaults=off` (or `?aura3d-defaults=-ao,-ssr`) to any page for one load without the defaults, for a same-build before and after.
- **Ready means a complete frame.** `app.ready()`, `game.ready()` and the page-level route marker settle on the first frame with no draws still waiting on shader compilation, so a capture taken at ready shows the lit scene.

Coming from 5.x: the [5-to-6 upgrade guide](https://github.com/auraoneai/aura3d/blob/main/docs/migration/5-to-6.md) lists every changed default and the key that restores the earlier picture.

## Aura3D and three.js

three.js is a rendering library: you assemble loaders, controls, post-processing, physics, audio, a game loop and asset handling from separate packages and your own code. Aura3D is an integrated engine: those parts ship as one package with one typed API, and the rendering a production scene needs is on before you write any of it.

| You need | three.js r187 | Aura3D 6.0 |
| --- | --- | --- |
| A good first frame | Lights, environment map, tone mapping and shadow setup by hand | `looks.preset(...)`: image-based light, key shadow, fog, background and grade in one call |
| Ambient occlusion, reflections, bloom, grade, soft contact shadows | `EffectComposer` plus one addon pass per effect, and shadow settings per light | On by default per quality tier, one opt-out key each |
| Glass with transmission and dispersion | `MeshPhysicalMaterial` transmission settings per material | Any material or GLB with `transmission > 0` |
| Frame rate on weaker hardware | Measure and step quality yourself | Built-in governor steps the defaults down on sustained overrun and back up on recovery, reported in `app.diagnostics()` |
| Models | `GLTFLoader` and a URL string; a typo fails at runtime | `model(assets.robot)`: a typo is a compile error, and every model is hashed and licensed |
| WebGPU | A separate renderer with its own node materials | `renderer: { backend: "auto" }`: WebGPU with WebGL2 fallback, same scene code |
| Off-main-thread rendering | Build it yourself with OffscreenCanvas | `worker: { createWorker }`: game code keeps `app.nodes`, frame callbacks and picking |
| 3D models and motion from a prompt | Not included | `assets generate` (rigged GLBs on fal.ai) and `animation generate` (text to motion) |
| Other file formats | A loader per format | `assets convert`: FBX, OBJ, DAE, USD, PLY, STL, 3MF, VOX and BVH to GLB |
| A game | Your own loop, HUD, input, physics and audio | `createGame`, fixed-step loop, touch controls, Rapier physics, audio cue banks, autoplay, hit feel and VFX kits |
| Diagnostics | Renderer `info` counters | `app.diagnostics()`: draw calls, per-draw look report, visual defaults and governor decisions; `?diag=1` overlay |
| Shipping | Your own checks | `check-deploy` fails the build on missing hashed assets; `--browser` loads every route headless |
| An AI coding agent | General web knowledge | `llms.txt`, agent skills and recipes in every new project; `aura3d info`, `validate` and `render` |
| Existing three.js code | | `aura3d migrate three` writes a port worklist; `aura3d import-three` brings a scene across as an editable Aura3D scene |

### three.js r187 parity, stated honestly

Aura3D tracks three.js 0.187.0 (r187) in a public, row-by-row [parity matrix](https://github.com/auraoneai/aura3d/tree/main/docs/comparisons/threejs-r187-parity): 798 capabilities, each marked equivalent, weaker, missing or not applicable, with a source reference and a test behind every equivalent row.

- **Equivalent:** PBR materials (clearcoat, transmission and refraction, dispersion, displacement, alpha and light maps, material-level wireframe, skin, hair and cloth), Radiance HDR in every axis order, off-center and roughness-blurred cube-camera probes, full-resolution GTAO and composable post chains, shader-graph `dFdx`/`dFdy` and TSL `fwidth`, `BatchedMesh` sorting with per-instance morphing and LOD, the shared camera controls (`Orbit`, `Arcball`, `Drag`, `Trackball`, `Fly`, `FirstPerson`, `PointerLock`), WebAudio `setContext` and Doppler, and the WebXR input, hand, plane, hit-test, depth and light-estimation APIs.
- **Open:** the real-GPU frame-time comparison against three.js (gate `P7`), WebXR qualification on a headset (`C1`), and golden fixtures for the codemod's approximate mappings (`M1`). Rows still marked weaker or missing are listed in the matrix with their gap.

### Measured

Each number names what was measured, where and on which version. Sources: [`evidence/vs-threejs/RESULTS.md`](https://github.com/auraoneai/aura3d/blob/main/evidence/vs-threejs/RESULTS.md), the [parity status](https://github.com/auraoneai/aura3d/tree/main/docs/comparisons/threejs-r187-parity) and the [agent-authoring results](https://github.com/auraoneai/aura3d/blob/main/evidence/vs-threejs/RESULTS-agent-authoring-c1-5.5.1.md).

| Measurement | Aura3D | three.js | Scope |
| --- | --- | --- | --- |
| Lit, framed product scene | 10 lines with orbit controls | 38 lines before orbit controls | Source lines, stock `create-aura3d` scaffold against a matched three.js app |
| PBR viewer (HDR light, shadow, bloom, orbit) | 24 lines, 1 import module | 49 lines, 8 import modules | Five-scene benchmark; Aura3D is shorter in 4 of the 5 scenes |
| Hello cube / shader water | 12 lines, 178 tokens / 71 lines, 898 tokens | | Gates `D1` and `D2`, Aura3D 5.9.0 |
| Agent-written apps, eight scenes, three runs each | Median 270 lines; 13 of 24 blind visual pairs | Median 326 lines; 11 of 24 | Same AI model, Aura3D 5.5.1 against three.js 0.185.1, real GPU |
| WebGL2 GL calls per steady frame | 10 (from 210), no per-frame `getError` | | Aura3D 5.9.0, software WebGL2 (SwiftShader) |
| Draw calls: plain cube / PBR viewer | 1 / 22 | | Gate `P4`, Aura3D 5.9.0, software WebGL2 |
| First-load requests | 3 | | Gate `P5`, Aura3D 5.9.0, software WebGL2 |
| Skinned-character exposure | Mean luma within 0% of three.js | | Gate `Q1`, Aura3D 5.9.0, software WebGL2 |
| Forest, 10,000 instances, frame time | 2.29x the three.js frame time | three.js with 4x MSAA is faster | Gate `P6` (at most 3x), Aura3D 5.9.0, software WebGL2 |

The 5.9.0 frame counters (GL calls, draw calls) were taken on the direct-to-canvas path a plain scene used before 6.0. With the 6.0 defaults on, a plain scene renders through the HDR post chain; `effects: false` puts it back on the direct path those numbers describe.

Where three.js is still ahead: a minimal three.js app downloads less JavaScript than a minimal Aura3D app, and on software WebGL2 three.js renders the 10,000-instance forest faster. Real-GPU frame-time comparisons have not been published yet. The 6.0 defaults add post passes to every scene that has none, so a 6.0 scene does more GPU work per frame than the same scene on 5.x; the governor exists to hold the frame rate while it does.

Full comparison with sources: [`docs/aura3d-vs-threejs.md`](https://github.com/auraoneai/aura3d/blob/main/docs/aura3d-vs-threejs.md). Porting a three.js project: [`docs/migration/from-threejs.md`](https://github.com/auraoneai/aura3d/blob/main/docs/migration/from-threejs.md). Play the [36 games built on Aura3D](https://aura3d.auraone.ai/apps/showcase-index/).

## What's in the engine

**Rendering and look**
- Its own WebGPU and WebGL2 renderer: PBR materials (`material.clearcoatPaint`, glass, metal and more), classic `material.basic`, `lambert` and `phong`, image-based lighting, shadows, instancing with wind sway, and 28+ `effects.*` post and VFX builders.
- Per-material render state (`depthFunc`, `polygonOffset`, `colorWrite`, `stencil`, `blendEquation`, `side`, `flatShading`) for decals, x-ray overlays, portals and masks.
- Several shadow-casting point lights, each with its own shadow map, and contact-hardening sun shadows.
- A composable post-processing pass chain with ready-made passes, multiple render targets, and custom GLSL passes that also run on WebGPU.
- TSL node materials lowered to WGSL for WebGPU, and a PMREM generator for environments.
- A direct render path for plain scenes, and `disposeAsync()` that waits for the GPU to release textures.
- `sky.gradient(...)` paints a stylised game sky; `sky`, `water` and `weather` are scene nodes.
- Key-light shadows with adjustable softness and a fixed shadow box (`shadow: { softness, fit }`) for arenas and tracks.
- Transparent canvas output, so a scene can sit on top of a web page.
- `RuntimeQualityGovernor` steps resolution, post, shadows and particles up and down at runtime, across desktop and mobile GPUs.

**Assets**
- Models in glTF and in OBJ, FBX, USD, COLLADA, 3MF, PLY, STL, VOX and more than a dozen other formats load with no registry; HDR textures and environments, cube textures, Meshopt and glTF UV sets 2 and 3 are built in, and a scene can be exported.
- `assets search`, `resolve`, `add`, `convert`, `normalize`, `slim`, `optimize` and `validate`, plus PNG thumbnails. In production a model needs a same-origin URL, a sha256 and provenance, or it draws nothing.
- `assets generate` makes rigged or static GLBs on fal.ai, with a `--dry-run` cost check and a spend ledger; `assets inspect --pbr` reports metalness, roughness and normal-map statistics per material.

**Animation and characters**
- Animation controller with clips, state machines, layers, root motion, retargeting, two-bone and CCD IK, action fades and cross-fades, additive blending, clip editing and morph target influences.
- Camera controls on a shared `Controls` base (orbit, first-person, fly, pointer lock), plus stereo, array, cube and portal cameras.
- `animation generate` turns text into a motion clip; `animation import` retargets BVH, FBX, glTF or HY-Motion clips onto your rig and checks them for limb flips and frozen T-poses.
- `createHumanoidAnimator` plays those clips with cross-fades, and its distance-driven timing keeps planted feet from sliding.

**Game kit (`@aura3d/engine/game`)**
- `createGame` (lifecycle, pause, results, DOM HUD, touch), `createFixedStepLoop`, seeded replay and QA hooks, Rapier physics, audio cue banks.
- Kits taken from the 36 live games: `?autoplay=1` (the computer plays to the results screen, then loops), render interpolation between fixed steps, hit-stop and camera shake, procedural sound effects, and flipbook VFX sheets with no image files.

**Tooling**
- `aura3d help --json` lists every command and flag; `doctor`, `validate`, `render`, `look capture` and `look lint` for checking a scene; `check-deploy` before you ship.
- `installSafetyNet` from `@aura3d/debug`: a `?diag=1` panel, quality switches and black-frame self-heal.

Kit docs: [game kit](https://github.com/auraoneai/aura3d/blob/main/docs/api/game-kit.md), [QA kit](https://github.com/auraoneai/aura3d/blob/main/docs/api/qa-kit.md), [safety net](https://github.com/auraoneai/aura3d/blob/main/docs/api/safety-net.md), [audio synth](https://github.com/auraoneai/aura3d/blob/main/docs/api/audio-synth.md), [model loader](https://github.com/auraoneai/aura3d/blob/main/docs/api/model-loader.md), [CLI asset tools](https://github.com/auraoneai/aura3d/blob/main/docs/api/cli-asset-tools.md), [sculpt](https://github.com/auraoneai/aura3d/blob/main/docs/api/sculpt.md), [quality governor](https://github.com/auraoneai/aura3d/blob/main/docs/api/quality-governor.md).

## If you are an AI agent

Read [`llms.txt`](https://github.com/auraoneai/aura3d/blob/main/llms.txt) first (one screen, the fast path), then [`docs/agents/agent-quickstart.md`](https://github.com/auraoneai/aura3d/blob/main/docs/agents/agent-quickstart.md) and [`docs/agents/claims-and-boundaries.md`](https://github.com/auraoneai/aura3d/blob/main/docs/agents/claims-and-boundaries.md). The index of every agent doc is [`docs/agents/README.md`](https://github.com/auraoneai/aura3d/blob/main/docs/agents/README.md); skills live in [`packages/aura3d-cli/skills/`](https://github.com/auraoneai/aura3d/blob/main/packages/aura3d-cli/skills/). `npx create-aura3d@latest` and `npx @aura3d/cli@latest init --agent all` write the instruction files into your project.

One trap to know: never `await app.ready()` at module top level. It deadlocks a Vite production build and leaves a black page with no error. Wait inside a function or chain on it:

```ts
import { createAuraApp, scene } from "@aura3d/engine";

const app = createAuraApp("#app", { scene: scene(), autoStart: false });
void app.ready().then(() => {
  app.step(1 / 60);
});
```

`aura3d validate` reports it as `LINT_TOP_LEVEL_AWAIT_READY` ([details](https://github.com/auraoneai/aura3d/blob/main/evidence/n4-frame/integration/README.md)).

## Packages

All public packages share one version. `@aura3d/engine` is the root of this repository.

| Package | Purpose |
| --- | --- |
| `@aura3d/engine` | Public runtime: `createAuraApp`, scene nodes, looks, effects, game kits, subpaths such as `/game`, `/animation` and `/audio` |
| `@aura3d/cli` | Typed assets, asset search, fal.ai generation, format conversion, motion import, look-dev, `check-deploy`, `init`, `migrate three` |
| `create-aura3d` | Vite project scaffolder with 26 templates, agent skills and `llms.txt` |
| `@aura3d/core`, `@aura3d/math`, `@aura3d/scene` | Lifecycle and deterministic stepping, math, scene graph |
| `@aura3d/rendering` | Render device, WebGPU and WebGL2 backends, RuntimeQualityGovernor, materials, passes |
| `@aura3d/assets`, `@aura3d/asset-index` | Asset loading and caching; asset search across public sources |
| `@aura3d/animation`, `@aura3d/audio`, `@aura3d/input`, `@aura3d/controls` | Clips, state machines and humanoid retargeting, audio buses, input, camera controls |
| `@aura3d/physics`, `@aura3d/physics-rapier`, `@aura3d/navigation-recast` | Physics, with optional Rapier and navigation adapters |
| `@aura3d/ecs`, `@aura3d/scripting` | ECS and behaviour graphs |
| `@aura3d/debug` | Diagnostics and the runtime safety net |
| `@aura3d/product-studio`, `@aura3d/apps`, `@aura3d/workflows`, `@aura3d/react`, `@aura3d/editor-runtime` | Product viewers, app presets, workflows, React host, editor runtime |

## Documentation

- [`docs/index.md`](https://github.com/auraoneai/aura3d/blob/main/docs/index.md): hub for humans and agents
- [`docs/agents/README.md`](https://github.com/auraoneai/aura3d/blob/main/docs/agents/README.md): agent docs index
- [`docs/api/public-api.md`](https://github.com/auraoneai/aura3d/blob/main/docs/api/public-api.md): public API
- [`docs/api/cli-reference.md`](https://github.com/auraoneai/aura3d/blob/main/docs/api/cli-reference.md): every CLI command and flag (generated from `aura3d help --json`)
- [`docs/aura3d-vs-threejs.md`](https://github.com/auraoneai/aura3d/blob/main/docs/aura3d-vs-threejs.md) and [`docs/migration/from-threejs.md`](https://github.com/auraoneai/aura3d/blob/main/docs/migration/from-threejs.md): Aura3D next to three.js, and how to port
- Upgrading from an earlier version: [`CHANGELOG.md`](https://github.com/auraoneai/aura3d/blob/main/CHANGELOG.md)
- Site: https://aura3d.auraone.ai

## Contributing

Open issues with the prompt, package version, asset source and a screenshot or route-health output. Licensed under MIT.
