# Aura3D documentation

Aura3D is a TypeScript engine for browser games and interactive 3D apps. `@aura3d/engine` gives you a typed, declarative scene API with its own WebGPU and WebGL2 renderer, looks, physics, character animation, game kits and a broadcast-video pipeline. `@aura3d/cli` adds typed, licence-checked assets, AI model and motion generation, and a deploy gate. It is built for AI coding agents as well as people. The pitch and a comparison with three.js are in the [README](../README.md); release history is in [`CHANGELOG.md`](../CHANGELOG.md).

Each section below links an area's own index first, then its main pages. Historical plans, PRDs, upgrade logs and status reports are in [`archive/`](archive/README.md). They are kept for history and are not current guidance.

## Start here

| You are | Read |
| --- | --- |
| An AI coding agent | [`llms.txt`](../llms.txt) (one screen), then the [agent quickstart](agents/agent-quickstart.md), [claims and boundaries](agents/claims-and-boundaries.md), and the [agent docs index](agents/README.md) |
| A developer starting a project | [Quickstart](agents/agent-quickstart.md): `npx create-aura3d@latest my-app --template product-viewer`, then `npm install` and `npm run dev` |
| Choosing a starter | [Template catalog](templates/create-aura3d-templates.md) (all 26 templates) |
| Coming from three.js | [Aura3D vs three.js](aura3d-vs-threejs.md), [porting guide](migration/from-threejs.md), [three.js to Aura3D idiom map](agents/threejs-to-aura3d.md), [three.js bridge](agents/three-bridge.md) |
| Building a game | [Build a browser game](guides/build-a-browser-game.md), [new game checklist](agents/new-game-checklist.md), [genre kits](agents/genre-kits.md) |
| Making an animated episode or video | [Animation Studio](animation-studio/README.md) |
| Upgrading | [`CHANGELOG.md`](../CHANGELOG.md), [5.x to 6.x](migration/5-to-6.md), [6.1 to 6.5](migration/6.1.md) |

## Guides by area

### Agents
- [Agent docs index](agents/README.md): reading order, task-to-doc table, skills map.
- [Agent quickstart](agents/agent-quickstart.md), [recipes](agents/recipes.md), [build playbook](agents/build-playbook.md), [prompt to 3D](agents/prompt-to-3d-workflow.md), [art direction](agents/art-direction.md), [verify loop](agents/verify-loop.md), [agent tools](agents/agent-tools.md).
- [Claims and boundaries](agents/claims-and-boundaries.md), [rendering proof](agents/rendering-proof-required.md), [verification](agents/verification.md), [deployment](agents/deployment.md), [troubleshooting](agents/troubleshooting.md), [general troubleshooting](troubleshooting.md), [error codes](agents/error-codes.md).
- More agent references: [three.js to Aura3D](agents/threejs-to-aura3d.md), [three.js names that resolve](agents/guessable-api.md), [templates for agents](agents/templates.md), [benchmark recipes](agents/benchmark-recipes.md), [procedural helpers](agents/procedural-helpers.md), [native capability recipes](agents/native-capability-recipes.md), [streaming buffers](agents/streaming-buffers.md), [codebase map](agents/codebase-map.md), [agent context](agents/agent-context.md), [game example standards](agents/game-example-standards.md), [game showcase build](agents/game-showcase-build.md), [build a game](agents/build-a-game.md), [first screen](agents/first-screen.md).
- Skill worked examples: [`agents/skills-examples/`](agents/skills-examples/README.md); skill sources: [`packages/aura3d-cli/skills/`](../packages/aura3d-cli/skills/).

### API reference
- [API docs index](api/readme.md).
- [API surface map](agents/api-surface.md), [root exports](api/root-exports.md), [subpath exports](api/subpath-exports.md), [API signatures](agents/api-signatures.md), [public API](api/public-api.md) (generated declaration dump).
- [CLI reference](api/cli-reference.md), generated from `aura3d help --json`.
- [App API](api/app-api.md), [game kit](api/game-kit.md), [QA kit](api/qa-kit.md), [safety net](api/safety-net.md), [quality governor](api/quality-governor.md), [worker renderer](api/worker-renderer.md), [model loader](api/model-loader.md), [sculpt](api/sculpt.md), [VFX presets](api/vfx-presets.md), [stability policy](api/stability-policy.md).

