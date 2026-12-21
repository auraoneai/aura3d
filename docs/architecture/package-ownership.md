# Package ownership and dependency direction

This is the package map of the Aura3D monorepo: which directory under `packages/` owns what, how it
is published, and which other packages it may depend on.

Machine-enforced by `pnpm check:package-graph` (`tools/package-graph/index.ts`), which writes
`tests/reports/package-graph.json` and [`package-graph.dot`](./package-graph.dot). The gate fails
when a dependency edge in the code has no matching row below. **This document is descriptive; the
tool is authoritative.** If they disagree, the tool is right and this file is stale. The per-file
subsystem ledger is generated separately in [`final-subsystem-ownership.md`](./final-subsystem-ownership.md).

## What users install

Most apps install one package: **`@aura3d/engine`**, published from the repository root
`package.json`. Its root entry is built from `packages/engine/src/public/index.ts`, and its subpaths
(`@aura3d/engine/math`, `/scene`, `/physics`, `/assets`, `/game`, ...) are built from the packages
below. `packages/engine` and `packages/game` are private workspace packages (never published under
their own names); users reach both through `@aura3d/engine` and `@aura3d/engine/game`. The full subpath list is in [`docs/agents/api-surface.md`](../agents/api-surface.md).

The other public packages are published separately for low-level or optional use
(`@aura3d/rendering`, `@aura3d/physics-rapier`, `@aura3d/react`, `@aura3d/cli`, `create-aura3d`, ...).

## Removed packages

`packages/lean`, `packages/three-compat`, `packages/editor`, `packages/environments` and
`packages/materials` have no `package.json` or source; only stale build output may remain on disk.
They were removed in 4.0.0 and their npm packages are deprecated. Their capabilities live in
`@aura3d/engine` (`environments`, `material`, `aura3d migrate three` for three.js projects) and
`@aura3d/editor-runtime`. `tools/package-graph` skips them.

## How the graph is measured

Two edge sets are computed separately:

- **Declared**: `@aura3d/*` keys in each package's `dependencies` / `peerDependencies`.
- **Source**: `@aura3d/...` specifiers actually imported under `packages/<name>/src`.

A source edge with no declared edge is an **undeclared dependency**: it resolves only through
workspace hoisting or a `tsconfig.base.json` path alias and breaks for anyone installing from the
registry. That count must stay at zero. A declared edge with no source edge is an
**over-declaration**: it ships install weight nobody imports. It is reported, not failed.

Subpath specifiers resolve through `tsconfig.base.json` `paths`, not by their prefix.
`@aura3d/engine/scene` aliases to `packages/scene/src/index.ts`; it does **not** resolve into
`packages/engine`. Generated code inside template literals is stripped before scanning, because
`packages/create-aura3d` emits route source containing `import ... from "@aura3d/engine"` as text.

## Tiers

Dependencies point **down only**. An edge from tier N to tier M where M > N is a layer violation
and fails the gate. Tier numbers come from `tools/release/release-inventory.mjs` through
`tools/package-tiers.ts`; the ESLint boundary rule reads the same map.

| Tier | Meaning | Packages |
|---|---|---|
| 0 | Foundation and low-level optional adapters, no upward Aura3D dependencies | `math`, `navigation-recast`, `physics`, `physics-rapier`, `scripting`, `asset-index` |
| 1 | Core data model | `core`, `scene` |
| 2 | Subsystems over the data model | `animation`, `rendering`, `input`, `audio`, `ecs` |
| 3 | Subsystems composing other subsystems | `assets`, `controls`, `debug`, `editor-runtime` |
| 4 | Product surfaces | `product-studio`, `apps`, `workflows` |
| 5 | Aggregate runtime and optional add-on modules | `engine`, `game`, `addons` |
| 6 | Consumers of the aggregate and standalone tools | `react`, `aura3d-cli`, `aura3d-mcp`, `create-aura3d` |

