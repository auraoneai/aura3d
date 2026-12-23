---
name: aura3d-core
description: Orients an agent in Aura3D, maps three.js habits to `@aura3d/engine` APIs, routes visual work to art direction first, and sets claim labels. Use when starting any Aura3D task, scaffolding with `create-aura3d`, writing `createAuraApp` code, or before writing public examples, README text, or release claims.
when-to-use: First skill for any Aura3D task; orients, picks the specialist skill from the routing table and sets claim labels before public text.
compatibility: [node>=22]
related-skills: [aura3d-art-direction, aura3d-scene-authoring, aura3d-assets, aura3d-evidence-review]
---

# Aura3D core

Aura3D is a complete engine for browser games and interactive 3D apps, built for coding agents: one `@aura3d/engine` import covers WebGPU and WebGL2 rendering, PBR, IBL, paged VSM & contact shadows, virtual geometry meshlets, post-processing, GPU particles, water, sky/weather, PCG biomes, Rapier & GPU physics, motion-matching/IK animation, pure-TS AI/NavMesh, raytraced acoustics, multiplayer replication, live viewport `studio`, and game kits; the CLI finds, converts, generates (`assets generate`, `animation generate`) and admits typed assets; templates, diagnostics, `@aura3d/mcp`, and `check-deploy` close the loop. `createAuraApp(...)` owns renderer, scene graph, camera, and frame loop, so there is no three.js plumbing to write. Every scene gets a look (environment light, key shadow, fog, background, grade). Shared rules live once in [references/boundaries.md](references/boundaries.md).

## Look target

Before any code, pick the look: read `aura3d-art-direction`'s recipe row for
the genre, note the look id, the post preset and the palette accent. A scene
without a look ships flat shading, void background and floating props.

## Establish the contract

1. Run `npx @aura3d/cli@latest --help` (or `pnpm exec aura3d --help` inside the monorepo) and use only listed commands/flags (`aura3d help --json` prints the catalog). When `@aura3d/mcp` is connected (`.mcp.json` is auto-written by `create-aura3d` for `--agent claude|cursor|all`), use its tools: `get_symbol`, `search_docs`, `get_recipe`, `scaffold`, `assets_resolve`, `assets_generate`, `assets_inspect`, `explain_error`, plus closed-loop `reference_grid`, `scene_check`, `material_preview`, `compare_takes`, `screenshot_compare`, `playtest`, `profile_scene`, and `check_deploy`. [Known pitfalls](references/pitfalls.md).
2. Run `aura3d info` for the installed versions and the engine's namespaces and
   members; `aura3d info --name material.pbr` prints one builder's option keys.
   Do not name an export `aura3d info` does not list.
3. Read `src/aura-assets.ts` and `aura.assets.json` before writing scene code.
   Asset keys come from that generated file, never from memory.
4. Decide the mode. Benchmark mode means `npm install && npm run build`, then
   stop (run the look-dev loop instead when `aura3d look capture` exists).

## Procedure

1. Pick the starting point in this order: a template (`npx create-aura3d@latest
   <dir> --template <name>`), then `sceneKits.*`, then `prefabs.*`, and when no
   clean GLB exists, sculpt multi-part, multi-material procedural models
   (`primitives.extrude`, `primitives.lathe`, `primitives.tube`,
   `primitives.roundedBox`, `geometry.define`, `geometry.merge`,
   `geometry.multiMaterial`) rather than 1-box placeholders or single-mesh clay.
   `aura3d examples "<task>"` finds the closest recipe offline; after each edit run
   `aura3d validate`, then `aura3d render --screenshot` and open the PNG it saves.
2. Add the look first — it supplies the sky/environment light, the key shadow,
   fog, background and the post grade as one unit:

   ```ts
   import { createAuraApp, looks, model, scene } from "@aura3d/engine";
   import { assets } from "./aura-assets";

   createAuraApp("#app", {
     scene: scene().add(looks.preset("product-studio")).add(model(assets.robot)),
     ...looks.appOptions("product-studio")
   });
   ```