### Rendering, looks and materials
- [Rendering docs index](rendering/README.md).
- Concepts: [engine lifecycle](concepts/engine-lifecycle.md), [scene vs ECS](concepts/scene-vs-ecs.md), [assets](concepts/assets.md), [editor runtime](concepts/editor-runtime.md).
- [Rendering concepts](concepts/rendering.md), [post-processing](rendering/postprocess.md), [WebGPU fallback](rendering/webgpu-fallback.md), [portable custom materials](rendering/portable-custom-materials.md), [geometry, instancing, LOD and text](rendering/geometry-instancing-lod-text.md), [transparency](rendering/native-transparency.md), [world labels and text](rendering/world-labels-and-text.md), [renderer lifecycle](rendering/renderer-lifecycle.md), [WebGPU hardware matrix](rendering/webgpu-hardware-matrix.md), [skinning and morphs](rendering/skinning-and-morphs.md), [animation render preset](rendering/animation-render-preset.md), [controls, picking, XR and context](rendering/controls-picking-xr-context.md), [rendered animation proof](rendering/animation.md).
- [Effects and scene kits](agents/effects-and-scene-kits.md).

### Assets
- [Assets overview](assets.md), [asset workflow](agents/asset-workflow.md), [asset selection](agents/asset-selection.md), [CLI asset tools](api/cli-asset-tools.md), [glTF compression](assets/gltf-compression.md), [decoder deployment](assets/decoder-deployment.md), [native format conformance](assets/native-format-conformance.md), [asset corpus report](assets/asset-corpus-report.md).

### Games
- [Build a browser game](guides/build-a-browser-game.md), [genre kits](agents/genre-kits.md), [game kit](api/game-kit.md), [game feel](api/game-feel.md), [game autoplay](api/game-autoplay.md), [game VFX sheets](api/game-vfx-sheets.md).
- [Game conversion playbook](workflows/game-conversion-playbook.md), [game portfolio](workflows/game-portfolio-consolidation.md), [the 36 live games](workflows/game-names.md), [lessons learned](agents/lessons-learned.md).

### Physics, controls and input
- [Physics concepts](concepts/physics.md), [physics runtime](physics/runtime.md), [interaction and picking](controls/interaction-and-picking.md), [WebXR device gap checklist](controls/webxr-real-device-gap-checklist.md).

### Animation and video
- [Animation docs index](animation/README.md).
- [Animation Studio](animation-studio/README.md) (episodes, broadcast renders, editorial, QC, publishing).
- [Animation concepts](concepts/animation.md), [animation controllers](animation/controllers.md), [runtime support](animation/runtime-support.md), [believable motion](animation/believable-motion.md), [animation root API](api/animation-root.md), [humanoid motion](api/humanoid-motion.md).
- [Audio](audio/README.md).

### Editor, debug and workflows
- [Browser editor workflow](editor/browser-first-workflow.md), [diagnostics workflow](editor/diagnostics-workflow.md), [profiling and diagnostics](debug/profiling-and-diagnostics.md).
- [Product and authoring workflows](workflows/product-and-authoring-workflows.md), [animation episode production](workflows/animation-episode-production.md).
- [Workflows index](workflows/README.md), [examples index](examples/README.md), [render-gate motion](workflows/render-gate-motion.md), [ElevenLabs game audio](workflows/elevenlabs-game-audio.md), [Aura Slam conversion record](aura-slam/ARCHITECTURE.md).
- Worked examples: [fighting game](examples/fighting-game.md), [animation channel](examples/animation-channel.md), [prompt to episode](examples/prompt-to-episode.md).

### Comparisons and migration
- [Aura3D vs three.js](aura3d-vs-threejs.md), [three.js r187 parity matrix](comparisons/threejs-r187-parity/README.md), [capability audit](comparisons/aura3d-capability-audit.md), [three.js positioning](comparisons/threejs-positioning.md), [three.js parity gaps](workflows/threejs-parity-gaps.md), [benchmarks](benchmarks/readme.md).
- Migration ([index](migration/README.md)): [from three.js](migration/from-threejs.md), [5.x to 6.x](migration/5-to-6.md), [6.1](migration/6.1.md), [4.x to 5.0](migration/4-to-5.md).

