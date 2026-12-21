# Codebase map

Where the code behind each public API lives in this repository. Read it with `llms.txt` and [`claims-and-boundaries.md`](claims-and-boundaries.md). Application code imports the published packages (`@aura3d/engine` and its subpaths, `@aura3d/react`, `@aura3d/cli`, ...); the paths below are for contributors and for agents that need to read an implementation. When an example needs a feature the public API does not expose, the fix is a library change, not route-local code that reaches into internals.

## Published `@aura3d/engine`

The published `@aura3d/engine` package is the repository root (`package.json` at the top level). Its `exports` map each subpath to a built file; `tsconfig.paths.generated.json` maps the same subpaths to source. The full subpath list and what each is for: [`api-surface.md`](api-surface.md).

| Public entry | Source | Notes |
|---|---|---|
| `@aura3d/engine` (root) | `packages/engine/src/public/index.ts` | `createAuraApp`, `scene`, `model`, `camera`, `lights`, `material`, `looks`, `effects`, `sceneKits`, `prefabs`, ... Every value export, generated: [`../api/root-exports.md`](../api/root-exports.md) |
| `@aura3d/engine/game` (+ `/capture`, `/art`, `/util`, `/styles.css`) | `packages/game/src/` | Game runtime: `createGame`, HUD, touch, session, genre kits. The `packages/game` workspace package is private; import it through the engine subpath |
| `@aura3d/engine/devtools`, `/renderer`, `/worker`, `/procedural`, `/sculpt`, `/geometry-tools`, `/shader-graph-runtime` | `packages/engine/src/public/<name>.ts` | Thin public entries over engine internals |
| `@aura3d/engine/scatter`, `/media-node` | `packages/engine/src/agent-api/nodes/scatter.ts`, `packages/engine/src/agent-api/media-node.ts` | Scatter helpers (`scatterInArea`, `scatterAlongPath`, ...); the Node-only media surface (ffmpeg frame encoding) |
| `@aura3d/engine/math`, `/scene`, `/ecs`, `/controls`, `/input`, `/physics`, `/animation`, `/audio`, `/assets`, `/scripting`, `/workflows`, `/editor-runtime`, `/lighting` | `packages/<name>/src/` (`/lighting` is `packages/rendering/src/lighting/`) | Re-exports of the lower-level packages below |
| `@aura3d/engine/v5`, `/v5/context`, `/v5/game`, `/v5/internal`, `/v5/math/hull` | `packages/engine/src/public/v5*.ts`, `packages/game/src/v5.ts`, `packages/math/src/independent/hull-entry.ts` | Staged entries with entry-scoped physics; see [`api-surface.md`](api-surface.md) before using them |

## Engine internals (`packages/engine/src/`, a private workspace package)

| Path | What is there |
|---|---|
| `agent-api/` | The authoring API: node builders (`agent-api/nodes/`), `createAuraApp` and the app runtime (`agent-api/app/`), scene compiler (`agent-api/compiler/`), looks, materials, camera rigs, characters, game kits, assets |
| `public/` | The published entry files listed above, plus shims that keep the root import tree-shakeable |
| `contracts/` | Shared contract types and stubs used across lanes (`createGame` root stub, flags, time, atmosphere) |
| `lanes/` | Optional feature lanes that register themselves when a scene uses them |
| `production-runtime/`, `advanced-runtime/` | Higher-capability renderer bridges used by the app runtime; not public entries |
| `qa/` | QA and replay kit exported at the root (`installQaHooks`, `createFixedStepLoop`, `createCountedRng`) |
| `game/`, `sculpt/`, `ecs/`, `devtools/`, `animation-studio/` | Implementations behind the matching root names and subpaths |

## Lower-level packages (`packages/<name>/`)

Each is published on its own and also reached through an `@aura3d/engine` subpath where one exists.