3. Translate any three.js instinct with the table "if you would write X in
   three.js, write Y" (every Aura3D line is type-checked against the engine):
   [threejs-to-aura3d.md](https://github.com/auraoneai/aura3d/blob/main/docs/agents/threejs-to-aura3d.md). Signatures for the common
   roots: [api-signatures.md](https://github.com/auraoneai/aura3d/blob/main/docs/agents/api-signatures.md); read them instead of
   opening `node_modules` type files. There is no root `output` namespace: tone
   mapping and grade come from the look (`looks.appOptions`), environment from
   `environments.*`, and world/biome builders from `world.*`. AO, contact-hardening shadows, SSR, MSAA, bloom and grade are on by
   default: do not re-add them; opt out with `effects: { bloom: false }` etc. (see pitfalls).
   Reach directly for the lazy-loaded WebGPU/WebGL2 subsystems:
   `looks.preset("sunfall-cinema" | "after-rain-*")`, `material.hexTile`,
   `world.tree` (botanical alpha-cutout canopies & dappled shadows), `world.pcg`,
   `world.clouds`, `effects.globalIllumination`, `shadows.vsm`, `renderer.virtualGeometry` (`lod.meshlets`), `renderer.upscaler`,
   `animation.motionMatching`, `ai.*` (`ai.navMesh`, `ai.crowdAgents`, `ai.behaviorTree`, `ai.goap`),
   `audio.acoustics`, `net.*` (`net.room`, `net.sync`, `net.predict`), and live LookDev/code-sync via `studio`.

4. If the prompt names a real object, run `assets resolve` before writing
   model code (load `aura3d-assets`).
5. Load the next skill from the routing table below. Load more than one when
   the task spans them.
6. Two high-craft 3D subject paths: (a) a clean, crisp, UV'd or rigged GLB via
   `model(assets.<name>, { targetMaxDimension, role })` (`targetHeight` only for
   upright humanoids; drive `skins > 0` with `handle.setAnimation({ clip, loop:
   true, speed })`), or (b) when no clean GLB exists, sculpt a multi-part,
   multi-material procedural assembly in `@aura3d/engine` (`primitives.extrude`,
   `primitives.lathe`, `primitives.tube`, `primitives.roundedBox`,
   `geometry.define`, `geometry.merge`, `geometry.multiMaterial`, `instances.custom`,
   `group` joints across 3–8 physical `material.*` lobes, adapting
   [recipes.md](https://github.com/auraoneai/aura3d/blob/main/docs/agents/recipes.md)
   8–15) instead of defaulting to muddy single-texture clay—and never drop
   1–3 raw box/cone/sphere placeholders. Visuals to judge by capture:
   `material.node`, `renderOrder`, `effects.*`, and `effects.shaderPass`.
7. For interactive and game routes, gate Frame 1 on `app.ready().then(...)`
   (never a module top-level `await app.ready()`: a production build deadlocks
   on it and the page stays black) before fading `#boot-gate` so lighting, shadow, and GLB silhouettes are fully
   mounted; default `autopilot` to `false` (manual control on Frame 1) unless
   `?autoplay=1` / `?demo=1` is in the URL or the user clicks the HUD `Auto`
   button (with `button.blur()` for clean framing), keep canonical `sha256-...`
   `hash` provenance in `defineAuraAssets(...)` or `defineModelAssets(...)`, run
   generated GLBs through `assets optimize --role` first, never pin post-processing or
   the compiler off with a `qualityRebuild` list (use the safety net), and mutate
   runtime node handles (`app.nodes.require(...)`) instead of calling
   `app.setScene()` on same-stage restarts so lighting and grade never drop.
   Use `createPresentationMode` (`?present=1`) for live orbit inspection and
   `createHotState` / `preserveHotState` to keep state across Vite HMR edits.
   Build the HUD, replay hooks and sound from the kits:
   [kits and hooks](../aura3d-browser-game/references/kits-and-hooks.md).

## Routing table

| Task signal | Load |
| --- | --- |
| Any visual task, screenshot looks flat/dark/empty, starting or finishing a scene | `aura3d-art-direction` (first) |
| Prompt to scene or route, scene kits, `definePromptPlan` | `aura3d-scene-authoring` |
| Named real object, user GLB, `assets search/resolve/add` | `aura3d-assets` |
| Done, public, shippable, screenshots, claims, `check-deploy` | `aura3d-evidence-review` |
| `mini-game`, `racing-starter`, `falling-blocks-starter`, `fighting-game`, `character-controller` | `aura3d-browser-game` |
| Rigged humanoids, clips, locomotion, morphs, visemes | `aura3d-character-animation` |
| `animation-studio` template, `aura3d animation scene`, episodes, `episode_look`/`episode_patch` MCP edits, OTIO handoff | `aura3d-animation-studio` |
| Porting three.js code, migration templates (formerly `three-compat-*`) | `aura3d-threejs-migration` |
| Materials, textures, HDRI, skies, water, weather | `aura3d-materials-environments` |
| Flipbook VFX sheets, HUD icons, UI sprites | `aura3d-game-art` |
| Restyling a finished mesh without touching geometry | `aura3d-retexture` |
| Frame time, bundle size, KTX2, LOD, instancing | `aura3d-performance` |

A listed skill that is not installed in this project is a gap to report, not
permission to improvise its procedure.
Each skill's frontmatter names its `when-to-use`, `compatibility` (`real-gpu`,
`remote-render`, `node>=22`, `prism`, `network`, `monorepo`) and `related-skills`;
`aura3d skills details` prints them all.

## Look-dev loop

Close the loop with `@aura3d/mcp` (`reference_grid` to lock metric silhouette &
framing → build → `scene_check` / `compare_takes` / `screenshot_compare` for
lighting, grade & pixel-diff checks → Three-Lights `material_preview` →
`playtest` → `profile_scene` → `check_deploy`) or `aura3d look capture` +
`aura3d look lint`, fixing one highest-leverage issue per round until every
category reads 7+ or the loop exits flat (`aura3d-art-direction`).

## Stop and report

- The CLI help does not list a command you need: stop, name the missing
  command, and label the work `blocked`.
- A required asset key is missing from `src/aura-assets.ts`: stop and fix the
  import. Do not substitute a string id, URL, or primitive.
- A claim you are about to write still needs its browser evidence: capture it,
  or label the work `prototype` or `roadmap` per boundaries.md — claim labels
  are a one-line link, not a restatement.
- The task needs paid generation and no approval exists: stop at the dry run.
- Benchmark mode: after `npm install && npm run build`, stop and report the
  runner-owned launch and capture command.

## References

- [Shared boundaries](references/boundaries.md)
- [Known pitfalls](references/pitfalls.md)
- [Agent guide llms.txt](https://github.com/auraoneai/aura3d/blob/main/llms.txt)
- [Claims and boundaries](https://github.com/auraoneai/aura3d/blob/main/docs/agents/claims-and-boundaries.md)
- [Agent quickstart](https://auraone.ai/aura3d/docs/agent-quickstart)
- [Agent tools: info, examples, validate, render](https://github.com/auraoneai/aura3d/blob/main/docs/agents/agent-tools.md)