Nothing may depend on tier 5 or 6 except tier 6.

## Ownership

`Published as` is what a consumer installs or imports. `LOC` is the line count of `.ts`/`.tsx`
files under `packages/<name>/src`, measured 2026-12-20.

| Package | Tier | LOC | Published as | Owns | Dependencies (union of declared + source) |
|---|---|---|---|---|---|
| `math` | 0 | 15,948 | `@aura3d/math` (`.`, `/three`); `@aura3d/engine/math`, `@aura3d/engine/v5/math/hull` | immutable vectors, matrices, quaternions, colors, rays, bounds, frustums, curves, seeded random; mutable three.js-shaped math under `/three`; the standalone convex hull | — |
| `navigation-recast` | 0 | 310 | `@aura3d/navigation-recast` | optional Recast/Detour navmesh, path-query, crowd and tile-cache adapter | — |
| `physics` | 0 | 28,999 | `@aura3d/physics` (`.`, `/solverless`, `/world`); `@aura3d/engine/physics`, `/physics/solverless`, `/physics/world` | backend-neutral physics contract over Rapier, solver-free mesh queries (`MeshBVH`, surface queries), explicitly non-physical arcade motion | `physics-rapier` |
| `physics-rapier` | 0 | 1,557 | `@aura3d/physics-rapier` (`.`, `/runtime`) | optional, asynchronously loaded Rapier simulation adapter; GLB collider-sidecar decoding | — |
| `scripting` | 0 | 4,123 | `@aura3d/scripting`; `@aura3d/engine/scripting` | behaviour attachment, script phases, visual graph validation, serialization and deterministic execution | — |
| `asset-index` | 0 | 3,449 | `@aura3d/asset-index` | search, ranking and adapters over open, licence-clear model, texture and HDRI sources | — |
| `core` | 1 | 1,323 | `@aura3d/core` | engine lifecycle, scheduling, fixed time stepping, events, logging, disposable scopes | — |
| `scene` | 1 | 7,662 | `@aura3d/scene` (`.`, `/math`); `@aura3d/engine/scene`, `@aura3d/engine/scene/math` | transform hierarchy, scene nodes, traversal, queries, cameras, lights, serialization | `core`, `math` |
| `animation` | 2 | 30,588 | `@aura3d/animation` (`.`, `/pose`, `/lanes`, `/contracts`); `@aura3d/engine/animation` | clips, mixers, blend trees, state machines, skinning, morphs, root motion | `math` |
| `rendering` | 2 | 365,748 | `@aura3d/rendering` (`.`, `/webgpu`, `/lighting`, `/shader-graph`, `/volumetrics`, `/world`, `/reflection-surfaces`, `/extension-scalar-atlas`, `/production-runtime`, `/reference`, `/lanes`, `/contracts`); `@aura3d/engine/lighting` | WebGL2 and WebGPU devices, materials, shaders, lighting, shadows, image-based lighting, post-processing, render graphs, quality scaling | `math`, `scene` |
| `input` | 2 | 3,830 | `@aura3d/input`; `@aura3d/engine/input` | keyboard, pointer, touch, gamepad and XR input, action maps, picking rays, replay | `math`, `scene` |
| `audio` | 2 | 9,828 | `@aura3d/audio`; `@aura3d/engine/audio` | the single Web Audio graph owner: clips, buses, effects, positional audio | `scene` |
| `ecs` | 2 | 1,483 | `@aura3d/ecs`; `@aura3d/engine/ecs` | optional entity/component store, queries, systems, command buffers | `core`, `math` |
| `assets` | 3 | 65,212 | `@aura3d/assets` (`.`, `/browser`, `/runtime`, `/object-document`, `/gltf-runtime`, `/vite`, `/vite-client`, `/exporters`, `/importers`); `@aura3d/engine/assets` | glTF/GLB, KTX2 and Draco loading, provenance, admission, caching, import and export | `animation`, `rendering`, `scene` |
| `controls` | 3 | 9,941 | `@aura3d/controls`; `@aura3d/engine/controls` | orbit, trackball, fly, first-person, map, pointer-lock, drag, transform and selection controls | `input`, `math`, `scene` |
| `debug` | 3 | 4,053 | `@aura3d/debug` (`.`, `/helpers`) | inspectors, overlays, physics and animation visualisers, report export | `animation`, `physics`, `rendering` |
| `editor-runtime` | 3 | 8,149 | `@aura3d/editor-runtime`; `@aura3d/engine/editor-runtime` | editor document model, command history, selection, inspector models, play-mode snapshots, gizmos | `animation`, `math`, `rendering`, `scene` |
| `product-studio` | 4 | 740 | `@aura3d/product-studio` | product-viewer application surface | `assets`, `rendering`, `scene` |
| `apps` | 4 | 162 | `@aura3d/apps` | application workflow presets. **`engine` depends on it** | `core`, `rendering`, `workflows` |
| `workflows` | 4 | 1,183 | `@aura3d/workflows`; `@aura3d/engine/workflows` | asset viewer, configurator, material studio, showcase and production workflow helpers | `animation`, `assets`, `product-studio`, `rendering`, `scene` |
| `engine` | 5 | 266,116 | private workspace package; source of `@aura3d/engine` (root) and its `/renderer`, `/devtools`, `/worker`, `/scatter`, `/geometry-tools`, `/procedural`, `/sculpt`, `/shader-graph-runtime`, `/media-node`, `/v5`, `/v5/context`, `/v5/internal` subpaths | the authoring API (`createAuraApp`, `scene`, `model`, looks, effects, kits), game runtime contracts, production runtime, isolated Node-only `media-node` | `animation`, `apps`, `assets`, `audio`, `core`, `debug`, `ecs`, `editor-runtime`, `input`, `math`, `navigation-recast`, `physics`, `physics-rapier`, `product-studio`, `rendering`, `scene`, `scripting`, `workflows` |
| `addons` | 5 | 5,922 | `@aura3d/addons` and its per-module subpaths (`/renderers/*`, `/effects/*`, `/objects/*`, `/generators/*`, `/tools/*`, `/utils/WorkerPool`) | optional spatial DOM and vector output, alternative visual outputs, procedural objects and generators, editable geometry tools, bounded worker tasks | `engine`, `rendering`, `scene` |
| `game` | 5 | 18,852 | private workspace package; source of `@aura3d/engine/game`, `/game/capture`, `/game/art`, `/game/util`, `/game/styles.css`, `/v5/game` | genre kits, game runtime, HUD and evidence, juice, capture, art direction, utilities | `audio`, `engine`, `input`, `math`, `rendering` |
| `react` | 6 | 1,626 | `@aura3d/react` | React components and hooks over `@aura3d/engine` | `engine` |
| `aura3d-cli` | 6 | 45,229 | `@aura3d/cli` (`aura3d` binary) | typed assets, catalog search, generation, conversion, `migrate three`, deploy checks | `animation`, `asset-index`, `assets`, `audio`, `rendering` |
| `aura3d-mcp` | 6 | 8,738 | `@aura3d/mcp` (`aura3d-mcp` binary) | stdio MCP server for coding agents: API lookup, docs search, recipes, scene critic, asset and deploy checks | — |
| `create-aura3d` | 6 | 9,485 | `create-aura3d` | project scaffolding and templates | `asset-index` |

## Over-declarations (weight, not failures)

Reported by the gate and retained deliberately: removing a dependency from a published manifest is
a consumer-visible change.

- `animation` declares `math`, no `src` import

## The rule that matters

> A package may import only from the same or a lower tier, only through a package `exports` subpath,
> and only what its own manifest declares.

Deep imports (`@aura3d/*/src/*`) are blocked by ESLint. Upward imports are blocked by
`check:package-graph`, which runs inside `pnpm check:release`.