| Package | Path | Purpose |
|---|---|---|
| `@aura3d/rendering` | `packages/rendering/` | WebGPU and WebGL2 backends, PBR, shadows, IBL, post-processing |
| `@aura3d/scene` | `packages/scene/` | Transform hierarchy, nodes, bounds, traversal, cameras, lights, serialization |
| `@aura3d/math` | `packages/math/` | Vectors, matrices, quaternions, colours, rays, bounds; `@aura3d/math/three` holds mutable three.js-shaped classes |
| `@aura3d/core` | `packages/core/` | Lifecycle, scheduling, fixed stepping, events, logging, disposable scopes |
| `@aura3d/ecs` | `packages/ecs/` | Entities, components, queries, systems, command buffers |
| `@aura3d/input`, `@aura3d/controls` | `packages/input/`, `packages/controls/` | Keyboard, pointer, gamepad, action maps; orbit, fly, first-person, transform and selection controls |
| `@aura3d/physics`, `@aura3d/physics-rapier` | `packages/physics/`, `packages/physics-rapier/` | Physics contracts and solver; optional Rapier adapter |
| `@aura3d/navigation-recast` | `packages/navigation-recast/` | Optional Recast/Detour navigation adapter |
| `@aura3d/animation`, `@aura3d/audio`, `@aura3d/assets` | `packages/animation/`, `packages/audio/`, `packages/assets/` | Clips, mixers, state machines; Web Audio runtime; asset identity, loading and glTF import |
| `@aura3d/scripting`, `@aura3d/workflows`, `@aura3d/editor-runtime` | `packages/scripting/`, `packages/workflows/`, `packages/editor-runtime/` | Behaviours and visual graphs; app workflow presets; runtime editor state |
| `@aura3d/debug`, `@aura3d/addons` | `packages/debug/`, `packages/addons/` | Diagnostics and the safety net (`installSafetyNet`); optional renderers, effects and tools |
| `@aura3d/apps`, `@aura3d/product-studio` | `packages/apps/`, `packages/product-studio/` | App and product-studio presets |
| `@aura3d/asset-index` | `packages/asset-index/` | Search over open, licence-clear model, texture and HDRI sources |
| `@aura3d/react` | `packages/react/` | React components over the same scene API |

`packages/lean`, `packages/three-compat`, `packages/editor`, `packages/environments` and `packages/materials` hold no source (only stale build output); their packages were removed. Environments and materials live at the root as `environments.*` and `material.*`.

## Tooling, templates and apps

| Area | Path | Purpose |
|---|---|---|
| CLI | `packages/aura3d-cli/src/` | `aura3d` commands: assets, look-dev, migrate, import-three, check-deploy, doctor ([`../api/cli-reference.md`](../api/cli-reference.md)) |
| Agent skills | `packages/aura3d-cli/skills/` | Canonical skill sources; `pnpm skills:sync` writes the mirrors |
| MCP server | `packages/aura3d-mcp/` | `@aura3d/mcp` stdio server for coding agents |
| Scaffolder | `packages/create-aura3d/` | `create-aura3d` and its templates (`packages/create-aura3d/templates/`; list: [`templates.md`](templates.md)) |
| Games and showcases | `apps/` (catalogued in `tools/site/games.catalog.json`) | Live playable routes on the site |
| Site | `marketing/` | aura3d.auraone.ai |
| Agent docs | `docs/agents/`, `llms.txt`, `llms-full.txt` | This folder |
| Docs generators | `tools/docs/` | `gen-root-exports.mjs`, `gen-api-signatures.mjs`, `gen-cli-reference.mjs`, `check-doc-surface.mjs` |

## Boundary checks

- A root capability claim needs a browser test that imports only `@aura3d/engine`, mounts the route, captures pixels and checks the subject.
- An asset claim needs `aura.assets.json`, a generated `src/aura-assets.ts`, recorded provenance and typed `model(assets.x)` use.
- A game claim needs the engine game kits (`@aura3d/engine/game`) and input tests for the genre. Route-local physics or controllers are prototype evidence only.