### Architecture and project
- [Package ownership](architecture/package-ownership.md), [public API design rules](architecture/public-api-design.md), [extension points](architecture/extension-points.md), [ADRs](architecture/adr/README.md), [final subsystem ownership](architecture/final-subsystem-ownership.md), [physics backend decision](architecture/physics-backend-decision.md), [MeshBVH responsibilities](architecture/meshbvh-responsibilities.md), [claim lineage](architecture/claim-lineage.md), [design system](../design.md).
- [Contributing](../CONTRIBUTING.md), [shipping and deploy](agents/shipping-and-deploy.md), [release process](project/release-process.md), [known limits](project/status/known-limits.md), [future engine work](project/future-engine-work.md), [security policy](project/security-policy.md), [support policy](project/support-policy.md), [compatibility](project/compatibility.md), [claim guidelines](project/claim-guidelines.md).
- Site and search operations: [SEO audit 2026-12-16](seo/audit-2026-12-16/baseline-report.md), [content engine playbook](seo/audit-2026-12-16/content-engine-playbook.md), [owner action pack](seo/audit-2026-12-16/owner-action-pack.md).

## Packages

The repository root is the published `@aura3d/engine`; its subpaths are listed in [subpath exports](api/subpath-exports.md).

| Package | README |
| --- | --- |
| `@aura3d/engine` | [engine README](../packages/engine/README.md) (generated from the root README) |
| `@aura3d/cli` | [aura3d-cli](../packages/aura3d-cli/README.md) |
| `create-aura3d` | [create-aura3d](../packages/create-aura3d/README.md) |
| `@aura3d/mcp` | [aura3d-mcp](../packages/aura3d-mcp/README.md) |
| `@aura3d/react` | [react](../packages/react/README.md) |
| `@aura3d/rendering` | [rendering](../packages/rendering/README.md) |
| `@aura3d/core` | [core](../packages/core/README.md) |
| `@aura3d/math` | [math](../packages/math/README.md) |
| `@aura3d/scene` | [scene](../packages/scene/README.md) |
| `@aura3d/ecs` | [ecs](../packages/ecs/README.md) |
| `@aura3d/scripting` | [scripting](../packages/scripting/README.md) |
| `@aura3d/assets` | [assets](../packages/assets/README.md) |
| `@aura3d/asset-index` | [asset-index](../packages/asset-index/README.md) |
| `@aura3d/animation` | [animation](../packages/animation/README.md) |
| `@aura3d/audio` | [audio](../packages/audio/README.md) |
| `@aura3d/input` | [input](../packages/input/README.md) |
| `@aura3d/controls` | [controls](../packages/controls/README.md) |
| `@aura3d/physics` | [physics](../packages/physics/README.md) |
| `@aura3d/physics-rapier` | [physics-rapier](../packages/physics-rapier/README.md) |
| `@aura3d/navigation-recast` | [navigation-recast](../packages/navigation-recast/README.md) |
| `@aura3d/debug` | [debug](../packages/debug/README.md) |
| `@aura3d/addons` | [addons](../packages/addons/README.md) |
| `@aura3d/product-studio` | [product-studio](../packages/product-studio/README.md) |
| `@aura3d/apps` | [apps](../packages/apps/README.md) |
| `@aura3d/workflows` | [workflows](../packages/workflows/README.md) |
| `@aura3d/editor-runtime` | [editor-runtime](../packages/editor-runtime/README.md) |
| Game runtime source (private; published as `@aura3d/engine/game`) | [game](../packages/game/README.md) |

## Templates

The [template catalog](templates/create-aura3d-templates.md) describes all 26 `create-aura3d` templates and which one to pick. Each template also has its own README under [`packages/create-aura3d/templates/`](../packages/create-aura3d/templates/).

## Measured results

- **Less code, fewer APIs.** In the five-scene benchmark (Aura3D 4.1.2 against three.js 0.185.1), Aura3D scene code is shorter in 4 of 5 scenes and uses fewer distinct API symbols in every scene, from one import ([`RESULTS.md`](../evidence/vs-threejs/RESULTS.md)). A lit, framed product with orbit controls is 10 lines against a matched 38-line three.js app ([tagline check](../evidence/vs-threejs/tagline-check/README.md)).
- **Agents write it well.** Over eight tasks, the same AI model wrote 17% less app code with Aura3D 5.5.1 than with three.js and passed the same functional checks ([C1 results](../evidence/vs-threejs/RESULTS-agent-authoring-c1-5.5.1.md)).
