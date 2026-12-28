---
name: aura3d-performance
description: "Measures and reduces Aura3D frame cost, draw calls, and bundle size with diagnostics, scene-kit budgets, instancing, distance LOD, frustum culling, and KTX2 textures, without turning counters into visual claims. Use when a route is slow, draw calls or bundle size exceed budget, or the task mentions `diagnostics: { overlay: true }`, `scene kit budgets`, `instances.*`, `distanceLod`, `text3D`, KTX2 texture compression, BUNDLE_SIZES, `doctor`, or `check-deploy`."
when-to-use: A route is slow or over its draw-call or bundle budget; measure first, then instance, cull, LOD or compress.
compatibility: [real-gpu, remote-render]
related-skills: [aura3d-evidence-review, aura3d-materials-environments, aura3d-scene-authoring]
---

# Aura3D performance

Measure first, change one thing, measure again. Diagnostics counters are
evidence for performance claims only; they never prove a scene looks right.
Shared rules (claim labels, forbidden patterns, typed assets, benchmark mode)
are in [boundaries](../aura3d-core/references/boundaries.md).

## Look target

Measure with the final look active: the look sets the DPR cap, the post grade
(bloom, AO, vignette) and shadow map size — most of the frame cost you are
optimizing. `looks.appOptions(<id>)` already applies `quality: "auto"`; a
manual quality override invalidates every measurement that follows. Under
`auto`, `RuntimeQualityGovernor` steps quality down without a remount
(sustained-overrun trimmed-mean `"p95"` by default; opt-in
`renderer: { runtimeQualityPolicy: "p95-120" }` over eligible cost centers),
so a slow scene looks faster and softer; for an A/B frame-time measurement
pin a tier or `?aura3d-adaptive=0` on both sides
([quality governor](https://github.com/auraoneai/aura3d/blob/main/docs/api/quality-governor.md)).
Every app also gets default GTAO, bloom and grade (`medium`+) and
contact-hardening shadows plus SSR on glossy scenes (`high`+). Measure their cost
with `?aura3d-defaults=off` against the default URL, read
`app.diagnostics().visualDefaults.steppedDown`, and opt one out with
`effects: { contactHardeningShadows: false }` (and similar keys) rather than
pinning a lower tier.

## Establish the contract

1. Run `npx @aura3d/cli@latest --help` and `npx @aura3d/cli@latest doctor`.
   Fix doctor failures before profiling; warnings are listed separately.
2. Read `src/aura-assets.ts` and `aura.assets.json`. Note each asset's
   `sizeBytes`, texture list, and bounds; heavy GLBs and uncompressed textures
   are usually the first cost.
3. Check which entry the app imports: `@aura3d/engine` and its subpaths
   (`@aura3d/engine/game`, `@aura3d/engine/devtools`, `@aura3d/engine/procedural`,
   `@aura3d/engine/worker`). Unused root namespaces tree-shake away. The engine
   carries renderer, physics, animation and asset runtimes, so bundle size is
   the budget to watch: `BUNDLE_SIZES.md` records the critical-path numbers.
   Import only what the route uses and keep devtools and cinematic helpers out
   of the critical path.
4. Decide the mode. Benchmark mode: `npm install && npm run build`, then stop.
   No profiling, dev server, or browser capture from the agent.

## Procedure

1. Turn diagnostics on while measuring and off for release screenshots:

   ```ts
   createAuraApp("#app", { scene, diagnostics: { overlay: true, performancePanel: true } });
   ```

   The app's diagnostics report `backend`, `fps`, `drawCalls`, `renderSize`,
   asset load states, `warnings`, and `errors`. Record them with the viewport,
   device, and route so the finding reproduces.
2. Compare against the budget for the kit you started from. Each scene kit
   reports its own budget in its `diagnostics`:

   ```ts
   import { sceneKits } from "@aura3d/engine";

   console.log(sceneKits.miniGolf().diagnostics);
   ```

   Budgets carry `maxDrawCalls`, `estimatedDrawCalls`, `maxGzipBytes`, and
   `targetP50Fps`. FPS targets require calibration on the measuring machine.
   (There is no root `sceneKitPerformanceBudget` export; do not import one.)
3. Many repeated objects: replace per-node primitives with one `instances.box`
   (or `instances.sphere`, `instances.plane`, `instances.cylinder`,
   `instances.capsule`, `instances.torus`) node with a transform list. Advanced
   PBR extensions can fall back to expanded draws, so confirm native instanced
   submissions in diagnostics before claiming one draw.
   Repeated `model()` nodes of one asset share decoded textures but still
   upload geometry per node: use `instances.model` for repeats. `instances.mesh` and
   `batched.mesh` apply texture maps.
   An empty instance array is a no-op with an `INSTANCES_EMPTY` diagnostic, not a
   crash, so plan for zero placements instead of special-casing them.
   Live data at 10-20 Hz (sensor point clouds, per-frame poses): do not rebuild the scene or tuple
   arrays. Declare `points.stream({ capacity, colors: "u8x4n", runtime: { id } })`, then
   `pointStreamOf(app.nodes.require(id)).write(Float32Array, { colors })`; dense instance writes go
   through `handle.setInstanceMatrices` (primitives and `instances.model`). See
   [streaming buffers](https://github.com/auraoneai/aura3d/blob/main/docs/agents/streaming-buffers.md); its numbers are measurements, not claims.
4. Scattered props (trees, rocks, lamps, houses): plan placements with
   `scatterAlongPath` or `scatterInArea` (seeded, exclusion zones, `minDistance`,
   slope and height filters), split them by distance with `splitScatterByDistance`
   (detailed model near, cheap instance far), and feed `scatterTransforms` into
   `instances.model` / `instances.*`. Bake static sets that share a material with
   `mergeStatic` / `mergeStaticByKey` (one draw per material). Turn off shadow
   casting on small props and actors: the ports went from 1,249, 1,980 and 677
   draw calls to 133, about 100 and 137 this way, with the look unchanged.
   Distant detail: `instances.model(asset, { transforms, lod: { levels: [{ maxDistance: 25 }, { maxDistance: 60 }] }, impostor: "auto", shadowLod: "lod1" })`
   picks a level per instance and swaps far copies for baked cards; `static: true` merges each
   chunk. For one subject use `distanceLod` with a `hysteresis` band.
5. Large scenes: rely on CPU frustum culling plus the static-bounds BVH. Give
   custom geometry explicit bounds via `geometry.custom`. Culling is CPU
   frustum plus BVH; describe it that way (no GPU occlusion pass).
6. Text: `text3D` is extruded mesh text (A-Z, 0-9, space, dash, period);
   `labels.billboard` is DOM UI. Pick by need, not to save draws.
7. Particles: check `particles.diagnostics` before raising counts; large counts go to
   `effects.gpuParticles` (GPU on both backends). Expensive features to try first: TAA or motion blur
   with many moving draws, GI nodes, shadowed local lights, and CPU sims (`physics.fluidSurface`, or `physics.mpm` on WebGL2).
8. Textures: prefer KTX2/Basis-compressed textures supplied through typed
   assets. Verify the decoder path in the browser and measure before you
   report a memory or load-time win.
9. Bundle: avoid pulling devtools or cinematic helpers into the critical path
   and measure with a production `vite build`. In the Aura3D monorepo,
   `pnpm check:bundle-size` regenerates BUNDLE_SIZES; never raise a budget to
   manufacture a pass.
10. Ship check: `npm run build`, then
    `npx @aura3d/cli@latest check-deploy --dist dist`. Browser frame-time and
    screenshot runs (`npm run test`, Playwright) go to a remote runner, never
    local Playwright or GitHub Actions (`tools/remote-acr/run.sh` in the Aura3D
    repository).
11. Saved telemetry and diagnostics:
    `npx @aura3d/cli@latest perf-report --route <id> --telemetry telemetry.json`
    turns recorded rAF intervals into a route performance report, and
    `npx @aura3d/cli@latest core inspect-programs --diagnostics diag.json`
    lists the compiled shader-program cache from a saved diagnostics JSON.
    `aura3d perf gate` checks a capture report against repository budgets
    (monorepo only).

## Stop and report

- `doctor` or `check-deploy` fails: stop and fix that first; label `blocked`.
- A win is measured on one machine only: call it directional, name the
  machine and workload, and do not generalize it to a frame-time guarantee.
- A performance change alters the rendered scene: rerun screenshot review
  through `aura3d-evidence-review` before shipping.
- GPU timing is unavailable or noisy on the device: say so; do not fill in.
- Numbers came from a software renderer (SwiftShader): they prove draw-call
  counts and correctness, not frame rate. Say "software GL" and ask for a real GPU run.

## References

- [Shared boundaries](../aura3d-core/references/boundaries.md)
- [Profiling and diagnostics](https://github.com/auraoneai/aura3d/blob/main/docs/debug/profiling-and-diagnostics.md)
- [Bundle sizes](https://github.com/auraoneai/aura3d/blob/main/BUNDLE_SIZES.md)
- [Rendering guide: renderer options, LOD, instancing, workers](https://github.com/auraoneai/aura3d/blob/main/docs/rendering/README.md)
- [Bundle size of a small app](https://github.com/auraoneai/aura3d/blob/main/docs/api/parity-bundle-size.md)
- [Worker renderer](https://github.com/auraoneai/aura3d/blob/main/docs/api/worker-renderer.md)
- [Geometry, instancing, LOD, text](https://github.com/auraoneai/aura3d/blob/main/docs/rendering/geometry-instancing-lod-text.md)
- [Scatter and merge](https://github.com/auraoneai/aura3d/blob/main/docs/api/scatter-merge.md)
- [Deployment](https://auraone.ai/aura3d/docs/deployment)
