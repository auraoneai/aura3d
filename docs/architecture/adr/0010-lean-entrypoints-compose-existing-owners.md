# ADR 0010: Lean entrypoints compose existing owners

- **Date:** 2026-08-11
- **Status:** superseded. The lean package and the root `lean`, `lean-product` and `lean-game` adapters were removed in 4.0.0 (commit `90e6de3098`). The composition rule below still applies to every current entry that narrows the engine surface, such as `@aura3d/engine/v5`, `@aura3d/engine/game` and `defineStage`.
- **Workstream:** 2.0 public-surface consolidation

## Context

Product and game starters need smaller import surfaces, but a second renderer,
scene graph, physics engine, asset loader, or game runtime would create duplicate
ownership. The lean package and root lean adapters therefore needed an
explicit architectural boundary.

## Decision

The lean package, `lean`, `lean-product`, `lean-game`, and `ArcadeRuntime` were
composition entrypoints only. They delegate scene, rendering, input, physics,
assets, materials, and runtime behavior to the existing package owners. They may
choose defaults and reduce dependency reach, but may not implement competing
subsystems or claim capabilities their delegates do not prove.

## Evidence

Package-graph and boundary gates enforce dependency direction. Lean browser and
package-smoke tests prove the public entries, while final subsystem ownership
evidence rejects duplicate owners.
